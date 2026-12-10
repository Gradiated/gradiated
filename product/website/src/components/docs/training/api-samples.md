# Training API reference: request samples

One complete call per operation and language, rendered next to the curl sample in
`/docs/reference/training-api/`. Each sample sends the same values as the curl body in
`api-examples.json`. grad's `scripts/check-docs-snippets.py --compile` type-checks every
TypeScript, Go and Rust sample against the SDK sources, binds every Python call to the SDK's real
signatures, and parses every CLI command with grad's argument parser. An operation without a
block for a language has no wrapper there; the reference shows curl alone.

## listBaseModels

```python
from grad import Grad

client = Grad()
for model in client.models.list():
    print(model.id, model.recipes)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for (const model of await grad.models.list()) {
  console.log(model.id, model.recipes);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
models, err := client.Models.List(ctx)
if err != nil {
	log.Fatal(err)
}
for _, model := range models {
	fmt.Println(model.ID, model.Recipes)
}
```

```rust
let client = grad::Client::new();
for model in client.models().list().await? {
    println!("{} {:?}", model.id, model.recipes);
}
```

```bash
grad models list
```

## createApiKey

```python
from grad import Grad

client = Grad()
created = client.keys.create(name="ci", scopes=["datasets:write", "runs:write"])
print(created.secret)  # shown once
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const created = await grad.keys.create({
  name: "ci",
  scopes: ["datasets:write", "runs:write"],
});
console.log(created.secret); // shown once
```

```go
ctx := context.Background()
client := grad.NewClient()
created, err := client.Keys.Create(ctx, "ci", "datasets:write", "runs:write")
if err != nil {
	log.Fatal(err)
}
fmt.Println(created.Secret) // shown once
```

```rust
let client = grad::Client::new();
let scopes = ["datasets:write".to_string(), "runs:write".to_string()];
let created = client.keys().create("ci", &scopes).await?;
println!("{}", created.secret); // shown once
```

```bash
grad keys create --name ci --scopes datasets:write,runs:write
```

## listApiKeys

```python
from grad import Grad

client = Grad()
for key in client.keys.list():
    print(key.id, key.name, key.scopes)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const key of grad.keys.list()) {
  console.log(key.id, key.name, key.scopes);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for key, err := range client.Keys.List(ctx) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(key.ID, key.Name, key.Scopes)
}
```

```rust
let client = grad::Client::new();
for key in client.keys().list_all().await? {
    println!("{} {} {:?}", key.id, key.name, key.scopes);
}
```

```bash
grad keys list
```

## revokeApiKey

```python
from grad import Grad

client = Grad()
client.keys.revoke("key_3f9c0a1b2c3d4e5f60718293")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.keys.revoke("key_3f9c0a1b2c3d4e5f60718293");
```

```go
ctx := context.Background()
client := grad.NewClient()
if _, err := client.Keys.Revoke(ctx, "key_3f9c0a1b2c3d4e5f60718293"); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
client.keys().revoke("key_3f9c0a1b2c3d4e5f60718293").await?;
```

```bash
grad keys revoke key_3f9c0a1b2c3d4e5f60718293
```

## listDatasets

```python
from grad import Grad

client = Grad()
for dataset in client.datasets.list(search="support"):
    print(dataset.name, dataset.version, dataset.record_count)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const dataset of grad.datasets.list({ search: "support" })) {
  console.log(dataset.name, dataset.version, dataset.recordCount);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for dataset, err := range client.Datasets.List(ctx, grad.DatasetListOptions{Search: "support"}) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(dataset.Name, dataset.Version, dataset.RecordCount)
}
```

```rust
let client = grad::Client::new();
for dataset in client.datasets().list_all(Some("support")).await? {
    println!("{} {} {}", dataset.name, dataset.version, dataset.record_count);
}
```

```bash
grad datasets list --search support
```

## createDataset

```python
from grad import Grad

client = Grad()
dataset = client.datasets.create("support-prod")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const dataset = await grad.datasets.create("support-prod");
```

```go
ctx := context.Background()
client := grad.NewClient()
dataset, err := client.Datasets.Create(ctx, "support-prod")
if err != nil {
	log.Fatal(err)
}
fmt.Println(dataset.Name)
```

```rust
let client = grad::Client::new();
let dataset = client.datasets().create("support-prod", None).await?;
```

```bash
grad datasets create support-prod
```

## getDataset

```python
from grad import Grad

client = Grad()
dataset = client.datasets.get("support-prod")
print(dataset.version, dataset.record_count)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const dataset = await grad.datasets.get("support-prod");
console.log(dataset.version, dataset.recordCount);
```

```go
ctx := context.Background()
client := grad.NewClient()
dataset, err := client.Datasets.Get(ctx, "support-prod")
if err != nil {
	log.Fatal(err)
}
fmt.Println(dataset.Version, dataset.RecordCount)
```

```rust
let client = grad::Client::new();
let dataset = client.datasets().get("support-prod").await?;
println!("{} {}", dataset.version, dataset.record_count);
```

```bash
grad datasets get support-prod
```

## pushDatasetRecords

```python
from grad import Grad

client = Grad()
dataset = client.datasets.push("support-prod", [
    {
        "messages": [
            {"role": "user", "content": "Where is my order #4512?"},
            {"role": "assistant", "content": "It shipped this morning; here is the tracking link."},
        ],
        "scores": {"resolved": 1},
        "metadata": {"route": "support"},
    },
])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const dataset = await grad.datasets.push("support-prod", [
  {
    messages: [
      { role: "user", content: "Where is my order #4512?" },
      {
        role: "assistant",
        content: "It shipped this morning; here is the tracking link.",
      },
    ],
    scores: { resolved: 1 },
    metadata: { route: "support" },
  },
]);
```

```go
ctx := context.Background()
client := grad.NewClient()
dataset, err := client.Datasets.Push(ctx, "support-prod", []grad.Trajectory{{
	Messages: []grad.Message{
		{Role: "user", Content: "Where is my order #4512?"},
		{Role: "assistant", Content: "It shipped this morning; here is the tracking link."},
	},
	Scores:   map[string]float64{"resolved": 1},
	Metadata: map[string]any{"route": "support"},
}})
if err != nil {
	log.Fatal(err)
}
fmt.Println(dataset.Version)
```

```rust
use serde_json::json;

let client = grad::Client::new();
let dataset = client.datasets().push("support-prod", &[json!({
    "messages": [
        {"role": "user", "content": "Where is my order #4512?"},
        {"role": "assistant", "content": "It shipped this morning; here is the tracking link."}
    ],
    "scores": {"resolved": 1},
    "metadata": {"route": "support"}
})]).await?;
```

```bash
grad datasets push support-prod ./records.jsonl
```

## listDatasetRecords

```python
from grad import Grad

client = Grad()
for record in client.datasets.records("support-prod", limit=100):
    print(record["messages"][-1]["content"])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const record of grad.datasets.records("support-prod", {
  limit: 100,
})) {
  console.log(record.messages?.at(-1)?.content);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for record, err := range client.Datasets.Records(ctx, "support-prod") {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(record.Messages[len(record.Messages)-1].Content)
}
```

```rust
use grad::ListParams;

let client = grad::Client::new();
let page = client.datasets().records("support-prod", None, &ListParams::default()).await?;
for record in page.data {
    println!("{:?} {:?}", record.id, record.messages);
}
```

```bash
grad datasets records support-prod --limit 100
```

## scoreDataset

```python
from grad import Grad, Scorer
from grad.validators import Regex

client = Grad()
polite = Scorer("polite", fn=Regex("thank", flags="i"))  # runs on the server
scoring = client.datasets.score("support-prod", [polite])
scored = scoring.wait()  # the version with the scores
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const scored = await grad.datasets
  .score("support-prod", [
    { name: "polite", kind: "regex", pattern: "thank", flags: "i" },
  ])
  .wait(); // the version with the scores
```

```go
ctx := context.Background()
client := grad.NewClient()
rubric := grad.Rubric{grad.Regex{Name: "polite", Pattern: "thank", Flags: "i"}}
scored, err := client.Datasets.Score(ctx, "support-prod", rubric, grad.ScoreOptions{}).Wait(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(scored.Version) // the version with the scores
```

```rust
use grad::{CreateOptions, EvalRubricItem, EvalRubricItemKind, ScoreDatasetRequest};

let client = grad::Client::new();
let req = ScoreDatasetRequest {
    rubric: vec![EvalRubricItem {
        name: "polite".into(),
        kind: EvalRubricItemKind::Regex,
        pattern: Some("thank".into()),
        flags: Some("i".into()),
        ..Default::default()
    }],
    ..Default::default()
};
let job = client.datasets().score("support-prod", &req, &CreateOptions::default()).await?;
```

```bash
grad datasets score support-prod --rubric rubric.yaml --wait
```

## filterDataset

```python
from grad import Grad

client = Grad()
view = client.datasets.filter("support-prod", scores={"resolved": ">=0.8"}, name="support-good")
print(view.name, view.record_count)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const view = await grad.datasets.filter(
  "support-prod",
  { scores: { resolved: ">=0.8" } },
  { name: "support-good" },
);
console.log(view.name, view.recordCount);
```

```go
ctx := context.Background()
client := grad.NewClient()
view, err := client.Datasets.Filter(ctx, "support-prod", grad.FilterOptions{
	Scores: map[string]string{"resolved": ">=0.8"},
	Name:   "support-good",
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(view.Name, view.RecordCount)
```

```rust
use std::collections::BTreeMap;
use grad::FilterDatasetRequest;

let client = grad::Client::new();
let req = FilterDatasetRequest {
    scores: Some(BTreeMap::from([("resolved".to_string(), ">=0.8".into())])),
    name: Some("support-good".into()),
    ..Default::default()
};
let view = client.datasets().filter("support-prod", &req).await?;
println!("{} {}", view.name, view.record_count);
```

```bash
grad datasets filter support-prod --score "resolved>=0.8" --name support-good
```

## renderDataset

```python
from grad import Grad

client = Grad()
preview = client.datasets.render("support-prod", model="qwen/qwen3-8b", limit=1)
print(preview)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const preview = await grad.datasets.render("support-prod", {
  model: "qwen/qwen3-8b",
  limit: 1,
});
```

```go
ctx := context.Background()
client := grad.NewClient()
preview, err := client.Datasets.Render(ctx, "support-prod", grad.RenderOptions{Model: "qwen/qwen3-8b", Limit: 1})
if err != nil {
	log.Fatal(err)
}
fmt.Println(preview.Examples[0].TotalTokens, preview.Examples[0].TrainedTokens)
```

```rust
use grad::RenderDatasetRequest;

let client = grad::Client::new();
let req = RenderDatasetRequest {
    model: Some("qwen/qwen3-8b".into()),
    limit: Some(1),
    ..Default::default()
};
let preview = client.datasets().render("support-prod", &req).await?;
```

