"""Background thread that runs the simulated light controller in real time."""
from __future__ import annotations

import threading
import time

from .board import Board
from .mcu import MCU


class Simulation:
    STEP_MS = 5.0

    def __init__(self, firmware: bytes, ram_seed: int | None = None):
        self.firmware = firmware
        self.ram_seed = ram_seed
        self.lock = threading.RLock()
        self.measured_speed = 0.0
        self._stop = False
        self._build()
        self.thread = threading.Thread(
            target=self._loop, name="sim", daemon=True)

    def _build(self) -> None:
        keep = getattr(self, "board", None)
        self.mcu = MCU(self.firmware, self.ram_seed)
        self.board = Board(self.mcu)
        # Preserve the user's input settings across reset
        if keep is not None:
            self.board.set_inputs(**{k: getattr(keep, k) for k in
                                     ("steering", "throttle", "ch3",
                                      "initializing", "five_channel",
                                      "aux", "no_signal")})

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self._stop = True

    def reset(self) -> None:
        with self.lock:
            self._build()

    def _loop(self) -> None:
        wall0, sim0 = time.perf_counter(), 0.0
        while not self._stop:
            if self.mcu.cpu.fault:
                time.sleep(0.05)
                wall0 = time.perf_counter()
                sim0 = self.mcu.cycles * 1000 / self.mcu.main_clock
                continue
            with self.lock:
                self.board.pump()
                self.mcu.run_ms(self.STEP_MS)
                sim_ms = self.mcu.cycles * 1000 / self.mcu.main_clock
            elapsed = time.perf_counter() - wall0
            target = (sim_ms - sim0) / 1000.0
            if elapsed < target:
                time.sleep(target - elapsed)
            if elapsed > 0.5:
                self.measured_speed = (sim_ms - sim0) / 1000.0 / elapsed
                wall0 = time.perf_counter()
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
