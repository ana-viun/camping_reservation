/**
 * Trigger Search — navigate to results page, then click the Search button
 * to trigger campsite data loading. Also intercepts and logs API response bodies.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/trigger-search";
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

async function waitForMarkers(page: Page, maxSeconds: number): Promise<boolean> {
  for (let i = 0; i < maxSeconds; i++) {
    const state = await page.evaluate(function() {
      const markers = document.querySelectorAll(".leaflet-marker-icon, .leaflet-interactive, path.leaflet-interactive").length;
      const tiles = document.querySelectorAll(".leaflet-tile-pane img, .leaflet-tile-pane canvas").length;
      const listViewBtn = !!document.querySelector("#list-view-button");
      const spinner = document.querySelector(".floating-spinner");
      const spinnerVisible = spinner
        ? window.getComputedStyle(spinner).display !== "none" && spinner.querySelector("mat-spinner") !== null
        : false;
      return { markers, tiles, listViewBtn, spinnerVisible };
    });
    if (i % 3 === 0) {
      log(`  [${i}s] markers=${state.markers} tiles=${state.tiles} listViewBtn=${state.listViewBtn} spinner=${state.spinnerVisible}`);
    }
    if (state.listViewBtn || state.markers > 5) return true;
    await page.waitForTimeout(1000);
  }
  return false;
}

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  // Intercept and save key API response bodies
  const apiResponses: Record<string, string> = {};

  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page = await browser.newPage();

  page.on("response", async (resp) => {
    const url = resp.url();
    const interesting = [
      "/api/maps/",
      "/api/availability",
      "/api/resource",
      "/api/campsite",
      "/api/slot",
      "/api/unit",
      "mapdata",
      "golive",
    ];
    if (interesting.some(function(k) { return url.includes(k); })) {
      try {
        const body = await resp.text();
        apiResponses[url] = body.slice(0, 2000);
      } catch (_) {}
    }
  });

  try {
    log("=".repeat(60));
    log("Trigger Search");
    log("=".repeat(60));

    log("\n[1] Logging in...");
    await login(page);

    // 30-day future dates to ensure availability
    const today   = new Date();
    const future  = new Date(today.getTime() + 30 * 86_400_000);
    const future1 = new Date(today.getTime() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(future)}&endDate=${fmt(future1)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    log(`\n[2] Navigating to deep-link URL...`);
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
    await shot(page, "initial-load");

    // Wait 5s for SPA init, then click Search button
    log("\n[3] Clicking Search button to trigger campsite load...");
    const searchBtn = page.locator("#actionSearch");
    await searchBtn.waitFor({ state: "visible", timeout: 10_000 });
    log("  Search button found, clicking...");
    await searchBtn.click();

    log("\n[4] Waiting for map markers to appear (up to 30s)...");
    const found = await waitForMarkers(page, 30);
    await shot(page, "after-search-click");

    if (!found) {
      log("\n  ❌ No markers appeared. Checking page state...");
    } else {
      log("\n  ✅ Map content appeared!");
    }

    // Check list view button
    const hasListBtn = await page.locator("#list-view-button").isVisible().catch(() => false);
    log(`  #list-view-button visible: ${hasListBtn}`);

    // Dump buttons
    const buttons = await page.evaluate(function() {
      return Array.from(document.querySelectorAll("button, [role='button']"))
        .filter(function(el) { const r = el.getBoundingClientRect(); return r.width > 0 && (el as HTMLElement).innerText?.trim(); })
        .map(function(el) { return { id: el.id, text: (el as HTMLElement).innerText?.trim().slice(0, 40), classes: el.className?.toString().slice(0, 60) }; });
    });
    log("\n  Visible buttons:");
    buttons.forEach(function(b) { log(`    id="${b.id}" "${b.text}" class="${b.classes.slice(0, 50)}"`); });

    // Dump intercepted API responses
    log("\n[5] Intercepted API responses:");
    for (const [u, body] of Object.entries(apiResponses)) {
      log(`\n  URL: ${u}`);
      log(`  Body: ${body.slice(0, 300)}`);
    }

    // If list-view button appears, click it and find campsite rows
    if (hasListBtn) {
      log("\n[6] Clicking list-view button...");
      await page.locator("#list-view-button").click();
      await page.waitForTimeout(2000);
      await shot(page, "list-view");

      const listText = await page.evaluate(function() {
        return (document.body.innerText ?? "").slice(0, 3000);
      });
      log("  List view text (first 80 lines):");
      listText.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("    " + l.trim()); });

      // Find .reserve-button
      const reserveInfo = await page.evaluate(function() {
        const el = document.querySelector(".reserve-button");
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          text: (el as HTMLElement).innerText?.trim() ?? "",
          disabled: (el as HTMLButtonElement).disabled ?? false,
          ariaDisabled: el.getAttribute("aria-disabled") ?? "",
          classes: el.className ?? "",
          id: el.id ?? "",
          visible: rect.width > 0,
          html: el.outerHTML.slice(0, 500),
        };
      });
      if (reserveInfo) {
        log("\n  ✅ .reserve-button found!");
        log(`     ${JSON.stringify(reserveInfo, null, 2)}`);
      }
    } else {
      // Try a completely different approach: use the search form
      log("\n[6] List view not found. Trying search form approach...");
      await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
      await page.locator("#reservations").click();
      await page.waitForLoadState("networkidle");
      await shot(page, "homepage");

      // Fill in park
      await page.locator("#park-autocomplete-input").fill("Porpoise Bay");
      await page.waitForTimeout(2000);
      const option = page.locator("mat-option").filter({ hasText: /porpoise bay/i }).first();
      if (await option.isVisible().catch(() => false)) {
        await option.click();
        log("  ✅ Selected park: Porpoise Bay");
      }

      // Click search (dates might be pre-set)
      await page.locator("#actionSearch").click();
      await page.waitForTimeout(3000);
      await shot(page, "search-results");

      const found2 = await waitForMarkers(page, 20);
      log(`  Markers found via search form: ${found2}`);
      log(`  URL after search: ${page.url()}`);
    }

    log("\n" + "=".repeat(60));
    log("DONE");
    log("=".repeat(60));

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