```bash
grad render support-prod --model qwen/qwen3-8b --limit 1
```

## createUpload

```python
from grad import Grad

client = Grad()
# Uploads the file (POST /v1/uploads, then a PUT to the returned URL) and imports it.
job = client.datasets.import_file("support-prod", "./traces.jsonl")
print(job.wait().status)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
// Uploads the file (POST /v1/uploads, then a PUT to the returned URL) and imports it.
const job = await grad.datasets
  .importFile("support-prod", "./traces.jsonl")
  .wait();
console.log(job.status);
```

```go
ctx := context.Background()
client := grad.NewClient()
dataset, err := client.Datasets.Get(ctx, "support-prod")
if err != nil {
	log.Fatal(err)
}
// Uploads the file (POST /v1/uploads, then a PUT to the returned URL) and imports it.
job, err := dataset.ImportFile(ctx, "./traces.jsonl").Wait(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(job.Status)
```

```rust
use std::path::Path;
use grad::ImportFileOptions;

let client = grad::Client::new();
// Uploads the file (POST /v1/uploads, then a PUT to the returned URL) and imports it.
let job = client
    .datasets()
    .import_file("support-prod", Path::new("./traces.jsonl"), &ImportFileOptions::default())
    .await?;
```

```bash
grad import ./traces.jsonl --dataset support-prod
```

## createDatasetImport

```python
from grad import Grad

client = Grad()
dataset = client.datasets.from_hf(
    "HuggingFaceH4/ultrachat_200k", split="train_sft", limit=1000, name="support-prod"
)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const dataset = await grad.datasets.fromHf("HuggingFaceH4/ultrachat_200k", {
  split: "train_sft",
  limit: 1000,
  name: "support-prod",
});
```

```go
ctx := context.Background()
client := grad.NewClient()
dataset, err := client.Datasets.FromHF(ctx, "HuggingFaceH4/ultrachat_200k", grad.HFOptions{
	Split: "train_sft",
	Limit: 1000,
	Name:  "support-prod",
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(dataset.Version)
```

```rust
use grad::{ImportSource, ImportSourceKind};

let client = grad::Client::new();
let source = ImportSource {
    kind: ImportSourceKind::Hf,
    repo: Some("HuggingFaceH4/ultrachat_200k".into()),
    split: Some("train_sft".into()),
    limit: Some(1000),
    ..Default::default()
};
let job = client.datasets().from_hf("support-prod", source, None).await?;
```

```bash
grad datasets import hf HuggingFaceH4/ultrachat_200k --split train_sft --limit 1000 --name support-prod
```

## listImports

```python
from grad import Grad

client = Grad()
for job in client.imports.list(status="failed", dataset="support-prod"):
    print(job.id, job.error)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const job of grad.imports.list({
  status: "failed",
  dataset: "support-prod",
})) {
  console.log(job.id, job.error);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
opts := grad.ImportListOptions{Status: []grad.ImportStatus{"failed"}, Dataset: grad.DatasetName("support-prod")}
for job, err := range client.Imports.List(ctx, opts) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(job.ID, job.Error)
}
```

```rust
use grad::{ImportFilter, ImportStatus};

let client = grad::Client::new();
let filter = ImportFilter { status: vec![ImportStatus::Failed], dataset: Some("support-prod".into()) };
for job in client.imports().list_all(&filter).await? {
    println!("{} {:?}", job.id, job.error);
}
```

```bash
grad imports list --status failed --dataset support-prod
```

## getImport

```python
from grad import Grad

client = Grad()
job = client.imports.get("imp_3f9c0a1b2c3d4e5f60718293")
print(job.status, job.imported_count)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const job = await grad.imports.get("imp_3f9c0a1b2c3d4e5f60718293");
console.log(job.status, job.importedCount);
```

```go
ctx := context.Background()
client := grad.NewClient()
job, err := client.Imports.Get(ctx, "imp_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(job.Status, job.ImportedCount)
```

```rust
let client = grad::Client::new();
let job = client.imports().get("imp_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {}", job.status, job.imported_count);
```

```bash
grad imports get imp_3f9c0a1b2c3d4e5f60718293
```

## planRun

```python
from grad import Grad
from grad.recipes import SFTRecipe

client = Grad()
plan = client.runs.plan(
    dataset="support-prod",
    name="support-sft",
    recipe=SFTRecipe(model="qwen/qwen3-8b"),
    max_cost_usd=5,
)
print(plan)  # steps, tokens, cost and warnings; nothing is billed
```

```ts
import { Grad, recipes } from "@gradiated/grad";

const grad = new Grad();
const plan = await grad.runs.plan({
  dataset: "support-prod",
  name: "support-sft",
  recipe: recipes.sft({ model: "qwen/qwen3-8b" }),
  maxCostUsd: 5,
});
console.log(plan.toString()); // steps, tokens, cost and warnings; nothing is billed
```

```go
ctx := context.Background()
client := grad.NewClient()
plan, err := client.Runs.Plan(ctx, grad.RunParams{
	Dataset:    grad.DatasetName("support-prod"),
	Name:       "support-sft",
	Recipe:     grad.SFTRecipe{Common: grad.Common{Model: "qwen/qwen3-8b"}},
	MaxCostUSD: 5,
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(plan) // steps, tokens, cost and warnings; nothing is billed
```

```rust
use grad::{PlanRunRequest, RecipeKind, RecipeSpec};

let client = grad::Client::new();
let recipe = RecipeSpec::new(RecipeKind::Sft).model("qwen/qwen3-8b");
let req = PlanRunRequest::new("support-prod", "support-sft", recipe).max_cost_usd(5.0);
let plan = client.runs().plan(&req).await?;
println!("{plan}"); // steps, tokens, cost and warnings; nothing is billed
```

```bash
grad runs plan --dataset support-prod --name support-sft --recipe sft --model qwen/qwen3-8b --max-cost-usd 5
```

## createRun

```python
from grad import Grad
from grad.recipes import SFTRecipe

client = Grad()
run = client.runs.create(
    dataset="support-prod",
    name="support-sft",
    recipe=SFTRecipe(model="qwen/qwen3-8b"),
    max_cost_usd=5,
)
run.wait()  # streams progress; raises if the run fails
```

```ts
import { Grad, recipes } from "@gradiated/grad";

const grad = new Grad();
const run = await grad.runs.create({
  dataset: "support-prod",
  name: "support-sft",
  recipe: recipes.sft({ model: "qwen/qwen3-8b" }),
  maxCostUsd: 5,
});
await run.wait(); // throws if the run fails
```

```go
ctx := context.Background()
client := grad.NewClient()
run, err := client.Runs.Create(ctx, grad.RunParams{
	Dataset:    grad.DatasetName("support-prod"),
	Name:       "support-sft",
	Recipe:     grad.SFTRecipe{Common: grad.Common{Model: "qwen/qwen3-8b"}},
	MaxCostUSD: 5,
}).Wait(ctx) // returns an error if the run fails
if err != nil {
	log.Fatal(err)
}
fmt.Println(run.Status)
```

```rust
use grad::{CreateOptions, PlanRunRequest, RecipeKind, RecipeSpec, WaitOptions};

let client = grad::Client::new();
let recipe = RecipeSpec::new(RecipeKind::Sft).model("qwen/qwen3-8b");
let req = PlanRunRequest::new("support-prod", "support-sft", recipe).max_cost_usd(5.0);
let run = client.runs().create(&req, &CreateOptions::default()).await?;
let run = client.runs().wait(&run.id, &WaitOptions::default()).await?;
```

```bash
grad train --dataset support-prod --name support-sft --recipe sft --model qwen/qwen3-8b --max-cost-usd 5 --wait
```

## listRuns

```python
from grad import Grad

client = Grad()
for run in client.runs.list(status=["failed", "cancelled"], search="support"):
    print(run.id, run.name, run.status)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const run of grad.runs.list({
  status: ["failed", "cancelled"],
  search: "support",
})) {
  console.log(run.id, run.name, run.status);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
opts := grad.RunListOptions{Status: []grad.RunStatus{grad.RunFailed, grad.RunCancelled}, Search: "support"}
for run, err := range client.Runs.List(ctx, opts) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(run.ID, run.Name, run.Status)
}
```

```rust
use grad::{RunFilter, RunStatus};

let client = grad::Client::new();
let filter = RunFilter {
    status: vec![RunStatus::Failed, RunStatus::Cancelled],
    search: Some("support".into()),
};
for run in client.runs().list_all(&filter).await? {
    println!("{} {} {}", run.id, run.name, run.status);
}
```

```bash
grad runs list --status failed,cancelled --search support
```

## countRuns

```python
from grad import Grad

client = Grad()
counts = client.runs.counts(search="support")
print(counts["total"], counts["by_status"]["running"])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const counts = await grad.runs.counts({ search: "support" });
console.log(counts.total, counts.byStatus.running);
```

```go
ctx := context.Background()
client := grad.NewClient()
counts, err := client.Runs.Counts(ctx, "support")
if err != nil {
	log.Fatal(err)
}
fmt.Println(counts.Total, counts.ByStatus.Running)
```

```rust
let client = grad::Client::new();
let counts = client.runs().counts(Some("support")).await?;
println!("{} {}", counts.total, counts.by_status.running);
```

```bash
grad runs counts --search support
```

## getRun

```python
from grad import Grad

client = Grad()
run = client.runs.get("run_3f9c0a1b2c3d4e5f60718293")
print(run.status, run.cost_usd)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const run = await grad.runs.get("run_3f9c0a1b2c3d4e5f60718293");
console.log(run.status, run.costUsd);
```

```go
ctx := context.Background()
client := grad.NewClient()
run, err := client.Runs.Get(ctx, "run_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(run.Status, run.CostUSD)
```

```rust
let client = grad::Client::new();
let run = client.runs().get("run_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {}", run.status, run.cost_usd);
```

```bash
grad runs get run_3f9c0a1b2c3d4e5f60718293
```

## listRunMetrics

```python
from grad import Grad

client = Grad()
for point in client.runs.metrics("run_3f9c0a1b2c3d4e5f60718293"):
    print(point.step, point.loss, point.eval_loss)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const point of grad.runs.metrics("run_3f9c0a1b2c3d4e5f60718293")) {
  console.log(point.step, point.loss, point.evalLoss);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for point, err := range client.Runs.Metrics(ctx, "run_3f9c0a1b2c3d4e5f60718293", false) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(point.Step, point.Loss, point.EvalLoss)
}
```

```rust
use grad::MetricsQuery;

let client = grad::Client::new();
let page = client.runs().metrics("run_3f9c0a1b2c3d4e5f60718293", &MetricsQuery::default()).await?;
for point in page.data {
    println!("{} {:?} {:?}", point.step, point.loss, point.eval_loss);
}
```

