"""MongoDB repositories with chunked inserts, versioned LRU cache, and $facet analytics."""

from __future__ import annotations

import threading
import uuid
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Sequence

from pymongo import DESCENDING
from pymongo.database import Database

from ..algo import SOLVER_VERSION
from ..algo.anomalies import analyze_trace_anomalies
from ..algo.workload import Job, validate_jobs_strict

CHUNK_SIZE = 5_000
MAX_CACHE_TRACES = 12
MAX_CACHE_EVENTS_PER_TRACE = 20_000


class _TraceLRUCache:
    """Thread-safe LRU cache keyed by (db_name, trace_id, trace_version, profile_key, solver_version)."""

    def __init__(self, max_entries: int = MAX_CACHE_TRACES) -> None:
        self._max = max_entries
        self._lock = threading.Lock()
        self._store: OrderedDict[tuple[str, str, int, str, str], list[Job]] = OrderedDict()

    def get(self, key: tuple[str, str, int, str, str]) -> list[Job] | None:
        with self._lock:
            val = self._store.get(key)
            if val is not None:
                self._store.move_to_end(key)
            return val

    def put(self, key: tuple[str, str, int, str, str], jobs: list[Job]) -> None:
        req_count = sum(len(j.requests) for j in jobs)
        if req_count > MAX_CACHE_EVENTS_PER_TRACE:
            return
        with self._lock:
            self._store[key] = jobs
            self._store.move_to_end(key)
            while len(self._store) > self._max:
                self._store.popitem(last=False)

    def invalidate_trace(self, db_name: str, trace_id: str) -> None:
        with self._lock:
            keys = [k for k in self._store if k[0] == db_name and k[1] == trace_id]
            for k in keys:
                del self._store[k]


_CACHE = _TraceLRUCache()


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def save_trace(
    db: Database,
    *,
    trace_id: str | None = None,
    name: str,
    source: str,
    workload_kind: str,
    jobs: Sequence[Job],
    description: str = "",
) -> dict[str, Any]:
    """Validate and persist trace metadata + chunked trace_jobs documents."""
    sorted_jobs = validate_jobs_strict(jobs)
    tid = trace_id or f"trace-{uuid.uuid4().hex[:10]}"
    anomalies = analyze_trace_anomalies(sorted_jobs)
    agent_count = len({j.agent_id for j in sorted_jobs})
    request_count = sum(len(j.requests) for j in sorted_jobs)
    max_arrival = max((j.arrival_ms for j in sorted_jobs), default=0)

    # Replace existing if explicit trace_id given
    db["trace_jobs"].delete_many({"trace_id": tid})
    existing = db["traces"].find_one({"trace_id": tid}, {"version": 1})
    version = (int(existing.get("version", 0)) + 1) if existing else 1

    meta = {
        "trace_id": tid,
        "name": name,
        "description": description,
        "source": source,
        "workload_kind": workload_kind,
        "schema_version": 1,
        "version": version,
        "job_count": len(sorted_jobs),
        "request_count": request_count,
        "agent_count": agent_count,
        "max_arrival_ms": max_arrival,
        "has_multi_request_jobs": any(len(j.requests) > 1 or j.requests[0].pre_compute_ms > 0 for j in sorted_jobs),
        "anomaly_summary": anomalies,
        "created_at": _utc_now(),
    }
    db["traces"].replace_one({"trace_id": tid}, meta, upsert=True)

    docs = [{"trace_id": tid, "seq": i, **j.to_dict()} for i, j in enumerate(sorted_jobs)]
    for start in range(0, len(docs), CHUNK_SIZE):
        db["trace_jobs"].insert_many(docs[start : start + CHUNK_SIZE], ordered=True)

    _CACHE.invalidate_trace(db.name, tid)
    out = dict(meta)
    out["created_at"] = meta["created_at"].isoformat()
    return out


def list_traces(db: Database) -> list[dict[str, Any]]:
    rows = list(db["traces"].find({}, {"_id": 0}).sort("created_at", DESCENDING))
    for r in rows:
        if isinstance(r.get("created_at"), datetime):
            r["created_at"] = r["created_at"].isoformat()
    return rows


