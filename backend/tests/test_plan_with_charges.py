"""Tests for the additive plan-with-charges API."""

from __future__ import annotations

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.main import app

FIXED_RULE_ID = "icici_fixed_home_loans_two_percent_2026_01_01"
FLOATING_RULE_ID = "icici_floating_home_loans_nil_2026_01_01"
SBI_UNKNOWN_RULE_ID = "sbi_regular_home_loan_no_penalty_unknown_effective_date"
HDFC_CONFLICT_RULE_ID = "hdfc_home_loan_prepayment_conflict"
RBI_RECORD_ID = "rbi_floating_individual_non_business_no_charge"

CHARGE_FIELDS = (
    "gross_interest_saved",
    "prepayment_charge",
    "net_savings_before_tax",
    "applied_prepayment_total",
)

FINANCIAL_PAYLOAD = {
    "principal": "500000",
    "annual_interest_rate": "10",
    "number_of_months": 120,
}


def _payload(**overrides):
    payload = {
        **FINANCIAL_PAYLOAD,
        "borrower_type": "individual",
        "purpose": "non_business",
        "loan_product": "home_loan",
        "interest_type": "fixed",
        "sanction_date": "2026-02-01",
        "bank": "ICICI Bank",
        "rule_record_id": FIXED_RULE_ID,
        "dataset_version": "v1",
    }
    payload.update(overrides)
    return payload


def _post(client: TestClient, **overrides):
    return client.post("/api/v1/loan/plan-with-charges", json=_payload(**overrides))


def _forbid_loan_calculation(monkeypatch) -> None:
    def fail(*args, **kwargs):
        raise AssertionError("loan calculation ran before validation")

    monkeypatch.setattr(main_module, "_calculate_loan_plan", fail)


def _assert_unavailable(data: dict) -> None:
    assert data["status"] == "unavailable"
    assert data["applicability"]["confirmed"] is False
    charge = data["charge_estimate"]
    assert charge["status"] == "unavailable"
    for field in CHARGE_FIELDS:
        assert charge[field] is None
    assert charge["tax_status"] is None
    assert charge["charge_calculation_scope"] is None
    assert "net_savings" not in charge
    assert data["loan_plan"] is None
    assert data["reason_codes"]
    assert data["reason_codes"] == charge["reason_codes"]


# ---------------------------------------------------------------------------
# Valid estimates
# ---------------------------------------------------------------------------


def test_valid_verified_icici_floating_none_rule():
    with TestClient(app) as client:
        response = _post(
            client,
            interest_type="floating",
            rule_record_id=FLOATING_RULE_ID,
            strategy={
                "lump_sum_events": [{"month": 12, "amount": "100000"}]
            },
        )

    assert response.status_code == 200
    data = response.json()
    assert set(data) == {
        "status",
        "dataset_version",
        "selected_rule_record_id",
        "applicability",
        "loan_plan",
        "charge_estimate",
        "reason_codes",
    }
    assert data["status"] == "available"
    assert data["dataset_version"] == "v1"
    assert data["selected_rule_record_id"] == FLOATING_RULE_ID
    assert data["applicability"] == {
        "confirmed": True,
        "matched_rule_ids": [FLOATING_RULE_ID],
        "reason_codes": [],
    }
    assert data["reason_codes"] == []

    charge = data["charge_estimate"]
    assert charge["status"] == "available"
    assert charge["charge_basis"] == "none"
    assert charge["charge_status"] == "known_zero"
    assert charge["charge_calculation_scope"] is None
    assert charge["prepayment_charge"] == "0.00"
    assert charge["tax_status"] == "not_applicable"
    assert charge["net_savings_before_tax"] == charge["gross_interest_saved"]


def test_valid_verified_icici_fixed_percentage_rule():
    with TestClient(app) as client:
        response = _post(
            client,
            strategy={"lump_sum_events": [{"month": 12, "amount": "100000"}]},
        )

    assert response.status_code == 200
    data = response.json()
    charge = data["charge_estimate"]

    assert data["status"] == "available"
    assert data["applicability"]["confirmed"] is True
    assert data["applicability"]["matched_rule_ids"] == [FIXED_RULE_ID]
    assert charge["status"] == "available"
    assert charge["charge_basis"] == "percent_of_prepaid_amount"
    assert charge["charge_status"] == "calculated"
    assert charge["charge_calculation_scope"] == "schedule_month_aggregate"
    assert charge["applied_prepayment_total"] == "100000.00"
    assert charge["prepayment_charge"] == "2000.00"
    assert charge["tax_status"] == "not_documented"
    assert charge["gross_interest_saved"] == data["loan_plan"]["comparison"][
        "interest_saved"
    ]
    assert Decimal(charge["net_savings_before_tax"]) == Decimal(
        charge["gross_interest_saved"]
    ) - Decimal("2000.00")


