import { expect, test, type Page } from "@playwright/test";
import { basename, resolve } from "node:path";

test.use({ hasTouch: true, viewport: { width: 390, height: 740 } });

test.beforeEach(async ({ page }) => {
  await page.route("https://controller.test/**", route => {
    const file = basename(new URL(route.request().url()).pathname);
    return route.fulfill({ path: resolve("dist", file || "index.html") });
  });
  await page.goto("https://controller.test/");
});

async function enableTilt(page: Page) {
  await page.evaluate(() => {
    Object.assign(DeviceOrientationEvent, { requestPermission: async () => "granted" });
  });
  await page.getByText("Enable tilt").click();
  await expect(page.getByText("Disable tilt")).toBeVisible();
}

async function tilt(page: Page, gamma: number) {
  await page.evaluate(value => {
    window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { beta: 0, gamma: value }));
  }, gamma);
}

test("calibrate, steer with throttle, override by touch, recenter and release on blur", async ({ page }) => {
  await enableTilt(page);
  await tilt(page, 15);
  const output = page.locator("output");
  await expect(output).toHaveText("Ready");
  await tilt(page, 35);
  await expect(output).toHaveText("Right →");
  const drive = page.getByText("Drive", { exact: true });
  await drive.hover();
  await page.mouse.down();
  await expect(output).toHaveText("Drive + Right →");
  await page.mouse.up();
  await page.locator(".pad button").first().hover();
  await page.mouse.down();
  await expect(output).toHaveText("← Left");
  await page.mouse.up();
  await expect(output).toHaveText("Right →");
  await page.getByText("Recenter").click();
  await tilt(page, 35);
  await expect(output).toHaveText("Ready");
  await tilt(page, 5);
  await expect(output).toHaveText("← Left");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await tilt(page, 35);
  await expect(output).toHaveText("Ready");
  await expect(page.getByText("Enable tilt")).toBeVisible();
});

test("permissions are opt-in, denial keeps buttons usable and stale sensors release steering", async ({ page }) => {
  await page.evaluate(() => {
    Object.assign(DeviceOrientationEvent, { requestPermission: async () => "denied" });
  });
  await tilt(page, 35);
  await expect(page.locator("output")).toHaveText("Ready");
  await page.getByText("Enable tilt").click();
  await expect(page.getByText("Motion denied. Use buttons.")).toBeVisible();
  await page.locator(".pad button").last().hover();
  await page.mouse.down();
  await expect(page.locator("output")).toHaveText("Drive");
  await page.mouse.up();
  await enableTilt(page);
  await tilt(page, 0);
  await tilt(page, -20);
  await expect(page.locator("output")).toHaveText("← Left");
  await expect(page.locator("output")).toHaveText("Ready");
  await expect(page.getByText("No motion data. Use buttons.")).toBeVisible();
});

test("two fingers, sliding, cancellation and switching to a button-only layout", async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  const boxes = await page.locator(".pad button").evaluateAll(buttons => buttons.map(button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }));
  const touch = (type: "touchStart" | "touchMove" | "touchCancel", ...indexes: number[]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints: indexes.map((index, id) => ({ ...boxes[index], id })) });
  const held = page.locator(".pad .held");
  await touch("touchStart", 0);
  await touch("touchStart", 0, 3);
  await expect(held).toHaveText(["← Left", "Drive"]);
  await touch("touchMove", 1, 3);
  await expect(held).toHaveText(["Right →", "Drive"]);
  await touch("touchMove", 2, 3);
  await expect(held).toHaveText(["Drive"]);
  await touch("touchCancel");
  await expect(held).toHaveCount(0);
  await page.getByLabel("Layout").selectOption("Adventure");
  await expect(page.getByText("Enable tilt")).toHaveCount(0);
  await expect(page.getByText("Jump")).toBeVisible();
});

test("dual sticks hold movement and aim while pressing a button and release on cancellation", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByLabel("Layout").selectOption("Dual sticks");
  const client = await page.context().newCDPSession(page);
  const points = await page.locator(".thumbstick").evaluateAll(nodes => nodes.map((node, id) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x: x + width * (id ? 0.9 : 0.5), y: y + height * (id ? 0.5 : 0.1), id };
  }));
  const strike = await page.getByText("Strike", { exact: true }).boundingBox();
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points });
  await expect(page.locator("output")).toHaveText("0 -100 100 0");
  await client.send("Input.dispatchTouchEvent", { type: "touchStart",
    touchPoints: [...points, { x: strike!.x + 12, y: strike!.y + 12, id: 2 }] });
  await expect(page.locator("output")).toHaveText("Strike + 0 -100 100 0");
  await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await expect(page.locator("output")).toHaveText("Ready");
});
