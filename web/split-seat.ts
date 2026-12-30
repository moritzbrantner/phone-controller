import type { Tilt } from "./motion.js";
import { type Button, inviteQr, pairController } from "./phone-controller.js";
import type { Result } from "./results.js";

export type View = { status: string; result?: Result };
export type Game = {
  title: string;
  /** Same-origin game page and fixed scenario, chosen by the game, shared by all seats. */
  source: URL;
  buttons: readonly (Button & { keys: [string, string] })[];
  /** Null while the game is still loading. */
  read: (view: Window) => View | null;
  apiBase?: string;
  tilt?: Tilt;
  haptics?: boolean;
  /** Games opt in after checking their renderer with more simultaneous clients. */
  maxPlayers?: 2 | 3 | 4;
};

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

/**
 * The dialog owns just the current pending invitation. Removing a panel must not leave a listener
 * or a live phone attached to a reused number.
 */
export function pairingDialog(dialog: HTMLDialogElement) {
  const close = element("button", "Close");
  close.addEventListener("click", () => dialog.close());
  let cancel: (() => void) | undefined;
  dialog.addEventListener("close", () => {
    const pending = cancel;
    cancel = undefined;
    pending?.();
  });
  return {
    show(...content: Node[]) {
      dialog.replaceChildren(...content, close);
      if (!dialog.open) {
        dialog.showModal();
      }
    },
    /** Shows one player's invitation. Closing the dialog before a phone joins calls `abandon`. */
    invitation(player: string, abandon: () => void) {
      const heading = element("h2", player);
      const note = element("p", "Creating a pairing code…");
      cancel = abandon;
      this.show(heading, note);
      return {
        code: (url: URL) => {
          const link = element("a", "Open controller");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          note.textContent = "Scan with your phone";
          this.show(heading, note, inviteQr(url), link);
        },
        accepted() {
          cancel = undefined;
          dialog.close();
        },
        failed: () => {
          if (cancel === abandon) {
            cancel = undefined;
            note.textContent = "Could not connect. Close this window and pair again.";
            this.show(heading, note);
          }
        },
      };
    },
  };
}

export type Round = {
  apiBase: string;
  panels: HTMLElement;
  pairing: ReturnType<typeof pairingDialog>;
  running: () => boolean;
  /** Pauses every seat if the round is running. */
  pause: () => void;
};

/** One player's panel: an independent copy of the game, driven by its keys or its phone. */
export function splitSeat(game: Game, index: number, round: Round) {
  const number = index + 1;
  const player = "Player " + String(number);
  const needsPhone = index >= 2;
  const panel = element("section");
  panel.dataset["player"] = String(number);
  panel.setAttribute("aria-label", player);
  const bar = element("div");
  const status = element("output", "Loading…");
  const pair = element("button");
  const frame = element("iframe");
  frame.title = player;
  frame.tabIndex = -1;
  frame.inert = true;
  frame.allow = "gamepad 'none'";
  bar.append(element("strong", player), status, pair);
  panel.append(bar, frame);
  round.panels.append(panel);

  let result: Result | undefined;
  let phone: "none" | "live" | "interrupted" = "none";
  let disconnect: (() => void) | undefined;
  let loaded = false;
  let prepared: View | null = null;
  // What the player holds, and what the game has been told. They differ while the round is paused.
  const wanted = new Set<string>();
  const held = new Set<string>();

  function offer(action: "Pair phone" | "Disconnect") {
    pair.textContent = action;
    pair.setAttribute("aria-label", player + " · " + action);
  }
  offer("Pair phone");

  function tell(action: string, down: boolean) {
    frame.contentDocument?.querySelector("canvas")?.dispatchEvent(
      new KeyboardEvent(down ? "keydown" : "keyup", {
        code: action,
        key: action,
        bubbles: true,
        cancelable: true,
      }),
    );
  }
  function sync() {
    const playing = round.running() && result === undefined;
    for (const action of held) {
      if (!playing || !wanted.has(action)) {
        held.delete(action);
        tell(action, false);
      }
    }
    for (const action of wanted) {
      if (playing && !held.has(action)) {
        held.add(action);
        tell(action, true);
      }
    }
  }
  function edge(action: string, down: boolean) {
    if (down) {
      wanted.add(action);
    } else {
      wanted.delete(action);
    }
    sync();
  }
  function release() {
    wanted.clear();
    sync();
  }
  /** Follows the round. A button held through the start or a pause counts once play goes on. */
  function pause(paused: boolean) {
    if (frame.contentWindow) {
      Reflect.set(frame.contentWindow, "splitWaiting", paused);
    }
    sync();
  }
  function reset() {
    sync();
    result = undefined;
    loaded = false;
    prepared = null;
    status.textContent = "Loading…";
    const url = new URL(game.source);
    url.searchParams.set("seat", String(number));
    frame.src = url.href;
  }
  frame.addEventListener("load", () => {
    loaded = true;
  });
  reset();

  function unpair() {
    if (result === undefined) {
      round.pause();
    }
    disconnect?.();
    disconnect = undefined;
    phone = "none";
    release();
    offer("Pair phone");
  }
  pair.addEventListener("click", () => {
    if (phone !== "none") {
      unpair();
      return;
    }
    round.pause();
    const invitation = round.pairing.invitation(player, unpair);
    disconnect = pairController({
      apiBase: round.apiBase,
      player: number,
      buttons: game.buttons,
      tilt: game.tilt,
      haptics: game.haptics,
      edge,
      invite: invitation.code,
      connected() {
        release();
        phone = "live";
        offer("Disconnect");
        invitation.accepted();
      },
      link(live) {
        phone = live ? "live" : "interrupted";
        if (!live && result === undefined) {
          round.pause();
        }
      },
      lost() {
        unpair();
        invitation.failed();
      },
    });
  });

  function describe(view: View) {
    if (view.result !== undefined) {
      return view.status;
    }
    if (phone === "interrupted") {
      return "Reconnecting…";
    }
    return needsPhone && phone === "none" ? "Phone required" : view.status;
  }

  return {
    reset,
    pause,
    remove() {
      unpair();
      panel.remove();
    },
    /** The window lost focus. Keys may be released unseen, but a phone still reports its own. */
    blur() {
      if (phone === "none") {
        release();
      }
    },
    result: () => result,
    hasControls: () =>
      result !== undefined || phone === "live" || (phone === "none" && !needsPhone),
    key(code: string, down: boolean) {
      const button = game.buttons.find((item) => item.keys[index] === code);
      if (!button || phone !== "none") {
        return false;
      }
      edge(button.action, down);
      return true;
    },
    /** Refreshes the panel. Returns whether this seat is ready to play or has finished. */
    check() {
      if (result !== undefined) {
        return true;
      }
      if (!loaded || !frame.contentWindow) {
        return false;
      }
      if (frame.contentDocument?.body?.hasAttribute("data-failed")) {
        status.textContent = "Load failed";
        return false;
      }
      const view = !round.running() && prepared ? prepared : game.read(frame.contentWindow);
      if (!view) {
        return false;
      }
      prepared = view;
      const text = describe(view);
      if (text !== status.textContent) {
        status.textContent = text;
      }
      if (view.result !== undefined) {
        result = view.result;
        pause(true);
      }
      return true;
    },
  };
}
