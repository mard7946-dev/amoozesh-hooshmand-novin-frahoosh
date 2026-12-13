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
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "ورود آزمایشی با Keycloak" }).click();
    await page.locator("#username").fill(username);
    await page.locator("#password").fill(password);
    await page.locator("#kc-login").click();
    await page.waitForURL(baseUrl + "/", { timeout: 15000 });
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
    assert.equal(sessionCookie.value.includes("."), false);
    await page.getByRole("link", { name: "خروج از نشست آزمایشی" }).click();
    await page.waitForURL(baseUrl + "/", { timeout: 5000 });
    await page.getByRole("link", { name: "ورود آزمایشی با Keycloak" }).waitFor();
  } finally {
    await browser.close();
  }
});
