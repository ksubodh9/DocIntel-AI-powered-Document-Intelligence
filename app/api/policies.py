"""
Policy Cards: a policy's limits, waiting periods and exclusions, quoted with pages.

    POST   /policies               create (your documents: one policy wording, optionally a schedule)
    GET    /policies               list yours
    GET    /policies/{id}          one card, with its result once built
    POST   /policies/{id}/build    build or rebuild (409 until every document is ready);
                                   ?background=true returns 202 at once and the client polls GET
    DELETE /policies/{id}          delete the card (documents are kept)
"""

import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session, sessionmaker

from app.api.cases import get_evidence_source
from app.api.routes import _resolve_llm_service
from app.claim_check import DocumentRole
from app.database.base import get_db
from app.middleware.auth import get_current_user
from app.models.document import Document
from app.models.policy_card import PolicyCard
from app.policy_card import PolicyCardBuilder
from app.schemas.policy_card import PolicyCardCreate, PolicyCardOut, PolicyDocumentOut
from app.services.llm_service import LLMError, LLMService

logger = logging.getLogger(__name__)
router = APIRouter()

ALLOWED_ROLES = {DocumentRole.POLICY_WORDING, DocumentRole.POLICY_SCHEDULE}


def _owned(db: Session, card_id: str, user: dict) -> PolicyCard:
    card = db.get(PolicyCard, card_id)
    if not card or (not user.get("is_admin") and card.user_id != user.get("user_id")):
        raise HTTPException(status_code=404, detail="Policy not found.")
    return card


def _out(db: Session, card: PolicyCard) -> PolicyCardOut:
    ids = [d["document_id"] for d in card.documents]
    docs = {d.id: d for d in db.query(Document).filter(Document.id.in_(ids)).all()} if ids else {}
    return PolicyCardOut(
        id=card.id, title=card.title, status=card.status,
        documents=[PolicyDocumentOut(document_id=d["document_id"], role=d["role"],
                                     filename=getattr(docs.get(d["document_id"]), "original_filename", None),
                                     status=getattr(docs.get(d["document_id"]), "status", None))
                   for d in card.documents],
        result=card.result, error_message=card.error_message, created_at=card.created_at,
    )


@router.post("/policies", response_model=PolicyCardOut, status_code=201)
def create_policy(body: PolicyCardCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    ids = [d.document_id for d in body.documents]
    roles = [d.role for d in body.documents]
    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=422, detail="A document can appear only once.")
    if any(r not in ALLOWED_ROLES for r in roles):
        raise HTTPException(status_code=422, detail="Add only the policy wording and the policy schedule.")
    if roles.count(DocumentRole.POLICY_WORDING) != 1:
        raise HTTPException(status_code=422, detail="Add exactly one policy wording.")
    if roles.count(DocumentRole.POLICY_SCHEDULE) > 1:
        raise HTTPException(status_code=422, detail="Add at most one policy schedule.")

    owned = db.query(Document).filter(Document.id.in_(ids)).all()
    if len(owned) != len(ids) or (not user.get("is_admin") and any(d.user_id != user.get("user_id") for d in owned)):
        raise HTTPException(status_code=404, detail="One or more documents were not found.")

    card = PolicyCard(user_id=user.get("user_id"), title=body.title,
                      documents=[{"document_id": d.document_id, "role": d.role.value} for d in body.documents])
    db.add(card)
    db.commit()
    db.refresh(card)
    return _out(db, card)


@router.get("/policies", response_model=list[PolicyCardOut])
def list_policies(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    q = db.query(PolicyCard)
    if not user.get("is_admin"):
        q = q.filter(PolicyCard.user_id == user.get("user_id"))
    return [_out(db, c) for c in q.order_by(PolicyCard.created_at.desc()).all()]


@router.get("/policies/{card_id}", response_model=PolicyCardOut)
def get_policy(card_id: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return _out(db, _owned(db, card_id, user))


@router.delete("/policies/{card_id}", status_code=204)
def delete_policy(card_id: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    db.delete(_owned(db, card_id, user))
    db.commit()


def _run_builder(db: Session, card: PolicyCard, roles: dict, llm: LLMService, source) -> None:
    """Build the card and store the outcome. Raises HTTPException on failure."""
    try:
        result = PolicyCardBuilder(llm, source).build(roles)
    except LLMError as e:
        card.status, card.error_message = "error", e.user_message
        db.commit()
        raise HTTPException(status_code=502, detail=e.user_message)
    except Exception as e:
        logger.exception(f"[Policies] build failed for {card.id}: {e}")
        card.status, card.error_message = "error", "We couldn't read this policy. Please try again."
        db.commit()
        raise HTTPException(status_code=500, detail=card.error_message)

    card.status, card.result, card.error_message = "ready", result.model_dump(mode="json"), None
    # Name the card after the plan once we know it, unless the user named it.
    plan = result.overview.plan_name
    if plan and card.title == "My policy":
        card.title = plan.value[:255]
    db.commit()


BUILD_TIMEOUT = timedelta(minutes=15)


def _stale(card: PolicyCard) -> bool:
    """A build that never finished (server restarted mid-way) may be started again."""
    ts = card.updated_at or card.created_at
    if ts is None:
        return True
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) - ts > BUILD_TIMEOUT


def _build_in_background(session_factory, card_id: str, roles: dict, llm: LLMService, source) -> None:
    db = session_factory()
    try:
        card = db.get(PolicyCard, card_id)
        if card is None:  # deleted while queued
            return
        try:
            _run_builder(db, card, roles, llm, source)
        except HTTPException:
            pass  # already recorded on the card
    finally:
        db.close()


@router.post("/policies/{card_id}/build", response_model=PolicyCardOut)
async def build_policy(
    card_id: str,
    response: Response,
    background_tasks: BackgroundTasks,
    background: bool = False,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    llm: LLMService = Depends(_resolve_llm_service),
    source=Depends(get_evidence_source),
):
    card = _owned(db, card_id, user)
    ids = [d["document_id"] for d in card.documents]
    statuses = {d.id: d.status for d in db.query(Document).filter(Document.id.in_(ids)).all()}
    if any(s == "error" for s in statuses.values()):
        raise HTTPException(status_code=422, detail="A document failed processing; replace it first.")
    if len(statuses) != len(ids) or any(s != "ready" for s in statuses.values()):
        raise HTTPException(status_code=409, detail="Documents are still being processed. Try again shortly.")
    if card.status == "building" and not _stale(card):
        raise HTTPException(status_code=409, detail="This policy is already being read.")

    roles = {d["document_id"]: DocumentRole(d["role"]) for d in card.documents}
    card.status, card.error_message = "building", None
    db.commit()

    if background:
        factory = sessionmaker(bind=db.get_bind(), autocommit=False, autoflush=False)
        background_tasks.add_task(_build_in_background, factory, card.id, roles, llm, source)
        response.status_code = 202
        return _out(db, card)

    await run_in_threadpool(_run_builder, db, card, roles, llm, source)
    db.refresh(card)
    return _out(db, card)
