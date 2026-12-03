"""
Deterministic checks. The LLM only extracts the numbers (with quotes); these
functions decide. Dates and money are never left to a language model.
"""

from __future__ import annotations

import calendar
import re
from datetime import date, datetime
from typing import Optional

_DATE_FORMATS = ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d %b %Y", "%d %B %Y", "%b %d, %Y", "%B %d, %Y",
                 "%d-%b-%Y", "%d-%B-%Y", "%d %b, %Y", "%d %B, %Y", "%d/%b/%Y")


def parse_date(value) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, date):
        return value
    s = re.sub(r"(\d)(st|nd|rd|th)", r"\1", str(value).strip())
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def add_months(d: date, months: int) -> date:
    m = d.month - 1 + months
    year, month = d.year + m // 12, m % 12 + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def check_waiting_period(policy_start, event_date, waiting_months: Optional[int]) -> Optional[dict]:
    """Was the event (admission) inside the waiting period?

    Returns None when an input is missing, so the caller falls back to the LLM's
    reading instead of guessing.
    """
    start, event = parse_date(policy_start), parse_date(event_date)
    if not start or not event or not waiting_months:
        return None
    covered_from = add_months(start, int(waiting_months))
    return {
        "rule": "waiting_period",
        "policy_start": start.isoformat(),
        "event_date": event.isoformat(),
        "waiting_months": int(waiting_months),
        "covered_from": covered_from.isoformat(),
        "event_within_waiting_period": event < covered_from,
    }


def check_room_rent(sum_insured: Optional[float], cap_percent: Optional[float], room_rate: Optional[float]) -> Optional[dict]:
    """Room-rent cap and the proportionate-deduction ratio it implies."""
    if not sum_insured or not cap_percent or not room_rate:
        return None
    cap = sum_insured * cap_percent / 100.0
    ratio = min(1.0, cap / room_rate)
    return {
        "rule": "room_rent",
        "daily_cap": round(cap, 2),
        "room_rate": float(room_rate),
        "exceeds_cap": room_rate > cap,
        "payable_ratio": round(ratio, 4),
    }
