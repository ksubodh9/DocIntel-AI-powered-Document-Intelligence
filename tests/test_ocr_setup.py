"""OCR setup: TESSERACT_CMD is honoured and a missing Tesseract gives a clear reason."""

import sys
import types

import pytest

from app.utils import pdf_utils


@pytest.fixture
def fake_pytesseract(monkeypatch):
    mod = types.ModuleType("pytesseract")
    mod.pytesseract = types.SimpleNamespace(tesseract_cmd="tesseract")
    state = {"installed": True}

    def version():
        if not state["installed"]:
            raise RuntimeError("tesseract is not installed or it's not in your PATH")
        return "5.4.0"

    mod.get_tesseract_version = version
    monkeypatch.setitem(sys.modules, "pytesseract", mod)
    return mod, state


def test_tesseract_cmd_setting_is_applied(fake_pytesseract, monkeypatch):
    mod, _ = fake_pytesseract
    monkeypatch.setattr(pdf_utils.settings, "tesseract_cmd", r"C:\Program Files\Tesseract-OCR\tesseract.exe")
    assert pdf_utils.get_pytesseract() is mod
    assert mod.pytesseract.tesseract_cmd.endswith("tesseract.exe")


def test_no_reason_when_ocr_works(fake_pytesseract):
    assert pdf_utils.ocr_unavailable_reason() is None


def test_reason_names_the_missing_program(fake_pytesseract, monkeypatch):
    _, state = fake_pytesseract
    state["installed"] = False
    monkeypatch.setattr(pdf_utils.settings, "tesseract_cmd", "")
    reason = pdf_utils.ocr_unavailable_reason()
    assert "Tesseract program was not found" in reason and "TESSERACT_CMD" in reason


def test_reason_when_package_missing(monkeypatch):
    monkeypatch.setitem(sys.modules, "pytesseract", None)  # import raises ImportError
    assert "pip install pytesseract" in pdf_utils.ocr_unavailable_reason()
