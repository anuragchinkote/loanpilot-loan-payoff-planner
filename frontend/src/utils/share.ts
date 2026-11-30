import { PUBLIC_URL } from "../config";
import { compareMoney, formatYearsShort, isNegativeMoney, moneyText } from "./format";
import type { LoanInputs, LoanPlanResponse } from "../types/loan";

function inputsLine(inputs: LoanInputs): string {
  const rate = inputs.rate.trim() || "—";
  return (
    `Loan: ${moneyText(inputs.balance)} at ${rate}% over the lender's stated ` +
    `${inputs.tenure.trim() || "—"} mo tenure; current instalment ${moneyText(inputs.instalment)}/mo`
  );
}

export function buildResultsShareText(inputs: LoanInputs, result: LoanPlanResponse): string {
  const { baseline, strategy, comparison } = result;
  const monthlyPaymentComparison = compareMoney(
    strategy.monthly_payment,
    baseline.monthly_payment,
  );
  const isPlanActive =
    monthlyPaymentComparison !== 0 || strategy.number_of_months !== baseline.number_of_months;

  const lines: string[] = [
    "Here's how my loan compares on LoanPilot:",
    "",
    "CURRENT PLAN",
    `Monthly instalment: ${moneyText(baseline.monthly_payment)}/mo`,
    `Amount paid: ${moneyText(baseline.total_payment)}`,
    `Interest paid: ${moneyText(baseline.total_interest)}`,
    `Paid off in: ${baseline.number_of_months} mo (${formatYearsShort(baseline.number_of_months)})`,
  ];

  if (isPlanActive) {
    lines.push("");
    lines.push("NEW PLAN");
    lines.push(`Monthly payment: ${moneyText(strategy.monthly_payment)}/mo`);
    lines.push(`Amount paid: ${moneyText(strategy.total_payment)}`);
    lines.push(`Interest paid: ${moneyText(strategy.total_interest)}`);
    lines.push(
      `Paid off in: ${strategy.number_of_months} mo (${formatYearsShort(strategy.number_of_months)})`,
    );
    lines.push("");
    lines.push(
      `Interest ${isNegativeMoney(comparison.interest_saved) ? "increase" : "saved"}: ` +
        `${moneyText(comparison.interest_saved)}`,
    );
    lines.push(
      `Time ${comparison.months_saved >= 0 ? "saved" : "added"}: ` +
        `${Math.abs(comparison.months_saved)} mo`,
    );
  }

  lines.push("");
  lines.push(inputsLine(inputs));
  lines.push("");
  lines.push("Estimates only — not financial advice.");
  lines.push(`Try LoanPilot: ${PUBLIC_URL}`);
  return lines.join("\n");
}

export function buildCalculatorShareText(): string {
  return [
    "I use LoanPilot to see how extra loan payments could reduce interest and payoff time.",
    "No sign-up, no data stored — just honest estimates.",
    "",
    `Try LoanPilot: ${PUBLIC_URL}`,
  ].join("\n");
}

export function openWhatsApp(message: string): void {
  const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(url, "_blank", "noopener,noreferrer");
}