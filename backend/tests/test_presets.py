"""Tests for version-controlled preset/regulatory data and the presets API."""

from __future__ import annotations

import copy
import json
import socket
from pathlib import Path
from urllib.parse import urlparse

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.data import DATASET_VERSION, DatasetLoadError, load_presets
from app.data.loader import (
    PREPAYMENT_RULES_PATH,
    RATES_PATH,
    RBI_DIRECTIONS_PATH,
)
from app.main import app
from app.schemas import (
    ChargeValue,
    PrepaymentRuleRecord,
    RateRecord,
    RateValue,
    RegulatoryDirectionRecord,
    SourceProvenance,
)

OFFICIAL_DOMAINS = (
    "rbi.org.in",
    "sbi.co.in",
    "sbi.bank.in",
    "hdfcbank.com",
    "icicibank.com",
)


def _read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _first_record(path: Path) -> dict:
    return copy.deepcopy(_read_json(path)["records"][0])


RECORD_MODELS = (
    (RATES_PATH, RateRecord),
    (PREPAYMENT_RULES_PATH, PrepaymentRuleRecord),
    (RBI_DIRECTIONS_PATH, RegulatoryDirectionRecord),
)


def _all_records(bundle):
    return [
        record
        for dataset in (
            bundle.rates,
            bundle.prepayment_rules,
            bundle.regulatory,
        )
        for record in dataset.records
    ]


def _find_record(bundle, record_id: str):
    matches = [record for record in _all_records(bundle) if record.record_id == record_id]
    assert len(matches) == 1, f"expected one record with id {record_id!r}"
    return matches[0]


# ---------------------------------------------------------------------------
# Local loading and validation
# ---------------------------------------------------------------------------


def test_load_presets_loads_valid_local_datasets():
    bundle = load_presets()

    assert bundle.dataset_version == DATASET_VERSION == "v1"
    assert bundle.rates.version == "v1"
    assert bundle.prepayment_rules.version == "v1"
    assert bundle.regulatory.version == "v1"
    assert len(bundle.rates.records) == 2
    assert len(bundle.prepayment_rules.records) == 4
    assert len(bundle.regulatory.records) == 2

    records = _all_records(bundle)
    record_ids = [record.record_id for record in records]
    assert len(record_ids) == len(set(record_ids))

    for record in records:
        provenance = record.provenance
        assert provenance.document_title
        assert provenance.retrieved_on <= provenance.verified_on
        assert provenance.verification_status.value in {
            "verified",
            "indicative",
            "version_conflict",
            "unknown",
        }
        for url in [provenance.source_url, *provenance.supporting_source_urls]:
            hostname = (urlparse(str(url)).hostname or "").lower()
            assert any(
                hostname == domain or hostname.endswith(f".{domain}")
                for domain in OFFICIAL_DOMAINS
            )
        assert record.applicability.borrower_types
        assert record.applicability.purposes
        assert record.applicability.loan_products

    for record in bundle.regulatory.records:
        assert record.record_kind == "regulatory_guidance"


def test_missing_provenance_is_rejected():
    payload = _read_json(RATES_PATH)
    payload["records"][0]["provenance"].pop("source_url")

    with pytest.raises(ValidationError):
        SourceProvenance.model_validate(payload["records"][0]["provenance"])

    payload = _read_json(RATES_PATH)
    payload["records"][0]["provenance"].pop("document_title")
    with pytest.raises(ValidationError):
        SourceProvenance.model_validate(payload["records"][0]["provenance"])


def test_non_official_source_is_rejected():
    payload = _read_json(RATES_PATH)
    payload["records"][0]["provenance"]["source_url"] = "https://example.com/rate"

    with pytest.raises(ValidationError):
        SourceProvenance.model_validate(payload["records"][0]["provenance"])


def test_loader_rejects_malformed_dataset_file(tmp_path: Path):
    (tmp_path / "presets" / "v1").mkdir(parents=True)
    (tmp_path / "regulatory" / "v1").mkdir(parents=True)

    broken_rates = _read_json(RATES_PATH)
    broken_rates["records"][0]["rate"]["value"] = "-7.50"
    (tmp_path / "presets" / "v1" / "rates.json").write_text(
        json.dumps(broken_rates), encoding="utf-8"
    )
    (tmp_path / "presets" / "v1" / "prepayment_rules.json").write_text(
        PREPAYMENT_RULES_PATH.read_text(encoding="utf-8"), encoding="utf-8"
    )
    (tmp_path / "regulatory" / "v1" / "rbi_directions.json").write_text(
        RBI_DIRECTIONS_PATH.read_text(encoding="utf-8"), encoding="utf-8"
    )

    with pytest.raises(DatasetLoadError):
        load_presets(tmp_path)


def test_loader_rejects_missing_dataset_file(tmp_path: Path):
    with pytest.raises(DatasetLoadError):
        load_presets(tmp_path)


