"""Background execution of TraTrac operations.

Operations are long, blocking, and (for tracking) GPU-bound, so they run on a single worker
thread, one at a time; the HTTP layer only enqueues and polls. A job's progress is whatever
its ``SnapshotReporter`` last folded from TraTrac's event stream.
"""

from __future__ import annotations

import threading
import time
import uuid
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from tratrac.application.config import ConfigError
from tratrac.operations.errors import OperationError, OutputExistsError
from tratrac.operations.tracking import RunPathsError

from urban.operations import OPERATIONS, InvalidRequestError, to_jsonable
from urban.progress import SnapshotReporter


@dataclass(slots=True)
class Job:
	id: str
	kind: str
	params: dict[str, Any]
	overwrite: bool
	status: str = "queued"  # queued | running | succeeded | failed
	created_at: float = field(default_factory=time.time)
	finished_at: float | None = None
	result: Any = None
	problems: list[str] = field(default_factory=list)
	output_exists: str | None = None  # set when the failure is "re-run with overwrite"
	project: str | None = None
	reporter: SnapshotReporter = field(default_factory=SnapshotReporter)

	def to_json(self) -> dict[str, Any]:
		snap = self.reporter.snapshot()
		return {
			"id": self.id,
			"kind": self.kind,
			"status": self.status,
			"overwrite": self.overwrite,
			"created_at": self.created_at,
			"finished_at": self.finished_at,
			"progress": {
				"stage": snap.stage,
				"done": snap.done,
				"total": snap.total,
				"unit": snap.unit,
				"fraction": snap.fraction,
				"detail": snap.detail,
			},
			"result": self.result,
			"problems": self.problems,
			"output_exists": self.output_exists,
			"project": self.project,
		}


class JobManager:
	def __init__(self) -> None:
		self._jobs: dict[str, Job] = {}
		self._lock = threading.Lock()
		self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="urban-job")

	def submit(
		self,
		kind: str,
		params: Mapping[str, Any],
		*,
		overwrite: bool = False,
		project: str | None = None,
	) -> Job:
		if kind not in OPERATIONS:
			raise InvalidRequestError([f"unknown operation `{kind}`."])
		job = Job(uuid.uuid4().hex[:12], kind, dict(params), overwrite, project=project)
		with self._lock:
			self._jobs[job.id] = job
		self._pool.submit(self._run, job)
		return job

	def get(self, job_id: str) -> Job | None:
		with self._lock:
			return self._jobs.get(job_id)

	def list(self) -> list[Job]:
		with self._lock:
			return sorted(self._jobs.values(), key=lambda j: j.created_at, reverse=True)

	def shutdown(self) -> None:
		self._pool.shutdown(wait=False, cancel_futures=True)

	def _run(self, job: Job) -> None:
		job.status = "running"
		try:
			result = OPERATIONS[job.kind].runner(job.params, job.reporter, job.overwrite)
			job.result = to_jsonable(result)
			job.status = "succeeded"
		except OutputExistsError as exc:
			job.problems = [str(exc)]
			job.output_exists = str(exc.path)
			job.status = "failed"
		except (InvalidRequestError, ConfigError, RunPathsError) as exc:
			job.problems = list(exc.problems)
			job.status = "failed"
		except OperationError as exc:
			job.problems = [str(exc)]
			job.status = "failed"
		except Exception as exc:
			job.problems = [f"{type(exc).__name__}: {exc}"]
			job.status = "failed"
		finally:
			job.finished_at = time.time()
