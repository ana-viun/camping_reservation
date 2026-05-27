# Project Idea: BC Parks Campsite Auto-Booker

## Problem Statement
BC provincial campground spots on https://camping.bcparks.ca/ open for reservation exactly 3 months before the arrival date, at 7:00am sharp. Demand is so high that popular campsites are gone within seconds of opening. A human manually clicking through the site at 7am cannot compete with other users who may be using automation or simply have faster reflexes and connections.

The goal is to automate the browser interactions leading up to 7am so the tool can click the "Reserve" button at the exact moment the spot becomes bookable — faster and more reliably than a human ever could.

## Target Users
A single technical user (developer) running this tool on their own machine for personal use. No polished UI or onboarding flow is needed.

## Proposed Solution
A Python CLI script using Playwright for browser automation. Before 7am, the tool logs in, navigates to the target campground, pre-selects the desired dates and tent count, and opens the specific campsite — fully staged and ready. At exactly 7am, it clicks the "Reserve" button. The browser session remains open so the user can complete the payment flow manually.

## Scope

### In Scope
- Login to `camping.bcparks.ca` using credentials from a `.env` file (`BC_PARKS_LOGIN`, `BC_PARKS_PASSWORD`)
- Interactive CLI prompts to collect: campground name, arrival/departure dates, number of tents, campsite number
- Automated navigation to the target campground page
- Pre-selection of desired dates and tent count before 7am
- Locating and opening the specific campsite's booking page
- Countdown/wait until exactly 7:00:00am local time
- Clicking the "Reserve" button at 7am sharp
- Keeping the browser session open for the user to complete payment manually

### Out of Scope
- Automated payment or form completion beyond the Reserve click
- Fallback/backup site logic if the target site is unavailable
- Notifications or alerting system
- Multi-user support or shared hosting
- A graphical UI or web interface
- Account creation or password recovery

## Constraints
- **Platform**: macOS/Linux (developer's own machine)
- **Language**: Python
- **Browser Automation**: Playwright (headful mode so user can take over after Reserve is clicked)
- **Credentials**: Stored in `.env` file, never hardcoded
- **Timing precision**: The Reserve click must fire as close to 7:00:00.000am as possible
- **No headless mode**: Browser must be visible so the user can complete checkout manually

## Success Criteria
- The tool successfully clicks "Reserve" within the first second of 7:00am
- The browser session remains alive and usable for manual checkout after the click
- Setup requires nothing more than installing dependencies and filling in a `.env` file
- The tool runs end-to-end without manual intervention between launch and the 7am click
