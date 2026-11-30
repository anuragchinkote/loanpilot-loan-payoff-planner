"""Pydantic request/response models for the Loan Optimizer API.

Only request/response shaping lives here. All financial math stays in
the calculation engine (app.engine.amortization).
"""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal, InvalidOperation
from enum import Enum
from typing import Annotated, Literal
from urllib.parse import urlparse

from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    HttpUrl,
    field_validator,
    model_validator,
)


class LumpSumEventRequest(BaseModel):
    """A one-off additional principal payment in a 1-based month."""

    model_config = {"extra": "forbid"}

    month: int = Field(gt=0, description="1-based month of the lump sum")
    amount: Decimal = Field(ge=0, description="Lump-sum amount applied to principal")


class StrategyRequest(BaseModel):
    """A repayment strategy layered on top of the baseline EMI.

    ``target_months`` is mutually exclusive with ``extra_monthly_payment``
    and ``lump_sum_events``: either pay a chosen fixed extra amount (plus
    optional lump sums), or let the engine compute the monthly payment needed
    to finish in a target term.
    """

    model_config = {"extra": "forbid"}

    extra_monthly_payment: Decimal = Field(
        default=Decimal("0"),
        ge=0,
        description="Extra amount paid each month on top of the EMI",
    )
    lump_sum_events: list[LumpSumEventRequest] = Field(
        default_factory=list,
        description="One-off principal payments",
    )
    target_months: int | None = Field(
        default=None,
        gt=0,
        description=(
            "Desired payoff term in months; the API computes the required "
            "monthly payment via the engine. Mutually exclusive with "
            "extra_monthly_payment and lump_sum_events."
        ),
    )


class LoanPlanRequest(BaseModel):
    """Input to the loan plan endpoint."""

    model_config = {"extra": "forbid"}

    principal: Decimal = Field(gt=0, description="Loan amount")
    annual_interest_rate: Decimal = Field(
        ge=0, description="Annual interest rate in percent"
    )
    number_of_months: int = Field(
        gt=0, description="Loan term in months (1-based schedule)"
    )
    current_monthly_instalment: Decimal | None = Field(
        default=None,
        gt=0,
        description=(
            "The borrower's actual current monthly instalment. When "
            "provided, the baseline is simulated from this payment instead "
            "of the EMI for the stated tenure, and the modeled payoff term "
            "may differ from number_of_months."
        ),
    )
    strategy: StrategyRequest | None = Field(
        default=None,
        description="Optional repayment strategy; omit for baseline only",
    )


class ScheduleRowResponse(BaseModel):
    """One month of an amortization schedule."""

    month: int
    opening_balance: str
    payment: str
    interest: str
    principal: str
    lump_sum: str
    closing_balance: str


class LoanResultResponse(BaseModel):
    """Aggregated outcome of one loan plan."""

    monthly_payment: str
    total_payment: str
    total_interest: str
    number_of_months: int
    schedule: list[ScheduleRowResponse]


class ComparisonResponse(BaseModel):
    """Comparison between the baseline plan and the strategy plan."""

    interest_saved: str
    months_saved: int
    payment_difference: str


class EmiRequest(BaseModel):
    """Input to the standalone EMI endpoint (guidance before a plan exists)."""

    model_config = {"extra": "forbid"}

    principal: Decimal = Field(gt=0, description="Loan amount")
    annual_interest_rate: Decimal = Field(
        ge=0, description="Annual interest rate in percent"
    )
    number_of_months: int = Field(
        gt=0, description="Loan term in months"
    )


class EmiResponse(BaseModel):
    """The standard EMI that would clear the loan in the stated term."""

    emi: str


class LoanPlanResponse(BaseModel):
    """Full loan plan response."""

    baseline: LoanResultResponse
    strategy: LoanResultResponse
    comparison: ComparisonResponse
    standard_monthly_instalment: str | None = Field(
        default=None,
        description=(
            "The standard EMI that would clear the loan in the stated "
            "remaining tenure. Present when the request supplies a current "
            "monthly instalment, so clients can surface the non-blocking "
            "notice that the entered instalment differs from the standard "
            "amortization estimate."
        ),
    )


