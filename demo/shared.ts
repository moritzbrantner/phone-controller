import { controllerEndpoint } from "../web/phone-controller.js";

/** The local demo server also runs the pairing rooms. A published demo uses the hosted service. */
export const apiBase = location.protocol === "http:" ? location.origin : controllerEndpoint();

/** The invitation code, when a phone opened this page. */
export const invitation = new URL(location.href).searchParams.get("pad");

export function find<T extends Element>(selector: string, type: new () => T): T {
  const found = document.querySelector(selector);
  if (!(found instanceof type)) {
    throw new Error("The page has no " + selector);
  }
  return found;
}

export function drawing(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("The demo needs a 2D canvas");
  }
  return context;
}
