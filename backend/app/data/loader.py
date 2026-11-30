"""Local-only loader for version-controlled preset and regulatory JSON.

This module intentionally uses only the filesystem. No network client, scraping
tool, database, or background refresh is involved: startup reads each JSON file
once, validates it with Pydantic, and caches the validated bundle on app.state.
"""

from __future__ import annotations

import json
from pathlib import Path

from pydantic import BaseModel, ValidationError

from app.schemas import (
    BankCatalogDataset,
    BankCatalogEntryResponse,
    BankCatalogResponse,
    InterestType,
    LoanProduct,
    MatchInterestType,
    PresetBundleResponse,
    PrepaymentRuleDataset,
    PrepaymentRuleRecord,
    RateDataset,
    RegulatoryDataset,
    SUPPORTED_PREPAYMENT_CHARGE_BASES,
    VerificationStatus,
)

DATASET_VERSION = "v1"

DATA_ROOT = Path(__file__).resolve().parent
RATES_PATH = DATA_ROOT / "presets" / DATASET_VERSION / "rates.json"
PREPAYMENT_RULES_PATH = (
    DATA_ROOT / "presets" / DATASET_VERSION / "prepayment_rules.json"
)
BANK_CATALOG_PATH = DATA_ROOT / "presets" / DATASET_VERSION / "banks.json"
RBI_DIRECTIONS_PATH = (
    DATA_ROOT / "regulatory" / DATASET_VERSION / "rbi_directions.json"
)


class DatasetLoadError(RuntimeError):
    """Raised when a local dataset is missing, malformed, or inconsistent."""


