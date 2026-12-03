"""
Claim Check engine.

    extract  -> the LLM lists the letter's reasons, each with a verbatim quote
    clause   -> a cited clause is fetched by number; a missing clause is decided by rule
    evidence -> related chunks from the other documents, with per-document quotas
    judge    -> the LLM gives a verdict per reason, citing evidence by id
    verify   -> every quote must appear in the chunk it cites, or it is dropped;
                a verdict left with no verified evidence becomes needs_info
    compute  -> waiting periods are worked out in code from extracted dates

The LLM proposes, the code disposes: nothing reaches the report unless it is
either a verified quote or a deterministic computation.
"""

from __future__ import annotations

import logging
import re
from collections import defaultdict
from typing import Optional

from app.claim_check.evidence import EvidenceSource
from app.claim_check.rules import check_waiting_period
from app.claim_check.schemas import (
    Assertion, ClaimCheckReport, DocumentRole, Evidence, Finding, Verdict,
)
from app.prompts.templates import CLAIM_ASSERTIONS_PROMPT, CLAIM_JUDGE_PROMPT, CLAIM_SYSTEM_PROMPT
from app.claim_check.clauses import locate_clause
from app.rag.chunker import normalize_ref
from app.rag.quotes import locate_quote, normalize, verify_quote

logger = logging.getLogger(__name__)

# Chunks of evidence requested from each document role per assertion.
DEFAULT_QUOTAS = {
    DocumentRole.POLICY_WORDING: 4,
    DocumentRole.MEDICAL_RECORD: 2,
    DocumentRole.PROPOSAL_FORM: 2,
    DocumentRole.BILL: 2,
    DocumentRole.OTHER: 1,
}
MAX_CLAUSE_CHUNKS = 3
MAX_ASSERTIONS = 8
UNVERIFIED_NOTE = ("The supporting quote could not be found in your documents, "
                   "so this is marked as needing more information.")


def _esc(s: Optional[str]) -> str:
    return (s or "").replace("{", "{{").replace("}", "}}")


def _pages(chunks: list[dict]) -> list[tuple[int, str]]:
    by_page: dict[int, list[str]] = defaultdict(list)
    for c in chunks:
        by_page[c["page_number"]].append(c["text"])
    return [(p, "\n".join(t)) for p, t in sorted(by_page.items())]


def _as_number(v) -> Optional[float]:
    try:
        return float(v) if v is not None and v != "" else None
    except (TypeError, ValueError):
        return None


_PROCEDURAL = re.compile(r"\b(?:submit(?:ted)?|documents?|break.?up|itemi[sz]ed|item.?wise|query|queries|"
                         r"intimat\w*|claim form|original bills?|within \d+ days)\b", re.I)
PROCEDURE_QUERY = "claim procedure documents to be submitted original bills hospital bill with break-up time limit"

CLAUSE_NOT_LOCATED_NOTE = """

Note: clause {ref} could not be located by its number in the policy wording. Policies are often
renumbered between versions, so do not treat the number alone as missing. Judge the insurer's
reason on its substance against the evidence above. Use "not_in_policy" only if no clause in the
evidence supports the reason."""

CLAUSE_EXISTS_NOTE = """

Note: clause {ref} IS in the policy wording (see the evidence above), so "not_in_policy" is not a valid
verdict here. Decide between "supported", "contradicted" and "needs_info"."""


def _verdict_of(result: dict) -> Verdict:
    try:
        return Verdict(str(result.get("verdict", "")).strip().lower())
    except ValueError:
        return Verdict.NEEDS_INFO


def _strip_quotes(text: Optional[str]) -> Optional[str]:
    """Models often wrap a quote in quotation marks; the marks aren't part of the source."""
    if not text:
        return text
    t = text.strip()
    while len(t) >= 2 and t[0] in "\"'“‘" and t[-1] in "\"'”’":
        t = t[1:-1].strip()
    return t


