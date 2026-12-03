from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, Field

Language = Literal["en", "hi"]
Tone = Literal["polite", "firm"]


class LetterDetails(BaseModel):
    """What the user types in; each overrides what was read from the documents."""
    name: Optional[str] = Field(default=None, max_length=120)
    policy_number: Optional[str] = Field(default=None, max_length=80)
    claim_number: Optional[str] = Field(default=None, max_length=80)
    insurer: Optional[str] = Field(default=None, max_length=160)
    patient: Optional[str] = Field(default=None, max_length=120)
    letter_date: Optional[str] = Field(default=None, max_length=40)


class LetterRequest(BaseModel):
    language: Language = "en"
    tone: Tone = "polite"
    details: LetterDetails = Field(default_factory=LetterDetails)


class LetterOut(BaseModel):
    subject: str
    body: str
    blanks: list[str]
    points: int
    language: Language
    tone: Tone
    translated: bool = True       # False when a Hindi translation fell back to English for some point


class GrievanceSave(BaseModel):
    language: Language = "en"
    tone: Tone = "polite"
    subject: str = Field(..., min_length=1, max_length=500)
    body: str = Field(..., min_length=1, max_length=20000)
    sent_on: Optional[date] = None
    reply_on: Optional[date] = None


class TimelineStep(BaseModel):
    key: str
    title: str
    detail: Optional[str] = None
    date: str
    state: str                    # done | due | upcoming | overdue


class GrievanceOut(BaseModel):
    case_id: str
    language: Language
    tone: Tone
    subject: str
    body: str
    sent_on: Optional[date] = None
    reply_on: Optional[date] = None
    timeline: list[TimelineStep] = Field(default_factory=list)


class GrievanceListItem(BaseModel):
    case_id: str
    case_title: str
    sent_on: Optional[date] = None
    reply_on: Optional[date] = None
    timeline: list[TimelineStep] = Field(default_factory=list)
