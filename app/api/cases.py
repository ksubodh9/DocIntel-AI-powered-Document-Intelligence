"""
Cases: group documents by role and run Claim Check on them.

    POST /cases                 create (documents must be yours; one decision letter, a policy wording)
    GET  /cases                 list yours
    GET  /cases/{id}            one case, with its report once analysed
    POST /cases/{id}/analyse    run Claim Check (409 until every document is ready);
                                ?background=true returns 202 at once and the client polls GET
    DELETE /cases/{id}          delete the case (documents are kept)
"""

import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session, sessionmaker

from app.api.routes import _resolve_llm_service
from app.claim_check import ClaimCheckEngine, DocumentRole, VectorEvidenceSource
from app.database.base import get_db
from app.middleware.auth import get_current_user
from app.models.case import Case, CaseDocument
from app.models.document import Document
from app.schemas.case import CaseCreate, CaseDocumentOut, CaseOut
from app.services.llm_service import LLMError, LLMService

logger = logging.getLogger(__name__)
router = APIRouter()


def _owned_case(db: Session, case_id: str, user: dict) -> Case:
    case = db.get(Case, case_id)
    if not case or (not user.get("is_admin") and case.user_id != user.get("user_id")):
        raise HTTPException(status_code=404, detail="Case not found.")
    return case


def _out(db: Session, case: Case) -> CaseOut:
    docs = {d.id: d for d in db.query(Document).filter(
        Document.id.in_([cd.document_id for cd in case.documents])).all()} if case.documents else {}
    return CaseOut(
        id=case.id, title=case.title, kind=case.kind, status=case.status,
        documents=[CaseDocumentOut(document_id=cd.document_id, role=cd.role,
                                   filename=getattr(docs.get(cd.document_id), "original_filename", None),
                                   status=getattr(docs.get(cd.document_id), "status", None))
                   for cd in case.documents],
        result=case.result, error_message=case.error_message, created_at=case.created_at,
    )


@router.post("/cases", response_model=CaseOut, status_code=201)
def create_case(body: CaseCreate, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    ids = [d.document_id for d in body.documents]
    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=422, detail="A document can appear only once in a case.")
    roles = [d.role for d in body.documents]
    if roles.count(DocumentRole.DECISION_LETTER) != 1:
        raise HTTPException(status_code=422, detail="Add exactly one decision (rejection) letter.")
    if DocumentRole.POLICY_WORDING not in roles:
        raise HTTPException(status_code=422, detail="Add the policy wording.")

    owned = db.query(Document).filter(Document.id.in_(ids)).all()
    if len(owned) != len(ids) or (not user.get("is_admin") and any(d.user_id != user.get("user_id") for d in owned)):
        raise HTTPException(status_code=404, detail="One or more documents were not found.")

    case = Case(user_id=user.get("user_id"), title=body.title, kind="claim_check")
    case.documents = [CaseDocument(document_id=d.document_id, role=d.role.value) for d in body.documents]
    db.add(case)
    db.commit()
    db.refresh(case)
    return _out(db, case)


@router.get("/cases", response_model=list[CaseOut])
def list_cases(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    q = db.query(Case)
    if not user.get("is_admin"):
        q = q.filter(Case.user_id == user.get("user_id"))
    return [_out(db, c) for c in q.order_by(Case.created_at.desc()).all()]


@router.get("/cases/{case_id}", response_model=CaseOut)
def get_case(case_id: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    return _out(db, _owned_case(db, case_id, user))


@router.delete("/cases/{case_id}", status_code=204)
def delete_case(case_id: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    from app.models.grievance import Grievance
    case = _owned_case(db, case_id, user)
    db.query(Grievance).filter(Grievance.case_id == case.id).delete()  # not every database cascades
    db.delete(case)
    db.commit()


def get_evidence_source():
    """Dependency so tests can swap in an in-memory source."""
    return VectorEvidenceSource()


def _run_engine(db: Session, case: Case, roles: dict, llm: LLMService, source) -> None:
    """Run Claim Check and store the outcome on the case. Raises HTTPException on failure."""
    try:
        report = ClaimCheckEngine(llm, source).run(roles)
    except LLMError as e:
        case.status, case.error_message = "error", e.user_message
        db.commit()
        raise HTTPException(status_code=502, detail=e.user_message)
    except Exception as e:
        logger.exception(f"[Cases] Claim Check failed for {case.id}: {e}")
        case.status, case.error_message = "error", "We couldn't complete the check. Please try again."
        db.commit()
        raise HTTPException(status_code=500, detail=case.error_message)

    case.status, case.result, case.error_message = "done", report.model_dump(mode="json"), None
    db.commit()


def _analyse_in_background(session_factory, case_id: str, roles: dict, llm: LLMService, source) -> None:
    # The request's session is closed by now; use a fresh one on the same engine.
    db = session_factory()
    try:
        case = db.get(Case, case_id)
        if case is None:  # deleted while queued
            return
        try:
            _run_engine(db, case, roles, llm, source)
        except HTTPException:
            pass  # already recorded on the case
    finally:
        db.close()


@router.post("/cases/{case_id}/analyse", response_model=CaseOut)
async def analyse_case(
    case_id: str,
    response: Response,
    background_tasks: BackgroundTasks,
    background: bool = False,
    db: Session = Depends(get_db),
    user: dict = Depends(get_current_user),
    llm: LLMService = Depends(_resolve_llm_service),
    source=Depends(get_evidence_source),
):
    case = _owned_case(db, case_id, user)
    doc_ids = [cd.document_id for cd in case.documents]
    statuses = {d.id: d.status for d in db.query(Document).filter(Document.id.in_(doc_ids)).all()}
    failed = [i for i, s in statuses.items() if s == "error"]
    if failed:
        raise HTTPException(status_code=422, detail="A document in this case failed processing; replace it first.")
    if any(s != "ready" for s in statuses.values()) or len(statuses) != len(doc_ids):
        raise HTTPException(status_code=409, detail="Documents are still being processed. Try again shortly.")

    roles = {cd.document_id: DocumentRole(cd.role) for cd in case.documents}
    case.status, case.error_message = "analysing", None
    db.commit()

    if background:
        # Mobile clients: a check can take minutes on a local model, longer
        # than a phone will hold a request open.
        factory = sessionmaker(bind=db.get_bind(), autocommit=False, autoflush=False)
        background_tasks.add_task(_analyse_in_background, factory, case.id, roles, llm, source)
        response.status_code = 202
        return _out(db, case)

    await run_in_threadpool(_run_engine, db, case, roles, llm, source)
    db.refresh(case)
    return _out(db, case)
