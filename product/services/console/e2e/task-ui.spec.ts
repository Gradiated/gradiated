import { expect, test } from "@playwright/test";

const workspaceId = "00000000-0000-4000-8000-000000000002";
const task = {
  id: "00000000-0000-4000-8000-000000000003",
  name: "test-task",
  base_model_id: "Qwen/Qwen3-0.6B",
  comparison_model_id: "Qwen/Qwen3-0.6B",
  judge_model_id: "Qwen/Qwen3-0.6B",
  production_version_id: null,
  training_schedule: null,
};
for (const initialRows of [0, 35]) {
  // The task page hides its training runs, data and settings tabs while models are delivered by hand.
  test.skip(`Data automatically loads older traces with ${initialRows} initial rows and retries failures`, async ({
    page,
  }) => {
    const requests: (string | null)[] = [];
    let releaseOlder!: () => void;
    const older = new Promise<void>((resolve) => {
      releaseOlder = resolve;
    });
    let failOldest = true;
    let linkMode = false;
    const row = (index: number) => ({
      generation_id: `generation-${index}`,
      trace_id: `trace-${index}`,
      started_at: "2026-10-01T12:00:00Z",
      source: "import",
      model: "Qwen/Qwen3-0.6B",
      status: 200,
      outcome: "complete",
      content_ref: `content-${index}`,
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "127.0.0.1") return route.abort();

      const path = url.pathname;
      const json = (body: unknown) => route.fulfill({ json: body });
      if (path.startsWith("/flags") || path.startsWith("/decide"))
        return json({
          featureFlags: {},
          featureFlagPayloads: {},
          flags: {},
        });
      if (path === "/api/v1/me")
        return json({
          id: "test-user",
          email: "test@example.invalid",
          name: "Test User",
          organizations: [
            {
              id: "test-org",
              name: "Test org",
              role: "admin",
              status: "active",
              default_workspace_id: workspaceId,
              slug: "test-org",
              auto_join_domain: null,
              onboarding_completed: true,
            },
          ],
        });
      if (path.endsWith("/workspaces"))
        return json({
          data: [
            {
              id: workspaceId,
              organization_id: "test-org",
              name: "Test workspace",
              is_default: true,
            },
          ],
          next_cursor: null,
        });
      if (path.startsWith("/api/") && path.endsWith("/tasks/test-task"))
        return json(task);
      if (path.endsWith("/generations/generation-100"))
        return json({
          raw: { request: { prompt: "Shared trace prompt" }, response: {} },
        });
      if (path.endsWith("/generations/generation-101"))
        return json({
          raw: { request: { prompt: "Earlier trace prompt" }, response: {} },
        });
      if (path.endsWith("/generations")) {
        expect(url.pathname).toBe(
          `/api/v1/workspaces/${workspaceId}/generations`,
        );
        expect(url.searchParams.get("task_id")).toBe(task.name);
        const cursor = url.searchParams.get("cursor");
        requests.push(cursor);

        if (cursor === "older") {
          await older;
          return json({ data: [], next_cursor: "oldest" });
        }
        if (cursor === "oldest") {
          if (failOldest)
            return route.fulfill({
              status: 503,
              json: { title: "Storage unavailable", status: 503 },
            });

          return json({
            data: [row(100)],
            next_cursor: linkMode ? "earlier" : null,
          });
        }
        if (cursor === "earlier")
          return json({
            data: [
              {
                ...row(101),
                trace_id: "trace-100",
                started_at: "2026-10-01T11:00:00Z",
              },
            ],
            next_cursor: null,
          });

        return json({
          data: Array.from({ length: initialRows }, (_, index) => row(index)),
          next_cursor: "older",
        });
      }
      if (path.startsWith("/api/"))
        return json({ data: [], next_cursor: null });

      return route.continue();
    });

    await page.goto("/tasks/test-task");
    await page.getByRole("tab", { name: "Data", exact: true }).click();
    await expect(
      page.getByText("Captured requests and responses for this task.", {
        exact: true,
      }),
    ).toBeVisible();
    const traces = page.getByRole("region", { name: "Traces" });
    await expect(traces.getByRole("button")).toHaveCount(initialRows);
    await expect(
      page.getByRole("button", { name: "Load older content" }),
    ).toHaveCount(0);
    if (initialRows) {
      expect(requests).toEqual([null]);
      await traces.getByRole("row").last().scrollIntoViewIfNeeded();
    } else {
      await expect(
        page.getByText(/Scroll to check earlier hours/),
      ).toBeVisible();
      await page.waitForTimeout(300);
      expect(requests).toEqual([null]);
      await page.mouse.wheel(0, 400);
    }

    const loading = page.getByRole("status", { name: "Loading older content" });
    await expect(loading).toBeVisible();
    await loading.scrollIntoViewIfNeeded();
    expect(requests).toEqual([null, "older"]);
    releaseOlder();
    await expect(loading).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(requests).toEqual([null, "older"]);
    await page.mouse.wheel(0, 400);
    await expect(page.getByRole("alert")).toContainText(
      "Could not load traces",
      {
        timeout: 20_000,
      },
    );
    await expect(traces.getByRole("button")).toHaveCount(initialRows);
    const failedRequestCount = requests.length;
    await page.getByRole("button", { name: "Retry", exact: true }).focus();
    expect(requests).toHaveLength(failedRequestCount);
    failOldest = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(traces.getByRole("button")).toHaveCount(initialRows + 1);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(loading).toHaveCount(0);
    await traces.getByRole("row").last().scrollIntoViewIfNeeded();
    expect(requests).toHaveLength(failedRequestCount + 1);
    expect(requests.slice(-2)).toEqual(["oldest", "oldest"]);

    await page.getByRole("button", { name: "trace-100", exact: true }).click();
    await expect(page).toHaveURL(/traceId=trace-100/);
    const dialog = page.getByRole("dialog", { name: "Trace", exact: true });
    await expect(dialog.getByText(/Shared trace prompt/)).toBeVisible();
    await expect(dialog).not.toContainText("Generations from the loaded pages");
    await expect(dialog).not.toContainText("HTTP 200");
    await expect(dialog).not.toContainText("generation-100");
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await page.goForward();
    await expect(dialog).toBeVisible();
    requests.length = 0;
    linkMode = true;
    await page.reload();
    await expect(
      page.getByRole("tab", { name: "Data", exact: true, includeHidden: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(dialog.getByText(/Shared trace prompt/)).toBeVisible();
    await dialog
      .getByRole("list", { name: "Trace timeline" })
      .scrollIntoViewIfNeeded();
    await dialog.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(dialog.getByText(/Earlier trace prompt/)).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveCount(2);
    expect(requests).toEqual([null, "older", "oldest", "earlier"]);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page).not.toHaveURL(/traceId=/);
    await expect(
      page.getByRole("tab", { name: "Data", exact: true, includeHidden: true }),
    ).toHaveAttribute("aria-selected", "true");
  });
}

test("Billing loads 100 transactions at a time with skeleton rows and retry", async ({
  page,
}) => {
  const requests: (string | null)[] = [];
  let fail = true;
  let releasePage!: () => void;
  const held = new Promise<void>((resolve) => {
    releasePage = resolve;
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") return route.abort();

    const path = url.pathname;
    const json = (body: unknown) => route.fulfill({ json: body });
    if (path === "/api/v1/me")
      return json({
        id: "test-user",
        email: "test@example.invalid",
        name: "Test User",
        organizations: [
          {
            id: "test-org",
            name: "Test org",
            role: "admin",
            status: "active",
            default_workspace_id: workspaceId,
            slug: "test-org",
            auto_join_domain: null,
            onboarding_completed: true,
          },
        ],
      });
    if (path.endsWith("/workspaces"))
      return json({
        data: [
          {
            id: workspaceId,
            organization_id: "test-org",
            name: "Test workspace",
            is_default: true,
          },
        ],
        next_cursor: null,
      });
    if (path.endsWith("/billing") && path.startsWith("/api/"))
      return json({
        organization_id: "test-org",
        mode: "prepaid",
        balance: "100000000000",
        payment_method: null,
        auto_top_up: {
          enabled: false,
          threshold: null,
          amount: null,
          failure: null,
        },
        top_up_pending: false,
        billing_portal: false,
        created_at: "2026-10-01T12:00:00Z",
        updated_at: "2026-10-01T12:00:00Z",
      });
    if (path.endsWith("/balance-transactions")) {
      expect(path).toBe("/api/v1/organizations/test-org/balance-transactions");
      expect(url.searchParams.get("limit")).toBe("100");
      const cursor = url.searchParams.get("cursor");
      requests.push(cursor);
      if (cursor) {
        await held;
        if (fail)
          return route.fulfill({
            status: 503,
            json: { detail: "Unavailable" },
          });
      }
      return json({
        data: Array.from({ length: cursor ? 3 : 100 }, (_, index) => ({
          id: `transaction-${cursor ? 100 + index : index}`,
          type: "credit",
          amount: "1000000000",
          balance_after: "100000000000",
          created_at: "2026-10-01T12:00:00Z",
        })),
        next_cursor: cursor ? null : "older",
      });
    }
    if (
      path.startsWith("/api/") ||
      path.startsWith("/flags") ||
      path.startsWith("/decide")
    )
      return json({ data: [], next_cursor: null });

    return route.continue();
  });
  await page.goto("/billing");
  const history = page.getByRole("table", { name: "Balance history" });
  await expect(history.getByRole("row")).toHaveCount(100);
  expect(requests).toEqual([null]);
  await history.getByRole("row").last().scrollIntoViewIfNeeded();
  await expect(
    page.getByRole("status", { name: "Loading older transactions" }),
  ).toBeVisible();
  await expect(history.getByRole("row", { includeHidden: true })).toHaveCount(
    103,
  );
  expect(requests).toEqual([null, "older"]);
  releasePage();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Could not load balance history." }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(history.getByRole("row")).toHaveCount(100);
  const failedRequestCount = requests.length;
  fail = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("status", { name: "Loading older transactions" }),
  ).toHaveCount(0);
  await expect(history.getByRole("row")).toHaveCount(103);
  await expect(
    page.getByRole("button", { name: "Next", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Previous", exact: true }),
  ).toHaveCount(0);
  await history.getByRole("row").last().scrollIntoViewIfNeeded();
  expect(requests).toHaveLength(failedRequestCount + 1);
});
