// What happens when the browser, the network or the game misbehaves.
import { expect, landscape, type Page, test, tilt, within } from "./support.js";

/** Joins player 1 of the arena, which uses buttons and sticks. */
async function arena(page: Page, device: (path: string, size?: typeof landscape) => Promise<Page>) {
  await page.goto("/demo/arena.html");
  const seat = page.getByRole("region", { name: "Player 1" });
  await seat.getByRole("button", { name: "Join" }).click();
  const phone = await device((await seat.getByRole("link").getAttribute("href"))!, landscape);
  await expect(phone.getByRole("status")).toHaveText("Player 1");
  return { seat, phone };
}

/** Counts what the phone sends, and overrides one channel's state. */
async function meddle(phone: Page, label: string, property: string, value: unknown) {
  await phone.evaluate(
    ([label, property, value]) => {
      const { prototype } = RTCDataChannel;
      const native = Object.getOwnPropertyDescriptor(prototype, property as string)!;
      Object.defineProperty(prototype, property as string, {
        configurable: true,
        get(this: RTCDataChannel): unknown {
          return this.label === label ? value : native.get?.call(this);
        },
      });
      const sent: string[] = [];
      Reflect.set(window, "sent", sent);
      const send = Reflect.get(prototype, "send") as (data: string) => void;
      prototype.send = function (this: RTCDataChannel, data: unknown) {
        sent.push(this.label);
        send.call(this, String(data));
      };
    },
    [label, property, value],
  );
}
const sent = (phone: Page) => phone.evaluate(() => Reflect.get(window, "sent") as string[]);

test("a stuck ordered channel ends the seat instead of queueing old input", async ({
  page,
  device,
}) => {
  const { phone, seat } = await arena(page, device);
  await meddle(phone, "reliable", "bufferedAmount", 5000);
  await phone.getByRole("button", { name: "Boost" }).tap();
  await expect(phone.getByRole("status")).toContainText("Disconnected");
  await expect(seat).toContainText("Phone left");
});

test("without the lossy channel, movement falls back to the ordered one", async ({
  page,
  device,
}) => {
  const { phone } = await arena(page, device);
  await meddle(phone, "realtime", "readyState", "closed");
  const move = await within(phone, "Move", 0);
  await phone.mouse.move(move.x, move.y);
  await phone.mouse.down();
  await phone.mouse.move(move.x + 20, move.y);
  await expect.poll(() => sent(phone)).toContain("reliable");
  expect(await sent(phone)).not.toContain("realtime");
  await phone.mouse.up();
});

test("a congested lossy channel sends nothing more until it drains", async ({ page, device }) => {
  const { phone } = await arena(page, device);
  await meddle(phone, "realtime", "bufferedAmount", 100);
  const move = await within(phone, "Move", 0);
  await phone.mouse.move(move.x, move.y);
  await phone.mouse.down();
  await phone.mouse.move(move.x + 20, move.y);
  // The heartbeat still carries the position while the lossy channel waits.
  await expect.poll(() => sent(phone)).toContain("reliable");
  expect(await sent(phone)).not.toContain("realtime");
  await phone.evaluate(() => {
    Object.defineProperty(RTCDataChannel.prototype, "bufferedAmount", { value: 0 });
  });
  // That heartbeat delivered the position, so only new movement needs the channel again.
  await phone.mouse.move(move.x + 30, move.y);
  await expect.poll(() => sent(phone)).toContain("realtime");
  await phone.mouse.up();
});

test("a phone that gives up while the screen lock is pending does not keep it", async ({
  page,
  device,
}) => {
  await page.goto("/demo/arena.html");
  const seat = page.getByRole("region", { name: "Player 1" });
  await seat.getByRole("button", { name: "Join" }).click();
  const href = (await seat.getByRole("link").getAttribute("href"))!;
  const phone = await device("/demo/index.html");
  const released = await phone.evaluate(async (code) => {
    let grant = (_lock: object) => {};
    const requested = new Promise<void>((asked) => {
      Object.defineProperty(navigator, "wakeLock", {
        value: {
          request: () => {
            asked();
            return new Promise((resolve) => (grant = resolve));
          },
        },
      });
    });
    const url = "/web/phone-controller.js";
    const { playController } = (await import(url)) as typeof import("../web/phone-controller.js");
    const leave = playController(document.body, location.origin, code);
    await requested;
    leave();
    return new Promise((resolve) => grant({ release: async () => resolve(true) }));
  }, new URL(href).searchParams.get("pad")!);
  expect(released).toBe(true);
});

