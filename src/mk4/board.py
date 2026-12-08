"""Light-controller board wiring for Mk4/Mk4P and Mk4S."""
from __future__ import annotations

import struct
from collections import deque

from .mcu import MCU

# Pin wiring observed from the firmware (LPC824 build)
PIN_SCK, PIN_XLAT, PIN_SIN, PIN_RX, PIN_TX, PIN_OUT_ISP, PIN_OUT15S = 2, 3, 23, 0, 4, 12, 9
PIN_AUX2, PIN_AUX2_S, PIN_AUX3 = 8, 6, 11
PIN_NAMES = {PIN_SCK: "SCLK", PIN_XLAT: "XLAT", PIN_SIN: "SIN", PIN_RX: "ST/Rx",
             PIN_TX: "TH/Tx", PIN_OUT_ISP: "OUT/ISP", PIN_OUT15S: "OUT15S"}
MK4S_LED_PINS = (17, 3, 2, 23, 5, 8, 9, 1, 15)
MK4S_PIN_NAMES = {PIN_RX: "ST/Rx", PIN_TX: "TH/Tx", PIN_OUT_ISP: "OUT/ISP",
                 **{pin: f"OUT{i}" for i, pin in enumerate(MK4S_LED_PINS)}}
SYNC = 0x87
MASTER_WITH_SERVO_READER = 0
MASTER_WITH_UART_READER = 1
MASTER_WITH_IBUS_READER = 5
MASTER_WITH_SBUS_READER = 6
IBUS_CHANNEL_COUNT = 14
SBUS_CHANNEL_COUNT = 16
SLAVE_LED_COUNT = 16


class Tlc5940:
    """TLC5940 16-channel LED driver.

    The firmware only ever clocks 96 bits (16 x 6-bit dot-correction values) and
    never touches VPRG/BLANK/GSCLK, so a 96-bit latch is treated as dot
    correction and a 192-bit latch as grayscale. Grayscale defaults to full
    scale, hence brightness = DC/63 (x GS/4095 if grayscale data is ever sent).
    """

    def __init__(self):
        self.shift = 0
        self.nbits = 0
        self.dc = [0] * 16
        self.gs = [4095] * 16
        self.latches = 0

    def shift_in(self, data: int, nbits: int) -> None:
        self.shift = ((self.shift << nbits) | data) & ((1 << 192) - 1)
        self.nbits += nbits

    def latch(self) -> None:
        if self.nbits > 96:
            self.gs = [(self.shift >> (12 * k)) & 0xFFF for k in range(16)]
        elif self.nbits:
            self.dc = [(self.shift >> (6 * k)) & 0x3F for k in range(16)]
        self.nbits = 0
        self.latches += 1

    def brightness(self) -> list[float]:
        return [round(self.dc[k] / 63 * self.gs[k] / 4095, 4) for k in range(16)]


class SlaveOutput:
    """Decode UART frames containing 16 dot-correction values and signed servo position."""

    def __init__(self):
        self.dc = [0] * SLAVE_LED_COUNT
        self.servo = 0
        self._frame: list[int] | None = None

    def receive(self, byte: int) -> None:
        if byte == SYNC:
            self._frame = []
        elif self._frame is not None:
            if len(self._frame) < SLAVE_LED_COUNT:
                if byte <= 63:
                    self._frame.append(byte)
                else:
                    self._frame = None
                return

            servo = byte - 256 if byte >= 128 else byte
            if -100 <= servo <= 100:
                self.dc = self._frame
                self.servo = servo
            self._frame = None

    def snapshot(self) -> dict:
        return {"dc": self.dc.copy(), "led": [round(dc / 63, 4) for dc in self.dc],
                "servo": self.servo}


def encode_preprocessor(steering: int, throttle: int, ch3: bool, initializing: bool = True,
                        aux: tuple[int, int, int] | None = None) -> bytes:
    """Pre-Processor frame: 0x87, ST, TH, flags[, AUX, AUX2, AUX3] (values -100..100)."""
    flags = (1 if ch3 else 0) | (0x10 if initializing else 0)
    if aux is not None:
        flags |= 0x08
    out = bytearray([SYNC, steering & 0xFF, throttle & 0xFF, flags])
    if aux is not None:
        out += bytes(a & 0xFF for a in aux)
    return bytes(out)


