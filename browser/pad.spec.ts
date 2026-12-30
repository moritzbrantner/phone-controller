import { AxeBuilder } from "@axe-core/playwright";

import {
  active,
  allowTilt,
  expect,
  fingers,
  landscape,
  portrait,
  test,
  tilt,
  within,
} from "./support.js";

test.use({ hasTouch: true, viewport: portrait });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("calibrate, steer with throttle, override by touch, recenter and release on blur", async ({
  page,
}) => {
  await allowTilt(page);
  await page.getByRole("button", { name: "Enable tilt" }).click();
  await expect(page.getByRole("button", { name: "Disable tilt" })).toBeVisible();
  await tilt(page, 15);
  await expect(active(page)).toHaveText("Ready");
  await tilt(page, 35);
  await expect(active(page)).toHaveText("Right →");
  await page.getByRole("button", { name: "Drive" }).hover();
  await page.mouse.down();
  await expect(active(page)).toHaveText("Right → + Drive");
  await page.mouse.up();
  await page.getByRole("button", { name: "← Left" }).hover();
  await page.mouse.down();
  await expect(active(page)).toHaveText("← Left");
  await page.mouse.up();
  await expect(active(page)).toHaveText("Right →");
  await page.getByRole("button", { name: "Recenter" }).click();
  await tilt(page, 35);
  await expect(active(page)).toHaveText("Ready");
  await tilt(page, 5);
  await expect(active(page)).toHaveText("← Left");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await tilt(page, 35);
  await expect(active(page)).toHaveText("Ready");
  await expect(page.getByRole("button", { name: "Enable tilt" })).toBeVisible();
});

test("tilt can be switched off, and turning the screen calibrates again", async ({ page }) => {
  await allowTilt(page);
  await page.getByRole("button", { name: "Enable tilt" }).click();
  await tilt(page, 0);
  await tilt(page, 20);
  await expect(active(page)).toHaveText("Right →");
  await page.evaluate(() => {
    Object.defineProperty(screen.orientation, "angle", { value: 180, configurable: true });
  });
  await tilt(page, 20);
  await expect(active(page)).toHaveText("Ready");
  await tilt(page, 0);
  await expect(active(page)).toHaveText("Right →");
  await page.evaluate(() => {
    window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", {}));
  });
  await expect(active(page)).toHaveText("Right →");
  await page.getByRole("button", { name: "Disable tilt" }).click();
  await expect(active(page)).toHaveText("Ready");
});

test("denied, broken, missing and insecure motion keep the buttons usable @portable", async ({
  page,
}) => {
  const enable = page.getByRole("button", { name: "Enable tilt" });
  const answer = (value: string) =>
    page.evaluate((outcome) => {
      Reflect.set(window, "DeviceOrientationEvent", {
        requestPermission: async () => {
          if (outcome === "throw") {
            throw new Error("no gesture");
          }
          return outcome;
        },
      });
    }, value);
  await answer("denied");
  await enable.click();
  await expect(page.getByText("Motion denied. Use buttons.")).toBeVisible();
  await answer("throw");
  await enable.click();
  await expect(page.getByText("Motion unavailable. Use buttons.")).toBeVisible();
  await page.evaluate(() => Reflect.set(window, "DeviceOrientationEvent", undefined));
  await enable.click();
  await expect(page.getByText("Motion unavailable. Use buttons.")).toBeVisible();
  await page.evaluate(() => Object.defineProperty(window, "isSecureContext", { value: false }));
  await enable.click();
  await expect(page.getByText("Tilt needs HTTPS.")).toBeVisible();
  await page.getByRole("button", { name: "Drive" }).hover();
  await page.mouse.down();
  await expect(active(page)).toHaveText("Drive");
  await page.mouse.up();
  await expect(active(page)).toHaveText("Ready");
});

test("a sensor that never answers or falls silent releases the steering", async ({ page }) => {
  // From here on, time passes only when the test says so.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await allowTilt(page);
  const enable = page.getByRole("button", { name: "Enable tilt" });
  await enable.click();
  await expect(page.getByText("Hold steady")).toBeVisible();
  await page.clock.runFor(4100);
  await expect(page.getByText("No motion data. Use buttons.")).toBeVisible();
  await enable.click();
  await tilt(page, 0);
  await tilt(page, -20);
  await expect(active(page)).toHaveText("← Left");
  await tilt(page, null);
  await page.clock.runFor(1500);
  await expect(active(page)).toHaveText("← Left");
  await page.clock.runFor(1000);
  await expect(active(page)).toHaveText("Ready");
  await expect(page.getByText("No motion data. Use buttons.")).toBeVisible();
});

test("permission granted after the player left the page does not start tilt", async ({ page }) => {
  await page.evaluate(() => {
    Object.assign(DeviceOrientationEvent, {
      requestPermission: () => new Promise((resolve) => Reflect.set(window, "answer", resolve)),
    });
  });
  await page.getByRole("button", { name: "Enable tilt" }).click();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    (Reflect.get(window, "answer") as (value: string) => void)("granted");
  });
  await tilt(page, 0);
  await tilt(page, 35);
  await expect(active(page)).toHaveText("Ready");
  await expect(page.getByRole("button", { name: "Enable tilt" })).toBeEnabled();
});

