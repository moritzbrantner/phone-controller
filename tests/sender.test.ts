import assert from "node:assert/strict";
import test from "node:test";

import type { AxesMessage, PadMessage } from "../web/protocol.js";
import { controllerSender, type Wire } from "../web/sender.js";

function phone(
  options: Parameters<typeof controllerSender>[2],
  outcome: ReturnType<Wire["realtime"]> = "sent",
) {
  const sent: (PadMessage | AxesMessage)[] = [];
  const frames = new Set<() => void>();
  const state = { outcome };
  const sender = controllerSender(
    {
      reliable: (message) => sent.push(message),
      realtime(message) {
        if (state.outcome === "sent") {
          sent.push(message);
        }
        return state.outcome;
      },
    },
    (flush) => {
      frames.add(flush);
      return () => frames.delete(flush);
    },
    options,
  );
  const frame = () => {
    const due = [...frames];
    frames.clear();
    for (const flush of due) {
      flush();
    }
  };
  return { sender, sent, frame, frames, state };
}
const kinds = (sent: { type: string }[]) => sent.map((message) => message.type);

test("a press and a release each leave at once, before any frame", () => {
  const { sender, sent } = phone({});
  sender.update([2]);
  sender.update([2]);
  sender.update([2, 3]);
  sender.update([3, 1]);
  sender.update([]);
  assert.deepEqual(sent, [
    { type: "pad/1", seq: 1, held: [2] },
    { type: "pad/1", seq: 2, held: [2] },
    { type: "pad/1", seq: 3, held: [2, 3] },
    { type: "pad/1", seq: 4, held: [3, 1] },
    { type: "pad/1", seq: 5, held: [] },
  ]);
});

test("stick movement within a frame becomes one lossy sample with the newest value", () => {
  const { sender, sent, frame } = phone({ sticks: true, realtime: true });
  for (let x = 1; x <= 16; x++) {
    sender.update([], [x, 0, 0, 0]);
  }
  assert.deepEqual(sent, []);
  frame();
  frame();
  assert.deepEqual(sent, [{ type: "axes/1", seq: 1, axes: [16, 0, 0, 0] }]);
});

test("a press takes the pending movement with it instead of sending it twice", () => {
  const { sender, sent, frame } = phone({ sticks: true, realtime: true });
  sender.update([], [40, 0, 0, 0]);
  sender.update([1], [50, 0, 0, 0]);
  frame();
  assert.deepEqual(sent, [{ type: "pad/1", seq: 1, held: [1], axes: [50, 0, 0, 0] }]);
});

test("centering is reliable and overtakes the pending movement", () => {
  const { sender, sent, frame } = phone({ sticks: true, realtime: true });
  sender.update([], [40, 0, 0, 0]);
  sender.update([], [0, 0, 0, 0]);
  frame();
  assert.deepEqual(sent, [{ type: "pad/1", seq: 1, held: [], axes: [0, 0, 0, 0] }]);
});

test("a display without the lossy channel receives movement as complete snapshots", () => {
  for (const { sender, sent, frame } of [
    phone({ sticks: true }),
    phone({ sticks: true, realtime: true }, "closed"),
  ]) {
    sender.update([], [7, 0, 0, 0]);
    frame();
    assert.deepEqual(kinds(sent), ["pad/1"]);
  }
});

test("a busy lossy channel waits for a frame and then sends the current value", () => {
  const { sender, sent, frame, frames, state } = phone({ sticks: true, realtime: true }, "busy");
  sender.update([], [7, 0, 0, 0]);
  frame();
  assert.equal(frames.size, 1, "the last sample is retried even if the finger stops");
  sender.update([], [8, 0, 0, 0]);
  assert.equal(frames.size, 1);
  assert.deepEqual(sent, []);
  state.outcome = "sent";
  frame();
  frame();
  assert.deepEqual(
    sent.map(({ axes }: PadMessage | AxesMessage) => axes),
    [[8, 0, 0, 0]],
  );
});

test("swapping one button for another is a press even while a stick is deflected", () => {
  const { sender, sent } = phone({ sticks: true, realtime: true });
  sender.update([1], [30, 0, 0, 0]);
  sender.update([2], [30, 0, 0, 0]);
  sender.update([2], [31, 0, 0, 0]);
  assert.deepEqual(
    sent.map((message) => "held" in message && message.held),
    [[1], [2]],
  );
});

test("only an active phone sends heartbeats, always as complete snapshots", () => {
  const { sender, sent, frame } = phone({ sticks: true, realtime: true });
  sender.refresh();
  assert.deepEqual(sent, []);
  sender.update([], [30, 0, 0, 0]);
  frame();
  sender.refresh();
  sender.update([0], [0, 0, 0, 0]);
  sender.refresh();
  sender.update([], [0, 0, 0, 0]);
  sender.refresh();
  assert.deepEqual(kinds(sent), ["axes/1", "pad/1", "pad/1", "pad/1", "pad/1"]);
});

test("taps made while the link is down are forgotten, and the current state is sent on return", () => {
  const { sender, sent, frame } = phone({ sticks: true, realtime: true });
  sender.resume();
  sender.update([], [30, 0, 0, 0]);
  sender.suspend();
  frame();
  sender.update([0], [30, 0, 0, 0]);
  sender.update([], [30, 0, 0, 0]);
  sender.update([1], [60, 0, 0, 0]);
  sender.refresh();
  assert.deepEqual(sent, []);
  sender.resume();
  sender.resume();
  assert.deepEqual(sent, [{ type: "pad/1", seq: 1, held: [1], axes: [60, 0, 0, 0] }]);
});
