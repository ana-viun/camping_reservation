/**
 * browser.ts — All Playwright browser automation logic.
 *
 * Functions:
 *   launchBrowser()        — launch Chromium in headful mode
 *   login()                — FR-3: log into camping.bcparks.ca
 *   fillSearchForm()       — FR-4: homepage search form → captures results URL
 *   drillIntoList()        — FR-5: list view → mapLink → expand with loadMore
 *   preStageSite()         — FR-6: find campsite row → Details → reserve button
 *   initAdditionalTab()    — FR-5b: open new tab → results URL → drill-in → pre-stage
 *
 * All confirmed selectors are from live prototype testing (2026-05-25).
 */

import { chromium, type Browser, type BrowserContext, type Page, type Locator } from "playwright";
import { log } from "./logger.js";
import { setDates } from "./calendar.js";
import type { Config } from "./config.js";

const BASE_URL = "https://camping.bcparks.ca";

// ── Launch ─────────────────────────────────────────────────────────────────────

export interface BrowserHandle {
  browser:  Browser;
  context:  BrowserContext;
}

export async function launchBrowser(): Promise<BrowserHandle> {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  return { browser, context };
}

// ── FR-3: Login ────────────────────────────────────────────────────────────────

export async function login(page: Page, cfg: Config): Promise<void> {
  try {
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  } catch {
    console.error("Error: Could not reach camping.bcparks.ca. Check your internet connection.");
    process.exit(1);
  }

  // Dismiss cookie consent dialog (required before the login form is visible)
  const cookieBtn = page.locator("#login-cookie-consent");
  const hasCookieDialog = await cookieBtn.isVisible({ timeout: 3_000 }).catch(() => false);
  if (hasCookieDialog) {
    await cookieBtn.click();
    await page.waitForTimeout(3_000); // wait for form animation
  }

  // Fill credentials
  await page.locator('input[type="email"]').first().fill(cfg.login);
  await page.locator("#password").fill(cfg.password);
  await page.locator("#loginButton").click();

  // Wait for redirect away from /login (successful login lands on /account)
  const redirected = await page
    .waitForURL((url) => !url.toString().includes("/login"), { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);

  if (!redirected) {
    console.error("Error: Login failed. Check BC_PARKS_LOGIN and BC_PARKS_PASSWORD in .env.");
    process.exit(1);
  }

  log("✅ Logged in successfully.");
}

// ── FR-4: Search Form & Initial Results Load ───────────────────────────────────

/**
 * Navigate to the homepage, fill in the search form (park, dates, tent count),
 * click Search, and return the results page URL (used to initialize additional tabs).
 */
export async function fillSearchForm(page: Page, cfg: Config): Promise<string> {
  // Navigate to homepage search form via nav link
  await page.locator("#reservations").click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800);

  // ── Park autocomplete ──────────────────────────────────────────────────────
  const parkInput = page.locator("#park-autocomplete-input");
  await parkInput.waitFor({ state: "visible", timeout: 10_000 });
  await parkInput.click();
  await parkInput.clear();
  await parkInput.fill(cfg.campName);
  await page.waitForTimeout(2_000); // wait for autocomplete dropdown

  const opts = await page.locator("mat-option").all();
  if (opts.length === 0) {
    console.error(
      `Error: No autocomplete match for '${cfg.campName}'. Check CAMP_NAME in .env.`
    );
    process.exit(1);
  }
  await opts[0]!.click();
  await page.waitForTimeout(400);

  // ── Arrival / departure dates via calendar ─────────────────────────────────
  await setDates(page, cfg.startMonth, cfg.startDay, cfg.endMonth, cfg.endDay);

  // ── Tent count ─────────────────────────────────────────────────────────────
  // Wait for the page to settle after the calendar closes (overlays animate out)
  await page.waitForTimeout(800);

  const tentLabel = cfg.tentCount === 1 ? "1 Tent" : "2 Tents";

  // Click the mat-select to open the dropdown
  await page.locator("mat-select#equipment-field").click();

  // Wait for mat-option elements to appear in the DOM (they render inside a CDK overlay)
  await page.waitForSelector("mat-option", { state: "visible", timeout: 5_000 });

  // Use page.evaluate() to click the matching option — bypasses CDK overlay interception
  const tentClicked = await page.evaluate(function (label: string) {
    const options = Array.from(document.querySelectorAll("mat-option"));
    const match = options.find(function (el) {
      return (el as HTMLElement).innerText?.trim() === label;
    }) as HTMLElement | undefined;
    if (match) {
      match.click();
      return true;
    }
    // Fallback: partial match (case-insensitive)
    const fallback = options.find(function (el) {
      return (el as HTMLElement).innerText?.toLowerCase().includes(label.toLowerCase());
    }) as HTMLElement | undefined;
    if (fallback) {
      fallback.click();
      return true;
    }
    return false;
  }, tentLabel);

  if (!tentClicked) {
    log(`⚠️  Could not find "${tentLabel}" option in equipment dropdown — proceeding with default.`);
  }
  await page.waitForTimeout(300);

  // ── Search ─────────────────────────────────────────────────────────────────
  await page.locator("#actionSearch").click();

  // Wait for results page to load (list-view-button is the reliable signal)
  const loaded = await page
    .locator("#list-view-button")
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);

  if (!loaded) {
    console.error(
      "Error: Results page did not load. The site may be slow or CAMP_ID/MAP_ID may be wrong."
    );
    process.exit(1);
  }

  const resultsUrl = page.url();
  log("✅ Search complete. Results page loaded.");
  return resultsUrl;
}

