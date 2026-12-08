"""Minimal HTTP + Server-Sent-Events front end (standard library only)."""
from __future__ import annotations

import json
import mimetypes
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources

from .cpu import FLASH_SIZE
from .firmware import parse_intel_hex
from .runner import Simulation

# Allow for the text overhead of Intel HEX, including one-byte records.
MAX_HEX_UPLOAD_SIZE = 1024 * 1024
FIRMWARE_PATH = "/api/firmware"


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
            if self.command == "POST" and self.path == FIRMWARE_PATH:
                self.send_header("Access-Control-Allow-Origin", "*")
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

        def do_OPTIONS(self):
            if self.path != FIRMWARE_PATH:
                return self._send(404, b"{}")
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_POST(self):
            if self.path == FIRMWARE_PATH:
                return self._load_firmware()
            n = int(self.headers.get("Content-Length", 0))
            try:
                data = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self._send(400, b'{"error":"bad json"}')
            if self.path == "/api/input":
                return self._send(200, json.dumps(self._input(data)).encode())
            if self.path == "/api/control":
                if not isinstance(data, dict):
                    return self._send(400, b'{"error":"Expected a control object."}')
                try:
                    return self._send(200, json.dumps(self._control(data)).encode())
                except ValueError as e:
                    return self._send(400, json.dumps({"error": str(e)}).encode())
            self._send(404, b"{}")

        def _load_firmware(self):
            ctype = self.headers.get_content_type()
            is_hex = ctype == "application/x-intel-hex"
            try:
                n = int(self.headers.get("Content-Length", 0))
            except ValueError:
                n = 0

            # Close the connection if rejecting an upload before reading its body.
            self.close_connection = True
            if not is_hex and ctype != "application/octet-stream":
                return self._send(415, b'{"error":"Select a .bin or .hex firmware file."}')
            if n <= 0:
                return self._send(400, b'{"error":"The firmware file is empty or its size is missing."}')
            if n > (MAX_HEX_UPLOAD_SIZE if is_hex else FLASH_SIZE):
                message = ("The Intel HEX file exceeds the 1 MiB upload limit." if is_hex
                           else "The firmware image exceeds the 32 KiB flash size.")
                return self._send(413, json.dumps({"error": message}).encode())

            data = self.rfile.read(n)
            if len(data) != n:
                return self._send(400, b'{"error":"The firmware upload was incomplete."}')
            try:
                image = parse_intel_hex(data, max_image_size=FLASH_SIZE) if is_hex else data
                if len(image) < 8:
                    raise ValueError("The firmware image is too short to contain the reset vectors.")
                sim.load_firmware(image)
            except ValueError as e:
                return self._send(400, json.dumps({"error": str(e)}).encode())
            return self._send(200, b'{"ok":true}')

        @staticmethod
        def _clamp(v, lo=-100, hi=100):
            return max(lo, min(hi, int(v)))

        def _input(self, d):
            upd = {}
            for k in ("steering", "throttle"):
                if k in d:
                    upd[k] = self._clamp(d[k])
            for k in ("ch3", "initializing", "no_signal"):
                if k in d:
                    upd[k] = bool(d[k])
            if d.get("protocol") in ("automatic", "3-channel", "5-channel", "servo", "ibus", "sbus"):
                upd["protocol"] = d["protocol"]
            if isinstance(d.get("aux"), list) and len(d["aux"]) in (3, 6):
                upd["aux"] = [self._clamp(x) for x in d["aux"]]
            with sim.lock:
                if "aux" in upd and len(upd["aux"]) == 3:
                    upd["aux"].extend(sim.board.aux[3:])
                sim.board.set_inputs(**upd)
            return {"ok": True}

        def _control(self, d):
            a = d.get("action")
            if a == "reset":
                sim.reset()
            elif a == "hardware":
                sim.select_hardware(d.get("hardware"), restore=d.get("restore") is True)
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
