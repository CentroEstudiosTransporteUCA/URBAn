"""A ``ProgressReporter`` that folds TraTrac's event stream into a pollable snapshot."""

from __future__ import annotations

import threading
from dataclasses import dataclass

from tratrac.domain.progress import (
	FrameProcessed,
	ProcessingFailed,
	ProcessingFinished,
	ProcessingStarted,
	ProgressEvent,
	StageAdvanced,
	StageFinished,
	StageStarted,
)


@dataclass(frozen=True, slots=True)
class ProgressSnapshot:
	stage: str
	done: int
	total: int | None
	unit: str
	detail: str

	@property
	def fraction(self) -> float | None:
		if not self.total:
			return None
		return min(1.0, self.done / self.total)


class SnapshotReporter:
	"""Thread-safe: the operation thread calls ``receive``, HTTP handlers call ``snapshot``.

	Each reporter dispatches on the event types it understands and ignores the rest, per the
	port's contract, so new TraTrac event types never break this adapter.
	"""

	def __init__(self) -> None:
		self._lock = threading.Lock()
		self._snapshot = ProgressSnapshot("", 0, None, "", "")

	def snapshot(self) -> ProgressSnapshot:
		with self._lock:
			return self._snapshot

	def receive(self, event: ProgressEvent) -> None:
		with self._lock:
			current = self._snapshot
			match event:
				case ProcessingStarted(metadata=meta):
					self._snapshot = ProgressSnapshot(
						"Tracking", 0, None, "frame", f"{meta.width}x{meta.height}"
					)
				case FrameProcessed() as frame:
					self._snapshot = ProgressSnapshot(
						"Tracking",
						frame.frames_done,
						frame.total_frames or None,
						"frame",
						f"{frame.active_tracks} active tracks, t={frame.timestamp_seconds:.1f}s",
					)
				case ProcessingFinished(frames_processed=n):
					self._snapshot = ProgressSnapshot("Tracking", n, n, "frame", "done")
				case ProcessingFailed(frame_index=index, error=error):
					self._snapshot = ProgressSnapshot(
						current.stage,
						current.done,
						current.total,
						current.unit,
						f"failed at frame {index}: {error}",
					)
				case StageStarted(stage=stage, total=total, unit=unit):
					self._snapshot = ProgressSnapshot(stage, 0, total, unit, "")
				case StageAdvanced(count=count):
					self._snapshot = ProgressSnapshot(
						current.stage, current.done + count, current.total, current.unit, ""
					)
				case StageFinished():
					done = current.total if current.total is not None else current.done
					self._snapshot = ProgressSnapshot(
						current.stage, done, current.total, current.unit, "done"
					)
				case _:
					pass
