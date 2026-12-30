// The display and each phone are separate pages, joined by the shipped WebRTC client.
import * as jsqr from "jsqr";

import { expect, fingers, landscape, type Page, test, within } from "./support.js";

test.beforeEach(async ({ page }) => {
  await page.goto("/demo/index.html");
});

type Options = {
  player?: number;
  sticks?: boolean;
  haptics?: boolean;
  /** Close the seat from inside the first press. */
  closeOnPress?: boolean;
};

/** Opens one seat on the display and records everything the game would receive. */
async function openSeat(page: Page, options: Options = {}) {
  const { player = 1 } = options;
  await page.evaluate(
    async ({ player, sticks, haptics, closeOnPress }) => {
      const url = "/web/phone-controller.js";
      const { pairController, inviteQr } = (await import(
        url
      )) as typeof import("../web/phone-controller.js");
      const seat = document.createElement("section");
      seat.setAttribute("aria-label", `Seat ${player}`);
      const link = document.createElement("a");
      const state = document.createElement("output");
      const log = document.createElement("pre");
      const axesLog = document.createElement("samp");
      seat.append(link, state, log, axesLog);
      document.body.append(seat);
      const close = pairController({
        apiBase: location.origin,
        player,
        haptics,
        buttons: [
          { action: "left", label: "Left" },
          { action: "gas", label: "Drive" },
        ],
        ...(sticks ? { sticks: (axes) => (axesLog.textContent = axes.join(" ")) } : {}),
        edge(action, down) {
          log.textContent += action + (down ? "+ " : "- ");
          if (closeOnPress) {
            close();
          }
        },
        invite(invite) {
          link.href = invite.href;
          link.textContent = `Invite ${player}`;
          seat.append(inviteQr(invite));
        },
        connected: () => (state.value = "connected"),
        link: (live) => (state.value = live ? "connected" : "interrupted"),
        lost: () => (state.value = "lost"),
      });
      Reflect.set(window, `close${player}`, close);
    },
    { player, sticks: false, haptics: false, closeOnPress: false, ...options },
  );
  const seat = page.getByRole("region", { name: `Seat ${player}` });
  const invite = seat.getByRole("link");
  await expect(invite).toHaveText(`Invite ${player}`);
  return {
    invite: (await invite.getAttribute("href"))!,
    state: seat.locator("output"),
    log: seat.locator("pre"),
    axes: seat.locator("samp"),
    qr: seat.getByRole("img", { name: "Scan to connect your phone" }),
    close: () =>
      page.evaluate((name) => (Reflect.get(window, name) as () => void)(), `close${player}`),
  };
}

/** Follows an invitation as a phone would, and runs the shipped controller there. */
async function join(phone: Page, code?: string) {
  await phone.evaluate(async (given) => {
    const url = "/web/phone-controller.js";
    const { playController } = (await import(url)) as typeof import("../web/phone-controller.js");
    const pad = given ?? new URL(location.href).searchParams.get("pad") ?? "";
    document.body.className = "controller";
    Reflect.set(window, "leave", playController(document.body, location.origin, pad));
  }, code);
}

test("a camera can read the pairing code, and it holds only the page, room and seat @portable", async ({
  page,
}) => {
  const { qr, invite } = await openSeat(page);
  const { data, width, height } = await qr.evaluate((canvas: HTMLCanvasElement) => {
    const image = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    return { data: [...image.data], width: image.width, height: image.height };
  });
  expect(jsqr.default(new Uint8ClampedArray(data), width, height)?.data).toBe(invite);
  const url = new URL(invite);
  expect([...url.searchParams.keys()]).toEqual(["pad", "player"]);
  expect(url.searchParams.get("pad")).toMatch(/^([0-9A-Z]{4}-){2}[0-9A-Z]{4}$/);
  expect(url.hash).toBe("");
});

test("two phones drive only their own seat, and closing one keeps the other @portable", async ({
  page,
  device,
}) => {
  const one = await openSeat(page, { player: 1 });
  const two = await openSeat(page, { player: 2 });
  const phones = [await device(one.invite), await device(two.invite)] as const;
  for (const [index, phone] of phones.entries()) {
    await join(phone);
    await expect(phone.getByRole("status")).toHaveText(`Player ${index + 1}`);
  }
  await phones[0].getByRole("button", { name: "Drive" }).hover();
  await phones[0].mouse.down();
  await expect(one.log).toHaveText("gas+");
  await phones[1].getByRole("button", { name: "Left" }).tap();
  await expect(two.log).toHaveText("left+ left-");
  await one.close();
  await expect(one.log).toHaveText("gas+ gas-");
  await expect(phones[0].getByRole("status")).toHaveText(
    "Disconnected. Pair again on the game screen.",
  );
  await expect(phones[0].getByRole("button")).toHaveCount(0);
  await expect(one.state).toHaveText("connected");
  await phones[1].getByRole("button", { name: "Drive" }).tap();
  await expect(two.log).toHaveText("left+ left- gas+ gas-");
});