```bash
grad runs metrics run_3f9c0a1b2c3d4e5f60718293
```

## listRunEvents

```python
from grad import Grad

client = Grad()
for event in client.runs.events("run_3f9c0a1b2c3d4e5f60718293", follow=True):
    print(event.type, event)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const event of grad.runs.events("run_3f9c0a1b2c3d4e5f60718293", {
  follow: true,
})) {
  console.log(event.type, event);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
events := client.Runs.Events(ctx, "run_3f9c0a1b2c3d4e5f60718293", grad.EventsOptions{Follow: true})
for event, err := range events {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(event.Type, event)
}
```

```rust
let client = grad::Client::new();
let mut events = client.runs().events("run_3f9c0a1b2c3d4e5f60718293", true);
while let Some(event) = events.next().await {
    let event = event?;
    println!("{} {:?}", event.type_name(), event);
}
```

```bash
grad runs events run_3f9c0a1b2c3d4e5f60718293 --follow
```

## cancelRun

```python
from grad import Grad

client = Grad()
run = client.runs.cancel("run_3f9c0a1b2c3d4e5f60718293")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const run = await grad.runs.cancel("run_3f9c0a1b2c3d4e5f60718293");
```

```go
ctx := context.Background()
client := grad.NewClient()
run, err := client.Runs.Cancel(ctx, "run_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(run.Status)
```

```rust
let client = grad::Client::new();
let run = client.runs().cancel("run_3f9c0a1b2c3d4e5f60718293").await?;
```

```bash
grad runs cancel run_3f9c0a1b2c3d4e5f60718293
```

## resumeRun

```python
from grad import Grad

client = Grad()
run = client.runs.resume("run_3f9c0a1b2c3d4e5f60718293", max_cost_usd=10)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const run = await grad.runs.resume("run_3f9c0a1b2c3d4e5f60718293", {
  maxCostUsd: 10,
});
```

```go
ctx := context.Background()
client := grad.NewClient()
run, err := client.Runs.Resume(ctx, "run_3f9c0a1b2c3d4e5f60718293", grad.ResumeOptions{MaxCostUSD: 10})
if err != nil {
	log.Fatal(err)
}
fmt.Println(run.Status)
```

```rust
let client = grad::Client::new();
let run = client.runs().resume("run_3f9c0a1b2c3d4e5f60718293", Some(10.0)).await?;
```

```bash
grad runs resume run_3f9c0a1b2c3d4e5f60718293 --max-cost-usd 10
```

## listRunCheckpoints

```python
from grad import Grad

client = Grad()
for checkpoint in client.runs.checkpoints("run_3f9c0a1b2c3d4e5f60718293"):
    print(checkpoint.id, checkpoint.step, checkpoint.eval_score)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for (const checkpoint of await grad.runs.checkpoints(
  "run_3f9c0a1b2c3d4e5f60718293",
)) {
  console.log(checkpoint.id, checkpoint.step, checkpoint.evalScore);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
checkpoints, err := client.Runs.Checkpoints(ctx, "run_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
for _, checkpoint := range checkpoints {
	fmt.Println(checkpoint.ID, checkpoint.Step, checkpoint.EvalScore)
}
```

```rust
let client = grad::Client::new();
for checkpoint in client.runs().checkpoints_all("run_3f9c0a1b2c3d4e5f60718293").await? {
    println!("{} {} {:?}", checkpoint.id, checkpoint.step, checkpoint.eval_score);
}
```

```bash
grad runs checkpoints run_3f9c0a1b2c3d4e5f60718293
```

## promoteCheckpoint

```python
from grad import Grad

client = Grad()
artifact = client.checkpoints.promote("ckpt_3f9c0a1b2c3d4e5f60718293", name="support-sft-step-400")
print(artifact.id)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const artifact = await grad.checkpoints.promote(
  "ckpt_3f9c0a1b2c3d4e5f60718293",
  {
    name: "support-sft-step-400",
  },
);
console.log(artifact.id);
```

```go
ctx := context.Background()
client := grad.NewClient()
artifact, err := client.Checkpoints.Promote(ctx, "ckpt_3f9c0a1b2c3d4e5f60718293", "support-sft-step-400")
if err != nil {
	log.Fatal(err)
}
fmt.Println(artifact.ID)
```

```rust
let client = grad::Client::new();
let artifact = client
    .checkpoints()
    .promote("ckpt_3f9c0a1b2c3d4e5f60718293", Some("support-sft-step-400"))
    .await?;
println!("{}", artifact.id);
```

```bash
grad checkpoints promote ckpt_3f9c0a1b2c3d4e5f60718293 --name support-sft-step-400
```

## listArtifacts

```python
from grad import Grad

client = Grad()
for artifact in client.artifacts.list(search="support"):
    print(artifact.id, artifact.base_model)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const artifact of grad.artifacts.list({ search: "support" })) {
  console.log(artifact.id, artifact.baseModel);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for artifact, err := range client.Artifacts.List(ctx, grad.ArtifactListOptions{Search: "support"}) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(artifact.ID, artifact.BaseModel)
}
```

```rust
use grad::ArtifactFilter;

let client = grad::Client::new();
let filter = ArtifactFilter { search: Some("support".into()), ..Default::default() };
for artifact in client.artifacts().list_all(&filter).await? {
    println!("{} {}", artifact.id, artifact.base_model);
}
```

```bash
grad artifacts list --search support
```

## getArtifact

```python
from grad import Grad

client = Grad()
artifact = client.artifacts.get("support-sft@2026-11-28-1")
print(artifact.base_model, artifact.size_bytes)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const artifact = await grad.artifacts.get("support-sft@2026-11-28-1");
console.log(artifact.baseModel, artifact.sizeBytes);
```

```go
ctx := context.Background()
client := grad.NewClient()
artifact, err := client.Artifacts.Get(ctx, "support-sft@2026-11-28-1")
if err != nil {
	log.Fatal(err)
}
fmt.Println(artifact.BaseModel, artifact.SizeBytes)
```

```rust
let client = grad::Client::new();
let artifact = client.artifacts().get("support-sft@2026-11-28-1").await?;
println!("{} {}", artifact.base_model, artifact.size_bytes);
```

```bash
grad artifacts get support-sft@2026-11-28-1
```

## getArtifactDownloadUrl

```python
from grad import Grad

client = Grad()
link = client.artifacts.download_url("support-sft@2026-11-28-1")
print(link["url"], link["expires_at"])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const link = await grad.artifacts.downloadUrl("support-sft@2026-11-28-1");
console.log(link.url, link.expiresAt);
```

```go
ctx := context.Background()
client := grad.NewClient()
link, err := client.Artifacts.DownloadURL(ctx, "support-sft@2026-11-28-1")
if err != nil {
	log.Fatal(err)
}
fmt.Println(link.URL, link.ExpiresAt)
```

```rust
let client = grad::Client::new();
let link = client.artifacts().download_url("support-sft@2026-11-28-1").await?;
println!("{} {}", link.url, link.expires_at);
```

```bash
grad artifacts download support-sft@2026-11-28-1 --url
```

## downloadArtifact

```python
from grad import Grad

client = Grad()
path = client.artifacts.download("support-sft@2026-11-28-1", "./support-sft")  # verified PEFT directory
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.artifacts.download("support-sft@2026-11-28-1", "./support-sft", {
  extract: true,
});
```

```go
ctx := context.Background()
client := grad.NewClient()
_, err := client.Artifacts.Download(ctx, "support-sft@2026-11-28-1", "./support-sft", grad.Extract())
if err != nil {
	log.Fatal(err)
}
```

```rust
use grad::DownloadOptions;

let client = grad::Client::new();
let dir = DownloadOptions::extract("./support-sft"); // verified against its SHA-256
client.artifacts().download("support-sft@2026-11-28-1", &dir).await?;
```

```bash
grad artifacts download support-sft@2026-11-28-1 --output ./support-sft
```

## createArtifactImport

```python
from grad import Grad

client = Grad()
pending = client.artifacts.from_hf(
    "hf://acme/support-lora", base="qwen/qwen3-8b", revision="main", name="support-lora"
)
artifact = pending.wait()
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const artifact = await grad.artifacts
  .fromHf("hf://acme/support-lora", {
    base: "qwen/qwen3-8b",
    revision: "main",
    name: "support-lora",
  })
  .wait();
```

```go
ctx := context.Background()
client := grad.NewClient()
pending, err := client.Artifacts.FromHF(ctx, "hf://acme/support-lora", grad.FromHFParams{
	Base:     "qwen/qwen3-8b",
	Revision: "main",
	Name:     "support-lora",
})
if err != nil {
	log.Fatal(err)
}
artifact, err := pending.Wait(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(artifact.ID)
```

```rust
use grad::{ArtifactHfOptions, WaitOptions};

let client = grad::Client::new();
let opts = ArtifactHfOptions {
    base: "qwen/qwen3-8b".into(),
    revision: Some("main".into()),
    name: Some("support-lora".into()),
    ..Default::default()
};
let pending = client.artifacts().from_hf("hf://acme/support-lora", &opts).await?;
let artifact = client.artifacts().wait_import(&pending.id, &WaitOptions::default()).await?;
```

```bash
grad artifacts import hf://acme/support-lora@main --base qwen/qwen3-8b --name support-lora
```

## getArtifactImport

```python
from grad import Grad

client = Grad()
job = client.artifacts.get_import("imp_3f9c0a1b2c3d4e5f60718293")
print(job.status, job.artifact_id)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const job = await grad.artifacts.getImport("imp_3f9c0a1b2c3d4e5f60718293");
console.log(job.status, job.artifactId);
```

```go
ctx := context.Background()
client := grad.NewClient()
job, err := client.Artifacts.GetImport(ctx, "imp_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(job.Status, job.ArtifactID)
```

```rust
let client = grad::Client::new();
let job = client.artifacts().get_import("imp_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {:?}", job.status, job.artifact_id);
```

```bash
grad artifacts get-import imp_3f9c0a1b2c3d4e5f60718293
```

## listUsage

```python
from grad import Grad

client = Grad()
for row in client.usage.list(from_="2026-11-01"):
    print(row.created_at, row.kind, row.cost_usd)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const row of grad.usage.list({ from: "2026-11-01" })) {
  console.log(row.createdAt, row.kind, row.costUsd);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for row, err := range client.Usage.List(ctx, grad.WithUsageFrom("2026-11-01")) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(row.CreatedAt, row.Kind, row.CostUSD)
}
```

```rust
use grad::UsageQuery;

let client = grad::Client::new();
for row in client.usage().list_all(&UsageQuery::new().from("2026-11-01")).await? {
    println!("{} {} {}", row.created_at, row.kind, row.cost_usd);
}
```

