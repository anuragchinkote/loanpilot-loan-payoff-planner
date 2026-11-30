import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Calculator from "./Calculator";
import type { BankCatalogResponse } from "../types/bankCatalog";
import type { PlanWithChargesResponse } from "../types/charges";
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

const RULE_ID = "icici_fixed_home_loans_two_percent_2026_01_01";
const BANK_NAME = "ICICI Bank";
const SANCTION_DATE = "2026-02-01";

function makeSchedule(months: number, monthlyPayment: string): ScheduleRow[] {
  return Array.from({ length: months }, (_, index) => ({
    month: index + 1,
    opening_balance: "600000",
    payment: monthlyPayment,
    interest: "4000.00",
    principal: "4000.00",
    lump_sum: "0",
    closing_balance: index + 1 === months ? "0.00" : "500000",
  }));
}

type PlanOptions = {
  baselineInterest?: string;
  strategyInterest?: string;
  saved?: string;
  monthsSaved?: number;
  baselineMonths?: number;
  strategyMonths?: number;
  baselinePayment?: string;
  strategyPayment?: string;
};

function makePlan(options: PlanOptions = {}): LoanPlanResponse {
  const {
    baselineInterest = "200000",
    strategyInterest = baselineInterest,
    saved = "1000.00",
    monthsSaved = 0,
    baselineMonths = 75,
    strategyMonths = baselineMonths,
    baselinePayment = "8000",
    strategyPayment = baselinePayment,
  } = options;

  const baseline = {
    monthly_payment: baselinePayment,
    total_payment: "712000",
    total_interest: baselineInterest,
    number_of_months: baselineMonths,
    schedule: makeSchedule(baselineMonths, baselinePayment),
  };
  const strategy = {
    monthly_payment: strategyPayment,
    total_payment: "712000",
    total_interest: strategyInterest,
    number_of_months: strategyMonths,
    schedule: makeSchedule(strategyMonths, strategyPayment),
  };

  return {
    baseline,
    strategy,
    comparison: {
      interest_saved: saved,
      months_saved: monthsSaved,
      payment_difference: "0.00",
    },
    standard_monthly_instalment: "6607.54",
  };
}

function rule(): PresetPrepaymentRuleRecord {
  return {
    record_id: RULE_ID,
    bank: BANK_NAME,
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
        display_name: BANK_NAME,
        aliases: [BANK_NAME],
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
    prepayment_rules: { version: "v1", records: [rule()] },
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
      bank: BANK_NAME,
    },
    match_scope: "applicability_only",
    rates: [],
    prepayment_rules: [rule()],
    conditional: [],
    regulatory: [],
    excluded: [],
  };
}

function charge(): PlanWithChargesResponse {
  return {
    status: "available",
    dataset_version: "v1",
    selected_rule_record_id: RULE_ID,
    applicability: {
      confirmed: true,
      matched_rule_ids: [RULE_ID],
      reason_codes: [],
    },
    loan_plan: makePlan(),
    charge_estimate: {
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
    },
    reason_codes: [],
  };
}

const okJson = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;
const errorJson = (status: number): Response =>
  ({ ok: false, status, json: async () => ({ detail: `failed with ${status}` }) }) as Response;

type FetchCall = {
  url: string;
  payload?: Record<string, unknown>;
  signal?: AbortSignal | null;
};

type FetchOptions = {
  planResponder?: (call: number) => Response;
  matchResponder?: () => Response;
  chargeResponder?: () => Response;
};