def get_trace_meta(db: Database, trace_id: str) -> dict[str, Any] | None:
    row = db["traces"].find_one({"trace_id": trace_id}, {"_id": 0})
    if row and isinstance(row.get("created_at"), datetime):
        row["created_at"] = row["created_at"].isoformat()
    return row


def load_trace_jobs(
    db: Database,
    trace_id: str,
    *,
    profile_key: str = "default",
) -> tuple[dict[str, Any] | None, list[Job]]:
    meta = db["traces"].find_one({"trace_id": trace_id}, {"_id": 0})
    if not meta:
        return None, []
    cache_key = (db.name, trace_id, int(meta.get("version", 1)), profile_key, SOLVER_VERSION)
    cached = _CACHE.get(cache_key)
    if cached is not None:
        return meta, cached

    docs = list(db["trace_jobs"].find({"trace_id": trace_id}, {"_id": 0, "trace_id": 0, "seq": 0}).sort("seq", 1))
    jobs = [Job.from_dict(d) for d in docs]
    _CACHE.put(cache_key, jobs)
    return meta, jobs


def get_trace_preview(db: Database, trace_id: str, *, limit: int = 60) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    meta = get_trace_meta(db, trace_id)
    if not meta:
        return None, []
    docs = list(
        db["trace_jobs"]
        .find({"trace_id": trace_id}, {"_id": 0, "trace_id": 0})
        .sort("seq", 1)
        .limit(limit)
    )
    return meta, docs


def delete_trace(db: Database, trace_id: str) -> bool:
    res = db["traces"].delete_one({"trace_id": trace_id})
    if res.deleted_count == 0:
        return False
    db["trace_jobs"].delete_many({"trace_id": trace_id})
    _CACHE.invalidate_trace(db.name, trace_id)
    return True


def save_plan_run(
    db: Database,
    *,
    trace_id: str,
    trace_name: str,
    plan_result: dict[str, Any],
    db_ms: float,
) -> dict[str, Any]:
    run_id = f"run-{uuid.uuid4().hex[:10]}"
    now = _utc_now()
    # Keep persisted replay events lean for huge traces
    stored_joint = dict(plan_result.get("joint_replay") or {})
    if len(stored_joint.get("events", [])) > 500:
        stored_joint["events"] = stored_joint["events"][:500]
        stored_joint["events_truncated"] = True

    mode_a = plan_result.get("mode_a") or {}
    mode_b = plan_result.get("mode_b") or {}
    mode_c = plan_result.get("mode_c") or {}

    doc = {
        "run_id": run_id,
        "trace_id": trace_id,
        "trace_name": trace_name,
        "status": plan_result["status"],
        "provider_profile": plan_result["provider"]["profile_id"],
        "provider_version": plan_result["provider"]["version"],
        "provider_confidence": plan_result["provider"]["confidence"],
        "model": plan_result.get("model", "gpt-4o"),
        "quota_tpm_60s": plan_result.get("quota_tpm_60s"),
        "limiter": plan_result.get("limiter"),
        "alpha": plan_result.get("alpha"),
        "c_min_aes": plan_result.get("c_min_aes"),
        "c_max_aes": plan_result.get("c_max_aes"),
        "recommended_aes": plan_result.get("recommended_aes"),
        "q_min_paced_tpm": (plan_result.get("gap_analysis") or {}).get("q_min_paced_tpm"),
        "q_min_envelope_tpm": ((plan_result.get("gap_analysis") or {}).get("q_min_envelope") or {}).get("q_min_envelope_tpm"),
        "mode_a_calls": (mode_a.get("search") or {}).get("feasible_calls", 0),
        "mode_b_calls": (mode_b.get("search") or {}).get("feasible_calls", 0),
        "mode_c_calls": (mode_c.get("search") or {}).get("feasible_calls", 0),
        "certificates": {
            "mode_a": (mode_a.get("search") or {}).get("certificate"),
            "mode_b": (mode_b.get("search") or {}).get("certificate"),
            "mode_c": (mode_c.get("search") or {}).get("certificate"),
        },
        "accounting_gap": plan_result.get("accounting_gap"),
        "cost_summary": plan_result.get("cost_summary"),
        "gap_analysis": plan_result.get("gap_analysis"),
        "joint_replay_summary": {k: v for k, v in stored_joint.items() if k != "events"},
        "timing_ms": {
            "db_ms": round(db_ms, 2),
            "algo_ms": plan_result.get("algo_ms", 0.0),
            "total_ms": round(db_ms + plan_result.get("algo_ms", 0.0), 2),
        },
        "created_at": now,
    }
    db["plan_runs"].insert_one(doc)
    out = dict(doc)
    out.pop("_id", None)
    out["created_at"] = now.isoformat()
    return out


