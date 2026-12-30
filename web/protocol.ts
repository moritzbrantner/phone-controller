// The wire contract between a phone and the display. Everything here arrives from another device,
// so each reader accepts `unknown` and returns a value only when the whole message is valid.

/** Held buttons and deflected sticks are repeated this often. */
export const HEARTBEAT_MS = 150;
/** A silent phone loses its held inputs after this long, whatever WebRTC reports. */
export const LEASE_MS = 750;
export const MAX_BUTTONS = 16;
export const MAX_PLAYERS = 16;

/** Signed percentages in screen coordinates: left x/y, then right x/y. */
export type Axes = readonly [number, number, number, number];
export const centered: Axes = [0, 0, 0, 0];

/** Button indices steered by tilt: left, then right. */
export type Steering = readonly [number, number];

export type Layout = {
  labels: readonly string[];
  sticks?: boolean | undefined;
  tilt?: Steering | undefined;
  /** Vibrate briefly on each press, where the browser allows it. */
  haptics?: boolean | undefined;
  /** The display accepts axes/1 on the lossy channel. Phones that predate it ignore the flag. */
  realtime?: boolean | undefined;
};

export type LayoutMessage = Layout & { type: "layout/1"; player: number };

/** A complete snapshot on the ordered channel, so even the shortest tap arrives. */
export type PadMessage = {
  type: "pad/1";
  seq: number;
  held: readonly number[];
  axes?: Axes | undefined;
};

/** Stick movement on the lossy channel, where a newer sample replaces a late one. */
export type AxesMessage = { type: "axes/1"; seq: number; axes: Axes };

type Fields = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null;
}

function isIndex(value: unknown, size: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < size;
}

function isFlag(value: unknown) {
  return value === undefined || typeof value === "boolean";
}

function isSequence(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

export function validPlayer(value: unknown): value is number {
  return isSequence(value) && value <= MAX_PLAYERS;
}

export function validAxes(value: unknown): value is Axes {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((axis) => Number.isInteger(axis) && Math.abs(axis) <= 100)
  );
}

export function validSteering(value: unknown, size: number): value is Steering {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value[0] !== value[1] &&
    value.every((index) => isIndex(index, size))
  );
}

export function validLayout(value: unknown): value is Layout {
  if (!isObject(value)) {
    return false;
  }
  const { labels, sticks, haptics, realtime, tilt } = value;
  return (
    Array.isArray(labels) &&
    labels.length >= 1 &&
    labels.length <= MAX_BUTTONS &&
    labels.every((label) => typeof label === "string" && label.length > 0 && label.length <= 40) &&
    [sticks, haptics, realtime].every(isFlag) &&
    (tilt === undefined || validSteering(tilt, labels.length))
  );
}

export function readLayout(value: unknown): LayoutMessage | undefined {
  if (!isObject(value) || value["type"] !== "layout/1") {
    return undefined;
  }
  const { player } = value;
  if (!validPlayer(player) || !validLayout(value)) {
    return undefined;
  }
  const { labels, sticks, haptics, realtime, tilt } = value;
  return { type: "layout/1", player, labels, sticks, haptics, realtime, tilt };
}

/** `size` is the number of buttons in the display's own layout, never a claim by the phone. */
export function readPad(value: unknown, size: number, sticks: boolean): PadMessage | undefined {
  if (!isObject(value) || value["type"] !== "pad/1") {
    return undefined;
  }
  const { seq, held, axes } = value;
  if (
    !isSequence(seq) ||
    !Array.isArray(held) ||
    !held.every((index) => isIndex(index, size)) ||
    new Set(held).size !== held.length
  ) {
    return undefined;
  }
  if (!sticks) {
    return axes === undefined ? { type: "pad/1", seq, held } : undefined;
  }
  return validAxes(axes) ? { type: "pad/1", seq, held, axes } : undefined;
}

export function readAxes(value: unknown): AxesMessage | undefined {
  if (!isObject(value) || value["type"] !== "axes/1") {
    return undefined;
  }
  const { seq, axes } = value;
  return isSequence(seq) && validAxes(axes) ? { type: "axes/1", seq, axes } : undefined;
}
