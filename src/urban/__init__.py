"""URBAn: a web UI adapter over the TraTrac library.

TraTrac's ``tratrac.operations`` package is its driving-port layer (one request/result
function per user-facing operation). This package is a second driving adapter next to
TraTrac's Typer CLIs: it owns only what is specific to a web UI (JSON <-> request
coercion, background jobs, progress snapshots, HTTP) and calls those functions in-process,
never through a shell.
"""
