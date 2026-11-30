import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Calculator from "./Calculator";
import type { BankCatalogResponse, BankChargeProfile } from "../types/bankCatalog";
import type { ChargeEstimateResponse, PlanWithChargesResponse } from "../types/charges";
import type { LoanPlanResponse } from "../types/loan";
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
const HDFC_RULE_ID = "hdfc_floating_home_loans_two_percent_2026_01_01";
const BANK_NAME = "ICICI Bank";
const OTHER_BANK_NAME = "HDFC Bank";
const SANCTION_DATE = "2026-02-01";
const NEXT_SANCTION_DATE = "2026-03-01";
const STALE_MESSAGE = /Your lender details changed/i;
const DISABLED_STALE_MESSAGE = /Charges are no longer included/i;

type ProfileSelection = Pick<
  BankChargeProfile,
  | "bankId"
  | "bank"
  | "loanProduct"
  | "interestType"
  | "borrowerType"
  | "purpose"
  | "sanctionDate"
>;

const initialProfile: ProfileSelection = {
  bankId: "icici_bank",
  bank: BANK_NAME,
  loanProduct: "home_loan",
  interestType: "fixed",
  borrowerType: "individual",
  purpose: "non_business",
  sanctionDate: SANCTION_DATE,
};

const nextProfile: ProfileSelection = {
  bankId: "hdfc_bank",
  bank: OTHER_BANK_NAME,
  loanProduct: "home_improvement_loan",
  interestType: "floating",
  borrowerType: "non_individual",
  purpose: "business",
  sanctionDate: NEXT_SANCTION_DATE,
};

function rule(
  bank: string = BANK_NAME,
  recordId: string = RULE_ID,
): PresetPrepaymentRuleRecord {
  return {
    record_id: recordId,
    bank,
    product: "Published prepayment rule",
    interest_type: "fixed",
    applicability: {
      borrower_types: ["individual", "non_individual"],
      purposes: ["non_business", "business"],
      loan_products: ["home_loan", "home_improvement_loan"],
      interest_types: ["fixed", "floating"],
      sanction_date_from: "2026-01-01",
      sanction_date_to: null,
      notes: [],
    },
    provenance: {
      source_url: "https://example.com/published-charges",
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
        supported_loan_products: ["home_loan", "home_improvement_loan"],
        supported_interest_types: ["fixed", "floating"],
      },
      {
        bank_id: "hdfc_bank",
        display_name: OTHER_BANK_NAME,
        aliases: [OTHER_BANK_NAME],
        supported_loan_products: ["home_loan", "home_improvement_loan"],
        supported_interest_types: ["fixed", "floating"],
      },
    ],
  };
}

function bundle(): PresetBundleResponse {
  return {
    dataset_version: "v1",
    rates: { version: "v1", records: [] },
    prepayment_rules: {
      version: "v1",
      records: [rule(BANK_NAME, RULE_ID), rule(OTHER_BANK_NAME, HDFC_RULE_ID)],
    },
    regulatory: { version: "v1", records: [] },
  };
}

function matchFor(payload?: Record<string, unknown>): PresetMatchResponse {
  const bank = typeof payload?.bank === "string" ? payload.bank : BANK_NAME;
  const selectedRule = bank === OTHER_BANK_NAME
    ? rule(OTHER_BANK_NAME, HDFC_RULE_ID)
    : rule(BANK_NAME, RULE_ID);
  const sanctionDate =
    typeof payload?.sanction_date === "string" ? payload.sanction_date : SANCTION_DATE;

  return {
    dataset_version: "v1",
    filters: {
      borrower_type: (payload?.borrower_type as PresetMatchResponse["filters"]["borrower_type"]) ??
        "individual",
      purpose: (payload?.purpose as PresetMatchResponse["filters"]["purpose"]) ?? "non_business",
      loan_product: (payload?.loan_product as PresetMatchResponse["filters"]["loan_product"]) ??
        "home_loan",
      interest_type: (payload?.interest_type as PresetMatchResponse["filters"]["interest_type"]) ??
        "fixed",
      bank,
      sanction_date: sanctionDate,
    },
    match_scope: "applicability_only",
    rates: [],
    prepayment_rules: [selectedRule],
    conditional: [],
    regulatory: [],
    excluded: [],
  };
}

