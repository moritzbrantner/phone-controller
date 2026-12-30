# Repository guidance

This package turns phones into game controllers and private displays. Games embed its TypeScript source at a pinned commit, so every change to `web/` reaches them only when they move the pin.

## Boundaries

- The display owns the game, the seats and the button mapping. A phone reports what is held and never names a player, a key or a rule.
- Everything that arrives from the other device is `unknown` until a reader in `web/protocol.ts` or `web/choice-seat.ts` returns it.
- The core (`web/tsconfig.core.json`) compiles without DOM types and imports only itself. Put rules there and keep browser modules to events and elements.
- No runtime dependencies. `web/` must run in a browser after nothing but type stripping, because games without a bundler stage it with `scripts/stage-split.mts` from a bare archive.
- `web/session.ts`, `web/session-setup.ts` and `web/qr-code.ts` belong to `multiplayer-setup-service`. Change them there and update the pin in `scripts/transport.mts`.
- Two versions of this package may meet on one connection. Extend messages with optional fields and keep a fallback. See `docs/protocol.md`.

## Checks

- Run the test file for what you changed: `bun test tests/input.test.ts`, or `bun run playwright test browser/pad.spec.ts --project=chromium`.
- Before handing off, run `bun run check:fast`. CI runs the complete suites, the coverage gate and mutation testing, and `merge-ready` decides.
- Give a new module a row in `verification-matrix.json`. Do not lower a baseline, budget or threshold to pass: `docs/verification.md` says when an update is legitimate.
- After a change to what players see, regenerate the pictures with `node scripts/media.mts` and look at them.
- With an Android phone on USB debugging, `node scripts/phone.mts` plays a demo on it and records both screens.
