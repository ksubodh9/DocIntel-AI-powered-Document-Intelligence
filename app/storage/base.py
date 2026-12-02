"""
Storage abstraction for original uploaded files.

Extraction, re-parsing and re-indexing all need the ORIGINAL file, so it must
outlive the container. Backends implement `FileStorage`; callers only ever see
storage keys such as ``<user_id>/<doc_id>.pdf`` (kept in ``Document.file_path``).
"""

from __future__ import annotations

import os
import re
import tempfile
from abc import ABC, abstractmethod
from contextlib import contextmanager
from pathlib import Path, PurePosixPath
from typing import Iterator, Optional

_OWNER_SAFE = re.compile(r"[^A-Za-z0-9_-]")


class StorageError(Exception):
    """A storage backend failed (network, auth, misconfiguration)."""


def build_key(doc_id: str, filename: str, user_id: Optional[str] = None) -> str:
    """Storage key for a new upload: ``<owner>/<doc_id><ext>``.

    The owner segment keeps a user's files together (useful for export and
    deletion requests) and is sanitised so it can never introduce a path.
    """
    ext = PurePosixPath(filename).suffix.lower() or ".bin"
    owner = _OWNER_SAFE.sub("", user_id or "") or "anonymous"
    return f"{owner}/{doc_id}{ext}"


def validate_key(key: str) -> None:
    """Reject keys that could escape the storage root or bucket."""
    if not key or key.startswith("/") or "\\" in key:
        raise StorageError(f"Invalid storage key: {key!r}")
    if any(part in ("", ".", "..") for part in key.split("/")):
        raise StorageError(f"Invalid storage key: {key!r}")


class FileStorage(ABC):
    """Interface every storage backend implements."""

    backend_name: str = "abstract"

    @abstractmethod
    def save(self, key: str, data: bytes, content_type: Optional[str] = None) -> None:
        """Store ``data`` under ``key``, overwriting any existing object."""

    @abstractmethod
    def read(self, key: str) -> bytes:
        """Return the object's bytes. Raises FileNotFoundError if absent."""

    @abstractmethod
    def delete(self, key: str) -> None:
        """Delete the object. Deleting a missing object is not an error."""

    @abstractmethod
    def exists(self, key: str) -> bool:
        """True if an object is stored under ``key``."""

    def signed_url(self, key: str, expires_in: int = 3600) -> Optional[str]:
        """Time-limited download URL, for backends that support one."""
        return None

    @contextmanager
    def local_copy(self, key: str) -> Iterator[Path]:
        """Yield a temporary local file with the object's content.

        Parsers (PyMuPDF, pdfplumber, python-docx...) need a real path. The
        temp file keeps the key's extension, because extractors dispatch on it,
        and is always removed afterwards.
        """
        data = self.read(key)
        fd, tmp = tempfile.mkstemp(suffix=PurePosixPath(key).suffix)
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(data)
            yield Path(tmp)
        finally:
            Path(tmp).unlink(missing_ok=True)
