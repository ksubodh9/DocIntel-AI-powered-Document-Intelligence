"""
Policy Card builder.

    overview   -> schedule first: plan, insurer, number, sum insured, dates, members
    limits     -> room rent, co-pay, deductibles, sub-limits
    waiting    -> initial, specific, pre-existing, maternity
    exclusions -> what is not covered

Each section is one small LLM call over only the clauses retrieved for it, so a
long policy never has to fit in one prompt (free-tier token limits). The model
cites an evidence id and an exact quote for every line; code then

    - drops any line whose quote is not in the chunk it cites,
    - keeps a number only if it is written in that quote,
    - works out cover dates and rupee caps itself.
"""

from __future__ import annotations

import logging
import re
from datetime import date
from typing import Callable, Optional

from app.claim_check.evidence import EvidenceSource
from app.claim_check.rules import parse_date
from app.claim_check.schemas import DocumentRole
from app.policy_card.rules import (
    days_in_quote, months_in_quote, number_in_quote, parse_rupees, room_rent_cap, waiting_progress,
)
from app.policy_card.schemas import CardItem, Overview, OverviewField, PolicyCardResult, Source
from app.prompts.templates import (
    POLICY_EXCLUSIONS_PROMPT, POLICY_LIMITS_PROMPT, POLICY_OVERVIEW_PROMPT, POLICY_SYSTEM_PROMPT,
    POLICY_PLAN_NOTE, POLICY_WAITING_PROMPT,
)
from app.rag.quotes import normalize, verify_quote

logger = logging.getLogger(__name__)

# Search queries per section. Several short queries retrieve better than one long one.
QUERIES = {
    "limits": [
        "room rent limit per day percentage of sum insured",
        "ICU intensive care charges limit per day",
        "co-payment percentage of admissible claim amount",
        "deductible aggregate deductible amount",
        "sub-limit maximum amount payable for treatment cataract",
    ],
    "waiting": [
        "initial waiting period first 30 days from commencement",
        "specific waiting period 24 months listed illnesses and surgeries",
        "pre-existing diseases waiting period months of continuous coverage",
        "maternity waiting period months",
    ],
    "exclusions": [
        "permanent exclusions we shall not be liable to make any payment",
        "exclusions not covered under the policy",
        "excluded expenses treatment not payable",
    ],
    "overview": [
        "policy schedule sum insured insured persons period of insurance policy number",
    ],
}
# Lexical pass: clauses that state a limit almost always name it and give a number.
# Vector search alone tends to return the glossary definitions of the same terms.
KEYWORDS = {
    "limits": (re.compile(r"room rent|boarding|\bicu\b|intensive care|co-?pay|deductible|sub-?limit|"
                          r"limited to|maximum of|up to \d", re.I),
               re.compile(r"\d+(?:\.\d+)?\s*%|\brs\.?\s*\d|₹\s*\d|\b\d{1,3}(?:,\d{2,3})+\b", re.I)),
    "waiting": (re.compile(r"waiting period|excluded until the expiry|within \w+ days|first \w+ days", re.I),
                re.compile(r"\b(?:\d+|thirty|two|three|four)\s*(?:months?|days?|years?)\b", re.I)),
    "exclusions": (re.compile(r"\bexcl\d+|not covered|shall not be liable|are excluded|shall be excluded|"
                              r"permanent exclusion", re.I), None),
}
_DEFINITION = re.compile(r"^\s*\d+\.\s*[^:\n]{2,60}:\s*.{0,60}\bmeans\b", re.I | re.S)
KEYWORD_CHUNKS = {"limits": 6, "waiting": 6, "exclusions": 9}   # lexical candidates, before search results
_EXCL_CODE = re.compile(r"\bexcl\d+", re.I)   # IRDAI standard exclusion codes (Excl01..Excl18)
PER_QUERY = 3                  # chunks per query per document
MAX_CHUNKS = 12                # per section prompt
MAX_CHUNK_CHARS = 1100         # long chunks are cut; quotes must come from what the model saw
OVERVIEW_SCHEDULE_CHUNKS = 8   # a schedule is short: read its first chunks whole

MAX_ITEMS = {"limits": 10, "waiting": 6, "exclusions": 20}
# Terms that apply only if the policyholder chose them; decided in code from the quote.
_OPTIONAL = re.compile(r"\bif opted\b|\bas opted\b|\bopted (?:voluntarily |for )?by (?:you|the insured)|"
                       r"\boptional\b|\bif you (?:choose|opt)\b|\bvoluntar(?:y|ily)\b", re.I)
