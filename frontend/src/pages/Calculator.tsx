import { useEffect, useRef, useState } from "react";
import { RefreshCw, Zap } from "lucide-react";
import { usePageMeta } from "../hooks/usePageMeta";
import type {
  FieldErrors,
  LoanInputs,
  LoanPlanRequest,
  LoanPlanResponse,
  LumpSumDraft,
  PlanWithChargesRequest,
  PlanWithChargesResponse,
  PresetMatchRequest,
  PresetMatchResponse,
  PresetPrepaymentRuleRecord,
  RepaymentMode as RepaymentModeOption,
  SelectedPrepaymentRule,
} from "../types";
import {
  ApiError,
  fetchEmi,
  fetchLoanPlan,
  fetchPlanWithCharges,
  fetchPresetMatch,
  type ApiErrorInfo,
} from "../services/api";
import { trackEvent } from "../services/analytics";
import { formatINR } from "../utils/format";
import { Button } from "../components/ui/button";
import { LoanForm } from "../components/LoanForm";
import { RepaymentMode } from "../components/RepaymentMode";
import { ExtraPaymentSlider } from "../components/ExtraPaymentSlider";
import { LumpSumEditor } from "../components/LumpSumEditor";
import { MobileSavingsBar } from "../components/MobileSavingsBar";
import { TargetTerm } from "../components/TargetTerm";
import { TabsContent } from "../components/ui/tabs";
import {
  CurrentPlanPanel,
  NewPlanPanel,
  ResultsPlaceholder,
  type BankChargeResultState,
  type ChargePresentationContext,
  type PlanStatus,
} from "../components/ResultsPanel";
import { HowItWorks } from "../components/HowItWorks";
import {
  isSelectablePrepaymentRule,
  normalizeBank,
} from "../components/bankRulesSelection";
import {
  EMPTY_BANK_CHARGE_PROFILE,
  type BankChargeProfile,
} from "../types/bankCatalog";

const DEF_INPUTS: LoanInputs = { balance: "", rate: "", tenure: "", instalment: "" };
const DEFAULT_EXTRA = 5000;
const CALCULATION_STATE_EVENT = "loanpilot:calculation-state";

const toNum = (value: string): number => Number(value.replace(/[₹,\s]/g, ""));

function computeMonths(inputs: LoanInputs): number {
  const tenure = Number(inputs.tenure);
  return Number.isFinite(tenure) && tenure > 0 ? Math.max(1, Math.round(tenure)) : 0;
}

function inputSignature(inputs: LoanInputs): string {
  return JSON.stringify([inputs.balance, inputs.rate, inputs.tenure, inputs.instalment]);
}

// The standard EMI depends only on balance, rate, and tenure — never on the
// instalment the borrower entered. Staleness of the EMI hint must therefore be
// tracked separately from the full-input signature.
function emiInputSignature(inputs: LoanInputs): string {
  return JSON.stringify([inputs.balance, inputs.rate, inputs.tenure]);
}

