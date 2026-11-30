"""Tests for the applicability-only preset matching endpoint."""

from __future__ import annotations

import socket
from datetime import date

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.data import load_presets
from app.main import app
from app.matching import match_presets
from app.schemas import MatchReasonCode, PresetMatchRequest

FIXED_RULE_ID = "icici_fixed_home_loans_two_percent_2026_01_01"
FLOATING_RULE_ID = "icici_floating_home_loans_nil_2026_01_01"
RBI_RECORD_ID = "rbi_floating_individual_non_business_no_charge"

BASE_FILTERS = {
    "borrower_type": "individual",
    "purpose": "non_business",
    "loan_product": "home_loan",
    "interest_type": "fixed",
    "sanction_date": "2026-02-01",
}


def _payload(**overrides):
    payload = dict(BASE_FILTERS)
    payload.update(overrides)
    return payload


def _post(client: TestClient, **overrides):
    return client.post("/api/v1/presets/match", json=_payload(**overrides))


def _record_ids(records: list[dict]) -> list[str]:
    return [record["record_id"] for record in records]


def _excluded_by_id(data: dict) -> dict[str, dict]:
    return {item["record_id"]: item for item in data["excluded"]}


def test_fixed_rate_icici_home_loan_rule_matches():
    with TestClient(app) as client:
        response = _post(client)

    assert response.status_code == 200
    data = response.json()
    assert set(data) == {
        "dataset_version",
        "filters",
        "match_scope",
        "rates",
        "prepayment_rules",
        "conditional",
        "regulatory",
        "excluded",
    }
    assert data["dataset_version"] == "v1"
    assert data["match_scope"] == "applicability_only"
    assert data["filters"] == {
        "borrower_type": "individual",
        "purpose": "non_business",
        "loan_product": "home_loan",
        "interest_type": "fixed",
        "sanction_date": "2026-02-01",
        "bank": None,
    }
    assert _record_ids(data["prepayment_rules"]) == [FIXED_RULE_ID]
    assert data["rates"] == []
    assert data["conditional"] == []
    assert data["regulatory"] == []
    assert data["prepayment_rules"][0]["charge"]["value"] == "2"


def test_floating_rate_icici_home_loan_rule_matches():
    with TestClient(app) as client:
        response = _post(client, interest_type="floating")

    assert response.status_code == 200
    data = response.json()
    assert _record_ids(data["prepayment_rules"]) == [FLOATING_RULE_ID]
    assert data["prepayment_rules"][0]["charge"]["basis"] == "none"
    assert data["regulatory"] == []


def test_borrower_type_mismatch_excludes_rule():
    with TestClient(app) as client:
        response = _post(client, borrower_type="micro_small_enterprise")

    assert response.status_code == 200
    data = response.json()
    assert data["prepayment_rules"] == []
    excluded = _excluded_by_id(data)
    assert MatchReasonCode.BORROWER_TYPE_MISMATCH.value in excluded[FIXED_RULE_ID][
        "reason_codes"
    ]


def test_purpose_mismatch_excludes_rule():
    with TestClient(app) as client:
        response = _post(client, purpose="business")

    assert response.status_code == 200
    data = response.json()
    assert data["prepayment_rules"] == []
    excluded = _excluded_by_id(data)
    assert MatchReasonCode.PURPOSE_MISMATCH.value in excluded[FIXED_RULE_ID][
        "reason_codes"
    ]


def test_product_mismatch_excludes_rule():
    with TestClient(app) as client:
        response = _post(client, loan_product="money_saver_loan")

    assert response.status_code == 200
    data = response.json()
    assert data["prepayment_rules"] == []
    excluded = _excluded_by_id(data)
    assert MatchReasonCode.LOAN_PRODUCT_MISMATCH.value in excluded[FIXED_RULE_ID][
        "reason_codes"
    ]


def test_interest_type_mismatch_excludes_other_rule():
    with TestClient(app) as client:
        response = _post(client, interest_type="floating")

    assert response.status_code == 200
    data = response.json()
    assert _record_ids(data["prepayment_rules"]) == [FLOATING_RULE_ID]
    excluded = _excluded_by_id(data)
    assert MatchReasonCode.INTEREST_TYPE_MISMATCH.value in excluded[FIXED_RULE_ID][
        "reason_codes"
    ]


