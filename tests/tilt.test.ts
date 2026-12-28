import assert from "node:assert/strict";
import test from "node:test";
import { direction, roll, steering } from "../web/tilt.js";
import { validLayout } from "../web/pad.js";

test("steering refers only to two distinct buttons in the current layout", () => {
  const labels = ["Brake", "Left", "Right"];
  assert.deepEqual(steering(labels, { left: "Left", right: "Right" }), [1, 2]);
  assert.throws(() => steering(labels, { left: "Left", right: "Gas" }));
  for (const tilt of [[0, 0], [1, 3], [-1, 1], [1.5, 1], ["1", 2], [], null]) {
    assert.equal(validLayout({ labels, tilt }), false);
  }
  assert.ok(validLayout({ labels }));
  assert.ok(validLayout({ labels, tilt: [1, 2] }));
});

test("roll follows the screen in both landscape directions and either portrait", () => {
  for (const [beta, gamma, angle, expected] of [[0, 20, 0, 20], [0, 20, 180, -20],
    [20, 0, 90, 20], [20, 0, 270, -20], [-20, 0, -90, 20]]) {
    assert.ok(Math.abs(roll(beta, gamma, angle) - expected) < 0.001);
  }
  assert.equal(roll(null, 10, 0), undefined);
  assert.equal(roll(10, NaN, 0), undefined);
});

test("hysteresis avoids repeated changes at the steering threshold", () => {
  let last = 0;
  assert.deepEqual([9, 12, 10, 7, 6, 8, -15, -7, 14, 0].map(value => last = direction(value, last)),
    [0, 1, 1, 1, 0, 0, -1, -1, 1, 0]);
});
