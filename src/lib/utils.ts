import { uploadFile } from '@/actions';
import { fileCacheDb } from '@/lib/dexie';
import { withTelegramConnection } from '@/lib/telegramMutex';
import Message, { FileItem, MessageMediaPhoto } from '@/lib/types';
import { UploadProgress } from '@/store/global-store';
import { type ClassValue, clsx } from 'clsx';
import { ReadonlyURLSearchParams } from 'next/navigation';
import { twMerge } from 'tailwind-merge';
import { Api, TelegramClient } from 'telegram';
import { EntityLike } from 'telegram/define';
import { TELEGRAM_AUTH_INVALID_ERRORS } from './consts';
import { AuthCancelledError, getCode, getPassword, getPhoneNumber } from './telegramAuthHelpers';
import { ChannelDetails, User } from './types';
import { toast } from 'sonner';

export type MediaSize = 'large' | 'medium' | 'small';
export type MediaCategory = 'video' | 'image' | 'document' | 'audio';

export function getMediaCategory(mimeType: string): MediaCategory {
	if (mimeType.startsWith('image/')) return 'image';
	if (mimeType.startsWith('video/')) return 'video';
	if (mimeType.startsWith('audio/')) return 'audio';
	return 'document';
}

export const telegramErrorMessagesThatNeedReLogin = TELEGRAM_AUTH_INVALID_ERRORS;

export const QUERY_KEYS = {
	audio: (id: number) => `${"audio-media-view-" as const}${id}` as const,
	video: (id: number) => `${"video-media-view-" as const}${id}` as const,
	image: (id: number) => `${"image-media-view-" as const}${id}` as const,
	document: (id: number) => `${"document-media-view-" as const}${id}` as const,
}
interface DownloadMediaOptions {
	user: NonNullable<User>;
	messageId: number | string;
	size: MediaSize;
	mimeType: string | undefined
	category: MediaCategory;
	isShare?: boolean;
}

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number) {
	const KB = 1024;
	const MB = KB * 1024;
	const GB = MB * 1024;

	if (bytes < KB) return `${bytes} Bytes`;
	if (bytes < MB) return `${(bytes / KB).toFixed(2)} KB`;
	if (bytes < GB) return `${(bytes / MB).toFixed(2)} MB`;

	return `${(bytes / GB).toFixed(2)} GB`;
}

async function getChannelInputEntity(tgClient: TelegramClient, user: User) {
	if (!user || !user.channelId) {
		throw new Error('User channel ID is missing');
	}
	const normalizedId = user.channelId.startsWith('-100')
		? user.channelId
		: `-100${user.channelId}`;
	return await tgClient.getInputEntity(normalizedId);
}

export async function uploadFiles(
	formData: FormData,
	user: User,
	onProgress: (progress: UploadProgress) => void | undefined,
	client: TelegramClient | undefined,
	folderId: string | null
) {
	if (!client) {
		throw new Error('Failed to initialize Telegram client');
	}
	if (!user || !user.channelId) {
		throw new Error('User channel ID is missing');
	}

	const files = formData.getAll('files') as File[];
	for (let index = 0; index < files.length; index++) {
		const file = files[index];

		const result = await withTelegramConnection(client, async (tgClient) => {
			const toUpload = await tgClient.uploadFile({
				file: file,
				workers: 1,
				onProgress: (progress) => {
					onProgress?.({
						itemName: file.name,
						itemIndex: index,
						progress: progress,
						total: files.length
					});
				}
			});

			const entity = await getChannelInputEntity(tgClient, user);

			return await tgClient.sendFile(entity, {
				file: toUpload,
				forceDocument: !file.type.startsWith('audio')
			});
		});

		await uploadFile({
			fileName: file.name,
			mimeType: file.type,
			size: BigInt(file.size),
			url: !user?.hasPublicTgChannel
				? `https://t.me/c/${user?.channelId}/${result?.id}`
				: `https://t.me/${user?.channelUsername}/${result?.id}`,
			fileTelegramId: result.id,
			folderId
		});
	}
}

export async function deleteItem(
	user: User,
	postId: number | string | (string | number)[],
	client: TelegramClient | undefined
) {
	if (!client) {
		throw new Error('Failed to initialize Telegram client');
	}
	if (!user || !user.channelId) {
		throw new Error('User channel ID is missing');
	}

	return await withTelegramConnection(client, async (tgClient) => {
		const entity = await getChannelInputEntity(tgClient, user);
		const affectedMessages = await tgClient.deleteMessages(
			entity,
			Array.isArray(postId) ? postId.map(Number) : [Number(postId)],
			{
				revoke: true
			}
		);
		return affectedMessages;
	});
}


export async function getChannelDetails(client: TelegramClient, username: string) {
	if (!client) throw new Error('Telegram client is not initialized');
	const entity = (await client.getEntity(username)) as unknown as ChannelDetails & {
		id: { value: string };
		broadcast: boolean;
		creator: any;
	};

	const channelDetails: Partial<ChannelDetails> = {
		title: entity.title,
		username: entity.username,
		channelusername: entity.id.value,
		isCreator: entity.creator,
		isBroadcast: entity.broadcast
	};

	client.disconnect();
	return channelDetails;
}

