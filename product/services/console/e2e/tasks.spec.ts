import { expect, test } from "./fixtures";
import { apiPathEndsWith, fulfillJson, fulfillProblem } from "./routes";

test("task discovery distinguishes errors from an empty workspace and can retry", async ({
  page,
}) => {
  let fail = true;
  await page.route(apiPathEndsWith("/tasks"), (route) =>
    fail
      ? fulfillProblem(route, 503, "Trace storage unavailable")
      : fulfillJson(route, { data: [] }),
  );
  await page.goto("/tasks");
  await expect(page.getByRole("alert")).toContainText(
    "Trace storage unavailable",
    { timeout: 15_000 },
  );
  await expect(
    page.getByRole("heading", { name: "Train your first model" }),
  ).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Train your first model" }),
  ).toBeVisible();
  await expect(page.getByText(/First request received|500 traces/)).toHaveCount(
    0,
  );
});

test("the task list does not request per-task histories", async ({ page }) => {
  let historyRequests = 0;
  page.on("request", (request) => {
    if (
      /\/(training-runs|tasks\/[^/]+\/versions)$/.test(
        new URL(request.url()).pathname,
      )
    )
      historyRequests++;
  });
  await page.route(apiPathEndsWith("/tasks"), (route) =>
    fulfillJson(route, {
      data: Array.from({ length: 100 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        name: `task-${index}`,
        base_model_id: null,
        comparison_model_id: null,
        production_version_id: null,
      })),
    }),
  );
  await page.goto("/tasks");
  await expect(
    page.getByRole("link", { name: "task-99", exact: true }),
  ).toBeVisible();
  expect(historyRequests).toBe(0);
});
