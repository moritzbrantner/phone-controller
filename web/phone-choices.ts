import { type Choices, privateChoices, type Sheet, validSheet } from "./choice-seat.js";
import { JOIN_TIMEOUT_MS, joinPhone, phoneConnection } from "./connection.js";
import { controllerEndpoint, controllerInvite } from "./phone-controller.js";
import { keepAwake } from "./wake-lock.js";

export { type Choices, privateChoices, type Sheet } from "./choice-seat.js";

/** Opens one seat for one phone, which receives only the sheets published to it. */
export function pairChoices(options: {
  apiBase?: string | undefined;
  player: number;
  invite: (url: URL) => void;
  connected: () => void;
  lost: () => void;
  choose: (index: number) => void;
}) {
  const { peer, close, fail, signal, on } = phoneConnection(
    options.apiBase ?? controllerEndpoint(),
    options.lost,
  );
  const choices = privateChoices(options.player, options.choose);
  let ready = false;
  function publish(view: Choices) {
    if (!ready || signal.aborted) {
      return;
    }
    const sheet = choices.publish(view);
    try {
      peer.sendReliable(sheet);
    } catch {
      fail();
    }
  }
  on("reliable", (message) => {
    if (ready) {
      choices.accept(message);
    } else if (message === "choices/1") {
      ready = true;
      options.connected();
    } else {
      fail();
    }
  });
  peer
    .host()
    .then(() => {
      if (!signal.aborted && !ready) {
        options.invite(controllerInvite(location.href, String(peer.displayCode), options.player));
      }
    })
    .catch(fail);
  return { close, publish };
}

/** Receives one player's private choices. `clear` must remove them from the page. */
export function receiveChoices(
  code: string,
  render: (sheet: Sheet, choose: (index: number) => void) => void,
  clear: () => void,
  apiBase = controllerEndpoint(),
) {
  const { peer, close, signal, fail, on, opened } = phoneConnection(apiBase, () => {});
  const timeout = setTimeout(fail, JOIN_TIMEOUT_MS);
  // Leaving the page must clear it too: the back/forward cache would show the hand again.
  signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    clear();
  });
  opened(() => {
    peer.sendReliable("choices/1");
    keepAwake(signal);
  });
  on("reliable", (sheet) => {
    if (!validSheet(sheet)) {
      fail();
      return;
    }
    clearTimeout(timeout);
    render(sheet, (index) => {
      try {
        peer.sendReliable({ type: "choose/1", revision: sheet.revision, index });
      } catch {
        fail();
      }
    });
  });
  joinPhone(peer, code, fail);
  return close;
}
