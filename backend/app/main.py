"""Loan Optimizer API.

Thin HTTP layer over the frozen calculation engine. This module never
recomputes financials; it validates the request with Pydantic, delegates to
app.engine.amortization, and shapes the response. Monetary values are
serialized as strings.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.charges import estimate_prepayment_charge
from app.charges.estimate import PrepaymentChargeEstimate
from app.data import build_bank_catalog, load_presets
from app.engine.amortization import (
    LoanResult,
    LumpSumEvent,
    RepaymentStrategy,
    calculate_emi,
    calculate_payment_for_target_term,
    compare_schedules,
    plan_loan,
)
from app.matching import match_presets as match_preset_records
from app.schemas import (
    ApplicabilityConfirmationResponse,
    BankCatalogResponse,
    ChargeEstimateResponse,
    ComparisonResponse,
    EmiRequest,
    EmiResponse,
    LoanPlanRequest,
    LoanPlanResponse,
    LoanResultResponse,
    PlanWithChargesRequest,
    PlanWithChargesResponse,
    PresetBundleResponse,
    PresetMatchRequest,
    PresetMatchResponse,
    PrepaymentRuleRecord,
    ScheduleRowResponse,
    StrategyRequest,
)


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Load and validate local datasets once, before the app serves requests."""
    bundle = load_presets()
    application.state.presets = bundle
    application.state.bank_catalog = build_bank_catalog(bundle)
    yield


app = FastAPI(title="Loan Optimizer API", version="0.1.0", lifespan=lifespan)

# CORS: allow the frontend's development/preview origins. Override with
# FRONTEND_ORIGINS (comma-separated) for the production origin.
DEFAULT_FRONTEND_ORIGINS = ",".join(
    [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ]
)


def _frontend_origins() -> list[str]:
    raw = os.getenv("FRONTEND_ORIGINS") or DEFAULT_FRONTEND_ORIGINS
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_frontend_origins(),
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Accept"],
)


@app.api_route("/health", methods=["GET", "HEAD"])
def health() -> dict[str, str]:
    """Simple liveness probe (GET returns the status; HEAD returns 200)."""
    return {"status": "ok"}


def _loaded_bundle() -> PresetBundleResponse:
    """Return the bundle loaded once at startup, or a clear 503 error."""
    bundle = getattr(app.state, "presets", None)
    if bundle is None:
        raise HTTPException(
            status_code=503,
            detail="Preset dataset has not been loaded during startup",
        )
    return bundle


@app.get("/api/v1/presets", response_model=PresetBundleResponse)
def presets() -> PresetBundleResponse:
    """Return the validated, read-only preset and regulatory bundle.

    Data is loaded from local version-controlled JSON during app startup. This
    endpoint performs no network calls and does not compute prepayment charges.
    """
    return _loaded_bundle()


def _loaded_bank_catalog() -> BankCatalogResponse:
    """Return the catalog derived at startup, or a clear 503 error."""
    catalog = getattr(app.state, "bank_catalog", None)
    if catalog is None:
        raise HTTPException(
            status_code=503,
            detail="Bank catalog has not been loaded during startup",
        )
    return catalog


@app.get("/api/v1/presets/banks", response_model=BankCatalogResponse)
def bank_catalog() -> BankCatalogResponse:
    """Return banks backed by verified, selectable, supported prepayment rules.

    Identity metadata is server-owned version-controlled data. Applicability
    fields are derived from the same validated dataset used by the matcher and
    charge estimator; no financial values are computed here.
    """
    return _loaded_bank_catalog()


@app.post("/api/v1/presets/match", response_model=PresetMatchResponse)
def preset_match(payload: PresetMatchRequest) -> PresetMatchResponse:
    """Return applicability-only matches from the already-loaded dataset.

    This route performs no file reads, network calls, or charge calculations.
    """
    return match_preset_records(_loaded_bundle(), payload)


def _schedule_row(row: dict) -> ScheduleRowResponse:
    """Shape one engine schedule row into the response model (money as str)."""
    return ScheduleRowResponse(
        month=row["month"],
        opening_balance=str(row["opening_balance"]),
        payment=str(row["payment"]),
        interest=str(row["interest"]),
        principal=str(row["principal"]),
        lump_sum=str(row["lump_sum"]),
        closing_balance=str(row["closing_balance"]),
    )


def _loan_result(result: LoanResult) -> LoanResultResponse:
    """Shape an engine LoanResult into the response model (money as str)."""
    return LoanResultResponse(
        monthly_payment=str(result.monthly_payment),
        total_payment=str(result.total_payment),
        total_interest=str(result.total_interest),
        number_of_months=result.number_of_months,
        schedule=[_schedule_row(row) for row in result.schedule],
    )


