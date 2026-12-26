import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { parseOther } from "../src/other-view.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { Features } from "../src/features.mjs";
import { Cache } from "../src/cache.mjs";
import { SECTIONS, readUrl } from "../src/policy.mjs";
import { renderOtherSection } from "../web/other.js";
import { renderOther } from "../web/ui.js";
import {
  otherSources,
  courseCardSource,
  courseSource,
  calendarEvents,
} from "./other-fixtures.mjs";
function parse(id, html = otherSources[id]) {
  const client = new SchoolClient();
  client.ownPupil = "101";
  const resources = new Resources(client);
  return {
    model: parseOther(html, {
      url: "https://school-today.com" + SECTIONS.find((s) => s.id === id).path,
      resources,
      ownPupil: "101",
    }),
    resources,
  };
}
const text = (n) => JSON.stringify(n);
test("secondary section adapters retain all real rows, read filters, links and disabled report values", () => {
  for (const id of [
    "tasks",
    "lessons",
    "courses",
    "library",
    "my-library",
    "news",
    "polls",
    "timesheet",
    "points",
    "meals",
  ]) {
    const { model } = parse(id);
    assert.equal(model.kind, "collection", id);
    assert.ok(model.groups.length, id);
    assert.ok(
      model.groups.some((g) => g.rows.length),
      id,
    );
    if (!["courses", "library", "my-library", "polls"].includes(id))
      assert.ok(model.filters.length, id);
    assert.equal(text(model).includes("synthetic-password"), false);
  }
  const { model } = parse("timesheet");
  assert.ok(text(model.groups[0].rows[0].cells[1]).includes("11"));
  assert.ok(text(model.groups[0].rows[0].cells[2]).includes("—"));
  const evaluation = parse("evaluation").model;
  assert.equal(evaluation.kind, "other-document");
  assert.ok(text(evaluation.content).includes("Ні"));
});
test("unknown secondary markup remains an honest safe document, never a fabricated empty collection", () => {
  const { model } = parse(
    "tasks",
    "<main><p>Змінена структура School Today.</p><script>alert(1)</script></main>",
  );
  assert.equal(model.kind, "other-document");
  assert.match(text(model.content), /Змінена структура/);
  assert.equal(text(model.content).includes("alert(1)"), false);
});

test("table adaptation preserves empty column positions and never publishes hidden read-only fields", () => {
  const { model } = parse("tasks");
  assert.equal(model.groups[0].rows[0].cells.length, 9);
  assert.deepEqual(model.groups[0].rows[0].cells[0].tree, []);
  assert.match(text(model.groups[0].rows[0].cells[4]), /Математика/);
  assert.equal(model.groups[0].rows[0].cells[0].metadata, undefined);
  const { model: report } = parse(
    "timesheet",
    '<main><table id="datatable"><thead><tr><th>Предмет</th><th>Бал</th></tr></thead><tbody><tr><td>Математика<input readonly type="hidden" value="hidden-synthetic-only"><input readonly type="password" value="password-synthetic-only"></td><td><input disabled value="11"></td></tr></tbody></table></main>',
  );
  assert.equal(text(report).includes("hidden-synthetic-only"), false);
  assert.equal(text(report).includes("password-synthetic-only"), false);
  assert.match(text(report.groups), /11/);
});

