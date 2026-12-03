"""
FastAPI application entry point.
"""

import os as _os
import threading
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse

# defusedxml hardens the stdlib XML parsers against entity-expansion / XXE
# attacks (relevant to zip+XML Office formats). Best-effort: parsers that use
# lxml directly aren't covered, but this closes the ElementTree path.
try:
    from defusedxml import defuse_stdlib as _defuse_stdlib
    _defuse_stdlib()
except Exception:  # pragma: no cover - defusedxml optional
    pass

# slowapi provides per-client rate limiting.
try:
    from slowapi import Limiter, _rate_limit_exceeded_handler
    from slowapi.util import get_remote_address
    from slowapi.errors import RateLimitExceeded
    from slowapi.middleware import SlowAPIMiddleware
    _SLOWAPI_AVAILABLE = True
except Exception:  # pragma: no cover
    _SLOWAPI_AVAILABLE = False

from app.config.settings import get_settings
from app.database.base import init_db
from app.api.routes import router
from app.api.admin import router as admin_router
from app.api.cases import router as cases_router
from app.api.pages import router as pages_router
from app.api.policies import router as policies_router
from app.api.grievances import router as grievances_router

settings = get_settings()
logging.basicConfig(
    level=logging.INFO if not settings.debug else logging.DEBUG,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="AI-powered PDF agent with RAG, classification, summarization, and Q&A.",
    docs_url="/docs",
    redoc_url="/redoc",
)

# ── Rate limiting ─────────────────────────────────────────────────────────────
# Default limit applies to every route (per client IP). Tune via
# RATE_LIMIT_REQUESTS / RATE_LIMIT_WINDOW.
if _SLOWAPI_AVAILABLE:
    # By default slowapi re-parses .env with Starlette's Config, which opens it
    # in the locale encoding (cp1252 on Windows) and crashes on the UTF-8
    # comments in .env. Every limiter setting comes from `settings` already, so
    # point it at a file that never exists and silence the "not found" warning.
    import warnings as _warnings
    with _warnings.catch_warnings():
        _warnings.simplefilter("ignore", UserWarning)
        limiter = Limiter(
            key_func=get_remote_address,
            default_limits=[f"{settings.rate_limit_requests} per {settings.rate_limit_window} seconds"],
            config_filename=".slowapi-no-config",
        )
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
    app.add_middleware(SlowAPIMiddleware)
else:
    logger.warning("slowapi not installed — rate limiting disabled. Run: pip install slowapi")

# ── Trusted hosts ─────────────────────────────────────────────────────────────
# Rejects requests with an unexpected Host header (defends against host-header
# injection / cache poisoning). Disabled if ALLOWED_HOSTS is empty.
_allowed_hosts = [h.strip() for h in settings.allowed_hosts.split(",") if h.strip()]
if _allowed_hosts:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=_allowed_hosts)

