"""Tests for the server-owned bank catalog and its API."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.data import DatasetLoadError, build_bank_catalog, load_presets
from app.data.loader import (
    BANK_CATALOG_PATH,
    build_bank_catalog_response,
)
from app.main import app
from app.schemas import (
    BankCatalogDataset,
    BankCatalogEntry,
    ChargeBasis,
    VerificationStatus,
)


def _catalog_payload() -> dict:
    return json.loads(BANK_CATALOG_PATH.read_text(encoding="utf-8"))


def test_bank_catalog_endpoint_returns_only_eligible_bank():
    with TestClient(app) as client:
        response = client.get("/api/v1/presets/banks")

    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"dataset_version", "banks"}
    assert data["dataset_version"] == "v1"
    assert len(data["banks"]) == 1

    bank = data["banks"][0]
    assert set(bank) == {
        "bank_id",
        "display_name",
        "aliases",
        "supported_loan_products",
        "supported_interest_types",
    }
    assert bank["bank_id"] == "icici_bank"
    assert bank["display_name"] == "ICICI Bank"
    assert bank["aliases"] == ["ICICI Bank"]
    assert bank["supported_loan_products"] == [
        "home_loan",
        "home_improvement_loan",
        "land_loan",
        "money_saver_loan",
    ]
    assert bank["supported_interest_types"] == ["fixed", "floating"]

    visible_names = [bank["display_name"], *bank["aliases"]]
    assert "State Bank of India" not in visible_names
    assert "HDFC Bank" not in visible_names


def test_supported_products_and_interest_types_are_grounded_in_eligible_rules():
    bundle = load_presets().model_copy(deep=True)
    catalog = BankCatalogDataset.model_validate(_catalog_payload())

    eligible = [
        rule
        for rule in bundle.prepayment_rules.records
        if rule.selectable is True
        and rule.provenance.verification_status == VerificationStatus.VERIFIED
        and rule.charge.basis
        in (ChargeBasis.NONE, ChargeBasis.PERCENT_OF_PREPAID_AMOUNT)
        and rule.interest_type.value in ("fixed", "floating")
    ]
    expected_products = sorted(
        {
            product.value
            for rule in eligible
            for product in rule.applicability.loan_products
        }
    )
    expected_interests = sorted({rule.interest_type.value for rule in eligible})

    result = build_bank_catalog_response(bundle, catalog)
    assert len(result.banks) == 1
    assert sorted(result.banks[0].supported_loan_products) == expected_products
    assert sorted(result.banks[0].supported_interest_types) == expected_interests


def test_ineligible_records_do_not_create_catalog_entries():
    bundle = load_presets().model_copy(deep=True)
    eligible_source = bundle.prepayment_rules.records[0].model_copy(deep=True)
    for rule in bundle.prepayment_rules.records:
        rule.selectable = False

    unsupported = eligible_source.model_copy(deep=True)
    unsupported.record_id = "unsupported_bank_rule"
    unsupported.bank = "Unsupported Bank"
    unsupported.selectable = True
    unsupported.provenance.verification_status = VerificationStatus.VERIFIED
    unsupported.charge.basis = ChargeBasis.PERCENT_OF_OUTSTANDING_AMOUNT
    unsupported.charge.value = "2"

    conditional = eligible_source.model_copy(deep=True)
    conditional.record_id = "conditional_bank_rule"
    conditional.bank = "Conditional Bank"
    conditional.selectable = False

    unknown = eligible_source.model_copy(deep=True)
    unknown.record_id = "unknown_bank_rule"
    unknown.bank = "Unknown Bank"
    unknown.selectable = False
    unknown.provenance.verification_status = VerificationStatus.UNKNOWN

    conflict = eligible_source.model_copy(deep=True)
    conflict.record_id = "conflict_bank_rule"
    conflict.bank = "Conflict Bank"
    conflict.selectable = False
    conflict.provenance.verification_status = VerificationStatus.VERSION_CONFLICT

    bundle.prepayment_rules.records.extend(
        [unsupported, conditional, unknown, conflict]
    )
    result = build_bank_catalog_response(
        bundle, BankCatalogDataset(version="v1", banks=[])
    )

    # Rate records and the RBI regulatory direction remain in the bundle but
    # cannot create a bank entry without an eligible prepayment rule.
    assert bundle.rates.records
    assert bundle.regulatory.records
    assert result.banks == []


def test_aliases_are_exact_deterministic_and_whitespace_normalized():
    payload = _catalog_payload()
    payload["banks"][0]["aliases"] = ["  ICICI   Bank  "]
    catalog = BankCatalogDataset.model_validate(payload)
    assert catalog.banks[0].aliases == ["ICICI Bank"]

    bundle = load_presets()
    first = build_bank_catalog_response(bundle, catalog).model_dump()
    second = build_bank_catalog_response(bundle, catalog).model_dump()
    assert first == second

    payload["banks"][0]["aliases"] = ["ICICI Bank", "   "]
    with pytest.raises(ValidationError):
        BankCatalogDataset.model_validate(payload)


def test_catalog_schema_rejects_aliases_shared_across_banks():
    payload = {
        "version": "v1",
        "banks": [
            {
                "bank_id": "first_bank",
                "bank": "First Bank",
                "aliases": ["Shared Name"],
            },
            {
                "bank_id": "second_bank",
                "bank": "Second Bank",
                "aliases": ["SHARED NAME"],
            },
        ],
    }

    with pytest.raises(ValidationError):
        BankCatalogDataset.model_validate(payload)


def test_catalog_rejects_unknown_or_missing_eligible_banks():
    bundle = load_presets()

    with pytest.raises(DatasetLoadError):
        build_bank_catalog_response(
            bundle, BankCatalogDataset(version="v1", banks=[])
        )

    unknown_catalog = BankCatalogDataset(
        version="v1",
        banks=[
            BankCatalogEntry(
                bank_id="sbi_bank",
                bank="State Bank of India",
                aliases=["State Bank of India"],
            )
        ],
    )
    with pytest.raises(DatasetLoadError):
        build_bank_catalog_response(bundle, unknown_catalog)


def test_missing_or_mismatched_catalog_file_is_rejected(tmp_path):
    bundle = load_presets()

    with pytest.raises(DatasetLoadError):
        build_bank_catalog(bundle, tmp_path)

    catalog_dir = tmp_path / "presets" / "v1"
    catalog_dir.mkdir(parents=True)
    payload = _catalog_payload()
    payload["version"] = "v2"
    (catalog_dir / "banks.json").write_text(
        json.dumps(payload), encoding="utf-8"
    )

    with pytest.raises(DatasetLoadError):
        build_bank_catalog(bundle, tmp_path)