function plan(): LoanPlanResponse {
  const data = {
    monthly_payment: "8000",
    total_payment: "712000",
    total_interest: "180000",
    number_of_months: 75,
    schedule: [],
  };
  return {
    baseline: data,
    strategy: data,
    comparison: {
      interest_saved: "43210.00",
      months_saved: 0,
      payment_difference: "0.00",
    },
    standard_monthly_instalment: "6607.54",
  };
}

function charge(
  prepaymentCharge = "200.00",
  ruleId: string = RULE_ID,
): PlanWithChargesResponse {
  const estimate: ChargeEstimateResponse = {
    status: "available",
    charge_basis: "percent_of_prepaid_amount",
    charge_status: "calculated",
    charge_calculation_scope: "schedule_month_aggregate",
    gross_interest_saved: "1500.00",
    prepayment_charge: prepaymentCharge,
    tax_status: "not_documented",
    net_savings_before_tax: "1300.00",
    applied_prepayment_total: "1000.00",
    reason_codes: [],
  };
  return {
    status: "available",
    dataset_version: "v1",
    selected_rule_record_id: ruleId,
    applicability: {
      confirmed: true,
      matched_rule_ids: [ruleId],
      reason_codes: [],
    },
    loan_plan: plan(),
    charge_estimate: estimate,
    reason_codes: [],
  };
}

const okJson = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

type FetchCall = {
  url: string;
  payload?: Record<string, unknown>;
  signal?: AbortSignal | null;
};

type Responder = (
  payload: Record<string, unknown> | undefined,
  call: number,
) => Response | Promise<Response>;

type FetchOptions = {
  matchResponder?: Responder;
  chargeResponder?: Responder;
};

