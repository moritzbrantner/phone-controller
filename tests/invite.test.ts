import assert from "node:assert/strict";
import test from "node:test";

import { controllerEndpoint, controllerInvite } from "../web/phone-controller.js";

test("the controller URL only carries the public room code and player number", () => {
  const url = controllerInvite(
    "https://example.org/game/split.html?seed=9#unrelated",
    "ABCD-EFGH-1234",
    2,
  );
  assert.equal(url.href, "https://example.org/game/split.html?pad=ABCD-EFGH-1234&player=2");
});

test("a secure game uses the hosted rooms, and local development its own computer", () => {
  try {
    for (const [page, endpoint] of [
      ["https://game.example/play?x=1", "https://moenarch.com"],
      ["http://localhost:4173/play", "http://localhost:8787"],
      ["http://192.168.0.5/", "http://192.168.0.5:8787"],
    ] as const) {
      Object.assign(globalThis, { location: new URL(page) });
      assert.equal(controllerEndpoint(), endpoint);
    }
  } finally {
    Reflect.deleteProperty(globalThis, "location");
  }
});
