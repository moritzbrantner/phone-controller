import { type Axes, centered, type Layout } from "./protocol.js";
import { mountSticks } from "./sticks.js";
import { tiltControls } from "./tilt.js";

export { type Layout, validLayout } from "./protocol.js";

const PRESS_VIBRATION_MS = 10;

/**
 * Draws the controls and reports what is held. A finger owns its press until release, even if a
 * second finger hits the same button. Only the two steering buttons allow sliding, so a drag can
 * never trigger a restart. Returns a function that reports again while anything is held.
 */
export function mountPad(
  pad: HTMLElement,
  { labels, tilt, sticks, haptics }: Layout,
  signal: AbortSignal,
  send: (held: number[], axes?: Axes) => void,
) {
  const pointers = new Map<number, number>();
  let motion: number | undefined;
  let held = new Set<number>();
  let axes = centered;
  const transmit = () => send([...held], sticks ? axes : undefined);
  function update() {
    const next = new Set([...pointers.values()].filter((i) => i >= 0));
    if (tilt && motion !== undefined && !tilt.some((i) => next.has(i))) {
      next.add(motion);
    }
    const pressed = [...next].some((i) => !held.has(i));
    if (!pressed && next.size === held.size) {
      return;
    }
    held = next;
    if (pressed && haptics && "vibrate" in navigator) {
      navigator.vibrate(PRESS_VIBRATION_MS);
    }
    Array.from(pad.children).forEach((node, i) => node.classList.toggle("held", held.has(i)));
    transmit();
  }
  pad.replaceChildren();
  let stopMotion: (() => void) | undefined;
  if (tilt) {
    const toolbar = document.createElement("div");
    toolbar.className = "tilt";
    pad.before(toolbar);
    stopMotion = tiltControls(toolbar, signal, (dir) => {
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
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        release();
      }
    },
    { signal },
  );
  pad.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  signal.addEventListener(
    "abort",
    () => {
      release();
      pad.replaceChildren();
    },
    { once: true },
  );
  labels.forEach((label, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0) {
          return;
        }
        button.setPointerCapture(event.pointerId);
        pointers.set(event.pointerId, index);
        update();
      },
      { signal },
    );
    if (tilt?.includes(index)) {
      button.addEventListener(
        "pointermove",
        (event) => {
          if (!pointers.has(event.pointerId)) {
            return;
          }
          const target = document.elementFromPoint(event.clientX, event.clientY);
          pointers.set(event.pointerId, tilt.find((i) => pad.children[i] === target) ?? -1);
          update();
        },
        { signal },
      );
    }
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      button.addEventListener(
        type,
        (event) => {
          if (pointers.delete(event.pointerId)) {
            update();
          }
        },
        { signal },
      );
    }
    // Keyboards and assistive technology click without a pointer. Report a complete tap.
    button.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0) {
          pointers.set(-1, index);
          update();
          pointers.delete(-1);
          update();
        }
      },
      { signal },
    );
    pad.append(button);
  });
  pad.classList.toggle("dual", sticks === true);
  pad.style.setProperty("--rows", String(Math.ceil(labels.length / 2)));
  if (sticks) {
    resetSticks = mountSticks(pad, signal, (next) => {
      axes = next;
      transmit();
    });
  }
  return () => {
    if (held.size > 0 || axes.some(Boolean)) {
      transmit();
    }
  };
}
