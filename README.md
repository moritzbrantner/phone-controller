# Phone controller

Turns phones into gamepads and private displays for local multiplayer in the browser. Players scan a QR code. Nothing is installed, and their inputs travel straight from the phone to the game over WebRTC.

![Two phones race a lap against each other on a split screen](docs/media/trial.webp)

| Shared world, dual sticks                        | Pairing                                                          | Private hand                                        |
| ------------------------------------------------ | ---------------------------------------------------------------- | --------------------------------------------------- |
| ![Two ships in one arena](docs/media/arena.webp) | ![A QR code over the split screen](docs/media/trial-pairing.png) | ![Five cards on a phone](docs/media/cards-hand.png) |

- **Buttons, two analog sticks and tilt steering**, with real multi-touch and sliding between steering buttons.
- **Nothing gets stuck.** A phone that falls silent lets go of everything within a second. A lost packet does not hold up newer stick positions.
- **Short interruptions heal.** The seat survives 8 seconds without a connection, and taps made meanwhile do not replay.
- **The screen stays on** while a phone is connected, where the browser supports it.
- **Private hands stay private.** The shared display never needs to know what a phone shows.
- **No runtime dependencies.** The phone side of a game is about 9 kB compressed.

## Try it

You need Bun and Node 24.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run dev
```

Open <http://localhost:8787>. The test page runs the controls on their own. The arena, the time trial and the card game pair with a phone. Follow **Open controller** to use a second window as the phone.

To use an Android phone over USB, run `adb reverse tcp:8787 tcp:8787` and scan the code. Tilt and the screen lock need HTTPS or localhost, so a plain address on your network gives you buttons and sticks only.

## Use it in a game

Pin this repository at a full commit in your Bun dependencies as `@moritzbrantner/phone-controller`. It exports TypeScript source for bundlers. Use the same version on both devices.

| Your game               | Import                                                      | Working example                |
| ----------------------- | ----------------------------------------------------------- | ------------------------------ |
| Shared world or co-op   | `pairController`, `playController` from `/phone-controller` | [demo/arena.ts](demo/arena.ts) |
| Independent time trials | `splitScreen` from `/split-screen`                          | [demo/trial.ts](demo/trial.ts) |
| Private hands           | `pairChoices`, `receiveChoices` from `/phone-choices`       | [demo/cards.ts](demo/cards.ts) |
| Hiding a private screen | `privateDisplay` from `/private-display`                    | below                          |

The game and the controller can share one page. The phone opens it with a `pad` parameter:

```ts
import {
  controllerEndpoint,
  inviteQr,
  pairController,
  playController,
} from "@moritzbrantner/phone-controller/phone-controller";

import "@moritzbrantner/phone-controller/split-screen.css";

const apiBase = controllerEndpoint();
const code = new URL(location.href).searchParams.get("pad");
if (code !== null) {
  document.body.className = "controller";
  playController(document.body, apiBase, code);
} else {
  const close = pairController({
    apiBase,
    player: 1,
    buttons: [
      { action: "left", label: "Left" },
      { action: "right", label: "Right" },
      { action: "drive", label: "Drive" },
      { action: "brake", label: "Brake" },
    ],
    tilt: { left: "left", right: "right" },
    haptics: true,
    invite: (url) => invitation.replaceChildren(inviteQr(url)),
    connected: () => invitation.replaceChildren(),
    edge: (action, down) => game.input(1, action, down),
    link: (live) => game.showReconnecting(1, !live),
    lost: () => game.pause(),
  });
  game.onExit(close);
}
```

- Give each seat 1 to 16 distinct actions with short labels. `tilt`, `sticks`, `haptics` and `link` are optional.
- `sticks(axes)` adds two touch sticks: move x, move y, look x, look y, from -100 to 100. Right and down are positive.
- When the link drops, inputs are released first and `link(false)` follows. `link(true)` means it healed, `lost` that it did not.
- Pair again with a fresh code after a loss. A code works once.

### Split screen

Provide a same-origin page, buttons with two keyboard shortcuts each, and a reader that returns null while loading, then a status and finally a result. The lowest time wins, and a loss ranks after any finish. Set `maxPlayers` to 3 or 4 after measuring your game. The extra seats need phones.

The embedded game sets `window.splitWaiting = true` before it starts when it is framed with a `seat` parameter. It loads and draws while paused and advances only when released. Isolate saves and shared gamepad polling. Input arrives as key events on its canvas.

For a game without a bundler, run `node scripts/stage-split.mts GAME_WEB_DIR OUT_DIR` from a verified archive of this repository. Supply `split.html`, which loads `./split-screen.css` and `./split.js`, and `split.ts`, which imports `./split-screen.js`.

### Private hands

Publish a fresh sheet per player every turn. The phone can answer once, with an enabled item of the current revision. Validate the move in the game, remove private content in `clear`, and keep the shared display free of secrets. Anyone with an unused invitation can claim that seat, so ask for a game-level identity before you restore a hand.

For a player page with its own authenticated connection, create one `privateDisplay()` per view, subscribe to it, and hide the private part while `covered()` is true. Offer `cover()` and `reveal()`. Leaving the page covers the view until the player reveals it. This is visual privacy only.

## Pairing

The [setup service](https://github.com/moritzbrantner/multiplayer-setup-service) introduces the two devices and never sees an input. HTTPS games use https://moenarch.com and must have an allowed origin. HTTP development uses port 8787 on the game's host. Networks that isolate their devices can prevent a connection, because this mode has no TURN fallback.

## Quality

[docs/verification.md](docs/verification.md) lists the gates, [docs/protocol.md](docs/protocol.md) the messages and their guarantees, and [AGENTS.md](AGENTS.md) the rules for changing them.

Chromium, Firefox and WebKit run in CI. Multi-touch and tilt are simulated there, and only in Chromium. Try real phones before a release.

![A Pixel 3a steers a ship over the local network](docs/media/real-phone.webp)

The right half is the screen of a Pixel 3a, recorded by `node scripts/phone.mts`. The script moves the stick, so it looks choppier than a thumb.