export function useCreateQueryString(
	searchParams: ReadonlyURLSearchParams
): (name: string, value: string) => string {
	return (name: string, value: string) => {
		const params = new URLSearchParams(searchParams.toString());
		params.set(name, value);
		return params.toString();
	};
}

export const getChannelEntity = (channelId: string, accessHash: string) => {
	return new Api.InputChannel({
		//@ts-ignore
		channelId: channelId,
		//@ts-ignore
		accessHash: accessHash
	});
};

export function getBannerURL(filename: string, isDarkMode: boolean) {
	const width = 600;
	const height = 500;
	const lightBackgroundColor = 'ffffff';
	const lightTextColor = '000000';
	const darkBackgroundColor = '000000';
	const darkTextColor = 'ffffff';

	const backgroundColor = isDarkMode ? darkBackgroundColor : lightBackgroundColor;
	const textColor = isDarkMode ? darkTextColor : lightTextColor;

	const bannerUrl = `https://via.placeholder.com/${width}x${height}/${backgroundColor}/${textColor}?text=${filename}`;
	return bannerUrl;
}



const filePlaceholderObj = {
	image: '/image-placeholder.png',
	document: '/generic-document-placeholder.png',
	pdf: '/pdf-placeholder.png',
	audio: '/audio-placeholder.svg',
	video: '/video-placeholder.png'
};

export const getFilePlaceholder = (file: Pick<FileItem, "category" | "mimeType">) => {
	if (file.mimeType.startsWith('image')) return filePlaceholderObj.image;
	if (file.mimeType === 'application/pdf') return filePlaceholderObj.pdf;
	if (file.mimeType.startsWith('application')) return filePlaceholderObj.document;
	if (file.mimeType.startsWith('audio') || file.category === 'audio') return filePlaceholderObj.audio;
	if (file.mimeType.startsWith('video') || file.category === 'video') return filePlaceholderObj.video;
	return filePlaceholderObj.document;
};

