"""
LLM service - adapter layer over multiple providers.

Credentials & configuration
---------------------------
The service is driven by an ``LLMConfig`` value object (provider, keys, models,
fallback chain) rather than reading the global settings singleton directly. This
is what makes Bring-Your-Own-Key possible: a request can supply its own
``LLMConfig`` while the default still comes from the server's .env.

  * ``LLMConfig.from_settings(settings)`` — server defaults (current behaviour).
  * ``LLMConfig.for_byok(provider, api_key, model)`` — a single user-supplied
    provider/key, with no cross-provider fallback.

Fallback chain (server mode):
  Set LLM_FALLBACK_CHAIN=groq,ollama to automatically retry with the next
  provider when the primary fails due to rate limits, auth errors, or timeouts.
  For Gemini set GEMINI_MODELS=...; for Groq set GROQ_MODELS=... to try several
  models in order within the same provider.
"""

import json
import re
import time
import logging
from dataclasses import dataclass, field
from typing import Optional

from app.config.settings import get_settings

settings = get_settings()
logger = logging.getLogger(__name__)


# Providers the service knows how to call. Any user-supplied provider name is
# validated against this set before it can select a code path.
ALLOWED_PROVIDERS = frozenset(
    {"gemini", "ollama", "groq", "huggingface", "openai", "anthropic"}
)


# Shown to end users when anything goes wrong. Deliberately generic — it must
# never reveal provider names, model names, API keys, or .env configuration.
GENERIC_USER_MESSAGE = "Something went wrong while processing the document. Please try again."
BUSY_USER_MESSAGE = "The service is busy right now. Please try again in a moment."


# Patterns for common provider key formats. Used to redact secrets from any text
# that might reach the logs (e.g. raw SDK exception strings).
_SECRET_RE = re.compile(
    r"(sk-[A-Za-z0-9_\-]{6,}"      # OpenAI / Anthropic
    r"|AIza[A-Za-z0-9_\-]{6,}"     # Google / Gemini
    r"|gsk_[A-Za-z0-9_\-]{6,}"     # Groq
    r"|hf_[A-Za-z0-9_\-]{6,})"     # HuggingFace
)


def _scrub(text) -> str:
    """Redact anything that looks like an API key before it is logged."""
    return _SECRET_RE.sub("***REDACTED***", str(text))


class LLMError(Exception):
    """
    LLM error carrying two messages:

      * ``message``      — detailed, technical text for server logs only.
      * ``user_message`` — safe, generic text returned to the client. It never
                           leaks internal details (provider, model, .env, keys).

    ``retry_after`` is an optional hint (seconds) for rate-limit responses.
    """
    def __init__(self, message: str, retry_after: int = 0, user_message: Optional[str] = None):
        super().__init__(message)
        self.retry_after = retry_after
        self.user_message = user_message or GENERIC_USER_MESSAGE


# -------------------------------------------------------------------------
# Configuration value object
# -------------------------------------------------------------------------

