/**
 * Session Longevity Spike
 *
 * Tests whether a logged-in BC Parks session survives idle time.
 * Logs in, waits WAIT_MINUTES, then checks if the session is still valid
 * by attempting navigation to the logged-in homepage.
 *
 * Usage: npx tsx --env-file=../../.env spikes/session/test-session.ts
 *
 * Credentials must be in ../../.env:
 *   BC_PARKS_LOGIN=your@email.com
 *   BC_PARKS_PASSWORD=yourpassword
 */

import { chromium, type Page } from "playwright";

const WAIT_MINUTES = 5; // adjust to test different idle durations
const BASE_URL = "https://camping.bcparks.ca";
const LOGIN_URL = `${BASE_URL}/login`;

function getCredentials() {
  const email = process.env["BC_PARKS_LOGIN"];
  const password = process.env["BC_PARKS_PASSWORD"];
  if (!email || !password) {
    console.error(
      "ERROR: BC_PARKS_LOGIN and BC_PARKS_PASSWORD must be set in .env"
    );
    process.exit(1);
  }
  return { email, password };
}

async function login(page: Page, email: string, password: string): Promise<void> {
  console.log(`[${timestamp()}] Navigating to login page...`);
  await page.goto(LOGIN_URL, { waitUntil: "networkidle" });

  console.log(`[${timestamp()}] Logging in as ${email}...`);

  // Try common login field selectors — will need updating based on site exploration
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole("button", { name: /sign in|log in|login/i }).click();

  // Wait for successful navigation away from login
  await page.waitForURL((url) => !url.toString().includes("/login"), {
    timeout: 15_000,
  }).catch(() => {
    throw new Error("Login failed — still on login page after 15s");
  });

  console.log(`[${timestamp()}] ✅ Login successful. Current URL: ${page.url()}`);
}

async function checkSessionAlive(page: Page): Promise<boolean> {
  console.log(`[${timestamp()}] Checking session liveness...`);

  // Navigate to protected page and check if we're still logged in
  await page.goto(BASE_URL, { waitUntil: "networkidle" });

  const currentUrl = page.url();
  const redirectedToLogin = currentUrl.includes("/login");

  if (redirectedToLogin) {
    console.log(`[${timestamp()}] ❌ Session EXPIRED — redirected to login`);
    return false;
  }

  // Check for login/sign-in button (indicates logged-out state)
  const loginButton = page.getByRole("link", { name: /sign in|log in|login/i });
  const hasLoginButton = await loginButton.isVisible().catch(() => false);

  if (hasLoginButton) {
    console.log(`[${timestamp()}] ❌ Session EXPIRED — login button visible`);
    return false;
  }

  console.log(`[${timestamp()}] ✅ Session ALIVE at URL: ${currentUrl}`);
  return true;
}

function timestamp(): string {
  return new Date().toTimeString().split(" ")[0]!;
}

async function main() {
  const { email, password } = getCredentials();

  console.log("=".repeat(60));
  console.log("Session Longevity Spike — BC Parks Sniper");
  console.log("=".repeat(60));
  console.log(`Will idle for ${WAIT_MINUTES} minute(s) after login\n`);

  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  try {
    // Step 1: Login
    await login(page, email, password);

    // Step 2: Take baseline screenshot
    await page.screenshot({
      path: "spikes/session/screenshot-after-login.png",
    });
    console.log(`[${timestamp()}] Screenshot saved: screenshot-after-login.png`);

    // Step 3: Idle wait
    console.log(
      `\n[${timestamp()}] Starting ${WAIT_MINUTES}-minute idle wait...`
    );
    console.log("  (Browser window will stay open — do not interact with it)");
    for (let i = WAIT_MINUTES; i > 0; i--) {
      await new Promise((r) => setTimeout(r, 60_000));
      console.log(`[${timestamp()}] ${i - 1} minute(s) remaining...`);
    }

    // Step 4: Check session
    const alive = await checkSessionAlive(page);

    // Step 5: Take post-idle screenshot
    await page.screenshot({
      path: "spikes/session/screenshot-after-idle.png",
    });
    console.log(`[${timestamp()}] Screenshot saved: screenshot-after-idle.png`);

    // Step 6: Report
    console.log("\n" + "=".repeat(60));
    console.log(
      `RESULT: Session ${alive ? "✅ SURVIVED" : "❌ EXPIRED"} after ${WAIT_MINUTES} minute(s) idle`
    );
    console.log("=".repeat(60));

    if (alive) {
      console.log("\n✅ Finding: Safe to pre-stage the browser before 7am.");
      console.log("   Sessions survive at least this idle duration.");
    } else {
      console.log(
        "\n⚠️  Finding: Session expires within idle window."
      );
      console.log(
        "   Implication: must re-authenticate or refresh closer to 7am."
      );
    }
  } finally {
    await browser.close();
  }
}

main().catch(console.error);
