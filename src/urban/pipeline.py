"""Project -> operation parameters.

Each step reads the operator's decisions from the project and the previous steps' products
from its folder, and names every file itself. Re-running a step replaces its own outputs
(they are derived files the project owns), so these jobs always overwrite.
"""

from __future__ import annotations

import shutil
from typing import Any

from urban.operations import InvalidRequestError
from urban.projects import ProjectStore, road_network_problems, write_zone_files

STEPS = ("estimate", "track", "postprocess", "render")


def build_step(store: ProjectStore, project_id: str, step: str) -> tuple[str, dict[str, Any]]:
	"""``(operation kind, params)`` for ``step``; raises ``InvalidRequestError`` when the
	project is not ready for it (the message says what to do first)."""
	if step not in STEPS:
		raise InvalidRequestError([f"unknown step `{step}`."])
	state = store.load(project_id)
	paths = store.paths(project_id)
	problems: list[str] = []

	if step == "estimate":
		params: dict[str, Any] = {"video": state.video, "out": str(paths.transforms)}
		scale = state.scale
		if scale.mode == "meters_per_pixel":
			if not scale.meters_per_pixel:
				problems.append("Set the scale (metres per pixel) first.")
			params["meters_per_pixel"] = scale.meters_per_pixel
		else:
			if not scale.drone_model:
				problems.append("Choose the drone model.")
			if not (scale.altitude_m or scale.srt):
				problems.append("Give the flight altitude or the .SRT file.")
			params.update(drone_model=scale.drone_model, altitude_m=scale.altitude_m, srt=scale.srt)
		if state.camera == "moving":
			if not state.zones.background:
				problems.append(
					"A moving camera needs at least one background zone: draw the static ground "
					"the motion should be tracked from."
				)
			write_zone_files(state, paths)
			params["background_zones"] = str(paths.zone_file("background"))
			params["anchors_dir"] = str(paths.anchors)
		else:
			# A static camera has frame 0 as its only reference; drop anchors of an earlier run.
			shutil.rmtree(paths.anchors, ignore_errors=True)
		return _ready("estimate", params, problems)

	if step == "track":
		if not paths.transforms.is_file():
			problems.append("Estimate scale & motion first.")
		config = {section: dict(values) for section, values in state.tracking.items()}
		config.setdefault("input", {}).update(
			video=state.video, transforms_in=str(paths.transforms)
		)
		config["export"] = {"out": str(paths.record)}
		config["run"] = {"timing_csv": ""}
		return _ready("track", config, problems)

	if step == "postprocess":
		if not paths.record.is_file():
			problems.append("Track the video first.")
		problems.extend(road_network_problems(state))
		write_zone_files(state, paths)
		opts = state.postprocess
		params = {
			"tracks": str(paths.record),
			"transforms": str(paths.transforms),
			"out": str(paths.trj),
			"smoothed_record": str(paths.smoothed),
			"pos_noise": opts.pos_noise,
			"jerk": opts.jerk,
			"timestep_precision": opts.timestep_precision,
			"exclusion_min_fraction": opts.exclusion_min_fraction,
		}
		for kind, key in (
			("exclusion", "exclusion_zones"),
			("link", "link_zones"),
			("lane", "lane_zones"),
		):
			if getattr(state.zones, kind):
				params[key] = str(paths.zone_file(kind))
		return _ready("postprocess", params, problems)

	if not paths.smoothed.is_file():
		problems.append("Run Postprocess first.")
	params = {
		"video": state.video,
		"smoothed_record": str(paths.smoothed),
		"out": str(paths.overlay),
		"transforms": str(paths.transforms),
	}
	return _ready("render", params, problems)


def _ready(kind: str, params: dict[str, Any], problems: list[str]) -> tuple[str, dict[str, Any]]:
	if problems:
		raise InvalidRequestError(problems)
	return kind, params
