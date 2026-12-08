/** @file Defines a simulator input channel with a fixed or selectable control type. */
import { t } from "./i18n.js";

/**
 * @typedef {"two-position"|"two-position-up-down"|"momentary"|"three-position"|"analog"|"multi-3"|"multi"} ChannelType
 */

const modes = [
  "two-position",
  "two-position-up-down",
  "momentary",
  "three-position",
  "analog",
];

const template = document.createElement("template");
template.innerHTML = `
<style>
  :host {
    display: block;
    background: var(--card);
    border-radius: 10px;
    padding: 10px;
  }

  :host([hidden]) {
    display: none;
  }

  .heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    margin-bottom: 4px;
  }

  h2 {
    margin: 0 auto 0 0;
    font-size: var(--h2-size, 1.375rem);
  }

  .function-label {
    margin: 0 0 4px;
  }

  button {
    padding: 0 2px;
    border: 1px solid var(--line, currentColor);
    border-radius: 2px;
    background: var(--bg);
    color: var(--fg, inherit);
    font: inherit;
    cursor: pointer;
  }

  button:hover {
    border-color: var(--acc);
  }

  select {
    min-width: 0;
    max-width: 100%;
    font: inherit;
  }

  input {
    box-sizing: border-box;
    display: block;
    width: 100%;
    height: 24px;
    margin: 0;
    accent-color: var(--acc);
  }
</style>
<div class="heading">
  <h2><label for="value"></label></h2>
  <button type="button">center</button>
  <select hidden></select>
</div>
<p class="function-label" id="function-label" hidden></p>
<input type="range" id="value" min="-100" max="100" value="0">
`;

/**
 * Render an RC channel with a fixed control type or a menu of selectable modes.
 * Range adjustments bubble as `input` events. Mode selections, button actions,
 * and momentary transitions bubble as `change` events.
 *
 * @attr {string} name - Visible channel name used in accessible control labels.
 * @attr {ChannelType} type - Fixed control type or mode menu.
 * @attr {string} mode - Preferred initial mode for a selectable type.
 * @attr {string} function-label-key - Translation key for the configured channel function.
 */
class RcChannel extends HTMLElement {
  /** @type {string[]} Attributes that update the channel label or controls. */
  static observedAttributes = ["name", "type", "mode", "function-label-key"];

  #label;
  #functionLabel;
  #slider;
  #select;
  #button;
  #mode = "analog";
  #direction = 1;
  #pointer = null;
  #heldKey = null;

  /** Build the shadow DOM and wire the range, mode menu, and action button. */
  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.append(template.content.cloneNode(true));
    this.#label = root.querySelector("label");
    this.#functionLabel = root.querySelector(".function-label");
    this.#slider = root.querySelector("input");
    this.#select = root.querySelector("select");
    this.#button = root.querySelector("button");
    this.#updateLabels();

