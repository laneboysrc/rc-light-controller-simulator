# Theory of operation

The simulator runs the original, unmodified firmware of the LANE Boys RC light
controller Mk4 (NXP LPC824 and TI TLC5940). It uses [Unicorn](https://www.unicorn-engine.org/)
to emulate the ARM Cortex-M0+ instruction set and Python to model the controller's
peripherals.

## What is simulated

| Block | Model |
|---|---|
| Core | Unicorn Cortex-M0 (M-class). NVIC, SysTick (1 kHz from the 12 MHz FRO), SCB and exception entry/return are done in Python (`cpu.py`): the context is saved in a private frame and restored by a tiny Thumb return stub in ROM, so Unicorn's own exception model isn't needed and cycle counts stay exact (1 instruction = 1 cycle). |
| SYSCON / IOCON / SWM / FMC | Register storage; SWM pin assignments decoded (LPC82x layout); `DEVICE_ID` = LPC824 (0x8241); USART baud derived from UARTCLKDIV/FRG. |
| GPIO | Full port 0 (byte/word pin regs, SET/CLR/NOT, DIR*), pin-change events. |
| USART0 | Async RX with wire-speed pacing + single holding register + overrun flag, RXRDY IRQ (IRQ3); TX goes to the debug console. |
| SPI0 | Master; frames go to the TLC5940, SSEL0 (PIO0_3) is the XLAT latch. |
| SCT | Direct capture timestamps and interrupts for the servo reader. The servo pulse on `OUT` is read from `MATCHREL1_H` (µs). |
| TLC5940 | 96-bit frames latch dot-correction (brightness = DC/63); 192-bit frames would latch grayscale. |
| OUT15S | Switched LED output. On when the LPC824 drives GPIO9 high. |
| Boot ROM | IAP entry stubs (always `CMD_SUCCESS`, nothing is written to flash). |

Pre-Processor frame (decoded from the firmware parser at `0x1D34`): `0x87, ST, TH, FLAGS[, AUX, AUX2, AUX3]`,
values are int8 −100…100; FLAGS bit0 = CH3, bit3 = 5-channel frame, bit4 = "init" bit; 115200 8N1, 20 ms cadence.

The **Automatic** protocol setting injects SCT capture events for steering, throttle
and AUX in `MASTER_WITH_SERVO_READER` mode. With multi-AUX enabled, it also sends
AUX2 and AUX3 through the firmware-selected input on the shared SCT capture event.
The simulator generates servo pulses every 20 ms, with input values from −100 to
100 mapped to pulse widths from 1000 to 2000 µs. Select **Servo reader** in
**Expert settings** to choose this protocol manually.
Automatic selects i-Bus for firmware in `MASTER_WITH_IBUS_READER` mode and S.Bus
in `MASTER_WITH_SBUS_READER` mode.
For firmware in `MASTER_WITH_UART_READER` mode, **Automatic** sends 5-channel
Pre-Processor frames and shows AUX2 and AUX3 only when the firmware has multi-AUX
enabled. The manual **3-channel** and **5-channel** settings send the selected
Pre-Processor frame format. With servo-reader firmware loaded, these two settings
stop receiver input.
The **i-Bus** and **S.Bus** settings select those protocols explicitly.
For either protocol, steering and throttle use CH1 and CH2.
AUX through AUX6 start at CH3 plus the firmware's `aux_channel_offset`.

## Limitations

* Outside the SCT capture model: GPIO pulse routing, CPPM, and SCT output waveforms.
* Other unmodelled peripherals and functions: I2C, ADC, DMA, MRT, WKT, watchdog, flash programming via IAP.
* UART TX and SPI complete instantly (TXRDY always set); real hardware would take wire time.
* The master can be Mk4, Mk4P, or Mk4S. The simulator always models an enabled slave as Mk4/Mk4P, with LED outputs OUT16–OUT31.
* The firmware configuration assigns light functions to LED outputs. The UI shows OUT0–OUT15 and the switched OUT15S for a Mk4/Mk4P master, or the switched outputs OUT0–OUT8 for a Mk4S master.
* VPRG/BLANK/GSCLK are never driven by the firmware, so the TLC5940 model assumes full-scale grayscale.
* The simulator does not persist settings such as channel reversing and servo endpoint adjustments.
