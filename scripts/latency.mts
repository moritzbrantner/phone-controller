// Measures how old the stick position is that a game sees, with and without the lossy channel:
//   node scripts/latency.mts [seconds] [rounds]
// Two pages play over a real WebRTC connection through scripts/lossy-relay.mts. Both channels take
// turns in every round, and the table shows the median round. The numbers depend on this computer,
// so this is a report and not a gate.
import { Worker } from "node:worker_threads";

import { chromium, type Page } from "@playwright/test";

import { startServer } from "./dev-server.mts";
import type { Response } from "./lossy-relay.mts";

const seconds = Number(process.argv[2] ?? 8);
const rounds = Number(process.argv[3] ?? 5);
const DELAY_MS = 10;
const server = await startServer();
// The relay needs real addresses instead of the mDNS names that hide them from a page.
const browser = await chromium.launch({
  args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const relay = new Worker(new URL("./lossy-relay.mts", import.meta.url));
let requests = 0;

/** Asks the relay to stand in for one address. */
function through(address: string, port: number, loss: number) {
  const id = ++requests;
  return new Promise<number>((resolve) => {
    const answer = (response: Response) => {
      if ("id" in response && response.id === id) {
        relay.off("message", answer);
        resolve(response.port);
      }
    };
    relay.on("message", answer);
    relay.postMessage({ type: "open", id, address, port, loss, delay: DELAY_MS });
  });
}

/** Closes the relay's ports and returns its longest pause, which would count as latency. */
function finishRelay() {
  return new Promise<number>((resolve) => {
    relay.once("message", (response: Response) =>
      resolve("stall" in response ? response.stall : 0),
    );
    relay.postMessage({ type: "reset" });
  });
}

type Event = { seq: number; at: number };

async function open(loss: number) {
  const context = await browser.newContext({ baseURL: server.origin });
  const page = await context.newPage();
  await page.exposeFunction("relay", (address: string, port: number) =>
    through(address, port, loss),
  );
  await page.addInitScript(() => {
    const { addIceCandidate, setRemoteDescription } = RTCPeerConnection.prototype;
    RTCPeerConnection.prototype.setRemoteDescription = function (description) {
      const sdp = description.sdp?.replace(/^a=candidate.*\r\n/gm, "") ?? "";
      return Reflect.apply(setRemoteDescription, this, [
        { type: description.type, sdp },
      ]) as Promise<void>;
    };
    RTCPeerConnection.prototype.addIceCandidate = async function (candidate) {
      const parts = candidate?.candidate?.split(" ") ?? [];
      const [, , protocol, , address, port] = parts;
      if (protocol?.toLowerCase() !== "udp" || !address?.includes(".")) {
        return;
      }
      const open = Reflect.get(window, "relay") as (to: string, port: number) => Promise<number>;
      parts[5] = String(await open(address, Number(port)));
      await Reflect.apply(addIceCandidate, this, [{ ...candidate, candidate: parts.join(" ") }]);
    };
  });
  await page.goto("/demo/index.html");
  return page;
}

async function pair(display: Page, phone: Page, realtime: boolean) {
  const code = await display.evaluate(async (lossy) => {
    const url = "/web/phone-controller.js";
    const { pairController } = (await import(url)) as typeof import("../web/phone-controller.js");
    const received: Event[] = [];
    Reflect.set(window, "received", received);
    const native = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      // The phone falls back to complete ordered snapshots when a display does not offer axes/1.
      const text = String(data);
      native.call(
        this,
        (lossy ? text : text.replace('"realtime":true', '"realtime":false')) as never,
      );
    };
    const create = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      const channel = create.apply(this, args);
      channel.addEventListener("message", (event: MessageEvent<string>) => {
        const seq = /"seq":(\d+),"(?:axes|held)"/.exec(event.data)?.[1];
        if (seq) {
          received.push({ seq: Number(seq), at: performance.timeOrigin + performance.now() });
        }
      });
      return channel;
    };
    return new Promise<string>((resolve) => {
      pairController({
        apiBase: location.origin,
        player: 1,
        buttons: [{ action: "a", label: "A" }],
        sticks() {},
        edge() {},
        invite: (invite) => resolve(invite.searchParams.get("pad") ?? ""),
        connected() {},
        lost() {},
      });
    });
  }, realtime);
  await phone.evaluate(async (pad) => {
    const url = "/web/phone-controller.js";
    const { playController } = (await import(url)) as typeof import("../web/phone-controller.js");
    const sent: Event[] = [];
    Reflect.set(window, "sent", sent);
    const native = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      const seq = /"seq":(\d+),"(?:axes|held)"/.exec(String(data))?.[1];
      if (seq) {
        sent.push({ seq: Number(seq), at: performance.timeOrigin + performance.now() });
      }
      native.call(this, data);
    };
    document.body.className = "controller";
    playController(document.body, location.origin, pad);
  }, code);
  await phone.getByText("Player 1").waitFor();
}

