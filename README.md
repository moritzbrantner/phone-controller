# Phone controller

A browser gamepad for local multiplayer. The display owns the simulation and the inputs for each seat. Players scan a QR code and use a phone browser. No app installation or motion permission is needed for buttons.

## Try the buttons and tilt

Run `bun install --frozen-lockfile --ignore-scripts` and `bun run check` with Bun and Node 24. Serve `dist/` over HTTPS to a phone or use localhost on the same device. The test page runs the same pad as a paired game, entirely locally. Try Driving, then Adventure to check a different layout. Hold Drive while steering. Slide between the two steering buttons, or choose **Enable tilt** while holding the phone comfortably. **Recenter** sets the next reading as neutral.

Tilt uses browser device orientation, which can combine multiple sensors. Enablement is per connection. The phone measures screen-relative roll locally, engages a direction at 12 degrees and releases it within 6 degrees. Turning the screen recalibrates. Touch steering overrides tilt. Loss of focus or stale readings stop tilt. Availability depends on browser, orientation sensors, permissions and HTTPS. On devices that stop sending samples while still, sustained tilt may time out. For tilt, only the resulting button indices cross the connection.

## Use it in a game

Pin the Git repository at a full commit in your Bun dependencies as `@moritzbrantner/phone-controller`. The package exports TypeScript source for bundlers. Use the same version on both devices.

- **Shared world or co-op** — import `pairController`, `playController`, `inviteQr` and `controllerEndpoint` from `@moritzbrantner/phone-controller/phone-controller`. Pair once per seat. Map its edges into your input runtime. Keep teams, combat and cameras in the game.
- **Independent time trials** — use `splitScreen` from `@moritzbrantner/phone-controller/split-screen`. Provide a same-origin scenario URL, buttons with two keyboard shortcuts apiece, and a view reader returning null while loading or a status and optional result. The smallest finish time wins. A loss ranks after any finish. Start with two seats. Set `maxPlayers` to 3 or 4 after measuring your game. Extra seats need phones.
- **Private hands** — use `pairChoices` and `receiveChoices` from `@moritzbrantner/phone-controller/phone-choices`. Publish a fresh sheet per player every turn. The receiver can answer once with an enabled index from the current revision. Validate the move in the game, clear private UI on disconnect, and keep the shared display free of secrets. Anyone with an unused invite may claim that seat. Require game-level identity before restoring a private hand.

A continuous controller can share the game page with its host. The host supplies the following callbacks and the phone loads only the controller route.

```ts
import { controllerEndpoint, inviteQr, pairController, playController } from "@moritzbrantner/phone-controller/phone-controller";
import "@moritzbrantner/phone-controller/split-screen.css";

const apiBase = controllerEndpoint();
const code = new URL(location.href).searchParams.get("pad");
if (code !== null) {
  document.body.className = "controller";
  playController(document.body, apiBase, code);
} else {
  const close = pairController({
    apiBase, player: 1,
    buttons: [
      { action: "left", label: "Left" }, { action: "right", label: "Right" },
      { action: "drive", label: "Drive" }, { action: "brake", label: "Brake" },
    ],
    tilt: { left: "left", right: "right" },
    invite: url => invitation.replaceChildren(inviteQr(url)),
    connected: () => invitation.replaceChildren(),
    edge: (action, down) => game.input(1, action, down),
    lost: () => game.pause(),
  });
  game.onExit(close);
}
```

Omit `tilt` for a button-only layout. Supply 1–16 distinct actions with short labels. Each direct WebRTC connection owns one seat. The ordered channel exchanges a controller/1 greeting, layout/1 with optional steering indices, and sequenced pad/1 snapshots. Held buttons refresh every 150 ms and release after 750 ms of silence. Close the pairing when a seat goes away. Pair again with a fresh code on loss.

For static games without a bundler, run `node scripts/stage-split.mts GAME_WEB_DIR OUT_DIR` from a verified archive of this repository. Supply `split.html` loading `./split-screen.css` and `./split.js`, plus `split.ts` importing `./split-screen.js`. The embedded game sets `window.splitWaiting = true` before starting when framed with a seat parameter, loads and draws while paused, and advances only when released. Isolate saves and shared gamepad polling. The host sends key events to each canvas.

## Pairing and maintenance

The [setup service](https://github.com/moritzbrantner/multiplayer-setup-service) handles signaling. HTTPS games default to https://moenarch.com and must have an allowed origin. HTTP development uses port 8787 on the game host. For LAN tests, allow the exact display origin and open it via a reachable LAN address. Direct connections may fail on isolated networks. There is no TURN fallback in this mode.

The three browser transport files are pinned verbatim from the setup service. To update them, review the upstream revision and SHA-256 values in `scripts/transport.mts`, then run `bun scripts/transport.mts ../multiplayer-setup-service`. The normal check verifies the files offline. All controller behavior lives here.

Run `bun run playwright install chromium` then `bun run playwright test` after building. Browser tests simulate orientation and multi-touch. Before release, try real phones in both orientations, permission denial, screen lock and reconnection. The setup service exercises real QR links, WebRTC and private hands in its browser suite.

## Motion and private screens

Pass a `sticks(axes)` callback to `pairController` to add two independent touch sticks beside the buttons. The four signed percentages are move X/Y and look X/Y, with right and down positive. Each stick has a radial dead zone and returns to center on release. The host rejects malformed samples and recenters after silence. Combine the two directions with the game's own sensitivity and fixed tick. Try **Dual sticks** on the test page.

For a player route with its own authenticated connection, import `privateDisplay` from `@moritzbrantner/phone-controller/private-display`. Create one per player view, subscribe to changes, and use `covered()` to hide the whole private editor while keeping its state mounted. Offer explicit `cover()` and `reveal()` controls. Switching away covers the view until the player reveals it. Unsubscribe on teardown. This is visual privacy only. The game must still keep private data out of other players' sessions and the shared display.