function installFetch(options: FetchOptions = {}) {
  const calls: FetchCall[] = [];
  let matchCall = 0;
  let chargeCall = 0;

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
        matchCall += 1;
        return options.matchResponder
          ? options.matchResponder(payload, matchCall)
          : okJson(matchFor(payload));
      }
      if (url.endsWith("/api/v1/loan/plan-with-charges")) {
        chargeCall += 1;
        return options.chargeResponder
          ? options.chargeResponder(payload, chargeCall)
          : okJson(
              charge(
                "200.00",
                payload?.bank === OTHER_BANK_NAME ? HDFC_RULE_ID : RULE_ID,
              ),
            );
      }
      if (url.endsWith("/api/v1/loan/plan")) return okJson(plan());
      throw new Error(`Unexpected fetch: ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  return {
    calls,
    matchCalls: () => calls.filter((call) => call.url.endsWith("/api/v1/presets/match")),
    chargeCalls: () => calls.filter((call) => call.url.endsWith("/api/v1/loan/plan-with-charges")),
    planCalls: () => calls.filter((call) => call.url.endsWith("/api/v1/loan/plan")),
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

async function selectProfile(profile: ProfileSelection) {
  fireEvent.change(screen.getByLabelText("Bank"), { target: { value: profile.bankId } });
  await screen.findByLabelText("Loan product");
  fireEvent.change(screen.getByLabelText("Loan product"), {
    target: { value: profile.loanProduct },
  });
  await screen.findByLabelText("Interest type");
  fireEvent.change(screen.getByLabelText("Interest type"), {
    target: { value: profile.interestType },
  });
  await screen.findByLabelText("Borrower type");
  fireEvent.change(screen.getByLabelText("Borrower type"), {
    target: { value: profile.borrowerType },
  });
  await screen.findByLabelText("Loan purpose");
  fireEvent.change(screen.getByLabelText("Loan purpose"), {
    target: { value: profile.purpose },
  });
  await screen.findByLabelText("Loan sanction date");
  fireEvent.change(screen.getByLabelText("Loan sanction date"), {
    target: { value: profile.sanctionDate },
  });
}

async function enableCharges(profile: ProfileSelection = initialProfile) {
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
  );
  await screen.findByLabelText("Bank");
  await selectProfile(profile);
}

const notice = () => document.getElementById("bank-charge-notice");

async function waitForCurrentChargeResult() {
  await waitFor(() =>
    expect(notice()).toHaveTextContent("Estimated prepayment charge included."),
  );
}

function expectStaleChargeResult(message: RegExp = STALE_MESSAGE) {
  expect(notice()).toHaveTextContent(/Charge estimate out of date/i);
  expect(notice()).toHaveTextContent(message);
  expect(notice()).not.toHaveTextContent("Estimated prepayment charge included.");
  expect(notice()).toHaveTextContent("₹200");
  expect(notice()).toHaveTextContent("₹1,300");
}

async function calculateWithCharges(options: FetchOptions = {}) {
  const harness = installFetch(options);
  render(<Calculator />);
  await enableCharges();
  fillLoanDetails();
  clickCalculate();
  await waitForCurrentChargeResult();
  return harness;
}

const changeField: Record<string, () => void> = {
  bank: () =>
    fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "hdfc_bank" } }),
  loanProduct: () =>
    fireEvent.change(screen.getByLabelText("Loan product"), {
      target: { value: "home_improvement_loan" },
    }),
  interestType: () =>
    fireEvent.change(screen.getByLabelText("Interest type"), { target: { value: "floating" } }),
  borrowerType: () =>
    fireEvent.change(screen.getByLabelText("Borrower type"), {
      target: { value: "non_individual" },
    }),
  loanPurpose: () =>
    fireEvent.change(screen.getByLabelText("Loan purpose"), { target: { value: "business" } }),
  sanctionDate: () =>
    fireEvent.change(screen.getByLabelText("Loan sanction date"), {
      target: { value: NEXT_SANCTION_DATE },
    }),
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bank profile result staleness", () => {
  it.each([
    ["bank", changeField.bank],
    ["loan product", changeField.loanProduct],
    ["interest type", changeField.interestType],
    ["borrower type", changeField.borrowerType],
    ["loan purpose", changeField.loanPurpose],
    ["sanction date", changeField.sanctionDate],
  ])("marks the charge estimate stale after changing %s", async (_label, change) => {
    const harness = await calculateWithCharges();

    change();

    expectStaleChargeResult();
    expect(harness.matchCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(0);
    expect(screen.getAllByText("₹1,80,000").length).toBeGreaterThan(0);
  });

  it("preserves an active strategy and F2a formatting when bank details change", async () => {
    const harness = await calculateWithCharges();

    // The first calculation reveals the default strategy; adjusting the slider
    // now recalculates the comparison live, without a "Compare this plan" click.
    fireEvent.change(screen.getByLabelText("Extra monthly payment"), {
      target: { value: "2000" },
    });
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(2));

    expect(document.getElementById("hero-savings")).toHaveTextContent("₹43,210");
    changeField.bank();

    expectStaleChargeResult();
    expect(screen.getByRole("tab", { name: /add extra payments/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Extra monthly payment")).toHaveAttribute(
      "aria-valuetext",
      "2000",
    );
    expect(document.getElementById("hero-savings")).toHaveTextContent("₹43,210");
    expect(harness.chargeCalls()).toHaveLength(2);
  });

  it("resolves the new profile on recalculation and replaces the stale result", async () => {
    const harness = await calculateWithCharges({
      chargeResponder: (_payload, call) =>
        okJson(
          charge(
            call === 1 ? "200.00" : "300.00",
            call === 1 ? RULE_ID : HDFC_RULE_ID,
          ),
        ),
    });

    changeField.bank();
    expectStaleChargeResult();

    // Changing the bank clears dependent fields; complete the new profile so
    // the next calculation can resolve a charge rule for it.
    await selectProfile(nextProfile);
    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(2));
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(2));
    await waitForCurrentChargeResult();

    expect(harness.matchCalls()[1].payload?.bank).toBe(OTHER_BANK_NAME);
    expect(notice()).toHaveTextContent(OTHER_BANK_NAME);
    expect(notice()).toHaveTextContent("₹300");
    expect(notice()).not.toHaveTextContent("Charge estimate out of date");
  });

  it("marks the previous estimate stale when bank charges are disabled", async () => {
    const harness = await calculateWithCharges();

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );

    expectStaleChargeResult(DISABLED_STALE_MESSAGE);
    expect(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    ).not.toBeChecked();
    expect(harness.matchCalls()).toHaveLength(1);
    expect(harness.chargeCalls()).toHaveLength(1);
    expect(harness.planCalls()).toHaveLength(0);
  });

  it("re-enables charges with a different profile and recalculates it", async () => {
    const harness = await calculateWithCharges({
      chargeResponder: (_payload, call) =>
        okJson(
          charge(
            call === 1 ? "200.00" : "300.00",
            call === 1 ? RULE_ID : HDFC_RULE_ID,
          ),
        ),
    });

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    expectStaleChargeResult(DISABLED_STALE_MESSAGE);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include an estimated prepayment charge/i }),
    );
    await screen.findByLabelText("Bank");
    await selectProfile(nextProfile);
    expectStaleChargeResult();
    expect(harness.chargeCalls()).toHaveLength(1);

    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(2));
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(2));
    await waitForCurrentChargeResult();

    const payload = harness.chargeCalls()[1].payload!;
    expect(payload.bank).toBe(OTHER_BANK_NAME);
    expect(payload.loan_product).toBe("home_improvement_loan");
    expect(payload.interest_type).toBe("floating");
    expect(payload.borrower_type).toBe("non_individual");
    expect(payload.purpose).toBe("business");
    expect(payload.sanction_date).toBe(NEXT_SANCTION_DATE);
    expect(notice()).toHaveTextContent("₹300");
  });

  it("keeps the stale notice visible during an in-flight recalculation", async () => {
    let resolveSecondMatch!: (response: Response) => void;
    let secondPayload: Record<string, unknown> | undefined;
    const harness = installFetch({
      matchResponder: (payload, call) => {
        if (call === 1) return okJson(matchFor(payload));
        secondPayload = payload;
        return new Promise<Response>((resolve) => {
          resolveSecondMatch = resolve;
        });
      },
    });
    render(<Calculator />);
    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForCurrentChargeResult();

    changeField.sanctionDate();
    expectStaleChargeResult();

    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(2));
    expectStaleChargeResult();
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(1));

    await act(async () => {
      resolveSecondMatch(okJson(matchFor(secondPayload)));
    });
    await waitForCurrentChargeResult();
    expect(notice()).not.toHaveTextContent("Charge estimate out of date");
  });

  it("ignores a stale generation response after a profile change during in-flight work", async () => {
    let resolveSecondMatch!: (response: Response) => void;
    let firstPayload: Record<string, unknown> | undefined;
    const harness = installFetch({
      matchResponder: (payload, call) => {
        if (call === 1) {
          firstPayload = payload;
          return okJson(matchFor(payload));
        }
        if (call === 2) {
          return new Promise<Response>((resolve) => {
            resolveSecondMatch = resolve;
          });
        }
        return okJson(matchFor(payload));
      },
    });
    render(<Calculator />);
    await enableCharges();
    fillLoanDetails();
    clickCalculate();
    await waitForCurrentChargeResult();

    clickCalculate();
    await waitFor(() => expect(harness.matchCalls()).toHaveLength(2));
    const inFlightSignal = harness.matchCalls()[1].signal;
    expect(inFlightSignal?.aborted).toBe(false);

    changeField.sanctionDate();
    expectStaleChargeResult();
    expect(inFlightSignal?.aborted).toBe(true);

    await act(async () => {
      resolveSecondMatch(okJson(matchFor(firstPayload)));
    });
    await waitFor(() => expect(harness.chargeCalls()).toHaveLength(1));
    expectStaleChargeResult();
    expect(harness.planCalls()).toHaveLength(0);
  });

  it("restores the current label when the original profile is selected again", async () => {
    const harness = await calculateWithCharges();

    changeField.sanctionDate();
    expectStaleChargeResult();

    fireEvent.change(screen.getByLabelText("Loan sanction date"), {
      target: { value: SANCTION_DATE },
    });
    await waitFor(() => expect(notice()).toHaveTextContent("Estimated prepayment charge included."));
    expect(notice()).not.toHaveTextContent("Charge estimate out of date");
    expect(harness.chargeCalls()).toHaveLength(1);
  });

  it("does not create a charge notice for ordinary V1 results", async () => {
    const harness = installFetch();
    render(<Calculator />);

    fillLoanDetails();
    clickCalculate();
    await screen.findByText("Your Current Plan");

    expect(notice()).toBeNull();
    expect(harness.matchCalls()).toHaveLength(0);
    expect(harness.chargeCalls()).toHaveLength(0);
    expect(harness.planCalls()).toHaveLength(1);
  });
});
