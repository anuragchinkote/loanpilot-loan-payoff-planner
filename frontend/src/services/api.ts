import { API_BASE_URL } from "../config";
import type {
  EmiPayload,
  EmiResponse,
  LoanPlanRequest,
  LoanPlanResponse,
} from "../types/loan";
import {
  PRESET_INTEREST_TYPES,
  PRESET_LOAN_PRODUCTS,
} from "../types/presets";
import type {
  PresetBundleResponse,
  PresetMatchRequest,
  PresetMatchResponse,
} from "../types/presets";
import type { BankCatalogEntry, BankCatalogResponse } from "../types/bankCatalog";
import {
  CHARGE_BASES,
  CHARGE_CALCULATION_SCOPES,
  CHARGE_ESTIMATE_STATUSES,
  CHARGE_RESULT_STATUSES,
  CHARGE_TAX_STATUSES,
} from "../types/charges";
import type {
  ApplicabilityConfirmationResponse,
  ChargeEstimateResponse,
  PlanWithChargesRequest,
  PlanWithChargesResponse,
} from "../types/charges";

export type ApiErrorKind = "validation" | "server" | "network";
export type ApiErrorInfo = { kind: ApiErrorKind; message: string; status?: number };

const moneyIdempotent = (value: unknown): string => String(value);

export class ApiError extends Error {
  kind: ApiErrorKind;
  status?: number;

  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
  }
}

function extractDetail(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const msg = (item as { msg?: unknown }).msg;
          if (typeof msg === "string") return msg;
        }
        return "";
      })
      .filter(Boolean)
      .join("; ");
  }
  return "";
}

function friendlyValidationMessage(raw: string): string {
  if (raw.includes("extra_forbidden") || raw.toLowerCase().includes("extra inputs are not permitted")) {
    return "The server rejected an unknown field in the request. Please refresh and try again.";
  }
  if (raw.length === 0) {
    return "Please check the values you entered and try again.";
  }
  return raw.replace(/\s+/g, " ").trim();
}

function isLoanPlanResponse(value: unknown): value is LoanPlanResponse {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<LoanPlanResponse>;
  if (!data.baseline || !data.strategy || !data.comparison) return false;
  return (
    Array.isArray(data.baseline.schedule) && Array.isArray(data.strategy.schedule)
  );
}

export async function fetchLoanPlan(
  payload: LoanPlanRequest,
  signal?: AbortSignal,
): Promise<LoanPlanResponse> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/loan/plan`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      "network",
      "We couldn't reach LoanPilot. Check your connection and try again.",
    );
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.ok) {
    if (!isLoanPlanResponse(body)) {
      throw new ApiError("server", "The server returned an unexpected response.");
    }
    return body;
  }

  const raw = extractDetail(body);
  if (res.status === 422) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  if (res.status === 400) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  throw new ApiError("server", "The server hit an error. Please try again shortly.", res.status);
}

export { moneyIdempotent };

// ---------------------------------------------------------------------------
// Standalone EMI guidance
// ---------------------------------------------------------------------------

export async function fetchEmi(payload: EmiPayload, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/loan/emi`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      "network",
      "We couldn't reach LoanPilot. Check your connection and try again.",
    );
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.ok) {
    const emi = (body as EmiResponse | null)?.emi;
    if (typeof emi === "string" && emi.length > 0) return emi;
    throw new ApiError("server", "The server returned an unexpected response.");
  }

  const raw = extractDetail(body);
  if (res.status === 422 || res.status === 400) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  throw new ApiError("server", "The server hit an error. Please try again shortly.", res.status);
}

// ---------------------------------------------------------------------------
// Optional bank applicability matching
// ---------------------------------------------------------------------------

function isPresetMatchResponse(value: unknown): value is PresetMatchResponse {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<PresetMatchResponse>;
  return (
    typeof data.dataset_version === "string" &&
    data.match_scope === "applicability_only" &&
    Boolean(data.filters) &&
    Array.isArray(data.rates) &&
    Array.isArray(data.prepayment_rules) &&
    Array.isArray(data.conditional) &&
    Array.isArray(data.regulatory) &&
    Array.isArray(data.excluded)
  );
}

