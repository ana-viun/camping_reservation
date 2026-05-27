# Product Requirements Document: BC Parks Campsite Auto-Booker

## Overview

A TypeScript/Node.js CLI tool that automates browser interactions on `camping.bcparks.ca` to claim a specific campsite the moment its 3-month booking window opens at 7:00 AM. The tool logs in, opens one browser tab per target campsite, pre-stages each tab's Reserve button before 7 AM, then fires all Reserve clicks simultaneously at precisely 7:00:00.001 AM. After clicking, the script keeps the browser open and stops — the user completes checkout manually in whichever tab succeeded.

**Target user:** A single developer running the tool on their own macOS or Linux machine for personal use.

---

## User Stories

- As a developer, I want all booking parameters in a single `.env` file so I can configure a run once and launch the script without any interactive prompts.
- As a developer, I want the browser to open one tab per target campsite and pre-stage each Reserve button before 7 AM, so that all clicks fire simultaneously at the exact moment the booking window opens.
- As a developer, I want all N Reserve buttons clicked at the same millisecond so I maximize my chance of claiming at least one of my target campsites.
- As a developer, I want the browser to stay open after the clicks so I can complete checkout manually in whichever tab succeeded.
- As a developer, I want clear console output at each stage so I know exactly which tabs pre-staged successfully and when the clicks fired.

---

## Functional Requirements

---

### FR-1: Environment Configuration

**Description:** All inputs the script needs are provided via a `.env` file in the project root. The script reads this file at startup and fails fast if any required variable is missing or obviously invalid.

**Required `.env` variables:**

| Variable | Example | Description |
|---|---|---|
| `BC_PARKS_LOGIN` | `you@example.com` | Login email for camping.bcparks.ca |
| `BC_PARKS_PASSWORD` | `s3cr3t` | Login password |
| `CAMP_ID` | `2147483543` | `resourceLocationId` for the campground (positive integer, script negates it in URLs) |
| `MAP_ID` | `2147483429` | `mapId` / `transactionLocationId` for the campground (positive integer, script negates it in URLs) |
| `CAMP_NAME` | `Rolley Lake` | Human-readable campground name — used in the search form autocomplete |
| `ARRIVAL_DATE` | `2026-08-27` | Arrival date in `YYYY-MM-DD` format |
| `DEPARTURE_DATE` | `2026-08-30` | Departure date in `YYYY-MM-DD` format |
| `SITE_NUMBERS` | `8,12,15` | Comma-separated list of target campsite numbers (1–5 values) |
| `TENT_COUNT` | `2` | Number of tents (1, 2, or 3) |

**Behavior:**
1. On startup, the script reads `.env` using `dotenv`.
2. It checks that every required variable is present and non-empty.
3. It validates that `ARRIVAL_DATE` and `DEPARTURE_DATE` are valid calendar dates in `YYYY-MM-DD` format and that departure is strictly after arrival.
4. It validates that `TENT_COUNT` is an integer between 1 and 3 inclusive.
5. It validates that `CAMP_ID` and `MAP_ID` are positive integers.
6. It parses `SITE_NUMBERS` as a comma-separated list of positive integers with no duplicates and between 1 and 5 values.
7. If any check fails, the script prints a specific error message identifying which variable is missing or invalid, then exits with a non-zero code.

**Edge Cases:**
- Missing `.env` file: print `"Error: .env file not found. Copy .env.example and fill in your values."` and exit.
- `ARRIVAL_DATE` or `DEPARTURE_DATE` is not a valid date: print `"Error: ARRIVAL_DATE must be a valid date in YYYY-MM-DD format."` (or `DEPARTURE_DATE`) and exit.
- Departure is on the same day as or before arrival: print `"Error: DEPARTURE_DATE must be after ARRIVAL_DATE."` and exit.
- `TENT_COUNT` is not 1, 2, or 3: print `"Error: TENT_COUNT must be 1, 2, or 3."` and exit.
- `SITE_NUMBERS` contains non-integer values: print `"Error: SITE_NUMBERS must be a comma-separated list of positive integers (e.g. 8,12,15)."` and exit.
- `SITE_NUMBERS` contains duplicates: print `"Error: SITE_NUMBERS must not contain duplicate values."` and exit.
- `SITE_NUMBERS` has more than 5 values: print `"Error: SITE_NUMBERS must contain between 1 and 5 site numbers."` and exit.
- A variable is present but empty string: treat as missing.

