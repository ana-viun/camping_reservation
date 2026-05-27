/**
 * BC Parks Booking Flow Deep-Dive
 *
 * Picks up where explore.ts left off — already knows how to log in.
 * This script focuses on:
 *   1. Interacting with the date picker (what selectors? text or calendar?)
 *   2. Selecting tent count (stepper? dropdown?)
 *   3. Clicking Search and documenting the results page URL
 *   4. Finding a specific campground (Porpoise Bay)
 *   5. Navigating to a campsite and finding the Reserve button
 *   6. Documenting Reserve button state (disabled? absent? what selector?)
 *
 * Usage:
 *   cd prototype
 *   npx tsx --env-file=../.env site-exploration/explore-booking-flow.ts
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/booking-flow";

// Target campground and dates — adjust as needed
const TARGET = {
  campgroundQuery: "Porpoise Bay",
  // Use dates ~3 months out to ensure availability window
  arrivalDate: new Date(Date.now() + 88 * 24 * 60 * 60 * 1000), // ~88 days out
  departureDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), // ~90 days out
  tents: 1,
};

let step = 0;
function log(msg: string) {
  console.log(`[${new Date().toTimeString().split(" ")[0]}] ${msg}`);
}

async function shot(page: Page, label: string) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = `${OUTPUT_DIR}/${String(step++).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: file, fullPage: true });
  log(`  📸 ${file}`);
  return file;
}

async function dumpFormElements(page: Page, label: string) {
  log(`\n── ${label} ──`);
  const info = await page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll("input, select, button, mat-select"));
    return inputs
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0;
      })
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        id: el.id,
        type: (el as HTMLInputElement).type ?? "",
        formcontrolname: el.getAttribute("formcontrolname") ?? "",
        ariaLabel: el.getAttribute("aria-label") ?? "",
        placeholder: (el as HTMLInputElement).placeholder ?? "",
        value: (el as HTMLInputElement).value ?? "",
        text: (el as HTMLElement).innerText?.slice(0, 40) ?? "",
        disabled: (el as HTMLButtonElement).disabled ?? false,
        classes: el.className?.slice(0, 60) ?? "",
      }));
  });

  info.forEach((el) => {
    const label = el.ariaLabel || el.placeholder || el.formcontrolname || el.id || el.text;
    if (label) {
      const state = el.disabled ? "🔴" : "🟢";
      log(`  ${state} [${el.tag}] id="${el.id}" formcontrolname="${el.formcontrolname}" label="${label}" value="${el.value}"`);
    }
  });

  return info;
}

async function login(page: Page) {
  const email = process.env["BC_PARKS_LOGIN"]!;
  const password = process.env["BC_PARKS_PASSWORD"]!;

  log("[1/7] Login...");
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });

  // Dismiss cookie consent
  const cookieBtn = page.locator("#login-cookie-consent");
  if (await cookieBtn.isVisible().catch(() => false)) {
    await cookieBtn.click();
    await page.waitForTimeout(800);
  }

  await page.locator('input[type="email"], input[formcontrolname="email"]').first().fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#loginButton").click();
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15_000 });
  log(`  ✅ Logged in. URL: ${page.url()}`);
}

async function interactWithDatePicker(page: Page) {
  log("\n[3/7] Interacting with date picker...");

  // Dump all form elements to find the date inputs
  const formEls = await dumpFormElements(page, "Search Form Elements");

  // Look for Angular Material date range input
  const dateInputs = await page.evaluate(() => {
    // Try several approaches to find date inputs
    const selectors = [
      'input[formcontrolname="start"]',
      'input[formcontrolname="end"]',
      'input[formcontrolname="arrival"]',
      'input[formcontrolname="departure"]',
      "mat-date-range-input input",
      "mat-datepicker-input",
      '[class*="datepicker"] input',
      '[class*="date"] input',
    ];

    return selectors.map((sel) => {
      const els = Array.from(document.querySelectorAll(sel));
      return {
        selector: sel,
        count: els.length,
        details: els.map((el) => ({
          id: el.id,
          formcontrolname: el.getAttribute("formcontrolname"),
          placeholder: (el as HTMLInputElement).placeholder,
          ariaLabel: el.getAttribute("aria-label"),
          value: (el as HTMLInputElement).value,
          readonly: el.hasAttribute("readonly"),
        })),
      };
    });
  });

  log("  Date input search results:");
  dateInputs.forEach(({ selector, count, details }) => {
    if (count > 0) {
      log(`  ✅ "${selector}" → count=${count}`);
      details.forEach((d) => log(`     id="${d.id}" fcn="${d.formcontrolname}" placeholder="${d.placeholder}" readonly=${d.readonly} value="${d.value}"`));
    }
  });

  // Try to fill the start/arrival date
  const arrivalFormatted = TARGET.arrivalDate.toLocaleDateString("en-CA"); // YYYY-MM-DD format
  const departureFormatted = TARGET.departureDate.toLocaleDateString("en-CA");
  log(`\n  Target: arrival=${arrivalFormatted}, departure=${departureFormatted}`);

  // Attempt 1: Direct input fill
  let datesFilled = false;

  const startInput = page.locator(
    'input[formcontrolname="start"], input[formcontrolname="arrival"], mat-date-range-input input:first-child'
  ).first();

  if (await startInput.count() > 0) {
    const isReadonly = await startInput.getAttribute("readonly");
    log(`  Start input: readonly=${isReadonly}`);

    if (!isReadonly) {
      // Can type directly
      await startInput.fill(arrivalFormatted);
      log(`  Filled start date: ${arrivalFormatted}`);
      datesFilled = true;
    } else {
      // Need to click to open calendar
      log("  Start input is readonly — clicking to open calendar...");
      await startInput.click();
      await page.waitForTimeout(500);
      await shot(page, "calendar-open");
    }
  }

  if (!datesFilled) {
    // Try clicking the arrival date display area
    const arrivalArea = page.locator('[aria-label*="arrival" i], [aria-label*="start" i], .arrival-date, [class*="arrival"]').first();
    if (await arrivalArea.count() > 0) {
      await arrivalArea.click();
      await page.waitForTimeout(500);
      log("  Clicked arrival area to open picker");
      await shot(page, "calendar-open-via-area");
    }
  }

  await shot(page, "after-date-interaction");
  return formEls;
}

async function interactWithTentCount(page: Page) {
  log("\n[4/7] Tent count selector...");

  const tentInfo = await page.evaluate(() => {
    const selectors = [
      'mat-select[formcontrolname*="tent" i]',
      'mat-select[formcontrolname*="equip" i]',
      'mat-select[formcontrolname*="party" i]',
      'select[formcontrolname*="tent" i]',
      '[aria-label*="tent" i]',
      '[aria-label*="equipment" i]',
      'mat-select',
    ];

    return selectors.map((sel) => ({
      selector: sel,
      count: document.querySelectorAll(sel).length,
      details: Array.from(document.querySelectorAll(sel)).map((el) => ({
        id: el.id,
        formcontrolname: el.getAttribute("formcontrolname"),
        ariaLabel: el.getAttribute("aria-label"),
        text: (el as HTMLElement).innerText?.slice(0, 60),
      })),
    }));
  });

  tentInfo.forEach(({ selector, count, details }) => {
    if (count > 0) {
      log(`  ✅ "${selector}" → count=${count}`);
      details.forEach((d) =>
        log(`     id="${d.id}" fcn="${d.formcontrolname}" label="${d.ariaLabel}" text="${d.text}"`)
      );
    }
  });
}

async function clickSearch(page: Page) {
  log("\n[5/7] Clicking Search...");

  const searchBtn = page.locator('button:has-text("Search"), button[aria-label*="search" i]').first();
  if (await searchBtn.isVisible().catch(() => false)) {
    const btnText = await searchBtn.textContent();
    log(`  Found search button: "${btnText}"`);
    await shot(page, "before-search");
    await searchBtn.click();
    await page.waitForLoadState("networkidle");
    log(`  After search URL: ${page.url()}`);
    await shot(page, "search-results-page");
  } else {
    log("  ⚠️ Search button not found");
    await shot(page, "no-search-button");
  }

  // Dump all links/buttons on results page
  const resultsElements = await page.evaluate(() => {
    return Array.from(document.querySelectorAll("a, button"))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && (el as HTMLElement).innerText?.trim().length > 0;
      })
      .slice(0, 30)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        text: (el as HTMLElement).innerText?.slice(0, 80).trim(),
        href: (el as HTMLAnchorElement).href ?? "",
        id: el.id,
      }));
  });

  log("\n  Results page elements:");
  resultsElements.forEach((el) => {
    log(`  [${el.tag}] "${el.text}" ${el.href ? `href=${el.href}` : ""} ${el.id ? `id=${el.id}` : ""}`);
  });

  return page.url();
}

async function findReserveButton(page: Page) {
  log("\n[7/7] Reserve button analysis...");

  // All the ways to find it
  const findings = await page.evaluate(() => {
    const results: Array<{selector: string; count: number; details: Array<{tag: string; text: string; disabled: boolean; html: string}>}> = [];

    const selectors = [
      'button:has-text("Reserve")',
      'a:has-text("Reserve")',
      '[aria-label*="reserve" i]',
      'button[class*="reserve" i]',
      '[id*="reserve" i]',
      'button:has-text("Book")',
      'button:has-text("Add to Cart")',
      'button:has-text("Select")',
    ];

    selectors.forEach((sel) => {
      const els = Array.from(document.querySelectorAll(sel)).filter(
        (el) => !(el.textContent ?? "").toLowerCase().includes("copyright") &&
                 !(el.textContent ?? "").toLowerCase().includes("all rights")
      );
      if (els.length > 0) {
        results.push({
          selector: sel,
          count: els.length,
          details: els.slice(0, 3).map((el) => ({
            tag: el.tagName.toLowerCase(),
            text: ((el as HTMLElement).innerText ?? "").slice(0, 80).trim(),
            disabled: (el as HTMLButtonElement).disabled ?? el.hasAttribute("disabled"),
            html: el.outerHTML.slice(0, 200),
          })),
        });
      }
    });

    return results;
  });

  if (findings.length === 0) {
    log("  ❌ No Reserve/Book/Select button found on this page");
    log("  → May need to navigate deeper into campground → specific site");
  } else {
    findings.forEach(({ selector, count, details }) => {
      log(`\n  ✅ FOUND via: "${selector}" (count=${count})`);
      details.forEach((d) => {
        log(`     tag=${d.tag} text="${d.text}" disabled=${d.disabled}`);
        log(`     HTML: ${d.html}`);
      });
    });
  }

  return findings;
}

async function main() {
  if (!process.env["BC_PARKS_LOGIN"]) {
    console.error("BC_PARKS_LOGIN not set");
    process.exit(1);
  }

  log("=".repeat(60));
  log("BC Parks Booking Flow Deep-Dive");
  log("=".repeat(60));

  const browser = await chromium.launch({ headless: false, slowMo: 200 });
  const page = await browser.newPage();

  try {
    // 1. Login
    await login(page);
    await shot(page, "01-after-login");

    // 2. Navigate to search page
    log("\n[2/7] Navigating to campsite search...");
    await page.locator("#reservations").click();
    await page.waitForLoadState("networkidle");
    log(`  URL: ${page.url()}`);
    await shot(page, "02-search-home");

    // Scroll down to find the search form
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(500);
    await shot(page, "02b-search-home-scrolled");

    // 3. Date picker interaction
    await interactWithDatePicker(page);

    // 4. Tent count
    await interactWithTentCount(page);

    // 5. Click Search
    const resultsUrl = await clickSearch(page);
    log(`\n  Results URL: ${resultsUrl}`);

    // 6. Try to find Porpoise Bay in results
    log("\n[6/7] Looking for campground in results...");
    await page.waitForTimeout(1000);
    await shot(page, "06-results");

    const campgroundLink = page
      .getByText(/porpoise bay/i)
      .or(page.getByRole("link", { name: /porpoise bay/i }))
      .first();

    if (await campgroundLink.isVisible().catch(() => false)) {
      log("  Found Porpoise Bay — clicking...");
      await campgroundLink.click();
      await page.waitForLoadState("networkidle");
      log(`  Campground URL: ${page.url()}`);
      await shot(page, "06b-campground-page");

      // 7. Find reserve button
      await findReserveButton(page);
      await shot(page, "07-reserve-button-area");
    } else {
      log("  ⚠️ Porpoise Bay not found in results — checking what's visible");
      const resultsText = await page.evaluate(() => document.body.innerText.slice(0, 2000));
      log(`  Page text preview:\n${resultsText.split("\n").slice(0, 30).map((l: string) => "    " + l).join("\n")}`);
      await shot(page, "06-no-campground");

      // Still try to find Reserve button on this page
      await findReserveButton(page);
    }

    // Save summary
    const summary = {
      loginSelectors: {
        cookieConsent: "#login-cookie-consent",
        email: 'input[type="email"] or input[formcontrolname="email"]',
        password: "#password",
        submit: "#loginButton",
      },
      bookingFlow: {
        startUrl: `${BASE_URL}/login`,
        afterLoginUrl: `${BASE_URL}/account`,
        searchUrl: `${BASE_URL}/` ,
        resultsUrl,
        note: "Flow: login → /account → click #reservations → / → set dates → Search → browse results → campground → campsite → Reserve",
      },
      currentPageUrl: page.url(),
    };

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(`${OUTPUT_DIR}/booking-flow-summary.json`, JSON.stringify(summary, null, 2));
    log("\n💾 Summary saved to booking-flow-summary.json");

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    log("\n🔍 Closing browser.");
    await browser.close();
  }
}

main().catch(console.error);
