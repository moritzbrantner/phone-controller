import assert from "node:assert/strict";
import test from "node:test";

import * as fc from "fast-check";

import { privateChoices, validSheet } from "../web/choice-seat.js";

const items = [
  { label: "Left", enabled: false },
  { label: "Right", enabled: true, cardId: "internal" },
];
const view = { status: "Pick", hint: "One", items };
const sheet = { type: "choices/1", player: 1, revision: 1, status: "", hint: "", items: [] };

test("only one enabled choice for the displayed revision can cross a seat connection", () => {
  const calls: number[] = [];
  const seat = privateChoices(1, (index) => calls.push(index));
  assert.equal(seat.accept({ type: "choose/1", revision: 0, index: 1 }), false);
  const old = seat.publish(view);
  const current = seat.publish(view);
  assert.ok(!JSON.stringify(current).includes("internal"));
  const tap = { type: "choose/1", revision: current.revision, index: 1 };
  for (const bad of [
    null,
    "choose/1",
    {},
    { ...tap, revision: old.revision },
    { ...tap, type: "draw" },
    ...[0, -1, "1", 1.5, 2].map((index) => ({ ...tap, index })),
  ]) {
    assert.equal(seat.accept(bad), false);
  }
  assert.deepEqual(calls, []);
  assert.equal(seat.accept({ ...tap, player: 2 }), true);
  assert.equal(seat.accept(tap), false);
  assert.deepEqual(calls, [1]);
});

test("a choice made while handling the last one needs the newly published sheet", () => {
  const calls: number[] = [];
  const seat = privateChoices(2, (index) => {
    calls.push(index);
    seat.publish(view);
  });
  const { revision } = seat.publish(view);
  assert.equal(seat.accept({ type: "choose/1", revision, index: 1 }), true);
  assert.equal(seat.accept({ type: "choose/1", revision, index: 1 }), false);
  assert.equal(seat.accept({ type: "choose/1", revision: revision + 1, index: 1 }), true);
  assert.deepEqual(calls, [1, 1]);
});

test("a sheet is bounded and complete", () => {
  const full = {
    ...sheet,
    player: 16,
    status: "x".repeat(100),
    hint: "x".repeat(160),
    items: Array.from({ length: 100 }, () => ({ label: "x".repeat(50), enabled: true })),
  };
  assert.equal(validSheet(sheet), true);
  assert.equal(validSheet(full), true);
  for (const bad of [
    null,
    undefined,
    "choices/1",
    { ...sheet, type: "choices/2" },
    { ...sheet, player: 0 },
    { ...sheet, player: 17 },
    { ...sheet, revision: 0 },
    { ...sheet, revision: "1" },
    { ...sheet, revision: 1.5 },
    { ...sheet, status: 1 },
    { ...sheet, status: "x".repeat(101) },
    { ...sheet, hint: "x".repeat(161) },
    { ...sheet, items: {} },
    { ...sheet, items: Array.from({ length: 101 }, () => ({ label: "", enabled: true })) },
    { ...sheet, items: [null] },
    { ...sheet, items: [{ label: "x".repeat(51), enabled: true }] },
    { ...sheet, items: [{ label: 1, enabled: true }] },
    { ...sheet, items: [{ label: "x" }] },
  ]) {
    assert.equal(validSheet(bad), false, JSON.stringify(bad)?.slice(0, 80));
  }
  assert.throws(() => privateChoices(0, () => {}).publish(view), /Invalid phone choices/);
});

test("a rejected sheet does not replace the one the player sees", () => {
  const calls: number[] = [];
  const seat = privateChoices(1, (index) => calls.push(index));
  const { revision } = seat.publish(view);
  assert.throws(() => seat.publish({ ...view, status: "x".repeat(101) }));
  assert.equal(seat.accept({ type: "choose/1", revision, index: 1 }), true);
  assert.deepEqual(calls, [1]);
});

test("no value from a phone can throw or choose more than once per sheet", async () => {
  const answer = fc.record(
    {
      type: fc.constantFrom("choose/1", "x"),
      revision: fc.nat(3),
      index: fc.oneof(fc.nat(3), fc.anything()),
    },
    { requiredKeys: [] },
  );
  await fc.assert(
    fc.property(fc.array(fc.oneof(answer, fc.anything())), (answers) => {
      const calls: number[] = [];
      const seat = privateChoices(1, (index) => calls.push(index));
      seat.publish(view);
      for (const value of answers) {
        seat.accept(value);
      }
      assert.ok(calls.length <= 1 && calls.every((index) => index === 1));
    }),
    { numRuns: 1000, seed: 7 },
  );
});
