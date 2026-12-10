import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// findBy* / waitFor wait 1 s by default, too short for a screen's first render while the whole
// suite runs in parallel.
configure({ asyncUtilTimeout: 5_000 });

// jsdom lacks these browser APIs used by charts and scroll-into-view.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
