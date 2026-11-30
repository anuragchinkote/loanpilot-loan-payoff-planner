"""Tests for the pure prepayment-charge estimator.

Percentage charges are asserted per schedule-month aggregate, not per
requested lump-sum event.
"""

from __future__ import annotations

from copy import deepcopy
from decimal import Decimal, ROUND_HALF_UP

import pytest

from app.charges import estimate_prepayment_charge
from app.charges.estimate import (
    ChargeEstimateReasonCode,
    ChargeEstimateStatus,
    ChargeResultStatus,
    ChargeTaxStatus,
)
from app.data import load_presets
from app.engine.amortization import (
    LoanResult,
    LumpSumEvent,
    RepaymentStrategy,
    plan_loan,
)
from app.schemas import ChargeBasis, ChargeValue, VerificationStatus

BASELINE = {
    "principal": "500000",
    "annual_interest_rate": "10",
    "number_of_months": 120,
}

_BUNDLE = load_presets()
_RULES = {record.record_id: record for record in _BUNDLE.prepayment_rules.records}

FLOATING_NONE_RULE = _RULES["icici_floating_home_loans_nil_2026_01_01"]
FIXED_TWO_PERCENT_RULE = _RULES["icici_fixed_home_loans_two_percent_2026_01_01"]
SBI_UNKNOWN_RULE = _RULES["sbi_regular_home_loan_no_penalty_unknown_effective_date"]
HDFC_CONFLICT_RULE = _RULES["hdfc_home_loan_prepayment_conflict"]
RBI_REGULATORY_RECORD = _BUNDLE.regulatory.records[0]


def _cents(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _expected_two_percent(applied: Decimal) -> Decimal:
    return _cents(applied * Decimal("2") / Decimal("100"))


def _schedule_row(month: int, lump_sum: Decimal) -> dict[str, Decimal | int]:
    return {
        "month": month,
        "opening_balance": Decimal("1000.00"),
        "payment": Decimal("0.00"),
        "interest": Decimal("0.00"),
        "principal": lump_sum,
        "lump_sum": lump_sum,
        "closing_balance": Decimal("0.00"),
    }


def _manual_result(
    total_interest: str,
    schedule: list[dict[str, Decimal | int]],
) -> LoanResult:
    return LoanResult(
        monthly_payment=Decimal("100.00"),
        total_payment=Decimal("1000.00"),
        total_interest=Decimal(total_interest),
        number_of_months=len(schedule),
        schedule=schedule,
    )


def _baseline() -> LoanResult:
    return plan_loan(**BASELINE)


def _lumped(events: tuple[LumpSumEvent, ...]) -> LoanResult:
    return plan_loan(**BASELINE, strategy=RepaymentStrategy(lump_sum_events=events))


def _unavailable_reason(estimate, expected: ChargeEstimateReasonCode) -> None:
    assert estimate.status is ChargeEstimateStatus.UNAVAILABLE
    assert expected in estimate.reason_codes
    assert estimate.charge_calculation_scope is None
    assert estimate.gross_interest_saved is None
    assert estimate.prepayment_charge is None
    assert estimate.tax_status is None
    assert estimate.net_savings_before_tax is None


# ---------------------------------------------------------------------------
# Available estimates
# ---------------------------------------------------------------------------


def test_verified_none_rule_returns_known_zero_charge():
    baseline = _baseline()
    strategy = _lumped((LumpSumEvent(12, Decimal("100000")),))

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FLOATING_NONE_RULE)

    assert estimate.status is ChargeEstimateStatus.AVAILABLE
    assert estimate.record_id == FLOATING_NONE_RULE.record_id
    assert estimate.charge_basis is ChargeBasis.NONE
    assert estimate.charge_status is ChargeResultStatus.KNOWN_ZERO
    assert estimate.charge_calculation_scope is None
    assert estimate.prepayment_charge == Decimal("0.00")
    assert estimate.tax_status is ChargeTaxStatus.NOT_APPLICABLE
    assert estimate.gross_interest_saved == (
        baseline.total_interest - strategy.total_interest
    )
    assert estimate.net_savings_before_tax == estimate.gross_interest_saved
    assert estimate.reason_codes == ()


