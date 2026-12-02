"""
Accuracy evaluation for Claim Check against hand-labelled cases.

A case folder holds plain-text documents (pages separated by form feeds),
case.json mapping each file to its role, and expected.json listing the
findings a careful human would raise:

    {"findings": [{"match": "<regex>", "verdict": "contradicted", "why": "..."}]}

A finding matches an expected item when the regex hits the engine's own words
(title, explanation, verified evidence quotes or computed facts) and its verdict
is the expected one. The insurer's letter quote is deliberately NOT searched:
it repeats the insurer's reason, so matching on it would credit a finding that
never engaged with the point. An item may add "evidence_role": "<role>" to also
require a verified quote from a document with that role.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from app.claim_check.engine import ClaimCheckEngine
from app.claim_check.evidence import InMemoryEvidenceSource
from app.claim_check.schemas import ClaimCheckReport, DocumentRole


@dataclass
class CaseScore:
    name: str
    expected: int
    matched: int
    verdict_right: int            # of findings whose text matched, how many had the right verdict
    text_matched: int
    quotes_kept: int
    quotes_dropped: int
    misses: list[str] = field(default_factory=list)

    @property
    def recall(self) -> float:
        return self.matched / self.expected if self.expected else 1.0


def load_case(folder: Path) -> tuple[dict[str, list[str]], dict[str, DocumentRole], dict]:
    meta = json.loads((folder / "case.json").read_text(encoding="utf-8"))
    documents, roles = {}, {}
    for filename, role in meta["documents"].items():
        text = (folder / filename).read_text(encoding="utf-8")
        documents[filename] = [p.strip() for p in text.split("\f") if p.strip()]
        roles[filename] = DocumentRole(role)
    expected = json.loads((folder / "expected.json").read_text(encoding="utf-8"))
    return documents, roles, expected


def _haystack(f) -> str:
    quotes = [e.quote for e in f.evidence]
    return " ".join(filter(None, [f.title, f.explanation, *quotes, json.dumps(f.computed or {})]))


def _has_evidence(f, role: str | None) -> bool:
    return role is None or any(e.role.value == role for e in f.evidence)


def score_report(name: str, report: ClaimCheckReport, expected: dict) -> CaseScore:
    items = expected.get("findings", [])
    matched = text_matched = verdict_right = 0
    misses = []
    for item in items:
        pattern = re.compile(item["match"], re.IGNORECASE)
        role = item.get("evidence_role")
        hits = [f for f in report.findings if pattern.search(_haystack(f))]
        if hits:
            text_matched += 1
            if any(f.verdict.value == item["verdict"] and _has_evidence(f, role) for f in hits):
                verdict_right += 1
                matched += 1
                continue
        need = f" with a {role} quote" if role else ""
        misses.append(f"{item['match']} -> expected {item['verdict']}{need}, got "
                      f"{[f.verdict.value for f in hits] or 'no matching finding'}")
    kept = sum(len(f.evidence) for f in report.findings)
    return CaseScore(name, len(items), matched, verdict_right, text_matched, kept, report.dropped_quotes, misses)


def evaluate_folder(folder: Path, llm) -> tuple[CaseScore, ClaimCheckReport]:
    documents, roles, expected = load_case(folder)
    report = ClaimCheckEngine(llm, InMemoryEvidenceSource(documents)).run(roles)
    return score_report(folder.name, report, expected), report
