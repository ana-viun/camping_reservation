/**
 * Reserve Button Finder
 *
 * Gets all the way to a campsite booking page to document:
 *   1. What the Reserve button looks like
 *   2. Whether it's disabled, hidden, or absent before 7am
 *   3. The exact selector
 *   4. The full URL structure to reach it
 *
 * Strategy: Use today's default dates (already in the form), search for
 * Porpoise Bay, navigate through results to a specific campsite.
 *
 * Usage:
 *   cd prototype
 *   npx tsx --env-file=../.env site-exploration/explore-reserve-button.ts
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/reserve-button";
const CAMPGROUND = "Porpoise Bay";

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

async function login(page: Page) {
  const email = process.env["BC_PARKS_LOGIN"]!;
  const password = process.env["BC_PARKS_PASSWORD"]!;

  log("Logging in...");
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });

  const cookieBtn = page.locator("#login-cookie-consent");
  if (await cookieBtn.isVisible().catch(() => false)) {
    await cookieBtn.click();
    await page.waitForTimeout(800);
  }

  await page.locator('input[type="email"], input[formcontrolname="email"]').first().fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#loginButton").click();
  await page.waitForURL((url) => !url.toString().includes("/login"), { timeout: 15_000 });
  log(`  ✅ Logged in → ${page.url()}`);
}

async function main() {
  if (!process.env["BC_PARKS_LOGIN"]) {
    console.error("BC_PARKS_LOGIN not set"); process.exit(1);
  }

  log("=".repeat(60));
  log("Reserve Button Finder — BC Parks Sniper Prototype");
  log("=".repeat(60));

  const browser = await chromium.launch({ headless: false, slowMo: 300 });
  const page = await browser.newPage();

  const urls: Record<string, string> = {};

  try {
    // ── 1. Login ──────────────────────────────────────────────────────────────
    await login(page);

    // ── 2. Go to search ───────────────────────────────────────────────────────
    log("\n[2] Navigate to campsite search...");
    await page.locator("#reservations").click();
    await page.waitForLoadState("networkidle");
    urls["searchPage"] = page.url();

    // ── 3. Set park name ──────────────────────────────────────────────────────
    log(`\n[3] Selecting park: "${CAMPGROUND}"...`);

    // Scroll down to make the search form visible
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(500);
    await shot(page, "search-form");

    // Clear "All Parks" and type campground name
    const parkInput = page.locator("#park-autocomplete-input");
    await parkInput.click();
    await parkInput.selectAll?.();
    await parkInput.fill(""); // clear
    await parkInput.type(CAMPGROUND, { delay: 50 }); // type slowly to trigger autocomplete
    await page.waitForTimeout(1500); // wait for autocomplete dropdown

    await shot(page, "park-autocomplete-open");

    // Click the first matching option
    const option = page
      .locator("mat-option, .mat-option, [role='option']")
      .filter({ hasText: /porpoise bay/i })
      .first();

    if (await option.isVisible().catch(() => false)) {
      const optionText = await option.textContent();
      log(`  Clicking option: "${optionText?.trim()}"`);
      await option.click();
      await page.waitForTimeout(500);
    } else {
      log("  ⚠️ No autocomplete option visible — trying Enter");
      await parkInput.press("Enter");
      await page.waitForTimeout(500);
    }
    await shot(page, "park-selected");

    // ── 4. Set tent/equipment count ───────────────────────────────────────────
    log("\n[4] Setting equipment count to 1 tent...");
    const equipSelect = page.locator("#equipment-field");
    if (await equipSelect.isVisible().catch(() => false)) {
      await equipSelect.click();
      await page.waitForTimeout(500);
      await shot(page, "equipment-dropdown-open");

      // Click "1 Tent" option
      const tentOption = page
        .locator("mat-option, [role='option']")
        .filter({ hasText: /1 tent/i })
        .first();

      if (await tentOption.isVisible().catch(() => false)) {
        await tentOption.click();
        log("  Selected: 1 Tent");
      } else {
        // Just press Escape to close without changing
        await page.keyboard.press("Escape");
        log("  ⚠️ '1 Tent' option not visible — left as-is");
      }
    }
    await shot(page, "form-ready");

    // ── 5. Click Search ───────────────────────────────────────────────────────
    log("\n[5] Clicking Search...");
    const searchBtn = page.locator("#actionSearch");
    await searchBtn.click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    urls["resultsPage"] = page.url();
    log(`  Results URL: ${page.url()}`);
    await shot(page, "search-results");

    // Dump results page links
    const resultLinks = await page.evaluate(() =>
      Array.from(document.querySelectorAll("a, button"))
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && (el as HTMLElement).innerText?.trim().length > 2;
        })
        .slice(0, 40)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: (el as HTMLElement).innerText?.slice(0, 80).trim(),
          href: (el as HTMLAnchorElement).href ?? "",
          id: el.id,
          disabled: (el as HTMLButtonElement).disabled ?? false,
        }))
    );

    log("\n  Results page elements:");
    resultLinks.forEach((el) =>
      log(`  [${el.tag}${el.disabled ? " DISABLED" : ""}] "${el.text.replace(/\n/g, " ")}" ${el.href ? "→ " + el.href.slice(0, 80) : ""} ${el.id ? "id=" + el.id : ""}`)
    );

    // ── 6. Find campground in results ─────────────────────────────────────────
    log(`\n[6] Finding "${CAMPGROUND}" in results...`);

    // Try multiple strategies
    const campgroundLink = page
      .getByText(/porpoise bay/i)
      .or(page.getByRole("link", { name: /porpoise bay/i }))
      .or(page.locator("[class*='park-name'], [class*='campground-name']").filter({ hasText: /porpoise bay/i }))
      .first();

    if (await campgroundLink.isVisible().catch(() => false)) {
      log(`  Found! Clicking...`);
      await campgroundLink.click();
      await page.waitForLoadState("networkidle");
      urls["campgroundPage"] = page.url();
      log(`  Campground URL: ${page.url()}`);
      await shot(page, "campground-page");
    } else {
      log(`  ⚠️ "${CAMPGROUND}" not visible — checking page text`);
      const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 3000));
      log("  Page text:");
      bodyText.split("\n").slice(0, 40).forEach((l) => log("    " + l));
      await shot(page, "results-no-campground");
    }

    // ── 7. Find Reserve button wherever we are ────────────────────────────────
    log("\n[7] Searching for Reserve button on current page...");
    log(`  Current URL: ${page.url()}`);
    await shot(page, "reserve-button-search");

    // Comprehensive Reserve button search
    const reserveBtnInfo = await page.evaluate(() => {
      const exclude = (el: Element) => {
        const text = (el as HTMLElement).innerText ?? el.textContent ?? "";
        return text.toLowerCase().includes("all rights") || text.toLowerCase().includes("copyright");
      };

      const results: Array<{
        found: boolean;
        selector: string;
        count: number;
        details: Array<{
          tag: string;
          text: string;
          disabled: boolean;
          hasDisabledAttr: boolean;
          ariaDisabled: string;
          classes: string;
          id: string;
          html: string;
        }>;
      }> = [];

      const strategies = [
        { sel: 'button:has-text("Reserve")', name: 'button:has-text("Reserve")' },
        { sel: 'a:has-text("Reserve")', name: 'a:has-text("Reserve")' },
        { sel: '[class*="reserve-btn"], [class*="reserveBtn"]', name: '[class*reserve-btn]' },
        { sel: '[id*="reserve" i]', name: '[id*=reserve]' },
        { sel: 'button:has-text("Book now"), button:has-text("Add to cart"), button:has-text("Select")', name: "Book/Add/Select" },
        { sel: 'button[disabled]', name: "disabled buttons" },
        { sel: '[aria-disabled="true"]', name: "aria-disabled buttons" },
      ];

      strategies.forEach(({ sel, name }) => {
        try {
          const els = Array.from(document.querySelectorAll(sel)).filter((el) => !exclude(el));
          if (els.length > 0) {
            results.push({
              found: true,
              selector: name,
              count: els.length,
              details: els.slice(0, 5).map((el) => ({
                tag: el.tagName.toLowerCase(),
                text: ((el as HTMLElement).innerText ?? "").slice(0, 80).trim().replace(/\n/g, " "),
                disabled: (el as HTMLButtonElement).disabled ?? false,
                hasDisabledAttr: el.hasAttribute("disabled"),
                ariaDisabled: el.getAttribute("aria-disabled") ?? "",
                classes: el.className?.slice(0, 100) ?? "",
                id: el.id ?? "",
                html: el.outerHTML.slice(0, 300),
              })),
            });
          }
        } catch (_) { /* ignore */ }
      });

      return results;
    });

    if (reserveBtnInfo.length === 0) {
      log("  ❌ No Reserve/Book button found — need to navigate deeper into campsite");
      log("  → Try clicking a specific campsite from the campground page");
    } else {
      reserveBtnInfo.forEach(({ selector, count, details }) => {
        log(`\n  ✅ "${selector}" (count=${count}):`);
        details.forEach((d) => {
          log(`     [${d.tag}] "${d.text}"`);
          log(`     disabled=${d.disabled} | hasDisabledAttr=${d.hasDisabledAttr} | aria-disabled="${d.ariaDisabled}"`);
          log(`     id="${d.id}" classes="${d.classes.slice(0, 60)}"`);
          log(`     HTML: ${d.html.slice(0, 200)}`);
        });
      });
    }

    // Try to find and click a specific campsite link
    log("\n[7b] Looking for individual campsite links...");
    const siteLinks = await page.evaluate(() =>
      Array.from(document.querySelectorAll("a[href*='site'], a[href*='campsite'], [class*='site-'] a, [class*='campsite'] a"))
        .slice(0, 10)
        .map((el) => ({
          text: (el as HTMLElement).innerText?.slice(0, 60).trim() ?? "",
          href: (el as HTMLAnchorElement).href ?? "",
        }))
    );

    if (siteLinks.length > 0) {
      log("  Found site links:");
      siteLinks.forEach((l) => log(`    "${l.text}" → ${l.href}`));

      // Click the first one
      log("  Clicking first site link...");
      await page.goto(siteLinks[0]!.href, { waitUntil: "networkidle" });
      urls["campsitePage"] = page.url();
      log(`  Campsite URL: ${page.url()}`);
      await shot(page, "campsite-page");

      // Search for Reserve button again
      log("\n  Reserve button on campsite page:");
      const sitePageBtn = await page.evaluate(() => {
        const reserve = document.querySelector('button[id*="reserve" i], button:has-text("Reserve"), a:has-text("Reserve")');
        return reserve ? {
          found: true,
          tag: reserve.tagName.toLowerCase(),
          text: (reserve as HTMLElement).innerText?.slice(0, 80) ?? "",
          disabled: (reserve as HTMLButtonElement).disabled ?? false,
          ariaDisabled: reserve.getAttribute("aria-disabled") ?? "",
          id: reserve.id ?? "",
          html: reserve.outerHTML.slice(0, 300),
        } : { found: false, tag: "", text: "", disabled: false, ariaDisabled: "", id: "", html: "" };
      });

      if (sitePageBtn.found) {
        log(`  ✅ FOUND: [${sitePageBtn.tag}] "${sitePageBtn.text}"`);
        log(`     disabled=${sitePageBtn.disabled} | aria-disabled="${sitePageBtn.ariaDisabled}"`);
        log(`     HTML: ${sitePageBtn.html}`);
      } else {
        log("  ❌ Still no Reserve button — may need to scroll or interact further");
      }
    } else {
      log("  No site links found via CSS selectors");
    }

    // Final report
    log("\n" + "=".repeat(60));
    log("URL STRUCTURE SUMMARY");
    log("=".repeat(60));
    Object.entries(urls).forEach(([k, v]) => log(`  ${k}: ${v}`));
    log("=".repeat(60));

    // Save summary
    const summary = {
      timestamp: new Date().toISOString(),
      selectors: {
        login: {
          cookieConsent: "#login-cookie-consent",
          email: 'input[type="email"]',
          password: "#password",
          submit: "#loginButton",
        },
        search: {
          parkInput: "#park-autocomplete-input",
          arrivalDate: "#arrival-date-field (readonly, click to open calendar, formcontrolname='arrivalDate')",
          departureDate: "#departure-date-field (readonly, click to open calendar, formcontrolname='departureDate')",
          equipment: "mat-select#equipment-field",
          searchBtn: "#actionSearch",
        },
        datePickerNote: "Dates are READONLY inputs that open a calendar dialog on click. Must use calendar navigation (click month/day cells) rather than fill().",
      },
      urls,
    };

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(`${OUTPUT_DIR}/reserve-button-summary.json`, JSON.stringify(summary, null, 2));
    log("💾 Summary saved.");

  } catch (err) {
    log(`\n💥 Error: ${err}`);
    await shot(page, "error");
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