export async function fetchPresetMatch(
  payload: PresetMatchRequest,
  signal?: AbortSignal,
): Promise<PresetMatchResponse> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/presets/match`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      "network",
      "Could not reach the LoanPilot server while checking bank applicability. Please try again.",
    );
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.ok) {
    if (!isPresetMatchResponse(body)) {
      throw new ApiError("server", "We couldn't check whether a charge applies. Please try again.");
    }
    return body;
  }

  const raw = extractDetail(body);
  if (res.status === 422 || res.status === 400) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  throw new ApiError(
    "server",
    "We couldn't check whether a charge applies. Please try again shortly.",
    res.status,
  );
}

// ---------------------------------------------------------------------------
// Server-owned bank catalog and read-only preset bundle
// ---------------------------------------------------------------------------

function isBankCatalogEntry(value: unknown): value is BankCatalogEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.bank_id === "string" &&
    /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(value.bank_id) &&
    typeof value.display_name === "string" &&
    value.display_name.trim().length > 0 &&
    isStringArray(value.aliases) &&
    value.aliases.length > 0 &&
    isStringArray(value.supported_loan_products) &&
    value.supported_loan_products.every((item) =>
      isOneOf(PRESET_LOAN_PRODUCTS, item),
    ) &&
    isStringArray(value.supported_interest_types) &&
    value.supported_interest_types.every((item) =>
      isOneOf(PRESET_INTEREST_TYPES, item),
    )
  );
}

function isBankCatalogResponse(value: unknown): value is BankCatalogResponse {
  if (!isRecord(value)) return false;
  return (
    typeof value.dataset_version === "string" &&
    /^v[0-9]+$/.test(value.dataset_version) &&
    Array.isArray(value.banks) &&
    value.banks.every(isBankCatalogEntry)
  );
}

export async function fetchBankCatalog(signal?: AbortSignal): Promise<BankCatalogResponse> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/presets/banks`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      "network",
      "Could not reach the LoanPilot server while loading bank options. Please try again.",
    );
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.ok) {
    if (!isBankCatalogResponse(body)) {
      throw new ApiError("server", "We couldn't load the lender list. Please try again.");
    }
    return body;
  }

  const raw = extractDetail(body);
  if (res.status === 422 || res.status === 400) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  throw new ApiError(
    "server",
    "The lender list is temporarily unavailable. Please try again shortly.",
    res.status,
  );
}

function isPresetBundleResponse(value: unknown): value is PresetBundleResponse {
  if (!isRecord(value)) return false;
  const hasDataset = (key: string): boolean => {
    const dataset = value[key];
    return (
      isRecord(dataset) &&
      typeof dataset.version === "string" &&
      Array.isArray(dataset.records)
    );
  };
  return (
    typeof value.dataset_version === "string" &&
    /^v[0-9]+$/.test(value.dataset_version) &&
    hasDataset("rates") &&
    hasDataset("prepayment_rules") &&
    hasDataset("regulatory")
  );
}

export async function fetchPresetBundle(signal?: AbortSignal): Promise<PresetBundleResponse> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/presets`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      "network",
      "Could not reach the LoanPilot server while loading rule details. Please try again.",
    );
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.ok) {
    if (!isPresetBundleResponse(body)) {
      throw new ApiError("server", "We couldn't load the published charge information. Please try again.");
    }
    return body;
  }

  const raw = extractDetail(body);
  if (res.status === 422 || res.status === 400) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  throw new ApiError(
    "server",
    "Published charge information is temporarily unavailable. Please try again shortly.",
    res.status,
  );
}

// ---------------------------------------------------------------------------
// Optional charge-aware loan plan
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function isApplicabilityConfirmationResponse(
  value: unknown,
): value is ApplicabilityConfirmationResponse {
  if (!isRecord(value)) return false;
  return (
    typeof value.confirmed === "boolean" &&
    isStringArray(value.matched_rule_ids) &&
    isStringArray(value.reason_codes)
  );
}

function isChargeEstimateResponse(value: unknown): value is ChargeEstimateResponse {
  if (!isRecord(value)) return false;
  return (
    isOneOf(CHARGE_ESTIMATE_STATUSES, value.status) &&
    (value.charge_basis === null || isOneOf(CHARGE_BASES, value.charge_basis)) &&
    (value.charge_status === null || isOneOf(CHARGE_RESULT_STATUSES, value.charge_status)) &&
    (value.charge_calculation_scope === null ||
      isOneOf(CHARGE_CALCULATION_SCOPES, value.charge_calculation_scope)) &&
    isNullableString(value.gross_interest_saved) &&
    isNullableString(value.prepayment_charge) &&
    (value.tax_status === null || isOneOf(CHARGE_TAX_STATUSES, value.tax_status)) &&
    isNullableString(value.net_savings_before_tax) &&
    isNullableString(value.applied_prepayment_total) &&
    isStringArray(value.reason_codes)
  );
}

function isPlanWithChargesResponse(value: unknown): value is PlanWithChargesResponse {
  if (!isRecord(value)) return false;
  return (
    isOneOf(CHARGE_ESTIMATE_STATUSES, value.status) &&
    typeof value.dataset_version === "string" &&
    typeof value.selected_rule_record_id === "string" &&
    isApplicabilityConfirmationResponse(value.applicability) &&
    (value.loan_plan === null || isLoanPlanResponse(value.loan_plan)) &&
    isChargeEstimateResponse(value.charge_estimate) &&
    isStringArray(value.reason_codes)
  );
}

export async function fetchPlanWithCharges(
  payload: PlanWithChargesRequest,
  signal?: AbortSignal,
): Promise<PlanWithChargesResponse> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/v1/loan/plan-with-charges`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      "network",
      "Could not reach the LoanPilot server while estimating charges. Please try again.",
    );
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    body = null;
  }

  if (res.ok) {
    if (!isPlanWithChargesResponse(body)) {
      throw new ApiError("server", "We couldn't read the charge estimate. Please try again.");
    }
    return body;
  }

  const raw = extractDetail(body);
  if (res.status === 422 || res.status === 400) {
    throw new ApiError("validation", friendlyValidationMessage(raw), res.status);
  }
  throw new ApiError(
    "server",
    "Charge estimates are temporarily unavailable. Please try again shortly.",
    res.status,
  );
}