# ---------------------------------------------------------------------------
# Version-controlled preset and regulatory datasets
# ---------------------------------------------------------------------------

_ALLOWED_SOURCE_DOMAINS = (
    "rbi.org.in",
    "sbi.co.in",
    "sbi.bank.in",
    "hdfcbank.com",
    "icicibank.com",
)
_DECIMAL_STRING = re.compile(r"^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$")


def _is_official_source(url: HttpUrl) -> bool:
    """Accept only official audit domains (including their subdomains)."""
    hostname = (urlparse(str(url)).hostname or "").lower()
    return any(
        hostname == domain or hostname.endswith(f".{domain}")
        for domain in _ALLOWED_SOURCE_DOMAINS
    )


def _validate_decimal_string(value: str) -> str:
    """Accept only non-negative, plain decimal strings (no exponent/NaN)."""
    if not isinstance(value, str) or not _DECIMAL_STRING.fullmatch(value):
        raise ValueError("must be a non-negative decimal string such as '7.50'")
    try:
        number = Decimal(value)
    except InvalidOperation as exc:
        raise ValueError("must be a valid decimal string") from exc
    if number < 0:
        raise ValueError("must not be negative")
    return value


DecimalString = Annotated[str, AfterValidator(_validate_decimal_string)]


class InterestType(str, Enum):
    FIXED = "fixed"
    FLOATING = "floating"
    ANY = "any"
    UNKNOWN = "unknown"


class VerificationStatus(str, Enum):
    VERIFIED = "verified"
    INDICATIVE = "indicative"
    VERSION_CONFLICT = "version_conflict"
    UNKNOWN = "unknown"


class ChargeBasis(str, Enum):
    NONE = "none"
    PERCENT_OF_PREPAID_AMOUNT = "percent_of_prepaid_amount"
    PERCENT_OF_OUTSTANDING_AMOUNT = "percent_of_outstanding_amount"
    FLAT_AMOUNT = "flat_amount"
    BANK_POLICY = "bank_policy"
    UNKNOWN = "unknown"


# The only charge bases the server-side estimator can currently apply. A bank
# is catalog-eligible only if at least one verified selectable rule uses one of
# these bases; unsupported bases remain visible as research in the raw presets.
SUPPORTED_PREPAYMENT_CHARGE_BASES: tuple[ChargeBasis, ...] = (
    ChargeBasis.NONE,
    ChargeBasis.PERCENT_OF_PREPAID_AMOUNT,
)


class RateBasis(str, Enum):
    INDICATIVE_ANNUAL_PERCENTAGE = "indicative_annual_percentage"
    PUBLISHED_CARD_RATE = "published_card_rate"
    UNKNOWN = "unknown"


class BorrowerType(str, Enum):
    INDIVIDUAL = "individual"
    INDIVIDUAL_WITH_COOBLIGANT = "individual_with_coobligant"
    MICRO_SMALL_ENTERPRISE = "micro_small_enterprise"
    NON_INDIVIDUAL = "non_individual"
    UNKNOWN = "unknown"


class LoanPurpose(str, Enum):
    NON_BUSINESS = "non_business"
    BUSINESS = "business"
    ANY = "any"
    UNKNOWN = "unknown"


class LoanProduct(str, Enum):
    """Controlled product identifiers used by version-controlled datasets."""

    HOME_LOAN = "home_loan"
    HOME_IMPROVEMENT_LOAN = "home_improvement_loan"
    LAND_LOAN = "land_loan"
    MONEY_SAVER_LOAN = "money_saver_loan"
    INDIVIDUAL_NON_BUSINESS_LOANS = "individual_non_business_loans"
    BUSINESS_LOANS = "business_loans"