**Acceptance Criteria:**
- [ ] Script exits with a non-zero code and a specific error message for each required variable that is missing or invalid.
- [ ] Script correctly parses `SITE_NUMBERS` into an ordered list of unique positive integers.
- [ ] Script exits with an error if `SITE_NUMBERS` is empty, has duplicates, or has more than 5 entries.
- [ ] Script proceeds normally when all variables are valid.

---

### FR-2: Startup Summary

**Description:** After validating configuration, the script prints a human-readable summary of the booking parameters so the user can confirm the run before automation begins.

**Behavior:**
1. The script prints a confirmation block, for example (for `SITE_NUMBERS=8,12,15`):
   ```
   ─────────────────────────────────────────
   BC Parks Auto-Booker — booking summary
   ─────────────────────────────────────────
   Campground : Rolley Lake (CAMP_ID=2147483543)
   Dates      : Aug 27, 2026 → Aug 30, 2026 (3 nights)
   Sites      : #8, #12, #15  (3 tabs — simultaneous click)
   Tents      : 2
   Target     : 7:00:00.001 AM (local time)
   ─────────────────────────────────────────
   ```
2. Immediately below the summary, it prints `"Launching browser and logging in..."` and proceeds — no keypress or confirmation is required.

**Edge Cases:**
- None. This is display-only; it cannot fail.

**Acceptance Criteria:**
- [ ] Printed summary shows campground name, CAMP_ID, both dates, night count, all site numbers, tab count, tent count, and target click time.
- [ ] Script proceeds without requiring any user input after the summary.

---

### FR-3: Login

**Description:** The script opens a visible (headful) Chromium browser window and logs into `camping.bcparks.ca` using the credentials from `.env`.

**Behavior:**
1. Browser launches in headful (non-headless) mode.
2. Navigate to `https://camping.bcparks.ca/login` and wait for the page to finish loading.
3. A cookie consent dialog blocks the login form. Click `#login-cookie-consent` to dismiss it.
4. Wait up to 3 seconds for the login form animation to complete.
5. Fill `input[type="email"]` with `BC_PARKS_LOGIN`.
6. Fill `#password` with `BC_PARKS_PASSWORD`.
7. Click `#loginButton`.
8. Wait for the URL to change away from `/login` (up to 15 seconds). Successful login lands on `/account`.
9. Print `"✅ Logged in successfully."` to the console.

**Edge Cases:**
- `#login-cookie-consent` is not found within 3 seconds (site may have changed): proceed to fill the form anyway without error.
- Login fails (URL remains `/login` after 15 seconds): print `"Error: Login failed. Check BC_PARKS_LOGIN and BC_PARKS_PASSWORD in .env."` and exit.
- Network timeout reaching the login page: print `"Error: Could not reach camping.bcparks.ca. Check your internet connection."` and exit.

**Acceptance Criteria:**
- [ ] Browser window is visible (not headless).
- [ ] Script dismisses the cookie consent dialog before interacting with the login form.
- [ ] Script fills credentials and submits the form.
- [ ] Script confirms successful login by waiting for the post-login redirect.
- [ ] Script exits with a specific error message if login fails within 15 seconds.

---

### FR-4: Search Form and Initial Results Load (Tab 1)

**Description:** After login, the script navigates to the homepage search form on the first browser tab, fills in the campground, dates, and tent count, then clicks Search to load the campsite results page.

**Behavior:**
1. Click `#reservations` to navigate to the homepage (`/`).
2. Wait for network idle.
3. **Park selection:** Clear `#park-autocomplete-input`, type `CAMP_NAME`, wait up to 2 seconds for the autocomplete dropdown, click the first `mat-option`.
4. **Arrival date:** Click `#arrival-date-field` to open the calendar overlay. Navigate to the target month via `page.evaluate()` DOM clicks (using `.mat-datepicker-content button.next-button` to advance months). Click the day cell whose `aria-label` starts with `"<MonthName> <day>,"`.
5. **Departure date:** The calendar stays open after the arrival click. Navigate to the departure month if needed, then click the departure day cell the same way.
6. **Tent count:** Click `mat-select#equipment-field`, then click the `mat-option` matching `"1 Tent"`, `"2 Tents"`, or `"3 Tents"` per `TENT_COUNT`.
7. Click `#actionSearch`.
8. Wait for `#list-view-button` to appear (up to 20 seconds).
9. Capture the current page URL — this is the results URL used to initialize all additional tabs (FR-5b).
10. Print `"✅ Search complete. Results page loaded."` to the console.

