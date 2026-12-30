import { JOIN_TIMEOUT_MS, joinPhone, phoneConnection } from "./connection.js";
import { controllerInput, type Edge } from "./input.js";
import { steering, type Tilt } from "./motion.js";
import { mountPad } from "./pad.js";
import { type Axes, HEARTBEAT_MS, readLayout } from "./protocol.js";
import { encodeQr } from "./qr-code.js";
import { controllerSender } from "./sender.js";
import { keepAwake } from "./wake-lock.js";

export { joinPhone, phoneConnection } from "./connection.js";
export { controllerInput } from "./input.js";
export type { Axes } from "./protocol.js";

export type Button = { action: string; label: string };

/** More than this waiting to leave means the link is stuck, not slow. */
const MAX_BUFFERED_BYTES = 4096;

export function controllerEndpoint() {
  if (location.protocol === "https:") {
    return "https://moenarch.com";
  }
  const local = new URL(location.origin);
  local.port = "8787";
  return local.origin;
}

export function controllerInvite(page: string, code: string, player: number) {
  const invite = new URL(page);
  invite.hash = "";
  invite.search = new URLSearchParams({ pad: code, player: String(player) }).toString();
  return invite;
}

export function inviteQr(invite: URL) {
  const qr = encodeQr(invite.href);
  const canvas = document.createElement("canvas");
  const scale = 6;
  // The standard asks for a quiet zone of four modules on every side.
  const quiet = 4;
  canvas.width = (qr.size + 2 * quiet) * scale;
  canvas.height = canvas.width;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Cannot draw the pairing code");
  }
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "black";
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.isDark(y, x)) {
        context.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
      }
    }
  }
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Scan to connect your phone");
  return canvas;
}

/** Opens one seat for one phone. Returns how to close it. */
export function pairController(options: {
  apiBase: string;
  player: number;
  buttons: readonly Button[];
  tilt?: Tilt | undefined;
  /** Vibrate briefly on each press, where the phone's browser allows it. */
  haptics?: boolean | undefined;
  edge: Edge;
  sticks?: ((axes: Axes) => void) | undefined;
  invite: (url: URL) => void;
  connected: () => void;
  /** The link dropped or came back. Inputs are released first, and `lost` follows if it stays down. */
  link?: ((live: boolean) => void) | undefined;
  lost: () => void;
}) {
  const actions = options.buttons.map((button) => button.action);
  const layout = readLayout({
    type: "layout/1",
    player: options.player,
    labels: options.buttons.map((button) => button.label),
    tilt: steering(actions, options.tilt),
    sticks: options.sticks !== undefined,
    haptics: options.haptics === true,
    realtime: true,
  });
  if (!layout || new Set(actions).size !== actions.length) {
    throw new Error("Invalid controller layout");
  }
  const input = controllerInput(actions, options.edge, options.sticks);
  const { peer, close, fail, signal, on } = phoneConnection(
    options.apiBase,
    options.lost,
    (live) => {
      if (!live) {
        input.release();
      }
      options.link?.(live);
    },
  );
  const timer = setInterval(() => input.expire(performance.now()), HEARTBEAT_MS);
  signal.addEventListener("abort", () => {
    clearInterval(timer);
    input.release();
  });
  let ready = false;
  const accept = (message: unknown) => {
    input.accept(message, performance.now());
  };
  on("reliable", (message) => {
    if (ready) {
      accept(message);
      return;
    }
    if (message !== "controller/1") {
      fail();
      return;
    }
    peer.sendReliable(layout);
    ready = true;
    on("realtime", accept);
    options.connected();
  });
  peer
    .host()
    .then(() => {
      if (!signal.aborted && !ready) {
        options.invite(controllerInvite(location.href, String(peer.displayCode), options.player));
      }
    })
    .catch(fail);
  return close;
}

/** Shows the controller in `root` and plays until the connection ends. Returns how to end it. */
export function playController(root: HTMLElement, apiBase: string, code: string) {
  // A status role on the heading itself would hide the heading from assistive technology.
  const heading = document.createElement("h1");
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  heading.append(status);
  status.textContent = "Connecting…";
  const pad = document.createElement("div");
  pad.className = "pad";
  pad.setAttribute("role", "main");
  root.replaceChildren(heading, pad);
  let link = (_live: boolean) => {};
  const { peer, signal, close, fail, on, opened } = phoneConnection(
    apiBase,
    () => {},
    (live) => link(live),
  );
  const timeout = setTimeout(fail, JOIN_TIMEOUT_MS);
  // Also reached by pagehide, so a page restored from the back/forward cache is not a dead pad.
  signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    pad.replaceChildren();
    status.textContent = "Disconnected. Pair again on the game screen.";
  });
  opened(() => peer.sendReliable("controller/1"));
  let ready = false;
  on("reliable", (message) => {
    if (ready) {
      return;
    }
    const layout = readLayout(message);
    if (!layout) {
      fail();
      return;
    }
    ready = true;
    clearTimeout(timeout);
    const player = "Player " + String(layout.player);
    status.textContent = player;
    root.dataset["player"] = String(layout.player);
    const sender = controllerSender(
      {
        reliable(snapshot) {
          const channel = peer.reliable;
          if (channel?.readyState !== "open" || channel.bufferedAmount > MAX_BUFFERED_BYTES) {
            fail();
            return;
          }
          peer.sendReliable(snapshot);
        },
        realtime(sample) {
          const channel = peer.realtime;
          if (channel?.readyState !== "open") {
            return "closed";
          }
          if (channel.bufferedAmount > 0) {
            return "busy";
          }
          peer.sendRealtime(sample);
          return "sent";
        },
      },
      (flush) => {
        const frame = requestAnimationFrame(flush);
        return () => cancelAnimationFrame(frame);
      },
      layout,
    );
    const timer = setInterval(sender.refresh, HEARTBEAT_MS);
    signal.addEventListener("abort", () => {
      sender.suspend();
      clearInterval(timer);
    });
    mountPad(pad, layout, signal, sender.update);
    link = (live) => {
      status.textContent = live ? player : "Reconnecting…";
      if (live) {
        sender.resume();
      } else {
        sender.suspend();
      }
    };
    keepAwake(signal);
  });
  joinPhone(peer, code, fail);
  return close;
}
