// Signed percentages in screen coordinates. Left x/y, then right x/y.
export type Axes = readonly [number, number, number, number];
export const centered: Axes = [0, 0, 0, 0];
export function validAxes(value: unknown): value is Axes {
  return Array.isArray(value) && value.length === 4
    && value.every(axis => Number.isInteger(axis) && Math.abs(axis) <= 100);
}

export function deflection(x: number, y: number): [number, number] {
  const distance = Math.hypot(x, y);
  if (distance <= 0.12) { return [0, 0]; }
  const scale = 100 * Math.min(1, (distance - 0.12) / 0.88) / distance;
  return [Math.round(scale * x), Math.round(scale * y)];
}

export function mountSticks(pad: HTMLElement, signal: AbortSignal, send: (axes: Axes) => void) {
  const positions: [number, number, number, number] = [0, 0, 0, 0];
  const reset = ["Move", "Look"].map((name, side) => {
    const track = document.createElement("div");
    track.className = "thumbstick";
    track.setAttribute("aria-label", name);
    track.setAttribute("role", "group");
    const thumb = document.createElement("span");
    thumb.textContent = name;
    track.append(thumb);
    pad.append(track);
    let id: number | undefined;
    function set(x: number, y: number) {
      if (x === positions[2 * side] && y === positions[2 * side + 1]) { return; }
      positions[2 * side] = x;
      positions[2 * side + 1] = y;
      thumb.style.transform = "translate(" + x * 0.75 + "%," + y * 0.75 + "%)";
      send([...positions]);
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== id) { return; }
      const rect = track.getBoundingClientRect();
      const radius = Math.max(1, rect.width * 0.30);
      set(...deflection((event.clientX - rect.x - rect.width / 2) / radius,
        (event.clientY - rect.y - rect.height / 2) / radius));
    }
    function release() { id = undefined; set(0, 0); }
    track.addEventListener("pointerdown", event => {
      if (id !== undefined || event.button !== 0) { return; }
      track.setPointerCapture(event.pointerId);
      id = event.pointerId;
      move(event);
    }, { signal });
    track.addEventListener("pointermove", move, { signal });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      track.addEventListener(type, event => {
        if (event.pointerId === id) { release(); }
      }, { signal });
    }
    return release;
  });
  return () => { for (const release of reset) { release(); } };
}
