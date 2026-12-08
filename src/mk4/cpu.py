"""Cortex-M0+ core wrapper built on the Unicorn engine.

Unicorn emulates the instruction set only. Everything an M0+ MCU adds around the
core (NVIC, SysTick, System Control Block and exception entry/return) is
modelled here in Python, so the simulator does not depend on Unicorn's (limited)
M-profile exception support.

Exception entry/return
----------------------
On entry the register context is pushed onto the active stack in a private
frame layout (r0-r3, r12, lr, xPSR-flags, pc) and LR is pointed at a tiny Thumb
"return stub" living in ROM. The stub restores the context with real Thumb
instructions, so no Unicorn stop/restart is needed and instruction counts stay
exact. The first thing the stub does is write to a magic MMIO address so the
Python side learns that the handler has returned.
"""
from __future__ import annotations

import logging
import struct
from typing import Callable

from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS
from unicorn import arm_const as A

log = logging.getLogger("mk4.cpu")

# ---------------------------------------------------------------- memory map
FLASH_BASE, FLASH_SIZE = 0x0000_0000, 32 * 1024
SRAM_BASE, SRAM_SIZE = 0x1000_0000, 8 * 1024
ROM_LPC81X_BASE, ROM_LPC81X_SIZE = 0x1FFF_0000, 0x1_0000   # LPC81x style boot ROM
ROM_LPC82X_BASE, ROM_LPC82X_SIZE = 0x0F00_0000, 0x2000     # LPC82x boot ROM
IAP_OFFSET = 0x1FF0                                         # IAP entry = base+0x1FF1
EXC_STUB_ADDR = 0x1FFF_F000                                 # exception return stub
EXC_RETURN_MMIO = 0x1FFE_0000                               # written by the stub

# Exception numbers
EXC_SYSTICK = 15
EXC_IRQ0 = 16

REG_LIST = [A.UC_ARM_REG_R0, A.UC_ARM_REG_R1, A.UC_ARM_REG_R2, A.UC_ARM_REG_R3,
            A.UC_ARM_REG_R12, A.UC_ARM_REG_LR]


def _thumb(*halfwords: int) -> bytes:
    return b"".join(struct.pack("<H", h) for h in halfwords)


def _exc_return_stub() -> bytes:
    """Return stub, assembled by hand (ARMv6-M Thumb).

    The frame (custom layout) sits at SP: [r0 r1 r2 r3 r12 lr xpsr pc].

        ldr   r0, [pc, #lit]       ; r0 = EXC_RETURN_MMIO
        str   r0, [r0]             ; tell the simulator the handler returned
        ldr   r0, [sp, #24]        ; saved flags
        msr   APSR_nzcvq, r0
        ldr   r0, [sp, #16]
        mov   r12, r0
        ldr   r0, [sp, #20]
        mov   lr, r0
        pop   {r0-r3}
        add   sp, #12              ; skip r12, lr, xpsr
        pop   {pc}
    """
    code = _thumb(
        0x4805,            # ldr r0,[pc,#20]  -> literal at offset 24
        0x6000,            # str r0,[r0,#0]
        0x9806,            # ldr r0,[sp,#24]
        0xF380, 0x8800,    # msr APSR_nzcvq, r0
        0x9804,            # ldr r0,[sp,#16]
        0x4684,            # mov r12,r0
        0x9805,            # ldr r0,[sp,#20]
        0x4686,            # mov lr,r0
        0xBC0F,            # pop {r0-r3}
        0xB003,            # add sp,#12
        0xBD00,            # pop {pc}
    )
    assert len(code) == 24, len(code)
    return code + struct.pack("<I", EXC_RETURN_MMIO)


