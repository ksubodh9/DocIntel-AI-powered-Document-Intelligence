"""Grievance letter (templates, blanks, Hindi), escalation timeline, and the /cases/{id}/letter + /grievance API."""

from datetime import date

import pytest

from app.api.routes import _resolve_llm_service
from app.claim_check.grievance import (
    NoPointsToRaise, _rupees, build_letter, escalation_timeline, translate_points,
)
from app.claim_check.schemas import ClaimCheckReport, DocumentRole, Evidence, Finding, Verdict
from app.main import app
from tests.conftest import auth_header
from tests.test_cases_api import API, body, case_docs  # noqa: F401 — fixture

TODAY = date(2026, 12, 3)


def report(facts=None, verdicts=(Verdict.CONTRADICTED, Verdict.SUPPORTED, Verdict.NOT_IN_POLICY)) -> ClaimCheckReport:
    ev = Evidence(document_id="p", role=DocumentRole.POLICY_WORDING, page=3, section_ref="4.2",
                  quote="Expenses related to pregnancy, childbirth and complications thereof are excluded")
    letter_ev = Evidence(document_id="l", role=DocumentRole.DECISION_LETTER, page=1, quote="not payable")
    findings = [
        Finding(assertion_id=f"A{i}", verdict=v, title=f"Point {i}", explanation=f"Explanation {i} with 24 months.",
                evidence=[ev, letter_ev] if i == 1 else [])
        for i, v in enumerate(verdicts, 1)
    ]
    return ClaimCheckReport(findings=findings, counts={}, points_to_raise=[], facts=facts or {}, dropped_quotes=0,
                            disclaimer="")


FACTS = {"policy_number": "P-123", "claim_number": "C-9", "insurer_name": "Star Health", "letter_date": "05.10.2026",
         "patient_name": "Ramesh", "claimed_amount": 124400.0, "approved_amount": 58620.0}


class TestLetter:
    def test_only_points_to_raise_with_verbatim_quotes(self):
        letter = build_letter(report(FACTS), "en", "polite", details={"name": "Subodh"}, today=TODAY)
        body_ = letter["body"]
        assert letter["points"] == 2 and letter["blanks"] == []
        assert "1. Point 1" in body_ and "2. Point 3" in body_ and "Point 2" not in body_     # supported is left out
        assert '(page 3, clause 4.2): "Expenses related to pregnancy, childbirth' in body_
        assert "not payable" not in body_                    # the insurer's own letter isn't quoted back
        assert "₹1,24,400" in body_ and "₹58,620" in body_
        assert "Star Health" in body_ and "Subodh" in body_ and "03/12/2026" in body_
        assert letter["subject"] == "Request for review of claim C-9 under policy P-123"

    def test_missing_details_become_blanks_never_invented(self):
        letter = build_letter(report({}), "en", "firm", today=TODAY)
        assert "[FILL IN: policy number]" in letter["body"] and "[FILL IN: your name]" in letter["body"]
        assert set(letter["blanks"]) >= {"policy number", "claim number", "your name", "insurance company"}
        assert "14 days" in letter["body"] and letter["subject"].startswith("Grievance:")

    def test_user_details_override_documents(self):
        letter = build_letter(report(FACTS), details={"policy_number": "P-999", "name": " "}, today=TODAY)
        assert "P-999" in letter["body"] and "P-123" not in letter["body"]
        assert "your name" in letter["blanks"]               # blank strings don't count

    def test_hindi_keeps_policy_quotes_in_english(self):
        tr = {"A1": {"title": "बिंदु 1", "explanation": "व्याख्या 1, 24 महीने।"}}
        letter = build_letter(report(FACTS), "hi", "polite", details={"name": "सुबोध"}, translations=tr, today=TODAY)
        assert letter["body"].startswith("सेवा में")
        assert "1. बिंदु 1" in letter["body"] and "2. Point 3" in letter["body"]   # untranslated point stays English
        assert '"Expenses related to pregnancy, childbirth' in letter["body"]
        assert "क्लॉज़ 4.2" in letter["body"]

    def test_findings_addressed_to_the_policyholder_are_turned_round(self):
        r = report(FACTS)
        r.findings[0].title = "Your hypertension was disclosed"
        r.findings[0].explanation = "The proposal form in your documents lists it."
        body_ = build_letter(r, today=TODAY)["body"]
        assert "1. The hypertension was disclosed" in body_ and "in the documents lists it" in body_

    def test_no_points_no_letter(self):
        with pytest.raises(NoPointsToRaise):
            build_letter(report(verdicts=(Verdict.SUPPORTED,)))

    def test_rupees(self):
        assert _rupees(124400) == "₹1,24,400" and _rupees(5000) == "₹5,000" and _rupees(10000000) == "₹1,00,00,000"
        assert _rupees(950) == "₹950"


class FakeTranslator:
    def __init__(self, change_number=False):
        self.change_number = change_number

    def complete_json(self, prompt, system_prompt=None, **_):
        assert "UNTRUSTED DATA" in system_prompt and "id: A1" in prompt and "id: A2" not in prompt
        months = "36" if self.change_number else "24"
        return {"items": [{"id": "A1", "title": "बिंदु 1", "explanation": f"व्याख्या 1, {months} महीने।"},
                          {"id": "A3", "title": "बिंदु 3", "explanation": "व्याख्या 3, 24 महीने।"}]}


