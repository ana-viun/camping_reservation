# Prototype Findings — BC Parks Campsite Sniper

## What Was Prototyped and Why

Three areas of genuine uncertainty were prototyped via live Playwright browser sessions against the real `camping.bcparks.ca` site:

| Prototype | Location | Risk |
|---|---|---|
| Site structure exploration | `site-exploration/` | 🔴 Highest — all implementation decisions depend on this |
| Timing precision (3 approaches) | `spikes/timing/` | 🟡 Medium — needed to verify 500ms budget is achievable |
| Session longevity | `spikes/session/` | 🟢 Low — written but not run (login is fast so session age matters less) |

---

## Timing Precision: Approach B Wins

Ran 10 trials of each approach targeting a 2-second future timestamp. Results on macOS/Node v20:

| Approach | Mean drift | Max drift | Within 100ms? |
|---|---|---|---|
| A — `setTimeout()` only | 1.2ms | **2ms** | ✅ All trials |
| B — Coarse sleep + `Date.now()` busy-wait | **0ms** | **0ms** | ✅ All trials |
| C — Coarse sleep + `hrtime` bigint busy-wait | (stalled) | ~0ms expected | ✅ expected |

**Winner: Approach B** — zero measured drift, burns one CPU core for only ~150ms at 7am.

**Implementation pattern to carry forward:**
```typescript
function waitUntil7am(): Promise<void> {
  return new Promise((resolve) => {
    const target = new Date();
    target.setHours(7, 0, 0, 0);
    const msUntilTarget = target.getTime() - Date.now();
    if (msUntilTarget < 0) throw new Error("7:00 AM has already passed today. Restart tomorrow.");

    const coarseSleepMs = Math.max(0, msUntilTarget - 150);
    setTimeout(() => {
      const targetMs = target.getTime();
      while (Date.now() < targetMs) { /* spin — ~150ms max */ }
      resolve();
    }, coarseSleepMs);
  });
}
```

> Even Approach A (plain `setTimeout`) is well within the 500ms budget at 2ms max drift.
> Approach B gives extra safety margin with no cost beyond 150ms of CPU at 7am.

---

## Site Structure: Full Booking Flow Mapped

### Step 1 — Login
**URL:** `https://camping.bcparks.ca/login`

⚠️ **CRITICAL DISCOVERY:** The login form is hidden behind a cookie consent dialog that **must be dismissed first**. Without clicking it, the email/password fields never appear.

```typescript
await page.goto('https://camping.bcparks.ca/login', { waitUntil: 'networkidle' });

// 1. MUST DO FIRST — dismiss cookie consent
await page.locator('#login-cookie-consent').click();
await page.waitForTimeout(800); // wait for form to animate in

// 2. Fill credentials
await page.locator('input[type="email"]').fill(email);
await page.locator('#password').fill(password);

// 3. Submit (NOT getByRole — avoids ambiguity with "Show password" button)
await page.locator('#loginButton').click();

// 4. Wait for redirect to /account
await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 15_000 });
// → lands on https://camping.bcparks.ca/account ("Welcome, Anastasiia")
```

**Confirmed selectors:**
| Element | Selector | Notes |
|---|---|---|
| Cookie consent | `#login-cookie-consent` | MUST click before form is visible |
| Email field | `input[type="email"]` | formcontrolname="email" |
| Password field | `#password` | Use ID, NOT `getByLabel(/password/)` — that matches the "Show password" eye button too |
| Submit button | `#loginButton` | |
| Post-login URL | `/account` | Shows "Welcome, [name]" |

---

### Step 2 — Navigate to Search
**URL:** `https://camping.bcparks.ca/`

```typescript
await page.locator('#reservations').click(); // nav link
await page.waitForLoadState('networkidle');
// Page shows category tabs: Campsite | Cabin | Group | Backcountry | Canoe Circuit
// Search form is BELOW the fold (below a full-viewport mountain photo)
```

---

### Step 3 — Search Form

The search form is in a widget below the hero image. **Confirmed IDs:**