def _read_json(path: Path) -> object:
    try:
        with path.open("r", encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError as exc:
        raise DatasetLoadError(f"Dataset file is missing: {path}") from exc
    except OSError as exc:
        raise DatasetLoadError(f"Could not read dataset file: {path}") from exc
    except json.JSONDecodeError as exc:
        raise DatasetLoadError(f"Dataset file is not valid JSON: {path}") from exc


def _validate_dataset(
    model: type[BaseModel],
    payload: object,
    path: Path,
) -> BaseModel:
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        details = "; ".join(
            f"{'.'.join(str(part) for part in error['loc'])}: {error['msg']}"
            for error in exc.errors()
        )
        raise DatasetLoadError(f"Dataset file failed validation ({path.name}): {details}") from exc


def _check_versions(
    rates: RateDataset,
    prepayment_rules: PrepaymentRuleDataset,
    regulatory: RegulatoryDataset,
) -> None:
    for name, dataset in (
        ("rates", rates),
        ("prepayment_rules", prepayment_rules),
        ("regulatory", regulatory),
    ):
        if dataset.version != DATASET_VERSION:
            raise DatasetLoadError(
                f"{name} dataset version {dataset.version!r} does not match "
                f"expected version {DATASET_VERSION!r}"
            )


def _check_unique_record_ids(bundle: PresetBundleResponse) -> None:
    all_ids = [
        record.record_id
        for dataset in (
            bundle.rates,
            bundle.prepayment_rules,
            bundle.regulatory,
        )
        for record in dataset.records
    ]
    duplicates = sorted({record_id for record_id in all_ids if all_ids.count(record_id) > 1})
    if duplicates:
        raise DatasetLoadError(
            "Duplicate stable record IDs across datasets: " + ", ".join(duplicates)
        )


def load_presets(data_root: Path | None = None) -> PresetBundleResponse:
    """Read, validate, and return all local datasets for the current version.

    ``data_root`` overrides the package directory for unit tests; production
    callers always use the version-controlled files shipped with the app.
    """
    root = data_root or DATA_ROOT

    rates = _validate_dataset(
        RateDataset,
        _read_json(root / "presets" / DATASET_VERSION / "rates.json"),
        root / "presets" / DATASET_VERSION / "rates.json",
    )
    prepayment_rules = _validate_dataset(
        PrepaymentRuleDataset,
        _read_json(root / "presets" / DATASET_VERSION / "prepayment_rules.json"),
        root / "presets" / DATASET_VERSION / "prepayment_rules.json",
    )
    regulatory = _validate_dataset(
        RegulatoryDataset,
        _read_json(root / "regulatory" / DATASET_VERSION / "rbi_directions.json"),
        root / "regulatory" / DATASET_VERSION / "rbi_directions.json",
    )

    # The loader only accepts these concrete dataset models; narrow the types
    # after validation so the rest of the function stays explicit.
    assert isinstance(rates, RateDataset)
    assert isinstance(prepayment_rules, PrepaymentRuleDataset)
    assert isinstance(regulatory, RegulatoryDataset)

    _check_versions(rates, prepayment_rules, regulatory)

    bundle = PresetBundleResponse(
        dataset_version=DATASET_VERSION,
        rates=rates,
        prepayment_rules=prepayment_rules,
        regulatory=regulatory,
    )
    _check_unique_record_ids(bundle)
    return bundle


def _is_eligible_prepayment_rule(record: PrepaymentRuleRecord) -> bool:
    """Only verified selectable rules with estimator-supported charges count."""
    return (
        record.selectable is True
        and record.provenance.verification_status == VerificationStatus.VERIFIED
        and record.charge.basis in SUPPORTED_PREPAYMENT_CHARGE_BASES
        and record.interest_type in (InterestType.FIXED, InterestType.FLOATING)
    )


def _eligible_rules_by_bank(
    bundle: PresetBundleResponse,
) -> dict[str, list[PrepaymentRuleRecord]]:
    grouped: dict[str, list[PrepaymentRuleRecord]] = {}
    for rule in bundle.prepayment_rules.records:
        if _is_eligible_prepayment_rule(rule):
            grouped.setdefault(rule.bank, []).append(rule)
    return grouped


def _ordered_loan_products(values: set[str]) -> list[str]:
    return [product.value for product in LoanProduct if product.value in values]


def _ordered_interest_types(values: set[str]) -> list[str]:
    return [
        interest_type.value
        for interest_type in MatchInterestType
        if interest_type.value in values
    ]


def load_bank_catalog(data_root: Path | None = None) -> BankCatalogDataset:
    """Read and validate the reviewed bank identity catalog for this version."""
    root = data_root or DATA_ROOT
    path = root / "presets" / DATASET_VERSION / "banks.json"
    catalog = _validate_dataset(BankCatalogDataset, _read_json(path), path)
    assert isinstance(catalog, BankCatalogDataset)
    if catalog.version != DATASET_VERSION:
        raise DatasetLoadError(
            f"bank catalog version {catalog.version!r} does not match "
            f"expected version {DATASET_VERSION!r}"
        )
    return catalog


def build_bank_catalog_response(
    bundle: PresetBundleResponse,
    catalog: BankCatalogDataset,
) -> BankCatalogResponse:
    """Derive a catalog response from eligible rules and reviewed identities.

    The catalog file supplies only stable IDs and exact aliases. Loan products
    and interest types are computed from verified selectable rules so they can
    never claim support that the dataset does not ground.
    """
    if catalog.version != bundle.dataset_version:
        raise DatasetLoadError(
            f"bank catalog version {catalog.version!r} does not match dataset "
            f"version {bundle.dataset_version!r}"
        )

    grouped = _eligible_rules_by_bank(bundle)
    entries: list[BankCatalogEntryResponse] = []
    represented: set[str] = set()

    for item in catalog.banks:
        if item.bank not in grouped:
            raise DatasetLoadError(
                f"bank catalog entry {item.bank_id!r} has no eligible prepayment "
                f"rule for bank {item.bank!r}"
            )
        if item.bank in represented:
            raise DatasetLoadError(
                f"bank catalog contains duplicate entries for bank {item.bank!r}"
            )
        represented.add(item.bank)

        for alias in item.aliases:
            if alias not in grouped:
                raise DatasetLoadError(
                    f"bank catalog alias {alias!r} is not an exact bank name "
                    "backed by an eligible prepayment rule"
                )

        rules = grouped[item.bank]
        products = {
            product.value
            for rule in rules
            for product in rule.applicability.loan_products
        }
        interest_types = {rule.interest_type.value for rule in rules}
        entries.append(
            BankCatalogEntryResponse(
                bank_id=item.bank_id,
                display_name=item.bank,
                aliases=list(item.aliases),
                supported_loan_products=_ordered_loan_products(products),
                supported_interest_types=_ordered_interest_types(interest_types),
            )
        )

    missing = sorted(grouped.keys() - represented)
    if missing:
        raise DatasetLoadError(
            "Eligible banks are missing from the catalog: " + ", ".join(missing)
        )

    entries.sort(key=lambda entry: entry.bank_id)
    return BankCatalogResponse(
        dataset_version=bundle.dataset_version,
        banks=entries,
    )


def build_bank_catalog(
    bundle: PresetBundleResponse,
    data_root: Path | None = None,
) -> BankCatalogResponse:
    """Load and validate the catalog, then derive its grounded response."""
    return build_bank_catalog_response(bundle, load_bank_catalog(data_root))
