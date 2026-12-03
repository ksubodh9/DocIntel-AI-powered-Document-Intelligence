"""
Tests for asynchronous upload processing: accept -> queue -> worker.

Embedding/indexing is patched (pgvector needs Postgres), and storage is a
LocalFileStorage in a temp dir, so nothing touches the repo's data/ folder.
"""

from datetime import timedelta

import fitz
import pytest

import app.services.document_service as ds
from app.models.document import Document
from app.services.processing_worker import claim_next, requeue_stale, run_once
from app.storage import LocalFileStorage
from tests.conftest import TestSessionLocal, auth_header

API = "/api/v1"


def make_pdf(text: str = "Room rent is limited to one percent of the sum insured per day.") -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), text)
    data = doc.tobytes()
    doc.close()
    return data


@pytest.fixture
def storage(tmp_path, monkeypatch):
    st = LocalFileStorage(tmp_path)
    monkeypatch.setattr(ds, "get_storage", lambda: st)
    return st


@pytest.fixture(autouse=True)
def clean_documents():
    db = TestSessionLocal()
    db.query(Document).delete()
    db.commit()
    db.close()
    yield


@pytest.fixture
def indexed(monkeypatch):
    calls = []

    def fake_index(doc_id, chunks):
        calls.append((doc_id, len(chunks)))
        return f"doc_{doc_id}"

    monkeypatch.setattr(ds, "index_chunks", fake_index)
    return calls


def accept(storage, data=None, name="policy.pdf", user="user-1"):
    db = TestSessionLocal()
    try:
        return ds.DocumentService(db=db, llm=None, storage=storage).accept_upload(
            data if data is not None else make_pdf(), name, user
        ).id
    finally:
        db.close()


def get(doc_id) -> Document:
    db = TestSessionLocal()
    try:
        return db.get(Document, doc_id)
    finally:
        db.close()


# ── API ───────────────────────────────────────────────────────────────────────

class TestUploadEndpoint:
    def test_valid_upload_returns_202_queued(self, client, user_headers, storage):
        r = client.post(f"{API}/upload", headers=user_headers,
                        files={"file": ("policy.pdf", make_pdf(), "application/pdf")})
        assert r.status_code == 202
        body = r.json()
        assert body["status"] == "queued"
        doc = get(body["document_id"])
        assert storage.exists(doc.file_path)

    def test_invalid_upload_returns_error_immediately(self, client, user_headers, storage):
        r = client.post(f"{API}/upload", headers=user_headers,
                        files={"file": ("broken.pdf", b"%PDF-1.4 not really", "application/pdf")})
        assert r.status_code == 201
        assert r.json()["status"] == "error"
        assert not list(storage.root.rglob("*.pdf"))

    def test_status_endpoint(self, client, user_headers, storage):
        doc_id = accept(storage)
        r = client.get(f"{API}/document/{doc_id}/status", headers=user_headers)
        assert r.status_code == 200
        assert r.json() == {"document_id": doc_id, "status": "queued",
                            "error_message": None, "page_count": 0, "attempts": 0}

    def test_status_endpoint_hides_other_users_documents(self, client, storage):
        doc_id = accept(storage, user="user-1")
        r = client.get(f"{API}/document/{doc_id}/status", headers=auth_header(user_id="user-2"))
        assert r.status_code == 404

    def test_chat_waits_for_processing(self, client, user_headers, storage):
        doc_id = accept(storage)
        r = client.post(f"{API}/chat", headers=user_headers,
                        json={"document_id": doc_id, "message": "What is the room rent limit?"})
        assert r.status_code == 409


# ── Queue ─────────────────────────────────────────────────────────────────────

class TestClaim:
    def test_claims_oldest_first_and_only_once(self, storage):
        first, second = accept(storage), accept(storage)
        db = TestSessionLocal()
        try:
            a = claim_next(db)
            b = claim_next(db)
            assert (a.id, b.id) == (first, second)
            assert a.status == "processing" and a.processing_attempts == 1 and a.claimed_at
            assert claim_next(db) is None
        finally:
            db.close()

    def test_claim_is_atomic(self, storage):
        """A second claimer of the same row gets rowcount 0."""
        doc_id = accept(storage)
        db1, db2 = TestSessionLocal(), TestSessionLocal()
        try:
            assert claim_next(db1).id == doc_id
            assert claim_next(db2) is None
        finally:
            db1.close()
            db2.close()


# ── Worker ────────────────────────────────────────────────────────────────────

class TestRunOnce:
    def test_processes_to_ready(self, storage, indexed):
        doc_id = accept(storage)
        assert run_once(TestSessionLocal, storage) is True
        doc = get(doc_id)
        assert doc.status == "ready"
        assert "Room rent" in doc.full_text
        assert doc.page_count == 1 and doc.processed_at and doc.claimed_at is None
        assert indexed == [(doc_id, indexed[0][1])]
        assert run_once(TestSessionLocal, storage) is False  # queue empty

    def test_transient_failure_retries_then_errors(self, storage, monkeypatch):
        monkeypatch.setattr(ds, "index_chunks", lambda *a: (_ for _ in ()).throw(RuntimeError("db down")))
        doc_id = accept(storage)
        for attempt in (1, 2):
            run_once(TestSessionLocal, storage)
            doc = get(doc_id)
            assert (doc.status, doc.processing_attempts) == ("queued", attempt)
        run_once(TestSessionLocal, storage)
        doc = get(doc_id)
        assert doc.status == "error" and doc.processing_attempts == 3
        assert "db down" not in doc.error_message  # internal detail stays in logs

    def test_missing_original_fails_without_retry(self, storage, indexed):
        doc_id = accept(storage)
        storage.delete(get(doc_id).file_path)
        run_once(TestSessionLocal, storage)
        doc = get(doc_id)
        assert doc.status == "error" and doc.processing_attempts == 1
        assert "missing" in doc.error_message


class TestRequeueStale:
    def _processing(self, storage, minutes_ago, attempts):
        doc_id = accept(storage)
        db = TestSessionLocal()
        doc = db.get(Document, doc_id)
        doc.status = "processing"
        doc.processing_attempts = attempts
        doc.claimed_at = None if minutes_ago is None else ds._utcnow() - timedelta(minutes=minutes_ago)
        db.commit()
        db.close()
        return doc_id

    def test_requeues_old_jobs_and_fails_exhausted_ones(self, storage):
        old = self._processing(storage, 30, 1)
        exhausted = self._processing(storage, 30, 3)
        fresh = self._processing(storage, 1, 1)
        unclaimed = self._processing(storage, None, 1)  # left by the old synchronous upload path
        db = TestSessionLocal()
        try:
            assert requeue_stale(db, stale_minutes=15, max_attempts=3) == 3
        finally:
            db.close()
        assert get(old).status == "queued"
        assert get(exhausted).status == "error"
        assert get(fresh).status == "processing"
        assert get(unclaimed).status == "queued"