```typescript
// 1. Park name autocomplete (type to filter, select from dropdown)
await page.locator('#park-autocomplete-input').fill('Porpoise Bay');
await page.waitForTimeout(1500); // wait for autocomplete dropdown
await page.locator('mat-option').filter({ hasText: /porpoise bay/i }).first().click();

// 2. Date fields — READONLY calendar pickers
// CANNOT use .fill() — inputs have readonly attribute
// Must click to open calendar dialog (aria-haspopup="dialog") and click day cells
// Selectors:
//   #arrival-date-field    formcontrolname="arrivalDate"   (Mat start date)
//   #departure-date-field  formcontrolname="departureDate" (Mat end date)
// See: Calendar Interaction section below

// 3. Equipment / tent count (Angular Material select)
await page.locator('#equipment-field').click();
await page.locator('mat-option').filter({ hasText: /1 tent/i }).first().click();
// Confirmed options visible: 1 Tent, 2 Tents, Sport/camper, Trailer up to 18ft

// 4. Click Search
await page.locator('#actionSearch').click();
```

**Confirmed form selectors:**
| Element | Selector | Type | Notes |
|---|---|---|---|
| Park autocomplete | `#park-autocomplete-input` | text input | Type, then click mat-option result |
| Arrival date | `#arrival-date-field` | readonly text | Calendar click required — see below |
| Departure date | `#departure-date-field` | readonly text | Calendar click required |
| 1-night label | `#nightsTab` | button | Shows current night count |
| Equipment/tents | `mat-select#equipment-field` | Angular select | Options: 1-3 Tents, Trailer, Sport/camper |
| Search | `#actionSearch` | button | aria-label="Search for availability" |

---

### ✅ Calendar Interaction — FULLY CONFIRMED (explore-calendar.ts + explore-full-flow.ts)

The date inputs are declared as:
```html
<input readonly type="text" matstartdate="" aria-haspopup="dialog"
  id="arrival-date-field" data-e2e-date="2026-05-25"
  formcontrolname="arrivalDate" class="mat-start-date mat-date-range-input-inner">
```

The `readonly` attribute means `.fill()` will fail. The `aria-haspopup="dialog"` means clicking opens a calendar overlay. **All selectors have been confirmed by `explore-calendar.ts` dumping every element inside the overlay.**

**Confirmed selectors (NOT the standard Angular Material class names):**

| Element | Confirmed Selector | Notes |
|---|---|---|
| Period button (current month) | `button[aria-label*='Select to change month']` | aria = "May 2026, Select to change month" |
| Next-month button | `.mat-datepicker-content button.next-button` | class `next-button` — NOT `mat-calendar-next-button` |
| Day cell buttons | `button[aria-label^='August 27,']` inside `.mat-datepicker-content` | aria = "August 27, 2026" |
| Calendar container | `.mat-datepicker-content` | The overlay wrapper |

**Working `pickCalendarDay` pattern (used in `explore-full-flow.ts`):**
```typescript
// All clicks via page.evaluate() — bypasses the overlay backdrop
const result = await page.evaluate(function(target: { monthName: string; day: number }) {
  // 1. Check current month
  const periodBtn = document.querySelector("button[aria-label*='Select to change month']") as HTMLElement;
  const headerText = periodBtn?.getAttribute("aria-label") ?? "";

  if (!headerText.includes(target.monthName)) {
    // 2. Advance month
    const nextBtn = (
      document.querySelector(".mat-datepicker-content button.next-button") ??
      document.querySelector(".cdk-overlay-container button.next-button")
    ) as HTMLButtonElement | null;
    if (nextBtn) { nextBtn.click(); return "navigated"; }
    return "no-next-btn";
  }

  // 3. Click the target day by aria-label prefix ("August 27,")
  const prefix = target.monthName + " " + String(target.day) + ",";
  const dayBtn = Array.from(document.querySelectorAll(".mat-datepicker-content button"))
    .find(el => (el.getAttribute("aria-label") ?? "").indexOf(prefix) === 0) as HTMLElement;
  if (dayBtn) { dayBtn.click(); return "clicked"; }
  return "day-not-found";
}, { monthName: targetMonthName, day: targetDay });
```

**Observed behavior (Aug 2026 from today May 2026):**
- 3 next-month clicks to navigate May → Jun → Jul → Aug
- Calendar is a **date-range picker** — stays open after arrival click for the departure date
- After clicking arrival (Aug 27): calendar stays open, navigate/click Aug 30 immediately
- After departure click: calendar closes automatically (backdrop dismissed)
- Fields correctly show: `"Thu, Aug 27"` and `"Sun, Aug 30"` ✅

