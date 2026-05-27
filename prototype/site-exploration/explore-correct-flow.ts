/**
 * Correct Flow (per user guidance):
 * After navigating to results, select park from [All Parks] dropdown → click SEARCH
 * Then list view → mapLink → Details → .reserve-button
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/correct-flow";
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
  log(`  ✅ Logged in`);
}

async function dumpInteractiveElements(page: Page, label: string) {
  const els = await page.evaluate(function() {
    return Array.from(document.querySelectorAll("button, a[href], select, mat-select, input, [role='listbox'], [role='combobox'], [role='option']"))
      .filter(function(el) {
        const r = el.getBoundingClientRect();
        const t = (el as HTMLElement).innerText?.trim() ?? "";
        return r.width > 0 && (t.length > 0 || el.tagName === "INPUT");
      })
      .map(function(el) {
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          role: el.getAttribute("role") ?? "",
          text: (el as HTMLElement).innerText?.trim().replace(/\n/g, " | ").slice(0, 60),
          value: (el as HTMLInputElement).value ?? "",
          classes: el.className?.toString().slice(0, 60),
        };
      });
  });
  log(`\n  Interactive elements at "${label}":`);
  els.forEach(function(e) {
    log(`    [${e.tag}${e.role ? "/" + e.role : ""}] id="${e.id}" text="${e.text}" value="${e.value}"`);
  });
  return els;
}

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Correct Flow — All Parks dropdown → Search → Details");
    log("=".repeat(60));

    log("\n[1] Login...");
    await login(page);

    // Deep-link with today's dates (user said current dates work)
    const today  = new Date();
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(today)}&endDate=${fmt(tomorrow)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;

    log(`\n[2] Navigating to results page...`);
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
    await shot(page, "initial-load");
    log(`  URL: ${page.url()}`);

    // Dump everything interactive so we can see the [All Parks] dropdown
    await dumpInteractiveElements(page, "initial results page");

    // Step: Find and interact with [All Parks] dropdown
    log("\n[3] Looking for [All Parks] dropdown...");

    // Check what the park autocomplete currently shows
    const parkVal = await page.locator("#park-autocomplete-input").inputValue().catch(() => "NOTFOUND");
    log(`  #park-autocomplete-input value: "${parkVal}"`);

    // Take screenshot to see the page state
    await shot(page, "before-park-select");

    // Look for "All Parks" dropdown — could be:
    // - #park-autocomplete-input (text field showing "All Parks")
    // - mat-select with "All Parks" option
    // - a custom dropdown/button with text "All Parks"
    const allParksInfo = await page.evaluate(function() {
      const results: Array<{ tag: string; id: string; text: string; html: string }> = [];
      document.querySelectorAll("*").forEach(function(el) {
        const t = (el as HTMLElement).innerText?.trim() ?? "";
        if (t === "All Parks" && el.getBoundingClientRect().width > 0 && el.children.length < 5) {
          results.push({
            tag: el.tagName.toLowerCase(),
            id: el.id,
            text: t,
            html: el.outerHTML.slice(0, 300),
          });
        }
      });
      return results;
    });
    log(`  Elements showing "All Parks": ${JSON.stringify(allParksInfo, null, 2)}`);

    // Select "Rolley Lake" in the park autocomplete (the [All Parks] dropdown)
    log("\n[4] Selecting 'Rolley Lake' from park dropdown...");

    // Try the #park-autocomplete-input first
    const parkInput = page.locator("#park-autocomplete-input");
    if (await parkInput.isVisible().catch(() => false)) {
      log("  Clearing and filling #park-autocomplete-input...");
      await parkInput.clear();
      await parkInput.fill("Rolley Lake");
      await page.waitForTimeout(2000);
      await shot(page, "autocomplete-open");

      // Check what options appeared
      const opts = await page.locator("mat-option").all();
      log(`  mat-option count: ${opts.length}`);
      for (let i = 0; i < Math.min(opts.length, 5); i++) {
        const t = await opts[i]!.innerText().catch(() => "");
        log(`    [${i}] "${t.trim()}"`);
      }

      if (opts.length > 0) {
        await opts[0]!.click();
        log("  ✅ Selected Rolley Lake from autocomplete");
        await page.waitForTimeout(500);
      }
    }

    // Step: Click SEARCH
    log("\n[5] Clicking SEARCH button...");
    const searchBtn = page.locator("#actionSearch");
    await searchBtn.waitFor({ state: "visible", timeout: 5_000 });
    await shot(page, "before-search");
    log(`  Park field value before search: "${await parkInput.inputValue().catch(() => 'n/a')}"`);
    await searchBtn.click();
    await shot(page, "after-search-click");
    log(`  URL after Search click: ${page.url()}`);

    // Wait for #list-view-button to appear
    log("\n[6] Waiting for #list-view-button...");
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ #list-view-button appeared");
    await shot(page, "map-loaded");
    log(`  URL: ${page.url()}`);

    // Click list view
    log("\n[7] Clicking list view...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(2000);
    await shot(page, "list-view");

    // Dump what we see at this level
    await dumpInteractiveElements(page, "list view level 1");
    const listText1 = await page.evaluate(function() { return document.body.innerText.slice(0, 2000); });
    log("\n  Page text:");
    listText1.split("\n").slice(0, 50).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

    // Check if there's an "All Parks" dropdown HERE (inside the list view)
    // that also needs to be set to Rolley Lake
    const allParksInList = await page.evaluate(function() {
      const el = Array.from(document.querySelectorAll("*")).find(function(e) {
        return (e as HTMLElement).innerText?.trim() === "All Parks" && e.getBoundingClientRect().width > 0;
      });
      return el ? { tag: el.tagName.toLowerCase(), id: el.id, html: el.outerHTML.slice(0, 300), classes: el.className?.toString().slice(0, 80) } : null;
    });
    log(`\n  "All Parks" element in list view: ${JSON.stringify(allParksInList)}`);

    if (allParksInList) {
      log(`\n[8] Selecting Rolley Lake from the "All Parks" element inside list view...`);

      // Click the "All Parks" element to open it
      await page.evaluate(function() {
        const el = Array.from(document.querySelectorAll("*")).find(function(e) {
          return (e as HTMLElement).innerText?.trim() === "All Parks" && e.getBoundingClientRect().width > 0;
        }) as HTMLElement | undefined;
        el?.click();
      });
      await page.waitForTimeout(1000);
      await shot(page, "all-parks-dropdown-open");

      // Look for "Rolley Lake" option
      const rolleyOption = page.locator("mat-option, option, [role='option'], li").filter({ hasText: /rolley lake/i }).first();
      const rolleyCount = await rolleyOption.count();
      log(`  Rolley Lake options: ${rolleyCount}`);

      if (rolleyCount > 0) {
        await rolleyOption.click();
        log("  ✅ Clicked Rolley Lake option");
        await page.waitForTimeout(1000);
        await shot(page, "rolley-selected");
      } else {
        // Try filling in a text field if it's an autocomplete
        const inputsVisible = await page.locator("input:visible").all();
        for (const inp of inputsVisible) {
          const val = await inp.inputValue().catch(() => "");
          if (val.toLowerCase().includes("all parks") || val.toLowerCase().includes("park")) {
            await inp.fill("Rolley Lake");
            await page.waitForTimeout(1500);
            const newOpts = await page.locator("mat-option, [role='option']").filter({ hasText: /rolley/i }).all();
            if (newOpts.length > 0) {
              await newOpts[0]!.click();
              log("  ✅ Selected Rolley Lake via input");
              break;
            }
          }
        }
      }

      // After selecting park in list view, click Search again
      log("\n[9] Clicking SEARCH again after selecting park in list view...");
      await page.locator("#actionSearch").click();
      await page.waitForTimeout(3000);
      await shot(page, "after-second-search");
      log(`  URL: ${page.url()}`);

      // Dump page state
      const listText2 = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("\n  Page text after second search:");
      listText2.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });
    }

    // Continue: click mapLink-button-0 to drill into campground
    log("\n[10] Clicking #mapLink-button-0...");
    const mapLink = page.locator("#mapLink-button-0");
    if (await mapLink.isVisible().catch(() => false)) {
      const mapLinkText = await mapLink.innerText().catch(() => "");
      log(`  mapLink-button-0 text: "${mapLinkText.trim().replace(/\n/g, " | ")}"`);
      await mapLink.click();
      await page.waitForTimeout(2000);
      await shot(page, "after-maplink");
      log(`  URL: ${page.url()}`);

      // Check for All Parks dropdown at this level too
      const allParksL2 = await page.evaluate(function() {
        const el = Array.from(document.querySelectorAll("*")).find(function(e) {
          return (e as HTMLElement).innerText?.trim() === "All Parks" && e.getBoundingClientRect().width > 0;
        });
        return el ? { tag: el.tagName.toLowerCase(), id: el.id, html: el.outerHTML.slice(0, 200) } : null;
      });
      log(`  "All Parks" at level 2: ${JSON.stringify(allParksL2)}`);

      // Dump page text
      const level2Text = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("\n  Level-2 text:");
      level2Text.split("\n").slice(0, 60).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });
    }

    // Check for campsite rows and .reserve-button
    log("\n[11] Final check for campsite rows and .reserve-button...");
    const viewMoreBtn = page.locator("#loadMoreButton");
    if (await viewMoreBtn.isVisible().catch(() => false)) {
      log("  Clicking View more...");
      await viewMoreBtn.click();
      await page.waitForTimeout(1500);
    }

    // Find Details spans
    const detailSpans = await page.evaluate(function() {
      const results: Array<{ idx: number; rect: { x: number; y: number } }> = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node; let idx = 0;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim() === "Details") {
          const parent = node.parentElement as HTMLElement | null;
          if (parent) {
            const r = parent.getBoundingClientRect();
            if (r.width > 0) results.push({ idx: idx++, rect: { x: r.x + r.width / 2, y: r.y + r.height / 2 } });
          }
        }
      }
      return results;
    });
    log(`  Details spans found: ${detailSpans.length}`);

    if (detailSpans.length > 0) {
      log(`  Clicking first Details span at (${detailSpans[0]!.rect.x}, ${detailSpans[0]!.rect.y})...`);
      await page.evaluate(function(pt: { x: number; y: number }) {
        const el = document.elementFromPoint(pt.x, pt.y) as HTMLElement | null;
        el?.click();
      }, detailSpans[0]!.rect);
      await page.waitForTimeout(2000);
      await shot(page, "after-details-click");

      const reserveCount = await page.locator(".reserve-button").count();
      log(`  .reserve-button count: ${reserveCount}`);
      if (reserveCount > 0) {
        const info = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
          return {
            text: (el as HTMLElement).innerText?.trim(),
            disabled: (el as HTMLButtonElement).disabled,
            id: el.id,
            html: el.outerHTML.slice(0, 400),
          };
        });
        log("  ✅ .reserve-button: " + JSON.stringify(info, null, 2));
        await shot(page, "reserve-button");
      }
    } else {
      log("  No Details spans found. Dumping all page text:");
      const txt = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      txt.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });
      await shot(page, "no-details-found");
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
