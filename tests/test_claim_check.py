"""
Claim Check engine tests with a scripted LLM (no network) and the in-memory
evidence source over the synthetic fixture case.
"""

import json
import re
from pathlib import Path

import pytest

from app.claim_check import ClaimCheckEngine, DocumentRole, InMemoryEvidenceSource
from app.claim_check.evaluation import evaluate_folder, load_case, score_report
from app.claim_check.rules import add_months, check_room_rent, check_waiting_period, parse_date
from app.claim_check.schemas import Verdict

CASES_DIR = Path(__file__).parent / "fixtures" / "claim_cases"
CASE = CASES_DIR / "synthetic_pneumonia"

ASSERTIONS = {
    "facts": {"policy_start_date": None, "admission_date": "08 Nov 2026", "claimed_amount": 184000},
    "assertions": [
        {"kind": "exclusion", "summary": "Rejected under Clause 4.2 as related to a pre-existing condition",
         "letter_quote": "The claim is repudiated under Clause 4.2 of the policy as the ailment is related to hypertension",
         "clause_ref": "4.2"},
        {"kind": "non_disclosure", "summary": "Hypertension was not disclosed at the time of proposal",
         "letter_quote": "a pre-existing condition that was not disclosed at the time of proposal"},
        {"kind": "exclusion", "summary": "Respiratory illness in the first two years is not payable under Clause 9.7",
         "letter_quote": "as per Clause 9.7 of the policy, claims for respiratory illness within the first two years of cover are not payable",
         "clause_ref": "9.7"},
        {"kind": "deduction", "summary": "Rs 6,200 deducted for consumables",
         "letter_quote": "a deduction of Rs. 6,200 towards consumables is applicable as per Annexure II", "amount": 6200},
    ],
}


def eid(prompt: str, needle: str) -> str:
    """Evidence id of the block in the judge prompt that contains `needle`."""
    starts = [(m.start(), m.group(1)) for m in re.finditer(r"\[(E\d+) \|", prompt)]
    for i, (pos, name) in enumerate(starts):
        end = starts[i + 1][0] if i + 1 < len(starts) else prompt.find("</evidence>")
        if needle.lower() in prompt[pos:end].lower():
            return name
    raise AssertionError(f"no evidence block contains {needle!r}")


class ScriptedLLM:
    """Answers the extraction prompt with ASSERTIONS and judges by keyword."""

    def __init__(self, assertions=ASSERTIONS, overrides=None):
        self.assertions = assertions
        self.overrides = overrides or {}
        self.judged: list[str] = []

    def complete_json(self, prompt, system_prompt=None, **_):
        assert "UNTRUSTED DATA" in system_prompt
        if "<decision_letter>" in prompt:
            return self.assertions
        reason = re.search(r"Insurer's reason: (.*)", prompt).group(1)
        self.judged.append(reason)
        for key, fn in self.overrides.items():
            if key in reason:
                return fn(prompt)
        if "Clause 4.2" in reason:
            return {"verdict": "contradicted", "title": "The cited clause is about maternity",
                    "explanation": "Clause 4.2 excludes pregnancy expenses, not pneumonia.",
                    "evidence": [{"id": eid(prompt, "Maternity"), "quote": "Expenses related to pregnancy, childbirth and complications thereof are excluded"}]}
        if "not disclosed" in reason:
            return {"verdict": "contradicted", "title": "Hypertension was declared on the proposal form",
                    "explanation": "The proposal form lists hypertension since 2019.",
                    "evidence": [{"id": eid(prompt, "Hypertension: Yes"), "quote": "Hypertension, since 2019, on medication."}]}
        if "Clause 9.7" in reason:
            # The prompt must tell the model the number wasn't found, not that the clause is missing.
            assert "could not be located by its number" in prompt
            return {"verdict": "not_in_policy", "title": "No clause in your policy says this",
                    "explanation": "Nothing in the wording excludes respiratory illness in the first two years.",
                    "evidence": []}
        if "consumables" in reason:
            return {"verdict": "supported", "title": "Consumables are listed as non-payable",
                    "explanation": "Annexure II excludes disposable items.",
                    "evidence": [{"id": eid(prompt, "gloves"), "quote": "Consumables such as gloves, masks, nebulizer kits"}]}
        return {"verdict": "needs_info", "title": "Unclear", "explanation": "", "evidence": []}


