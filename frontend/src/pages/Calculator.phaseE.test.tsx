import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Calculator from "./Calculator";
import type { BankCatalogResponse } from "../types/bankCatalog";
import type { ChargeEstimateResponse, PlanWithChargesResponse } from "../types/charges";
import type { LoanPlanResponse, ScheduleRow } from "../types/loan";
import type {
  PresetBundleResponse,
  PresetMatchResponse,
  PresetPrepaymentRuleRecord,
} from "../types/presets";

vi.mock("../services/analytics", () => ({
  initAnalytics: vi.fn(),
  trackEvent: vi.fn(),
  trackPageView: vi.fn(),
}));

const BANK = "ICICI Bank";
const RULE_ID = "icici_fixed_home_loans_two_percent_2026_01_01";
const SANCTION_DATE = "2026-02-01";

function schedule(): ScheduleRow[] {
  return Array.from({ length: 75 }, (_, index) => ({
    month: index + 1,
    opening_balance: "600000",
    payment: "8000",
    interest: "4000.00",
    principal: "4000.00",
    lump_sum: "0",
    closing_balance: index + 1 === 75 ? "0.00" : "500000",
  }));
}

function loanPlan(saved = "43210.00"): LoanPlanResponse {
  const plan = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: "180000",
    number_of_months: 75,
    schedule: schedule(),
  };
  return {
    baseline: plan,
    strategy: plan,
    comparison: { interest_saved: saved, months_saved: 0, payment_difference: "0.00" },
    standard_monthly_instalment: "6607.54",
  };
}

function prepaymentRule(): PresetPrepaymentRuleRecord {
  return {
    record_id: RULE_ID,
    bank: BANK,
    product: "Fixed home loan",
    interest_type: "fixed",
    applicability: {
      borrower_types: ["individual"],
      purposes: ["non_business"],
      loan_products: ["home_loan"],
      interest_types: ["fixed"],
      sanction_date_from: "2026-01-01",
      sanction_date_to: null,
      notes: [],
    },
    provenance: {
      source_url: "https://www.icicibank.com/charges",
      supporting_source_urls: [],
      document_title: "Published charges",
      retrieved_on: "2026-11-27",
      verified_on: "2026-11-27",
      effective_date: "2026-01-01",
      verification_status: "verified",
    },
    selectable: true,
    notes: [],
    exceptions: [],
    charge: {
      basis: "percent_of_prepaid_amount",
      value: "2",
      currency: "INR",
      description: "Two percent of the prepaid amount.",
    },
  };
}

function catalog(): BankCatalogResponse {
  return {
    dataset_version: "v1",
    banks: [
      {
        bank_id: "icici_bank",
        display_name: BANK,
        aliases: [BANK],
        supported_loan_products: ["home_loan"],
        supported_interest_types: ["fixed"],
      },
    ],
  };
}

function bundle(): PresetBundleResponse {
  return {
    dataset_version: "v1",
    rates: { version: "v1", records: [] },
    prepayment_rules: { version: "v1", records: [prepaymentRule()] },
    regulatory: { version: "v1", records: [] },
  };
}

function match(): PresetMatchResponse {
  return {
    dataset_version: "v1",
    filters: {
      borrower_type: "individual",
      purpose: "non_business",
      loan_product: "home_loan",
      interest_type: "fixed",
      sanction_date: SANCTION_DATE,
      bank: BANK,
    },
    match_scope: "applicability_only",
    rates: [],
    prepayment_rules: [prepaymentRule()],
    conditional: [],
    regulatory: [],
    excluded: [],
  };
}

function estimate(overrides: Partial<ChargeEstimateResponse> = {}): ChargeEstimateResponse {
  return {
    status: "available",
    charge_basis: "percent_of_prepaid_amount",
    charge_status: "calculated",
    charge_calculation_scope: "schedule_month_aggregate",
    gross_interest_saved: "1500.00",
    prepayment_charge: "200.00",
    tax_status: "not_documented",
    net_savings_before_tax: "1300.00",
    applied_prepayment_total: "1000.00",
    reason_codes: [],
    ...overrides,
  };
}

function chargeResponse(
  overrides: Partial<PlanWithChargesResponse> = {},
  estimateOverrides: Partial<ChargeEstimateResponse> = {},
): PlanWithChargesResponse {
  return {
    status: "available",
    dataset_version: "v1",
    selected_rule_record_id: RULE_ID,
    applicability: {
      confirmed: true,
      matched_rule_ids: [RULE_ID],
      reason_codes: [],
    },
    loan_plan: loanPlan(),
    charge_estimate: estimate(estimateOverrides),
    reason_codes: [],
    ...overrides,
  };
}

const okJson = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

type FetchCall = { url: string; payload?: Record<string, unknown> };

type FetchOptions = {
  matchResponse?: PresetMatchResponse;
  chargeResponse?: PlanWithChargesResponse;
};

function installFetch(options: FetchOptions = {}) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, payload });
    if (url.endsWith("/api/v1/presets/banks")) return okJson(catalog());
    if (url.endsWith("/api/v1/presets")) return okJson(bundle());
    if (url.endsWith("/api/v1/presets/match")) return okJson(options.matchResponse ?? match());
    if (url.endsWith("/api/v1/loan/plan-with-charges")) {
      return okJson(options.chargeResponse ?? chargeResponse());
    }
    if (url.endsWith("/api/v1/loan/plan")) return okJson(loanPlan("0.00"));
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    matchCalls: () => calls.filter((call) => call.url.endsWith("/presets/match")),
    chargeCalls: () => calls.filter((call) => call.url.endsWith("/loan/plan-with-charges")),
    planCalls: () => calls.filter((call) => call.url.endsWith("/loan/plan")),
  };
}

