import { AxeBuilder } from "@axe-core/playwright";

import { expect, fingers, landscape, test, within } from "./support.js";

test("a phone joins the shared world, flies its ship and frees the seat on leaving", async ({
  page,
  device,
}) => {
  await page.goto("/demo/arena.html");
  const seat = page.getByRole("region", { name: "Player 2" });
  await seat.getByRole("button", { name: "Join" }).click();
  const link = seat.getByRole("link", { name: "Open controller" });
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
  const phone = await device((await link.getAttribute("href"))!, landscape);
  await expect(seat).toContainText("Playing");
  await expect(phone.getByRole("status")).toHaveText("Player 2");
  const color = () =>
    page.getByRole("img", { name: "Arena" }).evaluate((canvas: HTMLCanvasElement) => {
      // Ship 2 starts at two fifths of the width. Read whether it is still there.
      const [red] = canvas.getContext("2d")!.getImageData(384, 270, 1, 1).data;
      return red! > 200;
    });
  await expect.poll(color).toBe(true);
  const touch = await fingers(phone);
  await touch.down(await within(phone, "Move", 0, 0.9), await within(phone, "Boost", 1));
  await expect.poll(color).toBe(false);
  await touch.up();
  await phone.goto("about:blank");
  await expect(seat).toContainText("Phone left");
  await expect(seat.getByRole("button", { name: "Join" })).toBeVisible();
});