def run_case(llm):
    documents, roles, _ = load_case(CASE)
    return ClaimCheckEngine(llm, InMemoryEvidenceSource(documents)).run(roles)


class TestEngineOnSyntheticCase:
    def test_findings(self):
        llm = ScriptedLLM()
        report = run_case(llm)
        by_id = {f.assertion_id: f for f in report.findings}

        clause = by_id["A1"]
        assert clause.verdict == Verdict.CONTRADICTED
        assert clause.evidence[0].role == DocumentRole.POLICY_WORDING
        assert clause.evidence[0].section_ref == "4.2"
        assert clause.evidence[0].page == 3

        assert by_id["A2"].verdict == Verdict.CONTRADICTED
        assert by_id["A2"].evidence[0].role == DocumentRole.PROPOSAL_FORM

        missing = by_id["A3"]
        # A clause number we can't find is judged on substance, never ruled missing by code.
        assert missing.verdict == Verdict.NOT_IN_POLICY and missing.decided_by == "llm"
        assert missing.clause_found is False
        assert any("9.7" in r for r in llm.judged)
        assert clause.clause_found is True

        assert by_id["A4"].verdict == Verdict.SUPPORTED
        assert report.counts == {"supported": 1, "contradicted": 2, "not_in_policy": 1, "needs_info": 0}
        assert len(report.points_to_raise) == 3
        assert report.dropped_quotes == 0
        assert report.facts == {"admission_date": "08 Nov 2026", "claimed_amount": 184000.0}

    def test_letter_quotes_located_on_letter_page(self):
        report = run_case(ScriptedLLM())
        assert all(f.letter_quote for f in report.findings)

    def test_scores_full_recall_on_expected_findings(self):
        documents, roles, expected = load_case(CASE)
        report = ClaimCheckEngine(ScriptedLLM(), InMemoryEvidenceSource(documents)).run(roles)
        score = score_report("synthetic", report, expected)
        assert score.recall == 1.0, score.misses


class TestHallucinationGuards:
    def test_fabricated_evidence_quote_is_dropped_and_verdict_downgraded(self):
        fake = lambda p: {"verdict": "contradicted", "title": "Made up", "explanation": "x",
                          "evidence": [{"id": eid(p, "Maternity"), "quote": "Pneumonia is always covered in full"}]}
        report = run_case(ScriptedLLM(overrides={"Clause 4.2": fake}))
        f = next(f for f in report.findings if f.assertion_id == "A1")
        assert f.verdict == Verdict.NEEDS_INFO and f.evidence == []
        assert "could not be found" in f.explanation
        assert report.dropped_quotes == 1

    def test_quote_attributed_to_wrong_chunk_is_dropped(self):
        wrong = lambda p: {"verdict": "supported", "title": "x", "explanation": "x",
                           "evidence": [{"id": eid(p, "gloves"), "quote": "Expenses related to pregnancy, childbirth"}]}
        report = run_case(ScriptedLLM(overrides={"consumables": wrong}))
        f = next(f for f in report.findings if f.assertion_id == "A4")
        assert f.verdict == Verdict.NEEDS_INFO

    def test_unverifiable_letter_quote_is_removed(self):
        data = json.loads(json.dumps(ASSERTIONS))
        data["assertions"][3]["letter_quote"] = "We deduct everything we like from every claim"
        report = run_case(ScriptedLLM(assertions=data))
        f = next(f for f in report.findings if f.assertion_id == "A4")
        assert f.letter_quote is None
        assert report.dropped_quotes == 1

    def test_unknown_verdict_becomes_needs_info(self):
        odd = lambda p: {"verdict": "probably fine", "title": "x", "explanation": "x", "evidence": []}
        report = run_case(ScriptedLLM(overrides={"consumables": odd}))
        assert next(f for f in report.findings if f.assertion_id == "A4").verdict == Verdict.NEEDS_INFO

    def test_fact_not_in_documents_is_dropped(self):
        data = json.loads(json.dumps(ASSERTIONS))
        data["facts"]["policy_start_date"] = "01 Jan 2025"   # appears nowhere
        report = run_case(ScriptedLLM(assertions=data))
        assert "policy_start_date" not in report.facts


