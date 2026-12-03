"""
Document service: orchestrates document processing, RAG indexing, classification,
summarization, metadata extraction, table extraction, and chat (single + multi-doc).
Supports PDF, Word, PowerPoint, Excel, CSV, plain text, HTML, and images.
"""

import uuid
import logging
from datetime import datetime, timezone
import mimetypes
import os
import tempfile
import time
from pathlib import Path, PurePosixPath
from typing import Optional

from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.models.document import Document, ChatMessage
from app.utils.doc_utils import extract_document, validate_document, DocumentExtractionError as PDFValidationError
from app.rag.chunker import chunk_pages, TextChunk
from app.rag.vectorstore import index_chunks, retrieve_chunks, retrieve_chunks_multi, delete_collection
from app.services.llm_service import LLMService, LLMError
from app.storage import FileStorage, StorageError, build_key, get_storage
from app.prompts.templates import (
    CLASSIFICATION_PROMPT,
    SHORT_SUMMARY_PROMPT,
    DETAILED_SUMMARY_PROMPT,
    TOPICS_EXTRACTION_PROMPT,
    METADATA_EXTRACTION_PROMPT,
    COMPARISON_PROMPT,
    QA_SYSTEM_PROMPT,
    QA_USER_PROMPT,
    SUGGESTED_QUESTIONS_PROMPT,
)

settings = get_settings()
logger = logging.getLogger(__name__)


