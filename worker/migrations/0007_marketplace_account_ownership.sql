-- Give every marketplace listing an explicit seller account owner.
-- Chairperson-created listings belong to the store account; trader and committee
-- member listings belong to the individual user account. Preserve existing rows.
ALTER TABLE market_products ADD COLUMN owner_type TEXT;
ALTER TABLE market_products ADD COLUMN owner_id TEXT;

UPDATE market_products
SET owner_type = CASE
      WHEN EXISTS (
        SELECT 1 FROM store_members sm
        WHERE sm.store_id = market_products.store_id
          AND sm.user_id = market_products.created_by
          AND sm.role = 'chairperson'
          AND sm.status = 'active'
      ) THEN 'store'
      ELSE 'user'
    END,
    owner_id = CASE
      WHEN EXISTS (
        SELECT 1 FROM store_members sm
        WHERE sm.store_id = market_products.store_id
          AND sm.user_id = market_products.created_by
          AND sm.role = 'chairperson'
          AND sm.status = 'active'
      ) THEN market_products.store_id
      ELSE market_products.created_by
    END;

CREATE INDEX IF NOT EXISTS idx_market_products_owner_status
  ON market_products(owner_type, owner_id, status, created_at);

ALTER TABLE market_order_items ADD COLUMN owner_type TEXT;
ALTER TABLE market_order_items ADD COLUMN owner_id TEXT;

UPDATE market_order_items
SET owner_type = (
      SELECT p.owner_type FROM market_products p
      WHERE p.id = market_order_items.product_id
    ),
    owner_id = (
      SELECT p.owner_id FROM market_products p
      WHERE p.id = market_order_items.product_id
    )
WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_market_order_items_owner
  ON market_order_items(owner_type, owner_id, order_id);