function installFetch(options: FetchOptions = {}) {
  const calls: FetchCall[] = [];
  let planCall = 0;

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const payload = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : undefined;
      calls.push({ url, payload, signal: init?.signal ?? null });
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");

      if (url.endsWith("/api/v1/presets/banks")) return okJson(catalog());
      if (url.endsWith("/api/v1/presets")) return okJson(bundle());
      if (url.endsWith("/api/v1/presets/match")) {
        return options.matchResponder ? options.matchResponder() : okJson(match());
      }
      if (url.endsWith("/api/v1/loan/plan-with-charges")) {
        return options.chargeResponder ? options.chargeResponder() : okJson(charge());
      }
      if (url.endsWith("/api/v1/loan/plan")) {
        planCall += 1;
        return options.planResponder ? options.planResponder(planCall) : okJson(makePlan());
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  return {
    calls,
    planCalls: () => calls.filter((call) => call.url.endsWith("/api/v1/loan/plan")),
    matchCalls: () => calls.filter((call) => call.url.endsWith("/api/v1/presets/match")),
    chargeCalls: () =>
      calls.filter((call) => call.url.endsWith("/api/v1/loan/plan-with-charges")),
  };
}

type Harness = ReturnType<typeof installFetch>;

const fillLoanDetails = () => {
  fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
    target: { value: "600000" },
  });
  fireEvent.change(screen.getByLabelText("Annual interest rate"), {
    target: { value: "8.5" },
  });
  fireEvent.change(screen.getByLabelText("Tenure"), { target: { value: "180" } });
  fireEvent.change(screen.getByLabelText("Current required monthly instalment"), {
    target: { value: "8000" },
  });
};

const clickCalculate = () =>
  fireEvent.click(screen.getByRole("button", { name: "Calculate" }));

// The first Calculate submits the ₹5,000 example strategy and reveals the comparison.
async function calculateFirstResult() {
  fillLoanDetails();
  clickCalculate();
  await screen.findByText("Your Current Plan");
}

async function enableCharges() {
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
  );
  await screen.findByLabelText("Bank");
  fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "icici_bank" } });
  await screen.findByLabelText("Loan product");
  fireEvent.change(screen.getByLabelText("Loan product"), {
    target: { value: "home_loan" },
  });
  await screen.findByLabelText("Interest type");
  fireEvent.change(screen.getByLabelText("Interest type"), { target: { value: "fixed" } });
  await screen.findByLabelText("Borrower type");
  fireEvent.change(screen.getByLabelText("Borrower type"), {
    target: { value: "individual" },
  });
  await screen.findByLabelText("Loan purpose");
  fireEvent.change(screen.getByLabelText("Loan purpose"), {
    target: { value: "non_business" },
  });
  await screen.findByLabelText("Loan sanction date");
  fireEvent.change(screen.getByLabelText("Loan sanction date"), {
    target: { value: SANCTION_DATE },
  });
}

function selectExtra(amount: number) {
  fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
  fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
    target: { value: String(amount) },
  });
}

function addLump(month: number, amount: string) {
  fireEvent.click(screen.getByRole("button", { name: /add one-time payment/i }));
  fireEvent.change(screen.getByLabelText("Month"), { target: { value: String(month) } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: amount } });
  fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
}

function selectTarget(months: number) {
  fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
  fireEvent.change(screen.getByLabelText("Target payoff term in months"), {
    target: { value: String(months) },
  });
}

const baseFinancialPayload = {
  principal: "600000",
  annual_interest_rate: "8.5",
  number_of_months: 180,
  current_monthly_instalment: "8000",
};

const chargeFields = {
  borrower_type: "individual",
  purpose: "non_business",
  loan_product: "home_loan",
  interest_type: "fixed",
  bank: BANK_NAME,
  sanction_date: SANCTION_DATE,
  rule_record_id: RULE_ID,
  dataset_version: "v1",
};

async function expectPlanCall(harness: Harness, count: number) {
  await waitFor(() => expect(harness.planCalls()).toHaveLength(count));
}

async function expectChargeCall(harness: Harness, count: number) {
  await waitFor(() => expect(harness.chargeCalls()).toHaveLength(count));
}

