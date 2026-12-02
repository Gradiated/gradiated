/* What each problem `code` grad-server answers with means, and what to do.
   The codes and statuses come from the server (generated/error-codes.json);
   a test fails when the server gains a code this file doesn't explain. */

export type ErrorArea =
  | "Requests and auth"
  | "Datasets and imports"
  | "Runs and recipes"
  | "Trainers"
  | "Media and multimodal"
  | "Checkpoints and artifacts"
  | "Evals and scoring"
  | "Integrations and sources"
  | "Server and capacity"
  | "Gradiated Cloud";

export type ErrorDoc = { area: ErrorArea; means: string; fix?: string };

const req = "Requests and auth" as const;
const data = "Datasets and imports" as const;
const runs = "Runs and recipes" as const;
const trainers = "Trainers" as const;
const media = "Media and multimodal" as const;
const art = "Checkpoints and artifacts" as const;
const evals = "Evals and scoring" as const;
const src = "Integrations and sources" as const;
const server = "Server and capacity" as const;
const cloud = "Gradiated Cloud" as const;

export const ERROR_DOCS: Record<string, ErrorDoc> = {
  /* -- requests and auth -- */
  malformed_request: {
    area: req,
    means: "The body isn't valid JSON.",
    fix: "Send `Content-Type: application/json` with a JSON body. The SDKs never send this.",
  },
  validation_error: {
    area: req,
    means:
      "A field is missing, has the wrong type or is out of range. `detail` names each one with its path, separated by `; ` (`recipe.epochs: Too small: expected number to be >=1`).",
    fix: "Fix the fields `detail` names and compare with the endpoint in the [API reference](/docs/reference/training-api/). The SDKs raise `ValidationError` with those fields parsed: `.errors` in Python, `fieldErrors` in TypeScript, `FieldErrors` in Go.",
  },
  unknown_field: {
    area: req,
    means:
      "The body has a field the endpoint doesn't take, usually a typo. Request bodies are strict, nested objects included. `detail` names the field's path and the closest match (`recipe.adapter.merge_on_exprot: unknown field (did you mean 'merge_on_export'?)`) or lists valid fields at that level.",
    fix: "Rename or remove the field as suggested; see the [API reference](/docs/reference/training-api/). Free-form maps (`metadata`, `pricing`, score maps, and record contents) accept any key. SDKs raise `ValidationError` and the CLI catches the same typos before sending.",
  },
  unauthorized: {
    area: req,
    means: "No API key, or the key is unknown, revoked or expired.",
    fix: "Send `Authorization: Bearer <key>`. The SDKs and CLI read `GRADIATED_API_KEY` or the profile `GRADIATED_PROFILE` names; `grad config` shows which one they use.",
  },
  forbidden: {
    area: req,
    means:
      "The key lacks the scope this endpoint needs; the message names it. Naming an integration also needs `integrations:read`.",
    fix: "Create a key with that scope (`grad keys create --scopes ...`) or use an `admin` key. See [API key scopes](/docs/api-reference/#api-key-scopes).",
  },
  host_not_allowed: {
    area: req,
    means:
      "`AUTH_MODE=none` only: the request's `Host` is a public DNS name, which could be a DNS-rebinding page.",
    fix: "Reach the server by `localhost`, an IP or a compose service name, or serve the domain with `AUTH_MODE=api_key`.",
  },
  cross_site_request: {
    area: req,
    means:
      "`AUTH_MODE=none` only: a browser request from another site, which would act as the platform admin.",
    fix: "Add the page's origin to `GRAD_CORS_ORIGINS`, or run with `AUTH_MODE=api_key`.",
  },
  route_not_found: {
    area: req,
    means: "No route matches the method and path.",
    fix: "Check the base URL: grad-server serves `/v1/...` on port 8787 (`grad local up` publishes 18787).",
  },
  invalid_cursor: {
    area: req,
    means: "The `cursor` isn't one this list returned.",
    fix: "Pass `next_cursor` (or `tail_cursor` for metrics) back unchanged; start over without a cursor.",
  },
  idempotency_key_invalid: {
    area: req,
    means: "`Idempotency-Key` isn't 1 to 255 visible ASCII characters.",
    fix: "Send a UUID. The SDKs send one on every POST.",
  },
  idempotency_key_reused: {
    area: req,
    means: "This `Idempotency-Key` was used before with a different body.",
    fix: "Use a new key for a new request; reuse a key only to retry the same request.",
  },
  idempotency_replay_unavailable: {
    area: req,
    means:
      "A retried `POST /v1/keys` with the same key: the first request created the key, and its secret is shown only once.",
    fix: "List the keys to find it, or revoke it and create a new one.",
  },
  payload_too_large: {
    area: req,
    means: "The JSON body is over 32 MiB.",
    fix: "Push records in smaller batches (the SDKs send 8-16 MiB), or upload a file with `POST /v1/uploads` and import it.",
  },
  too_many_streams: {
    area: req,
    means: "This key already holds the most open event streams (SSE) it may.",
    fix: "Close a stream, or poll the JSON page with `tail_cursor` instead.",
  },
  key_not_found: {
    area: req,
    means: "No API key with this id in the workspace.",
  },
  invalid_period: {
    area: req,
    means: "A usage period is empty: `from` must be before `to`.",
  },
  workspace_suspended: {
    area: req,
    means:
      "The workspace is suspended: it can't start new jobs, and running jobs stop at their next checkpoint.",
    fix: "Contact the workspace's admin, or Gradiated support on Gradiated Cloud.",
  },
  workspace_deleted: {
    area: req,
    means: "The workspace was deleted and its data is being removed.",
  },

  /* -- datasets and imports -- */
  dataset_not_found: {
    area: data,
    means: "No dataset with this name in the workspace.",
    fix: "`grad datasets list` shows the names; `datasets.push()` creates a dataset as it pushes.",
  },
  dataset_exists: {
    area: data,
    means:
      "A dataset with this name already exists (or, for a filter, the name belongs to another dataset).",
    fix: "Push to it instead of creating it, or pick another name.",
  },
  dataset_in_use: {
    area: data,
    means:
      "The dataset cannot be deleted while referenced by runs, evals, sources, or an active import; `detail` names the referencing resource.",
    fix: "Wait for active imports to finish, or remove referencing sources before deleting the dataset.",
  },
  dataset_version_not_found: {
    area: data,
    means:
      "The dataset has no such version; the message names its current version.",
  },
  dataset_part_missing: {
    area: data,
    means:
      "Part of this dataset version is missing from object storage (the bucket was lost, or restored from a backup older than the database), so its records can't be read. Retrying won't help.",
    fix: "Push or import the records again as a new version.",
  },
  empty_dataset: {
    area: data,
    means: "The dataset version has zero records.",
    fix: "Push records or wait for the import to finish, then plan again.",
  },
  no_usable_records: {
    area: data,
    means:
      "None of the records has the shape this recipe trains on; the message lists why for each kind of record.",
    fix: "Check the record shapes in [Trajectories](/docs/training/trajectories/), and preview with `grad render`.",
  },
  records_batch_conflict: {
    area: data,
    means: "A record push reused a batch number for different records.",
    fix: "Let the SDK number the batches, or give each push its own `Idempotency-Key`.",
  },
  invalid_filter: {
    area: data,
    means:
      "A score condition isn't `<op><number>` (`>=0.8`, `==1`; ops `>= <= > < == !=`).",
  },
  render_conflict: {
    area: data,
    means:
      'A record contradicts the render settings: a trained turn has reasoning with `thinking="off"` or none with `thinking="on"` (an empty `<think></think>` is none), `train: true` is set on a non-assistant message, or a `tool_calls` entry isn\'t an object. The message names the record and message.',
    fix: 'Use `thinking="auto"`, set `train` only on assistant messages, or fix the records.',
  },
  render_unsupported_model: {
    area: data,
    means:
      "The model isn't a chat model in the catalog, so there is no chat template to render.",
    fix: "`grad models list` shows the catalog.",
  },
  import_not_found: { area: data, means: "No import job with this id." },
  unknown_upload: {
    area: data,
    means:
      "`upload_id` isn't an upload id: it is the file's sha256 (64 hex characters).",
  },
  upload_incomplete: {
    area: data,
    means: "The upload hasn't arrived in storage yet.",
    fix: "`PUT` the file to the upload URL from `POST /v1/uploads` first, then create the import. The SDKs do both.",
  },
  upload_integrity_error: {
    area: data,
    means:
      "The uploaded bytes don't match the sha256 the upload was created with.",
    fix: "Upload the file again; check nothing rewrote it on the way (proxies, line-ending conversion).",
  },
  upload_too_large: {
    area: data,
    means:
      "A staged synchronous dataset push (`POST /v1/datasets/{name}/records` with `upload_id`) exceeds the compressed or uncompressed size cap.",
    fix: "Use `POST /v1/datasets/{name}/imports` (`client.datasets.import_file(...)` or `grad import`) for larger files.",
  },
  invalid_upload_format: {
    area: data,
    means:
      'A staged dataset push declared `format: "jsonl.gz"` (or gzip bytes) that failed gzip decompression.',
    fix: "Verify the staged upload is valid UTF-8 JSONL or gzipped JSONL and retry.",
  },
  too_many_records: {
    area: data,
    means:
      "A staged synchronous dataset push contains more records than allowed in one synchronous commit.",
    fix: "Use `POST /v1/datasets/{name}/imports` (`client.datasets.import_file(...)` or `grad import`) for larger datasets.",
  },
  invalid_decision_schema: {
    area: runs,
    means:
      "A `DecisionModelRecipe` dataset has a malformed `questions` definition or an `expected_output` value that doesn't match its declared `choice`, `noul`, or `score` schema.",
    fix: "Ensure every question declares a valid `type` (`choice`, `noul`, `score`) and `criteria`, and that `expected_output` maps question names to valid answers.",
  },

  /* -- runs and recipes -- */
  run_not_found: { area: runs, means: "No run with this id in the workspace." },
  unknown_model: {
    area: runs,
    means:
      "The model is neither a trainable base model nor an artifact in this workspace; the message suggests a close match.",
    fix: "`grad models list` (`GET /v1/base-models`) shows the trainable models; artifacts are `name@version` or `name@latest`.",
  },
  recipe_not_supported_for_model: {
    area: runs,
    means:
      "The base model can't train this recipe; the message lists the models that can.",
    fix: "See [Supported models](/docs/training/models/).",
  },
  recipe_deferred: {
    area: runs,
    means:
      "This recipe kind is deferred past v0 (Wave 2). Supported managed recipes are `sft`, `dpo`, `grpo`, `router`, `decision`, `cartridge`, `embedding`, `distill`, and `reward`.",
    fix: "Use a supported managed recipe (including `GRPORecipe` for single-turn verifiable RL) or the [Trainer API](/docs/training/custom-loops/) for custom loops.",
  },
  recipe_param_unsupported: {
    area: runs,
    means:
      "A recipe field doesn't apply to this recipe; the message names the recipes it belongs to.",
  },
  recipe_param_conflict: {
    area: runs,
    means: "A recipe field and the same setting inside `recipe.loss` disagree.",
    fix: "Set one of them.",
  },
  loss_unsupported: {
    area: runs,
    means: "This recipe doesn't train with that loss (or chooses its own).",
  },
  adapter_not_supported: {
    area: runs,
    means:
      "The base model doesn't support this adapter kind; the message lists the ones it does.",
  },
  adapter_conflict: {
    area: runs,
    means:
      "Continued training keeps the starting artifact's LoRA rank and alpha, and the recipe asked for different ones.",
    fix: "Omit `recipe.adapter`, or match the artifact's.",
  },
  continued_training_unsupported: {
    area: runs,
    means:
      "The starting artifact can't be trained further: it has no recorded LoRA adapter, or it is a merged model.",
    fix: "Continue from an artifact trained with `merge_on_export=false`.",
  },
  merged_export_too_large: {
    area: runs,
    means:
      "`merge_on_export=true` on a base whose merged bf16 weights are bigger than an artifact may be (5 GiB): every catalog base from `qwen/qwen3-4b` up. The plan refuses it before anything trains.",
    fix: "Train with `merge_on_export=false` and merge the downloaded adapter locally: `PeftModel.from_pretrained(base, dir).merge_and_unload()`.",
  },
  model_exceeds_gpu_memory: {
    area: runs,
    means:
      "The model (with its teacher, for distillation) needs more GPU memory than one training GPU has.",
    fix: "Pick a smaller model or teacher; see the GPU memory column in [Supported models](/docs/training/models/).",
  },
  cartridge_context_required: {
    area: runs,
    means: "A cartridge recipe needs the document to compress.",
    fix: "Pass `recipe.context_text` (`Context.from_file(...)` reads a local file).",
  },
  router_candidates_required: {
    area: runs,
    means: "A router needs scores for at least two candidate models.",
    fix: "Pass `recipe.models`, or train on records scored for two or more models.",
  },
  router_fallback_not_candidate: {
    area: runs,
    means: "`recipe.fallback` isn't one of the candidate models.",
  },
  router_pricing_not_candidate: {
    area: runs,
    means: "`recipe.pricing` names a model that isn't a candidate.",
  },
  router_score_out_of_range: {
    area: runs,
    means: "Router scores must be in [0, 1]; the message names the record.",
  },
  reward_rubric_unsupported: {
    area: runs,
    means:
      "`RewardModelRecipe(rubric=...)` takes the name of a score already on your records, not judge or validator items.",
  },
  reward_score_out_of_range: {
    area: runs,
    means: "Reward scores must be in [0, 1]; the message names the record.",
  },
  distill_teacher_required: {
    area: runs,
    means: "Distillation needs `teacher=`.",
    fix: "Pass a larger catalog model (such as `qwen/qwen3-14b`), or with `rollout=OffPolicy()` an artifact or any model your inference endpoint serves.",
  },
  distill_teacher_is_student: {
    area: runs,
    means: "The teacher is the student model.",
    fix: "Pass a larger teacher, or a `context=` the teacher reads and the student doesn't.",
  },
  distill_teacher_unsupported: {
    area: runs,
    means:
      "On-policy distillation loads the teacher in the trainer, which takes catalog models only.",
    fix: "To learn from an artifact, pass `rollout=OffPolicy()`.",
  },
  distill_tokenizer_mismatch: {
    area: runs,
    means:
      "On-policy distillation needs teacher and student to share a tokenizer.",
    fix: "Pick a teacher from the student's family, or pass `rollout=OffPolicy()`.",
  },
  distill_context_needs_on_policy: {
    area: runs,
    means:
      "`recipe.context` is read by the teacher during on-policy distillation, so it can't be combined with `rollout=OffPolicy()`.",
  },
  scorer_sandbox_unavailable: {
    area: runs,
    means:
      "A training recipe's rubric has code scorers, which need a managed sandbox (coming soon).",
    fix: 'Score your records first and pass the score name (`rubric="..."`), or use judges, regexes and validators.',
  },
  checkpoint_eval_code_scorer: {
    area: runs,
    means:
      "`recipe.evals` has code scorers; evals during training take judges, regexes and validators only.",
    fix: "Run code scorers in an eval of `run.artifact` after training.",
  },
  duplicate_checkpoint_eval: {
    area: runs,
    means: "Two `recipe.evals` have the same name.",
    fix: "Pass `name=` to tell evals on the same dataset apart.",
  },
  run_not_cancellable: { area: runs, means: "The run already finished." },
  run_not_resumable: {
    area: runs,
    means:
      "Only a stopped, failed or cancelled run resumes. A run cancelled a moment ago may still be stopping its worker.",
    fix: "Wait a few seconds and resume again.",
  },
  run_state_changed: {
    area: runs,
    means: "The run changed while this request was handled.",
    fix: "Retry the request.",
  },
  run_unbuildable: {
    area: runs,
    means:
      "Something the run needs (its dataset version, labeling eval or starting artifact) is gone, so its job can't be built.",
  },
  budget_exhausted: {
    area: runs,
    means: "The run has spent its `max_cost_usd`.",
    fix: "Resume it with a higher cap: `grad runs resume RUN --max-cost-usd N`.",
  },
  queue_limit: {
    area: runs,
    means:
      "The workspace already has the most queued runs, imports, evals and trainers it may (`GRAD_MAX_QUEUED_PER_WORKSPACE`, 500 by default). The SDKs don't retry it.",
    fix: "Wait for queued jobs to start, or cancel some, then create the job again.",
  },

  /* -- trainers -- */
  trainer_not_found: {
    area: trainers,
    means: "No trainer with this id in the workspace.",
  },
  trainer_op_not_found: {
    area: trainers,
    means: "No op with this id on this trainer.",
  },
  seq_conflict: {
    area: trainers,
    means:
      "The train-lane op's `seq` isn't the trainer's `next_seq`, or a resend of that `seq` carried a different body. `detail` names the expected `seq`.",
    fix: "Read `trainer.next_seq` and send ops in order. The SDKs assign `seq` automatically and resync after a dropped connection.",
  },
  budget_exceeded: {
    area: trainers,
    means:
      "The op's worst-case token cost would pass the trainer's `max_cost_usd` cap.",
    fix: "Close or export the trainer (`optim_step`, `save_state`, `export`, `render` and `close` still work at the cap), or resume from its checkpoint with a higher `max_cost_usd`.",
  },
  datum_too_long: {
    area: trainers,
    means:
      "A token datum or token sample prompt (plus `max_tokens`) exceeds the trainer's `max_seq_len` (`min(model.max_context_tokens, 32768)`).",
    fix: "Shorten the prompt or lower `max_tokens` to fit `trainer.max_seq_len`.",
  },
  invalid_datum: {
    area: trainers,
    means:
      "A datum is missing fields its loss reads (`weights`, `coefficients`, `sampling_logprobs` or `advantages`), has a non-zero weight/coefficient at index 0, has an out-of-vocabulary token id, or is a chat `messages` sample prompt already at or over `max_seq_len` (chat prompts with room left clamp `max_tokens` automatically).",
    fix: "Check token-array lengths and index-0 weights, shorten the prompt below `trainer.max_seq_len`, or build RL datums with `Datum.from_sample` / `Datum.from_trajectory` and `grad.with_advantages`.",
  },
  sample_too_large: {
    area: trainers,
    means:
      "The `sample` op asks for more than 1,048,576 generated tokens (`prompts × num_samples × max_tokens`).",
    fix: "Split the prompts across multiple `sample` calls or lower `num_samples` / `max_tokens`.",
  },
  sample_only_trainer: {
    area: trainers,
    means:
      'A training or checkpoint-mutation op (`forward_backward`, `optim_step`, `save_state` or `export`) was sent to a `mode: "sample"` trainer.',
    fix: 'Use `sample`, `forward`, `render` or `snapshot` on a sampler, or open a `mode: "train"` trainer to update weights.',
  },
  uncalibrated_model: {
    area: trainers,
    means:
      '`optim_step` asked for `lr: "auto"`, but the base model has no calibrated learning rate for the requested `objective` (`sft`, `rl`, `dpo`).',
    fix: "Pass an explicit numeric `lr` (check `trainer.calibrated_lrs` to see calibrated objectives for this base model).",
  },
  artifact_not_trainable: {
    area: trainers,
    means:
      "The `from_artifact` passed to `POST /v1/trainers` isn't a `peft_lora` artifact whose base model supports trainers.",
    fix: "Pass a `peft_lora` artifact trained on a supported causal LM base.",
  },
  checkpoint_not_resumable: {
    area: trainers,
    means:
      "The `from_checkpoint` passed to `POST /v1/trainers` isn't a trainer saved-state checkpoint.",
    fix: "Pass a checkpoint returned by `trainer.save_state()`, autosave or parking.",
  },
  invalid_weights: {
    area: trainers,
    means:
      'The `weights` selector on `sample` isn\'t valid here (for example, hot-swapping `checkpoint:<id>` or `artifact:<id>` on a `mode: "train"` trainer, or a malformed selector).',
    fix: 'Open a `mode: "sample"` session (`client.open_sampler(...)`) to hot-swap `checkpoint:<id>`, `artifact:<id>`, `base` or `initial`.',
  },
  incompatible_adapter: {
    area: trainers,
    means:
      "The checkpoint or artifact named in `sample(weights=...)` isn't a `peft_lora` or `trainer_state` LoRA adapter.",
    fix: "Hot-swap only `peft_lora` artifacts or trainer saved-state checkpoints.",
  },
  incompatible_base_model: {
    area: trainers,
    means:
      "The checkpoint or artifact named in `sample(weights=...)` was trained on a different base model than the warm sampler session.",
    fix: "Open a sampler on the matching base model, or swap adapters trained on the same base.",
  },
  snapshot_not_found: {
    area: trainers,
    means: "No snapshot with this `seq` exists on this trainer.",
  },
  snapshot_released: {
    area: trainers,
    means:
      "The snapshot was released explicitly or expired after `snapshot_ttl_s`; queued samples on it fail loudly.",
    fix: "Take a fresh snapshot with `trainer.snapshot()`.",
  },
  too_many_snapshots: {
    area: trainers,
    means:
      "The trainer already holds `max_snapshots` (1–8, default 4) pending or live snapshots; snapshots are never silently evicted.",
    fix: "Release an unused snapshot (`snap.release()` or `DELETE /v1/trainers/{id}/snapshots/{seq}`), or create the trainer with a higher `max_snapshots`.",
  },
  request_key_conflict: {
    area: trainers,
    means:
      "A sample-lane `request_key` was reused on the same snapshot with a different request body.",
    fix: "Use a fresh `request_key` for each distinct sample request; reuse one only when retrying the identical call.",
  },
  op_out_of_order: {
    area: trainers,
    means:
      "Worker protocol: the worker posted an op result out of `seq` order.",
  },
  invalid_result: {
    area: trainers,
    means:
      "Worker protocol: the worker posted a malformed or mismatched op result payload.",
  },
  missing_checkpoint: {
    area: trainers,
    means:
      'Worker protocol: parking a `mode: "train"` trainer requires a saved `checkpoint_id`.',
  },
  wrong_upload_kind: {
    area: trainers,
    means:
      "Worker protocol: a trainer upload ticket only accepts `checkpoint` or `artifact` kinds.",
  },

  /* -- media and multimodal -- */
  media_not_found: {
    area: media,
    means: "No uploaded media object with this `med_…` id in the workspace.",
    fix: "Upload the image or WAV audio first with `POST /v1/media` (`client.media.upload(...)` or `grad.Image.upload(...)`).",
  },
  unsupported_modality: {
    area: media,
    means:
      "The input carries a modality (image, audio or video) that this base model, recipe or eval target does not support, or `adapter.train_multimodal_projector` was enabled on a text-only base model.",
    fix: "Use a multimodal base model (check `modalities` on `GET /v1/base-models` or [Supported models](/docs/training/models/)) with `SFTRecipe`, `DPORecipe`, off-policy `DistillRecipe`, `RewardModelRecipe`, the Trainer API, or multimodal evals.",
  },
  unsupported_media_type: {
    area: media,
    means:
      "`POST /v1/media` received a `Content-Type` other than `application/json`, `image/png`, `image/jpeg`, `image/webp` or `audio/wav`.",
    fix: "Send JSON `{kind, mime, data}` or raw bytes with one of the supported image/audio MIME types.",
  },
  invalid_media: {
    area: media,
    means:
      "The image or audio payload is corrupt, empty, not valid base64, or not a supported PNG/JPEG/WebP image or RIFF/WAVE audio file (0.05–30 s, 8–96 kHz, 1–2 channels).",
    fix: "Encode a valid PNG, JPEG, WebP or PCM WAV file (use `grad.Image` / `grad.Audio` or `image_part` / `audio_part`).",
  },
  invalid_media_uri: {
    area: media,
    means:
      "An image URL used a remote or local URI scheme (`http://`, `https://`, `file://`), or a dataset/offline-eval record used a Trainer-API-scoped `grad://media/med_…` or `input_audio.media_id` reference.",
    fix: "Pass inline `data:image/(png|jpeg|webp);base64,…` URIs for datasets and offline evals (zero SSRF: workers never fetch external URLs), or `grad://media/med_…` / `media_id` on Trainer API calls.",
  },
  invalid_media_role: {
    area: media,
    means:
      "An image or audio content part appeared inside a `system` or `assistant` message.",
    fix: "Attach media parts only on `user` or `tool` messages.",
  },
  media_too_large: {
    area: media,
    means:
      "An image exceeds 5 MiB, a WAV clip exceeds 10 MiB, or total decoded media in one trainer op exceeds 20 MiB.",
    fix: "Resize or compress the media, or split the batch across smaller ops.",
  },
  too_many_media_items: {
    area: media,
    means:
      "A datum carries more than 8 images, more than 4 audio clips, or more than 8 total media items.",
    fix: "Keep at most 8 images, 4 audio clips and 8 total media items per example.",
  },

  /* -- checkpoints and artifacts -- */
  checkpoint_not_found: {
    area: art,
    means: "No checkpoint with this id in the workspace.",
    fix: "Check the checkpoint id on the run or trainer (`grad runs get` / `grad runs checkpoints`).",
  },
  checkpoint_expired: {
    area: art,
    means:
      "The checkpoint passed its retention TTL (`ttl_s`, `checkpoint_ttl_s`, or `checkpoint_ttl_days`) and its weights were swept.",
    fix: "Keep important checkpoints longer with `PATCH /v1/checkpoints/{id}` (`grad checkpoints update ID --permanent`), or promote/export them as artifacts.",
  },
  checkpoint_not_exportable: {
    area: art,
    means:
      "The checkpoint holds training state only; the recipe didn't export it as an artifact.",
    fix: "Promote the run's final artifact, or a checkpoint that has a format.",
  },
  checkpoint_conflict: {
    area: art,
    means:
      "A checkpoint for this step of this attempt already exists with different contents.",
  },
  artifact_not_found: {
    area: art,
    means: "No artifact with this id, `name@version` or `name@latest`.",
  },
  artifact_import_not_found: {
    area: art,
    means: "No artifact import with this id.",
  },
  artifact_not_servable: {
    area: art,
    means:
      "The artifact can't be served for an eval: it is a reference bundle (the reference trainer's output), or Gradiated Cloud can't serve its format.",
  },
  invalid_format: { area: art, means: "Unknown artifact format." },
  invalid_manifest: {
    area: art,
    means:
      "The bundle's manifest doesn't match the import (for a Hub import, its provenance must name the commit imported).",
  },
  manifest_mismatch: {
    area: art,
    means:
      "The bundle's manifest names a different format or base model from the import's.",
  },
  format_base_mismatch: {
    area: art,
    means:
      "The format and the base model disagree: `encoder_safetensors` needs an encoder base model, every other format a causal LM.",
  },
  name_required: {
    area: art,
    means:
      "An artifact upload needs a `name`. The SDKs default it to the file or directory name.",
  },

  /* -- evals and scoring -- */
  eval_not_found: { area: evals, means: "No eval with this id." },
  empty_eval: {
    area: evals,
    means: "The dataset version has no records with a usable prompt.",
  },
  duplicate_scorer: {
    area: evals,
    means: "Two rubric items have the same name.",
  },
  unknown_judge_model: {
    area: evals,
    means:
      "The judge is neither a priced judge on this server nor an artifact in the workspace.",
    fix: "Self-hosted, operators add judges with `GRAD_JUDGE_MODELS_JSON`; on `grad local up --dev-models` use `test/tiny-judge`.",
  },
  unknown_scorer: {
    area: evals,
    means: "The scorer named isn't one of this eval's code scorers.",
  },
  unknown_eval_output: {
    area: evals,
    means: "A posted score names an output that isn't part of this eval.",
  },
  eval_not_awaiting_scores: {
    area: evals,
    means: "Scores can only be posted while the eval is `awaiting_scores`.",
  },
  eval_not_awaiting_outputs: {
    area: evals,
    means:
      'Rollout outputs or `/complete` can only be posted while an agent eval (`mode: "env"`) is `awaiting_outputs`.',
  },
  eval_not_client_driven: {
    area: evals,
    means:
      '`POST /v1/evals/{id}/outputs` and `/complete` only apply to client-driven agent evals created with `env` (`mode: "env"`).',
  },
  eval_incomplete: {
    area: evals,
    means:
      "`POST /v1/evals/{id}/complete` was called before every `(model, task, sample)` output cell was posted.",
    fix: "Read `GET /v1/evals/{id}/outputs?fields=key`, post the remaining outputs, then call `/complete` again.",
  },
  duplicate_model: {
    area: evals,
    means:
      "The eval's `models` list names the same model or policy label twice.",
    fix: "Give each evaluated model or policy a unique name.",
  },
  invalid_model_label: {
    area: evals,
    means:
      'An agent-eval (`mode: "env"`) policy label contains disallowed characters or exceeds the length limit.',
    fix: "Use a short label with letters, digits, `.`, `_`, `/`, `@`, `:` or `-`.",
  },
  invalid_baseline: {
    area: evals,
    means:
      "Both `baseline` and `baseline_eval` were set on the same eval request.",
    fix: "Pass either `baseline` (a model in this eval) or `baseline_eval` (a previous completed eval), not both.",
  },
  baseline_mismatch: {
    area: evals,
    means:
      "`baseline_eval` does not match the new eval's dataset, version, rubric hash, environment fingerprint, `samples`, `max_turns` or `temperature`.",
    fix: "Compare against a baseline eval run on the exact same dataset version, rubric, environment version and sampling settings.",
  },
  invalid_gate: {
    area: evals,
    means:
      "A regression `gate` was configured without a `baseline` or `baseline_eval`, or its `baseline` isn't in `models`.",
    fix: "Pass `baseline` (included in `models`) or `baseline_eval` alongside `gate`.",
  },
  insufficient_paired_tasks: {
    area: evals,
    means:
      "Regression gating requires at least 30 paired tasks between the candidate and baseline.",
    fix: "Evaluate on a dataset (or `limit`) with at least 30 tasks before enabling `gate`.",
  },
  eval_not_cancellable: { area: evals, means: "The eval already finished." },
  eval_not_completed: {
    area: evals,
    means: "Results are available once the eval completes.",
    fix: "Wait for it: `ev.wait()` or `grad evals wait EVAL`.",
  },
  inference_unavailable: {
    area: evals,
    means:
      "No inference endpoint is configured for standalone evals (501), or it is unreachable (503).",
    fix: "On Gradiated Cloud, standalone eval gateway routing is still rolling out (coming soon); use in-run held-out eval reports or `open_sampler` in the meantime. Self-hosted, set `GRAD_INFERENCE_BASE_URL` (and `GRAD_JUDGE_BASE_URL`); `grad local up --dev-models` starts a CPU endpoint for the test models.",
  },
  inference_error: {
    area: evals,
    means:
      "The inference or judge endpoint answered with an error; that output records it.",
  },

  /* -- integrations and sources -- */
  source_not_found: { area: src, means: "No source with this id." },
  source_removed: {
    area: src,
    means: "The source was removed, so there is nothing to sync.",
  },
  source_provider_unsupported: {
    area: src,
    means:
      "grad can't sync from this provider; the message lists the ones it can.",
    fix: "Export traces to a file and `grad import` it, or push records with `dataset.push()`.",
  },
  source_provider_required: {
    area: src,
    means: "The source names neither an integration nor a provider `kind`.",
    fix: "Pass `integration` (`--from NAME`), or the provider kind when the workspace has exactly one integration of it.",
  },
  source_integration_unsupported: {
    area: src,
    means:
      "The `gradiated` source reads the workspace's own gateway traces and takes no integration.",
    fix: "Leave `integration` out.",
  },
  source_project_required: {
    area: src,
    means: "Braintrust and PostHog sources need `project`.",
  },
  source_filter_unsupported: {
    area: src,
    means: "This provider has no such filter; the message lists its filters.",
  },
  source_filter_invalid: {
    area: src,
    means: "A filter value has the wrong shape, or `from` isn't before `to`.",
  },
  invalid_schedule: {
    area: src,
    means:
      "The schedule isn't a five-field UTC cron (`*/15 * * * *`), or it can never fire (`0 0 30 2 *`, or the 31st in months that have 30 days).",
    fix: "Use a cron that fires at least once a year. The day fields follow Vixie cron: when one starts with `*` (`*/2`), a day must match both.",
  },
  source_unavailable: {
    area: src,
    means:
      "The `gradiated` source isn't available on this server; it is coming soon on Gradiated Cloud.",
    fix: "Connect your observability tool instead (Langfuse, LangSmith, Braintrust, PostHog, Phoenix).",
  },
  source_upstream_error: {
    area: src,
    means: "The trace provider answered a sync with an error.",
  },
  source_upstream_unavailable: {
    area: src,
    means: "The trace provider couldn't be reached.",
  },
  integration_not_found: {
    area: src,
    means:
      "No integration with this name in the workspace (404 on `/v1/integrations/{name}`, 422 where a source, import or logger names it).",
    fix: "`grad integrations list` shows them; connect one with `grad integrations add PROVIDER`.",
  },
  integration_exists: {
    area: src,
    means: "The workspace already has an integration with this name.",
    fix: "Choose another `name`, or rotate the existing one with `grad integrations update NAME`.",
  },
  integration_in_use: {
    area: src,
    means:
      "Sources, running imports or running training jobs use this integration; the message and `used_by` list them.",
    fix: "Remove those sources first, or wait for the imports and runs to finish.",
  },
  integration_changed: {
    area: src,
    means:
      "Gradiated Cloud: the integration's host or credentials changed while this request ran, so nothing was written.",
    fix: "Read the integration again and retry.",
  },
  integration_required: {
    area: src,
    means:
      "This source or logger needs an integration of its provider, and the workspace has none.",
    fix: "Connect one first: `grad integrations add PROVIDER`.",
  },
  integration_ambiguous: {
    area: src,
    means:
      "The workspace has several integrations of this provider, so `integration` can't be left out; `integrations` lists their names.",
    fix: "Pass `integration` (`--from NAME`, `--integration NAME`).",
  },
  integration_provider_mismatch: {
    area: src,
    means:
      "The named integration is for another provider than the source, import or logger needs.",
  },
  integration_credentials_invalid: {
    area: src,
    means:
      "A credential field this provider doesn't take, or a required one missing; the message lists the provider's fields.",
  },
  integration_credentials_required: {
    area: src,
    means:
      "Changing an integration's host needs every credential again, in the same request, so credentials never go to a host they weren't given for.",
  },
  integration_host_required: {
    area: src,
    means:
      "Phoenix and MLflow integrations need `host`: your Phoenix space or server URL, or the MLflow tracking URI.",
  },
  integration_host_invalid: {
    area: src,
    means:
      "The host isn't a public `https://` URL, or it was given for Hugging Face, whose host is fixed.",
  },
  integration_host_not_allowed: {
    area: src,
    means:
      "An integration's credentials may only go to its own host, and this request would send them elsewhere.",
    fix: "Use an integration whose host is the one you need, or change its host (with its credentials).",
  },
  integration_unreadable: {
    area: src,
    means:
      "A source's integration credentials can't be read; the message says why (for example, they were stored under another `GRAD_SECRETS_KEY`).",
    fix: "Enter the credentials again: `grad integrations update NAME`.",
  },
  integration_deleted: {
    area: src,
    means: "The source's integration was deleted.",
    fix: "Connect the provider again and add a new source, or delete the source.",
  },
  integrations_unavailable: {
    area: cloud,
    means:
      "Gradiated Cloud's integrations store couldn't be reached or answered with an error; scheduled syncs retry without counting a failure.",
    fix: "Retry shortly.",
  },
  secrets_unavailable: {
    area: src,
    means: "This server has no key for storing integration credentials.",
    fix: "Set `GRAD_SECRETS_KEY` to 32 random bytes in base64 (`openssl rand -base64 32`). The compose file and Helm chart generate one.",
  },

  /* -- server and capacity -- */
  internal_error: {
    area: server,
    means: "An unexpected server error.",
    fix: "Retry (the SDKs do); if it persists, report it with the `request_id`.",
  },
  database_unavailable: {
    area: server,
    means:
      "PostgreSQL is unreachable or overloaded. Sent with `Retry-After: 1`; the SDKs retry.",
  },
  store_unavailable: {
    area: server,
    means:
      "`GET /health/ready`: the training store failed its readiness check.",
  },
  shutting_down: {
    area: server,
    means:
      "`GET /health/ready` on a replica that is draining before it stops, so load balancers send traffic elsewhere.",
    fix: "Nothing to do: retry, and another replica answers.",
  },
  storage_object_missing: {
    area: server,
    means:
      "Data the request needs is missing from object storage: it was lost, or the bucket was restored from a backup older than the database.",
    fix: "Restore the bucket from a backup taken after the database's, or report it with the `request_id`.",
  },
  storage_unavailable: {
    area: server,
    means:
      "Object storage (S3) is unreachable or overloaded. Sent with `Retry-After: 1`; the SDKs retry.",
  },

  /* -- Gradiated Cloud -- */
  keys_managed_by_cloud: {
    area: cloud,
    means:
      "With `AUTH_MODE=cloud`, keys are created and revoked in the Gradiated console, not `/v1/keys`.",
  },
  billing_denied: {
    area: cloud,
    means: "The workspace's balance can't cover the run or eval.",
    fix: "Top up, then resume with the same cap.",
  },
  billing_unavailable: {
    area: cloud,
    means:
      "Billing can't be reached, or the price list hasn't refreshed for 24 hours, so new jobs can't be priced.",
  },
  auth_unavailable: {
    area: cloud,
    means:
      "Gradiated Cloud's authentication couldn't be reached to check the key.",
  },
  checkpoint_evals_unsupported_on_cloud: {
    area: cloud,
    means:
      "`recipe.evals` (evals of each checkpoint during training) isn't supported on Gradiated Cloud yet.",
    fix: "Drop `recipe.evals` and evaluate `run.artifact` after training.",
  },
  max_seq_len_exceeds_context: {
    area: runs,
    means:
      "`recipe.max_seq_len` exceeds the chosen encoder model's `max_context_tokens` window.",
    fix: "Lower `max_seq_len` to fit the encoder's context limit, or choose a longer-context encoder (`baai/bge-m3`, `nomic-ai/nomic-embed-text-v1.5`, or `qwen/qwen3-embedding-0.6b`).",
  },
  recipe_param_invalid: {
    area: runs,
    means:
      "A recipe-specific parameter failed semantic validation (for example, duplicate values in `matryoshka_dims`).",
    fix: "Fix the parameter named in `detail` and re-plan the run.",
  },
  trainer_unsupported_model: {
    area: trainers,
    means:
      "The requested model cannot run in an interactive `Trainer` session (for example, embedding encoders are not causal LMs).",
    fix: "Use a causal LM from `grad models list` for `Trainer`, or use `EmbeddingRecipe` to fine-tune embedding encoders.",
  },
  environment_not_found: {
    area: evals,
    means:
      "No registered environment matches the given `env_...` id or `name@version` reference in this workspace.",
    fix: "Run `grad envs list` to see available environments, or push one with `grad envs push`.",
  },
  environment_version_exists: {
    area: evals,
    means:
      "An environment with this `name` and explicit `version` already exists in the workspace (environment versions are immutable).",
    fix: "Omit `version` to auto-increment (`v1`, `v2`, …), or pick a new version tag.",
  },
  invalid_environment_bundle: {
    area: evals,
    means:
      "The uploaded `.tar.gz` environment bundle is malformed, exceeds the 64 MiB limit, contains unsafe archive entries, or is missing required Harbor/sandbox files.",
    fix: "Validate the directory locally with `grad envs verify <dir>` before pushing.",
  },
};

