/** @file Defines the simulator's LED output elements and editable layout panel. */
import { t, translate } from "./i18n.js";
const ledTemplate = document.createElement("template");
ledTemplate.innerHTML = `
<style>
  :host {
    display: grid;
    grid-template: var(--led-height) / var(--led-width);
    place-items: center;
    text-align: center;
    color: var(--mute, inherit);
  }

  :host([hidden]) {
    display: none;
  }

  .lamp {
    display: block;
    box-sizing: border-box;
    width: var(--led-width);
    height: var(--led-height);
    border-radius: var(--led-radius, 50%);
    background: color-mix(in srgb,
      var(--led-off-color, var(--led-off, #d6d9e0)) var(--led-off-opacity, 100%), transparent);
    border: var(--led-unit) solid var(--line, currentColor);
  }

  .lamp:not(.lit) {
    border-color: var(--led-off-border, var(--line, currentColor));
  }

  .label {
    display: var(--led-label-display, block);
    line-height: 1;
    white-space: nowrap;
    pointer-events: none;
    text-shadow: 0 0 calc(2 * var(--led-unit)) #fff,
      0 0 calc(4 * var(--led-unit)) #fff,
      0 0 calc(6 * var(--led-unit)) #fff;
  }

  .lamp,
  .label {
    grid-area: 1 / 1;
  }
</style>
<span class="lamp" aria-hidden="true"></span>
<span class="label"><slot></slot><br><span class="value">0</span></span>
`;

/** Display the brightness and value of an individual output. */
class RcLed extends HTMLElement {
  #lamp;
  #value;

  /** Attach the lamp and value display to the LED's shadow root. */
  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.append(ledTemplate.content.cloneNode(true));
    this.#lamp = root.querySelector(".lamp");
    this.#value = root.querySelector(".value");
  }

  /** @returns {DOMRect} Viewport bounds of the lamp used to align its resize handles. */
  get lampBounds() {
    return this.#lamp.getBoundingClientRect();
  }

  /** Change the output label and refresh its tooltip. */
  set label(label) {
    this.textContent = label;
    this.#updateTitle();
  }

  #updateTitle() {
    const title = `${this.textContent}: ${this.#value.textContent}`;
    if (this.title !== title) this.title = title;
  }

  /**
   * Render the lamp, its displayed output value, and its tooltip.
   * @param {number} brightness Normalized lamp brightness from 0 to 1.
   * @param {number|string} value Dot correction value or switched output label.
   */
  update(brightness, value) {
    // A fractional exponent boosts the visibility of low nonzero brightness levels.
    const glow = Math.pow(brightness, 0.6);
    this.#lamp.classList.toggle("lit", brightness > 0);
    this.#lamp.style.background =
      brightness > 0 ? `color-mix(in srgb, var(--led-on-color, rgb(255,${(180 + 60 * glow) | 0},60)) ${15 + 85 * glow}%, transparent)` : "";
    this.#lamp.style.boxShadow =
      brightness > 0 ? `0 0 calc(${4 + 18 * glow} * var(--led-unit)) color-mix(in srgb, var(--led-on-color, #ffc83c) ${70 * glow}%, transparent)` : "";
    this.#value.textContent = value;
    this.#updateTitle();
  }
}

customElements.define("rc-led", RcLed);