async function measure(realtime: boolean, packetLoss: number) {
  const display = await open(packetLoss / 100);
  const phone = await open(packetLoss / 100);
  await pair(display, phone, realtime);
  await phone.evaluate(async (duration) => {
    const track = document.querySelector(".thumbstick");
    if (!track) {
      throw new Error("No stick");
    }
    track.setPointerCapture = () => {};
    const { x, y, width, height } = track.getBoundingClientRect();
    const at = (type: string, angle: number) =>
      track.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 5,
          button: 0,
          clientX: x + width / 2 + Math.cos(angle) * width * 0.25,
          clientY: y + height / 2 + Math.sin(angle) * width * 0.25,
        }),
      );
    at("pointerdown", 0);
    const start = performance.now();
    while (performance.now() - start < duration) {
      await new Promise(requestAnimationFrame);
      at("pointermove", (performance.now() - start) / 300);
    }
  }, seconds * 1000);
  const received = await display.evaluate(() => Reflect.get(window, "received") as Event[]);
  const sent = await phone.evaluate(() => Reflect.get(window, "sent") as Event[]);
  await display.context().close();
  await phone.context().close();
  const stall = await finishRelay();

  const sentAt = new Map(sent.map(({ seq, at }) => [seq, at]));
  const ages: number[] = [];
  let newest = 0;
  let next = 0;
  const begin = (received[0]?.at ?? 0) + 200;
  const end = received.at(-1)?.at ?? 0;
  for (let now = begin; now < end; now += 1) {
    while (next < received.length && (received[next]?.at ?? Infinity) <= now) {
      newest = Math.max(newest, received[next]?.seq ?? 0);
      next++;
    }
    ages.push(now - (sentAt.get(newest) ?? now));
  }
  const sorted = ages.toSorted((a, b) => a - b);
  const percentile = (share: number) => Math.round(sorted[Math.floor(sorted.length * share)] ?? 0);
  return {
    sent: sent.length,
    received: received.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    stall: Math.round(stall),
  };
}
type Round = Awaited<ReturnType<typeof measure>>;

const median = (values: number[]) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
function summarize(channel: string, loss: number, runs: Round[]) {
  const of = (key: keyof Round) => runs.map((run) => run[key]);
  return {
    channel,
    loss: `${loss}%`,
    "lost msgs": `${median(runs.map(({ sent, received }) => Math.round(100 * (1 - received / sent))))}%`,
    "p50 ms": median(of("p50")),
    "p95 ms": median(of("p95")),
    "p95 range": `${Math.min(...of("p95"))}-${Math.max(...of("p95"))}`,
    "p99 ms": median(of("p99")),
    "relay stall": Math.max(...of("stall")),
  };
}

try {
  const rows = [];
  for (const loss of [0, 2, 5, 10]) {
    const ordered: Round[] = [];
    const lossy: Round[] = [];
    for (let round = 0; round < rounds; round++) {
      ordered.push(await measure(false, loss));
      lossy.push(await measure(true, loss));
    }
    rows.push(summarize("ordered (pad/1)", loss, ordered));
    rows.push(summarize("lossy (axes/1)", loss, lossy));
  }
  console.table(rows);
} finally {
  await relay.terminate();
  await browser.close();
  await server.close();
}
