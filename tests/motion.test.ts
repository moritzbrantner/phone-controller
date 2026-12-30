import assert from "node:assert/strict";
import test from "node:test";

import * as fc from "fast-check";

import { deflection, direction, roll, steering } from "../web/motion.js";
import { validAxes } from "../web/protocol.js";

const near = (actual: number | undefined, expected: number) =>
  assert.ok(
    actual !== undefined && Math.abs(actual - expected) < 0.001,
    `${actual} is not ${expected}`,
  );

test("tilt steers two distinct buttons that the layout really has", () => {
  const actions = ["brake", "left", "right"];
  assert.equal(steering(actions), undefined);
  assert.deepEqual(steering(actions, { left: "left", right: "right" }), [1, 2]);
  for (const tilt of [
    { left: "left", right: "gas" },
    { left: "gas", right: "left" },
    { left: "left", right: "left" },
  ]) {
    assert.throws(() => steering(actions, tilt), /two distinct buttons/);
  }
});

test("roll follows the screen in both landscape directions and either portrait", () => {
  for (const [beta, gamma, angle, expected] of [
    [0, 20, 0, 20],
    [0, 20, 180, -20],
    [20, 0, 90, 20],
    [20, 0, 270, -20],
    [-20, 0, -90, 20],
    [0, 90, 0, 90],
    [60, 90, 0, 30],
  ] as const) {
    near(roll(beta, gamma, angle), expected);
  }
  for (const [beta, gamma] of [
    [null, 10],
    [10, null],
    [10, Number.NaN],
    [Number.POSITIVE_INFINITY, 10],
  ] as const) {
    assert.equal(roll(beta, gamma, 0), undefined);
  }
});

test("roll agrees with a rotation-matrix model of the phone for every pose", async () => {
  // Independent derivation: rotate gravity into the device frame with the W3C Z-X'-Y'' matrices,
  // then into the screen frame, and read how far it leans along the screen's horizontal axis.
  const angle = fc.double({ min: -180, max: 180, noNaN: true });
  await fc.assert(
    fc.property(angle, angle, fc.constantFrom(0, 90, 180, 270), (beta, gamma, screen) => {
      const [b, g, s] = [beta, gamma, screen].map((degrees) => (degrees * Math.PI) / 180) as [
        number,
        number,
        number,
      ];
      const multiply = (m: number[][], v: number[]) =>
        m.map((row) => row.reduce((sum, cell, i) => sum + cell * v[i]!, 0));
      const inverseX = [
        [1, 0, 0],
        [0, Math.cos(b), Math.sin(b)],
        [0, -Math.sin(b), Math.cos(b)],
      ];
      const inverseY = [
        [Math.cos(g), 0, -Math.sin(g)],
        [0, 1, 0],
        [Math.sin(g), 0, Math.cos(g)],
      ];
      const [x, y] = multiply(inverseY, multiply(inverseX, [0, 0, -1])) as [number, number];
      // At 90 degrees the phone was turned counter-clockwise, so its right edge is the top one.
      const across = x * Math.cos(s) - y * Math.sin(s);
      const expected = (Math.asin(Math.max(-1, Math.min(1, across))) * 180) / Math.PI;
      const actual = roll(beta, gamma, screen);
      assert.ok(
        actual !== undefined && Math.abs(actual - expected) < 1e-4,
        `${actual} ${expected}`,
      );
    }),
    { numRuns: 1000, seed: 5 },
  );
});

test("hysteresis avoids repeated changes at the steering threshold", () => {
  let last = 0;
  const steer = (degrees: number) => (last = direction(degrees, last));
  assert.deepEqual(
    [9, 11.9, 12, 10, 7, 6, 8, -12, -7, -6, -8, -15, 14, 0].map(steer),
    [0, 0, 1, 1, 1, 0, 0, -1, -1, 0, 0, -1, 1, 0],
  );
});

test("a stick rests inside its dead zone and saturates at its rim", () => {
  assert.deepEqual(deflection(0, 0), [0, 0]);
  assert.deepEqual(deflection(0.12, 0), [0, 0]);
  assert.deepEqual(deflection(0.56, 0), [50, 0]);
  assert.deepEqual(deflection(0, -1), [0, -100]);
  assert.deepEqual(deflection(5, 0), [100, 0]);
  assert.deepEqual(deflection(3, 4), [60, 80]);
});

test("a stick is symmetric, keeps its direction and never leaves the unit circle", async () => {
  const offset = fc.double({ min: -4, max: 4, noNaN: true });
  await fc.assert(
    fc.property(offset, offset, (x, y) => {
      const [right, down] = deflection(x, y);
      assert.ok(validAxes([right, down, 0, 0]));
      assert.ok(!Object.is(right, -0) && !Object.is(down, -0));
      assert.ok(Math.hypot(right, down) <= 101);
      assert.ok(right * x >= 0 && down * y >= 0);
      assert.deepEqual(deflection(y, x), [down, right]);
      const [left, up] = deflection(-x, -y);
      assert.ok(Math.abs(left + right) <= 1 && Math.abs(up + down) <= 1);
    }),
    { numRuns: 1000, seed: 6 },
  );
});

test("pushing further never reduces a stick's deflection", () => {
  let last = 0;
  for (let distance = 0; distance <= 1.5; distance += 0.01) {
    const [x] = deflection(distance, 0);
    assert.ok(x >= last);
    last = x;
  }
  assert.equal(last, 100);
});
