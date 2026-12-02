CREATE TABLE IF NOT EXISTS items (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(64) NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  initial_stock INTEGER NOT NULL CHECK (initial_stock >= 0),
  stock INTEGER NOT NULL CHECK (stock >= 0),
  display_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  item_id VARCHAR(64) NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  item_name VARCHAR(120) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  handled_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_item_id ON orders (item_id);

INSERT INTO items (id, name, category, price_cents, initial_stock, stock, display_order)
VALUES
  ('iphone-16-pro', 'iPhone 16 Pro', 'Hardware', 99900, 10, 10, 1),
  ('coldplay-vip', 'Coldplay VIP Pass', 'Ticketing', 45000, 15, 15, 2),
  ('ps5-pro-limited', 'PS5 Pro Limited', 'Gaming', 69900, 5, 5, 3)
ON CONFLICT (id) DO NOTHING;