```bash
grad usage list --from 2026-11-01
```

## getUsageSummary

```python
from grad import Grad

client = Grad()
summary = client.usage.summary(from_="2026-11-01", group_by="model")
print(summary.cost_usd, summary.tokens)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const summary = await grad.usage.summary({
  from: "2026-11-01",
  groupBy: "model",
});
console.log(summary.costUsd, summary.tokens);
```

```go
ctx := context.Background()
client := grad.NewClient()
summary, err := client.Usage.Summary(ctx, grad.WithUsageFrom("2026-11-01"), grad.WithUsageGroupBy("model"))
if err != nil {
	log.Fatal(err)
}
fmt.Println(summary.CostUSD, summary.Tokens)
```

```rust
use grad::{UsageGroupBy, UsageSummaryQuery};

let client = grad::Client::new();
let query = UsageSummaryQuery::new().from("2026-11-01").group_by(UsageGroupBy::Model);
let summary = client.usage().summary(&query).await?;
println!("{} {}", summary.cost_usd, summary.tokens);
```

```bash
grad usage --from 2026-11-01 --by model
```

## planEval

```python
from grad import Grad, Judge

client = Grad()
helpful = Judge(
    name="helpful",
    model="qwen/qwen3-32b",
    prompt="Score 1 if the answer resolves the request, else 0.",
)
plan = client.evals.plan(
    name="sft-vs-base",
    models=["support-sft@latest", "qwen/qwen3-8b"],
    baseline="qwen/qwen3-8b",
    dataset="support-prod",
    rubric=[helpful],
    limit=200,
)
print(plan.estimated_cost_usd)
```

```ts
import { Grad, Judge } from "@gradiated/grad";

const grad = new Grad();
const plan = await grad.evals.plan({
  name: "sft-vs-base",
  models: ["support-sft@latest", "qwen/qwen3-8b"],
  baseline: "qwen/qwen3-8b",
  dataset: "support-prod",
  rubric: [
    new Judge({
      name: "helpful",
      model: "qwen/qwen3-32b",
      prompt: "Score 1 if the answer resolves the request, else 0.",
    }),
  ],
  limit: 200,
});
console.log(plan.estimatedCostUsd);
```

```go
ctx := context.Background()
client := grad.NewClient()
plan, err := client.Evals.Plan(ctx, grad.EvalParams{
	Name:     "sft-vs-base",
	Models:   []string{"support-sft@latest", "qwen/qwen3-8b"},
	Baseline: "qwen/qwen3-8b",
	Dataset:  grad.DatasetName("support-prod"),
	Rubric: grad.Rubric{grad.Judge{
		Name:   "helpful",
		Model:  "qwen/qwen3-32b",
		Prompt: "Score 1 if the answer resolves the request, else 0.",
	}},
	Limit: 200,
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(plan.EstimatedCostUSD)
```

```rust
use grad::{EvalRubricItem, EvalRubricItemKind, PlanEvalRequest};

let client = grad::Client::new();
let req = PlanEvalRequest {
    name: Some("sft-vs-base".into()),
    models: vec!["support-sft@latest".into(), "qwen/qwen3-8b".into()],
    baseline: Some("qwen/qwen3-8b".into()),
    dataset: "support-prod".into(),
    rubric: Some(vec![EvalRubricItem {
        name: "helpful".into(),
        kind: EvalRubricItemKind::Judge,
        model: Some("qwen/qwen3-32b".into()),
        prompt: Some("Score 1 if the answer resolves the request, else 0.".into()),
        ..Default::default()
    }]),
    limit: Some(200),
    ..Default::default()
};
let plan = client.evals().plan(&req).await?;
println!("{}", plan.estimated_cost_usd);
```

```bash
grad evals plan --name sft-vs-base --models support-sft@latest,qwen/qwen3-8b --baseline qwen/qwen3-8b --dataset support-prod --rubric rubric.yaml --limit 200
```

## createEval

```python
from grad import Grad, Judge

client = Grad()
helpful = Judge(
    name="helpful",
    model="qwen/qwen3-32b",
    prompt="Score 1 if the answer resolves the request, else 0.",
)
ev = client.evals.create(
    name="sft-vs-base",
    models=["support-sft@latest", "qwen/qwen3-8b"],
    baseline="qwen/qwen3-8b",
    dataset="support-prod",
    rubric=[helpful],
    limit=200,
)
ev.wait()
print(ev.summary_table())
```

```ts
import { Grad, Judge } from "@gradiated/grad";

const grad = new Grad();
const ev = await grad.evals
  .create({
    name: "sft-vs-base",
    models: ["support-sft@latest", "qwen/qwen3-8b"],
    baseline: "qwen/qwen3-8b",
    dataset: "support-prod",
    rubric: [
      new Judge({
        name: "helpful",
        model: "qwen/qwen3-32b",
        prompt: "Score 1 if the answer resolves the request, else 0.",
      }),
    ],
    limit: 200,
  })
  .wait();
console.log(ev.summaryTable());
```

```go
ctx := context.Background()
client := grad.NewClient()
ev, err := client.Evals.Create(ctx, grad.EvalParams{
	Name:     "sft-vs-base",
	Models:   []string{"support-sft@latest", "qwen/qwen3-8b"},
	Baseline: "qwen/qwen3-8b",
	Dataset:  grad.DatasetName("support-prod"),
	Rubric: grad.Rubric{grad.Judge{
		Name:   "helpful",
		Model:  "qwen/qwen3-32b",
		Prompt: "Score 1 if the answer resolves the request, else 0.",
	}},
	Limit: 200,
}).Wait(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(ev.SummaryTable())
```

```rust
use grad::{CreateOptions, EvalRubricItem, EvalRubricItemKind, PlanEvalRequest};

let client = grad::Client::new();
let req = PlanEvalRequest {
    name: Some("sft-vs-base".into()),
    models: vec!["support-sft@latest".into(), "qwen/qwen3-8b".into()],
    baseline: Some("qwen/qwen3-8b".into()),
    dataset: "support-prod".into(),
    rubric: Some(vec![EvalRubricItem {
        name: "helpful".into(),
        kind: EvalRubricItemKind::Judge,
        model: Some("qwen/qwen3-32b".into()),
        prompt: Some("Score 1 if the answer resolves the request, else 0.".into()),
        ..Default::default()
    }]),
    limit: Some(200),
    ..Default::default()
};
let ev = client.evals().create(&req, &CreateOptions::default()).await?;
```

```bash
grad evals create --name sft-vs-base --models support-sft@latest,qwen/qwen3-8b --baseline qwen/qwen3-8b --dataset support-prod --rubric rubric.yaml --limit 200 --wait
```

## listEvals

```python
from grad import Grad

client = Grad()
for ev in client.evals.list(status="running", search="sft-vs-base"):
    print(ev.id, ev.name, ev.status)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const ev of grad.evals.list({
  status: "running",
  search: "sft-vs-base",
})) {
  console.log(ev.id, ev.name, ev.status);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for ev, err := range client.Evals.List(ctx, grad.EvalListOptions{Status: []grad.EvalStatus{"running"}, Search: "sft-vs-base"}) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(ev.ID, ev.Name, ev.Status)
}
```

```rust
use grad::{EvalFilter, EvalStatus};

let client = grad::Client::new();
let filter = EvalFilter { status: vec![EvalStatus::Running], search: Some("sft-vs-base".into()) };
for ev in client.evals().list_all(&filter).await? {
    println!("{} {} {}", ev.id, ev.name, ev.status);
}
```

```bash
grad evals list --status running --search sft-vs-base
```

## getEval

```python
from grad import Grad

client = Grad()
ev = client.evals.get("eval_3f9c0a1b2c3d4e5f60718293")
print(ev.summary_table())
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const ev = await grad.evals.get("eval_3f9c0a1b2c3d4e5f60718293");
console.log(ev.summaryTable());
```

```go
ctx := context.Background()
client := grad.NewClient()
ev, err := client.Evals.Get(ctx, "eval_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(ev.SummaryTable())
```

```rust
let client = grad::Client::new();
let ev = client.evals().get("eval_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {}", ev.status, ev.total_cost_usd);
```

```bash
grad evals get eval_3f9c0a1b2c3d4e5f60718293   # or its name: grad evals get sft-vs-base
```

## listEvalOutputs

```python
from grad import Grad

client = Grad()
for output in client.evals.outputs("eval_3f9c0a1b2c3d4e5f60718293", missing_scorer="sql_runs"):
    print(output.id, output.model, output.output)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const output of grad.evals.outputs(
  "eval_3f9c0a1b2c3d4e5f60718293",
)) {
  console.log(output.id, output.model, output.output);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for output, err := range client.Evals.Outputs(ctx, "eval_3f9c0a1b2c3d4e5f60718293", "") {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(output.ID, output.Model, output.Output)
}
```

```rust
use grad::ListParams;

let client = grad::Client::new();
let page = client
    .evals()
    .outputs("eval_3f9c0a1b2c3d4e5f60718293", None, Some("sql_runs"), &ListParams::default())
    .await?;
for output in page.data {
    println!("{} {} {:?}", output.id, output.model, output.output);
}
```

## postEvalScores

```python
from grad import Grad

client = Grad()
result = client.evals.post_scores(
    "eval_3f9c0a1b2c3d4e5f60718293",
    [{"output_id": "evout_3f9c0a1b2c3d4e5f60718293", "scorer": "sql_runs", "score": 1}],
)
print(result["accepted"])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const result = await grad.evals.postScores("eval_3f9c0a1b2c3d4e5f60718293", [
  { outputId: "evout_3f9c0a1b2c3d4e5f60718293", scorer: "sql_runs", score: 1 },
]);
console.log(result.accepted);
```

```go
ctx := context.Background()
client := grad.NewClient()
result, err := client.Evals.PostScores(ctx, "eval_3f9c0a1b2c3d4e5f60718293", []grad.EvalScore{
	{OutputID: "evout_3f9c0a1b2c3d4e5f60718293", Scorer: "sql_runs", Score: 1},
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(result.Accepted)
```

```rust
use grad::LocalScore;

let client = grad::Client::new();
let scores = [LocalScore {
    output_id: "evout_3f9c0a1b2c3d4e5f60718293".into(),
    scorer: "sql_runs".into(),
    score: 1.0,
}];
let result = client.evals().post_scores("eval_3f9c0a1b2c3d4e5f60718293", &scores).await?;
println!("{}", result.accepted);
```

## listEvalResults

```python
from grad import Grad

client = Grad()
for result in client.evals.results("eval_3f9c0a1b2c3d4e5f60718293", model="support-sft@latest"):
    print(result.task_id, result.score)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const results = grad.evals.results("eval_3f9c0a1b2c3d4e5f60718293", {
  model: "support-sft@latest",
});
for await (const result of results) {
  console.log(result.taskId, result.score);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for result, err := range client.Evals.Results(ctx, "eval_3f9c0a1b2c3d4e5f60718293", "support-sft@latest") {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(result.TaskID, result.Score)
}
```