const panelTemplate = document.createElement("template");
panelTemplate.innerHTML = String.raw`
<style>
  :host {
    display: block;
    container-type: inline-size;
  }

  :host([hidden]) {
    display: none;
  }

  * {
    box-sizing: border-box;
  }

  h2 {
    display: inline-block;
    margin: 0 0 10px;
    font-size: var(--h2-size, 1.375rem);
  }

  button {
    background: var(--card);
    color: var(--fg);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 5px 11px;
    font: inherit;
    cursor: pointer;
  }

  button:hover {
    border-color: var(--acc);
  }

  .err {
    color: var(--bad);
    font-weight: 600;
  }

  .led-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px 12px;
    margin-bottom: 10px;
  }

  .led-toolbar h2 {
    margin: 0 auto 0 0;
  }

  .led-workspace {
    display: flex;
    align-items: flex-start;
    gap: 10px;
  }

  .led-canvas {
    flex: 1;
    min-width: 0;
  }

  .led-sidebar {
    width: min(100%, 17rem);
    padding: 10px;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 6px;
  }

  .led-sidebar-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }

  .led-sidebar-heading h2 {
    margin: 0;
  }

  #close-led-sidebar {
    display: grid;
    place-items: center;
    padding: 4px;
    background: transparent;
    border-color: transparent;
  }

  #close-led-sidebar:hover {
    border-color: var(--acc);
  }

  @container (max-width: 612px) {
    .led-workspace {
      display: block;
    }

    .led-sidebar {
      margin-top: 10px;
      width: 100%;
    }
  }

  .leds {
    --mute: #000;
    position: relative;
    display: grid;
    container-type: inline-size;
    min-height: 0;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    /* Keep the rows available even when every LED is positioned off the grid. */
    grid-template-rows: repeat(var(--led-rows, 1), minmax(4rem, 1fr));
    place-items: start center;
    gap: 10px;
    padding: 8px;
    background: #fff center / contain no-repeat border-box;
    border: 1px solid #000;
    border-radius: 6px;
  }

  .led-help {
    display: block;
    margin-top: 8px;
  }

  .led-panel-settings > label {
    display: block;
    margin-bottom: 8px;
  }

  .led-panel-settings input[type=file],
  .led-panel-settings input[type=range] {
    display: block;
    max-width: 100%;
    margin: 4px 0 0;
  }

  .led-workspace:has(#show-led-labels:not(:checked)) .leds {
    --led-label-display: none;
  }

  .led-position {
    /* One pixel at a panel width of 1000px, scaled with the panel. */
    --led-unit: 0.1cqw;
    --led-width: calc(var(--led-width-units, 34) * var(--led-unit));
    --led-height: calc(var(--led-height-units, 34) * var(--led-unit));
    display: grid;
    position: relative;
    grid-column: var(--column);
    grid-row: var(--row);
    width: var(--led-width);
    height: var(--led-height);
    font-size: calc(11 * var(--led-unit));
    pointer-events: none;
  }

  .led-position > rc-led {
    cursor: grab;
    pointer-events: auto;
    touch-action: none;
    user-select: none;
  }

  .led-position[hidden] {
    display: none;
  }

  .led-position.positioned {
    position: absolute;
    grid-area: auto;
    place-self: start;
    left: var(--x);
    top: var(--y);
    /* The offsets use the panel's size and the translation uses the positioning box. */
    translate: calc(0% - var(--x)) calc(0% - var(--y));
    z-index: 1;
  }

  .led-position:focus-within {
    z-index: 2;
  }

  .led-position > rc-led:active {
    cursor: grabbing;
  }

  .led-selection {
    position: absolute;
    z-index: 5;
    min-width: 26px;
    min-height: 26px;
    translate: -50% -50%;
    outline: 1px solid var(--acc);
    pointer-events: none;
  }

  .led-size-handle {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 12px;
    height: 12px;
    translate: -50% -50%;
    border: 1px solid var(--acc);
    background: #fff;
    cursor: nesw-resize;
    pointer-events: auto;
    touch-action: none;
  }

  .led-size-handle[data-x="-1"] { left: 0; }
  .led-size-handle[data-x="1"] { left: 100%; }
  .led-size-handle[data-y="-1"] { top: 0; }
  .led-size-handle[data-y="1"] { top: 100%; }
  .led-size-handle[data-x="0"] { cursor: ns-resize; }
  .led-size-handle[data-y="0"] { cursor: ew-resize; }
  .led-size-handle[data-x="-1"][data-y="-1"],
  .led-size-handle[data-x="1"][data-y="1"] { cursor: nwse-resize; }

  .leds.has-background {
    width: clamp(min(16rem, 100%), var(--led-panel-width, 100%), 100%);
    grid-template-rows: repeat(var(--led-rows, 1), minmax(0, 1fr));
    /* Draw the border inside the panel so even very wide images can set its height. */
    padding: 0;
    border: 0;
    box-shadow: inset 0 0 0 1px #000;
  }

  .led-resize {
    display: none;
    position: absolute;
    right: 0;
    bottom: 0;
    z-index: 3;
    width: 24px;
    height: 24px;
    padding: 4px;
    touch-action: none;
    cursor: nwse-resize;
  }

  .led-resize::before {
    content: "";
    display: block;
    width: 100%;
    height: 100%;
    background: repeating-linear-gradient(135deg, transparent 0 3px, currentColor 3px 4px);
    clip-path: polygon(100% 0, 100% 100%, 0 100%);
  }

  .leds.has-background > .led-resize {
    display: block;
  }

  #led-style-menu {
    position: fixed;
    inset: 0 auto auto 0;
    width: max-content;
    margin: 0;
    padding: 4px;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 6px;
    box-shadow: 0 4px 16px #0004;
  }

  #led-style-menu button {
    display: block;
    width: 100%;
    background: transparent;
    border-color: transparent;
    text-align: left;
  }

  #led-style-menu button:enabled:hover {
    border-color: var(--acc);
  }

  #led-style-menu button:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .led-settings-fields {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: center;
    justify-items: start;
    gap: 8px 12px;
  }

  .led-settings-fields input[type=number],
  .led-settings-fields select {
    max-width: 100%;
  }

  .led-transparency-control {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
  }

  .led-transparency-control input {
    flex: 1;
    min-width: 0;
  }

  .led-transparency-control output {
    min-width: 4ch;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .led-hide-option {
    grid-column: 1 / -1;
  }
</style>
<div class="led-toolbar">
  <h2><slot name="heading" data-i18n="led.outputs">LED outputs</slot></h2>
  <button type="button" id="save-led-layout" data-i18n="led.save">Save layout</button>
  <button type="button" id="load-led-layout" data-i18n="led.load">Load layout</button>
  <button type="button" id="clear-led-layout" data-i18n="led.clear">Clear layout</button>
  <input type="file" id="led-layout-file" accept=".json,application/json" hidden>
</div>
<p class="err" id="led-layout-error" role="alert" hidden></p>
<div class="led-workspace" id="led-workspace">
  <div class="led-canvas">
    <div class="leds" id="leds" tabindex="0" role="group" aria-label="LED canvas" data-i18n-aria-label="led.canvas"
      aria-description="Press Enter or Space to open panel settings." data-i18n-aria-description="led.canvasKeys">
      <button type="button" class="led-resize" id="led-resize" aria-label="Resize LED panel" data-i18n-aria-label="led.resize"
        aria-description="Use the arrow keys to resize the panel." data-i18n-aria-description="led.resizeKeys"></button>
      <div class="led-selection" id="led-selection" aria-hidden="true" hidden>
        <span class="led-size-handle" data-x="-1" data-y="-1"></span>
        <span class="led-size-handle" data-x="0" data-y="-1"></span>
        <span class="led-size-handle" data-x="1" data-y="-1"></span>
        <span class="led-size-handle" data-x="-1" data-y="0"></span>
        <span class="led-size-handle" data-x="1" data-y="0"></span>
        <span class="led-size-handle" data-x="-1" data-y="1"></span>
        <span class="led-size-handle" data-x="0" data-y="1"></span>
        <span class="led-size-handle" data-x="1" data-y="1"></span>
      </div>
    </div>
    <small class="led-help" data-i18n="led.help">Click the background for panel settings. Select an LED to configure it, drag to move it, or right-click to clone it or change its style.</small>
  </div>
  <aside class="led-sidebar" id="led-sidebar" aria-labelledby="led-settings-title" hidden>
    <div class="led-sidebar-heading">
      <h2 id="led-settings-title">Panel settings</h2>
      <button type="button" id="close-led-sidebar" aria-label="Close settings" data-i18n-aria-label="led.close">
        <!-- Tabler Icons x -->
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6l-12 12"></path>
          <path d="M6 6l12 12"></path>
        </svg>
      </button>
    </div>
    <div class="led-panel-settings" id="led-panel-settings">
      <label><span data-i18n="led.background">Background image</span> <input type="file" id="led-background" accept="image/*"></label>
      <label><span data-i18n="led.backgroundTransparency">Background transparency</span>
        <input id="led-background-transparency" type="range" min="0" max="100" value="0" disabled>
      </label>
      <hr>
      <label><input id="show-led-labels" type="checkbox" checked> <span data-i18n="led.showLabels">Show LED labels and values</span></label>
      <hr>
      <button type="button" id="show-leds" disabled data-i18n="led.unhide">Unhide all LEDs</button>
    </div>
    <div id="led-settings" hidden>
      <form aria-labelledby="led-settings-title">
        <div class="led-settings-fields">
          <label for="led-shape" data-i18n="led.shape">Shape</label>
          <select id="led-shape" name="shape">
            <option value="round" data-i18n="led.round">Round</option>
            <option value="rectangular" data-i18n="led.rectangle">Rectangular</option>
          </select>
          <label for="led-width" data-i18n="led.width">Width</label>
          <input id="led-width" name="width" type="number" min="1" max="1000" required>
          <label for="led-height" data-i18n="led.height">Height</label>
          <input id="led-height" name="height" type="number" min="1" max="1000" required>
          <label for="led-on-color" data-i18n="led.onColor">Light color</label>
          <input id="led-on-color" name="onColor" type="color">
          <label for="led-off-color" data-i18n="led.offColor">Off color</label>
          <input id="led-off-color" name="offColor" type="color">
          <div class="led-transparency-control">
            <label for="led-off-transparency" data-i18n="led.offTransparency">Off transparency</label>
            <input id="led-off-transparency" name="offTransparency" type="range" min="0" max="100" value="0">
            <output name="offTransparencyValue" for="led-off-transparency" aria-hidden="true">0%</output>
          </div>
          <label class="led-hide-option"><input type="checkbox" name="hideLed"> <span data-i18n="led.hide">Hide LED</span></label>
        </div>
      </form>
    </div>
  </aside>
</div>
<div id="led-style-menu" popover="manual" role="group" aria-label="LED actions" data-i18n-aria-label="led.style">
  <button type="button" id="copy-led-style" data-i18n="led.copyStyle">Copy style</button>
  <button type="button" id="paste-led-style" disabled data-i18n="led.pasteStyle">Paste style</button>
  <button type="button" id="reset-led-style" data-i18n="led.resetStyle">Reset style</button>
  <button type="button" id="clone-led" data-i18n="led.clone">Clone</button>
</div>
`;

