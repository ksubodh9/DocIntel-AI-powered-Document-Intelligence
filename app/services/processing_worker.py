"""
Background processing for uploaded documents.

The `documents` table is the queue: `accept_upload` leaves a row as
status=queued, and a worker claims it with one atomic UPDATE
(`... WHERE id = :id AND status = 'queued'`). Exactly one claimer sees
rowcount == 1, so this is safe across threads, processes and replicas without
Redis. Works on SQLite (dev/tests) and Postgres (production).

Jobs left in `processing` by a crash or redeploy are re-queued once they are
older than `processing_stale_minutes`.
"""

from __future__ import annotations

import logging
import threading
from datetime import timedelta
from typing import Callable, Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.models.document import Document
from app.services.document_service import DocumentService, _utcnow
from app.storage import FileStorage

logger = logging.getLogger(__name__)

SessionFactory = Callable[[], Session]


def claim_next(db: Session) -> Optional[Document]:
    """Atomically move the oldest queued document to processing and return it."""
    candidates = (
        db.query(Document.id)
        .filter(Document.status == "queued")
        .order_by(Document.created_at)
        .limit(5)
        .all()
    )
    for (doc_id,) in candidates:
        claimed = (
            db.query(Document)
            .filter(Document.id == doc_id, Document.status == "queued")
            .update(
                {
                    Document.status: "processing",
                    Document.claimed_at: _utcnow(),
                    Document.processing_attempts: func.coalesce(Document.processing_attempts, 0) + 1,
                },
                synchronize_session=False,
            )
        )
        db.commit()
        if claimed == 1:
            return db.get(Document, doc_id)
    return None


def requeue_stale(db: Session, stale_minutes: int, max_attempts: int) -> int:
    """Return abandoned `processing` jobs to the queue (or fail them). Returns count."""
    cutoff = _utcnow() - timedelta(minutes=stale_minutes)
    stale = (
        db.query(Document)
        .filter(Document.status == "processing")
        .filter(or_(Document.claimed_at.is_(None), Document.claimed_at < cutoff))
        .all()
    )
    for doc in stale:
        if (doc.processing_attempts or 0) >= max_attempts:
            doc.status = "error"
            doc.error_message = "Processing timed out. Please upload the document again."
            doc.processed_at = _utcnow()
        else:
            doc.status = "queued"
        doc.claimed_at = None
        logger.warning(f"[Worker] Stale job {doc.id} -> {doc.status}")
    db.commit()
    return len(stale)


def run_once(session_factory: SessionFactory, storage: Optional[FileStorage] = None) -> bool:
    """Claim and process one document. Returns True if there was work."""
    settings = get_settings()
    db = session_factory()
    try:
        doc = claim_next(db)
        if doc is None:
            return False
        # Processing never calls the LLM, so no provider is needed here.
        DocumentService(db=db, llm=None, storage=storage).process_document(
            doc, max_attempts=settings.processing_max_attempts
        )
        return True
    finally:
        db.close()


class ProcessingWorker:
    """Polls the queue on N daemon threads until stopped."""

    def __init__(self, session_factory: SessionFactory, threads: int = 1, poll_seconds: float = 2.0):
        self._session_factory = session_factory
        self._threads_wanted = max(1, threads)
        self._poll = poll_seconds
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []

    def start(self) -> None:
        settings = get_settings()
        db = self._session_factory()
        try:
            n = requeue_stale(db, settings.processing_stale_minutes, settings.processing_max_attempts)
            if n:
                logger.info(f"[Worker] Recovered {n} stale job(s) on startup")
        finally:
            db.close()
        for i in range(self._threads_wanted):
            t = threading.Thread(target=self._loop, name=f"doc-worker-{i}", daemon=True)
            t.start()
            self._threads.append(t)
        logger.info(f"[Worker] Started {self._threads_wanted} processing thread(s)")

    def stop(self, timeout: float = 10.0) -> None:
        self._stop.set()
        for t in self._threads:
            t.join(timeout=timeout)
        self._threads.clear()

    def _loop(self) -> None:
        settings = get_settings()
        idle_polls = 0
        while not self._stop.is_set():
            try:
                if run_once(self._session_factory):
                    idle_polls = 0
                    continue  # more work may be waiting
                idle_polls += 1
                if idle_polls % 150 == 0:  # roughly every 5 minutes at the default poll
                    db = self._session_factory()
                    try:
                        requeue_stale(db, settings.processing_stale_minutes, settings.processing_max_attempts)
                    finally:
                        db.close()
            except Exception as e:  # never let the loop die
                logger.exception(f"[Worker] Loop error: {e}")
            self._stop.wait(self._poll)
