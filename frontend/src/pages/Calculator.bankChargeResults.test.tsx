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

const RULE_ID = "icici_fixed_home_loans_two_percent_2026_01_01";
const OTHER_RULE_ID = "icici_floating_home_loans_nil_2026_01_01";
const BANK_NAME = "ICICI Bank";
const SANCTION_DATE = "2026-02-01";
const SOURCE_URL = "https://www.icicibank.com/charges";

function makeSchedule(): ScheduleRow[] {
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

function plan(interest = "180000", saved = "43210.00"): LoanPlanResponse {
  const data = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: interest,
    number_of_months: 75,
    schedule: makeSchedule(),
  };
  return {
    baseline: data,
    strategy: data,
    comparison: { interest_saved: saved, months_saved: 0, payment_difference: "0.00" },
    standard_monthly_instalment: "6607.54",
  };
}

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
      source_url: SOURCE_URL,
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
        supported_loan_products: ["home_loan"],
        supported_interest_types: ["fixed"],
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
    loan_plan: plan(),
    charge_estimate: estimate(estimateOverrides),
    reason_codes: [],
    ...overrides,
  };
}

const okJson = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

type FetchOptions = {
  bundle?: PresetBundleResponse;
  match?: PresetMatchResponse;
  charge?: PlanWithChargesResponse;
};

function installFetch(options: FetchOptions = {}) {
  const calls: { url: string; payload?: Record<string, unknown> }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, payload });
    if (url.endsWith("/api/v1/presets/banks")) return okJson(catalog());
    if (url.endsWith("/api/v1/presets")) return okJson(options.bundle ?? bundle());
    if (url.endsWith("/api/v1/presets/match")) return okJson(options.match ?? match());
    if (url.endsWith("/api/v1/loan/plan-with-charges")) return okJson(options.charge ?? charge());
    if (url.endsWith("/api/v1/loan/plan")) return okJson(plan("200000", "0.00"));
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    chargeCalls: () => calls.filter((call) => call.url.endsWith("/loan/plan-with-charges")),
    planCalls: () => calls.filter((call) => call.url.endsWith("/loan/plan")),
  };
}

const fillLoanDetails = () => {
  fireEvent.change(screen.getByLabelText("Outstanding loan balance"), {
    target: { value: "600000" },
  });
  fireEvent.change(screen.getByLabelText("Annual interest rate"), { target: { value: "8.5" } });
  fireEvent.change(screen.getByLabelText("Tenure"), { target: { value: "180" } });
  fireEvent.change(screen.getByLabelText("Current required monthly instalment"), {
    target: { value: "8000" },
  });
};

async function enableCharges(withDate = true) {
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
  );
  await screen.findByLabelText("Bank");
  fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "icici_bank" } });
  fireEvent.change(screen.getByLabelText("Loan product"), { target: { value: "home_loan" } });
  fireEvent.change(screen.getByLabelText("Interest type"), { target: { value: "fixed" } });
  fireEvent.change(screen.getByLabelText("Borrower type"), { target: { value: "individual" } });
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

async function calculate() {
  fillLoanDetails();
  fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
  await waitFor(() => expect(notice()).not.toBeNull());
}

// The first Calculate already reveals the default strategy. Changing the extra
// slider afterwards recalculates the comparison live.
async function recalculateWithExtra(harness: ReturnType<typeof installFetch>) {
  fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
    target: { value: "2000" },
  });
  await waitFor(() => expect(harness.chargeCalls()).toHaveLength(2));
  await waitFor(() =>
    expect(document.getElementById("hero-savings")).toHaveTextContent("₹43,210"),
  );
}

const notice = () => document.getElementById("bank-charge-notice");
const details = () => document.getElementById("bank-charge-support") as HTMLDetailsElement | null;