class DocumentService:
    def __init__(self, db: Session, llm: LLMService, storage: Optional[FileStorage] = None):
        self.db = db
        self.llm = llm
        self.storage = storage or get_storage()

    # --------------------------------------------------------------------------
    # Upload
    # --------------------------------------------------------------------------

    # --------------------------------------------------------------------------
    # Upload pipeline: accept (in the request) -> process (in a worker)
    # --------------------------------------------------------------------------

    def accept_upload(self, file_bytes: bytes, original_filename: str, user_id: str = None) -> Document:
        """Validate and durably store an upload, then queue it for processing.

        Runs inside the request and stays fast: a bad file is rejected right
        away (status=error), a good one is stored and left as status=queued for
        the background worker. Only validated files ever reach storage.
        """
        doc_id = str(uuid.uuid4())
        logger.info(f"[Upload] ACCEPT  file={original_filename}  size={len(file_bytes)/1024:.1f} KB  doc_id={doc_id}")

        key = build_key(doc_id, original_filename, user_id)
        doc = Document(
            id=doc_id, user_id=user_id,
            filename=PurePosixPath(key).name, original_filename=original_filename,
            file_path=key,  # storage key, not a filesystem path
            file_size=len(file_bytes), status="queued", processing_attempts=0,
        )
        self.db.add(doc)
        self.db.commit()

        tmp = _write_temp_file(file_bytes, PurePosixPath(key).suffix)
        try:
            validate_document(tmp, original_filename)
            self.storage.save(key, file_bytes, content_type=mimetypes.guess_type(original_filename)[0])
            logger.info(f"[Upload] Stored ({self.storage.backend_name}: {key}); status=queued")
        except PDFValidationError as e:
            doc.status, doc.error_message = "error", str(e)
            logger.info(f"[Upload] Rejected: {e}")
        except StorageError as e:
            doc.status, doc.error_message = "error", "We couldn't store this document. Please try again."
            logger.error(f"[Upload] Storage error: {e}")
        finally:
            tmp.unlink(missing_ok=True)

        self.db.commit()
        self.db.refresh(doc)
        return doc

    def process_document(self, doc: Document, max_attempts: int = 3) -> Document:
        """Extract, chunk and embed a claimed document (status=processing).

        Outcomes: ready; error for problems retrying can't fix (bad file, no
        text); back to queued for unexpected failures while attempts remain.
        """
        t_start = time.perf_counter()
        doc_id = doc.id
        logger.info(f"[Process] START doc_id={doc_id} attempt={doc.processing_attempts}")
        try:
            with self.storage.local_copy(doc.file_path) as path:
                content = extract_document(path, doc.original_filename)
            logger.info(
                f"[Process] Extracted in {time.perf_counter()-t_start:.1f}s  pages={content.page_count}  "
                f"method={content.extraction_method}  scanned={content.is_scanned}  tables={len(content.tables)}"
            )
            doc.page_count = content.page_count
            doc.full_text = content.full_text
            doc.doc_metadata = content.native_metadata
            doc.has_tables = bool(content.tables)
            doc.table_count = len(content.tables)
            doc.tables = [
                {"page": t.page_number, "caption": t.caption, "markdown": t.markdown}
                for t in content.tables
            ] or None

            if content.is_scanned and content.extraction_method != "ocr":
                from app.utils.pdf_utils import ocr_unavailable_reason
                reason = ocr_unavailable_reason()
                if reason:
                    logger.error(f"[Process] OCR unavailable for scanned document {doc_id}: {reason}")
                    return self._finish(doc, "error", "This looks like a scan, and the server can't read scans "
                                                      "right now. Please try again later.")
                return self._finish(doc, "error", "This scan couldn't be read. Try again in good light, "
                                                  "flat and in focus.")
            if not content.full_text.strip():
                return self._finish(doc, "error", "Could not extract any text from this document.")

            chunks = chunk_pages(content.pages, doc_id)
            if content.tables:
                chunks.extend(_make_table_chunks(content.tables, doc_id, len(chunks)))

            t_embed = time.perf_counter()
            doc.collection_name = index_chunks(doc_id, chunks)
            logger.info(f"[Process] Embedded {len(chunks)} chunks in {time.perf_counter()-t_embed:.1f}s")

            total_words = sum(p.word_count for p in content.pages)
            doc.doc_metadata = {**(doc.doc_metadata or {}), "word_count": total_words}
            doc = self._finish(doc, "ready", None)
            logger.info(f"[Process] COMPLETE doc_id={doc_id} in {time.perf_counter()-t_start:.1f}s")
            return doc

        except PDFValidationError as e:
            return self._finish(doc, "error", str(e))
        except FileNotFoundError:
            return self._finish(doc, "error", "The original file is missing. Please upload it again.")
        except Exception as e:
            self.db.rollback()
            doc = self.db.get(Document, doc_id)
            if (doc.processing_attempts or 0) < max_attempts:
                logger.warning(f"[Process] Attempt {doc.processing_attempts} failed, will retry: {e}")
                doc.status, doc.claimed_at = "queued", None
                self.db.commit()
                return doc
            logger.exception(f"[Process] Giving up on {doc_id} after {doc.processing_attempts} attempts: {e}")
            return self._finish(doc, "error", "We couldn't process this document. Please try again.")

    def save_upload(self, file_bytes: bytes, original_filename: str, user_id: str = None) -> Document:
        """Accept and process in one call (scripts and tests; the API queues)."""
        doc = self.accept_upload(file_bytes, original_filename, user_id)
        if doc.status != "queued":
            return doc
        doc.status, doc.claimed_at = "processing", _utcnow()
        doc.processing_attempts = (doc.processing_attempts or 0) + 1
        self.db.commit()
        return self.process_document(doc)

    def _finish(self, doc: Document, status: str, error: Optional[str]) -> Document:
        doc.status, doc.error_message = status, error
        doc.processed_at, doc.claimed_at = _utcnow(), None
        if error:
            logger.warning(f"[Process] doc_id={doc.id} -> {status}: {error}")
        self.db.commit()
        self.db.refresh(doc)
        return doc

    # --------------------------------------------------------------------------
    # Classification
    # --------------------------------------------------------------------------

    def classify_document(self, doc: Document) -> Document:
        logger.info(f"[Classify] START doc_id={doc.id}")
        text_preview = self._get_text_preview(doc, max_chars=3000)
        result = self.llm.complete_json(CLASSIFICATION_PROMPT.format(text=text_preview))
        doc.document_type = result.get("document_type", "Other")
        doc.classification_confidence = float(result.get("confidence", 0.5))
        logger.info(f"[Classify] type={doc.document_type}  confidence={doc.classification_confidence:.0%}")
        self.db.commit()
        self.db.refresh(doc)
        return doc

    # --------------------------------------------------------------------------
    # Metadata Extraction
    # --------------------------------------------------------------------------

    def extract_metadata(self, doc: Document) -> Document:
        logger.info(f"[Metadata] START doc_id={doc.id}")
        text_preview = self._get_text_preview(doc, max_chars=3000)
        llm_meta = self.llm.complete_json(METADATA_EXTRACTION_PROMPT.format(text=text_preview))
        existing = doc.doc_metadata or {}
        merged = {**existing, **{k: v for k, v in llm_meta.items() if v is not None}}
        doc.doc_metadata = merged
        logger.info(f"[Metadata] Extracted: {list(merged.keys())}")
        self.db.commit()
        self.db.refresh(doc)
        return doc

    # --------------------------------------------------------------------------
    # Summarization
    # --------------------------------------------------------------------------

    def summarize_document(self, doc: Document) -> Document:
        logger.info(f"[Summarize] START doc_id={doc.id}")
        full_text = self._get_full_text(doc)
        text_for_summary = self._truncate_for_llm(full_text, max_chars=12000)

        logger.info("[Summarize] Step 1/3 - Short summary...")
        doc.short_summary = self.llm.complete(
            SHORT_SUMMARY_PROMPT.format(text=text_for_summary), temperature=0.2
        )

        logger.info("[Summarize] Step 2/3 - Detailed summary...")
        doc.detailed_summary = self.llm.complete(
            DETAILED_SUMMARY_PROMPT.format(text=text_for_summary), temperature=0.2
        )

        logger.info("[Summarize] Step 3/3 - Topics/keywords/entities...")
        topics_data = self.llm.complete_json(TOPICS_EXTRACTION_PROMPT.format(text=text_for_summary))
        doc.topics = topics_data.get("topics", [])
        doc.keywords = topics_data.get("keywords", [])
        doc.entities = topics_data.get("entities", [])

        self.db.commit()
        self.db.refresh(doc)
        logger.info("[Summarize] COMPLETE")
        return doc

    # --------------------------------------------------------------------------
    # Suggested Questions
    # --------------------------------------------------------------------------

    def generate_suggested_questions(self, doc: Document) -> Document:
        logger.info(f"[Questions] doc_id={doc.id}")
        summary = doc.short_summary or self._get_text_preview(doc, max_chars=1000)
        doc_type = doc.document_type or "Unknown"
        result = self.llm.complete_json(
            SUGGESTED_QUESTIONS_PROMPT.format(summary=summary, doc_type=doc_type)
        )
        doc.suggested_questions = result.get("questions", [])
        self.db.commit()
        self.db.refresh(doc)
        return doc

    # --------------------------------------------------------------------------
    # Document Comparison
    # --------------------------------------------------------------------------

    def compare_documents(self, doc_a: Document, doc_b: Document) -> dict:
        logger.info(f"[Compare] doc_a={doc_a.id} doc_b={doc_b.id}")
        if not doc_a.short_summary:
            doc_a = self.summarize_document(doc_a)
        if not doc_b.short_summary:
            doc_b = self.summarize_document(doc_b)

        prompt = COMPARISON_PROMPT.format(
            title_a=doc_a.original_filename,
            type_a=doc_a.document_type or "Unknown",
            summary_a=doc_a.short_summary,
            topics_a=", ".join(doc_a.topics or []),
            title_b=doc_b.original_filename,
            type_b=doc_b.document_type or "Unknown",
            summary_b=doc_b.short_summary,
            topics_b=", ".join(doc_b.topics or []),
        )
        result = self.llm.complete_json(prompt)
        logger.info("[Compare] COMPLETE")
        return {
            "similarities": result.get("similarities", []),
            "differences": result.get("differences", []),
            "recommendation": result.get("recommendation", ""),
            "detailed_comparison": result.get("detailed_comparison", ""),
        }

    # --------------------------------------------------------------------------
    # Chat (single document)
    # --------------------------------------------------------------------------

    def chat(self, doc: Document, user_message: str, include_history: bool = True) -> dict:
        logger.info(f"[Chat] doc_id={doc.id}  question={user_message!r}")

        user_msg = ChatMessage(document_id=doc.id, role="user", content=user_message)
        self.db.add(user_msg)
        self.db.commit()

        t_retrieve = time.perf_counter()
        chunks = retrieve_chunks(doc.id, user_message, top_k=settings.top_k_retrieval)
        logger.info(
            f"[Chat] Retrieved {len(chunks)} chunks in {time.perf_counter()-t_retrieve:.2f}s  "
            f"scores={[round(c['relevance_score'],3) for c in chunks]}"
        )

        answer, citations = self._generate_answer(chunks, user_message, doc.id, include_history)

        assistant_msg = ChatMessage(document_id=doc.id, role="assistant", content=answer, citations=citations)
        self.db.add(assistant_msg)
        self.db.commit()
        self.db.refresh(assistant_msg)

        return {"message_id": assistant_msg.id, "answer": answer, "citations": citations, "sources_found": bool(chunks)}

    # --------------------------------------------------------------------------
    # Multi-document Chat
    # --------------------------------------------------------------------------

    def chat_multi(self, doc_ids: list, doc_map: dict, user_message: str) -> dict:
        logger.info(f"[MultiChat] docs={doc_ids}  question={user_message!r}")

        t_retrieve = time.perf_counter()
        chunks = retrieve_chunks_multi(doc_ids, user_message)  # per-document quotas
        logger.info(f"[MultiChat] Retrieved {len(chunks)} chunks in {time.perf_counter()-t_retrieve:.2f}s")

        for c in chunks:
            did = c.get("doc_id", "")
            c["document_name"] = doc_map[did].original_filename if did in doc_map else did

        context_parts = []
        for i, c in enumerate(chunks, 1):
            doc_name = c.get("document_name", "Unknown")
            context_parts.append(f"[Chunk {i} | {doc_name} | Page {c['page_number']}{_clause_label(c)}]\n{c['text']}")
        context = "\n\n---\n\n".join(context_parts) if context_parts else ""

        # Apply same relevance threshold as single-doc chat
        threshold = settings.min_relevance_score
        relevant_chunks = [c for c in chunks if c.get("relevance_score", 0) >= threshold]

        if not relevant_chunks:
            answer = "I could not find relevant information across the selected documents."
            citations = []
        else:
            # Rebuild context from only the relevant chunks
            context_parts = []
            for i, c in enumerate(relevant_chunks, 1):
                doc_name = c.get("document_name", "Unknown")
                context_parts.append(f"[Chunk {i} | {doc_name} | Page {c['page_number']}{_clause_label(c)}]\n{c['text']}")
            context = "\n\n---\n\n".join(context_parts)

            prompt = QA_USER_PROMPT.format(context=context, history="", question=user_message)
            answer = self.llm.complete(prompt, system_prompt=QA_SYSTEM_PROMPT, temperature=0.1)

            # Clear citations if LLM answered "not found"
            answer_lower = answer.strip().lower()
            if any(phrase in answer_lower for phrase in self._NOT_FOUND_PHRASES):
                citations = []
            else:
                citations = [
                    {
                        "page": c["page_number"],
                        "text": c["text"][:300] + ("..." if len(c["text"]) > 300 else ""),
                        "chunk_id": c["chunk_id"],
                        "section": c.get("section_ref"),
                        "location": c.get("location"),
                        "relevance_score": round(c["relevance_score"], 3),
                        "document_id": c.get("doc_id", ""),
                        "document_name": c.get("document_name", ""),
                    }
                    for c in _pick_citations(relevant_chunks, limit=max(3, min(len(doc_ids), 6)))
                ]

        msg_id = str(uuid.uuid4())
        return {"message_id": msg_id, "answer": answer, "citations": citations, "sources_found": bool(chunks)}

    # --------------------------------------------------------------------------
    # CRUD helpers
    # --------------------------------------------------------------------------

    def get_chat_history(self, doc_id: str) -> list:
        return (
            self.db.query(ChatMessage)
            .filter(ChatMessage.document_id == doc_id)
            .order_by(ChatMessage.created_at)
            .all()
        )

    def get_document(self, doc_id: str) -> Optional[Document]:
        return self.db.query(Document).filter(Document.id == doc_id).first()

    def get_all_ready_documents(self, user_id: str = None) -> list:
        q = self.db.query(Document).filter(Document.status == "ready")
        if user_id:
            q = q.filter(Document.user_id == user_id)
        return q.order_by(Document.created_at.desc()).all()

    # --------------------------------------------------------------------------
    # Private helpers
    # --------------------------------------------------------------------------

    # Phrases the LLM uses (per the system prompt) when it cannot answer.
    # If the answer starts with or contains any of these, citations are cleared.
    _NOT_FOUND_PHRASES = (
        "i could not find this information",
        "i could not find the information",
        "not found in the document",
        "not mentioned in the document",
        "not present in the document",
        "no information about",
        "no relevant information",
    )

    def _generate_answer(self, chunks, user_message, doc_id, include_history):
        # --- Layer 1: relevance threshold ---
        # ChromaDB always returns top_k results even when nothing is relevant.
        # Drop any chunk whose cosine similarity is below the configured minimum
        # so we never pass irrelevant context to the LLM or return it as a citation.
        threshold = settings.min_relevance_score
        relevant_chunks = [c for c in chunks if c.get("relevance_score", 0) >= threshold]

        if not relevant_chunks:
            scores = [round(c.get("relevance_score", 0), 3) for c in chunks]
            logger.info(
                f"[Chat] All {len(chunks)} retrieved chunks below relevance threshold "
                f"({threshold}) — scores: {scores}. Returning 'not found'."
            )
            return "I could not find this information in the document.", []

        for i, c in enumerate(relevant_chunks, 1):
            logger.info(f"[Chat] Using chunk {i} (page={c['page_number']} score={c['relevance_score']:.3f}): {c['text'][:100]}...")

        context_parts = [f"[Chunk {i} | Page {c['page_number']}{_clause_label(c)}]\n{c['text']}" for i, c in enumerate(relevant_chunks, 1)]
        context = "\n\n---\n\n".join(context_parts)
        history = self._format_history(doc_id, last_n=6) if include_history else ""

        # Escape curly braces in user-supplied content so str.format() doesn't
        # misinterpret them as format placeholders (e.g. code snippets, JSON).
        def _esc(s: str) -> str:
            return s.replace("{", "{{").replace("}", "}}")

        prompt = QA_USER_PROMPT.format(
            context=_esc(context),
            history=_esc(history),
            question=_esc(user_message),
        )
        answer = self.llm.complete(prompt, system_prompt=QA_SYSTEM_PROMPT, temperature=0.1)

        # --- Layer 2: post-answer check ---
        # Even when chunks passed the threshold, the LLM may correctly judge that
        # they don't actually answer the question.  If the LLM's answer is a
        # "not found" response, return empty citations rather than attaching
        # misleading sources.
        answer_lower = answer.strip().lower()
        if any(phrase in answer_lower for phrase in self._NOT_FOUND_PHRASES):
            logger.info("[Chat] LLM answered 'not found' — returning empty citations.")
            return answer, []

        # Only attach chunks that cleared the relevance threshold (max 3)
        citations = [
            {
                "page": c["page_number"],
                "text": c["text"][:300] + ("..." if len(c["text"]) > 300 else ""),
                "chunk_id": c["chunk_id"],
                "section": c.get("section_ref"),
                "location": c.get("location"),
                "relevance_score": round(c["relevance_score"], 3),
            }
            for c in relevant_chunks[:3]
        ]
        return answer, citations

    def _get_full_text(self, doc: Document) -> str:
        if doc.full_text:
            return doc.full_text
        logger.warning(f"[Service] full_text not cached for doc {doc.id} -- re-parsing")
        try:
            with self.storage.local_copy(doc.file_path) as path:
                content = extract_document(path, doc.original_filename)
            doc.full_text = content.full_text
            self.db.commit()
            return content.full_text
        except FileNotFoundError:
            logger.error(f"[Service] Original file missing in {self.storage.backend_name} storage: {doc.file_path}")
            return ""
        except Exception as e:
            logger.error(f"[Service] Failed to re-parse document: {e}")
            return ""

    def _get_text_preview(self, doc: Document, max_chars: int = 3000) -> str:
        return self._get_full_text(doc)[:max_chars]

    def _truncate_for_llm(self, text: str, max_chars: int = 12000) -> str:
        if len(text) <= max_chars:
            return text
        head = text[:8000]
        tail = text[-(max_chars - 8000):]
        return head + "\n\n[... content truncated ...]\n\n" + tail

    def _format_history(self, doc_id: str, last_n: int = 6) -> str:
        messages = self.get_chat_history(doc_id)
        recent = messages[-(last_n * 2):]
        if not recent:
            return "No previous conversation."
        return "\n".join(
            f"{'User' if m.role == 'user' else 'Assistant'}: {m.content[:500]}" for m in recent
        )


