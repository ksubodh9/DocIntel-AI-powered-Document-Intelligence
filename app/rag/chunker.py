"""
Clause-aware, page-pure chunking.

Rules:
- A chunk never crosses a page, so its page number is always the true page.
- Within a page, lines that open a clause ("3.4 ...", "4.1(b) ...", "Section 5",
  "Clause 7", "Annexure II") start a new section. Short sections are packed
  together up to chunk_size; a long section is split with a sliding window of
  chunk_size / chunk_overlap, snapped to word edges.
- Each chunk records the clause it belongs to (`section_ref`). A clause that
  continues past a page break keeps its ref on the next page.
- When the extractor supplied layout (PyMuPDF), each chunk carries the page
  boxes it covers, so a client can highlight it.

Trade-off: no overlap across page breaks. The carried-over section_ref keeps
clause text retrievable as a unit; plain prose split by a page loses a little
context at the boundary.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from typing import Optional

from app.config.settings import get_settings
from app.utils.pdf_utils import PageContent

logger = logging.getLogger(__name__)
settings = get_settings()

# A clause opens at the start of a line with a short structured number or a
# named division. The number must be followed by whitespace and a letter or "(",
# which keeps amounts ("10,000"), percentages ("1%") and years out.
_HEADING = re.compile(
    r"""^[ \t]*(?P<ref>
        (?i:Section|Clause|Article|Part|Annexure|Schedule|Appendix|Chapter)\s+[0-9IVXLivxl]+[A-Za-z]?(?:\.\d+)*
      | \d{1,2}(?:\.\d{1,3}){0,3}(?:\s?\([a-z]{1,3}\)|\s?\([ivx]{1,4}\))?
    )(?=[ \t]*[-\u2013\u2014:.)]?[ \t]+[A-Za-z(])""",
    re.MULTILINE | re.VERBOSE,
)


@dataclass
class TextChunk:
    chunk_id: str           # "doc_{doc_id}_chunk_{index}"
    text: str
    page_number: int        # the single page this chunk lies on
    chunk_index: int
    char_start: int = 0     # offsets within the page text
    char_end: int = 0
    word_count: int = 0
    section_ref: Optional[str] = None
    # {"page_width": w, "page_height": h, "boxes": [[x0, y0, x1, y1], ...]} or None
    location: Optional[dict] = field(default=None)

    def __post_init__(self):
        self.word_count = len(self.text.split())


def normalize_ref(ref: str) -> str:
    """'4.1 (b)' -> '4.1(b)', 'section  5' -> 'Section 5'."""
    ref = re.sub(r"\s+", " ", ref.strip())
    ref = re.sub(r"\s\(", "(", ref)
    word, _, rest = ref.partition(" ")
    if word.isalpha() and rest:
        return f"{word.capitalize()} {rest}"
    return ref


def _sections(text: str) -> list[tuple[int, int, Optional[str]]]:
    """Split page text into (start, end, ref) spans; ref None = no heading."""
    starts = [(m.start("ref"), normalize_ref(m.group("ref"))) for m in _HEADING.finditer(text)]
    if not starts or starts[0][0] > 0:
        starts.insert(0, (0, None))
    spans = []
    for i, (start, ref) in enumerate(starts):
        end = starts[i + 1][0] if i + 1 < len(starts) else len(text)
        if text[start:end].strip():
            spans.append((start, end, ref))
    return spans


def _is_heading(span: str, max_len: int) -> bool:
    """One short line that is not a sentence: a title, not clause content."""
    t = span.strip()
    return 0 < len(t) < max_len and "\n" not in t and not t.endswith((".", ";"))


def _windows(start: int, end: int, text: str, size: int, overlap: int) -> list[tuple[int, int]]:
    """Sliding windows over text[start:end], snapped to word boundaries."""
    out = []
    pos = start
    while pos < end:
        stop = min(pos + size, end)
        if stop < end:
            space = text.rfind(" ", pos + size // 2, stop)
            newline = text.rfind("\n", pos + size // 2, stop)
            cut = max(space, newline)
            if cut > pos:
                stop = cut
        out.append((pos, stop))
        if stop >= end:
            break
        nxt = stop - overlap
        if nxt <= pos:
            nxt = stop
        # don't start a window mid-word
        while nxt < stop and not text[nxt - 1].isspace():
            nxt += 1
        pos = nxt
    return out


def _location(page: PageContent, start: int, end: int) -> Optional[dict]:
    if not page.blocks:
        return None
    boxes = [list(b.bbox) for b in page.blocks if b.start < end and b.end > start]
    if not boxes:
        return None
    return {"page_width": page.width, "page_height": page.height, "boxes": boxes}


def chunk_pages(
    pages: list[PageContent],
    doc_id: str,
    chunk_size: Optional[int] = None,
    chunk_overlap: Optional[int] = None,
) -> list[TextChunk]:
    chunk_size = chunk_size or settings.chunk_size
    chunk_overlap = chunk_overlap if chunk_overlap is not None else settings.chunk_overlap

    chunks: list[TextChunk] = []
    current_ref: Optional[str] = None   # clause in force; carries across pages

    def emit(page: PageContent, start: int, end: int, ref: Optional[str]) -> None:
        raw = page.text[start:end]
        lead = len(raw) - len(raw.lstrip())
        body = raw.strip()
        if not body:
            return
        s = start + lead
        chunks.append(TextChunk(
            chunk_id=f"doc_{doc_id}_chunk_{len(chunks)}",
            text=body,
            page_number=page.page_number,
            chunk_index=len(chunks),
            char_start=s,
            char_end=s + len(body),
            section_ref=ref,
            location=_location(page, s, s + len(body)),
        ))

    # Every section gets its own chunk (precise retrieval and citation), except
    # bare headings ("4. EXCLUSIONS", "4.1 Waiting periods", a running page
    # header), which lead into the section after them. So two numbered clauses
    # never share a chunk and each stays findable by its number, however short.
    heading_max = 80

    for page in pages:
        if not page.text.strip():
            continue
        text = page.text
        pack: list[tuple[int, int, Optional[str]]] = []

        def flush():
            if pack:
                # The chunk is labelled with the clause contributing most text.
                ref = max(pack, key=lambda p: p[1] - p[0])[2]
                emit(page, pack[0][0], pack[-1][1], ref)
                pack.clear()

        for start, end, own_ref in _sections(text):
            ref = own_ref or current_ref    # untitled lead-in continues the prior clause
            current_ref = ref
            if end - start > chunk_size:
                flush()
                for ws, we in _windows(start, end, text, chunk_size, chunk_overlap):
                    emit(page, ws, we, ref)
                continue
            if pack and (not all(_is_heading(text[ps:pe], heading_max) for ps, pe, _ in pack)
                         or end - pack[0][0] > chunk_size):
                flush()
            pack.append((start, end, ref))
        flush()

    logger.info(
        f"[Chunker] {len(chunks)} chunks from {len(pages)} pages "
        f"(size={chunk_size} overlap={chunk_overlap}, "
        f"{sum(1 for c in chunks if c.section_ref)} with clause refs)"
    )
    return chunks
