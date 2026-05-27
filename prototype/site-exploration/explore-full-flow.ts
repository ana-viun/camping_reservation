/**
 * Full pre-staging flow using all .env variables:
 *   BC_PARKS_LOGIN, BC_PARKS_PASSWORD, CAMP_NAME, START_DATE, END_DATE
 *
 * Flow:
 *   Login → homepage → pick CAMP_NAME → set dates → Search
 *   → list view → mapLink → expand → Details → .reserve-button pre-staged
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/full-flow";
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

/** Parse "Thu, Aug 27" → { month: 7 (0-based), day: 27 } */
function parseDisplayDate(s: string): { month: number; day: number } {
  const MONTHS: Record<string, number> = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  };
  // Format: "Thu, Aug 27"  or  "Aug 27"
  const parts = s.trim().split(/[\s,]+/).filter(Boolean);
  // parts might be ["Thu", "Aug", "27"] or ["Aug", "27"]
  const monthStr = parts.find(p => MONTHS[p] !== undefined) ?? "";
  const dayStr   = parts.find(p => /^\d+$/.test(p)) ?? "1";
  return { month: MONTHS[monthStr] ?? 0, day: parseInt(dayStr, 10) };
}

/** Navigate the Angular Material calendar to the target month, then click a day cell. */
/**
 * Advance the Angular Material date-range picker to targetMonth/targetDay and click it.
 *
 * Confirmed selectors (from explore-calendar.ts spike, 2026-05-25):
 *   - Period button  : button[aria-label*='Select to change month']
 *                      aria-label = "May 2026, Select to change month"
 *   - Next-month btn : .mat-datepicker-content button.next-button
 *                      (NOT mat-calendar-next-button — that class doesn't exist on this site)
 *   - Day buttons    : <button aria-label="May 27, 2026"> inside .mat-datepicker-content
 */
async function pickCalendarDay(page: Page, targetMonth: number, targetDay: number): Promise<boolean> {
  const MONTH_NAMES = ["January","February","March","April","May","June",
                       "July","August","September","October","November","December"];
  const targetMonthName = MONTH_NAMES[targetMonth]!;

  for (let attempt = 0; attempt < 12; attempt++) {
    const result = await page.evaluate(function(target: { monthName: string; day: number }) {
      // ── Read current month from period button ─────────────────
      // aria-label = "May 2026, Select to change month"
      const periodBtn = document.querySelector(
        "button[aria-label*='Select to change month']"
      ) as HTMLElement | null;
      const headerText = periodBtn?.getAttribute("aria-label") ?? "";

      if (!headerText.includes(target.monthName)) {
        // ── Advance to next month ─────────────────────────────
        const nextBtn = (
          document.querySelector(".mat-datepicker-content button.next-button") ??
          document.querySelector(".cdk-overlay-container button.next-button")
        ) as HTMLButtonElement | null;
        if (nextBtn) { nextBtn.click(); return "navigated"; }
        return "no-next-btn: header=" + headerText;
      }

      // ── Click the target day ──────────────────────────────────
      // Day buttons have aria-label like "August 27, 2026"
      const prefix = target.monthName + " " + String(target.day) + ",";
      const allBtns = Array.from(
        document.querySelectorAll(".mat-datepicker-content button")
      );
      const dayBtn = allBtns.find(function(el) {
        return (el.getAttribute("aria-label") ?? "").indexOf(prefix) === 0;
      }) as HTMLElement | undefined;

      if (dayBtn) { dayBtn.click(); return "clicked"; }

      // Fallback: match by innerText number only (less precise)
      const fallback = allBtns.find(function(el) {
        return (el as HTMLElement).innerText?.trim() === String(target.day);
      }) as HTMLElement | undefined;
      if (fallback) { fallback.click(); return "clicked-fallback"; }

      return "day-not-found (header: " + headerText + ")";
    }, { monthName: targetMonthName, day: targetDay });

    log(`    Calendar attempt ${attempt}: ${result}`);
    if (result === "clicked" || result === "clicked-fallback") return true;
    if (result.startsWith("no-next-btn")) { log("  ⚠️  " + result); return false; }
    await page.waitForTimeout(400);
  }
  return false;
}

