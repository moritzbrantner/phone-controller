import assert from "node:assert/strict";
import test from "node:test";

import { controllerInput } from "../web/input.js";
import { type Axes, LEASE_MS } from "../web/protocol.js";

type Report = [string, boolean];
const packet = { type: "pad/1", seq: 1, held: [0, 1] };

test("the source of an input is its paired connection, never a seat or key sent by the phone", () => {
  const edges: Report[] = [];
  const input = controllerInput(["left", "gas"], (...edge) => edges.push(edge));
  for (const bad of [null, { ...packet, held: [2] }, { ...packet, held: ["KeyR"] }]) {
    assert.equal(input.accept(bad, 0), false);
  }
  assert.deepEqual(edges, []);
  assert.equal(input.accept({ ...packet, seat: 2 }, 10), true);
  assert.equal(input.accept({ ...packet, seq: 3, held: [1] }, 15), true);
  assert.equal(input.accept({ ...packet, seq: 2 }, 20), false);
  assert.equal(input.accept({ ...packet, seq: 3 }, 20), false);
  input.expire(100);
  assert.deepEqual(edges, [
    ["left", true],
    ["gas", true],
    ["left", false],
  ]);
});

test("the lease runs from the last accepted message and ends exactly on time", () => {
  const edges: Report[] = [];
  const input = controllerInput(["fire"], (...edge) => edges.push(edge));
  input.accept({ ...packet, held: [0] }, 1000);
  input.accept({ ...packet, seq: 2, held: [0] }, 2000);
  input.accept({ ...packet, seq: 2, held: [0] }, 2500);
  input.expire(2000 + LEASE_MS - 1);
  assert.deepEqual(edges, [["fire", true]]);
  input.expire(2000 + LEASE_MS);
  input.expire(2000 + 2 * LEASE_MS);
  assert.deepEqual(edges, [
    ["fire", true],
    ["fire", false],
  ]);
});

test("a heartbeat keeps a hold alive without another press, and release permits a new tap", () => {
  const edges: Report[] = [];
  const input = controllerInput(["fire"], (...edge) => edges.push(edge));
  for (let seq = 1; seq <= 8; seq++) {
    input.accept({ type: "pad/1", seq, held: [0] }, seq * 200);
    input.expire(seq * 200 + 100);
  }
  input.release();
  input.accept({ type: "pad/1", seq: 9, held: [0] }, 1700);
  assert.deepEqual(edges, [
    ["fire", true],
    ["fire", false],
    ["fire", true],
  ]);
});

test("only opted-in seats accept sticks, and stale motion stops without a held button", () => {
  const values: Axes[] = [];
  const input = controllerInput(
    ["guard"],
    () => {},
    (axes) => values.push(axes),
  );
  const moved = { type: "pad/1", seq: 1, held: [], axes: [35, -75, 0, 100] };
  const plain = controllerInput(["guard"], () => {});
  assert.equal(plain.accept(moved, 0), false);
  assert.equal(plain.accept({ type: "axes/1", seq: 1, axes: [1, 0, 0, 0] }, 0), false);
  assert.ok(input.accept({ ...moved, axes: [0, 0, 0, 0] }, 5));
  assert.deepEqual(values, [], "a resting stick is not an event");
  assert.ok(input.accept({ ...moved, seq: 2 }, 10));
  input.expire(10 + LEASE_MS);
  input.release();
  assert.deepEqual(values, [moved.axes, [0, 0, 0, 0]]);
});

test("a late button snapshot still delivers its tap but never pulls a stick back", () => {
  const values: Axes[] = [];
  const edges: Report[] = [];
  const input = controllerInput(
    ["jump"],
    (...edge) => edges.push(edge),
    (axes) => values.push(axes),
  );
  assert.ok(input.accept({ type: "axes/1", seq: 5, axes: [90, 0, 0, 0] }, 0));
  assert.ok(input.accept({ type: "pad/1", seq: 3, held: [0], axes: [10, 0, 0, 0] }, 1));
  assert.ok(input.accept({ type: "pad/1", seq: 4, held: [], axes: [20, 0, 0, 0] }, 2));
  assert.equal(input.accept({ type: "axes/1", seq: 5, axes: [1, 0, 0, 0] }, 3), false);
  assert.equal(input.accept({ type: "axes/1", seq: 2, axes: [1, 0, 0, 0] }, 3), false);
  assert.deepEqual(values, [[90, 0, 0, 0]]);
  assert.deepEqual(edges, [
    ["jump", true],
    ["jump", false],
  ]);
  assert.ok(input.accept({ type: "pad/1", seq: 6, held: [], axes: [0, 0, 0, 0] }, 4));
  assert.equal(input.accept({ type: "axes/1", seq: 5, axes: [90, 0, 0, 0] }, 5), false);
  assert.deepEqual(values.at(-1), [0, 0, 0, 0], "a sample overtaken by centering is dropped");
  assert.ok(input.accept({ type: "axes/1", seq: 8, axes: [70, 0, 0, 0] }, 6));
  assert.ok(input.accept({ type: "pad/1", seq: 8, held: [], axes: [1, 0, 0, 0] }, 7));
  assert.deepEqual(values.at(-1), [70, 0, 0, 0], "a reused number does not move the stick");
});

test("stick samples renew the lease of a held button without pressing it again", () => {
  const edges: Report[] = [];
  const input = controllerInput(
    ["aim"],
    (...edge) => edges.push(edge),
    () => {},
  );
  input.accept({ type: "pad/1", seq: 1, held: [0], axes: [0, 0, 0, 0] }, 0);
  input.accept({ type: "axes/1", seq: 2, axes: [5, 0, 0, 0] }, 700);
  input.expire(1000);
  assert.deepEqual(edges, [["aim", true]]);
});

test("closing a seat from inside its own callback leaves nothing pressed", () => {
  const edges: Report[] = [];
  const input = controllerInput(["menu", "fire"], (...edge) => {
    edges.push(edge);
    if (edge[0] === "menu" && edge[1]) {
      input.release();
    }
  });
  input.accept(packet, 0);
  assert.deepEqual(edges, [
    ["menu", true],
    ["menu", false],
  ]);
  input.accept({ ...packet, seq: 2, held: [1] }, 1);
  assert.deepEqual(edges.at(-1), ["fire", true]);
});

test("closing a seat from the stick callback also cancels the buttons of that message", () => {
  const edges: Report[] = [];
  const input = controllerInput(
    ["fire"],
    (...edge) => edges.push(edge),
    (axes) => {
      if (axes.some(Boolean)) {
        input.release();
      }
    },
  );
  input.accept({ type: "pad/1", seq: 1, held: [0], axes: [9, 0, 0, 0] }, 0);
  assert.deepEqual(edges, []);
});

test("a game callback that throws does not corrupt later presses and releases", () => {
  const edges: Report[] = [];
  let broken = true;
  const input = controllerInput(["a", "b"], (...edge) => {
    edges.push(edge);
    if (broken) {
      broken = false;
      throw new Error("game bug");
    }
  });
  assert.throws(() => input.accept(packet, 0), /game bug/);
  input.accept({ ...packet, seq: 2 }, 1);
  input.release();
  assert.deepEqual(edges, [
    ["a", true],
    ["b", true],
    ["a", false],
    ["b", false],
  ]);
});
