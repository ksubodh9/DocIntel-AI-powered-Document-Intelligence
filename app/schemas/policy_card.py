from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field

from app.claim_check.schemas import DocumentRole
from app.policy_card.schemas import PolicyCardResult


class PolicyDocumentIn(BaseModel):
    document_id: str
    role: DocumentRole


class PolicyCardCreate(BaseModel):
    title: str = Field(default="My policy", min_length=1, max_length=255)
    documents: list[PolicyDocumentIn] = Field(..., min_length=1, max_length=4)


class PolicyDocumentOut(BaseModel):
    document_id: str
    role: DocumentRole
    filename: Optional[str] = None
    status: Optional[str] = None


class PolicyCardOut(BaseModel):
    id: str
    title: str
    status: str
    documents: list[PolicyDocumentOut]
    result: Optional[PolicyCardResult] = None
    error_message: Optional[str] = None
    created_at: Optional[datetime] = None
