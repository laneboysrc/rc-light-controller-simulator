/** @file Defines a simulator input channel with a fixed or selectable control type. */
const modes = new Map([
  ["two-position", "Two-position switch"],
  ["two-position-up-down", "Two-position switch up/down"],
  ["momentary", "Momentary"],
  ["three-position", "Three-position switch"],
  ["analog", "Analog"],
]);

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
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    margin-bottom: 4px;
  }

  h2 {
    margin: 0 auto 0 0;
    font-size: var(--h2-size, 1.375rem);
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
<input type="range" id="value" min="-100" max="100" value="0">
`;

class RcChannel extends HTMLElement {
  static observedAttributes = ["name", "type", "mode"];

  #label;
  #slider;
  #select;
  #button;
  #mode = "analog";
  #direction = 1;
  #pointer = null;
  #heldKey = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.append(template.content.cloneNode(true));
    this.#label = root.querySelector("label");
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

  connectedCallback() {
    window.addEventListener("blur", this.#release);
  }

  disconnectedCallback() {
    window.removeEventListener("blur", this.#release);
    this.#release();
  }

  get name() {
    return this.getAttribute("name") ?? "";
  }

  set name(name) {
    this.setAttribute("name", name);
  }

  get type() {
    const type = this.getAttribute("type");
    return modes.has(type) || type === "multi" || type === "multi-3" ? type : "analog";
  }

  set type(type) {
    this.setAttribute("type", type);
  }

  get value() {
    return this.#slider.valueAsNumber;
  }

  attributeChangedCallback(attribute, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (attribute === "name") {
      this.#updateLabels();
      return;
    }

    const type = this.type;
    const options = type === "multi" ? [...modes]
      : type === "multi-3" ? [...modes].slice(0, 3) : [];
    this.#select.hidden = options.length === 0;
    this.#select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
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
    this.#button.textContent = analog ? "center" : "toggle";
    this.#updateLabels();
  }

  #updateLabels() {
    this.#label.textContent = this.name;
    this.#select.setAttribute("aria-label", this.name ? `${this.name} mode` : "Mode");
    this.#button.setAttribute("aria-label", `${this.#button.textContent} ${this.name}`.trim());
  }

  #setValue(value) {
    this.#slider.value = value;
    this.dispatchEvent(new Event("change", { bubbles: true }));
  }

  #release = () => {
    this.#pointer = null;
    this.#heldKey = null;
    if (this.#mode === "momentary" && this.value !== -100) this.#setValue(-100);
  };

  #bindMomentaryControl(control, pressKeys) {
    control.onpointerdown = (event) => {
      if (this.#mode !== "momentary" || event.button !== 0 || this.#pointer !== null) return;
      this.#pointer = event.pointerId;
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
