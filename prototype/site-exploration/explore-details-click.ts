/**
 * Click Details on a campsite row and document the .reserve-button.
 * This is the definitive final prototype step.
 */

import { chromium, type Page } from "playwright";
import * as fs from "fs";

const BASE_URL = "https://camping.bcparks.ca";
const OUTPUT_DIR = "./site-exploration/output/details-click";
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
  log(`  ✅ Logged in`);
}

async function main() {
  const campId = process.env["CAMP_ID"];
  const mapId  = process.env["MAP_ID"];
  if (!campId || !mapId) { console.error("CAMP_ID / MAP_ID not set"); process.exit(1); }

  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const page = await browser.newPage();

  try {
    log("=".repeat(60));
    log("Details Click → Reserve Button");
    log("=".repeat(60));

    log("\n[1] Login + navigate to campsite list...");
    await login(page);

    const today  = new Date();
    const future = new Date(today.getTime() + 30 * 86_400_000);
    const future1= new Date(today.getTime() + 31 * 86_400_000);
    const fmt = (d: Date) => d.toISOString().split("T")[0]!;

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
    await page.locator("#list-view-button").click();
    await page.waitForTimeout(1500);
    await page.locator("#mapLink-button-0").click();
    await page.waitForTimeout(2000);
    log("  ✅ At campsite list level");

    // Click "View more" to load all campsite rows
    const viewMoreBtn = page.locator("#loadMoreButton");
    if (await viewMoreBtn.count() > 0) {
      log("  Clicking View more to expand list...");
      await viewMoreBtn.click();
      await page.waitForTimeout(1500);
    }

    await shot(page, "campsite-list-expanded");

    // Step 2: Dump HTML of the campsite list container
    log("\n[2] Dumping campsite list HTML to find 'Details' selector...");
    const listHtml = await page.evaluate(function() {
      // Find the list container — look for the element that contains campsite rows
      const candidates = [
        ".campsite-list",
        ".resource-list",
        ".site-list",
        "[class*='availability-list']",
        "[class*='campsite-list']",
        "[class*='resource-list']",
        "app-list-view",
        "app-campsite-list",
        "[class*='list-container']",
      ];
      for (const sel of candidates) {
        const el = document.querySelector(sel);
        if (el) return { sel, html: el.innerHTML.slice(0, 3000) };
      }
      // Fallback: find element containing multiple "Details" text occurrences
      const allEls = Array.from(document.querySelectorAll("*"));
      for (const el of allEls) {
        const text = (el as HTMLElement).innerText ?? "";
        if ((text.match(/Details/g) || []).length >= 2 && el.children.length < 30) {
          return { sel: el.tagName.toLowerCase() + "." + el.className?.toString().split(" ").join(".").slice(0, 40), html: el.innerHTML.slice(0, 3000) };
        }
      }
      return { sel: "NOT FOUND", html: "" };
    });

    log(`  List container: ${listHtml.sel}`);
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(`${OUTPUT_DIR}/campsite-list.html`, listHtml.html);
    log(`  HTML saved to ${OUTPUT_DIR}/campsite-list.html`);
    log(`  First 800 chars: ${listHtml.html.slice(0, 800)}`);

    // Step 3: Find "Details" elements directly
    log("\n[3] Finding 'Details' elements...");
    const detailsElements = await page.evaluate(function() {
      const results: Array<{
        tag: string; id: string; classes: string; text: string; html: string;
        visible: boolean; disabled: boolean; rect: { x: number; y: number; w: number; h: number };
      }> = [];
      // Search ALL elements whose text contains "Details"
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (node.textContent?.trim() === "Details") {
          const parent = node.parentElement as HTMLElement | null;
          if (!parent) continue;
          const rect = parent.getBoundingClientRect();
          results.push({
            tag: parent.tagName.toLowerCase(),
            id: parent.id,
            classes: parent.className?.toString().slice(0, 100) ?? "",
            text: parent.innerText?.trim() ?? "",
            html: parent.outerHTML.slice(0, 400),
            visible: rect.width > 0 && rect.height > 0,
            disabled: (parent as HTMLButtonElement).disabled ?? false,
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
          });
        }
      }
      return results;
    });

    log(`  Found ${detailsElements.length} 'Details' text elements`);
    detailsElements.forEach(function(el, i) {
      log(`  [${i}] tag=${el.tag} id="${el.id}" visible=${el.visible} rect=${JSON.stringify(el.rect)}`);
      log(`       classes: ${el.classes.slice(0, 80)}`);
      log(`       html: ${el.html.slice(0, 200)}`);
    });

    // Step 4: Click the first visible "Details" element
    log("\n[4] Clicking first visible 'Details' element...");
    const firstDetails = detailsElements.find(function(el) { return el.visible; });

    if (firstDetails) {
      // Use page.evaluate to click it via coordinates
      await page.evaluate(function(rect: { x: number; y: number; w: number; h: number }) {
        const cx = rect.x + rect.w / 2;
        const cy = rect.y + rect.h / 2;
        const el = document.elementFromPoint(cx, cy) as HTMLElement | null;
        if (el) el.click();
      }, firstDetails.rect);

      await page.waitForTimeout(2000);
      await shot(page, "after-details-click");
      log(`  URL: ${page.url()}`);

      // Check for reserve button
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
            outerHTML: el.outerHTML.slice(0, 800),
          };
        });

        log("\n  ╔══════════════════════════════════╗");
        log("  ║   .reserve-button CONFIRMED      ║");
        log("  ╚══════════════════════════════════╝");
        log(`  tag:           ${info.tag}`);
        log(`  text:          "${info.text}"`);
        log(`  disabled:      ${info.disabled}`);
        log(`  aria-disabled: "${info.ariaDisabled}"`);
        log(`  aria-label:    "${info.ariaLabel}"`);
        log(`  id:            "${info.id}"`);
        log(`  visible:       ${info.visible}`);
        log(`  classes:       ${info.classes}`);
        log(`\n  Full outerHTML:\n${info.outerHTML}`);
        await shot(page, "reserve-button");

        // Click and observe
        log("\n[5] Clicking .reserve-button...");
        await page.locator(".reserve-button").first().click({ force: true });
        await page.waitForTimeout(3000);
        await shot(page, "after-reserve-click");

        const afterState = await page.evaluate(function() {
          return {
            url: window.location.href,
            errors: Array.from(document.querySelectorAll("[class*='error'], [role='alert'], .mat-snack-bar-container"))
              .map(function(el) { return (el as HTMLElement).innerText?.trim(); }).filter(Boolean).join(" | "),
            dialogs: Array.from(document.querySelectorAll("mat-dialog-container, .cdk-overlay-pane"))
              .map(function(el) { return (el as HTMLElement).innerText?.trim().slice(0, 300); }).filter(Boolean).join(" | "),
            cartItems: document.querySelectorAll("[class*='cart-item'], [class*='shopping-cart']").length,
          };
        });
        log(`  After click URL: ${afterState.url}`);
        log(`  Errors: "${afterState.errors}"`);
        log(`  Dialogs: "${afterState.dialogs}"`);
        log(`  Cart items: ${afterState.cartItems}`);
      } else {
        // Dump page state
        const pageText = await page.evaluate(function() { return document.body.innerText.slice(0, 4000); });
        log("\n  Page text after Details click:");
        pageText.split("\n").slice(0, 100).forEach(function(l) { if (l.trim()) log("  | " + l.trim()); });

        // All buttons
        const allBtns = await page.evaluate(function() {
          return Array.from(document.querySelectorAll("button, a"))
            .filter(function(el) {
              const r = el.getBoundingClientRect();
              const t = (el as HTMLElement).innerText?.trim() ?? "";
              return r.width > 0 && t.length > 0;
            })
            .map(function(el) {
              return {
                tag: el.tagName.toLowerCase(),
                id: el.id,
                text: (el as HTMLElement).innerText?.trim().slice(0, 50),
                disabled: (el as HTMLButtonElement).disabled,
                classes: el.className?.toString().slice(0, 80),
              };
            });
        });
        log("\n  All buttons:");
        allBtns.forEach(function(b) { log(`    [${b.disabled ? "DISABLED" : "enabled"}] id="${b.id}" "${b.text}"`); });
      }
    } else {
      log("  No visible 'Details' element found!");
      log(`  Total elements found: ${detailsElements.length}`);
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
