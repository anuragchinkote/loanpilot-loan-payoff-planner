import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CurrentPlanPanel, NewPlanPanel } from "./ResultsPanel";
import type { BankChargeResultState } from "./ResultsPanel";
import type { LoanInputs, LoanPlanResponse } from "../types/loan";
import type { PlanWithChargesResponse } from "../types/charges";
import type { PresetMatchFilters, PresetPrepaymentRuleRecord } from "../types/presets";

vi.mock("../services/analytics", () => ({
  trackEvent: vi.fn(),
  trackPageView: vi.fn(),
  initAnalytics: vi.fn(),
}));

const inputs: LoanInputs = {
  balance: "600000",
  rate: "10",
  tenure: "240",
  instalment: "6000",
};

function makeResult(overrides: Partial<LoanPlanResponse> = {}): LoanPlanResponse {
  const baseline = {
    monthly_payment: "6000",
    total_payment: "1295436.89",
    total_interest: "695436.89",
    number_of_months: 216,
    schedule: [],
  };
  const strategy = {
    monthly_payment: "6447.64",
    total_payment: "1160571.40",
    total_interest: "560571.40",
    number_of_months: 180,
    schedule: [],
  };
  return {
    baseline,
    strategy,
    comparison: {
      interest_saved: "134865.49",
      months_saved: 36,
      payment_difference: "134865.49",
    },
    standard_monthly_instalment: "6607.54",
    ...overrides,
  };
}

function renderResults(
  result: LoanPlanResponse,
  bankChargeState: BankChargeResultState = { kind: "idle" },
) {
  render(
    <>
      <CurrentPlanPanel result={result} tenureMonths={240} stale={false} />
      <NewPlanPanel
        result={result}
        status="idle"
        error={null}
        badgeText="Updated"
        badgeFlash={false}
        mode="extra"
        extra={0}
        targetMonths={240}
        inputs={inputs}
        hasLumps={false}
        strategyActive
        bankChargeState={bankChargeState}
      />
    </>,
  );
}

describe("results monetary display", () => {
  it("uses the backend payment difference instead of the client subtraction artifact", () => {
    // The fixture's monthly payments subtract to 447.6400000000003 in JavaScript.
    // The backend supplies a deliberately different total-payment difference so
    // the assertions prove the UI is not recomputing it in React.
    const result = makeResult({
      comparison: {
        interest_saved: "134865.49",
        months_saved: 36,
        payment_difference: "1234.56",
      },
    });

    renderResults(result);

    expect(document.getElementById("diff-monthly")).toHaveTextContent("+₹1,234.56");
    expect(document.getElementById("table-cash-val")).toHaveTextContent("(+₹1,234.56)");
    expect(document.getElementById("table-payment-val")).toHaveTextContent("₹6,447.64");
    expect(document.getElementById("diff-monthly")).not.toHaveTextContent("447.64");
    expect(document.body.textContent).not.toContain("447.6400000000003");
    expect(screen.getByText("Total payment difference")).toBeInTheDocument();
  });

  it("preserves negative backend payment differences", () => {
    const result = makeResult({
      comparison: {
        interest_saved: "-250.75",
        months_saved: -4,
        payment_difference: "-250.75",
      },
    });

    renderResults(result);

    expect(document.getElementById("diff-monthly")).toHaveTextContent("-₹250.75");
    expect(document.getElementById("table-cash-val")).toHaveTextContent("(-₹250.75)");
    expect(document.getElementById("diff-interest")).toHaveTextContent("-₹250.75");
  });

  it("shows a zero payment difference without a sign", () => {
    const result = makeResult({
      comparison: { interest_saved: "0.00", months_saved: 0, payment_difference: "0.00" },
    });

    renderResults(result);

    expect(document.getElementById("diff-monthly")).toHaveTextContent(/^₹0$/);
    expect(document.getElementById("table-cash-val")).not.toHaveTextContent("(");
  });

  it("formats large amounts and paise boundaries consistently", () => {
    const result = makeResult({
      baseline: {
        monthly_payment: "6000",
        total_payment: "123456789.99",
        total_interest: "99999.995",
        number_of_months: 216,
        schedule: [],
      },
      comparison: {
        interest_saved: "134865.49",
        months_saved: 36,
        payment_difference: "134865.49",
      },
    });

    renderResults(result);

    expect(document.getElementById("hero-savings")).toHaveTextContent("₹1,34,865.49");
    expect(screen.getAllByText("₹12,34,56,789.99").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹1,00,000").length).toBeGreaterThan(0);
  });

  it("does not substitute zero for missing comparison values", () => {
    const result = makeResult({
      comparison: {
        interest_saved: undefined as unknown as string,
        months_saved: undefined as unknown as number,
        payment_difference: undefined as unknown as string,
      },
    });

    renderResults(result);

    expect(document.getElementById("hero-savings")).toHaveTextContent("Not available");
    expect(document.getElementById("diff-interest")).toHaveTextContent("Not available");
    expect(document.getElementById("diff-time")).toHaveTextContent("Not available");
    expect(document.getElementById("diff-monthly")).toHaveTextContent("Not available");
    expect(document.body.textContent).not.toMatch(/₹0\b/);
  });

  it("never renders unavailable charge estimates as zero", () => {
    const record: PresetPrepaymentRuleRecord = {
      record_id: "rule-1",
      bank: "Test Bank",
      product: "Home loan",
      interest_type: "fixed",
      applicability: {
        borrower_types: ["individual"],
        purposes: ["non_business"],
        loan_products: ["home_loan"],
        interest_types: ["fixed"],
        sanction_date_from: null,
        sanction_date_to: null,
        notes: [],
      },
      provenance: {
        source_url: "https://example.com/rule",
        supporting_source_urls: [],
        document_title: "Published charges",
        retrieved_on: "2026-01-01",
        verified_on: "2026-01-01",
        effective_date: null,
        verification_status: "unknown",
      },
      selectable: true,
      notes: [],
      exceptions: [],
      charge: { basis: "none", value: null, currency: "INR", description: "" },
    };
    const filters: PresetMatchFilters = {
      borrower_type: "individual",
      purpose: "non_business",
      loan_product: "home_loan",
      interest_type: "fixed",
      sanction_date: null,
      bank: "Test Bank",
    };
    const response: PlanWithChargesResponse = {
      status: "available",
      dataset_version: "v1",
      selected_rule_record_id: "rule-1",
      applicability: { confirmed: true, matched_rule_ids: ["rule-1"], reason_codes: [] },
      loan_plan: makeResult(),
      charge_estimate: {
        status: "available",
        charge_basis: null,
        charge_status: null,
        charge_calculation_scope: null,
        gross_interest_saved: null,
        prepayment_charge: null,
        tax_status: null,
        net_savings_before_tax: null,
        applied_prepayment_total: null,
        reason_codes: [],
      },
      reason_codes: [],
    };

    render(
      <NewPlanPanel
        result={makeResult()}
        status="idle"
        error={null}
        badgeText="Updated"
        badgeFlash={false}
        mode="extra"
        extra={0}
        targetMonths={240}
        inputs={inputs}
        hasLumps={false}
        strategyActive
        bankChargeState={{ kind: "included", response, context: { record, filters } }}
      />,
    );

    const notice = document.getElementById("bank-charge-notice");
    expect(notice).toHaveTextContent("Not available");
    expect(notice).not.toHaveTextContent(/₹0\b/);
  });
});
