# Console

## Analytics

Core console interactions use `@gradiated/analytics`; completed business actions
come from the API. See the [event catalogue and configuration](../../../docs/PRODUCT_ANALYTICS.md)
for properties, workspace/organization groups and notification setup.

## Settings state

TanStack Query owns server state; Zustand owns workspace selection and local
flows. React Hook Form handles forms with explicit submission.

For immediate settings edits, use `useOptimisticPatch` with a stable mutation
key and query prefix. Its scope serializes writes sharing that key. Commit each
server response to the query cache, then invalidate after the final queued save.
Read settings through `useOptimisticValue` with the same mutation key and a pure
patch reducer: pending edits overlay confirmed query data, and failed edits drop
out without undoing newer edits. Keep controls enabled while saving and show the
hook's error. Errors are scoped to the mutation key when the resource changes.
`useWorkspaceSettings` composes this for workspace policies.

Use `OptionSelect` from `src/components/option-select.tsx` for finite option lists. It wraps the shared shadcn/Radix
select with typed values, disabled options, placeholders, and a required
accessible label.

## Playground

`/playground` chats with hosted chat models and tasks with a production version.
The browser streams `/v1/chat/completions`
from the gateway with a playground credential, so signed-in members never
handle a key. Each member has one hidden key named Playground per workspace,
which the API keys page does not list; every credential request rotates its
secret and resets its one-hour expiry. The query cache reuses it until five
minutes before expiry, renews it after a 401 and clears it on sign-out.

Settings come from the model's catalog entry. The panel shows only the
parameters the model accepts, because the gateway drops the others. Each field
shows the value that is sent: the service tier (flex, default or fast, with its
price change), the reasoning effort, temperature and top P (1 until changed),
and max tokens (the catalog default length). Seed, penalties, stop sequences
and JSON output are under Advanced. The conversation, settings and last model persist per workspace in local
storage, and sign-out clears them. The gateway validates the values that are
sent. Locally, Vite proxies `/v1/` to the
gateway on port 3002. Storybook mocks the stream; `Pages/Playground*` and
`Playground/Chat message` stories cover the page and reply states.

The composer's MCP picker gives the model tools from remote MCP servers when
the selected model accepts `tools`. The Gradiated MCP server is installed and
on by default, authenticated with the playground key. Members can add servers
from a list of well-known servers that need no OAuth sign-in, or any
Streamable HTTP URL with one header. Servers, their headers and on/off state
persist per workspace in local storage with the conversation, and sign-out
clears them. The API connects to each server for the browser
(`/playground/mcp-tool-lists` and `/playground/mcp-tool-calls`): it reaches only
public HTTPS addresses, refuses redirects, bounds responses and stores nothing.
Each tool call shows its arguments and result in the reply, and a reply that
calls tools continues for up to ten rounds. Locally, mprocs points the console
at the MCP server on port 3007 and lets the API reach loopback.

Assistant replies render Markdown, including lists, fenced code, quotes and GFM
tables/task lists. Prompts and reasoning stay literal. Raw HTML is skipped, unsafe
link protocols are filtered, and images display their alt text without fetching
remote resources. Copy reply preserves the original Markdown. Formatting stories
also cover incomplete streaming content and narrow screens.

## Training

grad is the console's training experience. `/training/runs`,
`/training/datasets`, `/training/artifacts` and Usage → Training are its pages;
"Train a model" links in the console open `/training/runs/new`. No feature flag
gates them: they exist whenever the build sets `VITE_GRAD_API_URL` (production
builds set it to `https://api.gradiated.com`, which routes grad's `/v1` paths;
it is part of the deploy's console build identity in
`tools/deployment/console-artifact.mjs`). A build without it (local
development, a self-hosted console) hides them: the sidebar leaves them out,
direct URLs go home, and nothing mints a token or calls grad.

The browser calls grad's public API through the `@gradiated/grad` SDK and
never reads grad's database. Each request carries a ten-minute JWT
(`aud=training`) from `POST /api/v1/workspaces/{workspace_id}/training-tokens`,
cached per workspace; the query cache renews it a minute before expiry and
once after a 401, and sign-out clears it. A 401 from grad never signs the
member out of the console. Presigned storage URLs never get the token.

