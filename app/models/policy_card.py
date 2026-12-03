"""A Policy Card: a policy's key terms read from the user's wording and schedule."""

import uuid

from sqlalchemy import JSON, Column, DateTime, String, Text
from sqlalchemy.sql import func

from app.database.base import Base


def _uuid() -> str:
    return str(uuid.uuid4())


class PolicyCard(Base):
    __tablename__ = "policy_cards"

    id = Column(String, primary_key=True, default=_uuid)
    user_id = Column(String(36), nullable=True, index=True)
    title = Column(String(255), nullable=False)
    # draft -> building -> ready | error
    status = Column(String(50), nullable=False, default="draft")
    documents = Column(JSON, nullable=False)      # [{"document_id": ..., "role": ...}]
    result = Column(JSON, nullable=True)          # PolicyCardResult as JSON
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