```rust
use grad::ListParams;

let client = grad::Client::new();
let page = client
    .evals()
    .results("eval_3f9c0a1b2c3d4e5f60718293", Some("support-sft@latest"), &ListParams::default())
    .await?;
for result in page.data {
    println!("{} {}", result.task_id, result.score);
}
```

```bash
grad evals results eval_3f9c0a1b2c3d4e5f60718293
```

## listEvalFailures

```python
from grad import Grad

client = Grad()
failures = client.evals.failures("eval_3f9c0a1b2c3d4e5f60718293", threshold=0.8)
hard = failures.to_dataset("support-hard")  # mine them into a new dataset
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const failures = await grad.evals.failures("eval_3f9c0a1b2c3d4e5f60718293", {
  threshold: 0.8,
});
const hard = await failures.toDataset("support-hard"); // mine them into a new dataset
```

```go
ctx := context.Background()
client := grad.NewClient()
failures, err := client.Evals.Failures(ctx, "eval_3f9c0a1b2c3d4e5f60718293", grad.FailureOptions{Threshold: grad.Float(0.8)})
if err != nil {
	log.Fatal(err)
}
hard, err := failures.ToDataset(ctx, "support-hard") // mine them into a new dataset
if err != nil {
	log.Fatal(err)
}
fmt.Println(hard.RecordCount)
```

```rust
use grad::ListParams;

let client = grad::Client::new();
let page = client
    .evals()
    .failures("eval_3f9c0a1b2c3d4e5f60718293", None, Some(0.8), &ListParams::default())
    .await?;
for failure in page.data {
    println!("{} {}", failure.task_id, failure.score);
}
```

```bash
grad evals failures eval_3f9c0a1b2c3d4e5f60718293 --threshold 0.8
```

## cancelEval

```python
from grad import Grad

client = Grad()
ev = client.evals.cancel("eval_3f9c0a1b2c3d4e5f60718293")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const ev = await grad.evals.cancel("eval_3f9c0a1b2c3d4e5f60718293");
```

```go
ctx := context.Background()
client := grad.NewClient()
ev, err := client.Evals.Cancel(ctx, "eval_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(ev.Status)
```

```rust
let client = grad::Client::new();
let ev = client.evals().cancel("eval_3f9c0a1b2c3d4e5f60718293").await?;
```

```bash
grad evals cancel eval_3f9c0a1b2c3d4e5f60718293
```

## createIntegration

```python
import os
from grad import Grad

client = Grad()
integration = client.integrations.create(
    "langfuse",
    credentials={
        "public_key": os.environ["LANGFUSE_PUBLIC_KEY"],
        "secret_key": os.environ["LANGFUSE_SECRET_KEY"],
    },
)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const integration = await grad.integrations.create({
  provider: "langfuse",
  credentials: {
    publicKey: process.env.LANGFUSE_PUBLIC_KEY!,
    secretKey: process.env.LANGFUSE_SECRET_KEY!,
  },
});
```

```go
ctx := context.Background()
client := grad.NewClient()
integration, err := client.Integrations.Create(ctx, grad.IntegrationParams{
	Provider: "langfuse",
	Credentials: grad.Credentials{
		PublicKey: os.Getenv("LANGFUSE_PUBLIC_KEY"),
		SecretKey: os.Getenv("LANGFUSE_SECRET_KEY"),
	},
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(integration.Name)
```

```rust
use grad::{CreateIntegration, Credentials};

let client = grad::Client::new();
let req = CreateIntegration::new("langfuse").credentials(Credentials::langfuse(
    std::env::var("LANGFUSE_PUBLIC_KEY")?,
    std::env::var("LANGFUSE_SECRET_KEY")?,
));
let integration = client.integrations().create(&req).await?;
```

```bash
grad integrations add langfuse --from-env
```

## listIntegrations

```python
from grad import Grad

client = Grad()
for integration in client.integrations.list():
    print(integration.name, integration.provider, integration.status)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const integration of grad.integrations.list()) {
  console.log(integration.name, integration.provider, integration.status);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for integration, err := range client.Integrations.List(ctx, "") {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(integration.Name, integration.Provider, integration.Status)
}
```

```rust
let client = grad::Client::new();
for integration in client.integrations().list_all(None).await? {
    println!("{} {} {}", integration.name, integration.provider, integration.status);
}
```

```bash
grad integrations list
```

## getIntegration

```python
from grad import Grad

client = Grad()
integration = client.integrations.get("langfuse")  # never its credentials
print(integration.status, integration.used_by)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const integration = await grad.integrations.get("langfuse"); // never its credentials
console.log(integration.status, integration.usedBy);
```

```go
ctx := context.Background()
client := grad.NewClient()
integration, err := client.Integrations.Get(ctx, "langfuse") // never its credentials
if err != nil {
	log.Fatal(err)
}
fmt.Println(integration.Status, integration.UsedBy)
```

```rust
let client = grad::Client::new();
let integration = client.integrations().get("langfuse").await?; // never its credentials
println!("{} {:?}", integration.status, integration.used_by);
```

```bash
grad integrations get langfuse
```

## updateIntegration

```python
import os
from grad import Grad

client = Grad()
integration = client.integrations.update(
    "langfuse", credentials={"secret_key": os.environ["LANGFUSE_SECRET_KEY"]}
)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const integration = await grad.integrations.update("langfuse", {
  credentials: { secretKey: process.env.LANGFUSE_SECRET_KEY! },
});
```

```go
ctx := context.Background()
client := grad.NewClient()
integration, err := client.Integrations.Update(ctx, "langfuse", grad.IntegrationUpdate{
	Credentials: &grad.Credentials{SecretKey: os.Getenv("LANGFUSE_SECRET_KEY")},
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(integration.Status)
```

```rust
use grad::{Credentials, IntegrationUpdate};

let client = grad::Client::new();
let change = IntegrationUpdate::credentials(Credentials {
    secret_key: Some(std::env::var("LANGFUSE_SECRET_KEY")?),
    ..Default::default()
});
let integration = client.integrations().update("langfuse", &change).await?;
```

```bash
grad integrations update langfuse --from-env
```

## testIntegration

```python
from grad import Grad

client = Grad()
integration = client.integrations.test("langfuse")
print(integration.status, integration.last_error)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const integration = await grad.integrations.test("langfuse");
console.log(integration.status, integration.lastError);
```

```go
ctx := context.Background()
client := grad.NewClient()
integration, err := client.Integrations.Test(ctx, "langfuse")
if err != nil {
	log.Fatal(err)
}
fmt.Println(integration.Status, integration.LastError)
```

```rust
let client = grad::Client::new();
let integration = client.integrations().test("langfuse").await?;
println!("{} {:?}", integration.status, integration.last_error);
```

```bash
grad integrations test langfuse
```

## deleteIntegration

```python
from grad import Grad

client = Grad()
client.integrations.delete("langfuse")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.integrations.delete("langfuse");
```

```go
ctx := context.Background()
client := grad.NewClient()
if err := client.Integrations.Delete(ctx, "langfuse"); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
client.integrations().delete("langfuse").await?;
```

```bash
grad integrations rm langfuse
```

## createDatasetSource

```python
from grad import Grad

client = Grad()
source = client.datasets.get("support-prod").add_source(
    integration="langfuse",
    filters={"environment": "production", "has_feedback": True},
    schedule="*/15 * * * *",
)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const source = await grad.sources.create("support-prod", {
  integration: "langfuse",
  filters: { environment: "production", has_feedback: true },
  schedule: "*/15 * * * *",
});
```

```go
ctx := context.Background()
client := grad.NewClient()
source, err := client.Sources.Create(ctx, grad.DatasetName("support-prod"), grad.SourceParams{
	Integration: grad.IntegrationName("langfuse"),
	Filters:     map[string]any{"environment": "production", "has_feedback": true},
	Schedule:    "*/15 * * * *",
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(source.ID)
```

```rust
use grad::SourceProvider;
use serde_json::json;

let client = grad::Client::new();
let mut provider = SourceProvider::from_integration("langfuse");
provider.filters.insert("environment".into(), json!("production"));
provider.filters.insert("has_feedback".into(), json!(true));
let source = client.sources().create("support-prod", &provider, Some("*/15 * * * *")).await?;
```

```bash
grad sources add support-prod --from langfuse --filter environment=production --filter has_feedback=true --schedule "*/15 * * * *"
```

## listSources

```python
from grad import Grad

client = Grad()
for source in client.sources.list(dataset="support-prod"):
    print(source.id, source.status, source.last_error)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const source of grad.sources.list({ dataset: "support-prod" })) {
  console.log(source.id, source.status, source.lastError);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for source, err := range client.Sources.List(ctx, grad.DatasetName("support-prod")) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(source.ID, source.Status, source.LastError)
}
```

```rust
let client = grad::Client::new();
for source in client.sources().list_all(Some("support-prod")).await? {
    println!("{} {} {:?}", source.id, source.status, source.last_error);
}
```

```bash
grad sources list
```

## getSource

```python
from grad import Grad

client = Grad()
source = client.sources.get("src_3f9c0a1b2c3d4e5f60718293")
print(source.status, source.last_synced_at)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const source = await grad.sources.get("src_3f9c0a1b2c3d4e5f60718293");
console.log(source.status, source.lastSyncedAt);
```

```go
ctx := context.Background()
client := grad.NewClient()
source, err := client.Sources.Get(ctx, "src_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(source.Status, source.LastSyncedAt)
```

```rust
let client = grad::Client::new();
let source = client.sources().get("src_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {:?}", source.status, source.last_synced_at);
```

```bash
grad sources get src_3f9c0a1b2c3d4e5f60718293
```

## updateSource

```python
from grad import Grad

client = Grad()
source = client.sources.update("src_3f9c0a1b2c3d4e5f60718293", sample_rate=0.5)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const source = await grad.sources.update("src_3f9c0a1b2c3d4e5f60718293", {
  sampleRate: 0.5,
});
```

```go
ctx := context.Background()
client := grad.NewClient()
source, err := client.Sources.Update(ctx, "src_3f9c0a1b2c3d4e5f60718293", grad.SourceUpdate{SampleRate: grad.Float(0.5)})
if err != nil {
	log.Fatal(err)
}
fmt.Println(source.SampleRate)
```

```rust
use grad::SourceUpdate;

let client = grad::Client::new();
let change = SourceUpdate { sample_rate: Some(0.5), ..Default::default() };
let source = client.sources().update("src_3f9c0a1b2c3d4e5f60718293", &change).await?;
```

```bash
grad sources update src_3f9c0a1b2c3d4e5f60718293 --sample-rate 0.5
```

