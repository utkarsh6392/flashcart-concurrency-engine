const os = require('os');
const crypto = require('crypto');
const express = require('express');

const {
  pool,
  checkPostgresHealth,
  getAllItemsFromDb,
  getItemByIdFromDb,
  recordConfirmedOrder,
  getRecentOrders,
  resetInventoryInDb
} = require('./db');

const {
  redis,
  stockKey,
  checkRedisHealth,
  hydrateStockIfMissing,
  overwriteStockInRedis,
  getStocksFromRedis,
  reserveOneUnit,
  releaseOneUnit
} = require('./redis');

const {
  register,
  httpRequestsTotal,
  httpRequestDurationSeconds,
  ordersConfirmedTotal,
  ordersRejectedTotal,
  redisCacheOperationsTotal
} = require('./metrics');

const PORT = Number(process.env.PORT || 3000);
const NODE_NAME = process.env.NODE_NAME || os.hostname();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

function normalizeRoute(req) {
  if (req.baseUrl || req.route?.path) {
    return `${req.baseUrl}${req.route.path}`;
  }
  if (req.path.startsWith('/api/buy/')) return '/api/buy/:itemId';
  return req.path;
}

// Attach node identity header and capture Prometheus request telemetry
app.use((req, res, next) => {
  res.setHeader('X-Served-By', NODE_NAME);

  if (req.path === '/metrics') {
    return next();
  }

  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    const route = normalizeRoute(req);
    const labels = {
      method: req.method,
      route,
      status_code: String(res.statusCode),
      node: NODE_NAME
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, durationSeconds);
  });

  next();
});

app.get('/metrics', async (_req, res) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    res.status(500).end(err.message);
  }
});

app.get('/api/health', async (_req, res) => {
  const [postgres, redisStatus] = await Promise.all([
    checkPostgresHealth(),
    checkRedisHealth()
  ]);

  const healthy =
    postgres.status === 'connected' && redisStatus.status === 'connected';

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'healthy' : 'degraded',
    node: NODE_NAME,
    handledBy: NODE_NAME,
    services: {
      postgres,
      redis: redisStatus
    },
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

app.get('/api/items', async (_req, res) => {
  try {
    const dbItems = await getAllItemsFromDb();
    const cachedStocks = await getStocksFromRedis(dbItems.map((i) => i.id));

    const items = [];
    const missingItems = [];

    dbItems.forEach((item, idx) => {
      const raw = cachedStocks[idx];
      if (raw !== null && raw !== undefined) {
        redisCacheOperationsTotal.inc({ result: 'hit', node: NODE_NAME });
        items.push({
          id: item.id,
          name: item.name,
          category: item.category,
          priceCents: item.price_cents,
          initialStock: item.initial_stock,
          stock: Math.max(0, Number.parseInt(raw, 10))
        });
      } else {
        redisCacheOperationsTotal.inc({ result: 'miss', node: NODE_NAME });
        missingItems.push(item);
        items.push({
          id: item.id,
          name: item.name,
          category: item.category,
          priceCents: item.price_cents,
          initialStock: item.initial_stock,
          stock: item.stock
        });
      }
    });

    if (missingItems.length > 0) {
      await hydrateStockIfMissing(missingItems);
    }

    res.json({
      items,
      handledBy: NODE_NAME,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error(`[${NODE_NAME}] GET /api/items error:`, err.message);
    res.status(500).json({
      error: 'Failed to retrieve inventory',
      handledBy: NODE_NAME
    });
  }
});

app.post('/api/buy/:itemId', async (req, res) => {
  const { itemId } = req.params;
  const userId =
    typeof req.body?.userId === 'string' && req.body.userId.trim()
      ? req.body.userId.trim().slice(0, 64)
      : `usr-${crypto.randomBytes(3).toString('hex')}`;
  const requestId =
    typeof req.body?.requestId === 'string' && req.body.requestId.trim()
      ? req.body.requestId.trim().slice(0, 64)
      : `req-${crypto.randomBytes(4).toString('hex')}`;

  try {
    let remaining = await reserveOneUnit(itemId);

    if (remaining === -2) {
      // Cache miss: verify item exists in PostgreSQL and hydrate Redis atomically
      redisCacheOperationsTotal.inc({ result: 'miss', node: NODE_NAME });
      const dbItem = await getItemByIdFromDb(itemId);
      if (!dbItem) {
        ordersRejectedTotal.inc({
          item_id: itemId,
          reason: 'not_found',
          node: NODE_NAME
        });
        return res.status(404).json({
          status: 'not_found',
          message: 'Item does not exist',
          itemId,
          handledBy: NODE_NAME
        });
      }

      await redis.setnx(stockKey(dbItem.id), String(dbItem.stock));
      remaining = await reserveOneUnit(itemId);
    } else {
      redisCacheOperationsTotal.inc({ result: 'hit', node: NODE_NAME });
    }

    if (remaining === -1) {
      ordersRejectedTotal.inc({
        item_id: itemId,
        reason: 'sold_out',
        node: NODE_NAME
      });
      return res.status(409).json({
        status: 'sold_out',
        message: 'Inventory exhausted',
        itemId,
        remainingStock: 0,
        handledBy: NODE_NAME
      });
    }

    try {
      const order = await recordConfirmedOrder({
        itemId,
        userId,
        requestId,
        handledBy: NODE_NAME
      });

      ordersConfirmedTotal.inc({ item_id: itemId, node: NODE_NAME });

      return res.status(201).json({
        status: 'confirmed',
        order,
        remainingStock: remaining,
        handledBy: NODE_NAME
      });
    } catch (dbErr) {
      // Compensating action: return reserved unit to Redis if DB write fails
      await releaseOneUnit(itemId);
      throw dbErr;
    }
  } catch (err) {
    console.error(`[${NODE_NAME}] POST /api/buy/${itemId} error:`, err.message);
    return res.status(500).json({
      status: 'error',
      message: 'Purchase processing failed',
      handledBy: NODE_NAME
    });
  }
});

app.get('/api/orders', async (req, res) => {
  try {
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 200)
      : 100;

    const { orders, totalCount } = await getRecentOrders(limit);
    res.json({
      orders,
      totalCount,
      handledBy: NODE_NAME
    });
  } catch (err) {
    console.error(`[${NODE_NAME}] GET /api/orders error:`, err.message);
    res.status(500).json({
      error: 'Failed to retrieve orders',
      handledBy: NODE_NAME
    });
  }
});

app.post('/api/reset', async (_req, res) => {
  try {
    const items = await resetInventoryInDb();
    await overwriteStockInRedis(items);

    res.json({
      status: 'reset_complete',
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        priceCents: item.price_cents,
        initialStock: item.initial_stock,
        stock: item.stock
      })),
      handledBy: NODE_NAME,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error(`[${NODE_NAME}] POST /api/reset error:`, err.message);
    res.status(500).json({
      error: 'Failed to reset inventory',
      handledBy: NODE_NAME
    });
  }
});

async function bootstrap() {
  const items = await getAllItemsFromDb();
  await hydrateStockIfMissing(items);

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[${NODE_NAME}] listening on port ${PORT}`);
  });

  const shutdown = async (signal) => {
    console.log(`[${NODE_NAME}] received ${signal}, shutting down gracefully`);
    server.close(async () => {
      await Promise.allSettled([pool.end(), redis.quit()]);
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error(`[${NODE_NAME}] failed to start:`, err);
  process.exit(1);
});