/**
 * calendar.ts — Angular Material calendar interaction helpers.
 *
 * All confirmed selectors and the page.evaluate() bypass approach are ported
 * from prototype/site-exploration/live-booking.ts (tested 2026-05-25 on live site).
 *
 * Key gotcha: page.locator().click() is blocked by the CDK overlay backdrop on
 * the datepicker. Use page.evaluate() with DOM .click() calls instead — these
 * bypass pointer-event interception entirely.
 */

import type { Page } from "playwright";
import { log } from "./logger.js";

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/**
 * Navigate the Angular Material date-range calendar overlay to the target
 * month/day and click it.
 *
 * Confirmed selectors:
 *   Period button : button[aria-label*='Select to change month']
 *   Next button   : .mat-datepicker-content button.next-button
 *   Day cells     : button[aria-label^='August 27,'] (aria-label prefix match)
 *
 * @returns true if the day was clicked, false otherwise.
 */
export async function pickCalendarDay(
  page: Page,
  month: number,
  day: number
): Promise<boolean> {
  const targetMonthName = MONTH_NAMES[month]!;

  for (let attempt = 0; attempt < 12; attempt++) {
    const result = await page.evaluate(
      function (target: { monthName: string; day: number }) {
        // Period button: aria = "May 2026, Select to change month"
        const periodBtn = document.querySelector(
          "button[aria-label*='Select to change month']"
        ) as HTMLElement | null;
        const headerText = periodBtn?.getAttribute("aria-label") ?? "";

        if (!headerText.includes(target.monthName)) {
          // Advance to next month
          const nextBtn = (
            document.querySelector(".mat-datepicker-content button.next-button") ??
            document.querySelector(".cdk-overlay-container button.next-button")
          ) as HTMLButtonElement | null;
          if (nextBtn) {
            nextBtn.click();
            return "navigated";
          }
          return "no-next-btn: header=" + headerText;
        }

        // Click target day by aria-label prefix, e.g. "August 27,"
        const prefix = target.monthName + " " + String(target.day) + ",";
        const allBtns = Array.from(
          document.querySelectorAll(".mat-datepicker-content button")
        );
        const dayBtn = allBtns.find(function (el) {
          return (el.getAttribute("aria-label") ?? "").indexOf(prefix) === 0;
        }) as HTMLElement | undefined;

        if (dayBtn) {
          dayBtn.click();
          return "clicked";
        }

        // Fallback: match by inner text (day number only)
        const fallback = allBtns.find(function (el) {
          return (el as HTMLElement).innerText?.trim() === String(target.day);
        }) as HTMLElement | undefined;

        if (fallback) {
          fallback.click();
          return "clicked-fallback";
        }

        return "day-not-found (header: " + headerText + ")";
      },
      { monthName: targetMonthName, day }
    );

    log(`    Calendar attempt ${attempt}: ${result}`);
    if (result === "clicked" || result === "clicked-fallback") return true;
    if (result.startsWith("no-next-btn")) {
      log(`  ⚠️  ${result}`);
      return false;
    }
    await page.waitForTimeout(400);
  }
  return false;
}

/**
 * Open the arrival date picker and set both arrival and departure dates in a
 * single calendar session. The range picker stays open after the arrival click.
 *
 * Falls back to opening the departure field separately if the calendar closes
 * unexpectedly after the arrival click.
 */
export async function setDates(
  page: Page,
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number
): Promise<void> {
  log(
    `  Setting dates: ${MONTH_NAMES[startMonth]} ${startDay} → ${MONTH_NAMES[endMonth]} ${endDay}`
  );

  // Open arrival date calendar
  await page.locator("#arrival-date-field").click();
  await page.waitForTimeout(800);
  await page.waitForSelector(".mat-datepicker-content", { timeout: 8_000 }).catch(() => null);

  // Pick arrival date
  const arrivalPicked = await pickCalendarDay(page, startMonth, startDay);
  if (!arrivalPicked) {
    throw new Error(
      `Error: Could not navigate calendar to arrival date ${MONTH_NAMES[startMonth]} ${startDay}.`
    );
  }
  await page.waitForTimeout(400);

  // The range picker should stay open for the departure date.
  // If it closed (edge case), open the departure field explicitly.
  const calStillOpen = await page
    .locator(".mat-datepicker-content")
    .isVisible()
    .catch(() => false);

  if (calStillOpen) {
    const departurePicked = await pickCalendarDay(page, endMonth, endDay);
    if (!departurePicked) {
      throw new Error(
        `Error: Could not navigate calendar to departure date ${MONTH_NAMES[endMonth]} ${endDay}.`
      );
    }
  } else {
    log("  Calendar closed after arrival click — reopening for departure...");
    await page.locator("#departure-date-field").click();
    await page.waitForTimeout(800);
    await page.waitForSelector(".mat-datepicker-content", { timeout: 8_000 }).catch(() => null);
    const departurePicked = await pickCalendarDay(page, endMonth, endDay);
    if (!departurePicked) {
      throw new Error(
        `Error: Could not navigate calendar to departure date ${MONTH_NAMES[endMonth]} ${endDay}.`
      );
    }
  }

  await page.waitForTimeout(400);
  // Close calendar overlay if still open
  await page.keyboard.press("Escape").catch(() => null);
  await page.waitForTimeout(300);

  // Log the resulting field values for verification
  const arrVal = await page.locator("#arrival-date-field").inputValue().catch(() => "?");
  const depVal = await page.locator("#departure-date-field").inputValue().catch(() => "?");
  log(`  Date fields: arrival="${arrVal}"  departure="${depVal}"`);
}