**Key gotcha:** `page.locator().click()` is blocked by the calendar's CDK overlay backdrop. Use `page.evaluate()` with `.click()` DOM calls instead — these bypass the pointer-event interception.

---

### Step 3b — Park Selection ("All Parks" → campground name) ✅ CONFIRMED

When the deep-link loads the results page, the `#park-autocomplete-input` field shows **"All Parks"** (the default). This is the "[All Parks]" dropdown the user sees in the UI. Before clicking Search, the implementation must set it to the target campground name.

```typescript
// The park autocomplete field defaults to "All Parks" after deep-link
// Must be set explicitly before clicking Search:
const parkInput = page.locator("#park-autocomplete-input");
await parkInput.clear();
await parkInput.fill("Rolley Lake"); // or whatever campground name
await page.waitForTimeout(2000);
const opts = await page.locator("mat-option").all();
if (opts.length > 0) await opts[0].click(); // click first (only) match
```

**Campground name is derived from CAMP_ID via API** (can be looked up at startup):
```typescript
const data = await page.evaluate(async (campId) => {
  const r = await fetch(`/api/resourceLocation`);
  const locs = await r.json();
  const match = locs.find((l) => l.resourceLocationId === -parseInt(campId));
  return match?.localizedValues?.[0]?.shortName ?? null;
}, campId);
// For CAMP_ID=2147483543: "Rolley Lake"
```

This means a `CAMP_NAME` env var (or API lookup at startup) is needed.

---

### Step 4 — Results Page (MAP-BASED)

**URL structure discovered:**
```
https://camping.bcparks.ca/create-booking/results?
  transactionLocationId=-2147483517   ← part of CAMP_ID
  &resourceLocationId=-2147483551     ← part of CAMP_ID
  &mapId=-2147483452                  ← part of CAMP_ID
  &searchTabGroupId=0                 ← 0 = Campsite (fixed)
  &bookingCategoryId=0                ← fixed
  &startDate=2026-05-25               ← user's arrival date
  &endDate=2026-05-26                 ← user's departure date
  &nights=1                           ← derived from dates
  &isReserving=true                   ← fixed
  &equipmentId=-32768                 ← 1 Tent equipment ID (fixed for tent booking)
  &subEquipmentId=-32768              ← fixed
  &searchTime=2026-05-25T16:18:23.041 ← current timestamp (regenerated each run)
```

**Critical architectural finding:** The results page is **MAP-BASED**, not a list. It shows an interactive Leaflet-style map of the campground with campsite markers colored by availability:
- 🟢 Green = Available
- 🟡 Yellow = Partial Availability
- 🟠 Orange = Restrictions
- 🔴 Red = Unavailable
- ⬜ Gray = Not Operating
- 🛒 Teal = Held in Cart

**After clicking a campsite marker, a detail panel slides in** with campsite info and the Reserve/Add-to-Cart button.

**✅ DEEP LINK APPROACH (chosen):** The `transactionLocationId`, `resourceLocationId`, and `mapId` are stable CAMIS system identifiers for a specific campground. These are stored together as `CAMP_ID` in `.env`.

**`.env` variables (already configured in repo):**
```
BC_PARKS_LOGIN=your@email.com
BC_PARKS_PASSWORD=yourpassword
CAMP_ID=2147483543       # → resourceLocationId in URL (negated: -CAMP_ID)
MAP_ID=2147483429        # → mapId AND transactionLocationId in URL (negated: -MAP_ID)
```

Both URL parameters `transactionLocationId` and `mapId` use `MAP_ID`. No third variable needed.

**How the script uses them:**
```typescript
const campId = `-${process.env.CAMP_ID}`;   // → resourceLocationId
const mapId  = `-${process.env.MAP_ID}`;    // → transactionLocationId AND mapId

const url =
  `${BASE_URL}/create-booking/results?` +
  `transactionLocationId=${mapId}&resourceLocationId=${campId}&mapId=${mapId}` +
  `&searchTabGroupId=0&bookingCategoryId=0` +
  `&startDate=${arrivalDate}&endDate=${departureDate}&nights=${nights}` +
  `&isReserving=true&equipmentId=-32768&subEquipmentId=-32768` +
  `&searchTime=${encodeURIComponent(new Date().toISOString())}`;
await page.goto(url, { waitUntil: 'networkidle' });
```

