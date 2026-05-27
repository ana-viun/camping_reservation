/**
 * Reserve Button Observer
 * Uses CAMP_ID + MAP_ID from .env, today's dates, switches to list view,
 * clicks a campsite, and documents the exact state of .reserve-button.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/reserve-now";
let step = 0;

function log(msg: string) {
  console.log(`[${new Date().toTimeString().split(" ")[0]}] ${msg}`);
}

async function shot(page: Page, label: string) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = `${OUTPUT_DIR}/${String(step++).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: file, fullPage: false }); // viewport only for speed
  log(`  📸 ${file}`);
  return file;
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
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 200 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Reserve Button Observer");
    log("=".repeat(60));

    // 1. Login
    log("\n[1] Logging in...");
    await login(page);

    // 2. Deep-link to campsite results with today's dates
    const today    = new Date();
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(today)}&endDate=${fmt(tomorrow)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    log(`\n[2] Navigating to results...`);
    log(`    ${url}`);
    await page.goto(url, { waitUntil: "networkidle" });

    // Scroll to the map area so toolbar buttons become visible
    await page.evaluate(function() {
      const mapEl = document.querySelector("#MapView") || document.querySelector("#map") || document.querySelector("#search-results");
      if (mapEl) mapEl.scrollIntoView({ behavior: "instant", block: "center" });
      else window.scrollTo(0, 400);
    });
    await page.waitForTimeout(3000);
    await shot(page, "results-map-view");

    // Poll for #list-view-button to appear (campsite data loads async, up to 40s)
    log("  Polling for #list-view-button (up to 40s)...");
    let listViewHtml = "";
    for (let i = 0; i < 40; i++) {
      const info = await page.evaluate(function() {
        const el = document.querySelector("#list-view-button");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return { visible: rect.width > 0, html: (el as HTMLElement).outerHTML.slice(0, 300) };
      });
      if (info) {
        log(`  ✅ #list-view-button found after ${i}s — visible=${info.visible}`);
        log(`     HTML: ${info.html}`);
        listViewHtml = info.html;
        break;
      }
      if (i % 5 === 4) {
        // Every 5s, scroll to try to trigger lazy render and dump IDs
        await page.evaluate(function() {
          const mapEl = document.querySelector("#MapView") || document.querySelector("#map");
          if (mapEl) mapEl.scrollIntoView({ behavior: "instant", block: "center" });
        });
        const ids = await page.evaluate(function() {
          return Array.from(document.querySelectorAll("[id]")).map(function(el) { return el.id; }).filter(Boolean).join(", ");
        });
        log(`  [${i+1}s] IDs in DOM: ${ids}`);
      }
      await page.waitForTimeout(1000);
    }

    if (!listViewHtml) {
      // Final ID dump before giving up
      const allIds = await page.evaluate(function() {
        return Array.from(document.querySelectorAll("[id]")).map(function(el) { return el.id; }).filter(Boolean);
      });
      log(`  ❌ #list-view-button never appeared. All IDs: ${allIds.join(", ")}`);
      await shot(page, "no-list-view-button");
    }

    // 3. Switch to list view
    log("\n[3] Switching to list view (#list-view-button)...");
    const listBtn = page.locator("#list-view-button");
    await listBtn.waitFor({ state: "visible", timeout: 5_000 });
    await listBtn.click();
    await page.waitForTimeout(1000);
    await shot(page, "list-view");

    // Dump all visible text in list to understand structure
    const listText = await page.evaluate(() => document.body.innerText.slice(0, 3000));
    log("\n  List view text:");
    listText.split("\n").slice(0, 60).forEach((l) => l.trim() && log("    " + l));

    // 4. Find and click the first available campsite in the list
    log("\n[4] Finding campsite rows in list view...");

    // Try several selectors for campsite rows
    const rowSelectors = [
      "[class*='site-row']",
      "[class*='campsite-row']",
      "[class*='resource-row']",
      "tr[class*='site']",
      ".site-list-item",
      "[class*='list-item']",
      "mat-row",
      "tbody tr",
    ];

    let clickedRow = false;
    for (const sel of rowSelectors) {
      const count = await page.locator(sel).count();
      if (count > 0) {
        log(`  ✅ Found rows via "${sel}" (count=${count})`);
        // Log what each row contains
        const rows = await page.locator(sel).all();
        for (let i = 0; i < Math.min(rows.length, 5); i++) {
          const text = await rows[i]!.innerText().catch(() => "");
          log(`    Row ${i}: "${text.replace(/\n/g, " ").slice(0, 80)}"`);
        }
        // Click the first row
        await rows[0]!.click();
        clickedRow = true;
        await page.waitForTimeout(1000);
        break;
      }
    }

    if (!clickedRow) {
      log("  ⚠️ No campsite rows found — trying to click any visible item");
      // Fallback: dump all links and buttons in the list area
      const els = await page.evaluate(() =>
        Array.from(document.querySelectorAll("a, button, [role='row'], [role='listitem']"))
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && (el as HTMLElement).innerText?.trim().length > 0;
          })
          .slice(0, 20)
          .map((el) => ({
            tag: el.tagName.toLowerCase(),
            text: (el as HTMLElement).innerText?.slice(0, 60).trim().replace(/\n/g, " ") ?? "",
            id: el.id,
            classes: el.className?.slice(0, 60) ?? "",
          }))
      );
      log("  Visible elements:");
      els.forEach((e) => log(`    [${e.tag}] id="${e.id}" class="${e.classes}" → "${e.text}"`));
    }

    await shot(page, "after-row-click");

    // 5. Look for .reserve-button
    log("\n[5] Looking for .reserve-button...");

    const reserveBtn = page.locator(".reserve-button");
    const count = await reserveBtn.count();
    log(`  .reserve-button count: ${count}`);

    if (count > 0) {
      const info = await reserveBtn.first().evaluate((el) => ({
        tag: el.tagName.toLowerCase(),
        text: (el as HTMLElement).innerText?.trim() ?? "",
        disabled: (el as HTMLButtonElement).disabled ?? false,
        hasDisabledAttr: el.hasAttribute("disabled"),
        ariaDisabled: el.getAttribute("aria-disabled") ?? "",
        ariaLabel: el.getAttribute("aria-label") ?? "",
        classes: el.className ?? "",
        id: el.id ?? "",
        isVisible: el.getBoundingClientRect().width > 0,
        html: el.outerHTML.slice(0, 400),
      }));

      log(`\n  ✅ FOUND .reserve-button:`);
      log(`     tag:           ${info.tag}`);
      log(`     text:          "${info.text}"`);
      log(`     disabled:      ${info.disabled}`);
      log(`     [disabled]:    ${info.hasDisabledAttr}`);
      log(`     aria-disabled: "${info.ariaDisabled}"`);
      log(`     aria-label:    "${info.ariaLabel}"`);
      log(`     id:            "${info.id}"`);
      log(`     visible:       ${info.isVisible}`);
      log(`     classes:       ${info.classes}`);
      log(`\n     Full HTML:\n     ${info.html}`);

      await shot(page, "reserve-button-found");

      // Try clicking it to observe what happens
      log("\n  Clicking .reserve-button to observe response...");
      await reserveBtn.first().click({ force: true }); // force=true to click even if disabled
      await page.waitForTimeout(1500);
      await shot(page, "after-reserve-click");

      const afterClick = await page.evaluate(() => ({
        url: window.location.href,
        alertText: "",
        errorText: Array.from(document.querySelectorAll("[class*='error'], [class*='alert'], [role='alert']"))
          .map((el) => (el as HTMLElement).innerText?.trim())
          .filter(Boolean)
          .join(" | "),
      }));
      log(`\n  After click:`);
      log(`     URL: ${afterClick.url}`);
      log(`     Errors/alerts: "${afterClick.errorText}"`);

    } else {
      log("  ❌ .reserve-button not found yet — checking broader page");
      await shot(page, "no-reserve-button");

      // Dump the full page to understand state
      const allBtns = await page.evaluate(() =>
        Array.from(document.querySelectorAll("button, a[href], [role='button']"))
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && (el as HTMLElement).innerText?.trim().length > 0;
          })
          .map((el) => ({
            tag: el.tagName.toLowerCase(),
            text: (el as HTMLElement).innerText?.slice(0, 50).trim() ?? "",
            classes: el.className?.slice(0, 80) ?? "",
            disabled: (el as HTMLButtonElement).disabled ?? false,
          }))
      );
      log("  All visible buttons/links:");
      allBtns.forEach((b) =>
        log(`  [${b.tag}${b.disabled ? " DISABLED" : ""}] "${b.text}" class="${b.classes.slice(0, 50)}"`)
      );
    }

    log("\n" + "=".repeat(60));
    log("DONE — check screenshots in " + OUTPUT_DIR);
    log("=".repeat(60));

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
