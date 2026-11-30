import type { LoanPlanRequest, LoanPlanResponse } from "./loan";
import type {
  PresetChargeValue,
  PresetMatchFilters,
  PresetMatchReasonCode,
  PresetMatchRequest,
} from "./presets";

export type ChargeBasis = PresetChargeValue["basis"];
export const CHARGE_BASES: readonly ChargeBasis[] = [
  "none",
  "percent_of_prepaid_amount",
  "percent_of_outstanding_amount",
  "flat_amount",
  "bank_policy",
  "unknown",
];

// Mirrors the charge estimator's supported bases. Other published bases remain
// visible as research, but cannot be selected for a charge estimate.
export const SUPPORTED_CHARGE_BASES = ["none", "percent_of_prepaid_amount"] as const;
export type SupportedChargeBasis = (typeof SUPPORTED_CHARGE_BASES)[number];

export const CHARGE_ESTIMATE_STATUSES = ["available", "unavailable"] as const;
export type ChargeEstimateStatus = (typeof CHARGE_ESTIMATE_STATUSES)[number];
export type ChargeStatus = ChargeEstimateStatus;

export const CHARGE_RESULT_STATUSES = ["known_zero", "calculated"] as const;
export type ChargeResultStatus = (typeof CHARGE_RESULT_STATUSES)[number];

export const CHARGE_TAX_STATUSES = ["not_documented", "not_applicable"] as const;
export type ChargeTaxStatus = (typeof CHARGE_TAX_STATUSES)[number];

export const CHARGE_CALCULATION_SCOPES = ["schedule_month_aggregate"] as const;
export type ChargeCalculationScope = (typeof CHARGE_CALCULATION_SCOPES)[number];

// Known codes stay discoverable, but the backend may add stable codes without
// requiring a frontend release, so any other string is accepted as well.
export type ChargeReasonCode =
  | PresetMatchReasonCode
  | (string & Record<never, never>);

export interface PlanWithChargesRequest
  extends LoanPlanRequest,
    Omit<PresetMatchRequest, "bank"> {
  bank: string;
  rule_record_id: string;
  dataset_version: string;
}

export interface ApplicabilityConfirmationResponse {
  confirmed: boolean;
  matched_rule_ids: string[];
  reason_codes: ChargeReasonCode[];
}

export interface ChargeEstimateResponse {
  status: ChargeEstimateStatus;
  charge_basis: ChargeBasis | null;
  charge_status: ChargeResultStatus | null;
  charge_calculation_scope: ChargeCalculationScope | null;
  gross_interest_saved: string | null;
  prepayment_charge: string | null;
  tax_status: ChargeTaxStatus | null;
  net_savings_before_tax: string | null;
  applied_prepayment_total: string | null;
  reason_codes: ChargeReasonCode[];
}

export interface PlanWithChargesResponse {
  status: ChargeEstimateStatus;
  dataset_version: string;
  selected_rule_record_id: string;
  applicability: ApplicabilityConfirmationResponse;
  loan_plan: LoanPlanResponse | null;
  charge_estimate: ChargeEstimateResponse;
  reason_codes: ChargeReasonCode[];
}

// Internal matched-rule payload for the integrated charge-aware request. The
// profile is copied from the response's normalized filters so an old rule can
// never be paired with a new profile.
export interface SelectedPrepaymentRule {
  record_id: string;
  dataset_version: string;
  bank: string;
  profile: PresetMatchFilters;
}
