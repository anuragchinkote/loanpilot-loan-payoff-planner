import { useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, RefreshCw } from "lucide-react";
import { ApiError, fetchBankCatalog, fetchPresetBundle } from "../services/api";
import { SUPPORTED_CHARGE_BASES } from "../types/charges";
import {
  EMPTY_BANK_CHARGE_PROFILE,
  type BankCatalogEntry,
  type BankCatalogResponse,
  type BankChargeProfile,
} from "../types/bankCatalog";
import {
  PRESET_BORROWER_TYPES,
  PRESET_INTEREST_TYPES,
  PRESET_LOAN_PRODUCTS,
  PRESET_LOAN_PURPOSES,
} from "../types/presets";
import type {
  PresetBorrowerType,
  PresetBundleResponse,
  PresetInterestType,
  PresetLoanProduct,
  PresetLoanPurpose,
  PresetPrepaymentRuleRecord,
} from "../types/presets";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { cn } from "../lib/utils";

type LoadStatus = "idle" | "loading" | "ready" | "empty" | "error";

const SUPPORTED_BASES = new Set<string>(SUPPORTED_CHARGE_BASES);

const BORROWER_LABELS: Record<PresetBorrowerType, string> = {
  individual: "Individual",
  individual_with_coobligant: "Individual with co-obligant",
  micro_small_enterprise: "Micro or small enterprise",
  non_individual: "Non-individual borrower",
};

const PURPOSE_LABELS: Record<PresetLoanPurpose, string> = {
  non_business: "Non-business / personal",
  business: "Business purpose",
};

const PRODUCT_LABELS: Record<PresetLoanProduct, string> = {
  home_loan: "Home loan",
  home_improvement_loan: "Home improvement loan",
  land_loan: "Land loan",
  money_saver_loan: "Money saver loan",
  individual_non_business_loans: "Individual non-business loans",
  business_loans: "Business loans",
};

const INTEREST_LABELS: Record<PresetInterestType, string> = {
  fixed: "Fixed rate",
  floating: "Floating / adjustable rate",
};

interface BankOptions {
  products: PresetLoanProduct[];
  interestByProduct: Map<PresetLoanProduct, PresetInterestType[]>;
  borrowerByCombo: Map<string, PresetBorrowerType[]>;
  purposeByCombo: Map<string, PresetLoanPurpose[]>;
  dateRequiredCombos: Set<string>;
}

interface SelectFieldProps {
  id: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  helper: string;
  onChange: (value: string) => void;
}

