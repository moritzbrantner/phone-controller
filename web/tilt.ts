export type Steering = readonly [number, number];
export type Tilt = { left: string; right: string };

export function steering(actions: readonly string[], tilt?: Tilt): Steering | undefined {
  if (!tilt) { return; }
  const pair = [actions.indexOf(tilt.left), actions.indexOf(tilt.right)] as const;
  if (!validSteering(pair, actions.length)) { throw new Error("Tilt requires two distinct buttons"); }
  return pair;
}

export function validSteering(pair: unknown, size: number): pair is Steering {
  return Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1]
    && pair.every(index => Number.isInteger(index) && index >= 0 && index < size);
}

// Project gravity onto the screen's horizontal axis. Raw gamma flips near vertical.
export function roll(beta: number | null, gamma: number | null, angle: number) {
  if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) { return; }
  const rad = Math.PI / 180;
  const x = Math.sin(gamma * rad) * Math.cos(beta * rad);
  const y = Math.sin(beta * rad);
  const across = x * Math.cos(angle * rad) + y * Math.sin(angle * rad);
  return Math.asin(Math.max(-1, Math.min(1, across))) / rad;
}

export function direction(degrees: number, previous: number) {
  if (degrees >= 12) { return 1; }
  if (degrees <= -12) { return -1; }
  return previous * degrees > 6 ? previous : 0;
}

type Orientation = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };

export function tiltControls(container: HTMLElement, signal: AbortSignal, change: (dir: number) => void) {
  const toggle = document.createElement("button");
  const center = document.createElement("button");
  const hint = document.createElement("span");
  hint.setAttribute("aria-live", "polite");
  center.textContent = "Recenter";
  center.hidden = true;
  toggle.textContent = "Enable tilt";
  container.append(toggle, center, hint);
  let listening: AbortController | undefined;
  let timeout: ReturnType<typeof setTimeout>;
  let neutral: number | undefined;
  let orientation: number | undefined;
  let current = 0;
  function reset() {
    current = 0;
    neutral = undefined;
    change(0);
  }
  function stop(message = "") {
    listening?.abort();
    listening = undefined;
    clearTimeout(timeout);
    reset();
    toggle.textContent = "Enable tilt";
    toggle.disabled = false;
    center.hidden = true;
    hint.textContent = message;
  }
  function sample(event: DeviceOrientationEvent) {
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const value = roll(event.beta, event.gamma, angle);
    if (value === undefined) { return; }
    if (orientation !== angle) { reset(); }
    orientation = angle;
    neutral ??= value;
    if (hint.textContent !== "Tilt on") { hint.textContent = "Tilt on"; }
    clearTimeout(timeout);
    timeout = setTimeout(() => stop("No motion data. Use buttons."), 2000);
    const next = direction(value - neutral, current);
    if (next !== current) {
      current = next;
      change(next);
    }
  }
  center.addEventListener("click", () => {
    reset();
    hint.textContent = "Hold steady";
  }, { signal });
  toggle.addEventListener("click", async () => {
    if (listening) { stop(); return; }
    const sensor = window.DeviceOrientationEvent as Orientation | undefined;
    if (!window.isSecureContext || !sensor) {
      stop(window.isSecureContext ? "Motion unavailable. Use buttons." : "Tilt needs HTTPS.");
      return;
    }
    const session = new AbortController();
    listening = session;
    toggle.disabled = true;
    try {
      const allowed = !sensor.requestPermission || await sensor.requestPermission() === "granted";
      if (session.signal.aborted) { return; }
      if (!allowed) { stop("Motion denied. Use buttons."); return; }
      toggle.textContent = "Disable tilt";
      toggle.disabled = false;
      center.hidden = false;
      hint.textContent = "Hold steady";
      window.addEventListener("deviceorientation", sample, { signal: session.signal });
      timeout = setTimeout(() => stop("No motion data. Use buttons."), 4000);
    } catch {
      if (!session.signal.aborted) { stop("Motion unavailable. Use buttons."); }
    }
  }, { signal });
  signal.addEventListener("abort", () => { stop(); container.remove(); }, { once: true });
  return stop;
}
