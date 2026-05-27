/**
 * logger.ts — Console output utilities.
 */

/** Print a timestamped log line. */
export function log(msg: string): void {
  const ts = new Date().toTimeString().split(" ")[0]!;
  console.log(`[${ts}] ${msg}`);
}

/**
 * Overwrite the current console line (for countdown display).
 * Uses \r to return to the start of the line without a newline.
 */
export function logInPlace(msg: string): void {
  process.stdout.write(`\r${msg}                    `);
}

/** Move to a new line after in-place output. */
export function logNewLine(): void {
  process.stdout.write("\n");
}
