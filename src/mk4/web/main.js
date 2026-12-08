/** @file Connects the simulator's browser controls and displays to its HTTP and event endpoints. */
import { formatNumber, language, setLanguage, t, translate } from "./i18n.js";
import "./rc-leds.js";
import "./rc-channel.js";
import "./rc-servo.js";
import "./lc-diagnostics.js";
import { updateLayout } from "./layout.js";

const el = {};
el.simSpeed = document.getElementById("sim-speed");
el.cpuStatus = document.getElementById("cpu-status");
el.loadFirmware = document.getElementById("load-firmware");
el.firmwareFile = document.getElementById("firmware-file");
el.firmwareStatus = document.getElementById("firmware-status");
el.firmwareModeWarning = document.getElementById("firmware-mode-warning");
el.reset = document.getElementById("reset");
el.hardware = document.getElementById("hardware");
el.leds = document.querySelector("rc-leds");
el.steering = document.getElementById("steering");
el.throttle = document.getElementById("throttle");
el.protocol = document.getElementById("protocol");
el.initializing = document.getElementById("initializing");
el.no_signal = document.getElementById("no_signal");
el.extendedAux = document.getElementById("extended-aux");
el.serialAux = document.getElementById("serial-aux");
el.servo = document.querySelector("rc-servo");
el.diagnostics = document.querySelector("lc-diagnostics");

let pendingPost = Promise.resolve();
let lastChannelPost = -Infinity;
let firmwareStatus;
// The first snapshot after connecting includes firmware_config, just like later updates.
let latestSnapshot;
const hardwareStorageKey = "rc-simulator-hardware";

// MASTER_MODE_T values from config_v2.json.
const servoReaderMode = 0; // MASTER_WITH_SERVO_READER
const uartReaderMode = 1; // MASTER_WITH_UART_READER
const ibusReaderMode = 5; // MASTER_WITH_IBUS_READER
const sbusReaderMode = 6; // MASTER_WITH_SBUS_READER
const supportedFirmwareModes = new Set([servoReaderMode, uartReaderMode, 4, ibusReaderMode, sbusReaderMode]); // STAND_ALONE is 4.
const unsupportedFirmwareModeNames = new Map([
  [2, "CPPM"],
  [3, "Slave"],
]);

function renderFirmwareModeWarning(config) {
  const mode = config?.mode;
  let warning = "";
  if (mode === servoReaderMode && config.flags2?.multi_aux) {
    warning = t("firmware.servoMultiAuxUnsupported");
  } else if (mode != null && !supportedFirmwareModes.has(mode)) {
    const name = unsupportedFirmwareModeNames.get(mode) ?? t("firmware.modeUnknown", { mode });
    warning = t("firmware.modeUnsupported", { mode: name });
  }
  if (el.firmwareModeWarning.textContent !== warning) {
    el.firmwareModeWarning.textContent = warning;
  }
}

function renderFirmwareStatus() {
  if (!firmwareStatus) return;
  const { key, values } = firmwareStatus;
  el.firmwareStatus.textContent = t(key, values);
}

/** Keep the message key and values so a language change can render the current status again. */
function showFirmwareStatus(key, values) {
  firmwareStatus = { key, values };
  renderFirmwareStatus();
}

/**
 * Queue a simulator request behind earlier requests, even if an earlier request failed.
 * @param {string} url Simulator endpoint.
 * @param {object|BodyInit} body JSON payload or raw request body.
 * @param {string} [contentType="application/json"] Content type used to encode the body.
 * @returns {Promise<Response>} Response to this request.
 */
const post = (url, body, contentType = "application/json") => {
  const request = pendingPost.then(() => {
    if (url === "/api/input") lastChannelPost = performance.now();
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: contentType === "application/json" ? JSON.stringify(body) : body,
    });
  });
  pendingPost = request.catch(() => {});
  return request;
};