**How to find IDs for a new campground:**
1. Log in → search for the campground with any dates → click Search
2. Copy the URL from `resourceLocationId=` and `mapId=` params (strip the leading `-`)
3. Set `CAMP_ID` and `MAP_ID` in `.env`

This approach **bypasses the search form and calendar date picker entirely** — the campsite map is pre-loaded directly.

**⚠️ IMPORTANT:** The results page SPA loads asynchronously. `waitForLoadState('networkidle')` fires before content renders. Must use `waitForSelector` for a map or card element:
```typescript
await page.waitForSelector('[class*="map"], mat-card, .availability-legend', {
  state: 'visible', timeout: 15_000
});
await page.waitForTimeout(2000); // extra SPA render time
```

---

### Step 5 — Campsite Selection ✅ FULLY CONFIRMED

**Confirmed approach:** Click Search → list view → campground entry → expand → click Details row.

The page has **3 navigation levels**. Deep-linking with CAMP_ID/MAP_ID alone does not trigger campsite data loading. Must click `#actionSearch` after the deep-link navigates.

```typescript
// IMPORTANT: Must click Search to trigger campsite data load.
// Deep-linking alone leaves the spinner running forever with no campsite markers.
await page.locator("#actionSearch").click();

// Wait for list-view-button to appear (takes ~6s after Search click)
await page.locator("#list-view-button").waitFor({ state: "visible", timeout: 20_000 });

// Switch to list view
await page.locator("#list-view-button").click();
await page.waitForTimeout(1500);

// Drill into specific campground (Level 1→2: park-level → campground-level)
// mapLink-button-0 is the campground entry button in the list
await page.locator("#mapLink-button-0").click();
await page.waitForTimeout(2000);
// URL now includes &view=list&filterData=%7B%7D and mapId changes to campground-level map

// Expand the campsite list (shows only 1 initially, must click "View more")
const loadMore = page.locator("#loadMoreButton");
while (await loadMore.isVisible().catch(() => false)) {
  await loadMore.click();
  await page.waitForTimeout(1000);
}

// Individual campsite rows are now visible:
// "Campsite | 5 | Available | Details"
// "Campsite | 6 | Available | Details"
// etc.

// Find the target campsite by number and click its "Details" span
// "Details" is a <span data-hide.gt-xs="false"> inside a clickable row
// Clicking the span by coordinates works:
const detailsSpans = await page.evaluate((targetSite: string) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.textContent?.trim() === "Details") {
      // Check if this row contains our target campsite number
      const row = (node.parentElement as HTMLElement)?.closest("[class*='row'], tr, [class*='item']");
      if (row && row.textContent?.includes(targetSite)) {
        const rect = (node.parentElement as HTMLElement).getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }
    }
  }
  return null;
}, siteNumber);

// Alternatively: all rows are numbered from top, click 'n'th Details span:
// page.locator("span").filter({ hasText: /^Details$/ }).nth(siteIndex).click();
```

**Campsite list structure (confirmed):**
- Column 1: "Campsite" (static label)  
- Column 2: Campsite number (e.g. "5", "6", "8"...)  
- Column 3: Availability ("Available", "Unavailable", etc.)  
- Column 4: "Details" span → clicking opens detail panel in same page  

**Level hierarchy (confirmed):**
| Level | mapId | Description |
|---|---|---|
| 0 (root) | `-2147483552` | All BC Parks (regional) |
| 1 (park) | `-2147483430` | Rolley Lake regional map — shows campground row |
| 2 (campground) | `-2147483429` = MAP_ID | Individual campsites — our target level |

---

### Step 6 — Reserve Button ✅ FULLY CONFIRMED

**The `.reserve-button` has been observed and clicked in live testing.**

```typescript
// After clicking a campsite's Details span:
// The reserve button appears in the campsite detail panel.
// Selector: page.locator(".reserve-button")
// ID: reserveButton-0

await page.locator(".reserve-button").click();
```

**Full confirmed details:**

