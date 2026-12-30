// Plays the arena with a real Android phone on USB debugging: `node scripts/phone.mts [seconds]`.
// The invitation reaches the phone through `adb reverse`, which also makes it a secure context, and
// the controller then talks to this computer directly over the local network. The script opens and
// closes its own Chrome tab and touches no other. Evidence goes to reports/phone.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "@playwright/test";
import { WebSocket } from "ws";

import { startServer } from "./dev-server.mts";

const out = "reports/phone";
const CHROME = "com.android.chrome";
const seconds = Number(process.argv[2] ?? 12);
const adb = (...args: string[]) => execFileSync("adb", args, { encoding: "utf8" }).trim();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Reply = { id?: number; result?: unknown; error?: { message: string } };

/**
 * Forwards a local port to Chrome's DevTools. Every Chromium browser wants the same socket name and
 * the later one gets its process id appended, so ask each socket which app it belongs to.
 */
async function forwardChrome() {
  const sockets = adb("shell", "cat", "/proc/net/unix").matchAll(/@(chrome_devtools_remote\S*)/g);
  for (const name of new Set([...sockets].map((match) => match[1]))) {
    const forwarded = adb("forward", "tcp:0", `localabstract:${name}`);
    const version = await fetch(`http://localhost:${forwarded}/json/version`)
      .then((response) => response.json() as Promise<Record<string, string>>)
      .catch(() => undefined);
    if (version?.["Android-Package"] === CHROME) {
      return forwarded;
    }
    adb("forward", "--remove", `tcp:${forwarded}`);
  }
  return undefined;
}

/** A minimal DevTools client for exactly one tab. */
async function openTab(url: string) {
  // Android opens a scanned link the same way. Chrome lists every tab, so match only this address.
  const quoted = `'${url}'`;
  adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", quoted, CHROME);
  type Tab = { id: string; url: string; webSocketDebuggerUrl: string };
  let forwarded: string | undefined;
  let tab: Tab | undefined;
  for (let attempt = 0; attempt < 40 && !tab; attempt++) {
    await pause(250);
    forwarded ??= await forwardChrome();
    if (forwarded) {
      const tabs = (await (await fetch(`http://localhost:${forwarded}/json/list`)).json()) as Tab[];
      tab = tabs.find((candidate) => candidate.url === url);
    }
  }
  if (!tab) {
    if (forwarded) {
      adb("forward", "--remove", `tcp:${forwarded}`);
    }
    throw new Error(
      forwarded
        ? "The phone did not open the invitation"
        : "Chrome on the phone offers no DevTools socket",
    );
  }
  const { id, webSocketDebuggerUrl } = tab;
  const socket = new WebSocket(webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const pending = new Map<number, (reply: Reply) => void>();
  socket.on("message", (data: Buffer) => {
    const reply = JSON.parse(data.toString("utf8")) as Reply;
    pending.get(reply.id ?? -1)?.(reply);
  });
  let last = 0;
  const send = (method: string, params: object = {}) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++last;
      pending.set(id, ({ result, error }) => {
        pending.delete(id);
        if (error) {
          reject(new Error(`${method}: ${error.message}`));
        } else {
          resolve(result);
        }
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return {
    send,
    async evaluate<T>(expression: string): Promise<T> {
      const reply = (await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      })) as { result: { value: T }; exceptionDetails?: { text: string } };
      if (reply.exceptionDetails) {
        throw new Error(reply.exceptionDetails.text);
      }
      return reply.result.value;
    },
    async close() {
      socket.close();
      await fetch(`http://localhost:${forwarded}/json/close/${id}`);
      adb("forward", "--remove", `tcp:${forwarded}`);
    },
  };
}

if (adb("shell", "dumpsys", "trust").includes("deviceLocked=1")) {
  throw new Error("The phone is locked. Unlock it and run this again.");
}
await mkdir(out, { recursive: true });
const server = await startServer();
const port = new URL(server.origin).port;
adb("reverse", `tcp:${port}`, `tcp:${port}`);
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: out, size: { width: 1280, height: 720 } },
});
const display = await context.newPage();
let tab: Awaited<ReturnType<typeof openTab>> | undefined;
try {
  await display.goto(server.origin + "/demo/arena.html");
  const seat = display.getByRole("region", { name: "Player 1" });
  await seat.getByRole("button", { name: "Join" }).click();
  const invite = await seat.getByRole("link").getAttribute("href");
  tab = await openTab(invite ?? "");
  await seat.getByText("Playing").waitFor();
  const device = await tab.evaluate<object>(`({
    browser: navigator.userAgent, secure: isSecureContext,
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    status: document.querySelector("[role=status]").textContent,
    wakeLock: "wakeLock" in navigator, vibrate: "vibrate" in navigator,
    connection: performance.now(),
  })`);
  console.log(JSON.stringify(device, null, 2));
  await writeFile(join(out, "device.json"), JSON.stringify(device, null, 2));

  const recorder = spawn("adb", [
    "shell",
    "screenrecord",
    "--time-limit",
    String(seconds),
    "/sdcard/controller.mp4",
  ]);
  const recorded = new Promise((resolve) => recorder.once("exit", resolve));
  const boxes = await tab.evaluate<Record<string, [number, number, number]>>(`
    Object.fromEntries([...document.querySelector(".pad").children].map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [node.textContent, [x + width / 2, y + height / 2, width]];
    }))`);
  // DevTools delivers about 20 touches a second to a phone, so the film looks choppier than a hand.
  const touch = (type: string, touchPoints: object[]) =>
    tab?.send("Input.dispatchTouchEvent", { type, touchPoints });
  const [moveX, moveY, size] = boxes["Move"] ?? [0, 0, 0];
  const [boostX, boostY] = boxes["Boost"] ?? [0, 0];
  const start = performance.now();
  await touch("touchStart", [{ x: moveX, y: moveY, id: 0 }]);
  while (performance.now() - start < (seconds - 1.5) * 1000) {
    const angle = (performance.now() - start) / 500;
    const stick = {
      x: moveX + Math.cos(angle) * size * 0.3,
      y: moveY + Math.sin(angle * 1.3) * size * 0.3,
      id: 0,
    };
    const boosting = Math.floor(angle / 3) % 2 === 1;
    await touch("touchMove", boosting ? [stick, { x: boostX, y: boostY, id: 1 }] : [stick]);
    await pause(16);
  }
  await touch("touchEnd", []);
  await display.screenshot({ path: join(out, "display.png") });
  await writeFile(
    join(out, "phone.png"),
    execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 }),
  );
  await recorded;
  adb("pull", "/sdcard/controller.mp4", join(out, "phone.mp4"));
  adb("shell", "rm", "/sdcard/controller.mp4");
} finally {
  await tab?.close();
  await display.close();
  await display.video()?.saveAs(join(out, "display.webm"));
  await display.video()?.delete();
  await browser.close();
  adb("reverse", "--remove", `tcp:${port}`);
  await server.close();
}
