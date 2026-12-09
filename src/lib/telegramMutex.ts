import { Mutex } from 'async-mutex';
import { TelegramClient } from 'telegram';

const telegramMutex = new Mutex();

export async function withTelegramConnection<T>(
	client: TelegramClient,
	operation: (client: TelegramClient) => Promise<T>,
): Promise<T> {
	if (!client) {
		throw new Error('Telegram client is not initialized');
	}

	const release = await telegramMutex.acquire();
	try {
		if (!client.connected) {
			await client.connect();
		}
		if (!client.connected) {
			throw new Error('Telegram client is not connected');
		}
		const result = await operation(client);
		return result;
	} catch (error) {
		console.error('[withTelegramConnection] error:', error);
		throw error;
	} finally {
		release();
	}
}

export { telegramMutex };
