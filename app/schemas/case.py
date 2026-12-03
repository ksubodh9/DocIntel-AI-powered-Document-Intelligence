from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field

from app.claim_check.schemas import ClaimCheckReport, DocumentRole


class CaseDocumentIn(BaseModel):
    document_id: str
    role: DocumentRole


class CaseCreate(BaseModel):
    title: str = Field(default="Claim check", min_length=1, max_length=255)
    documents: list[CaseDocumentIn] = Field(..., min_length=1, max_length=12)


class CaseDocumentOut(BaseModel):
    document_id: str
    role: DocumentRole
    filename: Optional[str] = None
    status: Optional[str] = None


class CaseOut(BaseModel):
    id: str
    title: str
    kind: str
    status: str
    documents: list[CaseDocumentOut]
    result: Optional[ClaimCheckReport] = None
    error_message: Optional[str] = None
    created_at: Optional[datetime] = None
