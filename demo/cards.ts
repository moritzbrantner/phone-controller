import { pairChoices, receiveChoices } from "../web/phone-choices.js";
// Private hands: the table shows only what everyone may see. Each phone receives its own cards.
import { inviteQr } from "../web/phone-controller.js";
import { apiBase, invitation } from "./shared.js";

const HAND = 5;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

type Player = {
  number: number;
  hand: number[];
  played?: number | undefined;
  score: number;
  phone?: ReturnType<typeof pairChoices> | undefined;
  card: HTMLElement;
  status: HTMLElement;
  points: HTMLElement;
};

function table() {
  document.body.className = "cards";
  const headline = element("h1", "High card");
  const board = element("main");
  document.body.append(headline, board);

  const values = Array.from({ length: 2 * HAND }, (_, index) => index + 1);
  const deck = [...values];
  for (let index = deck.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [deck[index], deck[other]] = [deck[other] ?? 0, deck[index] ?? 0];
  }
  const players = [1, 2].map((number): Player => {
    const seat = element("section");
    seat.dataset["player"] = String(number);
    seat.setAttribute("aria-label", "Player " + String(number));
    const card = element("div", "", "card empty");
    const status = element("output", "Opening a seat…");
    const points = element("b", "0 tricks");
    seat.append(element("strong", "Player " + String(number)), card, status, points);
    board.append(seat);
    const dealt = deck.slice((number - 1) * HAND, number * HAND);
    const hand = values.filter((value) => dealt.includes(value));
    return { number, hand, score: 0, card, status, points };
  });
  const ready = () => players.every((player) => player.phone);

  function update() {
    for (const player of players) {
      const waiting = player.played !== undefined;
      player.points.textContent = `${player.score} ${player.score === 1 ? "trick" : "tricks"}`;
      if (!player.phone) {
        continue;
      }
      player.status.textContent = waiting ? "Has chosen" : "Choosing…";
      player.card.className = "card " + (waiting ? "back" : "empty");
      player.card.textContent = "";
      const over = player.hand.length === 0;
      player.phone.publish({
        status: over ? "Game over" : `Player ${player.number}`,
        hint: over || waiting || !ready() ? "Watch the table." : "Play one card. Highest wins.",
        items: player.hand.map((value) => ({
          label: String(value),
          enabled: !waiting && ready(),
        })),
      });
    }
  }
  function reveal() {
    const [first, second] = players;
    if (first?.played === undefined || second?.played === undefined) {
      return;
    }
    const winner = first.played > second.played ? first : second;
    winner.score++;
    for (const player of players) {
      player.card.className = player === winner ? "card won" : "card";
      player.card.textContent = String(player.played);
      player.status.textContent = player === winner ? "Takes the trick" : "";
      player.played = undefined;
    }
    headline.textContent = `Player ${winner.number} takes it`;
    setTimeout(() => {
      const leader = first.score > second.score ? first : second;
      headline.textContent =
        first.hand.length === 0 ? `Player ${leader.number} wins the game` : "High card";
      update();
    }, 1800);
  }
  function open(player: Player) {
    const phone = pairChoices({
      apiBase,
      player: player.number,
      invite(url) {
        const link = element("a", "Open hand");
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        player.card.className = "card invite";
        player.card.replaceChildren(inviteQr(url), link);
        player.status.textContent = "Scan to take this seat";
      },
      connected() {
        player.phone = phone;
        update();
      },
      lost() {
        player.phone = undefined;
        open(player);
        update();
      },
      choose(index) {
        [player.played] = player.hand.splice(index, 1);
        update();
        reveal();
      },
    });
  }
  players.forEach(open);
}

function hand(code: string) {
  document.body.className = "controller hand";
  const heading = element("h1");
  const status = element("span", "Connecting…");
  status.setAttribute("role", "status");
  heading.append(status);
  const hint = element("p");
  const cards = element("div", "", "fan");
  const area = element("div", "", "table");
  area.setAttribute("role", "main");
  area.append(hint, cards);
  document.body.append(heading, area);
  receiveChoices(
    code,
    (sheet, choose) => {
      document.body.dataset["player"] = String(sheet.player);
      status.textContent = sheet.status;
      hint.textContent = sheet.hint;
      cards.replaceChildren(
        ...sheet.items.map(({ label, enabled }, index) => {
          const button = element("button", label, "card");
          button.setAttribute("aria-label", "Play " + label);
          button.disabled = !enabled;
          button.addEventListener("click", () => {
            for (const other of cards.querySelectorAll("button")) {
              other.disabled = true;
            }
            choose(index);
          });
          return button;
        }),
      );
    },
    () => {
      status.textContent = "Disconnected. Scan the new code.";
      hint.textContent = "";
      cards.replaceChildren();
    },
    apiBase,
  );
}

if (invitation === null) {
  table();
} else {
  hand(invitation);
}