# ---------------------------------------------------------------------------
# Rule resolution and applicability failures
# ---------------------------------------------------------------------------


def test_missing_rule_id_is_schema_error():
    payload = _payload()
    payload.pop("rule_record_id")

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/loan/plan-with-charges", json=payload
        )

    assert response.status_code == 422


def test_missing_bank_is_schema_error(monkeypatch):
    _forbid_loan_calculation(monkeypatch)
    payload = _payload()
    payload.pop("bank")

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/loan/plan-with-charges", json=payload
        )

    assert response.status_code == 422


def test_null_bank_is_schema_error():
    with TestClient(app) as client:
        response = _post(client, bank=None)

    assert response.status_code == 422


@pytest.mark.parametrize("bank", ["", "   "])
def test_blank_bank_is_schema_error(bank: str):
    with TestClient(app) as client:
        response = _post(client, bank=bank)

    assert response.status_code == 422


def test_correct_bank_with_different_capitalization_is_accepted():
    with TestClient(app) as client:
        response = _post(
            client,
            bank="icici bank",
            strategy={"lump_sum_events": [{"month": 12, "amount": "100000"}]},
        )

    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "available"
    assert data["applicability"]["confirmed"] is True
    assert data["applicability"]["matched_rule_ids"] == [FIXED_RULE_ID]
    assert data["charge_estimate"]["charge_calculation_scope"] == (
        "schedule_month_aggregate"
    )
    assert data["charge_estimate"]["prepayment_charge"] == "2000.00"


def test_different_bank_is_unavailable_without_charge_figures():
    with TestClient(app) as client:
        response = _post(client, bank="HDFC Bank")

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert "bank_filter_mismatch" in data["reason_codes"]


def test_presets_match_still_allows_omitted_bank():
    payload = {
        "borrower_type": "individual",
        "purpose": "non_business",
        "loan_product": "home_loan",
        "interest_type": "fixed",
        "sanction_date": "2026-02-01",
    }

    with TestClient(app) as client:
        response = client.post("/api/v1/presets/match", json=payload)

    assert response.status_code == 200
    data = response.json()
    assert data["filters"]["bank"] is None
    assert FIXED_RULE_ID in [
        record["record_id"] for record in data["prepayment_rules"]
    ]


def test_duplicate_rule_id_is_unavailable():
    with TestClient(app) as client:
        duplicated = client.app.state.presets.model_copy(deep=True)
        original = duplicated.prepayment_rules.records[1]
        duplicated.prepayment_rules.records.append(original.model_copy(deep=True))
        client.app.state.presets = duplicated

        response = _post(client)

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert "ambiguous_rule_resolution" in data["reason_codes"]


@pytest.mark.parametrize("dataset_version", ["v0", "v2", "v9"])
def test_unknown_or_stale_dataset_version_is_unavailable(dataset_version: str):
    with TestClient(app) as client:
        response = _post(client, dataset_version=dataset_version)

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert data["reason_codes"] == ["dataset_version_mismatch"]


def test_regulatory_record_cannot_be_used_as_bank_rule():
    with TestClient(app) as client:
        response = _post(client, rule_record_id=RBI_RECORD_ID)

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert data["reason_codes"] == ["regulatory_record_not_bank_rule"]


@pytest.mark.parametrize(
    "rule_record_id",
    [SBI_UNKNOWN_RULE_ID, HDFC_CONFLICT_RULE_ID],
)
def test_non_selectable_and_non_verified_rules_are_unavailable(rule_record_id: str):
    with TestClient(app) as client:
        response = _post(client, rule_record_id=rule_record_id)

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert "not_selectable" in data["reason_codes"]
    assert "unsafe_verification_status" in data["reason_codes"]


@pytest.mark.parametrize(
    "overrides, expected_reason",
    [
        ({"interest_type": "floating"}, "interest_type_mismatch"),
        ({"loan_product": "business_loans"}, "loan_product_mismatch"),
        ({"borrower_type": "micro_small_enterprise"}, "borrower_type_mismatch"),
    ],
)
def test_rule_that_does_not_match_is_unavailable(overrides, expected_reason: str):
    with TestClient(app) as client:
        response = _post(client, **overrides)

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert expected_reason in data["reason_codes"]