// ── FR-5: Campsite List Drill-In ───────────────────────────────────────────────

/**
 * Switch to list view, drill into the campground-level campsite list, and
 * expand it fully by clicking #loadMoreButton until it disappears.
 */
export async function drillIntoList(page: Page, tabN: number): Promise<void> {
  // Switch to list view
  await page.locator("#list-view-button").click();
  await page.waitForTimeout(1_500);

  // Drill into campground-level list (park-level → campground-level)
  const mapLinkBtn = page.locator("#mapLink-button-0");
  const hasMapLink = await mapLinkBtn.isVisible({ timeout: 5_000 }).catch(() => false);
  if (!hasMapLink) {
    console.error("Error: Could not find campground entry in list. Check CAMP_ID/MAP_ID in .env.");
    process.exit(1);
  }
  await mapLinkBtn.click();
  await page.waitForTimeout(2_000);

  // Expand the full campsite list by clicking "Load more" until it disappears
  const loadMore = page.locator("#loadMoreButton");
  let clicks = 0;
  while (clicks < 30) {
    const visible = await loadMore.isVisible().catch(() => false);
    if (!visible) break;
    await loadMore.click();
    await page.waitForTimeout(1_000);
    clicks++;
  }

  if (clicks === 30) {
    log(`⚠️  Stopped expanding list after 30 clicks. (tab ${tabN})`);
  } else {
    log(`✅ Campsite list fully expanded. (tab ${tabN})`);
  }
}

// ── FR-6: Target Campsite Pre-Staging ─────────────────────────────────────────

export interface PreStagedTab {
  page:        Page;
  siteNumber:  number;
  tabN:        number;
  reserveBtn:  Locator;
}

/**
 * Find the campsite row matching siteNumber (exact match, not substring),
 * click its Details span, wait for .reserve-button, and return a locator to it.
 *
 * Returns null and prints a warning if the site is not found or the button
 * does not appear — does NOT exit.
 *
 * Strategy: walk UP from each "Details" text node, checking each ancestor's
 * leaf text nodes for an exact match to the target site number. This avoids
 * depending on specific CSS class names for the row container.
 */
