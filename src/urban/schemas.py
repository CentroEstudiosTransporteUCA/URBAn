"""Wire types of the HTTP API.

These models are the contract: FastAPI turns them into the OpenAPI schema, and the frontend
generates its TypeScript client from that schema (``frontend/openapi.json``), so the two
sides cannot drift apart silently.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

FieldKind = Literal["path", "string", "number", "integer", "boolean", "string_list"]
JobStatus = Literal["queued", "running", "succeeded", "failed"]

# One run-config value as the form holds it: text, or a number (blank numbers stay "").
ConfigValue = str | float


class FieldSpec(BaseModel):
	name: str
	kind: FieldKind
	required: bool
	default: str | float | bool | None = None


class OperationMeta(BaseModel):
	title: str
	# Absent for ``track``, whose form is the run-config editor rather than a request.
	fields: list[FieldSpec] | None = None


class ConfigMeta(BaseModel):
	defaults: dict[str, dict[str, ConfigValue]]
	detectors: list[str]
	detector_presets: dict[str, dict[str, str]]
	drone_models: list[str]


class Meta(BaseModel):
	operations: dict[str, OperationMeta]
	config: ConfigMeta


class ConfigBody(BaseModel):
	values: dict[str, dict[str, ConfigValue]] = Field(default_factory=dict)


class Problems(BaseModel):
	problems: list[str]


class TomlText(BaseModel):
	toml: str


class JobBody(BaseModel):
	kind: str
	params: dict[str, Any] = Field(default_factory=dict)
	overwrite: bool = False


class JobProgress(BaseModel):
	stage: str
	done: int
	total: int | None
	unit: str
	fraction: float | None
	detail: str


class JobView(BaseModel):
	id: str
	kind: str
	status: JobStatus
	overwrite: bool
	created_at: float
	finished_at: float | None
	progress: JobProgress
	result: dict[str, Any] | None
	problems: list[str]
	output_exists: str | None
	project: str | None = None


class FsEntry(BaseModel):
	name: str
	path: str
	is_dir: bool


class FsListing(BaseModel):
	path: str
	parent: str | None
	entries: list[FsEntry]


# --- Projects: one folder per video, owning every intermediate file ------------------------


class Scale(BaseModel):
	"""How metres-per-pixel is resolved: given directly, or from drone model + altitude/SRT."""

	mode: Literal["meters_per_pixel", "drone"]
	meters_per_pixel: float | None
	drone_model: str | None
	altitude_m: float | None
	srt: str | None


class Zone(BaseModel):
	"""A polygon drawn on ``reference_frame``. Which id applies depends on the zone's kind:
	links carry ``link_id``, lanes ``link_id`` + ``lane_id``; the others only a label."""

	label: str
	reference_frame: int
	vertices: list[list[float]]
	link_id: int | None
	lane_id: int | None

	@field_validator("vertices")
	@classmethod
	def _pairs(cls, value: list[list[float]]) -> list[list[float]]:
		if len(value) < 3 or any(len(v) != 2 for v in value):
			raise ValueError("a zone needs at least three [x, y] vertices")
		return value


class Zones(BaseModel):
	background: list[Zone]  # masks ORB features (moving camera)
	exclusion: list[Zone]  # tracks inside are dropped
	link: list[Zone]
	lane: list[Zone]


class PostprocessOptions(BaseModel):
	pos_noise: float
	jerk: float
	timestep_precision: float
	exclusion_min_fraction: float


class ProjectState(BaseModel):
	"""Everything the operator decides for one video; saved as ``project.json``."""

	name: str
	video: str
	camera: Literal["static", "moving"]
	scale: Scale
	zones: Zones
	# Run-config sections the operator edits: detector, runtime, tracker, window, input.process_fps.
	tracking: dict[str, dict[str, ConfigValue]]
	postprocess: PostprocessOptions


class VideoInfo(BaseModel):
	width: int
	height: int
	fps: float
	total_frames: int


class OverlayInfo(BaseModel):
	"""The rendered overlay video on disk; ``video`` is its size in pixels and cadence."""

	video: VideoInfo | None  # None when the file cannot be opened
	duration_s: float | None
	size_bytes: int
	modified: float  # POSIX seconds; changes on every re-render, so it busts the player's cache


class StepStatus(BaseModel):
	"""Whether each step's output exists on disk (the files are the source of truth)."""

	estimate: bool
	track: bool
	postprocess: bool
	render: bool


class ProjectView(BaseModel):
	id: str
	state: ProjectState
	steps: StepStatus
	video_info: VideoInfo | None  # None when the video cannot be opened
	overlay_info: OverlayInfo | None  # None until the render step has produced a video
	frames: list[int]  # reference frames zones can be drawn on: 0, plus exported anchors
	folder: str
	outputs: dict[str, str]


class ProjectSummary(BaseModel):
	id: str
	name: str
	video: str
	steps: StepStatus


class NewProject(BaseModel):
	name: str
	video: str
