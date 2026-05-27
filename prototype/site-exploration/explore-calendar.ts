/**
 * Calendar Spike — find the exact selectors for the Angular Material date picker,
 * navigate to August, and pick Aug 27 → Aug 30.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/calendar";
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
}

async function main() {
  const browser = await chromium.launch({ headless: false, slowMo: 100 });
  const page    = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Calendar Spike");
    log("=".repeat(60));

    await login(page);
    log("  ✅ Logged in");

    // Go to homepage search form
    await page.locator("#reservations").click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);

    // Pick park so form is in a valid state
    await page.locator("#park-autocomplete-input").fill("Rolley Lake");
    await page.waitForTimeout(2000);
    const opts = await page.locator("mat-option").all();
    if (opts.length > 0) await opts[0]!.click();
    await page.waitForTimeout(400);

    // ── Open the arrival date calendar ─────────────────────────
    log("\n[1] Opening arrival date calendar...");
    await page.locator("#arrival-date-field").click();
    await page.waitForTimeout(800);
    await shot(page, "calendar-open");

    // Dump ALL elements inside the calendar overlay
    log("\n[2] Dumping calendar elements...");
    const calEls = await page.evaluate(function() {
      const overlay = document.querySelector(".cdk-overlay-container, mat-datepicker-content, .mat-datepicker-popup");
      if (!overlay) return { found: false, html: "" };
      const els = Array.from(overlay.querySelectorAll("button, [role='button'], [aria-label]")).map(function(el) {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          ariaLabel: el.getAttribute("aria-label") ?? "",
          text: (el as HTMLElement).innerText?.trim().slice(0, 30).replace(/\n/g, " ") ?? "",
          classes: el.className?.toString().slice(0, 80) ?? "",
          visible: r.width > 0,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        };
      });
      return { found: true, html: overlay.innerHTML.slice(0, 2000), els };
    });

    if (!calEls.found) {
      log("  ⚠️  Calendar overlay not found!");
    } else {
      log(`  Calendar elements:`);
      (calEls.els ?? []).forEach(function(e) {
        log(`    [${e.tag}] aria="${e.ariaLabel}" text="${e.text}" visible=${e.visible} rect=${JSON.stringify(e.rect)}`);
      });
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.writeFileSync(`${OUTPUT_DIR}/calendar.html`, calEls.html ?? "");
      log(`  HTML saved to ${OUTPUT_DIR}/calendar.html`);
    }

    // ── Find current month displayed ──────────────────────────
    const currentMonthText = await page.evaluate(function() {
      const btn = document.querySelector(".mat-calendar-period-button, [aria-label*='calendar view']");
      return (btn as HTMLElement)?.innerText?.trim() ?? "NOT FOUND";
    });
    log(`\n  Current calendar month: "${currentMonthText}"`);

    // ── Try every possible next-button selector ─────────────────
    log("\n[3] Finding next-month button...");
    const nextBtnInfo = await page.evaluate(function() {
      const selectors = [
        ".mat-calendar-next-button",
        "button.mat-calendar-next-button",
        "[aria-label='Next month']",
        "[aria-label='next month']",
        "button[aria-label*='Next']",
        "button[aria-label*='next']",
        ".mat-calendar-header button:last-of-type",
        "mat-calendar-header button:last-child",
        ".mat-datepicker-content button[class*='next']",
        ".cdk-overlay-container button[class*='next']",
      ];
      const results: Array<{ sel: string; found: boolean; ariaLabel: string; classes: string }> = [];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        results.push({
          sel,
          found: !!el,
          ariaLabel: el?.getAttribute("aria-label") ?? "",
          classes: el?.className?.toString().slice(0, 80) ?? "",
        });
      }
      return results;
    });
    nextBtnInfo.forEach(function(r) {
      log(`  ${r.found ? "✅" : "❌"} "${r.sel}" → aria="${r.ariaLabel}" class="${r.classes.slice(0, 50)}"`);
    });

    // ── Try clicking the next button with each working selector ─
    const workingSel = nextBtnInfo.find(function(r) { return r.found; });
    if (workingSel) {
      log(`\n[4] Advancing calendar to August using: "${workingSel.sel}"...`);

      // Navigate forward until we reach August
      for (let i = 0; i < 6; i++) {
        const monthText = await page.evaluate(function() {
          const btn = document.querySelector(".mat-calendar-period-button, [aria-label*='calendar view']");
          return (btn as HTMLElement)?.innerText?.trim() ?? "";
        });
        log(`  Current month: "${monthText}"`);
        if (monthText.includes("August")) break;

        // Click next
        await page.locator(workingSel.sel).click();
        await page.waitForTimeout(400);
      }

      await shot(page, "august");

      // Pick day 27
      log("\n[5] Clicking day 27 (arrival)...");
      const day27 = await page.evaluate(function() {
        const cells = Array.from(document.querySelectorAll(
          ".mat-calendar-body-cell-content, .mat-calendar-body button"
        ));
        const cell = cells.find(function(el) { return (el as HTMLElement).innerText?.trim() === "27"; });
        if (cell) {
          cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          return true;
        }
        return false;
      });
      log(`  Clicked day 27: ${day27}`);
      await page.waitForTimeout(600);
      await shot(page, "day27-clicked");

      // Still in calendar? Pick day 30 (departure)
      const stillOpen = await page.locator(".mat-calendar-body-cell-content").isVisible().catch(() => false);
      log(`  Calendar still open: ${stillOpen}`);

      if (stillOpen) {
        log("\n[6] Clicking day 30 (departure)...");
        const day30 = await page.evaluate(function() {
          const cells = Array.from(document.querySelectorAll(
            ".mat-calendar-body-cell-content, .mat-calendar-body button"
          ));
          const cell = cells.find(function(el) { return (el as HTMLElement).innerText?.trim() === "30"; });
          if (cell) {
            cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            return true;
          }
          return false;
        });
        log(`  Clicked day 30: ${day30}`);
        await page.waitForTimeout(600);
        await shot(page, "day30-clicked");
      }

      // Close the calendar (Escape or click outside)
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);

      // Check if backdrop is gone
      const backdropGone = await page.evaluate(function() {
        return !document.querySelector(".cdk-overlay-backdrop-showing");
      });
      log(`  Calendar backdrop dismissed: ${backdropGone}`);

      // If not gone, click outside
      if (!backdropGone) {
        await page.mouse.click(100, 100);
        await page.waitForTimeout(500);
      }

      await shot(page, "after-calendar-close");

      // Verify date fields
      const arrVal = await page.locator("#arrival-date-field").inputValue().catch(() => "?");
      const depVal = await page.locator("#departure-date-field").inputValue().catch(() => "?");
      log(`\n  Arrival field:   "${arrVal}"`);
      log(`  Departure field: "${depVal}"`);

      // Click Search if dates are set
      if (arrVal && arrVal !== "?" && !arrVal.includes("May")) {
        log("\n[7] Clicking SEARCH...");
        await page.locator("#actionSearch").click();
        await page.waitForTimeout(2000);
        log(`  URL: ${page.url()}`);
        await shot(page, "search-results");

        // Check for list-view-button
        const hasListBtn = await page.locator("#list-view-button").isVisible().catch(() => false);
        log(`  #list-view-button visible: ${hasListBtn}`);
      }
    } else {
      log("  ❌ No working next-button selector found");
      // Dump full calendar HTML for analysis
      const fullCalHtml = await page.evaluate(function() {
        const overlay = document.querySelector(".cdk-overlay-container");
        return overlay?.innerHTML ?? "NOT FOUND";
      });
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.writeFileSync(`${OUTPUT_DIR}/full-calendar.html`, fullCalHtml);
      log(`  Full calendar HTML saved to ${OUTPUT_DIR}/full-calendar.html`);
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