@pytest.mark.parametrize(
    "bank, expected_ids",
    [
        ("ICICI Bank", [FIXED_RULE_ID]),
        ("  icici   bank  ", [FIXED_RULE_ID]),
        ("State Bank of India", []),
    ],
)
def test_bank_filter_is_exact_after_normalization(bank: str, expected_ids: list[str]):
    with TestClient(app) as client:
        response = _post(client, bank=bank)

    assert response.status_code == 200
    data = response.json()
    assert _record_ids(data["prepayment_rules"]) == expected_ids
    assert data["filters"]["bank"] == " ".join(bank.split())
    if not expected_ids:
        excluded = _excluded_by_id(data)
        assert MatchReasonCode.BANK_FILTER_MISMATCH.value in excluded[FIXED_RULE_ID][
            "reason_codes"
        ]


@pytest.mark.parametrize(
    "sanction_date, expected_ids, expected_reason",
    [
        ("2026-01-01", [FIXED_RULE_ID], None),
        ("2026-12-31", [FIXED_RULE_ID], None),
        ("2025-12-31", [], MatchReasonCode.SANCTION_DATE_OUTSIDE_RANGE.value),
    ],
)
def test_sanction_date_lower_bound_is_inclusive(
    sanction_date: str,
    expected_ids: list[str],
    expected_reason: str | None,
):
    with TestClient(app) as client:
        response = _post(client, sanction_date=sanction_date)

    assert response.status_code == 200
    data = response.json()
    assert _record_ids(data["prepayment_rules"]) == expected_ids
    if expected_reason is not None:
        excluded = _excluded_by_id(data)
        assert expected_reason in excluded[FIXED_RULE_ID]["reason_codes"]


def test_sanction_date_after_upper_bound_is_excluded():
    # No current selectable record has an upper bound, so exercise that branch
    # with an in-memory copy of a real record. No dataset file is changed.
    bundle = load_presets()
    fixed_rule = next(
        record
        for record in bundle.prepayment_rules.records
        if record.record_id == FIXED_RULE_ID
    )
    fixed_rule.applicability.sanction_date_to = date(2026, 6, 30)

    request = PresetMatchRequest.model_validate(
        _payload(sanction_date="2026-07-01")
    )
    result = match_presets(bundle, request)

    assert result.prepayment_rules == []
    excluded = {item.record_id: item for item in result.excluded}
    assert (
        MatchReasonCode.SANCTION_DATE_OUTSIDE_RANGE
        in excluded[FIXED_RULE_ID].reason_codes
    )


def test_missing_sanction_date_produces_conditional_result():
    with TestClient(app) as client:
        response = _post(client, sanction_date=None)

    assert response.status_code == 200
    data = response.json()
    assert data["prepayment_rules"] == []
    assert len(data["conditional"]) == 1

    conditional = data["conditional"][0]
    assert conditional["record_kind"] == "bank_prepayment_rule"
    assert conditional["reason_codes"] == [
        MatchReasonCode.MISSING_SANCTION_DATE.value
    ]
    assert "required" in conditional["explanation"].lower()
    assert conditional["record"]["record_id"] == FIXED_RULE_ID
    assert conditional["record"]["provenance"]["source_url"]
    assert conditional["record"]["charge"]["value"] == "2"


def test_record_without_date_restriction_matches_without_sanction_date():
    with TestClient(app) as client:
        response = _post(
            client,
            loan_product="individual_non_business_loans",
            interest_type="floating",
            sanction_date=None,
        )

    assert response.status_code == 200
    data = response.json()
    assert _record_ids(data["regulatory"]) == [RBI_RECORD_ID]
    assert data["conditional"] == []
    assert data["prepayment_rules"] == []


def test_non_selectable_records_never_enter_confirmed_or_conditional_sections():
    with TestClient(app) as client:
        response = _post(client)

    assert response.status_code == 200
    data = response.json()
    confirmed = (
        data["rates"]
        + data["prepayment_rules"]
        + data["regulatory"]
        + [item["record"] for item in data["conditional"]]
    )
    assert confirmed and all(record["selectable"] is True for record in confirmed)

    excluded = _excluded_by_id(data)
    for record_id in (
        "sbi_home_loan_indicative_rate_2026_10_15",
        "icici_preapproved_digital_home_loan_indicative_2026_10_08",
        "sbi_regular_home_loan_no_penalty_unknown_effective_date",
        "hdfc_home_loan_prepayment_conflict",
    ):
        assert MatchReasonCode.NOT_SELECTABLE.value in excluded[record_id]["reason_codes"]
        assert (
            MatchReasonCode.UNSAFE_VERIFICATION_STATUS.value
            in excluded[record_id]["reason_codes"]
        )


