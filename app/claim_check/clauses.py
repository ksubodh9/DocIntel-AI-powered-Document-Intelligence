"""
Finding the clause an insurer's letter cites, the way a person would.

Letters cite clauses in many ways: "clause 4.1(b)", "Exclusion 32", "Condition 4",
"Excl01", "1(i)". Policies number them in many ways too: "32." under an
EXCLUSIONS heading, "(Excl04)" codes from the IRDAI standard wording, dotted
section numbers. The chunker only labels some of these, so lookup here works on
the text itself:

    1. a chunk labelled with the reference ("4.1" also matches "4.1(b)");
    2. for an exclusion number, the IRDAI code ("Exclusion 1" -> "Excl01");
    3. for a qualified number ("Exclusion 32"), item 32 under any heading that
       names exclusions;
    4. a line that starts with the bare reference.

Not finding a clause is NOT proof it is missing: wordings get renumbered between
versions, and letters quote old numbers. Callers treat "not found" as unknown.
"""

from __future__ import annotations

import re
from typing import Optional

QUALIFIERS = {
    "exclusion": r"exclusions?",
    "condition": r"conditions?",
    "definition": r"definitions?",
    "annexure": r"annexures?",
    "benefit": r"benefits?|coverages?",
}
_ALIASES = {"excl": "exclusion", "exclusions": "exclusion", "conditions": "condition", "cond": "condition",
            "definitions": "definition", "def": "definition", "annexures": "annexure", "annex": "annexure",
            "benefits": "benefit", "coverage": "benefit"}
_PLAIN = {"clause", "section", "para", "paragraph", "article", "no", "number", "item"}

_REF = re.compile(r"^\s*(?P<word>[A-Za-z]+)?\.?\s*(?:no\.?\s*)?(?P<num>\d+(?:\.\d+)*(?:\s*\([a-z0-9]+\))*)\s*$", re.I)
_CODE = re.compile(r"^\s*excl\s*0*(?P<num>\d+)\s*$", re.I)
MAX_MATCHES = 3
HEADING_WINDOW = 40_000   # how far after a heading its numbered items may run


def parse_ref(ref: str) -> tuple[Optional[str], str]:
    """'Exclusion 32' -> ('exclusion', '32'); '1 (i)' -> (None, '1(i)'); 'Excl01' -> ('exclusion', '1')."""
    ref = (ref or "").strip()
    m = _CODE.match(ref)
    if m:
        return "exclusion", m.group("num")
    m = _REF.match(ref)
    if not m:
        return None, ref
    word = (m.group("word") or "").lower()
    num = re.sub(r"\s+", "", m.group("num"))
    if not word or word in _PLAIN:
        return None, num
    word = _ALIASES.get(word, word)
    return (word if word in QUALIFIERS else None), num


def _top(num: str) -> str:
    """'1(i)' -> '1'; '4.2' stays '4.2'."""
    return num.split("(", 1)[0]


def _line_start(num: str) -> re.Pattern:
    return re.compile(r"(?m)^[ \t]*(?:clause[ \t]+)?" + re.escape(num) + r"[ \t]*(?:[.):\-]|(?=\s))")


def _heading(qualifier: str) -> re.Pattern:
    # A short line naming the section, e.g. "EXCLUSIONS: -", "II. General Exclusions (Applicable ...):",
    # "VI. CONDITIONS PRECEDENT". Long sentences that merely mention the word don't count.
    return re.compile(r"(?im)^[ \t]*(?:[IVXL]+\.|\d+\.|[A-Z]\.)?[ \t]*(?:[A-Za-z&-]+[ \t]+){0,3}(?:"
                      + QUALIFIERS[qualifier] + r")\b[^\n]{0,80}$")


def _chunk_at(chunks: list[dict], offsets: list[int], pos: int) -> Optional[dict]:
    for c, start in zip(chunks, offsets):
        if start <= pos < start + len(c["text"]) + 1:
            return c
    return None


def _ref_matches(chunk_ref, ref: str) -> bool:
    return bool(chunk_ref) and (chunk_ref == ref or chunk_ref.startswith(ref + "(") or chunk_ref.startswith(ref + "."))


def locate_clause(chunks: list[dict], ref: str) -> list[dict]:
    """Chunks (in document order) that hold clause `ref`, best guesses first; [] if not found."""
    if not ref or not chunks:
        return []
    qualifier, num = parse_ref(ref)
    found: list[dict] = []

    def add(c: Optional[dict]) -> None:
        if c is not None and all(c["chunk_id"] != f["chunk_id"] for f in found):
            found.append(c)

    # 1. Chunk labels from the chunker. One clause may span several consecutive
    #    chunks; the same label in separate places (every list has a "1.") is ambiguous.
    labelled = [i for i, c in enumerate(chunks)
                if _ref_matches(c.get("section_ref"), ref)
                or (qualifier is None and _ref_matches(c.get("section_ref"), num))]
    runs = sum(1 for n, i in enumerate(labelled) if n == 0 or i != labelled[n - 1] + 1)
    if runs == 1:
        return [chunks[i] for i in labelled][:MAX_MATCHES]

    # 2. IRDAI exclusion codes.
    if qualifier == "exclusion" and num.isdigit():
        code = re.compile(rf"\bexcl\s*0*{int(num)}\b", re.I)
        for c in chunks:
            if code.search(c["text"]):
                add(c)
        if found:
            return found[:MAX_MATCHES]

    text_parts, offsets, pos = [], [], 0
    for c in chunks:
        offsets.append(pos)
        text_parts.append(c["text"])
        pos += len(c["text"]) + 1
    text = "\n".join(text_parts)
    item = _line_start(_top(num))

    # 3. Item N in a section headed by the qualifier ("EXCLUSIONS", "II. General
    #    Exclusions ..."). The section runs until a heading of another kind
    #    (DEFINITIONS, CONDITIONS ...), so "Exclusion 4" never lands on Condition 4.
    #    A policy can have several such sections (a summary page and the full
    #    list): headings in capitals, which mark real sections, are tried first.
    if qualifier:
        headings = sorted((h.start(), h.end(), q, h.group(0)) for q in QUALIFIERS for h in _heading(q).finditer(text))
        candidates = []
        for i, (start, end, q, line) in enumerate(headings):
            if q != qualifier:
                continue
            stop = next((h[0] for h in headings[i + 1:] if h[2] != qualifier), end + HEADING_WINDOW)
            m = item.search(text, end, min(stop, end + HEADING_WINDOW))
            if m:
                word = re.search(QUALIFIERS[qualifier], line, re.I).group(0)
                candidates.append((0 if word.isupper() else 1, m.start(), m.start() + 1))
        for _, _, at in sorted(candidates):
            add(_chunk_at(chunks, offsets, at))
        return found[:MAX_MATCHES]

    # 4. A line starting with the reference itself (or its top level for "1(i)").
    #    A bare "1" or "4" starts lines in every numbered list: when it matches more
    #    places than we could show, we can't tell which one is meant, so say "not found".
    for pattern in ([_line_start(num)] + ([item] if _top(num) != num else [])):
        hits = [_chunk_at(chunks, offsets, m.start() + 1) for m in pattern.finditer(text)]
        hits = [h for i, h in enumerate(hits) if h is not None and h not in hits[:i]]
        if hits:
            return hits if len(hits) <= MAX_MATCHES else []
    return []
