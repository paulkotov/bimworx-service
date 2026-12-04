import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';

const MINUTE = 60_000;

/**
 * Request budgets per window. Signed-in requests are counted per Autodesk
 * user, anonymous ones per client IP.
 */
const POLICIES = {
  // Starting Autodesk sign-in and its callback (anonymous: per IP).
  login: { windowMs: 15 * MINUTE, limit: 30 },
  // Viewer tokens: the Viewer asks again shortly before each token expires.
  viewerToken: { windowMs: MINUTE, limit: 60 },
  // Model reports read whole property sets from Model Derivative.
  details: { windowMs: MINUTE, limit: 10 },
  // Starting / finishing uploads and deleting items.
  uploads: { windowMs: 15 * MINUTE, limit: 60 },
  // Proxied 10 MiB parts: 1,200 per 15 min ≈ 12 GB.
  uploadParts: { windowMs: 15 * MINUTE, limit: 1_200 },
  // Translation status polling (every 3 s from the translate page).
  status: { windowMs: MINUTE, limit: 60 },
};

const keyFor = (req) => (req.apsUser?.id ? `user:${req.apsUser.id}` : `ip:${ipKeyGenerator(req.ip)}`);

let limiters = null;

const build = (redisClient) =>
  Object.fromEntries(
    Object.entries(POLICIES).map(([name, policy]) => [
      name,
      rateLimit({
        ...policy,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: keyFor,
        message: { error: 'Too many requests. Try again in a moment.' },
        // Shared counters across instances when Redis is connected.
        store: redisClient
          ? new RedisStore({
              prefix: `bimworx:rl:${name}:`,
              sendCommand: (...args) => redisClient.sendCommand(args),
            })
          : undefined,
      }),
    ]),
  );

/**
 * Creates the limiters once the storage is known (createApp). Without a Redis
 * client the counters are per process.
 */
export const configureRateLimits = ({ redisClient } = {}) => {
  limiters = build(redisClient);
};

/**
 * Route middleware for one policy. Resolved per request so routers can be
 * declared at import time, before createApp configures the store.
 * @param {keyof typeof POLICIES} name
 */
export const limit = (name) => {
  if (!POLICIES[name]) throw new Error(`Unknown rate limit policy: ${name}`);
  return (req, res, next) => {
    limiters ??= build();
    return limiters[name](req, res, next);
  };
};
