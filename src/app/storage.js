import { createClient } from 'redis';
import { RedisStore } from 'connect-redis';
import { env } from '../config/env.js';
import { setKvStore } from '../services/kvStore.js';

/**
 * Connects the external stores. With REDIS_URL set, sessions and server-side
 * state (uploads, translation ownership) live in Redis, so they survive
 * restarts and are shared between instances. Production refuses to start
 * without it; development falls back to in-memory stores with a warning.
 *
 * @returns {Promise<{ sessionStore: import('express-session').Store | undefined, redisClient: object | null, close: () => Promise<void> }>}
 */
export const connectStorage = async () => {
  if (!env.redisUrl) {
    if (env.nodeEnv === 'production') {
      console.error('[storage] REDIS_URL is required in production; refusing to start.');
      process.exit(1);
    }
    console.warn(
      '[storage] REDIS_URL is not set; sessions and upload state are kept in memory and lost on restart.',
    );
    return { sessionStore: undefined, redisClient: null, close: async () => {} };
  }

  let connected = false;
  const client = createClient({
    url: env.redisUrl,
    socket: {
      // Fail fast at startup instead of retrying forever; once connected,
      // reconnect with a capped backoff.
      reconnectStrategy: (retries) =>
        connected ? Math.min(retries * 200, 5_000) : false,
    },
  });
  client.on('error', (err) => {
    console.error('[storage] Redis error:', err.code ?? err.message ?? err);
  });
  try {
    await client.connect();
    connected = true;
  } catch (err) {
    console.error(
      `[storage] Cannot connect to Redis (${err.code ?? err.message}); refusing to start.`,
    );
    process.exit(1);
  }

  setKvStore(client);

  return {
    sessionStore: new RedisStore({ client, prefix: 'bimworx:sess:' }),
    redisClient: client,
    close: async () => {
      connected = false;
      await client.close();
    },
  };
};
