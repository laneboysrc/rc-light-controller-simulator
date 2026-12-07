/** @file Connects the simulator's browser controls and displays to its HTTP and event endpoints. */
import "./rc-leds.js";
import "./lc-diagnostics.js";

const el = {};
el.simSpeed = document.getElementById("sim-speed");
el.cpuStatus = document.getElementById("cpu-status");
el.loadFirmware = document.getElementById("load-firmware");
el.firmwareFile = document.getElementById("firmware-file");
el.firmwareStatus = document.getElementById("firmware-status");
el.reset = document.getElementById("reset");
el.leds = document.querySelector("rc-leds");
el.steering = document.getElementById("steering");
el.throttle = document.getElementById("throttle");
el.five_channel = document.getElementById("five_channel");
el.initializing = document.getElementById("initializing");
el.no_signal = document.getElementById("no_signal");
el.auxrows = document.getElementById("auxrows");
el.servo = document.getElementById("servo");
el.servoArm = document.getElementById("servo-arm");
el.servo_us = document.getElementById("servo_us");
el.diagnostics = document.querySelector("lc-diagnostics");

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

const primarySticks = ["steering", "throttle"];
const auxCards = [...document.querySelectorAll(".aux-card")].map((card) => ({
  slider: card.querySelector("input"),
  mode: card.querySelector("select"),
  button: card.querySelector("button"),
  label: card.querySelector("label").textContent,
}));
const sliderSendInterval = 20;
let sliderUpdatePending = false;
let sliderSendScheduled = false;

/** Send the current state of the RC channels to the simulator. */
const sendChannels = () => {
  sliderUpdatePending = false;
  const aux = auxCards.map(({ slider }) => +slider.value);
  const fiveChannel = el.five_channel.checked;
  post("/api/input", {
    steering: +el.steering.value,
    throttle: +el.throttle.value,
    ch3: !fiveChannel && aux[0] > 0,
    five_channel: fiveChannel,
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

for (const id of primarySticks) {
  el[id].oninput = scheduleSliderSend;
}

const resetAux = auxCards.map(({ slider, mode, button, label }) => {
  let direction = 1;
  let pointer = null;
  let heldKey = null;

  const setValue = (value) => {
    slider.value = value;
    sendChannels();
  };

  const reset = () => {
    pointer = null;
    heldKey = null;
    direction = 1;
    const analog = mode.value === "analog";
    slider.step = analog ? 1 : mode.value === "three-position" ? 100 : 200;
    slider.value = analog ? 0 : -100;
    button.textContent = analog ? "center" : "toggle";
    button.setAttribute("aria-label", button.textContent + " " + label);
  };

  const release = () => {
    pointer = null;
    heldKey = null;
    if (mode.value === "momentary" && +slider.value !== -100) {
      setValue(-100);
    }
  };

  mode.onchange = () => {
    reset();
    sendChannels();
  };

  slider.oninput = () => {
    if (mode.value === "momentary") {
      // Send both edges of a brief press through the request queue.
      setValue(pointer !== null || heldKey !== null ? +slider.value : -100);
    } else {
      if (+slider.value !== 0) direction = +slider.value < 0 ? 1 : -1;
      scheduleSliderSend();
    }
  };

  button.onclick = (event) => {
    const value = +slider.value;
    switch (mode.value) {
      case "analog":
        setValue(0);
        break;
      case "three-position":
        setValue(value + direction * 100);
        if (Math.abs(+slider.value) === 100) direction *= -1;
        break;
      case "momentary":
        // A click from assistive technology may have no pointer or key events.
        if (event.detail === 0) {
          setValue(100);
          release();
        }
        break;
      default:
        setValue(-value);
    }
  };

  for (const control of [slider, button]) {
    control.onpointerdown = (event) => {
      if (mode.value !== "momentary" || event.button !== 0 || pointer !== null) return;
      pointer = event.pointerId;
      control.setPointerCapture(pointer);
      if (control === button) setValue(100);
    };
    control.onpointerup = control.onpointercancel = control.onlostpointercapture = (event) => {
      if (pointer === event.pointerId) release();
    };

    const pressKeys = control === button ? [" ", "Enter"] : ["ArrowRight", "ArrowUp", "End", " "];
    control.onkeydown = (event) => {
      if (mode.value !== "momentary" || !pressKeys.includes(event.key)) return;
      event.preventDefault();
      if (event.repeat || heldKey !== null) return;
      heldKey = event.key;
      setValue(100);
    };
    control.onkeyup = (event) => {
      if (mode.value !== "momentary" || !pressKeys.includes(event.key)) return;
      event.preventDefault();
      if (heldKey === event.key) release();
    };
    control.onblur = () => {
      if (heldKey !== null) release();
    };
  }
  window.addEventListener("blur", release);

  reset();
  return reset;
});

el.auxrows.hidden = !el.five_channel.checked;
el.five_channel.onchange = () => {
  el.auxrows.hidden = !el.five_channel.checked;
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

for (const button of document.querySelectorAll("[data-center-stick]")) {
  /** Center this stick and send the resulting RC inputs. */
  button.onclick = () => {
    el[button.dataset.centerStick].value = 0;
    sendChannels();
  };
}

/** Reset the simulator and its controls, then restart the receiver initialization timer. */
el.reset.onclick = () => {
  sliderUpdatePending = false;
  el.diagnostics.clear();
  for (const id of primarySticks) el[id].value = 0;
  for (const reset of resetAux) reset();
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
    el.diagnostics.appendChunk(s.console);
  }
};