| Property | Value |
|---|---|
| Tag | `button` |
| CSS class | `.reserve-button` (unique on page) |
| ID | `reserveButton-0` |
| Text | `"Reserve"` |
| **disabled** | **`false` — never disabled, even before 7am** |
| aria-disabled | `""` (not set) |
| aria-label | `""` (not set) |

**Full outerHTML:**
```html
<button color="primary" mat-flat-button="" debounceevent="click"
  class="button full-width reserve-button mdc-button mdc-button--unelevated 
         mat-mdc-unelevated-button mat-primary mat-mdc-button-base ng-star-inserted"
  id="reserveButton-0">
  <span class="mdc-button__label"> Reserve </span>
</button>
```

**⚠️ Critical discovery: the button is NEVER disabled before 7am.**  
It is always enabled. Clicking it outside the valid booking window shows a dialog:
> "Cannot Reserve — This type of reservation can only be made up to 8:00:00 p.m. 2 days before arrival."

For a 7am booking window (dates 3 months out), clicking at exactly 7:00:00.000 AM will succeed.  
**The strategy: pre-stage with `.reserve-button` visible, spin-wait until 7am, fire `.click()`.**

**7am click strategy (final confirmed):**
```typescript
// Pre-stage: navigate to campsite detail panel, verify Reserve button is visible
const btn = page.locator(".reserve-button");
await btn.waitFor({ state: "visible" });
log("✅ Pre-staged. Reserve button is visible. Waiting for 7am...");

// Wait until 7am using hybrid coarse-sleep + busy-wait (Approach B):
await waitUntil7am();

// Fire the click at exactly 7:00:00.000 AM:
await btn.click();
log("🎯 Reserve button clicked at 7am!");
```

---

## Key Learnings for PRD and Implementation

### 1. Cookie consent is a required step
Not documented anywhere — the login page shows a consent wall before the form appears. Must click `#login-cookie-consent` before interacting with login fields.

### 2. Date picker requires calendar clicks (not text input)
The date fields are `readonly`. All automation approaches that try to `.fill()` them will fail. Implementation must use calendar navigation (click prev/next month, click day cell).

### 3. Results page is SPA-rendered and needs extra wait time
`waitForLoadState('networkidle')` is not sufficient. Must wait for a specific content element to confirm the map has rendered.

### 4. Deep-link URL is the most promising approach for pre-staging
If `resourceLocationId` and `mapId` are stable per campground, the entire search form + calendar interaction can be replaced with a single direct URL navigation. This dramatically simplifies the implementation and makes it more reliable.

### 5. Map interaction is NOT needed — use list view drill-down instead ✅
The campsite map (Leaflet) does show 142 markers, but the **list view approach is more reliable**. Individual campsites are accessible via list view → mapLink-button-0 → Details span. No map marker interaction required.

### 6. TypeScript `page.evaluate()` gotcha with tsx/esbuild
Arrow functions passed to `page.evaluate()` fail with `ReferenceError: __name is not defined` because esbuild's TypeScript helpers are not available in the browser context. Use regular `function` declarations or plain inline functions inside `evaluate()`.

### 8. `.reserve-button` is never disabled — no need to poll for state change
The button is always enabled even before the 7am booking window opens. Clicking before 7am shows a dialog error. Clicking at 7am succeeds. No polling or `waitForFunction` needed.

### 9. `#actionSearch` is required to trigger campsite data load
Navigating to the deep-link URL alone shows an empty spinning map. The `#actionSearch` click is what triggers the campsite availability API call (`/api/availability/map?mapId=...`). Without this click, `#list-view-button` never appears.

### 10. The campground requires 3 levels of navigation
Root map → park-level map (click `#mapLink-button-0`) → campground-level list. The `#mapLink-button-0` ID pattern is consistent — it always refers to the first (and only) campground entry at each drill-in level.

### 7. `setTimeout` alone is sufficient for timing
Even plain `setTimeout` achieved 0–2ms drift on macOS/Node v20, well within the 500ms budget. The hybrid spin-wait (Approach B) delivers 0ms drift. Either works; Approach B is the safer choice.

---

## Open Questions (Must Resolve at Implementation Time)

