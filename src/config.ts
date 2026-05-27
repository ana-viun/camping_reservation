/**
 * config.ts — Load and validate all required .env variables.
 *
 * Variable names follow the existing .env format:
 *   START_DATE / END_DATE in display format ("Thu, Aug 27")
 *   TENT_COUNT = 1 or 2  (TENT_COUNT=3 not yet supported)
 *
 * Exits with a specific error message if any variable is missing or invalid.
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

// ── Bootstrap dotenv ───────────────────────────────────────────────────────────

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, "..", ".env");

if (!fs.existsSync(envPath)) {
  console.error(
    'Error: .env file not found. Copy .env.example and fill in your values.'
  );
  process.exit(1);
}

dotenv.config({ path: envPath });

// ── Helpers ────────────────────────────────────────────────────────────────────

function requireEnv(key: string): string {
  const val = process.env[key];
  if (val === undefined || val.trim() === "") {
    console.error(`Error: ${key} is required but missing or empty in .env.`);
    process.exit(1);
  }
  return val.trim();
}

function fatal(msg: string): never {
  console.error(msg);
  process.exit(1);
}

// ── Month parsing for display-format dates ("Thu, Aug 27") ────────────────────

const MONTH_ABBR: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4,  Jun:  5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/**
 * Parse a display-format date string like "Thu, Aug 27" or "Aug 27".
 * Returns { month: 0-based, day: 1-based } or null if unparseable.
 */
export function parseDisplayDate(s: string): { month: number; day: number } | null {
  const parts = s.trim().split(/[\s,]+/).filter(Boolean);
  const monthStr = parts.find(function (p) { return MONTH_ABBR[p] !== undefined; });
  const dayStr   = parts.find(function (p) { return /^\d+$/.test(p); });
  if (!monthStr || !dayStr) return null;
  const month = MONTH_ABBR[monthStr]!;
  const day   = parseInt(dayStr, 10);
  if (day < 1 || day > 31) return null;
  return { month, day };
}

/**
 * Resolve a { month, day } to a full Date by finding the nearest upcoming
 * occurrence of that month/day (current year, or next year if already past).
 */
function resolveDate(month: number, day: number): Date {
  const now = new Date();
  const candidate = new Date(now.getFullYear(), month, day);
  // If the date has already passed today, use next year
  if (candidate < now) {
    return new Date(now.getFullYear() + 1, month, day);
  }
  return candidate;
}

// ── Equipment ID mapping ───────────────────────────────────────────────────────

export interface EquipmentIds {
  equipmentId: number;
  subEquipmentId: number;
}

/**
 * Returns the hard-coded equipment IDs for the given tent count.
 * Confirmed from live site network requests:
 *   1 Tent  → equipmentId=-32768, subEquipmentId=-32768
 *   2 Tents → equipmentId=-32768, subEquipmentId=-32767
 */
function resolveEquipmentIds(tentCount: number): EquipmentIds {
  switch (tentCount) {
    case 1:
      return { equipmentId: -32768, subEquipmentId: -32768 };
    case 2:
      return { equipmentId: -32768, subEquipmentId: -32767 };
    default:
      fatal(
        `Error: TENT_COUNT=${tentCount} is not supported. Only 1 or 2 tents are supported.`
      );
  }
}

// ── Config type ────────────────────────────────────────────────────────────────

export interface Config {
  login:        string;
  password:     string;
  campId:       number;   // positive integer (negated in URLs)
  mapId:        number;   // positive integer (negated in URLs)
  campName:     string;
  startDate:    string;   // raw display string, e.g. "Thu, Aug 27"
  endDate:      string;   // raw display string, e.g. "Sun, Aug 30"
  startMonth:   number;   // 0-based month for calendar navigation
  startDay:     number;
  endMonth:     number;   // 0-based month for calendar navigation
  endDay:       number;
  siteNumbers:  number[]; // ordered list of unique positive integers
  tentCount:    number;
  equipment:    EquipmentIds;
}

// ── Load and validate ──────────────────────────────────────────────────────────

const login    = requireEnv("BC_PARKS_LOGIN");
const password = requireEnv("BC_PARKS_PASSWORD");
const campName = requireEnv("CAMP_NAME");

// CAMP_ID
const rawCampId = requireEnv("CAMP_ID");
const campId = parseInt(rawCampId, 10);
if (!Number.isInteger(campId) || campId <= 0 || String(campId) !== rawCampId) {
  fatal("Error: CAMP_ID must be a positive integer (e.g. 2147483543).");
}

// MAP_ID
const rawMapId = requireEnv("MAP_ID");
const mapId = parseInt(rawMapId, 10);
if (!Number.isInteger(mapId) || mapId <= 0 || String(mapId) !== rawMapId) {
  fatal("Error: MAP_ID must be a positive integer (e.g. 2147483429).");
}

// START_DATE
const startDateRaw = requireEnv("START_DATE");
const parsedStart = parseDisplayDate(startDateRaw);
if (!parsedStart) {
  fatal(
    `Error: START_DATE must be a valid display-format date (e.g. "Thu, Aug 27"). Got: "${startDateRaw}"`
  );
}

// END_DATE
const endDateRaw = requireEnv("END_DATE");
const parsedEnd = parseDisplayDate(endDateRaw);
if (!parsedEnd) {
  fatal(
    `Error: END_DATE must be a valid display-format date (e.g. "Sun, Aug 30"). Got: "${endDateRaw}"`
  );
}

// Validate departure is after arrival
const resolvedStart = resolveDate(parsedStart.month, parsedStart.day);
const resolvedEnd   = resolveDate(parsedEnd.month,   parsedEnd.day);
if (resolvedEnd <= resolvedStart) {
  fatal("Error: END_DATE must be after START_DATE.");
}

// TENT_COUNT
const rawTentCount = requireEnv("TENT_COUNT");
const tentCount = parseInt(rawTentCount, 10);
if (!Number.isInteger(tentCount) || tentCount < 1 || tentCount > 2) {
  fatal("Error: TENT_COUNT must be 1 or 2 (TENT_COUNT=3 is not yet supported).");
}

// SITE_NUMBERS
const rawSiteNumbers = requireEnv("SITE_NUMBERS");
const siteParts = rawSiteNumbers.split(",").map(function (s) { return s.trim(); });

if (siteParts.length === 0 || siteParts.some(function (s) { return s === ""; })) {
  fatal(
    "Error: SITE_NUMBERS must be a comma-separated list of positive integers (e.g. 8,12,15)."
  );
}
if (siteParts.length > 5) {
  fatal("Error: SITE_NUMBERS must contain between 1 and 5 site numbers.");
}

const siteNumbers: number[] = siteParts.map(function (s) {
  const n = parseInt(s, 10);
  if (!Number.isInteger(n) || n <= 0 || String(n) !== s) {
    fatal(
      "Error: SITE_NUMBERS must be a comma-separated list of positive integers (e.g. 8,12,15)."
    );
  }
  return n;
});

const siteSet = new Set(siteNumbers);
if (siteSet.size !== siteNumbers.length) {
  fatal("Error: SITE_NUMBERS must not contain duplicate values.");
}

const equipment = resolveEquipmentIds(tentCount);

// ── Export ─────────────────────────────────────────────────────────────────────

export const config: Config = {
  login,
  password,
  campId,
  mapId,
  campName,
  startDate:  startDateRaw,
  endDate:    endDateRaw,
  startMonth: parsedStart.month,
  startDay:   parsedStart.day,
  endMonth:   parsedEnd.month,
  endDay:     parsedEnd.day,
  siteNumbers,
  tentCount,
  equipment,
};
