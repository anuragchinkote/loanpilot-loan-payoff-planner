import { afterEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL } from "../config";
import type {
  ChargeEstimateResponse,
  PlanWithChargesRequest,
  PlanWithChargesResponse,
} from "../types/charges";
import type { LoanPlanResponse, ScheduleRow } from "../types/loan";
import { ApiError, fetchPlanWithCharges } from "./api";

const ENDPOINT_URL = `${API_BASE_URL}/api/v1/loan/plan-with-charges`;

function makePayload(): PlanWithChargesRequest {
  return {
    principal: "800000",
    annual_interest_rate: "8.5",
    number_of_months: 240,
    current_monthly_instalment: "8000",
    strategy: {
      lump_sum_events: [{ month: 12, amount: "100000" }],
    },
    borrower_type: "individual",
    purpose: "non_business",
    loan_product: "home_loan",
    interest_type: "fixed",
    sanction_date: "2026-02-01",
    bank: "ICICI Bank",
    rule_record_id: "icici_home_fixed_prepayment_charge",
    dataset_version: "v1",
  };
}

function makeLoanPlan(): LoanPlanResponse {
  const schedule: ScheduleRow[] = [];
  return {
    baseline: {
      monthly_payment: "8000",
      total_payment: "1200000",
      total_interest: "400000",
      number_of_months: 240,
      schedule,
    },
    strategy: {
      monthly_payment: "8000",
      total_payment: "1050000",
      total_interest: "250000",
      number_of_months: 220,
      schedule,
    },
    comparison: {
      interest_saved: "150000.00",
      months_saved: 20,
      payment_difference: "0",
    },
  };
}

function makeChargeEstimate(
  overrides: Partial<ChargeEstimateResponse> = {},
): ChargeEstimateResponse {
  return {
    status: "available",
    charge_basis: "percent_of_prepaid_amount",
    charge_status: "calculated",
    charge_calculation_scope: "schedule_month_aggregate",
    gross_interest_saved: "150000.00",
    prepayment_charge: "2000.00",
    tax_status: "not_documented",
    net_savings_before_tax: "148000.00",
    applied_prepayment_total: "100000.00",
    reason_codes: [],
    ...overrides,
  };
}

function makeResponse(
  overrides: Partial<PlanWithChargesResponse> = {},
  chargeOverrides: Partial<ChargeEstimateResponse> = {},
): PlanWithChargesResponse {
  return {
    status: "available",
    dataset_version: "v1",
    selected_rule_record_id: "icici_home_fixed_prepayment_charge",
    applicability: {
      confirmed: true,
      matched_rule_ids: ["icici_home_fixed_prepayment_charge"],
      reason_codes: [],
    },
    loan_plan: makeLoanPlan(),
    charge_estimate: makeChargeEstimate(chargeOverrides),
    reason_codes: [],
    ...overrides,
  };
}

function makeRawBody(
  overrides: Record<string, unknown> = {},
  chargeOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const body = makeResponse() as unknown as Record<string, unknown>;
  body.charge_estimate = {
    ...(body.charge_estimate as Record<string, unknown>),
    ...chargeOverrides,
  };
  return { ...body, ...overrides };
}

function unavailableChargeEstimate(
  reasonCode: string,
): ChargeEstimateResponse {
  return makeChargeEstimate({
    status: "unavailable",
    charge_basis: null,
    charge_status: null,
    charge_calculation_scope: null,
    gross_interest_saved: null,
    prepayment_charge: null,
    tax_status: null,
    net_savings_before_tax: null,
    applied_prepayment_total: null,
    reason_codes: [reasonCode],
  });
}

type FetchOptions = {
  response?: unknown;
  body?: unknown;
  status?: number;
  error?: unknown;
};