def list_runs(db: Database, *, profile: str | None = None, status: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    query: dict[str, Any] = {}
    if profile:
        query["provider_profile"] = profile
    if status:
        query["status"] = status
    rows = list(db["plan_runs"].find(query, {"_id": 0}).sort("created_at", DESCENDING).limit(limit))
    for r in rows:
        if isinstance(r.get("created_at"), datetime):
            r["created_at"] = r["created_at"].isoformat()
    return rows


def get_run(db: Database, run_id: str) -> dict[str, Any] | None:
    row = db["plan_runs"].find_one({"run_id": run_id}, {"_id": 0})
    if row and isinstance(row.get("created_at"), datetime):
        row["created_at"] = row["created_at"].isoformat()
    return row


def delete_run(db: Database, run_id: str) -> bool:
    return db["plan_runs"].delete_one({"run_id": run_id}).deleted_count > 0


def get_analytics(db: Database) -> dict[str, Any]:
    """Single MongoDB $facet aggregation pipeline for dashboard analytics."""
    pipeline = [
        {
            "$facet": {
                "summary": [
                    {
                        "$group": {
                            "_id": None,
                            "total_runs": {"$sum": 1},
                            "avg_mode_a_calls": {"$avg": "$mode_a_calls"},
                            "avg_mode_b_calls": {"$avg": "$mode_b_calls"},
                            "avg_total_ms": {"$avg": "$timing_ms.total_ms"},
                            "avg_sandboxes_saved": {"$avg": "$cost_summary.sandboxes_saved_vs_peak"},
                        }
                    }
                ],
                "by_status": [{"$group": {"_id": "$status", "count": {"$sum": 1}}}],
                "by_profile": [{"$group": {"_id": "$provider_profile", "count": {"$sum": 1}}}],
                "recent": [
                    {"$sort": {"created_at": -1}},
                    {"$limit": 10},
                    {
                        "$project": {
                            "_id": 0,
                            "run_id": 1,
                            "trace_name": 1,
                            "status": 1,
                            "provider_profile": 1,
                            "c_min_aes": 1,
                            "c_max_aes": 1,
                            "timing_ms": 1,
                            "created_at": 1,
                        }
                    },
                ],
            }
        }
    ]
    raw = list(db["plan_runs"].aggregate(pipeline))
    facet = raw[0] if raw else {"summary": [], "by_status": [], "by_profile": [], "recent": []}
    s = facet["summary"][0] if facet["summary"] else {}
    for item in facet["recent"]:
        if isinstance(item.get("created_at"), datetime):
            item["created_at"] = item["created_at"].isoformat()
    return {
        "total_runs": int(s.get("total_runs", 0)),
        "total_traces": int(db["traces"].count_documents({})),
        "avg_mode_a_calls": round(float(s.get("avg_mode_a_calls") or 0.0), 2),
        "avg_mode_b_calls": round(float(s.get("avg_mode_b_calls") or 0.0), 2),
        "avg_total_ms": round(float(s.get("avg_total_ms") or 0.0), 2),
        "avg_sandboxes_saved": round(float(s.get("avg_sandboxes_saved") or 0.0), 1),
        "by_status": [{"status": x["_id"], "count": x["count"]} for x in facet["by_status"]],
        "by_profile": [{"profile": x["_id"], "count": x["count"]} for x in facet["by_profile"]],
        "recent": facet["recent"],
    }