function comboKey(product: PresetLoanProduct, interest: PresetInterestType): string {
  return `${product}::${interest}`;
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function matchesCatalogBank(record: PresetPrepaymentRuleRecord, entry: BankCatalogEntry): boolean {
  const bank = normalizeName(record.bank);
  return [entry.display_name, ...entry.aliases].some(
    (name) => normalizeName(name) === bank,
  );
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function isPresetValue<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

function presetValues<T extends string>(values: readonly string[], allowed: readonly T[]): T[] {
  return unique(values.filter((value): value is T => isPresetValue(allowed, value)));
}

function deriveBankOptions(
  catalog: BankCatalogResponse,
  bundle: PresetBundleResponse,
): Map<string, BankOptions> {
  const rules = bundle.prepayment_rules?.records ?? [];
  const derived = new Map<string, BankOptions>();

  for (const entry of catalog.banks) {
    const interestByProduct = new Map<PresetLoanProduct, PresetInterestType[]>();
    const borrowerByCombo = new Map<string, PresetBorrowerType[]>();
    const purposeByCombo = new Map<string, PresetLoanPurpose[]>();
    const dateRequiredCombos = new Set<string>();

    const eligible = rules.filter(
      (rule) =>
        matchesCatalogBank(rule, entry) &&
        rule.selectable === true &&
        rule.provenance?.verification_status === "verified" &&
        SUPPORTED_BASES.has(rule.charge?.basis ?? "") &&
        isPresetValue(PRESET_INTEREST_TYPES, rule.interest_type),
    );

    for (const rule of eligible) {
      const products = presetValues(
        rule.applicability?.loan_products ?? [],
        PRESET_LOAN_PRODUCTS,
      ).filter((product) => entry.supported_loan_products.includes(product));
      const interests = presetValues(
        rule.applicability?.interest_types ?? [],
        PRESET_INTEREST_TYPES,
      ).filter((interest) => entry.supported_interest_types.includes(interest));
      const borrowers = presetValues(
        rule.applicability?.borrower_types ?? [],
        PRESET_BORROWER_TYPES,
      );
      const purposes = presetValues(
        rule.applicability?.purposes ?? [],
        PRESET_LOAN_PURPOSES,
      );
      const needsDate = Boolean(
        rule.applicability?.sanction_date_from || rule.applicability?.sanction_date_to,
      );

      for (const product of products) {
        for (const interest of interests) {
          const key = comboKey(product, interest);
          interestByProduct.set(
            product,
            unique([...(interestByProduct.get(product) ?? []), interest]),
          );
          borrowerByCombo.set(
            key,
            unique([...(borrowerByCombo.get(key) ?? []), ...borrowers]),
          );
          purposeByCombo.set(
            key,
            unique([...(purposeByCombo.get(key) ?? []), ...purposes]),
          );
          if (needsDate) dateRequiredCombos.add(key);
        }
      }
    }

    const products = entry.supported_loan_products.filter((product) =>
      interestByProduct.has(product),
    );
    derived.set(entry.bank_id, {
      products,
      interestByProduct,
      borrowerByCombo,
      purposeByCombo,
      dateRequiredCombos,
    });
  }

  return derived;
}

function SelectField({ id, label, value, options, helper, onChange }: SelectFieldProps) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-helper`}
        className="w-full border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 font-body-md text-body-md text-on-surface focus:outline-none focus:ring-1 focus:ring-primary-container"
      >
        <option value="">Choose one</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <p id={`${id}-helper`} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
        {helper}
      </p>
    </div>
  );
}

interface BankChargeOptionsProps {
  profile: BankChargeProfile;
  onChange: (next: BankChargeProfile) => void;
  sanctionDateRequired?: boolean;
}

export function BankChargeOptions({
  profile,
  onChange,
  sanctionDateRequired = false,
}: BankChargeOptionsProps) {
  const [catalog, setCatalog] = useState<BankCatalogResponse | null>(null);
  const [bundle, setBundle] = useState<PresetBundleResponse | null>(null);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!profile.enabled) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    void (async () => {
      try {
        const [catalogResponse, bundleResponse] = await Promise.all([
          fetchBankCatalog(controller.signal),
          fetchPresetBundle(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setCatalog(catalogResponse);
        setBundle(bundleResponse);
        setStatus(catalogResponse.banks.length > 0 ? "ready" : "empty");
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setCatalog(null);
        setBundle(null);
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Bank options could not be loaded. Please try again.",
        );
        setStatus("error");
      }
    })();

    return () => controller.abort();
  }, [profile.enabled, retryTick]);

  const optionsByBank = useMemo(
    () => (catalog && bundle ? deriveBankOptions(catalog, bundle) : new Map<string, BankOptions>()),
    [catalog, bundle],
  );

  // Keep the profile aligned if a refreshed catalog no longer contains the
  // user's selected bank or supported combination.
  useEffect(() => {
    if (status !== "ready" || !catalog) return;
    const entry = catalog.banks.find((bank) => bank.bank_id === profile.bankId);
    if (!entry) {
      if (profile.bankId) {
        onChange({ ...EMPTY_BANK_CHARGE_PROFILE, enabled: true });
      }
      return;
    }

    const options = optionsByBank.get(entry.bank_id);
    if (!options) return;
    if (profile.loanProduct && !options.products.includes(profile.loanProduct)) {
      onChange({
        ...profile,
        bank: entry.display_name,
        loanProduct: "",
        interestType: "",
        borrowerType: "",
        purpose: "",
        sanctionDate: "",
      });
      return;
    }
    if (
      profile.loanProduct &&
      profile.interestType &&
      !(options.interestByProduct.get(profile.loanProduct) ?? []).includes(profile.interestType)
    ) {
      onChange({
        ...profile,
        bank: entry.display_name,
        interestType: "",
        borrowerType: "",
        purpose: "",
        sanctionDate: "",
      });
      return;
    }
    if (profile.bank !== entry.display_name) {
      onChange({ ...profile, bank: entry.display_name });
    }
  }, [catalog, onChange, optionsByBank, profile, status]);

  const selectedBank = catalog?.banks.find((bank) => bank.bank_id === profile.bankId) ?? null;
  const bankOptions = profile.bankId ? optionsByBank.get(profile.bankId) : undefined;
  const interestOptions =
    profile.loanProduct && bankOptions
      ? bankOptions.interestByProduct.get(profile.loanProduct) ?? []
      : [];
  const combo = profile.loanProduct && profile.interestType ? comboKey(profile.loanProduct, profile.interestType) : null;
  const borrowerOptions = combo && bankOptions ? bankOptions.borrowerByCombo.get(combo) ?? [] : [];
  const purposeOptions = combo && bankOptions ? bankOptions.purposeByCombo.get(combo) ?? [] : [];
  const needsSanctionDate =
    sanctionDateRequired || Boolean(combo && bankOptions?.dateRequiredCombos.has(combo));

  const startLoad = () => {
    setCatalog(null);
    setBundle(null);
    setLoadError(null);
    setStatus("loading");
  };

  const toggle = () => {
    if (profile.enabled) {
      abortRef.current?.abort();
      abortRef.current = null;
      setCatalog(null);
      setBundle(null);
      setStatus("idle");
      setLoadError(null);
    } else {
      startLoad();
    }
    onChange({
      ...EMPTY_BANK_CHARGE_PROFILE,
      enabled: !profile.enabled,
    });
  };

  const retry = () => {
    startLoad();
    setRetryTick((tick) => tick + 1);
  };

  const update = (patch: Partial<BankChargeProfile>) => {
    onChange({ ...profile, ...patch });
  };

  const selectBank = (bankId: string) => {
    const entry = catalog?.banks.find((bank) => bank.bank_id === bankId);
    update({
      bankId,
      bank: entry?.display_name ?? "",
      loanProduct: "",
      interestType: "",
      borrowerType: "",
      purpose: "",
      sanctionDate: "",
    });
  };

  return (
    <div className="mt-8 border-t border-outline-variant pt-6">
      <label
        htmlFor="bank-charge-enabled"
        className="flex cursor-pointer items-start gap-3"
      >
        <input
          id="bank-charge-enabled"
          type="checkbox"
          checked={profile.enabled}
          onChange={toggle}
          aria-describedby="bank-charge-helper"
          className="mt-0.5 h-4 w-4 shrink-0 border border-outline-variant bg-surface-container-lowest accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        />
        <span>
          <span className="block font-label-md text-label-md font-semibold uppercase tracking-wide text-on-surface-variant">
            Include an estimated prepayment charge (optional)
          </span>
          <span id="bank-charge-helper" className="mt-0.5 block font-body-sm text-body-sm text-on-surface-variant">
            We use your lender details to check published charge information. The estimate is not
            confirmed by your lender.
          </span>
        </span>
      </label>

      {profile.enabled && (
        <div className="mt-4 border border-outline-variant bg-surface-container-low p-4" data-testid="bank-charge-options">
          {status === "loading" && (
            <p role="status" className="font-body-sm text-body-sm text-on-surface-variant">
              Finding supported lenders…
            </p>
          )}

          {status === "error" && (
            <div role="alert" className="border border-error/40 bg-error-container p-3 text-on-error-container">
              <p className="flex items-start gap-2 font-body-sm text-body-sm">
                <CircleAlert aria-hidden="true" className="mt-0.5 text-base" />
                <span>{loadError ?? "We couldn't load the lender list. Please try again."}</span>
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={retry}
              >
                <RefreshCw aria-hidden="true" className="text-sm" />
                Try again
              </Button>
            </div>
          )}

          {status === "empty" && (
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              We don't have published charge information for any lender right now. You can still
              calculate your loan without a charge estimate.
            </p>
          )}

          {status === "ready" && catalog && (
            <div className="space-y-4">
              <SelectField
                id="bank-charge-bank"
                label="Bank"
                value={profile.bankId}
                options={catalog.banks.map((bank) => ({
                  value: bank.bank_id,
                  label: bank.display_name,
                }))}
                helper="Choose your lender from the available list."
                onChange={selectBank}
              />

              {selectedBank ? (
                <SelectField
                  id="bank-charge-product"
                  label="Loan product"
                  value={profile.loanProduct}
                  options={(bankOptions?.products ?? []).map((product) => ({
                    value: product,
                    label: PRODUCT_LABELS[product],
                  }))}
                  helper="Only loan types with published charge information are shown."
                  onChange={(value) =>
                    update({
                      loanProduct: isPresetValue(PRESET_LOAN_PRODUCTS, value) ? value : "",
                      interestType: "",
                      borrowerType: "",
                      purpose: "",
                      sanctionDate: "",
                    })
                  }
                />
              ) : (
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Choose a lender to see the available loan types.
                </p>
              )}

              {profile.loanProduct && (
                <SelectField
                  id="bank-charge-interest"
                  label="Interest type"
                  value={profile.interestType}
                  options={interestOptions.map((interest) => ({
                    value: interest,
                    label: INTEREST_LABELS[interest],
                  }))}
                  helper="Only interest types listed for this loan type are shown."
                  onChange={(value) =>
                    update({
                      interestType: isPresetValue(PRESET_INTEREST_TYPES, value) ? value : "",
                      borrowerType: "",
                      purpose: "",
                      sanctionDate: "",
                    })
                  }
                />
              )}

              {combo && (
                <>
                  {borrowerOptions.length > 0 && (
                    <SelectField
                      id="bank-charge-borrower"
                      label="Borrower type"
                      value={profile.borrowerType}
                      options={borrowerOptions.map((borrower) => ({
                        value: borrower,
                        label: BORROWER_LABELS[borrower],
                      }))}
                      helper="Choose the borrower category that matches your loan."
                      onChange={(value) =>
                        update({
                          borrowerType: isPresetValue(PRESET_BORROWER_TYPES, value) ? value : "",
                        })
                      }
                    />
                  )}

                  {purposeOptions.length > 0 && (
                    <SelectField
                      id="bank-charge-purpose"
                      label="Loan purpose"
                      value={profile.purpose}
                      options={purposeOptions.map((purpose) => ({
                        value: purpose,
                        label: PURPOSE_LABELS[purpose],
                      }))}
                      helper="Choose how the loan is used."
                      onChange={(value) =>
                        update({
                          purpose: isPresetValue(PRESET_LOAN_PURPOSES, value) ? value : "",
                        })
                      }
                    />
                  )}

                  {needsSanctionDate && (
                    <div>
                      <Label htmlFor="bank-charge-sanction-date">Loan sanction date</Label>
                      <Input
                        id="bank-charge-sanction-date"
                        type="date"
                        value={profile.sanctionDate}
                        onChange={(event) => update({ sanctionDate: event.target.value })}
                        aria-describedby="bank-charge-sanction-date-helper"
                        className={cn(
                          "tabular-nums focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                        )}
                      />
                      <p
                        id="bank-charge-sanction-date-helper"
                        className="mt-1 font-body-sm text-body-sm text-on-surface-variant"
                      >
                        Published charge information may apply only to loans sanctioned within
                        certain dates. Add your sanction date so we can check it.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
