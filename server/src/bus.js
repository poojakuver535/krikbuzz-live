// The event bus and the rate limiter. With REDIS_URL they are shared by every
// server instance; without it they live in this process.
import { randomUUID } from 'node:crypto';

const CHANNEL = 'krikbuzz:events';

export async function openBus(redisUrl) {
  return redisUrl ? openRedisBus(redisUrl) : openLocalBus();
}

function openLocalBus() {
  const listeners = new Set();
  const hits = new Map(); // key -> timestamps inside the window
  const sweep = setInterval(() => {
    for (const [key, entry] of hits) if (entry.until < Date.now()) hits.delete(key);
  }, 60_000);
  sweep.unref();
  return {
    async publish(event) {
      for (const listener of listeners) listener(event);
    },
    subscribe: (listener) => listeners.add(listener),
    /** Sliding window. Returns 0 if allowed, otherwise milliseconds to wait. */
    async limit(key, max, windowMs) {
      const now = Date.now();
      const times = (hits.get(key)?.times ?? []).filter((time) => time > now - windowMs);
      if (times.length >= max) return times[0] + windowMs - now;
      times.push(now);
      hits.set(key, { times, until: now + windowMs });
      return 0;
    },
    async close() {
      clearInterval(sweep);
    },
  };
}

// The same sliding window as above, as one atomic step inside Redis.
const LIMIT_SCRIPT = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, tonumber(oldest[2]) + window - now)
end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return 0`;

async function openRedisBus(redisUrl) {
  const { Redis } = await import('ioredis');
  // No offline queue: if Redis is down, fail at once and use the local path.
  const options = { maxRetriesPerRequest: 1, commandTimeout: 500, enableOfflineQueue: false };
  const commands = new Redis(redisUrl, options);
  const subscriber = new Redis(redisUrl, { maxRetriesPerRequest: null });
  for (const client of [commands, subscriber]) {
    client.on('error', (error) => console.error('redis:', error.message));
  }
  const local = openLocalBus();
  subscriber.on('message', (_channel, message) => local.publish(JSON.parse(message)));
  // Not awaited: the app must start, and serve its own fans, without Redis too.
  subscriber.subscribe(CHANNEL).catch((error) => console.error('redis:', error.message));
  return {
    // Our own events come back to us through the subscription. If Redis is down
    // we still serve our own fans; other instances repair the gap from Postgres.
    async publish(event) {
      try {
        await commands.publish(CHANNEL, JSON.stringify(event));
      } catch {
        await local.publish(event);
      }
    },
    subscribe: local.subscribe,
    async limit(key, max, windowMs) {
      try {
        return await commands.eval(LIMIT_SCRIPT, 1, `limit:${key}`, max, windowMs, randomUUID());
      } catch {
        return local.limit(key, max, windowMs);
      }
    },
    async close() {
      commands.disconnect();
      subscriber.disconnect();
      await local.close();
    },
  };
}
