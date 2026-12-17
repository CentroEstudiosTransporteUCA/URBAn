"""``urban``: serve the UI. Binds to localhost by default -- the API reads and writes
arbitrary paths as the server's user, so exposing it is an explicit choice (``--host``)."""

from __future__ import annotations

import argparse
from pathlib import Path

import uvicorn

from urban.api import DEFAULT_WORKSPACE, create_app
from urban.projects import ProjectStore


def main(argv: list[str] | None = None) -> None:
	parser = argparse.ArgumentParser(prog="urban", description="URBAn web UI for TraTrac")
	parser.add_argument("--host", default="127.0.0.1")
	parser.add_argument("--port", type=int, default=8000)
	parser.add_argument(
		"--workspace",
		type=Path,
		default=DEFAULT_WORKSPACE,
		help=f"folder holding one subfolder per project (default: {DEFAULT_WORKSPACE})",
	)
	args = parser.parse_args(argv)
	uvicorn.run(create_app(store=ProjectStore(args.workspace)), host=args.host, port=args.port)


if __name__ == "__main__":
	main()