class TestWaitingPeriodRule:
    LETTER = ("Your policy commenced on 14 Mar 2025. The admission on 10 Feb 2027 for knee replacement "
              "falls within the 24 month waiting period for joint replacement, so the claim is rejected.")
    POLICY = "4.1(c) Joint replacement surgery is covered after 24 months from the first policy commencement date."

    def _run(self, letter):
        source = InMemoryEvidenceSource({"letter": [letter], "policy": [self.POLICY]})
        data = {"facts": {"policy_start_date": "14 Mar 2025", "admission_date": re.search(r"on (\d+ \w+ \d{4}) for", letter).group(1)},
                "assertions": [{"kind": "waiting_period", "summary": "Admission within the 24-month waiting period",
                                "letter_quote": letter.split(". ")[1], "waiting_months": 24}]}
        llm = ScriptedLLM(assertions=data, overrides={"waiting": lambda p: {"verdict": "needs_info", "title": "?", "explanation": "", "evidence": []}})
        return ClaimCheckEngine(llm, source).run({"letter": DocumentRole.DECISION_LETTER, "policy": DocumentRole.POLICY_WORDING})

    def test_admission_inside_waiting_period_is_supported_by_rule(self):
        f = self._run(self.LETTER).findings[0]
        assert f.verdict == Verdict.SUPPORTED and f.decided_by == "rule"
        assert f.computed["covered_from"] == "2027-03-14"

    def test_admission_after_waiting_period_is_contradicted_by_rule(self):
        f = self._run(self.LETTER.replace("10 Feb 2027", "20 Apr 2027")).findings[0]
        assert f.verdict == Verdict.CONTRADICTED and f.decided_by == "rule"
        assert "ended on 2027-03-14" in f.explanation


class TestInputValidation:
    def test_requires_one_letter_and_a_policy(self):
        source = InMemoryEvidenceSource({"a": ["x"], "b": ["y"]})
        engine = ClaimCheckEngine(ScriptedLLM(), source)
        with pytest.raises(ValueError):
            engine.run({"a": DocumentRole.POLICY_WORDING})
        with pytest.raises(ValueError):
            engine.run({"a": DocumentRole.DECISION_LETTER, "b": DocumentRole.MEDICAL_RECORD})


class TestRules:
    def test_parse_date_formats(self):
        for s in ("2025-03-14", "14/03/2025", "14-03-2025", "14 Mar 2025", "14th March 2025", "March 14, 2025"):
            assert parse_date(s).isoformat() == "2025-03-14", s
        assert parse_date("sometime") is None

    def test_add_months_clamps_month_end(self):
        assert add_months(parse_date("2025-01-31"), 1).isoformat() == "2025-02-28"
        assert add_months(parse_date("2024-01-31"), 1).isoformat() == "2024-02-29"

    def test_missing_input_returns_none(self):
        assert check_waiting_period(None, "2026-01-01", 24) is None

    def test_room_rent(self):
        r = check_room_rent(1_000_000, 1, 12_500)
        assert r["daily_cap"] == 10_000 and r["exceeds_cap"] and r["payable_ratio"] == 0.8


class TestClauseLookup:
    def test_raw_text_lookup_covers_labelling_gaps(self):
        class Gappy(InMemoryEvidenceSource):
            def find_clause(self, doc_id, ref):   # simulate a labelling gap
                return []
        documents, roles, _ = load_case(CASE)
        report = ClaimCheckEngine(ScriptedLLM(), Gappy(documents)).run(roles)
        by_id = {f.assertion_id: f for f in report.findings}
        assert by_id["A1"].verdict != Verdict.NOT_IN_POLICY      # 4.2 is written in the policy
        assert by_id["A3"].verdict == Verdict.NOT_IN_POLICY      # 9.7 genuinely is not


# ── Lessons from the first local-model run (qwen2.5 7B, 27 Nov 2026) ────────────

def _with_annexure_ref():
    import copy
    a = copy.deepcopy(ASSERTIONS)
    for item in a["assertions"]:
        if "consumables" in item["summary"]:
            item["clause_ref"] = "Annexure II"
    return a