def _build_strategy(
    strategy: StrategyRequest,
) -> RepaymentStrategy:
    """Turn a validated extra/lump-sum strategy request into an engine strategy.

    Target-term requests never reach here: they are handled in
    :func:`loan_plan` by simulating from the engine-computed required payment.
    """
    return RepaymentStrategy(
        extra_monthly_payment=strategy.extra_monthly_payment,
        lump_sum_events=tuple(
            LumpSumEvent(month=event.month, amount=event.amount)
            for event in strategy.lump_sum_events
        ),
    )


def _reject_target_combination(
    strategy: StrategyRequest,
    number_of_months: int,
) -> None:
    """Enforce the V1 target-term constraints (mutual exclusivity, term bound)."""
    if strategy.extra_monthly_payment != 0:
        raise HTTPException(
            status_code=400,
            detail="target_months cannot be combined with extra_monthly_payment",
        )
    if strategy.lump_sum_events:
        raise HTTPException(
            status_code=400,
            detail="target_months cannot be combined with lump_sum_events",
        )
    if strategy.target_months > number_of_months:
        raise HTTPException(
            status_code=400,
            detail="target_months must not exceed number_of_months",
        )


@app.post("/api/v1/loan/emi", response_model=EmiResponse)
def loan_emi(payload: EmiRequest) -> EmiResponse:
    """Compute the standard EMI for the stated tenure (guidance endpoint).

    Lets the client surface the EMI before a full plan exists (e.g. when the
    instalment field is still empty), without reimplementing the formula.
    """
    try:
        emi = calculate_emi(
            payload.principal,
            payload.annual_interest_rate,
            payload.number_of_months,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return EmiResponse(emi=str(emi))


def _calculate_loan_plan(
    payload: LoanPlanRequest,
) -> tuple[LoanPlanResponse, LoanResult, LoanResult]:
    """Run the existing V1 loan-plan mapping and return both engine results."""
    principal = payload.principal
    annual_interest_rate = payload.annual_interest_rate
    number_of_months = payload.number_of_months
    actual = payload.current_monthly_instalment

    try:
        emi = calculate_emi(
            principal, annual_interest_rate, number_of_months
        )

        # The baseline is simulated from the borrower's actual current
        # instalment when supplied, otherwise from the EMI for the stated
        # tenure. The modeled payoff term may differ from the stated tenure.
        baseline = plan_loan(
            principal,
            annual_interest_rate,
            number_of_months,
            actual_monthly_payment=actual,
        )

        if payload.strategy is None:
            strategy_result = baseline
        elif payload.strategy.target_months is not None:
            _reject_target_combination(payload.strategy, number_of_months)
            required = calculate_payment_for_target_term(
                principal, annual_interest_rate, payload.strategy.target_months
            )
            # A target term is an absolute payment computed by the engine,
            # not an "extra" on top of the current instalment. Simulating
            # from it directly expresses both higher and lower payments
            # honestly.
            strategy_result = plan_loan(
                principal,
                annual_interest_rate,
                number_of_months,
                actual_monthly_payment=required,
            )
        else:
            strategy = _build_strategy(payload.strategy)
            strategy_result = plan_loan(
                principal,
                annual_interest_rate,
                number_of_months,
                strategy=strategy,
                actual_monthly_payment=actual,
            )

        comparison = compare_schedules(baseline, strategy_result)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    response = LoanPlanResponse(
        baseline=_loan_result(baseline),
        strategy=_loan_result(strategy_result),
        comparison=ComparisonResponse(
            interest_saved=str(comparison.interest_saved),
            months_saved=comparison.time_saved_months,
            payment_difference=str(comparison.payment_difference),
        ),
        standard_monthly_instalment=(
            str(emi) if actual is not None else None
        ),
    )
    return response, baseline, strategy_result


@app.post("/api/v1/loan/plan", response_model=LoanPlanResponse)
def loan_plan(payload: LoanPlanRequest) -> LoanPlanResponse:
    """Compute the baseline plan, the requested strategy, and their comparison."""
    response, _, _ = _calculate_loan_plan(payload)
    return response


def _dedupe_codes(codes: list[str]) -> list[str]:
    """Preserve stable reason-code order while removing duplicates."""
    return list(dict.fromkeys(codes))


def _charge_response_from_estimate(
    estimate: PrepaymentChargeEstimate,
) -> ChargeEstimateResponse:
    """Shape a pure estimate into the API response (money as strings)."""
    money = lambda value: None if value is None else str(value)
    return ChargeEstimateResponse(
        status=estimate.status.value,
        charge_basis=(
            None if estimate.charge_basis is None else estimate.charge_basis.value
        ),
        charge_status=(
            None if estimate.charge_status is None else estimate.charge_status.value
        ),
        charge_calculation_scope=estimate.charge_calculation_scope,
        gross_interest_saved=money(estimate.gross_interest_saved),
        prepayment_charge=money(estimate.prepayment_charge),
        tax_status=(
            None if estimate.tax_status is None else estimate.tax_status.value
        ),
        net_savings_before_tax=money(estimate.net_savings_before_tax),
        applied_prepayment_total=money(estimate.applied_prepayment_total),
        reason_codes=[code.value for code in estimate.reason_codes],
    )


def _unavailable_charge_response(reasons: list[str]) -> ChargeEstimateResponse:
    """Return an unavailable charge result with no partial financial figures."""
    return ChargeEstimateResponse(status="unavailable", reason_codes=reasons)


def _resolve_rule_for_charge(
    bundle: PresetBundleResponse,
    payload: PlanWithChargesRequest,
) -> tuple[
    PrepaymentRuleRecord | None,
    ApplicabilityConfirmationResponse,
    list[str],
]:
    """Resolve and re-match exactly one server-side bank prepayment rule."""
    if payload.dataset_version != bundle.dataset_version:
        reasons = ["dataset_version_mismatch"]
        return (
            None,
            ApplicabilityConfirmationResponse(confirmed=False, reason_codes=reasons),
            reasons,
        )

    matches = [
        rule
        for rule in bundle.prepayment_rules.records
        if rule.record_id == payload.rule_record_id
    ]
    if len(matches) > 1:
        reasons = ["ambiguous_rule_resolution"]
        return (
            None,
            ApplicabilityConfirmationResponse(confirmed=False, reason_codes=reasons),
            reasons,
        )

    if not matches:
        if any(
            record.record_id == payload.rule_record_id
            for record in bundle.regulatory.records
        ):
            reason = "regulatory_record_not_bank_rule"
        elif any(
            record.record_id == payload.rule_record_id
            for record in bundle.rates.records
        ):
            reason = "rate_record_not_bank_rule"
        else:
            reason = "rule_record_not_found"
        reasons = [reason]
        return (
            None,
            ApplicabilityConfirmationResponse(confirmed=False, reason_codes=reasons),
            reasons,
        )

    rule = matches[0]

    # Re-run the existing matcher; a client-supplied record ID is never treated
    # as proof that the rule applies to this borrower or loan.
    match_request = PresetMatchRequest(
        borrower_type=payload.borrower_type,
        purpose=payload.purpose,
        loan_product=payload.loan_product,
        interest_type=payload.interest_type,
        sanction_date=payload.sanction_date,
        bank=payload.bank,
    )
    match_result = match_preset_records(bundle, match_request)

    confirmed = [
        record for record in match_result.prepayment_rules if record is rule
    ]
    if len(confirmed) == 1:
        return (
            rule,
            ApplicabilityConfirmationResponse(
                confirmed=True,
                matched_rule_ids=[rule.record_id],
            ),
            [],
        )

    reasons: list[str] = []
    for conditional in match_result.conditional:
        if conditional.record.record_id == rule.record_id:
            reasons.extend(code.value for code in conditional.reason_codes)
    for excluded in match_result.excluded:
        if excluded.record_id == rule.record_id:
            reasons.extend(code.value for code in excluded.reason_codes)
    if not reasons:
        reasons.append("rule_not_confirmed")
    reasons = _dedupe_codes(reasons)

    return (
        None,
        ApplicabilityConfirmationResponse(
            confirmed=False,
            matched_rule_ids=[],
            reason_codes=reasons,
        ),
        reasons,
    )


@app.post(
    "/api/v1/loan/plan-with-charges",
    response_model=PlanWithChargesResponse,
)
def plan_with_charges(payload: PlanWithChargesRequest) -> PlanWithChargesResponse:
    """Return the unchanged V1 loan plan plus a separate charge estimate."""
    bundle = _loaded_bundle()
    rule, applicability, resolution_reasons = _resolve_rule_for_charge(
        bundle, payload
    )
    if rule is None:
        return PlanWithChargesResponse(
            status="unavailable",
            dataset_version=payload.dataset_version,
            selected_rule_record_id=payload.rule_record_id,
            applicability=applicability,
            loan_plan=None,
            charge_estimate=_unavailable_charge_response(resolution_reasons),
            reason_codes=resolution_reasons,
        )

    plan_response, baseline, strategy_result = _calculate_loan_plan(payload)

    try:
        estimate = estimate_prepayment_charge(
            baseline,
            strategy_result,
            rule=rule,
        )
    except Exception as exc:
        # Do not expose internal exceptions or financial locals in an API error.
        raise HTTPException(status_code=500, detail="Charge estimation failed") from exc

    charge_response = _charge_response_from_estimate(estimate)
    return PlanWithChargesResponse(
        status=estimate.status.value,
        dataset_version=payload.dataset_version,
        selected_rule_record_id=payload.rule_record_id,
        applicability=applicability,
        loan_plan=plan_response,
        charge_estimate=charge_response,
        reason_codes=charge_response.reason_codes,
    )