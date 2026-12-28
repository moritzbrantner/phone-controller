import assert from "node:assert/strict";
import test from "node:test";
import { privateChoices } from "../web/phone-choices.js";
test("only one enabled choice for the displayed revision can cross a seat connection", () => {
  const calls = [];
  const seat = privateChoices(1, i => calls.push(i));
  const options = { status: "Pick", hint: "One", items: [
    { label: "Left", enabled: false }, { label: "Right", enabled: true, cardId: "internal" },
  ] };
  const old = seat.publish(options);
  const current = seat.publish(options);
  assert.ok(!JSON.stringify(current).includes("internal"));
  const tap = { type: "choose/1", revision: current.revision, index: 1 };
  for (const bad of [null, {}, { ...tap, revision: old.revision }, { ...tap, type: "draw" },
    ...[0, -1, "1", 1.5, 2].map(index => ({ ...tap, index }))]) {
    seat.accept(bad);
  }
  assert.deepEqual(calls, []);
  seat.accept({ ...tap, player: 2 });
  seat.accept(tap);
  assert.deepEqual(calls, [1]);
});
