"""Command line entry point: ``uv run mk4``."""
from __future__ import annotations

import argparse
import logging
import re
import threading
import webbrowser
from pathlib import Path

from .runner import Simulation
from .server import make_server

# Upper bound for a flash image built from a HEX file (guards against stray
# high-address records producing a gigantic zero-padded buffer).
MAX_IMAGE_SIZE = 16 * 1024 * 1024

_HEX_LINE = re.compile(r"^:(?:[0-9A-Fa-f]{2})+$")
_HEX_SUFFIXES = {".hex", ".ihex", ".ihx", ".h86"}
_FIRMWARE_NAMES = ("firmware.bin", "firmware.hex")


def looks_like_intel_hex(data: bytes) -> bool:
    """Content sniffing: pure ASCII, every non-empty line is an Intel-HEX record."""
    if data.startswith(b"\xef\xbb\xbf"):
        data = data[3:]
    if not data.lstrip().startswith(b":"):
        return False
    try:
        text = data.decode("ascii")
    except UnicodeDecodeError:
        return False
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    return bool(lines) and all(_HEX_LINE.match(ln) for ln in lines)


def parse_intel_hex(data: bytes) -> bytes:
    """Convert Intel HEX to a flat binary image starting at address 0.

    Gaps are filled with 0xFF (erased flash). Start-address records are ignored.
    """
    text = data.decode("ascii", errors="strict").lstrip("\ufeff")
    image = bytearray()
    base = 0
    seen_eof = False

    for lineno, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        if seen_eof:
            break
        if not _HEX_LINE.match(line):
            raise ValueError("line %d: not a valid Intel HEX record" % lineno)
        rec = bytes.fromhex(line[1:])
        if len(rec) < 5:
            raise ValueError("line %d: record too short" % lineno)
        count, addr_hi, addr_lo, rtype = rec[0], rec[1], rec[2], rec[3]
        if len(rec) != count + 5:
            raise ValueError("line %d: length field does not match record size" % lineno)
        if sum(rec) & 0xFF:
            raise ValueError("line %d: checksum mismatch" % lineno)
        payload = rec[4:4 + count]
        offset = (addr_hi << 8) | addr_lo

        if rtype == 0x00:  # data
            start = base + offset
            end = start + count
            if end > MAX_IMAGE_SIZE:
                raise ValueError("line %d: address 0x%X exceeds %d MiB image limit"
                                 % (lineno, end, MAX_IMAGE_SIZE >> 20))
            if end > len(image):
                image.extend(b"\xff" * (end - len(image)))
            image[start:end] = payload
        elif rtype == 0x01:  # end of file
            seen_eof = True
        elif rtype == 0x02:  # extended segment address
            if count != 2:
                raise ValueError("line %d: bad extended segment record" % lineno)
            base = int.from_bytes(payload, "big") << 4
        elif rtype == 0x04:  # extended linear address
            if count != 2:
                raise ValueError("line %d: bad extended linear record" % lineno)
            base = int.from_bytes(payload, "big") << 16
        elif rtype in (0x03, 0x05):  # start segment / linear address: irrelevant here
            pass
        else:
            raise ValueError("line %d: unsupported record type 0x%02X" % (lineno, rtype))

    if not image:
        raise ValueError("no data records found")
    return bytes(image)


def load_firmware(path: Path) -> bytes:
    """Read a firmware file, accepting either a raw binary or an Intel HEX file."""
    data = path.read_bytes()
    is_hex = looks_like_intel_hex(data)
    if not is_hex and path.suffix.lower() in _HEX_SUFFIXES:
        # Extension says HEX but content did not validate: report why.
        try:
            parse_intel_hex(data)
        except (ValueError, UnicodeDecodeError) as e:
            raise SystemExit("%s: invalid Intel HEX file: %s" % (path, e))
        is_hex = True
    if not is_hex:
        return data
    try:
        image = parse_intel_hex(data)
    except (ValueError, UnicodeDecodeError) as e:
        raise SystemExit("%s: invalid Intel HEX file: %s" % (path, e))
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
    ap = argparse.ArgumentParser(prog="mk4", description="RC light controller simulator "
                                 "(LPC824 + TLC5940, role: Master / Pre-Processor input)")
    ap.add_argument("--firmware",
                    help="path to firmware image, raw binary or Intel HEX, auto-detected "
                         "(default: ./firmware.bin|hex or ../firmware.bin|hex)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--speed", type=float, default=1.0, help="simulation speed vs. real time")
    ap.add_argument("--cpu-mode", choices=("mclass", "thumb"), default="mclass",
                    help="Unicorn CPU mode; use 'thumb' if the M-class core misbehaves in your build")
    ap.add_argument("--ram-seed", type=int, default=None,
                    help="seed for the power-on SRAM contents (the firmware seeds its PRNG from SRAM); "
                         "default: random")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO, format="%(name)s: %(message)s")

    fw = find_firmware(a.firmware)
    sim = Simulation(load_firmware(fw), "mclass", a.ram_seed, a.speed)
    sim.start()
    srv = make_server(sim, a.host, a.port)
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
