const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.POSTGRES_HOST || 'database',
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB || 'flashcart',
  user: process.env.POSTGRES_USER || 'flashcart',
  password: process.env.POSTGRES_PASSWORD || 'flashcart_secret_2026',
  max: 25,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

pool.on('error', (err) => {
  console.error('[postgres] unexpected idle client error:', err.message);
});

async function checkPostgresHealth() {
  const start = process.hrtime.bigint();
  try {
    await pool.query('SELECT 1');
    const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
    return { status: 'connected', latencyMs: Number(latencyMs.toFixed(2)) };
  } catch (err) {
    return { status: 'error', error: err.message };
  }
}

async function getAllItemsFromDb() {
  const { rows } = await pool.query(
    `SELECT id, name, category, price_cents, initial_stock, stock, display_order
     FROM items
     ORDER BY display_order ASC, id ASC`
  );
  return rows;
}

async function getItemByIdFromDb(itemId) {
  const { rows } = await pool.query(
    `SELECT id, name, category, price_cents, initial_stock, stock
     FROM items
     WHERE id = $1`,
    [itemId]
  );
  return rows[0] || null;
}

async function recordConfirmedOrder({ itemId, userId, requestId, handledBy }) {
  const { rows } = await pool.query(
    `WITH updated_item AS (
       UPDATE items
       SET stock = GREATEST(stock - 1, 0), updated_at = NOW()
       WHERE id = $1
       RETURNING id, name
     )
     INSERT INTO orders (item_id, item_name, user_id, request_id, handled_by)
     SELECT id, name, $2, $3, $4 FROM updated_item
     RETURNING id, item_id, item_name, user_id, request_id, handled_by, created_at`,
    [itemId, userId, requestId, handledBy]
  );
  return rows[0] || null;
}

async function getRecentOrders(limit = 100) {
  const [ordersRes, countRes] = await Promise.all([
    pool.query(
      `SELECT id, item_id, item_name, user_id, request_id, handled_by, created_at
       FROM orders
       ORDER BY created_at DESC, id DESC
       LIMIT $1`,
      [limit]
    ),
    pool.query('SELECT COUNT(*)::int AS total FROM orders')
  ]);

  return {
    orders: ordersRes.rows,
    totalCount: countRes.rows[0].total
  };
}

async function resetInventoryInDb() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE TABLE orders RESTART IDENTITY');
    await client.query('UPDATE items SET stock = initial_stock, updated_at = NOW()');
    const { rows } = await client.query(
      `SELECT id, name, category, price_cents, initial_stock, stock, display_order
       FROM items
       ORDER BY display_order ASC, id ASC`
    );
    await client.query('COMMIT');
    return rows;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  checkPostgresHealth,
  getAllItemsFromDb,
  getItemByIdFromDb,
  recordConfirmedOrder,
  getRecentOrders,
  resetInventoryInDb
};