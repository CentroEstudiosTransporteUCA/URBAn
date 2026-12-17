from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient


def _wait(client: TestClient, job_id: str) -> dict[str, Any]:
	for _ in range(100):
		job: dict[str, Any] = client.get(f"/api/jobs/{job_id}").json()
		if job["status"] in ("succeeded", "failed"):
			return job
		time.sleep(0.1)
	raise AssertionError("job did not finish")


def test_meta_describes_every_operation(client: TestClient) -> None:
	meta = client.get("/api/meta").json()
	assert set(meta["operations"]) == {"estimate", "project", "track", "postprocess", "render"}
	names = {f["name"] for f in meta["operations"]["estimate"]["fields"]}
	assert "meters_per_pixel" in names
	assert "overwrite" not in names  # the run action's checkbox, not a form field
	assert "yolov8_visdrone" in meta["config"]["detectors"]


def test_validate_endpoint(client: TestClient) -> None:
	res = client.post("/api/config/validate", json={"values": {}})
	assert res.status_code == 200
	assert res.json()["problems"]


def test_unknown_operation_is_rejected(client: TestClient) -> None:
	res = client.post("/api/jobs", json={"kind": "nope"})
	assert res.status_code == 422


def test_bad_params_fail_the_job_with_problems(client: TestClient) -> None:
	job = client.post("/api/jobs", json={"kind": "estimate", "params": {"bogus": 1}}).json()
	done = _wait(client, job["id"])
	assert done["status"] == "failed"
	assert any("bogus" in p for p in done["problems"])
	assert any("video" in p for p in done["problems"])


def test_estimate_runs_in_process_with_progress(
	client: TestClient, tiny_video: Path, tmp_path: Path
) -> None:
	out = tmp_path / "t.jsonl"
	params = {"video": str(tiny_video), "out": str(out), "meters_per_pixel": 0.05}
	job = client.post("/api/jobs", json={"kind": "estimate", "params": params}).json()
	done = _wait(client, job["id"])
	assert done["status"] == "succeeded", done["problems"]
	assert done["result"]["frames"] == 10
	assert done["result"]["scale"] == 0.05
	assert done["progress"]["stage"] == "Estimating"
	assert out.is_file()


def test_existing_output_needs_overwrite(
	client: TestClient, tiny_video: Path, tmp_path: Path
) -> None:
	out = tmp_path / "t.jsonl"
	out.touch()
	params = {"video": str(tiny_video), "out": str(out), "meters_per_pixel": 0.05}
	first = _wait(
		client, client.post("/api/jobs", json={"kind": "estimate", "params": params}).json()["id"]
	)
	assert first["status"] == "failed"
	assert first["output_exists"] == str(out)
	again = client.post(
		"/api/jobs", json={"kind": "estimate", "params": params, "overwrite": True}
	).json()
	assert _wait(client, again["id"])["status"] == "succeeded"


def test_track_with_invalid_config_reports_resolver_problems(client: TestClient) -> None:
	job = client.post("/api/jobs", json={"kind": "track", "params": {}}).json()
	done = _wait(client, job["id"])
	assert done["status"] == "failed"
	assert done["problems"]


def test_fs_lists_directories_first(client: TestClient, tmp_path: Path) -> None:
	(tmp_path / "b.txt").touch()
	(tmp_path / "a_dir").mkdir()
	(tmp_path / ".hidden").touch()
	data = client.get("/api/fs", params={"path": str(tmp_path)}).json()
	assert [e["name"] for e in data["entries"]] == ["a_dir", "b.txt"]
	assert data["parent"] == str(tmp_path.parent)


def test_fs_missing_directory_is_404(client: TestClient, tmp_path: Path) -> None:
	assert client.get("/api/fs", params={"path": str(tmp_path / "nope")}).status_code == 404
