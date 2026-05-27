# KANBAN — BC Parks Campsite Auto-Booker

## IN PROGRESS

_(none)_

## TODO

### TASK-011: Fix BUG-001 — Align Variable Names and Date Format with PRD
- **Description**: The PRD specifies `ARRIVAL_DATE=2026-08-27` and `DEPARTURE_DATE=2026-08-30` (YYYY-MM-DD format). The implementation uses `START_DATE="Thu, Aug 27"` and `END_DATE="Sun, Aug 30"` (display format). Update `src/config.ts` to read `ARRIVAL_DATE`/`DEPARTURE_DATE` in YYYY-MM-DD, parse them using `Date.parse()` or a split-based validator, and update `.env.example` accordingly. Alternatively, if the display-format approach is deliberately retained, document the deviation in `README.md` and update the PRD's `.env.example` section.
- **Blocked by**: none
- **Acceptance Criteria**:
  - [ ] `ARRIVAL_DATE=2026-08-27` and `DEPARTURE_DATE=2026-08-30` (YYYY-MM-DD) are accepted.
  - [ ] Invalid dates like `ARRIVAL_DATE=2026-13-01` produce `"Error: ARRIVAL_DATE must be a valid date in YYYY-MM-DD format."`.
  - [ ] `DEPARTURE_DATE` before or equal to `ARRIVAL_DATE` produces `"Error: DEPARTURE_DATE must be after ARRIVAL_DATE."`.
  - [ ] `.env.example` matches the PRD's example exactly.
  - [ ] All downstream uses of `startMonth`/`startDay`/`endMonth`/`endDay` still work for calendar navigation.
- **PRD Reference**: FR-1

---

### TASK-012: Fix BUG-002 — Support TENT_COUNT=3 or Improve Error Message
- **Description**: The PRD says TENT_COUNT must be 1, 2, or 3. The implementation rejects 3 and also gives a misleading error for values like 0 or 4 ("must be 1 or 2 (TENT_COUNT=3 is not yet supported)"). Either (a) confirm the equipment ID for 3 tents from live site network traffic and add support, or (b) update the error message to be accurate for all invalid values.
- **Blocked by**: none
- **Acceptance Criteria**:
  - [ ] If supporting 3 tents: `TENT_COUNT=3` works and selects "3 Tents" in the form.
  - [ ] If not supporting 3 tents: `TENT_COUNT=3` prints `"Error: TENT_COUNT must be 1 or 2 (3 tents not yet supported — confirm equipmentId from site)."` or similar.
  - [ ] `TENT_COUNT=0` prints `"Error: TENT_COUNT must be 1, 2, or 3."` (not a message implying 3 is the reason 0 is invalid).
  - [ ] `TENT_COUNT=4` prints the same clean error.
- **PRD Reference**: FR-1

---

### TASK-013: Fix BUG-003 — Script Launched Before Midnight Cannot Wait for Next-Day 7 AM
- **Description**: `buildTarget()` computes "7:00:00.001 AM TODAY". If the script is launched after 7 AM the night before, the countdown fires immediately ("already passed"). Real usage requires starting the pre-staging steps the night before (could take 5+ minutes) then waiting overnight. Fix by either: (a) when `buildTarget()` detects 7 AM is past, advance the target to tomorrow's 7 AM, or (b) add a `TARGET_DATE` (or derive it from `ARRIVAL_DATE` after TASK-011) so the target is `ARRIVAL_DATE at 07:00:00.001`.
- **Blocked by**: none (TASK-011 optional dependency for approach b)
- **Acceptance Criteria**:
  - [ ] Script launched at 9 PM correctly waits until 7:00:00.001 AM the following morning.
  - [ ] Countdown shows correct hours remaining (e.g., `"T-minus 10h 0m 0s..."`).
  - [ ] If it is already past 7 AM on the target date (not just today), the "already passed" warning fires correctly.
- **PRD Reference**: FR-7, FR-8

---

### TASK-014: Fix BUG-004 — Validate Calendar Date Existence in parseDisplayDate
- **Description**: `parseDisplayDate("Feb 30")` returns `{month:1, day:30}` without checking if that day exists in that month. JavaScript's `Date` constructor silently overflows invalid dates (Feb 30 → March 2). With a later valid end date, the config validation passes and the error only surfaces during live calendar automation. Add a calendar-validity check in `parseDisplayDate()`.
- **Blocked by**: none
- **Acceptance Criteria**:
  - [ ] `parseDisplayDate("Feb 30")` returns `null`.
  - [ ] `parseDisplayDate("Apr 31")` returns `null`.
  - [ ] `parseDisplayDate("Feb 28")` returns `{month: 1, day: 28}`.
  - [ ] `parseDisplayDate("Feb 29")` returns `null` in non-leap years, `{month:1, day:29}` in leap years (or returns null always for simplicity).
  - [ ] Config validation exits with the correct date-format error rather than later calendar error.
