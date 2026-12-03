"""Data shapes for the Policy Card. Everything a client shows comes from these."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field

from app.claim_check.schemas import DocumentRole


class Source(BaseModel):
    """Where a line on the card comes from: a verified quote on a page."""
    document_id: str
    role: DocumentRole
    page: int
    section_ref: Optional[str] = None
    quote: str
    location: Optional[dict] = None     # page boxes for highlighting


class OverviewField(BaseModel):
    value: str                          # as written in the document
    source: Source


class Overview(BaseModel):
    plan_name: Optional[OverviewField] = None
    insurer: Optional[OverviewField] = None
    policy_number: Optional[OverviewField] = None
    sum_insured: Optional[OverviewField] = None
    sum_insured_amount: Optional[float] = None      # rupees, parsed in code
    start_date: Optional[OverviewField] = None
    end_date: Optional[OverviewField] = None
    first_inception_date: Optional[OverviewField] = None
    insured_members: list[str] = Field(default_factory=list)


class CardItem(BaseModel):
    """One limit, waiting period or exclusion."""
    id: str                             # L1, W2, X3 ...
    section: str                        # limit | waiting_period | exclusion
    kind: str                           # room_rent | copay | deductible | sub_limit | initial | specific | pre_existing | maternity | other
    title: str                          # plain words, e.g. "Room rent up to 1% of sum insured a day"
    detail: Optional[str] = None        # what it means for the policyholder
    applies_to: Optional[str] = None
    optional: bool = False              # applies only if the policyholder chose it ("if opted")
    percent: Optional[float] = None     # only kept if the number is in the quote
    amount: Optional[float] = None
    months: Optional[int] = None
    days: Optional[int] = None
    computed: Optional[dict] = None     # deterministic results (cover dates, rupee caps)
    source: Source


class PolicyCardResult(BaseModel):
    overview: Overview
    limits: list[CardItem] = Field(default_factory=list)
    waiting_periods: list[CardItem] = Field(default_factory=list)
    exclusions: list[CardItem] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)          # what could not be found
    dropped_quotes: int = 0
    as_of: str                                              # date the waiting-period progress refers to
    disclaimer: str = (
        "Built from your policy documents. Every line is quoted from them with its page; "
        "the insurer's full wording and schedule decide what is payable."
    )
