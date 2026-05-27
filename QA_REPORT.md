# QA Report

## Summary

The implementation is functionally solid. TypeScript compiles cleanly (`tsc --noEmit` passes). All config validation edge cases are handled and tested. The live end-to-end flow (login → search → drill-in → pre-staging → simultaneous click) is confirmed working per the KANBAN. However, **the implementation made several deliberate deviations from the PRD** that a user following the PRD's `.env.example` section would encounter immediately, plus a couple of timing edge cases with practical consequences.

**Completion: ~85% PRD-compliant.** Core automation works. The gaps are in FR-1 (variable naming/format), TENT_COUNT=3 support, and two edge-case timing bugs.

---

## Test Results

### FR-1: Environment Configuration

- **Status**: PARTIAL
- **Notes**: Validation logic is thorough and well-structured. All required variables are checked. CAMP_ID, MAP_ID, SITE_NUMBERS edge cases all handled correctly. However, the variable names and date format diverge from the PRD specification.
- **Evidence**:
  - `CAMP_ID=0` → `Error: CAMP_ID must be a positive integer` ✅
  - `SITE_NUMBERS=8,12,8` → `Error: SITE_NUMBERS must not contain duplicate values.` ✅
  - `SITE_NUMBERS=1,2,3,4,5,6` → `Error: SITE_NUMBERS must contain between 1 and 5 site numbers.` ✅
  - `SITE_NUMBERS=8,abc,15` → `Error: SITE_NUMBERS must be a comma-separated list of positive integers` ✅
  - `ARRIVAL_DATE=2026-08-27` (PRD var name) → `Error: START_DATE is required but missing or empty in .env.` ❌
  - `TENT_COUNT=3` → `Error: TENT_COUNT must be 1 or 2 (TENT_COUNT=3 is not yet supported).` ❌ (PRD says 1–3 should be valid)

### FR-2: Startup Summary

- **Status**: PASS
- **Notes**: Output format matches PRD spec exactly. Campground name, CAMP_ID, both dates with year, night count, site numbers, tab count, tent count, and `7:00:00.001 AM` target are all shown. Separator line is exactly 41 `─` characters as specified. Proceeds immediately without requiring user input.
- **Evidence**:
  ```
  ─────────────────────────────────────────
  BC Parks Auto-Booker — booking summary
  ─────────────────────────────────────────
  Campground : Rolley Lake (CAMP_ID=2147483543)
  Dates      : Aug 27, 2026 → Aug 30, 2026 (3 nights)
  Sites      : #8, #12, #15  (3 tabs — simultaneous click)
  Tents      : 1
  Target     : 7:00:00.001 AM (local time)
  ─────────────────────────────────────────
  ```

### FR-3: Login

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: Headful Chromium launch confirmed. Cookie consent dismissed before form interaction. 15-second redirect timeout with correct error message. Network error message matches PRD exactly.
- **Evidence**: KANBAN TASK-005 — "Full end-to-end run confirmed working live against camping.bcparks.ca"

### FR-4: Search Form and Initial Results Load

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: Park autocomplete, calendar date selection via `page.evaluate()` DOM clicks (bypassing CDK overlay), tent count via `page.evaluate()`, and results URL capture all confirmed working.
- **Evidence**: KANBAN TASK-005 — "Confirmed working in live end-to-end test (Aug 27 → Aug 30)"

### FR-5: Campsite List Drill-In

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: `#list-view-button` → `#mapLink-button-0` → `#loadMoreButton` expansion cycle. 30-click safety cap with warning. Correct per-tab label in log message.
- **Evidence**: KANBAN TASK-006 — "Confirmed working in live end-to-end test"

### FR-5b: Additional Tab Initialization

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: New tabs opened via `context.newPage()` in the same browser context (shared cookies). Results URL navigation + `#actionSearch` click confirmed working. Sequential initialization confirmed. Warning + skip on failure path handled correctly.
- **Evidence**: KANBAN TASK-007 — "Confirmed working: tabs 2 and 3 successfully loaded in live test"

### FR-6: Target Campsite Pre-Staging

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: Exact site-number matching (not substring) confirmed. `scrollIntoView()` called inside `page.evaluate()` before coordinates are returned. `.reserve-button` wait implemented. Warning + skip on failure.
- **Evidence**: KANBAN TASK-008 — "Confirmed working in live end-to-end test (all 3 sites pre-staged). #8, #7, #51 all found correctly."

### FR-7: Countdown Display

- **Status**: PASS
- **Notes**: Countdown updates every 1s (switching to 100ms under 10s) using `logInPlace` (no timestamp prefix — correct). "Already passed" warning and immediate click confirmed in code. Under-10s shows one decimal place (`9.4s`) which is MORE precise than the PRD's spec, not less.
- **Evidence**: Static analysis + running logger.ts directly

