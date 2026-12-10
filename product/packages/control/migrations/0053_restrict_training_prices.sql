-- PLACEHOLDER PRICES. Replaces pv_training_2026_11_30_v2_placeholder with a new
-- immutable version that carries over all existing inference: SKUs and restricts
-- active train: SKUs to the 6 production-supported trainable base models
-- (Qwen3.5 0.8B/2B/4B/9B, Qwen3.8 27B, and gradiated/linden-1). Historical
-- price-list versions remain intact for in-flight billing.
INSERT INTO "price_lists" ("id", "product", "effective_at", "placeholder")
VALUES ('pv_training_2026_11_30_v3_placeholder', 'training', '2026-11-30T18:00:00Z', true);
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
SELECT 'pv_training_2026_11_30_v3_placeholder', "sku", "unit", "price_nano_usd_per_million"
FROM "price_list_items"
WHERE "price_list_id" = 'pv_training_2026_11_30_v2_placeholder'
  AND "sku" LIKE 'inference:%';
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
VALUES
  ('pv_training_2026_11_30_v3_placeholder', 'train:qwen/qwen3.5-0.8b', 'token', 150000000),
  ('pv_training_2026_11_30_v3_placeholder', 'train:qwen/qwen3.5-2b', 'token', 220000000),
  ('pv_training_2026_11_30_v3_placeholder', 'train:qwen/qwen3.5-4b', 'token', 300000000),
  ('pv_training_2026_11_30_v3_placeholder', 'train:qwen/qwen3.5-9b', 'token', 450000000),
  ('pv_training_2026_11_30_v3_placeholder', 'train:qwen/qwen3.8-27b', 'token', 1000000000),
  ('pv_training_2026_11_30_v3_placeholder', 'train:gradiated/linden-1', 'token', 200000000);
