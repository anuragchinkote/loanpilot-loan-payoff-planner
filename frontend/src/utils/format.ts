/** Formatting helpers. All amounts are handled as backend-provided decimal strings;
 *  no financial arithmetic is ever performed here. Rounding and grouping are
 *  string-based so backend money never passes through JavaScript floats. */

const MONEY_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function cleanAmount(value: string): string {
  return value.replace(/[₹,\s]/g, "").trim();
}

export function parseAmountFinite(value: string): number {
  const cleaned = cleanAmount(value);
  if (cleaned === "") return NaN;
  return Number(cleaned);
}

function normalizedMoney(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const cleaned = cleanAmount(value).replace(/^−/, "-");
  return MONEY_PATTERN.test(cleaned) ? cleaned : null;
}

function normalizeWhole(value: string): string {
  return (value || "0").replace(/^0+(?=\d)/, "") || "0";
}

function incrementDigits(value: string): string {
  let digits = value;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    if (digits[index] !== "9") {
      const next = String(Number(digits[index]) + 1);
      return `${digits.slice(0, index)}${next}${digits.slice(index + 1)}`;
    }
    digits = `${digits.slice(0, index)}0${digits.slice(index + 1)}`;
  }
  return `1${digits}`;
}

interface RoundedMoney {
  negative: boolean;
  whole: string;
  fraction: string;
}

/** Rounds a decimal string using string arithmetic only. */
function roundMoney(value: string | null | undefined, decimals: number): RoundedMoney | null {
  const cleaned = normalizedMoney(value);
  if (cleaned === null) return null;

  const negativeInput = cleaned.startsWith("-");
  const unsigned = negativeInput ? cleaned.slice(1) : cleaned;
  const [rawWhole = "0", rawFraction = ""] = unsigned.split(".");
  const places = Math.max(0, Math.trunc(decimals));
  const whole = normalizeWhole(rawWhole);
  const fraction = (rawFraction + "0".repeat(places)).slice(0, places);
  const roundingDigit = rawFraction[places] ?? "0";

  let roundedWhole = whole;
  let roundedFraction = fraction;
  if (roundingDigit >= "5") {
    if (places === 0) {
      roundedWhole = incrementDigits(whole);
    } else {
      roundedFraction = incrementDigits(fraction);
      if (roundedFraction.length > places) {
        roundedWhole = incrementDigits(whole);
        roundedFraction = roundedFraction.slice(1);
      }
    }
  }

  const zero = /^0+$/.test(roundedWhole) && /^0*$/.test(roundedFraction);
  return {
    negative: negativeInput && !zero,
    whole: roundedWhole,
    fraction: roundedFraction,
  };
}

export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const grouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${grouped},${last3}`;
}

/** Display policy: Indian grouping, up to `decimals` paise digits, trailing
 *  zeros trimmed, half-up rounding from the original decimal string. */
export function formatINR(value: string, decimals: number = 2): string {
  const rounded = roundMoney(value, decimals);
  if (rounded === null) return "₹0";
  const fraction = rounded.fraction.replace(/0+$/, "");
  const amount = `${groupIndian(rounded.whole)}${fraction ? `.${fraction}` : ""}`;
  return `${rounded.negative ? "-" : ""}₹${amount}`;
}

export function formatINRFixed(value: string): string {
  const rounded = roundMoney(value, 2);
  if (rounded === null) return "₹0";
  return `${rounded.negative ? "-" : ""}₹${groupIndian(rounded.whole)}.${rounded.fraction.padEnd(2, "0")}`;
}

/** Result display helper: missing or malformed values are explicit, never ₹0. */
export function moneyText(value: string | null | undefined, decimals: number = 2): string {
  const cleaned = normalizedMoney(value);
  return cleaned === null ? "Not available" : formatINR(cleaned, decimals);
}

export function absoluteMoneyText(value: string | null | undefined, decimals: number = 2): string {
  const cleaned = normalizedMoney(value);
  if (cleaned === null) return "Not available";
  return formatINR(cleaned.startsWith("-") ? cleaned.slice(1) : cleaned, decimals);
}

export function hasMoneyValue(value: string | null | undefined): boolean {
  return normalizedMoney(value) !== null;
}

export function isNegativeMoney(value: string | null | undefined): boolean {
  const cleaned = normalizedMoney(value);
  if (cleaned === null || !cleaned.startsWith("-")) return false;
  return !/^-0+(?:\.0+)?$/.test(cleaned);
}

export function isZeroMoney(value: string | null | undefined): boolean {
  const cleaned = normalizedMoney(value);
  return cleaned !== null && /^-?0+(?:\.0+)?$/.test(cleaned);
}

function compareDigitStrings(left: string, right: string): number {
  if (left.length !== right.length) return left.length > right.length ? 1 : -1;
  return left > right ? 1 : left < right ? -1 : 0;
}

/** String-based comparison for display decisions. Returns null when either
 *  value is absent or malformed, so callers can avoid fabricating a result. */
export function compareMoney(
  left: string | null | undefined,
  right: string | null | undefined,
): number | null {
  const a = normalizedMoney(left);
  const b = normalizedMoney(right);
  if (a === null || b === null) return null;

  const aNegative = a.startsWith("-");
  const bNegative = b.startsWith("-");
  if (aNegative !== bNegative) return aNegative ? -1 : 1;

  const [aWhole = "0", aFraction = ""] = a.replace(/^-/, "").split(".");
  const [bWhole = "0", bFraction = ""] = b.replace(/^-/, "").split(".");
  const whole = compareDigitStrings(normalizeWhole(aWhole), normalizeWhole(bWhole));
  if (whole !== 0) return aNegative ? -whole : whole;

  const places = Math.max(aFraction.length, bFraction.length);
  const fraction = compareDigitStrings(
    aFraction.padEnd(places, "0"),
    bFraction.padEnd(places, "0"),
  );
  return aNegative ? -fraction : fraction;
}

export function formatMonths(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${months} months`;
  if (rest === 0) return `${months} months (${years} yrs)`;
  return `${months} months (${(months / 12).toFixed(1)} yrs)`;
}

