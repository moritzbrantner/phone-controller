import assert from "node:assert/strict";
import test from "node:test";
import { controllerInput, controllerInvite } from "../web/phone-controller.js";

test("the source of an input is its paired connection, never a seat or key sent by the phone", () => {
  const edges = [];
  const input = controllerInput(["left", "gas"], (...edge) => edges.push(edge));
  const packet = { type: "pad/1", seq: 1, held: [0, 1] };
  for (const bad of [null, [], {}, { ...packet, type: "other" }, { ...packet, seq: 0 },
    { ...packet, held: [0, 0] }, { ...packet, held: [-1] }, { ...packet, held: [2] },
    { ...packet, held: ["KeyR"] }, { ...packet, held: [0.5] }]) {
    assert.equal(input.accept(bad, 0), false);
  }
  assert.deepEqual(edges, []);
  assert.equal(input.accept({ ...packet, seat: 2 }, 10), true);
  assert.equal(input.accept({ ...packet, seq: 3, held: [1] }, 15), true);
  assert.equal(input.accept({ ...packet, seq: 2 }, 20), false);
  input.expire(100);
  assert.deepEqual(edges, [["left", true], ["gas", true], ["left", false]]);
  input.expire(1015);
  input.release();
  assert.deepEqual(edges.at(-1), ["gas", false]);
  assert.equal(edges.length, 4);
});

test("a heartbeat keeps a hold alive without firing another press, and release permits a new tap", () => {
  const edges = [];
  const input = controllerInput(["fire"], (...edge) => edges.push(edge));
  for (let seq = 1; seq <= 8; seq++) {
    input.accept({ type: "pad/1", seq, held: [0] }, seq * 200);
    input.expire(seq * 200 + 100);
  }
  input.release();
  input.accept({ type: "pad/1", seq: 9, held: [0] }, 1700);
  assert.deepEqual(edges, [["fire", true], ["fire", false], ["fire", true]]);
});

test("the controller URL only carries the public room code and player number", () => {
  const url = controllerInvite("https://example.org/game/split.html?seed=9#unrelated", "ABCD-EFGH-1234", 2);
  assert.equal(url.href, "https://example.org/game/split.html?pad=ABCD-EFGH-1234&player=2");
});

test("only opted-in seats accept complete stick samples and stale motion stops without a held button", () => {
  const values = [];
  const input = controllerInput(["guard"], () => {}, axes => values.push(axes));
  const packet = { type: "pad/1", seq: 1, held: [], axes: [35, -75, 0, 100] };
  assert.equal(controllerInput(["guard"], () => {}).accept(packet, 0), false);
  for (const axes of [null, [], [1, 2, 3], [0, 0, 0, 101], [-101, 0, 0, 0], [1.1, 2, 0, 0], [0, "0", 0, 0]]) {
    assert.equal(input.accept({ ...packet, axes }, 10), false);
  }
  assert.ok(input.accept(packet, 10));
  input.expire(760);
  assert.deepEqual(values, [packet.axes, [0, 0, 0, 0]]);
  assert.ok(input.accept({ ...packet, seq: 2 }, 850));
  input.release();
  assert.deepEqual(values.at(-1), [0, 0, 0, 0]);
});
