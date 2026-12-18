"""Projects: a folder per video holding the operator's decisions and every derived file.

The UI is the one place a video is processed, so the operator never names an intermediate
file: ``transforms.jsonl``, the anchor frames, the zone JSON files TraTrac's loaders read, the
track record, the ``.trj`` and the overlay all live in the project folder under fixed names.
``project.json`` holds the decisions (camera, scale, drawn zones, settings); each step's
products on disk are the source of truth for whether that step has run.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

import cv2
from shapely.geometry import Polygon as ShapelyPolygon
from tratrac.domain.frame import Frame
from tratrac.infrastructure.video.opencv import OpenCvVideoSource

from urban import runconfig
from urban.schemas import (
	PostprocessOptions,
	OverlayInfo,
	ProjectState,
	ProjectSummary,
	ProjectView,
	Scale,
	StepStatus,
	VideoInfo,
	Zones,
)

# Run-config sections the project stores (paths are derived, never stored).
_TRACKING_SECTIONS = ("detector", "runtime", "tracker", "window")


class ProjectError(Exception):
	"""A project operation the caller can act on; the message is user-presentable."""


class ProjectNotFoundError(ProjectError):
	"""No project with that id."""


@dataclass(frozen=True, slots=True)
class ProjectPaths:
	folder: Path

	@property
	def state(self) -> Path:
		return self.folder / "project.json"

	@property
	def transforms(self) -> Path:
		return self.folder / "transforms.jsonl"

	@property
	def anchors(self) -> Path:
		return self.folder / "anchors"

	@property
	def record(self) -> Path:
		return self.folder / "tracks.parquet"

	@property
	def trj(self) -> Path:
		return self.folder / "trajectories.trj"

	@property
	def smoothed(self) -> Path:
		"""Smoothed record in video pixels: what the renderer draws (the ``.trj`` is in world units)."""
		return self.folder / "smoothed.parquet"

	@property
	def overlay(self) -> Path:
		return self.folder / "overlay.mp4"

	@property
	def cache(self) -> Path:
		return self.folder / ".cache"

	def zone_file(self, kind: str) -> Path:
		return self.folder / f"{kind}_zones.json"


def default_tracking() -> dict[str, dict[str, str | float]]:
	tracking = {s: dict(runconfig.DEFAULTS[s]) for s in _TRACKING_SECTIONS}
	tracking["input"] = {"process_fps": runconfig.DEFAULTS["input"]["process_fps"]}
	return tracking


def slugify(name: str) -> str:
	slug = re.sub(r"[^A-Za-z0-9._-]+", "-", name.strip()).strip("-.")
	if not slug:
		raise ProjectError("Give the project a name.")
	return slug


class ProjectStore:
	def __init__(self, root: Path) -> None:
		self.root = root

	def paths(self, project_id: str) -> ProjectPaths:
		if project_id != slugify(project_id):
			raise ProjectError(f"Invalid project id `{project_id}`.")
		return ProjectPaths(self.root / project_id)

	def create(self, name: str, video: Path) -> ProjectView:
		if not video.is_file():
			raise ProjectError(f"{video} does not exist or is not a file.")
		project_id = slugify(name)
		paths = self.paths(project_id)
		if paths.folder.exists():
			raise ProjectError(f"A project called `{project_id}` already exists.")
		paths.folder.mkdir(parents=True)
		state = ProjectState(
			name=name.strip(),
			video=str(video),
			camera="static",
			scale=Scale(
				mode="meters_per_pixel",
				meters_per_pixel=None,
				drone_model=None,
				altitude_m=None,
				srt=None,
			),
			zones=Zones(background=[], exclusion=[], link=[], lane=[]),
			tracking=default_tracking(),
			postprocess=PostprocessOptions(
				pos_noise=2.0, jerk=20.0, timestep_precision=0.0, exclusion_min_fraction=0.5
			),
		)
		self.save(project_id, state)
		return self.view(project_id)

	def load(self, project_id: str) -> ProjectState:
		paths = self.paths(project_id)
		try:
			return ProjectState.model_validate_json(paths.state.read_text(encoding="utf-8"))
		except FileNotFoundError as exc:
			raise ProjectNotFoundError(f"No project `{project_id}`.") from exc

	def save(self, project_id: str, state: ProjectState) -> None:
		paths = self.paths(project_id)
		paths.folder.mkdir(parents=True, exist_ok=True)
		tmp = paths.state.with_suffix(".json.tmp")
		tmp.write_text(state.model_dump_json(indent=2), encoding="utf-8")
		tmp.replace(paths.state)

	def steps(self, paths: ProjectPaths) -> StepStatus:
		return StepStatus(
			estimate=paths.transforms.is_file(),
			track=paths.record.is_file(),
			postprocess=paths.trj.is_file() and paths.smoothed.is_file(),
			render=paths.overlay.is_file(),
		)

	def list(self) -> list[ProjectSummary]:
		summaries: list[ProjectSummary] = []
		for folder in sorted(self.root.glob("*/project.json")) if self.root.is_dir() else []:
			project_id = folder.parent.name
			try:
				state = self.load(project_id)
			except (ProjectError, ValueError):
				continue  # a hand-edited/corrupt project is skipped, not fatal to the list
			summaries.append(
				ProjectSummary(
					id=project_id,
					name=state.name,
					video=state.video,
					steps=self.steps(self.paths(project_id)),
				)
			)
		return summaries

	def view(self, project_id: str) -> ProjectView:
		state = self.load(project_id)
		paths = self.paths(project_id)
		return ProjectView(
			id=project_id,
			state=state,
			steps=self.steps(paths),
			video_info=video_info(Path(state.video)),
			overlay_info=overlay_info(paths.overlay),
			frames=reference_frames(paths),
			folder=str(paths.folder),
			outputs={
				"transforms": str(paths.transforms),
				"record": str(paths.record),
				"trj": str(paths.trj),
				"overlay": str(paths.overlay),
			},
		)

	def frame_png(self, project_id: str, index: int) -> Path:
		"""A reference frame as a PNG file: an exported anchor, or frame 0 cut from the video."""
		paths = self.paths(project_id)
		anchor = paths.anchors / f"frame_{index}.png"
		if anchor.is_file():
			return anchor
		if index != 0:
			raise ProjectError(f"Frame {index} is not a reference frame of this project.")
		cached = paths.cache / "frame_0.png"
		video = Path(self.load(project_id).video)
		if cached.is_file() and cached.stat().st_mtime >= video.stat().st_mtime:
			return cached
		first = first_frame(video)
		paths.cache.mkdir(parents=True, exist_ok=True)
		if not cv2.imwrite(str(cached), first.pixels):
			raise ProjectError("Could not write the reference frame.")
		return cached


def overlay_info(overlay: Path) -> OverlayInfo | None:
	try:
		stat = overlay.stat()
	except OSError:
		return None
	info = video_info(overlay)
	duration = info.total_frames / info.fps if info and info.fps > 0 else None
	return OverlayInfo(
		video=info, duration_s=duration, size_bytes=stat.st_size, modified=stat.st_mtime
	)


def video_info(video: Path) -> VideoInfo | None:
	try:
		with OpenCvVideoSource(video) as source:
			m = source.metadata
			return VideoInfo(width=m.width, height=m.height, fps=m.fps, total_frames=m.total_frames)
	except (ValueError, OSError):
		return None


def first_frame(video: Path) -> Frame:
	try:
		with OpenCvVideoSource(video) as source:
			return next(source.frames())
	except (ValueError, OSError, StopIteration) as exc:
		raise ProjectError(f"Cannot read a frame from {video}.") from exc


def reference_frames(paths: ProjectPaths) -> list[int]:
	anchors = (
		sorted(
			int(m.group(1))
			for p in paths.anchors.glob("frame_*.png")
			if (m := re.fullmatch(r"frame_(\d+)\.png", p.name))
		)
		if paths.anchors.is_dir()
		else []
	)
	return sorted({0, *anchors})


def write_zone_files(state: ProjectState, paths: ProjectPaths) -> None:
	"""Serialise the drawn zones in the JSON schemas TraTrac's loaders read.

	A kind with no zones has its file removed, so a stale file from an earlier edit can never
	leak into a run.
	"""

	def entry(
		zone_fields: dict[str, object], zone_vertices: list[list[float]], frame: int
	) -> dict[str, object]:
		return {
			**zone_fields,
			"reference_frame": frame,
			"vertices": [list(v) for v in zone_vertices],
		}

	documents: dict[str, tuple[str, list[dict[str, object]]]] = {
		"background": (
			"background_zones",
			[
				entry({"label": z.label}, z.vertices, z.reference_frame)
				for z in state.zones.background
			],
		),
		"exclusion": (
			"exclusion_zones",
			[
				entry({"label": z.label}, z.vertices, z.reference_frame)
				for z in state.zones.exclusion
			],
		),
		"link": (
			"link_zones",
			[
				entry({"link_id": z.link_id}, z.vertices, z.reference_frame)
				for z in state.zones.link
			],
		),
		"lane": (
			"lane_zones",
			[
				entry({"link_id": z.link_id, "lane_id": z.lane_id}, z.vertices, z.reference_frame)
				for z in state.zones.lane
			],
		),
	}
	for kind, (key, zones) in documents.items():
		path = paths.zone_file(kind)
		if zones:
			path.write_text(json.dumps({key: zones}, indent=2), encoding="utf-8")
		else:
			path.unlink(missing_ok=True)


# A lane may poke at most this share of its own area past its link (rounding / snapping slack).
_LANE_OUTSIDE_TOLERANCE = 0.05


def road_network_problems(state: ProjectState) -> list[str]:
	"""Rules the editor enforces, re-checked on the server: links and lanes are uniquely
	numbered, and every lane lies inside the link it names (on the same reference frame)."""
	zones = state.zones
	problems: list[str] = []
	link_ids = [z.link_id for z in zones.link]
	if any(i is None or i < 1 for i in link_ids):
		problems.append("Every link needs an id of 1 or more.")
	for dup in sorted({i for i in link_ids if i is not None and link_ids.count(i) > 1}):
		problems.append(f"Link id {dup} is used by more than one link.")
	seen: set[tuple[int | None, int | None]] = set()
	for lane in zones.lane:
		label = f"Lane {lane.lane_id} of link {lane.link_id}"
		if lane.lane_id is None or not 1 <= lane.lane_id <= 255:
			problems.append(f"{label} needs a lane id from 1 to 255.")
		if (lane.link_id, lane.lane_id) in seen:
			problems.append(f"{label} is defined twice.")
		seen.add((lane.link_id, lane.lane_id))
		parents = [
			link
			for link in zones.link
			if link.link_id == lane.link_id and link.reference_frame == lane.reference_frame
		]
		if not parents:
			problems.append(f"{label} has no link {lane.link_id} on frame {lane.reference_frame}.")
			continue
		shape = ShapelyPolygon(lane.vertices).buffer(0)
		link_shape = ShapelyPolygon(parents[0].vertices).buffer(2.0)
		if shape.area and shape.difference(link_shape).area / shape.area > _LANE_OUTSIDE_TOLERANCE:
			problems.append(f"{label} extends outside its link.")
	return problems
