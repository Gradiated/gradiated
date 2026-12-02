-- PLACEHOLDER PRICES. Replaces pv_training_2026_11_27_placeholder with a new
-- immutable version that carries over all existing train: and inference: SKUs
-- and adds train: SKUs for grad's built-in multimodal base models (Qwen3.5,
-- Qwen3.6, Qwen3.8, Gemma 4), scaled by model size from grad's catalog defaults.
INSERT INTO "price_lists" ("id", "product", "effective_at", "placeholder")
VALUES ('pv_training_2026_11_30_placeholder', 'training', '2026-11-30T00:00:00Z', true);
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
SELECT 'pv_training_2026_11_30_placeholder', "sku", "unit", "price_nano_usd_per_million"
FROM "price_list_items"
WHERE "price_list_id" = 'pv_training_2026_11_27_placeholder';
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
VALUES
  ('pv_training_2026_11_30_placeholder', 'train:qwen/qwen3.5-0.8b', 'token', 150000000),
  ('pv_training_2026_11_30_placeholder', 'train:qwen/qwen3.5-2b', 'token', 220000000),
  ('pv_training_2026_11_30_placeholder', 'train:qwen/qwen3.5-4b', 'token', 300000000),
  ('pv_training_2026_11_30_placeholder', 'train:qwen/qwen3.5-9b', 'token', 450000000),
  ('pv_training_2026_11_30_placeholder', 'train:qwen/qwen3.8-27b', 'token', 1000000000),
  ('pv_training_2026_11_30_placeholder', 'train:qwen/qwen3.6-35b-a3b', 'token', 1200000000),
  ('pv_training_2026_11_30_placeholder', 'train:google/gemma-4-e2b-it', 'token', 220000000),
  ('pv_training_2026_11_30_placeholder', 'train:google/gemma-4-e4b-it', 'token', 300000000),
  ('pv_training_2026_11_30_placeholder', 'train:google/gemma-4-12b-it', 'token', 600000000),
  ('pv_training_2026_11_30_placeholder', 'train:google/gemma-4-26b-a4b-it', 'token', 900000000),
  ('pv_training_2026_11_30_placeholder', 'train:google/gemma-4-31b-it', 'token', 1200000000);