test("a phone that leaves releases its inputs and tells the game once", async ({
  page,
  device,
}) => {
  const seat = await openSeat(page);
  const phone = await device(seat.invite);
  await join(phone);
  await phone.getByRole("button", { name: "Drive" }).hover();
  await phone.mouse.down();
  await expect(seat.log).toHaveText("gas+");
  await phone.goto("about:blank");
  await expect(seat.log).toHaveText("gas+ gas-");
  await expect(seat.state).toHaveText("lost");
});

test("closing the seat inside a press releases it and hangs up", async ({ page, device }) => {
  const seat = await openSeat(page, { closeOnPress: true });
  const phone = await device(seat.invite);
  await join(phone);
  await phone.getByRole("button", { name: "Drive" }).tap();
  await expect(phone.getByRole("status")).toContainText("Disconnected");
  await expect(seat.log).toHaveText("gas+ gas-");
});

test("sticks reach the game, keep pace with a fast finger and center on release", async ({
  page,
  device,
}) => {
  const seat = await openSeat(page, { sticks: true });
  const phone = await device(seat.invite, landscape);
  await join(phone);
  await expect(phone.getByRole("status")).toHaveText("Player 1");
  const touch = await fingers(phone);
  await touch.down(await within(phone, "Move", 0));
  for (let step = 0; step <= 20; step++) {
    await touch.move(await within(phone, "Move", 0, 0.5 + step * 0.02));
  }
  await expect(seat.axes).toHaveText("100 0 0 0");
  await touch.up();
  await expect(seat.axes).toHaveText("0 0 0 0");
  await expect(seat.log).toHaveText("");
});

test("stick movement uses the lossy channel and at most one message per frame", async ({
  page,
  device,
}) => {
  const seat = await openSeat(page, { sticks: true });
  const phone = await device(seat.invite, landscape);
  await phone.evaluate(() => {
    const sent = { reliable: 0, realtime: 0, frames: 0 };
    Reflect.set(window, "sent", sent);
    // oxlint-disable-next-line typescript/unbound-method -- Called below with its channel.
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      sent[this.label as "reliable" | "realtime"]++;
      send.call(this, data);
    };
    const count = () => {
      sent.frames++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
  });
  await join(phone);
  await expect(phone.getByRole("status")).toHaveText("Player 1");
  const result = await phone.evaluate(async () => {
    const track = document.querySelector(".thumbstick")!;
    const { x, y, width, height } = track.getBoundingClientRect();
    const sent = Reflect.get(window, "sent") as Record<string, number>;
    track.setPointerCapture = () => {};
    const at = (type: string, offset: number) =>
      track.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 9,
          button: type === "pointerdown" ? 0 : -1,
          clientX: x + width / 2 + offset,
          clientY: y + height / 2,
        }),
      );
    at("pointerdown", 0);
    Object.assign(sent, { reliable: 0, realtime: 0, frames: 0 });
    // A 1000 Hz digitizer: many samples between two frames.
    const start = performance.now();
    let samples = 0;
    while (performance.now() - start < 600) {
      for (let burst = 0; burst < 8; burst++) {
        at("pointermove", 20 + (samples++ % 30));
      }
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
    return { ...sent, samples } as Record<"reliable" | "realtime" | "frames" | "samples", number>;
  });
  expect(result.samples).toBeGreaterThan(200);
  expect(result.realtime).toBeGreaterThan(5);
  expect(result.realtime).toBeLessThanOrEqual(result.frames + 1);
  // Only the 150 ms heartbeat uses the ordered channel.
  expect(result.reliable).toBeLessThanOrEqual(6);
});

test("a brief interruption keeps the seat, forgets taps and resumes", async ({ page, device }) => {
  const seat = await openSeat(page);
  const phone = await device(seat.invite);
  await phone.evaluate(() => {
    const Native = RTCPeerConnection;
    Reflect.set(
      window,
      "RTCPeerConnection",
      class extends Native {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          Reflect.set(window, "peer", this);
        }
      },
    );
  });
  const report = (target: Page, state: string) =>
    target.evaluate((value) => {
      const peer = Reflect.get(window, "peer") as RTCPeerConnection;
      Object.defineProperty(peer, "connectionState", { value, configurable: true });
      peer.dispatchEvent(new Event("connectionstatechange"));
    }, state);
  await join(phone);
  const status = phone.getByRole("status");
  await expect(status).toHaveText("Player 1");
  await phone.getByRole("button", { name: "Left" }).tap();
  await expect(seat.log).toHaveText("left+ left-");
  await report(phone, "disconnected");
  await expect(status).toHaveText("Reconnecting…");
  await phone.getByRole("button", { name: "Left" }).tap();
  await phone.getByRole("button", { name: "Drive" }).hover();
  await phone.mouse.down();
  await report(phone, "disconnected");
  await report(phone, "connected");
  await expect(status).toHaveText("Player 1");
  await expect(seat.log).toHaveText("left+ left- gas+");
  await phone.mouse.up();
  await expect(seat.log).toHaveText("left+ left- gas+ gas-");
  await report(phone, "failed");
  await expect(status).toContainText("Disconnected");
  await expect(seat.state).toHaveText("lost");
});

