/** @file Connects the simulator's browser controls and displays to its HTTP and event endpoints. */
import "./rc-leds.js";

const el = {};
el.simSpeed = document.getElementById("sim-speed");
el.cpuStatus = document.getElementById("cpu-status");
el.loadFirmware = document.getElementById("load-firmware");
el.firmwareFile = document.getElementById("firmware-file");
el.firmwareStatus = document.getElementById("firmware-status");
el.reset = document.getElementById("reset");
el.leds = document.querySelector("rc-leds");
el.steering = document.getElementById("steering");
el.o_steering = document.getElementById("o_steering");
el.throttle = document.getElementById("throttle");
el.o_throttle = document.getElementById("o_throttle");
el.ch3 = document.getElementById("ch3");
el.center = document.getElementById("center");
el.five_channel = document.getElementById("five_channel");
el.initializing = document.getElementById("initializing");
el.no_signal = document.getElementById("no_signal");
el.auxrows = document.getElementById("auxrows");
el.aux0 = document.getElementById("aux0");
el.o_aux0 = document.getElementById("o_aux0");
el.aux1 = document.getElementById("aux1");
el.o_aux1 = document.getElementById("o_aux1");
el.aux2 = document.getElementById("aux2");
el.o_aux2 = document.getElementById("o_aux2");
el.servo = document.getElementById("servo");
el.servoArm = document.getElementById("servo-arm");
el.servo_us = document.getElementById("servo_us");
el.console = document.getElementById("console");

const maxDiagnosticsEntries = 20;
const diagnosticsEntries = [];
let diagnosticsTail = "";

let pendingPost = Promise.resolve();
let lastChannelPost = -Infinity;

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
    el.firmwareStatus.textContent = "Select a .bin or .hex firmware file.";
    return;
  }
  const contentType = extension === "hex" ? "application/x-intel-hex" : "application/octet-stream";
  el.loadFirmware.disabled = true;
  el.firmwareStatus.textContent = `Loading ${file.name}…`;
  try {
    const response = await post("/api/firmware", file, contentType);
    if (!response.ok) {
      const { error } = await response.json();
      throw new Error(error || `HTTP ${response.status}`);
    }
    el.firmwareStatus.textContent = `Loaded ${file.name}.`;
  } catch (error) {
    el.firmwareStatus.textContent = `Could not load ${file.name}. ${error.message}`;
  } finally {
    el.loadFirmware.disabled = false;
  }
};

const channels = { ch3: false };
const primarySticks = ["steering", "throttle"];
const allSticks = [...primarySticks, "aux0", "aux1", "aux2"];
const sliderSendInterval = 20;
let sliderUpdatePending = false;
let sliderSendScheduled = false;

/** Send the current state of the RC channels to the simulator. */
const sendChannels = () => {
  sliderUpdatePending = false;
  post("/api/input", {
    steering: +el.steering.value,
    throttle: +el.throttle.value,
    ch3: channels.ch3,
    five_channel: el.five_channel.checked,
    initializing: el.initializing.checked,
    no_signal: el.no_signal.checked,
    aux: [0, 1, 2].map(
      /** Read the numeric value of an auxiliary channel. */
      (i) => +el["aux" + i].value,
    ),
  });
};

