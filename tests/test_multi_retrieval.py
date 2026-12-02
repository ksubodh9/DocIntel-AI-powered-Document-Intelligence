"""
Tests for per-document quotas in multi-document retrieval
(vectorstore.retrieve_chunks_multi) and citation diversity in chat_multi.

The DB is faked at vectorstore._fetch, returning what the window-function SQL
returns: up to `n` rows per document, nearest first.
"""

from unittest.mock import MagicMock, patch

import pytest

import app.rag.vectorstore as vs
from app.services.document_service import _pick_citations


def corpus():
    # A long policy whose chunks all score higher than the short letter's.
    rows = {"policy": [0.05 + 0.01 * i for i in range(30)], "letter": [0.40, 0.45]}
    return rows


def fake_fetch(rows_by_doc):
    def _fetch(sql, params):
        out = []
        for d in params["ids"]:
            for i, dist in enumerate(sorted(rows_by_doc.get(d, []))[: params["n"]]):
                out.append({"chunk_id": f"{d}-{i}", "doc_id": d, "page_number": i + 1,
                            "text": f"{d} chunk {i}", "section_ref": None, "location": None,
                            "distance": dist})
        return out
    return MagicMock(side_effect=_fetch)


@pytest.fixture
def env():
    emb = MagicMock()
    emb.embed_query.return_value = [0.1] * 384
    with patch("app.rag.vectorstore._ensure_schema"), \
         patch("app.rag.vectorstore.get_embedding_model", return_value=emb), \
         patch.object(vs.settings, "rerank_enabled", False), \
         patch.object(vs.settings, "multi_doc_chunks_per_doc", 3), \
         patch.object(vs.settings, "multi_doc_max_chunks", 12):
        yield


class TestQuotas:
    def test_short_document_is_not_crowded_out(self, env):
        fetch = fake_fetch(corpus())
        with patch("app.rag.vectorstore._fetch", fetch):
            out = vs.retrieve_chunks_multi(["policy", "letter"], "why was my claim rejected?")
        docs = [c["doc_id"] for c in out]
        assert docs.count("policy") == 3 and docs.count("letter") == 2
        # merged result stays in relevance order
        scores = [c["relevance_score"] for c in out]
        assert scores == sorted(scores, reverse=True)

    def test_explicit_quotas(self, env):
        fetch = fake_fetch(corpus())
        with patch("app.rag.vectorstore._fetch", fetch):
            out = vs.retrieve_chunks_multi(["policy", "letter"], "q", quotas={"policy": 6, "letter": 1})
        docs = [c["doc_id"] for c in out]
        assert (docs.count("policy"), docs.count("letter")) == (6, 1)
        assert fetch.call_args.args[1]["n"] == 6

    def test_zero_quota_excludes_document(self, env):
        fetch = fake_fetch(corpus())
        with patch("app.rag.vectorstore._fetch", fetch):
            out = vs.retrieve_chunks_multi(["policy", "letter"], "q", quotas={"policy": 2})
        assert {c["doc_id"] for c in out} == {"policy"}
        assert fetch.call_args.args[1]["ids"] == ["policy"]

    def test_default_share_shrinks_with_many_documents(self, env):
        assert vs.default_per_doc(2) == 3
        assert vs.default_per_doc(6) == 2
        assert vs.default_per_doc(20) == 1

    def test_duplicate_ids_and_empty_input(self, env):
        fetch = fake_fetch(corpus())
        with patch("app.rag.vectorstore._fetch", fetch):
            vs.retrieve_chunks_multi(["letter", "letter"], "q")
            assert fetch.call_args.args[1]["ids"] == ["letter"]
            assert vs.retrieve_chunks_multi([], "q") == []

    def test_rerank_applies_within_each_document(self, env):
        fetch = fake_fetch(corpus())

        def fake_rerank(query, chunks, k):
            for c in chunks:
                c["rerank_score"] = 5.0 if c["doc_id"] == "letter" else 1.0
            return chunks[:k]

        with patch("app.rag.vectorstore._fetch", fetch), \
             patch.object(vs.settings, "rerank_enabled", True), \
             patch.object(vs.settings, "rerank_candidates", 20), \
             patch("app.rag.vectorstore._apply_rerank", side_effect=fake_rerank) as spy:
            out = vs.retrieve_chunks_multi(["policy", "letter"], "q")
        assert spy.call_count == 2                       # once per document
        assert fetch.call_args.args[1]["n"] == 20         # rerank pool per document
        assert out[0]["doc_id"] == "letter"              # merged by rerank score
        assert [c["doc_id"] for c in out].count("policy") == 3

    def test_db_failure_returns_empty(self, env):
        with patch("app.rag.vectorstore._fetch", side_effect=RuntimeError("db down")):
            assert vs.retrieve_chunks_multi(["policy"], "q") == []


class TestPickCitations:
    def test_best_of_each_document_first(self):
        chunks = [{"doc_id": "policy", "n": 1}, {"doc_id": "policy", "n": 2},
                  {"doc_id": "policy", "n": 3}, {"doc_id": "letter", "n": 4}]
        picked = _pick_citations(chunks, limit=3)
        assert [c["n"] for c in picked] == [1, 4, 2]
