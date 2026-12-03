"""
Run Claim Check on every hand-labelled case and report accuracy.

    python scripts/eval_claim_check.py                       # all cases, server LLM from .env
    python scripts/eval_claim_check.py --case synthetic_pneumonia --show
    python scripts/eval_claim_check.py --min-recall 0.8      # exit 1 below the bar (CI)
    python scripts/eval_claim_check.py --provider ollama --model qwen2.5:7b   # local model
    python scripts/eval_claim_check.py --provider groq --model openai/gpt-oss-120b
    python scripts/eval_claim_check.py --provider gemini --model gemini-3.5-flash-lite
    python scripts/eval_claim_check.py --provider gemini --list-models

Cases live in tests/fixtures/claim_cases/<name>/ (see app/claim_check/evaluation.py
for the format). Remove personal details from real documents before adding them.

Metrics:
  finding recall    expected findings raised with the right verdict
  verdict accuracy  of expected findings the engine spotted, how many got the right verdict
  quote drop rate   share of LLM quotes rejected by verification (kept quotes are always verbatim)
"""

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.claim_check.evaluation import evaluate_folder  # noqa: E402
from app.config.settings import get_settings            # noqa: E402
from app.services.llm_service import LLMConfig, LLMService, get_llm_service  # noqa: E402

CASES = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "claim_cases"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--case", help="Run one case folder by name.")
    ap.add_argument("--show", action="store_true", help="Print each report.")
    ap.add_argument("--min-recall", type=float, default=None, help="Fail if overall recall is below this.")
    ap.add_argument("--provider", help="Override LLM_PROVIDER, e.g. ollama. Disables the fallback chain.")
    ap.add_argument("--model", help="Model for that provider, e.g. qwen2.5:7b (see `ollama list`).")
    ap.add_argument("--num-ctx", type=int, help="Ollama context window in tokens (default OLLAMA_NUM_CTX).")
    ap.add_argument("--list-models", action="store_true", help="Print the models your key can use, then exit (gemini, groq).")
    args = ap.parse_args()

    folders = sorted(p for p in CASES.iterdir() if (p / "case.json").exists())
    if args.case:
        folders = [p for p in folders if p.name == args.case]
    if not folders:
        print("No cases found.")
        return 1

    llm = build_llm(args)
    print(f"LLM: {llm.provider} / {llm.cfg.models.get(llm.provider) or '(default model)'}")
    if llm.provider == "ollama":
        problem = check_ollama(llm)
        if problem:
            print(problem)
            return 2
    if llm.provider in ("groq", "gemini"):
        if not llm.cfg.key_for(llm.provider):
            where = "console.groq.com" if llm.provider == "groq" else "aistudio.google.com"
            print(f"{llm.provider.upper()}_API_KEY is not set in .env (free key at {where}).")
            return 2
        try:
            available = list_models(llm)
        except Exception as e:  # network or key problem: say so plainly
            print(f"Couldn't list {llm.provider} models: {e}")
            return 2
        if args.list_models:
            print("\n".join(available))
            return 0
        missing = [m for m in llm.cfg.models_for(llm.provider) if m not in available]
        if missing:
            print(f"Not available to your key: {', '.join(missing)}. Available: {', '.join(available)}")
            return 2
    scores = []
    for folder in folders:
        t0 = time.perf_counter()
        score, report = evaluate_folder(folder, llm)
        elapsed = time.perf_counter() - t0
        scores.append(score)
        synthetic = json.loads((folder / "case.json").read_text()).get("synthetic", False)
        print(f"\n{folder.name}{' (synthetic)' if synthetic else ''}: "
              f"recall {score.matched}/{score.expected}, quotes kept {score.quotes_kept}, "
              f"dropped {score.quotes_dropped}  ({elapsed:.0f}s)")
        for m in score.misses:
            print(f"  MISS {m}")
        if args.show:
            print(json.dumps(report.model_dump(mode="json"), indent=2, ensure_ascii=False))

    expected = sum(s.expected for s in scores)
    matched = sum(s.matched for s in scores)
    spotted = sum(s.text_matched for s in scores)
    kept = sum(s.quotes_kept for s in scores)
    dropped = sum(s.quotes_dropped for s in scores)
    recall = matched / expected if expected else 1.0
    print("\n── Overall ──")
    print(f"cases               {len(scores)}")
    print(f"finding recall      {matched}/{expected} = {recall:.0%}")
    print(f"verdict accuracy    {sum(s.verdict_right for s in scores)}/{spotted or 1} of spotted findings")
    print(f"quote drop rate     {dropped}/{kept + dropped or 1}")
    gate = [s for s in scores if s.valid_point_raised is not None]
    if gate:
        hit = sum(s.valid_point_raised for s in gate)
        print(f"valid point raised  {hit}/{len(gate)} = {hit / len(gate):.0%} of cases the claimant was right on  (Gate 1 bar: 30%)")
    if args.min_recall is not None and recall < args.min_recall:
        print(f"FAIL: recall below {args.min_recall:.0%}")
        return 1
    return 0


def build_llm(args) -> LLMService:
    """Server LLM from .env, unless --provider/--model/--num-ctx override it."""
    if not (args.provider or args.model or args.num_ctx):
        return get_llm_service()
    cfg = LLMConfig.from_settings(get_settings())
    if args.provider:
        cfg.provider = args.provider.strip().lower()
        # Measure one model, not whichever provider happened to answer.
        cfg.fallback_chain = []
    if args.model:
        cfg.models[cfg.provider] = args.model
        cfg.model_lists.pop(cfg.provider, None)
    if args.num_ctx:
        cfg.ollama_num_ctx = args.num_ctx
    # A batch run can afford to wait out per-minute limits instead of failing.
    cfg.rate_limit_max_wait = max(cfg.rate_limit_max_wait, 120.0)
    return LLMService(cfg)


def list_models(llm: LLMService) -> list[str]:
    """Model ids the configured key can call for text generation."""
    if llm.provider == "gemini":
        import google.generativeai as genai

        genai.configure(api_key=llm.cfg.key_for("gemini"))
        return sorted(
            m.name.removeprefix("models/")
            for m in genai.list_models()
            if "generateContent" in (getattr(m, "supported_generation_methods", None) or [])
        )
    from groq import Groq

    data = Groq(api_key=llm.cfg.key_for("groq")).models.list().data
    return sorted(m.id for m in data if getattr(m, "active", True))


def check_ollama(llm: LLMService) -> str | None:
    """Fail fast with a useful message instead of a stack trace per case."""
    import httpx

    host = llm._ollama_host()
    model = llm.cfg.models.get("ollama") or "llama3.2:latest"
    try:
        tags = httpx.get(f"{host}/api/tags", timeout=5).json()
    except Exception:
        return f"Can't reach Ollama at {host}. Start it (open the Ollama app or run `ollama serve`) and retry."
    installed = sorted(m.get("name", "") for m in tags.get("models", []))
    wanted = model if ":" in model else f"{model}:latest"
    if wanted not in installed:
        have = ", ".join(installed) or "none"
        return f"Model '{model}' isn't pulled. Run `ollama pull {model}`. Installed: {have}"
    return None


if __name__ == "__main__":
    sys.exit(main())