function expectBefore(first: Element | null, second: Element | null) {
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(first!.compareDocumentPosition(second!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase F1 strategy preservation on main Calculate", () => {
  it("keeps an extra monthly strategy through the main Calculate action", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(3000);
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "3000", lump_sum_events: [] },
    });
    expect(screen.getByRole("tab", { name: /add extra payments/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "3000",
    );
    expect(
      screen.queryByText("Choose a plan to see your comparison"),
    ).toBeNull();
  });

  it("preserves lump-sum events through the main Calculate action", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(0);
    addLump(12, "100000");
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload?.strategy).toEqual({
      extra_monthly_payment: "0",
      lump_sum_events: [{ month: 12, amount: "100000" }],
    });
    expect(screen.getByText(/in month 12 of your remaining term/i)).toBeInTheDocument();
  });

  it("preserves extra monthly payments and lump sums together", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(2500);
    addLump(24, "75000");
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload?.strategy).toEqual({
      extra_monthly_payment: "2500",
      lump_sum_events: [{ month: 24, amount: "75000" }],
    });
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "2500",
    );
    expect(screen.getByText(/in month 24 of your remaining term/i)).toBeInTheDocument();
  });

  it("preserves a target payoff term through the main Calculate action", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectTarget(120);
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { target_months: 120 },
    });
    expect(screen.getByRole("tab", { name: /choose payoff month/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Target payoff term in months")).toHaveAttribute(
      "aria-valuetext",
      "120",
    );
  });

  it("sends the exact strategy to matching and the charge-aware endpoint", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculateFirstResult();
    selectExtra(4000);
    clickCalculate();

    await expectChargeCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.matchCalls()).toHaveLength(2);
    expect(harness.planCalls()).toHaveLength(0);
    expect(harness.chargeCalls()[1].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "4000", lump_sum_events: [] },
      ...chargeFields,
    });
  });

  it("sends the exact strategy to V1 after bank charges are disabled", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculateFirstResult();
    selectExtra(4500);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    clickCalculate();

    await expectPlanCall(harness, 1);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[0].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "4500", lump_sum_events: [] },
    });
    expect(harness.chargeCalls()).toHaveLength(1);
  });

  it("preserves the strategy when matching fails and V1 is used as fallback", async () => {
    const harness = installFetch({ matchResponder: () => errorJson(500) });
    render(<Calculator />);

    await enableCharges();
    await calculateFirstResult();
    selectExtra(3000);
    addLump(18, "50000");
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.matchCalls()).toHaveLength(2);
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()[1].payload?.strategy).toEqual({
      extra_monthly_payment: "3000",
      lump_sum_events: [{ month: 18, amount: "50000" }],
    });
  });

  it("preserves the strategy when the charge API fails and V1 is used as fallback", async () => {
    const harness = installFetch({ chargeResponder: () => errorJson(500) });
    render(<Calculator />);

    await enableCharges();
    await calculateFirstResult();
    selectExtra(3500);
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.chargeCalls()).toHaveLength(2);
    expect(harness.planCalls()[1].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "3500", lump_sum_events: [] },
    });
  });

  it("does not clear strategy values or comparison when the bank profile changes", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    await expectPlanCall(harness, 1);
    await screen.findByText("Potential interest saved");
    // The first Calculate already revealed the comparison; a lump sum updates it live.
    addLump(18, "25000");
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");

    await enableCharges();
    fireEvent.change(screen.getByLabelText("Loan sanction date"), {
      target: { value: "2026-03-01" },
    });

    expect(screen.getByRole("tab", { name: /add extra payments/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "5000",
    );
    expect(screen.getByText(/in month 18 of your remaining term/i)).toBeInTheDocument();
    expect(document.getElementById("hero-savings")).not.toBeNull();
    expect(harness.planCalls()).toHaveLength(2);
  });

  it("starts with the default example instead of a baseline-only first step", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    await expectPlanCall(harness, 1);

    expect(harness.planCalls()[0].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "5000", lump_sum_events: [] },
    });
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "5000",
    );
    expect(document.getElementById("result-summary")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
    expect(
      screen.queryByText("Choose a plan to see your comparison"),
    ).toBeNull();
  });

  it("keeps the baseline reference and strategy comparison from the same response", async () => {
    const baselineOnly = makePlan({ saved: "0.00" });
    const withStrategy = makePlan({
      baselineInterest: "200000",
      strategyInterest: "150000",
      saved: "50000.00",
      monthsSaved: 20,
    });
    const harness = installFetch({
      planResponder: (call) => okJson(call === 1 ? baselineOnly : withStrategy),
    });
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(2000);
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(document.getElementById("current-plan-card")).toHaveTextContent("₹2,00,000");
    expect(document.getElementById("hero-savings")).toHaveTextContent("₹50,000");
    expect(document.getElementById("diff-interest")).toHaveTextContent("₹50,000");
    expect(screen.getByText("Your Current Plan")).toBeInTheDocument();
  });
});

