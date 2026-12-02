"""Render one page of a stored document to PNG, optionally with highlighted boxes.

Used by the mobile Clause view: the phone shows the real page with the quoted
clause marked, without needing a native PDF viewer. Boxes are in PDF points
(the coordinates the chunker stores in `location`).
"""

from pathlib import Path

import fitz  # PyMuPDF

MAX_BOXES = 20
HIGHLIGHT = (1.0, 0.85, 0.2)  # amber


class PageRenderError(ValueError):
    pass


def parse_boxes(raw: str | None) -> list[tuple[float, float, float, float]]:
    """'x0,y0,x1,y1;x0,y0,x1,y1' → list of 4-tuples. Bad input raises PageRenderError."""
    if not raw:
        return []
    boxes = []
    for part in raw.split(";")[:MAX_BOXES]:
        try:
            x0, y0, x1, y1 = (float(v) for v in part.split(","))
        except ValueError:
            raise PageRenderError("boxes must be 'x0,y0,x1,y1;…'")
        if x1 <= x0 or y1 <= y0:
            raise PageRenderError("each box needs x1 > x0 and y1 > y0")
        boxes.append((x0, y0, x1, y1))
    return boxes


def render_page_png(path: Path, page_number: int, boxes=(), zoom: float = 2.0) -> tuple[bytes, int]:
    """Return (png_bytes, page_count). page_number is 1-based."""
    zoom = min(max(zoom, 1.0), 3.0)
    try:
        doc = fitz.open(str(path))  # PDFs, and images as one-page documents
    except Exception as e:
        raise PageRenderError(f"This file can't be shown as pages: {e}")
    try:
        if not 1 <= page_number <= doc.page_count:
            raise PageRenderError(f"Page {page_number} doesn't exist (the document has {doc.page_count}).")
        page = doc[page_number - 1]
        if boxes:
            if not doc.is_pdf:  # draw on a PDF copy of the image page
                pdf = fitz.open("pdf", doc.convert_to_pdf())
                doc.close()
                doc, page = pdf, pdf[page_number - 1]
            shape = page.new_shape()
            for b in boxes:
                shape.draw_rect(fitz.Rect(*b) + (-2, -2, 2, 2))
            shape.finish(color=None, fill=HIGHLIGHT, fill_opacity=0.35)
            shape.commit(overlay=True)
        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        return pix.tobytes("png"), doc.page_count
    finally:
        doc.close()