def test_missing_sanction_date_is_unavailable_when_required():
    payload = _payload()
    payload.pop("sanction_date")

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/loan/plan-with-charges", json=payload
        )

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert data["reason_codes"] == ["missing_sanction_date"]


def test_out_of_range_sanction_date_is_unavailable():
    with TestClient(app) as client:
        response = _post(client, sanction_date="2025-12-01")

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert data["reason_codes"] == ["sanction_date_outside_range"]


# ---------------------------------------------------------------------------
# Client-supplied authoritative values are rejected
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "field, value",
    [
        ("charge_percentage", "5"),
        ("charge_basis", "percent_of_prepaid_amount"),
        ("charge_amount", "100"),
        ("tax_amount", "0"),
    ],
)
def test_client_cannot_supply_charge_values(field: str, value: str):
    with TestClient(app) as client:
        response = _post(client, **{field: value})

    assert response.status_code == 422


@pytest.mark.parametrize(
    "field, value",
    [
        ("rule_charge_value", "99"),
        ("rule_verification_status", "verified"),
        ("server_rule", {"charge": {"value": "0"}}),
    ],
)
def test_client_cannot_override_server_rule_values(field: str, value):
    with TestClient(app) as client:
        response = _post(client, **{field: value})

    assert response.status_code == 422


# ---------------------------------------------------------------------------
# Loan-plan reuse and charge separation
# ---------------------------------------------------------------------------


def test_loan_plan_result_matches_existing_endpoint():
    strategy = {"lump_sum_events": [{"month": 12, "amount": "100000"}]}
    with TestClient(app) as client:
        plan = client.post("/api/v1/loan/plan", json={**FINANCIAL_PAYLOAD, "strategy": strategy})
        charged = _post(client, strategy=strategy)

    assert plan.status_code == 200
    assert charged.status_code == 200
    assert charged.json()["loan_plan"] == plan.json()


def test_existing_actual_monthly_instalment_behavior_is_preserved():
    financial = {**FINANCIAL_PAYLOAD, "current_monthly_instalment": "8000"}
    with TestClient(app) as client:
        plan = client.post("/api/v1/loan/plan", json=financial)
        charged = _post(client, current_monthly_instalment="8000")

    assert plan.status_code == 200
    assert charged.status_code == 200
    assert charged.json()["loan_plan"] == plan.json()
    assert charged.json()["loan_plan"]["standard_monthly_instalment"] is not None


def test_charges_are_separate_from_schedule_and_balance():
    strategy = {"lump_sum_events": [{"month": 12, "amount": "100000"}]}
    with TestClient(app) as client:
        plan = client.post("/api/v1/loan/plan", json={**FINANCIAL_PAYLOAD, "strategy": strategy})
        charged = _post(client, strategy=strategy)

    charge = charged.json()["charge_estimate"]
    assert "charge" not in charged.json()["loan_plan"]
    for row in charged.json()["loan_plan"]["strategy"]["schedule"]:
        assert set(row) == {
            "month",
            "opening_balance",
            "payment",
            "interest",
            "principal",
            "lump_sum",
            "closing_balance",
        }
    assert charged.json()["loan_plan"]["strategy"] == plan.json()["strategy"]
    assert charge["prepayment_charge"] == "2000.00"


def test_extra_monthly_payments_are_not_charged_as_lump_sums():
    with TestClient(app) as client:
        response = _post(
            client,
            strategy={"extra_monthly_payment": "1000"},
        )

    assert response.status_code == 200
    data = response.json()
    charge = data["charge_estimate"]

    assert data["status"] == "available"
    assert all(
        row["lump_sum"] == "0"
        for row in data["loan_plan"]["strategy"]["schedule"]
    )
    assert charge["applied_prepayment_total"] == "0.00"
    assert charge["prepayment_charge"] == "0.00"
    assert Decimal(charge["gross_interest_saved"]) > Decimal("0")


@pytest.mark.parametrize(
    "overrides, expected_reason",
    [
        ({"dataset_version": "v2"}, "dataset_version_mismatch"),
        ({"rule_record_id": "does_not_exist"}, "rule_record_not_found"),
        ({"bank": "HDFC Bank"}, "bank_filter_mismatch"),
    ],
)
def test_invalid_requests_are_rejected_before_loan_calculation(
    monkeypatch, overrides, expected_reason: str
):
    _forbid_loan_calculation(monkeypatch)

    with TestClient(app) as client:
        response = _post(client, **overrides)

    assert response.status_code == 200
    data = response.json()
    _assert_unavailable(data)
    assert expected_reason in data["reason_codes"]
