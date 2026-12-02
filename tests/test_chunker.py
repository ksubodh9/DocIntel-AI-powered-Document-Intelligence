"""
Tests for clause-aware, page-pure chunking (app/rag/chunker.py) and the
layout capture it relies on (extract_text_pymupdf blocks).
"""

import fitz
import pytest

from app.rag.chunker import chunk_pages, normalize_ref, _sections
from app.utils.pdf_utils import PageContent, extract_text_pymupdf


def page(n, text):
    return PageContent(page_number=n, text=text)


def policy_pdf(tmp_path, pages):
    doc = fitz.open()
    for header, body in pages:
        pg = doc.new_page()
        pg.insert_text((72, 72), "Family Health Plan - Policy Wording", fontsize=9)
        pg.insert_text((72, 110), header, fontsize=12)
        pg.insert_textbox(fitz.Rect(72, 125, 520, 760), body, fontsize=10)
    path = tmp_path / "policy.pdf"
    doc.save(path)
    doc.close()
    return path


class TestHeadingDetection:
    @pytest.mark.parametrize("line,ref", [
        ("3.4 Room rent is payable", "3.4"),
        ("4.1(b) Pre-existing diseases", "4.1(b)"),
        ("4.1 (c) Specified surgeries", "4.1(c)"),
        ("12. Exclusions", "12"),
        ("Section 5 Claims", "Section 5"),
        ("CLAUSE 7: Renewal", "Clause 7"),
        ("Annexure II List of consumables", "Annexure II"),
        ("2.3.1 Ambulance cover", "2.3.1"),
    ])
    def test_detects_clause_openings(self, line, ref):
        spans = _sections("Intro text.\n" + line + " and more words.")
        assert spans[-1][2] == ref

    @pytest.mark.parametrize("line", [
        "10,000 rupees is the limit",
        "1% of the sum insured",
        "2024 was the policy year",
        "Room rent 3.4 inline is not a heading",
    ])
    def test_ignores_non_headings(self, line):
        assert all(ref is None for _s, _e, ref in _sections(line))

    def test_normalize_ref(self):
        assert normalize_ref("4.1 (b)") == "4.1(b)"
        assert normalize_ref("section   5") == "Section 5"


class TestChunking:
    def test_chunks_never_cross_pages(self):
        pages = [page(1, "A " * 400), page(2, "B " * 400), page(3, "C " * 400)]
        chunks = chunk_pages(pages, "d", chunk_size=1000, chunk_overlap=200)
        for c in chunks:
            letters = set(c.text.replace(" ", ""))
            assert letters == {"ABC"[c.page_number - 1]}

    def test_each_clause_gets_its_own_chunk(self):
        text = ("3.3 " + "Pre-hospitalisation expenses are covered for 30 days before admission. " * 3 + "\n"
                + "3.4 " + "Room rent is payable up to 1% of the sum insured per day. " * 3)
        chunks = chunk_pages([page(7, text)], "d", chunk_size=1000)
        assert [c.section_ref for c in chunks] == ["3.3", "3.4"]
        assert all(c.page_number == 7 for c in chunks)

    def test_tiny_heading_merges_into_next_clause(self):
        text = "4. EXCLUSIONS\n4.1 Pre-existing diseases are excluded for 36 months. " + "More detail. " * 30
        chunks = chunk_pages([page(9, text)], "d", chunk_size=1000)
        assert len(chunks) == 1
        assert chunks[0].section_ref == "4.1"
        assert chunks[0].text.startswith("4. EXCLUSIONS")

    def test_clause_ref_carries_across_page_break(self):
        p1 = "4.2 Maternity expenses are excluded unless the add-on is opted. " * 3
        p2 = "continued: complications of pregnancy are also excluded. " * 3
        chunks = chunk_pages([page(11, p1), page(12, p2)], "d")
        assert [(c.page_number, c.section_ref) for c in chunks] == [(11, "4.2"), (12, "4.2")]

    def test_long_clause_uses_sliding_window_with_overlap(self):
        words = " ".join(f"w{i}" for i in range(600))
        chunks = chunk_pages([page(1, "5.1 " + words)], "d", chunk_size=500, chunk_overlap=100)
        assert len(chunks) > 3
        assert all(c.section_ref == "5.1" for c in chunks)
        assert all(len(c.text) <= 500 for c in chunks)
        # consecutive windows share words (overlap) and no window starts mid-word
        for a, b in zip(chunks, chunks[1:]):
            assert set(a.text.split()[-5:]) & set(b.text.split())
            assert b.text.split()[0].startswith("w")

    def test_offsets_point_at_the_chunk_text(self):
        text = "Intro line.\n3.4 Room rent clause " + "x " * 50
        pg = page(1, text)
        for c in chunk_pages([pg], "d"):
            assert pg.text[c.char_start:c.char_end] == c.text

    def test_plain_prose_without_clauses(self):
        chunks = chunk_pages([page(1, "Just a letter. " * 10)], "d")
        assert len(chunks) == 1 and chunks[0].section_ref is None and chunks[0].location is None

    def test_empty_pages_skipped(self):
        assert chunk_pages([page(1, "   "), page(2, "")], "d") == []