function fillLoanDetails() {
  fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
    target: { value: "600000" },
  });
  fireEvent.change(screen.getByLabelText("Annual interest rate"), { target: { value: "8.5" } });
  fireEvent.change(screen.getByLabelText("Tenure"), { target: { value: "180" } });
  fireEvent.change(screen.getByLabelText("Current required monthly instalment"), {
    target: { value: "8000" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
}

async function enableOptionalProfile() {
  fireEvent.click(screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }));
  await screen.findByLabelText("Bank");
  fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "icici_bank" } });
  fireEvent.change(screen.getByLabelText("Loan product"), { target: { value: "home_loan" } });
  fireEvent.change(screen.getByLabelText("Interest type"), { target: { value: "fixed" } });
  fireEvent.change(screen.getByLabelText("Borrower type"), { target: { value: "individual" } });
  fireEvent.change(screen.getByLabelText("Loan purpose"), {
    target: { value: "non_business" },
  });
  await screen.findByLabelText("Loan sanction date");
  fireEvent.change(screen.getByLabelText("Loan sanction date"), {
    target: { value: SANCTION_DATE },
  });
}

const notice = () => document.getElementById("bank-charge-notice");

function expectNoLegacyWorkflow() {
  expect(screen.queryByRole("heading", { name: "Estimate prepayment charges" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Charge-aware savings estimate" })).toBeNull();
  expect(screen.queryByRole("button", { name: /find eligible rules/i })).toBeNull();
  expect(
    screen.queryByRole("button", { name: /estimate savings after prepayment charges/i }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: /select this rule/i })).toBeNull();
  expect(document.getElementById("charge-estimate")).toBeNull();
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("single integrated bank-charge workflow", () => {
  it("exposes one main Calculate action and no legacy controls", () => {
    installFetch();
    render(<Calculator />);

    expect(screen.getAllByRole("button", { name: "Calculate" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
    expectNoLegacyWorkflow();
  });

  it("keeps the optional bank-charge profile functional", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableOptionalProfile();

    expect(screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i })).toBeChecked();
    expect(screen.getByLabelText("Bank")).toHaveValue("icici_bank");
    expect(screen.getByLabelText("Loan sanction date")).toHaveValue(SANCTION_DATE);
    expect(harness.calls.some((call) => call.url.endsWith("/presets/banks"))).toBe(true);
    expect(harness.calls.some((call) => call.url.endsWith("/api/v1/presets"))).toBe(true);
    expectNoLegacyWorkflow();
  });

  it("uses V1 only while the optional profile is disabled", async () => {
    const harness = installFetch();
    render(<Calculator />);

    fillLoanDetails();
    await screen.findByText("Your Current Plan");

    expect(harness.planCalls()).toHaveLength(1);
    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(notice()).toBeNull();
    expectNoLegacyWorkflow();
  });

  it("follows the Phase C sequence and renders integrated results when enabled", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableOptionalProfile();
    fillLoanDetails();
    await waitFor(() => expect(notice()).not.toBeNull());

    expect(harness.matchCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(0);
    expect(harness.calls.findIndex((call) => call.url.endsWith("/presets/match"))).toBeLessThan(
      harness.calls.findIndex((call) => call.url.endsWith("/loan/plan-with-charges")),
    );
    expect(notice()).toHaveTextContent("After estimated prepayment charges");
    expect(notice()).toHaveTextContent("₹200");
    expect(notice()).toHaveTextContent("₹1,300");
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹1,80,000"),
    ).toBeInTheDocument();
    expectNoLegacyWorkflow();
  });

  it("keeps normal results visible with one concise fallback explanation", async () => {
    const harness = installFetch({
      matchResponse: { ...match(), prepayment_rules: [], conditional: [] },
    });
    render(<Calculator />);

    await enableOptionalProfile();
    fillLoanDetails();
    await waitFor(() => expect(notice()).not.toBeNull());

    expect(notice()).toHaveTextContent("We couldn't find published charge information for these details.");
    expect(notice()).not.toHaveTextContent(/₹0\b/);
    expect(harness.planCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹1,80,000"),
    ).toBeInTheDocument();
    expectNoLegacyWorkflow();
  });

  it("preserves a negative net result without relabelling it as savings", async () => {
    installFetch({
      chargeResponse: chargeResponse(
        {},
        {
          gross_interest_saved: "200.00",
          prepayment_charge: "700.00",
          net_savings_before_tax: "-500.00",
        },
      ),
    });
    render(<Calculator />);

    await enableOptionalProfile();
    fillLoanDetails();
    await waitFor(() => expect(notice()).not.toBeNull());

    expect(notice()).toHaveTextContent("Net cost after estimated charge (before tax)");
    expect(notice()).toHaveTextContent("-₹500");
    expect(notice()).toHaveTextContent("This is an estimated extra cost, not a saving.");
  });

  it("does not restore a separate estimate action after the profile is disabled", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableOptionalProfile();
    fillLoanDetails();
    await waitFor(() => expect(notice()).not.toBeNull());

    fireEvent.click(screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }));
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await waitFor(() => expect(harness.planCalls()).toHaveLength(1));

    expect(notice()).toBeNull();
    expectNoLegacyWorkflow();
    expect(harness.matchCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(1);
  });
});