/** Open the firmware file picker. */
el.loadFirmware.onclick = () => el.firmwareFile.click();

/** Upload binary or Intel HEX firmware and report whether the simulator accepted it. */
el.firmwareFile.onchange = async () => {
  const file = el.firmwareFile.files[0];
  el.firmwareFile.value = "";
  if (!file) return;

  const extension = file.name.toLowerCase().match(/\.(bin|hex)$/)?.[1];
  if (!extension) {
    showFirmwareStatus("firmware.extension");
    return;
  }
  const contentType = extension === "hex" ? "application/x-intel-hex" : "application/octet-stream";
  el.loadFirmware.disabled = true;
  showFirmwareStatus("firmware.loading", { filename: file.name });
  try {
    const response = await post("/api/firmware", file, contentType);
    if (!response.ok) {
      const { error } = await response.json();
      throw new Error(error || `HTTP ${response.status}`);
    }
    showFirmwareStatus("firmware.loaded", { filename: file.name });
  } catch (error) {
    showFirmwareStatus("firmware.failed", { filename: file.name, detail: error.message });
  } finally {
    el.loadFirmware.disabled = false;
  }
};

const auxChannels = [
  ...["aux0", "aux1", "aux2"].map((id) => document.getElementById(id)),
  ...el.serialAux.querySelectorAll("rc-channel"),
];
const channels = [el.steering, el.throttle, ...auxChannels];

// AUX_TYPE_T values from config_v2.json.
const firmwareAuxModes = ["two-position", "two-position-up-down", "momentary", "three-position", "analog"];

// AUX_FUNCTION_T values from config_v2.json.
const firmwareAuxFunctions = new Map([
  [0, "notUsed"],
  [1, "multiFunction"],
  [2, "gearbox"],
  [4, "servo"],
  [5, "indicators"],
  [6, "hazard"],
  [7, "lightSwitch"],
  [8, "disableOutputs"],
]);

/** Show the configured function for each of the firmware's three AUX inputs. */
function applyFirmwareAuxFunctions(config) {
  const functions = [config?.aux_function, config?.aux2_function, config?.aux3_function];
  functions.forEach((value, index) => {
    const channel = auxChannels[index];
    if (value == null) {
      channel.removeAttribute("function-label-key");
    } else {
      const name = firmwareAuxFunctions.get(value) ?? "unknown";
      channel.setAttribute("function-label-key", `auxFunction.${name}`);
    }
  });
}

/** Restore the first three AUX mode selections from the active firmware. */
function applyFirmwareAuxModes(config) {
  const [aux, aux2, aux3] = auxChannels;
  let auxMode = firmwareAuxModes[config?.aux_type];
  if (config && !config.flags2?.multi_aux) {
    auxMode = "two-position";
    if (config.flags?.ch3_is_momentary) {
      auxMode = "momentary";
    } else if (config.flags?.ch3_is_two_button) {
      auxMode = "two-position-up-down";
    }
  }
  aux.setAttribute("mode", auxMode ?? "two-position");
  aux2.setAttribute("mode", firmwareAuxModes[config?.aux2_type] ?? "analog");
  aux3.setAttribute("mode", firmwareAuxModes[config?.aux3_type] ?? "analog");
}

const sliderSendInterval = 20;
let sliderUpdatePending = false;
let sliderSendScheduled = false;

/** Send the current state of the RC channels to the simulator. */
const sendChannels = () => {
  sliderUpdatePending = false;
  const aux = auxChannels.map((channel) => channel.value);
  post("/api/input", {
    steering: el.steering.value,
    throttle: el.throttle.value,
    ch3: aux[0] > 0,
    protocol: el.protocol.value,
    initializing: el.initializing.checked,
    no_signal: el.no_signal.checked,
    aux,
  });
};