# ── CORS ──────────────────────────────────────────────────────────────────────
# Pin to explicit origins. The previous wildcard ``*.vercel.app`` regex allowed
# ANY vercel-hosted site to make credentialed calls — removed. Set extra origins
# via CORS_ALLOWED_ORIGINS (comma-separated) or a tight CORS_ALLOWED_ORIGIN_REGEX.
_CORS_ORIGINS = [
    "http://localhost:8501",
    "http://127.0.0.1:8501",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
_frontend_url = _os.getenv("FRONTEND_URL")
if _frontend_url:
    _CORS_ORIGINS.append(_frontend_url.rstrip("/"))   # tolerate a trailing slash
_CORS_ORIGINS += [o.strip().rstrip("/") for o in settings.cors_allowed_origins.split(",") if o.strip()]

import re as _re
_CORS_ORIGIN_REGEX = settings.cors_allowed_origin_regex or None
_cors_regex_compiled = _re.compile(_CORS_ORIGIN_REGEX) if _CORS_ORIGIN_REGEX else None
logger.info(f"CORS allowed origins: {_CORS_ORIGINS}  regex={_CORS_ORIGIN_REGEX!r}")


def _origin_allowed(origin: str) -> bool:
    if not origin:
        return False
    if origin in _CORS_ORIGINS:
        return True
    return bool(_cors_regex_compiled and _cors_regex_compiled.fullmatch(origin))


app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_origin_regex=_CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    # BYOK sends per-request LLM credential headers (see frontend src/lib/byok.js).
    # These MUST be allowed or the browser preflight (OPTIONS) fails with 400 and
    # every call surfaces to the client as a generic "Network Error".
    allow_headers=[
        "Authorization",
        "Content-Type",
        "X-LLM-Use-Default",
        "X-LLM-Provider",
        "X-LLM-Api-Key",
        "X-LLM-Model",
    ],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    elapsed = time.perf_counter() - start
    response.headers["X-Process-Time"] = f"{elapsed:.3f}s"
    # Baseline security headers
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault(
        "Strict-Transport-Security", "max-age=63072000; includeSubDomains"
    )
    return response


@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    # Log the full detail server-side with a correlation id, but return only a
    # generic message to the client so internal details aren't leaked.
    correlation_id = uuid.uuid4().hex[:12]
    logger.exception(
        f"[{correlation_id}] Unhandled error on {request.method} {request.url}: {exc}"
    )
    content = {"error": "Internal server error", "correlation_id": correlation_id}
    if settings.debug:
        content["detail"] = str(exc)
    response = JSONResponse(status_code=500, content=content)
    # Starlette's ServerErrorMiddleware runs OUTSIDE CORSMiddleware, so add CORS
    # headers here — for any origin we allow (exact list OR regex), so that 500s
    # are readable cross-origin instead of surfacing as opaque CORS errors.
    origin = request.headers.get("origin", "")
    if _origin_allowed(origin):
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Vary"] = "Origin"
    return response


@app.on_event("shutdown")
async def shutdown():
    worker = getattr(app.state, "processing_worker", None)
    if worker is not None:
        worker.stop()


@app.on_event("startup")
async def startup():
    logger.info(f"Starting {settings.app_name} v{settings.app_version}")
    logger.info(f"LLM Provider : {settings.llm_provider}")
    logger.info(f"Embedding    : {settings.embedding_model}")
    import re as _re
    _db_url_safe = _re.sub(r"(://[^:/@]+):.*@", r"\1:***@", settings.database_url)
    logger.info(f"Database     : {_db_url_safe}")

    # Create data directories — wrap in try/except so a read-only source dir
    # (e.g. some Render/Railway environments) doesn't abort the startup and
    # prevent init_db() from running.
    for d in (settings.upload_dir, settings.vectorstore_dir):
        try:
            d.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            logger.warning(f"Could not create directory {d}: {e}")

    from pathlib import Path
    import re
    db_path_match = re.match(r"sqlite:///(.+)", settings.database_url)
    if db_path_match:
        db_path = Path(db_path_match.group(1))
        try:
            db_path.parent.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            logger.warning(f"Could not create DB directory {db_path.parent}: {e}")
        for suffix in ("-journal", "-wal", "-shm"):
            stale = db_path.parent / (db_path.name + suffix)
            if stale.exists():
                try:
                    stale.unlink()
                    logger.warning(f"Removed stale SQLite lock file: {stale.name}")
                except OSError as e:
                    logger.warning(f"Could not remove {stale.name}: {e}")

    # init_db ALWAYS runs — even if directory creation partially failed
    try:
        init_db()
        logger.info("Database initialised.")
    except Exception as e:
        # Log but don't crash — health endpoint stays up, and the specific
        # error will appear in Render's logs to guide the fix
        logger.error(f"Database initialisation failed: {e}", exc_info=True)
        logger.error(
            "TIP: If this is a Render/Railway deployment, set "
            "DATABASE_URL=sqlite:////tmp/pdf_agent.db in environment variables."
        )

    # Background document processing (uploads return immediately as "queued").
    if settings.processing_worker_enabled:
        try:
            from app.database.base import SessionLocal
            from app.services.processing_worker import ProcessingWorker

            app.state.processing_worker = ProcessingWorker(
                SessionLocal,
                threads=settings.processing_workers,
                poll_seconds=settings.processing_poll_seconds,
            )
            app.state.processing_worker.start()
        except Exception as e:
            logger.error(f"Could not start the processing worker: {e}", exc_info=True)
    else:
        logger.warning("Processing worker disabled: queued uploads will not be processed.")

    def _warm_embeddings():
        try:
            from app.rag.embeddings import get_embedding_model
            get_embedding_model().embed_query("warmup")
            logger.info("Embedding model pre-loaded and ready.")
        except Exception as e:
            logger.warning(f"Embedding warmup skipped: {e}")

    threading.Thread(target=_warm_embeddings, daemon=True).start()

    def _check_stale_index():
        """
        Warn if any ready document's vectors were built by a different embedding
        model than the one currently configured. A mismatch makes retrieval
        scores meaningless and collapses every chat answer to "not found".
        Runs off the request path; never crashes startup.
        """
        try:
            from app.database.base import SessionLocal
            from app.models.document import Document
            from app.rag.vectorstore import get_chroma_client

            client = get_chroma_client()
            db = SessionLocal()
            try:
                docs = db.query(Document).filter(Document.status == "ready").all()
            finally:
                db.close()

            stale = 0
            for doc in docs:
                try:
                    col = client.get_collection(f"doc_{doc.id}")
                    indexed = (col.metadata or {}).get("embedding_model")
                except Exception:
                    continue  # no collection for this doc — unrelated problem
                if indexed != settings.embedding_model:
                    stale += 1

            if stale:
                logger.warning(
                    f"[StaleIndex] {stale}/{len(docs)} ready document(s) were indexed "
                    f"with a different embedding model than '{settings.embedding_model}'. "
                    f"Chat on those documents will return 'not found'. "
                    f"Fix: python scripts/reindex.py --stale-only"
                )
            elif docs:
                logger.info(f"[StaleIndex] All {len(docs)} ready document(s) match the current embedding model.")
        except Exception as e:
            logger.warning(f"[StaleIndex] Check skipped: {e}")

    threading.Thread(target=_check_stale_index, daemon=True).start()

    if settings.llm_provider == "ollama":
        from app.utils.ollama_utils import is_ollama_running, get_ollama_base_url, is_model_available
        base_url = get_ollama_base_url(settings.ollama_host, settings.ollama_port)
        if is_ollama_running(base_url):
            logger.info(f"Ollama is reachable at {base_url}")
            if is_model_available(base_url, settings.ollama_model):
                logger.info(f"Model '{settings.ollama_model}' is available.")
            else:
                logger.warning(f"Model '{settings.ollama_model}' not found. Run: ollama pull {settings.ollama_model}")
        else:
            logger.warning(f"Ollama not reachable at {base_url}. Make sure Ollama is running.")

    logger.info("PDF Agent is ready.")


app.include_router(router, prefix="/api/v1", tags=["PDF Agent"])
app.include_router(admin_router, prefix="/api/v1", tags=["Admin"])
app.include_router(cases_router, prefix="/api/v1", tags=["Cases"])
app.include_router(pages_router, prefix="/api/v1", tags=["Pages"])
app.include_router(policies_router, prefix="/api/v1", tags=["Policies"])
app.include_router(grievances_router, prefix="/api/v1", tags=["Grievances"])


@app.get("/")
async def root():
    """Landing info for the bare URL (this is an API, the UI lives elsewhere)."""
    return {
        "service": settings.app_name,
        "version": settings.app_version,
        "status": "ok",
        "docs": "/docs",
        "health": "/health",
        "api_base": "/api/v1",
    }


@app.get("/health")
async def health():
    return {"status": "ok", "version": settings.app_version}
