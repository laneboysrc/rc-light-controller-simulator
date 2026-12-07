"""Read configuration structures from a raw light-controller firmware image."""
from __future__ import annotations

import json
import re
from collections.abc import Sequence
from importlib.resources import files
from struct import Struct

# MAGIC_T is the common header used to select the version-specific layout.
_MAGIC = (0x6372424C).to_bytes(4, "little")
_HEADER = Struct("<4xHH")
_SECTION_NAMES = {
    1: "LIGHT_CONTROLLER_CONFIG_T",
    2: "GAMMA_TABLE_T",
    16: "LOCAL_LEDS",
    32: "SLAVE_LEDS",
}


class ConfigParser:
    """Read configuration values by C structure name and member path.

    For CAR_LIGHT_ARRAY_T, use LOCAL_LEDS or SLAVE_LEDS to choose the
    section explicitly. CAR_LIGHT_ARRAY_T selects LOCAL_LEDS by default.
    Members return integers (including bitfields, enums and addresses),
    booleans, lists for arrays, or dictionaries for nested structures.
    """

    def __init__(self, firmware_bin: bytes):
        self._firmware = bytes(firmware_bin)
        self._sections = {}
        self._layouts = {}
        offset = self._firmware.find(_MAGIC)
        while offset != -1 and offset + _HEADER.size <= len(self._firmware):
            section_type, version = _HEADER.unpack_from(self._firmware, offset)
            name = _SECTION_NAMES.get(section_type)
            if name is not None:
                if name in self._sections:
                    raise ValueError(f"Multiple {name} sections in firmware")
                self._sections[name] = offset, version
            offset = self._firmware.find(_MAGIC, offset + len(_MAGIC))

    def get(self, structure: str, member: str | Sequence[str]):
        """Read a member by name or a sequence such as ["flags", "reverse_st"].

        Missing sections and members raise KeyError. An unavailable layout
        version or a truncated section raises ValueError.
        """
        section = "LOCAL_LEDS" if structure == "CAR_LIGHT_ARRAY_T" else structure
        if section not in self._sections:
            raise KeyError(f"No {section} section in firmware")
        offset, version = self._sections[section]
        layouts = self._load_layout(version)
        schema_name = "CAR_LIGHT_ARRAY_T" if section in ("LOCAL_LEDS", "SLAVE_LEDS") else section
        schema = layouts[schema_name]
        if offset + schema["size"] > len(self._firmware):
            raise ValueError(f"Truncated {section} section at firmware offset {offset:#x}")

        path = (member,) if isinstance(member, str) else tuple(member)
        if not path:
            raise ValueError("Member path cannot be empty")
        field = schema
        for name in path:
            field = next((child for child in field.get("members", ()) if child["name"] == name), None)
            if field is None:
                raise KeyError(f"{structure} has no member {'.'.join(path)}")

        return self._read_member(field, offset, schema["endianness"], layouts)

    def _load_layout(self, version: int) -> dict:
        if version not in self._layouts:
            filename = f"config_v{version}.json"
            try:
                data = files(__package__).joinpath(filename).read_text(encoding="utf-8")
            except FileNotFoundError as exc:
                raise ValueError(f"Unsupported configuration version {version}. Missing {filename}") from exc
            self._layouts[version] = {item.get("struct") or item["enum"]: item for item in json.loads(data)}
        return self._layouts[version]

    def _read_member(self, field: dict, base: int, byteorder: str, layouts: dict):
        # The JSON's offsets, even for inline children, are relative to
        # the root structure. Only array elements advance the base.
        if "array" in field:
            count = int(field["array"][1:-1])
            size = field["size"] // count
            element = {**field, "size": size}
            del element["array"]
            return [self._read_member(element, base + index * size, byteorder, layouts)
                    for index in range(count)]
        if "members" in field:
            return {child["name"]: self._read_member(child, base, byteorder, layouts)
                    for child in field["members"]}

        offset = base + field["offset"]
        c_type = field["type"].removeprefix("volatile ").removeprefix("const ")
        signed = layouts.get(c_type, {}).get("signed", False) or bool(
            re.fullmatch(r"int\d+_t|signed .+|int", c_type)
        )
        if "bits" in field:
            width = field["bits"]
            shift = field["bit"]
            size = (shift + width + 7) // 8
            data = self._firmware[offset:offset + size]
            value = (int.from_bytes(data, byteorder) >> shift) & ((1 << width) - 1)
            if signed and value & (1 << (width - 1)):
                value -= 1 << width
            return value

        data = self._firmware[offset:offset + field["size"]]
        value = int.from_bytes(data, byteorder, signed=signed)
        return bool(value) if c_type == "bool" else value