class Applicability(BaseModel):
    """Conditions under which a sourced record may apply."""

    model_config = {"extra": "forbid"}

    borrower_types: list[BorrowerType] = Field(min_length=1)
    purposes: list[LoanPurpose] = Field(min_length=1)
    loan_products: list[LoanProduct] = Field(min_length=1)
    interest_types: list[InterestType] = Field(default_factory=list)
    sanction_date_from: date | None = None
    sanction_date_to: date | None = None
    notes: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_date_order(self) -> Applicability:
        if (
            self.sanction_date_from
            and self.sanction_date_to
            and self.sanction_date_from > self.sanction_date_to
        ):
            raise ValueError("sanction_date_from must not be after sanction_date_to")
        return self


class SourceProvenance(BaseModel):
    """Required provenance for every version-controlled record."""

    model_config = {"extra": "forbid"}

    source_url: HttpUrl
    supporting_source_urls: list[HttpUrl] = Field(default_factory=list)
    document_title: str = Field(min_length=1)
    retrieved_on: date
    verified_on: date
    effective_date: date | None = None
    verification_status: VerificationStatus

    @model_validator(mode="after")
    def _check_provenance(self) -> SourceProvenance:
        if self.verified_on < self.retrieved_on:
            raise ValueError("verified_on must not be before retrieved_on")
        if not _is_official_source(self.source_url):
            raise ValueError("source_url must use an official audit domain")
        for supporting_url in self.supporting_source_urls:
            if not _is_official_source(supporting_url):
                raise ValueError(
                    "supporting_source_urls must use official audit domains"
                )
        return self


