import { type Steering, validSteering } from "./protocol.js";

/** The actions that tilting left and right should press. */
export type Tilt = { left: string; right: string };

const DEAD_ZONE = 0.12;
const ENGAGE_DEGREES = 12;
const RELEASE_DEGREES = 6;
const RADIANS = Math.PI / 180;

/** Maps a touch offset, in stick radii, to signed percentages. The dead zone is a circle. */
export function deflection(x: number, y: number): [number, number] {
  const distance = Math.hypot(x, y);
  if (distance <= DEAD_ZONE) {
    return [0, 0];
  }
  const scale = (100 * Math.min(1, (distance - DEAD_ZONE) / (1 - DEAD_ZONE))) / distance;
  // Adding zero turns -0 into 0, so equal positions compare and serialize equally.
  return [Math.round(scale * x) + 0, Math.round(scale * y) + 0];
}

export function steering(actions: readonly string[], tilt?: Tilt): Steering | undefined {
  if (!tilt) {
    return undefined;
  }
  const pair = [actions.indexOf(tilt.left), actions.indexOf(tilt.right)] as const;
  if (!validSteering(pair, actions.length)) {
    throw new Error("Tilt requires two distinct buttons");
  }
  return pair;
}

/** Sensors report null while they start, and some report NaN. */
function isReading(value: number | null): value is number {
  return Number.isFinite(value);
}

/** Projects gravity onto the screen's horizontal axis. Raw gamma flips near vertical. */
export function roll(beta: number | null, gamma: number | null, angle: number) {
  if (!isReading(beta) || !isReading(gamma)) {
    return undefined;
  }
  const x = Math.sin(gamma * RADIANS) * Math.cos(beta * RADIANS);
  const y = Math.sin(beta * RADIANS);
  const across = x * Math.cos(angle * RADIANS) + y * Math.sin(angle * RADIANS);
  return Math.asin(Math.max(-1, Math.min(1, across))) / RADIANS;
}

/** Steering needs a clear tilt to engage and a smaller one to let go, so it never flickers. */
export function direction(degrees: number, previous: number) {
  if (degrees >= ENGAGE_DEGREES) {
    return 1;
  }
  if (degrees <= -ENGAGE_DEGREES) {
    return -1;
  }
  return previous * degrees > RELEASE_DEGREES ? previous : 0;
}
