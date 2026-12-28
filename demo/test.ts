import { mountPad, type Layout } from "../web/pad.js";

const layouts: Layout[] = [
  { labels: ["← Left", "Right →", "Brake", "Drive"], tilt: [0, 1] },
  { labels: ["← Left", "Right →", "Forward", "Back", "Jump", "Interact"] },
  { labels: ["Guard", "Strike", "Jump", "Swap"], sticks: true },
];
const select = document.querySelector("select")!;
const output = document.querySelector("output")!;
const pad = document.querySelector<HTMLElement>(".pad")!;
let lifetime = new AbortController();
function show() {
  lifetime.abort();
  lifetime = new AbortController();
  const layout = layouts[select.selectedIndex]!;
  output.value = "Ready";
  mountPad(pad, layout, lifetime.signal, (held, axes) => {
    const values = held.map(i => layout.labels[i]);
    if (axes?.some(Boolean)) { values.push(axes.join(" ")); }
    output.value = values.join(" + ") || "Ready";
  });
}
select.addEventListener("change", show);
show();
