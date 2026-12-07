"""Background thread that runs the simulated light controller in real time."""
from __future__ import annotations

import threading
import time

from .board import Board
from .config_parser import ConfigParser
from .mcu import MCU


def _print_firmware_version(firmware: bytes) -> None:
    try:
        version = ConfigParser(firmware).get("LIGHT_CONTROLLER_CONFIG_T", "firmware_version")
    except (KeyError, ValueError, OSError):
        print("Firmware version unavailable", flush=True)
    else:
        print(f"Firmware version: {version}", flush=True)


class Simulation:
    STEP_MS = 5.0

    def __init__(self, firmware: bytes, ram_seed: int | None = None):
        self.ram_seed = ram_seed
        self.lock = threading.RLock()
        self.measured_speed = 0.0
        self._stop = False
        self._build(firmware)
        _print_firmware_version(firmware)
        self.thread = threading.Thread(
            target=self._loop, name="sim", daemon=True)

    def _build(self, firmware: bytes) -> None:
        mcu = MCU(firmware, self.ram_seed)
        board = Board(mcu)
        self.firmware, self.mcu, self.board = firmware, mcu, board

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self._stop = True

    def reset(self) -> None:
        with self.lock:
            self._restart(self.firmware, five_channel=self.board.five_channel)

    def load_firmware(self, firmware: bytes) -> None:
        with self.lock:
            self._restart(firmware, **self.board.inputs())
            _print_firmware_version(firmware)

    def _restart(self, firmware: bytes, **inputs) -> None:
        console_seq = self.board.console_seq
        self._build(firmware)
        self.board.set_inputs(**inputs)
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
        s["measured_speed"] = round(self.measured_speed, 2)
        return s

    def console_since(self, seq: int) -> tuple[str, int]:
        with self.lock:
            b = self.board
            new = min(b.console_seq - seq, len(b.console))
            data = bytes(list(b.console)[
                         len(b.console) - new:]) if new > 0 else b""
            return data.decode("latin-1"), b.console_seq
