# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: e2e/lexio-smoke.spec.ts >> lexio minimal e2e smoke
- Location: e2e/lexio-smoke.spec.ts:10:5

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: locator.fill: Test timeout of 30000ms exceeded.
Call log:
  - waiting for getByPlaceholder('you@company.com')

```

# Page snapshot

```yaml
- generic [ref=e1]:
  - generic [active]:
    - generic [ref=e4]:
      - generic [ref=e5]:
        - generic [ref=e6]:
          - navigation [ref=e7]:
            - button "previous" [disabled] [ref=e8]:
              - img "previous" [ref=e9]
            - generic [ref=e11]:
              - generic [ref=e12]: 1/
              - text: "1"
            - button "next" [disabled] [ref=e13]:
              - img "next" [ref=e14]
          - img
        - generic [ref=e16]:
          - link "Next.js 16.2.7 (stale) Turbopack" [ref=e17] [cursor=pointer]:
            - /url: https://nextjs.org/docs/messages/version-staleness
            - img [ref=e18]
            - generic "There is a newer version (16.2.9) available, upgrade recommended!" [ref=e20]: Next.js 16.2.7 (stale)
            - generic [ref=e21]: Turbopack
          - img
      - dialog "Runtime Error" [ref=e23]:
        - generic [ref=e26]:
          - generic [ref=e27]:
            - generic [ref=e28]:
              - generic [ref=e29]:
                - generic [ref=e30]: Runtime Error
                - generic [ref=e31]: Server
              - generic [ref=e32]:
                - button "Copy Error Info" [ref=e33] [cursor=pointer]:
                  - img [ref=e34]
                - button "No related documentation found" [disabled] [ref=e36]:
                  - img [ref=e37]
                - button "Attach Node.js inspector" [ref=e39] [cursor=pointer]:
                  - img [ref=e40]
            - generic [ref=e49]: Could not find the module "[project]/app/(auth)/login/page.tsx#default" in the React Client Manifest. This is probably a bug in the React Server Components bundler.
          - generic [ref=e51]:
            - generic [ref=e52]:
              - paragraph [ref=e53]:
                - text: Call Stack
                - generic [ref=e54]: "6"
              - button "Show 5 ignore-listed frame(s)" [ref=e55] [cursor=pointer]:
                - text: Show 5 ignore-listed frame(s)
                - img [ref=e56]
            - generic [ref=e58]:
              - generic [ref=e59]: stringify
              - text: <anonymous>
        - generic [ref=e60]: "1"
        - generic [ref=e61]: "2"
    - generic [ref=e66] [cursor=pointer]:
      - button "Open Next.js Dev Tools" [ref=e67]:
        - img [ref=e68]
      - generic [ref=e71]:
        - button "Open issues overlay" [ref=e72]:
          - generic [ref=e73]:
            - generic [ref=e74]: "0"
            - generic [ref=e75]: "1"
          - generic [ref=e76]: Issue
        - button "Collapse issues badge" [ref=e77]:
          - img [ref=e78]
  - generic [ref=e81]:
    - img [ref=e82]
    - heading "This page couldn’t load" [level=1] [ref=e84]
    - paragraph [ref=e85]: A server error occurred. Reload to try again.
    - button "Reload" [ref=e88] [cursor=pointer]
  - paragraph [ref=e89]: ERROR 213173022
```

# Test source

```ts
  1  | import { expect, test } from "@playwright/test";
  2  | 
  3  | const baseURL = process.env.LEXIO_E2E_BASE_URL ?? "http://localhost:3000";
  4  | const email = process.env.LEXIO_E2E_EMAIL;
  5  | const password = process.env.LEXIO_E2E_PASSWORD;
  6  | const runCompare = process.env.LEXIO_E2E_RUN_COMPARE === "1";
  7  | 
  8  | test.skip(!email || !password, "Set LEXIO_E2E_EMAIL and LEXIO_E2E_PASSWORD");
  9  | 
  10 | test("lexio minimal e2e smoke", async ({ page }) => {
  11 |   await page.addInitScript(() => {
  12 |     localStorage.setItem("lexio_onboarding_done", "1");
  13 |   });
  14 | 
  15 |   await page.goto(`${baseURL}/login`);
> 16 |   await page.getByPlaceholder("you@company.com").fill(email!);
     |                                                  ^ Error: locator.fill: Test timeout of 30000ms exceeded.
  17 |   await page.getByPlaceholder("••••••••").fill(password!);
  18 |   await page.getByRole("button", { name: /^Sign in$/ }).click();
  19 |   await expect(page).toHaveURL(/\/app\/dashboard/);
  20 | 
  21 |   await page.getByRole("link", { name: "Prompts" }).click();
  22 |   await expect(page.getByRole("heading", { name: "Prompts" })).toBeVisible();
  23 |   await page.getByRole("link", { name: "New Prompt" }).first().click();
  24 |   await page.getByPlaceholder("Customer Support").fill(`Smoke ${Date.now()}`);
  25 |   await page.getByPlaceholder("What does this prompt do?").fill("Minimal regression prompt.");
  26 |   await page.locator("textarea").last().fill("Reply with OK.");
  27 |   await page.getByRole("button", { name: "Save as Draft" }).click();
  28 |   await expect(page).toHaveURL(/\/app\/prompts/);
  29 | 
  30 |   await page.getByRole("link", { name: "Provider Keys" }).click();
  31 |   await expect(page.getByRole("heading", { name: "Provider Keys" })).toBeVisible();
  32 |   await expect(page.getByText(/Upgrade|Pro plan/i)).toHaveCount(0);
  33 | 
  34 |   await page.getByRole("link", { name: "Billing" }).click();
  35 |   await expect(page.getByText("Plan selection paused")).toBeVisible();
  36 |   await expect(page.getByRole("button", { name: /Upgrade|Manage billing/i })).toHaveCount(0);
  37 | 
  38 |   if (runCompare) {
  39 |     await page.getByRole("link", { name: "Compare" }).click();
  40 |     await page.getByPlaceholder("System instructions or user message…").fill("Reply with OK.");
  41 |     await page.locator('input[type="checkbox"]').first().check();
  42 |     await page.getByRole("button", { name: /Execute Benchmark/ }).click();
  43 |     await expect(page.getByText(/Analysis Matrix|Compute Error|OK/i).first()).toBeVisible({ timeout: 130_000 });
  44 |   }
  45 | });
  46 | 
```