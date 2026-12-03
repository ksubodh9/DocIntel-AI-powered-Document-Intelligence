"""API tests for /cases and /cases/{id}/analyse (scripted LLM, in-memory evidence)."""

import uuid

import pytest

from app.api.cases import get_evidence_source
from app.api.routes import _resolve_llm_service
from app.claim_check import InMemoryEvidenceSource
from app.claim_check.evaluation import load_case
from app.main import app
from app.models.case import Case
from app.models.document import Document
from app.services.llm_service import LLMError
from tests.conftest import TestSessionLocal, auth_header
from tests.test_claim_check import CASE, ScriptedLLM

API = "/api/v1"
ROLE_BY_FILE = {"letter.txt": "decision_letter", "policy.txt": "policy_wording",
                "discharge.txt": "medical_record", "proposal.txt": "proposal_form"}


def seed(user="user-1", status="ready", name="doc.pdf") -> str:
    doc_id = str(uuid.uuid4())
    db = TestSessionLocal()
    db.add(Document(id=doc_id, user_id=user, filename=f"{doc_id}.pdf", original_filename=name,
                    file_path=f"{user}/{doc_id}.pdf", file_size=1, status=status))
    db.commit()
    db.close()
    return doc_id


@pytest.fixture
def case_docs():
    """Seed the synthetic case's four documents and wire an in-memory source keyed by their ids."""
    documents, _, _ = load_case(CASE)
    ids = {f: seed(name=f) for f in ROLE_BY_FILE}
    source = InMemoryEvidenceSource({ids[f]: pages for f, pages in documents.items()})
    app.dependency_overrides[get_evidence_source] = lambda: source
    app.dependency_overrides[_resolve_llm_service] = lambda: ScriptedLLM()
    yield ids
    app.dependency_overrides.pop(get_evidence_source, None)
    app.dependency_overrides.pop(_resolve_llm_service, None)


def body(ids, **kw):
    return {"title": "Papa's claim", "documents": [{"document_id": ids[f], "role": r} for f, r in ROLE_BY_FILE.items()], **kw}


class TestCreate:
    def test_create_and_get(self, client, user_headers, case_docs):
        r = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs))
        assert r.status_code == 201
        case = r.json()
        assert case["status"] == "draft" and len(case["documents"]) == 4
        assert {d["role"] for d in case["documents"]} == set(ROLE_BY_FILE.values())
        assert client.get(f"{API}/cases/{case['id']}", headers=user_headers).status_code == 200
        assert any(c["id"] == case["id"] for c in client.get(f"{API}/cases", headers=user_headers).json())

    def test_requires_exactly_one_letter_and_a_policy(self, client, user_headers):
        a, b = seed(), seed()
        no_letter = {"documents": [{"document_id": a, "role": "policy_wording"}]}
        two_letters = {"documents": [{"document_id": a, "role": "decision_letter"},
                                     {"document_id": b, "role": "decision_letter"}]}
        no_policy = {"documents": [{"document_id": a, "role": "decision_letter"}]}
        for payload in (no_letter, two_letters, no_policy):
            assert client.post(f"{API}/cases", headers=user_headers, json=payload).status_code == 422

    def test_rejects_unknown_role_and_duplicates(self, client, user_headers):
        a = seed()
        assert client.post(f"{API}/cases", headers=user_headers,
                           json={"documents": [{"document_id": a, "role": "selfie"}]}).status_code == 422
        dup = {"documents": [{"document_id": a, "role": "decision_letter"}, {"document_id": a, "role": "policy_wording"}]}
        assert client.post(f"{API}/cases", headers=user_headers, json=dup).status_code == 422

    def test_cannot_use_someone_elses_document(self, client, user_headers):
        mine, theirs = seed(), seed(user="user-2")
        payload = {"documents": [{"document_id": mine, "role": "decision_letter"},
                                 {"document_id": theirs, "role": "policy_wording"}]}
        assert client.post(f"{API}/cases", headers=user_headers, json=payload).status_code == 404

    def test_other_users_cannot_see_the_case(self, client, user_headers, case_docs):
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()["id"]
        other = auth_header(user_id="user-2")
        assert client.get(f"{API}/cases/{case_id}", headers=other).status_code == 404
        assert client.post(f"{API}/cases/{case_id}/analyse", headers=other).status_code == 404
        assert all(c["id"] != case_id for c in client.get(f"{API}/cases", headers=other).json())