## deleteSource

```python
from grad import Grad

client = Grad()
client.sources.delete("src_3f9c0a1b2c3d4e5f60718293")  # the dataset and its versions stay
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.sources.delete("src_3f9c0a1b2c3d4e5f60718293"); // the dataset and its versions stay
```

```go
ctx := context.Background()
client := grad.NewClient()
if err := client.Sources.Delete(ctx, "src_3f9c0a1b2c3d4e5f60718293"); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
client.sources().delete("src_3f9c0a1b2c3d4e5f60718293").await?; // the dataset and its versions stay
```

```bash
grad sources delete src_3f9c0a1b2c3d4e5f60718293
```

## syncSource

```python
from grad import Grad

client = Grad()
job = client.sources.sync("src_3f9c0a1b2c3d4e5f60718293", full=False)
print(job.wait().status)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const job = await grad.sources
  .sync("src_3f9c0a1b2c3d4e5f60718293", { full: false })
  .wait();
console.log(job.status);
```

```go
ctx := context.Background()
client := grad.NewClient()
job, err := client.Sources.Sync(ctx, "src_3f9c0a1b2c3d4e5f60718293").Wait(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(job.Status)
```

```rust
let client = grad::Client::new();
let job = client.sources().sync("src_3f9c0a1b2c3d4e5f60718293", false).await?;
```

```bash
grad sources sync src_3f9c0a1b2c3d4e5f60718293 --wait
```

## updateCheckpoint

```python
from grad import Grad

client = Grad()
checkpoint = client.checkpoints.update(
    "ckpt_3f9c0a1b2c3d4e5f60718293",
    ttl_s=86400,
    metadata={"stage": "eval-pass"},
)
print(checkpoint.expires_at)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const checkpoint = await grad.checkpoints.update(
  "ckpt_3f9c0a1b2c3d4e5f60718293",
  {
    ttlS: 86400,
    metadata: { stage: "eval-pass" },
  },
);
console.log(checkpoint.expiresAt);
```

```go
ctx := context.Background()
client := grad.NewClient()
ttl := 86400
checkpoint, err := client.Checkpoints.Update(ctx, "ckpt_3f9c0a1b2c3d4e5f60718293", grad.CheckpointUpdate{
	TTLS:     &ttl,
	Metadata: map[string]any{"stage": "eval-pass"},
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(checkpoint.ID)
```

```rust
let client = grad::Client::new();
let mut meta = serde_json::Map::new();
meta.insert("stage".into(), serde_json::json!("eval-pass"));
let checkpoint = client
    .checkpoints()
    .update(
        "ckpt_3f9c0a1b2c3d4e5f60718293",
        &grad::CheckpointUpdate {
            ttl_s: Some(Some(86400)),
            metadata: Some(meta),
        },
    )
    .await?;
println!("{}", checkpoint.id);
```

```bash
grad checkpoints update ckpt_3f9c0a1b2c3d4e5f60718293 --ttl-s 86400 --metadata '{"stage":"eval-pass"}'
```

## postEvalOutputs

```python
from grad import Grad

client = Grad()
res = client.wire.post_eval_outputs(
    "eval_3f9c0a1b2c3d4e5f60718293",
    {
        "outputs": [
            {
                "model": "qwen/qwen3-8b",
                "task_index": 0,
                "task_id": "task-1",
                "sample_index": 0,
                "record": {"messages": [{"role": "user", "content": "What is 12 * 7?"}]},
                "input": [{"role": "user", "content": "What is 12 * 7?"}],
                "output": "84",
                "scores": {"correct": 1},
            }
        ]
    },
)
print(res["accepted"])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const res = await grad.evals.postOutputs("eval_3f9c0a1b2c3d4e5f60718293", [
  {
    model: "qwen/qwen3-8b",
    taskIndex: 0,
    taskId: "task-1",
    sampleIndex: 0,
    record: { messages: [{ role: "user", content: "What is 12 * 7?" }] },
    input: [{ role: "user", content: "What is 12 * 7?" }],
    output: "84",
    scores: { correct: 1 },
  },
]);
console.log(res.accepted);
```

```go
ctx := context.Background()
client := grad.NewClient()
out := "84"
res, err := client.Evals.PostOutputs(ctx, "eval_3f9c0a1b2c3d4e5f60718293", []grad.ClientEvalOutputInput{
	{
		Model:       "qwen/qwen3-8b",
		TaskIndex:   0,
		TaskID:      "task-1",
		SampleIndex: 0,
		Record:      map[string]any{"messages": []map[string]any{{"role": "user", "content": "What is 12 * 7?"}}},
		Input:       []map[string]any{{"role": "user", "content": "What is 12 * 7?"}},
		Output:      &out,
		Scores:      map[string]float64{"correct": 1},
	},
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(res.Accepted)
```

```rust
let client = grad::Client::new();
let res = client
    .evals()
    .post_outputs(
        "eval_3f9c0a1b2c3d4e5f60718293",
        &[grad::ClientEvalOutputInput {
            model: "qwen/qwen3-8b".into(),
            task_index: 0,
            task_id: "task-1".into(),
            sample_index: 0,
            record: serde_json::json!({ "messages": [{ "role": "user", "content": "What is 12 * 7?" }] })
                .as_object()
                .unwrap()
                .clone(),
            input: vec![
                serde_json::json!({ "role": "user", "content": "What is 12 * 7?" })
                    .as_object()
                    .unwrap()
                    .clone(),
            ],
            output: Some("84".into()),
            expected_output: None,
            scores: std::collections::BTreeMap::from([("correct".into(), 1.0)]),
            error: None,
            trajectory: None,
            usage: None,
        }],
    )
    .await?;
println!("{}", res.accepted);
```

## completeEval

```python
from grad import Grad

client = Grad()
ev = client.wire.complete_eval("eval_3f9c0a1b2c3d4e5f60718293", {})
print(ev["status"])
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const ev = await grad.evals.complete("eval_3f9c0a1b2c3d4e5f60718293");
console.log(ev.status);
```

```go
ctx := context.Background()
client := grad.NewClient()
ev, err := client.Evals.Complete(ctx, "eval_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(ev.Status)
```

```rust
let client = grad::Client::new();
let ev = client.evals().complete("eval_3f9c0a1b2c3d4e5f60718293").await?;
println!("{:?}", ev.status);
```

## uploadMedia

```python
import base64
from grad import Grad

client = Grad()
raw = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
media = client.media.upload(raw, mime="image/png")
print(media.id)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const media = await grad.media.upload({
  kind: "image",
  mime: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
});
console.log(media.id);
```

```go
ctx := context.Background()
client := grad.NewClient()
media, err := client.Media.Upload(ctx, grad.UploadMediaRequest{
	Kind: grad.MediaKind("image"),
	Mime: grad.MediaMime("image/png"),
	Data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(media.ID)
```

```rust
let client = grad::Client::new();
let media = client
    .media()
    .upload(&grad::UploadMediaRequest {
        kind: grad::MediaItemKind::Image,
        mime: grad::MediaItemMime::ImagePng,
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".into(),
    })
    .await?;
println!("{}", media.id);
```

## getMedia

```python
from grad import Grad

client = Grad()
media = client.media.get("med_3f9c0a1b2c3d4e5f60718293")
print(media.mime, media.size_bytes)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const media = await grad.media.get("med_3f9c0a1b2c3d4e5f60718293");
console.log(media.mime, media.sizeBytes);
```

```go
ctx := context.Background()
client := grad.NewClient()
media, err := client.Media.Get(ctx, "med_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(media.Mime, media.SizeBytes)
```

```rust
let client = grad::Client::new();
let media = client.media().get("med_3f9c0a1b2c3d4e5f60718293").await?;
println!("{:?} {}", media.mime, media.size_bytes);
```

## createTrainer

```python
from grad import Grad

client = Grad()
trainer = client.trainers.create(
    model="qwen/qwen3-8b",
    max_cost_usd=20,
    name="support-loop",
)
print(trainer.id, trainer.status)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.create({
  model: "qwen/qwen3-8b",
  maxCostUsd: 20,
  name: "support-loop",
});
console.log(trainer.id, trainer.status);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Create(ctx, grad.TrainerParams{
	Model:      "qwen/qwen3-8b",
	MaxCostUSD: 20,
	Name:       "support-loop",
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(trainer.ID, trainer.Status)
```

```rust
let client = grad::Client::new();
let mut opts = grad::TrainerOptions::new(20.0);
opts.name = Some("support-loop".into());
let session = client.trainers().create("qwen/qwen3-8b", &opts).await?;
println!("{} {:?}", session.trainer().id, session.trainer().status);
```

## listTrainers

```python
from grad import Grad

client = Grad()
for trainer in client.trainers.list(search="support"):
    print(trainer.id, trainer.status, trainer.step)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const trainer of grad.trainers.list({ search: "support" })) {
  console.log(trainer.id, trainer.status, trainer.step);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for trainer, err := range client.Trainers.List(ctx, grad.TrainerListOptions{Search: "support"}) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(trainer.ID, trainer.Status, trainer.Step)
}
```

```rust
let client = grad::Client::new();
for trainer in client.trainers().list_all(Some("support")).await? {
    println!("{} {:?} {}", trainer.id, trainer.status, trainer.step);
}
```

```bash
grad runs list --kind interactive --search support
```

## getTrainer

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
print(trainer.status, trainer.step, trainer.usage().cost_usd)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
console.log(trainer.status, trainer.step, trainer.usage.costUsd);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(trainer.Status, trainer.Step, trainer.Usage.CostUSD)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().get("trn_3f9c0a1b2c3d4e5f60718293").await?;
println!("{:?} {} {}", trainer.status, trainer.step, trainer.usage.cost_usd);
```

```bash
grad runs get trn_3f9c0a1b2c3d4e5f60718293
```

## closeTrainer

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
trainer.close(abort=False)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.trainers.close("trn_3f9c0a1b2c3d4e5f60718293", { abort: false });
```

```go
ctx := context.Background()
client := grad.NewClient()
if _, err := client.Trainers.Close(ctx, "trn_3f9c0a1b2c3d4e5f60718293", false); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
client.trainers().close("trn_3f9c0a1b2c3d4e5f60718293", false).await?;
```

```bash
grad runs cancel trn_3f9c0a1b2c3d4e5f60718293
```

## trainerForwardBackward

```python
from grad import Grad, Record, losses

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
out = trainer.forward_backward(
    [
        Record(messages=[
            {"role": "user", "content": "Translate 'good morning' to French."},
            {"role": "assistant", "content": "Bonjour."},
        ])
    ],
    loss=losses.CrossEntropy(),
).result()
print(out.loss)
```