**Edge Cases:**
- `CAMP_NAME` autocomplete returns no matches: print `"Error: No autocomplete match for '${CAMP_NAME}'. Check CAMP_NAME in .env."` and exit.
- Calendar navigation cannot reach the target month after 12 next-month clicks: print `"Error: Could not navigate calendar to target month."` and exit.
- Target day not found in the calendar: print `"Error: ${ARRIVAL_DATE or DEPARTURE_DATE} day not found in calendar."` and exit.
- `#list-view-button` does not appear within 20 seconds: print `"Error: Results page did not load. The site may be slow or CAMP_ID/MAP_ID may be wrong."` and exit.

**Acceptance Criteria:**
- [ ] Script fills the park autocomplete with `CAMP_NAME` and selects the first match.
- [ ] Script sets arrival and departure dates via calendar clicks (not `.fill()`), using `page.evaluate()` DOM calls to bypass the CDK overlay backdrop.
- [ ] Script selects the correct tent count option.
- [ ] Script clicks Search and waits for `#list-view-button`.
- [ ] Script captures and retains the results page URL for additional tabs.
- [ ] Script exits with specific error messages for each failure mode.

---

### FR-5: Campsite List Drill-In (Per Tab)

**Description:** On any tab that has reached the results page, the script switches to list view, drills into the campground-level campsite list, and expands it fully. This sequence runs once per tab.

**Tab 1:** Runs immediately after FR-4 completes.
**Tabs 2–N:** Runs after FR-5b (tab initialization) completes for that tab.

**Behavior:**
1. Click `#list-view-button` to switch to list view.
2. Wait 1.5 seconds for the list to render.
3. Click `#mapLink-button-0` to drill from park-level into the campground-level campsite list.
4. Wait 2 seconds for campsite rows to render.
5. Repeatedly click `#loadMoreButton` (waiting 1 second after each click) until it is no longer visible.
6. Print `"✅ Campsite list fully expanded. (tab ${n})"` to the console.

**Edge Cases:**
- `#mapLink-button-0` not found: print `"Error: Could not find campground entry in list. Check CAMP_ID/MAP_ID in .env."` and exit.
- `#loadMoreButton` never disappears: stop after 30 clicks and continue; print `"⚠️  Stopped expanding list after 30 clicks. (tab ${n})"`.

**Acceptance Criteria:**
- [ ] Script runs this sequence independently on each tab.
- [ ] Script clicks `#loadMoreButton` until invisible or 30 clicks reached.
- [ ] Script exits with an error if `#mapLink-button-0` is not found.

---

### FR-5b: Additional Tab Initialization (Tabs 2–N)

**Description:** For each campsite beyond the first, the script opens a new browser tab in the same browser context, navigates directly to the results URL captured in FR-4, and triggers campsite data loading.

**Behavior:**
1. For each site number in `SITE_NUMBERS` after the first:
   a. Open a new page in the same browser context (`context.newPage()`).
   b. Print `"🗂  Opening tab ${n} for campsite #${siteNumber}..."` to the console.
   c. Navigate the new tab to the results URL captured in FR-4 (with `waitUntil: 'networkidle'`).
   d. Click `#actionSearch` to trigger campsite availability data loading.
   e. Wait for `#list-view-button` to appear (up to 20 seconds).
   f. Run FR-5 (drill-in) on this tab.
   g. Run FR-6 (pre-staging) on this tab for its assigned site number.
2. Additional tabs are initialized and pre-staged **sequentially** (tab 2 fully complete before tab 3 starts). All of this happens before 7 AM, so sequential order is acceptable.

