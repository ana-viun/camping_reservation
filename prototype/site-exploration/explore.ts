/**
 * BC Parks Site Exploration Spike
 *
 * Walks through the full booking flow to discover:
 *   1. Exact DOM selectors for login, search, date picker, tent count, campsite, Reserve
 *   2. Whether the Reserve button is disabled or absent before 7am
 *   3. URL structure — can we deep-link to a campsite directly?
 *   4. Whether any virtual waiting room appears at 7am
 *
 * Outputs: screenshots + findings.json + console report
 *
 * Usage:
 *   cd prototype
 *   npm install
 *   npx playwright install chromium
 *   npx tsx --env-file=../.env site-exploration/explore.ts
 *
 * Credentials in ../.env:
 *   BC_PARKS_LOGIN=your@email.com
 *   BC_PARKS_PASSWORD=yourpassword
 *
 * Edit EXPLORE_CONFIG below to target a real campground you know:
 */

import { chromium, type Page, type Locator } from "playwright";
import * as fs from "fs";
import * as path from "path";

// ─── Config ───────────────────────────────────────────────────────────────────

const EXPLORE_CONFIG = {
  // A real campground name to search for during exploration
  // Change this to a campground you know exists on the site
  campgroundQuery: "Porpoise Bay",
  // Arrival/departure dates to try selecting (adjust to ~3 months out)
  arrivalDate: "2026-08-25",
  departureDate: "2026-08-27",
  // Tent count to try
  tents: 1,
  // Campsite number/ID to look for (set to empty string to skip)
  campsiteId: "",
  // Where to save screenshots and findings
  outputDir: "./site-exploration/output",
};

const BASE_URL = "https://camping.bcparks.ca";

// ─── Helpers ─────────────────────────────────────────────────────────────────

let screenshotIndex = 0;

async function shot(page: Page, label: string): Promise<string> {
  const dir = EXPLORE_CONFIG.outputDir;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filename = path.join(dir, `${String(screenshotIndex++).padStart(2, "0")}-${label}.png`);
  await page.screenshot({ path: filename, fullPage: true });
  log(`📸 Screenshot: ${filename}`);
  return filename;
}

function log(msg: string) {
  console.log(`[${new Date().toTimeString().split(" ")[0]}] ${msg}`);
}

interface ElementInfo {
  tag: string;
  role: string;
  name: string;
  placeholder: string;
  text: string;
  disabled: boolean;
  visible: boolean;
  selector: string;
  id: string;
  classes: string;
}

async function dumpInteractiveElements(page: Page, label: string): Promise<ElementInfo[]> {
  log(`\n── ${label} — Interactive Elements ──────────────────────`);

  const elements = await page.evaluate((): ElementInfo[] => {
    const selector = "button, a[href], input, select, [role='button'], [role='link']";
    const els = Array.from(document.querySelectorAll(selector));

    return els
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0; // visible
      })
      .slice(0, 50) // cap at 50
      .map((el): ElementInfo => ({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role") ?? "",
        name: el.getAttribute("aria-label") ?? (el as HTMLElement).innerText?.slice(0, 60) ?? "",
        placeholder: (el as HTMLInputElement).placeholder ?? "",
        text: (el as HTMLElement).innerText?.slice(0, 60).trim() ?? "",
        disabled: (el as HTMLButtonElement).disabled ?? el.hasAttribute("disabled"),
        visible: true,
        selector: el.id ? `#${el.id}` : el.getAttribute("data-testid") ? `[data-testid="${el.getAttribute("data-testid")}"]` : "",
        id: el.id ?? "",
        classes: el.className?.slice(0, 80) ?? "",
      }));
  });

  elements.forEach((el) => {
    const state = el.disabled ? "🔴 disabled" : "🟢 enabled";
    const label = el.name || el.text || el.placeholder;
    if (label) {
      log(`  ${state} [${el.tag}${el.role ? "/" + el.role : ""}] "${label}" ${el.id ? `id="${el.id}"` : ""}`);
    }
  });

  return elements;
}

