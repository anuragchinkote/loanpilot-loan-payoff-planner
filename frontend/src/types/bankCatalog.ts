import type {
  PresetBorrowerType,
  PresetInterestType,
  PresetLoanProduct,
  PresetLoanPurpose,
} from "./presets";

export interface BankCatalogEntry {
  bank_id: string;
  display_name: string;
  aliases: string[];
  supported_loan_products: PresetLoanProduct[];
  supported_interest_types: PresetInterestType[];
}

export interface BankCatalogResponse {
  dataset_version: string;
  banks: BankCatalogEntry[];
}

export interface BankChargeProfile {
  enabled: boolean;
  bankId: string;
  bank: string;
  loanProduct: "" | PresetLoanProduct;
  interestType: "" | PresetInterestType;
  borrowerType: "" | PresetBorrowerType;
  purpose: "" | PresetLoanPurpose;
  sanctionDate: string;
}

export const EMPTY_BANK_CHARGE_PROFILE: BankChargeProfile = {
  enabled: false,
  bankId: "",
  bank: "",
  loanProduct: "",
  interestType: "",
  borrowerType: "",
  purpose: "",
  sanctionDate: "",
};