function installFetch({
  response,
  body,
  status = 200,
  error,
}: FetchOptions = {}) {
  const responseBody = body ?? response;
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (init?.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (error) throw error;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => responseBody,
      } as Response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchPlanWithCharges", () => {
  it("posts the required profile, bank, rule ID, and dataset version", async () => {
    const response = makeResponse();
    const fetchMock = installFetch({ response });
    const payload = makePayload();

    const result = await fetchPlanWithCharges(payload);

    expect(result).toEqual(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(url)).toBe(ENDPOINT_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    const sent = JSON.parse(String(init.body));
    expect(sent).toMatchObject({
      bank: payload.bank,
      rule_record_id: payload.rule_record_id,
      dataset_version: payload.dataset_version,
      borrower_type: payload.borrower_type,
      purpose: payload.purpose,
      loan_product: payload.loan_product,
      interest_type: payload.interest_type,
      sanction_date: payload.sanction_date,
      principal: payload.principal,
      annual_interest_rate: payload.annual_interest_rate,
      number_of_months: payload.number_of_months,
    });
  });

  it("accepts a valid unavailable response with a null loan plan", async () => {
    const response = makeResponse({
      status: "unavailable",
      applicability: {
        confirmed: false,
        matched_rule_ids: [],
        reason_codes: ["bank_filter_mismatch"],
      },
      loan_plan: null,
      charge_estimate: unavailableChargeEstimate("invalid_rule_resolution"),
      reason_codes: ["bank_filter_mismatch", "invalid_rule_resolution"],
    });
    installFetch({ response });

    await expect(fetchPlanWithCharges(makePayload())).resolves.toEqual(response);
  });

  it("accepts an unavailable estimate while keeping a non-null loan plan", async () => {
    const response = makeResponse({
      status: "unavailable",
      charge_estimate: unavailableChargeEstimate("unsupported_charge_basis"),
      reason_codes: ["unsupported_charge_basis"],
    });
    installFetch({ response });

    const result = await fetchPlanWithCharges(makePayload());

    expect(result.status).toBe("unavailable");
    expect(result.applicability.confirmed).toBe(true);
    expect(result.loan_plan).not.toBeNull();
    expect(result.charge_estimate.status).toBe("unavailable");
    expect(result.charge_estimate.prepayment_charge).toBeNull();
  });

  it("accepts a percentage charge with schedule-month scope and undocumented tax", async () => {
    const response = makeResponse();
    installFetch({ response });

    const result = await fetchPlanWithCharges(makePayload());

    expect(result.charge_estimate).toMatchObject({
      status: "available",
      charge_basis: "percent_of_prepaid_amount",
      charge_status: "calculated",
      charge_calculation_scope: "schedule_month_aggregate",
      tax_status: "not_documented",
      prepayment_charge: "2000.00",
      net_savings_before_tax: "148000.00",
    });
  });

  it("accepts a verified zero charge with not-applicable tax status", async () => {
    const response = makeResponse(
      {},
      {
        charge_basis: "none",
        charge_status: "known_zero",
        charge_calculation_scope: null,
        prepayment_charge: "0.00",
        tax_status: "not_applicable",
        net_savings_before_tax: "150000.00",
      },
    );
    installFetch({ response });

    const result = await fetchPlanWithCharges(makePayload());

    expect(result.charge_estimate).toMatchObject({
      charge_basis: "none",
      charge_status: "known_zero",
      charge_calculation_scope: null,
      prepayment_charge: "0.00",
      tax_status: "not_applicable",
    });
  });

  it("accepts a negative net savings string", async () => {
    const response = makeResponse(
      {},
      {
        charge_basis: "flat_amount",
        charge_status: "calculated",
        charge_calculation_scope: null,
        tax_status: "not_documented",
        prepayment_charge: "200000.00",
        net_savings_before_tax: "-50000.00",
      },
    );
    installFetch({ response });

    await expect(fetchPlanWithCharges(makePayload())).resolves.toEqual(response);
  });

  it("rejects malformed responses", async () => {
    const missingApplicability = makeRawBody();
    delete missingApplicability.applicability;
    installFetch({ body: missingApplicability });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "server",
      message: "We couldn't read the charge estimate. Please try again.",
    });
  });

  it("rejects non-array reason codes", async () => {
    installFetch({ body: makeRawBody({ reason_codes: "not_an_array" }) });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "server",
    });
  });

  it("rejects an invalid money field type", async () => {
    installFetch({ body: makeRawBody({}, { prepayment_charge: 2000 }) });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "server",
    });
  });

  it("rejects an invalid tax status", async () => {
    installFetch({ body: makeRawBody({}, { tax_status: "unknown" }) });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "server",
    });
  });

  it("rejects an invalid calculation scope", async () => {
    installFetch({
      body: makeRawBody({}, { charge_calculation_scope: "per_payment" }),
    });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "server",
    });
  });

  it.each([400, 422])("classifies HTTP %i as a validation error", async (status) => {
    installFetch({
      status,
      body: { detail: "Invalid charge request" },
    });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "validation",
      status,
      message: "Invalid charge request",
    });
  });

  it.each([500, 503])("classifies HTTP %i as a server error", async (status) => {
    installFetch({ status, body: { detail: "Server error" } });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "server",
      status,
    });
  });

  it("classifies a network failure as a network error", async () => {
    installFetch({ error: new Error("offline") });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toMatchObject({
      kind: "network",
    });
  });

  it("preserves AbortError and forwards the signal", async () => {
    const fetchMock = installFetch({ response: makeResponse() });
    const controller = new AbortController();
    controller.abort();

    await expect(
      fetchPlanWithCharges(makePayload(), controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(controller.signal);
  });

  it("throws ApiError instances for service failures", async () => {
    installFetch({ status: 503, body: {} });

    await expect(fetchPlanWithCharges(makePayload())).rejects.toBeInstanceOf(
      ApiError,
    );
  });
});
