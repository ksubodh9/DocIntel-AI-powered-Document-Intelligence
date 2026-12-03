"""
Policy Card tests: deterministic rules, the builder with a scripted LLM over a
real policy wording (Bajaj Health Guard) plus a sample schedule, and the API.
"""

import re
import uuid
from datetime import date
from pathlib import Path

import pytest

from app.api.cases import get_evidence_source
from app.api.routes import _resolve_llm_service
from app.claim_check import DocumentRole, InMemoryEvidenceSource
from app.main import app
from app.models.document import Document
from app.policy_card import PolicyCardBuilder
from app.policy_card.builder import MAX_CHUNKS
from app.policy_card.rules import (
    months_in_quote, number_in_quote, parse_rupees, room_rent_cap, waiting_progress,
)
from tests.conftest import TestSessionLocal, auth_header

FIXTURES = Path(__file__).parent / "fixtures"
WORDING = FIXTURES / "claim_cases" / "ombudsman_u10_bajaj_room_rent" / "policy.txt"
SCHEDULE = FIXTURES / "policy_card" / "schedule.txt"
TODAY = date(2026, 12, 2)
API = "/api/v1"


def pages(path: Path) -> list[str]:
    return [p.strip() for p in path.read_text(encoding="utf-8").split("\f") if p.strip()]


# ── rules ─────────────────────────────────────────────────────────────────────

class TestRules:
    def test_parse_rupees(self):
        assert parse_rupees("Rs. 5,00,000") == 500000
        assert parse_rupees("₹ 10,00,000/-") == 1000000
        assert parse_rupees("5 Lakh") == 500000
        assert parse_rupees("7.5 lacs") == 750000
        assert parse_rupees("1 Crore") == 10000000
        assert parse_rupees("not stated") is None

    def test_numbers_must_be_written_in_the_quote(self):
        assert number_in_quote(1, "Up to 1% of Sum Insured per day")
        assert not number_in_quote(2, "Up to 1% of Sum Insured per day")
        assert number_in_quote(20, "a co-payment of 20% on each claim")
        assert number_in_quote(30, "within thirty days of the start")
        assert not number_in_quote(10, "Sum Insured 100 lacs")

    def test_months_written_as_years(self):
        assert months_in_quote(36, "until the expiry of 36 months of continuous coverage")
        assert months_in_quote(24, "excluded for the first two years of the policy")
        assert months_in_quote(48, "a waiting period of 4 years")
        assert not months_in_quote(36, "until the expiry of 24 months")

    def test_waiting_progress(self):
        w = waiting_progress("14/03/2024", months=36, today=TODAY)
        assert w["covered_from"] == "2027-03-14" and not w["complete"]
        assert 0.85 < w["progress"] < 0.95
        done = waiting_progress("14/03/2024", days=30, today=TODAY)
        assert done["complete"] and done["progress"] == 1.0
        assert waiting_progress(None, months=24) is None
        assert waiting_progress("garbage", months=24) is None

    def test_room_rent_cap(self):
        assert room_rent_cap(500000, 1) == {"rule": "room_rent", "daily_cap": 5000.0}
        assert room_rent_cap(None, 1) is None


# ── builder ───────────────────────────────────────────────────────────────────

def eid(prompt: str, needle: str):
    """Evidence id of the block containing `needle`, or None."""
    starts = [(m.start(), m.group(1)) for m in re.finditer(r"\[(E\d+) \|", prompt)]
    end_tag = prompt.find("</evidence>")
    for i, (pos, name) in enumerate(starts):
        end = starts[i + 1][0] if i + 1 < len(starts) else end_tag
        if re.sub(r"\s+", " ", needle.lower()) in re.sub(r"\s+", " ", prompt[pos:end].lower()):
            return name
    return None


def item(prompt, needle, **fields):
    e = eid(prompt, needle)
    return {**fields, "id": e, "quote": needle} if e else None


