/**
 * Small key-value store for server-side state that must not live in the
 * cookie session (upload progress, translation ownership).
 *
 * The interface is the subset of the node-redis client the app uses, so in
 * production the connected Redis client is passed straight to setKvStore().
 * Without Redis (development, tests) an in-process store with the same
 * semantics is used: it does not survive restarts and is not shared between
 * instances.
 *
 *   get(key) → string | null
 *   set(key, value, { EX }?)        EX = TTL in seconds
 *   del(key | key[])
 *   hSet(key, { field: value })
 *   hGet(key, field) → string | null
 *   hGetAll(key) → { field: value }
 *   expire(key, seconds)
 */

const SWEEP_INTERVAL_MS = 60_000;

export const createMemoryKvStore = () => {
  const entries = new Map(); // key -> { value: string | Map, expiresAt: number | null }

  const live = (key) => {
    const entry = entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      entries.delete(key);
      return null;
    }
    return entry;
  };

  const sweep = setInterval(() => {
    for (const key of entries.keys()) live(key);
  }, SWEEP_INTERVAL_MS);
  sweep.unref?.();

  const hash = (key) => {
    const entry = live(key);
    if (entry && entry.value instanceof Map) return entry;
    const created = { value: new Map(), expiresAt: entry?.expiresAt ?? null };
    entries.set(key, created);
    return created;
  };

  return {
    async get(key) {
      const entry = live(key);
      return entry && typeof entry.value === 'string' ? entry.value : null;
    },
    async set(key, value, options = {}) {
      const ttl = Number(options.EX);
      entries.set(key, {
        value: String(value),
        expiresAt: ttl > 0 ? Date.now() + ttl * 1000 : null,
      });
      return 'OK';
    },
    async del(keys) {
      let removed = 0;
      for (const key of [keys].flat()) {
        if (entries.delete(key)) removed += 1;
      }
      return removed;
    },
    async hSet(key, fields) {
      const entry = hash(key);
      for (const [field, value] of Object.entries(fields)) {
        entry.value.set(String(field), String(value));
      }
      return Object.keys(fields).length;
    },
    async hGet(key, field) {
      const entry = live(key);
      if (!entry || !(entry.value instanceof Map)) return null;
      return entry.value.get(String(field)) ?? null;
    },
    async hGetAll(key) {
      const entry = live(key);
      if (!entry || !(entry.value instanceof Map)) return {};
      return Object.fromEntries(entry.value);
    },
    async expire(key, seconds) {
      const entry = live(key);
      if (!entry) return 0;
      entry.expiresAt = Date.now() + Number(seconds) * 1000;
      return 1;
    },
  };
};

let store = createMemoryKvStore();

/** Replaces the process-wide store (index.js passes the Redis client here). */
export const setKvStore = (next) => {
  store = next;
};

export const kv = () => store;

export const getJson = async (key) => {
  const raw = await store.get(key);
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

export const setJson = (key, value, ttlSeconds) =>
  store.set(key, JSON.stringify(value), ttlSeconds ? { EX: ttlSeconds } : undefined);