export function isDarkMode() {
	return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export const canWeAccessTheChannel = async (client: TelegramClient, user: User) => {
	try {
		const channelId = user?.channelId?.startsWith('-100')
			? user?.channelId
			: `-100${user?.channelId}`;
		const entity = await client.getInputEntity(channelId as EntityLike);
		return !!entity;
	} catch (err) {
		throw Error("CHANNEL_INVALID")
	}
};


export async function loginInTelegram(clientInstance: TelegramClient | undefined) {
	let isCancelled = false;
	const runAuthStep = async (step: () => Promise<string>) => {
		try {
			return await step();
		} catch (err) {
			if (err instanceof AuthCancelledError) {
				isCancelled = true;
			}
			throw err;
		}
	};

	// GramJS drops the code length Telegram reports in auth.SentCode, so we
	// intercept invoke() during login to capture it for the code input form.
	let codeLength: number | undefined;
	const originalInvoke = clientInstance?.invoke;

	try {
		if (!clientInstance || !originalInvoke) return;

		clientInstance.invoke = (async (request: Api.AnyRequest, dcId?: number) => {
			const result = await originalInvoke.call(clientInstance, request, dcId);
			if (result instanceof Api.auth.SentCode) {
				const type = result.type as { length?: unknown };
				codeLength = typeof type.length === 'number' ? type.length : undefined;
			}
			return result;
		}) as TelegramClient['invoke'];

		let errCount = 0;
		await clientInstance?.start({
			phoneNumber: () => runAuthStep(getPhoneNumber),
			password: () => runAuthStep(getPassword),
			phoneCode: () => runAuthStep(() => getCode(codeLength)),
			onError: async (err): Promise<boolean> => {
				if (isCancelled || err instanceof AuthCancelledError) {
					isCancelled = true;
					return true;
				}
				console.error('Telegram login error:', err);
				toast.error(err?.message);
				errCount++;
				if (errCount >= 3) {
					return true;
				}
				return false;
			}
		});

		const session = clientInstance?.session.save() as unknown as string;
		return session;
	} catch (err) {
		if (isCancelled || (err instanceof Error && err.message === 'AUTH_USER_CANCEL')) {
			return undefined;
		}
		console.error('Error in loginInTelegram:', err);
		if (err && typeof err == 'object' && 'message' in err) {
			const message = (err?.message as string) ?? 'There was an error';
			toast.error(message);
		}
		return undefined;
	} finally {
		if (clientInstance && originalInvoke) clientInstance.invoke = originalInvoke;
	}
}

export const getMessage = async ({
	messageId,
	client,
	user
}: Pick<DownloadMediaOptions, 'messageId' | 'user'> & {
		client: TelegramClient
}) => {
	if (!client.connected) await client.connect();

	const channelId = user?.channelId?.startsWith('-100')
		? user?.channelId
		: `-100${user?.channelId}`;

	const entity = await client.getInputEntity(channelId as EntityLike);

	const result = (
		(await client.getMessages(entity, {
			ids: [Number(messageId)]
		})) as unknown as Message[]
	)[0];

	if (!result) return null;

	const media = result.media as Message['media'] | MessageMediaPhoto;
	return media;
};

export const getCacheKey = (
	channelId: string,
	messageId: number | string,
	category: MediaCategory
) => {
	if (category == 'image') {
		const fileSmCacheKey = `${channelId}-${messageId}-${'small' satisfies MediaSize}-${category}`;
		const fileMdCacheKey = `${channelId}-${messageId}-${'medium' satisfies MediaSize}-${category}`;
		const fileLgCacheKey = `${channelId}-${messageId}-${'large' satisfies MediaSize}-${category}`;
		return { fileSmCacheKey, fileMdCacheKey, fileLgCacheKey };
	}
};

export const removeCachedFile = async (cacheKey: string) => {
	await fileCacheDb.fileCache.where('cacheKey').equals(cacheKey).delete();
};

async function getCachedFile(cacheKey: string) {
	return await fileCacheDb.fileCache.where('cacheKey').equals(cacheKey).first();
}

function getLargestThumbIndex(media: Message['media'] | MessageMediaPhoto): number | undefined {
	let thumbs: readonly unknown[] | undefined;
	if (media && 'document' in media && media.document && Array.isArray(media.document.thumbs)) {
		thumbs = media.document.thumbs;
	} else if (
		media &&
		'photo' in media &&
		media.photo &&
		'sizes' in media.photo &&
		Array.isArray(media.photo.sizes)
	) {
		thumbs = media.photo.sizes;
	}

	if (!thumbs || thumbs.length === 0) return undefined;

	let largestIndex = thumbs.length - 1;
	let largestArea = 0;
	for (let i = 0; i < thumbs.length; i++) {
		const t = thumbs[i] as { w?: number; h?: number };
		const area = (t.w ?? 0) * (t.h ?? 0);
		if (area >= largestArea && area > 0) {
			largestArea = area;
			largestIndex = i;
		}
	}
	return largestIndex;
}

export const downloadMedia = async (
	{ user, messageId, size, mimeType, category }: DownloadMediaOptions,
	client: TelegramClient | 'CONNECTING' | null
): Promise<{ blob?: Blob, url?: string, notFound?: boolean } | null> => {
	if (!user || !client || !user.channelId || !user.accessHash)
		throw new Error('failed to get user');

	const cacheKeys = getCacheKey(user.channelId, messageId, category);
	if (cacheKeys) {
		const { fileLgCacheKey, fileMdCacheKey, fileSmCacheKey } = cacheKeys;
		const fileLg = await getCachedFile(fileLgCacheKey);
		if (fileLg) {
			const blob = fileLg.data;
			const url = URL.createObjectURL(blob);
			return { blob, url };
		}

		if (size === 'medium') {
			const fileMd = await getCachedFile(fileMdCacheKey);
			if (fileMd) {
				const blob = fileMd.data;
				const url = URL.createObjectURL(blob);
				return { blob, url };
			}
		}

		if (size === 'small') {
			const fileSm = await getCachedFile(fileSmCacheKey);
			if (fileSm) {
				const blob = fileSm.data;
				const url = URL.createObjectURL(blob);
				return { blob, url };
			}
		}
	}

	if (typeof client === 'string') return null;
	const media = await getMessage({ client, messageId, user });
	if (!media) return { notFound: true, blob: undefined, url: undefined };

	try {
		if (media) {
			const targetCacheKey =
				category === 'image'
					? size === 'large'
						? cacheKeys?.fileLgCacheKey
						: size === 'medium'
							? cacheKeys?.fileMdCacheKey
							: cacheKeys?.fileSmCacheKey
					: undefined;
			return await handleMediaDownload(client, media, size, targetCacheKey, mimeType);
		}
	} catch (err) {
		console.error(err);
	}
	return null;
};

export const handleMediaDownload = async (
	client: TelegramClient,
	media: Message['media'] | MessageMediaPhoto,
	size: MediaSize,
	cacheKey?: string,
	mimeType?: string
): Promise<{ blob: Blob, url: string } | null> => {
	const thumb =
		size === 'small'
			? 0
			: size === 'medium'
				? getLargestThumbIndex(media)
				: undefined;
	const buffer = await client.downloadMedia(media as unknown as Api.TypeMessageMedia, {
		thumb
	});
	const blob = new Blob([buffer as BlobPart], size === 'large' && mimeType ? { type: mimeType } : undefined);
	if (cacheKey) {
		fileCacheDb.fileCache.add({
			id: Date.now(),
			data: blob,
			cacheKey: cacheKey
		});
	}

	return { blob, url: URL.createObjectURL(blob) };
};

export const downloadVideoThumbnail = async (
	client: TelegramClient,
	media: Message['media']
) => {
	const largestIndex = getLargestThumbIndex(media);
	if (largestIndex === undefined) return;

	const buffer = await client.downloadMedia(media as unknown as Api.TypeMessageMedia, {
		thumb: largestIndex
	});
	if (!buffer) return;
	const blob = new Blob([buffer as BlobPart]);
	return { blob, url: URL.createObjectURL(blob) };
};
