'use client';
import { getUser, updateTokenRateLimit } from '@/actions';
import { env } from '@/env';
import { TELEGRAM_AUTH_INVALID_ERRORS } from '@/lib/consts';
import { telegramMutex } from '@/lib/telegramMutex';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';

export type GetTgClientOptions = GetTgClientUserTypeArgs | GetTgClientBotTypeArgs;

type GetTgClientUserTypeArgs = {
	authType: 'user';
	stringSession: string;
	isolated?: boolean;
};

type GetTgClientBotTypeArgs = {
	authType: 'bot';
	botToken?: string;
	setBotRateLimit: (botRateLimit: { isRateLimited: boolean; retryAfter: number }) => void;
	isolated?: boolean;
};

const BOT_SESSION_STORAGE_PREFIX = 'tgcloud:botSession:';
const SESSION_CHANNEL_NAME = 'tgcloud:tg-session';
const SESSION_CLAIM_TIMEOUT_MS = 150;
const BOT_AUTH_INVALID_ERRORS = [...TELEGRAM_AUTH_INVALID_ERRORS, 'ACCESS_TOKEN_EXPIRED'];

const TELEGRAM_CLIENT_OPTIONS = {
	connectionRetries: 5,
	deviceModel: 'TGCloud Web',
	systemVersion: 'Web',
	appVersion: '1.0.0'
} as const;

type SessionChannelMessage =
	| { type: 'CLAIM_SESSION'; tabId: string; clientKey: string }
	| { type: 'SESSION_BUSY'; tabId: string; clientKey: string }
	| { type: 'SESSION_RELEASED'; tabId: string; clientKey: string };

const TAB_ID =
	typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let activeClient: TelegramClient | null = null;
let activeClientKey: string | null = null;
let pendingClientPromise: Promise<TelegramClient | undefined> | null = null;
let pendingClientKey: string | null = null;
let pagehideListenerRegistered = false;
let sessionChannel: BroadcastChannel | null = null;
const sessionReleasedListeners = new Set<(clientKey: string) => void>();

function formatTgClientError(error: unknown, authType: GetTgClientOptions['authType']): Error {
	const message = `(${error instanceof Error ? error.message : 'FAILED_TO_GET_TG_CLIENT'})_${authType}`;
	return new Error(message);
}

function hashToken(token: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < token.length; i++) {
		hash ^= token.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16);
}

function getBotSessionStorageKey(botToken: string): string {
	const botId = botToken.split(':')[0] || hashToken(botToken);
	return `${BOT_SESSION_STORAGE_PREFIX}${botId}`;
}

function getCachedBotSession(botToken: string): string | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = localStorage.getItem(getBotSessionStorageKey(botToken));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as {
			tokenHash?: unknown;
			session?: unknown;
			h?: unknown;
			s?: unknown;
		};
		const storedHash = parsed?.tokenHash ?? parsed?.h;
		const storedSession = parsed?.session ?? parsed?.s;
		if (
			storedHash === hashToken(botToken) &&
			typeof storedSession === 'string' &&
			storedSession.length > 0
		) {
			return storedSession;
		}
	} catch {
		// Ignore storage access or parse errors
	}
	return null;
}

function saveCachedBotSession(botToken: string, sessionString: string): void {
	if (typeof window === 'undefined' || !sessionString) return;
	try {
		localStorage.setItem(
			getBotSessionStorageKey(botToken),
			JSON.stringify({ tokenHash: hashToken(botToken), session: sessionString })
		);
	} catch {
		// Ignore storage errors
	}
}

export function clearCachedBotSession(botToken?: string): void {
	if (typeof window === 'undefined') return;
	try {
		if (botToken) {
			localStorage.removeItem(getBotSessionStorageKey(botToken));
			return;
		}
		const keysToRemove: string[] = [];
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (key?.startsWith(BOT_SESSION_STORAGE_PREFIX)) {
				keysToRemove.push(key);
			}
		}
		for (const key of keysToRemove) {
			localStorage.removeItem(key);
		}
	} catch {
		// Ignore storage errors
	}
}

async function safeDisconnectClient(client: TelegramClient | null | undefined): Promise<void> {
	if (!client) return;
	try {
		await client.disconnect();
	} catch {
		// Ignore disconnect errors on stale/unopened clients
	}
	try {
		const destroyable = client as TelegramClient & { destroy?: () => Promise<void> | void };
		await destroyable.destroy?.();
	} catch {
		// Ignore destroy errors
	}
}

export async function disconnectActiveClient(): Promise<void> {
	const client = activeClient;
	activeClient = null;
	activeClientKey = null;
	await safeDisconnectClient(client);
}

export function onActiveSessionReleased(cb: (clientKey: string) => void): () => void {
	sessionReleasedListeners.add(cb);
	return () => {
		sessionReleasedListeners.delete(cb);
	};
}

