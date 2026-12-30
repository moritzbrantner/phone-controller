import { type Axes, type AxesMessage, centered, type PadMessage } from "./protocol.js";

export type Wire = {
  /** Ordered and retransmitted. */
  reliable: (message: PadMessage) => void;
  /** Lossy and unordered. "busy" means an earlier message is still waiting to leave. */
  realtime: (message: AxesMessage) => "sent" | "busy" | "closed";
};

/** Runs the callback before the next frame, and returns how to call it off. */
export type Schedule = (flush: () => void) => () => void;

/**
 * Decides what a phone sends and when. A press or release leaves at once on the ordered channel.
 * Stick movement is merged into one sample per frame on the lossy channel, so one lost packet never
 * holds up the samples behind it. Centering is reliable: losing it would leave a player walking.
 */
export function controllerSender(
  wire: Wire,
  schedule: Schedule,
  {
    sticks = false,
    realtime = false,
  }: { sticks?: boolean | undefined; realtime?: boolean | undefined },
) {
  let seq = 0;
  let held: readonly number[] = [];
  let axes = centered;
  let live = true;
  let cancel: (() => void) | undefined;

  function drop() {
    cancel?.();
    cancel = undefined;
  }
  function snapshot() {
    drop();
    wire.reliable({ type: "pad/1", seq: ++seq, held, ...(sticks ? { axes } : {}) });
  }
  function motion() {
    cancel = undefined;
    const outcome = realtime ? wire.realtime({ type: "axes/1", seq: ++seq, axes }) : "closed";
    if (outcome === "busy") {
      // Queueing would only add delay. The next frame sends whatever is current by then.
      cancel = schedule(motion);
    } else if (outcome === "closed") {
      snapshot();
    }
  }

  return {
    update: (nextHeld: readonly number[], nextAxes: Axes = centered) => {
      const pressed =
        nextHeld.length !== held.length || nextHeld.some((index) => !held.includes(index));
      held = nextHeld;
      axes = nextAxes;
      if (!live) {
        return;
      }
      if (pressed || !axes.some(Boolean)) {
        snapshot();
      } else {
        cancel ??= schedule(motion);
      }
    },
    /** Renews the display's lease while anything is held. An idle phone stays silent. */
    refresh: () => {
      if (live && (held.length > 0 || axes.some(Boolean))) {
        snapshot();
      }
    },
    /** While the link is down, taps are forgotten instead of queued: they must not replay later. */
    suspend() {
      live = false;
      drop();
    },
    resume() {
      if (!live) {
        live = true;
        snapshot();
      }
    },
  };
}
