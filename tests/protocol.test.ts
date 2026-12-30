import assert from "node:assert/strict";
import test from "node:test";

import * as fc from "fast-check";

import {
  centered,
  MAX_BUTTONS,
  readAxes,
  readLayout,
  readPad,
  validAxes,
  validLayout,
  validPlayer,
  validSteering,
} from "../web/protocol.js";

const pad = { type: "pad/1", seq: 1, held: [0, 1] };
const layout = { type: "layout/1", player: 1, labels: ["A", "B"] };

test("a pad snapshot needs its type, a positive sequence and distinct buttons of this layout", () => {
  assert.deepEqual(readPad(pad, 2, false), pad);
  assert.deepEqual(readPad({ ...pad, held: [] }, 2, false), { ...pad, held: [] });
  for (const bad of [
    null,
    undefined,
    "pad/1",
    [],
    {},
    { ...pad, type: "pad/2" },
    { ...pad, seq: 0 },
    { ...pad, seq: -1 },
    { ...pad, seq: 1.5 },
    { ...pad, seq: "1" },
    { ...pad, seq: Number.MAX_SAFE_INTEGER + 1 },
    { ...pad, held: undefined },
    { ...pad, held: "01" },
    { ...pad, held: [0, 0] },
    { ...pad, held: [-1] },
    { ...pad, held: [2] },
    { ...pad, held: [0.5] },
    { ...pad, held: ["0"] },
    { ...pad, held: [null] },
  ]) {
    assert.equal(readPad(bad, 2, false), undefined, JSON.stringify(bad));
  }
});

test("stick values are required exactly when the display asked for sticks", () => {
  const moved = { ...pad, axes: [1, -2, 100, -100] };
  assert.deepEqual(readPad(moved, 2, true), moved);
  assert.equal(readPad(moved, 2, false), undefined);
  assert.equal(readPad(pad, 2, true), undefined);
  assert.equal(readPad({ ...pad, axes: [0, 0, 0, 101] }, 2, true), undefined);
});

test("axes are four whole percentages", () => {
  for (const good of [centered, [100, -100, 100, -100]]) {
    assert.equal(validAxes(good), true);
  }
  for (const bad of [
    null,
    {},
    [],
    [1, 2, 3],
    [0, 0, 0, 0, 0],
    [0, 0, 0, 101],
    [-101, 0, 0, 0],
    [1.1, 0, 0, 0],
    [0, "0", 0, 0],
    [Number.NaN, 0, 0, 0],
  ]) {
    assert.equal(validAxes(bad), false, JSON.stringify(bad));
  }
});

test("an axes sample needs its type, a sequence and valid values", () => {
  const sample = { type: "axes/1", seq: 3, axes: [0, 0, 5, 0] };
  assert.deepEqual(readAxes({ ...sample, extra: true }), sample);
  for (const bad of [
    null,
    5,
    { ...sample, type: "pad/1" },
    { ...sample, seq: 0 },
    { ...sample, axes: [1] },
  ]) {
    assert.equal(readAxes(bad), undefined);
  }
});

test("a layout is bounded in every dimension a hostile display could inflate", () => {
  assert.equal(validLayout({ labels: ["A"] }), true);
  assert.equal(
    validLayout({ labels: Array.from({ length: MAX_BUTTONS }, () => "x".repeat(40)) }),
    true,
  );
  for (const bad of [
    null,
    "labels",
    {},
    { labels: "AB" },
    { labels: [] },
    { labels: Array.from({ length: MAX_BUTTONS + 1 }, () => "x") },
    { labels: [""] },
    { labels: ["x".repeat(41)] },
    { labels: [1] },
    { labels: ["A", ""] },
    { labels: ["A", ["x"]] },
    { labels: ["A"], sticks: 1 },
    { labels: ["A"], haptics: "yes" },
    { labels: ["A"], realtime: null },
    { labels: ["A", "B"], tilt: null },
    { labels: ["A", "B"], tilt: [0, 2] },
  ]) {
    assert.equal(validLayout(bad), false, JSON.stringify(bad));
  }
});

test("steering names two distinct buttons of the layout", () => {
  assert.equal(validSteering([1, 0], 2), true);
  for (const bad of [[0, 0], [1, 3], [-1, 1], [1.5, 1], ["1", 2], [0], [0, 1, 2], [], null, "01"]) {
    assert.equal(validSteering(bad, 3), false, JSON.stringify(bad));
  }
});

test("a layout message keeps known fields, drops unknown ones and requires a seat", () => {
  const full = { ...layout, sticks: true, haptics: false, realtime: true, tilt: [0, 1] };
  assert.deepEqual(readLayout({ ...full, future: 1 }), full);
  for (const player of [0, 17, 1.5, "1", undefined]) {
    assert.equal(validPlayer(player), false);
    assert.equal(readLayout({ ...layout, player }), undefined);
  }
  assert.equal(validPlayer(16), true);
  for (const bad of [
    null,
    "layout/1",
    { ...layout, type: "layout/2" },
    { ...layout, labels: [] },
  ]) {
    assert.equal(readLayout(bad), undefined);
  }
});

test("no value from the network can make a reader throw or return an invalid message", async () => {
  const near = fc.record(
    {
      type: fc.constantFrom("pad/1", "axes/1", "layout/1", "x"),
      seq: fc.oneof(fc.integer(), fc.double(), fc.anything()),
      player: fc.oneof(fc.integer({ min: -1, max: 18 }), fc.anything()),
      held: fc.oneof(fc.array(fc.integer({ min: -2, max: 6 })), fc.anything()),
      axes: fc.oneof(fc.array(fc.integer({ min: -110, max: 110 })), fc.anything()),
      labels: fc.oneof(fc.array(fc.string()), fc.anything()),
      tilt: fc.oneof(fc.array(fc.integer({ min: -1, max: 6 })), fc.anything()),
    },
    { requiredKeys: [] },
  );
  await fc.assert(
    fc.property(fc.oneof(near, fc.anything()), fc.nat(16), fc.boolean(), (value, size, sticks) => {
      const snapshot = readPad(value, size, sticks);
      if (snapshot) {
        assert.ok(snapshot.held.every((index) => index in Array.from({ length: size })));
        assert.equal(snapshot.axes !== undefined, sticks);
      }
      const sample = readAxes(value);
      assert.ok(!sample || validAxes(sample.axes));
      const received = readLayout(value);
      assert.ok(!received || (validLayout(received) && validPlayer(received.player)));
    }),
    { numRuns: 2000, seed: 1 },
  );
});