class CortexM0Plus:
    """CPU + NVIC + SysTick + SCB."""

    SLICE = 4000   # instructions per emu_start(); trades Python overhead vs. latency

    def __init__(self, soc_bus_regions: list[tuple[int, int, Callable, Callable]],
                 cpu_mode: str = "mclass"):
        mode = UC_MODE_THUMB | UC_MODE_MCLASS if cpu_mode == "mclass" else UC_MODE_THUMB
        self.uc = Uc(UC_ARCH_ARM, mode)
        if cpu_mode == "mclass":
            try:
                self.uc.ctl_set_cpu_model(A.UC_CPU_ARM_CORTEX_M0)
            except Exception as exc:  # pragma: no cover - depends on unicorn build
                log.warning("could not select Cortex-M0 model (%s); using default M-class core", exc)
        self.cpu_mode = cpu_mode
        self.fault: str | None = None
        self.slice_limit: int | None = None
        self.cycles = 0
        self.insn_total = 0

        # ---- NVIC / SCB / SysTick state
        self.iser = 0            # enabled external IRQs (bitmask)
        self.sw_pending = 0      # latched pending (ISPR)
        self.irq_lines = 0       # level inputs driven by peripherals
        self.ipr = [0] * 8       # IPR0..7 (4 priorities per word, top 2 bits used)
        self.shpr2 = 0
        self.shpr3 = 0
        self.vtor = 0
        self.systick_ctrl = 0
        self.systick_load = 0
        self.systick_val = 0
        self.systick_flag = False
        self.systick_pending = False
        self.active: list[tuple[int, int]] = []     # (exception number, priority)
        self._primask_warned = False

        # ---- memory
        self.uc.mem_map(FLASH_BASE, FLASH_SIZE)
        self.uc.mem_map(SRAM_BASE, SRAM_SIZE)
        self.uc.mem_map(ROM_LPC81X_BASE, ROM_LPC81X_SIZE)
        self.uc.mem_map(ROM_LPC82X_BASE, ROM_LPC82X_SIZE)
        iap = _thumb(0x2200, 0x600A, 0x4770)   # movs r2,#0; str r2,[r1]; bx lr  (IAP: always CMD_SUCCESS)
        for base in (ROM_LPC81X_BASE, ROM_LPC82X_BASE):
            self.uc.mem_write(base + IAP_OFFSET, iap)
        self.uc.mem_write(ROM_LPC81X_BASE + (EXC_STUB_ADDR - ROM_LPC81X_BASE), _exc_return_stub())
        self.uc.mmio_map(EXC_RETURN_MMIO & ~0xFFF, 0x1000, self._exc_ret_read, None, self._exc_ret_write, None)

        for base, size, rd, wr in soc_bus_regions:
            self.uc.mmio_map(base, size, rd, base, wr, base)
        self.uc.mmio_map(0xE000E000, 0x1000, self._scs_read, None, self._scs_write, None)

    # ------------------------------------------------------------------ setup
    def load_flash(self, image: bytes) -> None:
        if len(image) > FLASH_SIZE:
            raise ValueError("firmware image larger than 32 KiB flash")
        self.uc.mem_write(FLASH_BASE, image.ljust(FLASH_SIZE, b"\xff"))

    def fill_ram(self, data: bytes) -> None:
        self.uc.mem_write(SRAM_BASE, data[:SRAM_SIZE].ljust(SRAM_SIZE, b"\x00"))

    def reset(self) -> None:
        sp, pc = struct.unpack("<II", bytes(self.uc.mem_read(0, 8)))
        self.uc.reg_write(A.UC_ARM_REG_SP, sp)
        self.uc.reg_write(A.UC_ARM_REG_PC, pc & ~1)
        self.entry = pc | 1
        self.active.clear()
        self.fault = None

    # -------------------------------------------------------------- register io
    @property
    def pc(self) -> int:
        return self.uc.reg_read(A.UC_ARM_REG_PC)

    @property
    def sp(self) -> int:
        return self.uc.reg_read(A.UC_ARM_REG_SP)

    def _primask(self) -> int:
        try:
            return self.uc.reg_read(A.UC_ARM_REG_PRIMASK) & 1
        except Exception:  # pragma: no cover
            if not self._primask_warned:
                log.warning("PRIMASK not readable in this Unicorn build; assuming interrupts enabled")
                self._primask_warned = True
            return 0

    # ----------------------------------------------------------- interrupt API
    def set_irq_line(self, irq: int, level: bool) -> None:
        if level:
            self.irq_lines |= 1 << irq
        else:
            self.irq_lines &= ~(1 << irq)

    def pend_irq(self, irq: int) -> None:
        self.sw_pending |= 1 << irq

    def _irq_priority(self, irq: int) -> int:
        return (self.ipr[irq >> 2] >> ((irq & 3) * 8 + 6)) & 3

    def _exc_priority(self, exc: int) -> int:
        if exc == EXC_SYSTICK:
            return (self.shpr3 >> 30) & 3
        return self._irq_priority(exc - EXC_IRQ0)

    def _current_priority(self) -> int:
        return min((p for _, p in self.active), default=4)

    def _next_exception(self) -> int | None:
        if self._primask():
            return None
        cur = self._current_priority()
        best: tuple[int, int] | None = None   # (priority, exc)
        if self.systick_pending and self._exc_priority(EXC_SYSTICK) < cur:
            best = (self._exc_priority(EXC_SYSTICK), EXC_SYSTICK)
        pend = (self.sw_pending | self.irq_lines) & self.iser
        irq = 0
        while pend:
            if pend & 1:
                exc = EXC_IRQ0 + irq
                prio = self._irq_priority(irq)
                if prio < cur and not any(e == exc for e, _ in self.active):
                    if best is None or (prio, exc) < best:
                        best = (prio, exc)
            pend >>= 1
            irq += 1
        return best[1] if best else None

    def _enter_exception(self, exc: int) -> None:
        uc = self.uc
        regs = [uc.reg_read(r) for r in REG_LIST]
        cpsr = uc.reg_read(A.UC_ARM_REG_CPSR)
        pc = uc.reg_read(A.UC_ARM_REG_PC)
        sp = uc.reg_read(A.UC_ARM_REG_SP) - 32
        uc.mem_write(sp, struct.pack("<8I", *regs, cpsr & 0xF800_0000, pc | 1))
        uc.reg_write(A.UC_ARM_REG_SP, sp)
        uc.reg_write(A.UC_ARM_REG_LR, EXC_STUB_ADDR | 1)
        vec = struct.unpack("<I", bytes(uc.mem_read(self.vtor + exc * 4, 4)))[0]
        uc.reg_write(A.UC_ARM_REG_PC, vec & ~1)
        self.active.append((exc, self._exc_priority(exc)))
        if exc == EXC_SYSTICK:
            self.systick_pending = False
        else:
            self.sw_pending &= ~(1 << (exc - EXC_IRQ0))

    def _exc_ret_read(self, uc, offset, size, ud):
        return 0

    def _exc_ret_write(self, uc, offset, size, value, ud):
        if self.active:
            self.active.pop()

    # ----------------------------------------------------------------- SysTick
    def advance_time(self, cycles: int) -> None:
        self.cycles += cycles
        if (self.systick_ctrl & 1) and self.systick_load:
            self._systick_advance(cycles)

    def _systick_advance(self, cycles: int) -> None:
        """Down-counter: LOAD..0 then reload; period is LOAD+1 clocks."""
        load, val = self.systick_load, self.systick_val
        events = 0
        if val and cycles < val:
            self.systick_val = val - cycles
            return
        if val:
            cycles -= val
            events = 1
        period = load + 1
        events += cycles // period
        rem = cycles % period
        self.systick_val = 0 if rem == 0 else load - (rem - 1)
        if events:
            self.systick_flag = True
            if self.systick_ctrl & 2:
                self.systick_pending = True

    # --------------------------------------------------------------------- SCS
    def _scs_read(self, uc, off, size, ud):
        a = off
        if a == 0x010:                       # SYST_CSR
            v = self.systick_ctrl | (0x10000 if self.systick_flag else 0) | 4
            self.systick_flag = False
            return v
        if a == 0x014: return self.systick_load
        if a == 0x018: return self.systick_val
        if a == 0x01C: return 0x4000_0000    # SYST_CALIB: no reference clock
        if a == 0x100: return self.iser      # ISER
        if a == 0x180: return self.iser      # ICER
        if a == 0x200: return self.sw_pending | self.irq_lines
        if a == 0x280: return self.sw_pending | self.irq_lines
        if 0x400 <= a < 0x420: return self.ipr[(a - 0x400) >> 2]
        if a == 0xD00: return 0x410C_C601    # CPUID: ARM Cortex-M0+ r0p1
        if a == 0xD04:                       # ICSR
            v = (self.active[-1][0] if self.active else 0)
            if self.systick_pending: v |= 1 << 26
            return v
        if a == 0xD08: return self.vtor
        if a == 0xD0C: return 0xFA05_0000
        if a == 0xD10 or a == 0xD14: return 0x204 if a == 0xD14 else 0
        if a == 0xD1C: return self.shpr2
        if a == 0xD20: return self.shpr3
        return 0

    def _scs_write(self, uc, off, size, v, ud):
        a = off
        if a == 0x010: self.systick_ctrl = v & 7
        elif a == 0x014: self.systick_load = v & 0xFFFFFF
        elif a == 0x018:
            self.systick_val = 0
            self.systick_flag = False
        elif a == 0x100: self.iser |= v
        elif a == 0x180: self.iser &= ~v
        elif a == 0x200: self.sw_pending |= v
        elif a == 0x280: self.sw_pending &= ~v
        elif 0x400 <= a < 0x420: self.ipr[(a - 0x400) >> 2] = v
        elif a == 0xD04:
            if v & (1 << 26): self.systick_pending = True
            if v & (1 << 25): self.systick_pending = False
        elif a == 0xD08: self.vtor = v & ~0x7F
        elif a == 0xD1C: self.shpr2 = v
        elif a == 0xD20: self.shpr3 = v

    # ---------------------------------------------------------------- execution
    def run(self, n_insn: int, on_slice: Callable[[int], None],
            next_event: Callable[[], int | None] | None = None) -> int:
        """Execute about ``n_insn`` instructions. ``on_slice(cycles)`` advances peripherals."""
        done = 0
        while done < n_insn and self.fault is None:
            exc = self._next_exception()
            if exc is not None:
                self._enter_exception(exc)
            step = min(self.slice_limit or self.SLICE, n_insn - done)
            if next_event is not None:
                deadline = next_event()
                if deadline is not None:
                    step = min(step, max(1, deadline - self.cycles))
            try:
                self.uc.emu_start(self.uc.reg_read(A.UC_ARM_REG_PC) | 1, 0xFFFF_FFFE, 0, step)
            except UcError as exc_:
                self.fault = "%s at pc=0x%08x" % (exc_, self.pc)
                log.error("CPU fault: %s", self.fault)
                break
            done += step
            self.insn_total += step
            self.advance_time(step)
            on_slice(step)
        return done
