import { Component, Fragment, createRef, h, render } from "preact";
import { batch, effect, signal } from "@preact/signals-core";

export { Component, Fragment, batch, createRef, effect, h, render, signal };

const UI_KEY = Symbol.for("ml.ui");

export function installUiRuntime() {
  if (!globalThis[UI_KEY]) {
    Object.defineProperty(globalThis, UI_KEY, {
      value: Object.freeze({ h, Fragment, render, Component, createRef, signal, batch, effect }),
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }
  return globalThis[UI_KEY];
}