/* Raised by the SDKs and CLI, not sent by grad-server. */
export const CLIENT_ERROR_DOCS: Record<
  string,
  ErrorDoc & { statuses: number[] }
> = {
  not_event_stream: {
    area: req,
    statuses: [200],
    means:
      "TypeScript and Go: the run event stream (`GET /v1/runs/{id}/events`) answered with something other than `text/event-stream`, usually a proxy or cache that ignores the `Accept` header. The SDKs raise a decode error instead of reconnecting.",
    fix: "Let `Accept: text/event-stream` through to grad-server, and turn off response buffering and caching for `/v1/runs/*/events`.",
  },
  cloud_training_unavailable: {
    area: cloud,
    statuses: [404],
    means:
      "The configured server returned a bare 404 without a problem `code` on a training route (CLI exit code 6) — for example, a proxy or endpoint where the training API isn't mounted.",
    fix: "Verify your `--base-url` / `GRADIATED_BASE_URL` (use `https://api.gradiated.com` for Gradiated Cloud, or run `grad local up` with `export GRADIATED_PROFILE=local`).",
  },
};

export const AREA_ORDER: ErrorArea[] = [
  "Requests and auth",
  "Datasets and imports",
  "Runs and recipes",
  "Trainers",
  "Media and multimodal",
  "Checkpoints and artifacts",
  "Evals and scoring",
  "Integrations and sources",
  "Server and capacity",
  "Gradiated Cloud",
];

export const STATUS_MEANING: Record<number, string> = {
  400: "Malformed request",
  401: "Authentication required",
  403: "Forbidden",
  404: "Not found",
  409: "Conflict",
  410: "Gone",
  413: "Payload too large",
  422: "Unprocessable request",
  429: "Too many requests",
  500: "Internal server error",
  501: "Not available on this server",
  502: "Upstream error",
  503: "Dependency unavailable",
};
