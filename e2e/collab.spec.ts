import { expect, test, type Browser, type Page } from "@playwright/test";

const unique = Date.now();

async function signUp(browser: Browser, name: string): Promise<{ page: Page; email: string }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const email = `${name.toLowerCase()}-${unique}@e2e.test`;
  await page.goto("/");
  await page.getByRole("link", { name: "Sign up" }).click();
  await page.getByPlaceholder("Your name").fill(name);
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder(/Password/).fill("e2e-password-123");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Your documents" })).toBeVisible();
  return { page, email };
}

const editor = (page: Page) => page.locator(".cm-content");

/** The document text as shown, without other people's cursor labels (which are drawn inside the editor). */
async function docText(page: Page): Promise<string> {
  return page.locator(".cm-content").evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".remote-caret").forEach((c) => c.remove());
    return [...copy.querySelectorAll(".cm-line")].map((l) => l.textContent ?? "").join("\n");
  });
}

test("two people edit the same document in real time", async ({ browser }) => {
  const bilal = await signUp(browser, "Bilal");
  const asha = await signUp(browser, "Asha");

  // Asha creates a document and shares it with Bilal.
  await asha.page.getByRole("button", { name: "New document" }).click();
  await expect(asha.page.getByTestId("status")).toHaveText("Connected");
  await editor(asha.page).click();
  await asha.page.keyboard.insertText("Hello from Asha.");
  await asha.page.getByRole("button", { name: "Share" }).first().click();
  const panel = asha.page.locator(".share-panel");
  await panel.getByPlaceholder("Their email").fill(bilal.email);
  await panel.getByRole("button", { name: "Share" }).click();
  await expect(panel).toContainText("Bilal");

  // Bilal sees it in his list and opens it.
  await bilal.page.reload();
  await bilal.page.getByRole("link", { name: "Untitled" }).click();
  await expect(bilal.page.getByTestId("status")).toHaveText("Connected");
  await expect.poll(() => docText(bilal.page)).toContain("Hello from Asha.");

  // Both type at once; both end with the same text containing both edits.
  await editor(bilal.page).click();
  await bilal.page.keyboard.press("ControlOrMeta+End");
  await editor(asha.page).click(); // focus moved to the share panel; put it back in the editor
  await asha.page.keyboard.press("ControlOrMeta+Home");
  await Promise.all([
    bilal.page.keyboard.insertText(" Bilal was here."),
    asha.page.keyboard.insertText(" Asha again."),
  ]);
  for (const p of [asha.page, bilal.page]) {
    await expect.poll(() => docText(p)).toContain("Bilal was here.");
    await expect.poll(() => docText(p)).toContain("Asha again.");
  }
  await expect.poll(async () => (await docText(asha.page)) === (await docText(bilal.page))).toBe(true);

  // Each sees the other's avatar.
  await expect(asha.page.getByTestId("peers").locator(".peer")).toHaveCount(1);
});

test("the Markdown preview renders and is sanitised", async ({ browser }) => {
  const { page } = await signUp(browser, "Mira");
  await page.getByRole("button", { name: "New document" }).click();
  await expect(page.getByTestId("status")).toHaveText("Connected");
  await editor(page).click();
  await page.keyboard.insertText('# Big title\n\n<img src="x" onerror="window.__pwned = true">');
  await expect(page.getByTestId("preview").locator("h1")).toHaveText("Big title");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)).toBeUndefined();
});

test("a document survives a reload", async ({ browser }) => {
  const { page } = await signUp(browser, "Noor");
  await page.getByRole("button", { name: "New document" }).click();
  await expect(page.getByTestId("status")).toHaveText("Connected");
  await editor(page).click();
  await page.keyboard.insertText("still here after reload");
  await page.waitForTimeout(800); // let the toolbar's unsaved counter refresh
  await expect(page.locator(".unsaved")).toHaveCount(0); // every edit confirmed by the server
  await page.reload();
  await expect(editor(page)).toContainText("still here after reload");
});
