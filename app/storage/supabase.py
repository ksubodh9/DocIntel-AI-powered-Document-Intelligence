"""Supabase Storage backend (production).

Talks to the Storage REST API with httpx, authenticated with the service-role
key, so the bucket can stay private. The key never leaves the backend.
"""

from __future__ import annotations

import logging
from pathlib import PurePosixPath
from typing import Optional
from urllib.parse import quote

import httpx

from app.storage.base import FileStorage, StorageError, validate_key

logger = logging.getLogger(__name__)


class SupabaseFileStorage(FileStorage):
    backend_name = "supabase"

    def __init__(
        self,
        supabase_url: str,
        service_role_key: str,
        bucket: str,
        client: Optional[httpx.Client] = None,
        timeout: float = 30.0,
    ):
        if not supabase_url or not service_role_key:
            raise StorageError(
                "STORAGE_BACKEND=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
            )
        if not bucket:
            raise StorageError("STORAGE_BUCKET must not be empty.")
        self._base = supabase_url.rstrip("/") + "/storage/v1"
        self._bucket = bucket
        self._client = client or httpx.Client(timeout=timeout)
        self._headers = {"Authorization": f"Bearer {service_role_key}", "apikey": service_role_key}

    # ── helpers ───────────────────────────────────────────────────────────────

    def _object_url(self, key: str, kind: str = "object") -> str:
        validate_key(key)
        return f"{self._base}/{kind}/{self._bucket}/{quote(key, safe='/')}"

    @staticmethod
    def _is_not_found(resp: httpx.Response) -> bool:
        # Storage answers a missing object with 404, or with 400 and a
        # "not_found" body depending on the server version.
        if resp.status_code == 404:
            return True
        return resp.status_code == 400 and "not_found" in resp.text.lower().replace(" ", "_")

    @staticmethod
    def _check(resp: httpx.Response, action: str) -> None:
        if resp.is_success:
            return
        # Body may echo request details; log it, keep the raised message generic.
        logger.error("Supabase Storage %s failed: HTTP %s %s", action, resp.status_code, resp.text[:300])
        raise StorageError(f"Supabase Storage {action} failed (HTTP {resp.status_code}).")

    def _send(self, method: str, url: str, action: str, **kwargs) -> httpx.Response:
        headers = {**self._headers, **kwargs.pop("headers", {})}
        try:
            return self._client.request(method, url, headers=headers, **kwargs)
        except httpx.HTTPError as e:
            raise StorageError(f"Supabase Storage {action} failed: {type(e).__name__}") from e

    # ── FileStorage ───────────────────────────────────────────────────────────

    def save(self, key: str, data: bytes, content_type: Optional[str] = None) -> None:
        resp = self._send(
            "POST", self._object_url(key), "upload",
            content=data,
            headers={"Content-Type": content_type or "application/octet-stream", "x-upsert": "true"},
        )
        self._check(resp, "upload")

    def read(self, key: str) -> bytes:
        resp = self._send("GET", self._object_url(key), "download")
        if self._is_not_found(resp):
            raise FileNotFoundError(key)
        self._check(resp, "download")
        return resp.content

    def delete(self, key: str) -> None:
        validate_key(key)
        resp = self._send("DELETE", f"{self._base}/object/{self._bucket}", "delete", json={"prefixes": [key]})
        if not self._is_not_found(resp):
            self._check(resp, "delete")

    def exists(self, key: str) -> bool:
        validate_key(key)
        path = PurePosixPath(key)
        prefix = "" if str(path.parent) == "." else str(path.parent)
        resp = self._send(
            "POST", f"{self._base}/object/list/{self._bucket}", "list",
            json={"prefix": prefix, "search": path.name, "limit": 100},
        )
        self._check(resp, "list")
        return any(item.get("name") == path.name for item in resp.json())

    def signed_url(self, key: str, expires_in: int = 3600) -> Optional[str]:
        resp = self._send("POST", self._object_url(key, kind="object/sign"), "sign", json={"expiresIn": expires_in})
        self._check(resp, "sign")
        signed = resp.json().get("signedURL") or resp.json().get("signedUrl")
        if not signed:
            raise StorageError("Supabase Storage sign returned no URL.")
        return self._base + signed if signed.startswith("/") else signed
