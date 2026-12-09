import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { mountLaboratory, renderLaboratory } from "../web/laboratory.js";
const tick = () => new Promise((r) => setImmediate(r)),
  key = (n) => String(n).padStart(64, "a");
const courses = [
  {
    id: "course-1",
    stableKey: key(1),
    label: "Synthetic 3D course",
    mode: "edit-all",
  },
  { id: "course-2", stableKey: key(2), label: "Art history", mode: "view" },
  { id: "course-3", stableKey: key(3), label: "Mathematics", mode: "view" },
];
async function ui(work) {
  const w = new Window({ url: "https://example.invalid" }),
    before = {
      document: globalThis.document,
      window: globalThis.window,
      localStorage: globalThis.localStorage,
    };
  Object.assign(globalThis, {
    document: w.document,
    window: w,
    localStorage: w.localStorage,
  });
  const root = renderLaboratory();
  document.body.append(root);
  try {
    await work({
      w,
      root,
      mount: (api, options = {}) =>
        mountLaboratory(
          root,
          api,
          {
            authenticated: true,
            cacheScope: "synthetic",
            admin: { role: "user" },
          },
          () => true,
          options,
        ),
      click: (label) =>
        [
          ...(document.querySelector("dialog[open]") || root).querySelectorAll(
            "button",
          ),
        ]
          .find((b) => b.textContent === label)
          ?.click(),
    });
  } finally {
    for (const d of document.querySelectorAll("dialog")) d.close();
    root.remove();
    await tick();
    Object.assign(globalThis, before);
    await w.happyDOM.abort();
  }
}
test("compact library groups pins and recency, filters instantly and restores the search target without agenda traffic", () =>
  ui(async (f) => {
    const calls = [],
      remembered = [];
    await f.mount(
      async (path) => {
        calls.push(path);
        return { courses, preferences: { pinned: [key(2)], recent: [key(1)] } };
      },
      { remember: (v) => remembered.push(v) },
    );
    assert.equal(f.root.querySelectorAll(".lab-tabs button").length, 2);
    assert.equal(f.root.querySelector(".lab-hero"), null);
    assert.equal(f.root.querySelectorAll(".lab-course-row").length, 3);
    const groups = [...f.root.querySelectorAll(".lab-course-group>h3")].map(
      (n) => n.textContent,
    );
    assert.deepEqual(groups, ["Закріплені", "Недавно відкриті", "Усі курси"]);
    f.click("Закріплені");
    assert.equal(f.root.querySelectorAll(".lab-course-row").length, 1);
    assert.match(
      f.root.querySelector(".lab-course-row").textContent,
      /Art history/,
    );
    f.click("Усі");
    const search = f.root.querySelector("input[type=search]");
    search.value = "3D";
    search.dispatchEvent(new f.w.Event("input"));
    assert.equal(f.root.querySelectorAll(".lab-course-row").length, 1);
    assert.equal(remembered.at(-1).query, "3D");
    assert.equal(remembered.at(-1).filter, "all");
    assert.deepEqual(calls, ["/api/laboratory/catalog"]);
  }));
test("old agenda history targets return to courses without requesting a duplicate timetable", () =>
  ui(async (f) => {
    const calls = [];
    await f.mount(
      async (path) => {
        calls.push(path);
        return { courses: [] };
      },
      { target: { type: "agenda" } },
    );
    assert.deepEqual(calls, ["/api/laboratory/catalog"]);
    assert.equal(f.root.dataset.screen, "courses");
    assert.doesNotMatch(f.root.textContent, /Заняття/);
  }));
test("pin failure is visible and never automatically replays its POST", () =>
  ui(async (f) => {
    const calls = [];
    await f.mount(async (path, o) => {
      calls.push({ path, method: o.method || "GET" });
      if (path.endsWith("/catalog"))
        return { courses, preferences: { pinned: [], recent: [] } };
      throw { code: "offline", network: true };
    });
    f.root.querySelector(".lab-pin").click();
    await tick();
    assert.match(
      document.querySelector("dialog[open]").textContent,
      /Мережева помилка/,
    );
    assert.equal(calls.filter((c) => c.method === "POST").length, 1);
    f.click("Повторити читання");
    await tick();
    assert.equal(calls.filter((c) => c.method === "POST").length, 1);
    assert.equal(calls.at(-1).method, "GET");
  }));