_DISCOUNT = re.compile(r"\bdiscount\b", re.I)
_PLAN_KEY = re.compile(r"\b([A-Za-z]+)\s+plan\b", re.I)

LIMIT_KINDS = {"room_rent", "icu", "copay", "deductible", "sub_limit", "other"}
WAITING_KINDS = {"initial", "specific", "pre_existing", "maternity", "other"}


def _esc(s: Optional[str]) -> str:
    return (s or "").replace("{", "{{").replace("}", "}}")


def _context(text: str, quote: str, chars: int = 160) -> str:
    """The quote plus the words around it in its chunk, so "as opted by You" just
    after a quoted limit still counts. Falls back to the quote alone."""
    flat = " ".join(text.split())
    head = " ".join(quote.split())[:40].lower()
    at = flat.lower().find(head)
    if at < 0:
        return quote
    return flat[max(0, at - chars): at + len(" ".join(quote.split())) + chars]


def _strip_quotes(text) -> Optional[str]:
    if not text or not isinstance(text, str):
        return None
    t = text.strip()
    while len(t) >= 2 and t[0] in "\"'“‘" and t[-1] in "\"'”’":
        t = t[1:-1].strip()
    return t or None


def _num(v) -> Optional[float]:
    try:
        n = float(v)
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def _text(v, limit: int) -> Optional[str]:
    if not v or not isinstance(v, str):
        return None
    v = " ".join(v.split())
    return v[:limit] if v.lower() not in ("null", "none", "n/a") else None


