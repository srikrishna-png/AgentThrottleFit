"""MongoDB $jsonSchema validators and compound indexes (skipped on Vercel cold reads)."""

from __future__ import annotations

import threading
from pymongo import ASCENDING, DESCENDING
from pymongo.database import Database
from pymongo.errors import CollectionInvalid

_SCHEMA_DONE: set[str] = set()
_LOCK = threading.Lock()

TRACE_JOBS_VALIDATOR = {
    "$jsonSchema": {
        "bsonType": "object",
        "required": ["trace_id", "seq", "job_id", "agent_id", "arrival_ms", "deadline_ms", "requests"],
        "properties": {
            "trace_id": {"bsonType": "string", "minLength": 1},
            "seq": {"bsonType": "int", "minimum": 0},
            "job_id": {"bsonType": "string", "minLength": 1},
            "agent_id": {"bsonType": "string", "minLength": 1},
            "arrival_ms": {"bsonType": "int", "minimum": 0},
            "deadline_ms": {"bsonType": "int", "minimum": 0},
            "post_compute_ms": {"bsonType": "int", "minimum": 0},
            "requests": {
                "bsonType": "array",
                "minItems": 1,
                "items": {
                    "bsonType": "object",
                    "required": [
                        "request_id",
                        "pre_compute_ms",
                        "model_latency_ms",
                        "input_tokens",
                        "estimated_input_tokens",
                        "output_tokens",
                        "max_output_tokens",
                    ],
                    "properties": {
                        "request_id": {"bsonType": "string", "minLength": 1},
                        "pre_compute_ms": {"bsonType": "int", "minimum": 0},
                        "model_latency_ms": {"bsonType": "int", "minimum": 0},
                        "input_tokens": {"bsonType": "int", "minimum": 0},
                        "estimated_input_tokens": {"bsonType": "int", "minimum": 0},
                        "output_tokens": {"bsonType": "int", "minimum": 0},
                        "max_output_tokens": {"bsonType": "int", "minimum": 0},
                        "cached_tokens": {"bsonType": "int", "minimum": 0},
                        "tool_calls": {"bsonType": "int", "minimum": 0},
                        "best_of": {"bsonType": "int", "minimum": 1},
                    },
                },
            },
        },
    }
}


def ensure_schema(db: Database, *, is_vercel: bool = False, force: bool = False) -> None:
    """Create collections with strict $jsonSchema validation & indexes once per process."""
    if is_vercel and not force:
        return
    with _LOCK:
        if not force and db.name in _SCHEMA_DONE:
            return
        existing = set(db.list_collection_names())
        if "trace_jobs" not in existing:
            try:
                db.create_collection("trace_jobs", validator=TRACE_JOBS_VALIDATOR, validationLevel="strict")
            except CollectionInvalid:
                pass
        else:
            try:
                db.command("collMod", "trace_jobs", validator=TRACE_JOBS_VALIDATOR, validationLevel="strict")
            except Exception:  # noqa: BLE001
                pass

        db["traces"].create_index([("trace_id", ASCENDING)], unique=True)
        db["traces"].create_index([("created_at", DESCENDING)])
        db["trace_jobs"].create_index([("trace_id", ASCENDING), ("seq", ASCENDING)], unique=True)
        db["plan_runs"].create_index([("run_id", ASCENDING)], unique=True)
        db["plan_runs"].create_index([("trace_id", ASCENDING), ("created_at", DESCENDING)])
        db["plan_runs"].create_index([("provider_profile", ASCENDING), ("created_at", DESCENDING)])
        db["benchmark_results"].create_index([("created_at", DESCENDING)])
        _SCHEMA_DONE.add(db.name)
