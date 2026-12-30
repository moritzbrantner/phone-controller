import { PeerSession } from "./session.js";

/** Wi-Fi roaming and radio sleep often heal within seconds. Longer than this, the seat is lost. */
export const RECOVERY_MS = 8000;

/** An unanswered phone gives up after this long. */
export const JOIN_TIMEOUT_MS = 25_000;

/** Reads one field of an event payload without trusting its shape. */
function field(detail: unknown, name: string): unknown {
  return typeof detail === "object" && detail !== null ? Reflect.get(detail, name) : undefined;
}

/**
 * One short-lived pairing room per controller. Closing a room must not close a different seat.
 * `link` reports interruptions that may still heal. `lost` fires at most once and is final.
 */
export function phoneConnection(
  apiBase: string,
  lost: () => void,
  link: (live: boolean) => void = () => {},
) {
  const peer = new PeerSession({ apiBase });
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let recovery: ReturnType<typeof setTimeout> | undefined;

  const close = () => {
    if (signal.aborted) {
      return;
    }
    clearTimeout(recovery);
    lifetime.abort();
    peer.close();
  };
  const fail = () => {
    if (signal.aborted) {
      return;
    }
    close();
    lost();
  };
  const on = (type: string, listener: (detail: unknown) => void) => {
    peer.addEventListener(
      type,
      (event) => listener(event instanceof CustomEvent ? event.detail : undefined),
      { signal },
    );
  };
  on("statechange", (detail) => {
    const state = field(detail, "state");
    if (state === "failed" || state === "closed") {
      fail();
    } else if (state === "disconnected" && recovery === undefined) {
      recovery = setTimeout(fail, RECOVERY_MS);
      link(false);
    } else if (state === "connected" && recovery !== undefined) {
      clearTimeout(recovery);
      recovery = undefined;
      link(true);
    }
  });
  for (const event of ["channel-close", "error", "signaling-closed"]) {
    on(event, fail);
  }
  window.addEventListener("pagehide", close, { signal });
  return {
    peer,
    close,
    fail,
    signal,
    /** Listens until the connection ends. Payloads come from the other device: check them. */
    on,
    /** Runs when the ordered channel can carry the greeting. */
    opened: (listener: () => void) => {
      on("channel-open", (detail) => {
        if (field(detail, "kind") === "reliable") {
          listener();
        }
      });
    },
  };
}

export function joinPhone(peer: PeerSession, code: string, fail: () => void) {
  if (!/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/.test(code)) {
    fail();
    return;
  }
  peer.join(code).catch(fail);
}
