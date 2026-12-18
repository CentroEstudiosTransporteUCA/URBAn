"""Run-config editing: UI defaults, TOML serialisation, and validation.

TraTrac deliberately has no defaults, so this adapter supplies them (the values of
``tratrac.example.toml``) and always writes a complete, explicit file. Validation is not
reimplemented: ``RunConfig.resolve`` plus ``static_run_problems`` are the same two layers
``tratrac --check`` aggregates, so ``application/config.py`` stays the single source of truth.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from tratrac.application.config import ConfigError, DetectorChoice, RunConfig
from tratrac.operations.tracking import static_run_problems

SECTIONS = ("input", "detector", "runtime", "tracker", "export", "window", "run")

DEFAULTS: dict[str, dict[str, Any]] = {
	"input": {"video": "", "process_fps": 0.0, "transforms_in": ""},
	"detector": {
		"name": DetectorChoice.YOLOV8_VISDRONE.value,
		"checkpoint": "Mahadih534/YoloV8-VisDrone",
		"conf": 0.25,
		"filename": "visDrone.pt",
	},
	"runtime": {"device": "cpu"},
	"tracker": {"det_thresh": 0.1},
	"export": {"out": ""},
	"window": {"start": "", "end": ""},
	"run": {"timing_csv": ""},
}

# Checkpoint/filename pre-filled when the operator switches detector (spec: "precargar según name").
DETECTOR_PRESETS: dict[str, dict[str, str]] = {
	"yolov8_visdrone": {"checkpoint": "Mahadih534/YoloV8-VisDrone", "filename": "visDrone.pt"},
	"rt_detr": {"checkpoint": "PekingU/rtdetr_r18vd", "filename": "unused.pt"},
	"yolo_obb": {"checkpoint": "", "filename": "unused.pt"},
}


def detector_names() -> list[str]:
	return [choice.value for choice in DetectorChoice]


def normalise(values: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
	"""Overlay the UI's partial values on ``DEFAULTS`` so the file is always complete.

	Unknown sections/keys are kept as given: ``RunConfig.resolve`` rejects them with its own
	wording, which is the message the operator should see.
	"""
	merged: dict[str, dict[str, Any]] = {name: dict(keys) for name, keys in DEFAULTS.items()}
	for section, keys in values.items():
		if isinstance(keys, Mapping):
			merged.setdefault(section, {}).update(keys)
		else:
			merged[section] = keys
	return merged


def resolve(values: Mapping[str, Any]) -> RunConfig:
	"""Resolve the form values into a ``RunConfig``; raises ``ConfigError`` listing every problem."""
	return RunConfig.resolve(normalise(values), {})


def check(values: Mapping[str, Any]) -> list[str]:
	"""Every problem with ``values`` (schema first, then the filesystem guards); ``[]`` = valid."""
	try:
		run = resolve(values)
	except ConfigError as exc:
		return list(exc.problems)
	return static_run_problems(run)


def to_toml(values: Mapping[str, Any]) -> str:
	"""Serialise to the TOML ``tratrac --config`` reads. Every key is written, none omitted."""
	merged = normalise(values)
	lines: list[str] = []
	for section in (*SECTIONS, *(s for s in merged if s not in SECTIONS)):
		table = merged.get(section)
		if not isinstance(table, dict):
			continue
		lines.append(f"[{section}]")
		lines.extend(f"{key} = {_toml_value(value)}" for key, value in table.items())
		lines.append("")
	return "\n".join(lines)


def _toml_value(value: Any) -> str:
	if isinstance(value, bool):
		return "true" if value else "false"
	if isinstance(value, int | float):
		return repr(float(value)) if isinstance(value, float) else str(value)
	# A JSON string literal is a valid TOML basic string (same escapes), including unicode.
	return json.dumps(str(value), ensure_ascii=False)