/** Coalesce slider changes and send the latest channel values once the request queue and rate limit allow it. */
const scheduleSliderSend = async () => {
  sliderUpdatePending = true;
  if (sliderSendScheduled) return;
  sliderSendScheduled = true;

  // Read the slider values only when the next request can be sent.
  while (sliderUpdatePending) {
    // If another request was queued while waiting, wait for the new end of the queue.
    const request = pendingPost;
    await request;
    if (request !== pendingPost) continue;
    if (!sliderUpdatePending) break;

    const delay = sliderSendInterval - (performance.now() - lastChannelPost);
    if (delay <= 0) {
      sendChannels();
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(delay)));
  }

  sliderSendScheduled = false;
};

for (const channel of channels) {
  channel.oninput = scheduleSliderSend;
  channel.onchange = sendChannels;
}

/** Update receiver controls for the selected protocol and firmware mode. */
const updateReceiverControls = () => {
  const protocol = el.protocol.value;
  const config = latestSnapshot?.firmware_config;
  const automaticMultiAux = protocol === "automatic"
    && config?.mode === uartReaderMode && config.flags2?.multi_aux;
  const usesSerialAux = protocol === "ibus" || protocol === "sbus"
    || (protocol === "automatic" && (config?.mode === ibusReaderMode || config?.mode === sbusReaderMode));
  el.extendedAux.hidden = !(automaticMultiAux || protocol === "5-channel" || usesSerialAux);
  el.serialAux.hidden = !usesSerialAux;
  el.initializing.disabled = protocol === "servo"
    || (protocol === "automatic" && config?.mode === servoReaderMode);
  if (el.initializing.disabled) el.initializing.checked = false;
};

el.protocol.value = "automatic";
updateReceiverControls();
sendChannels();
el.protocol.onchange = () => {
  updateReceiverControls();
  sendChannels();
};

el.initializing.onchange = el.no_signal.onchange = sendChannels;

let initializationTimer;

/** Restart the one-second timer that clears and sends the receiver's initializing state. */
const scheduleInitializationEnd = () => {
  clearTimeout(initializationTimer);
  initializationTimer = setTimeout(() => {
    el.initializing.checked = false;
    sendChannels();
  }, 1000);
};

window.addEventListener("load", scheduleInitializationEnd, { once: true });

/** Restore the receiver's startup controls and restart the one-second timer. */
const restartReceiverStartup = () => {
  el.no_signal.checked = false;
  el.initializing.checked = true;
  el.protocol.value = "automatic";
  scheduleInitializationEnd();
};

/** Reset the simulator controls and restart the receiver initialization timer. */
function resetSimulator(control) {
  sliderUpdatePending = false;
  el.diagnostics.clear();
  for (const channel of channels) channel.reset();
  applyFirmwareAuxModes(latestSnapshot?.firmware_config);
  restartReceiverStartup();
  updateReceiverControls();
  const request = post("/api/control", control);
  sendChannels();
  return request;
}

el.reset.onclick = () => resetSimulator({ action: "reset" });

function saveHardware(hardware) {
  try {
    localStorage.setItem(hardwareStorageKey, hardware);
  } catch {
    // The selection still applies if browser storage is unavailable.
  }
}

async function selectHardware(hardware, restore = false) {
  el.hardware.disabled = true;
  try {
    const response = await resetSimulator({ action: "hardware", hardware, restore });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (!restore) saveHardware(hardware);
  } catch {
    el.hardware.value = latestSnapshot.hardware;
    showFirmwareStatus("app.hardwareFailed");
  } finally {
    el.hardware.disabled = false;
  }
}

el.hardware.onchange = () => selectHardware(el.hardware.value);

function restoreHardware(s) {
  el.hardware.value = s.hardware;
  if (s.hardware_override) {
    saveHardware(s.hardware);
    el.hardware.disabled = false;
    return;
  }

  let saved;
  try {
    saved = localStorage.getItem(hardwareStorageKey);
  } catch {
    // Use the server selection if browser storage is unavailable.
  }
  if ((saved === "mk4" || saved === "mk4s") && saved !== s.hardware) {
    el.hardware.value = saved;
    selectHardware(saved, true);
  } else {
    el.hardware.disabled = false;
  }
}