@dataclass
class LLMConfig:
    """
    Everything the service needs to make a call, independent of global settings.

    `api_keys`, `models`, and `model_lists` are keyed by provider name so the
    server-mode fallback chain can span providers; BYOK mode populates only the
    single provider the user supplied.
    """
    provider: str
    fallback_chain: list[str] = field(default_factory=list)
    api_keys: dict[str, str] = field(default_factory=dict)
    models: dict[str, str] = field(default_factory=dict)
    model_lists: dict[str, list[str]] = field(default_factory=dict)
    ollama_host: str = "localhost"
    ollama_port: int = 11434
    ollama_num_ctx: int = 16384
    ollama_timeout: float = 600.0
    groq_max_output_tokens: int = 3072
    groq_reasoning_effort: str = "low"
    rate_limit_max_wait: float = 0.0

    def key_for(self, provider: str) -> str:
        return self.api_keys.get(provider, "")

    def models_for(self, provider: str) -> list[str]:
        """Ordered model list to try for a provider (model_lists wins, else the single model)."""
        lst = self.model_lists.get(provider)
        if lst:
            return lst
        m = self.models.get(provider)
        return [m] if m else []

    # ---- constructors -------------------------------------------------------

    @classmethod
    def from_settings(cls, s) -> "LLMConfig":
        """Build the default config from the server's environment settings."""
        fallback = [p.strip().lower() for p in s.llm_fallback_chain.split(",") if p.strip()]
        model_lists = {}
        gem = [m.strip() for m in s.gemini_models.split(",") if m.strip()]
        grq = [m.strip() for m in s.groq_models.split(",") if m.strip()]
        if gem:
            model_lists["gemini"] = gem
        if grq:
            model_lists["groq"] = grq
        return cls(
            provider=s.llm_provider,
            fallback_chain=fallback,
            api_keys={
                "openai": s.openai_api_key,
                "gemini": s.gemini_api_key,
                "anthropic": s.anthropic_api_key,
                "groq": s.groq_api_key,
                "huggingface": s.huggingface_api_key,
            },
            models={
                "openai": s.openai_model,
                "gemini": s.gemini_model,
                "anthropic": s.anthropic_model,
                "groq": s.groq_model,
                "huggingface": s.huggingface_model,
                "ollama": s.ollama_model,
            },
            model_lists=model_lists,
            ollama_host=s.ollama_host,
            ollama_port=s.ollama_port,
            ollama_num_ctx=s.ollama_num_ctx,
            ollama_timeout=s.ollama_timeout_seconds,
            groq_max_output_tokens=s.groq_max_output_tokens,
            groq_reasoning_effort=s.groq_reasoning_effort,
            rate_limit_max_wait=s.llm_rate_limit_max_wait_seconds,
        )

    @classmethod
    def for_byok(cls, provider: str, api_key: str, model: Optional[str] = None) -> "LLMConfig":
        """
        Build a config from a single user-supplied provider + key (BYOK).
        No cross-provider fallback: the user gave us one key, so we only use it.
        Falls back to the server's default model for the provider when none given.
        """
        provider = (provider or "").strip().lower()
        if provider not in ALLOWED_PROVIDERS:
            raise LLMError(
                f"Unsupported provider '{provider}'.",
                user_message="That provider isn't supported.",
            )
        s = get_settings()
        default_model = model or {
            "openai": s.openai_model,
            "gemini": s.gemini_model,
            "anthropic": s.anthropic_model,
            "groq": s.groq_model,
            "huggingface": s.huggingface_model,
            "ollama": s.ollama_model,
        }.get(provider, "")
        return cls(
            provider=provider,
            fallback_chain=[],
            api_keys={provider: api_key},
            models={provider: default_model} if default_model else {},
            ollama_host=s.ollama_host,
            ollama_port=s.ollama_port,
            ollama_num_ctx=s.ollama_num_ctx,
            ollama_timeout=s.ollama_timeout_seconds,
            groq_max_output_tokens=s.groq_max_output_tokens,
            groq_reasoning_effort=s.groq_reasoning_effort,
        )


def _retry_after_seconds(raw: str) -> int:
    """Seconds to wait, from 'retry_delay 7', 'retry in 7s' or Groq's 'try again in 7.66s' / '450ms'."""
    m = re.search(r"retry[_ ](?:in|delay)[^\d]*(\d+\.?\d*)", raw, re.IGNORECASE)
    if m:
        return int(float(m.group(1))) + 1
    m = re.search(r"try again in\s+(?:(\d+)m)?(\d+(?:\.\d+)?)(ms|s)", raw, re.IGNORECASE)
    if m:
        secs = float(m.group(2)) / (1000 if m.group(3).lower() == "ms" else 1)
        return int((int(m.group(1) or 0) * 60) + secs) + 1
    return 0