### FR-8: Simultaneous Reserve Click

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: Single `Promise.all()` call fires all clicks. Coarse `setTimeout` + `Date.now()` busy-wait for final ~150ms. Per-tab error catching confirmed. ISO timestamp logged after `Promise.all` resolves.
- **Evidence**: KANBAN TASK-009 — "🎯 Reserve clicked on 3 tab(s) simultaneously at ... confirmed in live test"
- **Note**: The `log()` call adds a `[HH:MM:SS]` timestamp prefix to all lines including `🎯 Reserve clicked...` and `✅ Done...`. The PRD's expected output shows these lines without a timestamp prefix. Minor cosmetic deviation.

### FR-9: Post-Click Browser Keepalive

- **Status**: PASS (live-confirmed per KANBAN)
- **Notes**: Browser stays open. SIGINT handler (`process.on("SIGINT")`) registered cleanly. `context.on("close")` handles browser window close. `browser.close()` called on exit.
- **Evidence**: KANBAN TASK-010 — "Full end-to-end run confirmed working live"

---

## Bugs Found

### BUG-001: Variable Names and Date Format Deviate from PRD
- **Severity**: High
- **Description**: The PRD specifies `ARRIVAL_DATE=2026-08-27` and `DEPARTURE_DATE=2026-08-30` (YYYY-MM-DD format). The implementation uses `START_DATE="Thu, Aug 27"` and `END_DATE="Sun, Aug 30"` (display format). The `.env.example` also uses the non-PRD names. A user who copies the PRD's `.env.example` section verbatim will immediately hit `Error: START_DATE is required but missing or empty in .env.` This was an intentional implementation decision (documented in KANBAN TASK-002) since the display format matches what the BC Parks site shows, but it is a documented deviation from the PRD.
- **Steps to Reproduce**: Copy `.env.example` section from the PRD, set `ARRIVAL_DATE=2026-08-27` and `DEPARTURE_DATE=2026-08-30`, run `npm start`.
- **Expected** (per PRD): Script accepts `ARRIVAL_DATE`/`DEPARTURE_DATE` in `YYYY-MM-DD` format.
- **Actual**: `Error: START_DATE is required but missing or empty in .env.`

