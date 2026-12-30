# Verification

The gates follow `rust-kernels` and `moenarch-foundation`, adapted to a browser library. CI runs them all, and `merge-ready` requires each one.

| Gate            | What it proves                                                                                                        | Where                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Format and lint | Type-aware rules with warnings denied: no `any`, no `!`, no unawaited promise, no unsafe cast in `web/`               | `.oxlintrc.json`           |
| Types           | Strict options, and a core that compiles without the DOM                                                              | `web/tsconfig.core.json`   |
| Boundaries      | No runtime dependencies, exact tool versions, imports only between siblings, a compressed size budget per entry point | `tests/package.test.ts`    |
| Pins            | The transport files are byte-for-byte the reviewed upstream revision                                                  | `scripts/transport.mts`    |
| Contracts       | Accepted, rejected and boundary cases of every rule                                                                   | `tests/`                   |
| Properties      | Generated input never breaks a reader. Independent models agree on tilt, privacy and a lossy network                  | `tests/`                   |
| Browser         | Real pages, real WebRTC, real multi-touch, a real QR decoder and axe accessibility rules                              | `browser/`                 |
| Coverage        | No module falls more than one point below its recorded share                                                          | `coverage-baseline.json`   |
| Mutation        | At least 95% of the bugs planted in the core make a test fail                                                         | `stryker.config.json`      |
| Matrix          | Every module has evidence for each of these, or a written reason                                                      | `verification-matrix.json` |

## Coverage

`bun run coverage` runs the unit and Chromium suites and merges their V8 recordings. Types are stripped in place, so an offset means the same character in the source file in both. A line counts only if all of it ran, so an untaken branch on a busy line still shows.

Coverage shows what no test reached. It does not show that a test would notice a bug. That is what mutation testing is for.

Update the baseline when code moves, disappears or legitimately cannot be reached: run `bun run coverage`, then `node scripts/coverage.mts update`, and explain why in the pull request.

## Mutation testing

`bun run mutation` plants one bug at a time in the core modules and runs their unit tests. Read a survivor as a question: is a test missing, is the code redundant, or is the change invisible from outside? Only the last kind may stay.

## What stays manual

Simulated touch and orientation are not hands. Before a release, play on real phones: both orientations, denied motion access, a locked screen and a dropped Wi-Fi. `node scripts/phone.mts` covers the first step on an attached Android phone. No iPhone has been tested.