def _classify_api_error(provider: str, exc: Exception) -> "LLMError":
    """Convert a raw SDK exception into a clean LLMError (with secrets redacted)."""
    raw = _scrub(exc)
    lower = raw.lower()

    if "413" in raw or "request too large" in lower:
        # Groq: prompt + max output tokens exceed the per-minute token limit.
        # Waiting won't help; the request itself must shrink.
        logger.debug(f"[LLM] Request too large for {provider}: {raw}")
        return LLMError(
            f"Request too large for {provider}'s per-minute token limit: {raw}",
            user_message=BUSY_USER_MESSAGE,
        )

    if any(k in raw for k in ("429", "RESOURCE_EXHAUSTED")) or \
       any(k in lower for k in ("quota", "rate limit", "rate_limit", "too many requests")):
        wait = _retry_after_seconds(raw)
        logger.debug(f"[LLM] Rate-limit from {provider}: {raw}")
        return LLMError(
            f"Rate limit reached ({provider}). retry_after={wait}s. {raw}",
            retry_after=wait,
            user_message=BUSY_USER_MESSAGE,
        )

    if any(k in raw for k in ("401", "403")) or \
       any(k in lower for k in ("api key", "api_key", "authentication", "unauthorized",
                                "permission denied", "invalid api key")):
        logger.debug(f"[LLM] Auth error from {provider}: {raw}")
        return LLMError(f"Auth error ({provider}). Check {provider.upper()}_API_KEY in .env. {raw}")

    if "404" in raw or ("not found" in lower and "model" in lower):
        logger.debug(f"[LLM] 404 from {provider}: {raw}")
        return LLMError(f"Model not found ({provider}). Check {provider.upper()}_MODEL in .env. {raw}")

    if any(k in raw for k in ("500", "502", "503", "504")) or \
       any(k in lower for k in ("service unavailable", "internal server error", "overloaded")):
        logger.debug(f"[LLM] Server error from {provider}: {raw}")
        return LLMError(
            f"Server error from {provider}: {raw}",
            user_message="The service is temporarily unavailable. Please try again shortly.",
        )

    if any(k in lower for k in ("timeout", "timed out", "read timeout", "connect timeout")):
        logger.debug(f"[LLM] Timeout from {provider}: {raw}")
        return LLMError(
            f"Timeout from {provider}: {raw}",
            user_message="The request took too long. Please try again.",
        )

    if any(k in lower for k in ("connection", "network", "unreachable", "failed to connect")):
        logger.debug(f"[LLM] Network error from {provider}: {raw}")
        return LLMError(
            f"Network error reaching {provider}: {raw}",
            user_message="The service is temporarily unavailable. Please try again shortly.",
        )

    logger.debug(f"[LLM] Unclassified error from {provider}: {raw}")
    return LLMError(f"Unclassified error from {provider}: {raw}")


def _is_fallback_worthy(err: LLMError) -> bool:
    """
    Return True if this error warrants trying the next provider/model.
    Rate limits, key errors, model-not-found, server errors all qualify.
    Invalid-request / content-filter errors do NOT (retrying won't help).
    """
    msg = str(err).lower()
    return any(k in msg for k in (
        "rate limit", "quota", "api key", "api_key", "authentication",
        "unauthorized", "model not found", "unavailable", "timed out",
        "cannot reach", "timeout", "overloaded", "bad gateway",
        "permission denied", "invalid api key", "server error", "network error",
    ))


