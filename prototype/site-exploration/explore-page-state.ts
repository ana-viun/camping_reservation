/**
 * Page State Dumper
 * Navigates to campsite results and dumps the full inner HTML of key containers,
 * plus captures all network requests to understand what data is loading.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/page-state";
let step = 0;

function log(msg: string) {
  console.log(`[${new Date().toTimeString().split(" ")[0]}] ${msg}`);
}

async function shot(page: Page, label: string) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = `${OUTPUT_DIR}/${String(step++).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: file, fullPage: true });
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

  // Collect all network requests
  const networkLog: { url: string; status: number; contentType: string }[] = [];

  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const page = await browser.newPage();

  // Intercept responses to log API calls
  page.on("response", async (response) => {
    const url = response.url();
    const status = response.status();
    const ct = response.headers()["content-type"] ?? "";
    if (url.includes("api") || url.includes("resource") || url.includes("campsite") || url.includes("availability")) {
      networkLog.push({ url, status, contentType: ct });
    }
  });

  try {
    log("=".repeat(60));
    log("Page State Dumper");
    log("=".repeat(60));

    // 1. Login
    log("\n[1] Logging in...");
    await login(page);

    // 2. Try FUTURE dates (30 days out) to ensure availability data loads
    const today    = new Date();
    const future   = new Date(today.getTime() + 30 * 86_400_000);
    const future1  = new Date(today.getTime() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    log(`\n[2] Using dates: ${fmt(future)} → ${fmt(future1)}`);

    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(future)}&endDate=${fmt(future1)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    log(`    ${url}`);
    await page.goto(url, { waitUntil: "networkidle" });

    // Give SPA time to render
    await page.waitForTimeout(5000);
    await shot(page, "results-30days");

    // 3. Dump key element HTML
    log("\n[3] Dumping key element contents...");
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    const elements = [
      "#search-results",
      "#MapView",
      "#restrictiveMessagesMapView",
      "app-map-view",
      "app-search-results",
      "[class*='map-toolbar']",
      "[class*='view-toggle']",
      "[class*='list-view']",
    ];

    for (const sel of elements) {
      const info = await page.evaluate(function(s: string) {
        const el = document.querySelector(s);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          classes: el.className?.toString().slice(0, 100),
          visible: rect.width > 0 && rect.height > 0,
          rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
          innerText: (el as HTMLElement).innerText?.slice(0, 300).replace(/\n/g, " | "),
          innerHTML: el.innerHTML.slice(0, 1000),
        };
      }, sel);

      if (info) {
        log(`\n  ${sel}:`);
        log(`    tag=${info.tag} id="${info.id}" visible=${info.visible} rect=${JSON.stringify(info.rect)}`);
        log(`    classes: ${info.classes}`);
        log(`    text: "${info.innerText}"`);
        log(`    html (first 500): ${info.innerHTML.slice(0, 500)}`);
        // Save full HTML to file
        const fname = `${OUTPUT_DIR}/${sel.replace(/[^a-z0-9]/gi, "_")}.html`;
        fs.writeFileSync(fname, info.innerHTML);
        log(`    → saved full HTML to ${fname}`);
      } else {
        log(`\n  ${sel}: NOT FOUND`);
      }
    }

    // 4. Look for ALL buttons and their parent context
    log("\n[4] All buttons on page:");
    const buttons = await page.evaluate(function() {
      return Array.from(document.querySelectorAll("button, [role='button'], a[href]"))
        .map(function(el) {
          const rect = el.getBoundingClientRect();
          return {
            tag: el.tagName.toLowerCase(),
            text: (el as HTMLElement).innerText?.trim().slice(0, 50).replace(/\n/g, " ") ?? "",
            id: el.id,
            classes: el.className?.toString().slice(0, 60) ?? "",
            visible: rect.width > 0 && rect.height > 0,
            disabled: (el as HTMLButtonElement).disabled ?? false,
          };
        })
        .filter(function(b) { return b.visible; });
    });

    buttons.forEach(function(b) {
      log(`    [${b.tag}${b.disabled ? " DISABLED" : ""}] id="${b.id}" "${b.text}" class="${b.classes.slice(0, 40)}"`);
    });

    // 5. Network log
    log("\n[5] API calls intercepted:");
    networkLog.slice(0, 30).forEach(function(r) {
      log(`    [${r.status}] ${r.url.slice(0, 120)}`);
    });

    // 6. Try also TODAY's dates — compare DOM state
    log("\n[6] Re-navigating with TODAY's dates...");
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const url2 = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(today)}&endDate=${fmt(tomorrow)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    await page.goto(url2, { waitUntil: "networkidle" });
    await page.waitForTimeout(5000);
    await shot(page, "results-today");

    const todayInfo = await page.evaluate(function() {
      const mapView = document.querySelector("#MapView");
      const restrictive = document.querySelector("#restrictiveMessagesMapView");
      return {
        mapViewText: (mapView as HTMLElement)?.innerText?.slice(0, 500) ?? "NOT FOUND",
        restrictiveText: (restrictive as HTMLElement)?.innerText?.slice(0, 200) ?? "NOT FOUND",
        listViewButton: !!document.querySelector("#list-view-button"),
        mapIframes: Array.from(document.querySelectorAll("iframe")).map(function(f) { return f.src; }),
        mapSvg: !!document.querySelector("#map svg"),
        mapCanvas: !!document.querySelector("#map canvas"),
        leafletPaths: document.querySelectorAll(".leaflet-marker-icon, .leaflet-interactive").length,
      };
    });

    log("\n  Today's page state:");
    log(`    #list-view-button exists: ${todayInfo.listViewButton}`);
    log(`    restrictiveMessages text: "${todayInfo.restrictiveText}"`);
    log(`    leaflet markers/paths: ${todayInfo.leafletPaths}`);
    log(`    has SVG in map: ${todayInfo.mapSvg}`);
    log(`    has canvas in map: ${todayInfo.mapCanvas}`);
    log(`    iframes: ${todayInfo.mapIframes.join(", ") || "none"}`);
    log(`    MapView text: "${todayInfo.mapViewText}"`);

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
