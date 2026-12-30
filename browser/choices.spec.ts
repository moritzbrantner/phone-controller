import { AxeBuilder } from "@axe-core/playwright";

import { expect, type Page, test } from "./support.js";

const seat = (page: Page, id: number) => page.getByRole("region", { name: `Player ${id}` });
const invite = async (page: Page, id: number) =>
  (await seat(page, id).getByRole("link", { name: "Open hand" }).getAttribute("href"))!;
const cards = (phone: Page) => phone.getByRole("button", { name: /^Play / });

test.beforeEach(async ({ page }) => {
  await page.goto("/demo/cards.html");
});

test("each phone sees its own hand, the table sees none, and one trick is played @portable", async ({
  page,
  device,
}) => {
  const one = await device(await invite(page, 1));
  await expect(cards(one)).toHaveCount(5);
  await expect(cards(one).first()).toBeDisabled();
  const two = await device(await invite(page, 2));
  await expect(cards(two)).toHaveCount(5);
  await expect(cards(one).first()).toBeEnabled();
  const hands = await Promise.all([one, two].map((phone) => cards(phone).allTextContents()));
  expect(new Set(hands.flat()).size).toBe(10);
  await cards(one).first().click();
  await expect(seat(page, 1)).toContainText("Has chosen");
  await expect(seat(page, 1).locator(".card")).toHaveText("");
  await expect(cards(one)).toHaveCount(4);
  await expect(cards(one).first()).toBeDisabled();
  await cards(two).last().click();
  await expect(page.getByRole("heading")).toHaveText(/^Player [12] takes it$/);
  await expect(seat(page, 1).locator(".card")).toHaveText(hands[0]![0]!);
  await expect(cards(two).first()).toBeEnabled();
  const { violations } = await new AxeBuilder({ page: one }).analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`)).toEqual([]);
});

test("a lost phone clears its hand and frees the seat for a new code", async ({ page, device }) => {
  const first = await invite(page, 1);
  const phone = await device(first);
  await expect(cards(phone)).toHaveCount(5);
  // The back/forward cache restores a page as it was left, so leaving must already clear it.
  await phone.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(cards(phone)).toHaveCount(0);
  await expect(phone.getByRole("status")).toContainText("Disconnected");
  await expect(seat(page, 1).getByRole("link", { name: "Open hand" })).not.toHaveAttribute(
    "href",
    first,
  );
  const next = await device(await invite(page, 1));
  await expect(cards(next)).toHaveCount(5);
});

/** Talks to one side with raw messages, as a buggy or hostile peer would. */
async function impostor(phone: Page, code: string, messages: unknown[]) {
  await phone.evaluate(
    async ({ code, messages }) => {
      const url = "/web/session.js";
      const { PeerSession } = (await import(url)) as typeof import("../web/session.js");
      const peer = new PeerSession({ apiBase: location.origin });
      peer.addEventListener("channel-open", (event) => {
        if ((event as CustomEvent<{ kind: string }>).detail.kind === "reliable") {
          for (const message of messages) {
            peer.sendReliable(message);
          }
        }
      });
      await peer.join(code);
    },
    { code, messages },
  );
}

test("a device that is not a hand of cards cannot take the seat", async ({ page, device }) => {
  const first = await invite(page, 2);
  const phone = await device("/demo/index.html");
  await impostor(phone, new URL(first).searchParams.get("pad")!, ["controller/1"]);
  await expect(seat(page, 2).getByRole("link", { name: "Open hand" })).not.toHaveAttribute(
    "href",
    first,
  );
});

test("answers for other revisions, disabled cards and unknown indexes change nothing", async ({
  page,
  device,
}) => {
  const phone = await device("/demo/index.html");
  const answer = (revision: number, index: number) => ({ type: "choose/1", revision, index });
  await impostor(phone, new URL(await invite(page, 1)).searchParams.get("pad")!, [
    "choices/1",
    answer(1, 0),
    answer(99, 0),
    answer(1, 99),
    { type: "layout/1" },
  ]);
  await expect(seat(page, 1)).toContainText("Choosing…");
  await expect(seat(page, 1)).not.toContainText("Has chosen");
});

test("a phone hangs up on anything but a valid sheet or layout", async ({ page, device }) => {
  for (const [path, greeting] of [
    ["/demo/cards.html", "choices/1"],
    ["/demo/arena.html", "controller/1"],
  ] as const) {
    const code = await page.evaluate(async (expected) => {
      const url = "/web/session.js";
      const { PeerSession } = (await import(url)) as typeof import("../web/session.js");
      const peer = new PeerSession({ apiBase: location.origin });
      peer.addEventListener("reliable", (event) => {
        if ((event as CustomEvent<unknown>).detail === expected) {
          peer.sendReliable({ type: "layout/9", player: 1 });
        }
      });
      await peer.host();
      return peer.displayCode!;
    }, greeting);
    const phone = await device(`${path}?pad=${code}&player=1`);
    await expect(phone.getByRole("status")).toContainText("Disconnected");
  }
});

test("the display hangs up on a phone with another greeting", async ({ page, device }) => {
  await page.goto("/demo/arena.html");
  await seat(page, 1).getByRole("button", { name: "Join" }).click();
  const link = seat(page, 1).getByRole("link", { name: "Open controller" });
  const code = new URL((await link.getAttribute("href"))!).searchParams.get("pad")!;
  const phone = await device("/demo/index.html");
  await impostor(phone, code, [{ type: "pad/1", seq: 1, held: [0] }]);
  await expect(seat(page, 1)).toContainText("Phone left");
});

test("a table that nobody joins can be closed, and late sheets go nowhere", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const url = "/web/phone-choices.js";
    const { pairChoices } = (await import(url)) as typeof import("../web/phone-choices.js");
    let invited = 0;
    const seat = pairChoices({
      apiBase: location.origin,
      player: 1,
      invite: () => invited++,
      connected() {},
      lost: () => invited--,
      choose() {},
    });
    seat.publish({ status: "", hint: "", items: [] });
    seat.close();
    seat.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return invited;
  });
  expect(result).toBe(0);
});

test("the hosted rooms are the default for hands of cards", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.evaluate(async () => {
    const url = "/web/phone-choices.js";
    const { pairChoices, receiveChoices } = (await import(
      url
    )) as typeof import("../web/phone-choices.js");
    const nothing = () => {};
    pairChoices({ player: 1, invite: nothing, connected: nothing, lost: nothing, choose: nothing });
    receiveChoices("0000-0000-0000", nothing, nothing);
  });
  // On http, "hosted" means port 8787 of the same computer.
  await expect
    .poll(() => asked.filter((url) => url.startsWith("http://localhost:8787/")).toSorted())
    .toEqual(["http://localhost:8787/rooms", "http://localhost:8787/rooms/0000-0000-0000/join"]);
});
