/**
 * Campground Search Explorer
 * 1. Looks up what CAMP_ID / MAP_ID resolve to via the API
 * 2. Goes through the search form to find our campground
 * 3. Clicks list view, drills into campground, documents campsite rows and .reserve-button
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/campground-search";
let step = 0;

function log(msg: string) {
  console.log(`[${new Date().toTimeString().split(" ")[0]}] ${msg}`);
}

async function shot(page: Page, label: string) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = `${OUTPUT_DIR}/${String(step++).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: file, fullPage: false });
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

async function waitForListBtn(page: Page, maxSecs: number): Promise<boolean> {
  for (let i = 0; i < maxSecs; i++) {
    const found = await page.evaluate(function() { return !!document.querySelector("#list-view-button"); });
    if (found) { log(`  ✅ #list-view-button appeared at ${i}s`); return true; }
    if (i % 5 === 4) log(`  [${i+1}s] still waiting for #list-view-button...`);
    await page.waitForTimeout(1000);
  }
  return false;
}

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  // Intercept responses to capture campground name and availability data
  const captured: Record<string, string> = {};
  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page = await browser.newPage();

  page.on("response", async (resp) => {
    const url = resp.url();
    const keepers = [
      `/api/resourcelocation/resources?resourceLocationId=-${campId}`,
      `/api/resourcelocation/status?resourceLocationId=-${campId}`,
      `/api/transactionlocation`,
      `/api/resourceLocation`,
    ];
    if (keepers.some(function(k) { return url.endsWith(k) || url.includes(k); })) {
      try { captured[url] = await resp.text(); } catch (_) {}
    }
  });

  try {
    log("=".repeat(60));
    log(`CAMP_ID=${campId} → resourceLocationId=-${campId}`);
    log(`MAP_ID=${mapId}  → mapId=-${mapId}, transactionLocationId=-${mapId}`);
    log("=".repeat(60));

    log("\n[1] Logging in...");
    await login(page);

    // Step 1: look up our campground name via API
    log("\n[2] Fetching campground info from API...");
    const resourcesResp = await page.evaluate(async function(campId: string) {
      const r = await fetch(`/api/resourcelocation/resources?resourceLocationId=-${campId}`);
      return r.text();
    }, campId);
    const statusResp = await page.evaluate(async function(campId: string) {
      const r = await fetch(`/api/resourcelocation/status?resourceLocationId=-${campId}`);
      return r.text();
    }, campId);
    const locationsResp = await page.evaluate(async function() {
      const r = await fetch(`/api/resourceLocation`);
      const data = await r.json() as Array<{ resourceLocationId: number; localizedValues: Array<{ fullName: string }> }>;
      return JSON.stringify(data.slice(0, 5));
    });

    log(`  resourcelocation/status for CAMP_ID: ${statusResp}`);

    // Parse locations to find our camp name
    const allLocResp = await page.evaluate(async function(campId: string) {
      const r = await fetch(`/api/resourceLocation`);
      const data = await r.json() as Array<{ resourceLocationId: number; localizedValues: Array<{ fullName: string }> }>;
      const match = data.find(function(l) { return l.resourceLocationId === -parseInt(campId); });
      return match ? JSON.stringify(match) : `Not found among ${data.length} locations`;
    }, campId);
    log(`  Our campground (CAMP_ID=-${campId}): ${allLocResp.slice(0, 200)}`);

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(`${OUTPUT_DIR}/campground-info.json`, JSON.stringify({ campId, mapId, status: statusResp, info: allLocResp }, null, 2));

    // Step 2: Find our campground's short name for autocomplete
    const campInfo = JSON.parse(allLocResp.startsWith("{") ? allLocResp : "{}");
    const campName = campInfo?.localizedValues?.[0]?.shortName
      || campInfo?.localizedValues?.[0]?.fullName
      || "Porpoise Bay";
    log(`  Campground name for autocomplete: "${campName}"`);

    // Step 3: Navigate to homepage and search for our campground
    log(`\n[3] Searching for "${campName}" via homepage...`);
    await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    await page.locator("#reservations").click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);

    // Type campground name into autocomplete
    await page.locator("#park-autocomplete-input").clear();
    await page.locator("#park-autocomplete-input").fill(campName.split(" ")[0]!); // Use first word
    await page.waitForTimeout(2500);
    await shot(page, "autocomplete-dropdown");

    // Check what options appeared
    const options = await page.locator("mat-option").all();
    log(`  mat-option count: ${options.length}`);
    for (let i = 0; i < Math.min(options.length, 8); i++) {
      const text = await options[i]!.innerText().catch(() => "");
      log(`    Option ${i}: "${text.trim()}"`);
    }

    // Try to click the matching option
    let foundOption = false;
    for (const opt of options) {
      const text = await opt.innerText().catch(() => "");
      if (text.toLowerCase().includes(campName.toLowerCase().split(" ")[0]!)) {
        await opt.click();
        log(`  ✅ Clicked option: "${text.trim()}"`);
        foundOption = true;
        break;
      }
    }
    if (!foundOption && options.length > 0) {
      await options[0]!.click();
      const text = await options[0]!.innerText().catch(() => "");
      log(`  ⚠️ Used first option: "${text.trim()}"`);
      foundOption = true;
    }
    await page.waitForTimeout(500);

    // Step 4: Set dates (30 days out) — click calendar picker
    log("\n[4] Setting dates (clicking calendar)...");
    const future = new Date(Date.now() + 30 * 86_400_000);
    const future1 = new Date(Date.now() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    log(`  Target: ${fmt(future)} → ${fmt(future1)}`);

    // Click arrival date field to open calendar
    await page.locator("#arrival-date-field").click();
    await page.waitForTimeout(1000);
    await shot(page, "calendar-open");

    // Navigate to the right month
    const targetMonth = future.getMonth(); // 0-based
    const targetYear  = future.getFullYear();
    const targetDay   = future.getDate();
    const targetDay1  = future1.getDate();

    // Try to click the correct day in the calendar
    // Calendar cells are typically td or button with data attributes
    const calendarFound = await page.evaluate(async function(year: number, month: number, day: number, day1: number) {
      // Check current month shown
      const monthHeader = document.querySelector(".mat-calendar-period-button, .mat-calendar-header button");
      const headerText = (monthHeader as HTMLElement)?.innerText ?? "";

      // Try to navigate to correct month (max 6 months forward)
      const nextBtn = document.querySelector(".mat-calendar-next-button, [aria-label*='next']") as HTMLButtonElement;
      let navigated = 0;
      const currentDate = new Date();
      let monthsToAdvance = (year - currentDate.getFullYear()) * 12 + (month - currentDate.getMonth());
      for (let i = 0; i < monthsToAdvance && i < 6; i++) {
        nextBtn?.click();
        await new Promise(function(r) { setTimeout(r, 300); });
        navigated++;
      }

      // Click the target day
      const allCells = Array.from(document.querySelectorAll(".mat-calendar-body-cell-content, td.mat-calendar-body-cell"));
      const dayCell = allCells.find(function(el) {
        return (el as HTMLElement).innerText?.trim() === String(day);
      }) as HTMLElement | undefined;

      if (dayCell) {
        dayCell.click();
        await new Promise(function(r) { setTimeout(r, 300); });
        // Click departure day
        const allCells2 = Array.from(document.querySelectorAll(".mat-calendar-body-cell-content, td.mat-calendar-body-cell"));
        const dayCell2 = allCells2.find(function(el) {
          return (el as HTMLElement).innerText?.trim() === String(day1);
        }) as HTMLElement | undefined;
        dayCell2?.click();
        return { navigated, arrDay: day, depDay: day1, clicked: !!dayCell };
      }
      return { navigated, arrDay: day, depDay: day1, clicked: false, headerText };
    }, targetYear, targetMonth, targetDay, targetDay1);

    log(`  Calendar interaction: ${JSON.stringify(calendarFound)}`);
    await page.waitForTimeout(500);
    await shot(page, "dates-set");

    // Step 5: Click search
    log("\n[5] Clicking Search...");
    await page.locator("#actionSearch").click();
    await page.waitForTimeout(1000);
    await shot(page, "after-search");
    log(`  URL: ${page.url()}`);

    // Step 6: Wait for #list-view-button
    log("\n[6] Waiting for #list-view-button...");
    const btnFound = await waitForListBtn(page, 25);
    await shot(page, "results-loaded");

    if (!btnFound) {
      log("  ❌ #list-view-button not found");
      // Dump page text
      const txt = await page.evaluate(function() { return document.body.innerText.slice(0, 2000); });
      txt.split("\n").slice(0, 40).forEach(function(l) { if (l.trim()) log("  " + l.trim()); });
    } else {
      // Click list view
      log("\n[7] Clicking list view...");
      await page.locator("#list-view-button").click();
      await page.waitForTimeout(2000);
      await shot(page, "list-view-level1");

      // Dump what we see
      const txt1 = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("  List view text:");
      txt1.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

      // Look for campground-level rows (to drill into)
      const campgroundRows = await page.evaluate(function() {
        // Look for rows/cards that seem to be campground entries
        const candidates = [
          "[class*='location-row']",
          "[class*='campground-row']",
          "[class*='park-row']",
          "tr[class*='camp']",
          ".resource-location-item",
          "[class*='list-item']",
          "tbody tr",
          "mat-row",
          "[role='row']",
        ];
        for (const sel of candidates) {
          const els = document.querySelectorAll(sel);
          if (els.length > 0) {
            return {
              selector: sel,
              count: els.length,
              items: Array.from(els).slice(0, 5).map(function(el) {
                return (el as HTMLElement).innerText?.trim().slice(0, 100).replace(/\n/g, " | ");
              }),
            };
          }
        }
        // Fallback: look for "More Info" buttons which likely link to specific campground
        const moreInfoBtns = Array.from(document.querySelectorAll("button, a")).filter(function(el) {
          return (el as HTMLElement).innerText?.trim().toLowerCase().includes("more info");
        });
        return {
          selector: "more-info-buttons",
          count: moreInfoBtns.length,
          items: moreInfoBtns.slice(0, 5).map(function(el) {
            const parent = (el as HTMLElement).closest("[class*='row'], [class*='item'], tr, li");
            return (parent as HTMLElement)?.innerText?.trim().slice(0, 100).replace(/\n/g, " | ") ?? (el as HTMLElement).outerHTML.slice(0, 100);
          }),
        };
      });
      log(`\n  Campground list rows: ${JSON.stringify(campgroundRows, null, 2)}`);

      // Try to click "More Info" or the campground row to drill in
      log("\n[8] Drilling into campground...");
      const moreInfoBtn = page.locator("button, a").filter({ hasText: /more info/i }).first();
      const moreInfoCount = await moreInfoBtn.count();
      log(`  'More Info' buttons: ${moreInfoCount}`);

      if (moreInfoCount > 0) {
        await moreInfoBtn.click();
        await page.waitForTimeout(2000);
        await shot(page, "campground-detail");
        log(`  URL after More Info: ${page.url()}`);

        // Now look for campsite rows within this campground
        const campText = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
        log("  Campground detail text:");
        campText.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

        // Check for .reserve-button
        const reserveInfo = await page.evaluate(function() {
          const el = document.querySelector(".reserve-button");
          if (!el) return null;
          return {
            html: el.outerHTML.slice(0, 400),
            text: (el as HTMLElement).innerText?.trim() ?? "",
            disabled: (el as HTMLButtonElement).disabled,
            ariaDisabled: el.getAttribute("aria-disabled") ?? "",
          };
        });
        log(`  .reserve-button: ${JSON.stringify(reserveInfo)}`);

        // Also dump all visible buttons
        const btns = await page.evaluate(function() {
          return Array.from(document.querySelectorAll("button"))
            .filter(function(el) { const r = el.getBoundingClientRect(); return r.width > 0; })
            .map(function(el) { return { id: el.id, text: (el as HTMLElement).innerText?.trim().slice(0, 40), classes: el.className?.slice(0, 60) }; });
        });
        log("  All buttons:");
        btns.forEach(function(b) { log(`    id="${b.id}" "${b.text}" class="${b.classes}"`); });
      }

      // Also try clicking first list row if no More Info button
      if (moreInfoCount === 0) {
        log("  No 'More Info' button — trying to click first row...");
        const firstRow = page.locator("tbody tr, [role='row'], mat-row").first();
        if (await firstRow.count() > 0) {
          await firstRow.click();
          await page.waitForTimeout(2000);
          await shot(page, "row-click");
        }
      }
    }

    log("\n" + "=".repeat(60));
    log("DONE — check " + OUTPUT_DIR);
    log("=".repeat(60));

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
