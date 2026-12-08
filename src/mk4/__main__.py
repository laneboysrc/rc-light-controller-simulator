"""Command line entry point: ``uv run mk4``."""
from __future__ import annotations

import argparse
import errno
import logging
import threading
import webbrowser
from pathlib import Path

from .firmware import looks_like_intel_hex, parse_intel_hex
from .runner import Simulation
from .server import make_server

_HEX_SUFFIXES = {".hex", ".ihex", ".ihx", ".h86"}
_FIRMWARE_NAMES = ("firmware.bin", "firmware.hex")


def load_firmware(path: Path) -> bytes:
    """Read a firmware file, accepting either a raw binary or an Intel HEX file."""
    data = path.read_bytes()
    if path.suffix.lower() not in _HEX_SUFFIXES and not looks_like_intel_hex(data):
        return data
    try:
        image = parse_intel_hex(data)
    except ValueError as e:
        raise SystemExit("%s: invalid Intel HEX file: %s" % (path, e)) from e
    logging.getLogger("mk4").info("%s: Intel HEX -> %d byte binary image", path, len(image))
    return image


def find_firmware(arg: str | None) -> Path:
    if arg:
        return Path(arg)
    here = Path(__file__).resolve()
    for d in (Path.cwd(), Path.cwd().parent, here.parents[2], here.parents[3]):
        for name in _FIRMWARE_NAMES:
            cand = d / name
            if cand.is_file():
                return cand
    raise SystemExit("firmware.bin / firmware.hex not found; pass --firmware PATH")


def main() -> None:
    ap = argparse.ArgumentParser(prog="mk4", description="RC light controller simulator")
    ap.add_argument("--firmware",
                    help="path to firmware image, raw binary or Intel HEX, auto-detected "
                         "(default: ./firmware.bin|hex or ../firmware.bin|hex)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--hardware", type=str.lower, choices=("mk4", "mk4p", "mk4s"),
                    help="startup hardware, overriding the browser preference (default: Mk4/Mk4P)")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--ram-seed", type=int, default=None,
                    help="seed for the power-on SRAM contents (the firmware seeds its PRNG from SRAM); "
                         "default: random")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO, format="%(name)s: %(message)s")

    fw = find_firmware(a.firmware)
    sim = Simulation(load_firmware(fw), a.ram_seed, hardware=a.hardware)
    try:
        srv = make_server(sim, a.host, a.port)
    except OSError as e:
        if e.errno != errno.EADDRINUSE:
            raise
        raise SystemExit(
            f"Cannot start the simulator: port {a.port} on {a.host} is already in use. "
            "Close the simulator instance or app using it, or use --port to choose a different port."
        ) from None
    sim.start()
    url = "http://%s:%d/" % (a.host, a.port)
    print("Simulating %s -> %s" % (fw, url))
    if not a.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        sim.stop()


if __name__ == "__main__":
    main()