def test_verified_two_percent_rule_uses_applied_prepayments():
    baseline = _baseline()
    strategy = _lumped((LumpSumEvent(12, Decimal("100000")),))

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    gross = baseline.total_interest - strategy.total_interest
    assert estimate.status is ChargeEstimateStatus.AVAILABLE
    assert estimate.record_id == FIXED_TWO_PERCENT_RULE.record_id
    assert estimate.charge_basis is ChargeBasis.PERCENT_OF_PREPAID_AMOUNT
    assert estimate.charge_status is ChargeResultStatus.CALCULATED
    assert estimate.charge_calculation_scope == "schedule_month_aggregate"
    assert estimate.applied_prepayment_total == Decimal("100000.00")
    assert estimate.prepayment_charge == Decimal("2000.00")
    assert estimate.tax_status is ChargeTaxStatus.NOT_DOCUMENTED
    assert not hasattr(estimate, "tax")
    assert estimate.gross_interest_saved == gross
    assert estimate.net_savings_before_tax == gross - Decimal("2000.00")


def test_multiple_lump_sum_events_are_summed():
    baseline = _baseline()
    strategy = _lumped(
        (
            LumpSumEvent(12, Decimal("100000")),
            LumpSumEvent(24, Decimal("50000")),
        )
    )

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    assert estimate.applied_prepayment_total == Decimal("150000.00")
    assert estimate.prepayment_charge == Decimal("3000.00")
    assert estimate.net_savings_before_tax == (
        estimate.gross_interest_saved - Decimal("3000.00")
    )


def test_oversized_lump_sum_uses_applied_amount_not_requested_amount():
    strategy = plan_loan(
        "100000",
        "10",
        12,
        strategy=RepaymentStrategy(lump_sum_events=(LumpSumEvent(1, 10_000_000),)),
    )
    baseline = plan_loan("100000", "10", 12)

    applied = strategy.schedule[0]["lump_sum"]
    assert 0 < applied < Decimal("10000000")

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    assert estimate.applied_prepayment_total == applied
    assert estimate.prepayment_charge == _expected_two_percent(applied)
    assert estimate.prepayment_charge < Decimal("200000.00")


def test_zero_applied_lump_sum_produces_no_charge():
    baseline = _baseline()
    strategy = _lumped((LumpSumEvent(12, Decimal("0")),))
    assert strategy.schedule == baseline.schedule

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    assert estimate.status is ChargeEstimateStatus.AVAILABLE
    assert estimate.applied_prepayment_total == Decimal("0.00")
    assert estimate.prepayment_charge == Decimal("0.00")
    assert estimate.gross_interest_saved == Decimal("0.00")
    assert estimate.net_savings_before_tax == Decimal("0.00")


def test_events_after_payoff_are_ignored():
    strategy = plan_loan(
        "100000",
        "10",
        12,
        strategy=RepaymentStrategy(
            lump_sum_events=(
                LumpSumEvent(1, 10_000_000),
                LumpSumEvent(6, Decimal("50000")),
            )
        ),
    )
    baseline = plan_loan("100000", "10", 12)

    assert [row["month"] for row in strategy.schedule] == [1]

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    applied = strategy.schedule[0]["lump_sum"]
    assert estimate.applied_prepayment_total == applied
    assert estimate.prepayment_charge == _expected_two_percent(applied)


def test_each_schedule_month_charge_is_rounded_half_up_before_summing():
    # Each row is one schedule month, not one requested event. 0.25 applied in
    # a month at 2% is 0.005, which rounds to 0.01. Three months must produce
    # 0.03, not 0.02 from summing before rounding.
    schedule = [
        _schedule_row(1, Decimal("0.25")),
        _schedule_row(2, Decimal("0.25")),
        _schedule_row(3, Decimal("0.25")),
    ]
    baseline = _manual_result("100.00", [])
    strategy = _manual_result("90.00", schedule)

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    assert estimate.prepayment_charge == Decimal("0.03")
    assert estimate.gross_interest_saved == Decimal("10.00")
    assert estimate.net_savings_before_tax == Decimal("9.97")


