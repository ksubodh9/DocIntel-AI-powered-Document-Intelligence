"""Data shapes for Claim Check. Everything a client shows comes from these."""

from __future__ import annotations

from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class DocumentRole(str, Enum):
    POLICY_WORDING = "policy_wording"
    POLICY_SCHEDULE = "policy_schedule"   # sum insured, dates, insured persons
    DECISION_LETTER = "decision_letter"   # rejection / short-settlement letter
    MEDICAL_RECORD = "medical_record"     # discharge summary, reports
    PROPOSAL_FORM = "proposal_form"       # what was declared when buying
    BILL = "bill"
    OTHER = "other"


class Verdict(str, Enum):
    SUPPORTED = "supported"            # the documents back the insurer's reason
    CONTRADICTED = "contradicted"      # the documents contradict it: a point to raise
    NOT_IN_POLICY = "not_in_policy"    # the cited clause/rule does not exist in the policy
    NEEDS_INFO = "needs_info"          # cannot be decided from these documents


class Assertion(BaseModel):
    """One reason or claim the decision letter makes."""
    id: str
    kind: str = "reason"                # reason | waiting_period | non_disclosure | exclusion | deduction | other
    summary: str                        # plain-words restatement
    letter_quote: Optional[str] = None  # verbatim from the letter (None if it failed verification)
    letter_page: Optional[int] = None
    clause_ref: Optional[str] = None    # clause the letter cites, normalised ("4.2")
    amount: Optional[float] = None      # rupees, for deductions
    waiting_months: Optional[int] = None


class Evidence(BaseModel):
    document_id: str
    role: DocumentRole
    page: int
    section_ref: Optional[str] = None
    quote: str                          # verified verbatim excerpt
    location: Optional[dict] = None     # page boxes for highlighting


class Finding(BaseModel):
    assertion_id: str
    verdict: Verdict
    title: str                          # one line, e.g. "The cited clause is about maternity"
    explanation: str
    letter_quote: Optional[str] = None
    evidence: list[Evidence] = Field(default_factory=list)
    computed: Optional[dict] = None     # results of deterministic checks (dates, caps)
    decided_by: str = "llm"             # llm | rule
    clause_found: Optional[bool] = None  # was the clause the letter cites located by its number?


class ClaimCheckReport(BaseModel):
    findings: list[Finding]
    counts: dict[str, int]
    points_to_raise: list[str]
    facts: dict = Field(default_factory=dict)   # dates/amounts extracted from the letter
    dropped_quotes: int = 0                     # LLM quotes that failed verification
    disclaimer: str = (
        "These are points to raise with your insurer, based only on the documents provided. "
        "They are not legal or insurance advice."
    )
