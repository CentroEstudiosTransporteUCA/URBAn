"""Write the API's OpenAPI schema: ``python -m urban.openapi frontend/openapi.json``.

The frontend's generated client types come from this file; ``tests/test_openapi.py`` fails
when the committed copy is stale.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from urban.api import create_app


def schema() -> dict[str, Any]:
	return create_app().openapi()


def render() -> str:
	return json.dumps(schema(), indent=2, sort_keys=True) + "\n"


def main(argv: list[str] | None = None) -> None:
	args = sys.argv[1:] if argv is None else argv
	if len(args) != 1:
		raise SystemExit("usage: python -m urban.openapi OUT.json")
	Path(args[0]).write_text(render(), encoding="utf-8")


if __name__ == "__main__":
	main()
