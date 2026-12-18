"""HTTP adapter: typed JSON endpoints plus the built frontend."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from urban import runconfig
from urban.jobs import JobManager
from urban.operations import InvalidRequestError, describe
from urban.pipeline import build_step
from urban.projects import ProjectError, ProjectNotFoundError, ProjectStore
from urban.schemas import (
	ConfigBody,
	FsEntry,
	FsListing,
	JobBody,
	JobView,
	Meta,
	NewProject,
	Problems,
	ProjectState,
	ProjectSummary,
	ProjectView,
	TomlText,
)

# The built frontend: bundled into the package for releases, else the dev checkout's build.
_PACKAGED = Path(__file__).parent / "web"
WEB_DIR = _PACKAGED if _PACKAGED.is_dir() else Path(__file__).parents[2] / "frontend" / "dist"
DEFAULT_WORKSPACE = Path.home() / "URBAn"


def create_app(jobs: JobManager | None = None, store: ProjectStore | None = None) -> FastAPI:
	manager = jobs or JobManager()
	projects = store or ProjectStore(DEFAULT_WORKSPACE)

	@asynccontextmanager
	async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
		yield
		manager.shutdown()

	app = FastAPI(title="URBAn", lifespan=lifespan)

	@app.get("/api/meta", operation_id="getMeta")
	def meta() -> Meta:
		return Meta.model_validate(describe())

	@app.post("/api/config/validate", operation_id="validateConfig")
	def validate(body: ConfigBody) -> Problems:
		return Problems(problems=runconfig.check(body.values))

	@app.post("/api/config/toml", operation_id="renderToml")
	def toml(body: ConfigBody) -> TomlText:
		return TomlText(toml=runconfig.to_toml(body.values))

	@app.post(
		"/api/jobs",
		status_code=202,
		operation_id="submitJob",
		responses={422: {"model": Problems, "description": "The request was rejected up front"}},
	)
	def submit(body: JobBody) -> JobView:
		try:
			job = manager.submit(body.kind, body.params, overwrite=body.overwrite)
		except InvalidRequestError as exc:
			return JSONResponse(status_code=422, content={"problems": exc.problems})  # type: ignore[return-value]
		return JobView.model_validate(job.to_json())

	@app.get("/api/jobs", operation_id="listJobs")
	def list_jobs() -> list[JobView]:
		return [JobView.model_validate(job.to_json()) for job in manager.list()]

	@app.get("/api/jobs/{job_id}", operation_id="getJob")
	def get_job(job_id: str) -> JobView:
		job = manager.get(job_id)
		if job is None:
			raise HTTPException(status_code=404, detail="no such job")
		return JobView.model_validate(job.to_json())

	@app.get("/api/fs", operation_id="browseFs")
	def browse(path: str = "~") -> FsListing:
		"""One directory level, for the frontend's file picker."""
		try:
			target = Path(path).expanduser().resolve()
			children = sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
		except (OSError, RuntimeError) as exc:
			raise HTTPException(status_code=404, detail=str(exc)) from exc
		return FsListing(
			path=str(target),
			parent=str(target.parent) if target.parent != target else None,
			entries=[
				FsEntry(name=c.name, path=str(c), is_dir=c.is_dir())
				for c in children
				if not c.name.startswith(".")
			],
		)

	def project_call[T](fn: Callable[[], T]) -> T:
		try:
			return fn()
		except ProjectNotFoundError as exc:
			raise HTTPException(status_code=404, detail=str(exc)) from exc
		except ProjectError as exc:
			raise HTTPException(status_code=422, detail=str(exc)) from exc

	@app.get("/api/projects", operation_id="listProjects")
	def list_projects() -> list[ProjectSummary]:
		return projects.list()

	@app.post("/api/projects", status_code=201, operation_id="createProject")
	def create_project(body: NewProject) -> ProjectView:
		return project_call(lambda: projects.create(body.name, Path(body.video).expanduser()))

	@app.get("/api/projects/{project_id}", operation_id="getProject")
	def get_project(project_id: str) -> ProjectView:
		return project_call(lambda: projects.view(project_id))

	@app.put("/api/projects/{project_id}", operation_id="saveProject")
	def save_project(project_id: str, state: ProjectState) -> ProjectView:
		def save() -> ProjectView:
			projects.load(project_id)  # 404 for an unknown project, never a silent create
			projects.save(project_id, state)
			return projects.view(project_id)

		return project_call(save)

	@app.get("/api/projects/{project_id}/frames/{index}", operation_id="getFrame")
	def get_frame(project_id: str, index: int) -> FileResponse:
		path = project_call(lambda: projects.frame_png(project_id, index))
		return FileResponse(path, media_type="image/png")

	@app.get("/api/projects/{project_id}/overlay", operation_id="getOverlay")
	def get_overlay(project_id: str) -> FileResponse:
		"""The rendered overlay video; FileResponse honours Range so the player can seek."""
		path = project_call(lambda: projects.paths(project_id)).overlay
		if not path.is_file():
			raise HTTPException(status_code=404, detail="This project has no rendered video yet.")
		return FileResponse(path, media_type="video/mp4")

	@app.get("/api/projects/{project_id}/download/{kind}", operation_id="downloadOutput")
	def download(project_id: str, kind: Literal["trj", "overlay"]) -> FileResponse:
		"""A finished deliverable as an attachment, named after the project."""
		paths = project_call(lambda: projects.paths(project_id))
		path = paths.trj if kind == "trj" else paths.overlay
		if not path.is_file():
			raise HTTPException(status_code=404, detail=f"This project has no {kind} output yet.")
		return FileResponse(path, filename=f"{project_id}{path.suffix}")

	@app.post(
		"/api/projects/{project_id}/steps/{step}",
		status_code=202,
		operation_id="runStep",
		responses={
			422: {"model": Problems, "description": "The project is not ready for this step"}
		},
	)
	def run_step(project_id: str, step: str) -> JobView:
		try:
			kind, params = project_call(lambda: build_step(projects, project_id, step))
			job = manager.submit(kind, params, overwrite=True, project=project_id)
		except InvalidRequestError as exc:
			return JSONResponse(status_code=422, content={"problems": exc.problems})  # type: ignore[return-value]
		return JobView.model_validate(job.to_json())

	if WEB_DIR.is_dir():
		# Mounted last so it never shadows /api; html=True serves index.html at "/".
		app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
	return app
