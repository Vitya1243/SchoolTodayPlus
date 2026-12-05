import test from "node:test";
import assert from "node:assert/strict";
import { dragSpring } from "../web/drag-physics.js";
import { inputMode } from "../web/input-mode.js";
import { Window } from "happy-dom";
const point = (frame) => frame.transform.match(/-?[\d.]+(?=px)/g).map(Number);
test("release velocity changes only drag trajectories and carries a diagonal flick forward", () => {
  const slow = dragSpring({ x: 50, y: 80, height: 800, dismiss: true }),
    fast = dragSpring({
      x: 50,
      y: 80,
      vx: 1,
      vy: 2.5,
      height: 800,
      dismiss: true,
    });
  assert.deepEqual(point(fast.frames[0]), [50, 80]);
  assert.ok(fast.duration < slow.duration);
  assert.ok(point(fast.frames[1])[0] > 50);
  assert.ok(point(fast.frames.at(-1))[1] > 800);
  const back = dragSpring({ x: 40, y: 35, vy: 0.8 });
  assert.ok(point(back.frames[1])[1] > 35);
  assert.deepEqual(point(back.frames.at(-1)), [0, 0]);
  assert.ok(back.duration <= 700);
  assert.equal(back.easing, "linear");
});
test("input modality survives DOM replacement and compatibility mouse events without losing keyboard distinction", async () => {
  const w = new Window();
  try {
    const doc = w.document,
      input = inputMode(doc);
    doc.dispatchEvent(new w.Event("touchstart", { bubbles: true }));
    doc.body.replaceChildren(doc.createElement("button"));
    doc.dispatchEvent(
      new w.PointerEvent("pointerdown", {
        pointerType: "mouse",
        bubbles: true,
      }),
    );
    assert.equal(input.touch(), true);
    assert.equal(doc.documentElement.hasAttribute("data-touch-focus"), true);
    const field = doc.createElement("textarea");
    doc.body.append(field);
    field.dispatchEvent(
      new w.KeyboardEvent("keydown", { key: "a", bubbles: true }),
    );
    assert.equal(input.touch(), true);
    field.dispatchEvent(
      new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    );
    assert.equal(doc.documentElement.hasAttribute("data-touch-focus"), false);
    doc.dispatchEvent(
      new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    assert.equal(input.touch(), false);
    doc.dispatchEvent(new w.Event("touchend", { bubbles: true }));
    assert.equal(input.touch(), true);
    assert.equal(inputMode(doc), input);
  } finally {
    await w.happyDOM.close();
  }
});
