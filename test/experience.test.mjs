import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import {
  ViewMemory,
  assessmentTone,
  subjectsWithMarksFirst,
  swipeIntent,
  bindSwipe,
  routeKey,
  hasDraft,
  resetReadFilters,
} from "../web/experience.js";
import { render } from "../web/render.js";

test("view data is shared by subject/lesson navigation, expires and is bounded; clearing removes drafts and tabs", () => {
  let now = 0;
  const memory = new ViewMemory({ now: () => now, ttl: 120, limit: 2 });
  const route = { type: "section", id: "diary" };
  const result = { value: { subjects: [] } };
  memory.put(route, result);
  assert.equal(memory.get({ ...route, subject: "subject-0" }).result, result);
  assert.equal(memory.get({ ...route, lesson: "lesson-0" }).result, result);
  assert.notEqual(
    routeKey({ ...route, subject: "subject-0" }),
    routeKey(route),
  );
  assert.equal(memory.get({ ...route, classId: "different" }), null);
  now = 121;
  assert.equal(memory.get(route), null);
  assert.equal(memory.peek(route).result, result);
  memory.put(route, result, false, { fresh: false });
  assert.equal(memory.get(route), null);
  assert.equal(memory.peek(route).result, result);
  memory.put({ type: "section", id: "profile" }, {});
  memory.put({ type: "resource", id: "reader" }, {});
  assert.equal(memory.data.size, 2);
  memory.remember(route, {}, result, 180);
  memory.tabs.set("diary", route);
  memory.clear();
  assert.equal(memory.data.size + memory.views.size + memory.tabs.size, 0);
});
test("subjects are stably partitioned by marks without sorting by average or mutating source order", () => {
  const subjects = [
    { key: "empty-a", average: "12", entries: [] },
    { key: "marked-a", average: "4", entries: [{}] },
    { key: "empty-b", entries: [] },
    { key: "marked-b", average: "11", entries: [{}] },
  ];
  assert.deepEqual(
    subjectsWithMarksFirst(subjects).map((s) => s.key),
    ["marked-a", "marked-b", "empty-a", "empty-b"],
  );
  assert.equal(subjects[0].key, "empty-a");
});
test("assessment tones use consistent restrained categories and neutral fallback", () => {
  for (const [type, tone] of [
    ["Домашнє завдання", "homework"],
    ["Робота на уроці", "neutral"],
    ["Класна робота", "neutral"],
    ["Самостійна робота", "independent"],
    ["Контрольна робота", "control"],
    ["Диктант", "dictation"],
    ["Тематична атестація", "thematic"],
    ["Практична робота", "neutral"],
    ["Тест", "neutral"],
    ["Проєктна діяльність", "neutral"],
    ["Говоріння", "neutral"],
    ["Письмове завдання", "neutral"],
    ["Діагностична робота", "neutral"],
    ["Невідомий тип", "neutral"],
    ["", "regular"],
    ["Поточна", "regular"],
    ["  поточна  ", "regular"],
    ["  Домашнє   завдання ", "homework"],
  ])
    assert.equal(assessmentTone(type), "assessment-" + tone);
});
test("source defaults are not drafts; edited write fields survive read-filter resets", () => {
  const window = new Window();
  const previous = globalThis.document;
  globalThis.document = window.document;
  try {
    const view = render(
      {
        kind: "document",
        tree: [
          {
            type: "form",
            id: "synthetic-write",
            method: "POST",
            buttons: [],
            fields: [
              {
                name: "Message",
                type: "textarea",
                value: "Синтетичний початковий текст",
              },
              {
                name: "SendPush",
                type: "checkbox",
                value: "true",
                checked: true,
              },
            ],
          },
          {
            type: "form",
            id: "synthetic-filter",
            method: "GET",
            buttons: [],
            fields: [
              {
                name: "Period",
                type: "select",
                options: [
                  { value: "one", label: "Перший", selected: true },
                  { value: "two", label: "Другий" },
                ],
              },
            ],
          },
        ],
      },
      {},
    );
    assert.equal(hasDraft(view), false);
    view.querySelector("select").value = "two";
    assert.equal(hasDraft(view), false);
    view.querySelector("textarea").value = "Синтетична чернетка";
    assert.equal(hasDraft(view), true);
    resetReadFilters(view);
    assert.equal(view.querySelector("select").value, "one");
    assert.equal(view.querySelector("textarea").value, "Синтетична чернетка");
  } finally {
    globalThis.document = previous;
    window.happyDOM.abort();
  }
});
test("swipe thresholds reject vertical scrolling, short or slow movements", () => {
  assert.equal(swipeIntent({ dx: -100, dy: 10, elapsed: 180 }), 1);
  assert.equal(swipeIntent({ dx: 100, dy: 10, elapsed: 180 }), -1);
  assert.equal(swipeIntent({ dx: 60, dy: 80, elapsed: 180 }), 0);
  assert.equal(swipeIntent({ dx: 20, dy: 0, elapsed: 180 }), 0);
  assert.equal(swipeIntent({ dx: 100, dy: 0, elapsed: 2000 }), 0);
});
test("gesture handling leaves edge, interactive, canceled and multi-touch gestures alone and suppresses swipe clicks", () => {
  const window = new Window();
  const previous = globalThis.innerWidth;
  globalThis.innerWidth = 390;
  try {
    const node = window.document.createElement("div");
    const input = window.document.createElement("input");
    node.append(input);
    const calls = [];
    bindSwipe(node, (d) => calls.push(d));
    const pointer = (target, type, x, y, extra = {}) =>
      target.dispatchEvent(
        new window.PointerEvent(type, {
          bubbles: true,
          pointerType: "touch",
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX: x,
          clientY: y,
          ...extra,
        }),
      );
    pointer(node, "pointerdown", 10, 20);
    pointer(node, "pointerup", 150, 20);
    pointer(input, "pointerdown", 150, 20);
    pointer(input, "pointerup", 30, 20);
    pointer(node, "pointerdown", 300, 20);
    pointer(node, "pointercancel", 300, 20);
    pointer(node, "pointerup", 100, 20);
    pointer(node, "pointerdown", 300, 20);
    pointer(node, "pointerdown", 280, 20, { isPrimary: false, pointerId: 2 });
    pointer(node, "pointerup", 100, 20);
    assert.deepEqual(calls, []);
    pointer(node, "pointerdown", 300, 20);
    pointer(node, "pointerup", 100, 20);
    assert.deepEqual(calls, [1]);
    const click = new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true);
  } finally {
    globalThis.innerWidth = previous;
    window.happyDOM.abort();
  }
});
test("a calendar swipe suppresses Safari's compatibility click after replacing the date strip, but a new touch remains usable", () => {
  const window = new Window(),
    previous = globalThis.innerWidth;
  globalThis.innerWidth = 390;
  try {
    const doc = window.document,
      old = doc.createElement("div"),
      fresh = doc.createElement("div"),
      day = doc.createElement("button");
    fresh.append(day);
    doc.body.append(old);
    let clicks = 0;
    day.addEventListener("click", () => clicks++);
    bindSwipe(old, () => old.replaceWith(fresh));
    bindSwipe(fresh, () => {}, { allowDateButtons: true });
    day.className = "date-button";
    const pointer = (node, type, x) =>
      node.dispatchEvent(
        new window.PointerEvent(type, {
          bubbles: true,
          pointerType: "touch",
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX: x,
          clientY: 50,
        }),
      );
    pointer(old, "pointerdown", 270);
    pointer(old, "pointerup", 130);
    day.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    assert.equal(clicks, 0);
    pointer(day, "pointerdown", 130);
    pointer(day, "pointerup", 130);
    day.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    assert.equal(clicks, 1);
  } finally {
    globalThis.innerWidth = previous;
    window.happyDOM.abort();
  }
});
