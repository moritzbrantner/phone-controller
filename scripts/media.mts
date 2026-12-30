// Records the pictures and films in docs/media from the running demos:
//   node scripts/media.mts [pad|sticks|trial|arena|cards|arena-film|trial-film ...]
// Films need ffmpeg. Every phone is a separate browser context paired over WebRTC, driven by real touch events.
import { execFileSync } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { type Browser, chromium, type Page } from "@playwright/test";

import { startServer } from "./dev-server.mts";

const out = process.env["MEDIA_DIR"] ?? "docs/media";
const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function touchscreen(page: Page) {
  const client = await page.context().newCDPSession(page);
  const send =
    (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel") =>
    async (...points: { x: number; y: number; id: number }[]) => {
      await client.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    };
  return { down: send("touchStart"), move: send("touchMove"), up: send("touchEnd") };
}

async function spot(page: Page, name: string, id: number, x = 0.5, y = 0.5) {
  const target = page
    .getByRole("button", { name, exact: true })
    .or(page.getByRole("group", { name, exact: true }));
  const box = await target.boundingBox();
  if (!box) {
    throw new Error(name + " is not on screen");
  }
  return { x: box.x + box.width * x, y: box.y + box.height * y, id };
}

type Film = { page: Page; started: number };
const films: Film[] = [];

async function open(
  browser: Browser,
  url: string,
  viewport: { width: number; height: number },
  film = false,
) {
  const phone = viewport === portrait || viewport === landscape;
  const context = await browser.newContext({
    viewport,
    hasTouch: phone,
    deviceScaleFactor: phone && !film ? 2 : 1,
    ...(film ? { recordVideo: { dir: "reports/film", size: viewport } } : {}),
  });
  const started = Date.now();
  const page = await context.newPage();
  if (film) {
    films.push({ page, started });
  }
  await page.goto(url);
  return page;
}

/** Joins the display and its phones into one film that starts at the same moment in each. */
async function edit(name: string, begin: number, filter: string) {
  const length = (Date.now() - begin) / 1000;
  const reels = films.splice(0);
  const inputs: string[] = [];
  for (const [index, { page, started }] of reels.entries()) {
    await page.context().close();
    const path = `reports/film/${name}-${index}.webm`;
    await page.video()?.saveAs(path);
    inputs.push("-ss", String((begin - started) / 1000), "-i", path);
  }
  const encode = (...args: string[]) =>
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "inherit" });
  const film = join(out, name + ".mp4");
  const h264 = ["-c:v", "libx264", "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
  encode(
    ...inputs,
    "-filter_complex",
    filter,
    "-map",
    "[film]",
    "-t",
    String(length),
    ...h264,
    film,
  );
  const loop = ["-vf", "fps=12,scale=960:-2:flags=lanczos", "-loop", "0", "-quality", "60"];
  encode("-i", film, ...loop, join(out, name + ".webp"));
}
const shot = (page: Page, name: string) => page.screenshot({ path: join(out, name + ".png") });

const stills: Record<string, (browser: Browser, origin: string) => Promise<void>> = {
  async pad(browser, origin) {
    const page = await open(browser, origin, portrait);
    const touch = await touchscreen(page);
    await touch.down(await spot(page, "Drive", 0), await spot(page, "← Left", 1));
    await shot(page, "pad-portrait");
  },
  async sticks(browser, origin) {
    const page = await open(browser, origin, landscape);
    await page.getByLabel("Layout").selectOption("Dual sticks");
    const touch = await touchscreen(page);
    await touch.down(await spot(page, "Move", 0, 0.68, 0.3), await spot(page, "Look", 1, 0.3, 0.6));
    await shot(page, "pad-sticks");
  },
  async trial(browser, origin) {
    const display = await open(browser, origin + "/demo/trial.html", { width: 1280, height: 720 });
    await display.getByRole("combobox", { name: "Players" }).selectOption("4");
    const phones: Page[] = [];
    for (const player of [3, 4]) {
      await display.getByRole("button", { name: `Player ${player} · Pair phone` }).click();
      const link = display.getByRole("link", { name: "Open controller" });
      const invite = await link.getAttribute("href");
      if (player === 3) {
        await shot(display, "trial-pairing");
      }
      const phone = await open(browser, invite ?? "", portrait);
      await phone.getByText(`Player ${player}`).waitFor();
      phones.push(phone);
    }
    await display.getByRole("button", { name: "Start together" }).click();
    for (const key of ["w", "ArrowUp"]) {
      await display.keyboard.down(key);
    }
    for (const phone of phones) {
      await (await touchscreen(phone)).down(await spot(phone, "Drive", 0));
    }
    await pause(1500);
    await shot(display, "trial-race");
    const [third] = phones;
    if (third) {
      await shot(third, "phone-paired");
    }
  },
  async arena(browser, origin) {
    const display = await open(browser, origin + "/demo/arena.html", { width: 1280, height: 720 });
    for (const player of [1, 2]) {
      const seat = display.getByRole("region", { name: `Player ${player}` });
      await seat.getByRole("button", { name: "Join" }).click();
      const invite = await seat.getByRole("link").getAttribute("href");
      const phone = await open(browser, invite ?? "", landscape);
      await phone.getByText(`Player ${player}`).waitFor();
      const touch = await touchscreen(phone);
      await touch.down(
        await spot(phone, "Move", 0, player === 1 ? 0.85 : 0.2, 0.3),
        await spot(phone, player === 1 ? "Boost" : "Pulse", 1),
      );
    }
    await display
      .getByRole("region", { name: "Player 3" })
      .getByRole("button", { name: "Join" })
      .click();
    await display.getByRole("link").waitFor();
    await shot(display, "arena");
  },
  async cards(browser, origin) {
    const display = await open(browser, origin + "/demo/cards.html", { width: 1280, height: 720 });
    const hands: Page[] = [];
    for (const player of [1, 2]) {
      const seat = display.getByRole("region", { name: `Player ${player}` });
      const invite = await seat.getByRole("link").getAttribute("href");
      hands.push(await open(browser, invite ?? "", portrait));
    }
    const [one, two] = hands as [Page, Page];
    await one.getByRole("button", { name: /^Play/ }).nth(2).click();
    await display.getByText("Has chosen").waitFor();
    await shot(display, "cards-table");
    await shot(two, "cards-hand");
  },
};

