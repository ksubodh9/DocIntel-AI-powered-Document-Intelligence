"""
Tests for the original-file storage layer (app/storage).

The Supabase backend is exercised through httpx.MockTransport, so no network
or credentials are needed: the tests pin the exact REST calls we rely on.
"""

import json

import httpx
import pytest

from app.storage import (
    LocalFileStorage,
    StorageError,
    SupabaseFileStorage,
    build_key,
    validate_key,
)


# ── keys ──────────────────────────────────────────────────────────────────────

class TestKeys:
    def test_build_key_shape(self):
        assert build_key("abc", "Policy.PDF", "user-1") == "user-1/abc.pdf"

    def test_build_key_anonymous_and_sanitised(self):
        assert build_key("abc", "x.pdf", None) == "anonymous/abc.pdf"
        assert build_key("abc", "x.pdf", "../../etc") == "etc/abc.pdf"

    def test_build_key_without_extension(self):
        assert build_key("abc", "README", "u") == "u/abc.bin"

    @pytest.mark.parametrize("bad", ["", "/abs/x.pdf", "a/../b.pdf", "a//b.pdf", "a\\b.pdf", "./a.pdf"])
    def test_validate_key_rejects(self, bad):
        with pytest.raises(StorageError):
            validate_key(bad)


# ── local backend ─────────────────────────────────────────────────────────────

class TestLocalFileStorage:
    def test_roundtrip(self, tmp_path):
        st = LocalFileStorage(tmp_path)
        st.save("u/doc.pdf", b"%PDF-1.4 hello")
        assert st.exists("u/doc.pdf")
        assert st.read("u/doc.pdf") == b"%PDF-1.4 hello"
        assert not list(tmp_path.rglob("*.part"))  # atomic write left no temp file

    def test_read_missing_raises(self, tmp_path):
        with pytest.raises(FileNotFoundError):
            LocalFileStorage(tmp_path).read("u/nope.pdf")

    def test_delete_is_idempotent(self, tmp_path):
        st = LocalFileStorage(tmp_path)
        st.save("u/doc.pdf", b"x")
        st.delete("u/doc.pdf")
        st.delete("u/doc.pdf")
        assert not st.exists("u/doc.pdf")

    def test_legacy_absolute_path_still_readable(self, tmp_path):
        legacy = tmp_path / "old" / "123.pdf"
        legacy.parent.mkdir()
        legacy.write_bytes(b"legacy")
        st = LocalFileStorage(tmp_path / "store")
        assert st.read(str(legacy)) == b"legacy"

    def test_traversal_rejected(self, tmp_path):
        with pytest.raises(StorageError):
            LocalFileStorage(tmp_path).save("../escape.pdf", b"x")

    def test_local_copy_is_the_real_file(self, tmp_path):
        st = LocalFileStorage(tmp_path)
        st.save("u/doc.docx", b"data")
        with st.local_copy("u/doc.docx") as p:
            assert p.read_bytes() == b"data"
            assert p.suffix == ".docx"
        assert st.exists("u/doc.docx")  # not deleted afterwards


# ── supabase backend ──────────────────────────────────────────────────────────

BASE = "https://proj.supabase.co"


class FakeStorageServer:
    """Minimal in-memory imitation of the Supabase Storage endpoints we use."""

    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        assert request.headers["authorization"] == "Bearer service-key"
        assert request.headers["apikey"] == "service-key"
        path = request.url.path.removeprefix("/storage/v1/")

        if path.startswith("object/list/docs"):
            body = json.loads(request.content)
            folder = body["prefix"]
            names = [k.split("/")[-1] for k in self.objects
                     if k.rsplit("/", 1)[0] == folder and body["search"] in k]
            return httpx.Response(200, json=[{"name": n} for n in names])
        if path.startswith("object/sign/docs/"):
            key = path.removeprefix("object/sign/docs/")
            return httpx.Response(200, json={"signedURL": f"/object/sign/docs/{key}?token=t"})
        if path == "object/docs" and request.method == "DELETE":
            for k in json.loads(request.content)["prefixes"]:
                self.objects.pop(k, None)
            return httpx.Response(200, json=[])
        if path.startswith("object/docs/"):
            key = path.removeprefix("object/docs/")
            if request.method == "POST":
                assert request.headers["x-upsert"] == "true"
                self.objects[key] = request.content
                return httpx.Response(200, json={"Key": f"docs/{key}"})
            if request.method == "GET":
                if key not in self.objects:
                    return httpx.Response(400, json={"statusCode": "404", "error": "not_found"})
                return httpx.Response(200, content=self.objects[key])
        return httpx.Response(500, text="unexpected request")


