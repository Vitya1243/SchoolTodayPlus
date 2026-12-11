import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { bottomNav } from "../web/ui.js";
import { gestureClickGuard } from "../web/experience.js";
function fixture(run) {
  const window = new Window(),
    doc = window.document,
    previousDocument = globalThis.document;
  globalThis.document = doc;
  const calls = [],
    nav = bottomNav(
      ["daybook", "diary", "profile"].map((id) => ({ id, available: true })),
      { tab: (id) => calls.push(id) },
      "daybook",
    ),
    buttons = [...nav.querySelectorAll("button")];
  doc.body.append(nav);
  const touch = (b, type = "touchstart", count = 1) => {
    const e = new window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "touches", {
      value: Array.from({ length: count }, (_, i) => ({ identifier: i })),
    });
    b.dispatchEvent(e);
    return e;
  };
  const pointer = (
    b,
    type = "pointerdown",
    pointerType = "touch",
    extra = {},
  ) =>
    b.dispatchEvent(
      new window.PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerType,
        button: 0,
        isPrimary: true,
        ...extra,
      }),
    );
  const click = (b, detail = 1) =>
    b.dispatchEvent(
      new window.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail,
      }),
    );
  try {
    run({ window, doc, nav, buttons, calls, touch, pointer, click });
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    window.happyDOM.abort();
  }
}
test("navigation activates inactive tabs on pointerdown and deduplicates both touch event streams", () =>
  fixture(({ buttons: [a, b, c], calls, pointer, touch, click }) => {
    for (const el of [b, c, a, b, a]) {
      const n = calls.length;
      pointer(el);
      const held = el.classList.contains("active");
      assert.equal(calls.length, n + (held ? 0 : 1));
      assert.equal(el.classList.contains("touch-pressed"), true);
      touch(el);
      assert.equal(calls.length, n + (held ? 0 : 1));
      pointer(el, "pointerup");
      assert.equal(el.classList.contains("touch-pressed"), false);
      touch(el, "touchend", 0);
      click(el);
      assert.equal(calls.length, n + 1);
    }
    assert.deepEqual(calls, ["diary", "other", "daybook", "diary", "daybook"]);
  }));
test("Touch Events-only input activates immediately and no movement, duration, cancel or end can undo it", () =>
  fixture(({ buttons: [, b, c], calls, touch, click, window }) => {
    assert.equal(touch(b).defaultPrevented, false);
    assert.equal(b.classList.contains("touch-pressed"), true);
    assert.deepEqual(calls, ["diary"]);
    touch(b, "touchmove");
    b.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
    touch(b, "touchcancel", 0);
    assert.equal(b.classList.contains("touch-pressed"), false);
    touch(b, "touchend", 0);
    assert.deepEqual(calls, ["diary"]);
    click(b);
    touch(c);
    assert.deepEqual(calls, ["diary", "other"]);
    click(c);
    assert.equal(calls.length, 2);
  }));
test("late compatibility clicks cannot resurrect an older tab or duplicate rapid same-tab presses", () =>
  fixture(({ buttons: [a, b], calls, pointer, touch, click }) => {
    for (const target of [a, b, a, a]) {
      pointer(target);
      touch(target);
      pointer(target, "pointerup");
    }
    for (const target of [a, a, b, a]) click(target);
    assert.deepEqual(calls, ["daybook", "diary", "daybook", "daybook"]);
  }));
test("pointer-only touch, mouse and pen start immediately; keyboard and assistive clicks remain available", () =>
  fixture(({ buttons: [, b], calls, pointer, click }) => {
    for (const type of ["touch", "mouse", "pen"]) {
      const n = calls.length;
      pointer(b, "pointerdown", type);
      assert.equal(calls.length, n + 1);
      pointer(b, "pointerup", type);
      click(b);
      assert.equal(calls.length, n + 1);
    }
    click(b, 0);
    assert.equal(calls.length, 4);
    click(b, 0);
    assert.equal(calls.length, 5);
  }));
test("an old gesture click guard never blocks navigation but still protects content", () =>
  fixture(({ nav, doc, buttons: [, b], calls, touch, click, window }) => {
    const guard = gestureClickGuard(nav);
    guard.until = performance.now() + 9000;
    touch(b);
    assert.deepEqual(calls, ["diary"]);
    click(b);
    assert.equal(calls.length, 1);
    click(b, 0);
    assert.equal(calls.length, 2);
    const bodyButton = doc.createElement("button");
    doc.body.append(bodyButton);
    let bodyClicks = 0;
    bodyButton.addEventListener("click", () => bodyClicks++);
    bodyButton.dispatchEvent(
      new window.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail: 1,
      }),
    );
    assert.equal(bodyClicks, 0);
  }));
test("unsupported tabs, non-primary pointers and right-clicks do not activate; a later touch-only contact still works", () =>
  fixture(({ buttons: [a, b], calls, pointer, touch, click, doc }) => {
    b.disabled = true;
    pointer(b);
    touch(b);
    click(b, 0);
    assert.equal(calls.length, 0);
    pointer(a, "pointerdown", "mouse", { button: 2 });
    pointer(a, "pointerdown", "touch", { isPrimary: false });
    assert.equal(calls.length, 0);
    pointer(a);
    pointer(a, "pointercancel");
    touch(a);
    assert.deepEqual(calls, ["daybook"]);
    touch(doc.body);
    assert.equal(calls.length, 1);
  }));
