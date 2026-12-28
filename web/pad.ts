import { centered, mountSticks, type Axes } from "./sticks.js";
import { tiltControls, validSteering, type Steering } from "./tilt.js";

export type Layout = { labels: readonly string[]; sticks?: boolean; tilt?: Steering | undefined };
export function validLayout(value: unknown): value is Layout {
  if (!value || typeof value !== "object" || !("labels" in value)) { return false; }
  const labels = value.labels;
  return Array.isArray(labels) && labels.length >= 1 && labels.length <= 16
    && labels.every(label => typeof label === "string" && label.length > 0 && label.length <= 40)
    && (!("sticks" in value) || typeof value.sticks === "boolean")
    && (!("tilt" in value) || value.tilt === undefined || validSteering(value.tilt, labels.length));
}

// A finger owns its press until release, even if a second finger hits the same button.
// Only the two steering buttons allow sliding, so a drag can never trigger a restart.
export function mountPad(pad: HTMLElement, { labels, tilt, sticks }: Layout, signal: AbortSignal,
  send: (held: number[], axes?: Axes) => void) {
  const pointers = new Map<number, number>();
  let motion: number | undefined;
  let held = new Set<number>();
  let axes = centered;
  const transmit = () => send([...held], sticks ? axes : undefined);
  function update() {
    const next = new Set([...pointers.values()].filter(i => i >= 0));
    if (tilt && motion !== undefined && !tilt.some(i => next.has(i))) { next.add(motion); }
    if (next.size === held.size && [...next].every(i => held.has(i))) { return; }
    held = next;
    Array.from(pad.children).forEach((node, i) => node.classList.toggle("held", held.has(i)));
    transmit();
  }
  pad.replaceChildren();
  let stopMotion: (() => void) | undefined;
  if (tilt) {
    const toolbar = document.createElement("div");
    toolbar.className = "tilt";
    pad.before(toolbar);
    stopMotion = tiltControls(toolbar, signal, dir => {
      motion = dir === 0 ? undefined : tilt[dir < 0 ? 0 : 1];
      update();
    });
  }
  let resetSticks: (() => void) | undefined;
  function release() {
    pointers.clear();
    resetSticks?.();
    stopMotion?.();
    update();
  }
  window.addEventListener("blur", release, { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { release(); } }, { signal });
  pad.addEventListener("contextmenu", event => event.preventDefault(), { signal });
  signal.addEventListener("abort", () => { release(); pad.replaceChildren(); }, { once: true });
  labels.forEach((label, index) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.addEventListener("pointerdown", event => {
      if (event.button !== 0) { return; }
      button.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, index);
      update();
    }, { signal });
    if (tilt?.includes(index)) {
      button.addEventListener("pointermove", event => {
        if (!pointers.has(event.pointerId)) { return; }
        const target = document.elementFromPoint(event.clientX, event.clientY);
        pointers.set(event.pointerId, tilt.find(i => pad.children[i] === target) ?? -1);
        update();
      }, { signal });
    }
    const up = (event: PointerEvent) => { if (pointers.delete(event.pointerId)) { update(); } };
    button.addEventListener("pointerup", up, { signal });
    button.addEventListener("pointercancel", up, { signal });
    button.addEventListener("lostpointercapture", up, { signal });
    button.addEventListener("click", event => {
      if (event.detail === 0) {
        pointers.set(-1, index);
        update();
        pointers.delete(-1);
        update();
      }
    }, { signal });
    pad.append(button);
  });
  pad.classList.toggle("dual", !!sticks);
  if (sticks) {
    resetSticks = mountSticks(pad, signal, next => {
      axes = next;
      transmit();
    });
  }
  return () => { if (held.size || axes.some(Boolean)) { transmit(); } };
}
