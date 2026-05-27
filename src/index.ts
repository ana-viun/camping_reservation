/**
 * index.ts — BC Parks Campsite Auto-Booker — Main entry point.
 *
 * Flow:
 *   1. Load + validate config  (config.ts)
 *   2. Print booking summary   (FR-2)
 *   3. Launch browser + login  (FR-3)
 *   4. Fill search form        (FR-4)
 *   5. Drill into list (tab 1) (FR-5)
 *   6. Pre-stage site (tab 1)  (FR-6)
 *   7. For sites 2–N: open tab → drill → pre-stage  (FR-5b, FR-5, FR-6)
 *   8. Countdown to 7:00:00.001 AM  (FR-7)
 *   9. Simultaneous Reserve clicks  (FR-8)
 *  10. Browser keepalive — user completes checkout  (FR-9)
 *
 * Usage:  npm start   (or: npx tsx src/index.ts)
 */

import { config } from "./config.js";
import { log } from "./logger.js";
import {
  launchBrowser,
  login,
  fillSearchForm,
  drillIntoList,
  preStageSite,
  initAdditionalTab,
  type PreStagedTab,
} from "./browser.js";
import { countdown, waitUntilTarget, fireReserveClicks } from "./timing.js";

// ── Month abbreviation (3-letter) for the summary display ─────────────────────

function shortMonth(m: number): string {
  const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return names[m] ?? "???";
}

// ── Night count ────────────────────────────────────────────────────────────────

function nightCount(startMonth: number, startDay: number, endMonth: number, endDay: number): number {
  const now  = new Date();
  const year = now.getFullYear();
  const a = new Date(year, startMonth, startDay);
  const b = new Date(year, endMonth,   endDay);
  // If end appears before start (cross-year), add a year to end
  if (b <= a) b.setFullYear(year + 1);
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

// ── FR-2: Startup Summary ──────────────────────────────────────────────────────

function printSummary(): void {
  const sitesStr   = config.siteNumbers.map((n) => `#${n}`).join(", ");
  const tabCount   = config.siteNumbers.length;
  const nights     = nightCount(config.startMonth, config.startDay, config.endMonth, config.endDay);
  const startLabel = `${shortMonth(config.startMonth)} ${config.startDay}`;
  const endLabel   = `${shortMonth(config.endMonth)} ${config.endDay}`;

  // Determine year (same logic as config.ts resolveDate)
  const now  = new Date();
  let year   = now.getFullYear();
  const a    = new Date(year, config.startMonth, config.startDay);
  if (a < now) year += 1;

  const line = "─".repeat(41);
  console.log(line);
  console.log("BC Parks Auto-Booker — booking summary");
  console.log(line);
  console.log(`Campground : ${config.campName} (CAMP_ID=${config.campId})`);
  console.log(`Dates      : ${startLabel}, ${year} → ${endLabel}, ${year} (${nights} nights)`);
  console.log(`Sites      : ${sitesStr}  (${tabCount} tab${tabCount !== 1 ? "s" : ""} — simultaneous click)`);
  console.log(`Tents      : ${config.tentCount}`);
  console.log(`Target     : 7:00:00.001 AM (local time)`);
  console.log(line);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // FR-2: Startup summary
  printSummary();
  console.log("Launching browser and logging in...");

  // FR-3: Launch browser and log in
  const { browser, context } = await launchBrowser();
  const page1 = await context.newPage();

  // Ensure browser is closed on unhandled errors
  process.on("uncaughtException", async (err) => {
    console.error(`\nFatal error: ${err.message}`);
    await browser.close().catch(() => null);
    process.exit(1);
  });

  await login(page1, config);

  // FR-4: Fill search form on tab 1, capture the results URL
  const resultsUrl = await fillSearchForm(page1, config);

  // FR-5: Drill into campsite list on tab 1
  await drillIntoList(page1, 1);

  // FR-6: Pre-stage the first site on tab 1
  const staged: PreStagedTab[] = [];
  const firstStaged = await preStageSite(page1, config.siteNumbers[0]!, 1);
  if (firstStaged) staged.push(firstStaged);

  // FR-5b + FR-5 + FR-6: Open additional tabs for sites 2–N (sequentially)
  for (let i = 1; i < config.siteNumbers.length; i++) {
    const siteNumber = config.siteNumbers[i]!;
    const tabN       = i + 1;
    const result     = await initAdditionalTab(context, resultsUrl, siteNumber, tabN);
    if (result) staged.push(result);
  }

  // Guard: exit if nothing was pre-staged
  if (staged.length === 0) {
    console.error("Error: No campsites could be pre-staged. Check SITE_NUMBERS in .env.");
    await browser.close().catch(() => null);
    process.exit(1);
  }

  // FR-7: Countdown display
  await countdown(staged.length);

  // FR-8: Precision wait + simultaneous clicks
  await waitUntilTarget();
  await fireReserveClicks(staged);

  // FR-9: Post-click keepalive — user completes checkout manually
  log("✅ Done. Complete your booking in the browser. Press Ctrl+C to exit.");

  // Stay alive until the user presses Ctrl+C or closes the browser
  await new Promise<void>((resolve) => {
    process.on("SIGINT", () => {
      log("Ctrl+C received — exiting.");
      resolve();
    });

    // Also exit cleanly if all browser pages are closed
    context.on("close", () => resolve());
  });

  await browser.close().catch(() => null);
}

main().catch((err: unknown) => {
  console.error(`\nFatal: ${String(err)}`);
  process.exit(1);
});