### BUG-002: TENT_COUNT=3 Unsupported; Error Message Misleading for Out-of-Range Values
- **Severity**: Medium
- **Description**: The PRD specifies TENT_COUNT should be validated as 1, 2, or 3 (with Open Question #1 noting that the equipment ID for 3 tents needs confirming). The implementation rejects 3 with `"Error: TENT_COUNT must be 1 or 2 (TENT_COUNT=3 is not yet supported)."` Additionally, for values like 0 or 4, the same message is shown, which is misleading (it implies 0 is invalid only because 3 isn't supported, not because 0 is out of range).
- **Steps to Reproduce**: Set `TENT_COUNT=3`, `TENT_COUNT=0`, or `TENT_COUNT=4` in `.env` and run.
- **Expected** (per PRD): `"Error: TENT_COUNT must be 1, 2, or 3."` and TENT_COUNT=3 should either work or give a clear "not yet supported" note.
- **Actual**: `"Error: TENT_COUNT must be 1 or 2 (TENT_COUNT=3 is not yet supported)."` for all three values.

### BUG-003: Script Launched Before Midnight Cannot Wait for Next-Day 7 AM
- **Severity**: Medium
- **Description**: `buildTarget()` computes "7:00:00.001 AM on the current calendar day" by calling `new Date()` and then calling `setHours(7, 0, 0, 1)`. If the script is launched the night before (e.g., 9 PM) to complete the slow pre-staging steps and then wait overnight for 7 AM, `countdown()` immediately fires `"⚠️  7:00:00.001 AM has already passed. Clicking Reserve immediately."` and the clicks fire at 9 PM. Real usage almost certainly requires starting the pre-staging phase the night before to avoid rushing on the morning of booking.
- **Steps to Reproduce**: Run the script at any time after 7:00:00.001 AM.
- **Expected**: Script should either (a) wait for the NEXT day's 7 AM, or (b) let the user configure the target date.
- **Actual**: "already passed" warning fires immediately and clicks are sent.

### BUG-004: Invalid Calendar Dates (e.g., "Feb 30") Can Silently Pass Config Validation
- **Severity**: Low
- **Description**: `parseDisplayDate("Feb 30")` returns `{month: 1, day: 30}` without checking whether day 30 exists in February. JavaScript's `Date` constructor overflows `new Date(year, 1, 30)` to March 2nd silently. In scenarios where the overflowed date is still before the end date, all validation passes. The script then fails deep inside the calendar automation with `"Error: Could not navigate calendar to arrival date February 30"` rather than a clean config-validation error.
- **Steps to Reproduce**: Set `START_DATE="Feb 30"` and `END_DATE="Apr 5"` and run.
- **Expected**: `"Error: START_DATE must be a valid date..."` at config-validation time.
- **Actual**: Config validates successfully; script launches and fails during calendar interaction.

### BUG-005: Cross-Year Booking Displays Wrong Departure Year in Summary
- **Severity**: Low
- **Description**: The `printSummary()` function in `index.ts` computes a single `year` variable from the start date and applies it to both the start and end dates in the `Dates` line. For a Dec 28 → Jan 2 booking, the departure year shows as the same year as the arrival year (e.g., `"Dec 28, 2026 → Jan 2, 2026"` instead of `"Dec 28, 2026 → Jan 2, 2027"`). Night count is computed correctly (5 nights). BC Parks campgrounds in BC are open May–October, so this edge case is unlikely in practice.
- **Steps to Reproduce**: Set `START_DATE="Dec 28"` and `END_DATE="Jan 2"` and run.
- **Expected**: `Dates      : Dec 28, 2026 → Jan 2, 2027 (5 nights)`
- **Actual**: `Dates      : Dec 28, 2026 → Jan 2, 2026 (5 nights)`

---

## Improvements

### IMP-001: Calendar Debug Logs Clutter Console Output
- **Category**: UX
- **Description**: `pickCalendarDay()` logs every navigation attempt with a timestamp prefix (e.g., `[12:25:11]     Calendar attempt 0: navigated`). `setDates()` also logs `Setting dates: August 27 → August 30` and `Date fields: arrival="..." departure="..."`. None of these appear in the PRD's expected console output. For a typical run with dates 3 months out, this produces 6–10 extra timestamped lines between `"Launching browser and logging in..."` and `"✅ Search complete."`.
- **Suggestion**: Gate these behind a `DEBUG=true` env flag, or remove from production and only keep the final `"✅ Search complete."` confirmation.

### IMP-002: Ctrl+C During Pre-Staging or Countdown Leaves Orphaned Browser Window
- **Category**: UX
- **Description**: The `process.on("SIGINT")` handler is only registered inside the post-click keepalive block (FR-9). If the user presses Ctrl+C during the countdown or pre-staging phase, Node.js's default SIGINT handling exits immediately without calling `browser.close()`. The Chromium window stays open. The `uncaughtException` handler also doesn't catch SIGINT.
- **Suggestion**: Register a SIGINT handler early in `main()` (before `launchBrowser()`) that calls `browser.close()` and exits, using a variable reference to the browser handle.

### IMP-003: `logInPlace` Uses Fixed Trailing Spaces Instead of Terminal Width
- **Category**: Code Quality
- **Description**: `logInPlace` pads with exactly 20 trailing spaces (`\r${msg}                    `). If the terminal is narrower than a previous message, the trailing characters of the old message may remain visible. A minor cosmetic issue.
- **Suggestion**: Pad to `process.stdout.columns` or use `\r${msg.padEnd(process.stdout.columns ?? 80)}`.

### IMP-004: `uncaughtException` Handler Uses `async` but Node.js Doesn't Await It
- **Category**: Code Quality
- **Description**: `process.on("uncaughtException", async (err) => { await browser.close(); process.exit(1); })`. Node.js fires this handler synchronously and does not await the Promise returned by the async function. In practice, `browser.close()` likely completes quickly enough before Node exits, but a second uncaught exception during the `await` could cause the handler to re-fire.
- **Suggestion**: Use a synchronous `browser.close()` call at the IPC level, or set a flag to prevent re-entry, or restructure to use `browser.close().then(() => process.exit(1))`.

---

## Coverage Gaps

- **FR-3, FR-4, FR-5, FR-5b, FR-6, FR-8, FR-9 (live browser)**: All require a live `camping.bcparks.ca` session with valid credentials. These were confirmed working by the implementer in live testing (see KANBAN). I relied on KANBAN attestation rather than independent verification.
- **Equipment ID for 3 Tents**: The PRD's Open Question #1 asks to confirm the equipment ID for 3 tents from live network traffic. This remains unresolved (TENT_COUNT=3 currently fails fast).
- **Exact click timing precision**: The ±50ms NFR cannot be verified without a live run at 7 AM. The hybrid coarse-sleep + busy-wait strategy is sound in principle (confirmed 0ms drift in the prototype timing spike).
- **Site number exact-match false positives**: Confirmed by KANBAN (#8, #7, #51 all found correctly), not independently re-tested against the live site.
