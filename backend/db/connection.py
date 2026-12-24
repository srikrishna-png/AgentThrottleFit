"""Singleton PyMongo client with strict timeouts and health ping."""

from __future__ import annotations

import threading
import time
from typing import Any
from urllib.parse import urlparse

from pymongo import MongoClient
from pymongo.database import Database

from .config import AppSettings, load_settings

_LOCK = threading.Lock()
_CLIENT: MongoClient | None = None
_ACTIVE_URI: str | None = None


def mask_host(uri: str | None) -> str:
    if not uri:
        return "unconfigured"
    parsed = urlparse(uri)
    host = parsed.hostname or "unknown"
    return host


def get_client(settings: AppSettings | None = None) -> MongoClient:
    global _CLIENT, _ACTIVE_URI
    cfg = settings or load_settings(require_db=False)
    if not cfg.mongodb_uri:
        raise RuntimeError("MONGODB_URI is not configured. Set MONGODB_URI in .env or environment variables.")
    with _LOCK:
        if _CLIENT is not None and _ACTIVE_URI == cfg.mongodb_uri:
            return _CLIENT
        if _CLIENT is not None:
            _CLIENT.close()
        _CLIENT = MongoClient(
            cfg.mongodb_uri,
            maxPoolSize=10,
            serverSelectionTimeoutMS=5000,
            connectTimeoutMS=5000,
            socketTimeoutMS=15000,
        )
        _ACTIVE_URI = cfg.mongodb_uri
        return _CLIENT


def get_database(db_name: str | None = None, settings: AppSettings | None = None) -> Database:
    cfg = settings or load_settings(require_db=False)
    client = get_client(cfg)
    return client[db_name or cfg.mongodb_db]


def ping_database(settings: AppSettings | None = None) -> dict[str, Any]:
    cfg = settings or load_settings(require_db=False)
    if not cfg.mongodb_uri:
        return {
            "connected": False,
            "ping_ms": None,
            "db_name": cfg.mongodb_db,
            "host": "unconfigured",
            "mode": "unconfigured",
            "error": "MONGODB_URI is not set.",
        }
    host = mask_host(cfg.mongodb_uri)
    mode = "atlas" if "mongodb+srv://" in cfg.mongodb_uri or "mongodb.net" in host else "local"
    try:
        t0 = time.perf_counter()
        db = get_database(settings=cfg)
        db.command("ping")
        ping_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "connected": True,
            "ping_ms": ping_ms,
            "db_name": cfg.mongodb_db,
            "host": host,
            "mode": mode,
            "error": None,
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "connected": False,
            "ping_ms": None,
            "db_name": cfg.mongodb_db,
            "host": host,
            "mode": mode,
            "error": str(exc),
        }
