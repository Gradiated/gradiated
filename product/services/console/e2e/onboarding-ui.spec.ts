import { expect, test, type Page } from "@playwright/test";

const setup = async (
  page: Page,
  {
    email,
    companyEmailDomain,
    onboardingCompleted = false,
    autoJoinDomain = null,
    signedIn = true,
    otherOrganizations = [],
  }: {
    email: string;
    companyEmailDomain: string | null;
    onboardingCompleted?: boolean;
    autoJoinDomain?: string | null;
    signedIn?: boolean;
    otherOrganizations?: object[];
  },
) => {
  const organization = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Personal",
    role: "admin",
    status: "active",
    default_workspace_id: "00000000-0000-4000-8000-000000000002",
    slug: "k3v9q2m8x7p4w1z6",
    auto_join_domain: autoJoinDomain,
    onboarding_completed: onboardingCompleted,
  };
  const workspace = {
    id: organization.default_workspace_id,
    organization_id: organization.id,
    name: "Default",
    is_default: true,
    trace_capture_enabled: true,
    trace_retention_days: 90,
    default_judge_model: "Qwen/Qwen3-0.6B",
    archived_at: null,
    created_at: "2026-10-02T12:00:00Z",
    updated_at: "2026-10-02T12:00:00Z",
  };
  const patches: unknown[] = [];

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (url.pathname.startsWith("/flags") || url.pathname.startsWith("/decide"))
      return route.fulfill({ json: { featureFlags: {}, flags: {} } });
    if (url.pathname === "/api/v1/me" && !signedIn)
      return route.fulfill({
        status: 401,
        json: { title: "Unauthorized", status: 401, detail: "Sign in." },
      });
    if (url.pathname === "/api/v1/me")
      return route.fulfill({
        json: {
          id: "test-user",
          name: "Test User",
          email,
          email_verified: true,
          impersonation_expires_at: null as string | null,
          impersonated_by: null,
          is_staff: false,
          company_email_domain: companyEmailDomain,
          image_url: null,
          created_at: "2026-10-02T12:00:00Z",
          organizations: [organization, ...otherOrganizations],
        },
      });
    if (
      url.pathname === `/api/v1/organizations/${organization.id}` &&
      route.request().method() === "PATCH"
    ) {
      const patch = route.request().postDataJSON();
      patches.push(patch);
      if (patch.slug === "taken")
        return route.fulfill({
          status: 409,
          json: { detail: "Another organization already uses this slug." },
        });
      Object.assign(organization, patch);
      return route.fulfill({ json: organization });
    }
    if (url.pathname.endsWith("/workspaces"))
      return route.fulfill({ json: { data: [workspace], next_cursor: null } });
    if (url.pathname.endsWith("/billing"))
      return route.fulfill({
        json: {
          organization_id: organization.id,
          mode: "prepaid",
          balance: "5000000000",
          created_at: workspace.created_at,
          updated_at: workspace.updated_at,
        },
      });
    if (url.pathname.startsWith("/api/"))
      return route.fulfill({ json: { data: [], next_cursor: null } });
    return route.continue();
  });

  return { patches };
};

/* Onboarding opens on the welcome screen; setup is a step past it. Reduced
   motion skips the intro animation. */
const openSetup = async (page: Page, path = "/onboarding") => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(path);
  await page.getByRole("button", { name: "Get started" }).click();
};

