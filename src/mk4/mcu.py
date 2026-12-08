"""LPC824 system-on-chip: wires CPU, bus and peripherals together."""
from __future__ import annotations

import logging
import os
from typing import Callable

from . import peripherals as P
from .cpu import CortexM0Plus

log = logging.getLogger("mk4.mcu")


class MCU:
    main_clock = 12_000_000          # FRO 12 MHz, no PLL

    def __init__(self, firmware: bytes, ram_seed: int | None = None,
                 trace: bool = False, *, gpio14_level: int = 1):
        self.pages: dict[int, P.Peripheral] = {}
        self.periphs: list[P.Peripheral] = []
        self._warned: set[int] = set()
        self.cpu: CortexM0Plus  # assigned below (peripherals only touch it at run time)

        self.syscon = P.Syscon(self, trace=trace)
        self.iocon = P.Iocon(self, trace=trace)
        self.swm = P.Swm(self, trace=trace)
        self.gpio = P.Gpio(self)
        self.usart0 = P.Usart(self, 0, irq=3)
        self.spi0 = P.Spi(self, 0, irq=0)
        self.sct = P.Sct(self, trace=trace)
        for p in (self.syscon, self.iocon, self.swm, self.gpio, self.usart0, self.spi0, self.sct,
                  P.Fmc(self, trace=trace)):
            self.add(p)
        # passive blocks present on the chip but unused by this firmware role
        for name, base in (("WWDT", 0x4000_0000), ("MRT", 0x4000_4000), ("WKT", 0x4000_8000),
                           ("ADC", 0x4001_C000), ("PMU", 0x4002_0000), ("ACMP", 0x4002_4000),
                           ("INMUX", 0x4002_C000), ("I2C0", 0x4005_0000), ("I2C1", 0x4005_4000),
                           ("SPI1", 0x4005_C000), ("USART1", 0x4006_8000), ("USART2", 0x4006_C000),
                           ("CRC", 0x5000_0000), ("DMA", 0x5000_8000), ("PINT", 0xA000_4000)):
            self.add(P.RegFile(self, name, base, trace=trace))

        regions = [(0x4000_0000, 0x8_0000, self._rd, self._wr),
                   (0x5000_0000, 0x1_0000, self._rd, self._wr),
                   (0xA000_0000, 0x1_0000, self._rd, self._wr)]
        self.cpu = CortexM0Plus(regions)
        self.cpu.load_flash(firmware)
        ram = bytes(self.cpu.uc.mem_read(0x1000_0000, 0x10)) and (
            os.urandom(8192) if ram_seed is None else _prng_bytes(ram_seed, 8192))
        self.cpu.fill_ram(ram)
        self.gpio.set_external(14, gpio14_level)
        self.cpu.reset()

    # ------------------------------------------------------------------ bus
    def add(self, p: P.Peripheral) -> None:
        self.periphs.append(p)
        for page in range(p.base >> 12, (p.base + p.size + 0xFFF) >> 12):
            self.pages[page] = p

    def _rd(self, uc, off, size, base):
        addr = base + off
        p = self.pages.get(addr >> 12)
        if p is None:
            self._warn(addr, "read")
            return 0
        return p.read(addr - p.base, size)

    def _wr(self, uc, off, size, val, base):
        addr = base + off
        p = self.pages.get(addr >> 12)
        if p is None:
            self._warn(addr, "write")
            return
        p.write(addr - p.base, size, val)

    def _warn(self, addr: int, kind: str) -> None:
        if (addr >> 12) not in self._warned:
            self._warned.add(addr >> 12)
            log.warning("%s of unmodelled peripheral address 0x%08x", kind, addr)

    # ------------------------------------------------------------ run control
    @property
    def cycles(self) -> int:
        return self.cpu.cycles

    def on_swm_change(self) -> None:
        pass

    def _tick(self, cycles: int) -> None:
        for p in self.periphs:
            p.tick(cycles)

    def run_cycles(self, n: int) -> None:
        next_event = self.sct.next_capture_cycle if self.sct.next_capture_cycle() is not None else None
        self.cpu.run(n, self._tick, next_event)

    def run_ms(self, ms: float) -> None:
        self.run_cycles(int(self.main_clock * ms / 1000))


def _prng_bytes(seed: int, n: int) -> bytes:
    import random
    return random.Random(seed).randbytes(n)
