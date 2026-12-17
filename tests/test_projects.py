from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from tratrac.infrastructure.background.json import load_background_zones
from tratrac.infrastructure.exclusion.json import load_exclusion_zones
from tratrac.infrastructure.road_graph.json import load_lane_zones, load_link_zones

from urban.projects import ProjectStore, write_zone_files
from urban.schemas import Zone


def _zone(vertices: list[list[float]], label: str = "") -> dict[str, Any]:
	return {
		"label": label,
		"reference_frame": 0,
		"vertices": vertices,
		"link_id": None,
		"lane_id": None,
	}


def _make(client: TestClient, video: Path, name: str = "Corner 1") -> dict[str, Any]:
	res = client.post("/api/projects", json={"name": name, "video": str(video)})
	assert res.status_code == 201, res.text
	return res.json()  # type: ignore[no-any-return]


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
	for _ in range(100):
		job: dict[str, Any] = client.get(f"/api/jobs/{job_id}").json()
		if job["status"] in ("succeeded", "failed"):
			return job
		time.sleep(0.1)
	raise AssertionError("job did not finish")


def test_create_lists_and_reports_video_info(client: TestClient, tiny_video: Path) -> None:
	project = _make(client, tiny_video)
	assert project["id"] == "Corner-1"
	assert project["video_info"]["width"] == 64
	assert project["frames"] == [0]
	assert not any(project["steps"].values())
	assert [p["id"] for p in client.get("/api/projects").json()] == ["Corner-1"]


def test_duplicate_and_missing_video_are_rejected(
	client: TestClient, tiny_video: Path, tmp_path: Path
) -> None:
	_make(client, tiny_video)
	assert (
		client.post(
			"/api/projects", json={"name": "Corner 1", "video": str(tiny_video)}
		).status_code
		== 422
	)
	assert (
		client.post(
			"/api/projects", json={"name": "x", "video": str(tmp_path / "no.mp4")}
		).status_code
		== 422
	)
	assert client.get("/api/projects/nope").status_code == 404


def test_reference_frame_zero_is_served_as_png(client: TestClient, tiny_video: Path) -> None:
	_make(client, tiny_video)
	res = client.get("/api/projects/Corner-1/frames/0")
	assert res.status_code == 200
	assert res.content.startswith(b"\x89PNG")
	assert client.get("/api/projects/Corner-1/frames/7").status_code == 422


def test_save_round_trips_zones(client: TestClient, tiny_video: Path) -> None:
	project = _make(client, tiny_video)
	state = project["state"]
	state["zones"]["exclusion"] = [_zone([[1, 1], [9, 1], [9, 9]], label="lot")]
	saved = client.put("/api/projects/Corner-1", json=state).json()
	assert saved["state"]["zones"]["exclusion"][0]["label"] == "lot"
	assert client.get("/api/projects/Corner-1").json()["state"] == saved["state"]
	assert client.put("/api/projects/nope", json=state).status_code == 404


def test_zone_files_load_through_tratracs_own_loaders(
	store: ProjectStore, tiny_video: Path
) -> None:
	view = store.create("p", tiny_video)
	state = view.state
	tri = [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0]]
	state.zones.background = [
		Zone(label="", reference_frame=0, vertices=tri, link_id=None, lane_id=None)
	]
	state.zones.exclusion = [
		Zone(label="lot", reference_frame=0, vertices=tri, link_id=None, lane_id=None)
	]
	state.zones.link = [Zone(label="", reference_frame=0, vertices=tri, link_id=1, lane_id=None)]
	state.zones.lane = [Zone(label="", reference_frame=0, vertices=tri, link_id=1, lane_id=2)]
	paths = store.paths("p")
	write_zone_files(state, paths)
	assert len(load_background_zones(paths.zone_file("background")).zones) == 1
	assert len(load_exclusion_zones(paths.zone_file("exclusion")).zones) == 1
	assert load_link_zones(paths.zone_file("link"))
	assert load_lane_zones(paths.zone_file("lane"))
	state.zones.exclusion = []
	write_zone_files(state, paths)
	assert not paths.zone_file("exclusion").exists()  # no stale file survives an edit


def test_steps_report_what_is_missing(client: TestClient, tiny_video: Path) -> None:
	_make(client, tiny_video)
	for step, hint in (
		("estimate", "scale"),
		("track", "Estimate"),
		("postprocess", "Track"),
		("render", "Postprocess"),
	):
		res = client.post(f"/api/projects/Corner-1/steps/{step}")
		assert res.status_code == 422, step
		assert any(hint in p for p in res.json()["problems"]), step