/**
 * Wire the panel controls. The returned methods configure outputs and restore the layout on connection.
 * @param {ShadowRoot} root Shadow root containing the panel template.
 * @returns {object} Lifecycle and rendering methods for the panel.
 */
function initializeLedPanel(root) {
  const el = {};
  el.leds = root.getElementById("leds");
  el.showLeds = root.getElementById("show-leds");
  el.showLedLabels = root.getElementById("show-led-labels");
  el.ledWorkspace = root.getElementById("led-workspace");
  el.ledSidebar = root.getElementById("led-sidebar");
  el.ledPanelSettings = root.getElementById("led-panel-settings");
  el.ledSettingsTitle = root.getElementById("led-settings-title");
  el.ledSettings = root.getElementById("led-settings");
  el.ledSelection = root.getElementById("led-selection");
  el.ledResize = root.getElementById("led-resize");
  el.ledBackground = root.getElementById("led-background");
  el.ledBackgroundTransparency = root.getElementById("led-background-transparency");
  el.saveLedLayout = root.getElementById("save-led-layout");
  el.loadLedLayout = root.getElementById("load-led-layout");
  el.clearLedLayout = root.getElementById("clear-led-layout");
  el.ledLayoutFile = root.getElementById("led-layout-file");
  el.ledLayoutError = root.getElementById("led-layout-error");

  const outputs = [];
  const ledOutputs = new WeakMap();

  /** Add a lamp for an output and display its latest value. */
  const addLed = (output) => {
    const led = document.createElement("rc-led");
    led.tabIndex = 0;
    led.setAttribute("role", "button");
    led.setAttribute("aria-pressed", "false");
    led.setAttribute("aria-description", t("led.keys"));
    const positionBox = document.createElement("div");
    positionBox.className = "led-position";
    positionBox.hidden = output.unavailable;
    positionBox.style.setProperty("--column", output.column ?? "");
    positionBox.style.setProperty("--row", output.row ?? "");
    positionBox.append(led);
    el.leds.append(positionBox);
    output.leds.add(led);
    ledOutputs.set(led, output);
    led.label = output.label;
    if (output.level) led.update(...output.level);
    return led;
  };

  const ledLayoutStorageKey = "mk4.ledLayout";
  // Missing entries use the default grid position or style.
  const ledPositions = new Map();
  const ledSettings = new Map();
  const defaultLedSettings = {
    shape: "round",
    width: 34,
    height: 34,
    onColor: "#fff03c",
    offColor: null,
    offTransparency: 0,
    hidden: false,
  };
  let ledBackground = null;
  // Imports, background loads, and clears supersede earlier asynchronous layout work.
  let ledLayoutRequest = 0;
  let ledLayoutRestore;
  let hasRestoredLayout = false;
  let ledDrag;
  let ledDragged = false;
  let ledResizeDrag;
  let ledSizeDrag;

  let layoutErrorKey = "";

  /** Show a layout error, or clear and hide the alert if the key is empty. */
  const showLedLayoutError = (key) => {
    layoutErrorKey = key;
    el.ledLayoutError.textContent = key ? t(key) : "";
    el.ledLayoutError.hidden = !key;
  };

  /** Store the first surviving LED in each legacy output slot and save additional LEDs by output index. */
  const getLedLayout = (background, fallbackPosition = () => null) => {
    const layout = {
      version: 1,
      background,
      backgroundTransparency: el.ledBackgroundTransparency.valueAsNumber,
      showLedLabels: el.showLedLabels.checked,
      leds: [],
      ledSettings: [],
      ledInstances: [],
    };
    outputs.forEach(({ leds }, output) => {
      const [first, ...instances] = leds;
      layout.leds.push(ledPositions.get(first) ?? fallbackPosition(first));
      layout.ledSettings.push(ledSettings.get(first) ?? null);
      for (const led of instances) {
        layout.ledInstances.push({ output, position: ledPositions.get(led), settings: ledSettings.get(led) });
      }
    });
    return layout;
  };

  /** Persist the layout after any pending restore, unless a newer layout request superseded the save. */
  const saveLedLayoutToStorage = async () => {
    if (ledLayoutRestore) {
      // Keep the saved image if a control changes while it is decoding.
      const request = ledLayoutRequest;
      await ledLayoutRestore;
      if (request !== ledLayoutRequest) return;
    }
    try {
      localStorage.setItem(ledLayoutStorageKey, JSON.stringify(getLedLayout(ledBackground)));
    } catch {
      showLedLayoutError("led.storageSaveError");
    }
  };

  /** Store the LED's settings and apply its dimensions, colors, shape, and visibility. */
  const configureLed = (led, settings) => {
    ledSettings.set(led, settings);
    const style = led.parentElement.style;
    style.setProperty("--led-width-units", settings.width);
    style.setProperty("--led-height-units", settings.height);
    style.setProperty("--led-radius", settings.shape === "round" ? "50%" : "0");
    style.setProperty("--led-on-color", settings.onColor === defaultLedSettings.onColor ? "" : settings.onColor);
    style.setProperty("--led-off-color", settings.offColor ?? "");
    style.setProperty("--led-off-opacity", `${100 - settings.offTransparency}%`);
    style.setProperty("--led-off-border", settings.offTransparency > 0 ? "#000" : "");
    led.hidden = settings.hidden;
  };

  /** Find hidden root LEDs for outputs the current hardware exposes. */
  const hiddenRootLeds = () => outputs.flatMap(({ leds, unavailable }) =>
    !unavailable && leds.size === 1 ? [...leds].filter((led) => led.hidden) : []);

  /** Enable the unhide button whenever at least one root LED can be restored. */
  const updateShowLeds = () => {
    el.showLeds.disabled = hiddenRootLeds().length === 0;
  };

  const settingsForm = el.ledSettings.querySelector("form");
  const fields = settingsForm.elements;
  let selectedLed;

  /** Use the selected output's label as the title when editing a single LED. */
  function updateSettingsTitle() {
    el.ledSettingsTitle.textContent = selectedLed
      ? t("led.settings", { name: selectedLed.textContent })
      : t("led.panelSettings");
  }

  /** Align the resize handles to the selected lamp, hiding them if its LED is hidden or unselected. */
  const positionLedSelection = () => {
    el.ledSelection.hidden = !selectedLed || selectedLed.hidden;
    if (el.ledSelection.hidden) return;

    const panel = el.leds.getBoundingClientRect();
    const lamp = selectedLed.lampBounds;
    Object.assign(el.ledSelection.style, {
      left: `${lamp.left + lamp.width / 2 - panel.left - el.leds.clientLeft}px`,
      top: `${lamp.top + lamp.height / 2 - panel.top - el.leds.clientTop}px`,
      width: `${lamp.width}px`,
      height: `${lamp.height}px`,
    });
  };
  const ledSelectionResizeObserver = new ResizeObserver(positionLedSelection);

  /** Watch the panel and selected LED for size changes that can move the resize handles. */
  const observeSelectedLed = () => {
    if (!selectedLed) return;
    ledSelectionResizeObserver.observe(el.leds);
    ledSelectionResizeObserver.observe(selectedLed);
  };

  /** Sync the off-transparency percentage readout and its accessible value. */
  const updateOffTransparencyValue = () => {
    const percent = `${fields.offTransparency.value}%`;
    fields.offTransparencyValue.value = percent;
    fields.offTransparency.setAttribute("aria-valuetext", percent);
  };

  /** Fill the editing form with the LED's saved settings or their defaults. */
  const populateLedSettings = (led) => {
    const settings = ledSettings.get(led) ?? defaultLedSettings;
    fields.shape.value = settings.shape;
    fields.width.value = settings.width;
    fields.height.value = settings.height;
    fields.onColor.value = settings.onColor;
    fields.offColor.value = settings.offColor ?? getComputedStyle(led).getPropertyValue("--led-off").trim();
    fields.offTransparency.value = settings.offTransparency;
    fields.hideLed.checked = settings.hidden;
    updateOffTransparencyValue();
  };

  /** Apply form changes, retaining the previous dimensions while size fields are invalid. */
  const applyLedSettings = (event) => {
    if (!selectedLed) return;
    const current = ledSettings.get(selectedLed) ?? defaultLedSettings;
    const settings = {
      shape: fields.shape.value,
      width: fields.width.validity.valid ? fields.width.valueAsNumber : current.width,
      height: fields.height.validity.valid ? fields.height.valueAsNumber : current.height,
      onColor: fields.onColor.value,
      // Preserve a theme-dependent off color until the user explicitly picks a color.
      offColor: event.target === fields.offColor ? fields.offColor.value : current.offColor,
      offTransparency: fields.offTransparency.valueAsNumber,
      hidden: fields.hideLed.checked,
    };
    if (Object.keys(settings).every((key) => settings[key] === current[key])) return;

    if (settings.hidden && ledOutputs.get(selectedLed).leds.size > 1) {
      removeLed(selectedLed);
      updateShowLeds();
      el.leds.focus({ preventScroll: true });
      saveLedLayoutToStorage();
      return;
    }

    configureLed(selectedLed, settings);
    updateOffTransparencyValue();
    updateShowLeds();
    positionLedSelection();
    saveLedLayoutToStorage();
  };
  settingsForm.oninput = applyLedSettings;
  settingsForm.onchange = applyLedSettings;
  /** Keep submitting the settings form from navigating away from the panel. */
  settingsForm.onsubmit = (event) => event.preventDefault();

  /** End the resize drag and save the layout if the LED changed size. */
  const finishLedSizeDrag = () => {
    const changed = ledSizeDrag?.changed;
    ledSizeDrag = undefined;
    if (changed) saveLedLayoutToStorage();
  };

  /** Switch the sidebar and resize handles to the chosen LED, or return to panel settings. */
  const selectLed = (led) => {
    if (led === selectedLed) return;

    finishLedSizeDrag();
    selectedLed?.setAttribute("aria-pressed", "false");
    selectedLed = led;
    ledSelectionResizeObserver.disconnect();
    updateSettingsTitle();
    el.ledPanelSettings.hidden = Boolean(led);
    el.ledSettings.hidden = !led;
    if (led) {
      led.setAttribute("aria-pressed", "true");
      populateLedSettings(led);
      observeSelectedLed();
    }

    positionLedSelection();
  };

  /** Open the settings sidebar for the chosen LED or the entire panel. */
  const showLedSidebar = (led) => {
    el.ledSidebar.hidden = false;
    selectLed(led);
  };

  /** Close the settings sidebar, clear the selection, and return focus to the canvas or LED. */
  const closeLedSidebar = () => {
    const focusTarget = selectedLed && !selectedLed.hidden ? selectedLed : el.leds;
    focusTarget.focus({ preventScroll: true });
    selectLed();
    el.ledSidebar.hidden = true;
  };
  root.getElementById("close-led-sidebar").onclick = closeLedSidebar;

  /** Unhide all LEDs, focus the first one restored, and save the new layout. */
  el.showLeds.onclick = () => {
    const hiddenLeds = hiddenRootLeds();
    hiddenLeds.forEach((led) => configureLed(led, { ...ledSettings.get(led), hidden: false }));
    updateShowLeds();
    hiddenLeds[0]?.focus({ preventScroll: true });
    saveLedLayoutToStorage();
  };

  /**
   * Read an image file as an embedded data URL for layout storage.
   * @param {File} file Selected background image.
   * @returns {Promise<string>} Data URL containing the file contents.
   */
  const readImageData = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file.type.startsWith("image/") ? file : file.slice());
  });

  /** Check for the animation control chunk, which APNG puts before the first image data chunk. */
  const isAnimatedPng = async (file) => {
    const bytes = new DataView(await file.arrayBuffer());
    for (let offset = 8; offset + 12 <= bytes.byteLength;) {
      const type = bytes.getUint32(offset + 4);
      if (type === 0x6163544c) return true; // acTL
      if (type === 0x49444154) return false; // IDAT
      offset += 12 + bytes.getUint32(offset);
    }
    return false;
  };

  /** Encode a static PNG as WebP when the browser can produce a smaller file. */
  const compressLedBackground = async (file, image) => {
    try {
      if (await isAnimatedPng(file)) return file;
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      const webp = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.9));
      if (webp?.type === "image/webp" && webp.size < file.size) return webp;
    } catch {
      // An encoding failure should still allow a valid original image to be used.
    }
    return file;
  };

  /** Check for a base64 data URL with an image or generic binary media type. */
  const isLedImageUrl = (url) =>
    typeof url === "string" &&
    /^data:(?:image\/[\w.+-]+|application\/octet-stream);base64,[A-Za-z0-9+/]+={0,2}$/i.test(url);

  /** Check that a decoded image dimension is a positive whole number of pixels. */
  const isImageDimension = (size) => Number.isInteger(size) && size > 0;

  /**
   * Validate an embedded image and read its intrinsic dimensions.
   * @param {string|null} url Background data URL, or null for no image.
   * @param {File} [file] Newly selected file, eligible for PNG compression.
   * @returns {Promise<{url: string, width: number, height: number}|null>} Image URL and intrinsic dimensions.
   */
  const decodeLedBackground = async (url, file) => {
    if (url === null) return null;
    if (!isLedImageUrl(url)) {
      throw new Error("Expected embedded image data");
    }

    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!isImageDimension(width) || !isImageDimension(height)) {
      throw new Error("Image has no intrinsic dimensions");
    }
    if (file?.type === "image/png") {
      const compressed = await compressLedBackground(file, image);
      if (compressed !== file) url = await readImageData(compressed);
    }
    return { url, width, height };
  };

  /** Fade the background into the white panel without affecting the LEDs. */
  const updateLedBackgroundTransparency = () => {
    const fade = `rgb(255 255 255 / ${el.ledBackgroundTransparency.valueAsNumber}%)`;
    // Large embedded images can exceed browser limits on CSS variable substitution.
    el.leds.style.backgroundImage = ledBackground
      ? `linear-gradient(${fade}, ${fade}), url("${ledBackground.url}")`
      : "";
  };

  /** Apply the decoded background and its aspect ratio, or clear the image and custom panel width. */
  const setLedBackground = (background) => {
    ledResizeDrag = undefined;
    ledBackground = background;
    updateLedBackgroundTransparency();
    el.leds.style.aspectRatio = background ? `${background.width} / ${background.height}` : "";
    el.leds.classList.toggle("has-background", Boolean(background));
    el.ledBackgroundTransparency.disabled = !background;
    if (!background) el.leds.style.removeProperty("--led-panel-width");
  };

  el.ledBackgroundTransparency.oninput = updateLedBackgroundTransparency;
  el.ledBackgroundTransparency.onchange = saveLedLayoutToStorage;
  el.showLedLabels.onchange = saveLedLayoutToStorage;

  /** Decode and save the selected background if the request is still current. */
  el.ledBackground.onchange = async () => {
    const file = el.ledBackground.files[0];
    if (!file) return;

    const request = ++ledLayoutRequest;
    showLedLayoutError("");
    try {
      const background = await decodeLedBackground(await readImageData(file), file);
      if (request !== ledLayoutRequest) return;
      setLedBackground(background);
      saveLedLayoutToStorage();
    } catch {
      if (request === ledLayoutRequest) {
        el.ledBackground.value = "";
        showLedLayoutError("led.imageError");
      }
    }
  };

  /** Set the requested panel width in pixels and record the width allowed by the CSS constraints. */
  const setLedPanelWidth = (width) => {
    el.leds.style.setProperty("--led-panel-width", `${Math.max(0, width)}px`);
    const actualWidth = el.leds.getBoundingClientRect().width;
    el.leds.style.setProperty("--led-panel-width", `${actualWidth}px`);
  };

  /** Start a panel resize and capture its pointer while a background image is displayed. */
  el.ledResize.onpointerdown = (event) => {
    if (!ledBackground || event.button !== 0 || ledResizeDrag || ledSizeDrag) return;

    const { width, height } = el.leds.getBoundingClientRect();
    ledResizeDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, width, height };
    el.ledResize.setPointerCapture(event.pointerId);
  };

  /** Resize the panel along its diagonal while keeping the background's aspect ratio. */
  el.ledResize.onpointermove = (event) => {
    if (ledResizeDrag?.pointerId !== event.pointerId) return;

    const { x, y, width, height } = ledResizeDrag;
    // Project the pointer movement onto the panel's diagonal.
    const slope = height / width;
    const widthChange = (event.clientX - x + (event.clientY - y) * slope) / (1 + slope ** 2);
    setLedPanelWidth(width + widthChange);
  };

  /** Clear panel resize state when the matching pointer capture ends. */
  el.ledResize.onlostpointercapture = (event) => {
    if (ledResizeDrag?.pointerId === event.pointerId) ledResizeDrag = undefined;
  };

  /**
   * Express the requested offset as a clamped percentage of the available travel.
   * @param {number} offset Requested displacement in pixels.
   * @param {number} travel Available movement in pixels along that axis.
   * @returns {number} Position from 0 to 100, or zero when there is no room to move.
   */
  const travelPercent = (offset, travel) =>
    travel > 0 ? Math.min(100, Math.max(0, 100 * offset / travel)) : 0;

  /**
   * Convert the top-left of an LED's positioning box to percentages of its available travel.
   * @param {DOMRect} rect Current bounds of the positioning box.
   * @param {number} [left] Desired viewport x-coordinate, defaulting to the box's left edge.
   * @param {number} [top] Desired viewport y-coordinate, defaulting to the box's top edge.
   * @returns {{x: number, y: number}} Position relative to the panel's usable area.
   */
  const ledPositionAt = (rect, left = rect.left, top = rect.top) => {
    const panel = el.leds.getBoundingClientRect();
    const x = travelPercent(left - panel.left - el.leds.clientLeft, el.leds.clientWidth - rect.width);
    const y = travelPercent(top - panel.top - el.leds.clientTop, el.leds.clientHeight - rect.height);
    return { x, y };
  };

  /** Place an LED at the given percentages, or return it to the default grid if no position is supplied. */
  const placeLed = (led, position) => {
    const positionBox = led.parentElement;
    if (!position) {
      ledPositions.delete(led);
      positionBox.style.removeProperty("--x");
      positionBox.style.removeProperty("--y");
      positionBox.classList.remove("positioned");
      return;
    }
    ledPositions.set(led, position);
    positionBox.style.setProperty("--x", `${position.x}%`);
    positionBox.style.setProperty("--y", `${position.y}%`);
    positionBox.classList.add("positioned");
    if (led === selectedLed) positionLedSelection();
  };

  /** Capture the resize pointer and snapshot the selected lamp's initial size and position. */
  el.ledSelection.onpointerdown = (event) => {
    const handle = event.target.closest(".led-size-handle");
    if (!handle || event.button !== 0 || !selectedLed || ledSizeDrag || ledDrag || ledResizeDrag) return;

    const panelStyle = getComputedStyle(el.leds);
    const panelWidth = el.leds.clientWidth - parseFloat(panelStyle.paddingLeft) - parseFloat(panelStyle.paddingRight);
    const settings = ledSettings.get(selectedLed) ?? defaultLedSettings;
    ledSizeDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: Number(handle.dataset.x),
      y: Number(handle.dataset.y),
      width: settings.width,
      height: settings.height,
      unit: panelWidth / 1000,
      lamp: selectedLed.lampBounds,
    };
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
  };

  /** Round and constrain an LED dimension to 1–1000 units, with each unit equal to a thousandth of the panel width. */
  const clampLedSize = (value) => Math.min(1000, Math.max(1, Math.round(value)));

  /** Resize the selected LED on the active handle's axes while anchoring the opposite edge when possible. */
  el.ledSelection.onpointermove = (event) => {
    if (ledSizeDrag?.pointerId !== event.pointerId) return;

    const drag = ledSizeDrag;
    const current = ledSettings.get(selectedLed) ?? defaultLedSettings;
    const width = drag.x ? clampLedSize(drag.width + drag.x * (event.clientX - drag.startX) / drag.unit) : current.width;
    const height = drag.y ? clampLedSize(drag.height + drag.y * (event.clientY - drag.startY) / drag.unit) : current.height;
    if (width === current.width && height === current.height) return;

    configureLed(selectedLed, { ...current, width, height });
    fields.width.value = width;
    fields.height.value = height;

    // Keep the edge opposite the handle in place whenever the panel allows it.
    const lamp = selectedLed.lampBounds;
    const box = selectedLed.parentElement.getBoundingClientRect();
    const left = box.left + drag.lamp.left - lamp.left + (drag.x < 0 ? drag.lamp.width - lamp.width : 0);
    const top = box.top + drag.lamp.top - lamp.top + (drag.y < 0 ? drag.lamp.height - lamp.height : 0);
    placeLed(selectedLed, ledPositionAt(box, left, top));
    drag.changed = true;
  };

  /** Finish the LED resize when the matching pointer capture ends. */
  el.ledSelection.onlostpointercapture = (event) => {
    if (ledSizeDrag?.pointerId === event.pointerId) finishLedSizeDrag();
  };

  /** Track LED dragging even when the pointer leaves the panel. */
  el.leds.onpointerdown = (event) => {
    if (event.button !== 0 || ledDrag || ledSizeDrag) return;
    ledDragged = false;

    const led = event.target.closest("rc-led");
    if (!led) return;
    const rect = led.parentElement.getBoundingClientRect();
    const drag = {
      led,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    };
    ledDrag = drag;
    led.focus({ preventScroll: true });
    led.setPointerCapture(event.pointerId);
  };

  /** Move the LED once the pointer passes the four-pixel drag threshold. */
  el.leds.onpointermove = (event) => {
    if (ledDrag?.pointerId !== event.pointerId) return;

    const { led, startX, startY, offsetX, offsetY } = ledDrag;
    if (!ledDragged && Math.hypot(event.clientX - startX, event.clientY - startY) < 4) return;

    const rect = led.parentElement.getBoundingClientRect();
    placeLed(led, ledPositionAt(rect, event.clientX - offsetX, event.clientY - offsetY));
    ledDragged = true;
  };

  /** Save any completed LED move and clear the matching drag state. */
  el.leds.onlostpointercapture = (event) => {
    if (ledDrag?.pointerId !== event.pointerId) return;
    if (ledDragged) saveLedLayoutToStorage();
    ledDrag = undefined;
  };

  const ledStyleMenu = root.getElementById("led-style-menu");
  const copyLedStyle = root.getElementById("copy-led-style");
  const pasteLedStyle = root.getElementById("paste-led-style");
  const resetLedStyle = root.getElementById("reset-led-style");
  let ledStyleTarget;
  let ledStyleClipboard;

  /** Close the style menu and restore focus to its LED if focus was inside the menu. */
  const closeLedStyleMenu = () => {
    const restoreFocus = ledStyleMenu.contains(root.activeElement);
    ledStyleMenu.hidePopover();
    if (restoreFocus) ledStyleTarget?.focus({ preventScroll: true });
  };

  /** Clear interaction state when an LED is removed or becomes unavailable. */
  const releaseLed = (led) => {
    if (led === selectedLed) selectLed();
    if (led === ledDrag?.led) ledDrag = undefined;
    if (led === ledStyleTarget) {
      if (ledStyleMenu.matches(":popover-open")) closeLedStyleMenu();
      ledStyleTarget = undefined;
    }
  };

  /** Remove one lamp and discard its layout data. */
  const removeLed = (led) => {
    releaseLed(led);
    ledOutputs.get(led).leds.delete(led);
    ledOutputs.delete(led);
    ledPositions.delete(led);
    ledSettings.delete(led);
    led.parentElement.remove();
  };

  /** Open the LED's style menu at the requested viewport coordinates, keeping it on screen. */
  const openLedStyleMenu = (led, x, y) => {
    if (ledStyleMenu.matches(":popover-open")) ledStyleMenu.hidePopover();
    ledStyleTarget = led;
    pasteLedStyle.disabled = !ledStyleClipboard;
    led.focus({ preventScroll: true });
    ledStyleMenu.showPopover();
    const { width, height } = ledStyleMenu.getBoundingClientRect();
    const viewport = document.documentElement;
    ledStyleMenu.style.left = `${Math.max(0, Math.min(x, viewport.clientWidth - width - 4))}px`;
    ledStyleMenu.style.top = `${Math.max(0, Math.min(y, viewport.clientHeight - height - 4))}px`;
    copyLedStyle.focus({ preventScroll: true });
  };

  /** Copy the target LED's dimensions, shape, colors, and off transparency. */
  copyLedStyle.onclick = () => {
    const { hidden, ...style } = ledSettings.get(ledStyleTarget) ?? defaultLedSettings;
    ledStyleClipboard = style;
    closeLedStyleMenu();
  };

  /** Apply and save a style while preserving the target LED's visibility. */
  const applyLedStyle = (style) => {
    configureLed(ledStyleTarget, { ...style, hidden: ledStyleTarget.hidden });
    if (ledStyleTarget === selectedLed) {
      populateLedSettings(selectedLed);
      positionLedSelection();
    }
    saveLedLayoutToStorage();
    closeLedStyleMenu();
  };

  /** Apply the copied style when one is available. */
  pasteLedStyle.onclick = () => {
    if (ledStyleClipboard) applyLedStyle(ledStyleClipboard);
  };

  /** Restore the default style for the menu's target LED. */
  resetLedStyle.onclick = () => applyLedStyle(defaultLedSettings);

  /** Copy the lamp's style and place a new lamp slightly toward the center of the panel. */
  root.getElementById("clone-led").onclick = () => {
    const source = ledStyleTarget;
    closeLedStyleMenu();
    const led = addLed(ledOutputs.get(source));
    configureLed(led, { ...(ledSettings.get(source) ?? defaultLedSettings), hidden: false });
    showLedSidebar(led);

    const panel = el.leds.getBoundingClientRect();
    const rect = source.parentElement.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 < panel.left + panel.width / 2 ? 12 : -12;
    const dy = rect.top + rect.height / 2 < panel.top + panel.height / 2 ? 12 : -12;
    placeLed(led, ledPositionAt(rect, rect.left + dx, rect.top + dy));
    led.focus({ preventScroll: true });
    saveLedLayoutToStorage();
  };

  /** Open the menu for an LED when no LED move or resize is active. */
  el.leds.oncontextmenu = (event) => {
    const led = event.target.closest("rc-led");
    if (!led && !ledDrag && !ledSizeDrag) return;
    event.preventDefault();
    if (led && !ledDrag && !ledSizeDrag) openLedStyleMenu(led, event.clientX, event.clientY);
  };

  /** Dismiss the style menu on a new press outside it, so releasing the opening press leaves it open. */
  const dismissMenuOnPointerDown = (event) => {
    if (!event.composedPath().includes(ledStyleMenu) && ledStyleMenu.matches(":popover-open")) {
      closeLedStyleMenu();
    }
  };

  /** On Escape, close the style menu first, then step back from LED settings or close the sidebar. */
  const dismissOnEscape = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (ledStyleMenu.matches(":popover-open")) {
      event.preventDefault();
      closeLedStyleMenu();
    } else if (!el.ledSidebar.hidden && event.composedPath().includes(el.ledWorkspace)) {
      event.preventDefault();
      if (!selectedLed) {
        closeLedSidebar();
        return;
      }
      const focusTarget = el.ledSettings.contains(root.activeElement)
        ? (selectedLed.hidden ? el.ledBackground : selectedLed)
        : null;
      selectLed();
      focusTarget?.focus({ preventScroll: true });
    }
  };

  /** Open the settings for the clicked LED or canvas, ignoring resize controls and completed drags. */
  el.leds.onclick = (event) => {
    if (event.target.closest("#led-selection, #led-resize") || (event.detail > 0 && ledDragged)) return;
    showLedSidebar(event.target.closest("rc-led") ?? undefined);
  };

  const ledSteps = new Map([
    ["ArrowLeft", [-5, 0]],
    ["ArrowRight", [5, 0]],
    ["ArrowUp", [0, -5]],
    ["ArrowDown", [0, 5]],
  ]);

  /** Resize the panel in 20-pixel steps with the arrow keys while it has a background. */
  el.ledResize.onkeydown = (event) => {
    const step = ledSteps.get(event.key);
    if (!ledBackground || !step) return;
    event.preventDefault();
    setLedPanelWidth(el.leds.getBoundingClientRect().width + 4 * (step[0] + step[1]));
  };

  /** Let the keyboard open settings or style actions and move a focused LED in five-pixel steps. */
  el.leds.onkeydown = (event) => {
    if (event.target === el.leds && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      if (!event.repeat) {
        showLedSidebar();
        el.ledBackground.focus();
      }
      return;
    }

    const led = event.target.closest("rc-led");
    if (!led) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const { left, bottom } = led.lampBounds;
      openLedStyleMenu(led, left, bottom);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) {
        showLedSidebar(led);
        fields.shape.focus();
      }
      return;
    }

    const step = ledSteps.get(event.key);
    if (!step) return;
    event.preventDefault();

    const rect = led.parentElement.getBoundingClientRect();
    placeLed(led, ledPositionAt(rect, rect.left + step[0], rect.top + step[1]));
    saveLedLayoutToStorage();
  };

  let lastLedLayoutFilename = "rc-led-layout.json";

  /** Export the layout as JSON with a position for every output and the background embedded. */
  el.saveLedLayout.onclick = () => {
    const filename = window.prompt(t("led.saveAs"), lastLedLayoutFilename)?.trim();
    if (!filename) return;

    const layout = getLedLayout(ledBackground?.url ?? null, (led) => {
      const box = led.parentElement;
      return box.hidden ? null : ledPositionAt(box.getBoundingClientRect());
    });
    const file = new Blob([JSON.stringify(layout, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = /\.json$/i.test(filename) ? filename : `${filename}.json`;
    link.click();
    lastLedLayoutFilename = link.download;
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /** Open the layout JSON file picker. */
  el.loadLedLayout.onclick = () => el.ledLayoutFile.click();

  /** Check that a coordinate is a finite percentage from 0 to 100. */
  const isLedCoordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
  /** Check that transparency is a whole-number percentage. */
  const isTransparency = (value) => Number.isInteger(value) && isLedCoordinate(value);
  /** Check that both axes of a saved position contain valid percentages. */
  const isLedPosition = (position) => isLedCoordinate(position?.x) && isLedCoordinate(position?.y);
  const isOptionalLedPosition = (position) => position === null || isLedPosition(position);
  /** Check that a saved size is a whole number within the supported range. */
  const isLedSize = (value) => Number.isInteger(value) && value === clampLedSize(value);
  /** Check that a saved color is a six-digit hexadecimal CSS color. */
  const isLedColor = (value) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
  /** Validate one saved LED's settings, accepting defaults and the legacy transparent off color. */
  const isLedSetting = (settings) => settings === null || (
    (settings?.shape === "round" || settings?.shape === "rectangular") &&
    isLedSize(settings.width) && isLedSize(settings.height) && isLedColor(settings.onColor) &&
    (settings.offColor === null || isLedColor(settings.offColor) ||
      (settings.offColor === "transparent" && settings.offTransparency === undefined)) &&
    (settings.offTransparency === undefined || isTransparency(settings.offTransparency)) &&
    typeof settings.hidden === "boolean"
  );
  /**
   * Validate version 1 layout fields for the LEDs that the panel can display.
   * @param {unknown} layout Parsed layout data.
   * @returns {boolean} Whether the layout fields are valid. The background is validated separately.
   */
  const isLedLayout = (layout) => {
    if (layout?.version !== 1 || !Array.isArray(layout.leds)) return false;
    const count = Math.min(layout.leds.length, outputs.length);
    return layout.leds.slice(0, count).every(isOptionalLedPosition) &&
      (layout.backgroundTransparency === undefined || isTransparency(layout.backgroundTransparency)) &&
      (layout.showLedLabels === undefined || typeof layout.showLedLabels === "boolean") &&
      (layout.ledSettings === undefined || (Array.isArray(layout.ledSettings) &&
        layout.ledSettings.length >= count && layout.ledSettings.slice(0, count).every(isLedSetting))) &&
      (layout.ledInstances === undefined || (Array.isArray(layout.ledInstances) &&
        layout.ledInstances.every((entry) =>
          Number.isSafeInteger(entry?.output) && entry.output >= 0 && entry.output < layout.leds.length &&
          !layout.ledSettings?.[entry.output]?.hidden &&
          isLedPosition(entry.position) && isLedSetting(entry.settings) && entry.settings?.hidden === false)));
  };

  /** Restore a lamp's position and settings, including the legacy transparent off color. */
  const applySavedLed = (led, position, setting) => {
    placeLed(led, position);
    const wasTransparent = setting?.offColor === "transparent";
    configureLed(led, {
      ...defaultLedSettings,
      ...setting,
      offColor: wasTransparent ? null : setting?.offColor ?? null,
      offTransparency: setting?.offTransparency ?? (wasTransparent ? 100 : 0),
    });
  };

  /** Apply a layout or reset the panel to its default LEDs. */
  const applyLedLayout = (background, {
    leds: positions, ledSettings: settings = [], ledInstances = [], backgroundTransparency = 0, showLedLabels = true,
  } = {}) => {
    selectLed();
    ledDrag = undefined;
    if (ledStyleMenu.matches(":popover-open")) closeLedStyleMenu();
    ledStyleTarget = undefined;
    el.ledBackgroundTransparency.value = backgroundTransparency;
    setLedBackground(background);
    el.showLedLabels.checked = showLedLabels;
    outputs.forEach(({ leds }, i) => {
      const [first, ...instances] = leds;
      instances.forEach(removeLed);
      applySavedLed(first, positions?.[i], settings[i]);
    });
    for (const { output, position, settings: setting } of ledInstances) {
      if (output < outputs.length) applySavedLed(addLed(outputs[output]), position, setting);
    }
    updateShowLeds();
    el.ledBackground.value = "";
  };

  /** Import a layout file after validating the JSON and decoding its embedded background. */
  el.ledLayoutFile.onchange = async () => {
    const file = el.ledLayoutFile.files[0];
    el.ledLayoutFile.value = "";
    if (!file) return;

    const request = ++ledLayoutRequest;
    showLedLayoutError("");
    try {
      const layout = JSON.parse(await file.text());
      const background = await decodeLedBackground(layout?.background);
      if (request !== ledLayoutRequest) return;
      if (!isLedLayout(layout)) {
        throw new Error("Invalid LED layout");
      }

      applyLedLayout(background, layout);
      saveLedLayoutToStorage();
    } catch {
      if (request === ledLayoutRequest) {
        showLedLayoutError("led.importError");
      }
    }
  };

  /** Restore the default layout and clear browser storage after the user confirms. */
  el.clearLedLayout.onclick = () => {
    if (!window.confirm(
      t("led.confirmClear")
    )) return;

    ++ledLayoutRequest;
    showLedLayoutError("");
    applyLedLayout(null);
    try {
      localStorage.removeItem(ledLayoutStorageKey);
    } catch {
      showLedLayoutError("led.storageClearError");
    }
  };

  /** Restore saved settings and positions immediately, then apply the background when decoding finishes. */
  const restoreLedLayout = async () => {
    const request = ++ledLayoutRequest;
    try {
      const saved = localStorage.getItem(ledLayoutStorageKey);
      if (saved === null) return;

      const layout = JSON.parse(saved);
      if (!isLedLayout(layout)) {
        throw new Error("Invalid saved LED layout");
      }
      applyLedLayout(null, layout);
      if (layout.background === null) return;

      const background = await decodeLedBackground(layout.background?.url);
      if (request === ledLayoutRequest) setLedBackground(background);
    } catch {
      if (request === ledLayoutRequest) {
        showLedLayoutError("led.storageRestoreError");
      }
    }
  };

  return {
    /** Register document-level dismissal handlers and resume observing the selected LED. */
    connect() {
      if (!hasRestoredLayout) {
        hasRestoredLayout = true;
        ledLayoutRestore = restoreLedLayout().finally(() => { ledLayoutRestore = undefined; });
      }
      const doc = root.ownerDocument;
      doc.addEventListener("pointerdown", dismissMenuOnPointerDown);
      doc.addEventListener("keydown", dismissOnEscape);
      observeSelectedLed();
      positionLedSelection();
    },

    /** Remove document-level handlers and stop observing selection geometry. */
    disconnect() {
      const doc = root.ownerDocument;
      doc.removeEventListener("pointerdown", dismissMenuOnPointerDown);
      doc.removeEventListener("keydown", dismissOnEscape);
      ledSelectionResizeObserver.disconnect();
    },

    /** Resize the grid while keeping all lamps for retained outputs. */
    configure(count, labels, activeCount = count, inactiveIndices = new Set()) {
      while (outputs.length > count) {
        outputs.pop().leds.forEach(removeLed);
      }
      while (outputs.length < count) {
        const output = { leds: new Set(), label: "" };
        outputs.push(output);
        addLed(output);
      }

      let gridIndex = 0;
      outputs.forEach((output, i) => {
        output.unavailable = i >= activeCount || inactiveIndices.has(i);
        output.label = labels[i] || `OUT${i}`;
        if (!output.unavailable) {
          output.column = gridIndex % 8 + 1;
          output.row = Math.floor(gridIndex / 8) + 1;
          gridIndex++;
        }
        for (const led of output.leds) {
          if (output.unavailable) releaseLed(led);
          const box = led.parentElement;
          box.hidden = output.unavailable;
          box.style.setProperty("--column", output.column ?? "");
          box.style.setProperty("--row", output.row ?? "");
          led.label = output.label;
        }
      });
      el.leds.style.setProperty("--led-rows", Math.max(1, Math.ceil(gridIndex / 8)));
      updateSettingsTitle();
      updateShowLeds();
    },

    /** Refresh panel text and accessible LED instructions in the active language. */
    localize() {
      translate(root);
      updateSettingsTitle();
      showLedLayoutError(layoutErrorKey);
      for (const { leds } of outputs) {
        for (const led of leds) led.setAttribute("aria-description", t("led.keys"));
      }
    },

    /** Render the supplied brightness and value pairs within the configured count. */
    update(brightness, value, startIndex) {
      const count = Math.min(outputs.length - startIndex, brightness.length, value.length);
      for (let i = 0; i < count; i++) {
        const output = outputs[startIndex + i];
        output.level = [brightness[i], value[i]];
        for (const led of output.leds) led.update(...output.level);
      }
    },
  };
}

/** Host the editable LED panel and display the latest simulator output values. */
class RcLeds extends HTMLElement {
  static observedAttributes = ["led-count", "led-labels", "active-led-count", "inactive-led-indices"];
  #panel;

  /** Attach the panel template and initialize its controls. */
  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.append(panelTemplate.content.cloneNode(true));
    this.#panel = initializeLedPanel(root);
    this.localize();
  }

  /** Refresh localized panel text without reloading the layout. */
  localize() {
    this.#panel.localize();
  }

  /** The number of controller outputs represented in the panel. */
  get ledCount() {
    const count = Number(this.getAttribute("led-count") ?? 17);
    return Number.isSafeInteger(count) && count >= 0 ? count : 17;
  }

  set ledCount(count) {
    this.setAttribute("led-count", count);
  }

  /** Apply the count, labels, and unavailable outputs. */
  attributeChangedCallback() {
    const labels = this.getAttribute("led-labels")?.trim().split(/\s+/) ?? [];
    const count = this.ledCount;
    const activeCount = Number(this.getAttribute("active-led-count") ?? count);
    const inactive = this.getAttribute("inactive-led-indices")?.trim();
    this.#panel.configure(count, labels,
      Number.isSafeInteger(activeCount) && activeCount >= 0 ? Math.min(activeCount, count) : count,
      new Set(inactive ? inactive.split(/\s+/).map(Number) : []));
  }

  /** Start panel listeners and observation when the element enters the document. */
  connectedCallback() {
    if (!RcLeds.observedAttributes.some((name) => this.hasAttribute(name))) {
      this.#panel.configure(this.ledCount, []);
    }
    this.#panel.connect();
  }

  /** Release panel listeners and observation when the element leaves the document. */
  disconnectedCallback() {
    this.#panel.disconnect();
  }

  /**
   * Render the supplied LED levels and displayed values in channel order.
   * @param {number[]} brightness Normalized brightness from 0 to 1 for each LED.
   * @param {(number|string)[]} value Dot correction values or switched output labels.
   * @param {number} [startIndex=0] Index of the first output to update.
   */
  update(brightness, value, startIndex = 0) {
    this.#panel.update(brightness, value, startIndex);
  }
}

customElements.define("rc-leds", RcLeds);
