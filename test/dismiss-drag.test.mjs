import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { bindDismissDrag } from "../web/dismiss-drag.js";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function setup() {
  const w = new Window(),
    root = w.document.createElement("div"),
    button = w.document.createElement("button");
  root.append(button);
  w.document.body.append(root);
  const calls = [];
  const drag = bindDismissDrag(root, {
    height: () => 500,
    onStart: () => calls.push("start"),
    onMove: (y) => calls.push(["move", y]),
    onEnd: (e) => calls.push(e),
    onCancel: () => calls.push("cancel"),
  });
  const pointer = (type, x, y, target = root) =>
    target.dispatchEvent(
      new w.PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        clientX: x,
        clientY: y,
      }),
    );
  const touch = (type, points, target = root) => {
    const e = new w.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(e, {
      touches: {
        value: points.map(([x, y], i) => ({
          identifier: i,
          clientX: x,
          clientY: y,
        })),
      },
      changedTouches: { value: [{ identifier: 0 }] },
    });
    target.dispatchEvent(e);
    return e;
  };
  return { w, root, button, calls, drag, pointer, touch };
}
test("drag follows downward movement, cancels short pull, and commits sufficient distance", async () => {
  const s = setup();
  try {
    s.pointer("pointerdown", 100, 100);
    s.pointer("pointermove", 100, 150);
    await new Promise((resolve) => s.w.requestAnimationFrame(resolve));
    assert.ok(s.calls.some((c) => Array.isArray(c) && c[1] === 50));
    await wait(110);
    s.pointer("pointerup", 100, 150);
    assert.equal(s.calls.at(-1).dismiss, false);
    s.pointer("pointerdown", 100, 100);
    s.pointer("pointermove", 100, 240);
    s.pointer("pointerup", 100, 240);
    assert.equal(s.calls.at(-1).dismiss, true);
  } finally {
    s.drag.destroy();
    await s.w.happyDOM.close();
  }
});
test("horizontal pan, controls and pinch are left native; touch/pointer contacts do not double claim", async () => {
  const s = setup();
  try {
    s.pointer("pointerdown", 100, 100, s.button);
    s.pointer("pointermove", 100, 250, s.button);
    s.pointer("pointerup", 100, 250, s.button);
    assert.equal(s.calls.length, 0);
    s.touch("touchstart", [[100, 100]]);
    const horizontal = s.touch("touchmove", [[170, 102]]);
    assert.equal(horizontal.defaultPrevented, false);
    assert.equal(s.calls.length, 0);
    s.root.dispatchEvent(
      new s.w.PointerEvent("pointerdown", {
        pointerType: "touch",
        isPrimary: true,
        button: 0,
      }),
    );
    s.touch("touchstart", [[100, 100]]);
    s.touch("touchmove", [[100, 130]]);
    await wait(25);
    assert.equal(s.calls.filter((c) => c === "start").length, 1);
    s.touch("touchstart", [
      [100, 130],
      [140, 140],
    ]);
    assert.equal(s.calls.at(-1), "cancel");
    s.touch("touchend", []);
    assert.equal(
      s.calls.filter((c) => typeof c === "object" && !Array.isArray(c)).length,
      0,
    );
  } finally {
    s.drag.destroy();
    await s.w.happyDOM.close();
  }
});
test("a new button tap is never swallowed by the preceding drag click guard", async () => {
  const s = setup();
  try {
    let clicked = 0;
    s.button.onclick = () => clicked++;
    s.pointer("pointerdown", 100, 100);
    s.pointer("pointermove", 100, 150);
    s.pointer("pointerup", 100, 150);
    s.pointer("pointerdown", 100, 150, s.button);
    s.pointer("pointerup", 100, 150, s.button);
    s.button.dispatchEvent(
      new s.w.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail: 1,
      }),
    );
    assert.equal(clicked, 1);
  } finally {
    s.drag.destroy();
    await s.w.happyDOM.close();
  }
});
