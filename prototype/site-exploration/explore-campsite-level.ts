/**
 * Campsite Level Explorer
 * Follows complete flow, then clicks mapLink-button-0 at each level to drill down to individual campsites.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/campsite-level";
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

async function dumpButtons(page: Page, label: string) {
  const btns = await page.evaluate(function() {
    return Array.from(document.querySelectorAll("button, a[href]"))
      .filter(function(el) {
        const r = el.getBoundingClientRect();
        const t = (el as HTMLElement).innerText?.trim() ?? "";
        return r.width > 0 && t.length > 0 && t.length < 150;
      })
      .map(function(el) {
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          href: (el as HTMLAnchorElement).href?.replace(window.location.origin, "") ?? "",
          text: (el as HTMLElement).innerText?.trim().replace(/\n/g, " | ").slice(0, 60),
          classes: el.className?.toString().slice(0, 60),
        };
      });
  });
  log(`\n  Buttons/links at "${label}":`);
  btns.forEach(function(b) { log(`    [${b.tag}] id="${b.id}" text="${b.text}" href="${b.href.slice(0, 80)}"`); });
  return btns;
}

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page = await browser.newPage();

  // Log ALL api/resourcelocation responses
  page.on("response", async (resp) => {
    const url = resp.url();
    if (url.includes("resourcelocation") || url.includes("availability/map") || url.includes("unit") || url.includes("slot")) {
      try {
        const body = await resp.text();
        log(`  [API ${resp.status()}] ${url.replace(BASE_URL, "")}: ${body.slice(0, 300)}`);
      } catch (_) {}
    }
  });

  try {
    log("=".repeat(60));
    log("Campsite Level Explorer");
    log("=".repeat(60));

    log("\n[1] Login...");
    await login(page);

    const today  = new Date();
    const future = new Date(today.getTime() + 30 * 86_400_000);
    const future1= new Date(today.getTime() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    // Deep-link, set park field, click Search
    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(future)}&endDate=${fmt(future1)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    log("\n[2] Navigate → set park → search...");
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);

    const parkVal = await page.locator("#park-autocomplete-input").inputValue().catch(() => "");
    if (!parkVal.toLowerCase().includes("rolley")) {
      await page.locator("#park-autocomplete-input").clear();
      await page.locator("#park-autocomplete-input").fill("Rolley Lake");
      await page.waitForTimeout(2000);
      const opts = await page.locator("mat-option").all();
      if (opts.length > 0) await opts[0]!.click();
    }

    await page.locator("#actionSearch").click();
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ Map loaded, #list-view-button visible");
    await shot(page, "map-level");
    log(`  URL: ${page.url()}`);

    // Click list view
    log("\n[3] List view...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(2000);
    await shot(page, "list-level-1");

    await dumpButtons(page, "Level 1 list");

    // Click mapLink-button-0 (the campground row button, NOT "More Info")
    log("\n[4] Clicking mapLink-button-0 (campground entry)...");
    const mapLinkBtn = page.locator("#mapLink-button-0");
    const mapLinkCount = await mapLinkBtn.count();
    log(`  #mapLink-button-0 count: ${mapLinkCount}`);

    if (mapLinkCount > 0) {
      const mapLinkText = await mapLinkBtn.innerText().catch(() => "");
      log(`  text: "${mapLinkText.trim().replace(/\n/g, " | ")}"`);
      await mapLinkBtn.click();
      await page.waitForTimeout(3000);
      await shot(page, "after-maplink-click");
      log(`  URL: ${page.url()}`);

      // What do we see now?
      const pageText = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("\n  Page text after mapLink click:");
      pageText.split("\n").slice(0, 60).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

      await dumpButtons(page, "After mapLink-button-0");

      // Check if we're now at campsite-level (with individual campsite data)
      const siteInfo = await page.evaluate(function() {
        // Look for campsite number rows in any table/list format
        const allEls = Array.from(document.querySelectorAll("*")).filter(function(el) {
          const t = (el as HTMLElement).innerText ?? "";
          const r = el.getBoundingClientRect();
          // Campsite numbers are typically 1-3 digits
          return r.width > 0 && /^\d{1,3}$/.test(t.trim()) && el.children.length === 0;
        });
        return {
          numberEls: allEls.slice(0, 10).map(function(el) {
            return {
              tag: el.tagName.toLowerCase(),
              text: (el as HTMLElement).innerText?.trim(),
              classes: el.className?.toString().slice(0, 60),
              parentText: ((el as HTMLElement).parentElement as HTMLElement)?.innerText?.trim().slice(0, 80).replace(/\n/g, " | "),
            };
          }),
          reserveButton: !!document.querySelector(".reserve-button"),
          reserveButtonHtml: document.querySelector(".reserve-button")?.outerHTML?.slice(0, 400),
          allMapLinkBtns: Array.from(document.querySelectorAll("[id^='mapLink-button']")).map(function(el) {
            return { id: el.id, text: (el as HTMLElement).innerText?.trim().replace(/\n/g, " | ").slice(0, 60) };
          }),
        };
      });

      log(`\n  Number elements (campsite numbers?): ${JSON.stringify(siteInfo.numberEls, null, 2)}`);
      log(`  .reserve-button: ${siteInfo.reserveButton}`);
      if (siteInfo.reserveButtonHtml) log(`  reserve HTML: ${siteInfo.reserveButtonHtml}`);
      log(`  mapLink buttons: ${JSON.stringify(siteInfo.allMapLinkBtns, null, 2)}`);

      // If there are more mapLink buttons, try clicking the first one again
      if (!siteInfo.reserveButton && siteInfo.allMapLinkBtns.length > 0) {
        log("\n[5] Clicking next mapLink-button-0...");
        await page.locator("#mapLink-button-0").click();
        await page.waitForTimeout(3000);
        await shot(page, "after-maplink2-click");
        log(`  URL: ${page.url()}`);

        // Dump page text
        const pt = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
        log("  Page text:");
        pt.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

        await dumpButtons(page, "After mapLink-button-0 level 2");

        // Final .reserve-button hunt
        const reserveCount = await page.locator(".reserve-button").count();
        log(`\n  .reserve-button count: ${reserveCount}`);
        if (reserveCount > 0) {
          const info = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
            return {
              tag: el.tagName,
              text: (el as HTMLElement).innerText?.trim(),
              disabled: (el as HTMLButtonElement).disabled,
              ariaDisabled: el.getAttribute("aria-disabled"),
              classes: el.className,
              html: el.outerHTML.slice(0, 500),
            };
          });
          log("  ===== .reserve-button =====");
          log(JSON.stringify(info, null, 2));
          await shot(page, "reserve-button");
        }
      }

      // Also try: switch to MAP view at the campground level and click a campsite marker
      if (!siteInfo.reserveButton) {
        log("\n[6] Trying map view at campground level...");
        const mapViewBtn = page.locator("#map-view-button, #map-view-button-button, [id*='map-view']").first();
        if (await mapViewBtn.count() > 0) {
          await mapViewBtn.click();
          await page.waitForTimeout(2000);
          await shot(page, "campground-map-view");

          // Check for markers
          const markerCount = await page.evaluate(function() {
            return document.querySelectorAll(".leaflet-marker-icon, .leaflet-interactive, path.leaflet-interactive").length;
          });
          log(`  Map markers: ${markerCount}`);

          if (markerCount > 0) {
            // Click first marker
            log("  Clicking first marker...");
            await page.locator(".leaflet-marker-icon, path.leaflet-interactive").first().click();
            await page.waitForTimeout(2000);
            await shot(page, "marker-clicked");

            const reserveAfterMarker = await page.locator(".reserve-button").count();
            log(`  .reserve-button after marker click: ${reserveAfterMarker}`);
            if (reserveAfterMarker > 0) {
              const info = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
                return {
                  text: (el as HTMLElement).innerText?.trim(),
                  disabled: (el as HTMLButtonElement).disabled,
                  ariaDisabled: el.getAttribute("aria-disabled"),
                  html: el.outerHTML.slice(0, 500),
                };
              });
              log("  ===== .reserve-button via MAP =====");
              log(JSON.stringify(info, null, 2));
              await shot(page, "reserve-button-via-map");
            }
          }
        }
      }
    } else {
      log("  #mapLink-button-0 not found at list level 1");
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
