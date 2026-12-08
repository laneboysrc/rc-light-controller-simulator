"""NXP LPC824 peripheral models (only what the light-controller firmware uses)."""
from __future__ import annotations

import logging
from collections import deque
from typing import Callable

log = logging.getLogger("mk4.mcu")

M32 = 0xFFFF_FFFF


class Peripheral:
    """Memory-mapped register block with sub-word access support."""

    name = "?"
    base = 0
    size = 0x1000

    def __init__(self, mcu: "MCU"):  # noqa: F821
        self.mcu = mcu

    # raw 32-bit accessors; subclasses override these
    def read32(self, off: int) -> int:
        return 0

    def write32(self, off: int, val: int) -> None:
        pass

    def peek32(self, off: int) -> int:
        return self.read32(off)

    def tick(self, cycles: int) -> None:
        pass

    # generic sub-word handling
    def read(self, off: int, size: int) -> int:
        if size == 4:
            return self.read32(off) & M32
        word = self.read32(off & ~3)
        return (word >> ((off & 3) * 8)) & ((1 << (8 * size)) - 1)

    def write(self, off: int, size: int, val: int) -> None:
        if size == 4:
            self.write32(off, val & M32)
            return
        sh = (off & 3) * 8
        mask = ((1 << (8 * size)) - 1) << sh
        word = (self.peek32(off & ~3) & ~mask) | ((val << sh) & mask)
        self.write32(off & ~3, word)


class RegFile(Peripheral):
    """Plain read/write storage; logs first-time accesses (used for passive blocks)."""

    def __init__(self, mcu, name, base, size=0x1000, trace=False):
        super().__init__(mcu)
        self.name, self.base, self.size = name, base, size
        self.regs: dict[int, int] = {}
        self.trace = trace

    def read32(self, off):
        return self.regs.get(off, 0)

    def write32(self, off, val):
        if self.trace:
            log.info("%s[0x%03x] <- 0x%08x", self.name, off, val)
        self.regs[off] = val


class Syscon(RegFile):
    DEVICE_ID = 0x0000_8241          # LPC824M201JHI33

    def __init__(self, mcu, trace=False):
        super().__init__(mcu, "SYSCON", 0x4004_8000, trace=trace)
        self.regs[0x004] = 0x0000_00FF      # PRESETCTRL: everything out of reset
        self.regs[0x080] = 0x0000_0000      # SYSAHBCLKCTRL
        self.regs[0x00C] = 1                # SYSPLLSTAT: locked

    def read32(self, off):
        if off == 0x3F8:
            return self.DEVICE_ID
        if off in (0x044, 0x074, 0x084):    # clock-source update-enable registers always read 1
            return 1
        return super().read32(off)

    def usart_pclk(self) -> float:
        """U_PCLK = main_clk / UARTCLKDIV / (1 + MULT/(DIV+1))"""
        main = self.mcu.main_clock
        div = self.regs.get(0x094, 0) or 1
        frg_div = self.regs.get(0x0F0, 0)
        frg_mul = self.regs.get(0x0F4, 0)
        return (main / div) / (1.0 + frg_mul / (frg_div + 1.0))


class Iocon(RegFile):
    def __init__(self, mcu, trace=False):
        super().__init__(mcu, "IOCON", 0x4004_4000, trace=trace)


class Fmc(RegFile):
    def __init__(self, mcu, trace=False):
        super().__init__(mcu, "FMC", 0x4004_0000, trace=trace)