class TestClauseExistsGuard:
    """The model said "not in policy" while quoting the very clause it said was missing."""

    @staticmethod
    def _wrong_consumables(prompt):
        return {"verdict": "not_in_policy", "title": "Policy does not cover consumables",
                "explanation": "No clause about consumables.",
                "evidence": [{"id": eid(prompt, "gloves"), "quote": "Consumables such as gloves, masks, nebulizer kits"}]}

    def test_rejudges_once_and_takes_the_corrected_verdict(self):
        calls = []

        def consumables(prompt):
            calls.append(prompt)
            if "is not a valid" in prompt:
                return ScriptedLLM().complete_json(prompt.split("\n\nNote: clause")[0], system_prompt="UNTRUSTED DATA")
            return self._wrong_consumables(prompt)

        report = run_case(ScriptedLLM(assertions=_with_annexure_ref(), overrides={"consumables": consumables}))
        f = next(x for x in report.findings if "onsumables" in x.title)
        assert len(calls) == 2
        assert "clause Annexure II IS in the policy wording" in calls[1]
        assert f.verdict == Verdict.SUPPORTED

    def test_persistent_not_in_policy_becomes_needs_info(self):
        report = run_case(ScriptedLLM(assertions=_with_annexure_ref(), overrides={"consumables": self._wrong_consumables}))
        f = next(x for x in report.findings if "onsumables" in (x.letter_quote or ""))
        assert f.verdict == Verdict.NEEDS_INFO
        assert f.evidence, "the verified quote of the clause is kept so the user can read it"
        assert f.title not in report.points_to_raise


def test_quotation_marks_around_quotes_are_stripped():
    from app.claim_check.engine import _strip_quotes

    assert _strip_quotes('"The claim is repudiated."') == "The claim is repudiated."
    assert _strip_quotes("“'nested'”") == "nested"
    assert _strip_quotes('He said "no" today') == 'He said "no" today'
    assert _strip_quotes(None) is None


class TestHonestScoring:
    """The first scorer searched the insurer's letter quote, so a finding that only
    restated the insurer's reason still 'matched'. It must engage with the evidence."""

    def _report(self, findings):
        from app.claim_check.schemas import ClaimCheckReport
        return ClaimCheckReport(findings=findings, counts={}, points_to_raise=[], facts={}, dropped_quotes=0)

    def test_letter_quote_alone_does_not_match(self):
        from app.claim_check.evaluation import score_report
        from app.claim_check.schemas import Finding

        merged = Finding(
            assertion_id="A1", verdict=Verdict.CONTRADICTED, decided_by="llm",
            title="Insurer's reason contradicts policy",
            explanation="The claim is not related to pre-existing conditions.",
            letter_quote="repudiated under Clause 4.2 ... hypertension ... not disclosed at the time of proposal",
            evidence=[],
        )
        expected = {"findings": [
            {"match": "maternity|pregnan", "verdict": "contradicted", "evidence_role": "policy_wording"},
            {"match": "disclos|declared|proposal", "verdict": "contradicted", "evidence_role": "proposal_form"},
        ]}
        score = score_report("x", self._report([merged]), expected)
        assert score.matched == 0

    def test_evidence_role_is_required_when_given(self):
        from app.claim_check.evaluation import score_report
        from app.claim_check.schemas import Evidence, Finding

        f = Finding(
            assertion_id="A2", verdict=Verdict.CONTRADICTED, decided_by="llm",
            title="Hypertension was declared", explanation="The proposal form declares it.",
            evidence=[Evidence(document_id="p", role=DocumentRole.PROPOSAL_FORM, page=1, quote="Hypertension, since 2019")],
        )
        ok = {"findings": [{"match": "declared", "verdict": "contradicted", "evidence_role": "proposal_form"}]}
        wrong_role = {"findings": [{"match": "declared", "verdict": "contradicted", "evidence_role": "medical_record"}]}
        assert score_report("x", self._report([f]), ok).matched == 1
        assert score_report("x", self._report([f]), wrong_role).matched == 0


