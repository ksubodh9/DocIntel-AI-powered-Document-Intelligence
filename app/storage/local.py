"""Local-disk storage backend (development and tests)."""

from __future__ import annotations

import os
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator, Optional

from app.storage.base import FileStorage, StorageError, validate_key


class LocalFileStorage(FileStorage):
    """Stores objects as files under ``root``.

    Not durable on hosts with ephemeral disks (Hugging Face Spaces, Render
    free tier): use the Supabase backend there.
    """

    backend_name = "local"

    def __init__(self, root: Path):
        self.root = Path(root)

    def _path(self, key: str) -> Path:
        # Rows created before the storage layer existed hold absolute paths.
        # Keys only ever come from our own database, never from a request.
        if Path(key).is_absolute():
            return Path(key)
        validate_key(key)
        root = self.root.resolve()
        full = (root / key).resolve()
        if not full.is_relative_to(root):
            raise StorageError(f"Storage key escapes the storage root: {key!r}")
        return full

    def save(self, key: str, data: bytes, content_type: Optional[str] = None) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Write-then-rename so a crash never leaves a half-written original.
        fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".part")
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
            os.replace(tmp, path)
        except Exception:
            Path(tmp).unlink(missing_ok=True)
            raise

    def read(self, key: str) -> bytes:
        path = self._path(key)
        if not path.is_file():
            raise FileNotFoundError(key)
        return path.read_bytes()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    @contextmanager
    def local_copy(self, key: str) -> Iterator[Path]:
        # Already on disk: hand out the real file, no copy needed.
        path = self._path(key)
        if not path.is_file():
            raise FileNotFoundError(key)
        yield path
