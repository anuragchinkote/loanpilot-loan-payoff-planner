import { describe, expect, it } from "vitest";
import {
  absoluteMoneyText,
  cleanAmount,
  compareMoney,
  compactINR,
  formatDurationShort,
  formatINR,
  formatINRFixed,
  formatINRWithWords,
  formatYears,
  groupIndian,
  hasMoneyValue,
  inrHelperText,
  isNegativeMoney,
  isZeroMoney,
  moneyText,
} from "./format";

describe("formatDurationShort", () => {
  it("renders compact year/month durations", () => {
    expect(formatDurationShort(76)).toBe("6y 4m");
    expect(formatDurationShort(72)).toBe("6y");
    expect(formatDurationShort(8)).toBe("8m");
    expect(formatDurationShort(0)).toBe("0m");
  });

  it("keeps a sign when the payoff is longer", () => {
    expect(formatDurationShort(-15)).toBe("−1y 3m");
    expect(formatDurationShort(Number.NaN)).toBe("—");
  });
});

describe("groupIndian", () => {
  it("groups in the Indian lakh/crore style", () => {
    expect(groupIndian("1234")).toBe("1,234");
    expect(groupIndian("12345")).toBe("12,345");
    expect(groupIndian("1234567")).toBe("12,34,567");
    expect(groupIndian("123456789")).toBe("12,34,56,789");
    expect(groupIndian("123")).toBe("123");
  });
});

describe("formatINR", () => {
  it("formats positive amounts with Indian grouping", () => {
    expect(formatINR("310677.79", 2)).toBe("₹3,10,677.79");
    expect(formatINR("6607.54", 2)).toBe("₹6,607.54");
    expect(formatINR("100000", 0)).toBe("₹1,00,000");
  });

  it("trims trailing zeros from decimals", () => {
    expect(formatINR("100.00", 2)).toBe("₹100");
    expect(formatINR("100.50", 2)).toBe("₹100.5");
  });

  it("handles negatives", () => {
    expect(formatINR("-1234.5", 2)).toBe("-₹1,234.5");
    expect(formatINR("0", 2)).toBe("₹0");
    expect(formatINR("", 2)).toBe("₹0");
  });

  it("strips the rupee symbol and separators from input", () => {
    expect(formatINR("₹1,234.50")).toBe("₹1,234.5");
  });
});

describe("formatINRFixed", () => {
  it("pads to two decimals", () => {
    expect(formatINRFixed("100")).toBe("₹100.00");
    expect(formatINRFixed("100.5")).toBe("₹100.50");
  });
});

describe("decimal-safe INR rounding", () => {
  it("removes the reported JavaScript subtraction artifact", () => {
    expect(formatINR("447.6400000000003")).toBe("₹447.64");
    expect(moneyText("447.6400000000003")).toBe("₹447.64");
  });

  it("rounds half-up at the paise boundary without using floats", () => {
    expect(formatINR("447.644")).toBe("₹447.64");
    expect(formatINR("447.645")).toBe("₹447.65");
    expect(formatINR("0.005")).toBe("₹0.01");
    expect(formatINR("0.004")).toBe("₹0");
    expect(formatINR("-0.005")).toBe("-₹0.01");
    expect(formatINR("-0.004")).toBe("₹0");
    expect(formatINR("999.995")).toBe("₹1,000");
  });

  it("honors an explicit zero-decimal request", () => {
    expect(formatINR("447.64", 0)).toBe("₹448");
    expect(formatINR("447.49", 0)).toBe("₹447");
  });

  it("formats large Indian amounts and signed values", () => {
    expect(moneyText("123456789.99")).toBe("₹12,34,56,789.99");
    expect(moneyText("-250.75")).toBe("-₹250.75");
    expect(absoluteMoneyText("-250.75")).toBe("₹250.75");
  });

  it("handles zero, missing, and invalid values without substituting zero", () => {
    expect(moneyText("0.00")).toBe("₹0");
    expect(moneyText(null)).toBe("Not available");
    expect(moneyText(undefined)).toBe("Not available");
    expect(moneyText("")).toBe("Not available");
    expect(moneyText("not-a-number")).toBe("Not available");
    expect(absoluteMoneyText(null)).toBe("Not available");
    expect(hasMoneyValue("0.00")).toBe(true);
    expect(hasMoneyValue(null)).toBe(false);
    expect(isZeroMoney("-0.00")).toBe(true);
    expect(isNegativeMoney("-250.75")).toBe(true);
    expect(isNegativeMoney("-0.00")).toBe(false);
  });
});

describe("compareMoney", () => {
  it("compares decimal strings without floating-point conversion", () => {
    expect(compareMoney("6000.00", "6000")).toBe(0);
    expect(compareMoney("447.64", "447.6400000000003")).toBe(-1);
    expect(compareMoney("123456789.99", "99999999.99")).toBe(1);
    expect(compareMoney("-250.75", "0")).toBe(-1);
    expect(compareMoney("-250.75", "-250.5")).toBe(-1);
    expect(compareMoney(null, "100")).toBeNull();
    expect(compareMoney("", "100")).toBeNull();
  });
});

describe("compactINR", () => {
  it("compacts lakh and crore values", () => {
    expect(compactINR("100000")).toBe("₹1L");
    expect(compactINR("10000000")).toBe("₹1 Cr");
    expect(compactINR("150000")).toBe("₹1.5L");
  });
});

describe("formatINRWithWords", () => {
  it("formats lakh and crore amounts with wording", () => {
    expect(formatINRWithWords("500000")).toBe("₹5,00,000 · 5 lakh");
    expect(formatINRWithWords("10000000")).toBe("₹1,00,00,000 · 1 crore");
    expect(formatINRWithWords("150000")).toBe("₹1,50,000 · 1.5 lakh");
  });

  it("handles empty, invalid, negative, decimal, and large values safely", () => {
    expect(formatINRWithWords("")).toBe("₹0");
    expect(formatINRWithWords("not-a-number")).toBe("₹0");
    expect(formatINRWithWords("-500000")).toBe("-₹5,00,000 · -5 lakh");
    expect(formatINRWithWords("100000.50")).toBe("₹1,00,000.5");
    expect(formatINRWithWords("100000000000")).toBe("₹1,00,00,00,00,000 · 10,000 crore");
  });
});

describe("inrHelperText", () => {
  it("provides safe live helper text", () => {
    expect(inrHelperText("")).toBe("");
    expect(inrHelperText("--")).toBe("Enter a valid amount");
    expect(inrHelperText("₹5,00,000")).toBe("₹5,00,000 · 5 lakh");
  });
});

describe("cleanAmount and formatYears", () => {
  it("cleans currency formatting", () => {
    expect(cleanAmount("₹1,234.50")).toBe("1234.50");
    expect(cleanAmount("8,000")).toBe("8000");
  });

  it("formats month counts as years", () => {
    expect(formatYears(65)).toBe("(5.4 yrs)");
    expect(formatYears(120)).toBe("(10 yrs)");
  });
});