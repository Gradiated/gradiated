-- Production training prices (placeholder = false). Replaces pv_training_2026_12_10
-- with a new immutable version carrying over all inference: SKUs and only the 6
-- production-supported trainable models (Qwen3.5 0.8B/2B/4B/9B, Qwen3.8 27B, and
-- gradiated/linden-1). Historical price-list versions remain intact for in-flight billing.
INSERT INTO "price_lists" ("id", "product", "effective_at", "placeholder")
VALUES ('pv_training_2026_12_10_v2', 'training', '2026-12-10T12:00:00Z', false);
--> statement-breakpoint
INSERT INTO "price_list_items" ("price_list_id", "sku", "unit", "price_nano_usd_per_million")
SELECT 'pv_training_2026_12_10_v2', "sku", "unit", "price_nano_usd_per_million"
FROM "price_list_items"
WHERE "price_list_id" = 'pv_training_2026_12_10'
  AND (
    "sku" LIKE 'inference:%'
    OR "sku" IN (
      'train:qwen/qwen3.5-0.8b',
      'train:qwen/qwen3.5-2b',
      'train:qwen/qwen3.5-4b',
      'train:qwen/qwen3.5-9b',
      'train:qwen/qwen3.8-27b',
      'train:gradiated/linden-1'
    )
  );