def test_regulatory_guidance_is_separate_and_not_mapped_from_home_loan():
    with TestClient(app) as client:
        home_loan_response = _post(client, interest_type="floating")
        regulatory_response = _post(
            client,
            loan_product="individual_non_business_loans",
            interest_type="floating",
            sanction_date=None,
        )

    home_loan_data = home_loan_response.json()
    regulatory_data = regulatory_response.json()

    assert home_loan_data["regulatory"] == []
    assert _record_ids(regulatory_data["regulatory"]) == [RBI_RECORD_ID]
    assert regulatory_data["regulatory"][0]["record_kind"] == "regulatory_guidance"
    assert regulatory_data["regulatory"][0]["direction_reference"] == "RBI/2025-26/64"
    assert regulatory_data["prepayment_rules"] == []
    assert regulatory_data["rates"] == []


def test_complete_record_fields_survive_match_response():
    with TestClient(app) as client:
        response = _post(client)

    assert response.status_code == 200
    record = response.json()["prepayment_rules"][0]

    assert set(record) >= {
        "record_id",
        "bank",
        "product",
        "interest_type",
        "applicability",
        "provenance",
        "selectable",
        "notes",
        "exceptions",
        "charge",
    }
    assert record["applicability"]["sanction_date_from"] == "2026-01-01"
    assert record["applicability"]["sanction_date_to"] is None
    assert record["provenance"] == {
        "source_url": "https://www.icicibank.com/personal-banking/loans/home-loan/home-loan-variation/service-charges",
        "supporting_source_urls": [],
        "document_title": "ICICI Bank Home Loan Service Charges",
        "retrieved_on": "2026-11-27",
        "verified_on": "2026-11-27",
        "effective_date": "2026-01-01",
        "verification_status": "verified",
    }
    assert record["charge"] == {
        "basis": "percent_of_prepaid_amount",
        "value": "2",
        "currency": "INR",
        "description": "2% of the amount prepaid.",
    }
    assert len(record["exceptions"]) == 2


@pytest.mark.parametrize(
    "field", ["borrower_type", "purpose", "loan_product", "interest_type"]
)
def test_missing_required_request_fields_are_rejected(field: str):
    payload = _payload()
    payload.pop(field)

    with TestClient(app) as client:
        response = client.post("/api/v1/presets/match", json=payload)

    assert response.status_code == 422


@pytest.mark.parametrize(
    "field, value",
    [
        ("borrower_type", "unknown"),
        ("purpose", "any"),
        ("loan_product", "personal_loan"),
        ("interest_type", "unknown"),
        ("sanction_date", "not-a-date"),
        ("bank", ""),
        ("bank", "   "),
    ],
)
def test_invalid_request_values_are_rejected(field: str, value: str):
    with TestClient(app) as client:
        response = _post(client, **{field: value})

    assert response.status_code == 422


def test_unknown_request_fields_are_rejected():
    payload = _payload()
    payload["unexpected"] = True

    with TestClient(app) as client:
        response = client.post("/api/v1/presets/match", json=payload)

    assert response.status_code == 422


def test_match_uses_no_network_and_does_not_reload_datasets(monkeypatch):
    def _blocked(*args, **kwargs):
        raise AssertionError("network access attempted during match request")

    monkeypatch.setattr(socket.socket, "connect", _blocked)
    monkeypatch.setattr(socket.socket, "connect_ex", _blocked)
    monkeypatch.setattr(socket, "create_connection", _blocked)

    load_calls: list[int] = []
    original_load = main_module.load_presets

    def _counted_load():
        load_calls.append(1)
        return original_load()

    monkeypatch.setattr(main_module, "load_presets", _counted_load)

    with TestClient(app) as client:
        first = _post(client)
        second = _post(client, interest_type="floating")

    assert first.status_code == 200
    assert second.status_code == 200
    assert len(load_calls) == 1


def test_existing_endpoint_contracts_remain_unchanged():
    with TestClient(app) as client:
        emi = client.post(
            "/api/v1/loan/emi",
            json={
                "principal": "500000",
                "annual_interest_rate": "10",
                "number_of_months": 120,
            },
        )
        plan = client.post(
            "/api/v1/loan/plan",
            json={
                "principal": "500000",
                "annual_interest_rate": "10",
                "number_of_months": 120,
                "current_monthly_instalment": "10000",
            },
        )
        presets = client.get("/api/v1/presets")

    assert emi.status_code == 200
    assert set(emi.json()) == {"emi"}
    assert plan.status_code == 200
    assert set(plan.json()) == {
        "baseline",
        "strategy",
        "comparison",
        "standard_monthly_instalment",
    }
    assert presets.status_code == 200
    assert set(presets.json()) == {
        "dataset_version",
        "rates",
        "prepayment_rules",
        "regulatory",
    }