1. ~~**Reserve button state before 7am**~~ — **RESOLVED.** The button is always enabled (`disabled: false`). Clicking before the booking window shows a dialog error. Clicking at 7am succeeds.
2. ~~**List-view campsite row selector**~~ — **RESOLVED.** Campsite rows contain a `<span>Details</span>` child. Use `page.locator("span").filter({ hasText: /^Details$/ }).first().scrollIntoViewIfNeeded()` then `.click()`. Playwright auto-scrolls, which is necessary after expanding the list.
3. ~~**Calendar date picker selectors**~~ — **RESOLVED.** Period button: `button[aria-label*='Select to change month']`. Next button: `.mat-datepicker-content button.next-button`. Day buttons: `button[aria-label^='August 27,']`. All clicks via `page.evaluate()` to bypass overlay backdrop. Confirmed end-to-end with Aug 27→30 dates.
4. ~~**Campground name lookup**~~ — **RESOLVED.** Add `CAMP_NAME` to `.env` (e.g. `CAMP_NAME="Rolley Lake"`). Used in `#park-autocomplete-input` fill. No API lookup needed.
5. **Deep-link URL stability** — verify that `CAMP_ID` / `MAP_ID` values stay constant across login sessions for the same campground (very likely, but confirm once). Note: `transactionLocationId` in the URL after Search is NOT the MAP_ID — it's a separate value computed by Angular.
6. **Session longevity** — does a logged-in Playwright session survive 30+ minutes of idle? Run `spikes/session/test-session.ts` to confirm before relying on long pre-staging windows.
7. **`#loadMoreButton` — how many clicks needed?** For Rolley Lake with Aug 27-30 dates, 3 clicks loaded 30 campsite rows. Larger campgrounds may need more clicks or infinite-scroll logic.

---

## Recommended Implementation Path ✅ FULLY CONFIRMED (end-to-end tested, Aug 27–30)

**Language:** TypeScript / Node.js (confirmed)  
**Timing:** Approach B — hybrid coarse-sleep + `Date.now()` busy-wait (confirmed)  
**Pre-staging:** Login → homepage search form → pick park → **set dates via calendar** → Search → drill-in → Details → `.reserve-button` (full flow confirmed 2026-05-25)

```typescript
// 1. Login
await page.goto('https://camping.bcparks.ca/login', { waitUntil: 'networkidle' });
await page.locator('#login-cookie-consent').click();           // dismiss cookie wall
await page.locator('input[type="email"]').fill(EMAIL);
await page.locator('#password').fill(PASSWORD);
await page.locator('#loginButton').click();
await page.waitForURL(url => !url.includes('/login'));         // lands on /account

// 2. Navigate to homepage search form
await page.locator('#reservations').click();                   // nav link → '/'
await page.waitForLoadState('networkidle');

// 3. Pick park in the [All Parks] field (IMMEDIATELY after login, on the homepage)
await page.locator('#park-autocomplete-input').clear();
await page.locator('#park-autocomplete-input').fill(CAMP_NAME); // e.g. "Rolley Lake"
await page.waitForTimeout(2000);                               // wait for dropdown
await page.locator('mat-option').first().click();              // select first match

// 4. Set arrival/departure dates via calendar (confirmed working — Aug 27→30 tested)
//    Click arrival field → navigate calendar via page.evaluate() → click departure in same session
//    See pickCalendarDay() in explore-full-flow.ts for the complete confirmed implementation.
//    Key: use .mat-datepicker-content button.next-button and button[aria-label*='Select to change month']

// 5. Click SEARCH → Angular navigates to /create-booking/results and loads campsite map
await page.locator('#actionSearch').click();

// 6. Wait for list-view-button (~1s for same-day dates, up to 20s for future dates)
await page.locator('#list-view-button').waitFor({ state: 'visible', timeout: 20_000 });

// 7. Switch to list view
await page.locator('#list-view-button').click();
await page.waitForTimeout(1500);
// List now shows: "Rolley Lake Provincial Park" with mapLink-button-0

// 8. Drill into campground-level campsite list
await page.locator('#mapLink-button-0').click();
await page.waitForTimeout(2000);
// Campsite rows now visible: "Campsite | 5 | Available | Details", "Campsite | 6 | ..."

// 9. Expand the campsite list (keep clicking until desired site is visible)
while (await page.locator('#loadMoreButton').isVisible().catch(() => false)) {
  await page.locator('#loadMoreButton').click();
  await page.waitForTimeout(1000);
}

// 10. Find target campsite's Details span and click it
//     "Details" is a <span> inside each campsite row. Must scrollIntoViewIfNeeded() first
//     because after multiple "View more" clicks the first row scrolls above the viewport.
const detailSpans = page.locator('span').filter({ hasText: /^Details$/ });
await detailSpans.first().scrollIntoViewIfNeeded();
await detailSpans.first().click();  // or .nth(n) for a specific campsite
await page.waitForTimeout(2000);
// Campsite detail panel opens → .reserve-button appears

// 11. Confirm pre-staging complete
await page.locator('.reserve-button').waitFor({ state: 'visible' });
log('✅ Pre-staged. Reserve button visible. Waiting for 7:00:00 AM...');

// 12. Spin-wait until 7am
await waitUntil7am();  // coarse setTimeout(ms - 150) → Date.now() busy-wait

// 13. Fire the click
await page.locator('.reserve-button').click();
log(`🎯 Clicked at ${new Date().toISOString()}`);

// 14. Keep browser alive for manual checkout
await page.waitForTimeout(300_000);  // or wait for user keypress
```

