# URBAn Documentation

URBAn is the civil-engineer-facing UI for TraTrac (the trajectory-extraction engine) and,
eventually, FloCo (the flow counter). The app is a Python web UI that calls TraTrac as a library (`tratrac.operations`), not a Tauri
client shelling out to the CLI — see the repo README. The docs below predate that decision;
the config-editor spec still describes the Track tab, except where it says "Tauri" or
"invoca por shell" (the validation authority is now `RunConfig.resolve` called in-process).

- [`config_editor_spec.md`](config_editor_spec.md) — spec for the run-config editor screen:
  a Tauri client that generates a `run.toml` for TraTrac and launches `tratrac --config`.
  Written from TraTrac's `application/config.py` schema (the `RunConfig` resolver) — that
  schema is the source of truth; this doc is a UI spec on top of it, not a duplicate of it.
  References TraTrac's `src/tratrac/cli.py` module docstring for the `tratrac --check --json`
  contract this editor validates against.

Feature tracking and status live in
[GitHub Issues](https://github.com/CentroEstudiosTransporteUCA/URBAn/issues) and the org's
[Traffic Analysis Pipeline project board](https://github.com/orgs/CentroEstudiosTransporteUCA/projects/1),
not in a checklist here.
