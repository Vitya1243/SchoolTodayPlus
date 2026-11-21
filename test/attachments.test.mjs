import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { Cache } from "../src/cache.mjs";
import { Features } from "../src/features.mjs";
import { parseDaybook } from "../src/student-view.mjs";
import { parseHomeworkAttachments } from "../src/homework-attachments.mjs";
import { renderLesson } from "../web/mobile.js";
import {
  daybookFixture,
  homeworkAttachmentsFixture,
} from "./student-fixtures.mjs";
const setup = () => {
  const client = new SchoolClient();
  client.ownPupil = "123";
  return { client, resources: new Resources(client), cache: new Cache() };
};
test("homework manifest reads all six native photos and documents, never reply uploads, hidden fields, scripts or private source URLs", () => {
  const s = setup();
  const value = parseHomeworkAttachments(homeworkAttachmentsFixture, {
    resources: s.resources,
    url: "https://school-today.com/PupilLesson/HomeworkAnswer?ID=123&lessonType=0",
  });
  assert.equal(value.files.length, 8);
  assert.equal(value.files.filter((f) => f.mediaType === "image").length, 6);
  assert.equal(
    value.files.find((f) => f.filename === "task.pdf").mediaType,
    "pdf",
  );
  assert.equal(value.unavailable, 0);
  assert.equal(JSON.stringify(value).includes("https://"), false);
  assert.equal(JSON.stringify(value).includes("synthetic-only"), false);
  assert.equal(
    [...s.resources.records.values()].some((r) =>
      r.url.includes("student-only"),
    ),
    false,
  );
  assert.equal(globalThis.untrustedScriptExecuted, undefined);
});
test("empty, unsupported, expired and unreadable homework manifests remain different", () => {
  const s = setup(),
    options = {
      resources: s.resources,
      url: "https://school-today.com/PupilLesson/HomeworkAnswer",
    };
  const empty =
    '<div class="modal-content"><div class="modal-body"><div class="outside-form"><div class="form-control" disabled>ДЗ</div></div></div></div>';
  assert.deepEqual(parseHomeworkAttachments(empty, options).files, []);
  const unsafe = empty.replace(
    "ДЗ",
    '<a href="javascript:alert(1)">Bad</a><img src="https://outside.example.invalid/private.jpg"><a href="/Account/Delete?id=1">Delete</a>',
  );
  assert.equal(parseHomeworkAttachments(unsafe, options).unavailable, 3);
  assert.throws(
    () =>
      parseHomeworkAttachments('<div class="error">Unavailable</div>', options),
    (e) => e.code === "homework-attachments-schema-unexpected",
  );
  assert.throws(
    () =>
      parseHomeworkAttachments(
        '<form action="/Account/Login"><input type="password"></form>',
        options,
      ),
    (e) => e.code === "session-expired",
  );
});
test("only an account's registered HomeworkAnswer read handle can resolve a manifest; simultaneous reads share a cache and never POST", async () => {
  const s = setup();
  let calls = 0,
    persisted = 0;
  s.client.request = async (url) => {
    calls++;
    assert.match(url, /\/PupilLesson\/HomeworkAnswer\?/);
    return { url, contentType: "text/html", text: homeworkAttachmentsFixture };
  };
  const features = new Features({ persist: async () => persisted++ }),
    id = s.resources.add("/PupilLesson/HomeworkAnswer?ID=123&lessonType=0");
  const [a, b] = await Promise.all([
    features.homeworkAttachments(s, id),
    features.homeworkAttachments(s, id),
  ]);
  assert.deepEqual(a.value, b.value);
  assert.equal(calls, 1);
  assert.ok(persisted >= 1);
  await features.homeworkAttachments(s, id);
  assert.equal(calls, 1);
  await features.homeworkAttachments(s, id, { force: true });
  assert.equal(calls, 2);
  await assert.rejects(
    () => features.homeworkAttachments(setup(), id),
    (e) => e.code === "source-handle-not-found",
  );
  const other = s.resources.add("/Messages");
  await assert.rejects(
    () => features.homeworkAttachments(s, other),
    (e) => e.code === "not-homework-attachments",
  );
  assert.equal(calls, 2);
});
test("daybook exposes deferred attachment handles and preserves literal line breaks, ordered list numbering and live links safely", () => {
  const s = setup();
  const homework = `<div class="small text-break" style="word-wrap:break-word">1. Перше завдання\n2. Друге завдання\n3. Третє завдання</div><ol start="4" type="A"><li value="6">Пункт</li><li>Інший</li></ol><a href="https://example.invalid/task">Посилання</a><script>throw 1</script>`;
  const html = daybookFixture().replace(
    "Опрацюй тему та виконай вправи 21–24.",
    homework,
  );
  const model = parseDaybook(html, {
    url: "https://school-today.com/PupilDaybook",
    resources: s.resources,
    ownPupil: "123",
  });
  const lesson = model.days[0].lessons[0];
  assert.equal(lesson.homeworkAttachments.length, 1);
  assert.equal(s.resources.get(lesson.answer.id).title, "Відкрити відповідь");
  assert.equal(
    s.resources
      .get(lesson.homeworkAttachments[0])
      .url.includes("HomeworkAnswer"),
    true,
  );
  const window = new Window(),
    previous = globalThis.document;
  globalThis.document = window.document;
  try {
    let opened = 0;
    const card = renderLesson(
      lesson,
      {
        lesson: () => opened++,
        homeworkAttachments: () => window.document.createElement("div"),
      },
      { date: "2026-10-12" },
    );
    assert.match(
      card.querySelector(".lesson-homework .source-document").textContent,
      /1\. Перше завдання\n2\. Друге завдання\n3\. Третє завдання/,
    );
    assert.equal(card.querySelector("ol").start, 4);
    assert.equal(card.querySelector("ol").type, "A");
    assert.equal(card.querySelector("li").value, 6);
    const link = card.querySelector('a[href="https://example.invalid/task"]');
    assert.ok(link);
    link.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    assert.equal(opened, 0);
    assert.equal(card.querySelectorAll("script,[style],[onclick]").length, 0);
  } finally {
    globalThis.document = previous;
    window.happyDOM.abort();
  }
});