class TestTranslate:
    def test_translations_must_keep_every_number(self):
        assert set(translate_points(FakeTranslator(), report())) == {"A1", "A3"}
        assert set(translate_points(FakeTranslator(change_number=True), report())) == {"A3"}


class TestTimeline:
    def test_no_reply_yet(self):
        steps = {s["key"]: s for s in escalation_timeline("2026-11-20", today=TODAY)}
        assert steps["insurer_reply"]["date"] == "2026-12-04" and steps["insurer_reply"]["state"] == "due"
        assert steps["ombudsman_open"]["date"] == "2026-12-20" and steps["ombudsman_open"]["state"] == "upcoming"
        assert steps["ombudsman_deadline"]["date"] == "2027-12-20"

    def test_after_a_reply(self):
        steps = {s["key"]: s for s in escalation_timeline("2026-10-01", reply_on="2026-10-10", today=TODAY)}
        assert steps["insurer_reply"]["state"] == "done"
        assert steps["ombudsman_open"]["date"] == "2026-10-10" and steps["ombudsman_open"]["state"] == "done"
        assert steps["ombudsman_deadline"]["date"] == "2027-10-10"

    def test_overdue_insurer(self):
        steps = {s["key"]: s for s in escalation_timeline("2026-10-01", today=TODAY)}
        assert steps["insurer_reply"]["state"] == "overdue"

    def test_needs_a_sent_date(self):
        assert escalation_timeline(None) == []


class TestApi:
    def _done_case(self, client, user_headers, ids):
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(ids)).json()["id"]
        assert client.post(f"{API}/cases/{case_id}/analyse", headers=user_headers).json()["status"] == "done"
        return case_id

    def test_draft_save_and_track(self, client, user_headers, case_docs):
        case_id = self._done_case(client, user_headers, case_docs)
        r = client.post(f"{API}/cases/{case_id}/letter", headers=user_headers,
                        json={"language": "en", "tone": "firm", "details": {"name": "Subodh"}})
        assert r.status_code == 200, r.text
        letter = r.json()
        assert letter["points"] == 3 and "Subodh" in letter["body"]
        assert client.get(f"{API}/cases/{case_id}/grievance", headers=user_headers).status_code == 404

        saved = client.put(f"{API}/cases/{case_id}/grievance", headers=user_headers,
                           json={"subject": letter["subject"], "body": letter["body"] + "\nEdited.", "tone": "firm"})
        assert saved.status_code == 200 and saved.json()["timeline"] == []
        sent = client.put(f"{API}/cases/{case_id}/grievance", headers=user_headers,
                          json={"subject": letter["subject"], "body": "x", "sent_on": "2026-11-20"}).json()
        assert [s["key"] for s in sent["timeline"]][:2] == ["sent", "insurer_reply"]
        again = client.get(f"{API}/cases/{case_id}/grievance", headers=user_headers).json()
        assert again["sent_on"] == "2026-11-20" and again["body"] == "x"
        listed = client.get(f"{API}/grievances", headers=user_headers).json()
        mine = next(g for g in listed if g["case_id"] == case_id)
        assert mine["case_title"] == "Papa's claim" and len(mine["timeline"]) == 4
        assert all(g["case_id"] != case_id for g in client.get(f"{API}/grievances", headers=auth_header(user_id="user-2")).json())

    def test_hindi_letter(self, client, user_headers, case_docs):
        case_id = self._done_case(client, user_headers, case_docs)

        class Translator:
            def complete_json(self, prompt, system_prompt=None, **_):
                return {"items": []}   # nothing usable: English kept, flagged

        app.dependency_overrides[_resolve_llm_service] = lambda: Translator()
        r = client.post(f"{API}/cases/{case_id}/letter", headers=user_headers, json={"language": "hi"})
        assert r.status_code == 200 and r.json()["body"].startswith("सेवा में") and r.json()["translated"] is False

    def test_rules(self, client, user_headers, case_docs):
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()["id"]
        assert client.post(f"{API}/cases/{case_id}/letter", headers=user_headers, json={}).status_code == 409  # not analysed
        case_id = self._done_case(client, user_headers, case_docs)
        bad = {"subject": "s", "body": "b", "reply_on": "2026-11-01"}
        assert client.put(f"{API}/cases/{case_id}/grievance", headers=user_headers, json=bad).status_code == 422
        bad = {"subject": "s", "body": "b", "sent_on": "2026-11-05", "reply_on": "2026-11-01"}
        assert client.put(f"{API}/cases/{case_id}/grievance", headers=user_headers, json=bad).status_code == 422
        assert client.post(f"{API}/cases/{case_id}/letter", headers=user_headers, json={"language": "fr"}).status_code == 422
        other = auth_header(user_id="user-2")
        assert client.post(f"{API}/cases/{case_id}/letter", headers=other, json={}).status_code == 404
        assert client.get(f"{API}/cases/{case_id}/grievance", headers=other).status_code == 404
        # deleting the case deletes its letter
        client.put(f"{API}/cases/{case_id}/grievance", headers=user_headers, json={"subject": "s", "body": "b"})
        assert client.delete(f"{API}/cases/{case_id}", headers=user_headers).status_code == 204