test("a second layout changes nothing for a phone that is already playing", async ({
  page,
  device,
}) => {
  await page.goto("/demo/index.html");
  const code = await page.evaluate(async () => {
    const url = "/web/session.js";
    const { PeerSession } = (await import(url)) as typeof import("../web/session.js");
    const peer = new PeerSession({ apiBase: location.origin });
    peer.addEventListener("reliable", (event) => {
      if ((event as CustomEvent<unknown>).detail === "controller/1") {
        peer.sendReliable({ type: "layout/1", player: 3, labels: ["Go"] });
        peer.sendReliable({ type: "layout/1", player: 4, labels: ["Other"] });
        peer.sendReliable({ type: "future/1" });
        document.title = "sent";
      }
    });
    await peer.host();
    return peer.displayCode!;
  });
  const phone = await device(`/demo/arena.html?pad=${code}`);
  await expect(page).toHaveTitle("sent");
  await expect(phone.getByRole("status")).toHaveText("Player 3");
  await expect(phone.getByRole("button")).toHaveText(["Go"]);
});

test("a hand of cards ends cleanly when either side can no longer send", async ({
  page,
  device,
}) => {
  const breakSending = (target: Page) =>
    target.evaluate(() => {
      RTCDataChannel.prototype.send = () => {
        throw new DOMException("closing", "InvalidStateError");
      };
    });
  await page.goto("/demo/cards.html");
  const seat = (id: number) => page.getByRole("region", { name: `Player ${id}` });
  const invite = async (id: number) =>
    (await seat(id).getByRole("link", { name: "Open hand" }).getAttribute("href"))!;
  const one = await device(await invite(1));
  const two = await device(await invite(2));
  const card = (phone: Page) => phone.getByRole("button", { name: /^Play / }).first();
  await expect(card(one)).toBeEnabled();
  await breakSending(one);
  await card(one).click();
  await expect(one.getByRole("status")).toContainText("Disconnected");
  await expect(card(one)).toHaveCount(0);
  await expect(seat(1)).toContainText("Scan to take this seat");
  await breakSending(page);
  await device(await invite(1)).then((again) =>
    expect(again.getByRole("status")).toContainText("Disconnected"),
  );
  await expect(two.getByRole("status")).toContainText("Disconnected");
});

test("a connection without a link listener still survives and still ends", async ({ page }) => {
  await page.goto("/demo/index.html");
  const result = await page.evaluate(async () => {
    const url = "/web/phone-controller.js";
    const { phoneConnection } = (await import(url)) as typeof import("../web/phone-controller.js");
    let lost = 0;
    const { peer, signal, fail } = phoneConnection(location.origin, () => lost++);
    const state = (value: unknown) =>
      peer.dispatchEvent(new CustomEvent("statechange", { detail: value }));
    peer.dispatchEvent(new Event("statechange"));
    state(null);
    state("failed");
    state({ state: "disconnected" });
    state({ state: "connected" });
    const survived = !signal.aborted;
    state({ state: "failed" });
    fail();
    return { survived, ended: signal.aborted, lost };
  });
  expect(result).toEqual({ survived: true, ended: true, lost: 1 });
});

test("a pairing code that cannot be drawn is an error, not a blank square", async ({ page }) => {
  await page.goto("/demo/index.html");
  const message = await page.evaluate(async () => {
    const url = "/web/phone-controller.js";
    const { inviteQr } = (await import(url)) as typeof import("../web/phone-controller.js");
    HTMLCanvasElement.prototype.getContext = () => null;
    try {
      inviteQr(new URL(location.href));
      return "drawn";
    } catch (error) {
      return (error as Error).message;
    }
  });
  expect(message).toBe("Cannot draw the pairing code");
});

