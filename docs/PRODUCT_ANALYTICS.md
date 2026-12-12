# Product analytics

`product/packages/analytics` owns the TypeScript and runtime event contract.
The API emits completed business actions after authorization and a successful
service call. The console emits navigation and interactions, without duplicating
API events. Analytics does not replace billing records or operational metrics.

The console and Vercel website use PostHog's built-in `$pageview` tracking
on initial visits and client-side route changes (`capture_pageview: "history_change"`).
Console visits, including the login page, use `source: console`; website visits
use `source: website`. There are no custom pageview events. The website uses the
public token for production project 604827 from `VITE_POSTHOG_KEY` in Vercel's
Production environment. Local and preview builds are disabled unless their
environment supplies a separate `VITE_POSTHOG_KEY`. Website tracking is initialized
only by the browser entry point, so prerendering does not emit visits. Website
URL properties retain paths but exclude query strings and fragments; form
autocapture and exception capture are disabled. Website events keep the
sanitized `$referrer` and `$referring_domain` for traffic sources; posthog-js
attaches them only while `save_referrer` stays enabled. Session replay is enabled for
the website and console when the target project enables recording.

## Feedback

Feedback in the console's account menu opens a dialog that creates a PostHog
support ticket through `posthog.conversations.sendMessage`, with the user's
name and email. Each submission is a new ticket. The target PostHog project
must have Support enabled with the console's domain allowed; until then, or
when the SDK is blocked, the dialog offers `team@gradiated.com` instead, with
the typed message as the email body (cut to a length mail clients accept). The
draft is excluded from replay and staff cannot send feedback while
impersonating. Keep the floating widget disabled in the
project's Support settings: the console only uses the API, and posthog-js has
no option to load the API without honoring that setting.

## Identity and groups