def encode_ibus(steering: int, throttle: int, aux: list[int], aux_channel_offset: int) -> bytes:
    """Encode a 32-byte i-Bus servo frame from values in the range -100..100."""
    channels = [1500] * IBUS_CHANNEL_COUNT
    channels[0] += 5 * steering
    channels[1] += 5 * throttle
    for index, value in zip(range(2 + aux_channel_offset, IBUS_CHANNEL_COUNT), aux):
        channels[index] += 5 * value
    frame = struct.pack("<BB14H", 32, 0x40, *channels)
    return frame + (0xFFFF - sum(frame)).to_bytes(2, "little")


def encode_sbus(steering: int, throttle: int, aux: list[int], aux_channel_offset: int) -> bytes:
    """Encode a 25-byte S.Bus servo frame from values in the range -100..100."""
    channels = [0] * SBUS_CHANNEL_COUNT
    channels[0], channels[1] = steering, throttle
    for index, value in zip(range(2 + aux_channel_offset, SBUS_CHANNEL_COUNT), aux):
        channels[index] = value

    # The firmware decodes raw values as (5 * raw // 8) + 880 microseconds.
    payload = 0
    for index, value in enumerate(channels):
        raw = 992 + 8 * value
        payload |= raw << (11 * index)
    return b"\x0f" + payload.to_bytes(22, "little") + b"\x00\x00"