class LLMService:
    def __init__(self, config: Optional[LLMConfig] = None):
        # Default to server settings; a caller (BYOK) may inject its own config.
        self.cfg = config or LLMConfig.from_settings(get_settings())
        self.provider = self.cfg.provider

    # -------------------------------------------------------------------------
    # Public interface
    # -------------------------------------------------------------------------

    def complete(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.1,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> str:
        chain = self._build_chain()
        last_error: Optional[LLMError] = None

        for provider in chain:
            try:
                result = self._call_provider(provider, prompt, system_prompt, temperature, max_tokens, json_mode)
                if provider != self.provider:
                    logger.warning(f"[LLM] Fell back to {provider} (primary={self.provider})")
                return result
            except LLMError as e:
                last_error = e
                if _is_fallback_worthy(e) and len(chain) > 1:
                    logger.warning(f"[LLM] {provider} failed: {e} — trying next in chain")
                    continue
                raise

        raise last_error or LLMError("All providers in fallback chain failed.")

    def complete_json(self, prompt: str, system_prompt: Optional[str] = None,
                      max_tokens: int = 8192) -> dict:
        # JSON payloads here are small, but gemini-2.5 "thinking" models spend
        # part of max_output_tokens on hidden reasoning. With the old 2048 cap
        # the reasoning could eat the whole budget and the visible JSON was cut
        # off mid-structure (finish_reason=MAX_TOKENS) → parse failure → 502.
        # A generous cap leaves room for both; small outputs never approach it.
        # json_mode=True asks providers that support it (groq/openai/gemini) to
        # return raw, valid JSON — no markdown fences, no trailing prose, no
        # half-formed objects — which is what previously broke the parser.
        raw = self.complete(prompt, system_prompt, temperature=0.0,
                            max_tokens=max_tokens, json_mode=True)
        return extract_json(raw)

    # -------------------------------------------------------------------------
    # Internal helpers
    # -------------------------------------------------------------------------

    def _build_chain(self) -> list[str]:
        """Return ordered list of provider names to try."""
        chain = [self.provider]
        for p in self.cfg.fallback_chain:
            if p and p not in chain:
                chain.append(p)
        return chain

    def _call_provider(
        self, provider: str, prompt: str, system_prompt: Optional[str],
        temperature: float, max_tokens: int, json_mode: bool = False,
    ) -> str:
        if provider not in ALLOWED_PROVIDERS:
            raise LLMError(f"Unknown provider '{provider}'. Check LLM_PROVIDER in .env.")

        logger.info(f"[LLM] Provider={provider}  temp={temperature}  max_tokens={max_tokens}  json_mode={json_mode}")
        if system_prompt:
            logger.info(f"[LLM] System ({len(system_prompt)} chars): {system_prompt[:200]}")
        logger.info(f"[LLM] Prompt ({len(prompt)} chars): {prompt[:400]}")

        t0 = time.perf_counter()
        try:
            if provider == "gemini":
                result = self._gemini_complete(prompt, system_prompt, temperature, max_tokens, json_mode)
            elif provider == "ollama":
                result = self._ollama_complete(prompt, system_prompt, temperature, max_tokens, json_mode)
            elif provider == "groq":
                result = self._groq_complete(prompt, system_prompt, temperature, max_tokens, json_mode)
            elif provider == "huggingface":
                result = self._huggingface_complete(prompt, system_prompt, temperature, max_tokens)
            elif provider == "openai":
                result = self._openai_complete(prompt, system_prompt, temperature, max_tokens, json_mode)
            elif provider == "anthropic":
                result = self._anthropic_complete(prompt, system_prompt, temperature, max_tokens)
            else:  # pragma: no cover - guarded above
                raise LLMError(f"Unknown provider '{provider}'.")
        except LLMError:
            raise
        except Exception as e:
            raise _classify_api_error(provider, e) from e

        elapsed = time.perf_counter() - t0
        logger.info(f"[LLM] {provider} responded in {elapsed:.1f}s ({len(result)} chars): {result[:200]}")
        return result

    # -------------------------------------------------------------------------
    # Provider implementations
    # -------------------------------------------------------------------------

    def _gemini_complete(self, prompt, system_prompt, temperature, max_tokens, json_mode=False) -> str:
        import google.generativeai as genai
        genai.configure(api_key=self.cfg.key_for("gemini"))

        gen_config = {"temperature": temperature, "max_output_tokens": max_tokens}
        # Native JSON output: Gemini returns raw application/json (no ``` fences),
        # so the response is always parseable.
        if json_mode:
            gen_config["response_mime_type"] = "application/json"

        models = self.cfg.models_for("gemini")
        last_err: Optional[LLMError] = None
        for model_name in models:
            waited = 0.0
            while True:
                try:
                    logger.info(f"[Gemini] Trying model: {model_name}")
                    model = genai.GenerativeModel(
                        model_name=model_name,
                        system_instruction=system_prompt if system_prompt else None,
                    )
                    response = model.generate_content(
                        prompt,
                        generation_config=gen_config,
                    )
                    # gemini-2.5 thinking models can exhaust max_output_tokens on
                    # hidden reasoning and return truncated text. Detect that and log
                    # it loudly instead of silently handing a half-formed answer (or a
                    # truncated JSON object) to the caller.
                    try:
                        fr = response.candidates[0].finish_reason
                        if getattr(fr, "name", str(fr)) == "MAX_TOKENS":
                            logger.warning(
                                f"[Gemini] {model_name} hit MAX_TOKENS — output was "
                                f"truncated (thinking budget consumed the cap). "
                                f"Increase max_output_tokens."
                            )
                    except (AttributeError, IndexError):
                        pass
                    return response.text.strip()
                except Exception as e:
                    err = _classify_api_error("gemini", e)
                    if err.retry_after > 0 or "rate limit" in str(err).lower():
                        delay = err.retry_after or 10
                        if waited + delay <= self.cfg.rate_limit_max_wait:
                            logger.warning(f"[Gemini] {model_name} rate-limited; waiting {delay}s")
                            time.sleep(delay)
                            waited += delay
                            continue
                        last_err = err
                        logger.warning(f"[Gemini] {model_name} rate-limited, trying next model...")
                        break
                    if str(err).startswith("Model not found"):
                        # Retired/unavailable model: the next one in GEMINI_MODELS may work.
                        last_err = err
                        logger.warning(f"[Gemini] {model_name} not available, trying next model...")
                        break
                    raise err

        raise last_err or LLMError("All Gemini models exhausted.")

    def _ollama_host(self) -> str:
        host = (self.cfg.ollama_host or "localhost").rstrip("/")
        if host.startswith(("http://", "https://")):
            return host if host.count(":") > 1 else f"{host}:{self.cfg.ollama_port}"
        return f"http://{host}:{self.cfg.ollama_port}"

    def _ollama_complete(self, prompt, system_prompt, temperature, max_tokens, json_mode=False) -> str:
        import ollama
        model = self.cfg.models.get("ollama") or "llama3.2:latest"
        num_ctx = self.cfg.ollama_num_ctx
        logger.info(f"[Ollama] Model: {model}  num_ctx={num_ctx}  json_mode={json_mode}")
        # ~3.5 characters per token for English; a prompt near the window gets
        # its beginning cut off by Ollama without any error.
        est_tokens = (len(prompt) + len(system_prompt or "")) / 3.5 + max_tokens
        if est_tokens > num_ctx:
            logger.warning(
                f"[Ollama] Prompt (~{int(est_tokens)} tokens with output) may exceed num_ctx={num_ctx}; "
                "raise OLLAMA_NUM_CTX or the start of the prompt will be dropped."
            )
        client = ollama.Client(host=self._ollama_host(), timeout=self.cfg.ollama_timeout)
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        last_error = None
        current_messages = messages
        for attempt in range(3):
            try:
                response = client.chat(
                    model=model,
                    messages=current_messages,
                    options={"temperature": temperature, "num_predict": max_tokens, "num_ctx": num_ctx},
                    **({"format": "json"} if json_mode else {}),
                )
                content = response.message.content
                if content is None:
                    raise LLMError("Ollama returned empty response.")
                return content.strip()
            except LLMError:
                raise
            except Exception as e:
                last_error = e
                err_str = str(e).lower()
                if "sessioninfo" in err_str or "not initialized" in err_str:
                    wait = 3 * (attempt + 1)
                    logger.warning(f"[Ollama] Not ready, waiting {wait}s...")
                    time.sleep(wait)
                    continue
                if "bad message format" in err_str and system_prompt and attempt == 0:
                    logger.warning("[Ollama] Merging system prompt into user message...")
                    current_messages = [{"role": "user", "content": f"{system_prompt}\n\n{prompt}"}]
                    continue
                raise _classify_api_error("ollama", e) from e
        raise LLMError(f"Ollama failed after 3 attempts: {last_error}")

    def _groq_complete(self, prompt, system_prompt, temperature, max_tokens, json_mode=False) -> str:
        from groq import Groq

        models = self.cfg.models_for("groq")
        client = Groq(api_key=self.cfg.key_for("groq"))
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        # OpenAI-compatible JSON mode forces valid, unfenced JSON. Groq requires
        # the word "json" to appear in the messages when this is on; the
        # extraction prompts already ask for JSON, but add a system nudge to be
        # safe (and to satisfy that requirement even for terse prompts).
        extra = {}
        max_tokens = min(max_tokens, self.cfg.groq_max_output_tokens)
        if self.cfg.groq_reasoning_effort and any(m.startswith("openai/gpt-oss") for m in models):
            # Not a named argument in groq==0.13; send it in the body.
            extra["extra_body"] = {"reasoning_effort": self.cfg.groq_reasoning_effort}
        if json_mode:
            extra["response_format"] = {"type": "json_object"}
            messages.insert(0, {"role": "system",
                                "content": "Respond with a single valid JSON object and nothing else."})

        last_err: Optional[LLMError] = None
        for model_name in models:
            waited = 0.0
            while True:
                try:
                    logger.info(f"[Groq] Trying model: {model_name}  json_mode={json_mode}  max_tokens={max_tokens}")
                    call_extra = dict(extra)
                    if not model_name.startswith("openai/gpt-oss"):
                        call_extra.pop("extra_body", None)
                    response = client.chat.completions.create(
                        model=model_name, messages=messages,
                        temperature=temperature, max_tokens=max_tokens,
                        **call_extra,
                    )
                    content = response.choices[0].message.content
                    if not content:
                        raise LLMError(f"Groq {model_name} returned an empty answer (output cap {max_tokens} reached?).")
                    return content.strip()
                except LLMError:
                    raise
                except Exception as e:
                    err = _classify_api_error("groq", e)
                    if err.retry_after > 0 or "rate limit" in str(err).lower():
                        delay = err.retry_after or 10
                        if waited + delay <= self.cfg.rate_limit_max_wait:
                            logger.warning(f"[Groq] {model_name} rate-limited; waiting {delay}s")
                            time.sleep(delay)
                            waited += delay
                            continue
                        last_err = err
                        logger.warning(f"[Groq] {model_name} rate-limited, trying next model...")
                        break
                    if str(err).startswith("Model not found"):
                        # Retired/unavailable model: the next one in GROQ_MODELS may work.
                        last_err = err
                        logger.warning(f"[Groq] {model_name} not available, trying next model...")
                        break
                    raise err

        raise last_err or LLMError("All Groq models exhausted.")

    def _huggingface_complete(self, prompt, system_prompt, temperature, max_tokens) -> str:
        from huggingface_hub import InferenceClient
        model = self.cfg.models.get("huggingface") or "mistralai/Mistral-7B-Instruct-v0.3"
        logger.info(f"[HuggingFace] Model: {model}")
        client = InferenceClient(model=model, token=self.cfg.key_for("huggingface"))
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})
        response = client.chat_completion(messages=messages, max_tokens=max_tokens,
                                          temperature=max(temperature, 0.01))
        return response.choices[0].message.content.strip()

    def _openai_complete(self, prompt, system_prompt, temperature, max_tokens, json_mode=False) -> str:
        from openai import OpenAI
        model = self.cfg.models.get("openai") or "gpt-4o-mini"
        logger.info(f"[OpenAI] Model: {model}  json_mode={json_mode}")
        client = OpenAI(api_key=self.cfg.key_for("openai"))
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})
        extra = {"response_format": {"type": "json_object"}} if json_mode else {}
        try:
            response = client.chat.completions.create(
                model=model, messages=messages,
                temperature=temperature, max_tokens=max_tokens,
                **extra,
            )
            return response.choices[0].message.content.strip()
        except Exception as e:
            raise _classify_api_error("openai", e) from e

    def _anthropic_complete(self, prompt, system_prompt, temperature, max_tokens) -> str:
        import anthropic
        model = self.cfg.models.get("anthropic") or "claude-3-haiku-20240307"
        logger.info(f"[Anthropic] Model: {model}")
        client = anthropic.Anthropic(api_key=self.cfg.key_for("anthropic"))
        kwargs = dict(
            model=model, max_tokens=max_tokens,
            temperature=temperature, messages=[{"role": "user", "content": prompt}],
        )
        if system_prompt:
            kwargs["system"] = system_prompt
        try:
            response = client.messages.create(**kwargs)
            return response.content[0].text.strip()
        except Exception as e:
            raise _classify_api_error("anthropic", e) from e


# -------------------------------------------------------------------------
# JSON extraction
# -------------------------------------------------------------------------

def extract_json(text: str) -> dict:
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    # Strip markdown fences even when the closing ``` is missing (a truncated
    # response opens with ```json but never closes it), then retry.
    unfenced = re.sub(r"^\s*```(?:json)?\s*", "", text)
    unfenced = re.sub(r"\s*```\s*$", "", unfenced).strip()
    if unfenced != text.strip():
        try:
            return json.loads(unfenced)
        except json.JSONDecodeError:
            pass
    match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            pass
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError:
            pass
    raise LLMError(f"Could not parse JSON from LLM response:\n{text[:500]}")


def get_llm_service() -> LLMService:
    """
    FastAPI dependency: returns a service using the server's default config.

    BYOK request resolution is layered on top of this in the API layer (Step 3),
    which constructs an LLMService(LLMConfig.for_byok(...)) when a request carries
    its own credentials.
    """
    return LLMService()