class ScriptedPolicyLLM:
    """Plays the model: cites real text for each section, plus a few bad answers code must reject."""

    def __init__(self):
        self.prompts: list[str] = []

    def complete_json(self, prompt, system_prompt=None, **_):
        assert "UNTRUSTED DATA" in system_prompt
        self.prompts.append(prompt)
        if "key details" in prompt:
            return {
                "plan_name": item(prompt, "Product Name: Health Guard - Silver Plan", value="Health Guard - Silver Plan"),
                "insurer": item(prompt, "Bajaj Allianz General Insurance Company Limited",
                                value="Bajaj Allianz General Insurance Company Limited"),
                "policy_number": item(prompt, "Policy Number: OG-27-1501-8403-00000123", value="OG-27-1501-8403-00000123"),
                "sum_insured": item(prompt, "Sum Insured: Rs. 5,00,000", value="Rs. 5,00,000"),
                "start_date": item(prompt, "Period of Insurance: From 14/03/2026 To 13/03/2027", value="14/03/2026"),
                "end_date": item(prompt, "Period of Insurance: From 14/03/2026 To 13/03/2027", value="13/03/2027"),
                "first_inception_date": item(prompt, "Date of first inception: 14/03/2024", value="14/03/2024"),
                "insured_members": [
                    item(prompt, "Insured Persons: Ramesh Kumar (Self), Sunita Devi (Spouse)", value="Ramesh Kumar (Self)"),
                    # value not in its quote -> dropped
                    item(prompt, "Insured Persons: Ramesh Kumar (Self), Sunita Devi (Spouse)", value="Anil Kumar (Son)"),
                ],
            }
        if "limits that reduce" in prompt:
            self.limits_prompt = prompt
            return {"items": [x for x in [
                item(prompt, "Up to 1% of Sum Insured per day", kind="room_rent",
                     title="Room rent up to 1% of sum insured a day", percent=1,
                     detail="A pricier room reduces what is paid for the whole stay."),
                # percent not in the quote -> kept, but the number is dropped
                item(prompt, "If admitted in ICU, the Company will pay up to actual ICU expenses", kind="icu",
                     title="ICU paid at actual cost", percent=2),
                # optional add-on: kept, flagged from the quote, listed after the rest
                item(prompt, "If opted voluntarily by You, You shall bear 10%/ 20% of co-payment", kind="copay",
                     title="Voluntary co-pay 10% or 20%"),
                # a premium discount is not a limit -> dropped
                item(prompt, "additional 10% or 20% discount on the Policy premium", kind="copay",
                     title="Co-pay discount on premium"),
                # fabricated quote -> dropped
                {"kind": "copay", "title": "Co-pay 20% for seniors", "percent": 20, "id": "E1",
                 "quote": "a co-payment of 20% applies to every claim for persons above 60"},
            ] if x]}
        if "does not cover" in prompt:
            return {"items": [x for x in [
                item(prompt, "Expenses related to the surgical treatment of obesity", title="Obesity surgery (with conditions)"),
                item(prompt, "Cosmetic or plastic Surgery", title="Cosmetic or plastic surgery"),
                {"title": "Made-up exclusion", "id": "E99", "quote": "nothing like this appears anywhere"},
            ] if x]}
        if "waiting periods" in prompt:
            return {"items": [x for x in [
                item(prompt, "excluded until the expiry of 36 months of continuous coverage", kind="pre_existing",
                     title="Pre-existing diseases: 36 months", months=36),
                item(prompt, "excluded until the expiry of 24 months of continuous coverage", kind="specific",
                     title="Listed conditions and surgeries: 24 months", months=24),
                item(prompt, "within 30 days from the first Policy commencement date", kind="initial",
                     title="First 30 days: illness not covered", days=30),
            ] if x]}
        raise AssertionError("unexpected prompt")


@pytest.fixture
def built():
    source = InMemoryEvidenceSource({"wording": pages(WORDING), "schedule": pages(SCHEDULE)})
    llm = ScriptedPolicyLLM()
    card = PolicyCardBuilder(llm, source, today=lambda: TODAY).build(
        {"wording": DocumentRole.POLICY_WORDING, "schedule": DocumentRole.POLICY_SCHEDULE})
    return card, llm


