"""GET /document/{id}/page/{n}.png: renders a stored page, with optional highlights."""

import uuid

import fitz
import pytest

from app.api.routes import get_document_service
from app.main import app
from app.models.document import Document
from app.services.document_service import DocumentService
from app.storage.local import LocalFileStorage
from app.utils.page_render import PageRenderError, parse_boxes, render_page_png
from tests.conftest import TestSessionLocal, auth_header

API = "/api/v1"


def _pdf_bytes(pages=2) -> bytes:
    doc = fitz.open()
    for i in range(pages):
        doc.new_page().insert_text((72, 100), f"4.2 Maternity expenses are excluded. Page {i + 1}")
    data = doc.tobytes()
    doc.close()
    return data


@pytest.fixture
def stored_doc(tmp_path):
    storage = LocalFileStorage(tmp_path)
    doc_id = str(uuid.uuid4())
    key = f"user-1/{doc_id}.pdf"
    storage.save(key, _pdf_bytes())
    db = TestSessionLocal()
    db.add(Document(id=doc_id, user_id="user-1", filename=f"{doc_id}.pdf", original_filename="policy.pdf",
                    file_path=key, file_size=1, status="ready"))
    db.commit()
    db.close()
    app.dependency_overrides[get_document_service] = lambda: DocumentService(db=TestSessionLocal(), llm=None, storage=storage)
    yield doc_id
    app.dependency_overrides.pop(get_document_service, None)


def _is_png(b: bytes) -> bool:
    return b[:8] == b"\x89PNG\r\n\x1a\n"


def test_renders_page_with_highlight(client, user_headers, stored_doc):
    r = client.get(f"{API}/document/{stored_doc}/page/2.png?boxes=70,85,400,105&zoom=1.5", headers=user_headers)
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/png"
    assert "private" in r.headers["cache-control"]
    assert _is_png(r.content)


def test_highlight_changes_the_image(tmp_path):
    p = tmp_path / "a.pdf"
    p.write_bytes(_pdf_bytes(1))
    plain, n = render_page_png(p, 1)
    marked, _ = render_page_png(p, 1, parse_boxes("70,85,400,105"))
    assert n == 1 and plain != marked


def test_missing_page_is_404(client, user_headers, stored_doc):
    assert client.get(f"{API}/document/{stored_doc}/page/9.png", headers=user_headers).status_code == 404


def test_bad_boxes_are_422(client, user_headers, stored_doc):
    assert client.get(f"{API}/document/{stored_doc}/page/1.png?boxes=1,2,3", headers=user_headers).status_code == 422
    assert client.get(f"{API}/document/{stored_doc}/page/1.png?boxes=10,10,5,5", headers=user_headers).status_code == 422


def test_other_users_cannot_see_pages(client, stored_doc):
    r = client.get(f"{API}/document/{stored_doc}/page/1.png", headers=auth_header(user_id="someone-else"))
    assert r.status_code == 404


def test_needs_auth(client, stored_doc):
    assert client.get(f"{API}/document/{stored_doc}/page/1.png").status_code == 401


def test_images_render_as_one_page(tmp_path):
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 200, 100), 0)
    pix.clear_with(255)
    img = tmp_path / "photo.png"
    pix.save(str(img))
    png, n = render_page_png(img, 1, parse_boxes("10,10,50,50"))
    assert n == 1 and _is_png(png)


def test_parse_boxes_limits():
    assert parse_boxes(None) == []
    assert len(parse_boxes(";".join(["0,0,1,1"] * 50))) == 20
    with pytest.raises(PageRenderError):
        parse_boxes("a,b,c,d")