function ensureSessionChannel(): BroadcastChannel | null {
	if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
	if (sessionChannel) return sessionChannel;

	sessionChannel = new BroadcastChannel(SESSION_CHANNEL_NAME);
	sessionChannel.addEventListener('message', (event: MessageEvent<SessionChannelMessage>) => {
		const data = event.data;
		if (!data || data.tabId === TAB_ID) return;
		if (data.type !== 'CLAIM_SESSION') return;

		if (activeClientKey !== data.clientKey) return;

		if (telegramMutex.isLocked()) {
			sessionChannel?.postMessage({
				type: 'SESSION_BUSY',
				tabId: TAB_ID,
				clientKey: data.clientKey
			} satisfies SessionChannelMessage);
			return;
		}

		const releasedKey = data.clientKey;
		void disconnectActiveClient().finally(() => {
			for (const listener of sessionReleasedListeners) {
				try {
					listener(releasedKey);
				} catch (err) {
					console.error('[onActiveSessionReleased] listener error:', err);
				}
			}
			sessionChannel?.postMessage({
				type: 'SESSION_RELEASED',
				tabId: TAB_ID,
				clientKey: releasedKey
			} satisfies SessionChannelMessage);
		});
	});
	return sessionChannel;
}

async function claimRemoteSession(clientKey: string): Promise<void> {
	const channel = ensureSessionChannel();
	if (!channel) return;

	await new Promise<void>((resolve, reject) => {
		let settled = false;
		let timerId: ReturnType<typeof setTimeout> | undefined;

		const cleanup = () => {
			if (timerId !== undefined) {
				clearTimeout(timerId);
				timerId = undefined;
			}
			channel.removeEventListener('message', handleMessage);
		};

		const handleMessage = (event: MessageEvent<SessionChannelMessage>) => {
			const data = event.data;
			if (!data || data.tabId === TAB_ID || data.clientKey !== clientKey) return;

			if (data.type === 'SESSION_BUSY') {
				if (settled) return;
				settled = true;
				cleanup();
				reject(
					new Error(
						'Another browser tab is currently busy with this Telegram session. Please wait for it to finish or close the other tab.'
					)
				);
			} else if (data.type === 'SESSION_RELEASED') {
				if (settled) return;
				settled = true;
				cleanup();
				resolve();
			}
		};

		channel.addEventListener('message', handleMessage);
		timerId = setTimeout(() => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve();
		}, SESSION_CLAIM_TIMEOUT_MS);

		try {
			channel.postMessage({
				type: 'CLAIM_SESSION',
				tabId: TAB_ID,
				clientKey
			} satisfies SessionChannelMessage);
		} catch {
			if (!settled) {
				settled = true;
				cleanup();
				resolve();
			}
		}
	});
}

function ensurePagehideListener(): void {
	if (typeof window === 'undefined' || pagehideListenerRegistered) return;
	pagehideListenerRegistered = true;
	ensureSessionChannel();
	window.addEventListener('pagehide', () => {
		void disconnectActiveClient();
	});
}

async function withConnectionTimeout<T>(promise: Promise<T>, timeoutMs = 15000): Promise<T> {
	let timeoutId: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timeoutId = setTimeout(() => reject(new Error('connection timeout')), timeoutMs);
			})
		]);
	} finally {
		if (timeoutId !== undefined) {
			clearTimeout(timeoutId);
		}
	}
}

function isBotSessionAuthError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return BOT_AUTH_INVALID_ERRORS.some((code) => message.includes(code));
}

const getBotTokenWithLeastAmountOfRemaingRateLimit = async (
	user: Awaited<ReturnType<typeof getUser>>,
) => {
	const allTokens = user?.botTokens ?? [];

	const isThereAnyBotWithoutRateLimit = allTokens.some(({ rateLimitedUntil, token }) => token && !rateLimitedUntil);
	if (isThereAnyBotWithoutRateLimit) {
		return allTokens.find(({ rateLimitedUntil, token }) => token && !rateLimitedUntil)?.token;
	}
	const now = new Date().getTime() / 1000;
	const tokenWithLeastAmountOfRemainingRateLimit = (
		allTokens.filter(({ rateLimitedUntil, token }) => token && rateLimitedUntil) as unknown as {
			rateLimitedUntil: Date;
			token: string;
			id: string;
		}[]
	).sort((a, b) => {
		const remainingA = a.rateLimitedUntil?.getTime() / 1000 - now;
		const remainingB = b.rateLimitedUntil?.getTime() / 1000 - now;
		return remainingA - remainingB;
	})[0];

	return tokenWithLeastAmountOfRemainingRateLimit?.token;
};