test("the display releases inputs when the link drops and gives up after the grace period", async ({
  page,
  device,
}) => {
  await page.evaluate(() => {
    const Native = RTCPeerConnection;
    Reflect.set(
      window,
      "RTCPeerConnection",
      class extends Native {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          Reflect.set(window, "peer", this);
        }
      },
    );
  });
  const seat = await openSeat(page);
  const phone = await device(seat.invite);
  await join(phone);
  await phone.getByRole("button", { name: "Drive" }).hover();
  await phone.mouse.down();
  await expect(seat.log).toHaveText("gas+");
  await phone.mouse.up();
  await expect(seat.log).toHaveText("gas+ gas-");
  const report = (state: string) =>
    page.evaluate((value) => {
      const peer = Reflect.get(window, "peer") as RTCPeerConnection;
      Object.defineProperty(peer, "connectionState", { value, configurable: true });
      peer.dispatchEvent(new Event("connectionstatechange"));
    }, state);
  await report("disconnected");
  await expect(seat.state).toHaveText("interrupted");
  await report("connected");
  await expect(seat.state).toHaveText("connected");
  await report("disconnected");
  await expect(seat.state).toHaveText("interrupted");
  await expect(seat.state).toHaveText("lost", { timeout: 12_000 });
  await expect(phone.getByRole("status")).toContainText("Disconnected");
});

test("malformed, unknown and already used codes end in a clear message @portable", async ({
  page,
  device,
}) => {
  const seat = await openSeat(page);
  const phone = await device(seat.invite);
  await join(phone);
  await expect(phone.getByRole("status")).toHaveText("Player 1");
  const other = await device("/demo/index.html");
  const used = new URL(seat.invite).searchParams.get("pad")!;
  for (const code of ["", "nonsense", "AAAA-BBBB-CCCI", "0000-0000-0000", used]) {
    await join(other, code);
    await expect(other.getByRole("status")).toHaveText(
      "Disconnected. Pair again on the game screen.",
    );
  }
  await expect(seat.state).toHaveText("connected");
});

test("the screen stays awake while playing, again after a break, and not afterwards", async ({
  page,
  device,
}) => {
  const seat = await openSeat(page);
  const phone = await device(seat.invite);
  await phone.evaluate(() => {
    const locks: string[] = [];
    Reflect.set(window, "locks", locks);
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: async (type: string) => {
          locks.push(type);
          if (locks.length === 2) {
            throw new Error("battery saver");
          }
          return { release: async () => locks.push("released") };
        },
      },
    });
  });
  const locks = () => phone.evaluate(() => Reflect.get(window, "locks") as string[]);
  const show = (hidden: boolean) =>
    phone.evaluate((value) => {
      Object.defineProperty(document, "hidden", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await join(phone);
  await expect.poll(locks).toEqual(["screen"]);
  await show(true);
  await show(false);
  await show(false);
  await expect.poll(locks).toEqual(["screen", "screen", "screen"]);
  await phone.evaluate(() => (Reflect.get(window, "leave") as () => void)());
  await expect.poll(locks).toEqual(["screen", "screen", "screen", "released"]);
  await expect(seat.state).toHaveText("lost");
});

test("an invalid seat is refused before any room is opened @portable", async ({ page }) => {
  const errors = await page.evaluate(async () => {
    const url = "/web/phone-controller.js";
    const { pairController } = (await import(url)) as typeof import("../web/phone-controller.js");
    const base = {
      apiBase: location.origin,
      player: 1,
      edge() {},
      invite() {},
      connected() {},
      lost() {},
    };
    const button = (action: string, label = action) => ({ action, label });
    return [
      { ...base, buttons: [] },
      { ...base, buttons: [button("a"), button("a", "b")] },
      { ...base, buttons: [button("a", "")] },
      { ...base, player: 17, buttons: [button("a")] },
      { ...base, buttons: [button("a")], tilt: { left: "a", right: "b" } },
    ].map((options) => {
      try {
        pairController(options)();
        return "opened";
      } catch (error) {
        return (error as Error).message;
      }
    });
  });
  expect(errors).toEqual([
    ...Array.from({ length: 4 }, () => "Invalid controller layout"),
    "Tilt requires two distinct buttons",
  ]);
});