**Edge Cases:**
- `#list-view-button` does not appear on an additional tab within 20 seconds: print `"⚠️  Tab ${n} (campsite #${siteNumber}) failed to load results. Skipping this tab."` and continue with the remaining tabs.
- If all tabs fail to initialize (only tab 1 was successful at FR-4): proceed with tab 1 only.

**Acceptance Criteria:**
- [ ] Each additional tab is opened in the same browser context as tab 1 (shared session/cookies).
- [ ] Each additional tab navigates to the captured results URL and clicks `#actionSearch`.
- [ ] Tabs are initialized sequentially.
- [ ] A tab that fails to load prints a warning and is skipped — the script does not exit.

---

### FR-6: Target Campsite Pre-Staging (Per Tab)

**Description:** On each tab, the script finds the row for that tab's assigned campsite, clicks its Details link to open the detail panel, and confirms the Reserve button is visible.

**Behavior:**
1. Scan all visible campsite rows for one whose site number column text **exactly matches** the assigned site number for this tab (not a substring — `"8"` must not match `"18"` or `"28"`).
2. Within that row, find the `<span>` with text `"Details"`, scroll it into view, and click it.
3. Wait up to 5 seconds for the campsite detail panel to open and `.reserve-button` to become visible.
4. Store a reference to this tab's `.reserve-button` locator for use at click time (FR-7).
5. Print `"✅ Pre-staged: Campsite #${siteNumber} — Reserve button visible. (tab ${n})"` to the console.

**Edge Cases:**
- The assigned site number is not found in any campsite row: print `"⚠️  Campsite #${siteNumber} not found in list. Skipping tab ${n}."` — do NOT exit. Continue pre-staging remaining tabs.
- `.reserve-button` does not appear within 5 seconds of clicking Details: print `"⚠️  Reserve button did not appear for campsite #${siteNumber}. Skipping tab ${n}."` — do NOT exit.
- Campsite row shows "Unavailable": proceed regardless. The button is always enabled; the booking window determines success, not the pre-7am availability display.
- If zero tabs are successfully pre-staged (every site number failed): print `"Error: No campsites could be pre-staged. Check SITE_NUMBERS in .env."` and exit.

**Acceptance Criteria:**
- [ ] Site number match is exact (not substring).
- [ ] Script scrolls the Details span into view before clicking.
- [ ] Script waits for `.reserve-button` to be visible before declaring pre-staging complete.
- [ ] A missing or failed site prints a warning and is skipped — the script does not exit unless ALL sites fail.
- [ ] Script exits only when zero tabs are successfully pre-staged.
- [ ] Script does not warn or exit based on a campsite's "Unavailable" status.

---

### FR-7: Countdown Display

**Description:** Once all tabs are pre-staged (or skipped), the script displays a live countdown until 7:00:00.001 AM.

**Behavior:**
1. Print `"⏳ ${n} tab(s) pre-staged. Waiting for 7:00:00.001 AM..."` (where n is the number of successfully pre-staged tabs).
2. Every second, overwrite the current console line:
   `"⏳ T-minus 4m 32s..."`
3. When fewer than 10 seconds remain, update every 100ms.
4. When fewer than 1 second remains, stop the countdown and enter the precision wait (FR-8).

**Edge Cases:**
- Script reaches the countdown phase after 7:00:00.001 AM has already passed: print `"⚠️  7:00:00.001 AM has already passed. Clicking Reserve immediately."` and proceed directly to FR-8 with no wait.

**Acceptance Criteria:**
- [ ] Countdown shows the number of successfully pre-staged tabs.
- [ ] Countdown updates every second, switching to every 100ms under 10 seconds.
- [ ] If 7:00:00.001 AM has passed, script warns and fires immediately.

---

### FR-8: Simultaneous Reserve Click at 7:00:00.001 AM

**Description:** At precisely 7:00:00.001 AM local time, the script fires Reserve button clicks on all pre-staged tabs simultaneously using a hybrid timing strategy, then stops. No success detection, no page monitoring, no retries.