# --------------------------------------------------------------------------
# Helper: make RAG chunks from extracted tables
# --------------------------------------------------------------------------

def _utcnow() -> datetime:
    """Naive UTC timestamp (stored the same way on SQLite and Postgres)."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _pick_citations(chunks: list[dict], limit: int) -> list[dict]:
    """Best chunk of each document first, then the rest by relevance.

    Chunks arrive in relevance order; taking the first N would often cite only
    the strongest document even when the answer drew on several.
    """
    seen: set = set()
    firsts, rest = [], []
    for c in chunks:
        (rest if c.get("doc_id") in seen else firsts).append(c)
        seen.add(c.get("doc_id"))
    return (firsts + rest)[:limit]


def _clause_label(chunk: dict) -> str:
    """' | Clause 4.1(b)' for the LLM context header, when the chunk has a ref."""
    ref = chunk.get("section_ref")
    return f" | Clause {ref}" if ref else ""


def _write_temp_file(data: bytes, suffix: str) -> Path:
    """Write bytes to a temp file that keeps ``suffix``; caller deletes it."""
    fd, tmp = tempfile.mkstemp(suffix=suffix)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    return Path(tmp)


def _make_table_chunks(tables, doc_id: str, start_index: int) -> list:
    """Wrap each extracted table as a TextChunk so it is indexed in ChromaDB."""
    chunks = []
    for i, table in enumerate(tables):
        text = f"{table.caption}\n\n{table.markdown}"
        chunks.append(
            TextChunk(
                chunk_id=f"{doc_id}_table_{start_index + i}",
                text=text,
                page_number=table.page_number,
                chunk_index=start_index + i,
            )
        )
    return chunks
