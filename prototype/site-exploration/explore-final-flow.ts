/**
 * FINAL FLOW: deep-link → Search → list view → More Info → campsite → .reserve-button
 * This is the authoritative prototype for the booking flow.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/final-flow";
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

  // Intercept resourcelocation/resources to understand the data
  page.on("response", async (resp) => {
    const url = resp.url();
    if (url.includes("/api/resourcelocation/") || url.includes("/api/availability")) {
      try {
        const body = await resp.text();
        log(`  [API] ${url.replace(BASE_URL, "")}: ${body.slice(0, 200)}`);
      } catch (_) {}
    }
  });

  try {
    log("=".repeat(60));
    log("Final Flow — Rolley Lake Provincial Park");
    log("=".repeat(60));

    log("\n[1] Logging in...");
    await login(page);

    // 30-day future dates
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

    log(`\n[2] Deep-linking to Rolley Lake results (${fmt(future)})...`);
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(3000);
    await shot(page, "initial-load");

    // Read the park autocomplete field to confirm it shows Rolley Lake
    const parkField = await page.locator("#park-autocomplete-input").inputValue().catch(() => "UNKNOWN");
    log(`  Park autocomplete value: "${parkField}"`);

    // If not showing Rolley Lake, type it in
    if (!parkField.toLowerCase().includes("rolley")) {
      log("  Park field doesn't show Rolley Lake — setting it...");
      await page.locator("#park-autocomplete-input").clear();
      await page.locator("#park-autocomplete-input").fill("Rolley Lake");
      await page.waitForTimeout(2000);
      const opts = await page.locator("mat-option").all();
      if (opts.length > 0) {
        await opts[0]!.click();
        log("  ✅ Selected Rolley Lake from autocomplete");
      }
    }

    // Click Search to trigger campsite data loading
    log("\n[3] Clicking Search...");
    await page.locator("#actionSearch").click();
    await shot(page, "after-search-click");

    // Wait for list-view-button (up to 20s)
    log("\n[4] Waiting for map/list view button...");
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ #list-view-button is visible");
    await shot(page, "map-loaded");
    log(`  URL: ${page.url()}`);

    // Click list view
    log("\n[5] Clicking list view button...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(2000);
    await shot(page, "list-view");

    // Document what's in the list
    log("  List view buttons:");
    const listBtns = await page.evaluate(function() {
      return Array.from(document.querySelectorAll("button, a[href], [role='button']"))
        .filter(function(el) {
          const r = el.getBoundingClientRect();
          const t = (el as HTMLElement).innerText?.trim() ?? "";
          return r.width > 0 && t.length > 0 && t.length < 200;
        })
        .map(function(el) {
          return {
            tag: el.tagName.toLowerCase(),
            id: el.id,
            text: (el as HTMLElement).innerText?.trim().replace(/\n/g, " | ").slice(0, 60),
            classes: el.className?.toString().slice(0, 80),
          };
        });
    });
    listBtns.forEach(function(b) { log(`    [${b.tag}] id="${b.id}" "${b.text}"`); });

    // Find "More Info" for Rolley Lake
    log("\n[6] Looking for campground entry (More Info / Rolley Lake link)...");
    const moreInfoBtn = page.locator("button, a").filter({ hasText: /more info/i }).first();
    const moreInfoCount = await moreInfoBtn.count();
    log(`  'More Info' button count: ${moreInfoCount}`);

    // Also check for mapLink-button pattern (region selector level)
    const mapLinkBtns = await page.locator("[id^='mapLink-button']").all();
    log(`  mapLink buttons: ${mapLinkBtns.length}`);
    for (const btn of mapLinkBtns) {
      const text = await btn.innerText().catch(() => "");
      const id = await btn.getAttribute("id").catch(() => "");
      log(`    ${id}: "${text.trim().replace(/\n/g, " | ")}"`);
    }

    if (moreInfoCount > 0) {
      // Great — we're at the campground level
      log("\n[7a] Clicking 'More Info' for our campground...");
      await moreInfoBtn.click();
    } else if (mapLinkBtns.length > 0) {
      // We're at the region level — need to click through to find Rolley Lake
      // Rolley Lake is near Vancouver, so "Coastal Mainland"
      log("\n[7b] At region level — clicking Coastal Mainland...");
      const coastalBtn = page.locator("[id^='mapLink-button']").filter({ hasText: /coastal/i }).first();
      if (await coastalBtn.count() > 0) {
        await coastalBtn.click();
      } else {
        // Click each region button and check if Rolley Lake appears
        for (const btn of mapLinkBtns) {
          const text = await btn.innerText().catch(() => "");
          log(`  Clicking region: "${text.trim().replace(/\n/g, " ")}"`);
          await btn.click();
          await page.waitForTimeout(2000);
          // Check for Rolley Lake
          const hasRolley = await page.evaluate(function() {
            return document.body.innerText.includes("Rolley Lake");
          });
          if (hasRolley) {
            log("  ✅ Found Rolley Lake in this region!");
            break;
          }
          // Go back if not found
          await page.goBack();
          await page.waitForTimeout(1000);
        }
        // Now click More Info for Rolley Lake
        const moreInfoAfterRegion = page.locator("button, a").filter({ hasText: /more info/i }).first();
        if (await moreInfoAfterRegion.count() > 0) {
          log("  Clicking More Info after region drill-in...");
          await moreInfoAfterRegion.click();
        }
      }
    }

    await page.waitForTimeout(3000);
    await shot(page, "after-more-info");
    log(`  URL: ${page.url()}`);

    // Document the next level
    const level2Text = await page.evaluate(function() { return document.body.innerText.slice(0, 4000); });
    log("\n  Level-2 text (after More Info):");
    level2Text.split("\n").slice(0, 60).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

    // Look for campsite-level list
    log("\n[8] Looking for individual campsite rows...");
    const campsiteInfo = await page.evaluate(function() {
      // Try different selectors for campsite rows
      const sels = [
        "tr", "mat-row", "[role='row']",
        "[class*='site-row']", "[class*='campsite']",
        "[class*='resource-row']", "[class*='list-item']",
      ];
      for (const sel of sels) {
        const els = Array.from(document.querySelectorAll(sel))
          .filter(function(el) {
            const r = el.getBoundingClientRect();
            const t = (el as HTMLElement).innerText?.trim() ?? "";
            return r.width > 0 && t.length > 0 && /\d/.test(t);
          });
        if (els.length > 0) {
          return {
            sel,
            count: els.length,
            examples: els.slice(0, 5).map(function(el) {
              return {
                text: (el as HTMLElement).innerText?.trim().replace(/\n/g, " | ").slice(0, 80),
                id: el.id,
                classes: el.className?.toString().slice(0, 60),
              };
            }),
          };
        }
      }
      // Check for .reserve-button directly
      const reserveBtn = document.querySelector(".reserve-button");
      return {
        sel: "none",
        count: 0,
        reserveBtn: reserveBtn ? reserveBtn.outerHTML.slice(0, 300) : null,
        allButtonTexts: Array.from(document.querySelectorAll("button"))
          .filter(function(el) { return el.getBoundingClientRect().width > 0; })
          .map(function(el) { return (el as HTMLButtonElement).innerText?.trim(); })
          .filter(Boolean),
      };
    });
    log(`  Campsite rows: ${JSON.stringify(campsiteInfo, null, 2)}`);

    // If we found campsite rows, click the first one
    if (campsiteInfo.count > 0) {
      log(`\n[9] Clicking first campsite row (${campsiteInfo.examples[0]!.text})...`);
      const row = page.locator(campsiteInfo.sel)
        .filter({ hasText: campsiteInfo.examples[0]!.text?.split(" | ")[0] ?? "" })
        .first();
      if (await row.count() > 0) {
        await row.click();
        await page.waitForTimeout(2000);
        await shot(page, "campsite-selected");
      }
    }

    // FINAL: look for .reserve-button
    log("\n[10] Final .reserve-button hunt...");
    await page.waitForTimeout(1000);

    const reserveCount = await page.locator(".reserve-button").count();
    log(`  .reserve-button count: ${reserveCount}`);

    if (reserveCount > 0) {
      const info = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          text: (el as HTMLElement).innerText?.trim() ?? "",
          disabled: (el as HTMLButtonElement).disabled ?? false,
          ariaDisabled: el.getAttribute("aria-disabled") ?? "",
          ariaLabel: el.getAttribute("aria-label") ?? "",
          classes: el.className ?? "",
          id: el.id ?? "",
          visible: rect.width > 0 && rect.height > 0,
          outerHTML: el.outerHTML.slice(0, 600),
        };
      });
      log("\n  ===== .reserve-button FOUND =====");
      log(`  tag:           ${info.tag}`);
      log(`  text:          "${info.text}"`);
      log(`  disabled:      ${info.disabled}`);
      log(`  aria-disabled: "${info.ariaDisabled}"`);
      log(`  aria-label:    "${info.ariaLabel}"`);
      log(`  id:            "${info.id}"`);
      log(`  visible:       ${info.visible}`);
      log(`  classes:       ${info.classes}`);
      log(`\n  Full HTML:\n  ${info.outerHTML}`);
      await shot(page, "reserve-button-found");

      // Try clicking it
      log("\n  Clicking .reserve-button...");
      await page.locator(".reserve-button").first().click({ force: true });
      await page.waitForTimeout(2000);
      await shot(page, "after-reserve-click");
      log(`  URL after click: ${page.url()}`);
    } else {
      // Dump ALL text on page to understand where we are
      const allText = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("\n  .reserve-button NOT found. Full page text:");
      allText.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

      // Also dump all buttons
      const allBtns = await page.evaluate(function() {
        return Array.from(document.querySelectorAll("button"))
          .filter(function(el) { return el.getBoundingClientRect().width > 0; })
          .map(function(el) {
            return {
              id: el.id,
              text: (el as HTMLElement).innerText?.trim().slice(0, 50),
              classes: el.className?.slice(0, 80),
              disabled: (el as HTMLButtonElement).disabled,
            };
          });
      });
      log("\n  All visible buttons:");
      allBtns.forEach(function(b) {
        log(`    [${b.disabled ? "DISABLED" : "enabled"}] id="${b.id}" "${b.text}" class="${b.classes?.slice(0, 50)}"`);
      });
    }

    log("\n" + "=".repeat(60));
    log("DONE — screenshots in " + OUTPUT_DIR);
    log("=".repeat(60));

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
