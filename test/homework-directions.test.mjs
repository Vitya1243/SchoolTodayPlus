import test from "node:test";
import assert from "node:assert/strict";
import * as c from "cheerio";
import { Window } from "happy-dom";
import { parseDaybook } from "../src/student-view.mjs";
import { Resources, parseDocument } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { homeworkSnapshot } from "../cloud/push-changes.mjs";
import { renderLesson, refreshHomeworkUI } from "../web/mobile.js";
import {
  homeworkParts,
  homeworkAttachmentKey,
  legacyHomework,
} from "../web/attachment-model.js";
import { createAttachments } from "../web/attachments.js";
import { AccountState } from "../cloud/account-state.mjs";
import { daybookFixture } from "./student-fixtures.mjs";
const opts = () => ({
  url: "https://school-today.com/PupilDaybook",
  ownPupil: "123",
  resources: new Resources(new SchoolClient()),
});
export function homeworkDirectionsFixture({
  current = "1. Перше завдання\n2. Друге завдання",
  next = "Наступна вправа",
  currentFile = "current.pdf",
  nextFile = "next.pdf",
  currentId = "801",
  nextId = "802",
} = {}) {
  const $ = c.load(daybookFixture()),
    card = $(".lesson-card").first();
  card.find(".btnAnswer").remove();
  const make = (label, value, id, file, cls) =>
    `<div class="${cls}"><div><i class="fas fa-arrow-right"></i><span class="homework-title">${label}</span></div><div><button class="btnAnswer" data-url="/PupilLesson/HomeworkAnswer?ID=${id}&lessonType=0">Відповідь</button><div class="small text-break">${value}</div><a href="https://schoolappweb.blob.core.windows.net/test/${file}" download>Файл</a></div></div>`;
  card
    .find(".homework-column")
    .html(
      (current === null
        ? ""
        : make(
            "Домашнє завдання на сьогодні",
            current,
            currentId,
            currentFile,
            "mb-1",
          )) +
        (next === null
          ? ""
          : make(
              "Домашнє завдання на майбутнє",
              next,
              nextId,
              nextFile,
              "mt-3",
            )),
    );
  return $.html();
}
function parse(html = homeworkDirectionsFixture()) {
  const options = opts();
  return { model: parseDaybook(html, options), options };
}
const text = (doc) => {
  const walk = (n) =>
    n.type === "text" ? n.value : (n.children || []).map(walk).join(" ");
  return doc.tree.map(walk).join(" ").replace(/\s+/g, " ").trim();
};
async function dom(run) {
  const w = new Window(),
    keys = ["window", "document", "requestAnimationFrame"],
    saved = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, {
    window: w,
    document: w.document,
    requestAnimationFrame: (cb) => queueMicrotask(cb),
  });
  w.Element.prototype.animate = undefined;
  try {
    await run(w);
  } finally {
    Object.assign(globalThis, saved);
    await w.happyDOM.close();
  }
}
const wait = () => new Promise((resolve) => setTimeout(resolve, 35));

