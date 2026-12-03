"""File storage for original uploads. Use `get_storage()`; never touch disk directly."""

from functools import lru_cache

from app.config.settings import get_settings
from app.storage.base import FileStorage, StorageError, build_key, validate_key
from app.storage.local import LocalFileStorage
from app.storage.supabase import SupabaseFileStorage

__all__ = [
    "FileStorage", "StorageError", "LocalFileStorage", "SupabaseFileStorage",
    "build_key", "validate_key", "get_storage",
]


@lru_cache()
def get_storage() -> FileStorage:
    """Configured storage backend (STORAGE_BACKEND = local | supabase)."""
    s = get_settings()
    backend = s.storage_backend.strip().lower()
    if backend == "local":
        return LocalFileStorage(s.upload_dir)
    if backend == "supabase":
        return SupabaseFileStorage(s.supabase_url, s.supabase_service_role_key, s.storage_bucket)
    raise StorageError(f"Unknown STORAGE_BACKEND {s.storage_backend!r}; use 'local' or 'supabase'.")
