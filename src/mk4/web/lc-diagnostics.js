/** @file Displays a bounded history of timestamped light controller diagnostics. */
import { translate } from "./i18n.js";
const defaultMaxLines = 20;
const diagnosticsTemplate = document.createElement("template");
diagnosticsTemplate.innerHTML = `
<style>
  :host {
    display: block;
    padding: 10px;
    border-radius: 10px;
    background: #ffeda5;
    color: #6a6a6a;
    font-family: Arial, sans-serif;
  }

  :host([hidden]) {
    display: none;
  }

  .heading {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 10px;
  }

  h2 {
    margin: 0;
    color: #000;
    font-size: var(--h2-size, 1.375rem);
  }

  small {
    font-size: 12px;
  }

  pre {
    margin: 0;
    font: 13px/1.25 monospace;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  @media (prefers-color-scheme: dark) {
    :host {
      background: var(--card, #1b2029);
      color: var(--mute, #8b93a3);
    }

    h2 {
      color: var(--fg, #e6e9ef);
    }
  }
</style>
<section aria-labelledby="diagnostics-heading">
  <div class="heading">
    <h2 id="diagnostics-heading" data-i18n="diagnostics.title">Light controller diagnostics</h2>
    <small data-i18n="diagnostics.order">(newest on top)</small>
  </div>
  <pre></pre>
</section>
`;

/** Hosts a diagnostics card with its own log and display limit. */
class LcDiagnostics extends HTMLElement {
  static observedAttributes = ["max-lines"];
  #output;
  #entries = [];
  #tail = "";

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.append(diagnosticsTemplate.content.cloneNode(true));
    this.localize();
    this.#output = root.querySelector("pre");
  }

  /** Refresh the headings in the shadow root while preserving the log. */
  localize() {
    translate(this.shadowRoot);
  }

  /** Maximum number of complete diagnostic lines to retain and show. */
  get maxLines() {
    const value = this.getAttribute("max-lines")?.trim();
    const count = value ? Number(value) : defaultMaxLines;
    return Number.isSafeInteger(count) && count >= 0 ? count : defaultMaxLines;
  }

  set maxLines(count) {
    this.setAttribute("max-lines", count);
  }

  attributeChangedCallback() {
    this.#render();
  }

  /**
   * Add complete lines from a UART chunk and keep the unfinished tail for the next chunk.
   * @param {string} chunk New diagnostic text.
   */
  appendChunk(chunk) {
    const lines = (this.#tail + chunk).split(/\r?\n/);
    this.#tail = lines.pop();
    if (lines.length === 0) return;

    // All complete lines delivered in this chunk share its receipt time.
    const timestamp = new Date().toISOString();
    for (const line of lines) {
      if (line.trim()) {
        this.#entries.unshift(`${timestamp} ${line}`);
      }
    }
    this.#render();
  }

  /** Clear both the displayed log and any unfinished line. */
  clear() {
    this.#entries.length = 0;
    this.#tail = "";
    this.#output.textContent = "";
  }

  /** Trim the oldest entries before updating the display. */
  #render() {
    this.#entries.splice(this.maxLines);
    this.#output.textContent = this.#entries.join("\n");
  }
}

customElements.define("lc-diagnostics", LcDiagnostics);