describe("Phase F2c action reconciliation", () => {
  it("hides Calculate Savings after a successful strategy calculation from main Calculate", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    await expectPlanCall(harness, 1);
    expect(harness.planCalls()[0].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "5000", lump_sum_events: [] },
    });
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
    expect(screen.getByText("Your comparison updates as you adjust this plan.")).toBeInTheDocument();

    // Once revealed, changing the slider recalculates without another button press.
    selectExtra(3000);
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload).toEqual({
      ...baseFinancialPayload,
      strategy: { extra_monthly_payment: "3000", lump_sum_events: [] },
    });
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
  });

  it("does not mark a failed strategy calculation as successful", async () => {
    const harness = installFetch({
      planResponder: (call) => (call === 2 ? errorJson(500) : okJson(makePlan())),
    });
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(2000);
    clickCalculate();

    await expectPlanCall(harness, 2);
    await screen.findByText(/couldn't complete that request/i);
    expect(screen.queryByText("Potential interest saved")).toBeNull();
    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();
    // The first success already revealed the comparison, so a later failure must
    // not resurrect the old "Compare this plan" step.
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
    expect(screen.getByText("Your comparison updates as you adjust this plan.")).toBeInTheDocument();
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "2000",
    );
  });

  it("hides the old comparison after a strategy input change, then recalculates", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    await expectPlanCall(harness, 1);
    await screen.findByText("Potential interest saved");
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "4000" },
    });

    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();
    expect(screen.queryByText("Potential interest saved")).toBeNull();

    await waitFor(() => expect(harness.planCalls()).toHaveLength(2));
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload?.strategy).toEqual({
      extra_monthly_payment: "4000",
      lump_sum_events: [],
    });
    expect(screen.queryByText("Your comparison is out of date")).toBeNull();
  });

  it("preserves a target term across mode switches and recalculates the new mode", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectTarget(120);
    fireEvent.click(screen.getByRole("button", { name: "Compare this plan" }));
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[1].payload?.strategy).toEqual({ target_months: 120 });

    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();
    expect(screen.queryByText("Potential interest saved")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
    expect(screen.getByLabelText("Target payoff term in months")).toHaveAttribute(
      "aria-valuetext",
      "120",
    );
    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Compare this plan" }));
    await expectPlanCall(harness, 3);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[2].payload?.strategy).toEqual({ target_months: 120 });
    expect(screen.queryByText("Your comparison is out of date")).toBeNull();
  });

  it("keeps configured extra payments and lump sums across a mode switch", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(2500);
    addLump(12, "75000");
    clickCalculate();
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");

    fireEvent.click(screen.getByRole("tab", { name: /choose payoff month/i }));
    expect(screen.getByText("Your comparison is out of date")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "2500",
    );
    expect(screen.getByText(/in month 12 of your remaining term/i)).toBeInTheDocument();

    clickCalculate();
    await expectPlanCall(harness, 3);
    await screen.findByText("Potential interest saved");
    expect(harness.planCalls()[2].payload?.strategy).toEqual({
      extra_monthly_payment: "2500",
      lump_sum_events: [{ month: 12, amount: "75000" }],
    });
  });
});

