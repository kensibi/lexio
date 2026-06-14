import { expect, test } from "@playwright/test";

const baseURL = process.env.LEXIO_E2E_BASE_URL ?? "http://localhost:3000";
const email = process.env.LEXIO_E2E_EMAIL;
const password = process.env.LEXIO_E2E_PASSWORD;
const runCompare = process.env.LEXIO_E2E_RUN_COMPARE === "1";

test.skip(!email || !password, "Set LEXIO_E2E_EMAIL and LEXIO_E2E_PASSWORD");

test("lexio minimal e2e smoke", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("lexio_onboarding_done", "1");
  });

  await page.goto(`${baseURL}/login`);
  await page.getByPlaceholder("you@company.com").fill(email!);
  await page.getByPlaceholder("••••••••").fill(password!);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);

  await page.getByRole("link", { name: "Prompts" }).click();
  await expect(page.getByRole("heading", { name: "Prompts" })).toBeVisible();
  await page.getByRole("link", { name: "New Prompt" }).first().click();
  await page.getByPlaceholder("Customer Support").fill(`Smoke ${Date.now()}`);
  await page.getByPlaceholder("What does this prompt do?").fill("Minimal regression prompt.");
  await page.locator("textarea").last().fill("Reply with OK.");
  await page.getByRole("button", { name: "Save as Draft" }).click();
  await expect(page).toHaveURL(/\/app\/prompts/);

  await page.getByRole("link", { name: "Provider Keys" }).click();
  await expect(page.getByRole("heading", { name: "Provider Keys" })).toBeVisible();
  await expect(page.getByText(/Upgrade|Pro plan/i)).toHaveCount(0);

  await page.getByRole("link", { name: "Billing" }).click();
  await expect(page.getByText("Plan selection paused")).toBeVisible();
  await expect(page.getByRole("button", { name: /Upgrade|Manage billing/i })).toHaveCount(0);

  if (runCompare) {
    await page.getByRole("link", { name: "Compare" }).click();
    await page.getByPlaceholder("System instructions or user message…").fill("Reply with OK.");
    await page.locator('input[type="checkbox"]').first().check();
    await page.getByRole("button", { name: /Execute Benchmark/ }).click();
    await expect(page.getByText(/Analysis Matrix|Compute Error|OK/i).first()).toBeVisible({ timeout: 130_000 });
  }
});
