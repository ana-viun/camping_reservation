/**
 * Reserve Button Final Hunt
 * Full flow → campground list → click Details on campsite → document .reserve-button
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/reserve-btn-final";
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
  log(`  ✅ Logged in → ${page.url()}`);
}

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Reserve Button Final Hunt");
    log("=".repeat(60));

    log("\n[1] Login...");
    await login(page);

    const today  = new Date();
    const future = new Date(today.getTime() + 30 * 86_400_000);
    const future1= new Date(today.getTime() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

    // Step 2: Deep-link and search for Rolley Lake
    log("\n[2] Navigate → search Rolley Lake...");
    const url = `${BASE_URL}/create-booking/results?` +
      `transactionLocationId=-${mapId}&resourceLocationId=-${campId}&mapId=-${mapId}` +
      `&searchTabGroupId=0&bookingCategoryId=0` +
      `&startDate=${fmt(future)}&endDate=${fmt(future1)}&nights=1` +
      `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
      `&searchTime=${encodeURIComponent(today.toISOString())}`;
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);

    const parkVal = await page.locator("#park-autocomplete-input").inputValue().catch(() => "");
    if (!parkVal.toLowerCase().includes("rolley")) {
      await page.locator("#park-autocomplete-input").clear();
      await page.locator("#park-autocomplete-input").fill("Rolley Lake");
      await page.waitForTimeout(2000);
      const opts = await page.locator("mat-option").all();
      if (opts.length > 0) await opts[0]!.click();
    }
    await page.locator("#actionSearch").click();
    await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });
    log("  ✅ Results loaded");

    // Step 3: List view → mapLink-button-0 → campground campsite list
    log("\n[3] List view → campground level...");
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(1500);
    await page.locator("#mapLink-button-0").click();
    await page.waitForTimeout(2000);
    await shot(page, "campsite-list");

    log(`  URL: ${page.url()}`);

    // Step 4: Document all campsite rows and their buttons
    log("\n[4] Campsite rows in list...");
    const campsiteRows = await page.evaluate(function() {
      // Find all rows that contain "Details" button — those are campsite rows
      const detailBtns = Array.from(document.querySelectorAll("button, a[href]"))
        .filter(function(el) {
          return (el as HTMLElement).innerText?.trim().toLowerCase() === "details";
        });
      return detailBtns.map(function(btn) {
        const row = btn.closest("tr, [class*='row'], [class*='item'], [class*='site'], div") as HTMLElement | null;
        return {
          btnTag: btn.tagName.toLowerCase(),
          btnId: btn.id,
          btnClasses: btn.className?.toString().slice(0, 80),
          rowText: row?.innerText?.trim().replace(/\n/g, " | ").slice(0, 100) ?? "NO ROW",
          rowClasses: row?.className?.toString().slice(0, 60) ?? "",
        };
      });
    });
    log(`  Campsite rows with Details button: ${JSON.stringify(campsiteRows, null, 2)}`);

    // Also look for campsite numbers directly
    const campsiteNumbers = await page.evaluate(function() {
      const result: Array<{ num: string; tag: string; cls: string; parentText: string }> = [];
      const allEls = document.querySelectorAll("*");
      for (const el of Array.from(allEls)) {
        const t = (el as HTMLElement).innerText ?? "";
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && el.children.length === 0 && /^\d{1,3}$/.test(t.trim())) {
          const parent = (el as HTMLElement).parentElement;
          result.push({
            num: t.trim(),
            tag: el.tagName.toLowerCase(),
            cls: el.className?.toString().slice(0, 40) ?? "",
            parentText: parent?.innerText?.trim().replace(/\n/g, " | ").slice(0, 80) ?? "",
          });
        }
      }
      return result.slice(0, 20);
    });
    log(`  Campsite number elements: ${JSON.stringify(campsiteNumbers, null, 2)}`);

    // Step 5: Click "Details" on first campsite
    log("\n[5] Clicking Details button...");
    const detailsBtn = page.locator("button, a").filter({ hasText: /^details$/i }).first();
    const detailsCount = await detailsBtn.count();
    log(`  Details buttons count: ${detailsCount}`);

    if (detailsCount > 0) {
      await detailsBtn.click();
      await page.waitForTimeout(2000);
      await shot(page, "after-details-click");
      log(`  URL: ${page.url()}`);

      // Look for .reserve-button
      const reserveCount = await page.locator(".reserve-button").count();
      log(`  .reserve-button count: ${reserveCount}`);

      if (reserveCount > 0) {
        const info = await page.locator(".reserve-button").first().evaluate(function(el: Element) {
          const rect = el.getBoundingClientRect();
          return {
            tag: el.tagName.toLowerCase(),
            text: (el as HTMLElement).innerText?.trim() ?? "",
            disabled: (el as HTMLButtonElement).disabled ?? false,
            ariaDisabled: el.getAttribute("aria-disabled") ?? "",
            ariaLabel: el.getAttribute("aria-label") ?? "",
            classes: el.className ?? "",
            id: el.id ?? "",
            visible: rect.width > 0 && rect.height > 0,
            outerHTML: el.outerHTML.slice(0, 600),
          };
        });
        log("\n  ===== .reserve-button FOUND =====");
        log(`  tag:           ${info.tag}`);
        log(`  text:          "${info.text}"`);
        log(`  disabled:      ${info.disabled}`);
        log(`  aria-disabled: "${info.ariaDisabled}"`);
        log(`  aria-label:    "${info.ariaLabel}"`);
        log(`  id:            "${info.id}"`);
        log(`  visible:       ${info.visible}`);
        log(`  classes:       ${info.classes}`);
        log(`\n  Full outerHTML:\n  ${info.outerHTML}`);
        await shot(page, "reserve-button-found");

        // Also look for ALL reserve-related buttons
        const allReserveRelated = await page.evaluate(function() {
          return Array.from(document.querySelectorAll("[class*='reserve'], [id*='reserve'], button"))
            .filter(function(el) {
              const t = (el as HTMLElement).innerText?.trim() ?? "";
              const r = el.getBoundingClientRect();
              return r.width > 0 && (t.toLowerCase().includes("reserv") || t.toLowerCase().includes("cart") || t.toLowerCase().includes("book"));
            })
            .map(function(el) {
              return {
                tag: el.tagName.toLowerCase(),
                id: el.id,
                text: (el as HTMLElement).innerText?.trim(),
                disabled: (el as HTMLButtonElement).disabled,
                html: el.outerHTML.slice(0, 300),
              };
            });
        });
        log("\n  All reserve-related buttons:");
        allReserveRelated.forEach(function(b) { log(`    ${JSON.stringify(b)}`); });

        // Try clicking the reserve button and observe what happens
        log("\n  Clicking .reserve-button to observe behavior...");
        await page.locator(".reserve-button").first().click({ force: true });
        await page.waitForTimeout(2000);
        await shot(page, "after-reserve-click");
        log(`  URL after click: ${page.url()}`);

        const afterClick = await page.evaluate(function() {
          return {
            url: window.location.href,
            errorText: Array.from(document.querySelectorAll("[class*='error'], [class*='alert'], [role='alert'], .mat-snack-bar"))
              .map(function(el) { return (el as HTMLElement).innerText?.trim(); })
              .filter(Boolean)
              .join(" | "),
            dialogText: Array.from(document.querySelectorAll("[role='dialog'], mat-dialog-container, .cdk-overlay-container"))
              .map(function(el) { return (el as HTMLElement).innerText?.trim().slice(0, 200); })
              .filter(Boolean)
              .join(" | "),
          };
        });
        log(`  After click URL: ${afterClick.url}`);
        log(`  Errors: "${afterClick.errorText}"`);
        log(`  Dialogs: "${afterClick.dialogText}"`);
      } else {
        // Dump page state
        const pageText = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
        log("\n  Full page text after Details click:");
        pageText.split("\n").slice(0, 80).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

        const allBtns = await page.evaluate(function() {
          return Array.from(document.querySelectorAll("button"))
            .filter(function(el) { return el.getBoundingClientRect().width > 0; })
            .map(function(el) {
              return {
                id: el.id,
                text: (el as HTMLElement).innerText?.trim().slice(0, 60),
                disabled: (el as HTMLButtonElement).disabled,
                classes: el.className?.slice(0, 80),
              };
            });
        });
        log("\n  All buttons:");
        allBtns.forEach(function(b) { log(`    [${b.disabled ? "DISABLED" : "enabled"}] id="${b.id}" "${b.text}" class="${b.classes?.slice(0, 50)}"`); });
      }
    } else {
      // No Details button found — try clicking campsite number or first visible row
      log("  No Details button — checking alternative entry points...");

      const allText = await page.evaluate(function() { return document.body.innerText.slice(0, 3000); });
      log("  Page text:");
      allText.split("\n").slice(0, 60).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

      // Try clicking "View more" first to load more campsites
      const viewMoreBtn = page.locator("#loadMoreButton");
      if (await viewMoreBtn.count() > 0) {
        log("  Clicking 'View more' to load all campsite rows...");
        await viewMoreBtn.click();
        await page.waitForTimeout(2000);
        await shot(page, "after-view-more");

        const newText = await page.evaluate(function() { return document.body.innerText.slice(0, 5000); });
        log("  After View more:");
        newText.split("\n").slice(0, 100).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });
      }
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
