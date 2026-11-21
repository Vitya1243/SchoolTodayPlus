import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createLessonSheet } from "../web/lesson-sheet.js";
function setup(reduce = false) {
  const window = new Window(),
    doc = window.document,
    dialog = doc.createElement("dialog");
  doc.body.append(dialog);
  window.matchMedia = () => ({ matches: reduce });
  const animations = [];
  let closes = 0;
  dialog.animate = (frames, options) => {
    let resolve, reject;
    const finished = new Promise((a, b) => {
      resolve = a;
      reject = b;
    });
    const animation = {
      frames,
      options,
      finished,
      finish: resolve,
      cancel: () => reject(new Error("cancelled")),
    };
    animations.push(animation);
    return animation;
  };
  const control = createLessonSheet(dialog, () => closes++);
  return {
    window,
    dialog,
    animations,
    control,
    get closes() {
      return closes;
    },
  };
}
test("lesson close is shared and finishes cleanup once after the animation", async () => {
  const s = setup();
  try {
    s.control.open();
    assert.equal(s.dialog.open, true);
    assert.equal(s.animations[0].options.duration, 280);
    const first = s.control.close({ animate: true }),
      second = s.control.close({ animate: true });
    assert.equal(first, second);
    assert.equal(s.closes, 0);
    assert.equal(s.dialog.open, true);
    s.animations.at(-1).finish();
    await first;
    assert.equal(s.closes, 1);
    assert.equal(s.dialog.open, false);
    assert.equal(s.dialog.dataset.motion, undefined);
  } finally {
    s.control.destroy();
    await s.window.happyDOM.close();
  }
});
test("immediate navigation interrupts dismissal without stale cleanup closing a new lesson", async () => {
  const s = setup();
  try {
    s.control.open();
    const dismissal = s.control.close({ animate: true });
    await s.control.close();
    await dismissal;
    assert.equal(s.closes, 1);
    s.control.open();
    s.animations[1].finish();
    await Promise.resolve();
    assert.equal(s.dialog.open, true);
    assert.equal(s.closes, 1);
    await s.control.close();
    assert.equal(s.closes, 2);
  } finally {
    s.control.destroy();
    await s.window.happyDOM.close();
  }
});
test("reduced motion opens and closes immediately without a movement animation", async () => {
  const s = setup(true);
  try {
    s.control.open();
    await s.control.close({ animate: true });
    assert.equal(s.animations.length, 0);
    assert.equal(s.dialog.open, false);
    assert.equal(s.closes, 1);
  } finally {
    s.control.destroy();
    await s.window.happyDOM.close();
  }
});
