"""
Quote verification: does a quoted passage really appear in the source text?

Used before showing a "quote verified" badge, and to drop any quote an LLM
returns that is not in the document. Matching ignores case, whitespace,
typographic quotes/dashes and words hyphenated across a line break, but not
wording: a paraphrase does not verify.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Iterable, Optional

_TRANSLATE = str.maketrans({
    "‘": "'", "’": "'", "‚": "'", "‛": "'",
    "“": '"', "”": '"', "„": '"', "‟": '"',
    "–": "-", "—": "-", "−": "-", " ": " ",
})

MIN_QUOTE_CHARS = 12  # shorter "quotes" match too easily to mean anything


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).translate(_TRANSLATE)
    text = re.sub(r"(\w)-\s*\n\s*(\w)", r"\1\2", text)   # "exclu-\nsion" -> "exclusion"
    text = re.sub(r"\s+", " ", text)
    return text.strip().lower()


def _strip_wrapping(quote: str) -> str:
    q = quote.strip()
    q = q.strip("\"'“”‘’")
    # tolerate leading/trailing ellipses the model adds around an excerpt
    q = re.sub(r"^(\.\.\.|…)\s*", "", q)
    q = re.sub(r"\s*(\.\.\.|…)$", "", q)
    return q.strip()


def verify_quote(quote: str, source: str) -> bool:
    """True if `quote` occurs in `source` (normalized, verbatim otherwise)."""
    q = normalize(_strip_wrapping(quote))
    if len(q) < MIN_QUOTE_CHARS:
        return False
    return q in normalize(source)


def locate_quote(quote: str, pages: Iterable[tuple[int, str]]) -> Optional[int]:
    """Page number of the first page containing the quote, else None.

    `pages` is (page_number, page_text) pairs. A quote spanning a page break
    is checked against each adjacent pair too and reported at its first page.
    """
    pages = list(pages)
    for page_number, text in pages:
        if verify_quote(quote, text):
            return page_number
    for (n1, t1), (_n2, t2) in zip(pages, pages[1:]):
        if verify_quote(quote, t1 + "\n" + t2):
            return n1
    return None