    this.#select.onchange = (event) => {
      event.stopPropagation();
      this.#mode = this.#select.value;
      this.reset();
      this.dispatchEvent(new Event("change", { bubbles: true }));
    };
    // Only range adjustments use the throttled input event.
    this.#select.oninput = (event) => event.stopPropagation();
    this.#slider.onchange = (event) => event.stopPropagation();
    this.#slider.oninput = (event) => {
      if (this.#mode === "momentary") {
        event.stopPropagation();
        // Send both edges of a brief press through the request queue.
        this.#setValue(this.#pointer !== null || this.#heldKey !== null ? this.value : -100);
      } else if (this.value !== 0) {
        this.#direction = this.value < 0 ? 1 : -1;
      }
    };
    this.#button.onclick = (event) => {
      switch (this.#mode) {
        case "analog":
          this.#setValue(0);
          break;
          // Step through center on the way to either end and reverse direction at the ends.
        case "three-position":
          this.#setValue(this.value + this.#direction * 100);
          if (Math.abs(this.value) === 100) this.#direction *= -1;
          break;
        case "momentary":
          // A click from assistive technology may have no pointer or key events.
          if (event.detail === 0) {
            this.#setValue(100);
            this.#release();
          }
          break;
        default:
          this.#setValue(-this.value);
      }
    };

    this.#bindMomentaryControl(this.#button, [" ", "Enter"]);
    this.#bindMomentaryControl(this.#slider, ["ArrowRight", "ArrowUp", "End", " "]);
  }

  /** Release any momentary press if the browser window loses focus. */
  connectedCallback() {
    window.addEventListener("blur", this.#release);
  }

  /** Remove the window listener and release any held momentary control. */
  disconnectedCallback() {
    window.removeEventListener("blur", this.#release);
    this.#release();
  }

  /** @returns {string} The channel name displayed on the card. */
  get name() {
    return this.getAttribute("name") ?? "";
  }

  /** @param {string} name Name to display on the card and use in control labels. */
  set name(name) {
    this.setAttribute("name", name);
  }

  /**
   * @returns {ChannelType} The configured type, defaulting to analog if absent or invalid.
   */
  get type() {
    const type = this.getAttribute("type");
    return modes.includes(type) || type === "multi" || type === "multi-3" ? type : "analog";
  }

  /**
   * Configure the control. Fixed types hide the menu. The multi type offers all
   * five modes, and multi-3 offers both two-position modes and momentary.
   * @param {ChannelType} type Channel type to apply.
   */
  set type(type) {
    this.setAttribute("type", type);
  }

  /** @returns {number} Current channel input on a scale from -100 to 100. */
  get value() {
    return this.#slider.valueAsNumber;
  }

  /**
   * Refresh labels after a name change or rebuild the controls after a type or mode change.
   * @param {string} attribute Name of the changed attribute.
   * @param {string|null} oldValue Previous attribute value.
   * @param {string|null} newValue New attribute value.
   */
  attributeChangedCallback(attribute, oldValue, newValue) {
    // Reapplying a preferred mode also restores it after a manual selection.
    if (oldValue === newValue && attribute !== "mode") return;
    if (attribute === "name" || attribute === "function-label-key") {
      this.#updateLabels();
      return;
    }

    const type = this.type;
    const options = type === "multi" ? modes
      : type === "multi-3" ? modes.slice(0, 3) : [];
    this.#select.hidden = options.length === 0;
    this.#select.replaceChildren(...options.map((value) => new Option(t(`channel.${value}`), value)));
    if (options.length) {
      const preferredMode = this.getAttribute("mode");
      this.#select.value = preferredMode;
      if (this.#select.selectedIndex === -1) this.#select.selectedIndex = 0;
      this.#mode = this.#select.value;
    } else {
      this.#mode = type;
    }
    this.reset();
  }

  /** Restore the active control's default value without emitting a change. */
  reset() {
    this.#pointer = null;
    this.#heldKey = null;
    this.#direction = 1;
    const analog = this.#mode === "analog";
    this.#slider.step = analog ? 1 : this.#mode === "three-position" ? 100 : 200;
    this.#slider.value = analog ? 0 : -100;
    this.#updateLabels();
  }

  /** Translate the existing mode options without changing the selected mode or value. */
  localize() {
    for (const option of this.#select.options) {
      option.textContent = t(`channel.${option.value}`);
    }
    this.#updateLabels();
  }

  /** Synchronize the visible label and accessible control names. */
  #updateLabels() {
    const name = this.dataset.nameKey ? t(this.dataset.nameKey) : this.name;
    const functionKey = this.getAttribute("function-label-key");
    const action = this.#mode === "analog" ? "channel.center" : "channel.toggle";
    this.#label.textContent = name;
    this.#functionLabel.textContent = functionKey ? t(functionKey) : "";
    this.#functionLabel.hidden = !functionKey;
    if (functionKey) {
      this.#slider.setAttribute("aria-describedby", this.#functionLabel.id);
    } else {
      this.#slider.removeAttribute("aria-describedby");
    }
    this.#select.setAttribute("aria-label", t(name ? "channel.modeNamed" : "channel.mode", { name }));
    this.#button.textContent = t(action);
    this.#button.setAttribute("aria-label", t(name ? `${action}Named` : action, { name }));
  }

  /**
   * Update the range value and immediately notify listeners.
   * @param {number} value Channel input to assign.
   */
  #setValue(value) {
    this.#slider.value = value;
    this.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /** Clear the held pointer or key and return a pressed momentary channel to rest. */
  #release = () => {
    this.#pointer = null;
    this.#heldKey = null;
    if (this.#mode === "momentary" && this.value !== -100) this.#setValue(-100);
  };

  /**
   * Bind pointer and keyboard press and release handlers for momentary mode.
   * @param {HTMLButtonElement|HTMLInputElement} control Control that receives the press.
   * @param {string[]} pressKeys Keyboard keys that activate the control.
   */
  #bindMomentaryControl(control, pressKeys) {
    control.onpointerdown = (event) => {
      if (this.#mode !== "momentary" || event.button !== 0 || this.#pointer !== null) return;
      this.#pointer = event.pointerId;
      // Keep receiving release events if the pointer leaves the control.
      control.setPointerCapture(this.#pointer);
      if (control === this.#button) this.#setValue(100);
    };
    control.onpointerup = control.onpointercancel = control.onlostpointercapture = (event) => {
      if (this.#pointer === event.pointerId) this.#release();
    };
    control.onkeydown = (event) => {
      if (this.#mode !== "momentary" || !pressKeys.includes(event.key)) return;
      event.preventDefault();
      if (event.repeat || this.#heldKey !== null) return;
      this.#heldKey = event.key;
      this.#setValue(100);
    };
    control.onkeyup = (event) => {
      if (this.#mode !== "momentary" || !pressKeys.includes(event.key)) return;
      event.preventDefault();
      if (this.#heldKey === event.key) this.#release();
    };
    control.onblur = () => {
      if (this.#heldKey !== null) this.#release();
    };
  }
}

customElements.define("rc-channel", RcChannel);