def test_invalid_date_formats_and_order_are_rejected():
    payload = _read_json(RATES_PATH)

    bad_format = copy.deepcopy(payload["records"][0]["provenance"])
    bad_format["verified_on"] = "27-11-2026"
    with pytest.raises(ValidationError):
        SourceProvenance.model_validate(bad_format)

    bad_order = copy.deepcopy(payload["records"][0]["provenance"])
    bad_order["verified_on"] = "2026-11-26"
    with pytest.raises(ValidationError):
        SourceProvenance.model_validate(bad_order)


def test_invalid_financial_values_are_rejected():
    with pytest.raises(ValidationError):
        RateValue.model_validate(
            {"basis": "indicative_annual_percentage", "value": "-7.50"}
        )
    with pytest.raises(ValidationError):
        RateValue.model_validate(
            {"basis": "indicative_annual_percentage", "value": "1e2"}
        )
    with pytest.raises(ValidationError):
        RateValue.model_validate(
            {"basis": "indicative_annual_percentage", "maximum": "9.00"}
        )

    with pytest.raises(ValidationError):
        ChargeValue.model_validate({"basis": "none", "value": "2", "description": "Nil"})
    with pytest.raises(ValidationError):
        ChargeValue.model_validate(
            {"basis": "percent_of_prepaid_amount", "description": "2%"}
        )


def test_unknown_and_conflicting_records_are_not_selectable():
    bundle = load_presets()

    unknown = _find_record(
        bundle, "sbi_regular_home_loan_no_penalty_unknown_effective_date"
    )
    conflict = _find_record(bundle, "hdfc_home_loan_prepayment_conflict")
    assert unknown.provenance.verification_status.value == "unknown"
    assert conflict.provenance.verification_status.value == "version_conflict"
    assert unknown.selectable is False
    assert conflict.selectable is False

    payload = _read_json(PREPAYMENT_RULES_PATH)
    conflicting_record = next(
        record
        for record in payload["records"]
        if record["record_id"] == "hdfc_home_loan_prepayment_conflict"
    )
    conflicting_record["selectable"] = True
    with pytest.raises(ValidationError):
        PrepaymentRuleRecord.model_validate(conflicting_record)


@pytest.mark.parametrize("path,model", RECORD_MODELS)
def test_selectable_field_is_required(path: Path, model):
    payload = _first_record(path)
    payload.pop("selectable")

    with pytest.raises(ValidationError):
        model.model_validate(payload)


def test_indicative_record_forced_selectable_is_rejected():
    payload = _first_record(RATES_PATH)
    assert payload["provenance"]["verification_status"] == "indicative"
    payload["selectable"] = True

    with pytest.raises(ValidationError):
        RateRecord.model_validate(payload)


@pytest.mark.parametrize("path,model", RECORD_MODELS)
@pytest.mark.parametrize("status", ["unknown", "version_conflict", "indicative"])
def test_unverifiable_status_cannot_be_selectable(path: Path, model, status: str):
    payload = _first_record(path)
    payload["provenance"]["verification_status"] = status
    payload["selectable"] = True

    with pytest.raises(ValidationError):
        model.model_validate(payload)


def test_selectable_record_requires_interest_types():
    payload = _first_record(PREPAYMENT_RULES_PATH)
    payload["applicability"]["interest_types"] = []

    with pytest.raises(ValidationError):
        PrepaymentRuleRecord.model_validate(payload)


@pytest.mark.parametrize("wildcard", ["any", "unknown"])
def test_selectable_record_rejects_interest_type_wildcards(wildcard: str):
    payload = _first_record(PREPAYMENT_RULES_PATH)
    payload["applicability"]["interest_types"] = [wildcard]

    with pytest.raises(ValidationError):
        PrepaymentRuleRecord.model_validate(payload)


def test_selectable_record_interest_type_must_match_applicability():
    payload = _first_record(PREPAYMENT_RULES_PATH)
    payload["interest_type"] = "fixed"
    assert payload["applicability"]["interest_types"] == ["floating"]

    with pytest.raises(ValidationError):
        PrepaymentRuleRecord.model_validate(payload)


@pytest.mark.parametrize("loan_products", [[], ["personal_loan"]])
def test_selectable_record_requires_controlled_loan_products(loan_products):
    payload = _first_record(PREPAYMENT_RULES_PATH)
    payload["applicability"]["loan_products"] = loan_products

    with pytest.raises(ValidationError):
        PrepaymentRuleRecord.model_validate(payload)


def test_selectable_bank_prepayment_rule_requires_effective_date():
    payload = _first_record(PREPAYMENT_RULES_PATH)
    payload["provenance"]["effective_date"] = None

    with pytest.raises(ValidationError):
        PrepaymentRuleRecord.model_validate(payload)


def test_regulatory_records_keep_distinct_scope_without_bank_rule_date_requirement():
    payload = _first_record(RBI_DIRECTIONS_PATH)
    payload["provenance"]["effective_date"] = None

    record = RegulatoryDirectionRecord.model_validate(payload)

    assert record.selectable is True
    assert record.record_kind == "regulatory_guidance"
    assert record.direction_reference == "RBI/2025-26/64"


