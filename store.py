"""Stockage clé/valeur JSON : Postgres sur Render (DATABASE_URL), SQLite en local."""
from __future__ import annotations

import json
import logging
import os
import sqlite3

log = logging.getLogger("store")


class Store:
    def __init__(self, database_url: str = "", data_dir: str = "data"):
        self.url = database_url
        self.pg = database_url.startswith(("postgres://", "postgresql://"))
        if not self.pg:
            os.makedirs(data_dir, exist_ok=True)
            self.path = os.path.join(data_dir, "state.db")
        self._init()

    # -- connexions --------------------------------------------------------
    def _pg_conn(self):
        import psycopg2  # importé ici : inutile en local
        return psycopg2.connect(self.url, connect_timeout=10)

    def _init(self):
        if self.pg:
            conn = self._pg_conn()
            try:
                with conn:
                    with conn.cursor() as cur:
                        cur.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)")
            finally:
                conn.close()
        else:
            conn = sqlite3.connect(self.path, timeout=10)
            try:
                with conn:
                    conn.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)")
            finally:
                conn.close()

    # -- API ----------------------------------------------------------------
    def get(self, key: str):
        if self.pg:
            conn = self._pg_conn()
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT v FROM kv WHERE k = %s", (key,))
                    row = cur.fetchone()
            finally:
                conn.close()
        else:
            conn = sqlite3.connect(self.path, timeout=10)
            try:
                row = conn.execute("SELECT v FROM kv WHERE k = ?", (key,)).fetchone()
            finally:
                conn.close()
        return json.loads(row[0]) if row else None

    def set(self, key: str, value) -> None:
        payload = json.dumps(value, separators=(",", ":"))
        if self.pg:
            conn = self._pg_conn()
            try:
                with conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            "INSERT INTO kv (k, v) VALUES (%s, %s) "
                            "ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v",
                            (key, payload),
                        )
            finally:
                conn.close()
        else:
            conn = sqlite3.connect(self.path, timeout=10)
            try:
                with conn:
                    conn.execute(
                        "INSERT INTO kv (k, v) VALUES (?, ?) "
                        "ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                        (key, payload),
                    )
            finally:
                conn.close()
