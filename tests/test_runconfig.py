from __future__ import annotations

import tomllib
from pathlib import Path

from urban import runconfig


def _valid(tmp_path: Path) -> dict[str, dict[str, object]]:
	video = tmp_path / "v.mp4"
	transforms = tmp_path / "t.jsonl"
	video.touch()
	transforms.touch()
	return {
		"input": {"video": str(video), "transforms_in": str(transforms)},
		"export": {"out": str(tmp_path / "out.parquet")},
	}


def test_defaults_alone_report_the_missing_paths() -> None:
	problems = runconfig.check({})
	assert problems  # video / transforms_in / export.out are blank


def test_defaults_plus_paths_validate(tmp_path: Path) -> None:
	assert runconfig.check(_valid(tmp_path)) == []


def test_toml_round_trips_through_tratracs_resolver(tmp_path: Path) -> None:
	values = _valid(tmp_path)
	values["window"] = {"start": "00:05", "end": "01:00"}
	parsed = tomllib.loads(runconfig.to_toml(values))
	assert set(parsed) == set(runconfig.SECTIONS)  # nothing omitted
	run = runconfig.resolve(parsed)
	assert run.window.start_seconds == 5.0
	assert run.window.end_seconds == 60.0


def test_resolver_problems_are_surfaced_verbatim(tmp_path: Path) -> None:
	values = _valid(tmp_path)
	values["detector"] = {"conf": 3}
	assert any("conf" in p for p in runconfig.check(values))


def test_missing_input_file_is_a_static_problem(tmp_path: Path) -> None:
	values = _valid(tmp_path)
	values["input"] = {
		"video": str(tmp_path / "nope.mp4"),
		"transforms_in": str(tmp_path / "t.jsonl"),
	}
	assert any("does not exist" in p for p in runconfig.check(values))
