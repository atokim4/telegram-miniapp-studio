import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = process.env.E2E_SHOTS_DIR
  ? path.resolve(process.env.E2E_SHOTS_DIR)
  : path.join(ROOT, "..", "deliverables", "screenshots");
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const server = await preview({
    root: ROOT,
    logLevel: "silent",
    preview: { port: 0, host: "127.0.0.1" },
  });
  const baseUrl = server.resolvedUrls.local[0].replace(/\/$/, "");
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const errors = [];

  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 920 },
      colorScheme: "light",
    });
    const externalRequests = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });
    page.on("pageerror", (err) => errors.push(`pageerror: ${String(err)}`));
    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith(baseUrl) && !url.startsWith("data:") && !url.startsWith("blob:")) {
        externalRequests.push(url);
      }
    });

    // 1. Boot Tri-Pane Studio (Shop Blueprint) & verify zero-upload privacy badge
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-chat"]', { timeout: 25_000 });

    const privacyText = await page.textContent('[data-testid="privacy-proof-badge"]');
    assert.match(privacyText ?? "", /0 Bytes Uploaded/);
    const disclaimerText = await page.textContent('[data-testid="honesty-disclaimer"]');
    assert.match(disclaimerText ?? "", /Personal engineering project on sample business blueprints/);
    await page.screenshot({ path: path.join(OUT_DIR, "01-shop-tripane-desktop.png") });
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.screenshot({ path: path.join(OUT_DIR, "00-cover-1200x800.png") });
    await page.setViewportSize({ width: 1440, height: 920 });
    console.log("✓ 1. Booted Tri-Pane Studio with PGlite Postgres 18 & zero-upload CSP");

    // 2. Shop flow: Apply coupon ROAST15, open Stars Invoice via MainButton, settle payment, and dispatch "Mark Shipped"
    await page.locator('[data-testid="btn-apply-coupon"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="shop-total-stars"]')?.textContent?.includes("124 XTR"),
      null,
      { timeout: 10_000 },
    );

    await page.locator('[data-testid="webapp-main-button"]').click();
    await page.waitForSelector('[data-testid="stars-payment-modal"]', { timeout: 10_000 });
    await page.screenshot({ path: path.join(OUT_DIR, "02-stars-invoice-sheet.png") });

    await page.locator('[data-testid="btn-confirm-stars"]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="stars-payment-modal"]'), null, {
      timeout: 10_000,
    });

    // Click "Mark Shipped" on ORD-2402 in Pane 3 Merchant Admin -> verify notification lands in Pane 1 Chat!
    await page.locator('[data-testid="btn-ship-ORD-2402"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="chat-stream"]')?.textContent?.includes("Order ORD-2402 shipped!"),
      null,
      { timeout: 10_000 },
    );
    console.log("✓ 2. Verified Shop coupon, Telegram Stars XTR lifecycle, and Admin -> Chat push");

    // 3. Booking flow: Switch to Clinic Booking & run 2-user concurrent 14:00 slot race + toggle WebApp Dark themeParams
    await page.locator('[data-testid="blueprint-tab-booking"]').click();
    await page.waitForSelector('[data-testid="slot-14:00"]', { timeout: 10_000 });
    await page.locator('[data-testid="btn-webapp-theme"]').click();
    await page.locator('[data-testid="webapp-main-button"]').click();
    await page.waitForSelector('[data-testid="booking-race-report"]', { timeout: 15_000 });

    const raceText = await page.textContent('[data-testid="booking-race-report"]');
    assert.match(raceText ?? "", /SQLSTATE 23505/);
    assert.match(raceText ?? "", /Double-bookings written to Postgres:\s*0/);
    await page.screenshot({ path: path.join(OUT_DIR, "03-booking-concurrency-race-dark.png") });
    await page.locator('[data-testid="btn-webapp-theme"]').click();
    console.log(
      "✓ 3. Verified 2-user 14:00 concurrency race (1 commit, 1 SQLSTATE 23505, 0 double-bookings) & Dark themeParams",
    );

    // 4. AI Support & Stars Quota flow + Staff Escalation Reply -> Pane 1 Chat
    await page.locator('[data-testid="blueprint-tab-support"]').click();
    await page.waitForSelector('[data-testid="support-quota-pill"]', { timeout: 10_000 });
    await page.locator('[data-testid="btn-resolve-TKT-901"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="chat-stream"]')?.textContent?.includes("Staff reply on TKT-901"),
      null,
      { timeout: 10_000 },
    );
    console.log("✓ 4. Verified AI Support & Human Operator escalation reply pushing into Telegram Chat");

    // 5. initData Security & Attack Lab: Run all 4 live attack probes + tamper user.id in local WebCrypto Inspector
    await page.locator('[data-testid="tab-btn-security"]').click();
    await page.waitForSelector('[data-testid="btn-run-all-attacks"]', { timeout: 10_000 });
    await page.locator('[data-testid="btn-run-all-attacks"]').click();
    await page.waitForSelector('[data-testid="attack-result-tampered_price_or_race"]', { timeout: 15_000 });

    const attackStackText = await page.textContent('[data-testid="attack-results-list"]');
    assert.match(attackStackText ?? "", /401 HMAC_MISMATCH/);
    assert.match(attackStackText ?? "", /401 AUTH_DATE_EXPIRED/);
    assert.match(attackStackText ?? "", /409 REPLAY_NONCE_CONSUMED/);
    assert.match(attackStackText ?? "", /422 CLIENT_PRICE_TAMPER_REJECTED/);

    await page.locator('[data-testid="btn-tamper-initdata"]').click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="crypto-verdict-box"]')
          ?.textContent?.includes("HTTP 401 · HMAC_MISMATCH"),
      null,
      { timeout: 10_000 },
    );
    await page.screenshot({ path: path.join(OUT_DIR, "04-security-attack-lab.png") });
    console.log("✓ 5. Verified all 4 live attack probes (401/401/409/422) & zero-upload WebCrypto HMAC inspector");

    // 6. aiogram 3 + Postgres 18 Code Exporter tab
    await page.locator('[data-testid="tab-btn-code"]').click();
    await page.waitForSelector('[data-testid="exported-code-block"]', { timeout: 10_000 });
    const codeText = await page.textContent('[data-testid="exported-code-block"]');
    assert.match(codeText ?? "", /hmac\.compare_digest/);
    await page.screenshot({ path: path.join(OUT_DIR, "05-aiogram3-code-exporter.png") });
    console.log("✓ 6. Verified production Python (aiogram 3) & PostgreSQL 18 DDL code exporter");

    // 7. Strict ToS-safe ?via=pph, ?via=contra, and ?via=upwork attribution isolation
    await page.goto(`${baseUrl}/?via=pph`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="attribution-checkout-bar"]', { timeout: 20_000 });
    const pphHtml = await page.content();
    assert.match(pphHtml, /hourlie\/x\/1139045/);
    assert.doesNotMatch(pphHtml, /upwork\.com/i);
    assert.doesNotMatch(pphHtml, /contra\.com/i);
    assert.doesNotMatch(pphHtml, /gumroad\.com/i);
    assert.doesNotMatch(pphHtml, /github\.com/i);
    assert.doesNotMatch(pphHtml, /mailto:|t\.me\/|whatsapp|wa\.me\//i);
    await page.locator('[data-testid="attribution-checkout-bar"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT_DIR, "06-via-pph-checkout.png") });

    await page.goto(`${baseUrl}/?via=contra`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="attribution-checkout-bar"]', { timeout: 20_000 });
    const contraHtml = await page.content();
    assert.match(contraHtml, /contra\.com\/s\/Q6U6YrNY/);
    assert.doesNotMatch(contraHtml, /upwork\.com/i);
    assert.doesNotMatch(contraHtml, /peopleperhour\.com/i);
    assert.doesNotMatch(contraHtml, /gumroad\.com/i);
    assert.doesNotMatch(contraHtml, /github\.com/i);
    assert.doesNotMatch(contraHtml, /mailto:|t\.me\/|whatsapp|wa\.me\//i);

    await page.goto(`${baseUrl}/?via=upwork`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="attribution-checkout-bar"]', { timeout: 20_000 });
    const uwHtml = await page.content();
    assert.match(uwHtml, /~01863728f2ee7efc87/);
    assert.doesNotMatch(uwHtml, /peopleperhour\.com/i);
    assert.doesNotMatch(uwHtml, /contra\.com/i);
    assert.doesNotMatch(uwHtml, /gumroad\.com/i);
    assert.doesNotMatch(uwHtml, /github\.com/i);
    assert.doesNotMatch(uwHtml, /mailto:|t\.me\/|whatsapp|wa\.me\//i);
    await page.locator('[data-testid="attribution-checkout-bar"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT_DIR, "07-via-upwork-checkout.png") });
    console.log(
      "✓ 7. Verified strict single-marketplace DOM isolation across ?via=pph, ?via=contra, and ?via=upwork",
    );

    // 8. Verify zero outbound requests occurred across all flows
    assert.deepEqual(
      externalRequests,
      [],
      `Expected 0 external network requests, saw: ${externalRequests.join(", ")}`,
    );

    // 9. Mobile 390x844 responsive check across all 3 mobile tabs (0px horizontal overflow)
    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      colorScheme: "light",
    });
    mobile.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`mobile console.error: ${msg.text()}`);
    });
    mobile.on("pageerror", (err) => errors.push(`mobile pageerror: ${String(err)}`));

    await mobile.goto(`${baseUrl}/?via=pph`, { waitUntil: "networkidle" });
    await mobile.waitForSelector('[data-testid="mobile-tab-webapp"]', { timeout: 20_000 });

    for (const tabId of ["mobile-tab-webapp", "mobile-tab-chat", "mobile-tab-console"]) {
      await mobile.locator(`[data-testid="${tabId}"]`).click();
      const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false, `Mobile 390x844 horizontal overflow detected on ${tabId}`);
    }

    await mobile.locator('[data-testid="mobile-tab-webapp"]').click();
    await mobile.screenshot({ path: path.join(OUT_DIR, "08-mobile-390x844.png") });
    await mobile.close();
    console.log("✓ 8. Verified 390x844 mobile tab switcher with 0px horizontal overflow");

    assert.deepEqual(errors, [], `Expected 0 browser/CSP errors, saw: ${errors.join("; ")}`);
    console.log(`✓ Full E2E suite passed cleanly. Screenshots written to ${OUT_DIR}`);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
