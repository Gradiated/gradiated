-- Production training price list. Replaces pv_training_2026_11_30_v2_placeholder
-- with non-placeholder per-million-token training prices (placeholder = false)
-- while carrying over all inference: SKUs used for eval estimates and judges.
INSERT INTO "price_lists" ("id", "product", "effective_at", "placeholder")
VALUES ('pv_training_2026_12_10', 'training', '2026-12-10T00:00:00Z', false);
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
SELECT 'pv_training_2026_12_10', "sku", "unit", "price_nano_usd_per_million"
FROM "price_list_items"
WHERE "price_list_id" = 'pv_training_2026_11_30_v2_placeholder'
  AND "sku" LIKE 'inference:%';
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
VALUES
  ('pv_training_2026_12_10', 'train:qwen/qwen3-0.6b', 'token', 100000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3-1.7b', 'token', 200000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3-4b', 'token', 300000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3-8b', 'token', 500000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3-14b', 'token', 800000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3-32b', 'token', 1500000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3.5-0.8b', 'token', 200000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3.5-2b', 'token', 400000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3.5-4b', 'token', 800000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3.5-9b', 'token', 1500000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3.6-35b-a3b', 'token', 1200000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3.8-27b', 'token', 4200000000),
  ('pv_training_2026_12_10', 'train:google/gemma-4-e2b-it', 'token', 400000000),
  ('pv_training_2026_12_10', 'train:google/gemma-4-e4b-it', 'token', 800000000),
  ('pv_training_2026_12_10', 'train:google/gemma-4-12b-it', 'token', 2000000000),
  ('pv_training_2026_12_10', 'train:google/gemma-4-26b-a4b-it', 'token', 1200000000),
  ('pv_training_2026_12_10', 'train:google/gemma-4-31b-it', 'token', 4800000000),
  ('pv_training_2026_12_10', 'train:gradiated/linden-1', 'token', 500000000),
  ('pv_training_2026_12_10', 'train:baai/bge-small-en-v1.5', 'token', 100000000),
  ('pv_training_2026_12_10', 'train:baai/bge-base-en-v1.5', 'token', 100000000),
  ('pv_training_2026_12_10', 'train:baai/bge-large-en-v1.5', 'token', 200000000),
  ('pv_training_2026_12_10', 'train:baai/bge-m3', 'token', 200000000),
  ('pv_training_2026_12_10', 'train:nomic-ai/nomic-embed-text-v1.5', 'token', 100000000),
  ('pv_training_2026_12_10', 'train:qwen/qwen3-embedding-0.6b', 'token', 200000000);