async function findReserveButton(page: Page): Promise<{
  found: boolean;
  disabled: boolean | null;
  strategy: string;
  note: string;
}> {
  log("\n🎯 Searching for Reserve button...");

  const strategies = [
    { locator: page.getByRole("button", { name: /reserve/i }), name: 'getByRole button name=/reserve/i' },
    { locator: page.getByRole("link", { name: /reserve/i }), name: 'getByRole link name=/reserve/i' },
    { locator: page.locator("button:has-text('Reserve')"), name: "button:has-text('Reserve')" },
    { locator: page.locator("[class*='reserve'], [id*='reserve']"), name: "[class/id*='reserve']" },
    { locator: page.getByText(/reserve/i), name: "getByText(/reserve/i)" },
  ];

  for (const { locator, name } of strategies) {
    const count = await locator.count();
    if (count > 0) {
      const first = locator.first();
      const isDisabled = await first.isDisabled();
      const isVisible = await first.isVisible();
      const tagName = await first.evaluate((el) => el.tagName.toLowerCase());
      const outerHTML = await first.evaluate((el) => el.outerHTML.slice(0, 200));

      log(`  ✅ FOUND via: ${name}`);
      log(`     count=${count}, disabled=${isDisabled}, visible=${isVisible}`);
      log(`     tag=${tagName}`);
      log(`     HTML preview: ${outerHTML}`);

      return {
        found: true,
        disabled: isDisabled,
        strategy: name,
        note: `count=${count}, visible=${isVisible}, HTML=${outerHTML}`,
      };
    }
  }

  log("  ❌ No Reserve button found on this page");
  return { found: false, disabled: null, strategy: "", note: "Not found on page" };
}

interface Findings {
  timestamp: string;
  baseUrl: string;
  loginUrl: string;
  postLoginUrl: string;
  urlStructure: Record<string, string>;
  loginSelectors: Record<string, string>;
  searchSelectors: Record<string, string>;
  datePickerType: string;
  tentCountType: string;
  campsiteListType: string;
  reserveButton: {
    found: boolean;
    disabled: boolean | null;
    strategy: string;
    note: string;
  };
  openQuestions: string[];
  screenshots: string[];
}

// ─── Main Flow ────────────────────────────────────────────────────────────────