describe("Phase F2d result hierarchy and scroll behavior", () => {
  it("shows the compact baseline and the revealed strategy summary on the first result", async () => {
    installFetch();
    render(<Calculator />);
    await calculateFirstResult();
    await screen.findByText("Potential interest saved");

    expectBefore(
      document.getElementById("current-plan-card"),
      document.getElementById("result-summary"),
    );
    expect(screen.getByText("For comparison")).toBeInTheDocument();
    expect(document.getElementById("result-summary")).not.toBeNull();
    expect(screen.queryByText("each month")).toBeNull();
    expect(
      screen.queryByText("Choose a plan to see your comparison"),
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "how these results are calculated" }),
    ).toBeInTheDocument();
  });

  it("shows a compact baseline before the strategy summary, table, chart, and schedule", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await calculateFirstResult();
    selectExtra(3000);
    clickCalculate();
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");

    expect(screen.getByText("For comparison")).toBeInTheDocument();
    expect(screen.queryByText("each month")).toBeNull();

    const table = document.querySelector("table");
    const chart = screen.getByRole("img", { name: /Interest paid over time/i });
    const schedule = screen.getByText("Repayment schedule");
    expectBefore(document.getElementById("current-plan-card"), document.getElementById("result-summary"));
    expectBefore(document.getElementById("hero-savings"), document.getElementById("time-saved-val"));
    expectBefore(document.getElementById("result-summary"), table);
    expectBefore(table, chart);
    expectBefore(chart, schedule);
    expectBefore(schedule, document.getElementById("result-footnotes"));
  });

  it("places included and stale charge impact after time saved without hiding the net figure", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculateFirstResult();
    selectExtra(2000);
    clickCalculate();
    await expectChargeCall(harness, 2);
    await screen.findByText("Potential interest saved");

    const time = document.getElementById("time-saved-val");
    expectBefore(time, document.getElementById("bank-charge-notice"));
    expect(screen.getByText("Estimate, before tax")).toBeInTheDocument();
    expect(screen.getByText(/Estimated savings after prepayment charge/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "hdfc_bank" } });
    expect(screen.getByText("Charge estimate out of date")).toBeInTheDocument();
    expect(screen.getByText("Out of date, before tax")).toBeInTheDocument();
    expect(screen.getAllByText(/Earlier charge estimate/i).length).toBeGreaterThan(0);
    expectBefore(time, document.getElementById("bank-charge-notice"));
  });

  it("keeps unavailable charge notices distinct from zero and after time saved", async () => {
    const harness = installFetch({ matchResponder: () => errorJson(500) });
    render(<Calculator />);

    await enableCharges();
    await calculateFirstResult();
    selectExtra(2000);
    clickCalculate();
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");

    expectBefore(
      document.getElementById("time-saved-val"),
      document.getElementById("bank-charge-notice"),
    );
    expect(document.getElementById("bank-charge-notice")).toHaveTextContent(
      "We couldn't include a charge estimate",
    );
    expect(screen.queryByText("Estimated prepayment charge")).toBeNull();
  });

  it("does not scroll on ordinary loan-input or bank-profile edits", async () => {
    const scrollTarget = Element.prototype as unknown as { scrollIntoView: unknown };
    const originalScroll = scrollTarget.scrollIntoView;
    const scrollSpy = vi.fn();
    scrollTarget.scrollIntoView = scrollSpy;

    try {
      installFetch();
      render(<Calculator />);
      await calculateFirstResult();
      expect(scrollSpy).toHaveBeenCalled();
      expect(
        scrollSpy.mock.contexts.some((element: unknown) =>
          (element as Element | undefined)?.id === "result-summary",
        ),
      ).toBe(true);
      scrollSpy.mockClear();

      fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
        target: { value: "650000" },
      });
      expect(scrollSpy).not.toHaveBeenCalled();

      await enableCharges();
      expect(scrollSpy).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "hdfc_bank" } });
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      scrollTarget.scrollIntoView = originalScroll;
    }
  });
});

describe("Phase F2e responsive structure", () => {
  it("uses a tablet two-column grid while keeping desktop columns intact", () => {
    render(<Calculator />);
    const workspace = document.getElementById("workspace");
    expect(workspace?.className).toContain("min-[880px]:grid-cols-12");
    expect(workspace?.className).not.toContain("lg:grid-cols-12");
    expect(document.querySelector("#workspace > section")?.className).toContain(
      "min-[880px]:col-span-6",
    );
  });

  it("keeps baseline, strategy, and contained result content present in the mobile structure", async () => {
    const harness = installFetch();
    render(<Calculator />);
    await calculateFirstResult();
    expect(screen.getByText("Your Current Plan")).toBeInTheDocument();
    expect(screen.getByText(/Starting point/)).toBeInTheDocument();

    selectExtra(2000);
    clickCalculate();
    await expectPlanCall(harness, 2);
    await screen.findByText("Potential interest saved");

    const comparisonTable = document.querySelector("table");
    expect(comparisonTable?.parentElement?.className).toContain("overflow-x-auto");
    expect(comparisonTable?.parentElement?.className).toContain("max-w-full");

    const chart = screen.getByRole("img", { name: /Interest paid over time/i });
    expect(chart.closest("div")?.parentElement?.className).toContain("min-w-0");

    const scheduleTable = screen.getByText("Repayment schedule").closest("details")
      ?.querySelector("table");
    expect(scheduleTable?.parentElement?.className).toContain("overflow-x-auto");
    expect(scheduleTable?.parentElement?.className).toContain("max-w-full");

    expect(screen.getByRole("link", { name: "how these results are calculated" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "full disclaimer" })).toBeInTheDocument();
  });

  it("reorganizes narrow-mobile slider controls without changing their values", async () => {
    const harness = installFetch();
    render(<Calculator />);
    await calculateFirstResult();
    selectExtra(2000);
    await expectPlanCall(harness, 2);

    const slider = document.querySelector('[id="extra-slider"].scroll-mt-24');
    const sliderHeader = slider?.querySelector(".flex.flex-wrap");
    expect(sliderHeader?.className).toContain("flex-wrap");
    expect(sliderHeader?.className).toContain("gap-x-4");
    expect(sliderHeader?.className).toContain("gap-y-1");

    const badge = document.getElementById("slider-display-badge");
    expect(badge?.parentElement?.className).toContain("max-w-full");
    expect(badge).toHaveTextContent("₹2,000");

    const scale = badge?.closest("#extra-slider")?.querySelector(".mt-1.flex.justify-between");
    expect(scale?.className).toContain("justify-between");
    expect(scale).toHaveTextContent("₹0");
    expect(scale).toHaveTextContent("Max");
    expect(screen.getByLabelText("Extra monthly payment")).toHaveValue("2000");
  });
});