function openDetails() {
  const support = details();
  expect(support).not.toBeNull();
  fireEvent.click(support!.querySelector("summary")!);
  expect(support).toHaveAttribute("open");
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("integrated bank charge results", () => {
  it("displays the estimated prepayment charge from the validated response", async () => {
    installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculate();

    expect(notice()).toHaveTextContent("Estimated prepayment charge");
    expect(notice()).toHaveTextContent("₹200");
    expect(notice()).toHaveTextContent("Estimated prepayment charge included.");
  });

  it("displays net savings after charges before tax", async () => {
    installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculate();

    expect(notice()).toHaveTextContent(
      "Estimated savings after prepayment charge (before tax)",
    );
    expect(notice()).toHaveTextContent("₹1,300");
    expect(notice()).toHaveTextContent("before tax");
  });

  it("preserves negative net savings", async () => {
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
    await calculate();

    expect(notice()).toHaveTextContent("Net cost after estimated charge (before tax)");
    expect(notice()).toHaveTextContent("-₹500");
    expect(notice()).toHaveTextContent("This is an estimated extra cost, not a saving.");
    expect(notice()).not.toHaveTextContent("Estimated savings after prepayment charge");
  });

  it("displays a zero-charge rule without substituting unavailable values", async () => {
    installFetch({
      charge: charge(
        {},
        {
          charge_basis: "none",
          charge_status: "known_zero",
          charge_calculation_scope: null,
          gross_interest_saved: "1500.00",
          prepayment_charge: "0.00",
          net_savings_before_tax: "1500.00",
          applied_prepayment_total: "0.00",
        },
      ),
    });
    render(<Calculator />);

    await enableCharges();
    await calculate();
    openDetails();

    expect(notice()).toHaveTextContent("₹0");
    expect(notice()).toHaveTextContent("₹1,500");
    expect(notice()).not.toHaveTextContent("Not available");
    expect(notice()).toHaveTextContent("Source shows no charge");
  });

  it("keeps normal interest-savings results unchanged", async () => {
    const harness = installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculate();
    await recalculateWithExtra(harness);

    expect(document.getElementById("hero-savings")).toHaveTextContent("₹43,210");
    expect(document.getElementById("diff-interest")).toHaveTextContent("₹43,210");
    expect(screen.getAllByText("Interest paid").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹1,80,000").length).toBeGreaterThan(0);
    expect(notice()).toHaveTextContent("before charges");
  });

  it("does not imply zero charges when the estimator is unavailable", async () => {
    const harness = installFetch({
      charge: charge({
        status: "unavailable",
        charge_estimate: unavailableEstimate(),
        reason_codes: ["unsupported_charge_basis"],
      }),
    });
    render(<Calculator />);

    await enableCharges();
    await calculate();

    expect(notice()).toHaveTextContent("We couldn't include a charge estimate");
    expect(notice()).toHaveTextContent("We couldn't estimate a charge");
    expect(notice()).not.toHaveTextContent(/₹0\b/);
    expect(notice()).not.toHaveTextContent("Estimated prepayment charge");
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹1,80,000"),
    ).toBeInTheDocument();
    expect(harness.planCalls()).toHaveLength(0);
  });

  it("explains that a sanction date is needed in the optional profile", async () => {
    const dateFreeRule = rule({
      applicability: {
        borrower_types: ["individual"],
        purposes: ["non_business"],
        loan_products: ["home_loan"],
        interest_types: ["fixed"],
        sanction_date_from: null,
        sanction_date_to: null,
        notes: [],
      },
    });
    installFetch({
      bundle: bundle([dateFreeRule]),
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
    await calculate();

    expect(notice()).toHaveTextContent(
      "Enter your loan's sanction date to check whether a published charge applies.",
    );
    expect(await screen.findByLabelText("Loan sanction date")).toBeInTheDocument();
  });

  it("shows a concise explanation for other fallbacks without raw codes", async () => {
    installFetch({
      match: match({
        prepayment_rules: [rule(), rule({ record_id: OTHER_RULE_ID })],
      }),
    });
    render(<Calculator />);

    await enableCharges();
    await calculate();

    expect(notice()).toHaveTextContent("More than one charge could apply");
    expect(notice()).not.toHaveTextContent("ambiguous_rule_resolution");
    expect(screen.getByText("Your Current Plan")).toBeInTheDocument();
    expect(
      within(document.getElementById("current-plan-card")!).getByText("₹2,00,000"),
    ).toBeInTheDocument();
  });

  it("keeps supporting details collapsed by default with an accessible control", async () => {
    installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculate();

    const support = details();
    expect(support).not.toBeNull();
    expect(support).not.toHaveAttribute("open");
    const summary = support!.querySelector("summary");
    expect(summary).not.toBeNull();
    expect(summary!.className).toContain("focus-visible:outline");
    fireEvent.click(summary!);
    expect(support).toHaveAttribute("open");
    expect(support).toHaveTextContent("Supporting details");
  });

  it("shows provenance and tax details only when present and valid", async () => {
    installFetch();
    const { unmount } = render(<Calculator />);

    await enableCharges();
    await calculate();
    openDetails();

    expect(notice()).toHaveTextContent("Tax treatment");
    expect(notice()).toHaveTextContent("Not documented");
    expect(notice()).toHaveTextContent("Where this information comes from");
    expect(notice()).toHaveTextContent("Verified source");
    expect(notice()).toHaveTextContent("2026-01-01");
    expect(notice()).toHaveTextContent("Matched your details");
    expect(notice()).toHaveTextContent("One-time payments in each month");
    expect(notice()).toHaveTextContent("₹1,000");
    expect(screen.getByRole("link", { name: "Published charges" })).toHaveAttribute(
      "href",
      SOURCE_URL,
    );
    expect(notice()).not.toHaveTextContent(RULE_ID);
    expect(notice()).not.toHaveTextContent("v1");

    unmount();

    installFetch({
      charge: charge(
        {},
        {
          tax_status: null,
        },
      ),
      match: match({
        prepayment_rules: [
          rule({
            provenance: {
              source_url: "javascript:alert(1)",
              supporting_source_urls: [],
              document_title: "",
              retrieved_on: "",
              verified_on: "",
              effective_date: null,
              verification_status: "verified",
            },
          }),
        ],
      }),
    });
    render(<Calculator />);

    await enableCharges();
    await calculate();
    openDetails();

    expect(notice()).not.toHaveTextContent("Tax treatment");
    expect(notice()).not.toHaveTextContent("Where this information comes from");
    expect(notice()).not.toHaveTextContent("javascript:");
  });

  it("uses a compact, non-scrolling mobile layout", async () => {
    installFetch();
    render(<Calculator />);

    await enableCharges();
    await calculate();

    const grid = notice()!.querySelector("dl.grid");
    expect(grid).not.toBeNull();
    expect(grid!.className).toContain("grid-cols-1");
    expect(grid!.className).toContain("sm:grid-cols-2");
    expect(notice()!.querySelector(".overflow-x-auto")).toBeNull();
    expect(notice()).toHaveTextContent("₹1,300");
  });
});