// Only fields that take part in rule matching can make a charge estimate stale.
function bankProfileSignature(profile: BankChargeProfile): string {
  return JSON.stringify([
    profile.enabled,
    profile.bankId,
    normalizeBank(profile.bank),
    profile.loanProduct,
    profile.interestType,
    profile.borrowerType,
    profile.purpose,
    profile.sanctionDate,
  ]);
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

type UnifiedChargeState = BankChargeResultState;

function cloneLoanPlanRequest(payload: LoanPlanRequest): LoanPlanRequest {
  const strategy = payload.strategy;
  if (strategy === null || strategy === undefined) {
    return { ...payload, strategy };
  }
  return {
    ...payload,
    strategy: {
      ...strategy,
      ...(strategy.lump_sum_events
        ? {
            lump_sum_events: strategy.lump_sum_events.map((event) => ({ ...event })),
          }
        : {}),
    },
  };
}

function buildChargeRequest(
  snapshot: LoanPlanRequest,
  rule: SelectedPrepaymentRule,
): PlanWithChargesRequest | null {
  const profile = rule.profile;
  const bank = normalizeBank(rule.bank);
  if (
    !bank ||
    !rule.record_id ||
    !rule.dataset_version ||
    !profile.borrower_type ||
    !profile.purpose ||
    !profile.loan_product ||
    !profile.interest_type
  ) {
    return null;
  }

  const request: PlanWithChargesRequest = {
    ...cloneLoanPlanRequest(snapshot),
    borrower_type: profile.borrower_type,
    purpose: profile.purpose,
    loan_product: profile.loan_product,
    interest_type: profile.interest_type,
    bank,
    rule_record_id: rule.record_id,
    dataset_version: rule.dataset_version,
  };
  if (profile.sanction_date) request.sanction_date = profile.sanction_date;
  return request;
}

const DATASET_VERSION_PATTERN = /^v[0-9]+$/;
const RECORD_ID_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const SANCTION_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function buildProfileMatchRequest(
  profile: BankChargeProfile,
): PresetMatchRequest | null {
  if (
    !profile.enabled ||
    !profile.bankId ||
    !profile.bank.trim() ||
    !profile.loanProduct ||
    !profile.interestType ||
    !profile.borrowerType ||
    !profile.purpose
  ) {
    return null;
  }
  if (profile.sanctionDate && !SANCTION_DATE_PATTERN.test(profile.sanctionDate)) {
    return null;
  }

  const request: PresetMatchRequest = {
    borrower_type: profile.borrowerType,
    purpose: profile.purpose,
    loan_product: profile.loanProduct,
    interest_type: profile.interestType,
    bank: normalizeBank(profile.bank),
  };
  if (profile.sanctionDate) request.sanction_date = profile.sanctionDate;
  return request;
}

function sameRequestFilters(filters: PresetMatchResponse["filters"], request: PresetMatchRequest) {
  return (
    filters.borrower_type === request.borrower_type &&
    filters.purpose === request.purpose &&
    filters.loan_product === request.loan_product &&
    filters.interest_type === request.interest_type &&
    (filters.sanction_date ?? null) === (request.sanction_date ?? null) &&
    normalizeBank(filters.bank ?? "") === normalizeBank(request.bank ?? "")
  );
}

type MatchOutcome =
  | { kind: "ready"; rule: SelectedPrepaymentRule; context: ChargePresentationContext }
  | { kind: "missing_date" }
  | { kind: "conditional" }
  | { kind: "no_rule" }
  | { kind: "multiple" }
  | { kind: "unsupported" }
  | { kind: "unexpected" };

function inspectMatchResponse(
  response: PresetMatchResponse,
  request: PresetMatchRequest,
): MatchOutcome {
  try {
    if (
      response.match_scope !== "applicability_only" ||
      !DATASET_VERSION_PATTERN.test(response.dataset_version) ||
      !response.filters ||
      !sameRequestFilters(response.filters, request)
    ) {
      return { kind: "unexpected" };
    }

    const conditional = response.conditional ?? [];
    if (conditional.some((item) => item.reason_codes?.includes("missing_sanction_date"))) {
      return { kind: "missing_date" };
    }
    if (conditional.length > 0) return { kind: "conditional" };
    if (!Array.isArray(response.prepayment_rules)) return { kind: "unexpected" };
    if (response.prepayment_rules.length === 0) return { kind: "no_rule" };
    if (response.prepayment_rules.length > 1) return { kind: "multiple" };

    const record: PresetPrepaymentRuleRecord = response.prepayment_rules[0];
    if (
      !record ||
      !RECORD_ID_PATTERN.test(record.record_id) ||
      !isSelectablePrepaymentRule(record) ||
      normalizeBank(record.bank) !== normalizeBank(request.bank ?? "")
    ) {
      return { kind: "unsupported" };
    }

    return {
      kind: "ready",
      rule: {
        record_id: record.record_id,
        dataset_version: response.dataset_version,
        bank: record.bank,
        profile: response.filters,
      },
      context: { record, filters: response.filters },
    };
  } catch {
    // Any malformed nested record fails closed.
    return { kind: "unexpected" };
  }
}

const MATCH_FALLBACK_MESSAGES: Record<
  Exclude<MatchOutcome["kind"], "ready"> | "incomplete" | "match_error" | "charge_error" | "rule_mismatch",
  string
> = {
  incomplete: "Add your lender details to check for an estimated charge.",
  missing_date: "Enter your loan's sanction date to check whether a published charge applies.",
  conditional: "We need one more detail about your loan before we can estimate a charge.",
  no_rule: "We couldn't find published charge information for these details.",
  multiple: "More than one charge could apply, so we haven't included an estimate.",
  unsupported: "We can't estimate a charge from this published information.",
  unexpected: "We couldn't verify the published charge information.",
  match_error: "We couldn't check whether a charge applies. Please try again.",
  charge_error: "We couldn't estimate a charge. Please try again.",
  rule_mismatch: "The published information doesn't match these loan details.",
};

const BANK_PROFILE_STALE_MESSAGE =
  "Your lender details changed. Select Calculate to refresh the charge estimate.";
const BANK_CHARGES_DISABLED_STALE_MESSAGE =
  "Charges are no longer included — the figures below are from an earlier estimate.";

function chargeResponseMatchesRule(
  response: PlanWithChargesResponse,
  rule: SelectedPrepaymentRule,
): boolean {
  return (
    response.dataset_version === rule.dataset_version &&
    response.selected_rule_record_id === rule.record_id &&
    response.applicability.confirmed === true &&
    response.applicability.matched_rule_ids.length === 1 &&
    response.applicability.matched_rule_ids[0] === rule.record_id
  );
}

const REQUIRED_CHARGE_MONEY_FIELDS = [
  "gross_interest_saved",
  "prepayment_charge",
  "net_savings_before_tax",
  "applied_prepayment_total",
] as const;

// Backend money fields are decimal strings. Validate their shape without
// converting them to JavaScript numbers or substituting a zero.
function isChargeMoneyString(value: unknown): value is string {
  return typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim());
}

