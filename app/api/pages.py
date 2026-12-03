"""
Page images for the mobile Clause view.

    GET /document/{id}/page/{n}.png?boxes=x0,y0,x1,y1;…&zoom=2
"""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.concurrency import run_in_threadpool

from app.api.routes import _get_doc_or_404, get_document_service
from app.middleware.auth import get_current_user
from app.services.document_service import DocumentService
from app.utils.page_render import PageRenderError, parse_boxes, render_page_png

logger = logging.getLogger(__name__)
router = APIRouter()


@router.get("/document/{doc_id}/page/{page_number}.png")
async def page_image(
    doc_id: str,
    page_number: int,
    boxes: Optional[str] = Query(None, max_length=2000, description="Highlights in PDF points: x0,y0,x1,y1;…"),
    zoom: float = Query(2.0, ge=1.0, le=3.0),
    svc: DocumentService = Depends(get_document_service),
    user: dict = Depends(get_current_user),
):
    doc = _get_doc_or_404(doc_id, svc, user)
    try:
        rects = parse_boxes(boxes)
    except PageRenderError as e:
        raise HTTPException(status_code=422, detail=str(e))

    def render():
        with svc.storage.local_copy(doc.file_path) as path:
            return render_page_png(path, page_number, rects, zoom)

    try:
        png, _ = await run_in_threadpool(render)
    except PageRenderError as e:
        raise HTTPException(status_code=404 if "doesn't exist" in str(e) else 422, detail=str(e))
    except FileNotFoundError:
        raise HTTPException(status_code=410, detail="The original file is no longer stored.")
    # Private: these are a user's own documents.
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})