async function createAndInitClient(
	options: GetTgClientOptions,
	user: NonNullable<Awaited<ReturnType<typeof getUser>>>,
	resolvedBotToken?: string
): Promise<TelegramClient> {
	if (options.authType === 'user') {
		return new TelegramClient(
			new StringSession(options.stringSession),
			env.NEXT_PUBLIC_TELEGRAM_API_ID,
			env.NEXT_PUBLIC_TELEGRAM_API_HASH,
			TELEGRAM_CLIENT_OPTIONS
		);
	}

	const token = resolvedBotToken;
	if (!token) {
		throw new Error('MISSING_BOT_TOKEN');
	}

	const savedSession = getCachedBotSession(token);
	if (savedSession) {
		const cachedClient = new TelegramClient(
			new StringSession(savedSession),
			env.NEXT_PUBLIC_TELEGRAM_API_ID,
			env.NEXT_PUBLIC_TELEGRAM_API_HASH,
			TELEGRAM_CLIENT_OPTIONS
		);
		let shouldFallbackToFreshStart = false;
		try {
			await withConnectionTimeout(cachedClient.connect());
			const isAuthorized = await withConnectionTimeout(cachedClient.checkAuthorization());
			if (isAuthorized) {
				return cachedClient;
			}
			shouldFallbackToFreshStart = true;
		} catch (error: unknown) {
			if (isBotSessionAuthError(error)) {
				shouldFallbackToFreshStart = true;
			} else {
				await safeDisconnectClient(cachedClient);
				throw error;
			}
		}

		if (shouldFallbackToFreshStart) {
			clearCachedBotSession(token);
			await safeDisconnectClient(cachedClient);
		}
	}

	const client = new TelegramClient(
		new StringSession(''),
		env.NEXT_PUBLIC_TELEGRAM_API_ID,
		env.NEXT_PUBLIC_TELEGRAM_API_HASH,
		TELEGRAM_CLIENT_OPTIONS
	);

	try {
		await withConnectionTimeout(
			client.start({
				botAuthToken: token
			})
		);
		const saved = String(client.session.save() ?? '');
		saveCachedBotSession(token, saved);
		return client;
	} catch (error: unknown) {
		console.error('startError', error);
		await safeDisconnectClient(client);
		if (error instanceof Error && error.message.includes('A wait of')) {
			const waitTimeMatch = error.message.match(/(\d+)\sseconds/);
			if (waitTimeMatch) {
				const waitTime = parseInt(waitTimeMatch[1]);
				const timeInMilliseconds = waitTime * 1000;
				options.setBotRateLimit?.({
					isRateLimited: true,
					retryAfter: waitTime
				});
				const tokenId = user?.botTokens?.find((t) => t.token === token)?.id;

				if (tokenId) {
					await updateTokenRateLimit(tokenId, timeInMilliseconds);
				}
			}
		}
		throw error;
	}
}

export async function withIsolatedTgClient<T>(
	options: GetTgClientOptions,
	operation: (client: TelegramClient | undefined) => Promise<T>
): Promise<T> {
	const client = await getTgClient({ ...options, isolated: true });
	try {
		return await operation(client);
	} finally {
		await safeDisconnectClient(client);
	}
}

export async function getTgClient(options: GetTgClientOptions) {
	if (typeof window === 'undefined') return;
	ensurePagehideListener();

	const user = await getUser();
	if (!user) {
		console.error('error', 'user is not logged in ');
		return;
	}

	let resolvedBotToken: string | undefined;
	if (options.authType === 'bot') {
		const userBotToken = await getBotTokenWithLeastAmountOfRemaingRateLimit(user);
		resolvedBotToken = options.botToken ?? userBotToken ?? undefined;
		if (!resolvedBotToken) {
			throw formatTgClientError(new Error('MISSING_BOT_TOKEN'), options.authType);
		}
	}

	const clientKey =
		options.authType === 'user'
			? `user:${options.stringSession}`
			: `bot:${resolvedBotToken}`;

	const shouldCacheAsSingleton =
		!options.isolated && !(options.authType === 'user' && !options.stringSession);

	if (shouldCacheAsSingleton) {
		if (activeClient && activeClientKey === clientKey) {
			return activeClient;
		}
		if (pendingClientPromise && pendingClientKey === clientKey) {
			return pendingClientPromise;
		}
	}

	const initPromise = (async () => {
		try {
			if (shouldCacheAsSingleton) {
				if (activeClient && activeClientKey !== clientKey) {
					await disconnectActiveClient();
				}
				await claimRemoteSession(clientKey);
			}

			const client = await createAndInitClient(options, user, resolvedBotToken);

			if (shouldCacheAsSingleton) {
				activeClient = client;
				activeClientKey = clientKey;
			}
			return client;
		} catch (error) {
			throw formatTgClientError(error, options.authType);
		}
	})();

	if (shouldCacheAsSingleton) {
		pendingClientPromise = initPromise;
		pendingClientKey = clientKey;
		try {
			return await initPromise;
		} finally {
			if (pendingClientPromise === initPromise) {
				pendingClientPromise = null;
				pendingClientKey = null;
			}
		}
	}

	return await initPromise;
}