class TestLayoutFromPdf:
    def test_real_pdf_pages_refs_and_boxes(self, tmp_path):
        path = policy_pdf(tmp_path, [
            ("3.4 Room rent", "Room charges are payable up to 1% of the Sum Insured per day."),
            ("4.1(c) Specified surgeries", "Joint replacement is covered after 24 months."),
            ("4.2 Maternity", "Expenses related to pregnancy and childbirth are excluded."),
        ])
        pages = extract_text_pymupdf(path)
        assert pages[0].width == 595.0 and pages[0].height == 842.0
        chunks = chunk_pages(pages, "d")
        assert [(c.page_number, c.section_ref) for c in chunks] == [(1, "3.4"), (2, "4.1(c)"), (3, "4.2")]
        maternity = chunks[-1]
        boxes = maternity.location["boxes"]
        assert maternity.location["page_width"] == 595.0
        assert boxes and all(0 <= x0 < x1 <= 595 and 0 <= y0 < y1 <= 842 for x0, y0, x1, y1 in boxes)

    def test_block_offsets_match_page_text(self, tmp_path):
        path = policy_pdf(tmp_path, [("3.4 Room rent", "Room charges are payable up to 1% per day.")])
        pg = extract_text_pymupdf(path)[0]
        assert [pg.text[b.start:b.end] for b in pg.blocks] == pg.text.split("\n") or all(
            pg.text[b.start:b.end].strip() for b in pg.blocks
        )
        assert "3.4 Room rent" in [pg.text[b.start:b.end] for b in pg.blocks]


class TestShortClausesStaySeparate:
    def test_numbered_clauses_never_share_a_chunk(self):
        text = ("4.2 Maternity: Expenses related to pregnancy and childbirth are excluded unless opted.\n"
                "4.3 Cosmetic or aesthetic treatment is excluded.\n"
                "5. CLAIMS\n5.1 Claims must be intimated within 48 hours of admission.")
        refs = [c.section_ref for c in chunk_pages([page(3, text)], "d")]
        assert refs == ["4.2", "4.3", "5.1"]

    def test_bare_headings_lead_into_their_clause(self):
        text = ("4. WAITING PERIODS AND EXCLUSIONS\n4.1 Waiting periods\n"
                "4.1(a) Expenses within 30 days of commencement are excluded, except accidents.\n"
                "4.1(b) Pre-existing diseases are covered after 36 months of continuous coverage.")
        chunks = chunk_pages([page(2, text)], "d")
        assert [c.section_ref for c in chunks] == ["4.1(a)", "4.1(b)"]
        assert chunks[0].text.startswith("4. WAITING PERIODS")
