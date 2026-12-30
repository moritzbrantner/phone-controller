// Independent time trials side by side. Each panel is a copy of lap.html with its own seat.
import { splitScreen, type View } from "../web/split-screen.js";
import { apiBase } from "./shared.js";

/** Reads what lap.html reports once its first frame can be drawn. */
function readLap(view: Window): View | null {
  const lap: unknown = Reflect.get(view, "lap");
  if (typeof lap !== "object" || lap === null || !("status" in lap)) {
    return null;
  }
  const status = String(lap.status);
  if (!("result" in lap)) {
    return { status };
  }
  return { status, result: lap.result === "lost" ? "lost" : Number(lap.result) };
}

splitScreen({
  title: "One lap",
  apiBase,
  source: new URL("./lap.html", location.href),
  maxPlayers: 4,
  haptics: true,
  tilt: { left: "ArrowLeft", right: "ArrowRight" },
  buttons: [
    { action: "ArrowLeft", label: "← Left", keys: ["KeyA", "ArrowLeft"] },
    { action: "ArrowRight", label: "Right →", keys: ["KeyD", "ArrowRight"] },
    { action: "ArrowDown", label: "Brake", keys: ["KeyS", "ArrowDown"] },
    { action: "ArrowUp", label: "Drive", keys: ["KeyW", "ArrowUp"] },
  ],
  read: readLap,
});
