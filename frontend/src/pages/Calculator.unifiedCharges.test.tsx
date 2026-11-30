import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Calculator from "./Calculator";
import type { BankCatalogResponse } from "../types/bankCatalog";
import type { ChargeEstimateResponse, PlanWithChargesResponse } from "../types/charges";
import type { LoanPlanRequest, LoanPlanResponse, ScheduleRow } from "../types/loan";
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
const OTHER_RULE_ID = "icici_floating_home_loans_nil_2026_01_01";
const BANK_NAME = "ICICI Bank";
const SANCTION_DATE = "2026-02-01";

function makeSchedule(months: number, payment = "8000"): ScheduleRow[] {
  return Array.from({ length: months }, (_, index) => ({
    month: index + 1,
    opening_balance: "600000",
    payment,
    interest: "4000.00",
    principal: "4000.00",
    lump_sum: "0",
    closing_balance: index + 1 === months ? "0.00" : "500000",
  }));
}

function plan(totalInterest: string, saved = "0.00"): LoanPlanResponse {
  const schedule = makeSchedule(75);
  const data = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: totalInterest,
    number_of_months: 75,
    schedule,
  };
  return {
    baseline: data,
    strategy: data,
    comparison: { interest_saved: saved, months_saved: 0, payment_difference: "0.00" },
    standard_monthly_instalment: "6607.54",
  };
}

const v1Plan = () => plan("200000");
const chargedPlan = () => plan("180000", "43210.00");

function rule(overrides: Partial<PresetPrepaymentRuleRecord> = {}): PresetPrepaymentRuleRecord {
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
    ...overrides,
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
        supported_loan_products: [
          "home_loan",
          "home_improvement_loan",
          "land_loan",
          "money_saver_loan",
        ],
        supported_interest_types: ["fixed", "floating"],
      },
    ],
  };
}

function bundle(records: PresetPrepaymentRuleRecord[] = [rule()]): PresetBundleResponse {
  return {
    dataset_version: "v1",
    rates: { version: "v1", records: [] },
    prepayment_rules: { version: "v1", records },
    regulatory: { version: "v1", records: [] },
  };
}

function match(overrides: Partial<PresetMatchResponse> = {}): PresetMatchResponse {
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
    ...overrides,
  };
}

function estimate(
  overrides: Partial<ChargeEstimateResponse> = {},
): ChargeEstimateResponse {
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

function unavailableEstimate(): ChargeEstimateResponse {
  return estimate({
    status: "unavailable",
    charge_basis: null,
    charge_status: null,
    charge_calculation_scope: null,
    gross_interest_saved: null,
    prepayment_charge: null,
    tax_status: null,
    net_savings_before_tax: null,
    applied_prepayment_total: null,
    reason_codes: ["unsupported_charge_basis"],
  });
}

function charge(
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
    loan_plan: chargedPlan(),
    charge_estimate: estimate(estimateOverrides),
    reason_codes: [],
    ...overrides,
  };
}

const okJson = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;
const errorJson = (status: number): Response =>
  ({ ok: false, status, json: async () => ({ detail: `failed with ${status}` }) }) as Response;

type FetchCall = {
  url: string;
  method: string;
  payload?: Record<string, unknown>;
  signal?: AbortSignal | null;
};

type Responder = (payload: Record<string, unknown> | undefined, init?: RequestInit, call?: number) =>
  | Response
  | Promise<Response>;

type FetchOptions = {
  catalog?: BankCatalogResponse;
  catalogStatus?: number;
  bundle?: PresetBundleResponse;
  match?: PresetMatchResponse;
  matchResponder?: Responder;
  charge?: PlanWithChargesResponse;
  chargeResponder?: Responder;
  plan?: LoanPlanResponse;
  planResponder?: (call: number) => Response | Promise<Response>;
};