def test_same_month_lumps_are_charged_once_on_schedule_month_aggregate():
    baseline = _baseline()
    strategy = _lumped(
        (
            LumpSumEvent(12, Decimal("0.25")),
            LumpSumEvent(12, Decimal("0.25")),
        )
    )

    applied_rows = [
        row for row in strategy.schedule if row["lump_sum"] != Decimal("0")
    ]
    assert len(applied_rows) == 1
    assert applied_rows[0]["month"] == 12
    assert applied_rows[0]["lump_sum"] == Decimal("0.50")

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    assert estimate.charge_calculation_scope == "schedule_month_aggregate"
    assert estimate.applied_prepayment_total == Decimal("0.50")
    # One 0.50 aggregate at 2% rounds once to 0.01. It is deliberately not
    # 0.02 from rounding two requested 0.25 events separately.
    assert estimate.prepayment_charge == Decimal("0.01")
    assert estimate.prepayment_charge != Decimal("0.02")


def test_negative_gross_savings_are_not_clamped_to_zero():
    baseline = _baseline()
    strategy = plan_loan(**BASELINE, actual_monthly_payment="6000")
    assert strategy.total_interest > baseline.total_interest

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FLOATING_NONE_RULE)

    assert estimate.gross_interest_saved < Decimal("0.00")
    assert estimate.net_savings_before_tax == estimate.gross_interest_saved
    assert estimate.net_savings_before_tax < Decimal("0.00")


def test_charge_can_exceed_gross_interest_saved():
    baseline = plan_loan("100000", "10", 12)
    strategy = plan_loan(
        "100000",
        "10",
        12,
        strategy=RepaymentStrategy(lump_sum_events=(LumpSumEvent(11, 100000),)),
    )

    estimate = estimate_prepayment_charge(baseline, strategy, rule=FIXED_TWO_PERCENT_RULE)

    assert estimate.gross_interest_saved > Decimal("0.00")
    assert estimate.prepayment_charge > estimate.gross_interest_saved
    assert estimate.net_savings_before_tax < Decimal("0.00")
    assert estimate.net_savings_before_tax == (
        estimate.gross_interest_saved - estimate.prepayment_charge
    )


# ---------------------------------------------------------------------------
# Unavailable estimates and record-level safety
# ---------------------------------------------------------------------------


def test_non_selectable_verified_rule_is_unavailable():
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"selectable": False})
    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, ChargeEstimateReasonCode.NOT_SELECTABLE)


@pytest.mark.parametrize(
    "status",
    [
        VerificationStatus.UNKNOWN,
        VerificationStatus.VERSION_CONFLICT,
        VerificationStatus.INDICATIVE,
    ],
)
def test_unverified_statuses_are_unavailable_even_when_selectable(status):
    provenance = FIXED_TWO_PERCENT_RULE.provenance.model_copy(
        update={"verification_status": status}
    )
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"provenance": provenance})
    assert rule.selectable is True

    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, ChargeEstimateReasonCode.UNSAFE_VERIFICATION_STATUS)


@pytest.mark.parametrize(
    "record_id",
    [
        "sbi_regular_home_loan_no_penalty_unknown_effective_date",
        "hdfc_home_loan_prepayment_conflict",
    ],
)
def test_current_non_selectable_dataset_records_are_unavailable(record_id: str):
    rule = _RULES[record_id]
    assert rule.selectable is False

    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)

    _unavailable_reason(estimate, ChargeEstimateReasonCode.NOT_SELECTABLE)
    assert ChargeEstimateReasonCode.UNSAFE_VERIFICATION_STATUS in estimate.reason_codes


def test_regulatory_record_is_rejected_as_bank_rule():
    estimate = estimate_prepayment_charge(
        _baseline(), _baseline(), rule=RBI_REGULATORY_RECORD
    )
    _unavailable_reason(
        estimate, ChargeEstimateReasonCode.REGULATORY_RECORD_NOT_BANK_RULE
    )


def test_missing_percentage_value_is_unavailable():
    broken_charge = FIXED_TWO_PERCENT_RULE.charge.model_copy(update={"value": None})
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"charge": broken_charge})

    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, ChargeEstimateReasonCode.MISSING_CHARGE_VALUE)


