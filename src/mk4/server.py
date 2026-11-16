"""Minimal HTTP + Server-Sent-Events front end (standard library only)."""
from __future__ import annotations

import json
import mimetypes
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources

from .runner import Simulation


def make_server(sim: Simulation, host: str, port: int) -> ThreadingHTTPServer:
    web = resources.files("mk4") / "web"

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):  # keep the terminal quiet
            pass

        def _send(self, code, body: bytes, ctype="application/json"):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/events":
                return self._events()
            if path == "/api/state":
                return self._send(200, json.dumps(sim.snapshot()).encode())
            name = "index.html" if path in ("/", "") else path.lstrip("/")
            f = web / name
            if ".." in name or not f.is_file():
                return self._send(404, b"not found", "text/plain")
            self._send(200, f.read_bytes(), mimetypes.guess_type(name)[0] or "application/octet-stream")

        def do_POST(self):
            n = int(self.headers.get("Content-Length", 0))
            try:
                data = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self._send(400, b'{"error":"bad json"}')
            if self.path == "/api/input":
                return self._send(200, json.dumps(self._input(data)).encode())
            if self.path == "/api/control":
                return self._send(200, json.dumps(self._control(data)).encode())
            self._send(404, b"{}")

        @staticmethod
        def _clamp(v, lo=-100, hi=100):
            return max(lo, min(hi, int(v)))

        def _input(self, d):
            upd = {}
            for k in ("steering", "throttle"):
                if k in d:
                    upd[k] = self._clamp(d[k])
            for k in ("ch3", "initialized", "five_channel", "sending"):
                if k in d:
                    upd[k] = bool(d[k])
            if "aux" in d and len(d["aux"]) == 3:
                upd["aux"] = [self._clamp(x) for x in d["aux"]]
            with sim.lock:
                sim.board.set_inputs(**upd)
            return {"ok": True}

        def _control(self, d):
            a = d.get("action")
            if a == "pause": sim.paused = True
            elif a == "resume": sim.paused = False
            elif a == "reset": sim.reset()
            elif a == "speed": sim.speed = max(0.05, min(50.0, float(d.get("value", 1))))
            return {"ok": True}

        def _events(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            seq = 0
            try:
                while True:
                    snap = sim.snapshot()
                    text, seq2 = sim.console_since(seq)
                    snap["console"] = text
                    if seq == 0 and seq2 > len(text):   # first connect: nothing lost, just start here
                        pass
                    seq = seq2
                    self.wfile.write(b"data: " + json.dumps(snap).encode() + b"\n\n")
                    self.wfile.flush()
                    time.sleep(0.05)
            except (BrokenPipeError, ConnectionResetError, OSError):
                return

    srv = ThreadingHTTPServer((host, port), Handler)
    srv.daemon_threads = True
    return srv
