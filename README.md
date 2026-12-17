# URBAn

Web UI for [TraTrac](../TraTrac), the trajectory-extraction engine. URBAn is a second
*driving adapter* next to TraTrac's Typer CLIs: it imports `tratrac.operations`
(`estimate_transforms`, `fit_projection`, `run_tracking`, `postprocess_record`,
`render_overlay`) in-process — no shell, no CLI parsing — and adds only what a UI needs:
JSON ↔ request coercion, a one-at-a-time background job queue, progress snapshots, HTTP.

```
frontend (React + shadcn/ui, `frontend/`) ──HTTP──▶ urban.api ──▶ urban.jobs ──thread──▶ tratrac.operations.*
                                   ▲                         │
                         urban.progress ◀── ProgressEvents ──┘
```

## Run

Needs a sibling `../TraTrac` checkout (consumed as an editable path dependency).

```bash
nix develop                        # uv, python 3.12, node 22, pnpm (+ the shared libs wheels need on NixOS)
uv sync
(cd frontend && pnpm install && pnpm build)
uv run urban                       # http://127.0.0.1:8000 - serves the built frontend + the API
```

Frontend development: `uv run urban --port 8123` in one shell, `cd frontend && pnpm dev` in another (Vite proxies `/api`).

Tabs follow the pipeline: **Preprocess** (estimate → project) → **Track** → **Postprocess**
→ **Render**. The Track tab is the run-config editor from
[`docs/config_editor_spec.md`](docs/config_editor_spec.md): defaults come from this adapter,
validation from TraTrac's own `RunConfig.resolve`, and the exact `run.toml` is saved next to
the track record. The other tabs' forms are generated from TraTrac's request dataclasses, so
new request fields appear without changes here.

```bash
uv run pytest && uv run ruff check && uv run mypy      # backend
(cd frontend && pnpm test && pnpm build)                # zone rules + typecheck
```

## Notes

- The server binds to `127.0.0.1`; it reads/writes any path as its user, so don't expose it
  without putting auth in front.
- Torch is pinned to the CPU index in `pyproject.toml` (uv sources aren't inherited from
  TraTrac); edit it for CUDA.
- Not done yet: a server-side file picker (paths are typed), job cancellation, interactive
  zone/anchor drawing for the preprocess/postprocess JSON inputs.
- TraTrac is GPL-3.0 with AGPL deps (boxmot/ultralytics): offering this over a network
  triggers AGPL's network clause (see TraTrac's `DEPLOYMENT.md`).

## API contract

The wire types live in `src/urban/schemas.py`. The frontend never hand-writes them: its types
and client (`frontend/src/lib/api-types.ts`, used through `openapi-fetch`) are generated from
FastAPI's OpenAPI schema. After changing an endpoint or schema:

```bash
uv run python -m urban.openapi frontend/openapi.json
(cd frontend && pnpm gen:api && pnpm build)   # tsc fails where the UI no longer fits the API
```

`tests/test_openapi.py` fails if `frontend/openapi.json` is stale. The generator runs through
`pnpm dlx` with its own TypeScript 5, because `openapi-typescript` needs the TS 5 compiler API
and the app itself is on TS 7.