def test_missing_effective_date_is_allowed_but_not_invented():
    bundle = load_presets()
    unknown = _find_record(
        bundle, "sbi_regular_home_loan_no_penalty_unknown_effective_date"
    )

    assert unknown.provenance.effective_date is None
    assert any("no clear effective date" in note.lower() for note in unknown.notes)


def test_rates_rules_and_regulatory_records_are_separate():
    bundle = load_presets()

    for record in bundle.rates.records:
        assert hasattr(record, "rate")
        assert not hasattr(record, "charge")
        assert isinstance(record.rate.value or record.rate.minimum, str)

    for record in bundle.prepayment_rules.records:
        assert hasattr(record, "charge")
        assert not hasattr(record, "rate")
        assert isinstance(record.charge.description, str)

    for record in bundle.regulatory.records:
        assert hasattr(record, "charge")
        assert not hasattr(record, "rate")
        assert record.direction_reference
        assert record.regulated_entities


def test_indicative_rates_are_not_marked_selectable():
    bundle = load_presets()

    for record in bundle.rates.records:
        assert record.provenance.verification_status.value == "indicative"
        assert record.selectable is False
        assert any("not a sanctioned" in note.lower() for note in record.applicability.notes)


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------


def test_presets_endpoint_returns_typed_structure():
    with TestClient(app) as test_client:
        response = test_client.get("/api/v1/presets")

    assert response.status_code == 200
    data = response.json()
    assert set(data) == {
        "dataset_version",
        "rates",
        "prepayment_rules",
        "regulatory",
    }
    assert data["dataset_version"] == "v1"

    for dataset_name in ("rates", "prepayment_rules", "regulatory"):
        dataset = data[dataset_name]
        assert dataset["version"] == "v1"
        assert dataset["records"]

    for record in data["regulatory"]["records"]:
        assert record["record_kind"] == "regulatory_guidance"
        assert record["direction_reference"]

    first_rate = data["rates"]["records"][0]
    assert set(first_rate) >= {
        "record_id",
        "bank",
        "product",
        "interest_type",
        "applicability",
        "provenance",
        "selectable",
        "notes",
        "exceptions",
        "rate",
    }
    assert set(first_rate["provenance"]) >= {
        "source_url",
        "document_title",
        "retrieved_on",
        "verified_on",
        "effective_date",
        "verification_status",
    }
    assert "borrower_types" in first_rate["applicability"]
    assert "purposes" in first_rate["applicability"]
    assert "loan_products" in first_rate["applicability"]
    assert isinstance(first_rate["rate"].get("value") or first_rate["rate"]["minimum"], str)

    first_rule = data["prepayment_rules"]["records"][0]
    assert "charge" in first_rule
    assert "rate" not in first_rule
    assert isinstance(first_rule["charge"]["description"], str)

    conflict = next(
        record
        for record in data["prepayment_rules"]["records"]
        if record["record_id"] == "hdfc_home_loan_prepayment_conflict"
    )
    assert conflict["provenance"]["verification_status"] == "version_conflict"
    assert conflict["selectable"] is False


def test_startup_and_calculator_requests_do_not_use_network(monkeypatch):
    def _blocked(*args, **kwargs):
        raise AssertionError("network access attempted during startup/request")

    monkeypatch.setattr(socket.socket, "connect", _blocked)
    monkeypatch.setattr(socket.socket, "connect_ex", _blocked)
    monkeypatch.setattr(socket, "create_connection", _blocked)

    with TestClient(app) as test_client:
        presets_response = test_client.get("/api/v1/presets")
        plan_response = test_client.post(
            "/api/v1/loan/plan",
            json={
                "principal": "500000",
                "annual_interest_rate": "10",
                "number_of_months": 120,
            },
        )

    assert presets_response.status_code == 200
    assert plan_response.status_code == 200
    assert plan_response.json()["baseline"]["monthly_payment"] == "6607.54"


def test_v1_calculator_contracts_are_unchanged_alongside_presets():
    with TestClient(app) as test_client:
        emi_response = test_client.post(
            "/api/v1/loan/emi",
            json={
                "principal": "500000",
                "annual_interest_rate": "10",
                "number_of_months": 120,
            },
        )
        response = test_client.post(
            "/api/v1/loan/plan",
            json={
                "principal": "500000",
                "annual_interest_rate": "10",
                "number_of_months": 120,
                "current_monthly_instalment": "10000",
            },
        )

    assert emi_response.status_code == 200
    assert set(emi_response.json()) == {"emi"}
    assert emi_response.json()["emi"] == "6607.54"

    assert response.status_code == 200
    data = response.json()
    assert set(data) == {
        "baseline",
        "strategy",
        "comparison",
        "standard_monthly_instalment",
    }
    assert data["baseline"]["monthly_payment"] == "10000"
    assert data["standard_monthly_instalment"] == "6607.54"
