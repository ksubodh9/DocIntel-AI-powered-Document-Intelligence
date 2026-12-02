"""Tests for quote verification (app/rag/quotes.py)."""

from app.rag.quotes import locate_quote, normalize, verify_quote

SOURCE = (
    "3.4 Room, boarding and nursing expenses are payable up to 1% of the Sum Insured per day.\n"
    "If the Insured Person occupies a higher room category, all associated medical exp-\n"
    "enses shall be payable in proportion."
)


def test_exact_quote_verifies():
    assert verify_quote("payable up to 1% of the Sum Insured per day", SOURCE)


def test_case_whitespace_and_typographic_quotes_ignored():
    assert verify_quote("“PAYABLE   up to 1%\nof the sum insured”", SOURCE)


def test_line_break_hyphenation_ignored():
    assert verify_quote("all associated medical expenses shall be payable", SOURCE)


def test_ellipses_around_excerpt_tolerated():
    assert verify_quote("...nursing expenses are payable up to 1%...", SOURCE)


def test_paraphrase_does_not_verify():
    assert not verify_quote("room rent is capped at 1% of the sum insured daily", SOURCE)


def test_changed_number_does_not_verify():
    assert not verify_quote("payable up to 2% of the Sum Insured per day", SOURCE)


def test_too_short_quote_does_not_verify():
    assert not verify_quote("per day", SOURCE)


def test_normalize_dashes():
    assert normalize("co–pay — 20%") == "co-pay - 20%"


def test_locate_quote_finds_page_and_page_break_spans():
    pages = [(9, "Waiting periods. Pre-existing diseases are covered after"),
             (10, "36 months of continuous coverage."),
             (11, "4.2 Maternity is excluded.")]
    assert locate_quote("4.2 Maternity is excluded", pages) == 11
    assert locate_quote("covered after 36 months of continuous coverage", pages) == 9
    assert locate_quote("dental treatment is covered", pages) is None
