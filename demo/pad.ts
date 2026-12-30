import { type Layout, mountPad } from "../web/pad.js";
import { find } from "./shared.js";

const driving: Layout = {
  labels: ["← Left", "Right →", "Brake", "Drive"],
  tilt: [0, 1],
  haptics: true,
};
const layouts: Record<string, Layout> = {
  Driving: driving,
  Adventure: { labels: ["← Left", "Right →", "Forward", "Back", "Jump", "Interact"] },
  "Dual sticks": { labels: ["Guard", "Strike", "Jump", "Swap"], sticks: true, haptics: true },
};
const select = find("select", HTMLSelectElement);
const output = find("output", HTMLOutputElement);
const pad = find(".pad", HTMLElement);
let lifetime = new AbortController();

function show() {
  lifetime.abort();
  lifetime = new AbortController();
  const layout = layouts[select.value] ?? driving;
  output.value = "Ready";
  mountPad(pad, layout, lifetime.signal, (held, axes) => {
    const values = layout.labels.filter((_, index) => held.includes(index));
    if (axes?.some(Boolean)) {
      values.push(axes.join(" "));
    }
    output.value = values.join(" + ") || "Ready";
  });
}
select.addEventListener("change", show);
show();