/** Coalesce slider changes and send the latest channel values once the request queue and rate limit allow it. */
const scheduleSliderSend = async () => {
  sliderUpdatePending = true;
  if (sliderSendScheduled) return;
  sliderSendScheduled = true;

  // Read the slider values only when the next request can be sent.
  while (sliderUpdatePending) {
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

for (const id of allSticks) {
  /** Update the slider readout immediately and schedule a channel update. */
  el[id].oninput = () => {
    el["o_" + id].textContent = el[id].value;
    scheduleSliderSend();
  };
}

for (const id of ["five_channel", "initializing", "no_signal"]) {
  /** Update auxiliary control visibility and send the current inputs. */
  el[id].onchange = () => {
    el.auxrows.hidden = !el.five_channel.checked;
    sendChannels();
  };
}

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

/**
 * Set channel 3 and refresh its button.
 * @param {boolean} v Whether channel 3 is on.
 */
const setCh3 = (v) => {
  channels.ch3 = v;
  el.ch3.textContent = "CH3 " + (v ? "on" : "off");
  el.ch3.classList.toggle("on", v);
};

/** Toggle channel 3 and send the resulting RC inputs. */
el.ch3.onclick = () => {
  setCh3(!channels.ch3);
  sendChannels();
};

/**
 * Reset the specified sliders and their numeric readouts to zero.
 * @param {string[]} ids Slider element IDs.
 */
const centerSticks = (ids) => {
  for (const id of ids) {
    el[id].value = 0;
    el["o_" + id].textContent = 0;
  }
};

/** Center the steering and throttle sticks and send the resulting RC inputs. */
el.center.onclick = () => {
  centerSticks(primarySticks);
  sendChannels();
};

/** Reset the simulator and its controls, then restart the receiver initialization timer. */
el.reset.onclick = () => {
  sliderUpdatePending = false;
  diagnosticsEntries.length = 0;
  diagnosticsTail = "";
  el.console.textContent = "";
  centerSticks(allSticks);
  setCh3(false);
  el.no_signal.checked = false;
  el.initializing.checked = true;
  post("/api/control", { action: "reset" });
  scheduleInitializationEnd();
};

/* Opens a persistent connection to /events using Server-Sent Events
 * (SSE). The es object lets JavaScript listen for messages pushed by
 * the server, and it automatically reconnects if the connection drops.
 */
const eventSource = new EventSource("/events");

const reduceServoMotion = matchMedia("(prefers-reduced-motion: reduce)");
const servoDegreesPerMs = 60 / 75;
let armAngle = 0;
let targetAngle = 0;
let lastArmFrame = null;

/**
 * Advance the servo arm toward its target, or snap to it when reduced motion is enabled.
 * @param {DOMHighResTimeStamp} now Animation frame timestamp in milliseconds.
 */
function moveServoArm(now) {
  const distance = targetAngle - armAngle;
  const step = servoDegreesPerMs * Math.max(0, now - lastArmFrame);
  armAngle = reduceServoMotion.matches || Math.abs(distance) <= step
    ? targetAngle : armAngle + Math.sign(distance) * step;
  el.servoArm.setAttribute("transform", `rotate(${armAngle})`);
  lastArmFrame = null;
  if (armAngle !== targetAngle) {
    lastArmFrame = now;
    requestAnimationFrame(moveServoArm);
  }
}

/**
 * Set the target from a servo pulse, leaving the arm in place when the pulse is absent.
 * @param {number} pulseUs Pulse width in microseconds. A nonpositive value indicates no pulse.
 */
function setServoPulse(pulseUs) {
  // With no pulse the shaft rests at its current angle.
  targetAngle = pulseUs > 0
    ? (Math.max(900, Math.min(2100, pulseUs)) - 1500) / 10
    : armAngle;
  if (lastArmFrame === null && armAngle !== targetAngle) {
    lastArmFrame = performance.now();
    requestAnimationFrame(moveServoArm);
  }
}

/**
 * Add complete diagnostic lines from a UART chunk and retain any unfinished line.
 * @param {string} chunk Text received since the previous event.
 */
function updateDiagnostics(chunk) {
  const lines = (diagnosticsTail + chunk).split(/\r?\n/);
  diagnosticsTail = lines.pop();
  const timestamp = new Date().toISOString();
  for (const line of lines) {
    if (line.trim()) {
      diagnosticsEntries.unshift(`${timestamp} ${line}`);
    }
  }
  diagnosticsEntries.splice(maxDiagnosticsEntries);
  el.console.textContent = diagnosticsEntries.join("\n");
}

/**
 * Render a simulator snapshot and add any new diagnostic output.
 * @param {MessageEvent<string>} e Server-sent event containing a JSON snapshot.
 */
eventSource.onmessage = (e) => {
  const s = JSON.parse(e.data);
  el.cpuStatus.textContent = s.fault || `${(s.t_ms / 1000).toFixed(4)} s`;
  el.simSpeed.classList.toggle("in-range", s.measured_speed >= 0.9 && s.measured_speed <= 1.0);
  el.simSpeed.title = `${s.measured_speed}× real time`;

  el.leds.update([...s.led, Number(s.out15s)], [...s.dc, s.out15s ? "On" : "Off"]);

  const servoPercent = (s.servo_us - 1000) / 10;
  el.servo.style.left = Math.max(0, Math.min(100, servoPercent)) + "%";
  el.servo_us.textContent = s.servo_us;
  setServoPulse(s.servo_us);

  if (s.console) {
    updateDiagnostics(s.console);
  }
};
