/**
 * live-booking.ts — Pre-stage everything, then fire Reserve at an exact wall-clock time.
 *
 * Usage:
 *   FIRE_AT="19:35:00" npx tsx --env-file=../.env site-exploration/live-booking.ts
 *
 * FIRE_AT defaults to "19:35:00" if not set.
 * Uses Approach B timing: coarse sleep → Date.now() busy-wait → zero drift.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL   = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/live-booking";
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

// ── Approach B timing ─────────────────────────────────────────────────────────
function waitUntilTime(targetHour: number, targetMin: number, targetSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const now    = new Date();
    const target = new Date();
    target.setHours(targetHour, targetMin, targetSec, 0);

    const msUntilTarget = target.getTime() - now.getTime();
    if (msUntilTarget < 0) {
      reject(new Error(`Target time ${targetHour}:${String(targetMin).padStart(2,"0")}:${String(targetSec).padStart(2,"0")} has already passed today.`));
      return;
    }

    log(`⏱  Target: ${target.toTimeString().split(" ")[0]}  (in ${(msUntilTarget / 1000).toFixed(1)}s)`);

    const coarseSleepMs = Math.max(0, msUntilTarget - 150);
    setTimeout(() => {
      const targetMs = target.getTime();
      while (Date.now() < targetMs) { /* spin ≤ 150ms */ }
      resolve();
    }, coarseSleepMs);
  });
}

// ── Calendar helpers (confirmed selectors from explore-calendar.ts spike) ─────
const MONTH_NAMES = ["January","February","March","April","May","June",
                     "July","August","September","October","November","December"];

/** Parse "Thu, Aug 27" or "Sun, Aug 30" → { month (0-based), day } */
function parseDisplayDate(s: string): { month: number; day: number } {
  const MONTHS: Record<string, number> = {
    Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11,
  };
  const parts = s.trim().split(/[\s,]+/).filter(Boolean);
  const monthStr = parts.find(function(p) { return MONTHS[p] !== undefined; }) ?? "";
  const dayStr   = parts.find(function(p) { return /^\d+$/.test(p); }) ?? "1";
  return { month: MONTHS[monthStr] ?? 0, day: parseInt(dayStr, 10) };
}

