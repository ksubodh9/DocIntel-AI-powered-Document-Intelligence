"""
Turn a policy-wording PDF into fixture text for tests/fixtures/claim_cases/<case>/.

    python scripts/pdf_to_fixture_text.py _raw/policy.pdf out/policy.txt

Pages are separated by form feeds (the fixture loader splits on them), and the
running header/footer lines that repeat on most pages are dropped so they
don't drown the clauses.
"""

import sys
from collections import Counter
from pathlib import Path

import fitz  # PyMuPDF


def pdf_pages(path: Path) -> list[list[str]]:
    with fitz.open(str(path)) as doc:
        return [[ln.rstrip() for ln in page.get_text().splitlines()] for page in doc]


def strip_repeated(pages: list[list[str]], share: float = 0.6) -> list[str]:
    """Drop lines that appear on more than `share` of pages (headers, footers, logos)."""
    seen = Counter()
    for lines in pages:
        seen.update({ln.strip() for ln in lines if ln.strip()})
    limit = max(2, int(len(pages) * share))
    out = []
    for lines in pages:
        kept = [ln for ln in lines if ln.strip() and seen[ln.strip()] <= limit]
        out.append("\n".join(kept).strip())
    return out


def main(src: str, dst: str) -> None:
    pages = strip_repeated(pdf_pages(Path(src)))
    Path(dst).write_text("\n\f\n".join(pages) + "\n", encoding="utf-8")
    print(f"{dst}: {len(pages)} pages, {sum(len(p) for p in pages):,} chars")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
