/** @file Switches simulator layouts and handles resizing the landscape columns. */
import { t } from "./i18n.js";
const layout = document.getElementById("simulator-layout");
const toggle = document.getElementById("layout-toggle");
const divider = document.getElementById("layout-divider");
const leds = document.getElementById("led-panel");
const controls = document.getElementById("control-cards");
const landscapeAvailable = matchMedia("(min-width: 1024px)");

let preferredLayout = matchMedia("(width > 1024px)").matches ? "landscape" : "portrait";
let ledShare;
let grabOffset = 0;

export function updateLayout() {
  const landscape = landscapeAvailable.matches && preferredLayout === "landscape";
  const action = t(landscape ? "layout.portrait" : "layout.landscape");
  layout.dataset.layout = landscape ? "landscape" : "portrait";
  toggle.dataset.layout = layout.dataset.layout;
  toggle.disabled = !landscapeAvailable.matches;
  toggle.setAttribute("aria-label", action);
  toggle.title = toggle.disabled ? t("layout.minimumWidth") : action;
  divider.hidden = !landscape;
}

function setLedShare(share) {
  const min = Number(divider.getAttribute("aria-valuemin"));
  const max = Number(divider.getAttribute("aria-valuemax"));
  ledShare = Math.min(max, Math.max(min, share));
  layout.style.setProperty("--led-share", ledShare / 100);
  divider.setAttribute("aria-valuenow", Math.round(ledShare));
}

toggle.addEventListener("click", () => {
  preferredLayout = preferredLayout === "portrait" ? "landscape" : "portrait";
  updateLayout();
});
landscapeAvailable.addEventListener("change", updateLayout);
setLedShare(Number(divider.getAttribute("aria-valuemax")));
updateLayout();

divider.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  grabOffset = event.clientX - divider.getBoundingClientRect().left;
  divider.setPointerCapture(event.pointerId);
});

divider.addEventListener("pointermove", (event) => {
  if (divider.hidden || !divider.hasPointerCapture(event.pointerId)) return;
  const left = leds.getBoundingClientRect();
  const availableWidth = left.width + controls.getBoundingClientRect().width;
  setLedShare((event.clientX - left.left - grabOffset) * 100 / availableWidth);
});

divider.addEventListener("keydown", (event) => {
  switch (event.key) {
    case "ArrowLeft": setLedShare(ledShare - 2); break;
    case "ArrowRight": setLedShare(ledShare + 2); break;
    case "Home": setLedShare(Number(divider.getAttribute("aria-valuemin"))); break;
    case "End": setLedShare(Number(divider.getAttribute("aria-valuemax"))); break;
    default: return;
  }
  event.preventDefault();
});
