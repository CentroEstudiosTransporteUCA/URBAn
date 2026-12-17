"""The catalogue of TraTrac operations this UI can launch, and JSON -> request coercion.

Request value objects are introspected (``dataclasses.fields`` + type hints) instead of
being re-declared here, so a field added to a TraTrac request shows up in the UI's forms
and is accepted by the API with no change in this repo -- the same drift-prevention
argument TraTrac makes for its config schema.
"""

from __future__ import annotations

import dataclasses
import types
import typing
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from tratrac.application.config import ConfigError
from tratrac.calibration.drone_specs import known_models
from tratrac.domain.ports import ProgressReporter
from tratrac.operations.errors import OperationError
from tratrac.operations.postprocessing import PostprocessRequest, postprocess_record
from tratrac.operations.preprocessing import (
	EstimateRequest,
	ProjectRequest,
	estimate_transforms,
	fit_projection,
)
from tratrac.operations.rendering import RenderRequest, render_overlay
from tratrac.operations.tracking import run_tracking

from urban import runconfig


class InvalidRequestError(Exception):
	"""The submitted parameters cannot be turned into a request. Carries every problem."""

	def __init__(self, problems: list[str]) -> None:
		self.problems = problems
		super().__init__("; ".join(problems))


@dataclass(frozen=True, slots=True)
class FieldSpec:
	name: str
	kind: str  # "path" | "string" | "number" | "integer" | "boolean" | "string_list"
	required: bool
	default: Any


Runner = Callable[[Mapping[str, Any], ProgressReporter, bool], Any]


@dataclass(frozen=True, slots=True)
class Operation:
	"""One launchable operation. ``runner`` gets (params, reporter, overwrite)."""

	kind: str
	title: str
	runner: Runner
	request: type | None  # the TraTrac request dataclass; ``None`` for the tracking config form


def _kind_of(hint: Any) -> str:
	args = [a for a in typing.get_args(hint) if a is not type(None)]
	base = args[0] if args and typing.get_origin(hint) in (types.UnionType, typing.Union) else hint
	if base is Path:
		return "path"
	if base is bool:
		return "boolean"
	if base is int:
		return "integer"
	if base is float:
		return "number"
	if typing.get_origin(base) is frozenset:
		return "string_list"
	return "string"


def fields_of(request: type) -> list[FieldSpec]:
	hints = typing.get_type_hints(request)
	specs: list[FieldSpec] = []
	for f in dataclasses.fields(request):
		has_default = f.default is not dataclasses.MISSING
		# `overwrite` is the run action's checkbox, not a form field (spec principle 3).
		if f.name == "overwrite":
			continue
		specs.append(
			FieldSpec(
				name=f.name,
				kind=_kind_of(hints[f.name]),
				required=not has_default,
				default=f.default if has_default else None,
			)
		)
	return specs


def build_request[R](request: type[R], params: Mapping[str, Any], *, overwrite: bool) -> R:
	"""Coerce JSON ``params`` into ``request``. Blank optional values mean "not given"."""
	specs = {spec.name: spec for spec in fields_of(request)}
	problems = [f"unknown parameter `{key}`." for key in params if key not in specs]
	kwargs: dict[str, Any] = {}
	for name, spec in specs.items():
		raw = params.get(name)
		if raw is None or raw == "" or raw == []:
			if spec.required:
				problems.append(f"`{name}` is required.")
			continue
		try:
			kwargs[name] = _coerce(spec.kind, raw)
		except (TypeError, ValueError):
			problems.append(f"`{name}` must be a {spec.kind.replace('_', ' ')}.")
	if problems:
		raise InvalidRequestError(problems)
	if "overwrite" in {f.name for f in dataclasses.fields(request)}:  # type: ignore[arg-type]
		kwargs["overwrite"] = overwrite
	return request(**kwargs)


def _coerce(kind: str, raw: Any) -> Any:
	if kind == "path":
		return Path(str(raw)).expanduser()
	if kind == "integer":
		return int(raw)
	if kind == "number":
		return float(raw)
	if kind == "boolean":
		return bool(raw)
	if kind == "string_list":
		return frozenset(str(item) for item in raw)
	return str(raw)


def to_jsonable(value: Any) -> Any:
	"""Result value objects -> plain JSON (paths as strings, tuples as lists)."""
	if dataclasses.is_dataclass(value) and not isinstance(value, type):
		return {f.name: to_jsonable(getattr(value, f.name)) for f in dataclasses.fields(value)}
	if isinstance(value, Path):
		return str(value)
	if isinstance(value, list | tuple | set | frozenset):
		return [to_jsonable(item) for item in value]
	return value


def _simple(request: type, call: Callable[..., Any], *, takes_reporter: bool = True) -> Runner:
	def run(params: Mapping[str, Any], reporter: ProgressReporter, overwrite: bool) -> Any:
		req: Any = build_request(request, params, overwrite=overwrite)
		return call(req, reporter=reporter) if takes_reporter else call(req)

	return run


def _track(params: Mapping[str, Any], reporter: ProgressReporter, overwrite: bool) -> Any:
	"""``params`` is the run-config form (``{"input": {...}, ...}``), not a request object."""
	try:
		run = runconfig.resolve(params)
	except ConfigError as exc:
		raise InvalidRequestError(list(exc.problems)) from exc
	result = run_tracking(run, reporter=reporter, overwrite=overwrite)
	# Persist the exact config next to the record it produced: a run stays reconstructable
	# from its file, which is the guarantee TraTrac's config exists to give.
	config_path = result.record_path.with_suffix(".run.toml")
	config_path.write_text(runconfig.to_toml(params), encoding="utf-8")
	return {
		"frames_processed": result.frames_processed,
		"record_path": str(result.record_path),
		"config_path": str(config_path),
	}


OPERATIONS: dict[str, Operation] = {
	op.kind: op
	for op in (
		Operation(
			"estimate",
			"Preprocess: estimate scale & ego-motion",
			_simple(EstimateRequest, estimate_transforms),
			EstimateRequest,
		),
		Operation(
			"project",
			"Preprocess: fit world projection",
			_simple(ProjectRequest, fit_projection, takes_reporter=False),
			ProjectRequest,
		),
		Operation("track", "Track: detect & track vehicles", _track, None),
		Operation(
			"postprocess",
			"Postprocess: smooth into .trj",
			_simple(PostprocessRequest, postprocess_record),
			PostprocessRequest,
		),
		Operation(
			"render",
			"Render: overlay trajectories on video",
			_simple(RenderRequest, render_overlay),
			RenderRequest,
		),
	)
}


def describe() -> dict[str, Any]:
	"""What the frontend needs to draw its forms."""
	operations: dict[str, Any] = {}
	for kind, op in OPERATIONS.items():
		entry: dict[str, Any] = {"title": op.title}
		if op.request is not None:
			entry["fields"] = [dataclasses.asdict(spec) for spec in fields_of(op.request)]
		operations[kind] = entry
	return {
		"operations": operations,
		"config": {
			"defaults": runconfig.DEFAULTS,
			"detectors": runconfig.detector_names(),
			"detector_presets": runconfig.DETECTOR_PRESETS,
			"drone_models": sorted(known_models()),
		},
	}


__all__ = [
	"OPERATIONS",
	"InvalidRequestError",
	"OperationError",
	"build_request",
	"describe",
	"to_jsonable",
]
