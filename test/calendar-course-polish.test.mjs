import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { courseIdentity, renderOtherSection } from "../web/other.js";
import { parseDocument, Resources } from "../src/document.mjs";
import { parseOther } from "../src/other-view.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { todayISO } from "../web/ui.js";
const options = (path) => ({
  url: "https://school-today.com" + path,
  resources: new Resources(new SchoolClient()),
  ownPupil: "101",
});
function cell(html) {
  return parseDocument("<main>" + html + "</main>", options("/Course"));
}
async function dom(run) {
  const window = new Window(),
    keys = ["window", "document"],
    saved = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  window.Element.prototype.animate = undefined;
  Object.assign(globalThis, { window, document: window.document });
  try {
    await run(window);
  } finally {
    Object.assign(globalThis, saved);
    window.happyDOM.abort();
  }
}
test("course identity separates duplicate headings/descriptions without changing source content or distinct names", () => {
  const source = cell(
      '<h4><a href="/Course/Item?courseID=2">3D modelling</a></h4><div>3D modelling</div>',
    ),
    before = JSON.stringify(source);
  assert.equal(courseIdentity(source).name, "3D modelling");
  assert.deepEqual(courseIdentity(source).description, []);
  assert.equal(JSON.stringify(source), before);
  const biology = courseIdentity(
    cell(
      '<h4><a href="/Course/Item?courseID=3">Biology 9</a></h4><div>Курс біології 9-го класу</div>',
    ),
  );
  assert.equal(biology.name, "Biology 9");
  assert.deepEqual(biology.description, ["Курс біології 9-го класу"]);
  assert.equal(
    courseIdentity(cell("Math.Algebra 9 Math.Algebra 9")).name,
    "Math.Algebra 9",
  );
  assert.equal(
    courseIdentity(cell("Math.Algebra 9 Math.Algebra 10")).name,
    "Math.Algebra 9 Math.Algebra 10",
  );
  assert.equal(courseIdentity(cell("Go Go")).name, "Go Go");
});
export const compactCourseSource =
  '<main><div class="card-course"><table id="datatable"><thead><tr><th>Math.Algebra</th><th>Паралелі</th><th>Розділи</th><th>Уроки</th><th>Тести</th><th>Створено</th><th>Відповідальний</th><th>Приватність</th></tr></thead><tbody><tr><td><h4><a href="/Course/Item?courseID=2">Math.Algebra 9</a></h4><div>Math.Algebra 9</div></td><td>9</td><td>3</td><td>12</td><td>2</td><td>01.09.2026</td><td>Вчитель із прикладу</td><td>Редагують всі</td></tr></tbody></table></div></main>';
test("course details show three compact metrics, automatically load chapters and preserve collapsed metadata", () =>
  dom(async () => {
    const model = parseOther(compactCourseSource, options("/Course")),
      before = JSON.stringify(model),
      calls = [],
      root = renderOtherSection(model, {
        section: () => {},
        resource: (id) => calls.push(id),
        readResource: async () => ({
          kind: "course",
          chapters: [{ id: "chapter-1", label: "Нерівності" }],
          lessons: [],
        }),
      });
    document.body.append(root);
    assert.equal(
      root.querySelector(".course-row strong").textContent,
      "Math.Algebra 9",
    );
    root.querySelector(".course-row").click();
    assert.equal(root.querySelector("h2").textContent, "Math.Algebra 9");
    assert.deepEqual(
      [...root.querySelectorAll(".course-stat-value")].map((n) =>
        n.textContent.trim(),
      ),
      ["3", "12", "2"],
    );
    assert.equal(root.querySelectorAll(".course-stats .course-stat").length, 3);
    const details = root.querySelector("details");
    assert.equal(details.open, false);
    assert.match(details.textContent, /Приватність/);
    assert.match(details.textContent, /Редагують всі/);
    assert.match(details.textContent, /Відповідальний/);
    assert.equal(JSON.stringify(model), before);
    assert.equal(calls.length, 0);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      root.querySelector(".course-materials [aria-busy=true]"),
      null,
    );
    assert.equal(
      root.querySelector(".course-section-row span").textContent,
      "Нерівності",
    );
    root.querySelector(".course-materials button").click();
    assert.equal(calls.length, 1);
    root.localBack();
    assert.equal(root.querySelectorAll(".course-row").length, 1);
  }));