async function setDates(page: Page, startDate: string, endDate: string): Promise<void> {
  const start = parseDisplayDate(startDate);
  const end   = parseDisplayDate(endDate);
  log(`  Parsed: start=${JSON.stringify(start)}  end=${JSON.stringify(end)}`);

  // Click arrival date field to open the calendar
  log("  Clicking arrival date field...");
  await page.locator("#arrival-date-field").click();
  await page.waitForTimeout(800);
  // Wait for the datepicker overlay — day cells are plain <button> elements, confirmed by spike
  await page.waitForSelector(".mat-datepicker-content", { timeout: 8_000 }).catch(() => null);
  await page.screenshot({ path: `${OUTPUT_DIR}/${String(step++).padStart(2, "0")}-calendar-open.png` });

  // Pick arrival day
  log(`  Picking arrival: month=${start.month} day=${start.day}...`);
  const arrivalPicked = await pickCalendarDay(page, start.month, start.day);
  if (!arrivalPicked) {
    log("  ⚠️  Could not pick arrival day");
    return;
  }
  await page.waitForTimeout(400);

  // For a date-range picker, the calendar stays open for the end date
  // Check using the confirmed overlay selector
  const calendarStillOpen = await page.locator(".mat-datepicker-content").isVisible().catch(() => false);
  log(`  Calendar still open after arrival: ${calendarStillOpen}`);

  if (calendarStillOpen) {
    log(`  Picking departure: month=${end.month} day=${end.day}...`);
    await pickCalendarDay(page, end.month, end.day);
    await page.waitForTimeout(400);
  } else {
    // Need to open departure calendar separately
    log("  Opening departure date field...");
    await page.locator("#departure-date-field").click();
    await page.waitForTimeout(800);
    await page.waitForSelector(".mat-datepicker-content", { timeout: 8_000 }).catch(() => null);
    log(`  Picking departure: month=${end.month} day=${end.day}...`);
    await pickCalendarDay(page, end.month, end.day);
    await page.waitForTimeout(400);
  }

  // Close calendar by pressing Escape if still open
  await page.keyboard.press("Escape").catch(() => null);
  await page.waitForTimeout(300);

  // Verify what the fields now show
  const arrVal = await page.locator("#arrival-date-field").inputValue().catch(() => "?");
  const depVal = await page.locator("#departure-date-field").inputValue().catch(() => "?");
  log(`  Arrival field: "${arrVal}"  Departure field: "${depVal}"`);
}

