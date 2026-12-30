import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";

import { startServer } from "../scripts/dev-server.mts";

export { expect, type Page } from "@playwright/test";

export const portrait = { width: 390, height: 844 };
export const landscape = { width: 844, height: 390 };

type Fixtures = {
  /** Opens a page in a browser context of its own, as a separate phone would. */
  device: (path: string, viewport?: { width: number; height: number }) => Promise<Page>;
};
type Shared = { server: Awaited<ReturnType<typeof startServer>> };

const recording = process.env["COVERAGE_DIR"];

/** Every worker owns its server and every test its pages and rooms. Nothing leaves this computer. */
export const test = base.extend<Fixtures, Shared>({
  server: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads fixture names from this pattern.
    async ({}, use) => {
      const server = await startServer();
      await use(server);
      await server.close();
    },
    { scope: "worker" },
  ],
  baseURL: async ({ server }, use) => {
    await use(server.origin);
  },
  context: async ({ context, server }, use) => {
    await context.route(
      (url) => url.origin !== server.origin,
      (route) => route.abort(),
    );
    await use(context);
  },
  page: async ({ page, browserName }, use, info) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    const stop = await cover(page, browserName, info.testId);
    await use(page);
    await stop();
    expect(errors).toEqual([]);
  },
  device: async ({ browser, browserName, server }, use, info) => {
    const open: { context: BrowserContext; stop: () => Promise<void> }[] = [];
    await use(async (path, viewport = portrait) => {
      const context = await browser.newContext({
        baseURL: server.origin,
        viewport,
        hasTouch: true,
      });
      const page = await context.newPage();
      const stop = await cover(page, browserName, `${info.testId}-${open.length}`);
      open.push({ context, stop });
      await page.goto(path);
      return page;
    });
    for (const { context, stop } of open) {
      await stop();
      await context.close();
    }
  },
});

/** Saves V8's raw ranges. The served files keep the source's offsets, so no source map is needed. */
async function cover(page: Page, browserName: string, id: string) {
  if (!recording || browserName !== "chromium") {
    return async () => {};
  }
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  return async () => {
    if (page.isClosed()) {
      return;
    }
    const result = await page.coverage.stopJSCoverage();
    await mkdir(recording, { recursive: true });
    const entries = result.map(({ url, functions }) => ({ url, functions }));
    await writeFile(join(recording, `browser-${id}.json`), JSON.stringify({ result: entries }));
  };
}

/** The held buttons as the test page reports them. */
export const active = (page: Page) => page.getByLabel("Active buttons");

export async function allowTilt(page: Page) {
  await page.evaluate(() => {
    Object.assign(DeviceOrientationEvent, { requestPermission: async () => "granted" });
  });
}

/**
 * Holds the phone at an angle. Like a real sensor it keeps reporting, so a slow computer cannot make
 * the pad believe that the sensor died. `null` stops the reports.
 */
export async function tilt(page: Page, gamma: number | null) {
  await page.evaluate((value) => {
    clearInterval(Number(Reflect.get(window, "sensor") ?? 0));
    if (value === null) {
      return;
    }
    const report = () =>
      window.dispatchEvent(
        new DeviceOrientationEvent("deviceorientation", { beta: 0, gamma: value }),
      );
    report();
    Reflect.set(window, "sensor", setInterval(report, 100));
  }, gamma);
}

type Point = { x: number; y: number; id: number };

/** Real multi-touch, which only Chromium can simulate. */
export async function fingers(page: Page) {
  const client = await page.context().newCDPSession(page);
  const send =
    (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel") =>
    async (...touchPoints: Point[]) => {
      await client.send("Input.dispatchTouchEvent", { type, touchPoints });
    };
  return {
    down: send("touchStart"),
    move: send("touchMove"),
    up: send("touchEnd"),
    cancel: send("touchCancel"),
  };
}

/** A point inside a button or stick, as fractions of its size. */
export async function within(page: Page, name: string, id: number, x = 0.5, y = 0.5) {
  const target = page
    .getByRole("button", { name, exact: true })
    .or(page.getByRole("group", { name, exact: true }));
  const box = await target.boundingBox();
  if (!box) {
    throw new Error(name + " is not visible");
  }
  return { x: box.x + box.width * x, y: box.y + box.height * y, id };
}
