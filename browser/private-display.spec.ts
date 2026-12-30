import { expect, test } from "./support.js";

test("a real page covers itself when hidden and reveals only on request @portable", async ({
  page,
}) => {
  await page.goto("/demo/index.html");
  const covered = await page.evaluate(async () => {
    const url = "/web/private-display.js";
    const { privateDisplay } = (await import(url)) as typeof import("../web/private-display.js");
    const view = privateDisplay();
    const seen: boolean[] = [];
    const stop = view.subscribe(() => seen.push(view.covered()));
    const hide = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    hide(true);
    view.reveal();
    hide(false);
    view.reveal();
    window.dispatchEvent(new Event("pagehide"));
    stop();
    return seen;
  });
  expect(covered).toEqual([true, false, true]);
});
