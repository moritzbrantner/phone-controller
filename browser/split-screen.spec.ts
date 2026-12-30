import { AxeBuilder } from "@axe-core/playwright";

import { allowTilt, expect, type Page, test, tilt } from "./support.js";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const seat = (page: Page, id: number) => page.getByRole("region", { name: `Player ${id}` });
const status = (page: Page, id: number) => seat(page, id).locator("output");
const game = (page: Page, id: number) => page.frameLocator(`iframe[title="Player ${id}"]`);

/** What each embedded game sees. The demo's own simulation is replaced where time would matter. */
async function report(page: Page, id: number, view: object) {
  await game(page, id)
    .locator("body")
    .evaluate((_, lap) => {
      Reflect.defineProperty(window, "lap", { get: () => lap, set() {}, configurable: true });
    }, view);
}
async function watchKeys(page: Page, id: number) {
  await game(page, id)
    .locator("canvas")
    .evaluate((canvas: HTMLElement) => {
      const held = new Set<string>();
      const show = () => (document.body.dataset["held"] = [...held].join(" "));
      canvas.addEventListener("keydown", ({ code }: KeyboardEvent) => {
        held.add(code);
        show();
      });
      canvas.addEventListener("keyup", ({ code }: KeyboardEvent) => {
        held.delete(code);
        show();
      });
      show();
    });
}
const held = (page: Page, id: number) => game(page, id).locator("body");
const waiting = (page: Page): Promise<unknown[]> =>
  page
    .locator("iframe")
    .evaluateAll((frames) =>
      frames.map((frame): unknown =>
        Reflect.get((frame as HTMLIFrameElement).contentWindow!, "splitWaiting"),
      ),
    );

async function invite(page: Page, id: number) {
  await button(page, `Player ${id} · Pair phone`).click();
  const href = await page.getByRole("link", { name: "Open controller" }).getAttribute("href");
  return href!;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/demo/trial.html");
  await expect(button(page, "Start together")).toBeEnabled();
});

test("two keyboards race side by side, pause together and get separate results", async ({
  page,
}) => {
  await watchKeys(page, 1);
  await watchKeys(page, 2);
  await page.keyboard.down("w");
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
  await page.keyboard.up("w");
  await button(page, "Start together").click();
  expect(await waiting(page)).toEqual([false, false]);
  await page.keyboard.down("w");
  await page.keyboard.down("w");
  await page.keyboard.down("ArrowLeft");
  await expect(held(page, 1)).toHaveAttribute("data-held", "ArrowUp");
  await expect(held(page, 2)).toHaveAttribute("data-held", "ArrowLeft");
  await page.keyboard.up("ArrowLeft");
  await expect(held(page, 2)).toHaveAttribute("data-held", "");
  await page.keyboard.press("Control+ArrowRight");
  await page.keyboard.press("q");
  await expect(held(page, 2)).toHaveAttribute("data-held", "");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
  await page.keyboard.up("w");
  await button(page, "Pause both").click();
  expect(await waiting(page)).toEqual([true, true]);
  await button(page, "Resume").click();
  await report(page, 1, { status: "Out", result: "lost" });
  await expect(status(page, 1)).toHaveText("Out");
  expect(await waiting(page)).toEqual([true, false]);
  await report(page, 2, { status: "9.5 s", result: 570 });
  await expect(page.getByRole("heading", { name: "Player 2 wins" })).toBeVisible();
  await expect(button(page, "Round over")).toBeDisabled();
  await button(page, "Restart both").click();
  await expect(page.getByRole("heading", { name: "One lap" })).toBeVisible();
  await expect(button(page, "Start together")).toBeEnabled();
  await expect(status(page, 1)).toHaveText("Ready");
});

test("a whole lap driven by keyboard finishes in the real demo game", async ({ page }) => {
  await button(page, "Start together").click();
  await page.evaluate(async () => {
    const view = document.querySelector("iframe")!.contentWindow!;
    const advice = Reflect.get(view, "advice") as () => number;
    const press = (down: boolean, code: string) =>
      window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code }));
    press(true, "KeyW");
    const started = performance.now();
    while (performance.now() - started < 25_000) {
      const steer = advice();
      press(steer < 0, "KeyA");
      press(steer > 0, "KeyD");
      if ("result" in (Reflect.get(view, "lap") as object)) {
        break;
      }
      await new Promise(requestAnimationFrame);
    }
  });
  await expect(status(page, 1)).toHaveText(/^Finished in \d+\.\d s$/);
  await expect(status(page, 2)).toHaveText(/^\d+\.\d s$/);
});