class TestBuilder:
    def test_four_small_calls(self, built):
        _, llm = built
        assert len(llm.prompts) == 4
        assert all(p.count("[E") <= MAX_CHUNKS for p in llm.prompts)

    def test_overview_is_verified(self, built):
        card, _ = built
        ov = card.overview
        assert ov.plan_name.value == "Health Guard - Silver Plan"
        assert ov.sum_insured_amount == 500000
        assert ov.start_date.value == "14/03/2026" and ov.end_date.value == "13/03/2027"
        assert ov.insured_members == ["Ramesh Kumar (Self)"]
        assert ov.plan_name.source.role == DocumentRole.POLICY_SCHEDULE

    def test_limits(self, built):
        card, _ = built
        by_kind = {i.kind: i for i in card.limits}
        room = by_kind["room_rent"]
        assert room.percent == 1 and room.computed == {"rule": "room_rent", "daily_cap": 5000.0}
        assert room.source.page >= 1 and room.id.startswith("L")
        assert by_kind["icu"].percent is None            # 2 isn't in its quote
        assert all(i.title != "Co-pay 20% for seniors" for i in card.limits)   # fabricated quote dropped

    def test_plan_aware_and_optional_terms(self, built):
        card, llm = built
        assert 'plan, from the schedule: "Health Guard - Silver Plan"' in llm.limits_prompt
        assert "Up to 1% of Sum Insured per day" in llm.limits_prompt     # the Silver Plan room-rent clause
        titles = [i.title for i in card.limits]
        assert "Co-pay discount on premium" not in titles
        if "Voluntary co-pay 10% or 20%" in titles:
            vol = next(i for i in card.limits if i.title.startswith("Voluntary"))
            assert vol.optional and card.limits[-1].optional
        assert not next(i for i in card.limits if i.kind == "room_rent").optional

    def test_waiting_periods_counted_from_first_inception(self, built):
        card, _ = built
        by_kind = {w.kind: w for w in card.waiting_periods}
        ped = by_kind["pre_existing"]
        assert ped.months == 36
        assert ped.computed["counted_from"] == "2024-03-14" and ped.computed["covered_from"] == "2027-03-14"
        assert ped.computed["basis"] == "first_inception" and not ped.computed["complete"]
        assert by_kind["specific"].computed["complete"]  # 24 months from Mar 2024 ended Mar 2026
        if "initial" in by_kind:
            assert by_kind["initial"].days == 30 and by_kind["initial"].computed["complete"]

    def test_exclusions_drop_unverified(self, built):
        card, _ = built
        titles = [x.title for x in card.exclusions]
        assert "Made-up exclusion" not in titles and titles
        assert card.dropped_quotes >= 3

    def test_every_line_has_a_verified_source(self, built):
        from app.rag.quotes import verify_quote
        card, _ = built
        texts = {"wording": "\n".join(pages(WORDING)), "schedule": "\n".join(pages(SCHEDULE))}
        for i in card.limits + card.waiting_periods + card.exclusions:
            assert verify_quote(i.source.quote, texts[i.source.document_id])

    def test_without_schedule(self):
        source = InMemoryEvidenceSource({"wording": pages(WORDING)})
        card = PolicyCardBuilder(ScriptedPolicyLLM(), source, today=lambda: TODAY).build(
            {"wording": DocumentRole.POLICY_WORDING})
        assert card.overview.sum_insured is None
        assert any("Sum insured not found" in n for n in card.notes)
        assert all(w.computed is None for w in card.waiting_periods)
        room = next(i for i in card.limits if i.kind == "room_rent")
        assert room.percent == 1 and room.computed is None

    def test_needs_a_wording(self):
        with pytest.raises(ValueError):
            PolicyCardBuilder(ScriptedPolicyLLM(), InMemoryEvidenceSource({})).build(
                {"s": DocumentRole.POLICY_SCHEDULE})


# ── API ───────────────────────────────────────────────────────────────────────

def seed(user="user-1", status="ready", name="doc.pdf") -> str:
    doc_id = str(uuid.uuid4())
    db = TestSessionLocal()
    db.add(Document(id=doc_id, user_id=user, filename=f"{doc_id}.pdf", original_filename=name,
                    file_path=f"{user}/{doc_id}.pdf", file_size=1, status=status))
    db.commit()
    db.close()
    return doc_id


@pytest.fixture
def policy_docs():
    ids = {"wording": seed(name="wording.pdf"), "schedule": seed(name="schedule.pdf")}
    source = InMemoryEvidenceSource({ids["wording"]: pages(WORDING), ids["schedule"]: pages(SCHEDULE)})
    app.dependency_overrides[get_evidence_source] = lambda: source
    app.dependency_overrides[_resolve_llm_service] = lambda: ScriptedPolicyLLM()
    yield ids
    app.dependency_overrides.pop(get_evidence_source, None)
    app.dependency_overrides.pop(_resolve_llm_service, None)


def body(ids):
    return {"documents": [{"document_id": ids["wording"], "role": "policy_wording"},
                          {"document_id": ids["schedule"], "role": "policy_schedule"}]}