- **PRD Reference**: FR-1

---

### TASK-015: Fix BUG-005 — Cross-Year Booking Shows Wrong Departure Year in Summary
- **Description**: `printSummary()` in `index.ts` computes a single `year` from the start date and applies it to both start and end in the `Dates` line. For a Dec 28 → Jan 2 booking this shows `"Dec 28, 2026 → Jan 2, 2026"` instead of `"Dec 28, 2026 → Jan 2, 2027"`. Night count is correct. BC Parks campgrounds are only open May–October so this edge case is extremely unlikely in practice, but the fix is trivial.
- **Blocked by**: none
- **Acceptance Criteria**:
  - [ ] Departure year is computed independently of arrival year (add 1 year when `endMonth < startMonth`).
  - [ ] Normal same-year bookings still display correctly.
  - [ ] Night count remains unaffected.
- **PRD Reference**: FR-2

## DONE

### TASK-001: Project Scaffolding
- **Description**: Created `package.json` (ESM, playwright/dotenv/tsx deps), `tsconfig.json` (ES2022 strict), `src/` directory, placeholder `src/index.ts`, and `.env.example`.
- **Blocked by**: none
- **Acceptance Criteria**:
  - [x] `package.json` lists `playwright`, `dotenv`, and `tsx` as dependencies.
  - [x] `tsconfig.json` targets ES2022 with strict mode.
  - [x] `src/` directory exists.
  - [x] `.env.example` contains all required variables with comments.
  - [x] `npm install` succeeds.
- **PRD Reference**: NFR

---

### TASK-002: Environment Configuration (FR-1)
- **Description**: `src/config.ts` reads `.env` via `dotenv`, validates all required variables, and exports a typed `Config` object. Uses `START_DATE`/`END_DATE` in display format ("Thu, Aug 27"). Equipment IDs hard-coded: 1 tent → (-32768,-32768), 2 tents → (-32768,-32767). TENT_COUNT=3 fails fast.
- **Blocked by**: TASK-001
- **Acceptance Criteria**:
  - [x] Fails with specific error if `.env` file is missing.
  - [x] Fails with specific error for each missing/empty required variable.
  - [x] Validates `CAMP_ID` and `MAP_ID` are positive integers.
  - [x] Validates `START_DATE`/`END_DATE` are parseable and departure is after arrival.
  - [x] Validates `TENT_COUNT` is 1 or 2 (fails with error for 3 or out of range).
  - [x] Validates `SITE_NUMBERS`: 1–5 unique positive integers.
  - [x] Returns typed `Config` object on success.
- **PRD Reference**: FR-1

---

### TASK-003: Logger Utility
- **Description**: `src/logger.ts` with timestamped `log()` and in-place `logInPlace()` / `logNewLine()` for countdown display.
- **Blocked by**: TASK-001
- **Acceptance Criteria**:
  - [x] `log(msg)` prints with a timestamp prefix.
  - [x] `logInPlace(msg)` overwrites the current line (for countdown).
- **PRD Reference**: FR-7

---

### TASK-004: Calendar Helpers
- **Description**: `src/calendar.ts` ports the confirmed calendar interaction code from the prototype — `pickCalendarDay()` uses `page.evaluate()` DOM clicks to bypass the CDK overlay backdrop. `setDates()` handles the arrival+departure in one session.
- **Blocked by**: TASK-001
- **Acceptance Criteria**:
  - [x] `pickCalendarDay(page, month, day)` navigates months and clicks the correct day using `page.evaluate()`.
  - [x] `setDates(page, ...)` opens arrival calendar, picks both dates in one session with fallback.
  - [x] Confirmed working in live end-to-end test (Aug 27 → Aug 30).
- **PRD Reference**: FR-4

---

### TASK-005: Browser — Launch, Login & Search Form (FR-3, FR-4)
- **Description**: `src/browser.ts` implements `launchBrowser()`, `login()`, and `fillSearchForm()`. Park autocomplete, calendar date picking, tent count (via `page.evaluate()` to bypass CDK overlay), and Search. Returns the results page URL.
- **Blocked by**: TASK-002, TASK-003, TASK-004
- **Acceptance Criteria**:
  - [x] Browser launches in headful mode.
  - [x] Cookie consent dialog dismissed before login form interaction.
  - [x] Credentials filled and form submitted; waits for post-login redirect.
  - [x] Exits with error if login fails within 15 seconds.
  - [x] Navigates to homepage via `#reservations`.
  - [x] Park autocomplete filled and first match selected.
  - [x] Arrival/departure dates set via calendar (not `.fill()`).
  - [x] Tent count selected via `page.evaluate()` DOM click.
  - [x] `#actionSearch` clicked; waits for `#list-view-button`.
  - [x] Returns results page URL.
