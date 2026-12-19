"""Petit serveur web (bibliothèque standard uniquement) : sert le dashboard et l'API."""
from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

import requests

log = logging.getLogger("server")


def make_handler(engine, password, index_html):
    class Handler(BaseHTTPRequestHandler):
        server_version = "Bot/1.0"

        def log_message(self, fmt, *args):
            log.debug(fmt, *args)

        def _send(self, code, body=b"", ctype="application/json", head=False, extra=None):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if not head:
                self.wfile.write(body)

        def _json(self, code, obj, head=False):
            self._send(code, json.dumps(obj).encode(), head=head)

        def _authorized(self):
            if not password:
                return True
            header = self.headers.get("Authorization", "")
            if not header.startswith("Basic "):
                return False
            try:
                given = base64.b64decode(header[6:]).decode("utf-8").partition(":")[2]
            except Exception:  # noqa: BLE001
                return False
            return hmac.compare_digest(given.encode(), password.encode())

        def _deny(self, head=False):
            self._send(401, b"Mot de passe requis", "text/plain; charset=utf-8", head,
                       {"WWW-Authenticate": 'Basic realm="Mon argent"'})

        def _get(self, head):
            path = urlparse(self.path).path
            if path == "/health":
                return self._send(200, b"ok", "text/plain", head)
            if not self._authorized():
                return self._deny(head)
            if path in ("/", "/index.html"):
                return self._send(200, index_html, "text/html; charset=utf-8", head)
            if path == "/api/state":
                state = engine.public_state()
                if state is None:
                    return self._json(503, {"error": "Le robot démarre, réessaie dans un instant."}, head)
                return self._json(200, state, head)
            self._send(404, b"Introuvable", "text/plain; charset=utf-8", head)

        def do_GET(self):
            self._get(False)

        def do_HEAD(self):
            self._get(True)

        def do_POST(self):
            if not self._authorized():
                return self._deny()
            path = urlparse(self.path).path
            if path not in ("/api/bot", "/api/settings"):
                return self._send(404, b"Introuvable", "text/plain; charset=utf-8")
            try:
                length = min(int(self.headers.get("Content-Length", 0)), 2048)
                data = json.loads(self.rfile.read(length) or b"{}")
                if not isinstance(data, dict):
                    raise ValueError("objet JSON attendu")
                if path == "/api/bot":
                    running = bool(data["running"])
            except Exception:  # noqa: BLE001
                fmt = "{\"running\": true}" if path == "/api/bot" else "{\"speed\": true, \"goals\": {\"week\": 100}}"
                return self._json(400, {"error": "Format attendu : " + fmt})
            if path == "/api/bot":
                engine.set_running(running)
                return self._json(200, {"ok": True, "running": running})
            try:
                new = engine.set_settings(data)
            except ValueError as e:
                return self._json(400, {"error": str(e)})
            self._json(200, {"ok": True, "settings": new})

    return Handler


def serve(engine, port, password, static_dir):
    with open(os.path.join(static_dir, "index.html"), "rb") as f:
        index_html = f.read()
    httpd = ThreadingHTTPServer(("0.0.0.0", port), make_handler(engine, password, index_html))
    log.info("Dashboard sur le port %s", port)
    httpd.serve_forever()


def self_ping(url, every=600):
    """Appelle /health de temps en temps (aide à garder le service Render éveillé)."""
    while True:
        time.sleep(every)
        try:
            requests.get(url + "/health", timeout=15)
        except Exception as e:  # noqa: BLE001
            log.warning("self-ping : %s", e)