Every product event has `schema_version: 1` and `source: api | console`.
PostHog `distinct_id` is the persisted user ID for authenticated events.
Sign-in initiation/link delivery use the browser's anonymous identity, joined
by the existing user identification after authentication. Email is a person
property, set at server signup and console identification. Website waitlist
signups are not users: their `distinct_id` is the `waitlist_signups` row ID,
unchanged on a repeat signup, and their email and full name are person
properties. Their answers are event properties, as submitted (the interests are
the form's checkbox labels joined with `; `).

Group types are `organization` and `workspace`, keyed by persisted UUIDs.
Workspace events include both `organization_id` and `workspace_id`, attaching
both `$groups`; org-only events attach only the organization group. Workspace
group properties are `organization_id` and `is_default`; organization group
properties include `status`. API events use the actual resource's ownership,
resolving it through the workspace store where necessary. The console
sets the selected groups when authenticated pages load. Scope changes reset
those groups; logout resets identity. The final SDK send hook reconstructs event groups to prevent its
automatic persistence merge attaching an unrelated workspace to org-only events.

Strict schemas exclude names, API secrets/digests/prefixes, prompts, trace
payloads, and checkout/download URLs. Page leaves and autocapture are disabled. Standard pageviews retain URL paths
but exclude query
strings and fragments, including initial person URL properties. URL properties
are stripped from custom console events at the final SDK boundary.

## Implemented events

**Org** means `organization_id`; **workspace** means both `organization_id`
and `workspace_id`. Common properties above apply to every row.

| Event                                 | Source  | Properties                              | Trigger                                                                        |
| ------------------------------------- | ------- | --------------------------------------- | ------------------------------------------------------------------------------ |
| `user_signed_up`                      | API     | workspace, `user_id`                    | New-user hook after personal scope provisioning; stable event UUID is user ID. |
| `user_signed_in`                      | API     | `user_id`, `session_id`                 | Auth session created; stable UUID is session ID. No selected group assumed.    |
| `waitlist_signed_up`                  | API     | waitlist answers, `is_new`              | Website waitlist form accepted, new or repeat; distinct ID is the signup row.  |
| `organization_created`                | API     | org, `default_workspace_id`             | Explicit org creation succeeds.                                                |
| `organization_settings_updated`       | API     | org, `changed_fields`                   | PATCH succeeds; field names only.                                              |
| `cyber_access_requested`              | API     | org, `model_id` (optional)              | Authenticated console request for manual cyber model access; confirmed delivery for `#updates` Slack alert. |
| `organization_members_invited`        | API     | org, `invitation_count`                 | Invitations created and emailed; no addresses.                                 |
| `organization_invitation_accepted`    | API     | org                                     | A signed-in user accepts an invitation link.                                   |
| `organization_member_role_changed`    | API     | org, `role`                             | An admin changes another member's role.                                        |
| `organization_member_removed`         | API     | org                                     | An admin removes another member.                                               |
| `workspace_created`                   | API     | workspace, `is_default`                 | Explicit creation, including a new org's default workspace.                    |
| `workspace_settings_updated`          | API     | workspace, `changed_fields`             | PATCH succeeds; field names only.                                              |
| `workspace_archived`                  | API     | workspace                               | Archive accepted; content deletion may remain pending.                         |
| `api_key_created`                     | API     | workspace, `api_key_id`, `has_expiry`   | Key creation succeeds; no secret or name.                                      |
| `api_key_revoked`                     | API     | workspace, `api_key_id`                 | Revocation succeeds.                                                           |
| `billing_checkout_started`            | API     | org, `amount_nano_usd`, `currency: USD` | Checkout created; integer-string amount, not payment completion.               |
| `task_settings_updated`               | API     | workspace, `task_id`, `changed_fields`  | Task PATCH succeeds; field names only.                                         |
| `task_version_promoted`               | API     | workspace, `task_id`, `version_id`      | Production version update succeeds.                                            |
| `sign_in_started`                     | Console | `method: google                         | github                                                                         | magic_link` | Sign-in initiated. |
| `sign_in_link_sent`                   | Console | `method: magic_link`                    | Magic-link request succeeds.                                                   |
| `sign_out_clicked`                    | Console | `user_id`                               | Explicit sign-out clicked; not proof of session termination.                   |
| `organization_selected`               | Console | org                                     | Explicit org choice.                                                           |
| `workspace_selected`                  | Console | workspace                               | Explicit workspace choice.                                                     |
| `api_key_create_clicked`              | Console | workspace                               | Create-key dialog opened.                                                      |
| `api_key_copy_clicked`                | Console | workspace, `api_key_id`                 | Copy clicked; no secret, not proof of clipboard success.                       |
| `billing_top_up_clicked`              | Console | org                                     | Valid top-up form submitted.                                                   |

Signup records its initial personal scope in one `user_signed_up` event, without
also emitting explicit org/workspace creation events. Training remains gated.

## CI workflow timings

`.github/workflows/ci-analytics.yml` starts one separate collector after
**Product tests** completes on a PR. The collector waits for all workflows on
that same head SHA and branch to finish, then sends one PostHog batch through
`tools/ci/posthog.py`. It does not start a collector for every workflow completion.
Because GitHub has no aggregate completion trigger, this single runner can wait
for slower workflows that finish after Product tests. Source timestamps exclude
that collection delay.

The batch contains one `ci_workflow_completed` event per workflow run/attempt.
Its `jobs` property records every job step. The batch also contains one
`ci_workflow_step_completed` event for each step that did not succeed, and for
each successful step that took at least 5 seconds (`MIN_STEP_EVENT_SECONDS`).
Skipped steps and fast successful steps, such as job setup and checkout
cleanup, get no step event. All events use the
fixed `distinct_id: github-ci`, `source: ci`, and `schema_version: 1`. This is a
separate operational event contract, outside the product TypeScript schemas. It
uses the existing production `CONSOLE_POSTHOG_KEY` repository variable and the US
ingestion host; no personal PostHog API key is needed.

The collector checks out the trusted default branch with read-only access to
workflow runs, jobs, and PR associations. It never checks out PR code or reads
artifacts/logs. It reports success, failure, cancellation, and skipped work.
Pushes and deployments do not trigger collection. It includes optional Storybook
and website workflows when those actually ran, without waiting for path-filtered
workflows that never started. All unfiltered PR workflows must register before
collection proceeds; `REQUIRED_WORKFLOWS` in the script and its tests enforce this
coverage. Two stable completion snapshots and a recheck after fetching jobs catch
late registrations or reruns during collection.

Rerunning Product tests starts a new collection round; earlier attempts are
included with their own status and timing. For an isolated rerun of another
workflow after a round was reported, rerun the existing collector or manually
run **CI analytics** with that PR's full `head_sha`. Event UUIDs deduplicate data
already reported. New PR commits have separate concurrency groups; source
workflows and their required gates remain independent of the collector. This
workflow becomes active after its file is merged into the default branch.

The following summary properties belong to `ci_workflow_completed`:

| Properties                                                           | Meaning                                                                                                                                            |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow_name`, `workflow_id`, `workflow_path`                      | Stable workflow identity for breakdowns.                                                                                                           |
| `repository`, `run_id`, `run_number`, `run_attempt`, `run_url`       | Source run and rerun identity.                                                                                                                     |
| `head_sha`, `head_branch`, `pr_numbers`, `status`, `conclusion`      | PR revision and outcome; commit association fills missing PR numbers.                                                                              |
| `duration_seconds`                                                   | Attempt start to the source workflow's completion/update timestamp, including queueing and final bookkeeping.                                      |
| `initial_queue_seconds`, `execution_span_seconds`                    | Delay to the first executing job, and span from first job start to last job completion.                                                            |
| `job_duration_sum_seconds`, `job_queue_sum_seconds`                  | Sum of job execution or queued elapsed times; parallel work overlaps, and neither is billed cost.                                                  |
| `job_count`, `executed_job_count`, `substantive_job_count`           | All jobs, jobs with a real start timestamp, and started jobs excluding relevance selectors and passing gates.                                      |
| `skipped_job_count`, `failed_job_count`, `cancelled_job_count`       | Job outcomes.                                                                                                                                      |
| `slowest_job_name`, `slowest_job_seconds`                            | Longest executing job; this is not a reconstructed dependency critical path.                                                                       |
| `longest_queue_job_name`, `longest_queue_seconds`                    | Longest measured job queue delay.                                                                                                                  |
| `slowest_step_job_name`, `slowest_step_name`, `slowest_step_seconds` | Longest executing step and its containing job.                                                                                                     |
| `jobs`                                                               | Job IDs/names, runner labels, queue/start/end timestamps, queue/execution seconds, outcomes, and individual step names/numbers/outcomes/durations. |

Step events carry the same repository, PR/revision, workflow/run/attempt
identifiers plus `workflow_status`, `workflow_conclusion`, `job_id`, `job_name`,
`job_conclusion`, `runner_labels`, `step_name`, `step_number`, `status`,
`conclusion`, `started_at`, `completed_at`, and `duration_seconds`. Their PostHog
`timestamp` is the step's original completion time. If GitHub provides no finish
time (for example, an unstarted cancelled step), the event uses the job or workflow
completion time with `timestamp_is_fallback: true`; `completed_at` stays null.
Unknown durations stay null.

All run instances for the revision and their attempts are reported. Reruns use
the exact attempt's metadata/jobs and original start/end times. Event UUIDs use
repository/run/attempt, with job ID and step number added for steps. Delivery
retries reuse the same batch and UUIDs. The collector polls every 30 seconds for
up to 100 minutes, with a 110-minute workflow timeout, and sends no partial batch
on timeout. GitHub lookups retry transient server/rate-limit/network failures three times
with bounded backoff; permanent HTTP errors fail immediately. PostHog delivery
has three bounded attempts. Capture errors fail the
analytics workflow visibly, independently of source CI. The payload excludes
actor identity, commit messages, logs, artifacts, and secrets.

In PostHog, select `ci_workflow_completed`, aggregate average or p95
`duration_seconds` over time, and break down by `workflow_name`. Filter
`conclusion = success` for successful-check latency, or `substantive_job_count > 0`
to exclude runs that only selected/skipped checks. Compare
`longest_queue_seconds` with `slowest_job_seconds` to separate runner waits from
execution. For detailed build/install/test trends, select
`ci_workflow_step_completed`, aggregate average or p95 `duration_seconds`, and
break down by `workflow_name`, `job_name`, and `step_name`. Step events omit
successful runs under 5 seconds, so step counts and averages describe slow or
unsuccessful executions only. For every step, expand `jobs` of
`ci_workflow_completed` in SQL. Use event counts rather than unique users because
all events share one identity.

Run `python3 -m unittest discover -s tools/ci -v` for collection barriers,
workflow/step payloads, timing, pagination, retries, PR associations, reruns,
and trusted-workflow coverage tests.

## Draft follow-up events

These are proposed, not emitted or accepted by the current schemas.

| Event                                           | Owner                     | Proposed properties                                                                                      |
| ----------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `model_created`                                 | API/control mutation      | `model_id`, `model_kind`; workspace/org for private models. Current catalogue API is read-only.          |
| `invitation_created`, `invitation_accepted`     | API                       | org, `invitation_id`, `role`; no invite token/email.                                                     |
| `billing_top_up_completed`                      | Billing webhook           | org, `balance_transaction_id`, `amount_nano_usd`, `currency`; deduplicate by transaction.                |
| `first_inference_completed`                     | Settlement/worker         | workspace, `model_id`, first generation ID; durable once-per-workspace milestone.                        |
| `connect_snippet_copied`                        | Console                   | workspace, language, integration method; no snippet contents.                                            |

## Configuration and notifications

Use the same PostHog project for the API and console in each environment, with
separate development and production projects.

- Console: `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` (US ingestion by default).
  Production builds use the required `CONSOLE_POSTHOG_KEY` GitHub variable.
- Website: set `VITE_POSTHOG_KEY` to project 604827's public token in the Vercel
  Production environment. Production Vercel builds reject a missing key.
  `VITE_POSTHOG_HOST` can override the US ingestion host. Leave Development and
  Preview keys unset, or use a separate project's key to keep that traffic out
  of production. Keep token values in deployment configuration, outside Git.
- API: `POSTHOG_KEY`, `POSTHOG_HOST` (US ingestion by default). Production loads
  its existing `api` secret from `gradiated/prod/product/api` in Secrets Manager;
  add these fields there and roll the API through normal deployment. No new
  infrastructure is needed. An unset key disables that emitter.
- Local API analytics stay off by default. Set its key to the console's
  development project when testing. Tests use fake transports.
- Enable `organization` and `workspace` [group analytics](https://posthog.com/docs/product-analytics/group-analytics)
  in the target PostHog project.

Create a PostHog realtime destination or workflow filtered to `user_signed_up`
and `source = api`, then choose Slack/email/webhook delivery. The person email
and org/workspace IDs are available for the message. Waitlist signups can use
`waitlist_signed_up` the same way: the person email and name plus `company_size`,
`monthly_token_spend_usd`, `interests` and `is_new` (false for a repeat email).
Key creation can use its API event. Checkout initiation must not
trigger a payment-received notification: that follow-up event is not implemented.
See [Slack destinations](https://posthog.com/docs/cdp/destinations/slack) and
[Workflows](https://posthog.com/docs/workflows). No destinations or outbound
notifications are configured by the repository.

## Session replay

Project 604827 has replay enabled with 30-day retention and no sampling or
trigger restrictions. The browser SDKs allow recording when the project enables
it; an unset project key keeps analytics and replay off. The website's send hook
accepts `$pageview` and `$snapshot`, while continuing to reject unrelated events.
Both SDKs load remote replay settings while disabling the initial feature-flag fetch.

Both surfaces use PostHog's default replay behavior without SDK recording,
masking, console-log, or network-capture overrides. Configure replay in the
PostHog project settings, including [privacy and masking](https://posthog.com/docs/session-replay/privacy).
Rendered API-key secrets, raw trace content, and evaluation responses use PostHog's built-in
`ph-no-capture` class to exclude those elements from replay.

Deploy both frontend builds to activate these SDK settings. After deployment,
visit each surface, interact with it, and confirm a new recording in PostHog.
Previously disabled sessions cannot be recovered retroactively.

## Delivery and verification

The server uses the [capture endpoint](https://posthog.com/docs/api/capture).
Network errors, 429s and 5xx responses retry once, with a 3-second timeout per
attempt and a stable UUID/timestamp. At most 1,000 deliveries and 1,000 ownership
lookups are pending. Shutdown drains pending work. Failures log
`analytics_delivery_failed` without payloads and do not fail business actions.
This is server-sourced best-effort analytics with an in-memory queue, not durable
notification delivery; process loss or prolonged outages can lose events.
The one exception is `cyber_access_requested`, which awaits capture delivery
(`deliver`) and returns `503` when PostHog is unconfigured or unreachable so the
caller knows to retry; staff still verify organization eligibility before
toggling `cyber_access` in the admin portal, so the event is a notification
signal rather than an authorization record.
Repeated idempotent mutations may emit repeated events; signup/session UUIDs
are stable. Wrong-source events and unknown properties are rejected.

From `product`, run:

```sh
mise exec -- pnpm exec turbo run check --filter=@gradiated/analytics --filter=@gradiated/api --filter=@gradiated/console --env-mode=loose
```

After configuration, verify signup, resource creation, scope switching, and
`cyber_access_requested` delivery to the `#updates` Slack destination in PostHog
before enabling notifications.
