from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from urban.api import create_app
from urban.jobs import JobManager
from urban.projects import ProjectStore


@pytest.fixture
def manager() -> Iterator[JobManager]:
	m = JobManager()
	yield m
	m.shutdown()


@pytest.fixture
def store(tmp_path: Path) -> ProjectStore:
	return ProjectStore(tmp_path / "workspace")


@pytest.fixture
def client(manager: JobManager, store: ProjectStore) -> TestClient:
	return TestClient(create_app(manager, store))


@pytest.fixture
def tiny_video(tmp_path: Path) -> Path:
	"""A 10-frame 64x48 clip: enough for the preprocess walk, no detector needed."""
	path = tmp_path / "clip.mp4"
	writer = cv2.VideoWriter(str(path), cv2.VideoWriter.fourcc(*"mp4v"), 10.0, (64, 48))
	for i in range(10):
		frame = np.full((48, 64, 3), 20, np.uint8)
		cv2.rectangle(frame, (i * 3, 10), (i * 3 + 8, 18), (255, 255, 255), -1)
		writer.write(frame)
	writer.release()
	return path
