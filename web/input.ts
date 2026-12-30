import { type Axes, centered, LEASE_MS, readAxes, readPad } from "./protocol.js";

export type Edge = (action: string, down: boolean) => void;

/**
 * Turns one phone's messages into press and release edges. The display chooses the button mapping
 * and whether to accept sticks, and the connection owns the seat, so a phone can only ever move
 * its own player.
 *
 * Buttons travel on an ordered channel and sticks also on a lossy one. Both draw from one sequence
 * and are judged separately: a late button snapshot still delivers its tap, but never moves a stick
 * back to where it was.
 */
export function controllerInput(
  actions: readonly string[],
  edge: Edge,
  sticks?: (axes: Axes) => void,
) {
  const held = new Set<string>();
  let padSeq = 0;
  let axesSeq = 0;
  let last = 0;
  let moving = false;
  let turn = 0;

  // A callback may close the pairing or throw. The newest update always wins, and `held` changes
  // before each callback, so every reported press gets exactly one release.
  function update(next: ReadonlySet<string>, axes?: Axes) {
    const mine = ++turn;
    if (sticks && axes && (moving || axes.some(Boolean))) {
      moving = axes.some(Boolean);
      sticks(axes);
    }
    const changes = [
      ...[...held].filter((action) => !next.has(action)).map((action) => [action, false] as const),
      ...[...next].filter((action) => !held.has(action)).map((action) => [action, true] as const),
    ];
    for (const [action, down] of changes) {
      if (mine !== turn) {
        return;
      }
      if (down) {
        held.add(action);
      } else {
        held.delete(action);
      }
      edge(action, down);
    }
  }

  function release() {
    update(new Set(), centered);
  }

  return {
    /** Returns whether the message was valid and newer than what it would replace. */
    accept(message: unknown, now: number) {
      const pad = readPad(message, actions.length, sticks !== undefined);
      if (pad) {
        if (pad.seq <= padSeq) {
          return false;
        }
        padSeq = pad.seq;
        last = now;
        const fresh = pad.seq > axesSeq;
        axesSeq = Math.max(axesSeq, pad.seq);
        const next = pad.held.flatMap((index) => actions.slice(index, index + 1));
        update(new Set(next), fresh ? pad.axes : undefined);
        return true;
      }
      const motion = sticks && readAxes(message);
      if (!motion || motion.seq <= axesSeq) {
        return false;
      }
      axesSeq = motion.seq;
      last = now;
      update(new Set(held), motion.axes);
      return true;
    },
    expire(now: number) {
      if (now - last >= LEASE_MS) {
        release();
      }
    },
    release,
  };
}
