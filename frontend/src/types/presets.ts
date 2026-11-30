export const PRESET_BORROWER_TYPES = [
  "individual",
  "individual_with_coobligant",
  "micro_small_enterprise",
  "non_individual",
] as const;
export type PresetBorrowerType = (typeof PRESET_BORROWER_TYPES)[number];

export const PRESET_LOAN_PURPOSES = ["non_business", "business"] as const;
export type PresetLoanPurpose = (typeof PRESET_LOAN_PURPOSES)[number];

export const PRESET_LOAN_PRODUCTS = [
  "home_loan",
  "home_improvement_loan",
  "land_loan",
  "money_saver_loan",
  "individual_non_business_loans",
  "business_loans",
] as const;
export type PresetLoanProduct = (typeof PRESET_LOAN_PRODUCTS)[number];

export const PRESET_INTEREST_TYPES = ["fixed", "floating"] as const;
export type PresetInterestType = (typeof PRESET_INTEREST_TYPES)[number];

export type PresetVerificationStatus =
  | "verified"
  | "indicative"
  | "version_conflict"
  | "unknown";

export type PresetRecordKind =
  | "rate"
  | "bank_prepayment_rule"
  | "regulatory_guidance";

export type PresetMatchReasonCode =
  | "not_selectable"
  | "unsafe_verification_status"
  | "borrower_type_mismatch"
  | "purpose_mismatch"
  | "loan_product_mismatch"
  | "interest_type_mismatch"
  | "sanction_date_outside_range"
  | "missing_sanction_date"
  | "bank_filter_mismatch";

export interface PresetApplicability {
  borrower_types: PresetBorrowerType[] | string[];
  purposes: PresetLoanPurpose[] | string[];
  loan_products: PresetLoanProduct[] | string[];
  interest_types: PresetInterestType[] | string[];
  sanction_date_from: string | null;
  sanction_date_to: string | null;
  notes: string[];
}

export interface PresetProvenance {
  source_url: string;
  supporting_source_urls: string[];
  document_title: string;
  retrieved_on: string;
  verified_on: string;
  effective_date: string | null;
  verification_status: PresetVerificationStatus;
}

export interface PresetRateValue {
  basis: "indicative_annual_percentage" | "published_card_rate" | "unknown";
  value: string | null;
  minimum: string | null;
  maximum: string | null;
  qualifier: string | null;
}

export interface PresetChargeValue {
  basis:
    | "none"
    | "percent_of_prepaid_amount"
    | "percent_of_outstanding_amount"
    | "flat_amount"
    | "bank_policy"
    | "unknown";
  value: string | null;
  currency: string;
  description: string;
}

interface PresetRecordBase {
  record_id: string;
  bank: string;
  product: string;
  interest_type: PresetInterestType | string;
  applicability: PresetApplicability;
  provenance: PresetProvenance;
  selectable: boolean;
  notes: string[];
  exceptions: string[];
}

export interface PresetRateRecord extends PresetRecordBase {
  rate: PresetRateValue;
}

export interface PresetPrepaymentRuleRecord extends PresetRecordBase {
  charge: PresetChargeValue;
}

export interface PresetRegulatoryRecord extends PresetRecordBase {
  record_kind: "regulatory_guidance";
  regulator: string;
  direction_reference: string;
  regulated_entities: string[];
  charge: PresetChargeValue;
}

export type PresetMatchedRecord =
  | PresetRateRecord
  | PresetPrepaymentRuleRecord
  | PresetRegulatoryRecord;

export interface PresetMatchRequest {
  borrower_type: PresetBorrowerType;
  purpose: PresetLoanPurpose;
  loan_product: PresetLoanProduct;
  interest_type: PresetInterestType;
  sanction_date?: string | null;
  bank?: string | null;
}

export interface PresetMatchFilters {
  borrower_type: PresetBorrowerType;
  purpose: PresetLoanPurpose;
  loan_product: PresetLoanProduct;
  interest_type: PresetInterestType;
  sanction_date: string | null;
  bank: string | null;
}

export interface PresetConditionalMatch {
  record_kind: PresetRecordKind;
  record: PresetMatchedRecord;
  reason_codes: PresetMatchReasonCode[];
  explanation: string;
}

export interface PresetMatchExclusion {
  record_id: string;
  bank: string;
  record_kind: PresetRecordKind;
  verification_status: PresetVerificationStatus;
  reason_codes: PresetMatchReasonCode[];
}

export interface PresetMatchResponse {
  dataset_version: string;
  filters: PresetMatchFilters;
  match_scope: "applicability_only";
  rates: PresetRateRecord[];
  prepayment_rules: PresetPrepaymentRuleRecord[];
  conditional: PresetConditionalMatch[];
  regulatory: PresetRegulatoryRecord[];
  excluded: PresetMatchExclusion[];
}

export interface PresetDataset<T> {
  version: string;
  records: T[];
}

export interface PresetBundleResponse {
  dataset_version: string;
  rates: PresetDataset<PresetRateRecord>;
  prepayment_rules: PresetDataset<PresetPrepaymentRuleRecord>;
  regulatory: PresetDataset<PresetRegulatoryRecord>;
}