test("a company-email owner names the organization and turns on domain joining", async ({
  page,
}) => {
  const { patches } = await setup(page, {
    email: "alex@acme.com",
    companyEmailDomain: "acme.com",
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/api-keys");
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole("button", { name: "Get started" }).click();
  const name = page.getByRole("textbox", { name: "Organization name" });
  await expect(name).toHaveValue("Acme");
  await expect(
    page.getByRole("checkbox", {
      name: "Let anyone with an @acme.com email join",
    }),
  ).toBeChecked();

  const slug = page.getByRole("textbox", { name: "Organization slug" });
  await expect(slug).toHaveValue("acme");
  await name.fill("  Acme Corp ");
  await expect(slug).toHaveValue("acme-corp");
  await expect(page.getByText("acme-corp/support-triage")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/quickstart$/);
  expect(patches).toEqual([
    {
      name: "Acme Corp",
      slug: "acme-corp",
      auto_join_domain: "acme.com",
      onboarding_completed: true,
    },
  ]);
});

test("a company-email owner can leave domain joining off", async ({ page }) => {
  const { patches } = await setup(page, {
    email: "alex@acme.com",
    companyEmailDomain: "acme.com",
  });

  await openSetup(page);
  await page
    .getByRole("checkbox", { name: "Let anyone with an @acme.com email join" })
    .click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/quickstart$/);
  expect(patches).toEqual([
    {
      name: "Acme",
      slug: "acme",
      auto_join_domain: null,
      onboarding_completed: true,
    },
  ]);
});

test("a personal-email owner only names the organization", async ({ page }) => {
  const { patches } = await setup(page, {
    email: "alex@gmail.com",
    companyEmailDomain: null,
  });

  await openSetup(page);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const continueButton = page.getByRole("button", { name: "Continue" });
  await expect(continueButton).toBeDisabled();

  await page
    .getByRole("textbox", { name: "Organization name" })
    .fill("Side project");
  await continueButton.click();

  await expect(page).toHaveURL(/\/quickstart$/);
  expect(patches).toEqual([
    { name: "Side project", slug: "side-project", onboarding_completed: true },
  ]);
});

test("an edited slug stops following the name and a taken one can be changed", async ({
  page,
}) => {
  const { patches } = await setup(page, {
    email: "alex@acme.com",
    companyEmailDomain: "acme.com",
  });

  await openSetup(page);
  const slug = page.getByRole("textbox", { name: "Organization slug" });
  await slug.fill("Acme_");
  await expect(
    page.getByText("Use 2 to 39 lowercase letters", { exact: false }),
  ).toBeVisible();
  const continueButton = page.getByRole("button", { name: "Continue" });
  await expect(continueButton).toBeDisabled();

  await slug.fill("taken");
  await page
    .getByRole("textbox", { name: "Organization name" })
    .fill("Acme Labs");
  await expect(slug).toHaveValue("taken");
  await continueButton.click();
  await expect(
    page.getByText("Another organization already uses this slug."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/onboarding$/);

  await slug.fill("acme-labs");
  await continueButton.click();
  await expect(page).toHaveURL(/\/quickstart$/);
  expect(patches).toMatchObject([
    { name: "Acme Labs", slug: "taken" },
    { name: "Acme Labs", slug: "acme-labs" },
  ]);
});

test("onboarded admins skip setup and can turn domain joining off in settings", async ({
  page,
}) => {
  const { patches } = await setup(page, {
    email: "alex@acme.com",
    companyEmailDomain: "acme.com",
    onboardingCompleted: true,
    autoJoinDomain: "acme.com",
  });

  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/tasks$/);

  await page.goto("/settings/organization");
  const toggle = page.getByRole("switch", {
    name: "Anyone with an @acme.com email can join",
  });
  await expect(toggle).toBeChecked();
  await toggle.click();

  // The switch flips before its PATCH lands, so wait for the request too.
  await expect(toggle).not.toBeChecked();
  await expect.poll(() => patches).toEqual([{ auto_join_domain: null }]);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect
    .poll(() => patches)
    .toEqual([{ auto_join_domain: null }, { auto_join_domain: "acme.com" }]);
});

test("legacy post-training onboarding links default into the normal onboarding flow", async ({
  page,
}) => {
  await setup(page, {
    email: "alex@acme.com",
    companyEmailDomain: "acme.com",
  });

  await openSetup(page, "/onboarding?journey=post-training");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/quickstart$/);
});
