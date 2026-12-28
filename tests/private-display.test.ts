import assert from "node:assert/strict";
import test from "node:test";
import { privateDisplay } from "../web/private-display.js";

test("returning to a private view never reveals it automatically", () => {
  const page = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { window: page, document: doc });
  try {
    const view = privateDisplay();
    const seen = [];
    const unsubscribe = view.subscribe(() => seen.push(view.covered()));
    view.cover();
    view.reveal();
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    view.reveal();
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    assert.equal(view.covered(), true);
    view.reveal();
    page.dispatchEvent(new Event("pagehide"));
    assert.deepEqual(seen, [true, false, true, false, true]);
    unsubscribe();
    view.reveal();
    page.dispatchEvent(new Event("pagehide"));
    assert.equal(view.covered(), false);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});
