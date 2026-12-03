"""Groq provider: free-plan limits (output cap, reasoning effort, rate-limit waits)."""

import sys
import types

import pytest

from app.services import llm_service
from app.services.llm_service import LLMConfig, LLMError, LLMService, _classify_api_error, _retry_after_seconds


class _Completions:
    def __init__(self, script):
        self.script = list(script)
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        step = self.script.pop(0)
        if isinstance(step, Exception):
            raise step
        return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=step))])


@pytest.fixture
def fake_groq(monkeypatch):
    holder = {}

    class Groq:
        def __init__(self, api_key=None):
            self.chat = types.SimpleNamespace(completions=holder["completions"])

    mod = types.ModuleType("groq")
    mod.Groq = Groq
    monkeypatch.setitem(sys.modules, "groq", mod)
    monkeypatch.setattr(llm_service.time, "sleep", lambda s: holder.setdefault("slept", []).append(s))

    def install(*script):
        holder["completions"] = _Completions(script)
        return holder

    return install


def _svc(models=("openai/gpt-oss-120b",), **kw):
    return LLMService(LLMConfig(provider="groq", api_keys={"groq": "gsk_test"}, model_lists={"groq": list(models)}, **kw))


def test_output_cap_and_reasoning_effort(fake_groq):
    h = fake_groq('{"ok": 1}')
    assert _svc(groq_max_output_tokens=2048).complete_json("give json") == {"ok": 1}
    call = h["completions"].calls[0]
    assert call["max_tokens"] == 2048          # complete_json asks for 8192; free plan TPM is 8K
    assert call["extra_body"] == {"reasoning_effort": "low"}
    assert call["response_format"] == {"type": "json_object"}


def test_no_reasoning_effort_for_other_models(fake_groq):
    h = fake_groq("hi")
    _svc(models=("some/other-model",)).complete("hello")
    assert "extra_body" not in h["completions"].calls[0]


def test_waits_out_a_rate_limit_then_succeeds(fake_groq):
    h = fake_groq(Exception("Error code: 429 - Rate limit reached ... Please try again in 7.66s."), '{"ok": 2}')
    assert _svc(rate_limit_max_wait=60).complete_json("x") == {"ok": 2}
    assert h["slept"] == [8]


def test_fails_over_when_wait_is_not_allowed(fake_groq):
    fake_groq(Exception("429 Rate limit reached. Please try again in 30s."))
    with pytest.raises(LLMError, match="Rate limit"):
        _svc(rate_limit_max_wait=0).complete("x")


def test_empty_answer_is_an_error(fake_groq):
    fake_groq("")
    with pytest.raises(LLMError, match="empty answer"):
        _svc().complete("x")


@pytest.mark.parametrize("raw, secs", [
    ("Please try again in 7.66s.", 8),
    ("Please try again in 450ms.", 1),
    ("Please try again in 1m30.5s.", 91),
    ("retry_delay { seconds: 12 }", 13),
    ("no hint", 0),
])
def test_retry_after_parsing(raw, secs):
    assert _retry_after_seconds(raw) == secs


def test_request_too_large_is_not_treated_as_a_wait():
    err = _classify_api_error("groq", Exception("Error code: 413 - Request too large for model openai/gpt-oss-120b ... tokens per minute (TPM): Limit 8000, Requested 9300"))
    assert err.retry_after == 0
    assert "too large" in str(err).lower()


def test_eval_script_lets_groq_wait_out_limits():
    import argparse

    from scripts.eval_claim_check import build_llm

    llm = build_llm(argparse.Namespace(provider="groq", model="openai/gpt-oss-120b", num_ctx=None))
    assert llm.cfg.models["groq"] == "openai/gpt-oss-120b"
    assert llm.cfg.models_for("groq") == ["openai/gpt-oss-120b"]
    assert llm.cfg.rate_limit_max_wait >= 120


def test_gemini_waits_out_a_rate_limit(monkeypatch):
    slept = []
    monkeypatch.setattr(llm_service.time, "sleep", lambda s: slept.append(s))
    script = [Exception("429 Resource has been exhausted. retry_delay { seconds: 20 }"), "ok"]

    class Model:
        def __init__(self, **kw):
            pass

        def generate_content(self, prompt, generation_config=None):
            step = script.pop(0)
            if isinstance(step, Exception):
                raise step
            return types.SimpleNamespace(text=step, candidates=[])

    genai = types.ModuleType("google.generativeai")
    genai.configure = lambda **k: None
    genai.GenerativeModel = Model
    google = types.ModuleType("google")
    google.generativeai = genai
    monkeypatch.setitem(sys.modules, "google", google)
    monkeypatch.setitem(sys.modules, "google.generativeai", genai)

    svc = LLMService(LLMConfig(provider="gemini", api_keys={"gemini": "k"}, models={"gemini": "gemini-3.5-flash-lite"}, rate_limit_max_wait=60))
    assert svc.complete("hi") == "ok"
    assert slept == [21]


def test_eval_lists_gemini_models(monkeypatch):
    import argparse

    from scripts import eval_claim_check as ev

    genai = types.ModuleType("google.generativeai")
    genai.configure = lambda **k: None
    genai.list_models = lambda: [
        types.SimpleNamespace(name="models/gemini-3.5-flash-lite", supported_generation_methods=["generateContent"]),
        types.SimpleNamespace(name="models/text-embedding-005", supported_generation_methods=["embedContent"]),
    ]
    google = types.ModuleType("google")
    google.generativeai = genai
    monkeypatch.setitem(sys.modules, "google", google)
    monkeypatch.setitem(sys.modules, "google.generativeai", genai)

    llm = ev.build_llm(argparse.Namespace(provider="gemini", model="gemini-3.5-flash-lite", num_ctx=None))
    assert ev.list_models(llm) == ["gemini-3.5-flash-lite"]
