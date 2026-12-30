import { controllerEndpoint, playController } from "./phone-controller.js";
import { type Result, verdict } from "./results.js";
import { element, type Game, pairingDialog, splitSeat } from "./split-seat.js";

export { type Result, verdict } from "./results.js";
export type { Game, View } from "./split-seat.js";

const POLL_MS = 200;

/** Runs independent copies of a game side by side, or the controller if the page was invited. */
export function splitScreen(game: Game) {
  const apiBase = game.apiBase ?? controllerEndpoint();
  const code = new URL(location.href).searchParams.get("pad");
  document.title = game.title;
  if (code !== null) {
    document.body.className = "controller";
    playController(document.body, apiBase, code);
    return;
  }
  if (game.source.origin !== location.origin) {
    throw new Error("The game must share the host origin.");
  }
  const maximum = game.maxPlayers ?? 2;
  const solo = element("a", "Solo");
  solo.href = game.source.href;
  const title = element("h1", game.title);
  const count = element("select");
  for (let size = 2; size <= maximum; size++) {
    count.add(new Option(String(size), String(size)));
  }
  const start = element("button", "Start together");
  start.disabled = true;
  const again = element("button", "Restart both");
  const help = element("button", "Keys");
  const header = element("header");
  header.append(solo, title);
  if (maximum > 2) {
    const label = element("label", "Players ");
    label.append(count);
    header.append(label);
  }
  header.append(start, again, help);
  const panels = element("main");
  const dialog = element("dialog");
  document.body.replaceChildren(header, panels, dialog);

  let running = false;
  const pairing = pairingDialog(dialog);
  const seat = (index: number) =>
    splitSeat(game, index, { apiBase, panels, pairing, running: () => running, pause });
  const seats = [seat(0), seat(1)];
  const controlled = () => seats.every((player) => player.hasControls());

  function toggle() {
    if (!running && (start.disabled || !controlled())) {
      return;
    }
    count.disabled = true;
    running = !running;
    for (const player of seats) {
      player.pause(!running || player.result() !== undefined);
    }
    const pauseLabel = seats.length === 2 ? "Pause both" : "Pause all";
    start.textContent = running ? pauseLabel : "Resume";
    start.blur();
  }
  function pause() {
    if (running) {
      toggle();
    }
  }
  count.addEventListener("change", () => {
    const size = Number(count.value);
    start.disabled = true;
    for (const removed of seats.splice(size)) {
      removed.remove();
    }
    while (seats.length < size) {
      seats.push(seat(seats.length));
    }
    panels.dataset["players"] = String(size);
    again.textContent = size === 2 ? "Restart both" : "Restart all";
  });
  start.addEventListener("click", toggle);
  again.addEventListener("click", () => {
    running = false;
    count.disabled = false;
    title.textContent = game.title;
    start.disabled = true;
    start.textContent = "Start together";
    for (const player of seats) {
      player.reset();
    }
    again.blur();
  });
  help.addEventListener("click", () => {
    pause();
    const table = element("table");
    const heading = table.insertRow();
    for (const label of ["Control", "Player 1", "Player 2"]) {
      heading.append(element("th", label));
    }
    for (const button of game.buttons) {
      const row = table.insertRow();
      row.insertCell().textContent = button.label;
      for (const key of button.keys) {
        row.insertCell().textContent = key.replace(/^Key/, "");
      }
    }
    if (seats.length === 2) {
      pairing.show(table);
    } else {
      const note =
        seats.length === 3 ? "Player 3 needs a phone." : "Players 3 and 4 each need a phone.";
      pairing.show(table, element("p", note));
    }
  });
  function key(event: KeyboardEvent) {
    const down = event.type === "keydown";
    // A release always counts, wherever it happens. Otherwise the key would still drive later.
    if (down) {
      const elsewhere = dialog.open || event.target === count;
      if (elsewhere || event.altKey || event.metaKey || event.ctrlKey) {
        return;
      }
      const activates = event.code === "Space" || event.code === "Enter";
      const control =
        event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement;
      if (activates && control) {
        return;
      }
    }
    if (seats.some((player) => player.key(event.code, down))) {
      event.preventDefault();
    }
  }
  window.addEventListener("keydown", key);
  window.addEventListener("keyup", key);
  window.addEventListener("blur", () => {
    for (const player of seats) {
      player.blur();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      pause();
    }
  });

  function finish(results: Result[]) {
    pause();
    title.textContent = verdict(...results);
    start.textContent = "Round over";
    start.disabled = true;
  }
  const timer = setInterval(() => {
    const ready = seats.map((player) => player.check());
    const results = seats.flatMap((player) => player.result() ?? []);
    if (results.length === seats.length) {
      finish(results);
      return;
    }
    const disabled = !running && (!ready.every(Boolean) || !controlled());
    if (start.disabled !== disabled) {
      start.disabled = disabled;
    }
  }, POLL_MS);
  window.addEventListener("pagehide", () => clearInterval(timer), { once: true });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      location.reload();
    }
  });
}