class Sct(RegFile):
    """SCT register storage with direct injection of servo-reader captures."""

    EVEN = 0x0F0
    EVFLAG = 0x0F4
    CAP = 0x100
    EVENT_CTRL = 0x304
    IRQ = 9
    SERVO_EVENTS = 0b1110
    SERVO_COUNTER_HZ = 2_000_000

    def __init__(self, mcu, trace=False):
        super().__init__(mcu, "SCT", 0x5000_4000, trace=trace)
        self._captures: list[tuple[int, int, int, int | None]] = []

    def servo_reader_ready(self, multi_aux: bool) -> bool:
        events = self.SERVO_EVENTS | int(multi_aux)
        return self.read32(self.EVEN) & events == events

    def queue_servo_frame(self, start_cycle: int, pulse_widths_us: tuple[int, int, int],
                          aux_pulse_widths_us: dict[int, int]) -> None:
        cycles_per_us = self.mcu.main_clock // 1_000_000
        self._captures = []
        pulses = [(event, width, None) for event, width in enumerate(pulse_widths_us, 1)]
        pulses.extend((0, width, pin) for pin, width in aux_pulse_widths_us.items())
        for event, width, pin in pulses:
            self._captures.append((start_cycle, event, 1, pin))
            self._captures.append((start_cycle + width * cycles_per_us, event, 2, pin))
        self._captures.sort()

    def cancel_servo_frame(self) -> None:
        self._captures.clear()

    def next_capture_cycle(self) -> int | None:
        return self._captures[0][0] if self._captures else None

    def tick(self, cycles: int) -> None:
        events = 0
        while self._captures and self._captures[0][0] <= self.mcu.cycles:
            cycle, channel, edge, pin = self._captures.pop(0)
            # Firmware switches CTIN_0 between AUX2 and AUX3. Use the routing
            # at the time of each edge, including after a mid-frame switch.
            if pin is not None and pin != self.mcu.swm.pin_of("SCT_PIN0_I"):
                continue
            # If a frame was cut short, the ISR can still be waiting for its falling edge.
            condition = (self.read32(self.EVENT_CTRL + 8 * channel) >> 10) & 3
            if condition != edge:
                continue
            off = self.CAP + 4 * channel
            timestamp = (cycle * self.SERVO_COUNTER_HZ // self.mcu.main_clock) & 0xFFFF
            self.regs[off] = (self.read32(off) & 0xFFFF0000) | timestamp
            events |= 1 << channel
        if events:
            self.regs[self.EVFLAG] = self.read32(self.EVFLAG) | events
            self._update_irq()

    def write(self, off, size, val):
        if (off & ~3) == self.EVFLAG:
            # W1C sub-word writes must leave the other bytes alone.
            self.write32(self.EVFLAG, val << (8 * (off & 3)))
        else:
            super().write(off, size, val)

    def write32(self, off, val):
        if off == self.EVFLAG:
            self.regs[off] = self.read32(off) & ~val
        else:
            super().write32(off, val)
        if off in (self.EVEN, self.EVFLAG):
            self._update_irq()

    def _update_irq(self) -> None:
        self.mcu.cpu.set_irq_line(self.IRQ, bool(self.read32(self.EVEN) & self.read32(self.EVFLAG)))


# PINASSIGN function tables (LPC82x, UM10800 table 7.x). Each entry is a 32-bit
# register with four 8-bit fields (PIO number, 0xFF = not assigned).
SWM_FUNCS = [
    ["U0_TXD_O", "U0_RXD_I", "U0_RTS_O", "U0_CTS_I"],
    ["U0_SCLK_IO", "U1_TXD_O", "U1_RXD_I", "U1_RTS_O"],
    ["U1_CTS_I", "U1_SCLK_IO", "U2_TXD_O", "U2_RXD_I"],
    ["U2_RTS_O", "U2_CTS_I", "U2_SCLK_IO", "SPI0_SCK_IO"],
    ["SPI0_MOSI_IO", "SPI0_MISO_IO", "SPI0_SSEL0_IO", "SPI0_SSEL1_IO"],
    ["SPI0_SSEL2_IO", "SPI0_SSEL3_IO", "SPI1_SCK_IO", "SPI1_MOSI_IO"],
    ["SPI1_MISO_IO", "SPI1_SSEL0_IO", "SPI1_SSEL1_IO", "SCT_PIN0_I"],
    ["SCT_PIN1_I", "SCT_PIN2_I", "SCT_PIN3_I", "SCT_OUT0_O"],
    ["SCT_OUT1_O", "SCT_OUT2_O", "SCT_OUT3_O", "SCT_OUT4_O"],
    ["SCT_OUT5_O", "I2C1_SDA_IO", "I2C1_SCL_IO", "I2C2_SDA_IO"],
    ["I2C2_SCL_IO", "I2C3_SDA_IO", "I2C3_SCL_IO", "ADC_PINTRIG0_I"],
    ["ADC_PINTRIG1_I", "ACMP_O_O", "CLKOUT_O", "GPIO_INT_BMAT_O"],
]


class Swm(RegFile):
    def __init__(self, mcu, trace=False):
        super().__init__(mcu, "SWM", 0x4000_C000, trace=trace)
        for i in range(len(SWM_FUNCS)):
            self.regs[i * 4] = 0xFFFF_FFFF
        self.regs[0x1C0] = 0xFFFF_FFFF   # PINENABLE0 (fixed-function pins all disabled)

    def pin_of(self, func: str) -> int | None:
        for i, names in enumerate(SWM_FUNCS):
            if func in names:
                v = (self.regs.get(i * 4, 0xFFFF_FFFF) >> (8 * names.index(func))) & 0xFF
                return None if v == 0xFF else v
        return None

    def write32(self, off, val):
        super().write32(off, val)
        if off < len(SWM_FUNCS) * 4:
            self.mcu.on_swm_change()


class Gpio(Peripheral):
    """LPC82x GPIO port 0 (byte/word pin registers and port registers)."""

    name = "GPIO"
    base = 0xA000_0000
    size = 0x4000
    NPINS = 29

    def __init__(self, mcu):
        super().__init__(mcu)
        self.dir = 0
        self.out = 0
        self.mask = 0
        self.ext_in = 0xFFFF_FFFF       # level driven by the outside world (pull-ups)
        self.listeners: list[Callable[[int, int, int], None]] = []

    # --- helpers
    def pin_level(self, pin: int) -> int:
        """Level on the pin as seen by the firmware / the board."""
        if self.dir >> pin & 1:
            return self.out >> pin & 1
        return self.ext_in >> pin & 1

    def pins_value(self) -> int:
        return (self.out & self.dir) | (self.ext_in & ~self.dir) & M32

    def set_external(self, pin: int, level: int) -> None:
        if level:
            self.ext_in |= 1 << pin
        else:
            self.ext_in &= ~(1 << pin)

    def _set_out(self, new_out: int, new_dir: int | None = None) -> None:
        old_pins = self.pins_value()
        self.out = new_out & M32
        if new_dir is not None:
            self.dir = new_dir & M32
        diff = old_pins ^ self.pins_value()
        if diff:
            now = self.mcu.cycles
            for pin in range(self.NPINS):
                if diff >> pin & 1:
                    lvl = self.pins_value() >> pin & 1
                    for cb in self.listeners:
                        cb(pin, lvl, now)

    # --- register access
    def read32(self, off):
        if off < 0x1000:                       # B0..B28 byte pin registers
            return self.pin_level(off) if off < self.NPINS else 0
        if off < 0x2000:                       # W0..W28 word pin registers
            p = (off - 0x1000) >> 2
            return (0xFFFF_FFFF if self.pin_level(p) else 0) if p < self.NPINS else 0
        if off == 0x2000: return self.dir
        if off == 0x2080: return self.mask
        if off == 0x2100: return self.pins_value()
        if off == 0x2180: return self.pins_value() & ~self.mask
        if off in (0x2200, 0x2280, 0x2300): return self.out
        return 0

    def write32(self, off, val):
        if off < 0x1000:
            if off < self.NPINS:
                self._set_out((self.out & ~(1 << off)) | ((val & 1) << off))
        elif off < 0x2000:
            p = (off - 0x1000) >> 2
            if p < self.NPINS:
                self._set_out((self.out & ~(1 << p)) | ((1 if val else 0) << p))
        elif off == 0x2000: self._set_out(self.out, val)
        elif off == 0x2080: self.mask = val
        elif off == 0x2100: self._set_out(val)
        elif off == 0x2180: self._set_out((self.out & self.mask) | (val & ~self.mask))
        elif off == 0x2200: self._set_out(self.out | val)
        elif off == 0x2280: self._set_out(self.out & ~val)
        elif off == 0x2300: self._set_out(self.out ^ val)
        elif off == 0x2380: self._set_out(self.out, self.dir | val)
        elif off == 0x2400: self._set_out(self.out, self.dir & ~val)
        elif off == 0x2480: self._set_out(self.out, self.dir ^ val)

    def peek32(self, off):
        return self.read32(off)

    def read(self, off, size):
        # byte/half access to the *byte pin* area behaves like the 32-bit value's low bits
        if off < 0x1000 and size == 1:
            return self.read32(off) & 1
        return super().read(off, size)

    def write(self, off, size, val):
        if off < 0x1000 and size == 1:
            self.write32(off, val)
            return
        super().write(off, size, val)


class Usart(Peripheral):
    """LPC82x USART (asynchronous mode only)."""

    STAT_RXRDY, STAT_TXRDY, STAT_TXIDLE = 1 << 0, 1 << 2, 1 << 3
    W1C_MASK = (1 << 5) | (1 << 8) | (1 << 11) | (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15)

    def __init__(self, mcu, index: int, irq: int):
        super().__init__(mcu)
        self.name = "USART%d" % index
        self.base = 0x4006_4000 + 0x4000 * index
        self.irq = irq
        self.cfg = self.ctl = self.inten = self.brg = 0
        self.osr = 15
        self.stat_flags = 0            # latched error/status bits (W1C)
        self.rxdat = 0
        self.rxrdy = False
        self.rx_queue: deque[tuple[float, int, float | None]] = deque()
        self.rx_next_cycle = 0.0
        self.rx_ready_at = 0.0
        self.tx_sink: Callable[[int], None] = lambda b: None
        self.rx_bytes_delivered = 0
        self.overruns = 0

    # --- timing
    def char_cycles(self) -> float:
        """CPU cycles occupied by one 10-bit character on the wire."""
        pclk = self.mcu.syscon.usart_pclk()
        bit_rate = pclk / ((self.osr + 1) * (self.brg + 1))
        return 10.0 * self.mcu.main_clock / bit_rate

    def baud(self) -> float:
        pclk = self.mcu.syscon.usart_pclk()
        return pclk / ((self.osr + 1) * (self.brg + 1))

    def feed(self, data: bytes, *, char_cycles: float | None = None) -> None:
        start = max(self.mcu.cycles, self.rx_next_cycle)
        step = self.char_cycles() if char_cycles is None else char_cycles
        for b in data:
            self.rx_queue.append((start, b, char_cycles))
            start += step
        self.rx_next_cycle = start

    @property
    def enabled(self) -> bool:
        return bool(self.cfg & 1)

    def stat(self) -> int:
        s = self.stat_flags | self.STAT_TXRDY | self.STAT_TXIDLE
        if self.rxrdy:
            s |= self.STAT_RXRDY
        if not self.rx_queue:
            s |= 1 << 1       # RXIDLE
        return s

    def update_irq(self) -> None:
        self.mcu.cpu.set_irq_line(self.irq, bool(self.stat() & self.inten & 0xF96D))

    def tick(self, cycles: int) -> None:
        # one holding register: deliver at most one character per tick and keep
        # slices short while characters are in flight so the ISR can keep up
        if self.rx_queue and self.enabled:
            t, b, char_cycles = self.rx_queue[0]
            now = self.mcu.cycles
            if t <= now and now >= self.rx_ready_at:
                self.rx_ready_at = now + (self.char_cycles() if char_cycles is None else char_cycles)
                self.rx_queue.popleft()
                if self.rxrdy:
                    self.stat_flags |= 1 << 8        # OVERRUNINT
                    self.overruns += 1
                else:
                    self.rxdat = b
                    self.rxrdy = True
                    self.rx_bytes_delivered += 1
        self.mcu.cpu.slice_limit = 400 if (self.rx_queue or self.rxrdy) else None
        self.update_irq()

    def read32(self, off):
        if off == 0x00: return self.cfg
        if off == 0x04: return self.ctl
        if off == 0x08: return self.stat()
        if off in (0x0C, 0x10): return self.inten
        if off in (0x14, 0x18):
            v = self.rxdat
            self.rxrdy = False
            self.update_irq()
            return v
        if off == 0x20: return self.brg
        if off == 0x24: return self.stat() & self.inten
        if off == 0x28: return self.osr
        return 0

    def peek32(self, off):
        if off in (0x14, 0x18):
            return self.rxdat
        return self.read32(off)

    def write32(self, off, val):
        if off == 0x00: self.cfg = val
        elif off == 0x04: self.ctl = val
        elif off == 0x08: self.stat_flags &= ~(val & self.W1C_MASK)
        elif off == 0x0C: self.inten |= val
        elif off == 0x10: self.inten &= ~val
        elif off == 0x1C:
            if self.cfg & 1:
                self.tx_sink(val & 0xFF)
        elif off == 0x20: self.brg = val & 0xFFFF
        elif off == 0x28: self.osr = val & 0xF
        self.update_irq()


class Spi(Peripheral):
    """LPC82x SPI in master mode. Transfers complete instantly (STAT always ready).

    SSEL0 is tracked explicitly because the light controller wires it to the
    TLC5940 XLAT input: SSEL falling = transfer start, rising = latch.
    """

    STAT_ENDTRANSFER = 1 << 7

    def __init__(self, mcu, index: int, irq: int):
        super().__init__(mcu)
        self.name = "SPI%d" % index
        self.base = 0x4005_8000 + 0x4000 * index
        self.irq = irq
        self.cfg = self.dly = self.div = 0
        self.inten = 0
        self.txctl = 0
        self.rxdat = 0
        self.rxdat_valid = False
        self.stat_flags = 0
        self.ssel0 = 1                     # SSEL0 line level (idle high)
        self.on_frame: Callable[[int, int], None] = lambda data, nbits: None
        self.on_ssel0: Callable[[int], None] = lambda level: None
        self.frames = 0

    def stat(self) -> int:
        s = self.stat_flags | (1 << 1) | (1 << 8)       # TXRDY, MSTIDLE
        if self.rxdat_valid:
            s |= 1
        return s

    def _set_ssel0(self, level: int) -> None:
        if level != self.ssel0:
            self.ssel0 = level
            self.on_ssel0(level)

    def _transfer(self, data: int, ctl: int) -> None:
        nbits = ((ctl >> 24) & 0xF) + 1
        if not (ctl >> 16) & 1:                         # TXSSEL0_N == 0 -> assert SSEL0
            self._set_ssel0(0)
        self.frames += 1
        self.on_frame(data & ((1 << nbits) - 1), nbits)
        self.rxdat = 0
        self.rxdat_valid = not (ctl & (1 << 22))       # RXIGNORE
        if ctl & (1 << 20):                            # EOT: deassert after this frame
            self._set_ssel0(1)
        self.update_irq()

    def update_irq(self) -> None:
        self.mcu.cpu.set_irq_line(self.irq, bool(self.stat() & self.inten & 0x1FF))

    def read32(self, off):
        if off == 0x00: return self.cfg
        if off == 0x04: return self.dly
        if off == 0x08: return self.stat()
        if off in (0x0C, 0x10): return self.inten
        if off == 0x14:
            self.rxdat_valid = False
            return self.rxdat
        if off == 0x20: return self.txctl
        if off == 0x24: return self.div
        if off == 0x28: return self.stat() & self.inten
        return 0

    def peek32(self, off):
        if off == 0x14:
            return self.rxdat
        return self.read32(off)

    def write32(self, off, val):
        if off == 0x00: self.cfg = val
        elif off == 0x04: self.dly = val
        elif off == 0x08:
            self.stat_flags &= ~(val & 0xC)
            if val & self.STAT_ENDTRANSFER:            # force end of transfer
                self._set_ssel0(1)
        elif off == 0x0C: self.inten |= val
        elif off == 0x10: self.inten &= ~val
        elif off == 0x18:                              # TXDATCTL: data + control in one write
            self.txctl = val & 0xFFFF_0000
            if self.cfg & 1:
                self._transfer(val & 0xFFFF, val)
        elif off == 0x1C:                              # TXDAT: uses TXCTL for length / flags
            if self.cfg & 1:
                self._transfer(val & 0xFFFF, self.txctl)
        elif off == 0x20: self.txctl = val & 0xFFFF_0000
        elif off == 0x24: self.div = val
        self.update_irq()