async function main() {
  const login    = process.env["BC_PARKS_LOGIN"]!;
  const password = process.env["BC_PARKS_PASSWORD"]!;
  const campName = process.env["CAMP_NAME"] ?? "Rolley Lake";
  const startDate = process.env["START_DATE"] ?? "";
  const endDate   = process.env["END_DATE"]   ?? "";

  log("=".repeat(60));
  log(`CAMP_NAME=${campName}  START=${startDate}  END=${endDate}`);
  log("=".repeat(60));

  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page    = await browser.newPage();

  try {
    // ── 1. Login ───────────────────────────────────────────────
    log("\n[1] Login...");
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    const cookieBtn = page.locator("#login-cookie-consent");
    if (await cookieBtn.isVisible().catch(() => false)) {
      await cookieBtn.click();
      await page.waitForTimeout(800);
    }
    await page.locator('input[type="email"]').first().fill(login);
    await page.locator("#password").fill(password);
    await page.locator("#loginButton").click();
    await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15_000 });
    log(`  ✅ Logged in → ${page.url()}`);

    // ── 2. Go to homepage (search form) ───────────────────────
    log("\n[2] Navigating to homepage search form...");
    await page.locator("#reservations").click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    await shot(page, "homepage");

    // ── 3. Pick park ───────────────────────────────────────────
    log(`\n[3] Picking park: "${campName}"...`);
    const parkInput = page.locator("#park-autocomplete-input");
    await parkInput.waitFor({ state: "visible", timeout: 10_000 });
    await parkInput.click();
    await parkInput.clear();
    await parkInput.fill(campName);
    await page.waitForTimeout(2000);
    await shot(page, "park-dropdown");

    const opts = await page.locator("mat-option").all();
    log(`  mat-option count: ${opts.length}`);
    for (const opt of opts) {
      log(`    → "${(await opt.innerText()).trim()}"`);
    }
    if (opts.length === 0) throw new Error(`No autocomplete options for "${campName}"`);
    await opts[0]!.click();
    log(`  ✅ Selected "${campName}"`);
    await page.waitForTimeout(400);
    await shot(page, "park-selected");

    // ── 4. Set dates ───────────────────────────────────────────
    if (startDate && endDate) {
      log(`\n[4] Setting dates: "${startDate}" → "${endDate}"...`);
      await setDates(page, startDate, endDate);
      await shot(page, "dates-set");
    } else {
      log("\n[4] START_DATE/END_DATE not set — using form defaults");
      const arrVal = await page.locator("#arrival-date-field").inputValue().catch(() => "?");
      const depVal = await page.locator("#departure-date-field").inputValue().catch(() => "?");
      log(`  Using: arrival="${arrVal}"  departure="${depVal}"`);
    }

    // ── 5. Search ──────────────────────────────────────────────
    log("\n[5] Clicking SEARCH...");
    await page.locator("#actionSearch").click();
    await shot(page, "after-search");
    log(`  URL: ${page.url()}`);

    // ── 6. Wait for list-view-button ──────────────────────────
    log("\n[6] Waiting for #list-view-button...");
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ Results loaded");
    await shot(page, "results-map");
    log(`  URL: ${page.url()}`);

    // ── 7. List view ───────────────────────────────────────────
    log("\n[7] Switching to list view...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(1500);
    await shot(page, "list-level1");

    const level1Text = await page.evaluate(function() { return document.body.innerText.slice(0, 1500); });
    log("  List level-1 text:");
    level1Text.split("\n").slice(0, 40).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

    // ── 8. Drill into campground ───────────────────────────────
    log("\n[8] Drilling into campground (#mapLink-button-0)...");
    await page.locator("#mapLink-button-0").click();
    await page.waitForTimeout(2000);
    await shot(page, "campsite-list");
    log(`  URL: ${page.url()}`);

    const level2Text = await page.evaluate(function() { return document.body.innerText.slice(0, 2000); });
    log("  Campsite list text:");
    level2Text.split("\n").slice(0, 50).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

    // ── 9. Expand list ─────────────────────────────────────────
    log("\n[9] Expanding campsite list...");
    let expandClicks = 0;
    while (await page.locator("#loadMoreButton").isVisible().catch(() => false) && expandClicks < 5) {
      await page.locator("#loadMoreButton").click();
      await page.waitForTimeout(1000);
      expandClicks++;
      log(`  View more click ${expandClicks}`);
    }
    await shot(page, "campsite-list-expanded");

    // Count Details spans (= number of campsite rows loaded)
    const detailsCount = await page.evaluate(function() {
      let count = 0;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim() === "Details") count++;
      }
      return count;
    });
    log(`  Campsite rows visible: ${detailsCount}`);

    // List campsite numbers and their availability
    const campsiteRows = await page.evaluate(function() {
      const rows: Array<{ num: string; avail: string }> = [];
      // Find all "Details" text nodes and extract the row context
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim() === "Details") {
          const rowEl = (node.parentElement as HTMLElement)?.closest("[class*='row'], tr, [class*='resource']") as HTMLElement | null;
          const rowText = rowEl?.innerText?.trim().replace(/\n/g, " ") ?? "";
          const numMatch = rowText.match(/\b(\d{1,3})\b/);
          const availMatch = rowText.match(/(Available|Unavailable|Restrictions|Not Operating)/i);
          if (numMatch) rows.push({ num: numMatch[1]!, avail: availMatch?.[1] ?? "?" });
        }
      }
      return rows;
    });
    if (campsiteRows.length > 0) {
      log("  Campsites found:");
      campsiteRows.forEach(function(r) { log(`    Site ${r.num} — ${r.avail}`); });
    }

    // ── 10. Click Details on first campsite ────────────────────
    // After "View more" clicks the page scrolls down, putting early rows above the viewport.
    // Use Playwright's locator (which auto-scrolls) rather than raw elementFromPoint coords.
    log("\n[10] Clicking first campsite Details span...");
    // "Details" spans are <span data-hide.gt-xs="false">Details</span> in each campsite row.
    const detailsLocator = page.locator("span").filter({ hasText: /^Details$/ });
    const detailsSpanCount = await detailsLocator.count();
    log(`  Details spans: ${detailsSpanCount}`);
    if (detailsSpanCount === 0) throw new Error("No Details span found — campsite list may be empty");

    // Scroll the first one into view and click
    await detailsLocator.first().scrollIntoViewIfNeeded();
    await detailsLocator.first().click();
    await page.waitForTimeout(2000);
    await shot(page, "details-panel");

    // ── 11. Confirm .reserve-button ────────────────────────────
    log("\n[11] Confirming .reserve-button...");
    await page.locator(".reserve-button").waitFor({ state: "visible", timeout: 5_000 });

    const btn = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
      const r = el.getBoundingClientRect();
      return {
        id: el.id,
        text: (el as HTMLElement).innerText?.trim(),
        disabled: (el as HTMLButtonElement).disabled,
        ariaDisabled: el.getAttribute("aria-disabled"),
        visible: r.width > 0,
        outerHTML: el.outerHTML.slice(0, 500),
      };
    });

    log("\n  ╔═══════════════════════════════════╗");
    log("  ║   ✅ .reserve-button CONFIRMED    ║");
    log("  ╚═══════════════════════════════════╝");
    log(`  id:            ${btn.id}`);
    log(`  text:          "${btn.text}"`);
    log(`  disabled:      ${btn.disabled}`);
    log(`  aria-disabled: ${btn.ariaDisabled}`);
    log(`  visible:       ${btn.visible}`);
    log(`\n  outerHTML:\n  ${btn.outerHTML}`);
    await shot(page, "reserve-button-pre-staged");

    log("\n  🎯 PRE-STAGING COMPLETE");
    log("  In production: waitUntil7am() → page.locator('.reserve-button').click()");

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