function installFetch(options: FetchOptions = {}) {
  const calls: FetchCall[] = [];
  let matchCall = 0;
  let chargeCall = 0;
  let planCall = 0;

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      const call: FetchCall = {
        url,
        method: init?.method ?? "GET",
        payload,
        signal: init?.signal,
      };
      calls.push(call);
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");

      if (url.endsWith("/api/v1/presets/banks")) {
        return options.catalogStatus
          ? errorJson(options.catalogStatus)
          : okJson(options.catalog ?? catalog());
      }
      if (url.endsWith("/api/v1/presets")) return okJson(options.bundle ?? bundle());
      if (url.endsWith("/api/v1/presets/match")) {
        matchCall += 1;
        if (options.matchResponder) return options.matchResponder(payload, init, matchCall);
        return okJson(options.match ?? match());
      }
      if (url.endsWith("/api/v1/loan/plan-with-charges")) {
        chargeCall += 1;
        if (options.chargeResponder) return options.chargeResponder(payload, init, chargeCall);
        return okJson(options.charge ?? charge());
      }
      if (url.endsWith("/api/v1/loan/plan")) {
        planCall += 1;
        return options.planResponder
          ? options.planResponder(planCall)
          : okJson(options.plan ?? v1Plan());
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  return {
    fetchMock,
    calls,
    matchCalls: () => calls.filter((item) => item.url.endsWith("/api/v1/presets/match")),
    chargeCalls: () => calls.filter((item) => item.url.endsWith("/api/v1/loan/plan-with-charges")),
    planCalls: () => calls.filter((item) => item.url.endsWith("/api/v1/loan/plan")),
  };
}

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

async function enableCharges(withDate = true) {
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
  if (withDate) {
    await screen.findByLabelText("Loan sanction date");
    fireEvent.change(screen.getByLabelText("Loan sanction date"), {
      target: { value: SANCTION_DATE },
    });
  }
}

const notice = () => document.getElementById("bank-charge-notice");

async function waitForNotice(text: RegExp) {
  await waitFor(() => expect(notice()).not.toBeNull());
  expect(notice()).toHaveTextContent(text);
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Calculator unified bank-charge orchestration", () => {
  it("uses V1 only when optional charges are disabled", async () => {
    const harness = installFetch();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Your Current Plan");

    expect(harness.planCalls()).toHaveLength(1);
    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(notice()).toBeNull();
  });

  it("runs V1 with an explanation when the optional profile is incomplete", async () => {
    const harness = installFetch();
    render(<Calculator />);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    await screen.findByLabelText("Bank");
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/Add your lender details/i);

    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it("keeps V1 available when the catalog request fails", async () => {
    const harness = installFetch({ catalogStatus: 500 });
    render(<Calculator />);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /The lender list is temporarily unavailable/i,
    );
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/Add your lender details/i);

    expect(harness.planCalls()).toHaveLength(1);
    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);
  });

  it("runs matching then the charge-aware endpoint when charges are enabled", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();

    await waitForNotice(/Estimated prepayment charge included/i);
    expect(harness.matchCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(0);
    expect(
      harness.calls.findIndex((call) => call.url.endsWith("/presets/match")),
    ).toBeLessThan(
      harness.calls.findIndex((call) => call.url.endsWith("/loan/plan-with-charges")),
    );
    expect(
      screen.queryByRole("button", { name: /estimate savings after prepayment charges/i }),
    ).not.toBeInTheDocument();
  });

  it("forwards the exact matched record ID and dataset version", async () => {
    const matchedId = "matched_rule_2026";
    const harness = installFetch({
      match: match({
        dataset_version: "v7",
        prepayment_rules: [rule({ record_id: matchedId })],
      }),
      charge: charge({
        dataset_version: "v7",
        selected_rule_record_id: matchedId,
        applicability: {
          confirmed: true,
          matched_rule_ids: [matchedId],
          reason_codes: [],
        },
      }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/prepayment charge included/i);

    expect(harness.chargeCalls()[0].payload).toMatchObject({
      rule_record_id: matchedId,
      dataset_version: "v7",
    });
  });

  it("preserves the original financial payload in the charge-aware request", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/prepayment charge included/i);

    expect(harness.chargeCalls()[0].payload).toEqual({
      principal: "600000",
      annual_interest_rate: "8.5",
      number_of_months: 180,
      current_monthly_instalment: "8000",
      strategy: { extra_monthly_payment: "5000", lump_sum_events: [] },
      borrower_type: "individual",
      purpose: "non_business",
      loan_product: "home_loan",
      interest_type: "fixed",
      bank: BANK_NAME,
      sanction_date: SANCTION_DATE,
      rule_record_id: RULE_ID,
      dataset_version: "v1",
    });
  });

  it("falls back to V1 for a conditional match", async () => {
    const harness = installFetch({
      match: match({
        prepayment_rules: [],
        conditional: [
          {
            record_kind: "bank_prepayment_rule",
            record: rule(),
            reason_codes: ["sanction_date_outside_range"],
            explanation: "The date is outside the published range.",
          },
        ],
      }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/one more detail/i);

    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
    expect(screen.getByText("Your Current Plan")).toBeInTheDocument();
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹2,00,000"),
    ).toBeInTheDocument();
  });

  it("falls back to V1 and exposes the sanction date when the matcher requires one", async () => {
    const noDateBundle = bundle([
      rule({
        applicability: {
          borrower_types: ["individual"],
          purposes: ["non_business"],
          loan_products: ["home_loan"],
          interest_types: ["fixed"],
          sanction_date_from: null,
          sanction_date_to: null,
          notes: [],
        },
      }),
    ]);
    const harness = installFetch({
      bundle: noDateBundle,
      match: match({
        filters: {
          borrower_type: "individual",
          purpose: "non_business",
          loan_product: "home_loan",
          interest_type: "fixed",
          sanction_date: null,
          bank: BANK_NAME,
        },
        prepayment_rules: [],
        conditional: [
          {
            record_kind: "bank_prepayment_rule",
            record: rule(),
            reason_codes: ["missing_sanction_date"],
            explanation: "A sanction date is required.",
          },
        ],
      }),
    });
    render(<Calculator />);

    await enableCharges(false);
    expect(screen.queryByLabelText("Loan sanction date")).not.toBeInTheDocument();
    fillLoanDetails();
    clickCalculate();

    await waitForNotice(/Enter your loan's sanction date/i);
    expect(await screen.findByLabelText("Loan sanction date")).toBeInTheDocument();
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it("falls back to V1 when no eligible rule matches", async () => {
    const harness = installFetch({ match: match({ prepayment_rules: [] }) });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/couldn't find published charge information/i);

    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it("fails closed with V1 when multiple rules match", async () => {
    const harness = installFetch({
      match: match({
        prepayment_rules: [rule(), rule({ record_id: OTHER_RULE_ID })],
      }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/More than one charge could apply/i);

    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it.each([
    [
      "unsupported charge basis",
      rule({ charge: { ...rule().charge, basis: "bank_policy" } }),
    ],
    ["non-selectable rule", rule({ selectable: false })],
    [
      "unknown verification status",
      rule({ provenance: { ...rule().provenance, verification_status: "unknown" } }),
    ],
  ])("falls back to V1 for an %s", async (_label, matchedRule) => {
    const harness = installFetch({
      match: match({ prepayment_rules: [matchedRule] }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/can't estimate a charge from this published information/i);

    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it("falls back to V1 when the charge response conflicts with the matched rule", async () => {
    const harness = installFetch({
      charge: charge({
        status: "unavailable",
        applicability: {
          confirmed: false,
          matched_rule_ids: [],
          reason_codes: ["bank_filter_mismatch"],
        },
        loan_plan: null,
        charge_estimate: unavailableEstimate(),
      }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/doesn't match these loan details/i);

    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it("falls back to V1 when matching fails", async () => {
    const harness = installFetch({ matchResponder: () => errorJson(500) });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/check whether a charge applies/i);

    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });

  it("falls back to V1 when the charge-aware request fails", async () => {
    const harness = installFetch({ chargeResponder: () => errorJson(500) });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/couldn't estimate a charge/i);

    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(1);
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹2,00,000"),
    ).toBeInTheDocument();
  });

  it("shows a valid loan plan when the estimator is unavailable", async () => {
    const harness = installFetch({
      charge: charge({
        status: "unavailable",
        charge_estimate: unavailableEstimate(),
        reason_codes: ["unsupported_charge_basis"],
      }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/couldn't estimate a charge/i);

    expect(harness.planCalls()).toHaveLength(0);
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹1,80,000"),
    ).toBeInTheDocument();
    expect(notice()).not.toHaveTextContent("₹200");
  });

  it("keeps negative net savings negative in the charge notice", async () => {
    installFetch({
      charge: charge(
        {},
        {
          gross_interest_saved: "200.00",
          prepayment_charge: "700.00",
          net_savings_before_tax: "-500.00",
        },
      ),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/-₹500/);

    expect(notice()).toHaveTextContent("₹700");
  });

  it("does not treat an invalid monetary string as an available estimate", async () => {
    const harness = installFetch({
      charge: charge({}, { prepayment_charge: "not-a-number" }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/couldn't estimate a charge/i);

    expect(harness.planCalls()).toHaveLength(0);
    expect(notice()).not.toHaveTextContent(/estimated charge ₹/i);
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹1,80,000"),
    ).toBeInTheDocument();
  });

  it("aborts and invalidates earlier work when a newer calculation starts", async () => {
    let resolveFirst!: (response: Response) => void;
    let matchCount = 0;
    const harness = installFetch({
      matchResponder: (_payload, init) => {
        matchCount += 1;
        if (matchCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          });
        }
        void init?.signal;
        return okJson(match());
      },
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(1));
    const firstSignal = harness.matchCalls()[0].signal;

    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(2));
    expect(firstSignal?.aborted).toBe(true);

    await act(async () => {
      resolveFirst(okJson(match()));
    });
    await waitForNotice(/prepayment charge included/i);
    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(0);
  });

  it("ignores a late matching response after input changes", async () => {
    let resolveMatch!: (response: Response) => void;
    const harness = installFetch({
      matchResponder: () =>
        new Promise<Response>((resolve) => {
          resolveMatch = resolve;
        }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(1));
    const signal = harness.matchCalls()[0].signal;

    fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
      target: { value: "700000" },
    });
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      resolveMatch(okJson(match()));
    });
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(0);
    expect(notice()).toBeNull();
  });

  it("ignores a late charge response after a profile change", async () => {
    let resolveCharge!: (response: Response) => void;
    const harness = installFetch({
      chargeResponder: () =>
        new Promise<Response>((resolve) => {
          resolveCharge = resolve;
        }),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(1));
    const signal = harness.chargeCalls()[0].signal;

    fireEvent.change(screen.getByLabelText("Loan sanction date"), {
      target: { value: "2026-03-01" },
    });
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      resolveCharge(okJson(charge()));
    });
    expect(harness.planCalls()).toHaveLength(0);
    expect(notice()).toBeNull();
  });

  it("marks an old charge result stale on profile change and uses the new profile next time", async () => {
    const harness = installFetch({
      matchResponder: (payload) =>
        okJson(
          match({
            filters: {
              ...match().filters,
              sanction_date: (payload?.sanction_date as string) ?? SANCTION_DATE,
            },
          }),
        ),
    });
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/prepayment charge included/i);

    fireEvent.change(screen.getByLabelText("Loan sanction date"), {
      target: { value: "2026-03-01" },
    });
    expect(notice()).toHaveTextContent(/Charge estimate out of date/i);
    expect(notice()).toHaveTextContent(/Your lender details changed/i);
    expect(notice()).not.toHaveTextContent("Estimated prepayment charge included.");
    expect(notice()).toHaveTextContent("₹200");
    expect(harness.chargeCalls()).toHaveLength(1);

    clickCalculate();
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(2));
    expect(harness.chargeCalls()[1].payload?.sanction_date).toBe("2026-03-01");
    await waitFor(() => expect(notice()).not.toHaveTextContent(/Charge estimate out of date/i));
    expect(notice()).toHaveTextContent("Estimated prepayment charge included.");
  });

  it("keeps an old estimate stale after the option is disabled and returns to V1 on recalculation", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForNotice(/prepayment charge included/i);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    expect(notice()).toHaveTextContent(/Charge estimate out of date/i);
    expect(notice()).toHaveTextContent(/Charges are no longer included/i);
    expect(notice()).not.toHaveTextContent("Estimated prepayment charge included.");
    expect(
      screen.queryByRole("button", { name: /estimate savings after prepayment charges/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /estimate prepayment charges/i })).toBeNull();

    clickCalculate();
    await waitFor(() => expect(harness.planCalls()).toHaveLength(1));
    await waitFor(() => expect(notice()).toBeNull());
    expect(harness.matchCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(1);
  });

  it("preserves the V1 request with the default strategy and live updates", async () => {
    const harness = installFetch();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Your Current Plan");

    // The first Calculate submits the default ₹5,000/mo example immediately.
    const firstPayload = harness.planCalls()[0].payload as unknown as LoanPlanRequest;
    expect(firstPayload).toEqual({
      principal: "600000",
      annual_interest_rate: "8.5",
      number_of_months: 180,
      current_monthly_instalment: "8000",
      strategy: { extra_monthly_payment: "5000", lump_sum_events: [] },
    });
    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);

    // Once revealed, adjusting the slider recalculates live without a compare click.
    fireEvent.click(screen.getByRole("tab", { name: /add extra payments/i }));
    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "2000" },
    });
    await waitFor(() => expect(harness.planCalls()).toHaveLength(2));

    const strategyPayload = harness.planCalls()[1].payload as unknown as LoanPlanRequest;
    expect(strategyPayload.strategy).toEqual({
      extra_monthly_payment: "2000",
      lump_sum_events: [],
    });
    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);
  });
});
