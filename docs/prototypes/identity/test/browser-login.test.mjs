import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const enabled = process.env.POC_BROWSER === "1";
const baseUrl = "http://127.0.0.1:8090";
const username = process.env.POC_TEST_USERNAME ?? "";
const password = process.env.POC_TEST_PASSWORD ?? "";

test("completes a browser Authorization Code + PKCE login against local Keycloak", { skip: !enabled }, async () => {
  assert.ok(username && password, "synthetic test credentials are required");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error") browserErrors.push(message.text());
    });

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "ورود آزمایشی با Keycloak" }).click();
    const preAuthCookies = await page.context().cookies(baseUrl);
    const preAuthCookie = preAuthCookies.find(cookie => cookie.name === "frahoosh_poc_session");
    assert.ok(preAuthCookie, "pre-authentication session cookie must be created");
    assert.equal(preAuthCookie.httpOnly, true);
    assert.equal(preAuthCookie.sameSite, "Lax");

    await page.locator("#username").fill(username);
    await page.locator("#password").fill(password);
    await page.locator("#kc-login").click();

    try {
      await page.waitForURL(url => url.origin === baseUrl && url.pathname === "/", { timeout: 20000 });
    } catch (error) {
      const currentUrl = page.url();
      const pageText = await page.locator("body").innerText().catch(() => "");
      throw new Error(
        "OIDC browser flow did not return to the relying party. " +
        "Current URL: " + currentUrl + ". Page text: " + pageText.slice(0, 1200) +
        ". Browser errors: " + browserErrors.slice(0, 8).join(" | ") +
        ". Original error: " + error.message
      );
    }

    await page.getByRole("heading", { name: "ورود آزمایشی موفق" }).waitFor();
    const content = await page.locator("main").innerText();
    assert.match(content, /frahoosh-poc-student/);
    assert.match(content, /شناسهٔ پایدار sub/);
    assert.doesNotMatch(content, /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    const cookies = await page.context().cookies(baseUrl);
    const sessionCookie = cookies.find(cookie => cookie.name === "frahoosh_poc_session");
    assert.ok(sessionCookie);
    assert.equal(sessionCookie.httpOnly, true);
    assert.equal(sessionCookie.sameSite, "Lax");
    assert.notEqual(sessionCookie.value, preAuthCookie.value, "session ID must rotate after authentication");
    assert.equal(sessionCookie.value.includes("."), false);

    await page.getByRole("link", { name: "خروج از نشست آزمایشی" }).click();
    await page.waitForURL(url => url.origin === baseUrl && url.pathname === "/", { timeout: 5000 });
    await page.getByRole("link", { name: "ورود آزمایشی با Keycloak" }).waitFor();
    const postLogoutCookies = await page.context().cookies(baseUrl);
    assert.equal(postLogoutCookies.some(cookie => cookie.name === "frahoosh_poc_session"), false);
  } finally {
    await browser.close();
  }
});