**Behavior:**
1. Compute milliseconds remaining until 7:00:00.001 AM local time.
2. Use a coarse `setTimeout` to sleep until approximately 150ms before the target timestamp.
3. In the `setTimeout` callback, enter a `Date.now()` busy-wait that spins until `Date.now() >= targetMs`.
4. Upon exiting the busy-wait, immediately call `Promise.all(tabs.map(tab => tab.reserveButton.click()))` to fire all clicks in the same event-loop tick.
5. Print `"🎯 Reserve clicked on ${n} tab(s) simultaneously at ${new Date().toISOString()}"` to the console.
6. Proceed directly to FR-9 (keepalive). No waiting, no checking, no reloading.

**Edge Cases:**
- One or more `.reserve-button` locators are no longer attached (tab navigated away or page crashed between pre-staging and 7am): the failing click(s) throw; catch the error per tab, print `"⚠️  Click failed on tab ${n} (campsite #${siteNumber}): ${error.message}"`, and continue. Other tabs' clicks are not affected.
- All clicks throw: print all individual errors, then proceed to FR-9.

**Acceptance Criteria:**
- [ ] All Reserve clicks fire in a single `Promise.all()` call — not sequentially.
- [ ] Timing uses coarse sleep + `Date.now()` busy-wait for the final ~150ms.
- [ ] Console logs the exact ISO timestamp immediately after the clicks fire.
- [ ] A click error on one tab does not prevent clicks on other tabs.
- [ ] Script performs no success detection, no page reload, and no retry after the clicks.

---

### FR-9: Post-Click Browser Keepalive

**Description:** Immediately after firing the Reserve clicks, the script keeps all browser tabs open indefinitely so the user can complete checkout in whichever tab succeeded.

**Behavior:**
1. Print `"✅ Done. Complete your booking in the browser. Press Ctrl+C to exit."` to the console.
2. Enter a keepalive state — the script does not exit, navigate, close any tabs, or take any further automated action.
3. The user presses Ctrl+C when they are finished.
4. On SIGINT, the script exits cleanly.

**Edge Cases:**
- User manually closes the browser window before Ctrl+C: Playwright throws a target closed error; the script may exit. This is acceptable.

**Acceptance Criteria:**
- [ ] All browser tabs remain open and interactive after the Reserve clicks.
- [ ] Script takes no further automated action after the clicks.
- [ ] Script exits on Ctrl+C.
- [ ] Console message after clicks tells the user to complete booking manually and press Ctrl+C to exit.

---

## Non-Functional Requirements

- **Timing precision:** Reserve clicks must fire within 50ms of 7:00:00.001 AM local time (measured by the ISO timestamp logged immediately after `Promise.all` resolves). Hybrid coarse-sleep + `Date.now()` busy-wait is used; the busy-wait window is approximately 150ms, consuming one CPU core for ~150ms at 7 AM.
- **Simultaneity:** All N clicks must be issued in a single `Promise.all()` call. No sequential firing.
- **Performance:** The full pre-staging sequence (login through all tabs pre-staged) must complete within 5 minutes under normal network conditions.
- **Browser mode:** Chromium runs in headful (non-headless) mode at all times.
- **Error surfacing:** Every fatal error prints a human-readable message identifying the problem and the `.env` variable to check. Non-fatal per-tab errors print warnings and allow the script to continue. No silent failures.
- **Credentials security:** `BC_PARKS_LOGIN` and `BC_PARKS_PASSWORD` are read only from `.env`. Never logged, never written to disk in any other form, never appear in process arguments.
- **Platform:** macOS and Linux. No Windows support required.
- **Runtime:** Node.js v20+. Playwright Chromium browser.
- **Setup:** Clone → `npm install` → `npx playwright install chromium` → copy `.env.example` to `.env` and fill in values → `npm start` (or `npx tsx src/index.ts`).

---

## `.env.example` File

```
# Login credentials for camping.bcparks.ca
BC_PARKS_LOGIN=your@email.com
BC_PARKS_PASSWORD=yourpassword

# Campground IDs — find these in the URL after searching for your campground:
# resourceLocationId=<CAMP_ID> and mapId=<MAP_ID> (strip the leading minus sign)
CAMP_ID=2147483543
MAP_ID=2147483429

# Human-readable campground name — must match the autocomplete on the site
CAMP_NAME=Rolley Lake

# Booking parameters
ARRIVAL_DATE=2026-08-27       # YYYY-MM-DD
DEPARTURE_DATE=2026-08-30     # YYYY-MM-DD
SITE_NUMBERS=8,12,15          # Comma-separated list of campsite numbers (1–5 values)
TENT_COUNT=2                  # 1, 2, or 3
```

