"""
Grievance letters for Claim Check cases.

    POST /cases/{id}/letter     draft a letter (not saved): language en|hi, tone polite|firm, optional details
    GET  /cases/{id}/grievance  the saved letter and its escalation timeline (404 if none yet)
    GET  /grievances            all your saved letters with timelines (for alerts and reminders)
    PUT  /cases/{id}/grievance  save the (edited) letter; set sent_on / reply_on to track escalation
"""

import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.api.cases import _owned_case
from app.api.routes import _resolve_llm_service
from app.claim_check.grievance import NoPointsToRaise, build_letter, escalation_timeline, points_to_raise, translate_points
from app.claim_check.schemas import ClaimCheckReport
from app.database.base import get_db
from app.middleware.auth import get_current_user
from app.models.grievance import Grievance
from app.models.case import Case
from app.schemas.grievance import GrievanceListItem, GrievanceOut, GrievanceSave, LetterOut, LetterRequest
from app.services.llm_service import LLMError, LLMService

logger = logging.getLogger(__name__)
router = APIRouter()


def _report(db: Session, case_id: str, user: dict) -> ClaimCheckReport:
    case = _owned_case(db, case_id, user)
    if case.status != "done" or not case.result:
        raise HTTPException(status_code=409, detail="Finish the Claim Check before writing a letter.")
    return ClaimCheckReport.model_validate(case.result)


def _out(g: Grievance) -> GrievanceOut:
    return GrievanceOut(case_id=g.case_id, language=g.language, tone=g.tone, subject=g.subject, body=g.body,
                        sent_on=g.sent_on, reply_on=g.reply_on,
                        timeline=escalation_timeline(g.sent_on, g.reply_on) if g.sent_on else [])


@router.post("/cases/{case_id}/letter", response_model=LetterOut)
async def draft_letter(case_id: str, body: LetterRequest, db: Session = Depends(get_db),
                       user: dict = Depends(get_current_user), llm: LLMService = Depends(_resolve_llm_service)):
    report = _report(db, case_id, user)
    if not points_to_raise(report):
        raise HTTPException(status_code=422, detail="This check found no points to raise, so there is nothing to put in a letter.")
    translations, translated = None, True
    if body.language == "hi":
        try:
            translations = await run_in_threadpool(translate_points, llm, report)
        except LLMError as e:
            raise HTTPException(status_code=502, detail=e.user_message)
        translated = len(translations) == len(points_to_raise(report))
    try:
        letter = build_letter(report, body.language, body.tone, body.details.model_dump(), translations)
    except NoPointsToRaise as e:
        raise HTTPException(status_code=422, detail=str(e))
    return LetterOut(**letter, translated=translated)


@router.get("/cases/{case_id}/grievance", response_model=GrievanceOut)
def get_grievance(case_id: str, db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    case = _owned_case(db, case_id, user)
    g = db.query(Grievance).filter(Grievance.case_id == case.id).first()
    if not g:
        raise HTTPException(status_code=404, detail="No letter saved for this check yet.")
    return _out(g)


@router.put("/cases/{case_id}/grievance", response_model=GrievanceOut)
def save_grievance(case_id: str, body: GrievanceSave, db: Session = Depends(get_db),
                   user: dict = Depends(get_current_user)):
    _report(db, case_id, user)  # ownership, and the check must be finished
    if body.reply_on and not body.sent_on:
        raise HTTPException(status_code=422, detail="Add the date you sent the letter first.")
    if body.reply_on and body.sent_on and body.reply_on < body.sent_on:
        raise HTTPException(status_code=422, detail="The reply can't come before the letter was sent.")
    g = db.query(Grievance).filter(Grievance.case_id == case_id).first()
    if g is None:
        g = Grievance(case_id=case_id, user_id=user.get("user_id"))
        db.add(g)
    g.language, g.tone, g.subject, g.body = body.language, body.tone, body.subject, body.body
    g.sent_on, g.reply_on = body.sent_on, body.reply_on
    db.commit()
    db.refresh(g)
    return _out(g)


@router.get("/grievances", response_model=list[GrievanceListItem])
def list_grievances(db: Session = Depends(get_db), user: dict = Depends(get_current_user)):
    q = db.query(Grievance, Case.title).join(Case, Case.id == Grievance.case_id)
    if not user.get("is_admin"):
        q = q.filter(Grievance.user_id == user.get("user_id"))
    return [GrievanceListItem(case_id=g.case_id, case_title=title, sent_on=g.sent_on, reply_on=g.reply_on,
                              timeline=escalation_timeline(g.sent_on, g.reply_on) if g.sent_on else [])
            for g, title in q.all()]
