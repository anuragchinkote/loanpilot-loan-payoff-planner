"""Applicability matching over the already-loaded preset bundle.

This service performs no file I/O, network access, or financial calculation. It
only compares a strict user request with the applicability metadata that was
validated at startup.
"""

from __future__ import annotations

from app.schemas import (
    Applicability,
    ConditionalPresetMatch,
    DatasetRecordBase,
    MatchReasonCode,
    PresetBundleResponse,
    PresetMatchExclusion,
    PresetMatchFilters,
    PresetMatchRequest,
    PresetMatchResponse,
    PresetRecordKind,
    PrepaymentRuleRecord,
    RateRecord,
    RegulatoryDirectionRecord,
    VerificationStatus,
)

Record = RateRecord | PrepaymentRuleRecord | RegulatoryDirectionRecord

_UNSAFE_STATUSES = {
    VerificationStatus.UNKNOWN,
    VerificationStatus.VERSION_CONFLICT,
    VerificationStatus.INDICATIVE,
}

_MISSING_DATE_EXPLANATION = (
    "This record matches the supplied filters but has a sanction-date "
    "restriction. A sanction date is required before applicability can be "
    "confirmed; no date is inferred."
)


def _normalize_bank(value: str | None) -> str | None:
    """Normalize whitespace/case without fuzzy or alias matching."""
    if value is None:
        return None
    return " ".join(value.split()).casefold()


def _values(items) -> list[str]:
    return [item.value if hasattr(item, "value") else str(item) for item in items]


def _safety_reasons(record: DatasetRecordBase) -> list[MatchReasonCode]:
    reasons: list[MatchReasonCode] = []
    if not record.selectable:
        reasons.append(MatchReasonCode.NOT_SELECTABLE)
    if record.provenance.verification_status in _UNSAFE_STATUSES:
        reasons.append(MatchReasonCode.UNSAFE_VERIFICATION_STATUS)
    return reasons


def _dimension_reasons(
    record: DatasetRecordBase,
    request: PresetMatchRequest,
) -> list[MatchReasonCode]:
    applicability = record.applicability
    reasons: list[MatchReasonCode] = []

    if request.borrower_type.value not in _values(applicability.borrower_types):
        reasons.append(MatchReasonCode.BORROWER_TYPE_MISMATCH)
    if request.purpose.value not in _values(applicability.purposes):
        reasons.append(MatchReasonCode.PURPOSE_MISMATCH)
    if request.loan_product.value not in _values(applicability.loan_products):
        reasons.append(MatchReasonCode.LOAN_PRODUCT_MISMATCH)
    if request.interest_type.value not in _values(applicability.interest_types):
        reasons.append(MatchReasonCode.INTEREST_TYPE_MISMATCH)
    if request.bank is not None and _normalize_bank(request.bank) != _normalize_bank(
        record.bank
    ):
        reasons.append(MatchReasonCode.BANK_FILTER_MISMATCH)
    return reasons


def _date_reasons(
    applicability: Applicability,
    sanction_date,
) -> tuple[list[MatchReasonCode], bool]:
    """Return date reason codes and whether the record is only conditional."""
    date_from = applicability.sanction_date_from
    date_to = applicability.sanction_date_to

    if date_from is None and date_to is None:
        return [], False

    if sanction_date is None:
        return [MatchReasonCode.MISSING_SANCTION_DATE], True
    if date_from is not None and sanction_date < date_from:
        return [MatchReasonCode.SANCTION_DATE_OUTSIDE_RANGE], False
    if date_to is not None and sanction_date > date_to:
        return [MatchReasonCode.SANCTION_DATE_OUTSIDE_RANGE], False
    return [], False


def _classify(
    records: list[Record],
    record_kind: PresetRecordKind,
    request: PresetMatchRequest,
    confirmed: list[Record],
    conditional: list[ConditionalPresetMatch],
    excluded: list[PresetMatchExclusion],
) -> None:
    for record in records:
        reasons = _safety_reasons(record) + _dimension_reasons(record, request)
        date_reasons, missing_date_only = _date_reasons(
            record.applicability, request.sanction_date
        )

        if missing_date_only and not reasons:
            conditional.append(
                ConditionalPresetMatch(
                    record_kind=record_kind,
                    record=record,
                    reason_codes=[MatchReasonCode.MISSING_SANCTION_DATE],
                    explanation=_MISSING_DATE_EXPLANATION,
                )
            )
            continue

        reasons.extend(date_reasons)
        if reasons:
            excluded.append(
                PresetMatchExclusion(
                    record_id=record.record_id,
                    bank=record.bank,
                    record_kind=record_kind,
                    verification_status=record.provenance.verification_status,
                    reason_codes=reasons,
                )
            )
            continue

        confirmed.append(record)


def match_presets(
    bundle: PresetBundleResponse,
    request: PresetMatchRequest,
) -> PresetMatchResponse:
    """Match applicability metadata without calculating charges or offers."""
    rates: list[Record] = []
    prepayment_rules: list[Record] = []
    regulatory: list[Record] = []
    conditional: list[ConditionalPresetMatch] = []
    excluded: list[PresetMatchExclusion] = []

    _classify(
        bundle.rates.records,
        PresetRecordKind.RATE,
        request,
        rates,
        conditional,
        excluded,
    )
    _classify(
        bundle.prepayment_rules.records,
        PresetRecordKind.BANK_PREPAYMENT_RULE,
        request,
        prepayment_rules,
        conditional,
        excluded,
    )
    _classify(
        bundle.regulatory.records,
        PresetRecordKind.REGULATORY_GUIDANCE,
        request,
        regulatory,
        conditional,
        excluded,
    )

    return PresetMatchResponse(
        dataset_version=bundle.dataset_version,
        filters=PresetMatchFilters(
            borrower_type=request.borrower_type,
            purpose=request.purpose,
            loan_product=request.loan_product,
            interest_type=request.interest_type,
            sanction_date=request.sanction_date,
            bank=request.bank,
        ),
        rates=rates,
        prepayment_rules=prepayment_rules,
        conditional=conditional,
        regulatory=regulatory,
        excluded=excluded,
    )
