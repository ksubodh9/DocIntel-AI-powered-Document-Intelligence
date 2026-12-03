"""
Build a Policy Card from local files with a real model, without the app or a database.

    python scripts/try_policy_card.py --wording tests/fixtures/claim_cases/ombudsman_u10_bajaj_room_rent/policy.txt \
        --schedule tests/fixtures/policy_card/schedule.txt --provider groq --model openai/gpt-oss-120b

Files can be .txt (pages split by form feeds) or .pdf. Prints the card as JSON
and a one-line summary. Uses the same in-memory search as the tests (BM25), so
retrieval can differ a little from the server's vector search.
"""

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.claim_check import DocumentRole, InMemoryEvidenceSource  # noqa: E402
from app.policy_card import PolicyCardBuilder                       # noqa: E402
from scripts.eval_claim_check import build_llm                     # noqa: E402


def read_pages(path: Path) -> list[str]:
    if path.suffix.lower() == ".pdf":
        import fitz  # PyMuPDF
        with fitz.open(str(path)) as doc:
            return [page.get_text() for page in doc]
    return [p.strip() for p in path.read_text(encoding="utf-8").split("\f") if p.strip()]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--wording", required=True, help="Policy wording (.txt or .pdf).")
    ap.add_argument("--schedule", help="Policy schedule (.txt or .pdf), optional.")
    ap.add_argument("--provider", help="Override LLM_PROVIDER (groq, gemini, ollama).")
    ap.add_argument("--model", help="Model for that provider.")
    ap.add_argument("--num-ctx", type=int, help="Ollama context window.")
    args = ap.parse_args()

    docs = {"wording": read_pages(Path(args.wording))}
    roles = {"wording": DocumentRole.POLICY_WORDING}
    if args.schedule:
        docs["schedule"] = read_pages(Path(args.schedule))
        roles["schedule"] = DocumentRole.POLICY_SCHEDULE

    started = time.time()
    card = PolicyCardBuilder(build_llm(args), InMemoryEvidenceSource(docs)).build(roles)
    print(json.dumps(card.model_dump(mode="json"), indent=2, ensure_ascii=False))
    print(f"\n{len(card.limits)} limits, {len(card.waiting_periods)} waiting periods, "
          f"{len(card.exclusions)} exclusions; {card.dropped_quotes} unverified lines dropped; "
          f"{time.time() - started:.0f}s", file=sys.stderr)
    for note in card.notes:
        print(f"note: {note}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
