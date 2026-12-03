"""
Where Claim Check reads documents from.

The engine depends only on `EvidenceSource`. Production uses pgvector
(`VectorEvidenceSource`); tests and the accuracy evaluation use
`InMemoryEvidenceSource`, built on the same chunker, so the evaluation runs on
plain text files with no database, embeddings or uploads.

Every chunk is a dict: chunk_id, doc_id, page_number, text, section_ref, location.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import Protocol

from app.rag.chunker import chunk_pages
from app.utils.pdf_utils import PageContent


class EvidenceSource(Protocol):
    def document_chunks(self, doc_id: str) -> list[dict]:
        """All chunks of a document, in reading order."""

    def find_clause(self, doc_id: str, ref: str) -> list[dict]:
        """Chunks of clause `ref` and its sub-clauses ("4.1" -> "4.1(b)")."""

    def search(self, query: str, quotas: dict[str, int]) -> list[dict]:
        """Best chunks for `query`, up to quotas[doc_id] from each document."""


def _ref_matches(chunk_ref, ref: str) -> bool:
    return bool(chunk_ref) and (chunk_ref == ref or chunk_ref.startswith(ref + "(") or chunk_ref.startswith(ref + "."))


class VectorEvidenceSource:
    """pgvector-backed source (production)."""

    def document_chunks(self, doc_id: str) -> list[dict]:
        from app.rag.vectorstore import get_document_chunks
        return get_document_chunks(doc_id)

    def find_clause(self, doc_id: str, ref: str) -> list[dict]:
        from app.rag.vectorstore import retrieve_by_section
        return [{**c, "doc_id": doc_id} for c in retrieve_by_section(doc_id, ref)]

    def search(self, query: str, quotas: dict[str, int]) -> list[dict]:
        from app.rag.vectorstore import retrieve_chunks_multi
        return retrieve_chunks_multi(list(quotas), query, quotas=quotas)


_WORD = re.compile(r"[a-z0-9]+")
_STOP = set("the a an of to and or in on for is are was be by with as at this that from it its your you any".split())


def _tokens(text: str) -> list[str]:
    return [w for w in _WORD.findall(text.lower()) if w not in _STOP]


class InMemoryEvidenceSource:
    """Text-only source for tests and evaluation; BM25 scoring instead of vectors."""

    def __init__(self, documents: dict[str, list[str]]):
        """documents: {doc_id: [page_1_text, page_2_text, ...]}"""
        self._chunks: dict[str, list[dict]] = {}
        for doc_id, pages in documents.items():
            page_objs = [PageContent(page_number=i + 1, text=t) for i, t in enumerate(pages)]
            self._chunks[doc_id] = [
                {"chunk_id": c.chunk_id, "doc_id": doc_id, "page_number": c.page_number,
                 "text": c.text, "section_ref": c.section_ref, "location": c.location}
                for c in chunk_pages(page_objs, doc_id)
            ]

    def document_chunks(self, doc_id: str) -> list[dict]:
        return list(self._chunks.get(doc_id, []))

    def find_clause(self, doc_id: str, ref: str) -> list[dict]:
        return [c for c in self._chunks.get(doc_id, []) if _ref_matches(c["section_ref"], ref)]

    def search(self, query: str, quotas: dict[str, int]) -> list[dict]:
        q = _tokens(query)
        out = []
        for doc_id, k in quotas.items():
            chunks = self._chunks.get(doc_id, [])
            if not chunks or k <= 0:
                continue
            docs_tokens = [_tokens(c["text"]) for c in chunks]
            avg = sum(map(len, docs_tokens)) / len(docs_tokens) or 1
            df = Counter(t for toks in docs_tokens for t in set(toks))
            scored = []
            for c, toks in zip(chunks, docs_tokens):
                tf = Counter(toks)
                score = 0.0
                for t in q:
                    if t not in tf:
                        continue
                    idf = math.log(1 + (len(chunks) - df[t] + 0.5) / (df[t] + 0.5))
                    score += idf * tf[t] * 2.2 / (tf[t] + 1.2 * (0.25 + 0.75 * len(toks) / avg))
                scored.append((score, c))
            scored.sort(key=lambda x: x[0], reverse=True)
            out.extend({**c, "relevance_score": round(s, 4)} for s, c in scored[:k])
        return out