test("chapter picker shows one loaded lesson list, searches locally and follows the selected native handle", () =>
  ui(async (f) => {
    const calls = [];
    await f.mount(
      async (path, o) => {
        calls.push({ path, method: o.method || "GET" });
        if (path.endsWith("course-state"))
          return { preferences: { pinned: [], recent: [] } };
        const second = path.endsWith("chapter-2");
        return {
          course: courses[0],
          chapters: [
            {
              id: "chapter-1",
              label: "First chapter",
              loaded: !second,
              canCreate: true,
              lessons: second
                ? []
                : [{ id: "l1", label: "First lesson", lesson: true }],
            },
            {
              id: "chapter-2",
              label: "Second chapter",
              loaded: second,
              canCreate: true,
              lessons: second
                ? [{ id: "l2", label: "Second lesson", lesson: true }]
                : [],
            },
          ],
        };
      },
      { target: { type: "course", id: "course-1" } },
    );
    assert.equal(f.root.querySelectorAll(".lab-lesson-row").length, 1);
    assert.doesNotMatch(f.root.textContent, /First chapterSecond chapter/);
    f.root.querySelector(".lab-chapter-switch").click();
    assert.equal(document.querySelectorAll(".lab-picker-option").length, 2);
    document.querySelectorAll(".lab-picker-option")[1].click();
    await tick();
    assert.match(
      f.root.querySelector(".lab-lesson-list").textContent,
      /Second lesson/,
    );
    assert.ok(calls.some((c) => c.path.endsWith("resourceId=chapter-2")));
    assert.equal(f.root.querySelectorAll(".lab-new-lesson").length, 1);
  }));
test("editor panels preserve both draft fields through switches and submit one preview before explicit confirmation", () =>
  ui(async (f) => {
    localStorage.setItem("vtoday-confirmation:synthetic:important", "on");
    let meta,
      confirms = 0;
    const lesson = {
      resourceId: "lesson",
      title: "Synthetic lesson",
      revision: "v1",
      values: {
        Name: "Synthetic lesson",
        DescriptionString: "<p>Old content</p>",
        Homework: "<p>Old homework</p>",
      },
      files: [],
    };
    await f.mount(
      async (path, o) => {
        if (path.includes("/lesson?")) return lesson;
        if (path.endsWith("/preview")) {
          meta = JSON.parse(o.form.get("meta"));
          return {
            ...lesson,
            values: meta.values,
            confirmationId: "one-use",
            files: [],
            removed: [],
          };
        }
        if (path.endsWith("/confirm")) confirms++;
        return {};
      },
      { target: { type: "edit", id: "lesson" } },
    );
    const panels = f.root.querySelectorAll("[role=tabpanel]");
    assert.equal([...panels].filter((p) => !p.hidden).length, 1);
    const content = panels[0].querySelector("[contenteditable]");
    content.innerHTML = "<p>Changed content</p>";
    content.dispatchEvent(new f.w.Event("input"));
    f.click("Завдання");
    const homework = panels[1].querySelector("[contenteditable]");
    homework.innerHTML = "<p>Changed homework</p>";
    homework.dispatchEvent(new f.w.Event("input"));
    f.click("Файли");
    assert.equal([...panels].filter((p) => !p.hidden).length, 1);
    assert.equal(panels[2].hidden, false);
    f.click("Зміст");
    assert.equal(content.innerHTML, "<p>Changed content</p>");
    assert.equal(f.root.querySelector("form").hasLocalDraft(), true);
    f.root.querySelector(".lab-permission input").checked = true;
    f.root
      .querySelector("form")
      .dispatchEvent(new f.w.Event("submit", { cancelable: true }));
    await tick();
    assert.equal(meta.values.DescriptionString, "<p>Changed content</p>");
    assert.equal(meta.values.Homework, "<p>Changed homework</p>");
    assert.equal(confirms, 0);
    assert.ok(document.querySelector("#laboratory-confirm[open]"));
  }));

test("a late failure from an unmounted instance cannot cover a remounted workspace", () =>
  ui(async (f) => {
    let reject;
    const old = f.mount(() => new Promise((_, r) => (reject = r)));
    f.root.remove();
    await tick();
    document.body.append(f.root);
    await f.mount(async () => ({
      courses,
      preferences: { pinned: [], recent: [] },
    }));
    reject({ code: "offline", network: true });
    await old;
    await tick();
    assert.equal(f.root.querySelectorAll(".lab-course-row").length, 3);
    assert.equal(document.querySelector("dialog[open]"), null);
    assert.equal(
      f.root.querySelector("[role=status]").dataset.state,
      "success",
    );
  }));