test("the shared start waits for every phone, and a third seat cannot use keys", async ({
  page,
  device,
}) => {
  await page.getByRole("combobox", { name: "Players" }).selectOption("3");
  await expect(page.locator("iframe")).toHaveCount(3);
  await expect(status(page, 3)).toHaveText("Phone required");
  await expect(button(page, "Start together")).toBeDisabled();
  const phone = await device(await invite(page, 3));
  await expect(phone.getByRole("status")).toHaveText("Player 3");
  await expect(button(page, "Player 3 · Disconnect")).toBeVisible();
  await expect(button(page, "Start together")).toBeEnabled();
  await button(page, "Start together").click();
  await expect(page.getByRole("combobox", { name: "Players" })).toBeDisabled();
  await watchKeys(page, 3);
  await allowTilt(phone);
  await phone.getByRole("button", { name: "Enable tilt" }).click();
  await expect(phone.getByRole("button", { name: "Disable tilt" })).toBeVisible();
  await tilt(phone, 0);
  await tilt(phone, 30);
  await expect(held(page, 3)).toHaveAttribute("data-held", "ArrowRight");
  await phone.getByRole("button", { name: "Disable tilt" }).click();
  await expect(held(page, 3)).toHaveAttribute("data-held", "");
  await phone.goto("about:blank");
  await expect(button(page, "Resume")).toBeDisabled();
  expect(await waiting(page)).toEqual([true, true, true]);
  await expect(status(page, 3)).toHaveText("Phone required");
  const replacement = await device(await invite(page, 3));
  await expect(replacement.getByRole("status")).toHaveText("Player 3");
  await button(page, "Resume").click();
  for (const [id, result] of [
    [1, 900],
    [2, 700],
    [3, 700],
  ] as const) {
    await report(page, id, { status: "Done", result });
  }
  await expect(page.getByRole("heading", { name: "Tie · Players 2, 3" })).toBeVisible();
  await button(page, "Restart all").click();
  await page.getByRole("combobox", { name: "Players" }).selectOption("2");
  await expect(replacement.getByRole("status")).toContainText("Disconnected");
  await expect(page.locator("iframe")).toHaveCount(2);
  await expect(button(page, "Restart both")).toBeVisible();
});

