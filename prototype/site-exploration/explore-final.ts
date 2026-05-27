/**
 * Final Exploration: Navigate to results with proper wait, then find Reserve button.
 * Uses known Porpoise Bay resource IDs from previous run.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/final";
let step = 0;

function log(msg: string) {
  console.log(`[${new Date().toTimeString().split(" ")[0]}] ${msg}`);
}

async function shot(page: Page, label: string) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = `${OUTPUT_DIR}/${String(step++).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: file, fullPage: true });
  log(`  📸 ${file}`);
}

async function login(page: Page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  const cookieBtn = page.locator("#login-cookie-consent");
  if (await cookieBtn.isVisible().catch(() => false)) {
    await cookieBtn.click();
    await page.waitForTimeout(800);
  }
  await page.locator('input[type="email"]').first().fill(process.env["BC_PARKS_LOGIN"]!);
  await page.locator("#password").fill(process.env["BC_PARKS_PASSWORD"]!);
  await page.locator("#loginButton").click();
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15_000 });
  log(`  ✅ Logged in → ${page.url()}`);
}

async function main() {
  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Final Exploration — Reserve Button Hunt");
    log("=".repeat(60));

    // Login
    log("\n[1] Logging in...");
    await login(page);

    // Build results URL using Porpoise Bay IDs discovered in previous run
    // transactionLocationId and resourceLocationId are fixed for Porpoise Bay
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 86400000);
    const fmt = (d: Date) => d.toISOString().split("T")[0];

    const resultsUrl = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-2147483517&resourceLocationId=-2147483551&` +
      `mapId=-2147483452&searchTabGroupId=0&bookingCategoryId=0&` +
      `startDate=${fmt(today)}&endDate=${fmt(tomorrow)}&nights=1&` +
      `isReserving=true&equipmentId=-32768&subEquipmentId=-32768&` +
      `searchTime=${encodeURIComponent(today.toISOString())}`;

    log(`\n[2] Navigating directly to Porpoise Bay results...`);
    log(`    URL: ${resultsUrl}`);
    await page.goto(resultsUrl, { waitUntil: "networkidle" });

    // Wait for SPA content to fully render — look for actual campground content
    log("\n[3] Waiting for results content to load...");
    try {
      // Wait for any park/campground content elements to appear
      await page.waitForSelector(
        '[class*="park"], [class*="campground"], [class*="resource"], mat-card, .mat-card',
        { state: "visible", timeout: 15_000 }
      );
      log("  ✅ Content loaded");
    } catch {
      log("  ⚠️ Content timeout — taking screenshot of current state");
    }

    await page.waitForTimeout(2000); // extra wait for JS rendering
    await shot(page, "results-loaded");

    // Dump ALL visible text and links
    const pageContent = await page.evaluate(() => {
      return {
        text: document.body.innerText.slice(0, 5000),
        links: Array.from(document.querySelectorAll("a[href]")).map((a) => ({
          text: (a as HTMLElement).innerText?.slice(0, 60).trim() ?? "",
          href: (a as HTMLAnchorElement).href,
        })).filter((l) => l.text.length > 0).slice(0, 50),
        buttons: Array.from(document.querySelectorAll("button")).map((b) => ({
          text: b.innerText?.slice(0, 60).trim() ?? "",
          disabled: b.disabled,
          id: b.id,
          ariaLabel: b.getAttribute("aria-label") ?? "",
        })).filter((b) => b.text.length > 0).slice(0, 40),
      };
    });

    log("\n  Page text preview:");
    pageContent.text.split("\n").slice(0, 50).forEach((l) => log("    " + l));

    log("\n  Buttons:");
    pageContent.buttons.forEach((b) =>
      log(`  [btn${b.disabled ? " DISABLED" : ""}] id="${b.id}" label="${b.ariaLabel}" text="${b.text}"`)
    );

    log("\n  Links:");
    pageContent.links.slice(0, 20).forEach((l) =>
      log(`  [a] "${l.text}" → ${l.href.slice(0, 100)}`)
    );

    // Look for anything that looks like a campsite link or Reserve button
    const campLink = await page.locator("a[href*='campsite'], a[href*='site-detail'], a[href*='resource']").first();
    if (await campLink.count() > 0) {
      const href = await campLink.getAttribute("href");
      log(`\n[4] Found campsite-like link: ${href}`);
      await campLink.click();
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(2000);
      await shot(page, "campsite-detail");
      log(`    Campsite URL: ${page.url()}`);
    }

    // Final Reserve button scan on whatever page we're on
    log("\n[5] Final Reserve button scan...");
    const reserveInfo = await page.evaluate(() => {
      const result: Array<{strategy: string; tag: string; text: string; disabled: boolean; ariaDisabled: string | null; classes: string; id: string; html: string}> = [];

      // Search for any element with "reserve" in text/class/id (excluding footer copyright)
      const allEls = Array.from(document.querySelectorAll("*"));
      for (const el of allEls) {
        const tagName = el.tagName.toLowerCase();
        if (!["button", "a", "span", "div"].includes(tagName)) continue;

        const text = (el as HTMLElement).innerText?.toLowerCase() ?? "";
        const id = (el.id ?? "").toLowerCase();
        const classes = (el.className ?? "").toString().toLowerCase();

        if ((text.includes("reserve") || id.includes("reserve") || classes.includes("reserve")) &&
            !text.includes("all rights") && !text.includes("copyright")) {
          result.push({
            strategy: `text/id/class contains "reserve"`,
            tag: tagName,
            text: (el as HTMLElement).innerText?.slice(0, 80).trim() ?? "",
            disabled: (el as HTMLButtonElement).disabled ?? false,
            ariaDisabled: el.getAttribute("aria-disabled"),
            classes: (el.className ?? "").toString().slice(0, 80),
            id: el.id ?? "",
            html: el.outerHTML.slice(0, 300),
          });
        }

        // Also look for "Add to Cart" / "Book" patterns
        if ((text === "add to cart" || text === "book now" || text === "book" || text === "select site") &&
            (tagName === "button" || tagName === "a")) {
          result.push({
            strategy: `booking action button`,
            tag: tagName,
            text: (el as HTMLElement).innerText?.slice(0, 80).trim() ?? "",
            disabled: (el as HTMLButtonElement).disabled ?? false,
            ariaDisabled: el.getAttribute("aria-disabled"),
            classes: (el.className ?? "").toString().slice(0, 80),
            id: el.id ?? "",
            html: el.outerHTML.slice(0, 300),
          });
        }
      }

      return result.slice(0, 20);
    });

    if (reserveInfo.length === 0) {
      log("  ❌ No Reserve/Book button found");
    } else {
      reserveInfo.forEach((r) => {
        log(`\n  ✅ Found via "${r.strategy}":`);
        log(`     [${r.tag}] "${r.text}"`);
        log(`     disabled=${r.disabled} | aria-disabled="${r.ariaDisabled}"`);
        log(`     id="${r.id}"`);
        log(`     classes: ${r.classes.slice(0, 60)}`);
        log(`     HTML: ${r.html.slice(0, 200)}`);
      });
    }

    await shot(page, "final-state");

    log(`\n  FINAL URL: ${page.url()}`);
    log("=".repeat(60));
    log("EXPLORATION COMPLETE");
    log("=".repeat(60));

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
