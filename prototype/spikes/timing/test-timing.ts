/**
 * Timing Precision Spike
 *
 * Tests two approaches for firing an action at an exact timestamp.
 * Runs 10 trials of each and reports mean + max drift in milliseconds.
 *
 * Usage: npx tsx spikes/timing/test-timing.ts
 */

const TRIALS = 10;
const OFFSET_MS = 2000; // fire 2 seconds from now for each trial

// ─── Approach A: setTimeout only ─────────────────────────────────────────────

async function approachA_setTimeout(targetMs: number): Promise<number> {
  return new Promise((resolve) => {
    const delay = targetMs - Date.now();
    setTimeout(() => {
      const actual = Date.now();
      resolve(actual - targetMs);
    }, delay);
  });
}

// ─── Approach B: Coarse sleep + busy-wait spin ────────────────────────────────

async function approachB_hybridSpin(targetMs: number): Promise<number> {
  return new Promise((resolve) => {
    const coarseSleepMs = Math.max(0, targetMs - Date.now() - 150);

    setTimeout(() => {
      // Busy-wait the final ~150ms
      while (Date.now() < targetMs) {
        // spin
      }
      const actual = Date.now();
      resolve(actual - targetMs);
    }, coarseSleepMs);
  });
}

// ─── Approach C: hrtime bigint busy-wait (most precise) ──────────────────────

async function approachC_hrtimeSpin(targetMs: number): Promise<number> {
  return new Promise((resolve) => {
    const coarseSleepMs = Math.max(0, targetMs - Date.now() - 150);
    const targetNs = BigInt(targetMs) * 1_000_000n;

    setTimeout(() => {
      while (process.hrtime.bigint() < targetNs) {
        // spin with nanosecond precision
      }
      const actual = Date.now();
      resolve(actual - targetMs);
    }, coarseSleepMs);
  });
}

// ─── Runner ───────────────────────────────────────────────────────────────────

async function runTrials(
  name: string,
  fn: (targetMs: number) => Promise<number>
): Promise<void> {
  const drifts: number[] = [];

  for (let i = 0; i < TRIALS; i++) {
    // Space trials 500ms apart so timers don't collide
    await new Promise((r) => setTimeout(r, 200));
    const target = Date.now() + OFFSET_MS;
    const drift = await fn(target);
    drifts.push(drift);
    process.stdout.write(
      `  Trial ${i + 1}/${TRIALS}: drift = ${drift >= 0 ? "+" : ""}${drift}ms\n`
    );
  }

  const mean = drifts.reduce((a, b) => a + b, 0) / drifts.length;
  const max = Math.max(...drifts.map(Math.abs));
  const min = Math.min(...drifts.map(Math.abs));

  console.log(`\n  📊 ${name} Results:`);
  console.log(`     Mean drift : ${mean.toFixed(2)}ms`);
  console.log(`     Min  drift : ${min}ms`);
  console.log(`     Max  drift : ${max}ms`);
  console.log(
    `     Within 500ms: ${drifts.every((d) => Math.abs(d) < 500) ? "✅ ALL" : "❌ SOME FAILED"}`
  );
  console.log(
    `     Within 100ms: ${drifts.every((d) => Math.abs(d) < 100) ? "✅ ALL" : `⚠️  ${drifts.filter((d) => Math.abs(d) >= 100).length} missed`}`
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("=".repeat(60));
  console.log("Timing Precision Spike — BC Parks Sniper");
  console.log("=".repeat(60));
  console.log(`Running ${TRIALS} trials per approach, target +${OFFSET_MS}ms\n`);

  console.log("\n── Approach A: setTimeout() only ──────────────────────────");
  await runTrials("setTimeout only", approachA_setTimeout);

  console.log("\n── Approach B: Coarse sleep + Date.now() busy-wait ────────");
  await runTrials("Hybrid spin (Date.now)", approachB_hybridSpin);

  console.log("\n── Approach C: Coarse sleep + hrtime bigint busy-wait ─────");
  await runTrials("Hybrid spin (hrtime)", approachC_hrtimeSpin);

  console.log("\n" + "=".repeat(60));
  console.log("Conclusion: compare max drift across approaches.");
  console.log("Goal: max drift < 100ms (10x safety margin for 500ms budget)");
  console.log("=".repeat(60));
}

main().catch(console.error);