- **PRD Reference**: FR-3, FR-4

---

### TASK-006: Campsite List Drill-In (FR-5)
- **Description**: `drillIntoList(page, tabN)` — clicks `#list-view-button`, drills via `#mapLink-button-0`, expands with `#loadMoreButton` (up to 30 clicks).
- **Blocked by**: TASK-005
- **Acceptance Criteria**:
  - [x] Clicks `#list-view-button`.
  - [x] Clicks `#mapLink-button-0`; exits with error if not found.
  - [x] Clicks `#loadMoreButton` until invisible or 30 clicks reached (warns at 30).
  - [x] Prints `"✅ Campsite list fully expanded. (tab N)"`.
  - [x] Confirmed working in live end-to-end test.
- **PRD Reference**: FR-5

---

### TASK-007: Additional Tab Initialization (FR-5b)
- **Description**: `initAdditionalTab()` — opens new tab via `context.newPage()`, navigates to results URL, clicks `#actionSearch`, waits for `#list-view-button`, then runs drill-in and pre-staging. Tabs initialized sequentially.
- **Blocked by**: TASK-006
- **Acceptance Criteria**:
  - [x] New tab opened via `context.newPage()` in same browser context.
  - [x] Navigates to captured results URL and clicks `#actionSearch`.
  - [x] Waits for `#list-view-button` (up to 20 seconds); warns and skips on failure.
  - [x] Tabs initialized sequentially.
  - [x] Confirmed working: tabs 2 and 3 successfully loaded in live test.
- **PRD Reference**: FR-5b

---

### TASK-008: Target Campsite Pre-Staging (FR-6)
- **Description**: `preStageSite()` — walks "Details" text nodes, walks UP the DOM to find an ancestor containing the exact site number as a leaf text node (avoiding substring false positives). Clicks the Details element, waits for `.reserve-button`.
- **Blocked by**: TASK-006
- **Acceptance Criteria**:
  - [x] Site number match is exact (not substring — confirmed #8, #7, #51 all found correctly).
  - [x] `scrollIntoView()` called inside `page.evaluate()` before coordinates are returned.
  - [x] Waits up to 5 seconds for `.reserve-button` to appear.
  - [x] Warns and returns null if site not found or button doesn't appear.
  - [x] Prints `"✅ Pre-staged: Campsite #N — Reserve button visible. (tab N)"` on success.
  - [x] Confirmed working in live end-to-end test (all 3 sites pre-staged).
- **PRD Reference**: FR-6

---

### TASK-009: Countdown Display & Simultaneous Click (FR-7, FR-8)
- **Description**: `src/timing.ts` — `countdown()` updates every 1s (→100ms under 10s), `waitUntilTarget()` uses hybrid coarse-sleep + `Date.now()` busy-wait, `fireReserveClicks()` fires all clicks in a single `Promise.all()`.
- **Blocked by**: TASK-008
- **Acceptance Criteria**:
  - [x] Countdown updates every second, switching to 100ms under 10 seconds.
  - [x] Warns and fires immediately if 7:00:00.001 AM has already passed.
  - [x] Coarse `setTimeout` + `Date.now()` busy-wait for final ~150ms.
  - [x] All clicks fired in single `Promise.all()`.
  - [x] ISO timestamp logged immediately after clicks.
  - [x] Per-tab click errors caught and logged without blocking other clicks.
  - [x] Confirmed working: "🎯 Reserve clicked on 3 tab(s) simultaneously at ..." in live test.
- **PRD Reference**: FR-7, FR-8

---

### TASK-010: Startup Summary & Main Orchestration (FR-2, FR-9)
- **Description**: `src/index.ts` — prints booking summary, wires all modules in order, handles zero-staged exit, post-click keepalive with SIGINT handler.
- **Blocked by**: TASK-002 through TASK-009
- **Acceptance Criteria**:
  - [x] Prints booking summary (campground, dates, sites, tents, target time).
  - [x] Proceeds without user input after summary.
  - [x] Exits with error if zero tabs pre-staged.
  - [x] After clicks prints `"✅ Done. Complete your booking in the browser. Press Ctrl+C to exit."`.
  - [x] Browser stays open after clicks.
  - [x] Exits cleanly on Ctrl+C (SIGINT).
  - [x] Full end-to-end run confirmed working live against camping.bcparks.ca.
- **PRD Reference**: FR-2, FR-9