async function main() {
  const email = process.env["BC_PARKS_LOGIN"];
  const password = process.env["BC_PARKS_PASSWORD"];
  if (!email || !password) {
    console.error("ERROR: BC_PARKS_LOGIN and BC_PARKS_PASSWORD must be set in .env");
    process.exit(1);
  }

  const findings: Findings = {
    timestamp: new Date().toISOString(),
    baseUrl: BASE_URL,
    loginUrl: "",
    postLoginUrl: "",
    urlStructure: {},
    loginSelectors: {},
    searchSelectors: {},
    datePickerType: "unknown",
    tentCountType: "unknown",
    campsiteListType: "unknown",
    reserveButton: { found: false, disabled: null, strategy: "", note: "" },
    openQuestions: [],
    screenshots: [],
  };

  log("=".repeat(60));
  log("BC Parks Site Exploration Spike");
  log("=".repeat(60));

  const browser = await chromium.launch({ headless: false, slowMo: 300 });
  const page = await browser.newPage();

  try {
    // ── Step 1: Login ─────────────────────────────────────────────────────────

    log("\n[1/6] Login flow");
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    findings.loginUrl = page.url();
    findings.screenshots.push(await shot(page, "01-login-page"));

    await dumpInteractiveElements(page, "Login Page");

    // Try to fill login form
    try {
      // Step 0: Dismiss cookie consent if present (blocks the login form)
      const cookieConsent = page.locator('#login-cookie-consent, #consentButton').first();
      if (await cookieConsent.isVisible().catch(() => false)) {
        log("  Cookie consent visible — clicking 'I consent'...");
        await cookieConsent.click();
        await page.waitForTimeout(1000);
        findings.loginSelectors["cookieConsent"] = `#login-cookie-consent — must click before login form appears`;
      }

      // Use specific selectors discovered from DOM inspection:
      // - Email: Angular Material input with formcontrolname="email" or type="email"
      // - Password: id="password" (avoids ambiguity with "Show password" button)
      // - Submit: id="loginButton"
      const emailField = page.locator('input[type="email"], input[formcontrolname="email"]').first();
      const passwordField = page.locator('#password');

      const emailFieldId = await emailField.getAttribute("id") ?? await emailField.getAttribute("formcontrolname") ?? "unknown";
      findings.loginSelectors["emailField"] = `input[type="email"] or input[formcontrolname="email"] — id/formcontrolname: "${emailFieldId}"`;
      findings.loginSelectors["passwordField"] = `#password — direct id selector`;
      findings.loginSelectors["submitButton"] = `#loginButton`;

      await emailField.fill(email);
      await passwordField.fill(password);

      const loginButton = page.locator('#loginButton');
      await loginButton.click();

      await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 20_000 });
      log(`✅ Login succeeded. URL: ${page.url()}`);
    } catch (e) {
      log(`⚠️  Login attempt failed: ${e}`);
      findings.openQuestions.push("Login selectors need manual inspection — auto-detection failed");
      // Don't give up — take a screenshot to see what happened
    }

    findings.postLoginUrl = page.url();
    findings.urlStructure["afterLogin"] = page.url();
    findings.screenshots.push(await shot(page, "02-after-login"));
    await dumpInteractiveElements(page, "After Login");

    // ── Step 2: Navigate to the Reservations home page first ─────────────────

    log(`\n[2/6] Navigating to Reservations home and searching for campground`);

    // Navigate to reservations home if we're not there already
    if (!page.url().includes("/create-booking") && !page.url().includes("/reservations")) {
      const reservationsLink = page.locator('#reservations, a[href*="create-booking"], a[href*="reservation"]').first();
      if (await reservationsLink.isVisible().catch(() => false)) {
        await reservationsLink.click();
        await page.waitForLoadState("networkidle");
        log(`  Navigated to: ${page.url()}`);
      } else {
        // Direct navigation fallback
        await page.goto(`${BASE_URL}/create-booking`, { waitUntil: "networkidle" });
        log(`  Direct navigate to: ${page.url()}`);
      }
    }

    findings.urlStructure["reservationsPage"] = page.url();
    findings.screenshots.push(await shot(page, "03-reservations-home"));
    await dumpInteractiveElements(page, "Reservations Home");

    // Look for search input — use a more specific locator (Angular inputs, not container roles)
    const searchInput = page.locator('input[type="search"], input[placeholder*="park" i], input[placeholder*="camp" i], input[aria-label*="search" i], input[aria-label*="park" i], mat-form-field input').first();

    const searchCount = await searchInput.count();
    if (searchCount > 0) {
      log(`  Found search input`);
      await searchInput.fill(EXPLORE_CONFIG.campgroundQuery);
      findings.searchSelectors["searchInput"] = "input[type=search] or Angular mat-form-field input — specific input selector";

      // Wait for autocomplete or results
      await page.waitForTimeout(2000);
      findings.screenshots.push(await shot(page, "04-search-results"));
      await dumpInteractiveElements(page, "Search Results");

      // Try clicking first autocomplete result
      const firstResult = page
        .getByRole("option")
        .or(page.locator("mat-option, [class*='autocomplete'] li, [class*='suggestion']"))
        .first();

      if (await firstResult.isVisible().catch(() => false)) {
        const resultText = await firstResult.textContent();
        log(`  Clicking first result: "${resultText}"`);
        await firstResult.click();
        await page.waitForLoadState("networkidle");
        findings.urlStructure["afterCampgroundSelect"] = page.url();
        findings.screenshots.push(await shot(page, "05-campground-page"));
      } else {
        await searchInput.press("Enter");
        await page.waitForLoadState("networkidle");
        findings.urlStructure["afterSearch"] = page.url();
        findings.screenshots.push(await shot(page, "05-search-entered"));
      }
    } else {
      log("  No search input found — taking screenshot of current page");
      findings.openQuestions.push("Campground search input not found — check screenshots");
      findings.screenshots.push(await shot(page, "04-no-search"));
    }

    // ── Step 3: Date picker ───────────────────────────────────────────────────

    log("\n[3/6] Probing date picker");
    await dumpInteractiveElements(page, "Campground Page");

    // Detect date picker type
    const dateInputs = page.locator('input[type="date"], input[placeholder*="date"], input[placeholder*="Date"]');
    const calendarButtons = page.locator('[class*="calendar"], [class*="datepicker"], [class*="date-picker"]');
    const dateInputCount = await dateInputs.count();
    const calendarCount = await calendarButtons.count();

    if (dateInputCount > 0) {
      findings.datePickerType = "native date input (input[type=date])";
      log(`  Date picker type: native input (count=${dateInputCount})`);
    } else if (calendarCount > 0) {
      findings.datePickerType = "calendar widget (click-based)";
      log(`  Date picker type: calendar widget (count=${calendarCount})`);
    } else {
      findings.datePickerType = "unknown — manual inspection needed";
      findings.openQuestions.push("Date picker type not determinable from DOM — needs manual inspection");
      log("  Date picker type: unknown");
    }

    findings.screenshots.push(await shot(page, "05-date-picker-area"));

    // ── Step 4: Tent / party size ─────────────────────────────────────────────

    log("\n[4/6] Probing tent/party size selector");

    const tentSelect = page.locator('select[name*="tent"], select[name*="party"], select[name*="count"]');
    const tentStepper = page.locator('[class*="stepper"], [class*="counter"], [aria-label*="tent"], [aria-label*="party"]');
    const tentRadio = page.locator('input[type="radio"][name*="tent"]');

    if (await tentSelect.count() > 0) {
      findings.tentCountType = "dropdown select";
    } else if (await tentStepper.count() > 0) {
      findings.tentCountType = "stepper/counter buttons (+/-)";
    } else if (await tentRadio.count() > 0) {
      findings.tentCountType = "radio buttons";
    } else {
      findings.tentCountType = "unknown — manual inspection needed";
      findings.openQuestions.push("Tent/party size UI not found — needs manual inspection");
    }
    log(`  Tent selector type: ${findings.tentCountType}`);

    // ── Step 5: Campsite list and Reserve button ──────────────────────────────

    log("\n[5/6] Looking for campsite list and Reserve button");

    // Check for campsite list/map
    const campsiteItems = page.locator(
      '[class*="campsite"], [class*="site-"], [data-testid*="campsite"]'
    );
    const campsiteCount = await campsiteItems.count();
    if (campsiteCount > 0) {
      findings.campsiteListType = `list/grid (${campsiteCount} items found)`;
    } else {
      const mapCanvas = page.locator("canvas, [class*='map']");
      if (await mapCanvas.count() > 0) {
        findings.campsiteListType = "map-based picker";
      } else {
        findings.campsiteListType = "unknown — may require date selection first";
        findings.openQuestions.push("Campsite list not visible — may only appear after date selection");
      }
    }
    log(`  Campsite list type: ${findings.campsiteListType}`);

    findings.reserveButton = await findReserveButton(page);
    findings.screenshots.push(await shot(page, "06-campsite-area"));

    // ── Step 6: URL structure analysis ───────────────────────────────────────

    log("\n[6/6] URL structure analysis");
    log(`  All captured URLs:`);
    Object.entries(findings.urlStructure).forEach(([k, v]) => log(`    ${k}: ${v}`));

    // Check if URL contains campsite/date params (deep-link possibility)
    const currentUrl = page.url();
    const hasDateParams = currentUrl.includes("arrival") || currentUrl.includes("date") || currentUrl.includes("start");
    const hasCampsiteParam = currentUrl.includes("campsite") || currentUrl.includes("site");
    log(`  URL has date params: ${hasDateParams}`);
    log(`  URL has campsite param: ${hasCampsiteParam}`);

    if (hasDateParams || hasCampsiteParam) {
      findings.urlStructure["deepLinkPossible"] = "YES — URL contains booking params";
    } else {
      findings.urlStructure["deepLinkPossible"] = "MAYBE — URL params not visible yet";
      findings.openQuestions.push("Deep-link URL structure unclear — check URL after selecting dates and campsite");
    }

    findings.screenshots.push(await shot(page, "07-final-state"));

  } catch (err) {
    log(`\n💥 Exploration error: ${err}`);
    findings.openQuestions.push(`Exploration aborted: ${err}`);
    await shot(page, "error-state");
  } finally {
    // Save findings
    const findingsPath = path.join(EXPLORE_CONFIG.outputDir, "findings.json");
    fs.mkdirSync(EXPLORE_CONFIG.outputDir, { recursive: true });
    fs.writeFileSync(findingsPath, JSON.stringify(findings, null, 2));
    log(`\n💾 Findings saved to: ${findingsPath}`);

    // Print summary
    log("\n" + "=".repeat(60));
    log("EXPLORATION SUMMARY");
    log("=".repeat(60));
    log(`Login URL:          ${findings.loginUrl}`);
    log(`Post-login URL:     ${findings.postLoginUrl}`);
    log(`Date picker type:   ${findings.datePickerType}`);
    log(`Tent selector type: ${findings.tentCountType}`);
    log(`Campsite list type: ${findings.campsiteListType}`);
    log(`Reserve button:     ${findings.reserveButton.found ? `FOUND — disabled=${findings.reserveButton.disabled}` : "NOT FOUND on this page"}`);
    if (findings.reserveButton.found) {
      log(`  Strategy: ${findings.reserveButton.strategy}`);
    }
    log(`\nOpen questions (${findings.openQuestions.length}):`);
    findings.openQuestions.forEach((q, i) => log(`  ${i + 1}. ${q}`));
    log("=".repeat(60));

    log("\n🔍 Exploration complete. Closing browser.");
    await browser.close();
  }
}

main().catch(console.error);