test("source date selectors use native date UI but submit the verified original date format", () => {
  const window = new Window(),
    previous = {
      document: globalThis.document,
      File: globalThis.File,
      FormData: globalThis.FormData,
    };
  Object.assign(globalThis, {
    document: window.document,
    File: window.File,
    FormData: window.FormData,
  });
  try {
    const { model } = parse(
      "points",
      '<main><form action="/PupilPoints"><input name="StartDate" value="10-01-2026"><input name="EndDate" value="10-31-2026"></form><table id="datatable"><thead><tr><th>Учень</th></tr></thead><tbody></tbody></table></main>',
    );
    const calls = [],
      view = renderOtherSection(model, {
        filter: (...args) => calls.push(args),
      });
    window.document.body.append(view);
    const input = view.querySelector('[name="StartDate"]');
    assert.equal(input.type, "date");
    assert.equal(input.value, "2026-10-01");
    input.value = "2026-10-03";
    view.querySelector("form button").click();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].StartDate, "10-03-2026");
    assert.equal(calls[0][1].EndDate, "10-31-2026");
  } finally {
    Object.assign(globalThis, previous);
    window.happyDOM.abort();
  }
});
test("course outlines never wait for materials; observed lesson links reuse the outline and cache the real partial", async () => {
  const calls = [];
  const client = new SchoolClient({
    fetchImpl: async (url) => {
      calls.push(url.pathname);
      return new Response(
        url.pathname === "/Course/Item"
          ? courseSource
          : "<main><h2>Рівняння</h2><p>Матеріал уроку.</p><script>throw Error()</script></main>",
        { headers: { "content-type": "text/html" } },
      );
    },
  });
  const resources = new Resources(client),
    s = { client, resources, cache: new Cache() },
    features = new Features({ persist: async () => {} });
  const id = resources.add("/Course/Item?courseID=2");
  const result = await features.resource(s, id);
  assert.equal(result.value.kind, "course");
  assert.equal(result.value.chapters.length, 1);
  assert.equal(result.value.lessons.length, 1);
  assert.equal(result.value.material, undefined);
  assert.deepEqual(calls, ["/Course/Item"]);
  const chapter = await features.resource(s, result.value.chapters[0].id);
  assert.equal(chapter.value.material, undefined);
  const lesson = await features.resource(s, chapter.value.lessons[0].id);
  assert.match(text(lesson.value.material), /Матеріал уроку/);
  assert.deepEqual(calls, [
    "/Course/Item",
    "/Course/Item",
    "/Course/LessonViewPartial",
  ]);
  await features.resource(s, chapter.value.lessons[0].id);
  await features.resource(s, id);
  assert.equal(calls.length, 3);
  await features.resource(s, chapter.value.lessons[0].id, { force: true });
  assert.equal(
    calls.length,
    5,
    "explicit refresh verifies the source page and refreshes the material too",
  );
  assert.throws(() => readUrl("/Course/LessonEditPartial?id=8"));
  assert.throws(() => readUrl("/CourseTest/TestQuestionEdit?id=8"));
});
test("secondary mobile views keep navigation/actions accessible, paginate locally, retain cards on search, and do not write on render", () => {
  const window = new Window(),
    previous = {
      document: globalThis.document,
      File: globalThis.File,
      FormData: globalThis.FormData,
    };
  Object.assign(globalThis, {
    document: window.document,
    File: window.File,
    FormData: window.FormData,
  });
  const calls = [];
  const actions = {
    section: (id) => calls.push(["section", id]),
    resource: (id) => calls.push(["resource", id]),
    preview: (...a) => calls.push(["write", ...a]),
    download: () => {},
    image: async () => null,
  };
  try {
    for (const id of [
      "tasks",
      "lessons",
      "courses",
      "library",
      "my-library",
      "news",
      "polls",
      "timesheet",
      "points",
      "meals",
      "wall",
      "evaluation",
    ]) {
      const { model } = parse(id),
        view = renderOtherSection(model, actions, { type: "section", id });
      assert.ok(view.classList.contains("other-ui"), id);
      assert.equal(view.querySelectorAll("script").length, 0);
    }
    assert.equal(calls.length, 0);
    const view = renderOtherSection(parse("tasks").model, actions),
      search = view.querySelector("input[type=search]");
    assert.equal(view.querySelectorAll(".other-record").length, 24);
    const first = view.querySelector(".other-record");
    search.value = "немає такого";
    search.dispatchEvent(new window.Event("input"));
    assert.equal(view.querySelectorAll(".other-record").length, 0);
    search.value = "";
    search.dispatchEvent(new window.Event("input"));
    assert.equal(view.querySelector(".other-record"), first);
    view.querySelector(".other-more").click();
    assert.equal(view.querySelectorAll(".other-record").length, 48);
    const menu = renderOther(
      SECTIONS.map((s) => ({ ...s, available: true })),
      actions,
    );
    assert.equal(menu.querySelectorAll(".menu-row").length, 15);
    assert.equal(menu.querySelectorAll(".menu-symbol").length, 15);
    assert.equal(calls.length, 0);
    const cal = renderOtherSection(
      { kind: "calendar", events: calendarEvents, classes: [] },
      actions,
    );
    assert.ok(cal.querySelectorAll(".other-month-day").length >= 28);
    const next = cal.querySelector('[aria-label="Наступний місяць"]');
    next.click();
    assert.ok(
      cal.querySelector(".other-month-toolbar strong").textContent.length > 3,
    );
    assert.equal(calls.length, 0);
  } finally {
    Object.assign(globalThis, previous);
    window.happyDOM.abort();
  }
});

test("wall posts extract native identity and attachments, with controls scoped to offered reactions", () => {
  const { model, resources } = parse(
    "wall",
    `<main>
    <form action="/ClassWall"><select name="SchoolYearID"><option value="1">2026/2027</option></select><select name="ClassID"><option value="2">9-А</option></select></form>
    <ul class="timeline"><li><div class="timeline-panel">
      <header class="timeline-heading"><img src="/images/example.png"><strong>Марта Тестова</strong></header>
      <span class="wall-subject">Геометрія</span><time datetime="2026-11-23T13:40">23.11 · 13:40</time>
      <div class="wall-message-text"><p>Завдання <em>для класу</em></p>
        <button class="btn-message-reaction" data-id="123_4">🙄 5</button>
        <a class="app-photo" href="https://schoolappweb.blob.core.windows.net/sample/photo.jpeg?sig=synthetic-signature">Фото</a>
      </div>
      <button class="btn-message-reaction" data-id="123_1">🙂 2</button>
      <button disabled class="btn-message-reaction" data-id="123_2">😍 3</button>
      <button class="btn-show-comments" data-id="123">Коментарі</button>
    </div></li></ul></main>`,
  );
  assert.equal(model.filters.length, 1);
  assert.equal(model.posts.length, 1);
  const post = model.posts[0];
  assert.equal(post.author, "Марта Тестова");
  assert.equal(post.subject, "Геометрія");
  assert.equal(post.date, "23.11 · 13:40");
  assert.ok(post.avatar?.id);
  assert.ok(text(post.tree).includes("для класу"));
  assert.equal(post.files[0].mediaType, "image");
  assert.equal(post.comments.length, 1);
  assert.deepEqual(
    post.reactions.map(({ emoji, count }) => [emoji, count]),
    [["🙂", 2]],
  );
  assert.equal(
    resources.get(post.reactions[0].id).definition.fields[0].value,
    "123_1",
  );
  assert.doesNotMatch(
    text(post),
    /synthetic-signature|123_[124]|потребує перевірки/,
  );
});

test("current course cards keep the old list identity, sanitized link and access metadata", () => {
  const { model } = parse("courses", courseCardSource());
  const r = model.groups[0].rows[0];
  assert.equal(r.courseKey, parse("courses").model.groups[0].rows[0].courseKey);
  assert.match(text(r.cells[0]), /Алгебра/);
  assert.match(text(r.cells[0]), /"kind":"page"/);
  assert.match(text(r.cells[2]), /Редагують усі/);
  assert.doesNotMatch(text(r), /courseID|sourceid/);
});