def test_moving_camera_needs_background_zones(client: TestClient, tiny_video: Path) -> None:
	state = _make(client, tiny_video)["state"]
	state.update(camera="moving")
	state["scale"]["meters_per_pixel"] = 0.05
	client.put("/api/projects/Corner-1", json=state)
	res = client.post("/api/projects/Corner-1/steps/estimate")
	assert res.status_code == 422
	assert any("background zone" in p for p in res.json()["problems"])


def test_estimate_step_uses_project_files(client: TestClient, tiny_video: Path) -> None:
	state = _make(client, tiny_video)["state"]
	state["scale"]["meters_per_pixel"] = 0.05
	client.put("/api/projects/Corner-1", json=state)
	job = client.post("/api/projects/Corner-1/steps/estimate").json()
	assert job["project"] == "Corner-1"
	done = _wait(client, job["id"])
	assert done["status"] == "succeeded", done["problems"]
	assert client.get("/api/projects/Corner-1").json()["steps"]["estimate"] is True
	# Re-running replaces the project's own output instead of failing on "already exists".
	again = client.post("/api/projects/Corner-1/steps/estimate").json()
	assert _wait(client, again["id"])["status"] == "succeeded"


def test_moving_camera_exports_anchor_frames(client: TestClient, tiny_video: Path) -> None:
	state = _make(client, tiny_video)["state"]
	state.update(camera="moving")
	state["scale"]["meters_per_pixel"] = 0.05
	state["zones"]["background"] = [_zone([[0, 0], [60, 0], [60, 40], [0, 40]])]
	client.put("/api/projects/Corner-1", json=state)
	done = _wait(client, client.post("/api/projects/Corner-1/steps/estimate").json()["id"])
	assert done["status"] == "succeeded", done["problems"]
	view = client.get("/api/projects/Corner-1").json()
	assert 0 in view["frames"]
	assert json.loads(Path(view["folder"], "background_zones.json").read_text())["background_zones"]


def _link(link_id: int, vertices: list[list[float]]) -> Zone:
	return Zone(label="", reference_frame=0, vertices=vertices, link_id=link_id, lane_id=None)


def _lane(link_id: int, lane_id: int, vertices: list[list[float]]) -> Zone:
	return Zone(label="", reference_frame=0, vertices=vertices, link_id=link_id, lane_id=lane_id)


def test_road_network_rules(store: ProjectStore, tiny_video: Path) -> None:
	from urban.projects import road_network_problems

	state = store.create("rules", tiny_video).state
	box: list[list[float]] = [[0, 0], [100, 0], [100, 40], [0, 40]]
	inside: list[list[float]] = [[5, 5], [90, 5], [90, 18], [5, 18]]
	state.zones.link = [_link(1, box)]
	state.zones.lane = [_lane(1, 1, inside)]
	assert road_network_problems(state) == []

	state.zones.lane = [_lane(1, 1, inside), _lane(1, 1, inside)]
	assert any("defined twice" in p for p in road_network_problems(state))

	state.zones.lane = [_lane(2, 1, inside)]
	assert any("no link 2" in p for p in road_network_problems(state))

	wide: list[list[float]] = [[5, 5], [300, 5], [300, 18], [5, 18]]
	state.zones.lane = [_lane(1, 1, wide)]
	assert any("outside its link" in p for p in road_network_problems(state))

	state.zones.link = [_link(1, box), _link(1, box)]
	state.zones.lane = []
	assert any("more than one link" in p for p in road_network_problems(state))


def test_step_params_are_accepted_by_tratrac_requests(
	client: TestClient, store: ProjectStore, tiny_video: Path
) -> None:
	"""The params URBAn builds must be valid TraTrac request fields, or the job fails at launch."""
	from urban.operations import OPERATIONS, build_request
	from urban.pipeline import build_step

	project = _make(client, tiny_video)["id"]
	state = store.load(project)
	tri = [[0.0, 0.0], [10.0, 0.0], [0.0, 10.0]]
	state.zones.link = [Zone(label="", reference_frame=0, vertices=tri, link_id=1, lane_id=None)]
	state.zones.lane = [Zone(label="", reference_frame=0, vertices=tri, link_id=1, lane_id=2)]
	store.save(project, state)
	paths = store.paths(project)
	for artifact in (paths.transforms, paths.record, paths.trj, paths.smoothed):
		artifact.touch()
	for step in ("postprocess", "render"):
		kind, params = build_step(store, project, step)
		build_request(OPERATIONS[kind].request, params, overwrite=True)  # raises when it drifts