class ClaimCheckEngine:
    def __init__(self, llm, source: EvidenceSource, quotas: Optional[dict] = None):
        self.llm = llm
        self.source = source
        self.quotas = quotas or DEFAULT_QUOTAS
        self._dropped = 0

    # ── public ────────────────────────────────────────────────────────────────

    def run(self, documents: dict[str, DocumentRole]) -> ClaimCheckReport:
        """documents: {document_id: role}. Needs one decision letter and a policy wording."""
        roles = {d: DocumentRole(r) for d, r in documents.items()}
        letters = [d for d, r in roles.items() if r == DocumentRole.DECISION_LETTER]
        policies = [d for d, r in roles.items() if r == DocumentRole.POLICY_WORDING]
        if len(letters) != 1:
            raise ValueError("Claim Check needs exactly one decision letter.")
        if not policies:
            raise ValueError("Claim Check needs the policy wording.")
        self._dropped = 0

        letter_chunks = self.source.document_chunks(letters[0])
        letter_pages = _pages(letter_chunks)
        letter_text = "\n\n".join(t for _, t in letter_pages)
        corpus = letter_text + "\n" + "\n".join(
            c["text"] for d in roles if d != letters[0] for c in self.source.document_chunks(d)
        )

        extraction = self.llm.complete_json(
            CLAIM_ASSERTIONS_PROMPT.format(letter=_esc(letter_text)), system_prompt=CLAIM_SYSTEM_PROMPT
        )
        facts = self._verified_facts(extraction.get("facts") or {}, corpus)
        assertions = self._assertions(extraction.get("assertions") or [], letter_pages)

        findings = [self._check(a, facts, roles, policies, letters[0]) for a in assertions]
        counts = {v.value: sum(1 for f in findings if f.verdict == v) for v in Verdict}
        points = [f.title for f in findings if f.verdict in (Verdict.CONTRADICTED, Verdict.NOT_IN_POLICY)]
        logger.info(f"[ClaimCheck] {len(findings)} findings {counts}; dropped {self._dropped} unverified quotes")
        return ClaimCheckReport(findings=findings, counts=counts, points_to_raise=points,
                                facts=facts, dropped_quotes=self._dropped)

    # ── steps ─────────────────────────────────────────────────────────────────

    def _verified_facts(self, raw: dict, corpus: str) -> dict:
        """Keep a date only if it is written in the documents as given."""
        facts = {}
        norm_corpus = normalize(corpus)
        # Dates and the names/numbers a grievance letter needs: kept only if written in the documents.
        for key in ("policy_start_date", "admission_date", "letter_date", "insurer_name", "policy_number",
                    "claim_number", "patient_name"):
            value = raw.get(key)
            if value and normalize(str(value)) in norm_corpus:
                facts[key] = str(value)
            elif value:
                logger.info(f"[ClaimCheck] Dropped unverified fact {key}={value!r}")
        for key in ("claimed_amount", "approved_amount"):
            n = _as_number(raw.get(key))
            if n is not None:
                facts[key] = n
        return facts

    def _assertions(self, raw: list, letter_pages: list[tuple[int, str]]) -> list[Assertion]:
        out = []
        for i, item in enumerate(raw[:MAX_ASSERTIONS], 1):
            if not isinstance(item, dict) or not item.get("summary"):
                continue
            quote = _strip_quotes(item.get("letter_quote"))
            page = locate_quote(quote, letter_pages) if quote else None
            if quote and page is None:
                self._dropped += 1
                quote = None
            ref = item.get("clause_ref")
            months = _as_number(item.get("waiting_months"))
            out.append(Assertion(
                id=f"A{i}",
                kind=str(item.get("kind") or "other"),
                summary=str(item["summary"]),
                letter_quote=quote,
                letter_page=page,
                clause_ref=normalize_ref(str(ref)) if ref else None,
                amount=_as_number(item.get("amount")),
                waiting_months=int(months) if months else None,
            ))
        return out

    def _check(self, a: Assertion, facts: dict, roles: dict, policies: list[str], letter_id: str) -> Finding:
        # 1. Find the cited clause in the policy text. Not finding it is NOT treated
        #    as proof it is missing (wordings are renumbered between versions and
        #    letters quote old numbers): the reason is then judged on substance.
        clause_chunks: list[dict] = []
        if a.clause_ref:
            for pid in policies:
                clause_chunks.extend(self.source.find_clause(pid, a.clause_ref))
                if not clause_chunks:
                    clause_chunks.extend(locate_clause(self.source.document_chunks(pid), a.clause_ref))

        # 2. Evidence: the cited clause first, then the best related chunks per document.
        quotas = {d: self.quotas.get(r, 0) for d, r in roles.items() if d != letter_id}
        query = " ".join(x for x in (a.summary, a.letter_quote) if x)
        found = self.source.search(query, quotas)
        if _PROCEDURAL.search(query):
            # Reasons about paperwork are judged against the claim-procedure clauses,
            # which rarely share words with the letter ("break-up" vs "documents to submit").
            found += self.source.search(PROCEDURE_QUERY, {d: 2 for d in policies})
        seen, evidence = set(), []
        for c in clause_chunks[:MAX_CLAUSE_CHUNKS] + found:
            if c["chunk_id"] not in seen:
                seen.add(c["chunk_id"])
                evidence.append(c)
        computed = None
        if a.kind == "waiting_period":
            computed = check_waiting_period(facts.get("policy_start_date"), facts.get("admission_date"),
                                            a.waiting_months)

        # 3. Judge.
        labelled = {f"E{i}": c for i, c in enumerate(evidence, 1)}
        evidence_text = "\n\n".join(
            f"[{eid} | {roles[c['doc_id']].value} | page {c['page_number']}"
            f"{' | clause ' + c['section_ref'] if c.get('section_ref') else ''}]\n{c['text']}"
            for eid, c in labelled.items()
        ) or "(no related text found)"
        judge_prompt = CLAIM_JUDGE_PROMPT.format(
            summary=_esc(a.summary), letter_quote=_esc(a.letter_quote or "(not verified)"),
            clause_ref=_esc(a.clause_ref or "none"), evidence=_esc(evidence_text),
        )
        if a.clause_ref and not clause_chunks:
            judge_prompt += CLAUSE_NOT_LOCATED_NOTE.format(ref=_esc(a.clause_ref))
        result = self.llm.complete_json(judge_prompt, system_prompt=CLAIM_SYSTEM_PROMPT)
        clause_found = bool(clause_chunks)
        if clause_found and _verdict_of(result) == Verdict.NOT_IN_POLICY:
            # Code already found the cited clause in the policy, so "not in policy"
            # can't be right. Ask once more with that fact stated.
            logger.info(f"[ClaimCheck] {a.id}: model said not_in_policy for a clause that exists; re-judging")
            result = self.llm.complete_json(
                judge_prompt + CLAUSE_EXISTS_NOTE.format(ref=_esc(a.clause_ref or "")),
                system_prompt=CLAIM_SYSTEM_PROMPT,
            )

        # 4. Verify every quote against the chunk it claims to come from.
        verified: list[Evidence] = []
        for item in result.get("evidence") or []:
            chunk = labelled.get(str(item.get("id", "")).strip()) if isinstance(item, dict) else None
            quote = _strip_quotes(item.get("quote")) if isinstance(item, dict) else None
            if chunk and quote and verify_quote(quote, chunk["text"]):
                verified.append(Evidence(
                    document_id=chunk["doc_id"], role=roles[chunk["doc_id"]], page=chunk["page_number"],
                    section_ref=chunk.get("section_ref"), quote=quote.strip(), location=chunk.get("location"),
                ))
            else:
                self._dropped += 1

        verdict = _verdict_of(result)
        title = str(result.get("title") or a.summary)[:140]
        explanation = str(result.get("explanation") or "")
        decided_by = "llm"

        if verdict == Verdict.NOT_IN_POLICY and clause_found:
            verdict, title = Verdict.NEEDS_INFO, f"Clause {a.clause_ref} is in your policy; its effect is unclear"
            explanation = ("The clause the letter cites is in your policy wording, but the check could not "
                           "tell whether it applies to this claim. Read it with the quote below.")

        if a.clause_ref and not clause_found:
            explanation = (explanation + f" The letter cites clause {a.clause_ref}, which we couldn't find by "
                           "that number in your policy wording.").strip()

        if verdict in (Verdict.SUPPORTED, Verdict.CONTRADICTED) and not verified:
            verdict, explanation = Verdict.NEEDS_INFO, (explanation + " " + UNVERIFIED_NOTE).strip()

        # 5. A computed waiting period overrides the model's reading.
        if computed is not None:
            decided_by = "rule"
            if computed["event_within_waiting_period"]:
                verdict = Verdict.SUPPORTED
                title = "The admission fell inside the waiting period"
                explanation = (f"Cover for this starts on {computed['covered_from']} "
                               f"({computed['waiting_months']} months after {computed['policy_start']}); "
                               f"the admission was on {computed['event_date']}.")
            else:
                verdict = Verdict.CONTRADICTED
                title = "The waiting period had already ended"
                explanation = (f"The {computed['waiting_months']}-month waiting period ended on "
                               f"{computed['covered_from']}, before the admission on {computed['event_date']}.")

        return Finding(
            assertion_id=a.id, verdict=verdict, title=title, explanation=explanation,
            letter_quote=a.letter_quote, evidence=verified, computed=computed, decided_by=decided_by,
            clause_found=(clause_found if a.clause_ref else None),
        )