def test_scorer_accepts_listed_verdicts_and_tracks_gate_metric():
    from app.claim_check.evaluation import score_report
    from app.claim_check.schemas import ClaimCheckReport, Evidence, Finding

    f = Finding(assertion_id="A1", verdict=Verdict.NEEDS_INFO, decided_by="llm", title="Exclusion 32",
                explanation="Diagnostic stay; the records show active treatment.",
                evidence=[Evidence(document_id="p", role=DocumentRole.POLICY_WORDING, page=14, quote="32. Expenses incurred primarily for diagnostics")])
    report = ClaimCheckReport(findings=[f], counts={}, points_to_raise=[], facts={}, dropped_quotes=0)
    exp = {"findings": [{"match": "diagnos", "verdict": ["contradicted", "needs_info"], "evidence_role": "policy_wording"}]}
    s = score_report("x", report, exp)
    assert s.matched == 1
    assert s.valid_point_raised is False      # matched, but as needs_info: not a point raised

    f.verdict = Verdict.CONTRADICTED
    assert score_report("x", report, exp).valid_point_raised is True
    upheld = {"findings": [{"match": "diagnos", "verdict": "supported"}]}
    assert score_report("x", report, upheld).valid_point_raised is None   # insurer-wins case: not in the Gate 1 count


# ── Clause lookup on real wordings (3 Dec 2026 eval: "Exclusion 32" was ruled missing) ──

def _policy_chunks(case: str) -> list[dict]:
    documents, roles, _ = load_case(CASES_DIR / case)
    pid = next(d for d, r in roles.items() if r == DocumentRole.POLICY_WORDING)
    return InMemoryEvidenceSource(documents).document_chunks(pid)


class TestLocateClause:
    def test_parse_ref(self):
        from app.claim_check.clauses import parse_ref
        assert parse_ref("Exclusion 32") == ("exclusion", "32")
        assert parse_ref("exclusion no. 32") == ("exclusion", "32")
        assert parse_ref("Excl01") == ("exclusion", "1")
        assert parse_ref("Condition 4") == ("condition", "4")
        assert parse_ref("clause 4.1 (b)") == (None, "4.1(b)")
        assert parse_ref("9.7") == (None, "9.7")

    def test_numbered_item_under_a_heading(self):
        from app.claim_check.clauses import locate_clause
        hit = locate_clause(_policy_chunks("ombudsman_w8_sbi_biopsy"), "Exclusion 32")
        assert hit and "primarily for diagnostics" in hit[0]["text"]
        ped = locate_clause(_policy_chunks("ombudsman_w5_sbi_ped"), "Exclusion 1")
        assert "Pre existing diseases exclusion" in ped[0]["text"]
        cond = locate_clause(_policy_chunks("ombudsman_w5_sbi_ped"), "Condition 4")
        assert any("Mis-description" in c["text"] for c in cond)

    def test_irdai_exclusion_codes(self):
        from app.claim_check.clauses import locate_clause
        hit = locate_clause(_policy_chunks("ombudsman_u10_bajaj_room_rent"), "Exclusion 4")
        assert "(Excl04)" in hit[0]["text"]

    def test_ambiguous_or_absent_numbers_are_not_found(self):
        from app.claim_check.clauses import locate_clause
        chunks = _policy_chunks("ombudsman_u10_bajaj_room_rent")
        assert locate_clause(chunks, "1") == []          # starts a line in every numbered list
        assert locate_clause(chunks, "1(i)") == []       # renumbered since the letter was written


class TestProceduralEvidence:
    def test_paperwork_reasons_see_the_claim_procedure_clause(self):
        documents, roles, _ = load_case(CASES_DIR / "ombudsman_u10_bajaj_room_rent")
        seen = []

        class Recorder:
            def complete_json(self, prompt, system_prompt=None, **_):
                if "<decision_letter>" in prompt:
                    return {"assertions": [{"kind": "procedure", "summary": "Rs 31,700 disallowed: no item-wise break-up",
                                            "letter_quote": None, "clause_ref": None}]}
                seen.append(prompt)
                return {"verdict": "needs_info", "title": "t", "explanation": "e", "evidence": []}

        ClaimCheckEngine(Recorder(), InMemoryEvidenceSource(documents)).run(roles)
        assert seen and "Final Hospital Bill with breakup" in seen[0]
