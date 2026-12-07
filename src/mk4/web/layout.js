/** @file Switches simulator layouts and handles resizing the landscape columns. */
import { t } from "./i18n.js";
const layout = document.getElementById("simulator-layout");
const toggle = document.getElementById("layout-toggle");
const divider = document.getElementById("layout-divider");
const leds = document.getElementById("led-panel");
const controls = document.getElementById("control-cards");
const landscapeAvailable = matchMedia("(min-width: 1024px)");

let preferredLayout = matchMedia("(width > 1024px)").matches ? "landscape" : "portrait";
let grabOffset = 0;

/** Apply the preferred layout when the viewport supports it and refresh the toggle and separator. */
export function updateLayout() {
  const landscape = landscapeAvailable.matches && preferredLayout === "landscape";
  const action = t(landscape ? "layout.portrait" : "layout.landscape");
  layout.dataset.layout = landscape ? "landscape" : "portrait";
  toggle.dataset.layout = layout.dataset.layout;
  toggle.disabled = !landscapeAvailable.matches;
  toggle.setAttribute("aria-label", action);
  toggle.title = toggle.disabled ? t("layout.minimumWidth") : action;
  divider.hidden = !landscape;
  updateDividerValue();
}

/** Measure the combined column widths without including the separator or gaps. */
function columnWidth() {
  return leds.getBoundingClientRect().width + controls.getBoundingClientRect().width;
}

/** Expose the LED column's share of the available width to assistive technology. */
function updateDividerValue() {
  if (divider.hidden) return;
  const width = columnWidth();
  const minimum = parseFloat(getComputedStyle(layout).getPropertyValue("--min-controls-width"));
  divider.setAttribute("aria-valuemax", Math.round(100 * (1 - minimum / width)));
  divider.setAttribute("aria-valuenow", Math.round(100 * leds.getBoundingClientRect().width / width));
}

/** Let CSS constrain the requested width, then store the actual width for subsequent resizing. */
function setControlsWidth(width) {
  layout.style.setProperty("--controls-width", `${width}px`);
  layout.style.setProperty("--controls-width", `${controls.getBoundingClientRect().width}px`);
  updateDividerValue();
}

toggle.addEventListener("click", () => {
  preferredLayout = preferredLayout === "portrait" ? "landscape" : "portrait";
  updateLayout();
});
landscapeAvailable.addEventListener("change", updateLayout);
updateLayout();
new ResizeObserver(updateDividerValue).observe(layout);

divider.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  // Preserve the pointer's position within the separator so the columns do not jump.
  grabOffset = event.clientX - divider.getBoundingClientRect().left;
  divider.setPointerCapture(event.pointerId);
});

divider.addEventListener("pointermove", (event) => {
  if (divider.hidden || !divider.hasPointerCapture(event.pointerId)) return;
  const left = leds.getBoundingClientRect();
  setControlsWidth(columnWidth() - (event.clientX - left.left - grabOffset));
});

divider.addEventListener("keydown", (event) => {
  const width = columnWidth();
  const current = controls.getBoundingClientRect().width;
  switch (event.key) {
    case "ArrowLeft": setControlsWidth(current + width * 0.02); break;
    case "ArrowRight": setControlsWidth(current - width * 0.02); break;
    case "Home": setControlsWidth(width); break;
    case "End": setControlsWidth(0); break;
    default: return;
  }
  event.preventDefault();
});