```ts
import { Grad, losses } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const out = await trainer.forwardBackward(
  [
    {
      messages: [
        { role: "user", content: "Translate 'good morning' to French." },
        { role: "assistant", content: "Bonjour." },
      ],
    },
  ],
  losses.crossEntropy(),
);
console.log(out.loss);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
out, err := trainer.ForwardBackward(ctx, []grad.Datum{
	{
		Messages: []grad.Message{
			{Role: "user", Content: "Translate 'good morning' to French."},
			{Role: "assistant", Content: "Bonjour."},
		},
	},
}, grad.CrossEntropy{}).Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(out.Loss)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let out = trainer
    .forward_backward(
        &[grad::Datum::chat(vec![
            grad::ChatMessage::user("Translate 'good morning' to French."),
            grad::ChatMessage::assistant("Bonjour."),
        ])],
        grad::Loss::CrossEntropy { scale: None },
    )
    .await?
    .result()
    .await?;
println!("{}", out.loss);
```

## trainerForward

```python
from grad import Grad, Record

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
out = trainer.forward(
    [
        Record(messages=[
            {"role": "user", "content": "Translate 'good morning' to French."},
            {"role": "assistant", "content": "Bonjour."},
        ])
    ],
    weights="current",
).result()
print(out.loss)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const out = await trainer.forward(
  [
    {
      messages: [
        { role: "user", content: "Translate 'good morning' to French." },
        { role: "assistant", content: "Bonjour." },
      ],
    },
  ],
  { weights: "current" },
);
console.log(out.loss);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
out, err := trainer.Forward(ctx, []grad.Datum{
	{
		Messages: []grad.Message{
			{Role: "user", Content: "Translate 'good morning' to French."},
			{Role: "assistant", Content: "Bonjour."},
		},
	},
}, "current").Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(out.Loss)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let out = trainer
    .forward(
        &[grad::Datum::chat(vec![
            grad::ChatMessage::user("Translate 'good morning' to French."),
            grad::ChatMessage::assistant("Bonjour."),
        ])],
        "current",
    )
    .await?
    .result()
    .await?;
println!("{:?}", out.loss);
```

## trainerOptimStep

```python
from grad import Grad, optim

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
step = trainer.optim_step(optim.AdamW(lr="auto", objective="sft")).result()
print(step.step, step.lr, step.grad_norm)
```

```ts
import { Grad, optim } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const step = await trainer.optimStep(
  optim.adamW({ lr: "auto", objective: "sft" }),
);
console.log(step.step, step.lr, step.gradNorm);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
step, err := trainer.OptimStep(ctx, grad.AdamW{AutoLR: true, Objective: "sft"}).Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(step.Step, step.LR, step.GradNorm)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let step = trainer.optim_step(grad::AdamW::auto(Some("sft"))).await?.result().await?;
println!("{} {:?} {:?}", step.step, step.lr, step.grad_norm);
```

## trainerSample

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
out = trainer.sample(
    [{"messages": [{"role": "user", "content": "What is 12 * 7?"}]}],
    max_tokens=128,
).result()
print(out.results[0].samples[0].text)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const out = await trainer.sample(
  [{ messages: [{ role: "user", content: "What is 12 * 7?" }] }],
  { maxTokens: 128 },
);
console.log(out.results[0]?.samples[0]?.text);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
out, err := trainer.Sample(ctx, []grad.Prompt{
	{Messages: []grad.Message{{Role: "user", Content: "What is 12 * 7?"}}},
}, grad.SampleOptions{MaxTokens: 128}).Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(out.Results[0].Samples[0].Text)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let out = trainer
    .sample(
        &[grad::Prompt::chat(vec![grad::ChatMessage::user("What is 12 * 7?")])],
        &grad::SampleOptions::new(128),
    )
    .await?
    .result()
    .await?;
println!("{}", out[0].samples[0].text);
```

## streamTrainerOp

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
stream = trainer.sample_stream(
    [{"messages": [{"role": "user", "content": "What is 12 * 7?"}]}],
    max_tokens=128,
)
for delta in stream:
    print(delta.text, end="", flush=True)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const stream = trainer.sampleStream(
  [{ messages: [{ role: "user", content: "What is 12 * 7?" }] }],
  { maxTokens: 128 },
);
for await (const delta of stream) {
  process.stdout.write(delta.text);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
stream := trainer.SampleStream(ctx, []grad.Prompt{
	{Messages: []grad.Message{{Role: "user", Content: "What is 12 * 7?"}}},
}, grad.SampleOptions{MaxTokens: 128})
for delta, err := range stream.Deltas(ctx) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Print(delta.Text)
}
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let mut stream = trainer
    .sample_stream(
        &[grad::Prompt::chat(vec![grad::ChatMessage::user("What is 12 * 7?")])],
        &grad::SampleOptions::new(128),
    )
    .await?;
while let Some(delta) = stream.next_delta().await? {
    print!("{}", delta.text);
}
```

## trainerSaveState

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
saved = trainer.save_state(name="step-1", ttl_s=86400).result()
print(saved.checkpoint.id, saved.checkpoint.expires_at)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const saved = await trainer.saveState({ name: "step-1", ttlS: 86400 });
console.log(saved.checkpoint.id, saved.checkpoint.expiresAt);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
ttl := 86400
saved, err := trainer.SaveState(ctx, "step-1", grad.SaveStateOptions{TTLS: &ttl}).Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(saved.Checkpoint.ID)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let saved = trainer
    .save_state_with(&grad::SaveStateOptions {
        name: Some("step-1".into()),
        ttl_s: Some(86400),
        metadata: None,
    })
    .await?
    .result()
    .await?;
println!("{}", saved.checkpoint.id);
```

## trainerExport

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
exported = trainer.export(name="support-loop-lora").result()
assert exported.artifact is not None
print(exported.artifact.id)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const exported = await trainer.export({ name: "support-loop-lora" });
console.log(exported.artifact.id);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
exported, err := trainer.Export(ctx, "support-loop-lora").Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(exported.Artifact.ID)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let exported = trainer.export(Some("support-loop-lora")).await?.result().await?;
println!("{}", exported.artifact.id);
```

## trainerRender

```python
from grad import Grad, Record

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
rendered = trainer.render([
    Record(messages=[
        {"role": "user", "content": "Translate 'good morning' to French."},
        {"role": "assistant", "content": "Bonjour."},
    ])
]).result()
print(len(rendered.data[0].tokens))
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const rendered = await trainer.render([
  {
    messages: [
      { role: "user", content: "Translate 'good morning' to French." },
      { role: "assistant", content: "Bonjour." },
    ],
  },
]);
console.log(rendered.data[0]?.tokens.length);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
rendered, err := trainer.Render(ctx, []grad.Datum{
	{
		Messages: []grad.Message{
			{Role: "user", Content: "Translate 'good morning' to French."},
			{Role: "assistant", Content: "Bonjour."},
		},
	},
}).Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(len(rendered.Data[0].Tokens))
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let rendered = trainer
    .render(&[grad::Datum::chat(vec![
        grad::ChatMessage::user("Translate 'good morning' to French."),
        grad::ChatMessage::assistant("Bonjour."),
    ])])
    .await?
    .result()
    .await?;
println!("{}", rendered[0].tokens.len());
```

## trainerSnapshot

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
with trainer.snapshot() as snap:
    print(snap.seq)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const snap = trainer.snapshot();
