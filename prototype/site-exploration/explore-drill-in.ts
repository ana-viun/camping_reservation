/**
 * Drill-In Explorer
 * Uses confirmed approach: deep-link → click Search → list view → drill into Rolley Lake → campsite rows + .reserve-button
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/drill-in";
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

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Drill-In Explorer — Rolley Lake Provincial Park");
    log("=".repeat(60));

    log("\n[1] Logging in...");
    await login(page);

    // Use 30-day future dates
    const today  = new Date();
    const future = new Date(today.getTime() + 30 * 86_400_000);
    const future1= new Date(today.getTime() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(future)}&endDate=${fmt(future1)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    log(`\n[2] Deep-linking to Rolley Lake results...`);
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
    await shot(page, "initial-load");

    // Click Search to trigger campsite data load
    log("\n[3] Clicking Search to trigger campsite load...");
    await page.locator("#actionSearch").click();

    // Wait for #list-view-button (up to 20s)
    log("\n[4] Waiting for #list-view-button...");
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ #list-view-button is visible!");
    await shot(page, "map-loaded");

    // Click list view
    log("\n[5] Clicking list view...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(2000);
    await shot(page, "list-view-campgrounds");

    // Dump level-1 list content
    const level1Text = await page.evaluate(function() { return document.body.innerText.slice(0, 4000); });
    log("  Level-1 list content:");
    level1Text.split("\n").forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

    // Find and click "More Info" button for Rolley Lake
    log("\n[6] Looking for 'More Info' / drill-in button...");
    const moreInfoBtn = page.locator("button, a").filter({ hasText: /more info/i }).first();
    const moreInfoCount = await moreInfoBtn.count();
    log(`  'More Info' buttons found: ${moreInfoCount}`);

    // Alternatively look for the campground name as a link/button
    const campNameLink = page.locator("button, a, [role='button']").filter({ hasText: /rolley lake/i }).first();
    const campNameCount = await campNameLink.count();
    log(`  'Rolley Lake' links/buttons: ${campNameCount}`);

    // Also check for any clickable rows
    const rowInfo = await page.evaluate(function() {
      const selectors = ["tbody tr", "mat-row", "[role='row']", "[class*='row']", "[class*='item']", "[class*='card']"];
      const results: Array<{ sel: string; count: number; items: string[] }> = [];
      for (const sel of selectors) {
        const els = document.querySelectorAll(sel);
        if (els.length > 0) {
          results.push({
            sel,
            count: els.length,
            items: Array.from(els).slice(0, 3).map(function(el) {
              return (el as HTMLElement).innerText?.trim().slice(0, 80).replace(/\n/g, " | ") ?? "";
            }),
          });
        }
      }
      return results;
    });
    log(`  Row selectors found: ${JSON.stringify(rowInfo, null, 2)}`);

    // Click whatever looks like a campground entry
    let drilled = false;
    if (moreInfoCount > 0) {
      log("  Clicking 'More Info'...");
      await moreInfoBtn.click();
      drilled = true;
    } else if (campNameCount > 0) {
      log("  Clicking 'Rolley Lake' link...");
      await campNameLink.click();
      drilled = true;
    } else if (rowInfo.length > 0) {
      log("  Clicking first row...");
      await page.locator(rowInfo[0]!.sel).first().click();
      drilled = true;
    }

    if (drilled) {
      await page.waitForTimeout(2000);
      await shot(page, "drilled-in");
      log(`  URL after drill-in: ${page.url()}`);

      // Dump what we see now
      const level2Text = await page.evaluate(function() { return document.body.innerText.slice(0, 5000); });
      log("\n  Level-2 content (after drilling in):");
      level2Text.split("\n").forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

      // Look for campsite rows with site numbers
      const campsiteRows = await page.evaluate(function() {
        // Try to find rows that contain numbers (site numbers)
        const allRows = Array.from(document.querySelectorAll("tr, mat-row, [role='row'], [class*='row'], [class*='site']"))
          .filter(function(el) {
            const rect = el.getBoundingClientRect();
            const text = (el as HTMLElement).innerText?.trim() ?? "";
            return rect.width > 0 && text.length > 0 && /\d/.test(text);
          });
        return allRows.slice(0, 10).map(function(el) {
          return {
            tag: el.tagName.toLowerCase(),
            classes: el.className?.toString().slice(0, 60) ?? "",
            text: (el as HTMLElement).innerText?.trim().slice(0, 100).replace(/\n/g, " | "),
          };
        });
      });
      log(`\n  Campsite rows: ${JSON.stringify(campsiteRows, null, 2)}`);

      // Check for .reserve-button
      log("\n[7] Looking for .reserve-button...");
      const reserveCount = await page.locator(".reserve-button").count();
      log(`  .reserve-button count: ${reserveCount}`);

      if (reserveCount > 0) {
        const reserveInfo = await page.locator(".reserve-button").first().evaluate(function(el) {
          const rect = el.getBoundingClientRect();
          return {
            tag: el.tagName.toLowerCase(),
            text: (el as HTMLElement).innerText?.trim() ?? "",
            disabled: (el as HTMLButtonElement).disabled ?? false,
            ariaDisabled: el.getAttribute("aria-disabled") ?? "",
            ariaLabel: el.getAttribute("aria-label") ?? "",
            classes: el.className ?? "",
            id: el.id ?? "",
            visible: rect.width > 0,
            html: el.outerHTML.slice(0, 500),
          };
        });
        log("\n  ✅ .reserve-button FOUND:");
        log(`     ${JSON.stringify(reserveInfo, null, 2)}`);
        await shot(page, "reserve-button");
      } else {
        log("  .reserve-button not found yet — maybe need to click a specific campsite first");
        // Dump all buttons
        const allBtns = await page.evaluate(function() {
          return Array.from(document.querySelectorAll("button"))
            .filter(function(el) { const r = el.getBoundingClientRect(); return r.width > 0; })
            .map(function(el) { return { id: el.id, text: (el as HTMLElement).innerText?.trim().slice(0, 50), classes: el.className?.slice(0, 60) }; });
        });
        log("  All visible buttons:");
        allBtns.forEach(function(b) { log(`    id="${b.id}" "${b.text}" class="${b.classes}"`); });

        // Try clicking first campsite row if any
        if (campsiteRows.length > 0) {
          log(`\n  Clicking first campsite row (${campsiteRows[0]!.text})...`);
          const firstCampsite = page.locator(campsiteRows[0]!.tag + (campsiteRows[0]!.classes ? `[class*="${campsiteRows[0]!.classes.split(" ")[0]}"]` : "")).first();
          if (await firstCampsite.count() > 0) {
            await firstCampsite.click();
            await page.waitForTimeout(2000);
            await shot(page, "campsite-selected");

            const reserveCount2 = await page.locator(".reserve-button").count();
            log(`  .reserve-button after campsite click: ${reserveCount2}`);
            if (reserveCount2 > 0) {
              const info = await page.locator(".reserve-button").first().evaluate(function(el) {
                return {
                  text: (el as HTMLElement).innerText?.trim() ?? "",
                  disabled: (el as HTMLButtonElement).disabled ?? false,
                  ariaDisabled: el.getAttribute("aria-disabled") ?? "",
                  html: el.outerHTML.slice(0, 500),
                };
              });
              log(`  ✅ .reserve-button: ${JSON.stringify(info, null, 2)}`);
            }
          }
        }
      }
    } else {
      log("  ❌ Could not find any drill-in target");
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