@pytest.fixture
def server():
    return FakeStorageServer()


@pytest.fixture
def supa(server):
    client = httpx.Client(transport=httpx.MockTransport(server))
    return SupabaseFileStorage(BASE, "service-key", "docs", client=client)


class TestSupabaseFileStorage:
    def test_requires_credentials(self):
        with pytest.raises(StorageError):
            SupabaseFileStorage("", "key", "docs")
        with pytest.raises(StorageError):
            SupabaseFileStorage(BASE, "", "docs")

    def test_roundtrip_and_content_type(self, supa, server):
        supa.save("u1/doc.pdf", b"%PDF data", content_type="application/pdf")
        upload = server.requests[-1]
        assert upload.url.path == "/storage/v1/object/docs/u1/doc.pdf"
        assert upload.headers["content-type"] == "application/pdf"
        assert supa.read("u1/doc.pdf") == b"%PDF data"

    def test_missing_object_maps_to_file_not_found(self, supa):
        with pytest.raises(FileNotFoundError):
            supa.read("u1/missing.pdf")

    def test_exists(self, supa):
        supa.save("u1/doc.pdf", b"x")
        assert supa.exists("u1/doc.pdf")
        assert not supa.exists("u1/other.pdf")

    def test_delete(self, supa):
        supa.save("u1/doc.pdf", b"x")
        supa.delete("u1/doc.pdf")
        assert not supa.exists("u1/doc.pdf")

    def test_local_copy_keeps_extension_and_cleans_up(self, supa):
        supa.save("u1/doc.xlsx", b"sheet")
        with supa.local_copy("u1/doc.xlsx") as p:
            assert p.suffix == ".xlsx"
            assert p.read_bytes() == b"sheet"
        assert not p.exists()

    def test_signed_url_is_absolute(self, supa):
        url = supa.signed_url("u1/doc.pdf", expires_in=60)
        assert url == f"{BASE}/storage/v1/object/sign/docs/u1/doc.pdf?token=t"

    def test_server_error_raises_storage_error_without_leaking_body(self):
        def boom(request):
            return httpx.Response(500, text="internal secret detail")
        st = SupabaseFileStorage(BASE, "service-key", "docs", client=httpx.Client(transport=httpx.MockTransport(boom)))
        with pytest.raises(StorageError) as exc:
            st.save("u1/doc.pdf", b"x")
        assert "secret" not in str(exc.value)

    def test_network_error_becomes_storage_error(self):
        def down(request):
            raise httpx.ConnectError("no route")
        st = SupabaseFileStorage(BASE, "service-key", "docs", client=httpx.Client(transport=httpx.MockTransport(down)))
        with pytest.raises(StorageError):
            st.read("u1/doc.pdf")


# ── upload flow uses storage ──────────────────────────────────────────────────

class TestUploadUsesStorage:
    def test_invalid_upload_never_reaches_storage(self, tmp_path, monkeypatch):
        """An empty/invalid file is rejected before anything is stored."""
        from tests.conftest import TestSessionLocal
        from app.services.document_service import DocumentService

        st = LocalFileStorage(tmp_path)
        svc = DocumentService(db=TestSessionLocal(), llm=None, storage=st)
        doc = svc.save_upload(b"", "empty.pdf", user_id="user-1")

        assert doc.status == "error"
        assert doc.file_path == f"user-1/{doc.id}.pdf"
        assert not st.exists(doc.file_path)
