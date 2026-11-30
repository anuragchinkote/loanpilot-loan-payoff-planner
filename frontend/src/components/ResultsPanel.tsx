import {
  ChartNoAxesCombined,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  ExternalLink,
  Info,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import type { LoanInputs, LoanPlanResponse, RepaymentMode } from "../types/loan";
import type { PlanWithChargesResponse } from "../types/charges";
import type { PresetMatchFilters, PresetPrepaymentRuleRecord } from "../types/presets";
import {
  absoluteMoneyText,
  compareMoney,
  formatYears,
  formatYearsShort,
  hasMoneyValue,
  isNegativeMoney,
  isZeroMoney,
  moneyText,
} from "../utils/format";
import { cn } from "../lib/utils";
import { InterestChart } from "./InterestChart";
import { RepaymentSchedule } from "./RepaymentSchedule";
import { Button } from "./ui/button";
import { ShareActions } from "./ShareActions";
import type { ApiErrorInfo } from "../services/api";

export type PlanStatus = "idle" | "loading" | "updating";

/** Presentation context from the already-validated match response. Internal
 *  record IDs and dataset versions are deliberately excluded. */
export interface ChargePresentationContext {
  record: PresetPrepaymentRuleRecord;
  filters: PresetMatchFilters;
}

export type BankChargeResultState =
  | { kind: "idle" }
  | {
      kind: "included";
      response: PlanWithChargesResponse;
      context: ChargePresentationContext;
      profileSignature?: string;
    }
  | {
      kind: "stale";
      response: PlanWithChargesResponse;
      context: ChargePresentationContext;
      profileSignature?: string;
      message: string;
    }
  | {
      kind: "unavailable";
      message: string;
      dateRequired?: boolean;
    };

const absNum = (value: string): number => Math.abs(Number(value));

const BORROWER_LABELS: Record<string, string> = {
  individual: "Individual",
  individual_with_coobligant: "Individual with co-obligant",
  micro_small_enterprise: "Micro or small enterprise",
  non_individual: "Non-individual borrower",
};

const PURPOSE_LABELS: Record<string, string> = {
  non_business: "Non-business / personal",
  business: "Business purpose",
};

const PRODUCT_LABELS: Record<string, string> = {
  home_loan: "Home loan",
  home_improvement_loan: "Home improvement loan",
  land_loan: "Land loan",
  money_saver_loan: "Money saver loan",
  individual_non_business_loans: "Individual non-business loans",
  business_loans: "Business loans",
};

const INTEREST_LABELS: Record<string, string> = {
  fixed: "Fixed rate",
  floating: "Floating / adjustable rate",
};

const CHARGE_BASIS_LABELS: Record<string, string> = {
  none: "No charge in published source",
  percent_of_prepaid_amount: "Percent of amount prepaid",
  percent_of_outstanding_amount: "Percent of outstanding amount",
  flat_amount: "Flat amount",
  bank_policy: "Bank policy (not quantified)",
  unknown: "Unknown basis",
};

const CHARGE_STATUS_LABELS: Record<string, string> = {
  calculated: "Estimated",
  known_zero: "Source shows no charge",
};

const CALCULATION_SCOPE_LABELS: Record<string, string> = {
  schedule_month_aggregate: "One-time payments in each month",
};

const TAX_STATUS_LABELS: Record<string, string> = {
  not_documented: "Not documented",
  not_applicable: "Not applicable",
};

const VERIFICATION_LABELS: Record<string, string> = {
  verified: "Verified source",
  indicative: "Indicative",
  version_conflict: "Sources disagree",
  unknown: "Unknown status",
};

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function labelFor(labels: Record<string, string>, value: string | null | undefined): string | null {
  if (!hasText(value)) return null;
  return labels[value.trim()] ?? value.trim();
}

function safeSourceUrl(value: string | null | undefined): string | null {
  if (!hasText(value)) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function signedMoneyText(value: string | null | undefined): string {
  const text = moneyText(value);
  if (!hasMoneyValue(value) || isZeroMoney(value) || isNegativeMoney(value)) return text;
  return `+${text}`;
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-semibold text-on-surface">{label}</dt>
      <dd className="break-words text-on-surface-variant">{value}</dd>
    </div>
  );
}

function BankChargeResult({ state }: { state: BankChargeResultState }) {
  if (state.kind === "idle") return null;

  if (state.kind === "unavailable") {
    return (
      <section
        id="bank-charge-notice"
        role="region"
        aria-labelledby="bank-charge-result-heading"
        className="mb-6 border border-outline-variant bg-surface-container-low p-4 md:p-5"
      >
        <div role="status" className="flex flex-col gap-1">
          <strong
            id="bank-charge-result-heading"
            className="font-label-md text-label-md font-bold uppercase tracking-wider text-primary"
          >
            We couldn&apos;t include a charge estimate
          </strong>
          <p className="font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
            {state.message}
          </p>
        </div>
      </section>
    );
  }

  const stale = state.kind === "stale";
  const { response, context } = state;
  const estimate = response.charge_estimate;
  const netNegative = isNegativeMoney(estimate.net_savings_before_tax);
  const chargeText = moneyOrUnavailableForResult(estimate.prepayment_charge);
  const netText = moneyOrUnavailableForResult(estimate.net_savings_before_tax);

  const record = context.record;
  const filters = context.filters;
  const provenance = record.provenance;
  const sourceTitleValue = provenance?.document_title;
  const sourceTitle = hasText(sourceTitleValue) ? sourceTitleValue.trim() : null;
  const primaryUrl = safeSourceUrl(provenance?.source_url);
  const supportingUrls = (provenance?.supporting_source_urls ?? [])
    .map((url) => safeSourceUrl(url))
    .filter((url): url is string => url !== null);
  const verification = labelFor(VERIFICATION_LABELS, provenance?.verification_status);
  const effectiveDate = hasText(provenance?.effective_date) ? provenance.effective_date : null;
  const verifiedOn = hasText(provenance?.verified_on) ? provenance.verified_on : null;
  const taxStatus = labelFor(TAX_STATUS_LABELS, estimate.tax_status);
  const taxNote =
    estimate.tax_status === "not_documented"
      ? "We couldn't find tax treatment in the published information, so tax is not included in this estimate."
      : estimate.tax_status === "not_applicable"
        ? "The published information shows no prepayment charge, so there's no charge-related tax to include."
        : null;
  const chargeBasis = labelFor(CHARGE_BASIS_LABELS, estimate.charge_basis);
  const chargeStatus = labelFor(CHARGE_STATUS_LABELS, estimate.charge_status);
  const calculationScope = labelFor(
    CALCULATION_SCOPE_LABELS,
    estimate.charge_calculation_scope,
  );
  const appliedTotal = hasText(estimate.applied_prepayment_total)
    ? moneyOrUnavailableForResult(estimate.applied_prepayment_total)
    : null;
  const sanctionDate = hasText(filters.sanction_date) ? filters.sanction_date : null;

  const profileItems = [
    { label: "Borrower", value: labelFor(BORROWER_LABELS, filters.borrower_type) },
    { label: "Purpose", value: labelFor(PURPOSE_LABELS, filters.purpose) },
    { label: "Loan type", value: labelFor(PRODUCT_LABELS, filters.loan_product) },
    { label: "Interest type", value: labelFor(INTEREST_LABELS, filters.interest_type) },
    { label: "Sanction date", value: sanctionDate },
  ].filter((item): item is { label: string; value: string } => item.value !== null);

  return (
    <section
      id="bank-charge-notice"
      role="region"
      aria-labelledby="bank-charge-result-heading"
      className={cn(
        "mb-6 border bg-surface-container-low p-4 md:p-5",
        stale ? "border-outline-variant" : "border-primary-container",
      )}
    >
      {stale && (
        <div role="status" className="mb-3 border border-outline-variant bg-surface-container-lowest p-3">
          <strong className="block font-label-md text-label-md font-bold uppercase tracking-wider text-primary">
            Charge estimate out of date
          </strong>
          <p className="mt-0.5 font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
            {state.message}
          </p>
        </div>
      )}

      <div className="mb-3 font-body-sm text-body-sm text-on-surface-variant">
        {stale ? (
          <>
            <strong className="text-on-surface">Earlier charge estimate.</strong> This is for
            reference only and does not apply to your current lender details.
          </>
        ) : (
          <>
            <strong className="text-on-surface">Estimated prepayment charge included.</strong> Based
            on the published information and lender details you selected.
          </>
        )}
      </div>

      <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h3
          id="bank-charge-result-heading"
          className="font-headline-sm text-headline-sm tracking-tight text-primary"
        >
          {stale ? "Earlier charge estimate" : "After estimated prepayment charges"}
        </h3>
        <span className="w-fit border border-outline-variant bg-surface-container-lowest px-2 py-0.5 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
          {stale ? "Out of date, before tax" : "Estimate, before tax"}
        </span>
      </div>
      <p className="mb-4 font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
        {stale
          ? "These figures use your earlier lender details. Select Calculate to refresh the estimate."
          : "Your interest savings above are before charges. The figure below subtracts the estimated charge and is before tax."}
      </p>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 border border-outline-variant bg-surface-container-lowest p-3">
          <dt className="mb-1 block font-label-sm text-label-sm font-semibold text-on-surface-variant">
            Estimated prepayment charge
          </dt>
          <dd className="break-words font-headline-md text-headline-md font-serif tabular-nums text-primary">
            {chargeText}
          </dd>
        </div>
        <div className="min-w-0 border border-outline-variant bg-surface-container-lowest p-3">
          <dt className="mb-1 block font-label-sm text-label-sm font-semibold text-on-surface-variant">
            {netNegative
              ? "Net cost after estimated charge (before tax)"
              : "Estimated savings after prepayment charge (before tax)"}
          </dt>
          <dd className="break-words font-headline-md text-headline-md font-serif tabular-nums text-primary">
            {netText}
          </dd>
          {netNegative && (
            <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
              This is an estimated extra cost, not a saving.
            </p>
          )}
        </div>
      </dl>

      <details
        id="bank-charge-support"
        className="group mt-4 border-t border-outline-variant pt-2"
      >
        <summary className="-mx-2 flex cursor-pointer list-none items-center justify-between gap-2 p-2 font-label-md text-label-md font-semibold uppercase tracking-wider text-primary transition-colors hover:bg-surface-container [&::-webkit-details-marker]:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          Supporting details
          <ChevronDown
            aria-hidden="true"
            className="text-base transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="space-y-3 border-t border-outline-variant pt-3 font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {hasText(record.bank) && <DetailItem label="Bank" value={record.bank.trim()} />}
            {hasText(record.product) && (
              <DetailItem label="Published information used" value={record.product.trim()} />
            )}
            <DetailItem
              label="Applies to your details"
              value={response.applicability.confirmed
                ? stale
                  ? "Matched your earlier details"
                  : "Matched your details"
                : "Not confirmed"}
            />
            {chargeBasis && <DetailItem label="How the charge is worked out" value={chargeBasis} />}
            {chargeStatus && <DetailItem label="Charge finding" value={chargeStatus} />}
            {calculationScope && (
              <DetailItem label="What this charge covers" value={calculationScope} />
            )}
            {appliedTotal && <DetailItem label="Prepayment amount used" value={appliedTotal} />}
            {taxStatus && <DetailItem label="Tax treatment" value={taxStatus} />}
            {effectiveDate && <DetailItem label="Effective date" value={effectiveDate} />}
            {verifiedOn && <DetailItem label="Verified on" value={verifiedOn} />}
            {verification && <DetailItem label="Source check" value={verification} />}
          </dl>

          {profileItems.length > 0 && (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {profileItems.map((item) => (
                <DetailItem key={item.label} label={item.label} value={item.value} />
              ))}
            </dl>
          )}

          {(sourceTitle || primaryUrl || supportingUrls.length > 0) && (
            <div>
              <p className="mb-1 font-semibold text-on-surface">Where this information comes from</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {primaryUrl && (
                  <li>
                    <a
                      href={primaryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      <ExternalLink aria-hidden="true" className="text-sm" />
                      {sourceTitle ?? "Source link"}
                    </a>
                  </li>
                )}
                {supportingUrls.map((url, index) => (
                  <li key={`${url}-${index}`}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      <ExternalLink aria-hidden="true" className="text-sm" />
                      {`Additional source ${index + 1}`}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {taxNote && <p>{taxNote}</p>}
          <p>
            <strong className="text-on-surface">Estimate only.</strong> This is based on the published
            information and details you entered. Your lender has not confirmed it. It does not include
            unlisted fees, taxes, or lender-specific adjustments. Check your loan agreement before
            relying on it.
          </p>
        </div>
      </details>
    </section>
  );
}

function moneyOrUnavailableForResult(value: string | null): string {
  return moneyText(value);
}

interface ResultsPlaceholderProps {
  status: PlanStatus;
  error: ApiErrorInfo | null;
  badgeText: string;
  badgeFlash: boolean;
  onRetry?: () => void;
}

export function ResultsPlaceholder({
  status,
  error,
  badgeText,
  badgeFlash,
  onRetry,
}: ResultsPlaceholderProps) {
  const pending = status === "loading" || status === "updating";
  return (
    <div
      className="border border-outline-variant bg-surface-container-lowest p-6 md:p-8"
      aria-busy={pending}
    >
      <div className="mb-6 flex flex-col justify-between gap-2 border-b border-outline-variant pb-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-headline-lg text-headline-lg tracking-tight text-primary">
            Your repayment comparison
          </h2>
          <p className="mt-0.5 font-body-md text-body-md text-on-surface-variant">
            Compared with continuing your current repayment plan.
          </p>
        </div>
        <Badge text={badgeText} flash={badgeFlash} error={error} status={status} noResult />
      </div>
      <div className="flex flex-col items-center gap-4 border-2 border-dashed border-outline-variant p-8 text-center">
        <ChartNoAxesCombined aria-hidden="true" className="text-4xl text-outline" />
        {status === "loading" ? (
          <>
            <h3 className="font-headline-md text-headline-md tracking-tight text-primary">
              Calculating your loan…
            </h3>
            <p className="font-body-md text-body-md text-on-surface-variant">
              LoanPilot is preparing your current loan projection.
            </p>
          </>
        ) : (
          <>
            {error ? (
              <>
                <h3 className="font-headline-md text-headline-md tracking-tight text-primary">
                  We could not calculate your loan
                </h3>
                <p className="font-body-md text-body-md text-on-surface-variant">
                  {error.message}
                </p>
                {onRetry && (
                  <Button
                    id="retry-calc-btn"
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                    className="mt-1"
                  >
                    Try again
                  </Button>
                )}
              </>
            ) : (
              <>
                <h3 className="font-headline-md text-headline-md tracking-tight text-primary">
                  Your current plan summary will appear here
                </h3>
                <p className="font-body-md text-body-md text-on-surface-variant">
                  Enter your loan details and select Calculate to see your projected payoff, total
                  paid, and interest.
                </p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface CurrentPlanPanelProps {
  result: LoanPlanResponse;
  tenureMonths: number;
  stale: boolean;
  compact?: boolean;
}

export function CurrentPlanPanel({ result, tenureMonths, stale, compact = false }: CurrentPlanPanelProps) {
  const baseline = result.baseline;
  const instalment = baseline.monthly_payment;
  const standard = result.standard_monthly_instalment ?? null;

  let warning: string | null = null;
  const instalmentComparison = compareMoney(instalment, standard);
  if (!stale && standard && instalmentComparison !== null && instalmentComparison !== 0) {
    if (instalmentComparison < 0) {
      warning =
        `Your instalment (${moneyText(instalment)}) is below the standard instalment ` +
        `(${moneyText(standard)}) that would clear this loan in the lender's stated tenure of ` +
        `${tenureMonths} months. LoanPilot therefore projects a longer payoff at the current rate.`;
    } else {
      warning =
        `Your instalment (${moneyText(instalment)}) is above the standard instalment ` +
        `(${moneyText(standard)}) for the lender's stated tenure of ${tenureMonths} months, ` +
        `so LoanPilot projects an earlier payoff.`;
    }
  }

  return (
    <div className="border border-outline-variant bg-surface-container-lowest p-6 scroll-mt-24 md:p-8" id="current-plan-card">
      <div className="mb-5 flex flex-col justify-between gap-2 border-b border-outline-variant pb-4 sm:flex-row sm:items-baseline">
        <div>
          {compact && (
            <span className="mb-1 block font-label-sm text-label-sm font-semibold uppercase tracking-wider text-primary">
              For comparison
            </span>
          )}
          <h2 className="font-headline-lg text-headline-lg tracking-tight text-primary">
            Your Current Plan
          </h2>
          <p className="mt-0.5 font-body-md text-body-md text-on-surface-variant">
            {compact
              ? "Your starting point, kept here for comparison."
              : "Projected from the instalment you pay today."}
          </p>
        </div>
        <span className="whitespace-nowrap border border-outline-variant bg-surface-container-low px-2.5 py-1 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
          Starting point
        </span>
      </div>

      {stale && (
        <div className="mb-6 border border-outline-variant bg-surface-container-low p-3 font-body-sm text-body-sm text-on-surface-variant">
          Your loan details changed. Select Calculate to refresh this summary.
        </div>
      )}

      {warning && (
        <div
          role="note"
          className="mb-6 border border-tertiary-container bg-tertiary-container/40 p-4 font-body-sm text-body-sm leading-relaxed text-on-surface-variant"
        >
          <p className="flex items-start gap-2">
            <Info aria-hidden="true" className="text-base text-tertiary" />
            <span>{warning}</span>
          </p>
        </div>
      )}

      {(() => {
        const metrics = [
          {
            label: "Monthly instalment",
            value: moneyText(instalment),
            sub: "each month",
          },
          {
            label: "Amount paid",
            value: moneyText(baseline.total_payment),
            sub: "total paid over the loan",
          },
          {
            label: "Interest paid",
            value: moneyText(baseline.total_interest),
            sub: "included in the total above",
          },
          {
            label: "Paid off in",
            value: `${baseline.number_of_months} mo`,
            sub: formatYearsShort(baseline.number_of_months).replace(" ", ""),
          },
        ];

        return compact ? (
          <div className="grid grid-cols-2 gap-2 border border-outline-variant bg-surface-container-low p-3">
            {metrics.map((metric) => (
              <div
                key={metric.label}
                className="min-w-0 border border-outline-variant bg-surface-container-lowest p-2"
              >
                <span className="mb-0.5 block font-label-sm text-label-sm font-semibold text-on-surface-variant">
                  {metric.label}
                </span>
                <span className="block break-words font-headline-sm text-headline-sm font-serif tabular-nums text-primary">
                  {metric.value}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            {metrics.map((metric) => (
              <MetricStat key={metric.label} {...metric} />
            ))}
          </div>
        );
      })()}
    </div>
  );
}

function MetricStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 border border-outline-variant bg-surface-container-low p-4">
      <span className="mb-1 block font-label-sm text-label-sm font-semibold text-on-surface-variant">
        {label}
      </span>
      <span className="mb-0.5 block min-w-0 break-words font-headline-sm text-headline-sm font-serif tabular-nums text-primary sm:text-headline-md lg:text-headline-lg">
        {value}
      </span>
      <span className="block font-body-sm text-body-sm text-on-surface-variant">{sub}</span>
    </div>
  );
}

function Badge({
  text,
  flash,
  error,
  status,
  noResult,
}: {
  text: string;
  flash: boolean;
  error: ApiErrorInfo | null;
  status: PlanStatus;
  noResult?: boolean;
}) {
  const pending = status === "updating" || status === "loading";
  const firstCalculation = status === "loading" && noResult;
  const errorText = error
    ? noResult
      ? "We couldn't calculate your loan"
      : "We couldn't update — showing your last result"
    : text;
  const StatusIcon = error ? CircleAlert : CircleCheck;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 border border-primary-container bg-surface-container-low px-2.5 py-1 font-label-sm text-label-sm font-semibold uppercase tracking-wider text-primary-container",
        flash && "border-primary bg-primary text-on-primary",
        error && "border-error bg-error-container text-on-error-container",
      )}
      id="update-badge"
      role="status"
      aria-busy={pending}
    >
      {pending ? (
        <>
          <RefreshCw aria-hidden="true" className="text-sm animate-spin" />
          {firstCalculation ? "Calculating your loan…" : "Updating your comparison…"}
        </>
      ) : (
        <>
          <StatusIcon aria-hidden="true" />
          {errorText}
        </>
      )}
    </span>
  );
}

interface NewPlanPanelProps {
  result: LoanPlanResponse;
  status: PlanStatus;
  error: ApiErrorInfo | null;
  badgeText: string;
  badgeFlash: boolean;
  mode: RepaymentMode | null;
  extra: number;
  targetMonths: number;
  inputs: LoanInputs;
  hasLumps: boolean;
  strategyActive: boolean;
  strategyStale?: boolean;
  bankChargeState: BankChargeResultState;
}

export function NewPlanPanel(props: NewPlanPanelProps) {
  const {
    result,
    status,
    error,
    badgeText,
    badgeFlash,
    strategyActive,
    strategyStale = false,
    bankChargeState,
  } = props;

  return (
    <div className="min-w-0 border border-outline-variant bg-surface-container-lowest p-6 scroll-mt-24 md:p-8" id="plan-card">
      <div className="mb-6 flex flex-col justify-between gap-2 border-b border-outline-variant pb-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-headline-lg text-headline-lg tracking-tight text-primary">
            Your new plan
          </h2>
          <p className="mt-0.5 font-body-md text-body-md text-on-surface-variant">
            Compared with continuing your current loan.
          </p>
        </div>
        <Badge text={badgeText} flash={badgeFlash} error={error} status={status} />
      </div>

      {error && (
        <div role="alert" className="mb-6 border border-error/40 bg-error-container p-4 text-on-error-container">
          <p className="flex items-start gap-2 font-body-md text-body-md">
            <TriangleAlert aria-hidden="true" className="text-base" />
            <span>
              <strong>We couldn&apos;t complete that request:</strong> {error.message}
            </span>
          </p>
        </div>
      )}

      {!strategyActive ? (
        <>
          {bankChargeState.kind !== "idle" && (
            <BankChargeResult state={bankChargeState} />
          )}
          <div className="flex flex-col items-center gap-4 border-2 border-dashed border-outline-variant p-8 text-center">
            <SlidersHorizontal aria-hidden="true" className="text-4xl text-outline" />
            <h3 className="font-headline-md text-headline-md tracking-tight text-primary">
              {strategyStale
                ? "Your comparison is out of date"
                : "Choose a plan to see your comparison"}
            </h3>
            <p className="font-body-md text-body-md text-on-surface-variant">
              {strategyStale
                ? "You changed your plan or loan details. Select Calculate to refresh the comparison with your latest entries."
                : "Choose “Add extra payments” or “Choose payoff month” in the calculator, adjust its controls, then compare it with your current loan."}
            </p>
          </div>
        </>
      ) : (
        <PlanComparison
          baseline={result.baseline}
          strategy={result.strategy}
          comparison={result.comparison}
          mode={props.mode}
          extra={props.extra}
          targetMonths={props.targetMonths}
          inputs={props.inputs}
          hasLumps={props.hasLumps}
          result={result}
          bankChargeState={bankChargeState}
        />
      )}

      <aside id="result-footnotes" className="mt-6 border-t border-outline-variant pt-4">
        <p className="font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
          These are educational projections, not financial advice. See{" "}
          <a
            href="/assumptions"
            className="font-semibold text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            how these results are calculated
          </a>{" "}
          and read the{" "}
          <a
            href="/disclaimer"
            className="font-semibold text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            full disclaimer
          </a>
          .
        </p>
      </aside>
    </div>
  );
}

function PlanComparison({
  baseline,
  strategy,
  comparison,
  mode,
  extra,
  targetMonths,
  inputs,
  hasLumps,
  result,
  bankChargeState,
}: {
  baseline: LoanPlanResponse["baseline"];
  strategy: LoanPlanResponse["strategy"];
  comparison: LoanPlanResponse["comparison"];
  mode: RepaymentMode | null;
  extra: number;
  targetMonths: number;
  inputs: LoanInputs;
  hasLumps: boolean;
  result: LoanPlanResponse;
  bankChargeState: BankChargeResultState;
}) {
  const interestSavedAvailable = hasMoneyValue(comparison.interest_saved);
  const interestSavedNegative = isNegativeMoney(comparison.interest_saved);
  const interestSavedZero = isZeroMoney(comparison.interest_saved);
  const interestSavedText = absoluteMoneyText(comparison.interest_saved);
  const monthsSaved = comparison.months_saved;
  const monthsAvailable = typeof monthsSaved === "number" && Number.isFinite(monthsSaved);
  const unchanged =
    mode === "extra" && extra === 0 && !hasLumps;

  return (
    <>
      {unchanged && (
        <p className="mb-4 border border-outline-variant bg-surface-container-low p-3 font-body-sm text-body-sm text-on-surface-variant">
          No extra payments added yet, so this plan matches your current loan. Add an extra amount or
          one-time payment to see a change.
        </p>
      )}

      <div id="result-summary" className="mb-6 scroll-mt-24 space-y-4">
        <div className="border border-outline-variant bg-surface-container-lowest p-5">
          <span className="mb-1 block font-label-md text-label-md font-semibold text-primary">
            {!interestSavedAvailable || interestSavedNegative || interestSavedZero
              ? "Interest vs your current loan"
              : "Potential interest saved"}
          </span>
          <span className="mb-2 block font-label-sm text-label-sm font-semibold text-on-surface-variant">
            Before prepayment charges
          </span>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span
              className="break-words font-headline-lg text-headline-lg font-serif tracking-tight tabular-nums text-primary-container sm:text-display-hero"
              id="hero-savings"
            >
              {interestSavedText}
            </span>
            <span className="font-label-md text-label-md font-semibold text-primary">
              {!interestSavedAvailable
                ? "comparison unavailable"
                : interestSavedNegative
                  ? "more interest"
                  : interestSavedZero
                    ? "no change"
                    : "less interest"}
            </span>
          </div>
          <p className="font-body-sm text-body-sm leading-relaxed text-on-surface-variant">
            The estimated difference in total interest between your current loan and the selected
            plan, before any prepayment charge.{" "}
            {bankChargeState.kind !== "idle" && (
              <a
                href="#bank-charge-notice"
                className="font-semibold text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                See charge impact
              </a>
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="border border-outline-variant bg-surface-container-lowest p-4">
            <span className="mb-1 block font-label-md text-label-md font-semibold uppercase tracking-wider text-on-surface-variant">
              Time saved
            </span>
            <span className="mb-1 block font-headline-md text-headline-md font-serif tabular-nums text-primary" id="time-saved-val">
              {!monthsAvailable
                ? "Not available"
                : monthsSaved > 0
                  ? `${monthsSaved} months`
                  : monthsSaved < 0
                    ? `Takes ${absNum(String(monthsSaved))} months longer`
                    : "Same time"}
              {monthsAvailable && (
                <span className="font-body-md text-body-md font-sans text-on-surface-variant">
                  {" "}
                  {formatYears(monthsSaved)}
                </span>
              )}
            </span>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Compared with continuing your current instalment.
            </p>
          </div>
          <div className="border border-outline-variant bg-surface-container-lowest p-4">
            <span className="mb-1 block font-label-md text-label-md font-semibold uppercase tracking-wider text-on-surface-variant">
              New payoff time
            </span>
            <span className="mb-1 block font-headline-md text-headline-md font-serif tabular-nums text-primary" id="payoff-time-val">
              {strategy.number_of_months} months{" "}
              <span className="font-body-md text-body-md font-sans text-on-surface-variant">
                {formatYears(strategy.number_of_months)}
              </span>
            </span>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Estimated time remaining under your selected repayment plan.
            </p>
          </div>
        </div>
      </div>

      <BankChargeResult state={bankChargeState} />

      <p className="mb-2 font-body-sm text-body-sm text-on-surface-variant">
        Scroll the table to see both plans.
      </p>
      <div
        role="region"
        aria-label="Plan comparison table"
        tabIndex={0}
        className="mb-6 max-w-full overflow-x-auto border border-outline-variant bg-surface-container-lowest focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <table className="w-full min-w-[34rem] border-collapse text-left">
          <caption className="sr-only">
            Comparison of amount paid, interest paid, and payoff time between your current plan and
            your new plan.
          </caption>
          <thead>
            <tr className="border-b-2 border-primary bg-surface-container-low">
              <th className="px-3 py-2.5 font-label-md text-label-md font-semibold text-on-surface">
                Metric
              </th>
              <th className="px-3 py-2.5 text-right font-label-md text-label-md font-semibold text-on-surface-variant">
                Current Plan
              </th>
              <th className="px-3 py-2.5 text-right font-label-md text-label-md font-bold text-primary">
                New Plan
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant font-body-md text-body-md">
            <tr className="bg-surface-container-lowest">
              <td className="px-3 py-2.5 font-medium text-on-surface">Monthly payment</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-on-surface-variant">
                {moneyText(baseline.monthly_payment)}
              </td>
              <td className="px-3 py-2.5 text-right font-bold tabular-nums text-primary" id="table-payment-val">
                {moneyText(strategy.monthly_payment)}
              </td>
            </tr>
            <tr className="bg-surface-container-low/50">
              <td className="px-3 py-2.5 font-medium text-on-surface">Amount paid</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-on-surface-variant">
                {moneyText(baseline.total_payment)}
              </td>
              <td className="px-3 py-2.5 text-right font-bold tabular-nums text-primary" id="table-cash-val">
                {moneyText(strategy.total_payment)}
                {!isZeroMoney(comparison.payment_difference) && (
                  <span className="font-label-sm text-label-sm font-normal text-primary">
                    {" "}
                    ({signedMoneyText(comparison.payment_difference)})
                  </span>
                )}
              </td>
            </tr>
            <tr className="bg-surface-container-lowest">
              <td className="px-3 py-2.5 font-medium text-on-surface">Interest paid</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-on-surface-variant">
                {moneyText(baseline.total_interest)}
              </td>
              <td className="px-3 py-2.5 text-right font-bold tabular-nums text-primary" id="table-interest-val">
                {moneyText(strategy.total_interest)}
              </td>
            </tr>
            <tr className="bg-surface-container-low/50">
              <td className="px-3 py-2.5 font-medium text-on-surface">Paid off in</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-on-surface-variant">
                {baseline.number_of_months} mo ({formatYearsShort(baseline.number_of_months)})
              </td>
              <td className="px-3 py-2.5 text-right font-bold tabular-nums text-primary" id="table-payoff-val">
                {strategy.number_of_months} mo ({formatYearsShort(strategy.number_of_months)})
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="min-w-0 border border-outline-variant bg-surface-container-lowest p-3">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Interest saved
          </span>
          <span className="block break-words font-headline-sm text-headline-sm font-serif tabular-nums text-primary sm:text-headline-md" id="diff-interest">
            {interestSavedAvailable && interestSavedNegative ? "-" : ""}
            {interestSavedText}
          </span>
        </div>
        <div className="min-w-0 border border-outline-variant bg-surface-container-lowest p-3">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Time saved
          </span>
          <span className="block break-words font-headline-md text-headline-md font-serif tabular-nums text-primary" id="diff-time">
            {!monthsAvailable
              ? "Not available"
              : `${monthsSaved < 0 ? "-" : ""}${absNum(String(monthsSaved))} mo`}
          </span>
        </div>
        <div className="min-w-0 border border-outline-variant bg-surface-container-lowest p-3">
          <span className="block font-label-sm text-label-sm text-on-surface-variant">
            Total payment difference
          </span>
          <span className="block break-words font-headline-md text-headline-md font-serif tabular-nums text-primary" id="diff-monthly">
            {signedMoneyText(comparison.payment_difference)}
          </span>
        </div>
      </div>

      <InterestChart baseline={baseline} strategy={strategy} />

      <RepaymentSchedule strategy={strategy} />

      <ShareActions
        mode={mode}
        extra={extra}
        targetMonths={targetMonths}
        inputs={inputs}
        result={result}
      />
    </>
  );
}