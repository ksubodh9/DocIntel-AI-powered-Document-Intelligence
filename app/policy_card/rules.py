"""
Deterministic parts of the Policy Card: money, dates and whether a number the
model reports is really written in its quote. The model never computes these.
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Optional

from app.claim_check.rules import add_months, parse_date
from app.rag.quotes import normalize

_WORD_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "twelve": 12, "thirty": 30,
}


def parse_rupees(text: Optional[str]) -> Optional[float]:
    """'Rs. 5,00,000' -> 500000; '5 Lakh' -> 500000; '1 crore' -> 10000000."""
    if not text:
        return None
    t = normalize(str(text)).replace("₹", " ")
    m = re.search(r"(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr)?\b", t)
    if not m:
        return None
    try:
        n = float(m.group(1).replace(",", ""))
    except ValueError:
        return None
    unit = m.group(2) or ""
    if unit.startswith(("lakh", "lac")):
        n *= 100_000
    elif unit.startswith(("crore", "cr")):
        n *= 10_000_000
    return n if n > 0 else None


def _num_pattern(n: float) -> str:
    s = f"{n:g}"
    return r"(?<![\d.])" + re.escape(s) + r"(?![\d])"


def number_in_quote(n: Optional[float], quote: str) -> bool:
    """Is the number written in the quote (as digits or a small number word)?"""
    if n is None:
        return False
    q = normalize(quote)
    if re.search(_num_pattern(n), q.replace(",", "")):
        return True
    words = [w for w, v in _WORD_NUMBERS.items() if v == n]
    return any(re.search(rf"\b{w}\b", q) for w in words)


def months_in_quote(months: Optional[int], quote: str) -> bool:
    """24 months may be written as '24 months', '2 years' or 'two years'."""
    if not months:
        return False
    if number_in_quote(months, quote):
        return True
    return months % 12 == 0 and number_in_quote(months // 12, quote) and bool(re.search(r"\byears?\b", normalize(quote)))


def days_in_quote(days: Optional[int], quote: str) -> bool:
    return bool(days) and number_in_quote(days, quote) and bool(re.search(r"\bdays?\b", normalize(quote)))


def waiting_progress(start, months: Optional[int] = None, days: Optional[int] = None,
                     today: Optional[date] = None) -> Optional[dict]:
    """When cover begins after a waiting period, and how far through it today is."""
    begin = parse_date(start)
    if not begin or not (months or days):
        return None
    covered_from = add_months(begin, int(months)) if months else begin + timedelta(days=int(days))
    today = today or date.today()
    total = (covered_from - begin).days or 1
    elapsed = (today - begin).days
    return {
        "rule": "waiting_period",
        "counted_from": begin.isoformat(),
        "covered_from": covered_from.isoformat(),
        "progress": round(min(1.0, max(0.0, elapsed / total)), 4),
        "complete": today >= covered_from,
    }


def room_rent_cap(sum_insured: Optional[float], percent: Optional[float]) -> Optional[dict]:
    """A room-rent limit written as a % of sum insured, in rupees a day."""
    if not sum_insured or not percent:
        return None
    return {"rule": "room_rent", "daily_cap": round(sum_insured * percent / 100.0, 2)}
