/**
 * Full network logger — captures every XHR/fetch and waits for campsite markers to appear.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/network";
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

  const allRequests: { method: string; url: string }[] = [];
  const allResponses: { status: number; url: string; ct: string }[] = [];

  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const page = await browser.newPage();

  // Capture ALL requests after results page loads
  let captureActive = false;
  page.on("request", (req) => {
    if (captureActive) {
      const url = req.url();
      if (!url.includes("google") && !url.includes("analytics") && !url.includes(".png") && !url.includes(".css") && !url.includes(".js")) {
        allRequests.push({ method: req.method(), url });
      }
    }
  });
  page.on("response", async (resp) => {
    if (captureActive) {
      const url = resp.url();
      if (!url.includes("google") && !url.includes("analytics") && !url.includes(".png") && !url.includes(".css") && !url.includes(".js")) {
        allResponses.push({ status: resp.status(), url, ct: resp.headers()["content-type"] ?? "" });
      }
    }
  });

  try {
    log("=".repeat(60));
    log("Network Logger");
    log("=".repeat(60));

    log("\n[1] Logging in...");
    await login(page);

    // Use future dates (30 days)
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

    log(`\n[2] Navigating (${fmt(future)} → ${fmt(future1)})...`);
    captureActive = true;
    await page.goto(url, { waitUntil: "networkidle" });
    await shot(page, "initial-load");

    // Wait for spinner to go away OR for markers to appear (up to 30s)
    log("\n[3] Waiting for campsite markers to load...");
    let markersFound = false;
    for (let i = 0; i < 30; i++) {
      const state = await page.evaluate(function() {
        const spinner = document.querySelector(".floating-spinner");
        const spinnerVisible = spinner ? window.getComputedStyle(spinner).display !== "none" : false;
        const markers = document.querySelectorAll(".leaflet-marker-icon, .leaflet-interactive, path.leaflet-interactive").length;
        const listViewBtn = !!document.querySelector("#list-view-button");
        return { spinnerVisible, markers, listViewBtn };
      });
      log(`  [${i}s] spinner=${state.spinnerVisible} markers=${state.markers} listViewBtn=${state.listViewBtn}`);
      if (state.listViewBtn || state.markers > 0) {
        log("  ✅ Map content detected!");
        markersFound = true;
        break;
      }
      await page.waitForTimeout(1000);
    }

    await shot(page, "after-wait");

    // Dump ALL API URLs that were called
    log("\n[4] All API requests made:");
    allRequests.forEach(function(r) {
      log(`  [${r.method}] ${r.url}`);
    });

    log("\n[5] All API responses:");
    allResponses.forEach(function(r) {
      log(`  [${r.status}] ${r.url}`);
    });

    // Dump map HTML
    log("\n[6] Map container HTML:");
    const mapHtml = await page.evaluate(function() {
      const map = document.querySelector("#map");
      if (!map) return "NOT FOUND";
      return map.innerHTML.slice(0, 3000);
    });
    log(mapHtml.slice(0, 2000));
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(`${OUTPUT_DIR}/map-html.html`, mapHtml);

    // Check for errors in the page
    log("\n[7] Any error/warning messages:");
    const msgs = await page.evaluate(function() {
      return Array.from(document.querySelectorAll("[class*='error'], [class*='warning'], [class*='alert'], [role='alert'], .mat-mdc-snack-bar-container"))
        .map(function(el) { return (el as HTMLElement).innerText?.trim(); })
        .filter(Boolean);
    });
    msgs.forEach(function(m) { log(`  "${m}"`); });

    // Scroll to map and trigger any lazy renders
    log("\n[8] Scrolling to map and checking state...");
    await page.evaluate(function() {
      const map = document.querySelector("#map") || document.querySelector("#MapView");
      if (map) map.scrollIntoView({ block: "center" });
    });
    await page.waitForTimeout(3000);

    const finalState = await page.evaluate(function() {
      return {
        listViewBtn: !!document.querySelector("#list-view-button"),
        markers: document.querySelectorAll(".leaflet-marker-icon, .leaflet-interactive").length,
        leafletPanes: Array.from(document.querySelectorAll("[class*='leaflet-pane']")).map(function(el) {
          return { class: el.className, childCount: el.children.length };
        }),
        allClasses: Array.from(new Set(
          Array.from(document.querySelectorAll("*"))
            .map(function(el) { return el.className; })
            .filter(function(c) { return typeof c === "string" && c.includes("list"); })
        )).slice(0, 20),
      };
    });

    log(`  listViewBtn: ${finalState.listViewBtn}`);
    log(`  markers: ${finalState.markers}`);
    log(`  leaflet panes: ${JSON.stringify(finalState.leafletPanes.slice(0, 10))}`);
    log(`  classes with 'list': ${finalState.allClasses.join(", ")}`);

    await shot(page, "final-state");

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
