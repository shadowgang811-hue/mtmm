PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS market_products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 100),
  category TEXT NOT NULL CHECK(length(category) BETWEEN 2 AND 40),
  unit TEXT NOT NULL CHECK(length(unit) BETWEEN 1 AND 50),
  price INTEGER NOT NULL CHECK(price > 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
  description TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_market_products_store_status ON market_products(store_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_market_products_category_status ON market_products(category, status, created_at);

CREATE TABLE IF NOT EXISTS market_orders (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  total_amount INTEGER NOT NULL CHECK(total_amount >= 0),
  status TEXT NOT NULL DEFAULT 'received',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS market_order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES market_orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES market_products(id) ON DELETE SET NULL,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  unit_price INTEGER NOT NULL CHECK(unit_price > 0),
  quantity INTEGER NOT NULL CHECK(quantity > 0)
);
CREATE INDEX IF NOT EXISTS idx_market_order_items_store ON market_order_items(store_id, order_id);
CREATE INDEX IF NOT EXISTS idx_market_order_items_order ON market_order_items(order_id);
