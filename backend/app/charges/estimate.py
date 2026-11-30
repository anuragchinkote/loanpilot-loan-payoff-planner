"""Pure prepayment-charge estimation over an already-resolved bank rule.

Trust boundary:
    The caller must resolve the rule from the loaded dataset by dataset version
    and record ID, re-run applicability matching, and pass exactly one
    ``PrepaymentRuleRecord``. ``selectable=True`` is not proof of applicability:
    borrower, purpose, product, interest type, bank, and sanction-date checks
    are deliberately outside this module. The API layer will own those checks.

    This module only enforces record-level safety that can be checked from the
    rule itself: one bank prepayment rule (not regulatory guidance or a rate),
    ``selectable=True``, ``verification_status=verified``, a supported charge
    basis, and a valid numeric value where required.

Purity:
    No FastAPI, file I/O, network access, logging, or mutation of loan results.
    Charges are assumed to be paid separately in this phase, so the supplied
    strategy schedule, principal, and balances are never changed.

Supported bases:
    ``none`` and ``percent_of_prepaid_amount`` only. Percentage charges are
    calculated once per schedule-month aggregate of applied lump sums, not per
    requested lump-sum event. The engine schedule does not retain requested
    event boundaries.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from enum import Enum
from typing import Literal

from app.engine.amortization import LoanResult
from app.schemas import (
    ChargeBasis,
    PrepaymentRuleRecord,
    RegulatoryDirectionRecord,
    VerificationStatus,
)

_CENT = Decimal("0.01")
_ZERO = Decimal("0")
_HUNDRED = Decimal("100")

SUPPORTED_CHARGE_BASES = frozenset(
    {
        ChargeBasis.NONE,
        ChargeBasis.PERCENT_OF_PREPAID_AMOUNT,
    }
)


class ChargeEstimateStatus(str, Enum):
    """Whether a charge estimate could be produced."""

    AVAILABLE = "available"
    UNAVAILABLE = "unavailable"


class ChargeEstimateReasonCode(str, Enum):
    """Stable reasons why no charge estimate was produced."""

    INVALID_RULE_RESOLUTION = "invalid_rule_resolution"
    AMBIGUOUS_RULE_RESOLUTION = "ambiguous_rule_resolution"
    REGULATORY_RECORD_NOT_BANK_RULE = "regulatory_record_not_bank_rule"
    NOT_SELECTABLE = "not_selectable"
    UNSAFE_VERIFICATION_STATUS = "unsafe_verification_status"
    UNSUPPORTED_CHARGE_BASIS = "unsupported_charge_basis"
    INVALID_CHARGE_SHAPE = "invalid_charge_shape"
    MISSING_CHARGE_VALUE = "missing_charge_value"
    INVALID_CHARGE_VALUE = "invalid_charge_value"
    INVALID_LOAN_RESULTS = "invalid_loan_results"
    INVALID_STRATEGY_SCHEDULE = "invalid_strategy_schedule"


class ChargeResultStatus(str, Enum):
    """How the charge amount was determined."""

    KNOWN_ZERO = "known_zero"
    CALCULATED = "calculated"


class ChargeTaxStatus(str, Enum):
    """Tax treatment is reported as a status, never as an invented amount."""

    NOT_DOCUMENTED = "not_documented"
    NOT_APPLICABLE = "not_applicable"


@dataclass(frozen=True)
class PrepaymentChargeEstimate:
    """Result of estimating a prepayment charge from a resolved bank rule."""

    status: ChargeEstimateStatus
    record_id: str | None
    charge_basis: ChargeBasis | None
    charge_status: ChargeResultStatus | None
    # Present only for calculated percentage charges, so an API layer cannot
    # present the figure as a per-requested-event calculation.
    charge_calculation_scope: Literal["schedule_month_aggregate"] | None
    gross_interest_saved: Decimal | None
    prepayment_charge: Decimal | None
    tax_status: ChargeTaxStatus | None
    net_savings_before_tax: Decimal | None
    applied_prepayment_total: Decimal | None
    reason_codes: tuple[ChargeEstimateReasonCode, ...] = ()


def _quantize_money(value: Decimal) -> Decimal:
    """Quantize a Decimal money value to cents with ROUND_HALF_UP."""
    with localcontext() as context:
        context.prec = 50
        return value.quantize(_CENT, rounding=ROUND_HALF_UP)


def _as_decimal(value: object) -> Decimal | None:
    """Convert a validated Decimal/string/integer, rejecting float and NaN."""
    if isinstance(value, bool):
        return None
    if isinstance(value, Decimal):
        return value if value.is_finite() else None
    if isinstance(value, int):
        return Decimal(value)
    if isinstance(value, str):
        try:
            number = Decimal(value)
        except InvalidOperation:
            return None
        return number if number.is_finite() else None
    return None


def _unavailable(
    reasons: tuple[ChargeEstimateReasonCode, ...],
    record_id: str | None = None,
) -> PrepaymentChargeEstimate:
    """Return an unavailable estimate with no financial figures."""
    return PrepaymentChargeEstimate(
        status=ChargeEstimateStatus.UNAVAILABLE,
        record_id=record_id,
        charge_basis=None,
        charge_status=None,
        charge_calculation_scope=None,
        gross_interest_saved=None,
        prepayment_charge=None,
        tax_status=None,
        net_savings_before_tax=None,
        applied_prepayment_total=None,
        reason_codes=reasons,
    )


def _applied_prepayments(
    strategy: LoanResult,
) -> tuple[Decimal, tuple[Decimal, ...]] | None:
    """Read one aggregate applied lump sum per schedule month.

    The engine stores ``lump_sum`` once per month, summing every lump actually
    applied in that month after capping. This estimator therefore charges once
    per schedule-month aggregate and does not reconstruct requested event
    boundaries. Events after payoff simply do not appear in the schedule and
    are therefore ignored.
    """
    total = Decimal("0")
    monthly_amounts: list[Decimal] = []

    for row in strategy.schedule:
        raw = row.get("lump_sum") if isinstance(row, dict) else None
        applied = _as_decimal(raw)
        if applied is None or applied < _ZERO:
            return None
        if applied == _ZERO:
            continue
        total += applied
        monthly_amounts.append(applied)

    return total, tuple(monthly_amounts)


def _monthly_charge(
    monthly_applied: Decimal,
    percentage: Decimal,
) -> Decimal:
    """Round one schedule-month charge to cents before the caller sums them."""
    with localcontext() as context:
        context.prec = 50
        charge = monthly_applied * percentage / _HUNDRED
        return charge.quantize(_CENT, rounding=ROUND_HALF_UP)


def estimate_prepayment_charge(
    baseline: LoanResult,
    strategy: LoanResult,
    *,
    rule: object,
) -> PrepaymentChargeEstimate:
    """Estimate a prepayment charge for one server-resolved bank rule.

    No percentage, basis, tax rate, or other charge input is accepted from the
    caller. Every charge value comes from ``rule.charge`` in the validated
    dataset record. Percentages are applied to schedule-month aggregates, not
    to reconstructed requested events.
    """
    if isinstance(rule, (list, tuple, set, frozenset)):
        code = (
            ChargeEstimateReasonCode.AMBIGUOUS_RULE_RESOLUTION
            if len(rule) != 1
            else ChargeEstimateReasonCode.INVALID_RULE_RESOLUTION
        )
        return _unavailable((code,))

    if isinstance(rule, RegulatoryDirectionRecord):
        return _unavailable(
            (ChargeEstimateReasonCode.REGULATORY_RECORD_NOT_BANK_RULE,),
            rule.record_id,
        )

    if not isinstance(rule, PrepaymentRuleRecord):
        return _unavailable((ChargeEstimateReasonCode.INVALID_RULE_RESOLUTION,))

    if not isinstance(baseline, LoanResult) or not isinstance(strategy, LoanResult):
        return _unavailable(
            (ChargeEstimateReasonCode.INVALID_LOAN_RESULTS,), rule.record_id
        )

    reasons: list[ChargeEstimateReasonCode] = []
    if not rule.selectable:
        reasons.append(ChargeEstimateReasonCode.NOT_SELECTABLE)
    if rule.provenance.verification_status != VerificationStatus.VERIFIED:
        reasons.append(ChargeEstimateReasonCode.UNSAFE_VERIFICATION_STATUS)

    basis = rule.charge.basis
    if basis not in SUPPORTED_CHARGE_BASES:
        reasons.append(ChargeEstimateReasonCode.UNSUPPORTED_CHARGE_BASIS)

    percentage: Decimal | None = None
    if basis is ChargeBasis.NONE and rule.charge.value is not None:
        reasons.append(ChargeEstimateReasonCode.INVALID_CHARGE_SHAPE)
    elif basis is ChargeBasis.PERCENT_OF_PREPAID_AMOUNT:
        raw_value = rule.charge.value
        if raw_value is None:
            reasons.append(ChargeEstimateReasonCode.MISSING_CHARGE_VALUE)
        else:
            percentage = _as_decimal(raw_value)
            # Reject rather than cap a nonsensical >100% charge on the amount
            # prepaid. Exactly 100% remains valid.
            if (
                percentage is None
                or percentage < _ZERO
                or percentage > _HUNDRED
            ):
                reasons.append(ChargeEstimateReasonCode.INVALID_CHARGE_VALUE)

    if reasons:
        return _unavailable(tuple(reasons), rule.record_id)

    applied_info = _applied_prepayments(strategy)
    if applied_info is None:
        return _unavailable(
            (ChargeEstimateReasonCode.INVALID_STRATEGY_SCHEDULE,), rule.record_id
        )
    applied_total, monthly_applied_amounts = applied_info

    baseline_interest = _as_decimal(baseline.total_interest)
    strategy_interest = _as_decimal(strategy.total_interest)
    if baseline_interest is None or strategy_interest is None:
        return _unavailable(
            (ChargeEstimateReasonCode.INVALID_LOAN_RESULTS,), rule.record_id
        )

    gross_interest_saved = _quantize_money(
        baseline_interest - strategy_interest
    )

    charge_calculation_scope: Literal["schedule_month_aggregate"] | None = None
    if basis is ChargeBasis.NONE:
        prepayment_charge = _quantize_money(_ZERO)
        charge_status = ChargeResultStatus.KNOWN_ZERO
        tax_status = ChargeTaxStatus.NOT_APPLICABLE
    else:
        assert percentage is not None
        prepayment_charge = sum(
            (
                _monthly_charge(monthly_applied, percentage)
                for monthly_applied in monthly_applied_amounts
            ),
            Decimal("0.00"),
        )
        prepayment_charge = _quantize_money(prepayment_charge)
        charge_status = ChargeResultStatus.CALCULATED
        charge_calculation_scope = "schedule_month_aggregate"
        tax_status = ChargeTaxStatus.NOT_DOCUMENTED

    return PrepaymentChargeEstimate(
        status=ChargeEstimateStatus.AVAILABLE,
        record_id=rule.record_id,
        charge_basis=basis,
        charge_status=charge_status,
        charge_calculation_scope=charge_calculation_scope,
        gross_interest_saved=gross_interest_saved,
        prepayment_charge=prepayment_charge,
        tax_status=tax_status,
        net_savings_before_tax=_quantize_money(
            gross_interest_saved - prepayment_charge
        ),
        applied_prepayment_total=_quantize_money(applied_total),
        reason_codes=(),
    )