const shows: typeof stills = {
  /** Two ships, four sticks: the display above, both phones below. */
  async "arena-film"(browser, origin) {
    const size = { width: 1280, height: 720 };
    const display = await open(browser, origin + "/demo/arena.html", size, true);
    const pilots: ((time: number) => Promise<void>)[] = [];
    const begin = Date.now();
    for (const player of [1, 2]) {
      const seat = display.getByRole("region", { name: `Player ${player}` });
      await seat.getByRole("button", { name: "Join" }).click();
      const invite = await seat.getByRole("link").getAttribute("href");
      await pause(900);
      const phone = await open(browser, invite ?? "", landscape, true);
      await phone.getByText(`Player ${player}`).waitFor();
      const touch = await touchscreen(phone);
      const boost = await spot(phone, player === 1 ? "Boost" : "Pulse", 1);
      await touch.down(await spot(phone, "Move", 0));
      pilots.push(async (time) => {
        const angle = time * (player === 1 ? 1.6 : -1.1) + player * 2;
        const x = 0.5 + Math.cos(angle) * 0.27;
        const y = 0.5 + Math.sin(angle * 1.4) * 0.27;
        const stick = await spot(phone, "Move", 0, x, y);
        const pressing = Math.sin(time * 2.2 + player) > 0.45;
        await touch.move(...(pressing ? [stick, boost] : [stick]));
      });
    }
    const start = Date.now();
    while (Date.now() - start < 9000) {
      const time = (Date.now() - start) / 1000;
      await Promise.all(pilots.map((pilot) => pilot(time)));
    }
    const phones =
      "[1]tpad=start_mode=add:color=0x101721:start_duration=GAP1,scale=636:-2,pad=640:300:2:3[a];";
    const [, first, second] = films;
    const gap = (film: Film | undefined) => String(((film?.started ?? begin) - begin) / 1000);
    const one = phones.replace("GAP1", gap(first));
    const two = phones.replace("[1]", "[2]").replace("[a]", "[b]").replace("GAP1", gap(second));
    for (const film of [first, second]) {
      if (film) {
        film.started = begin;
      }
    }
    await edit("arena", begin, `${one}${two}[a][b]hstack[p];[0][p]vstack[film]`);
  },
  /** One lap against each other, steered by touch, with both phones beside the display. */
  async "trial-film"(browser, origin) {
    const size = { width: 1280, height: 720 };
    const display = await open(browser, origin + "/demo/trial.html", size, true);
    const drivers: ((time: number) => Promise<void>)[] = [];
    for (const player of [1, 2]) {
      await display.getByRole("button", { name: `Player ${player} · Pair phone` }).click();
      const link = display.getByRole("link", { name: "Open controller" });
      const phone = await open(browser, (await link.getAttribute("href")) ?? "", portrait, true);
      await phone.getByText(`Player ${player}`).waitFor();
      const touch = await touchscreen(phone);
      const drive = await spot(phone, "Drive", 0);
      const left = await spot(phone, "← Left", 1);
      const right = await spot(phone, "Right →", 1);
      const view = display.frames().find((frame) => frame.url().endsWith(`seat=${player}`));
      let steering = 0;
      let driving = true;
      let touching = true;
      drivers.push(async (time) => {
        const next =
          (await view?.evaluate(() => (Reflect.get(window, "advice") as () => number)())) ?? 0;
        // The second driver lifts off now and then, so the lap has a winner.
        const gas = player === 1 || time % 2 < 1.7;
        if (next !== steering || gas !== driving) {
          steering = next;
          driving = gas;
          const turn = steering < 0 ? [left] : [right];
          if (touching) {
            await touch.up();
          }
          const fingers = [...(driving ? [drive] : []), ...(steering === 0 ? [] : turn)];
          touching = fingers.length > 0;
          if (touching) {
            await touch.down(...fingers);
          }
        }
      });
      await touch.down(drive);
    }
    const begin = Date.now();
    await pause(700);
    await display.getByRole("button", { name: "Start together" }).click();
    const start = Date.now();
    while (Date.now() - start < 20_000) {
      const time = (Date.now() - start) / 1000;
      await Promise.all(drivers.map((driver) => driver(time)));
      await pause(8);
      if (await display.getByRole("button", { name: "Round over" }).isVisible()) {
        break;
      }
    }
    await pause(1500);
    const phone = (index: number) => `[${index}]scale=-2:720[p${index}];`;
    await edit("trial", begin, `${phone(1)}${phone(2)}[0][p1][p2]hstack=3[film]`);
  },
};
Object.assign(stills, shows);

const wanted = process.argv.slice(2);
await mkdir(out, { recursive: true });
const server = await startServer();
await rm("reports/film", { recursive: true, force: true });
const browser = await chromium.launch();
try {
  for (const [name, still] of Object.entries(stills)) {
    if (wanted.length === 0 || wanted.includes(name)) {
      await still(browser, server.origin);
      // Every open page keeps drawing and would slow the next one down.
      await Promise.all(browser.contexts().map((context) => context.close()));
    }
  }
} finally {
  await browser.close();
  await server.close();
}