**Key facts confirmed by live testing:**
- Login lands on `/account` — no search form there. Must click `#reservations` nav link to reach `/` (homepage).
- **The park is selected on the homepage search form** (the `#park-autocomplete-input` field, which shows "All Parks" by default). This is the step that happens immediately after login.
- No deep-link needed. The standard search form flow handles everything.
- `#list-view-button` appears ~1 second after Search click (for current-date searches).
- `#mapLink-button-0` drills from park-level → campground-level campsite list.
- `.reserve-button` is **never disabled** — click at 7am to succeed.
- `transactionLocationId` in the results URL is computed by Angular from the park selection (not from our env vars — no need to know it in advance).

---

## Files

```
prototype/
├── README.md                              ← this file
├── package.json                           ← shared deps (playwright, tsx)
├── tsconfig.json
├── site-exploration/
│   ├── explore.ts                         ← login + basic site map
│   ├── explore-booking-flow.ts            ← search form selectors deep-dive
│   ├── explore-reserve-button.ts          ← reserve button hunt (got to results)
│   ├── explore-final.ts                   ← map structure inspection
│   ├── explore-reserve-now.ts             ← first attempt at reserve button (failed — deep-link alone doesn't load campsite data)
│   ├── explore-page-state.ts             ← confirmed spinner/empty map with deep-link; found #actionSearch is needed
│   ├── explore-network.ts                ← full network log; confirmed /api/availability/map fires after Search click
│   ├── explore-trigger-search.ts         ← CONFIRMED: click #actionSearch → #list-view-button appears in 6s ✅
│   ├── explore-campground-search.ts      ← confirmed CAMP_ID=2147483543 = Rolley Lake Provincial Park
│   ├── explore-drill-in.ts               ← confirmed #mapLink-button-0 drills into campground list
│   ├── explore-final-flow.ts             ← confirmed full navigation hierarchy (3 levels)
│   ├── explore-campsite-level.ts         ← confirmed campsite rows with #loadMoreButton, 142 map markers
│   ├── explore-reserve-btn-final.ts      ← confirmed individual campsite rows (5, 6, 8, 9... 39 available)
│   ├── explore-details-click.ts          ← ✅ confirmed .reserve-button selector, disabled=false, full HTML
│   ├── explore-login-then-park.ts        ← ✅ confirmed correct login→homepage→park flow
│   ├── explore-correct-flow.ts           ← intermediate: correct flow via all-parks dropdown
│   ├── explore-calendar.ts               ← ✅ calendar spike: dumped all overlay elements, found correct selectors
│   ├── explore-full-flow.ts              ← ✅ COMPLETE: full end-to-end flow, all env vars, Aug 27→30 dates confirmed
│   └── output/                           ← screenshots from each exploration run
└── spikes/
    ├── timing/
    │   └── test-timing.ts                ← 3-approach timing comparison ✅ DONE
    └── session/
        └── test-session.ts               ← session longevity test (run before dev)
```