export async function preStageSite(
  page: Page,
  siteNumber: number,
  tabN: number
): Promise<PreStagedTab | null> {
  const siteStr = String(siteNumber);

  const coords = await page.evaluate(function (targetSite: string) {
    // Walk all text nodes in the page looking for "Details"
    const outerWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null;

    while ((node = outerWalker.nextNode()) !== null) {
      if (node.textContent?.trim() !== "Details") continue;

      const detailsSpan = node.parentElement as HTMLElement | null;
      if (!detailsSpan) continue;
      const spanRect = detailsSpan.getBoundingClientRect();
      if (spanRect.width === 0 || spanRect.height === 0) continue; // not visible

      // Walk UP from detailsSpan to find an ancestor that contains the site number
      // as an exact-match text node (not a substring).
      let ancestor: HTMLElement | null = detailsSpan.parentElement;
      for (let depth = 0; depth < 10; depth++) {
        if (!ancestor) break;

        // Avoid going all the way up to <body> or full-page containers
        const aRect = ancestor.getBoundingClientRect();
        if (aRect.height > window.innerHeight * 0.8) break; // too large to be a row

        // Scan all text nodes within this ancestor for exact site number match
        const innerWalker = document.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT);
        let innerNode: Node | null;
        while ((innerNode = innerWalker.nextNode()) !== null) {
          if (innerNode === node) continue; // skip the "Details" node itself
          if (innerNode.textContent?.trim() !== targetSite) continue;

          // Verify the text node's parent is visible
          const numEl = innerNode.parentElement as HTMLElement | null;
          if (!numEl) continue;
          const numRect = numEl.getBoundingClientRect();
          if (numRect.width === 0) continue;

          // Exact site number match found in the same row → click the Details span
          detailsSpan.scrollIntoView({ block: "center" });
          // Re-read rect after scroll
          const freshRect = detailsSpan.getBoundingClientRect();
          return {
            found: true,
            x: freshRect.left + freshRect.width / 2,
            y: freshRect.top + freshRect.height / 2,
          };
        }

        ancestor = ancestor.parentElement;
      }
    }

    return { found: false, x: 0, y: 0 };
  }, siteStr);

  if (!coords.found) {
    log(`⚠️  Campsite #${siteNumber} not found in list. Skipping tab ${tabN}.`);
    return null;
  }

  // Small settle time after scrollIntoView
  await page.waitForTimeout(300);

  // Click at the coordinates we found (already scrolled into view inside evaluate)
  await page.mouse.click(coords.x, coords.y);

  // Wait for .reserve-button to appear in the detail panel
  const reserveBtn = page.locator(".reserve-button").first();
  const appeared = await reserveBtn
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);

  if (!appeared) {
    log(
      `⚠️  Reserve button did not appear for campsite #${siteNumber}. Skipping tab ${tabN}.`
    );
    return null;
  }

  log(`✅ Pre-staged: Campsite #${siteNumber} — Reserve button visible. (tab ${tabN})`);
  return { page, siteNumber, tabN, reserveBtn };
}

// ── FR-5b: Additional Tab Initialization ──────────────────────────────────────

/**
 * Open a new tab in the same browser context, navigate to the results URL,
 * click Search to trigger campsite data loading, drill in, then pre-stage.
 *
 * Returns the PreStagedTab on success, or null if the tab fails to load.
 */
export async function initAdditionalTab(
  context: BrowserContext,
  resultsUrl: string,
  siteNumber: number,
  tabN: number
): Promise<PreStagedTab | null> {
  log(`🗂  Opening tab ${tabN} for campsite #${siteNumber}...`);

  const page = await context.newPage();

  try {
    await page.goto(resultsUrl, { waitUntil: "networkidle" });
  } catch {
    log(`⚠️  Tab ${tabN} (campsite #${siteNumber}) failed to navigate. Skipping this tab.`);
    await page.close().catch(() => null);
    return null;
  }

  // Click Search to trigger campsite availability data load
  await page.locator("#actionSearch").click();

  // Wait for results to load
  const loaded = await page
    .locator("#list-view-button")
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);

  if (!loaded) {
    log(
      `⚠️  Tab ${tabN} (campsite #${siteNumber}) failed to load results. Skipping this tab.`
    );
    await page.close().catch(() => null);
    return null;
  }

  // Drill into campsite list
  await drillIntoList(page, tabN);

  // Pre-stage the target campsite
  return await preStageSite(page, siteNumber, tabN);
}