test("two fingers, sliding, cancellation and switching to a button-only layout", async ({
  page,
}) => {
  const touch = await fingers(page);
  const held = page.locator(".pad .held");
  const left = await within(page, "← Left", 0);
  const right = await within(page, "Right →", 0);
  const brake = await within(page, "Brake", 0);
  const drive = await within(page, "Drive", 1);
  await touch.down(left);
  await touch.down(left, drive);
  await expect(held).toHaveText(["← Left", "Drive"]);
  await touch.move(right, drive);
  await expect(held).toHaveText(["Right →", "Drive"]);
  await touch.move(brake, drive);
  await expect(held).toHaveText(["Drive"]);
  await touch.cancel();
  await expect(held).toHaveCount(0);
  await page.getByLabel("Layout").selectOption("Adventure");
  await expect(page.getByText("Enable tilt")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Jump" })).toBeVisible();
});

test("one button held by two fingers stays held until both let go", async ({ page }) => {
  const touch = await fingers(page);
  const first = await within(page, "Drive", 0, 0.3);
  const second = await within(page, "Drive", 1, 0.7);
  await touch.down(first);
  await touch.down(first, second);
  await touch.up(first);
  await expect(active(page)).toHaveText("Drive");
  await touch.up();
  await expect(active(page)).toHaveText("Ready");
});

test("dual sticks hold movement and aim while pressing a button and release on cancellation", async ({
  page,
}) => {
  await page.setViewportSize(landscape);
  await page.getByLabel("Layout").selectOption("Dual sticks");
  const touch = await fingers(page);
  const move = await within(page, "Move", 0, 0.5, 0.1);
  const look = await within(page, "Look", 1, 0.9);
  const strike = await within(page, "Strike", 2);
  await touch.down(move, look);
  await expect(active(page)).toHaveText("0 -100 100 0");
  await touch.down(move, look, strike);
  await expect(active(page)).toHaveText("Strike + 0 -100 100 0");
  // A second finger on a stick must not take it over.
  await touch.down(move, look, strike, await within(page, "Move", 3));
  await expect(active(page)).toHaveText("Strike + 0 -100 100 0");
  await touch.cancel();
  await expect(active(page)).toHaveText("Ready");
});

test("mouse sticks follow outside the ring, ignore other buttons and recenter @portable", async ({
  page,
}) => {
  await page.setViewportSize(landscape);
  await page.getByLabel("Layout").selectOption("Dual sticks");
  const move = await within(page, "Move", 0);
  await page.mouse.move(move.x, move.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(move.x + 40, move.y);
  await expect(active(page)).toHaveText("Ready");
  await page.mouse.up({ button: "right" });
  await page.mouse.move(move.x, move.y);
  await page.mouse.down();
  await page.mouse.move(move.x + 300, move.y);
  await expect(active(page)).toHaveText("100 0 0 0");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(active(page)).toHaveText("Ready");
  await page.mouse.move(move.x + 200, move.y);
  await expect(active(page)).toHaveText("Ready");
  await page.mouse.up();
});

test("a keyboard or switch taps a button and a hidden page lets go @portable", async ({ page }) => {
  await active(page).evaluate((output) => {
    const seen: string[] = [];
    Reflect.set(window, "seen", seen);
    Object.defineProperty(output, "value", {
      set(value: string) {
        seen.push(value);
        output.textContent = value;
      },
    });
  });
  await page.getByRole("button", { name: "Drive" }).focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "seen") as string[]))
    .toEqual(["Drive", "Ready"]);
  await page.getByRole("button", { name: "Drive" }).hover();
  await page.mouse.down();
  await expect(active(page)).toHaveText("Drive");
  const announce = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await announce(false);
  await expect(active(page)).toHaveText("Drive");
  await announce(true);
  await expect(active(page)).toHaveText("Ready");
  await page.mouse.up();
});

test("a press vibrates once, and only where the layout asks for it", async ({ page }) => {
  await page.evaluate(() => {
    const calls: number[] = [];
    Reflect.set(window, "calls", calls);
    Object.defineProperty(navigator, "vibrate", { value: (ms: number) => calls.push(ms) > 0 });
  });
  const calls = () => page.evaluate(() => Reflect.get(window, "calls") as number[]);
  await page.getByRole("button", { name: "Brake" }).tap();
  await expect.poll(calls).toEqual([10]);
  await page.getByLabel("Layout").selectOption("Adventure");
  await page.getByRole("button", { name: "Jump" }).tap();
  expect(await calls()).toEqual([10]);
});

for (const viewport of [portrait, landscape, { width: 320, height: 568 }]) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`every layout is accessible, on screen and thumb-sized at ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const layout of ["Driving", "Adventure", "Dual sticks"]) {
      await page.getByLabel("Layout").selectOption(layout);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
      for (const control of await page.locator(".pad > *").all()) {
        await expect(control).toBeInViewport({ ratio: 0.99 });
        const box = await control.boundingBox();
        expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
      }
    }
  });
}
