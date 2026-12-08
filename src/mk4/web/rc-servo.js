/** @file Displays a servo pulse and animates the output arm. */
import { translate } from "./i18n.js";
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
// Model a servo rated at 75 milliseconds per 60 degrees of travel.
const degreesPerMs = 60 / 75;

const template = document.createElement("template");
template.innerHTML = `
<style>
  :host {
    display: block;
    background: var(--card);
    border-radius: 10px;
    padding: 10px 10px 4px;
  }

  :host([hidden]) {
    display: none;
  }

  h2 {
    display: inline-block;
    margin: 0 0 10px;
    font-size: var(--h2-size, 1.375rem);
  }

  .servo {
    box-sizing: border-box;
    position: relative;
    height: 26px;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 6px;
  }

  .servo div {
    position: absolute;
    top: 3px;
    bottom: 3px;
    width: 4px;
    background: var(--acc);
    border-radius: 2px;
    transform: translateX(-2px);
  }

  .servo-model {
    display: block;
    margin-top: 6px;
    width: 100%;
    height: auto;
    max-height: 160px;
  }
</style>
<section>
  <div>
    <h2 data-i18n="servo.output">Servo output</h2> <b id="servo_us">1500</b> µs
  </div>
  <div class="servo">
    <div id="servo"></div>
  </div>
  <svg class="servo-model" viewBox="0 26 290 144" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="servo-cover" x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="#657788"/><stop offset=".52" stop-color="#384956"/><stop offset="1" stop-color="#27353f"/>
      </linearGradient>
      <linearGradient id="servo-case">
        <stop stop-color="#194665"/><stop offset=".35" stop-color="#367da1"/><stop offset="1" stop-color="#205471"/>
      </linearGradient>
      <radialGradient id="servo-shadow">
        <stop stop-opacity=".35"/><stop offset="1" stop-opacity="0"/>
      </radialGradient>
      <path id="servo-screw" fill="#a8b7c1" stroke="#263641" stroke-width="1.3" fill-rule="evenodd"
        d="M4 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M-2 -1v2h4v-2z"/>
      <path id="servo-horn" fill-rule="evenodd"
        d="M-13 0 Q-13 -7 -9 -14 L-6.5 -59 Q-6 -66 0 -66 Q6 -66 6.5 -59 L9 -14 Q13 -7 13 0
           A13 13 0 0 1 -13 0 Z M3 -56a3 3 0 1 0-6 0 3 3 0 1 0 6 0
           M3 -44a3 3 0 1 0-6 0 3 3 0 1 0 6 0 M3 -32a3 3 0 1 0-6 0 3 3 0 1 0 6 0"/>
    </defs>
    <ellipse cx="145" cy="141" rx="102" ry="19" fill="url(#servo-shadow)" transform="rotate(10 145 141)"/>
    <!-- Mounting lugs sit below the lid on either end of the case. -->
    <g transform="matrix(1 .25 -.65 .48 104 61)" stroke="#283640">
      <path fill="#536573" fill-rule="evenodd"
        d="M-16 8H144V51H-16z M-5 29a4 4 0 1 0-8 0 4 4 0 1 0 8 0 M140 29a4 4 0 1 0-8 0 4 4 0 1 0 8 0"/>
    </g>
    <g stroke="#23303a" stroke-linejoin="round">
      <path fill="url(#servo-case)" d="M66 71l128 32v59L66 130z"/>
      <path fill="#18394e" d="M194 103l38-28v59l-38 28z"/>
      <path fill="#34414c" d="M66 71l128 32v11L66 82z M66 120l128 32v10L66 130z"/>
      <path fill="#26343e" d="M194 103l38-28v11l-38 28z M194 152l38-28v10l-38 28z"/>
    </g>
    <g transform="matrix(1 .25 -.65 .48 104 43)">
      <rect width="128" height="59" fill="url(#servo-cover)" stroke="#23303a"/>
      <g stroke="#8798a6" stroke-width="2" opacity=".65">
        <path d="M22 15v29m7-29v29m7-29v29m7-29v29"/>
      </g>
      <use href="#servo-screw" x="7" y="7"/><use href="#servo-screw" x="121" y="7"/>
      <use href="#servo-screw" x="7" y="52"/><use href="#servo-screw" x="121" y="52"/>
    </g>
    <ellipse cx="180.5" cy="80" rx="22" ry="11" fill="#26333e"/>
    <ellipse cx="180.5" cy="76" rx="22" ry="11" fill="#495b69" stroke="#26333e"/>
    <ellipse cx="180.5" cy="72" rx="11" ry="6" fill="#af8752"/>
    <!-- Rotate in the lid's plane before projecting the arm into the view. -->
    <g transform="matrix(1 .25 -.65 .48 180.5 67.4)">
      <g id="servo-arm">
        <use href="#servo-horn" y="3" fill="#7d8b99" stroke="#414e5c"/>
        <use href="#servo-horn" fill="#e5ebed" stroke="#667782"/>
        <circle r="7" fill="#8695a1"/>
        <use href="#servo-screw"/>
      </g>
    </g>
  </svg>
</section>
`;

/** Displays the pulse width, position marker, and animated servo model. */
class RcServo extends HTMLElement {
  #marker;
  #readout;
  #arm;
  #armAngle = 0;
  #targetAngle = 0;
  #lastArmFrame = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.append(template.content.cloneNode(true));
    this.localize();
    this.#marker = root.getElementById("servo");
    this.#readout = root.getElementById("servo_us");
    this.#arm = root.getElementById("servo-arm");
  }

  /** Refresh the heading in the component's shadow root. */
  localize() {
    translate(this.shadowRoot);
  }

  /**
   * Update the readout and target position from a simulator snapshot.
   * @param {number} pulseUs Pulse width in microseconds. A nonpositive value indicates no pulse.
   */
  update(pulseUs) {
    // The position marker uses the nominal 1000–2000 µs range. The arm models extended travel.
    const percent = (pulseUs - 1000) / 10;
    this.#marker.style.left = Math.max(0, Math.min(100, percent)) + "%";
    this.#readout.textContent = pulseUs;

    // With no pulse the shaft rests at its current angle.
    this.#targetAngle = pulseUs > 0
      ? (Math.max(900, Math.min(2100, pulseUs)) - 1500) / 10
      : this.#armAngle;
    // An active animation reads the latest target on its next frame.
    if (this.#lastArmFrame === null && this.#armAngle !== this.#targetAngle) {
      this.#lastArmFrame = performance.now();
      requestAnimationFrame(this.#moveArm);
    }
  }

  /** Advance the arm toward its target, snapping to it with reduced motion. */
  #moveArm = (now) => {
    const distance = this.#targetAngle - this.#armAngle;
    const step = degreesPerMs * Math.max(0, now - this.#lastArmFrame);
    this.#armAngle = reduceMotion.matches || Math.abs(distance) <= step
      ? this.#targetAngle : this.#armAngle + Math.sign(distance) * step;
    this.#arm.setAttribute("transform", `rotate(${this.#armAngle})`);
    this.#lastArmFrame = null;
    if (this.#armAngle !== this.#targetAngle) {
      this.#lastArmFrame = now;
      requestAnimationFrame(this.#moveArm);
    }
  };
}

customElements.define("rc-servo", RcServo);