def test_invalid_percentage_value_is_unavailable():
    broken_charge = FIXED_TWO_PERCENT_RULE.charge.model_copy(update={"value": "NaN"})
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"charge": broken_charge})

    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, ChargeEstimateReasonCode.INVALID_CHARGE_VALUE)


def test_percentage_above_one_hundred_is_unavailable():
    charge = FIXED_TWO_PERCENT_RULE.charge.model_copy(update={"value": "100.01"})
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"charge": charge})

    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, ChargeEstimateReasonCode.INVALID_CHARGE_VALUE)


def test_percentage_at_one_hundred_is_valid_upper_bound():
    charge = FIXED_TWO_PERCENT_RULE.charge.model_copy(update={"value": "100"})
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"charge": charge})
    baseline = _baseline()
    strategy = _lumped((LumpSumEvent(12, Decimal("100000")),))

    estimate = estimate_prepayment_charge(baseline, strategy, rule=rule)

    assert estimate.status is ChargeEstimateStatus.AVAILABLE
    assert estimate.charge_calculation_scope == "schedule_month_aggregate"
    assert estimate.prepayment_charge == Decimal("100000.00")


@pytest.mark.parametrize(
    "basis, value",
    [
        (ChargeBasis.PERCENT_OF_OUTSTANDING_AMOUNT, "1"),
        (ChargeBasis.FLAT_AMOUNT, "100"),
        (ChargeBasis.BANK_POLICY, None),
        (ChargeBasis.UNKNOWN, None),
    ],
)
def test_unsupported_charge_bases_are_unavailable(basis, value):
    charge = ChargeValue(
        basis=basis,
        value=value,
        description="Unsupported in this phase.",
    )
    rule = FIXED_TWO_PERCENT_RULE.model_copy(update={"charge": charge})

    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, ChargeEstimateReasonCode.UNSUPPORTED_CHARGE_BASIS)


@pytest.mark.parametrize(
    "rule, expected",
    [
        (
            None,
            ChargeEstimateReasonCode.INVALID_RULE_RESOLUTION,
        ),
        (
            (FIXED_TWO_PERCENT_RULE, FLOATING_NONE_RULE),
            ChargeEstimateReasonCode.AMBIGUOUS_RULE_RESOLUTION,
        ),
        (
            [FIXED_TWO_PERCENT_RULE],
            ChargeEstimateReasonCode.INVALID_RULE_RESOLUTION,
        ),
        (
            "not-a-rule",
            ChargeEstimateReasonCode.INVALID_RULE_RESOLUTION,
        ),
    ],
)
def test_invalid_or_ambiguous_rule_resolution_is_unavailable(rule, expected):
    estimate = estimate_prepayment_charge(_baseline(), _baseline(), rule=rule)
    _unavailable_reason(estimate, expected)


# ---------------------------------------------------------------------------
# Purity and regression safety
# ---------------------------------------------------------------------------


def test_estimator_does_not_mutate_inputs_or_amortization_behavior():
    baseline = _baseline()
    strategy = _lumped((LumpSumEvent(12, Decimal("100000")),))
    rule = FIXED_TWO_PERCENT_RULE

    baseline_snapshot = deepcopy(baseline)
    strategy_snapshot = deepcopy(strategy)
    rule_snapshot = deepcopy(rule)

    estimate = estimate_prepayment_charge(baseline, strategy, rule=rule)
    assert estimate.status is ChargeEstimateStatus.AVAILABLE

    assert baseline == baseline_snapshot
    assert strategy == strategy_snapshot
    assert rule == rule_snapshot

    # The engine's established behavior remains exactly as before.
    fresh = _baseline()
    assert fresh.schedule[0] == {
        "month": 1,
        "opening_balance": Decimal("500000.00"),
        "payment": Decimal("6607.54"),
        "interest": Decimal("4166.67"),
        "principal": Decimal("2440.87"),
        "lump_sum": Decimal("0.00"),
        "closing_balance": Decimal("497559.13"),
    }
