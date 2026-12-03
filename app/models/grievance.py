"""A grievance letter for a Claim Check case, and when it was sent and answered."""

import uuid

from sqlalchemy import Column, Date, DateTime, ForeignKey, String, Text
from sqlalchemy.sql import func

from app.database.base import Base


class Grievance(Base):
    __tablename__ = "grievances"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    case_id = Column(String, ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    user_id = Column(String(36), nullable=True, index=True)
    language = Column(String(8), nullable=False, default="en")
    tone = Column(String(16), nullable=False, default="polite")
    subject = Column(String(500), nullable=False)
    body = Column(Text, nullable=False)              # the letter as the user last saved it
    sent_on = Column(Date, nullable=True)            # set when the user marks it sent
    reply_on = Column(Date, nullable=True)           # set when the insurer replies
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