test("a paired phone replaces the keys, and an interruption pauses without losing the seat", async ({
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
  const link = (state: string) =>
    page.evaluate((value) => {
      const peer = Reflect.get(window, "peer") as RTCPeerConnection;
      Object.defineProperty(peer, "connectionState", { value, configurable: true });
      peer.dispatchEvent(new Event("connectionstatechange"));
    }, state);
  const phone = await device(await invite(page, 1));
  await expect(button(page, "Player 1 · Disconnect")).toBeVisible();
  await watchKeys(page, 1);
  await button(page, "Start together").click();
  await page.keyboard.press("w");
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
  await phone.getByRole("button", { name: "Drive" }).hover();
  await phone.mouse.down();
  await expect(held(page, 1)).toHaveAttribute("data-held", "ArrowUp");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(held(page, 1)).toHaveAttribute("data-held", "ArrowUp");
  await link("disconnected");
  await expect(status(page, 1)).toHaveText("Reconnecting…");
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
  await expect(button(page, "Resume")).toBeDisabled();
  await link("connected");
  await button(page, "Resume").click();
  await expect(button(page, "Pause both")).toBeVisible();
  await button(page, "Player 1 · Disconnect").click();
  await expect(phone.getByRole("status")).toContainText("Disconnected");
  await expect(button(page, "Resume")).toBeEnabled();
});

test("closing the invitation cancels its room, and a failed one says so", async ({
  page,
  device,
}) => {
  await button(page, "Start together").click();
  const abandoned = await invite(page, 1);
  await expect(button(page, "Resume")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Scan with your phone");
  await page.getByRole("button", { name: "Close" }).click();
  const late = await device(abandoned);
  await expect(late.getByRole("status")).toContainText("Disconnected");
  await expect(button(page, "Player 1 · Pair phone")).toBeVisible();
  await page.route("**/rooms", (route) => route.abort());
  await button(page, "Player 2 · Pair phone").click();
  await expect(page.getByRole("dialog")).toContainText("Could not connect");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("the key list pauses the round and names the seats that need phones", async ({ page }) => {
  await button(page, "Start together").click();
  await button(page, "Keys").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("row", { name: "Drive W ArrowUp" })).toBeVisible();
  await expect(dialog.getByRole("row")).toHaveCount(5);
  await page.keyboard.press("w");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(button(page, "Resume")).toBeVisible();
  await button(page, "Restart both").click();
  const count = page.getByRole("combobox", { name: "Players" });
  await count.selectOption("3");
  await button(page, "Keys").click();
  await expect(dialog).toContainText("Player 3 needs a phone.");
  await page.getByRole("button", { name: "Close" }).click();
  await count.selectOption("4");
  await button(page, "Keys").click();
  await expect(dialog).toContainText("Players 3 and 4 each need a phone.");
});

test("keys never fight the controls, and leaving the page pauses", async ({ page }) => {
  await button(page, "Start together").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Pause both")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(button(page, "Resume")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(button(page, "Resume")).toBeVisible();
});

test("a game that fails to load blocks the start and says so", async ({ page }) => {
  await page.route("**/lap.html*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<body data-failed></body>" }),
  );
  await button(page, "Restart both").click();
  await expect(status(page, 1)).toHaveText("Load failed");
  await expect(button(page, "Start together")).toBeDisabled();
});

test("only a game from the same origin can be embedded", async ({ page }) => {
  const message = await page.evaluate(async () => {
    const url = "/web/split-screen.js";
    const { splitScreen } = (await import(url)) as typeof import("../web/split-screen.js");
    try {
      splitScreen({
        title: "Other",
        source: new URL("https://example.org/"),
        buttons: [],
        read: () => null,
      });
      return "opened";
    } catch (error) {
      return (error as Error).message;
    }
  });
  expect(message).toBe("The game must share the host origin.");
});

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 820, height: 1180 },
]) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`two, three and four panels are accessible and fit ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const players of ["2", "3", "4"]) {
      await page.getByRole("combobox", { name: "Players" }).selectOption(players);
      const panels = page.locator("iframe");
      await expect(panels).toHaveCount(Number(players));
      for (const panel of await panels.all()) {
        await expect(panel).toBeInViewport({ ratio: 0.99 });
      }
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
    }
  });
}

test("a button held through the start or a pause counts as soon as the round runs", async ({
  page,
  device,
}) => {
  const phone = await device(await invite(page, 1));
  await expect(button(page, "Player 1 · Disconnect")).toBeVisible();
  await watchKeys(page, 1);
  await phone.getByRole("button", { name: "Drive" }).hover();
  await phone.mouse.down();
  await expect(phone.locator(".held")).toHaveText("Drive");
  await page.waitForTimeout(300);
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
  await button(page, "Start together").click();
  await expect(held(page, 1)).toHaveAttribute("data-held", "ArrowUp");
  await button(page, "Pause both").click();
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
  await button(page, "Resume").click();
  await expect(held(page, 1)).toHaveAttribute("data-held", "ArrowUp");
  await button(page, "Pause both").click();
  await phone.mouse.up();
  await expect(phone.locator(".held")).toHaveCount(0);
  await page.waitForTimeout(300);
  await button(page, "Resume").click();
  await expect(button(page, "Pause both")).toBeVisible();
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
});

test("a key released behind a dialog stays released", async ({ page }) => {
  await watchKeys(page, 1);
  await button(page, "Start together").click();
  await page.keyboard.down("w");
  await expect(held(page, 1)).toHaveAttribute("data-held", "ArrowUp");
  await button(page, "Keys").click();
  await page.keyboard.up("w");
  await page.keyboard.press("Escape");
  await button(page, "Resume").click();
  await expect(button(page, "Pause both")).toBeVisible();
  await expect(held(page, 1)).toHaveAttribute("data-held", "");
});
