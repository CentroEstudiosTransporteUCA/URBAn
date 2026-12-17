from __future__ import annotations

from pathlib import Path

import pytest

from urban.openapi import render

COMMITTED = Path(__file__).parents[1] / "frontend" / "openapi.json"


def test_committed_schema_is_current() -> None:
	"""The frontend's generated types come from this file: regenerate with
	`uv run python -m urban.openapi frontend/openapi.json && (cd frontend && pnpm gen:api)`."""
	if not COMMITTED.is_file():
		pytest.skip("frontend/openapi.json not generated yet")
	assert COMMITTED.read_text(encoding="utf-8") == render()
