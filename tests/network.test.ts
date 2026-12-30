// The phone's sender, a simulated WebRTC link and the display's input state machine, together.
// The oracle is the list of things the player did, kept separately from either implementation.
import assert from "node:assert/strict";
import test from "node:test";

import * as fc from "fast-check";

import { controllerInput } from "../web/input.js";
import { type Axes, centered, HEARTBEAT_MS, LEASE_MS } from "../web/protocol.js";
import { controllerSender } from "../web/sender.js";

const actions = ["a", "b", "c", "d"];
const FRAME_MS = 16;

type Step = { wait: number; press?: number | undefined; axes?: Axes | undefined };

const percent = fc.integer({ min: -100, max: 100 });
const step: fc.Arbitrary<Step> = fc.record(
  {
    wait: fc.integer({ min: 0, max: 60 }),
    press: fc.nat(actions.length - 1),
    axes: fc.oneof(fc.tuple(percent, percent, percent, percent), fc.constant(centered)),
  },
  { requiredKeys: ["wait"] },
);
const link = fc.record({
  delays: fc.array(fc.integer({ min: 1, max: 200 }), { minLength: 1, maxLength: 20 }),
  loss: fc.array(fc.boolean(), { minLength: 1, maxLength: 20 }),
});

function play(steps: Step[], { delays, loss }: { delays: number[]; loss: boolean[] }) {
  let now = 0;
  let sent = 0;
  let order = 0;
  let lastReliable = 0;
  let settledAt = 0;
  let movedAt = 0;
  const events: { at: number; order: number; run: () => void }[] = [];
  const at = (time: number, run: () => void) => events.push({ at: time, order: order++, run });
  const pick = <T>(list: T[]) => list[sent % list.length]!;

  const edges: string[] = [];
  const axesSeen: Axes[] = [];
  const input = controllerInput(
    actions,
    (action, down) => edges.push(action + (down ? "+" : "-")),
    (seen) => {
      if (String(seen) !== String(axesSeen.at(-1) ?? centered)) {
        settledAt = now;
      }
      axesSeen.push(seen);
    },
  );
  const arrive = (message: unknown) => {
    const copy: unknown = JSON.parse(JSON.stringify(message));
    return () => input.accept(copy, now);
  };
  const sender = controllerSender(
    {
      reliable(message) {
        lastReliable = Math.max(lastReliable, now + pick(delays));
        sent++;
        at(lastReliable, arrive(message));
      },
      realtime(message) {
        const lost = pick(loss);
        const delay = pick(delays);
        sent++;
        if (!lost) {
          at(now + delay, arrive(message));
        }
        return "sent";
      },
    },
    (flush) => {
      let due = true;
      at((Math.floor(now / FRAME_MS) + 1) * FRAME_MS, () => due && flush());
      return () => {
        due = false;
      };
    },
    { sticks: true, realtime: true },
  );

  const expected: string[] = [];
  const axesDone: Axes[] = [];
  const held = new Set<number>();
  let axes = centered;
  let time = 0;
  for (const { wait, press, axes: next } of steps) {
    time += wait;
    at(time, () => {
      if (press !== undefined) {
        const down = !held.delete(press);
        if (down) {
          held.add(press);
        }
        expected.push(actions[press]! + (down ? "+" : "-"));
      }
      if (next) {
        axes = next;
        axesDone.push(next);
        movedAt = now;
      }
      sender.update([...held], axes);
    });
  }
  const end = time + 1000;
  for (let beat = HEARTBEAT_MS; beat < end; beat += HEARTBEAT_MS) {
    at(beat, () => {
      sender.refresh();
      input.expire(now);
    });
  }
  while (events.length > 0) {
    events.sort((a, b) => a.at - b.at || a.order - b.order);
    const event = events.shift()!;
    now = event.at;
    event.run();
  }
  return { edges, expected, axesSeen, axesDone, axes, input, end: now, settledAt, movedAt };
}

test("every press and release arrives once and in order, whatever the lossy channel does", async () => {
  await fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), link, (steps, conditions) => {
      const { edges, expected } = play(steps, conditions);
      assert.deepEqual(edges, expected);
    }),
    { numRuns: 500, seed: 2 },
  );
});

test("the display settles on the phone's final stick position and never moves backwards", async () => {
  await fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), link, (steps, conditions) => {
      const { axesSeen, axesDone, axes } = play(steps, conditions);
      assert.deepEqual(axesSeen.at(-1) ?? centered, axes);
      let from = 0;
      for (const [index, seen] of axesSeen.entries()) {
        if (index > 0 && String(seen) === String(axesSeen[index - 1])) {
          continue; // A heartbeat repeats the position it holds.
        }
        const found = axesDone.findIndex((done, at) => at >= from && String(done) === String(seen));
        assert.notEqual(found, -1, `${String(seen)} was replayed out of order`);
        from = found;
      }
    }),
    { numRuns: 500, seed: 3 },
  );
});

test("a lost stick sample heals within a heartbeat, and centering never waits for one", async () => {
  await fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), link, (steps, conditions) => {
      const { settledAt, movedAt, axes } = play(steps, conditions);
      const slowest = Math.max(...conditions.delays);
      const repair = axes.some(Boolean) ? FRAME_MS + HEARTBEAT_MS : 0;
      assert.ok(settledAt - movedAt <= slowest + repair, `settled after ${settledAt - movedAt} ms`);
    }),
    { numRuns: 500, seed: 8 },
  );
});

test("after the phone goes silent, the lease releases every button and centers both sticks", async () => {
  await fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 40 }), link, (steps, conditions) => {
      const { edges, axesSeen, input, end } = play(steps, conditions);
      input.expire(end + LEASE_MS);
      const down = new Set<string>();
      for (const edge of edges) {
        const action = edge.slice(0, -1);
        assert.equal(edge.endsWith("+"), !down.has(action), "presses and releases alternate");
        if (!down.delete(action)) {
          down.add(action);
        }
      }
      assert.equal(down.size, 0);
      assert.deepEqual(axesSeen.at(-1) ?? centered, centered);
    }),
    { numRuns: 500, seed: 4 },
  );
});