test("calendar keeps all coincident events and separate birthday/holiday markers without touching paging", () =>
  dom(() => {
    const month = todayISO().slice(0, 7),
      events = [
        {
          subject: "Канікули",
          start: month + "-12",
          end: month + "-19",
          isFullDay: true,
          isHoliday: true,
        },
        {
          subject: "д.н. Учень із прикладу",
          start: month + "-15",
          end: month + "-16",
          isFullDay: true,
        },
      ];
    const root = renderOtherSection(
        { kind: "calendar", events, classes: [] },
        { resource: () => {} },
      ),
      page = root.querySelector('[data-week="' + month + '-01"]'),
      day = page.querySelector('[data-day="' + month + '-15"]');
    assert.ok(day.classList.contains("range-holiday"));
    assert.ok(day.classList.contains("event-birthday"));
    assert.ok(day.classList.contains("has-multiple-events"));
    assert.match(day.getAttribute("aria-label"), /Канікули/);
    assert.match(day.getAttribute("aria-label"), /д.н./);
    day.click();
    assert.equal(root.querySelectorAll(".other-event").length, 2);
    assert.equal(root.querySelectorAll(".week-page").length, 9);
    assert.equal(
      page.querySelector('[data-day="' + month + '-19"].range-holiday'),
      null,
    );
  }));

test("automatic course reads reuse results and late chapters cannot replace a different selected course", () =>
  dom(async () => {
    const model = parseOther(compactCourseSource, options("/Course"));
    model.groups[0].rows.push({
      cells: [
        cell('<h4><a href="/Course/Item?courseID=3">Інший курс</a></h4>'),
      ],
    });
    const pending = [],
      root = renderOtherSection(model, {
        readResource: () => new Promise((resolve) => pending.push(resolve)),
        section: () => {},
      }),
      settle = () => new Promise((resolve) => setImmediate(resolve));
    document.body.append(root);
    root.querySelectorAll(".course-row")[0].click();
    await settle();
    assert.equal(pending.length, 1);
    assert.equal(
      root.querySelector(".course-materials").getAttribute("aria-busy"),
      "true",
    );
    root.localBack();
    root.querySelectorAll(".course-row")[1].click();
    await settle();
    pending[1]({
      kind: "course",
      chapters: [{ id: "second", label: "Розділ іншого курсу" }],
    });
    await settle();
    pending[0]({
      kind: "course",
      chapters: [{ id: "first", label: "Нерівності" }],
    });
    await settle();
    assert.equal(
      root.querySelector(".course-section-row span").textContent,
      "Розділ іншого курсу",
    );
    root.localBack();
    root.querySelector(".course-row").click();
    await settle();
    assert.equal(pending.length, 2);
    assert.equal(
      root.querySelector(".course-section-row span").textContent,
      "Нерівності",
    );
  }));

test("failed course reads remain errors and retry can load chapters", () =>
  dom(async () => {
    let reads = 0;
    const root = renderOtherSection(
      parseOther(compactCourseSource, options("/Course")),
      {
        readResource: async () => {
          if (++reads === 1) throw Error("network");
          return {
            kind: "course",
            chapters: [{ id: "chapter", label: "Розділ 1" }],
          };
        },
      },
    );
    document.body.append(root);
    root.querySelector(".course-row").click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(
      root.querySelector(".course-materials").textContent,
      /Не вдалося/,
    );
    root.querySelector(".course-materials button").click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reads, 2);
    assert.equal(root.querySelectorAll(".course-section-row").length, 1);
  }));

test("chapter view exposes source lessons immediately, preserves material and uses the selected chapter title", () =>
  dom(() => {
    const model = parseOther(
      '<main><select id="CourseID"><option selected>Алгебра 9</option></select><a href="/Course/Item?courseID=2&chapterId=3">Нерівності</a><a href="/Course/Item?courseID=2&chapterId=3&itemId=8&itemType=0">Числові нерівності</a></main>',
      options("/Course/Item?courseID=2&chapterId=3"),
    );
    assert.equal(model.chapterTitle, "Нерівності");
    assert.equal(model.title, "Алгебра 9");
    model.material = cell("<p>Матеріал уроку</p>");
    const calls = [],
      root = renderOtherSection(model, { resource: (id) => calls.push(id) });
    document.body.append(root);
    assert.equal(root.querySelector("h2").textContent, "Нерівності");
    const lesson = root.querySelector(".course-section-row");
    assert.equal(lesson.closest("details"), null);
    assert.match(root.textContent, /Матеріал уроку/);
    lesson.click();
    assert.deepEqual(calls, [model.lessons[0].id]);
  }));