class DatasetRecordBase(BaseModel):
    """Fields shared by rate records and prepayment-rule records."""

    model_config = {"extra": "forbid"}

    record_id: str = Field(pattern=r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$")
    bank: str = Field(min_length=1)
    product: str = Field(min_length=1)
    interest_type: InterestType
    applicability: Applicability
    provenance: SourceProvenance
    selectable: bool = Field(
        description="Must be explicit; True opts the record into concrete preset use"
    )
    notes: list[str] = Field(default_factory=list)
    exceptions: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_selectable_safety(self) -> DatasetRecordBase:
        if not self.selectable:
            return self

        status = self.provenance.verification_status
        if status in {
            VerificationStatus.UNKNOWN,
            VerificationStatus.VERSION_CONFLICT,
            VerificationStatus.INDICATIVE,
        }:
            raise ValueError(f"{status.value} records must not be selectable")

        if not self.applicability.interest_types:
            raise ValueError(
                "selectable records require non-empty applicability.interest_types"
            )
        if any(
            interest_type in {InterestType.ANY, InterestType.UNKNOWN}
            for interest_type in self.applicability.interest_types
        ):
            raise ValueError(
                "selectable records must not use ANY/UNKNOWN interest-type wildcards"
            )
        if self.applicability.interest_types != [self.interest_type]:
            raise ValueError("record.interest_type must match applicability.interest_types")

        if not self.applicability.loan_products:
            raise ValueError(
                "selectable records require non-empty applicability.loan_products"
            )
        return self


class RateValue(BaseModel):
    """A published annual percentage rate, never a sanctioned quote."""

    model_config = {"extra": "forbid"}

    basis: RateBasis
    value: DecimalString | None = None
    minimum: DecimalString | None = None
    maximum: DecimalString | None = None
    qualifier: str | None = None

    @model_validator(mode="after")
    def _check_rate_shape(self) -> RateValue:
        if self.basis == RateBasis.UNKNOWN:
            if any(
                item is not None
                for item in (self.value, self.minimum, self.maximum)
            ):
                raise ValueError("unknown basis must not carry a numeric rate")
            return self
        has_value = self.value is not None
        has_minimum = self.minimum is not None
        has_maximum = self.maximum is not None
        if has_value and (has_minimum or has_maximum):
            raise ValueError("provide value or minimum[/maximum], not both")
        if has_maximum and not has_minimum:
            raise ValueError("maximum requires minimum")
        if not has_value and not has_minimum:
            raise ValueError("provide value or minimum[/maximum]")
        if (
            has_minimum
            and has_maximum
            and Decimal(self.minimum or "0") > Decimal(self.maximum or "0")
        ):
            raise ValueError("minimum must not exceed maximum")
        return self


class ChargeValue(BaseModel):
    """A published prepayment charge, kept separate from rate records."""

    model_config = {"extra": "forbid"}

    basis: ChargeBasis
    value: DecimalString | None = None
    currency: str = "INR"
    description: str = Field(min_length=1)

    @model_validator(mode="after")
    def _check_charge_shape(self) -> ChargeValue:
        needs_value = self.basis in {
            ChargeBasis.PERCENT_OF_PREPAID_AMOUNT,
            ChargeBasis.PERCENT_OF_OUTSTANDING_AMOUNT,
            ChargeBasis.FLAT_AMOUNT,
        }
        if needs_value and self.value is None:
            raise ValueError("charge value is required for this basis")
        if not needs_value and self.value is not None:
            raise ValueError("charge value must be omitted for this basis")
        return self


class RateRecord(DatasetRecordBase):
    rate: RateValue


class PrepaymentRuleRecord(DatasetRecordBase):
    charge: ChargeValue

    @model_validator(mode="after")
    def _check_selectable_rule_has_effective_date(self) -> PrepaymentRuleRecord:
        if self.selectable and self.provenance.effective_date is None:
            raise ValueError(
                "selectable prepayment rules require provenance.effective_date"
            )
        return self


class RegulatoryDirectionRecord(DatasetRecordBase):
    """Regulatory guidance, not a bank-specific offer or rate."""

    record_kind: Literal["regulatory_guidance"] = Field(
        default="regulatory_guidance",
        description="Identifies this record as regulatory guidance, not a bank-specific offer.",
    )
    regulator: str = Field(default="Reserve Bank of India", min_length=1)
    direction_reference: str = Field(min_length=1)
    regulated_entities: list[str] = Field(min_length=1)
    charge: ChargeValue


class RateDataset(BaseModel):
    model_config = {"extra": "forbid"}

    version: str = Field(pattern=r"^v[0-9]+$")
    records: list[RateRecord] = Field(min_length=1)


class PrepaymentRuleDataset(BaseModel):
    model_config = {"extra": "forbid"}

    version: str = Field(pattern=r"^v[0-9]+$")
    records: list[PrepaymentRuleRecord] = Field(min_length=1)


class RegulatoryDataset(BaseModel):
    model_config = {"extra": "forbid"}

    version: str = Field(pattern=r"^v[0-9]+$")
    records: list[RegulatoryDirectionRecord] = Field(min_length=1)


class PresetBundleResponse(BaseModel):
    """Read-only preset/regulatory response with provenance intact."""

    dataset_version: str = Field(pattern=r"^v[0-9]+$")
    rates: RateDataset
    prepayment_rules: PrepaymentRuleDataset
    regulatory: RegulatoryDataset


class MatchBorrowerType(str, Enum):
    """Concrete borrower types a user may submit to the matcher."""

    INDIVIDUAL = "individual"
    INDIVIDUAL_WITH_COOBLIGANT = "individual_with_coobligant"
    MICRO_SMALL_ENTERPRISE = "micro_small_enterprise"
    NON_INDIVIDUAL = "non_individual"


class MatchLoanPurpose(str, Enum):
    """Concrete loan purposes a user may submit to the matcher."""

    NON_BUSINESS = "non_business"
    BUSINESS = "business"


class MatchInterestType(str, Enum):
    """Concrete interest types a user may submit to the matcher."""

    FIXED = "fixed"
    FLOATING = "floating"


def _normalize_catalog_name(value: str) -> str:
    """Normalize whitespace only; aliases remain exact, never fuzzy."""
    normalized = " ".join(value.split())
    if not normalized:
        raise ValueError("must not be blank")
    return normalized


def _catalog_name_key(value: str) -> str:
    """Case-folded exact key used only for collision checks."""
    return " ".join(value.split()).casefold()


class BankCatalogEntry(BaseModel):
    """Reviewed identity metadata for a bank already present in the dataset."""

    model_config = {"extra": "forbid"}

    bank_id: str = Field(pattern=r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$")
    bank: str = Field(min_length=1)
    aliases: list[str] = Field(min_length=1)

    @field_validator("bank")
    @classmethod
    def _normalize_bank(cls, value: str) -> str:
        return _normalize_catalog_name(value)

    @field_validator("aliases")
    @classmethod
    def _normalize_aliases(cls, values: list[str]) -> list[str]:
        normalized = [_normalize_catalog_name(value) for value in values]
        return list(dict.fromkeys(normalized))


class BankCatalogDataset(BaseModel):
    model_config = {"extra": "forbid"}

    version: str = Field(pattern=r"^v[0-9]+$")
    banks: list[BankCatalogEntry]

    @model_validator(mode="after")
    def _check_unique_bank_identities(self) -> BankCatalogDataset:
        seen_ids: set[str] = set()
        owners: dict[str, str] = {}

        def claim(value: str, bank_id: str, field: str) -> None:
            key = _catalog_name_key(value)
            owner = owners.get(key)
            if owner is not None and owner != bank_id:
                raise ValueError(
                    f"{field} {value!r} is shared by banks {owner!r} and {bank_id!r}"
                )
            owners[key] = bank_id

        for entry in self.banks:
            if entry.bank_id in seen_ids:
                raise ValueError(f"duplicate bank_id {entry.bank_id!r}")
            seen_ids.add(entry.bank_id)
            claim(entry.bank, entry.bank_id, "bank")
            for alias in entry.aliases:
                claim(alias, entry.bank_id, "alias")
        return self


class BankCatalogEntryResponse(BaseModel):
    """A supported bank with applicability grounded in eligible rule records."""

    model_config = {"extra": "forbid"}

    bank_id: str = Field(pattern=r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$")
    display_name: str = Field(min_length=1)
    aliases: list[str] = Field(min_length=1)
    supported_loan_products: list[LoanProduct]
    supported_interest_types: list[MatchInterestType]


class BankCatalogResponse(BaseModel):
    """Read-only catalog derived from the validated server-side datasets."""

    model_config = {"extra": "forbid"}

    dataset_version: str = Field(pattern=r"^v[0-9]+$")
    banks: list[BankCatalogEntryResponse]


class PresetMatchRequest(BaseModel):
    """Strict applicability filters for POST /api/v1/presets/match."""

    model_config = {"extra": "forbid"}

    borrower_type: MatchBorrowerType
    purpose: MatchLoanPurpose
    loan_product: LoanProduct
    interest_type: MatchInterestType
    sanction_date: date | None = None
    bank: str | None = Field(default=None, min_length=1)

    @field_validator("bank")
    @classmethod
    def _normalize_bank(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("bank must not be blank")
        return normalized


class PresetMatchFilters(BaseModel):
    """The normalized filters used for a match, echoed in the response."""

    model_config = {"extra": "forbid"}

    borrower_type: MatchBorrowerType
    purpose: MatchLoanPurpose
    loan_product: LoanProduct
    interest_type: MatchInterestType
    sanction_date: date | None
    bank: str | None


class PresetRecordKind(str, Enum):
    """Stable record categories used in match results."""

    RATE = "rate"
    BANK_PREPAYMENT_RULE = "bank_prepayment_rule"
    REGULATORY_GUIDANCE = "regulatory_guidance"


class MatchReasonCode(str, Enum):
    """Stable, non-UI reason codes for conditional and excluded records."""

    NOT_SELECTABLE = "not_selectable"
    UNSAFE_VERIFICATION_STATUS = "unsafe_verification_status"
    BORROWER_TYPE_MISMATCH = "borrower_type_mismatch"
    PURPOSE_MISMATCH = "purpose_mismatch"
    LOAN_PRODUCT_MISMATCH = "loan_product_mismatch"
    INTEREST_TYPE_MISMATCH = "interest_type_mismatch"
    SANCTION_DATE_OUTSIDE_RANGE = "sanction_date_outside_range"
    MISSING_SANCTION_DATE = "missing_sanction_date"
    BANK_FILTER_MISMATCH = "bank_filter_mismatch"


class ConditionalPresetMatch(BaseModel):
    """A selectable record that matches except for missing sanction-date data."""

    model_config = {"extra": "forbid"}

    record_kind: PresetRecordKind
    record: RateRecord | PrepaymentRuleRecord | RegulatoryDirectionRecord
    reason_codes: list[MatchReasonCode] = Field(min_length=1)
    explanation: str = Field(min_length=1)


class PresetMatchExclusion(BaseModel):
    """Why a source record was not returned as a confirmed match."""

    model_config = {"extra": "forbid"}

    record_id: str
    bank: str
    record_kind: PresetRecordKind
    verification_status: VerificationStatus
    reason_codes: list[MatchReasonCode] = Field(min_length=1)


class PresetMatchResponse(BaseModel):
    """Applicability-only match result with original records preserved."""

    model_config = {"extra": "forbid"}

    dataset_version: str = Field(pattern=r"^v[0-9]+$")
    filters: PresetMatchFilters
    match_scope: Literal["applicability_only"] = "applicability_only"
    rates: list[RateRecord] = Field(default_factory=list)
    prepayment_rules: list[PrepaymentRuleRecord] = Field(default_factory=list)
    conditional: list[ConditionalPresetMatch] = Field(default_factory=list)
    regulatory: list[RegulatoryDirectionRecord] = Field(default_factory=list)
    excluded: list[PresetMatchExclusion] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Optional plan-with-charges contract (additive V1 route)
# ---------------------------------------------------------------------------


class PlanWithChargesRequest(LoanPlanRequest, PresetMatchRequest):
    """Strict request for an optional charge-aware plan.

    Financial inputs and applicability filters are inherited from the existing
    V1 request models. The only additions are the server-dataset identifiers;
    no charge percentage, basis, amount, or tax value is accepted.
    """

    model_config = {"extra": "forbid"}

    # Charge rules are bank-specific. The inherited Pydantic validator still
    # normalizes whitespace and rejects blank strings for this override.
    bank: str = Field(
        min_length=1,
        description="Bank whose prepayment rule is selected",
    )
    rule_record_id: str = Field(
        pattern=r"^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$",
        description="record_id of the bank prepayment rule in the server dataset",
    )
    dataset_version: str = Field(
        pattern=r"^v[0-9]+$",
        description="Version of the server-side preset dataset to resolve against",
    )


class ApplicabilityConfirmationResponse(BaseModel):
    """Confirmation that the selected rule survived the existing matcher."""

    model_config = {"extra": "forbid"}

    confirmed: bool
    matched_rule_ids: list[str] = Field(default_factory=list)
    reason_codes: list[str] = Field(default_factory=list)


class ChargeEstimateResponse(BaseModel):
    """Charge result kept separate from the amortization plan."""

    model_config = {"extra": "forbid"}

    status: Literal["available", "unavailable"]
    charge_basis: (
        Literal[
            "none",
            "percent_of_prepaid_amount",
            "percent_of_outstanding_amount",
            "flat_amount",
            "bank_policy",
            "unknown",
        ]
        | None
    ) = None
    charge_status: Literal["known_zero", "calculated"] | None = None
    charge_calculation_scope: Literal["schedule_month_aggregate"] | None = None
    gross_interest_saved: str | None = None
    prepayment_charge: str | None = None
    tax_status: Literal["not_documented", "not_applicable"] | None = None
    net_savings_before_tax: str | None = None
    applied_prepayment_total: str | None = None
    reason_codes: list[str] = Field(default_factory=list)


class PlanWithChargesResponse(BaseModel):
    """Existing loan plan plus a separate, source-constrained charge estimate."""

    model_config = {"extra": "forbid"}

    status: Literal["available", "unavailable"]
    dataset_version: str
    selected_rule_record_id: str
    applicability: ApplicabilityConfirmationResponse
    loan_plan: LoanPlanResponse | None = None
    charge_estimate: ChargeEstimateResponse
    reason_codes: list[str] = Field(default_factory=list)
