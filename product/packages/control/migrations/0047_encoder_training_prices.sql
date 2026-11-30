-- PLACEHOLDER PRICES. Replaces pv_training_2026_11_30_placeholder with a new
-- immutable version that carries over all existing train: and inference: SKUs
-- and adds train: SKUs for grad's built-in encoder base models (BGE, Nomic
-- Embed, Qwen3-Embedding), scaled by model size from grad's catalog defaults.
INSERT INTO "price_lists" ("id", "product", "effective_at", "placeholder")
VALUES ('pv_training_2026_11_30_v2_placeholder', 'training', '2026-11-30T12:00:00Z', true);
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
SELECT 'pv_training_2026_11_30_v2_placeholder', "sku", "unit", "price_nano_usd_per_million"
FROM "price_list_items"
WHERE "price_list_id" = 'pv_training_2026_11_30_placeholder';
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
VALUES
  ('pv_training_2026_11_30_v2_placeholder', 'train:baai/bge-base-en-v1.5', 'token', 100000000),
  ('pv_training_2026_11_30_v2_placeholder', 'train:baai/bge-large-en-v1.5', 'token', 150000000),
  ('pv_training_2026_11_30_v2_placeholder', 'train:baai/bge-m3', 'token', 200000000),
  ('pv_training_2026_11_30_v2_placeholder', 'train:nomic-ai/nomic-embed-text-v1.5', 'token', 100000000),
  ('pv_training_2026_11_30_v2_placeholder', 'train:qwen/qwen3-embedding-0.6b', 'token', 200000000);