class TestAnalyse:
    def test_analyse_returns_report(self, client, user_headers, case_docs):
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()["id"]
        r = client.post(f"{API}/cases/{case_id}/analyse", headers=user_headers)
        assert r.status_code == 200, r.text
        case = r.json()
        assert case["status"] == "done"
        report = case["result"]
        assert report["counts"] == {"supported": 1, "contradicted": 2, "not_in_policy": 1, "needs_info": 0}
        assert len(report["points_to_raise"]) == 3
        assert "not legal" in report["disclaimer"]
        ev = next(f for f in report["findings"] if f["assertion_id"] == "A1")["evidence"][0]
        assert ev["document_id"] == case_docs["policy.txt"] and ev["section_ref"] == "4.2"
        # stored: a later GET returns the same report
        again = client.get(f"{API}/cases/{case_id}", headers=user_headers).json()
        assert again["result"]["counts"] == report["counts"]

    def test_waits_for_processing(self, client, user_headers, case_docs):
        db = TestSessionLocal()
        db.get(Document, case_docs["discharge.txt"]).status = "processing"
        db.commit()
        db.close()
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()["id"]
        assert client.post(f"{API}/cases/{case_id}/analyse", headers=user_headers).status_code == 409

    def test_llm_failure_marks_case_error(self, client, user_headers, case_docs):
        class Down:
            def complete_json(self, *a, **k):
                raise LLMError("provider exploded with secret detail", user_message="The AI service is busy.")
        app.dependency_overrides[_resolve_llm_service] = lambda: Down()
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()["id"]
        r = client.post(f"{API}/cases/{case_id}/analyse", headers=user_headers)
        assert r.status_code == 502 and "secret" not in r.text
        case = client.get(f"{API}/cases/{case_id}", headers=user_headers).json()
        assert case["status"] == "error" and case["error_message"] == "The AI service is busy."

    def test_delete_keeps_documents(self, client, user_headers, case_docs):
        case_id = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()["id"]
        assert client.delete(f"{API}/cases/{case_id}", headers=user_headers).status_code == 204
        assert client.get(f"{API}/cases/{case_id}", headers=user_headers).status_code == 404
        db = TestSessionLocal()
        assert db.get(Case, case_id) is None and db.get(Document, case_docs["letter.txt"]) is not None
        db.close()


class TestBackgroundAnalyse:
    def test_returns_202_then_report_is_stored(self, client, user_headers, case_docs):
        case = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()
        r = client.post(f"{API}/cases/{case['id']}/analyse?background=true", headers=user_headers)
        assert r.status_code == 202
        assert r.json()["status"] == "analysing"
        # TestClient runs background tasks before returning, so the result is stored now.
        done = client.get(f"{API}/cases/{case['id']}", headers=user_headers).json()
        assert done["status"] == "done"
        assert done["result"]["findings"]

    def test_background_failure_is_recorded(self, client, user_headers, case_docs):
        class Boom:
            def complete_json(self, *a, **k):
                raise LLMError("down", user_message="The service is busy right now.")

        app.dependency_overrides[_resolve_llm_service] = lambda: Boom()
        case = client.post(f"{API}/cases", headers=user_headers, json=body(case_docs)).json()
        r = client.post(f"{API}/cases/{case['id']}/analyse?background=true", headers=user_headers)
        assert r.status_code == 202
        got = client.get(f"{API}/cases/{case['id']}", headers=user_headers).json()
        assert got["status"] == "error"
        assert got["error_message"] == "The service is busy right now."