export function formatYearsShort(months: number): string {
  const years = months / 12;
  const rounded = Math.round(years * 10) / 10;
  return `${rounded} yrs`;
}

export function formatYears(months: number): string {
  const years = months / 12;
  const rounded = Math.round(years * 10) / 10;
  return `(${rounded} yrs)`;
}

/** Compact duration for narrow summaries: `6y 4m`, `8m`, `2y`.
 *  Negative values keep their sign so a longer payoff reads clearly. */
export function formatDurationShort(months: number): string {
  if (!Number.isFinite(months)) return "—";
  const rounded = Math.round(months);
  const sign = rounded < 0 ? "−" : "";
  const total = Math.abs(rounded);
  const years = Math.floor(total / 12);
  const rest = total % 12;
  if (years === 0) return `${sign}${rest}m`;
  if (rest === 0) return `${sign}${years}y`;
  return `${sign}${years}y ${rest}m`;
}

export function compactINR(value: string): string {
  const num = Number(cleanAmount(value));
  if (Number.isNaN(num)) return "₹0";
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(num % 10000000 === 0 ? 0 : 2)} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(num % 100000 === 0 ? 0 : 1)}L`;
  if (num >= 1000) return `₹${Math.round(num / 1000)}K`;
  return formatINR(String(num), 0);
}

const INR_WORD_UNITS = [
  { threshold: "10000000", places: 7, label: "crore" },
  { threshold: "100000", places: 5, label: "lakh" },
] as const;

const VALID_AMOUNT = MONEY_PATTERN;

function normalizedAmount(value: string): string {
  return cleanAmount(value).replace(/^−/, "-");
}

function isAtLeast(value: string, threshold: string): boolean {
  const [rawIntPart] = value.split(".");
  const intPart = (rawIntPart || "0").replace(/^0+(?=\d)/, "") || "0";
  if (intPart.length !== threshold.length) return intPart.length > threshold.length;
  return intPart >= threshold;
}

function shiftDecimalLeft(value: string, places: number): string {
  const [rawIntPart, fracPart = ""] = value.split(".");
  const intPart = (rawIntPart || "0").replace(/^0+(?=\d)/, "") || "0";
  if (intPart.length <= places) {
    const fraction = `${"0".repeat(places - intPart.length)}${intPart}${fracPart}`.replace(/0+$/, "");
    return fraction ? `0.${fraction}` : "0";
  }
  const whole = intPart.slice(0, intPart.length - places);
  const fraction = `${intPart.slice(intPart.length - places)}${fracPart}`.replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

function hasFractionBeyondTwoDecimals(value: string): boolean {
  const fraction = value.split(".")[1] ?? "";
  return fraction.slice(2).replace(/0+$/, "").length > 0;
}

function groupedDecimal(value: string): string {
  const [rawWhole, fraction = ""] = value.split(".");
  const whole = groupIndian(rawWhole || "0");
  return fraction ? `${whole}.${fraction}` : whole;
}

function indianMagnitudeWords(value: string): string | null {
  const absolute = value.replace(/^-/, "");
  const unit = INR_WORD_UNITS.find(({ threshold }) => isAtLeast(absolute, threshold));
  if (!unit) return null;
  const scaled = shiftDecimalLeft(absolute, unit.places);
  if (hasFractionBeyondTwoDecimals(scaled)) return null;
  return `${groupedDecimal(scaled)} ${unit.label}`;
}

/** Display-only helper: ₹5,00,000 · 5 lakh. Invalid or empty values return ₹0. */
export function formatINRWithWords(value: string): string {
  const cleaned = normalizedAmount(value);
  if (!VALID_AMOUNT.test(cleaned)) return "₹0";
  const formatted = formatINR(cleaned);
  const words = indianMagnitudeWords(cleaned);
  if (!words) return formatted;
  const negative = cleaned.startsWith("-") && !/^-0+(?:\.0+)?$/.test(cleaned);
  return `${formatted} · ${negative ? "-" : ""}${words}`;
}

/** Live input helper text; blank until the user enters something parseable. */
export function inrHelperText(value: string): string {
  const cleaned = normalizedAmount(value);
  if (cleaned === "") return "";
  if (!VALID_AMOUNT.test(cleaned)) return "Enter a valid amount";
  return formatINRWithWords(cleaned);
}