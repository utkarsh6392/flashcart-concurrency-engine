const Redis = require('ioredis');

const STOCK_KEY_PREFIX = 'flashcart:stock:';

const redis = new Redis({
  host: process.env.REDIS_HOST || 'redis',
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  retryStrategy(times) {
    return Math.min(times * 100, 2000);
  }
});

redis.on('error', (err) => {
  console.error('[redis] connection error:', err.message);
});

/**
 * Atomic inventory reservation executed inside Redis's single-threaded event loop.
 * Returns:
 *   -2 : key not present in Redis (cache miss)
 *   -1 : inventory already exhausted (sold out)
 *  >=0 : remaining stock after successful atomic decrement
 */
const ATOMIC_DECREMENT_LUA = `
  local current = redis.call('GET', KEYS[1])
  if not current then
    return -2
  end
  local stock = tonumber(current)
  if stock <= 0 then
    return -1
  end
  return redis.call('DECR', KEYS[1])
`;

redis.defineCommand('atomicReserveStock', {
  numberOfKeys: 1,
  lua: ATOMIC_DECREMENT_LUA
});

function stockKey(itemId) {
  return `${STOCK_KEY_PREFIX}${itemId}`;
}

async function checkRedisHealth() {
  const start = process.hrtime.bigint();
  try {
    const pong = await redis.ping();
    const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
    return {
      status: pong === 'PONG' ? 'connected' : 'degraded',
      latencyMs: Number(latencyMs.toFixed(2))
    };
  } catch (err) {
    return { status: 'error', error: err.message };
  }
}

async function hydrateStockIfMissing(items) {
  const pipeline = redis.pipeline();
  for (const item of items) {
    pipeline.setnx(stockKey(item.id), String(item.stock));
  }
  await pipeline.exec();
}

async function overwriteStockInRedis(items) {
  const pipeline = redis.pipeline();
  for (const item of items) {
    pipeline.set(stockKey(item.id), String(item.stock));
  }
  await pipeline.exec();
}

async function getStocksFromRedis(itemIds) {
  if (!itemIds.length) return [];
  return redis.mget(itemIds.map(stockKey));
}

async function reserveOneUnit(itemId) {
  return redis.atomicReserveStock(stockKey(itemId));
}

async function releaseOneUnit(itemId) {
  return redis.incr(stockKey(itemId));
}

module.exports = {
  redis,
  stockKey,
  checkRedisHealth,
  hydrateStockIfMissing,
  overwriteStockInRedis,
  getStocksFromRedis,
  reserveOneUnit,
  releaseOneUnit
};