class TestPoliciesApi:
    def test_create_build_get(self, client, user_headers, policy_docs):
        r = client.post(f"{API}/policies", headers=user_headers, json=body(policy_docs))
        assert r.status_code == 201 and r.json()["status"] == "draft"
        pid = r.json()["id"]
        r = client.post(f"{API}/policies/{pid}/build", headers=user_headers)
        assert r.status_code == 200, r.text
        card = r.json()
        assert card["status"] == "ready"
        assert card["title"] == "Health Guard - Silver Plan"           # named after the plan
        assert card["result"]["overview"]["sum_insured_amount"] == 500000
        assert {d["role"] for d in card["documents"]} == {"policy_wording", "policy_schedule"}
        assert any(p["id"] == pid for p in client.get(f"{API}/policies", headers=user_headers).json())

    def test_background_build(self, client, user_headers, policy_docs):
        pid = client.post(f"{API}/policies", headers=user_headers, json=body(policy_docs)).json()["id"]
        r = client.post(f"{API}/policies/{pid}/build?background=true", headers=user_headers)
        assert r.status_code == 202 and r.json()["status"] == "building"
        # TestClient runs background tasks before returning; the card is built by now.
        assert client.get(f"{API}/policies/{pid}", headers=user_headers).json()["status"] == "ready"

    def test_validation(self, client, user_headers):
        a, b = seed(), seed()
        bad = [
            {"documents": [{"document_id": a, "role": "policy_schedule"}]},                         # no wording
            {"documents": [{"document_id": a, "role": "policy_wording"},
                           {"document_id": b, "role": "policy_wording"}]},                          # two wordings
            {"documents": [{"document_id": a, "role": "decision_letter"}]},                         # wrong role
            {"documents": [{"document_id": a, "role": "policy_wording"},
                           {"document_id": a, "role": "policy_schedule"}]},                         # duplicate
        ]
        for payload in bad:
            assert client.post(f"{API}/policies", headers=user_headers, json=payload).status_code == 422

    def test_waits_for_processing(self, client, user_headers):
        doc = seed(status="processing")
        pid = client.post(f"{API}/policies", headers=user_headers,
                          json={"documents": [{"document_id": doc, "role": "policy_wording"}]}).json()["id"]
        assert client.post(f"{API}/policies/{pid}/build", headers=user_headers).status_code == 409

    def test_privacy(self, client, user_headers, policy_docs):
        theirs = seed(user="user-2")
        assert client.post(f"{API}/policies", headers=user_headers,
                           json={"documents": [{"document_id": theirs, "role": "policy_wording"}]}).status_code == 404
        pid = client.post(f"{API}/policies", headers=user_headers, json=body(policy_docs)).json()["id"]
        other = auth_header(user_id="user-2")
        assert client.get(f"{API}/policies/{pid}", headers=other).status_code == 404
        assert client.post(f"{API}/policies/{pid}/build", headers=other).status_code == 404
        assert client.delete(f"{API}/policies/{pid}", headers=other).status_code == 404
        assert client.delete(f"{API}/policies/{pid}", headers=user_headers).status_code == 204
        assert client.get(f"{API}/policies/{pid}", headers=user_headers).status_code == 404


class TestPlanRules:
    def test_optional_wording_just_after_the_quote_counts(self):
        from app.policy_card.builder import _OPTIONAL, _context
        chunk = ("e. Annual Aggregate Deductible limit of ₹ 50,000 / ₹ 100000 / ₹ 200000 / ₹ 300000, "
                 "as opted by You and mentioned in the Policy Schedule.")
        quote = "Annual Aggregate Deductible limit of ₹ 50,000 / ₹ 100000"
        assert not _OPTIONAL.search(quote)
        assert _OPTIONAL.search(_context(chunk, quote))

    def test_waiting_period_for_an_excluded_benefit_is_dropped(self):
        from app.policy_card.schemas import CardItem, Source
        src = lambda q: Source(document_id="w", role=DocumentRole.POLICY_WORDING, page=1, quote=q)
        maternity_wait = CardItem(id="W1", section="waiting_period", kind="maternity", title="Maternity: 72 months",
                                  months=72, source=src("Waiting period of 72 months"))
        ped = CardItem(id="W2", section="waiting_period", kind="pre_existing", title="PED", months=36, source=src("36 months"))
        excl = CardItem(id="X1", section="exclusion", kind="other", title="Maternity",
                        source=src("Maternity (Excl18) (Applicable for Silver Plan only): a. Medical Treatment Expenses"))
        b = PolicyCardBuilder(None, InMemoryEvidenceSource({}))
        notes: list[str] = []
        b.plan_key = "silver plan"
        assert b._drop_excluded_benefits([maternity_wait, ped], [excl], notes) == [ped]
        assert "Maternity is excluded" in notes[0]
        b.plan_key = "gold plan"   # another plan: keep it
        assert len(b._drop_excluded_benefits([maternity_wait, ped], [excl], [])) == 2