async function pickCalendarDay(page: Page, targetMonth: number, targetDay: number): Promise<boolean> {
  const targetMonthName = MONTH_NAMES[targetMonth]!;

  for (let attempt = 0; attempt < 12; attempt++) {
    const result = await page.evaluate(function(target: { monthName: string; day: number }) {
      // Period button: aria = "May 2026, Select to change month"
      const periodBtn = document.querySelector(
        "button[aria-label*='Select to change month']"
      ) as HTMLElement | null;
      const headerText = periodBtn?.getAttribute("aria-label") ?? "";

      if (!headerText.includes(target.monthName)) {
        const nextBtn = (
          document.querySelector(".mat-datepicker-content button.next-button") ??
          document.querySelector(".cdk-overlay-container button.next-button")
        ) as HTMLButtonElement | null;
        if (nextBtn) { nextBtn.click(); return "navigated"; }
        return "no-next-btn: header=" + headerText;
      }

      // Click day by aria-label prefix e.g. "August 27,"
      const prefix = target.monthName + " " + String(target.day) + ",";
      const allBtns = Array.from(document.querySelectorAll(".mat-datepicker-content button"));
      const dayBtn = allBtns.find(function(el) {
        return (el.getAttribute("aria-label") ?? "").indexOf(prefix) === 0;
      }) as HTMLElement | undefined;
      if (dayBtn) { dayBtn.click(); return "clicked"; }

      // Fallback by innerText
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

  log("  Clicking arrival date field...");
  await page.locator("#arrival-date-field").click();
  await page.waitForTimeout(800);
  await page.waitForSelector(".mat-datepicker-content", { timeout: 8_000 }).catch(() => null);

  log(`  Picking arrival: ${MONTH_NAMES[start.month]} ${start.day}...`);
  const arrivalPicked = await pickCalendarDay(page, start.month, start.day);
  if (!arrivalPicked) { log("  ⚠️  Could not pick arrival day"); return; }
  await page.waitForTimeout(400);

  const calStillOpen = await page.locator(".mat-datepicker-content").isVisible().catch(() => false);
  log(`  Calendar still open after arrival: ${calStillOpen}`);

  if (calStillOpen) {
    log(`  Picking departure: ${MONTH_NAMES[end.month]} ${end.day}...`);
    await pickCalendarDay(page, end.month, end.day);
    await page.waitForTimeout(400);
  } else {
    log("  Opening departure date field...");
    await page.locator("#departure-date-field").click();
    await page.waitForTimeout(800);
    await page.waitForSelector(".mat-datepicker-content", { timeout: 8_000 }).catch(() => null);
    log(`  Picking departure: ${MONTH_NAMES[end.month]} ${end.day}...`);
    await pickCalendarDay(page, end.month, end.day);
    await page.waitForTimeout(400);
  }

  await page.keyboard.press("Escape").catch(() => null);
  await page.waitForTimeout(300);

  const arrVal = await page.locator("#arrival-date-field").inputValue().catch(() => "?");
  const depVal = await page.locator("#departure-date-field").inputValue().catch(() => "?");
  log(`  Arrival: "${arrVal}"   Departure: "${depVal}"`);
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const loginEmail = process.env["BC_PARKS_LOGIN"]!;
  const password   = process.env["BC_PARKS_PASSWORD"]!;
  const campName   = process.env["CAMP_NAME"] ?? "Rolley Lake";
  const startDate  = process.env["START_DATE"] ?? "";
  const endDate    = process.env["END_DATE"]   ?? "";
  const fireAtStr  = process.env["FIRE_AT"] ?? "19:35:00";

  const [fh, fm, fs_] = fireAtStr.split(":").map(Number) as [number, number, number];

  log("=".repeat(60));
  log(`BC Parks Campsite Sniper — LIVE BOOKING`);
  log(`Camp: ${campName}  Dates: ${startDate} → ${endDate}`);
  log(`Fire at: ${fireAtStr} (local time)`);
  log("=".repeat(60));

  const browser = await chromium.launch({ headless: false, slowMo: 60 });
  const page    = await browser.newPage();

  try {
    // ── 1. Login ─────────────────────────────────────────────────
    log("\n[1] Login...");
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    const cookieBtn = page.locator("#login-cookie-consent");
    if (await cookieBtn.isVisible().catch(() => false)) {
      await cookieBtn.click();
      await page.waitForTimeout(800);
    }
    await page.locator('input[type="email"]').first().fill(loginEmail);
    await page.locator("#password").fill(password);
    await page.locator("#loginButton").click();
    await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15_000 });
    log(`  ✅ Logged in`);

    // ── 2. Homepage search form ──────────────────────────────────
    log("\n[2] Homepage...");
    await page.locator("#reservations").click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);

    // ── 3. Pick park ─────────────────────────────────────────────
    log(`\n[3] Picking park: "${campName}"...`);
    const parkInput = page.locator("#park-autocomplete-input");
    await parkInput.waitFor({ state: "visible", timeout: 10_000 });
    await parkInput.click();
    await parkInput.clear();
    await parkInput.fill(campName);
    await page.waitForTimeout(2000);
    const opts = await page.locator("mat-option").all();
    if (opts.length === 0) throw new Error(`No autocomplete options for "${campName}"`);
    await opts[0]!.click();
    log(`  ✅ Selected "${campName}"`);
    await page.waitForTimeout(400);

    // ── 4. Set dates ─────────────────────────────────────────────
    if (startDate && endDate) {
      log(`\n[4] Setting dates: ${startDate} → ${endDate}...`);
      await setDates(page, startDate, endDate);
      await shot(page, "dates-set");
    } else {
      log("\n[4] No START_DATE/END_DATE — using form defaults");
    }

    // ── 5. Search ────────────────────────────────────────────────
    log("\n[5] Clicking SEARCH...");
    await page.locator("#actionSearch").click();
    log(`  URL: ${page.url()}`);

    // ── 6. List view ─────────────────────────────────────────────
    log("\n[6] Waiting for #list-view-button...");
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ Results loaded");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(1500);

    // ── 7. Drill into campground ──────────────────────────────────
    log("\n[7] Drilling into campground...");
    await page.locator("#mapLink-button-0").click();
    await page.waitForTimeout(2000);

    // ── 8. Expand campsite list ───────────────────────────────────
    log("\n[8] Expanding campsite list...");
    let clicks = 0;
    while (await page.locator("#loadMoreButton").isVisible().catch(() => false) && clicks < 10) {
      await page.locator("#loadMoreButton").click();
      await page.waitForTimeout(1000);
      clicks++;
    }
    log(`  View more clicks: ${clicks}`);
    await shot(page, "campsite-list");

    // ── 9. Click first available Details span ─────────────────────
    log("\n[9] Opening first campsite details...");
    const detailsLocator = page.locator("span").filter({ hasText: /^Details$/ });
    const spanCount = await detailsLocator.count();
    log(`  Details spans found: ${spanCount}`);
    if (spanCount === 0) throw new Error("No Details spans found");

    await detailsLocator.first().scrollIntoViewIfNeeded();
    await detailsLocator.first().click();
    await page.waitForTimeout(2000);
    await shot(page, "details-panel");

    // ── 10. Confirm .reserve-button ───────────────────────────────
    log("\n[10] Confirming .reserve-button...");
    const reserveBtn = page.locator(".reserve-button");
    await reserveBtn.waitFor({ state: "visible", timeout: 8_000 });

    const btnInfo = await reserveBtn.first().evaluate(function(el: Element) {
      return {
        id:       el.id,
        text:     (el as HTMLElement).innerText?.trim(),
        disabled: (el as HTMLButtonElement).disabled,
        visible:  el.getBoundingClientRect().width > 0,
      };
    });
    log(`  id="${btnInfo.id}"  text="${btnInfo.text}"  disabled=${btnInfo.disabled}  visible=${btnInfo.visible}`);

    if (btnInfo.disabled) throw new Error("Reserve button is disabled — cannot proceed");

    await shot(page, "pre-staged");

    // ── 11. Spin-wait until fire time ────────────────────────────
    log(`\n[11] PRE-STAGING COMPLETE ✅`);
    log(`  Waiting until ${fireAtStr}...`);
    log("  (Keep this terminal open. Browser will fire automatically.)");

    await waitUntilTime(fh, fm, fs_);

    // ── 12. 🎯 FIRE ───────────────────────────────────────────────
    const clickTime = new Date().toISOString();
    await reserveBtn.first().click();
    log(`\n🎯 CLICKED at ${clickTime}`);
    await page.waitForTimeout(3000);
    await shot(page, "after-click");

    // Log the result URL / dialog
    const currentUrl = page.url();
    log(`  URL after click: ${currentUrl}`);

    // Check for error dialog
    const dialogText = await page.evaluate(function() {
      const dialog = document.querySelector("mat-dialog-container, [role='dialog'], .mat-mdc-dialog-container");
      return (dialog as HTMLElement)?.innerText?.trim() ?? "";
    });
    if (dialogText) {
      log(`\n  Dialog text:\n  ${dialogText.split("\n").join("\n  ")}`);
    }

    log("\n  Browser stays open for manual checkout. Close window when done.");
    // Keep alive until the user closes the browser
    await page.waitForEvent("close", { timeout: 600_000 }).catch(() => null);

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error").catch(() => null);
    await page.waitForTimeout(30_000).catch(() => null);
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
