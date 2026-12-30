import assert from "node:assert/strict";
import test from "node:test";

import * as fc from "fast-check";

import { privateDisplay } from "../web/private-display.js";

/** The two browser objects this module listens to. */
async function withPage(
  run: (page: EventTarget, doc: EventTarget & { hidden: boolean }) => void | Promise<void>,
) {
  const page = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { window: page, document: doc });
  try {
    await run(page, doc);
  } finally {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  }
}

test("returning to a private view never reveals it automatically", () =>
  withPage((page, doc) => {
    const view = privateDisplay();
    const seen: boolean[] = [];
    const unsubscribe = view.subscribe(() => seen.push(view.covered()));
    assert.equal(view.covered(), false);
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
  }));

test("a view opened on a hidden page starts covered, and the last subscriber stops the watch", () =>
  withPage((page, doc) => {
    doc.hidden = true;
    const view = privateDisplay();
    const first = view.subscribe(() => {});
    assert.equal(view.covered(), true);
    const second = view.subscribe(() => {});
    doc.hidden = false;
    view.reveal();
    first();
    page.dispatchEvent(new Event("pagehide"));
    assert.equal(view.covered(), true, "one subscriber is still watching");
    view.reveal();
    second();
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    assert.equal(view.covered(), false);
  }));

test("no order of events shows a covered view without an explicit reveal on a visible page", () =>
  withPage(async (page, doc) => {
    const action = fc.constantFrom("cover", "reveal", "hide", "show", "leave");
    await fc.assert(
      fc.property(fc.array(action, { maxLength: 30 }), (actions) => {
        doc.hidden = false;
        const view = privateDisplay();
        let notified = 0;
        const stop = view.subscribe(() => notified++);
        let covered: boolean = false;
        let changes = 0;
        for (const name of actions) {
          let next: boolean = covered;
          if (name === "cover") {
            view.cover();
            next = true;
          } else if (name === "reveal") {
            view.reveal();
            next = covered && doc.hidden;
          } else if (name === "leave") {
            page.dispatchEvent(new Event("pagehide"));
            next = true;
          } else {
            doc.hidden = name === "hide";
            doc.dispatchEvent(new Event("visibilitychange"));
            next = covered || doc.hidden;
          }
          changes += Number(next !== covered);
          covered = next;
          assert.equal(view.covered(), covered);
          assert.equal(notified, changes);
        }
        stop();
      }),
      { numRuns: 500, seed: 9 },
    );
  }));