test("native headings, not identical arrow classes, separate complete homework content, files and manifests", () => {
  const { model, options } = parse(),
    lesson = model.days[0].lessons[0],
    parts = lesson.homeworkAssignments;
  assert.equal(model.homeworkSchema, 2);
  assert.deepEqual(
    parts.map((p) => p.direction),
    ["current", "next"],
  );
  assert.match(text(parts[0].homework), /Перше завдання/);
  assert.doesNotMatch(text(parts[0].homework), /Наступна вправа/);
  assert.match(text(parts[1].homework), /Наступна вправа/);
  assert.match(
    options.resources.get(parts[0].homeworkAttachments[0]).url,
    /ID=801/,
  );
  assert.match(
    options.resources.get(parts[1].homeworkAttachments[0]).url,
    /ID=802/,
  );
  assert.equal(lesson.homework, parts[0].homework);
  assert.equal(lesson.homeworkAttachments, parts[0].homeworkAttachments);
  const mixed = JSON.stringify(parts);
  assert.ok(!mixed.includes("<script>"));
  assert.notEqual(parts[0].homeworkRef.key, parts[1].homeworkRef.key);
  const nextOnly = parse(homeworkDirectionsFixture({ current: null })).model
    .days[0].lessons[0];
  assert.equal(nextOnly.homework.tree.length, 0);
  assert.equal(nextOnly.homeworkAttachments.length, 0);
  assert.equal(nextOnly.homeworkRef, null);
  const nested = c.load(homeworkDirectionsFixture());
  const column = nested(".homework-column").first();
  column.wrapInner("<section></section>");
  column.children().append("<p>Додаткова примітка</p>");
  const preserved = parse(nested.html()).model.days[0].lessons[0]
    .homeworkAssignments;
  assert.match(
    preserved.map((part) => text(part.homework)).join(" "),
    /Додаткова примітка/,
  );
});
test("task versions and identities remain independent by direction, date and source content", () => {
  const get = (html) =>
    parse(html).model.days[0].lessons[0].homeworkAssignments;
  const a = get(homeworkDirectionsFixture()),
    b = get(homeworkDirectionsFixture({ next: "Змінена наступна вправа" }));
  assert.deepEqual(a[0].homeworkRef, b[0].homeworkRef);
  assert.equal(a[1].homeworkRef.key, b[1].homeworkRef.key);
  assert.notEqual(a[1].homeworkRef.version, b[1].homeworkRef.version);
  const file = get(
    homeworkDirectionsFixture({ currentFile: "replacement.pdf" }),
  );
  assert.notEqual(file[0].homeworkRef.version, a[0].homeworkRef.version);
  assert.deepEqual(file[1].homeworkRef, a[1].homeworkRef);
  const again = get(homeworkDirectionsFixture());
  assert.deepEqual(
    a.map((p) => p.homeworkRef),
    again.map((p) => p.homeworkRef),
  );
  assert.notEqual(
    homeworkAttachmentKey(a[0], "2026-10-12"),
    homeworkAttachmentKey(a[1], "2026-10-12"),
  );
  const noNext = get(homeworkDirectionsFixture({ next: null }));
  assert.deepEqual(noNext[0].homeworkRef, a[0].homeworkRef);
});
test("one homework block shows both parts immediately and only the chosen part receives completion styling", () =>
  dom(() => {
    const lesson = parse().model.days[0].lessons[0],
      states = new Set(),
      calls = [],
      actions = {
        lesson: () => calls.push("lesson"),
        homeworkState: (ref) => ({ done: states.has(ref.key), enabled: true }),
        toggleHomework: (ref) => {
          states.has(ref.key) ? states.delete(ref.key) : states.add(ref.key);
          refreshHomeworkUI(card, actions);
        },
      };
    const card = renderLesson(lesson, actions, { date: "2026-10-12" });
    document.body.append(card);
    assert.equal(card.querySelectorAll(".lesson-homework").length, 1);
    assert.equal(card.querySelectorAll(".homework-part").length, 2);
    assert.equal(card.querySelectorAll(".lesson-homework details").length, 0);
    assert.match(
      card.querySelector(".homework-part").textContent,
      /ДЗ на поточний урок/,
    );
    assert.match(
      card.querySelectorAll(".homework-part")[1].textContent,
      /ДЗ на наступний урок/,
    );
    const toggles = card.querySelectorAll(".homework-toggle");
    assert.match(toggles[0].getAttribute("aria-label"), /на поточний урок/);
    assert.match(toggles[1].getAttribute("aria-label"), /на наступний урок/);
    toggles[1].click();
    assert.equal(card.querySelectorAll(".homework-completed").length, 1);
    assert.equal(
      card.querySelector(".homework-completed").dataset.homeworkDirection,
      "next",
    );
    assert.deepEqual(calls, []);
    toggles[0].click();
    assert.equal(states.size, 2);
    toggles[1].click();
    assert.equal(states.size, 1);
    const hidden = renderLesson(
      lesson,
      { ...actions, showNextHomework: () => false },
      { date: "2026-10-12" },
    );
    assert.equal(hidden.querySelectorAll(".homework-toggle").length, 1);
    assert.equal(hidden.querySelector("h4").textContent, "Домашнє завдання");
    assert.equal(hidden.querySelector(".homework-direction"), null);
    assert.doesNotMatch(
      hidden.querySelector(".lesson-homework").textContent,
      /Наступна вправа/,
    );
    assert.equal(states.size, 1);
    const futureOnly = renderLesson(
      parse(homeworkDirectionsFixture({ current: null })).model.days[0]
        .lessons[0],
      { showNextHomework: () => false },
    );
    assert.equal(futureOnly.querySelector(".lesson-homework"), null);
  }));