describe("Phase F2f copy", () => {
  it("uses borrower-facing strategy labels and action copy", async () => {
    installFetch();
    render(<Calculator />);
    await calculateFirstResult();

    expect(screen.getByRole("tab", { name: "Add extra payments" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Choose payoff month" })).toBeInTheDocument();
    expect(screen.queryByText(/Focal Accelerator/i)).toBeNull();
    expect(screen.queryByText(/Stage A — Baseline/i)).toBeNull();
    expect(screen.queryByText(/Base Parameters/i)).toBeNull();
    expect(screen.queryByText(/Pick an option to begin/i)).toBeNull();
    expect(
      screen.getByText(
        "We've started with ₹5,000 extra a month as an example. Adjust it or choose a payoff month.",
      ),
    ).toBeInTheDocument();

    // The first successful Calculate reveals the comparison; no second action is offered.
    expect(screen.queryByRole("button", { name: "Compare this plan" })).toBeNull();
    expect(screen.getByText("Your comparison updates as you adjust this plan.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Calculate Savings" })).toBeNull();
  });

  it("shows lump-sum timing and the month note near the one-time payment control", async () => {
    installFetch();
    render(<Calculator />);
    await calculateFirstResult();
    selectExtra(2000);

    expect(
      screen.getAllByText(/interest is calculated first, then your regular payment/i).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /how we calculate results/i })).toHaveAttribute(
      "href",
      "/assumptions",
    );

    fireEvent.click(screen.getByRole("button", { name: /add one-time payment/i }));
    expect(
      screen.getByText(/Month 1 is the first month of your remaining term/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10000" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    expect(screen.getByText(/in month 1 of your remaining term/i)).toBeInTheDocument();
  });

  it("explains that the optional charge estimate is not confirmed by the lender", async () => {
    installFetch();
    render(<Calculator />);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    await screen.findByLabelText("Bank");

    expect(screen.getByText(/not confirmed by your lender/i)).toBeInTheDocument();
    expect(screen.getByText(/published charge information/i)).toBeInTheDocument();
  });

  it("keeps stale charge, before-tax, and provenance copy clear", async () => {
    installFetch();
    render(<Calculator />);
    await calculateFirstResult();
    await enableCharges();
    selectExtra(2000);
    clickCalculate();
    await screen.findByText("Potential interest saved");

    expect(screen.getByText("Estimated prepayment charge included.")).toBeInTheDocument();
    expect(screen.getByText("Estimate, before tax")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Where this information comes from"));
    expect(screen.getByText(/Your lender has not confirmed it/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "hdfc_bank" } });
    expect(await screen.findByText("Charge estimate out of date")).toBeInTheDocument();
    expect(screen.getByText(/Your lender details changed/i)).toBeInTheDocument();
    expect(screen.getByText("Out of date, before tax")).toBeInTheDocument();
  });
});