Settings → Integrations comes with the training pages. Organization admins
connect GitHub and Slack there with the same components as post-training
onboarding: installing the GitHub app (`PUT`/`DELETE
…/github-installations/{installation_id}` connects a verified installation
and disconnects it; the app stays installed on GitHub) and the Slack Connect
invite. The Workspace section lists every training provider (Langfuse,
Hugging Face, W&B and the rest), each with Connect, and the integrations the
main API stores at `/api/v1/workspaces/{workspace_id}/integrations` under
their provider; Test connection calls grad. A dataset's Add source dialog
connects one with the same form logic without leaving it.
`Pages/Settings/Integrations` stories cover each state.

Router and decision runs get a recipe-aware run page
(`components/training/model-run-view.tsx`): what is being trained, loss over
epochs with the best epoch, held-out examples with labels and predictions,
results and calibration. Its "Deploy and use" card (`grad deploy` and typed
SDK snippets) is off until the pinned @gradiated/grad has the typed handles
(`SHOW_SDK_SNIPPETS` in `lib/grad/run-report.ts`). It reads grad's run
report contract v1 (grad `docs/RUN_REPORTS.md`): `eval_report.router` and
`eval_report.decision` through `lib/grad/run-report.ts`, which accepts them
decoded or as wire JSON, and `GET /v1/runs/{id}/examples` through the SDK's transport until the SDK
release that wraps it; a grad without the route shows no examples.
`Pages/Training runs/Router and decision` stories cover each state. Run pages follow the run's event stream over SSE and resume after the last
event with `Last-Event-ID`. Interruptions are worded as compute reclaimed,
worker lost, worker error or out of GPU memory. Deploy publishes the run's
artifact as a version of a model through the product API's
`POST …/tasks/{task}/versions` (`{artifact: "name@version", name}`); a 405 or
501 shows that deploy is not available yet. Downloads open grad's presigned
URL (`GET /v1/artifacts/{id}/download-url`), so bundles stream to disk.
Members can import files, plan, start, cancel and resume runs; syncing sources
and deploying need an admin. `Pages/Training *` and
`Components/Training/*` stories mock grad under `/grad-api` with MSW.

The console no longer starts, schedules or monitors training on the retired
product training stack, and calls none of its routes (`training-runs`,
`model-uploads`, task training settings, version evaluation results).

## Deployed models

Deployed models (`/tasks`) list the workspace's models: their versions, the
production pointer, promote and rollback, adapter downloads and version
reports. Versions published from grad artifacts and versions the retired
training stack produced are served and shown the same way; the old ones are
read-only history. Catalog models an organization owns are listed under
Models and in the playground from `GET /api/v1/models`, not here.

Add model and Upload version pack a PEFT LoRA adapter, upload it to grad as an
artifact (`POST /v1/uploads`, `POST /v1/artifact-imports`), then publish it as
a version. Uploaded adapters support ranks up to 32; the form rejects higher
ranks before transfer and server validation enforces the same cap. Serving
remains subject to the deployment's qualified rank limit. Deployed models,
task pages and playground task models do not wait for PostHog feature flags.
Billing balance history loads automatically at the bottom, in pages of 100
transactions, with skeleton rows while loading the next page.

Run the isolated synthetic-data browser regression without a database or login:

```sh
pnpm --filter @gradiated/console exec playwright test --config playwright.task-ui.config.ts
```

It starts a dedicated local Vite server with grad's URL set to `/grad-api`,
mocks session, API, grad and flag responses, blocks external domains, and
verifies direct reload, uploads through grad, promotion and version reports.
Browser output stays under ignored `.agents/runtime/`.

## Brand assets

The console uses the Gradiated logo supplied on 2026-09-11.

- `public/brand/gradiated-full.svg` is the full logo on the sign-in page.
- `src/components/logo.tsx` exports the reusable `Logo` component.
  The workspace menu uses this inline SVG without a background.
  Its fill uses `currentColor` and follows the console text color in each theme.
- `public/brand/gradiated-icon.svg` is the square SVG browser tab icon.
- `public/favicon.ico` contains the same icon at 16, 32, 48, 64, 128, and
  256 pixels.
- `public/apple-touch-icon.png` contains the same icon at 180 pixels.

The SVG files retain the supplied artwork and proportions.
The full logo changes to white in dark mode through the `dark:invert` class.
The website has separate brand assets.