class Board:
    def __init__(self, mcu: MCU, firmware_config: dict | None = None, *, hardware: str = "mk4"):
        self.mcu = mcu
        self.hardware = hardware
        self.firmware_config = firmware_config or {}
        self.tlc = None if hardware == "mk4s" else Tlc5940()
        self.slave = SlaveOutput() if self.firmware_config.get("flags", {}).get("slave_output") else None
        if self.tlc is not None:
            mcu.spi0.on_frame = self._spi_frame
            mcu.spi0.on_ssel0 = self._xlat
        mcu.usart0.tx_sink = self._tx
        self.console = deque(maxlen=4000)
        self.console_seq = 0
        self.pin_events = deque(maxlen=200)
        mcu.gpio.listeners.append(lambda p, l, t: self.pin_events.append((t, p, l)))
        # Receiver input state supplied by the host.
        self.steering, self.throttle, self.ch3 = 0, 0, False
        self.initializing, self.protocol, self.aux = True, "automatic", [0] * 6
        self.no_signal = False
        self.frame_period_ms = 20.0
        self._next_frame_cycle = 0

    # -- outputs -------------------------------------------------------
    def _wired(self) -> bool:
        s = self.mcu.swm
        return (s.pin_of("SPI0_SCK_IO") == PIN_SCK and s.pin_of("SPI0_MOSI_IO") == PIN_SIN
                and s.pin_of("SPI0_SSEL0_IO") == PIN_XLAT)

    def _spi_frame(self, data, nbits):
        if self._wired():
            self.tlc.shift_in(data, nbits)

    def _xlat(self, level):
        if level and self._wired():
            self.tlc.latch()

    def _tx(self, byte):
        self.console.append(byte)
        self.console_seq += 1
        if self.slave is not None:
            self.slave.receive(byte)

    def servo_pulse_us(self) -> int:
        return (self.mcu.sct.regs.get(0x204, 0) >> 16) & 0xFFFF

    # -- receiver input --------------------------------------------------
    def set_inputs(self, **kw):
        for k, v in kw.items():
            setattr(self, k, v)
        if "protocol" in kw and self._receiver_protocol() != "servo":
            self.mcu.sct.cancel_servo_frame()

    def inputs(self) -> dict:
        return {"steering": self.steering, "throttle": self.throttle, "ch3": self.ch3,
                "initializing": self.initializing, "protocol": self.protocol,
                "aux": self.aux, "no_signal": self.no_signal}

    def _receiver_protocol(self) -> str:
        if self.protocol != "automatic":
            return self.protocol
        return {
            MASTER_WITH_SERVO_READER: "servo",
            MASTER_WITH_UART_READER: "5-channel",
            MASTER_WITH_IBUS_READER: "ibus",
            MASTER_WITH_SBUS_READER: "sbus",
        }.get(self.firmware_config.get("mode"), "automatic")

    def pump(self) -> None:
        """Queue receiver frames at the configured cadence (sim time)."""
        if self.no_signal or self.mcu.cycles < self._next_frame_cycle:
            return
        period = int(self.mcu.main_clock * self.frame_period_ms / 1000)
        protocol = self._receiver_protocol()
        if protocol == "servo":
            multi_aux = bool(self.firmware_config.get("flags2", {}).get("multi_aux"))
            if self.mcu.sct.servo_reader_ready(multi_aux):
                # Schedule the first capture at the next simulated cycle.
                start = self.mcu.cycles + 1
                pulse_widths = (1500 + 5 * self.steering, 1500 + 5 * self.throttle, 1500 + 5 * self.aux[0])
                aux_pulse_widths = {}
                if multi_aux:
                    aux2_pin = PIN_AUX2_S if self.hardware == "mk4s" else PIN_AUX2
                    aux_pulse_widths = {aux2_pin: 1500 + 5 * self.aux[1], PIN_AUX3: 1500 + 5 * self.aux[2]}
                self.mcu.sct.queue_servo_frame(start, pulse_widths, aux_pulse_widths)
                self._next_frame_cycle = self.mcu.cycles + period
            return
        if protocol == "ibus":
            offset = self.firmware_config.get("aux_channel_offset", 0)
            frame = encode_ibus(self.steering, self.throttle, self.aux, offset)
        elif protocol == "sbus":
            offset = self.firmware_config.get("aux_channel_offset", 0)
            frame = encode_sbus(self.steering, self.throttle, self.aux, offset)
        elif protocol in ("3-channel", "5-channel"):
            # Servo-reader firmware also accepts Pre-Processor frames on its
            # UART. Keep those frames from driving its channels in this mode.
            if self.firmware_config.get("mode") == MASTER_WITH_SERVO_READER:
                return
            aux = tuple(self.aux[:3]) if protocol == "5-channel" else None
            frame = encode_preprocessor(int(self.steering), int(self.throttle), self.ch3, self.initializing, aux)
        else:
            return

        if protocol == "sbus":
            # Pace decoded USART bytes as 100000 baud, 8E2. Skip missed frames
            # so the firmware always sees an idle gap before the next header.
            self.mcu.usart0.feed(frame, char_cycles=self.mcu.main_clock * 12 / 100_000)
            self._next_frame_cycle = self.mcu.cycles + period
            return

        while self.mcu.cycles >= self._next_frame_cycle:
            self.mcu.usart0.feed(frame)
            self._next_frame_cycle = max(self._next_frame_cycle + period, self.mcu.cycles - period)

    def snapshot(self) -> dict:
        g = self.mcu.gpio
        if self.tlc is None:
            # Pins still configured as inputs do not drive the switched outputs.
            led = [int(bool(g.dir & g.out & (1 << pin))) for pin in MK4S_LED_PINS]
            dc = []
            out15s = False
            pin_names = MK4S_PIN_NAMES
        else:
            led = self.tlc.brightness()
            dc = self.tlc.dc.copy()
            out15s = bool(g.dir & g.out & (1 << PIN_OUT15S))
            pin_names = PIN_NAMES
        return {
            "t_ms": self.mcu.cycles * 1000 / self.mcu.main_clock,
            "hardware": self.hardware,
            "led": led,
            "dc": dc,
            "slave": self.slave.snapshot() if self.slave is not None else None,
            "out15s": out15s,
            "servo_us": self.servo_pulse_us(),
            "gpio": [g.pin_level(p) for p in range(29)],
            "gpio_dir": g.dir,
            "pin_names": pin_names,
            "fault": self.mcu.cpu.fault,
            "console_seq": self.console_seq,
            "in": self.inputs(),
        }
