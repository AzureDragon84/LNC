"""Multi-key quota pool, bucketed per `(project, model)`.

One GCP project is one quota unit per model: every key in a project shares that
project's RPM/TPM/RPD, and translation plus summaries on the same model share
one bucket. TPM is never pooled across projects — a request reserves tokens
against exactly one project, then reconciles the reservation with the
provider's `usageMetadata` after the call.

Reservation happens under one lock, so eight workers cannot jointly overspend a
project's minute; a 429 cools only the offending `(project, model)` and the
work moves to another project. Waiting happens inside the pool and honours the
job's stop signal. The durable ledger (daily RPD + request log) lives in
`ledger.py`.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import logging
import math
import threading
import time
from typing import Any, Callable, Deque, Dict, List, Optional, Set, Tuple

try:
    from zoneinfo import ZoneInfo

    _PACIFIC = ZoneInfo("America/Los_Angeles")
except Exception:  # pragma: no cover - old Python / missing tzdata
    _PACIFIC = timezone(timedelta(hours=-8))

from ...exceptions import AbortedException
from .gemini import (
    AuthError,
    ChatResult,
    LLMError,
    ModelError,
    ProviderError,
    QuotaError,
    RequestError,
    estimate_tokens,
    generate as gemini_generate,
)
from .keys import KeyStore, mask
from .ledger import Ledger

logger = logging.getLogger(__name__)

_WINDOW = 60.0
_POLL = 1.0
_MAX_WAIT = 900.0
# Reserve above the estimate so a bad token count cannot overshoot the minute.
_RESERVE_FACTOR = 1.15
_MODEL_TASKS = ("translate", "summary")


def pacific_today(now: Optional[datetime] = None) -> str:
    """The Pacific calendar day a request belongs to."""
    moment = now or datetime.now(_PACIFIC)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(_PACIFIC).strftime("%Y-%m-%d")


@dataclass(frozen=True)
class TaskLimits:
    model: str
    rpm: int
    tpm: int
    rpd: int
    max_output_tokens: int
    temperature: float
    timeout: float

    @property
    def safe(self) -> "TaskLimits":
        return TaskLimits(
            model=self.model,
            rpm=max(1, int(self.rpm)),
            tpm=max(1000, int(self.tpm)),
            rpd=max(1, int(self.rpd)),
            max_output_tokens=max(256, int(self.max_output_tokens)),
            temperature=float(self.temperature),
            timeout=float(self.timeout),
        )


@dataclass
class _Booking:
    """One in-flight reservation; `tokens` is replaced by the actual usage."""

    ts: float
    tokens: int


class _Bucket:
    """Rolling RPM/TPM window and daily count for one `(project, model)`."""

    def __init__(self, project: str, model: str, ledger: Optional[Ledger]) -> None:
        self.project = project
        self.model = model
        self.ledger = ledger
        self.day = pacific_today()
        self.day_requests = self._load_day()
        self.requests: Deque[float] = deque()
        self.tokens: Deque[_Booking] = deque()
        self.cooldown_until = 0.0

    # ------------------------------------------------------------------ #
    def _load_day(self) -> int:
        if self.ledger is None:
            return 0
        try:
            return self.ledger.day_requests(self.day, self.project, self.model)
        except Exception:
            logger.debug("Could not read the LLM daily ledger", exc_info=True)
            return 0

    def restore(self, rows: List[Tuple[int, int, int, str]], current_ms: int) -> None:
        """Rebuild the rolling minute from `llm_requests` after a restart."""
        now = time.monotonic()
        for ts_ms, reserved, total, status in rows:
            age = max(0.0, (current_ms - int(ts_ms)) / 1000.0)
            if age >= _WINDOW:
                continue
            stamp = now - age
            self.requests.append(stamp)
            if status == "ok":
                size = int(total or reserved)
            elif status == "pending":
                size = int(reserved)
            else:
                size = 0
            if size > 0:
                self.tokens.append(_Booking(stamp, size))

    def _roll_day(self) -> None:
        today = pacific_today()
        if today != self.day:
            self.day = today
            self.day_requests = self._load_day()

    def _prune(self, now: float) -> None:
        while self.requests and now - self.requests[0] >= _WINDOW:
            self.requests.popleft()
        while self.tokens and now - self.tokens[0].ts >= _WINDOW:
            self.tokens.popleft()

    def day_count(self) -> int:
        self._roll_day()
        return self.day_requests

    # ------------------------------------------------------------------ #
    def wait_seconds(self, limits: TaskLimits, tokens: int, now: float) -> float:
        self._roll_day()
        self._prune(now)
        if self.cooldown_until > now:
            return self.cooldown_until - now
        if self.day_requests >= limits.rpd:
            return math.inf
        if tokens > limits.tpm:
            # This request can never fit one project's minute.
            return math.inf

        wait = 0.0
        if len(self.requests) >= limits.rpm:
            wait = max(wait, _WINDOW - (now - self.requests[0]))

        used = sum(booking.tokens for booking in self.tokens)
        if used + tokens > limits.tpm:
            freed = 0
            for booking in self.tokens:
                freed += booking.tokens
                wait = max(wait, _WINDOW - (now - booking.ts))
                if used - freed + tokens <= limits.tpm:
                    break
        return max(0.0, wait)

    def reserve(self, tokens: int, now: float) -> _Booking:
        self._roll_day()
        self.requests.append(now)
        booking = _Booking(now, max(0, int(tokens)))
        self.tokens.append(booking)
        self.day_requests += 1
        return booking

    def reconcile(self, booking: _Booking, actual_tokens: int) -> None:
        booking.tokens = max(0, int(actual_tokens))

    def refund(self, booking: _Booking) -> None:
        booking.tokens = 0

    def cool_down(self, seconds: float) -> None:
        self.cooldown_until = max(self.cooldown_until, time.monotonic() + max(1.0, seconds))


class _Unit:
    """One GCP project and the keys that belong to it."""

    def __init__(self, project: str, keys: List[Dict[str, str]]) -> None:
        self.project = project
        self.keys = keys
        self.buckets: Dict[str, _Bucket] = {}
        self.cursor = 0

    def usable(self, bad: Set[str]) -> bool:
        return any(key["name"] not in bad for key in self.keys)

    def next_key(self) -> Dict[str, str]:
        key = self.keys[self.cursor % len(self.keys)]
        self.cursor += 1
        return key


class KeyPool:
    def __init__(
        self,
        store: KeyStore,
        limits_for: Callable[[str], TaskLimits],
        ledger: Optional[Ledger] = None,
        sender: Optional[Callable[..., ChatResult]] = None,
        model_limits_for: Optional[Callable[[str], TaskLimits]] = None,
    ) -> None:
        self.store = store
        self.limits_for = limits_for
        self.ledger = ledger
        self.sender = sender or gemini_generate
        self.model_limits_for = model_limits_for
        self.lock = threading.RLock()
        self._units: Optional[List[_Unit]] = None
        self._bad: Set[str] = set()
        self._maintained = False

    # ------------------------------------------------------------------ #
    def reload(self) -> None:
        with self.lock:
            self._units = None

    def _load_units(self) -> List[_Unit]:
        # Build under the lock: two workers racing here would each get their own
        # `_Unit`/`_Bucket` objects and jointly overspend the project's minute.
        with self.lock:
            if self._units is not None:
                return self._units
            groups: Dict[str, List[Dict[str, str]]] = {}
            for entry in self.store.raw():
                groups.setdefault(entry["project"], []).append(entry)
            self._units = [_Unit(project, keys) for project, keys in groups.items()]
            if not self._maintained and self.ledger is not None:
                self._maintained = True
                try:
                    self.ledger.recover()
                    self.ledger.prune()
                except Exception:
                    logger.debug("Could not maintain the LLM ledger", exc_info=True)
            return self._units

    def caps(self, model: str) -> TaskLimits:
        """Caps for one `(project, model)` bucket.

        Translation and summaries share a bucket when they share a model, so the
        effective limits are the tighter of the tasks' configured caps.
        """
        chosen: Optional[TaskLimits] = None
        for task in _MODEL_TASKS:
            limits = self.limits_for(task).safe
            if limits.model != model:
                continue
            if chosen is None:
                chosen = limits
            else:
                chosen = TaskLimits(
                    model=model,
                    rpm=min(chosen.rpm, limits.rpm),
                    tpm=min(chosen.tpm, limits.tpm),
                    rpd=min(chosen.rpd, limits.rpd),
                    max_output_tokens=chosen.max_output_tokens,
                    temperature=chosen.temperature,
                    timeout=chosen.timeout,
                )
        if chosen is not None:
            return chosen
        # A job may select a catalog model that neither task is configured for.
        if self.model_limits_for is not None:
            try:
                return self.model_limits_for(model).safe
            except Exception:
                logger.debug("Could not resolve caps for model %s", model, exc_info=True)
        return self.limits_for("translate").safe

    def _bucket(self, unit: _Unit, model: str) -> _Bucket:
        bucket = unit.buckets.get(model)
        if bucket is not None:
            return bucket
        bucket = _Bucket(unit.project, model, self.ledger)
        if self.ledger is not None:
            current = int(time.time() * 1000)
            try:
                rows = self.ledger.window_rows(unit.project, model, current - int(_WINDOW * 1000))
                bucket.restore(rows, current)
            except Exception:
                logger.debug("Could not restore the LLM rolling window", exc_info=True)
        unit.buckets[model] = bucket
        return bucket

    # ------------------------------------------------------------------ #
    def generate(
        self,
        task: str,
        system: str,
        prompt: str,
        *,
        max_tokens: Optional[int] = None,
        temperature: Optional[float] = None,
        signal=None,
        retries: int = 2,
        novel_id: str = "",
        chapter_serial: int = 0,
        job_id: str = "",
        reserve_tokens: Optional[int] = None,
        model: Optional[str] = None,
    ) -> ChatResult:
        task_limits = self.limits_for(task).safe
        chosen_model = (model or "").strip() or task_limits.model
        caps = self.caps(chosen_model)
        limits = TaskLimits(
            model=chosen_model,
            rpm=caps.rpm,
            tpm=caps.tpm,
            rpd=caps.rpd,
            max_output_tokens=task_limits.max_output_tokens,
            temperature=task_limits.temperature,
            timeout=task_limits.timeout,
        )
        estimate = (
            estimate_tokens(system)
            + estimate_tokens(prompt)
            + int(max_tokens or limits.max_output_tokens)
        )
        if reserve_tokens:
            # The caller (the chapter estimator) already applied the safety factor
            # and the output ceiling, so its reservation is what the bucket books.
            reserve = max(1, int(reserve_tokens))
        else:
            reserve = max(1, int(math.ceil(estimate * _RESERVE_FACTOR)))
        attempts = 0
        waited = 0.0
        last_error: Optional[Exception] = None

        while True:
            if signal is not None and signal.is_set():
                raise AbortedException("Stopped while waiting for quota")

            units = self._load_units()
            if not units:
                raise LLMError(
                    "No API keys configured. Add keys in the translator dashboard, or set "
                    "translator.provider to 'fake' for offline testing."
                )

            picked: Optional[Tuple[_Unit, _Bucket, _Booking, Dict[str, str]]] = None
            wait = math.inf
            any_usable = False
            oversize = False

            with self.lock:
                now = time.monotonic()
                for unit in units:
                    if not unit.usable(self._bad):
                        continue
                    any_usable = True
                    bucket = self._bucket(unit, limits.model)
                    seconds = bucket.wait_seconds(limits, reserve, now)
                    if seconds <= 0:
                        booking = bucket.reserve(reserve, now)
                        picked = (unit, bucket, booking, unit.next_key())
                        break
                    if seconds == math.inf:
                        if bucket.day_requests < limits.rpd:
                            oversize = True
                        continue
                    wait = min(wait, seconds)

            if picked is None:
                if not any_usable:
                    raise LLMError("Every API key was rejected; add a working key")
                if wait == math.inf:
                    if oversize:
                        raise LLMError(
                            f"A request reserving {reserve} tokens exceeds the per-project "
                            f"TPM cap ({limits.tpm}) for {limits.model}; split the chapter "
                            "or raise the cap."
                        )
                    raise LLMError(
                        f"Every project reached its daily request limit for {limits.model}"
                    )
                if waited >= _MAX_WAIT:
                    raise LLMError("No quota became available; try again later")
                nap = min(max(wait, 0.05), _POLL, _MAX_WAIT - waited)
                time.sleep(max(0.01, nap))
                waited += nap
                continue

            unit, bucket, booking, entry = picked
            day = bucket.day
            request_id = ""
            if self.ledger is not None:
                try:
                    request_id = self.ledger.start(
                        day=day,
                        project=unit.project,
                        model=limits.model,
                        task=task,
                        reserved_tokens=reserve,
                        novel_id=novel_id,
                        chapter_serial=chapter_serial,
                        job_id=job_id,
                    )
                except Exception:
                    logger.debug("Could not record the LLM request", exc_info=True)

            started = time.monotonic()

            def fail(error_class: str) -> None:
                with self.lock:
                    bucket.refund(booking)
                if self.ledger is not None:
                    try:
                        self.ledger.fail(
                            request_id,
                            day=day,
                            project=unit.project,
                            model=limits.model,
                            error_class=error_class,
                            latency_ms=int((time.monotonic() - started) * 1000),
                        )
                    except Exception:
                        logger.debug("Could not close the LLM request", exc_info=True)

            try:
                result = self.sender(
                    entry["key"],
                    limits.model,
                    system,
                    prompt,
                    max_tokens=int(max_tokens or limits.max_output_tokens),
                    temperature=float(
                        temperature if temperature is not None else limits.temperature
                    ),
                    timeout=limits.timeout,
                )
            except QuotaError as error:
                last_error = error
                fail("QuotaError")
                with self.lock:
                    bucket.cool_down(error.retry_after)
                logger.info(
                    "llm quota on %s (%s); retry after %.0fs",
                    entry["name"],
                    limits.model,
                    error.retry_after,
                )
                attempts += 1
            except AuthError as error:
                last_error = error
                fail("AuthError")
                self._bad.add(entry["name"])
                logger.warning("llm key %s rejected: %s", entry["name"], error)
                attempts += 1
            except (RequestError, ModelError) as error:
                fail(type(error).__name__)
                raise
            except ProviderError as error:
                last_error = error
                fail("ProviderError")
                logger.warning("llm provider error via %s: %s", entry["name"], error)
                attempts += 1
            except Exception:
                fail("Exception")
                raise
            else:
                actual = int(result.total_tokens or 0)
                if not actual:
                    actual = int(result.prompt_tokens or 0) + int(result.completion_tokens or 0)
                with self.lock:
                    bucket.reconcile(booking, actual)
                if self.ledger is not None:
                    try:
                        self.ledger.finish(
                            request_id,
                            day=day,
                            project=unit.project,
                            model=limits.model,
                            prompt_tokens=result.prompt_tokens,
                            output_tokens=result.completion_tokens + result.thought_tokens,
                            total_tokens=actual,
                            latency_ms=int((time.monotonic() - started) * 1000),
                        )
                    except Exception:
                        logger.debug("Could not reconcile the LLM request", exc_info=True)
                logger.debug(
                    "llm %s via %s (%s): %s+%s tokens",
                    task,
                    entry["name"],
                    result.model,
                    result.prompt_tokens,
                    result.completion_tokens,
                )
                return result

            if attempts >= max(3, retries + len(units)):
                raise LLMError(f"All keys failed: {last_error}")

    # ------------------------------------------------------------------ #
    def buckets(self) -> List[Dict[str, Any]]:
        """Live meters, one row per `(project, model)` bucket."""
        rows: List[Dict[str, Any]] = []
        with self.lock:
            now = time.monotonic()
            for unit in self._load_units():
                models: List[str] = []
                for task in _MODEL_TASKS:
                    model = self.limits_for(task).safe.model
                    if model not in models:
                        models.append(model)
                for model in models:
                    limits = self.caps(model)
                    bucket = self._bucket(unit, model)
                    bucket._prune(now)
                    rows.append(
                        {
                            "project": unit.project,
                            "model": model,
                            "tasks": [
                                task
                                for task in _MODEL_TASKS
                                if self.limits_for(task).safe.model == model
                            ],
                            "keys": [
                                {
                                    "name": item["name"],
                                    "key": mask(item["key"]),
                                    "disabled": item["name"] in self._bad,
                                }
                                for item in unit.keys
                            ],
                            "rpm": limits.rpm,
                            "tpm": limits.tpm,
                            "rpd": limits.rpd,
                            "used_today": bucket.day_count(),
                            "requests_last_minute": len(bucket.requests),
                            "tokens_last_minute": sum(booking.tokens for booking in bucket.tokens),
                            "cooldown_seconds": max(
                                0, round(bucket.cooldown_until - time.monotonic())
                            ),
                        }
                    )
        return rows

    def snapshot(self) -> List[Dict[str, Any]]:
        """Per-project view; `tasks` keeps the dashboard's original shape."""
        grouped: Dict[str, Dict[str, Any]] = {}
        meters = (
            "model",
            "rpm",
            "tpm",
            "rpd",
            "used_today",
            "requests_last_minute",
            "tokens_last_minute",
            "cooldown_seconds",
        )
        for row in self.buckets():
            entry = grouped.setdefault(
                row["project"],
                {
                    "project": row["project"],
                    "keys": row["keys"],
                    "tasks": {},
                    "buckets": [],
                },
            )
            entry["buckets"].append({key: row[key] for key in meters})
            for task in row["tasks"]:
                entry["tasks"][task] = {key: row[key] for key in meters}
        return list(grouped.values())