Use `<Logo />` for an accessible logo at the default size of 32 pixels.
Use `className` to set a different size or color.
Use `<Logo aria-hidden="true" />` when nearby text already labels the control.
The component crops the empty margin around the artwork.
The workspace menu centres a 24-pixel logo in a 32-pixel container.
The container keeps the sidebar's direct SVG sizing rule off the logo.

Run `pnpm dev` from the product directory to start the local services.
Open `http://127.0.0.1:3000/login` to inspect the full logo.
The logo files also load directly from their public paths.

Run these checks from the product directory:

```sh
pnpm --filter @gradiated/console check
pnpm --filter @gradiated/console build
```

Validation on 2026-09-11: both checks passed.
The sign-in logo was inspected in the browser at its 28-pixel display height.
The browser icons passed file size and source artwork checks.
The local server and production build contain the new assets.
The authenticated sidebar logo was inspected and measured at 24 pixels.
Dark mode was not inspected in the browser.

Workspace settings expose `default_judge_model` as **Default judge model**. Capture copies it once into a new task’s `judge_model_id`; task settings expose **Judge model** as an independent override. Changing the workspace default affects only subsequently seeded tasks. Existing tasks retain their previous workspace judge during migration. Runs snapshot the task judge at admission.

## Storybook previews

Browse Storybook at https://storybook.gradiated.com; PR comments link to
the preview for that branch. Run locally from `product/`:

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@gradiated/contracts
pnpm --filter @gradiated/console storybook
```

Stories render the real console routes with a fresh query client and memory
history. MSW serves synthetic fixtures; authentication and unimplemented API
mutations cannot reach the real backend. Analytics are
disabled only for Storybook, which builds with grad's URL set to `/grad-api`.
Page stories cover sign-in, API keys, models, usage, logs, billing, the grad
training pages, deployed models and their version reports.

Pages/Training/Blocks/Model upload covers new and existing models,
partial/selected files, packing, uploading, validating, invalid files/config,
config replacement without a revision, transfer and validation errors,
model-catalog retry, and uploaded versions awaiting qualification, including
mobile. Stories drive the actual form and mock only network boundaries.
Add stories under `src/` so reviewers can inspect them in the PR preview.

Capture PNGs locally from the repository root with the pinned browser runtime:

```sh
uv run --locked --project tools/browser playwright install chromium
cd product
pnpm --filter @gradiated/console screenshots
```

Capture uses Chromium at 1440×1000, UTC, en-US, light theme, reduced motion, and
a fixed date. Each story has an isolated browser context and external requests
are blocked. Screenshots replace the committed `screenshots/*.png` only after
all stories render successfully. GitHub's image diff shows changed pages in PRs.

To verify only upload stories without replacing other screenshots, build Storybook
and run from the repository root:

```sh
gradctl browser storybook-screenshots \
  --story-prefix pages-training-blocks-model-upload-- --output .agents/runtime/model-upload-stories
```

Storybook is configured for Vercel in `vercel.json`. The Gradiated team’s
`storybook` project is connected to `Gradiated/gradiated` with Root
Directory `product/services/console`, Node.js 22, and access to files outside
the root directory (the pnpm workspace and shared packages). The build compiles
contracts and analytics before Storybook and publishes `storybook-static`.

Vercel's Git integration posts the branch/commit preview link on the PR. These
builds run independently of GitHub Actions; on-demand concurrency allows previews
from different branches to run in parallel. Use Standard build machines and
one active build per branch to avoid paying for superseded previews. The
project's ignored-build script compares against Vercel's previous deployed SHA,
so unrelated changes skip deployment while missing history builds conservatively.
Shared contracts, analytics, workspace lockfile, and toolchain changes rebuild.
No production API credentials or application environment variables are needed:
Storybook uses mocked data and disables production analytics.

CI does not capture or commit PNGs. The local capture command above remains
available for ad hoc checks. The production custom domain
`https://storybook.gradiated.com` points to Vercel; the project's deployment URL
`https://gradiated-storybook-gradiated.vercel.app` is also available. AWS does
not host or deploy Storybook.

Model display names and provider icon paths live in the shared `@gradiated/contracts/model-catalog`. Selectors and model labels use that metadata, falling back to the exact ID for uncataloged models. Provider SVGs are served locally from `public/model-providers/`; exact IDs remain in API snippets and raw request data.
