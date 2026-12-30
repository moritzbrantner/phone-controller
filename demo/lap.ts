// The game inside each panel: drive one lap around an oval. It knows nothing about phones.
import type { View } from "../web/split-screen.js";
import { drawing, find } from "./shared.js";

const colors = ["#6de0d1", "#ffc27c", "#c9abff", "#ff9fab"];
const seat = Number(new URL(location.href).searchParams.get("seat") ?? 0);
const canvas = find("canvas", HTMLCanvasElement);
const g = drawing(canvas);
const center = { x: canvas.width / 2, y: canvas.height / 2 };
const radius = { x: 245, y: 135 };
const road = 58;
const held = new Set<string>();
const car = { x: center.x, y: center.y + radius.y, heading: 0, speed: 0 };
let turned = 0;
let ticks = 0;

// A framed copy waits for the shared start. Opened alone, it starts at once.
Reflect.set(window, "splitWaiting", seat > 0);
const publish = (view: View) => {
  Reflect.set(window, "lap", view);
};
const seconds = () => (ticks / 60).toFixed(1) + " s";

canvas.addEventListener("keydown", (event) => held.add(event.code));
canvas.addEventListener("keyup", (event) => held.delete(event.code));

const bearing = () => Math.atan2((car.y - center.y) / radius.y, (car.x - center.x) / radius.x);

function tick() {
  ticks++;
  const before = bearing();
  const distance = Math.hypot((car.x - center.x) / radius.x, (car.y - center.y) / radius.y);
  const onRoad = Math.abs(distance - 1) < road / 2 / radius.y;
  if (held.has("ArrowUp")) {
    car.speed += 0.09;
  }
  if (held.has("ArrowDown")) {
    car.speed -= 0.14;
  }
  car.speed = Math.max(0, car.speed * (onRoad ? 0.98 : 0.93));
  const steer = Number(held.has("ArrowRight")) - Number(held.has("ArrowLeft"));
  car.heading += steer * 0.045 * Math.min(1, car.speed);
  car.x += Math.cos(car.heading) * car.speed;
  car.y += Math.sin(car.heading) * car.speed;
  // Counter-clockwise laps shrink the bearing. Unwrap the jump at half a turn.
  let step = before - bearing();
  if (Math.abs(step) > Math.PI) {
    step -= Math.sign(step) * 2 * Math.PI;
  }
  turned += step;
  if (turned >= 2 * Math.PI) {
    publish({ status: "Finished in " + seconds(), result: ticks });
  } else {
    publish({ status: seconds() });
  }
}

/** How a good driver would steer now: -1 left, 1 right. The film and the tests follow it. */
Reflect.set(window, "advice", () => {
  const ahead = bearing() - 0.35;
  const x = center.x + Math.cos(ahead) * radius.x - car.x;
  const y = center.y + Math.sin(ahead) * radius.y - car.y;
  const error = Math.atan2(y, x) - car.heading;
  const turn = Math.atan2(Math.sin(error), Math.cos(error));
  return Math.abs(turn) < 0.06 ? 0 : Math.sign(turn);
});

function ring(width: number, style: string) {
  g.strokeStyle = style;
  g.lineWidth = width;
  g.beginPath();
  g.ellipse(center.x, center.y, radius.x, radius.y, 0, 0, 7);
  g.stroke();
}

function draw() {
  g.fillStyle = "#14301f";
  g.fillRect(0, 0, canvas.width, canvas.height);
  ring(road + 8, "#e8e2d0");
  ring(road, "#39414d");
  g.setLineDash([14, 16]);
  ring(2, "#8b95a3");
  g.setLineDash([]);
  g.fillStyle = "#ffffff";
  g.fillRect(center.x - 3, center.y + radius.y - road / 2, 6, road);
  g.save();
  g.translate(car.x, car.y);
  g.rotate(car.heading);
  g.fillStyle = colors[seat - 1] ?? "#ffffff";
  g.beginPath();
  g.roundRect(-15, -8, 30, 16, 5);
  g.fill();
  g.fillStyle = "#101721";
  g.fillRect(2, -6, 6, 12);
  g.restore();
}

let last = performance.now();
let owed = 0;
function frame(now: number) {
  owed = Math.min(owed + now - last, 250);
  last = now;
  for (; owed >= 1000 / 60; owed -= 1000 / 60) {
    if (Reflect.get(window, "splitWaiting") !== true) {
      tick();
    }
  }
  draw();
  requestAnimationFrame(frame);
}
publish({ status: "Ready" });
requestAnimationFrame(frame);
