"""A case groups a user's documents for one task, e.g. checking a rejected claim."""

import uuid

from sqlalchemy import JSON, Column, DateTime, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.database.base import Base


def _uuid() -> str:
    return str(uuid.uuid4())


class Case(Base):
    __tablename__ = "cases"

    id = Column(String, primary_key=True, default=_uuid)
    user_id = Column(String(36), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    kind = Column(String(50), nullable=False, default="claim_check")
    # draft -> analysing -> done | error
    status = Column(String(50), nullable=False, default="draft")
    result = Column(JSON, nullable=True)          # ClaimCheckReport as JSON
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    documents = relationship("CaseDocument", back_populates="case", cascade="all, delete-orphan")


class CaseDocument(Base):
    __tablename__ = "case_documents"
    __table_args__ = (UniqueConstraint("case_id", "document_id", name="uq_case_document"),)

    id = Column(String, primary_key=True, default=_uuid)
    case_id = Column(String, ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True)
    document_id = Column(String, ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(50), nullable=False)     # DocumentRole value

    case = relationship("Case", back_populates="documents")