---

## Console Output Summary

Expected console output for a successful 3-tab run:

```
─────────────────────────────────────────
BC Parks Auto-Booker — booking summary
─────────────────────────────────────────
Campground : Rolley Lake (CAMP_ID=2147483543)
Dates      : Aug 27, 2026 → Aug 30, 2026 (3 nights)
Sites      : #8, #12, #15  (3 tabs — simultaneous click)
Tents      : 2
Target     : 7:00:00.001 AM (local time)
─────────────────────────────────────────
Launching browser and logging in...
✅ Logged in successfully.
✅ Search complete. Results page loaded.
✅ Campsite list fully expanded. (tab 1)
✅ Pre-staged: Campsite #8 — Reserve button visible. (tab 1)
🗂  Opening tab 2 for campsite #12...
✅ Campsite list fully expanded. (tab 2)
✅ Pre-staged: Campsite #12 — Reserve button visible. (tab 2)
🗂  Opening tab 3 for campsite #15...
✅ Campsite list fully expanded. (tab 3)
✅ Pre-staged: Campsite #15 — Reserve button visible. (tab 3)
⏳ 3 tab(s) pre-staged. Waiting for 7:00:00.001 AM...
⏳ T-minus 4m 32s...
... (countdown) ...
⏳ T-minus 1s...
🎯 Reserve clicked on 3 tab(s) simultaneously at 2026-08-27T14:00:00.001Z
✅ Done. Complete your booking in the browser. Press Ctrl+C to exit.
```

Example output when one site number is not found during pre-staging:

```
...
✅ Pre-staged: Campsite #8 — Reserve button visible. (tab 1)
🗂  Opening tab 2 for campsite #99...
✅ Campsite list fully expanded. (tab 2)
⚠️  Campsite #99 not found in list. Skipping tab 2.
🗂  Opening tab 3 for campsite #15...
✅ Campsite list fully expanded. (tab 3)
✅ Pre-staged: Campsite #15 — Reserve button visible. (tab 3)
⏳ 2 tab(s) pre-staged. Waiting for 7:00:00.001 AM...
...
🎯 Reserve clicked on 2 tab(s) simultaneously at 2026-08-27T14:00:00.001Z
✅ Done. Complete your booking in the browser. Press Ctrl+C to exit.
```

---

## Out of Scope

- Automated payment, form-filling, or any interaction beyond the Reserve button clicks.
- Monitoring which tab succeeded after clicking Reserve.
- Automatically closing non-winning tabs.
- Any fallback or retry logic after the clicks fire.
- Notifications (push, SMS, email) at any point.
- Multi-user support or shared hosting.
- A graphical UI or web interface.
- Account creation, password recovery, or 2FA handling.
- Windows support.
- Headless mode.
- Saving or reusing browser sessions across runs (fresh login every time).
- Interactive CLI prompts — all configuration is via `.env`.

---

## Open Questions

1. **Equipment IDs for 2 Tents and 3 Tents** — The prototype confirmed `equipmentId=-32768` for 1 Tent. The IDs for `TENT_COUNT=2` and `TENT_COUNT=3` must be confirmed from the live site's network requests (the `equipmentId` param in the `/api/availability/map` API call after clicking Search) before those values can be supported. Confirm and hard-code the mapping during implementation.

2. **`#actionSearch` on additional tabs after URL navigation** — Additional tabs (FR-5b) navigate directly to the captured results URL and then click `#actionSearch`. Confirm during implementation that this correctly triggers the campsite availability API call (`/api/availability/map`) on a freshly opened tab, and that `#list-view-button` subsequently appears. If the SPA requires re-filling the search form on a new tab, FR-5b must be updated to include that step.

3. **`#mapLink-button-0` across campgrounds** — Confirmed at Rolley Lake. Verify this ID is stable for other campgrounds (it refers to the first campground entry in the park-level list, which should always be index 0 for single-campground parks).

4. **Campsite number exact-match implementation** — Lock in the column-text exact-match strategy during implementation and test against site numbers like `"8"` to confirm they don't accidentally match `"18"`, `"28"`, or `"80"`.