function availableChargeResponse(response: PlanWithChargesResponse): boolean {
  const estimate = response.charge_estimate;
  return (
    response.status === "available" &&
    estimate.status === "available" &&
    response.applicability.confirmed === true &&
    response.loan_plan !== null &&
    (estimate.charge_status === "known_zero" ||
      estimate.charge_status === "calculated") &&
    REQUIRED_CHARGE_MONEY_FIELDS.every((field) => isChargeMoneyString(estimate[field]))
  );
}

export default function Calculator() {
  usePageMeta(
    "LoanPilot - Loan Payoff Planner",
    "See what paying extra toward your loan could change: estimated interest saved, time saved, and a full repayment schedule.",
  );

  const [inputs, setInputs] = useState<LoanInputs>(DEF_INPUTS);
  // Optional bank profile. It stays inert until enabled, at which point the
  // main Calculate action orchestrates matching and charge-aware calculation.
  const [bankChargeProfile, setBankChargeProfile] = useState<BankChargeProfile>(
    EMPTY_BANK_CHARGE_PROFILE,
  );
  const [bankChargeDateRequired, setBankChargeDateRequired] = useState(false);
  const bankChargeProfileRef = useRef(bankChargeProfile);
  useEffect(() => {
    bankChargeProfileRef.current = bankChargeProfile;
  }, [bankChargeProfile]);
  const [mode, setMode] = useState<RepaymentModeOption>("extra");
  const [extra, setExtra] = useState(DEFAULT_EXTRA);
  const [lumps, setLumps] = useState<LumpSumDraft[]>([]);
  const [targetMonths, setTargetMonths] = useState(0);

  const [result, setResult] = useState<LoanPlanResponse | null>(null);
  const [unifiedChargeState, setUnifiedChargeState] = useState<UnifiedChargeState>({
    kind: "idle",
  });
  const [planSignature, setPlanSignature] = useState<string | null>(null);
  const [planEmiSignature, setPlanEmiSignature] = useState<string | null>(null);
  const [strategyActive, setStrategyActive] = useState(false);
  const [strategyRevealed, setStrategyRevealed] = useState(false);
  // A calculated strategy result can remain in `result` while no longer
  // matching the current controls. It must not be presented as current.
  const [strategyStale, setStrategyStale] = useState(false);
  const [status, setStatus] = useState<PlanStatus>("idle");
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors | null>(null);
  const [badgeFlash, setBadgeFlash] = useState(false);
  const [emiHint, setEmiHint] = useState<string | null>(null);
  const [emiHintSignature, setEmiHintSignature] = useState<string | null>(null);
  const [pullSlider, setPullSlider] = useState(false);

  const months = computeMonths(inputs);

  // The backend-computed EMI is reused as guidance and as the minimum valid
  // instalment. It is only shown when it still matches the current balance,
  // rate, and tenure, so it never feels stale or misleading.
  const effectiveEmi = (() => {
    const raw = result?.standard_monthly_instalment;
    if (!raw || planEmiSignature === null) return null;
    if (planEmiSignature !== emiInputSignature(inputs)) return null;
    return raw;
  })();

  // Falls back to the standalone EMI hint (fetched before any plan exists so
  // the instalment field has guidance from the first Calculate press).
  const guideEmi = (() => {
    if (effectiveEmi) return effectiveEmi;
    if (emiHint === null || emiHintSignature === null) return null;
    if (emiHintSignature !== emiInputSignature(inputs)) return null;
    return emiHint;
  })();

  const latest = useRef({
    inputs,
    mode,
    extra,
    lumps,
    targetMonths,
    months,
    emi: null as string | null,
  });
  useEffect(() => {
    latest.current = { inputs, mode, extra, lumps, targetMonths, months, emi: effectiveEmi };
  });

  const seqRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // The first calculation shows a concrete ₹5,000/mo example until the borrower
  // explicitly chooses a different strategy.
  const autoDefaultRef = useRef(true);
  const hasResultRef = useRef(false);
  const pendingRef = useRef(false);
  const startedRef = useRef(false);
  const calculateHandlerRef = useRef<() => void>(() => {});
  const scrollTargetRef = useRef<string | null>(null);
  const [scrollTick, setScrollTick] = useState(0);

  // Keep the in-page Calculate actions and the header action in sync while a
  // request is in flight. The ref guards rapid repeated events before React
  // has committed the disabled state.
  const broadcastPending = (next: boolean) => {
    if (pendingRef.current === next) return;
    pendingRef.current = next;
    setIsPending(next);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(CALCULATION_STATE_EVENT, { detail: { pending: next } }),
      );
    }
  };

  // One generation covers matching, the charge-aware request, and any V1
  // fallback. Invalidating it aborts the active request and makes every later
  // response from that generation stale.
  const invalidatePendingCalculation = () => {
    seqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    broadcastPending(false);
    setStatus((current) =>
      current === "loading" || current === "updating" ? "idle" : current,
    );
  };

  const invalidateCalculationWork = () => {
    invalidatePendingCalculation();
    setUnifiedChargeState({ kind: "idle" });
    setStrategyActive(false);
    // Only flag a previous strategy result as outdated when one was actually
    // established; a first-time configuration simply awaits calculation.
    if (strategyRevealed) setStrategyStale(true);
  };

  // Scroll requests are one-shot: the tick bumps when a target is queued (from
  // an event handler, never from within an effect), and the effect below
  // consumes it once.
  const requestScroll = (target: string) => {
    scrollTargetRef.current = target;
    setScrollTick((tick) => tick + 1);
  };

  useEffect(() => {
    if (scrollTick === 0) return;
    const target = scrollTargetRef.current;
    scrollTargetRef.current = null;
    if (!target) return;
    const el = document.getElementById(target);
    if (!el) return;
    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }, [scrollTick]);

  function buildPayload(
    includeStrategy: boolean,
  ): {
    ok: boolean;
    payload?: LoanPlanRequest;
    message?: string;
    errors?: FieldErrors;
  } {
    const cur = latest.current;
    const errs: FieldErrors = {};

    const balanceClean = cur.inputs.balance.replace(/[₹,\s]/g, "");
    const balanceNum = toNum(cur.inputs.balance);
    if (!balanceClean || !balanceNum) errs.balance = "Enter your outstanding balance.";
    else if (!Number.isFinite(balanceNum) || balanceNum <= 0)
      errs.balance = "Balance must be greater than ₹0.";

    const rateClean = cur.inputs.rate.trim();
    const rateNum = Number(rateClean);
    if (!rateClean) errs.rate = "Enter your annual interest rate.";
    else if (!Number.isFinite(rateNum) || rateNum < 0)
      errs.rate = "Enter a valid annual interest rate.";

    const tenureClean = cur.inputs.tenure.trim();
    const tenureNum = Number(tenureClean);
    if (!tenureClean) errs.tenure = "Enter your remaining tenure.";
    else if (!Number.isFinite(tenureNum) || tenureNum <= 0)
      errs.tenure = "Tenure must be greater than 0 months.";

    const curMonths = computeMonths(cur.inputs);
    if (curMonths < 1 && !errs.tenure) errs.tenure = "Tenure must be at least 1 month.";

    const instalmentClean = cur.inputs.instalment.replace(/[₹,\s]/g, "");
    const instalmentNum = toNum(cur.inputs.instalment);
    if (!instalmentClean || !instalmentNum) {
      errs.instalment = "Enter your current monthly instalment.";
    } else if (!Number.isFinite(instalmentNum) || instalmentNum <= 0) {
      errs.instalment = "Instalment must be greater than ₹0.";
    }

    const emiRaw = cur.emi;
    if (emiRaw != null && !errs.instalment) {
      const emiNum = Number(emiRaw);
      if (Number.isFinite(emiNum) && instalmentNum < emiNum) {
        errs.instalment = "Your instalment must be at least the standard instalment for these loan details.";
      }
    }

    if (Object.keys(errs).length > 0) {
      return { ok: false, errors: errs, message: "Check the highlighted fields and try again." };
    }

    const base = {
      principal: balanceClean,
      annual_interest_rate: rateClean,
      number_of_months: curMonths,
      current_monthly_instalment: instalmentClean,
    };

    if (!includeStrategy) {
      return { ok: true, payload: { ...base, strategy: null } };
    }

    if (cur.mode === "target") {
      return {
        ok: true,
        payload: {
          ...base,
          strategy: {
            target_months: clamp(Math.round(cur.targetMonths) || 1, 1, curMonths),
          },
        },
      };
    }

    const lumpsClean = cur.lumps.map((l) => ({ id: l.id, month: l.month, amount: toNum(l.amount) }));
    if (cur.lumps.length > 0) {
      const lumpInvalid = lumpsClean.some(
        (l) => !Number.isFinite(l.amount) || l.amount <= 0 || l.month < 1 || l.month > curMonths,
      );
      if (lumpInvalid) {
        return {
          ok: false,
          message:
            "One of the one-time payments is outside the loan term or has an invalid amount. Fix it or remove it before continuing.",
        };
      }
    }

    return {
      ok: true,
      payload: {
        ...base,
        strategy: {
          extra_monthly_payment: String(cur.extra),
          lump_sum_events: lumpsClean.map((l) => ({ month: l.month, amount: String(l.amount) })),
        },
      },
    };
  }

  function isStrategyConfigured(): boolean {
    const cur = latest.current;
    if (cur.mode === "target") return cur.targetMonths > 0;
    if (cur.mode === "extra") return cur.extra > 0 || cur.lumps.length > 0;
    return false;
  }

  function hasConfiguredStrategy(payload?: LoanPlanRequest): boolean {
    return Boolean(payload?.strategy) && isStrategyConfigured();
  }

  const handleBankChargeProfileChange = (next: BankChargeProfile) => {
    const previous = bankChargeProfileRef.current;
    const signatureChanged = bankProfileSignature(previous) !== bankProfileSignature(next);
    const staleMessage = next.enabled
      ? BANK_PROFILE_STALE_MESSAGE
      : BANK_CHARGES_DISABLED_STALE_MESSAGE;

    if (!next.enabled || signatureChanged) setBankChargeDateRequired(false);
    invalidatePendingCalculation();
    setUnifiedChargeState((current) => {
      if (current.kind !== "included" && current.kind !== "stale") return current;

      const nextSignature = bankProfileSignature(next);
      if (current.profileSignature === nextSignature && next.enabled) {
        return current.kind === "stale"
          ? {
              kind: "included",
              response: current.response,
              context: current.context,
              profileSignature: current.profileSignature,
            }
          : current;
      }

      if (current.kind === "stale") return { ...current, message: staleMessage };
      return {
        kind: "stale",
        response: current.response,
        context: current.context,
        profileSignature: current.profileSignature,
        message: staleMessage,
      };
    });
    bankChargeProfileRef.current = next;
    setBankChargeProfile(next);
  };

  // Best-effort guidance fetch: surfaces the standard EMI before any plan
  // exists (e.g. Calculate pressed with the instalment field empty). Never
  // surfaces errors — it is a hint, not a blocker.
  const requestEmiHint = () => {
    const cur = latest.current;
    const sig = emiInputSignature(cur.inputs);
    const balanceNum = toNum(cur.inputs.balance);
    const rateNum = Number(cur.inputs.rate.trim());
    const curMonths = computeMonths(cur.inputs);
    if (!Number.isFinite(balanceNum) || balanceNum <= 0) return;
    if (!Number.isFinite(rateNum) || rateNum < 0) return;
    if (curMonths < 1) return;
    void fetchEmi({
      principal: cur.inputs.balance.replace(/[₹,\s]/g, ""),
      annual_interest_rate: cur.inputs.rate.trim(),
      number_of_months: curMonths,
    })
      .then((emi) => {
        setEmiHint(emi);
        setEmiHintSignature(sig);
      })
      .catch(() => {
        // Ignore: guidance is hidden when unavailable.
      });
  };

  async function runPlan(force: boolean, scrollTarget?: string) {
    abortRef.current?.abort();
    const seq = ++seqRef.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const isCurrent = () => seq === seqRef.current && !ctrl.signal.aborted;

    const firstBaseline = force && !hasResultRef.current;
    const showDefaultExample =
      firstBaseline && autoDefaultRef.current && latest.current.mode === "extra" && latest.current.extra > 0;
    // Once a result exists, Calculate refreshes the active scenario instead of
    // falling back to baseline-only. The first run includes the default example
    // so the value of paying extra is visible immediately.
    const includeStrategy =
      !force || (hasResultRef.current && isStrategyConfigured()) || showDefaultExample;
    const built = buildPayload(includeStrategy);
    if (!built.ok) {
      broadcastPending(false);
      if (force) {
        setFieldErrors(built.errors ?? null);
        setError(built.message ? { kind: "validation", message: built.message } : null);
        setStatus("idle");
        const cur = latest.current;
        const instalmentClean = cur.inputs.instalment.replace(/[₹,\s]/g, "");
        if (!instalmentClean && !cur.emi) {
          requestEmiHint();
        }
      }
      return;
    }

    setFieldErrors(null);
    if (force) setError(null);
    broadcastPending(true);
    setStatus(hasResultRef.current ? "updating" : "loading");
    const submittedStrategy = hasConfiguredStrategy(built.payload);
    if (submittedStrategy) {
      // The previous comparison is no longer current until this request wins.
      setStrategyActive(false);
      if (strategyRevealed) setStrategyStale(true);
    }
    // Keep any stale/unavailable notice visible while the new request runs; a
    // successful response replaces it, and generation checks block late ones.

    if (force && !startedRef.current) {
      startedRef.current = true;
      trackEvent("calculator_started");
    }

    try {
      const submitted = cloneLoanPlanRequest(built.payload!);
      const profile = bankChargeProfileRef.current;
      const matchRequest = profile.enabled ? buildProfileMatchRequest(profile) : null;
      let plan: LoanPlanResponse | null = null;
      let nextChargeState: UnifiedChargeState = { kind: "idle" };
      let fallbackMessage: string | null = null;
      let dateRequired = false;
      let matchedContext: ChargePresentationContext | null = null;

      if (!profile.enabled) {
        plan = await fetchLoanPlan(submitted, ctrl.signal);
        if (!isCurrent()) return;
      } else if (!matchRequest) {
        fallbackMessage = MATCH_FALLBACK_MESSAGES.incomplete;
      } else {
        try {
          const matchResponse = await fetchPresetMatch(matchRequest, ctrl.signal);
          if (!isCurrent()) return;
          const outcome = inspectMatchResponse(matchResponse, matchRequest);

          if (outcome.kind !== "ready") {
            dateRequired = outcome.kind === "missing_date";
            fallbackMessage = MATCH_FALLBACK_MESSAGES[outcome.kind];
          } else {
            const matchedRule = outcome.rule;
            matchedContext = outcome.context;
            const chargePayload = buildChargeRequest(submitted, matchedRule);
            if (!chargePayload || !matchedContext) {
              fallbackMessage = MATCH_FALLBACK_MESSAGES.rule_mismatch;
            } else {
              try {
                const chargeResponse = await fetchPlanWithCharges(chargePayload, ctrl.signal);
                if (!isCurrent()) return;
                const correspondsToSelection = chargeResponseMatchesRule(
                  chargeResponse,
                  matchedRule,
                );

                if (correspondsToSelection && availableChargeResponse(chargeResponse)) {
                  plan = chargeResponse.loan_plan;
                  nextChargeState = {
                    kind: "included",
                    response: chargeResponse,
                    context: matchedContext,
                    profileSignature: bankProfileSignature(profile),
                  };
                } else if (correspondsToSelection && chargeResponse.loan_plan) {
                  // A valid plan can still be shown even when the estimate is
                  // unavailable or fails the hardening checks.
                  plan = chargeResponse.loan_plan;
                  nextChargeState = {
                    kind: "unavailable",
                    message: MATCH_FALLBACK_MESSAGES.charge_error,
                  };
                } else {
                  fallbackMessage = MATCH_FALLBACK_MESSAGES.rule_mismatch;
                }
              } catch (err) {
                if (!isCurrent() || isAbortError(err)) return;
                fallbackMessage = MATCH_FALLBACK_MESSAGES.charge_error;
              }
            }
          }
        } catch (err) {
          if (!isCurrent() || isAbortError(err)) return;
          fallbackMessage = MATCH_FALLBACK_MESSAGES.match_error;
        }
      }

      if (fallbackMessage !== null) {
        plan = await fetchLoanPlan(submitted, ctrl.signal);
        if (!isCurrent()) return;
        nextChargeState = {
          kind: "unavailable",
          message: fallbackMessage,
          dateRequired,
        };
      }

      if (!plan) {
        broadcastPending(false);
        setStatus("idle");
        return;
      }
      hasResultRef.current = true;
      setResult(plan);
      setPlanSignature(inputSignature(latest.current.inputs));
      setPlanEmiSignature(emiInputSignature(latest.current.inputs));
      setUnifiedChargeState(nextChargeState);
      setBankChargeDateRequired(
        nextChargeState.kind === "unavailable" && Boolean(nextChargeState.dateRequired),
      );
      setError(null);
      broadcastPending(false);
      setStatus("idle");
      // Only a successful response can establish the displayed strategy as
      // current or enable reveal-gated live updates.
      setStrategyActive(submittedStrategy);
      setStrategyRevealed(submittedStrategy);
      setStrategyStale(false);
      if (showDefaultExample) autoDefaultRef.current = false;
      if (force) {
        trackEvent("baseline_calculated");
        if (submittedStrategy) requestScroll("result-summary");
        else if (firstBaseline) requestScroll("current-plan-card");
        setBadgeFlash(true);
        window.setTimeout(() => setBadgeFlash(false), 500);
      } else {
        trackEvent("savings_calculated", { strategy: latest.current.mode ?? "extra" });
        if (scrollTarget) requestScroll(scrollTarget);
      }
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      const apiError = err as ApiError;
      setError({ kind: apiError.kind, message: apiError.message, status: apiError.status });
      setUnifiedChargeState({ kind: "idle" });
      if (submittedStrategy) {
        setStrategyActive(false);
        if (strategyRevealed) setStrategyStale(true);
      }
      broadcastPending(false);
      setStatus("idle");
    }
  }

  const schedulePlan = (opts: { force?: boolean; debounce?: number; scroll?: string } = {}) => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => void runPlan(opts.force ?? false, opts.scroll),
      opts.debounce ?? 0,
    );
  };

  useEffect(() => {
    calculateHandlerRef.current = () => {
      if (pendingRef.current) return;
      schedulePlan({ force: true, debounce: 0 });
    };
  });

  useEffect(() => {
    const handler = () => calculateHandlerRef.current();
    window.addEventListener("loanpilot:calculate", handler);
    return () => window.removeEventListener("loanpilot:calculate", handler);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      abortRef.current?.abort();
      if (pendingRef.current) {
        pendingRef.current = false;
        window.dispatchEvent(
          new CustomEvent(CALCULATION_STATE_EVENT, { detail: { pending: false } }),
        );
      }
    },
    [],
  );

  const handleInputsChange = (next: LoanInputs) => {
    invalidateCalculationWork();
    setInputs(next);
    setFieldErrors(null);
  };

  const handleModeChange = (next: RepaymentModeOption) => {
    if (next === mode) return;
    autoDefaultRef.current = false;
    invalidateCalculationWork();
    setMode(next);
    trackEvent("strategy_selected", { strategy: next });
    // Selecting a strategy never fabricates a comparison. Keep the configured
    // values for both modes so switching back does not silently erase them.
    setStrategyActive(false);
    setStrategyRevealed(false);
    if (next === "target" && !(targetMonths > 0)) {
      const basis = result?.baseline.number_of_months ?? months;
      setTargetMonths(clamp(basis, 1, months || 1));
    }
  };

  const handleExtraChange = (value: number) => {
    invalidateCalculationWork();
    setExtra(value);
    setPullSlider(false);
    if (strategyRevealed) schedulePlan({ debounce: 300 });
  };

  const handleTargetChange = (value: number) => {
    invalidateCalculationWork();
    setTargetMonths(value);
    if (strategyRevealed) schedulePlan({ debounce: 300 });
  };

  const handleLumpUpsert = (lump: LumpSumDraft) => {
    invalidateCalculationWork();
    const isNew = !lumps.some((l) => l.id === lump.id);
    if (isNew) trackEvent("lump_sum_added");
    setLumps((prev) => {
      const idx = prev.findIndex((l) => l.id === lump.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = lump;
        return copy;
      }
      return [...prev, lump];
    });
    if (strategyRevealed) schedulePlan({ debounce: 250 });
  };

  const handleLumpRemove = (id: string) => {
    invalidateCalculationWork();
    setLumps((prev) => prev.filter((l) => l.id !== id));
    if (strategyRevealed) schedulePlan({ debounce: 250 });
  };

  const onCalculate = () => schedulePlan({ force: true, debounce: 0 });

  const calculateSavings = () => {
    const cur = latest.current;
    const emptyExtra =
      cur.mode === "extra" && cur.extra === 0 && cur.lumps.length === 0;
    if (emptyExtra) {
      // Guide instead of revealing an empty comparison: keep the button in
      // place, nudge the slider into view, and animate its thumb so the user
      // knows where to act next.
      setPullSlider(true);
      requestScroll("extra-slider");
      return;
    }
    // Reveal is owned by runPlan success so a failed request cannot look like
    // a calculated strategy.
    schedulePlan({ debounce: 0, scroll: "result-summary" });
  };

  const stale =
    result !== null && planSignature !== null && planSignature !== inputSignature(inputs);

  const badgeText = (() => {
    if (!result) return "Enter your loan details";
    if (!strategyActive) return "Current plan calculated";
    if (mode === "extra") {
      if (extra > 0) return `Updated with ${formatINR(String(extra), 0)}/mo extra`;
      if (lumps.length > 0)
        return `Updated with ${lumps.length} one-time payment${lumps.length > 1 ? "s" : ""}`;
      return "Plan matches your current loan";
    }
    return `Target payoff: ${targetMonths} months`;
  })();

  const maxMonth = months || 180;
  const clampedTarget = clamp(Math.round(targetMonths) || 1, 1, maxMonth);
  const currentPayoff = result?.baseline.number_of_months ?? null;

  return (
    <main className="mx-auto w-full max-w-[1200px] flex-grow px-4 py-8 md:px-8 md:py-12">
      <section className="mb-12 max-w-3xl">
        <div className="mb-4 inline-flex items-center gap-2 border border-outline-variant bg-surface-container-low px-2.5 py-1">
          <span className="h-1.5 w-1.5 bg-primary-container" aria-hidden="true" />
          <span className="font-label-sm text-label-sm font-semibold uppercase tracking-widest text-primary">
            Loan payoff planner
          </span>
        </div>
        <h1 className="mb-4 font-display-hero text-display-hero tracking-tight text-primary">
          See what paying extra could change.
        </h1>
        <p className="mb-3 font-body-lg text-body-lg leading-relaxed text-on-surface-variant">
          Adjust your monthly payment and see how it could reduce your interest and help you finish
          your loan sooner.
        </p>
        <div className="border-l-2 border-primary-container py-0.5 pl-4">
          <p className="font-body-md text-body-md italic text-tertiary">
            Even a small extra payment can change the balance that interest is calculated on over
            time.
          </p>
        </div>
      </section>

      <div id="workspace" className="mb-16 grid grid-cols-1 items-start gap-8 scroll-mt-24 min-[880px]:grid-cols-12">
        <section className="min-w-0 border border-outline-variant bg-surface-container-lowest p-6 md:p-8 min-[880px]:col-span-6">
          <LoanForm
            inputs={inputs}
            errors={fieldErrors}
            emi={guideEmi}
            onChange={handleInputsChange}
            bankChargeProfile={bankChargeProfile}
            onBankChargeProfileChange={handleBankChargeProfileChange}
            sanctionDateRequired={bankChargeDateRequired}
          />

          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <Button
              variant="primary"
              size="lg"
              id="calc-btn"
              onClick={onCalculate}
              aria-busy={isPending}
            >
              Calculate
            </Button>
            <div className="flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
              <Zap aria-hidden="true" className="text-base text-primary-container" />
              <span>Your current loan and a sample extra-payment plan appear here.</span>
            </div>
          </div>
        </section>

        {!result ? (
          <section className="min-w-0 min-[880px]:col-span-6">
            <ResultsPlaceholder
              status={status}
              error={error}
              badgeText={badgeText}
              badgeFlash={badgeFlash}
              onRetry={onCalculate}
            />
          </section>
        ) : (
          <section className="min-w-0 space-y-6 min-[880px]:col-span-6">
            <CurrentPlanPanel
              result={result}
              tenureMonths={months}
              stale={stale}
              compact={strategyActive}
            />
          </section>
        )}

        {result && (
          <section
            id="strategy-section"
            className="min-w-0 border border-outline-variant bg-surface-container-lowest p-6 md:p-8 min-[880px]:col-span-6"
          >
            <h2 className="font-headline-md text-headline-md tracking-tight text-primary">
              Compare a different plan
            </h2>
            <p className="mb-5 font-body-md text-body-md text-on-surface-variant">
              We've started with ₹5,000 extra a month as an example. Adjust it or choose a payoff month.
            </p>

            <RepaymentMode mode={mode} onModeChange={handleModeChange}>
              <TabsContent value="extra">
                {mode === "extra" ? (
                  <ExtraPaymentSlider
                    value={extra}
                    baseInstalment={result.baseline.monthly_payment}
                    onChange={handleExtraChange}
                    guide={pullSlider}
                  />
                ) : null}
                {mode === "extra" && (
                  <LumpSumEditor
                    lumps={lumps}
                    maxMonth={maxMonth}
                    onUpsert={handleLumpUpsert}
                    onRemove={handleLumpRemove}
                  />
                )}
              </TabsContent>
              <TabsContent value="target">
                {mode === "target" && (
                  <TargetTerm
                    value={clampedTarget}
                    maxMonth={maxMonth}
                    currentPayoff={currentPayoff}
                    onChange={handleTargetChange}
                  />
                )}
              </TabsContent>
            </RepaymentMode>

            {mode !== null && !strategyRevealed && (
              <div>
                <Button
                  variant="primary"
                  size="lg"
                  id="calc-plan-btn"
                  onClick={calculateSavings}
                  aria-busy={isPending}
                >
                  Compare this plan
                </Button>
                <div className="mt-3 flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                  <Zap aria-hidden="true" className="text-base text-primary-container" />
                  <span>We'll compare this plan with your current loan.</span>
                </div>
              </div>
            )}

            {mode !== null && strategyRevealed && (
              <div className="flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                <RefreshCw aria-hidden="true" className="text-base text-primary-container" />
                <span>Your comparison updates as you adjust this plan.</span>
              </div>
            )}
          </section>
        )}

        {result && (
          <section className="min-w-0 space-y-6 min-[880px]:col-span-6">
            <NewPlanPanel
              result={result}
              status={status}
              error={error}
              badgeText={badgeText}
              badgeFlash={badgeFlash}
              mode={mode}
              extra={extra}
              targetMonths={clampedTarget}
              inputs={inputs}
              hasLumps={lumps.length > 0}
              strategyActive={strategyActive}
              strategyStale={strategyStale}
              bankChargeState={unifiedChargeState}
            />
          </section>
        )}
      </div>

      <HowItWorks />

      {result && strategyRevealed && (
        <>
          <div className="h-20 sm:hidden" aria-hidden="true" />
          <MobileSavingsBar comparison={result.comparison} updating={isPending} />
        </>
      )}
    </main>
  );
}