// EventSource reconnects automatically if the simulator snapshot stream drops.
const eventSource = new EventSource("/events");

/** Refresh the firmware warning, CPU status, and LED readouts from a snapshot. */
function renderReadouts(s) {
  renderFirmwareModeWarning(s.firmware_config);
  el.cpuStatus.textContent = s.fault || t("app.elapsed", { time: formatNumber(s.t_ms / 1000, 1) });
  el.simSpeed.classList.toggle("in-range", s.measured_speed >= 0.9 && s.measured_speed <= 1.0);
  el.simSpeed.title = t("app.speed", { speed: formatNumber(s.measured_speed, 2) });

  if (s.hardware === "mk4s") {
    el.leds.update(s.led, s.led.map((level) => t(level ? "led.on" : "led.off")));
  } else {
    el.leds.update(
      [...s.led, Number(s.out15s)],
      [...s.dc, t(s.out15s ? "led.on" : "led.off")],
    );
  }
  if (s.slave) el.leds.update(s.slave.led, s.slave.dc, 17);
}

const languageSelector = document.getElementById("language");

/** Refresh page text, component labels, and readouts derived from the latest snapshot. */
function updateLanguage() {
  document.documentElement.lang = language;
  languageSelector.value = language;
  translate(document);
  updateLayout();
  for (const channel of channels) channel.localize();
  el.leds.localize();
  el.servo.localize();
  el.diagnostics.localize();
  renderFirmwareStatus();
  if (latestSnapshot) {
    renderReadouts(latestSnapshot);
  } else {
    el.cpuStatus.textContent = t("app.elapsed", { time: formatNumber(0, 1) });
    el.simSpeed.title = t("app.speed", { speed: formatNumber(0) });
  }
}

languageSelector.addEventListener("change", () => {
  setLanguage(languageSelector.value);
  updateLanguage();
});
updateLanguage();

/**
 * Render a simulator snapshot and add any new diagnostic output.
 * @param {MessageEvent<string>} e Server-sent event containing a JSON snapshot.
 */
eventSource.onmessage = (e) => {
  const s = JSON.parse(e.data);
  const firstSnapshot = !latestSnapshot;
  const hardwareChanged = s.hardware !== latestSnapshot?.hardware;
  const firmwareChanged = s.firmware_revision !== (latestSnapshot?.firmware_revision ?? 0);
  const refreshFirmware = firstSnapshot || firmwareChanged;
  latestSnapshot = s;
  if (hardwareChanged || refreshFirmware) {
    const mk4s = s.hardware === "mk4s";
    const count = s.slave ? 33 : mk4s ? s.led.length : 17;
    el.leds.setAttribute("active-led-count", count);
    if (mk4s && s.slave) {
      // Keep the slave LEDs at their existing layout indices after OUT15S.
      el.leds.setAttribute("inactive-led-indices", "9 10 11 12 13 14 15 16");
    } else {
      el.leds.removeAttribute("inactive-led-indices");
    }
  }
  if (!el.hardware.disabled) el.hardware.value = s.hardware;
  if (refreshFirmware) {
    applyFirmwareAuxModes(s.firmware_config);
    for (const channel of channels) channel.reset();
    applyFirmwareAuxFunctions(s.firmware_config);
    if (firmwareChanged) restartReceiverStartup();
    updateReceiverControls();
    sendChannels();
  }
  if (firstSnapshot) restoreHardware(s);
  renderReadouts(s);

  el.servo.hidden = !s.firmware_config?.flags2?.servo_output_enabled;
  el.servo.update(s.servo_us);

  el.diagnostics.hidden = !s.firmware_config?.flags2?.uart_diagnostics_enabled;
  if (s.console) {
    el.diagnostics.appendChunk(s.console);
  }
};
