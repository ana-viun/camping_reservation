/**
 * timing.ts — Countdown display and hybrid coarse-sleep + busy-wait timing.
 *
 * Target time: 7:00:00.001 AM local time.
 *
 * Approach B (from prototype timing spike — 0ms measured drift):
 *   1. Coarse setTimeout to ~150ms before the target.
 *   2. Date.now() busy-wait for the final ~150ms.
 *   3. Promise.all() to fire all reserve clicks simultaneously.
 */

import { logInPlace, logNewLine, log } from "./logger.js";
import type { PreStagedTab } from "./browser.js";

const TARGET_HOUR   = 7;
const TARGET_MIN    = 0;
const TARGET_SEC    = 0;
const TARGET_MS_SUB = 1;   // .001 seconds = 1 millisecond offset
const BUSY_WAIT_MS  = 150; // spin-wait window before target

/** Build the 7:00:00.001 AM target as a Date for today (or errors if past). */
function buildTarget(): Date {
  const t = new Date();
  t.setHours(TARGET_HOUR, TARGET_MIN, TARGET_SEC, TARGET_MS_SUB);
  return t;
}

/**
 * Display a live countdown to 7:00:00.001 AM, updating every second and
 * switching to every 100ms within the last 10 seconds.
 *
 * Returns after the countdown reaches < 1 second remaining (caller then
 * calls waitUntilTarget for the precision phase).
 */
export async function countdown(stagedCount: number): Promise<void> {
  const target = buildTarget();
  const targetMs = target.getTime();
  const now = Date.now();

  if (now >= targetMs) {
    log("⚠️  7:00:00.001 AM has already passed. Clicking Reserve immediately.");
    return;
  }

  log(`⏳ ${stagedCount} tab(s) pre-staged. Waiting for 7:00:00.001 AM...`);

  // Coarse countdown — update every second until < 10s remain
  await new Promise<void>((resolve) => {
    function tick() {
      const remaining = targetMs - Date.now();
      if (remaining <= 1_000) {
        resolve();
        return;
      }
      if (remaining > 10_000) {
        // Update every second
        const totalSec  = Math.ceil(remaining / 1_000);
        const mins      = Math.floor(totalSec / 60);
        const secs      = totalSec % 60;
        const label     = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
        logInPlace(`⏳ T-minus ${label}...`);
        setTimeout(tick, 1_000);
      } else {
        // Within 10 seconds — update every 100ms
        const secs = (remaining / 1_000).toFixed(1);
        logInPlace(`⏳ T-minus ${secs}s...`);
        setTimeout(tick, 100);
      }
    }
    tick();
  });

  logNewLine();
}

/**
 * Precision wait: coarse sleep to ~150ms before target, then busy-wait.
 * Call this immediately after countdown() returns.
 */
export function waitUntilTarget(): Promise<void> {
  return new Promise((resolve) => {
    const target  = buildTarget();
    const targetMs = target.getTime();
    const now      = Date.now();

    if (now >= targetMs) {
      resolve();
      return;
    }

    const coarseSleepMs = Math.max(0, targetMs - now - BUSY_WAIT_MS);
    setTimeout(() => {
      // Busy-wait for the final ~150ms
      while (Date.now() < targetMs) {
        // spin — intentionally burns CPU for at most BUSY_WAIT_MS
      }
      resolve();
    }, coarseSleepMs);
  });
}

/**
 * FR-8: Fire all reserve clicks simultaneously using Promise.all().
 * Catches and logs errors per-tab without blocking the other clicks.
 */
export async function fireReserveClicks(tabs: PreStagedTab[]): Promise<void> {
  await Promise.all(
    tabs.map(async (tab) => {
      try {
        await tab.reserveBtn.click();
      } catch (err) {
        log(
          `⚠️  Click failed on tab ${tab.tabN} (campsite #${tab.siteNumber}): ${String(err)}`
        );
      }
    })
  );

  log(
    `🎯 Reserve clicked on ${tabs.length} tab(s) simultaneously at ${new Date().toISOString()}`
  );
}