console.log(await snap.ready());
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
snap := trainer.Snapshot(ctx)
seq, err := snap.Ready(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(seq)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let snap = trainer.snapshot().await?;
println!("{}", snap.weights());
```

## listTrainerSnapshots

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
for snap in trainer.snapshots():
    print(snap.seq, snap.status, snap.step)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
for (const snap of await trainer.snapshots()) {
  console.log(snap.seq, snap.status, snap.step);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
snaps, err := trainer.Snapshots(ctx)
if err != nil {
	log.Fatal(err)
}
for _, snap := range snaps {
	fmt.Println(snap.Seq, snap.Status, snap.Step)
}
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
for snap in trainer.snapshots().await? {
    println!("{} {:?} {:?}", snap.seq, snap.status, snap.step);
}
```

## releaseTrainerSnapshot

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
snap = trainer.snapshot()
snap.release()
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const snap = trainer.snapshot();
await snap.release();
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
snap := trainer.Snapshot(ctx)
if _, err := snap.Release(ctx); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let snap = trainer.snapshot().await?;
snap.release().await?;
```

## sampleTrainerSnapshot

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
with trainer.snapshot() as snap:
    out = snap.sample(
        [{"messages": [{"role": "user", "content": "What is 12 * 7?"}]}],
        max_tokens=128,
        request_key="ep-1-turn-0",
    ).result()
    print(out.results[0].samples[0].text)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const snap = trainer.snapshot();
const out = await snap.sample(
  [{ messages: [{ role: "user", content: "What is 12 * 7?" }] }],
  { maxTokens: 128, requestKey: "ep-1-turn-0" },
);
console.log(out.results[0]?.samples[0]?.text);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
snap := trainer.Snapshot(ctx)
out, err := snap.Sample(ctx, []grad.Prompt{
	{Messages: []grad.Message{{Role: "user", Content: "What is 12 * 7?"}}},
}, grad.SnapshotSampleOptions{
	SampleOptions: grad.SampleOptions{MaxTokens: 128},
	RequestKey:    "ep-1-turn-0",
}).Result(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(out.Results[0].Samples[0].Text)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let snap = trainer.snapshot().await?;
let mut opts = grad::SnapshotSampleOptions::new(128);
opts.request_key = Some("ep-1-turn-0".into());
let out = snap
    .sample(
        &[grad::Prompt::chat(vec![grad::ChatMessage::user("What is 12 * 7?")])],
        &opts,
    )
    .await?
    .result()
    .await?;
println!("{}", out[0].samples[0].text);
```

## getApiKey

```python
from grad import Grad

client = Grad()
key = client.keys.get("key_3f9c0a1b2c3d4e5f60718293")
print(key.name, key.scopes)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const key = await grad.keys.get("key_3f9c0a1b2c3d4e5f60718293");
console.log(key.name, key.scopes);
```

```go
ctx := context.Background()
client := grad.NewClient()
key, err := client.Keys.Get(ctx, "key_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(key.Name, key.Scopes)
```

```rust
let client = grad::Client::new();
let key = client.keys().get("key_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {:?}", key.name, key.scopes);
```

```bash
grad keys get key_3f9c0a1b2c3d4e5f60718293
```

## getCheckpoint

```python
from grad import Grad

client = Grad()
checkpoint = client.checkpoints.get("ckpt_3f9c0a1b2c3d4e5f60718293")
print(checkpoint.id, checkpoint.step, checkpoint.eval_score)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const checkpoint = await grad.checkpoints.get("ckpt_3f9c0a1b2c3d4e5f60718293");
console.log(checkpoint.id, checkpoint.step, checkpoint.evalScore);
```

```go
ctx := context.Background()
client := grad.NewClient()
checkpoint, err := client.Checkpoints.Get(ctx, "ckpt_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
fmt.Println(checkpoint.ID, checkpoint.Step, checkpoint.EvalScore)
```

```rust
let client = grad::Client::new();
let checkpoint = client.checkpoints().get("ckpt_3f9c0a1b2c3d4e5f60718293").await?;
println!("{} {} {:?}", checkpoint.id, checkpoint.step, checkpoint.eval_score);
```

```bash
grad checkpoints get ckpt_3f9c0a1b2c3d4e5f60718293
```

## listArtifactImports

```python
from grad import Grad

client = Grad()
for job in client.artifacts.list_imports():
    print(job.id, job.status, job.artifact_id)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const job of grad.artifacts.listImports()) {
  console.log(job.id, job.status, job.artifactId);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
for job, err := range client.Artifacts.ListImports(ctx, grad.ArtifactImportListOptions{}) {
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(job.ID, job.Status, job.ArtifactID)
}
```

```rust
let client = grad::Client::new();
let page = client.artifacts().list_imports(None, &grad::ListParams::default()).await?;
for job in page.data {
    println!("{} {:?} {:?}", job.id, job.status, job.artifact_id);
}
```

```bash
grad artifacts list-imports
```

## logTrainerMetrics

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
point = trainer.log_metrics({"mean_reward": 0.75}, step=10)
print(point.step, point.metrics)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const point = await trainer.logMetrics({ mean_reward: 0.75 }, { step: 10 });
console.log(point.step, point.metrics);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
point, err := trainer.LogMetrics(ctx, 10, map[string]float64{"mean_reward": 0.75})
if err != nil {
	log.Fatal(err)
}
fmt.Println(point.Step, point.Metrics)
```

```rust
use std::collections::BTreeMap;

let client = grad::Client::new();
let mut metrics = BTreeMap::new();
metrics.insert("mean_reward".into(), 0.75);
let point = client
    .trainers()
    .log_metrics("trn_3f9c0a1b2c3d4e5f60718293", 10, &metrics, None)
    .await?;
println!("{} {:?}", point.step, point.metrics);
```

## createEnvironment

```python
from grad import Grad

client = Grad()
env = client.environments.push("./fix-bug", name="fix-bug", version="v1", format="harbor")
print(env.id, env.ref)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const env = await grad.environments.create({
  name: "fix-bug",
  version: "v1",
  format: "harbor",
  bundleTarGzB64:
    "H4sIAAAAAAAAA+3BMQEAAADCoPVPbQsvoAAAAAAAAAAAAAAAAP4GcwM92tQwAAA=",
});
console.log(env.id, env.ref);
```

```go
ctx := context.Background()
client := grad.NewClient()
version := "v1"
format := grad.EnvironmentFormat("harbor")
env, err := client.API.CreateEnvironment(ctx, &grad.CreateEnvironmentRequest{
	Name:           "fix-bug",
	Version:        &version,
	Format:         &format,
	BundleTarGzB64: "H4sIAAAAAAAAA+3BMQEAAADCoPVPbQsvoAAAAAAAAAAAAAAAAP4GcwM92tQwAAA=",
})
if err != nil {
	log.Fatal(err)
}
fmt.Println(env.ID, env.Name, env.Version)
```

```rust
let client = grad::Client::new();
let env = client
    .environments()
    .create(&grad::CreateEnvironmentRequest {
        name: "fix-bug".into(),
        version: Some("v1".into()),
        format: Some(grad::EnvironmentFormat::Harbor),
        bundle_tar_gz_b64: "H4sIAAAAAAAAA+3BMQEAAADCoPVPbQsvoAAAAAAAAAAAAAAAAP4GcwM92tQwAAA=".into(),
        default_spec: None,
    })
    .await?;
println!("{} {}@{}", env.id, env.name, env.version);
```

```bash
grad envs push ./fix-bug --name fix-bug --version v1 --format harbor
```

## listEnvironments

```python
from grad import Grad

client = Grad()
for env in client.environments.list():
    print(env.id, env.ref, env.task_count)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
for await (const env of grad.environments.list()) {
  console.log(env.id, env.ref, env.taskCount);
}
```

```go
ctx := context.Background()
client := grad.NewClient()
page, err := client.API.ListEnvironments(ctx, nil)
if err != nil {
	log.Fatal(err)
}
for _, env := range page.Data {
	fmt.Println(env.ID, env.Name, env.Version)
}
```

```rust
let client = grad::Client::new();
for env in client.environments().list_all(&grad::EnvironmentFilter::default()).await? {
    println!("{} {}@{}", env.id, env.name, env.version);
}
```

```bash
grad envs list
```

## getEnvironment

```python
from grad import Grad

client = Grad()
env = client.environments.get("env_3f9c0a1b2c3d4e5f60718293")
print(env.ref, env.format, env.task_count)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const env = await grad.environments.get("env_3f9c0a1b2c3d4e5f60718293");
console.log(env.ref, env.format, env.taskCount);
```

```go
ctx := context.Background()
client := grad.NewClient()
env, err := client.API.GetEnvironment(ctx, "env_3f9c0a1b2c3d4e5f60718293", nil)
if err != nil {
	log.Fatal(err)
}
fmt.Println(env.Name, env.Version, env.TaskCount)
```

```rust
let client = grad::Client::new();
let env = client.environments().get("env_3f9c0a1b2c3d4e5f60718293", false).await?;
println!("{}@{} ({} tasks)", env.name, env.version, env.task_count);
```

```bash
grad envs get env_3f9c0a1b2c3d4e5f60718293
```

## deleteEnvironment

```python
from grad import Grad

client = Grad()
client.environments.delete("env_3f9c0a1b2c3d4e5f60718293")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.environments.delete("env_3f9c0a1b2c3d4e5f60718293");
```

```go
ctx := context.Background()
client := grad.NewClient()
if _, err := client.API.DeleteEnvironment(ctx, "env_3f9c0a1b2c3d4e5f60718293"); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
client.environments().delete("env_3f9c0a1b2c3d4e5f60718293").await?;
```

```bash
grad envs delete env_3f9c0a1b2c3d4e5f60718293
```

## whoami

```python
from grad import Grad

client = Grad()
me = client.whoami()
print(me.workspace_id, me.auth_kind, me.deployment_mode)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const me = await grad.whoami();
console.log(me.workspaceId, me.authKind, me.deploymentMode);
```

```go
ctx := context.Background()
client := grad.NewClient()
me, err := client.Whoami(ctx)
if err != nil {
	log.Fatal(err)
}
fmt.Println(me.WorkspaceID, me.AuthKind, me.DeploymentMode)
```

```rust
let client = grad::Client::new();
let me = client.whoami().await?;
println!("{} {} {}", me.workspace_id, me.auth_kind, me.deployment_mode);
```

```bash
grad whoami
```

## deleteDataset

```python
from grad import Grad

client = Grad()
client.datasets.delete("support-prod")
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
await grad.datasets.delete("support-prod");
```

```go
ctx := context.Background()
client := grad.NewClient()
if err := client.Datasets.Delete(ctx, "support-prod"); err != nil {
	log.Fatal(err)
}
```

```rust
let client = grad::Client::new();
client.datasets().delete("support-prod").await?;
```

```bash
grad datasets delete support-prod
```

## createTrainerEndpointToken

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
ep = trainer.endpoint(ttl_s=3600, thinking="auto")
print(ep.openai_base_url, ep.anthropic_base_url, ep.expires_at)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const ep = await trainer.endpoint({ ttlS: 3600, thinking: "auto" });
console.log(ep.openaiBaseUrl, ep.anthropicBaseUrl, ep.expiresAt);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
ttl := 3600
ep, err := trainer.Endpoint(ctx, grad.EndpointOptions{TTLS: &ttl, Thinking: "auto"})
if err != nil {
	log.Fatal(err)
}
fmt.Println(ep.OpenAIBaseURL, ep.AnthropicBaseURL, ep.ExpiresAt)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let ep = trainer
    .endpoint(&grad::EndpointOptions {
        ttl_s: Some(3600),
        thinking: Some("auto".into()),
        ..Default::default()
    })
    .await?;
println!("{} {} {}", ep.openai_base_url, ep.anthropic_base_url, ep.expires_at);
```

```bash
python -m grad.cli proxy --trainer trn_3f9c0a1b2c3d4e5f60718293 --ttl-s 3600 --thinking auto
```

## listTrainerSessionTrajectories

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
trajs = trainer.trajectories()
print(len(trajs))
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const trajs = await trainer.trajectories();
console.log(trajs.length);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
trajs, err := trainer.Trajectories(ctx, "")
if err != nil {
	log.Fatal(err)
}
fmt.Println(len(trajs))
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let trajs = trainer.trajectories(None).await?;
println!("{}", trajs.len());
```

## clearTrainerSessions

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
cleared = trainer.clear_sessions()
print(cleared)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const cleared = await trainer.clearSessions();
console.log(cleared);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
cleared, err := trainer.ClearSessions(ctx, "")
if err != nil {
	log.Fatal(err)
}
fmt.Println(cleared)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let cleared = trainer.clear_sessions(None).await?;
println!("{cleared}");
```

## getTrainerSessionTrajectories

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
trajs = trainer.trajectories("ep-1")
print(len(trajs))
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const trajs = await trainer.trajectories("ep-1");
console.log(trajs.length);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
trajs, err := trainer.Trajectories(ctx, "ep-1")
if err != nil {
	log.Fatal(err)
}
fmt.Println(len(trajs))
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let trajs = trainer.trajectories(Some("ep-1")).await?;
println!("{}", trajs.len());
```

## deleteTrainerSession

```python
from grad import Grad

client = Grad()
trainer = client.trainers.get("trn_3f9c0a1b2c3d4e5f60718293")
cleared = trainer.clear_sessions("ep-1")
print(cleared)
```

```ts
import { Grad } from "@gradiated/grad";

const grad = new Grad();
const trainer = await grad.trainers.get("trn_3f9c0a1b2c3d4e5f60718293");
const cleared = await trainer.clearSessions("ep-1");
console.log(cleared);
```

```go
ctx := context.Background()
client := grad.NewClient()
trainer, err := client.Trainers.Get(ctx, "trn_3f9c0a1b2c3d4e5f60718293")
if err != nil {
	log.Fatal(err)
}
cleared, err := trainer.ClearSessions(ctx, "ep-1")
if err != nil {
	log.Fatal(err)
}
fmt.Println(cleared)
```

```rust
let client = grad::Client::new();
let trainer = client.trainers().session("trn_3f9c0a1b2c3d4e5f60718293").await?;
let cleared = trainer.clear_sessions(Some("ep-1")).await?;
println!("{cleared}");
```