test("tilt works in browsers that only report the older screen angle", async ({ page }) => {
  await page.goto("/demo/index.html");
  await page.evaluate(() => {
    Object.defineProperty(screen, "orientation", { value: undefined });
    Object.defineProperty(window, "orientation", { value: 180, writable: true });
    Object.assign(DeviceOrientationEvent, { requestPermission: undefined });
  });
  await page.getByRole("button", { name: "Enable tilt" }).click();
  await tilt(page, 0);
  await tilt(page, 30);
  await expect(page.getByLabel("Active buttons")).toHaveText("← Left");
  // Level the phone first: a turned screen takes the next report as the new neutral angle.
  await tilt(page, 0);
  await page.evaluate(() => Reflect.set(window, "orientation", undefined));
  await tilt(page, 0);
  await tilt(page, 30);
  await expect(page.getByLabel("Active buttons")).toHaveText("Right →");
});

test("the pad reports again on request, but only while something is held", async ({ page }) => {
  await page.goto("/demo/index.html");
  const reports = await page.evaluate(async () => {
    const url = "/web/pad.js";
    const { mountPad } = (await import(url)) as typeof import("../web/pad.js");
    const pad = document.createElement("div");
    document.body.replaceChildren(pad);
    const seen: string[] = [];
    const again = mountPad(
      pad,
      { labels: ["L", "R", "Go"], tilt: [0, 1] },
      new AbortController().signal,
      (held) => seen.push(held.join()),
    );
    const press = (index: number, type: string, button = 0) =>
      pad.children[index]!.dispatchEvent(new PointerEvent(type, { pointerId: 1, button }));
    HTMLElement.prototype.setPointerCapture = () => {};
    again();
    press(0, "pointermove");
    press(2, "pointerdown", 2);
    press(2, "pointerdown");
    again();
    press(2, "pointerup");
    again();
    return seen;
  });
  expect(reports).toEqual(["2", "2", ""]);
});

test.describe("split screen", () => {
  const start = (page: Page) => page.getByRole("button", { name: "Start together" });

  test("a game that never gets ready keeps the start closed", async ({ page }) => {
    await page.route("**/lap.html*", (route) =>
      route.fulfill({ contentType: "text/html", body: "<canvas></canvas>" }),
    );
    await page.goto("/demo/trial.html");
    await page.frameLocator('iframe[title="Player 2"]').locator("canvas").waitFor();
    // The display looks five times a second. "Loading…" is also what it says before the first look.
    await page.waitForTimeout(600);
    await expect(page.locator("output")).toHaveText(["Loading…", "Loading…"]);
    await expect(start(page)).toBeDisabled();
  });

  test("a seat that lost its phone a moment ago cannot be started", async ({ page }) => {
    await page.goto("/demo/trial.html");
    await page.getByRole("combobox", { name: "Players" }).selectOption("3");
    await expect(page.getByText("Phone required")).toBeVisible();
    // The button is refreshed five times a second, so a click may meet an outdated one.
    await start(page).evaluate((button: HTMLButtonElement) => {
      button.disabled = false;
      button.click();
    });
    await expect(start(page)).toBeVisible();
    await expect(start(page)).toBeDisabled();
  });

  test("a page restored from the back/forward cache starts afresh", async ({ page }) => {
    await page.goto("/demo/trial.html");
    await expect(start(page)).toBeEnabled();
    await page.evaluate(() => {
      Reflect.set(window, "stale", true);
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    });
    expect(await page.evaluate(() => Reflect.has(window, "stale"))).toBe(true);
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await expect.poll(() => page.evaluate(() => Reflect.has(window, "stale"))).toBe(false);
    await expect(start(page)).toBeEnabled();
  });

  test("two players are the default, without a choice of size", async ({ page }) => {
    await page.goto("/demo/index.html");
    await page.evaluate(async () => {
      const url = "/web/split-screen.js";
      const { splitScreen } = (await import(url)) as typeof import("../web/split-screen.js");
      splitScreen({
        title: "Default",
        source: new URL("/demo/lap.html", location.href),
        buttons: [],
        read: () => ({ status: "Ready" }),
      });
    });
    await expect(page).toHaveTitle("Default");
    await expect(page.locator("iframe")).toHaveCount(2);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(start(page)).toBeEnabled();
  });
});
