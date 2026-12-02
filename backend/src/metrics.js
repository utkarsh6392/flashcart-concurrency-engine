const client = require('prom-client');

const register = new client.Registry();

client.collectDefaultMetrics({
  register,
  prefix: 'flashcart_nodejs_'
});

const httpRequestsTotal = new client.Counter({
  name: 'flashcart_http_requests_total',
  help: 'Total HTTP requests served by FlashCart API nodes',
  labelNames: ['method', 'route', 'status_code', 'node'],
  registers: [register]
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'flashcart_http_request_duration_seconds',
  help: 'HTTP API request latency in seconds',
  labelNames: ['method', 'route', 'status_code', 'node'],
  buckets: [0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0],
  registers: [register]
});

const ordersConfirmedTotal = new client.Counter({
  name: 'flashcart_orders_confirmed_total',
  help: 'Total confirmed flash-sale orders persisted to PostgreSQL',
  labelNames: ['item_id', 'node'],
  registers: [register]
});

const ordersRejectedTotal = new client.Counter({
  name: 'flashcart_orders_rejected_total',
  help: 'Total rejected purchase attempts (e.g., sold out)',
  labelNames: ['item_id', 'reason', 'node'],
  registers: [register]
});

const redisCacheOperationsTotal = new client.Counter({
  name: 'flashcart_redis_cache_operations_total',
  help: 'Redis inventory cache hits and misses',
  labelNames: ['result', 'node'],
  registers: [register]
});

module.exports = {
  register,
  httpRequestsTotal,
  httpRequestDurationSeconds,
  ordersConfirmedTotal,
  ordersRejectedTotal,
  redisCacheOperationsTotal
};