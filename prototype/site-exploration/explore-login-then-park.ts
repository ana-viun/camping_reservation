/**
 * Correct flow per user: login → pick park immediately → set dates → Search → list → Details → Reserve
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/login-then-park";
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

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Login → pick park immediately → Search → Reserve");
    log("=".repeat(60));

    // ── Step 1: Login ──────────────────────────────────────────
    log("\n[1] Logging in...");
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
    await shot(page, "after-login");

    // ── Step 2: Document where we landed ───────────────────────
    log("\n[2] Page after login — dumping interactive elements...");
    const postLoginEls = await page.evaluate(function() {
      return Array.from(document.querySelectorAll("button, a[href], input, mat-select, [role='combobox']"))
        .filter(function(el) {
          const r = el.getBoundingClientRect();
          return r.width > 0;
        })
        .map(function(el) {
          return {
            tag: el.tagName.toLowerCase(),
            id: el.id,
            text: (el as HTMLElement).innerText?.trim().replace(/\n/g, " | ").slice(0, 60),
            value: (el as HTMLInputElement).value ?? "",
            href: (el as HTMLAnchorElement).href?.replace(window.location.origin, "") ?? "",
          };
        });
    });
    postLoginEls.forEach(function(e) {
      log(`  [${e.tag}] id="${e.id}" text="${e.text}" href="${e.href.slice(0, 50)}" value="${e.value}"`);
    });

    // ── Step 3: Navigate to where the park picker is ───────────
    // We're at /account after login. Find the park search form.
    log("\n[3] Looking for park search form...");

    // Is there already a park autocomplete on this page?
    const parkInputOnCurrentPage = await page.locator("#park-autocomplete-input").isVisible().catch(() => false);
    log(`  #park-autocomplete-input visible on current page: ${parkInputOnCurrentPage}`);

    if (!parkInputOnCurrentPage) {
      // Navigate to the reservations search page
      log("  Navigating to reservations page...");
      const reservationsLink = page.locator("#reservations, a[href*='reserv']").first();
      if (await reservationsLink.isVisible().catch(() => false)) {
        await reservationsLink.click();
        await page.waitForLoadState("networkidle");
        log(`  Navigated to: ${page.url()}`);
      } else {
        // Go directly to root
        await page.goto(BASE_URL, { waitUntil: "networkidle" });
        log(`  Navigated to root: ${page.url()}`);
      }
      await page.waitForTimeout(1000);
      await shot(page, "reservations-page");

      // Scroll down to find the search form
      await page.evaluate(function() { window.scrollTo(0, 400); });
      await page.waitForTimeout(500);
    }

    await shot(page, "search-form-visible");

    // ── Step 4: Pick "Rolley Lake" in the park field ────────────
    log("\n[4] Selecting 'Rolley Lake' in park field...");
    const parkInput = page.locator("#park-autocomplete-input");
    await parkInput.waitFor({ state: "visible", timeout: 10_000 });
    log(`  Current value: "${await parkInput.inputValue()}"`);

    await parkInput.click();
    await parkInput.clear();
    await parkInput.fill("Rolley Lake");
    await page.waitForTimeout(2000);
    await shot(page, "autocomplete-dropdown");

    const opts = await page.locator("mat-option").all();
    log(`  mat-option count: ${opts.length}`);
    for (let i = 0; i < Math.min(opts.length, 5); i++) {
      log(`    [${i}] "${(await opts[i]!.innerText()).trim()}"`);
    }
    if (opts.length > 0) {
      await opts[0]!.click();
      log("  ✅ Selected Rolley Lake");
    }
    await page.waitForTimeout(500);
    await shot(page, "park-selected");

    // ── Step 5: Set dates ─────────────────────────────────────
    // The arrival/departure fields — check current state
    log("\n[5] Date fields state...");
    const arrVal = await page.locator("#arrival-date-field").inputValue().catch(() => "N/A");
    const depVal = await page.locator("#departure-date-field").inputValue().catch(() => "N/A");
    log(`  Arrival: "${arrVal}"  Departure: "${depVal}"`);
    // Keep whatever dates are there (user said current dates work)

    // ── Step 6: Click SEARCH ────────────────────────────────────
    log("\n[6] Clicking SEARCH...");
    await page.locator("#actionSearch").click();
    await shot(page, "after-search");
    log(`  URL: ${page.url()}`);

    // ── Step 7: Wait for list-view-button ──────────────────────
    log("\n[7] Waiting for #list-view-button...");
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ Results loaded with list-view-button");
    await shot(page, "results-loaded");
    log(`  URL: ${page.url()}`);

    // ── Step 8: List view ───────────────────────────────────────
    log("\n[8] Clicking list view...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(1500);
    await shot(page, "list-view");

    // ── Step 9: Drill into campground ───────────────────────────
    log("\n[9] Clicking #mapLink-button-0...");
    await page.locator("#mapLink-button-0").click();
    await page.waitForTimeout(2000);
    await shot(page, "campsite-list");

    const pageTextL2 = await page.evaluate(function() { return document.body.innerText.slice(0, 2000); });
    log("  Campsite list text:");
    pageTextL2.split("\n").slice(0, 50).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

    // ── Step 10: Expand campsite list ──────────────────────────
    const viewMoreBtn = page.locator("#loadMoreButton");
    if (await viewMoreBtn.isVisible().catch(() => false)) {
      log("\n[10] Clicking View more...");
      await viewMoreBtn.click();
      await page.waitForTimeout(1500);
    }

    // ── Step 11: Click Details on first campsite ────────────────
    log("\n[11] Clicking first campsite Details span...");
    const firstDetailsSpan = await page.evaluate(function() {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim() === "Details") {
          const parent = node.parentElement as HTMLElement | null;
          if (parent) {
            const r = parent.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: parent.innerText?.trim() };
            }
          }
        }
      }
      return null;
    });

    log(`  First Details span: ${JSON.stringify(firstDetailsSpan)}`);
    if (firstDetailsSpan) {
      await page.evaluate(function(pt: { x: number; y: number }) {
        const el = document.elementFromPoint(pt.x, pt.y) as HTMLElement | null;
        el?.click();
      }, firstDetailsSpan);
      await page.waitForTimeout(2000);
      await shot(page, "after-details-click");
    }

    // ── Step 12: Document .reserve-button ──────────────────────
    log("\n[12] .reserve-button state...");
    const reserveCount = await page.locator(".reserve-button").count();
    log(`  count: ${reserveCount}`);

    if (reserveCount > 0) {
      const info = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          text: (el as HTMLElement).innerText?.trim(),
          disabled: (el as HTMLButtonElement).disabled,
          ariaDisabled: el.getAttribute("aria-disabled"),
          classes: el.className,
          visible: r.width > 0,
          outerHTML: el.outerHTML.slice(0, 600),
        };
      });
      log("\n  ╔══════════════════════════════╗");
      log("  ║  .reserve-button CONFIRMED   ║");
      log("  ╚══════════════════════════════╝");
      log(JSON.stringify(info, null, 2));
      await shot(page, "reserve-button");
    } else {
      const txt = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("  ❌ .reserve-button not found. Page text:");
      txt.split("\n").slice(0, 60).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });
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
