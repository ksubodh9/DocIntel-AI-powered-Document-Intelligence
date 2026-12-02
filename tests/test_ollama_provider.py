"""Ollama provider: host, context window, JSON mode and timeout reach the client."""

import sys
import types

import pytest

from app.services.llm_service import LLMConfig, LLMService


class _FakeClient:
    instances: list["_FakeClient"] = []

    def __init__(self, host=None, timeout=None, **_):
        self.host = host
        self.timeout = timeout
        self.calls: list[dict] = []
        _FakeClient.instances.append(self)

    def chat(self, **kwargs):
        self.calls.append(kwargs)
        content = '{"ok": true}' if kwargs.get("format") == "json" else "plain answer"
        return types.SimpleNamespace(message=types.SimpleNamespace(content=content))


@pytest.fixture
def fake_ollama(monkeypatch):
    _FakeClient.instances.clear()
    mod = types.ModuleType("ollama")
    mod.Client = _FakeClient
    monkeypatch.setitem(sys.modules, "ollama", mod)
    return _FakeClient


def _svc(**kw) -> LLMService:
    cfg = LLMConfig(provider="ollama", models={"ollama": "qwen2.5:7b"}, **kw)
    return LLMService(cfg)


def test_json_mode_sets_format_and_context(fake_ollama):
    out = _svc(ollama_num_ctx=12000).complete_json("Return JSON", system_prompt="sys")
    assert out == {"ok": True}
    call = fake_ollama.instances[-1].calls[-1]
    assert call["model"] == "qwen2.5:7b"
    assert call["format"] == "json"
    assert call["options"]["num_ctx"] == 12000
    assert call["options"]["temperature"] == 0.0
    assert call["messages"][0] == {"role": "system", "content": "sys"}


def test_plain_completion_has_no_format(fake_ollama):
    assert _svc().complete("hello") == "plain answer"
    assert "format" not in fake_ollama.instances[-1].calls[-1]


@pytest.mark.parametrize(
    "host, port, expected",
    [
        ("localhost", 11434, "http://localhost:11434"),
        ("192.168.1.5", 11500, "http://192.168.1.5:11500"),
        ("http://gpu-box", 11434, "http://gpu-box:11434"),
        ("http://gpu-box:9000/", 11434, "http://gpu-box:9000"),
    ],
)
def test_host_and_timeout_are_used(fake_ollama, host, port, expected):
    _svc(ollama_host=host, ollama_port=port, ollama_timeout=42).complete("hi")
    client = fake_ollama.instances[-1]
    assert client.host == expected
    assert client.timeout == 42


def test_warns_when_prompt_exceeds_context(fake_ollama, caplog):
    with caplog.at_level("WARNING"):
        _svc(ollama_num_ctx=1000).complete("x" * 10_000, max_tokens=100)
    assert "may exceed num_ctx" in caplog.text


def test_eval_script_overrides_provider_and_model():
    import argparse

    from scripts.eval_claim_check import build_llm

    llm = build_llm(argparse.Namespace(provider="ollama", model="llama3.1:8b", num_ctx=20000))
    assert llm.provider == "ollama"
    assert llm.cfg.fallback_chain == []
    assert llm.cfg.models["ollama"] == "llama3.1:8b"
    assert llm.cfg.ollama_num_ctx == 20000


def test_eval_preflight_reports_unreachable_and_missing_model(monkeypatch):
    import argparse

    import httpx

    from scripts.eval_claim_check import build_llm, check_ollama

    llm = build_llm(argparse.Namespace(provider="ollama", model="qwen2.5:7b", num_ctx=None))

    def down(*a, **k):
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(httpx, "get", down)
    assert "Can't reach Ollama" in check_ollama(llm)

    class R:
        def json(self):
            return {"models": [{"name": "llama3.2:latest"}]}

    monkeypatch.setattr(httpx, "get", lambda *a, **k: R())
    msg = check_ollama(llm)
    assert "ollama pull qwen2.5:7b" in msg and "llama3.2:latest" in msg

    llm.cfg.models["ollama"] = "llama3.2"
    assert check_ollama(llm) is None
