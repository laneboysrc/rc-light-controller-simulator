"""Background thread that runs the simulated light controller in real time."""
from __future__ import annotations

import threading
import time

from .board import Board
from .config_parser import ConfigParser
from .mcu import MCU


def _read_firmware_config(firmware: bytes) -> dict | None:
    structure = "LIGHT_CONTROLLER_CONFIG_T"
    try:
        parser = ConfigParser(firmware)
        version = parser.get(structure, "firmware_version")
    except (KeyError, ValueError, OSError):
        print("Firmware version unavailable", flush=True)
        return None

    print(f"Firmware version: {version}", flush=True)
    try:
        config = {name: parser.get(structure, name) for name in (
            "mode", "aux_type", "aux_function", "aux2_type", "aux2_function",
            "aux3_type", "aux3_function", "aux_channel_offset",
        )}
        config["flags"] = {
            "slave_output": parser.get(structure, ("flags", "slave_output")),
            "ch3_is_momentary": parser.get(structure, ("flags", "ch3_is_momentary")),
            "ch3_is_two_button": parser.get(structure, ("flags", "ch3_is_two_button")),
        }
        config["flags2"] = {
            "multi_aux": parser.get(structure, ("flags2", "multi_aux")),
            "servo_output_enabled": parser.get(structure, ("flags2", "servo_output_enabled")),
            "uart_diagnostics_enabled": parser.get(structure, ("flags2", "uart_diagnostics_enabled")),
        }
    except (KeyError, ValueError, OSError):
        return None
    return config


def _normalize_hardware(hardware: str) -> str:
    if not isinstance(hardware, str) or hardware.lower() not in ("mk4", "mk4p", "mk4s"):
        raise ValueError("Hardware must be mk4, mk4p, or mk4s.")
    return "mk4s" if hardware.lower() == "mk4s" else "mk4"


class Simulation:
    STEP_MS = 5.0

    def __init__(self, firmware: bytes, ram_seed: int | None = None, *, hardware: str | None = None):
        self.ram_seed = ram_seed
        self.lock = threading.RLock()
        self.measured_speed = 0.0
        self._stop = False
        self.hardware_override = hardware is not None
        self._firmware_config = _read_firmware_config(firmware)
        self._build(firmware, self._firmware_config, _normalize_hardware(hardware or "mk4"))
        self._firmware_revision = 0
        self.thread = threading.Thread(
            target=self._loop, name="sim", daemon=True)

    def _build(self, firmware: bytes, config: dict | None, hardware: str) -> None:
        mcu = MCU(firmware, self.ram_seed, gpio14_level=int(hardware != "mk4s"))
        board = Board(mcu, config, hardware=hardware)
        self.firmware, self.mcu, self.board = firmware, mcu, board

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self._stop = True

    def reset(self) -> None:
        with self.lock:
            self._restart(self.firmware, self._firmware_config)

    def select_hardware(self, hardware: str, *, restore: bool = False) -> None:
        hardware = _normalize_hardware(hardware)
        with self.lock:
            if restore and self.hardware_override:
                return
            if hardware != self.board.hardware:
                self._restart(self.firmware, self._firmware_config, hardware)

    def load_firmware(self, firmware: bytes) -> None:
        with self.lock:
            config = _read_firmware_config(firmware)
            self._restart(firmware, config)
            self._firmware_config = config
            self._firmware_revision += 1

    def _restart(self, firmware: bytes, config: dict | None, hardware: str | None = None) -> None:
        console_seq = self.board.console_seq
        self._build(firmware, config, hardware or self.board.hardware)
        # Keep the console cursor valid for existing event streams.
        self.board.console_seq = console_seq
        self.measured_speed = 0.0

    def _loop(self) -> None:
        wall0, sim0 = time.perf_counter(), 0.0
        previous_mcu = None
        while not self._stop:
            with self.lock:
                mcu = self.mcu
                if mcu is not previous_mcu:
                    wall0, sim0 = time.perf_counter(), 0.0
                    previous_mcu = mcu
                fault = mcu.cpu.fault
                if not fault:
                    self.board.pump()
                    mcu.run_ms(self.STEP_MS)
                sim_ms = mcu.cycles * 1000 / mcu.main_clock
            if fault:
                time.sleep(0.05)
                continue
            elapsed = time.perf_counter() - wall0
            target = (sim_ms - sim0) / 1000.0
            if elapsed < target:
                time.sleep(target - elapsed)
            if elapsed > 0.5:
                # Include the pacing sleep and use the same boundary for both samples.
                now = time.perf_counter()
                with self.lock:
                    if mcu is self.mcu:
                        self.measured_speed = target / (now - wall0)
                wall0 = now
                sim0 = sim_ms

    def snapshot(self) -> dict:
        with self.lock:
            s = self.board.snapshot()
            s["hardware_override"] = self.hardware_override
            s["firmware_config"] = self._firmware_config
            s["firmware_revision"] = self._firmware_revision
        s["measured_speed"] = round(self.measured_speed, 2)
        return s

    def console_since(self, seq: int) -> tuple[str, int]:
        with self.lock:
            b = self.board
            new = min(b.console_seq - seq, len(b.console))
            data = bytes(list(b.console)[
                         len(b.console) - new:]) if new > 0 else b""
            return data.decode("latin-1"), b.console_seq