class PolicyCardBuilder:
    def __init__(self, llm, source: EvidenceSource, today: Optional[Callable[[], date]] = None):
        self.llm = llm
        self.source = source
        self.today = today or date.today
        self._dropped = 0
        self.roles: dict[str, DocumentRole] = {}
        self._chunks: dict[str, list[dict]] = {}
        self.plan: Optional[str] = None        # e.g. "Health Guard - Silver Plan"
        self.plan_key: Optional[str] = None    # e.g. "silver plan": boosts that plan's clauses

    # ── public ────────────────────────────────────────────────────────────────

    def build(self, documents: dict[str, DocumentRole]) -> PolicyCardResult:
        """documents: {document_id: role}; needs a policy wording, a schedule is optional."""
        roles = {d: DocumentRole(r) for d, r in documents.items()}
        if DocumentRole.POLICY_WORDING not in roles.values():
            raise ValueError("A Policy Card needs the policy wording.")
        self._dropped = 0
        self.roles = roles
        notes: list[str] = []

        overview = self._overview()
        if overview.plan_name:
            self.plan = overview.plan_name.value
            m = _PLAN_KEY.search(self.plan)
            self.plan_key = f"{m.group(1)} plan".lower() if m else None
        limits = self._items("limits", POLICY_LIMITS_PROMPT, "L", "limit")
        waiting = self._items("waiting", POLICY_WAITING_PROMPT, "W", "waiting_period")
        exclusions = self._items("exclusions", POLICY_EXCLUSIONS_PROMPT, "X", "exclusion")

        limits.sort(key=lambda i: i.optional)   # terms that apply to everyone first
        waiting = self._drop_excluded_benefits(waiting, exclusions, notes)
        self._compute(overview, limits, waiting, notes)
        if not overview.sum_insured:
            notes.append("Sum insured not found. Add your policy schedule to see it and the rupee limits.")
        if not overview.start_date:
            notes.append("Policy start date not found, so waiting-period dates can't be worked out.")
        logger.info(f"[PolicyCard] {len(limits)} limits, {len(waiting)} waits, {len(exclusions)} exclusions; "
                    f"dropped {self._dropped} unverified")
        return PolicyCardResult(
            overview=overview, limits=limits, waiting_periods=waiting, exclusions=exclusions,
            notes=notes, dropped_quotes=self._dropped, as_of=self.today().isoformat(),
        )

    # ── evidence ──────────────────────────────────────────────────────────────

    def _docs(self, *roles: DocumentRole) -> list[str]:
        return [d for d, r in self.roles.items() if r in roles]

    def _retrieve(self, section: str) -> list[dict]:
        docs = self._docs(DocumentRole.POLICY_WORDING, DocumentRole.POLICY_SCHEDULE)
        quotas = {d: PER_QUERY for d in docs}
        seen, out = set(), []
        if section == "overview":
            for d in self._docs(DocumentRole.POLICY_SCHEDULE):
                for c in self._all_chunks(d)[:OVERVIEW_SCHEDULE_CHUNKS]:
                    seen.add(c["chunk_id"])
                    out.append(c)
            if not out:  # no schedule: the wording's first pages often name the plan
                for d in self._docs(DocumentRole.POLICY_WORDING):
                    for c in self._all_chunks(d)[:3]:
                        seen.add(c["chunk_id"])
                        out.append(c)
        if section in KEYWORDS:
            for c in self._keyword_candidates(section, docs):
                if c["chunk_id"] not in seen:
                    seen.add(c["chunk_id"])
                    out.append(c)
        # Interleave queries so every query is represented before the cap.
        queries = list(QUERIES[section])
        if self.plan_key and section in ("limits", "waiting"):
            queries.insert(0, f"{self.plan_key} limits room rent sum insured")
        results = [self.source.search(q, quotas) for q in queries]
        for rank in range(max((len(r) for r in results), default=0)):
            for r in results:
                if rank < len(r) and r[rank]["chunk_id"] not in seen:
                    seen.add(r[rank]["chunk_id"])
                    out.append(r[rank])
        return out[:MAX_CHUNKS]

    def _all_chunks(self, doc_id: str) -> list[dict]:
        if doc_id not in self._chunks:  # one database read per document per build
            self._chunks[doc_id] = self.source.document_chunks(doc_id)
        return self._chunks[doc_id]

    def _keyword_candidates(self, section: str, docs: list[str]) -> list[dict]:
        """Chunks that name the section's terms (and give a number, where one is expected),
        best first; glossary definitions rank last."""
        terms, number = KEYWORDS[section]
        scored = []
        for d in docs:
            for i, c in enumerate(self._all_chunks(d)):
                hits = len(terms.findall(c["text"]))
                if not hits or (number is not None and not number.search(c["text"])):
                    continue
                score = hits - (3 if _DEFINITION.search(c["text"]) else 0)
                if self.plan_key and self.plan_key in c["text"].lower():
                    score += 2
                if section == "exclusions":
                    score += 2 * len(_EXCL_CODE.findall(c["text"]))
                scored.append((score, -i, c))
        scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
        return [c for score, _, c in scored[:KEYWORD_CHUNKS[section]] if score > 0]

    def _label(self, chunks: list[dict]) -> tuple[dict[str, dict], str]:
        labelled = {}
        blocks = []
        for i, c in enumerate(chunks, 1):
            eid = f"E{i}"
            shown = c["text"][:MAX_CHUNK_CHARS]
            labelled[eid] = {**c, "shown": shown}
            ref = f" | clause {c['section_ref']}" if c.get("section_ref") else ""
            blocks.append(f"[{eid} | {self.roles[c['doc_id']].value} | page {c['page_number']}{ref}]\n{shown}")
        return labelled, "\n\n".join(blocks) or "(no related text found)"

    def _source(self, labelled: dict, eid, quote) -> Optional[Source]:
        """A Source only if the quote is really in the chunk the model cites."""
        chunk = labelled.get(str(eid or "").strip())
        quote = _strip_quotes(quote)
        if not chunk or not quote or not verify_quote(quote, chunk["shown"]):
            self._dropped += 1
            return None
        return Source(document_id=chunk["doc_id"], role=self.roles[chunk["doc_id"]], page=chunk["page_number"],
                      section_ref=chunk.get("section_ref"), quote=quote, location=chunk.get("location"))

    # ── sections ──────────────────────────────────────────────────────────────

    def _overview(self) -> Overview:
        labelled, evidence = self._label(self._retrieve("overview"))
        raw = self.llm.complete_json(POLICY_OVERVIEW_PROMPT.format(evidence=_esc(evidence)),
                                     system_prompt=POLICY_SYSTEM_PROMPT) or {}
        ov = Overview()
        for key in ("plan_name", "insurer", "policy_number", "sum_insured", "start_date", "end_date",
                    "first_inception_date"):
            field = self._field(labelled, raw.get(key))
            if field and key.endswith("date") and not parse_date(field.value):
                field = None  # a date we can't read is no use for the computations
            setattr(ov, key, field)
        if ov.sum_insured:
            ov.sum_insured_amount = parse_rupees(ov.sum_insured.value)
        members = raw.get("insured_members") if isinstance(raw.get("insured_members"), list) else []
        for m in members[:8]:
            field = self._field(labelled, m)
            if field and field.value not in ov.insured_members:
                ov.insured_members.append(field.value)
        return ov

    def _field(self, labelled: dict, item) -> Optional[OverviewField]:
        if not isinstance(item, dict):
            return None
        value = _text(item.get("value"), 120)
        if not value:
            return None
        src = self._source(labelled, item.get("id"), item.get("quote"))
        if not src:
            return None
        if normalize(value) not in normalize(src.quote):
            self._dropped += 1  # the value must be in its own quote
            return None
        return OverviewField(value=value, source=src)

    def _items(self, section: str, prompt: str, prefix: str, kind_section: str) -> list[CardItem]:
        labelled, evidence = self._label(self._retrieve(section))
        plan_note = POLICY_PLAN_NOTE.format(plan=self.plan) if self.plan else ""
        raw = self.llm.complete_json(prompt.format(evidence=_esc(evidence), plan_note=plan_note),
                                     system_prompt=POLICY_SYSTEM_PROMPT) or {}
        items = raw.get("items") if isinstance(raw.get("items"), list) else []
        out: list[CardItem] = []
        seen_quotes = set()
        for item in items[:MAX_ITEMS[section]]:
            if not isinstance(item, dict):
                continue
            title = _text(item.get("title"), 120)
            if not title:
                continue
            src = self._source(labelled, item.get("id"), item.get("quote"))
            if not src or normalize(src.quote) in seen_quotes:
                continue
            seen_quotes.add(normalize(src.quote))
            if section == "limits" and _DISCOUNT.search(src.quote + " " + title):
                continue  # a premium discount is not a limit on what is paid
            kind = str(item.get("kind") or "other").strip().lower()
            allowed = LIMIT_KINDS if section == "limits" else WAITING_KINDS if section == "waiting" else {"other"}
            card = CardItem(
                id=f"{prefix}{len(out) + 1}", section=kind_section,
                kind=kind if kind in allowed else "other", title=title,
                detail=_text(item.get("detail"), 240), applies_to=_text(item.get("applies_to"), 120),
                optional=bool(_OPTIONAL.search(_context(labelled[str(item.get("id")).strip()]["shown"], src.quote)))
                or item.get("optional") is True,
                source=src,
            )
            # Numbers are kept only when written in the quote.
            pct, amt = _num(item.get("percent")), _num(item.get("amount"))
            card.percent = pct if number_in_quote(pct, src.quote) else None
            card.amount = amt if amt and parse_rupees(src.quote) is not None and number_in_quote(amt, src.quote) else None
            months, days = _num(item.get("months")), _num(item.get("days"))
            card.months = int(months) if months and months_in_quote(int(months), src.quote) else None
            card.days = int(days) if days and days_in_quote(int(days), src.quote) else None
            out.append(card)
        return out

    def _drop_excluded_benefits(self, waiting: list[CardItem], exclusions: list[CardItem],
                                notes: list[str]) -> list[CardItem]:
        """A waiting period for a benefit this plan excludes is misleading: maternity
        "covered from 2030" on a plan that never covers maternity. Dropped when an
        exclusion quote names both the benefit and this plan."""
        if not self.plan_key:
            return waiting
        out = []
        for w in waiting:
            if w.kind == "maternity" and any(
                    "maternity" in x.source.quote.lower() and self.plan_key in x.source.quote.lower()
                    for x in exclusions):
                notes.append(f"Maternity is excluded under your {self.plan_key.title()}, so its waiting period isn't shown.")
                continue
            out.append(w)
        return out

    # ── computations ──────────────────────────────────────────────────────────

    def _compute(self, ov: Overview, limits: list[CardItem], waiting: list[CardItem], notes: list[str]) -> None:
        for item in limits:
            if item.kind == "room_rent" and item.percent:
                item.computed = room_rent_cap(ov.sum_insured_amount, item.percent)

        # Waits run from the first inception when continuous renewals are stated;
        # otherwise from the current period's start (the cautious choice).
        start = ov.first_inception_date or ov.start_date
        if not start:
            return
        for item in waiting:
            item.computed = waiting_progress(start.value, item.months, item.days, today=self.today())
            if item.computed:
                item.computed["basis"] = "first_inception" if ov.first_inception_date else "policy_start"
        if not ov.first_inception_date and any(w.computed for w in waiting):
            notes.append("Waiting periods are counted from this policy's start date. If you have renewed "
                         "without a break since an earlier date, they may already be over.")
