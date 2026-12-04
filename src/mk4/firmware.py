"""Intel HEX decoding shared by the CLI and web server."""
from __future__ import annotations

import re

# Upper bound for a flash image built from a HEX file (guards against stray
# high-address records producing a gigantic zero-padded buffer).
MAX_IMAGE_SIZE = 16 * 1024 * 1024

_HEX_LINE = re.compile(r"^:(?:[0-9A-Fa-f]{2})+$")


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


def parse_intel_hex(data: bytes, max_image_size: int = MAX_IMAGE_SIZE) -> bytes:
    """Convert Intel HEX to a flat binary image starting at address 0.

    Gaps are filled with 0xFF (erased flash). Start-address records are ignored.
    """
    text = data.removeprefix(b"\xef\xbb\xbf").decode("ascii")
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
            if end > max_image_size:
                raise ValueError("line %d: address 0x%X exceeds %d KiB image limit"
                                 % (lineno, end, max_image_size // 1024))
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
