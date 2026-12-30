// A shared world on one screen: every phone moves its own ship with two touch sticks.
// Run `bun run dev` and open /demo/arena.html.
import { type Axes, inviteQr, pairController, playController } from "../web/phone-controller.js";
import { apiBase, drawing, invitation } from "./shared.js";

const width = 960;
const height = 540;
const colors = ["#6de0d1", "#ffc27c", "#c9abff", "#ff9fab"];
const buttons = [
  { action: "boost", label: "Boost" },
  { action: "pulse", label: "Pulse" },
];

type Ship = {
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aim: number;
  axes: Axes;
  boost: boolean;
  pulse: number;
  score: number;
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function host() {
  document.body.className = "arena";
  const canvas = element("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Arena");
  const world = element("div");
  world.setAttribute("role", "main");
  world.append(canvas);
  const seats = element("aside");
  seats.append(element("h1", "Orb arena"));
  document.body.append(world, seats);
  const ships = new Map<number, Ship>();

  colors.forEach((color, index) => {
    const player = index + 1;
    const seat = element("section");
    seat.dataset["player"] = String(player);
    seat.setAttribute("aria-label", "Player " + String(player));
    const state = element("output", "Free seat");
    const join = element("button", "Join");
    const score = element("b", "0");
    const area = element("div");
    seat.append(element("strong", "Player " + String(player)), state, score, join, area);
    seats.append(seat);

    function leave(message: string) {
      ships.delete(player);
      area.replaceChildren();
      state.value = message;
      join.hidden = false;
    }
    join.addEventListener("click", () => {
      join.hidden = true;
      state.value = "Opening…";
      const ship: Ship = {
        color,
        x: (width * (index + 1)) / 5,
        y: height / 2,
        vx: 0,
        vy: 0,
        aim: -Math.PI / 2,
        axes: [0, 0, 0, 0],
        boost: false,
        pulse: 0,
        score: 0,
      };
      pairController({
        apiBase,
        player,
        buttons,
        haptics: true,
        sticks: (axes) => {
          ship.axes = axes;
        },
        edge(action, down) {
          if (action === "boost") {
            ship.boost = down;
          } else if (down) {
            ship.pulse = 1;
          }
        },
        invite(url) {
          const link = element("a", "Open controller");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          state.value = "Scan to join";
          area.replaceChildren(inviteQr(url), link);
        },
        connected() {
          ships.set(player, ship);
          area.replaceChildren();
          state.value = "Playing";
        },
        link: (live) => {
          state.value = live ? "Playing" : "Reconnecting…";
        },
        lost: () => leave("Phone left"),
      });
    });
    setInterval(() => {
      score.textContent = String(ships.get(player)?.score ?? 0);
    }, 200);
  });

  // A small generator keeps the orbs in the same places in every run.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const place = () => ({ x: 60 + random() * (width - 120), y: 60 + random() * (height - 120) });
  const orbs = Array.from({ length: 6 }, place);

  function tick() {
    for (const ship of ships.values()) {
      const [moveX, moveY, lookX, lookY] = ship.axes;
      const thrust = (ship.boost ? 0.7 : 0.35) / 100;
      ship.vx = (ship.vx + moveX * thrust) * 0.93;
      ship.vy = (ship.vy + moveY * thrust) * 0.93;
      ship.x = Math.max(20, Math.min(width - 20, ship.x + ship.vx));
      ship.y = Math.max(20, Math.min(height - 20, ship.y + ship.vy));
      if (lookX || lookY) {
        ship.aim = Math.atan2(lookY, lookX);
      } else if (moveX || moveY) {
        ship.aim = Math.atan2(moveY, moveX);
      }
      ship.pulse = Math.max(0, ship.pulse - 0.03);
      for (const orb of orbs) {
        const dx = ship.x - orb.x;
        const dy = ship.y - orb.y;
        const distance = Math.hypot(dx, dy);
        if (ship.pulse > 0 && distance < 150 && distance > 1) {
          orb.x += (dx / distance) * 4;
          orb.y += (dy / distance) * 4;
        }
        if (distance < 26) {
          ship.score++;
          Object.assign(orb, place());
        }
      }
    }
  }

  const context = drawing(canvas);
  function draw(g: CanvasRenderingContext2D) {
    g.fillStyle = "#0b111b";
    g.fillRect(0, 0, width, height);
    g.strokeStyle = "#1b2738";
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x <= width; x += 48) {
      g.moveTo(x, 0);
      g.lineTo(x, height);
    }
    for (let y = 0; y <= height; y += 48) {
      g.moveTo(0, y);
      g.lineTo(width, y);
    }
    g.stroke();
    for (const orb of orbs) {
      g.fillStyle = "#ffe27a";
      g.beginPath();
      g.arc(orb.x, orb.y, 8, 0, 7);
      g.fill();
    }
    for (const ship of ships.values()) {
      if (ship.pulse > 0) {
        g.strokeStyle = ship.color;
        g.globalAlpha = ship.pulse;
        g.lineWidth = 4;
        g.beginPath();
        g.arc(ship.x, ship.y, 150 * (1 - ship.pulse) + 20, 0, 7);
        g.stroke();
        g.globalAlpha = 1;
      }
      g.save();
      g.translate(ship.x, ship.y);
      g.rotate(ship.aim);
      if (ship.boost) {
        g.fillStyle = "#ffffff88";
        g.beginPath();
        g.moveTo(-12, -7);
        g.lineTo(-34, 0);
        g.lineTo(-12, 7);
        g.fill();
      }
      g.fillStyle = ship.color;
      g.beginPath();
      g.moveTo(22, 0);
      g.lineTo(-14, -14);
      g.lineTo(-8, 0);
      g.lineTo(-14, 14);
      g.fill();
      g.restore();
    }
  }
  let last = performance.now();
  let owed = 0;
  function frame(now: number) {
    owed = Math.min(owed + now - last, 250);
    last = now;
    for (; owed >= 1000 / 60; owed -= 1000 / 60) {
      tick();
    }
    draw(context);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

if (invitation === null) {
  host();
} else {
  document.body.className = "controller";
  playController(document.body, apiBase, invitation);
}