test("background attachment loading and compact indicators stay inside their homework part without duplicate requests", () =>
  dom(async () => {
    const lesson = parse().model.days[0].lessons[0],
      requests = [],
      service = createAttachments({
        getScope: () => "alpha",
        online: () => true,
        api: async (path) => {
          requests.push(path);
          return {
            value: {
              files: [
                {
                  id: path.includes(
                    encodeURIComponent(
                      lesson.homeworkAssignments[0].homeworkAttachments[0],
                    ),
                  )
                    ? "current-file"
                    : "next-file",
                  label: "Документ.pdf",
                  mediaType: "pdf",
                },
              ],
            },
            updatedAt: new Date().toISOString(),
          };
        },
      });
    const card = renderLesson(
      lesson,
      { homeworkAttachments: (p, k, o) => service.renderDiscovery(p, k, o) },
      { date: "2026-10-12" },
    );
    document.body.append(card);
    service.planDays([{ date: "2026-10-12", lessons: [lesson] }]);
    service.mount(card);
    await wait();
    assert.equal(requests.length, 2);
    assert.equal(card.querySelectorAll(".attachment-count").length, 2);
    const entries = [...card.querySelectorAll(".homework-attachments")];
    assert.notEqual(
      entries[0].dataset.attachmentKey,
      entries[1].dataset.attachmentKey,
    );
    service.mount(card);
    await wait();
    assert.equal(requests.length, 2);
    service.clear();
    const offRequests = [],
      off = createAttachments({
        getScope: () => "alpha",
        online: () => true,
        showNextHomework: () => false,
        api: async (path) => {
          offRequests.push(path);
          return { value: { files: [] }, updatedAt: new Date().toISOString() };
        },
      });
    off.planDays([{ date: "2026-10-12", lessons: [lesson] }]);
    await wait();
    assert.equal(offRequests.length, 1);
    assert.ok(
      offRequests[0].includes(
        encodeURIComponent(
          lesson.homeworkAssignments[0].homeworkAttachments[0],
        ),
      ),
    );
    off.clear();
  }));
test("the snapshot change does not replay old homework Push and still detects edits in either direction", () => {
  const html = homeworkDirectionsFixture(),
    { model, options } = parse(html),
    legacy = structuredClone(model),
    $ = c.load(html),
    q = $(".lesson-card").first().find(".homework-column").clone();
  q.find(".homework-title,button,input,select,textarea,script,style").remove();
  legacy.days[0].lessons[0].homework = parseDocument(
    "<main>" + q.html() + "</main>",
    { ...options, preserveTextLines: true },
  );
  delete legacy.days[0].lessons[0].homeworkAssignments;
  assert.deepEqual(
    homeworkSnapshot(legacy, options.resources).values,
    homeworkSnapshot(model, options.resources).values,
  );
  const changed = parse(
    homeworkDirectionsFixture({ next: "Нове майбутнє ДЗ" }),
  );
  assert.notDeepEqual(
    homeworkSnapshot(model, options.resources).values,
    homeworkSnapshot(changed.model, changed.options.resources).values,
  );
});
test("old mixed offline snapshots retain their data but cannot write a combined completion as a typed task", () =>
  dom(() => {
    const { model } = parse(),
      lesson = model.days[0].lessons[0];
    delete model.homeworkSchema;
    model.source = {
      tree: [{ type: "text", value: "Домашнє завдання на майбутнє" }],
    };
    delete lesson.homeworkAssignments;
    assert.ok(legacyHomework(model));
    const card = renderLesson(
      lesson,
      { toggleHomework: () => assert.fail("must not write") },
      { legacyHomework: true },
    );
    assert.equal(card.querySelector(".homework-toggle"), null);
    assert.match(card.textContent, /Збережене домашнє завдання/);
  }));
test("the next-homework preference defaults on and persists independently without removing completion data", async () => {
  const data = new Map(),
    state = new AccountState({
      get: async (k) => structuredClone(data.get(k)),
      set: async (k, v) => data.set(k, structuredClone(v)),
    });
  const id = "a".repeat(64);
  await state.call("register", {
    id,
    createdAt: Date.now(),
    expires: Date.now() + 86400000,
    metadata: {},
    migrationToken: "synthetic",
  });
  assert.equal((await state.call("view", { id })).showNextHomework, true);
  await state.call("preferences", { id, showNextHomework: false });
  await state.call("preferences", { id, markHomework: false });
  assert.equal((await state.call("view", { id })).showNextHomework, false);
  await assert.rejects(
    state.call("preferences", { id, showNextHomework: "false" }),
  );
});
