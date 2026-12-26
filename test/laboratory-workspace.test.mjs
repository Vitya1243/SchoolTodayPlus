import { courseCardSource } from "./other-fixtures.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { Laboratory } from "../src/laboratory.mjs";
import {
  LaboratoryWorkspace,
  parseDeleteForm,
} from "../src/laboratory-workspace.mjs";
import { Features } from "../src/features.mjs";
import { Cache } from "../src/cache.mjs";
import { AppError } from "../src/errors.mjs";
import { AccountState } from "../cloud/account-state.mjs";
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
function fixture() {
  const state = {
    mode: "edit-all",
    posts: [],
    gets: [],
    records: [],
    lessons: new Map([
      [
        "8",
        {
          Name: "Existing lesson",
          DescriptionString: "<p>Original content</p>",
          Homework: "",
        },
      ],
    ]),
    next: 20,
    timeout: false,
    noSave: false,
    deleteDenied: false,
    conflict: false,
  };
  const form = (id, chapter = "3") => {
    const v = state.lessons.get(id) || {
      Name: "",
      DescriptionString: "",
      Homework: "",
    };
    const fields = {
      ID: id,
      IsValid: "True",
      DisciplineCourseChapterID: chapter,
      DescriptionString: "",
      Name: v.Name,
      Homework: "",
      DisciplineCourseTestClassID: "-1",
      DisciplineCourseTestHomeworkID: "-1",
      RemovedFiles: "",
      __RequestVerificationToken: "synthetic-csrf",
    };
    return `<main><input id="NameEditor" value="${esc(v.Name)}"><div class="descriptionEditor">${v.DescriptionString}</div><textarea id="HomeworkEditor">${esc(v.Homework)}</textarea><form action="/Course/LessonEditPartial" method="post">${Object.entries(
      fields,
    )
      .map(([k, v]) => `<input name="${k}" value="${esc(v)}">`)
      .join("")}</form><script>var myArray=[];</script></main>`;
  };
  const client = new SchoolClient({
    readAttempts: 1,
    fetchImpl: async (u, o) => {
      const html = (text, status = 200) =>
        new Response(text, {
          status,
          headers: { "content-type": "text/html" },
        });
      if (o.method === "POST") {
        state.posts.push({ path: u.pathname, body: String(o.body) });
        if (state.timeout) throw new TypeError("synthetic disconnect");
        if (u.pathname === "/Course/LessonEditPartial") {
          const p = new URLSearchParams(o.body);
          assert.equal(p.get("ID"), "0");
          assert.equal(p.get("DisciplineCourseChapterID"), "3");
          assert.equal(p.get("__RequestVerificationToken"), "synthetic-csrf");
          const id = String(state.next++);
          if (!state.noSave)
            state.lessons.set(
              id,
              Object.fromEntries(
                ["Name", "DescriptionString", "Homework"].map((k) => [
                  k,
                  p.get(k),
                ]),
              ),
            );
          return html(form("0") + `<input id="UpdatedID" value="${id}">`);
        }
        if (u.pathname.startsWith("/Course/LessonDelete/")) {
          if (state.deleteDenied) return html("Denied", 403);
          const id = u.pathname.split("/").at(-1),
            p = new URLSearchParams(o.body);
          assert.equal(p.get("ID"), id);
          assert.equal(
            p.get("__RequestVerificationToken"),
            "synthetic-delete-csrf",
          );
          if (!state.noSave) state.lessons.delete(id);
          return html("");
        }
        throw Error("unexpected POST");
      }
      state.gets.push(u.pathname);
      if (state.courseDenied && u.pathname === "/Course/Item")
        return html("Denied", 403);
      if (u.pathname === "/Course")
        return html(
          state.courseHtml ??
            `<main><table><tr><td><a href="/Course/Item?courseID=2">Synthetic 3D course</a></td><td>${state.nativeMode ?? (state.mode === "edit-all" ? "Редагують всі" : "Лише переглядають")}</td></tr></table></main>`,
        );
      if (u.pathname === "/Course/Item")
        return html(
          `<main><a href="/Course/Item?courseID=2&chapterId=3">First chapter</a>${[...state.lessons].map(([id, l]) => `<a href="/Course/Item?courseID=2&chapterId=3&itemId=${id}&itemType=0">${l.Name}</a>`).join("")}</main>`,
        );
      if (u.pathname === "/Course/LessonEditPartial") {
        const id = u.searchParams.get("id");
        if (id === "0" || state.lessons.has(id)) return html(form(id));
        return html("Missing", 404);
      }
      if (u.pathname.startsWith("/Course/LessonDelete/")) {
        const id = u.pathname.split("/").at(-1);
        return html(
          `<form method="post" action="/Course/LessonDelete/${id}"><input name="ID" value="${id}"><input name="IsValid" value="True"><input name="__RequestVerificationToken" value="synthetic-delete-csrf"></form>`,
        );
      }
      if (u.pathname === "/Course/LessonViewPartial")
        return html(
          state.nativeView ||
            `<main><h3>Material</h3><p>${state.lessons.get(u.searchParams.get("id"))?.DescriptionString || ""}</p></main>`,
        );
      throw Error("unexpected GET " + u.pathname);
    },
  });
  client.ownPupil = "77";
  const s = {
    authenticated: true,
    client,
    menu: [{ path: "/Course" }],
    resources: new Resources(client),
    pending: new Map(),
    cache: new Cache(),
  };
  const sessions = {
    persist: async () => {},
    consumeConfirmation: async (_, id) =>
      assert.equal(s.pending.has(id), false),
    laboratoryState: async (_, action = "list", record) => {
      if (action === "put")
        state.records = [
          ...state.records.filter((r) => r.id !== record.id),
          structuredClone(record),
        ];
      return structuredClone(state.records);
    },
  };
  const features = new Features(sessions),
    lab = new Laboratory(sessions, features),
    ws = new LaboratoryWorkspace(sessions, features, lab);
  const chapter = async () => {
    const c = await ws.catalog(s);
    return (await ws.outlineView(s, c.courses[0].id)).chapters[0];
  };
  const create = async () => {
    const ch = await chapter(),
      draft = await ws.newView(s, ch.id);
    return ws.createPreview(s, {
      resourceId: ch.id,
      revision: draft.revision,
      permissionConfirmed: true,
      values: {
        Name: "My new lesson",
        DescriptionString: "<p><strong>New content</strong></p>",
        Homework: "<p>Try it</p>",
      },
    });
  };
  return { state, s, sessions, lab, ws, chapter, create, form };
}
const rejects = (f, code) => assert.rejects(f, (e) => e.code === code);
test("workspace course/chapter/lesson hierarchy offers opaque handles without auto-loading lesson bodies", async () => {
  const f = fixture(),
    c = await f.ws.catalog(f.s);
  assert.equal(c.courses[0].mode, "edit-all");
  assert.equal(c.courses[0].label, "Synthetic 3D course");
  const o = await f.ws.outlineView(f.s, c.courses[0].id);
  assert.equal(o.chapters[0].label, "First chapter");
  assert.equal(o.chapters[0].canCreate, true);
  assert.equal(o.chapters[0].lessons[0].owned, false);
  assert.equal(JSON.stringify(o).includes("courseID"), false);
  const m = await f.ws.material(f.s, o.chapters[0].lessons[0].id);
  assert.equal(m.owned, false);
  assert.ok(m.document.tree.length);
  assert.equal(f.state.posts.length, 0);
});
test("current native privacy wording recognizes усі without granting unknown or view courses creation", async () => {
  const f = fixture();
  for (const nativeMode of ["Редагують усі", "Редагують всі"]) {
    f.state.nativeMode = nativeMode;
    const catalog = await f.ws.catalog(f.s);
    assert.equal(catalog.courses[0].mode, "edit-all");
    assert.deepEqual(catalog.courses[0].details, []);
    const chapter = await f.chapter();
    assert.equal((await f.ws.newView(f.s, chapter.id)).values.Name, "");
  }
  for (const [nativeMode, mode] of [
    ["Лише переглядають", "view"],
    ["Невідомо", "unknown"],
  ]) {
    f.state.nativeMode = nativeMode;
    assert.equal((await f.ws.catalog(f.s)).courses[0].mode, mode);
    const chapter = await f.chapter();
    await assert.rejects(
      () => f.ws.newView(f.s, chapter.id),
      (e) => e.status === 403,
    );
  }
  assert.equal(f.state.posts.length, 0);
});

test("controlled lifecycle creates once, verifies actual fields, binds durable provenance and deletes only its own lesson", async () => {
  const f = fixture(),
    p = await f.create();
  assert.equal(f.state.posts.length, 0);
  const r = await f.ws.confirm(f.s, {
    confirmationId: p.confirmationId,
    confirm: true,
  });
  assert.equal(r.completed, true);
  assert.equal(r.lesson.owned, true);
  assert.equal(f.state.records[0].status, "verified");
  assert.equal(f.state.posts.length, 1);
  const before = await f.lab.open(f.s, r.lesson.resourceId);
  const d = await f.ws.deletePreview(f.s, {
    resourceId: r.lesson.resourceId,
    revision: before.revision,
    permissionConfirmed: true,
  });
  assert.equal(f.state.posts.length, 1);
  const out = await f.ws.confirm(f.s, {
    confirmationId: d.confirmationId,
    confirm: true,
  });
  assert.equal(out.deleted, true);
  assert.deepEqual([...f.state.lessons.keys()], ["8"]);
  assert.equal(f.state.records[0].status, "deleted");
  assert.equal(f.state.posts.length, 2);
  await rejects(
    () =>
      f.ws.confirm(f.s, { confirmationId: d.confirmationId, confirm: true }),
    "confirmation-expired",
  );
});
test("existing, forged, cross-course and unowned records cannot be deleted", async () => {
  const f = fixture(),
    ch = await f.chapter(),
    existing = await f.lab.open(f.s, ch.lessons[0].id);
  await rejects(
    () =>
      f.ws.deletePreview(f.s, {
        resourceId: existing.resourceId,
        revision: existing.revision,
        permissionConfirmed: true,
      }),
    "laboratory-delete-not-owned",
  );
  const id = f.s.resources.add(
    "/Course/Item?courseID=999&chapterId=3&itemId=8&itemType=0",
    { definition: { adapter: "course-item" } },
  );
  await rejects(() => f.ws.material(f.s, id), "laboratory-course-not-offered");
  const fake = f.s.resources.add(
    "/Course/Item?courseID=2&chapterId=3&itemId=99&itemType=0",
    { definition: { adapter: "course-item" } },
  );
  await rejects(
    () => f.ws.material(f.s, fake),
    "laboratory-lesson-not-offered",
  );
  assert.equal(f.state.posts.length, 0);
});
test("create requires explicit object permission, exact form and current edit-all mode; revocation blocks confirmation", async () => {
  const f = fixture(),
    ch = await f.chapter(),
    draft = await f.ws.newView(f.s, ch.id);
  await rejects(
    () =>
      f.ws.createPreview(f.s, {
        resourceId: ch.id,
        revision: draft.revision,
        permissionConfirmed: false,
      }),
    "laboratory-object-permission-required",
  );
  const p = await f.create();
  f.state.mode = "view";
  await rejects(
    () =>
      f.ws.confirm(f.s, { confirmationId: p.confirmationId, confirm: true }),
    "laboratory-course-permission-required",
  );
  f.state.mode = "edit-all";
  const q = await f.create();
  f.s.revoked = true;
  await rejects(
    () =>
      f.ws.confirm(f.s, { confirmationId: q.confirmationId, confirm: true }),
    "local-session-revoked",
  );
  assert.equal(f.state.posts.length, 0);
});
test("HTTP 200 without created object is unverified and never grants ownership", async () => {
  const f = fixture(),
    p = await f.create();
  f.state.noSave = true;
  const r = await f.ws.confirm(f.s, {
    confirmationId: p.confirmationId,
    confirm: true,
  });
  assert.equal(r.completed, false);
  assert.equal(f.state.records[0].status, "unverified");
  assert.equal(f.state.posts.length, 1);
  const recovered = await f.ws.recover(f.s);
  assert.equal(recovered.operations[0].completed, false);
  assert.equal(f.state.posts.length, 1);
});
test("uncertain creation is durably recorded, never adopts a guessed ID and never replays POST", async () => {
  const f = fixture(),
    p = await f.create();
  f.state.timeout = true;
  const r = await f.ws.confirm(f.s, {
    confirmationId: p.confirmationId,
    confirm: true,
  });
  assert.equal(r.outcome, "unknown");
  assert.equal(f.state.records[0].status, "creating");
  assert.equal(f.state.records[0].lessonId, undefined);
  await f.ws.recover(f.s);
  assert.equal(f.state.posts.length, 1);
  await rejects(
    () =>
      f.ws.confirm(f.s, { confirmationId: p.confirmationId, confirm: true }),
    "confirmation-expired",
  );
});
test("delete rechecks source revision; explicit upstream 403 remains a permission error and ownership survives", async () => {
  const f = fixture(),
    p = await f.create(),
    r = await f.ws.confirm(f.s, {
      confirmationId: p.confirmationId,
      confirm: true,
    });
  let e = await f.lab.open(f.s, r.lesson.resourceId),
    d = await f.ws.deletePreview(f.s, {
      resourceId: r.lesson.resourceId,
      revision: e.revision,
      permissionConfirmed: true,
    });
  const id = f.state.records[0].lessonId;
  f.state.lessons.get(id).Name = "Teacher changed it";
  await rejects(
    () =>
      f.ws.confirm(f.s, { confirmationId: d.confirmationId, confirm: true }),
    "laboratory-source-changed",
  );
  e = await f.lab.open(f.s, r.lesson.resourceId);
  d = await f.ws.deletePreview(f.s, {
    resourceId: r.lesson.resourceId,
    revision: e.revision,
    permissionConfirmed: true,
  });
  f.state.deleteDenied = true;
  await rejects(
    () =>
      f.ws.confirm(f.s, { confirmationId: d.confirmationId, confirm: true }),
    "access-denied",
  );
  assert.equal(f.state.records[0].status, "verified");
  assert.equal(f.state.posts.length, 2);
});
test("delete parser rejects foreign action, duplicate IDs and extra fields", () => {
  const good =
    '<form method="post" action="/Course/LessonDelete/9"><input name="ID" value="9"><input name="IsValid" value="True"><input name="__RequestVerificationToken" value="x"></form>';
  assert.equal(parseDeleteForm(good, "9").values.ID, "9");
  for (const bad of [
    good.replace(
      "/Course/LessonDelete/9",
      "https://evil.test/Course/LessonDelete/9",
    ),
    good.replace("</form>", '<input name="ID" value="9"></form>'),
    good.replace('value="9"', 'value="10"'),
  ])
    assert.throws(
      () => parseDeleteForm(bad, "9"),
      (e) => e.code === "laboratory-contract-unrecognized",
    );
});
test("account registry keeps lifecycle provenance across session removal/relogin and denies revoked accounts", async () => {
  const map = new Map(),
    vault = {
      get: async (k) => structuredClone(map.get(k)),
      set: async (k, v) => map.set(k, structuredClone(v)),
    },
    a = new AccountState(vault),
    id = "a".repeat(64);
  await a.call("register", { id, expires: Date.now() + 100000 });
  const record = {
    id: randomUUID(),
    courseId: "2",
    chapterId: "3",
    status: "verified",
    lessonId: "20",
  };
  await a.call("laboratory-put", { id, record });
  await a.call("remove", { id });
  assert.equal((await a.call("laboratory-list", { id })).active, false);
  const next = "b".repeat(64);
  await a.call("register", { id: next, expires: Date.now() + 100000 });
  assert.deepEqual((await a.call("laboratory-list", { id: next })).records, [
    record,
  ]);
  const otherMap = new Map(),
    other = new AccountState({
      get: async (k) => otherMap.get(k),
      set: async (k, v) => otherMap.set(k, v),
    });
  await other.call("register", { id: next, expires: Date.now() + 100000 });
  assert.deepEqual(
    (await other.call("laboratory-list", { id: next })).records,
    [],
  );
});

test("chapter navigation reads only an actually offered chapter and does not label other chapter contents as empty", async () => {
  const f = fixture(),
    real = f.s.client.fetchImpl;
  f.s.client.fetchImpl = async (u, o) => {
    if (u.pathname === "/Course/Item") {
      const chapter = u.searchParams.get("chapterId") || "3";
      return new Response(
        `<main><div class="divChapterButton ${chapter === "3" ? "active" : ""}"><a href="/Course/Item?courseID=2&chapterId=3">Chapter one</a></div><div class="divChapterButton ${chapter === "4" ? "active" : ""}"><a href="/Course/Item?courseID=2&chapterId=4">Chapter two</a></div><a href="/Course/Item?courseID=2&chapterId=${chapter}&itemId=${chapter === "3" ? "8" : "9"}&itemType=0">Lesson in selected chapter</a></main>`,
        { headers: { "content-type": "text/html" } },
      );
    }
    return real(u, o);
  };
  const c = await f.ws.catalog(f.s),
    first = await f.ws.outlineView(f.s, c.courses[0].id);
  assert.equal(first.chapters[0].loaded, true);
  assert.equal(first.chapters[1].loaded, false);
  assert.equal(first.chapters[1].lessons.length, 0);
  const second = await f.ws.outlineView(f.s, first.chapters[1].id);
  assert.equal(second.chapters[1].loaded, true);
  assert.equal(second.chapters[1].lessons.length, 1);
  assert.equal(second.chapters[0].loaded, false);
  const forged = f.s.resources.add("/Course/Item?courseID=2&chapterId=999");
  await rejects(
    () => f.ws.outlineView(f.s, forged),
    "laboratory-chapter-not-offered",
  );
});

test("agenda uses only the offered next-week filter and returns source topics/homework without inventing a course association", async () => {
  const f = fixture(),
    today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Kyiv",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  const day = {
    date: today,
    lessons: [
      {
        subject: "Synthetic subject",
        start: "09:00",
        end: "09:45",
        topic: { kind: "document", tree: [] },
        homework: { kind: "document", tree: [] },
        homeworkAssignments: [],
        teacher: "",
      },
    ],
  };
  let reads = 0;
  f.ws.features.section = async () => ({
    value: {
      kind: "daybook",
      days: [day],
      selectedWeek: "native-current",
      weeks: [
        { value: "native-current", date: "2026-01-05" },
        { value: "native-next", date: "2026-01-12" },
      ],
      weekFilter: { id: "offered-filter" },
    },
  });
  f.ws.features.filter = async (_, id, values) => {
    reads++;
    assert.equal(id, "offered-filter");
    assert.deepEqual(values, { WeekDay: "native-next" });
    return { value: { kind: "daybook", days: [] } };
  };
  const data = await f.ws.agenda(f.s);
  assert.equal(data.days[0].lessons[0].subject, "Synthetic subject");
  assert.equal(data.partial, false);
  assert.equal(reads, 1);
  assert.equal("courseId" in data.days[0].lessons[0], false);
  f.ws.features.filter = async () => {
    throw new AppError("upstream-request-timeout", 503);
  };
  assert.equal((await f.ws.agenda(f.s)).partial, true);
});

test("account provenance transition is atomic and a second delete cannot acquire the same verified record", async () => {
  const map = new Map(),
    a = new AccountState({
      get: async (k) => structuredClone(map.get(k)),
      set: async (k, v) => map.set(k, structuredClone(v)),
    }),
    id = "a".repeat(64);
  await a.call("register", { id, expires: Date.now() + 10000 });
  const record = {
    id: randomUUID(),
    courseId: "2",
    chapterId: "3",
    lessonId: "20",
    status: "verified",
  };
  await a.call("laboratory-put", { id, record });
  await a.call("laboratory-put", {
    id,
    record: { ...record, status: "deleting", expectedStatus: "verified" },
  });
  await rejects(
    () =>
      a.call("laboratory-put", {
        id,
        record: { ...record, status: "deleting", expectedStatus: "verified" },
      }),
    "laboratory-operation-in-progress",
  );
  assert.equal(
    (await a.call("laboratory-list", { id })).records[0].status,
    "deleting",
  );
});

test("special course GET capabilities reject altered paths and IDs before network", async () => {
  let calls = 0;
  const c = new SchoolClient({
    fetchImpl: async () => {
      calls++;
      return new Response("");
    },
  });
  for (const [path, options] of [
    ["/Course/LessonEditPartial?id=0&chapterID=4", { courseChapter: "3" }],
    ["/Course/LessonEditPartial?id=9&chapterID=3", { courseChapter: "3" }],
    ["/Course/LessonDelete/8", { courseDeleteId: "9" }],
    ["/Course/LessonDelete/9?confirm=true", { courseDeleteId: "9" }],
  ])
    await rejects(() => c.request(path, options), "invalid-course-editor");
  assert.equal(calls, 0);
});

test("explicit native invalid-form response is rejected, not confirmed or treated as a lost network response", async () => {
  const f = fixture(),
    p = await f.create(),
    native = f.s.client.fetchImpl;
  f.s.client.fetchImpl = async (u, o) =>
    o.method === "POST"
      ? new Response(
          f
            .form("0")
            .replace(
              'name="IsValid" value="True"',
              'name="IsValid" value="False"',
            ),
          { headers: { "content-type": "text/html" } },
        )
      : native(u, o);
  const result = await f.ws.confirm(f.s, {
    confirmationId: p.confirmationId,
    confirm: true,
  });
  assert.equal(result.outcome, "rejected");
  assert.equal(result.completed, false);
  assert.equal(f.state.records[0].status, "rejected");
  assert.equal(f.state.lessons.size, 1);
});

test("lesson provenance and cleanup remain distinct from a course test with the same numeric ID", async () => {
  const f = fixture(),
    native = f.s.client.fetchImpl;
  f.s.client.fetchImpl = async (u, o) => {
    const r = await native(u, o);
    if (o.method === "GET" && u.pathname === "/Course/Item")
      return new Response(
        (await r.text()).replace(
          "</main>",
          '<a href="/Course/Item?courseID=2&chapterId=3&itemId=20&itemType=1">Existing test from a different ID namespace</a></main>',
        ),
        { headers: { "content-type": "text/html" } },
      );
    return r;
  };
  const p = await f.create(),
    written = await f.ws.confirm(f.s, {
      confirmationId: p.confirmationId,
      confirm: true,
    });
  assert.equal(written.completed, true);
  const c = await f.chapter();
  assert.equal(c.lessons.find((l) => !l.lesson).owned, false);
  const e = await f.lab.open(f.s, written.lesson.resourceId),
    d = await f.ws.deletePreview(f.s, {
      resourceId: e.resourceId,
      revision: e.revision,
      permissionConfirmed: true,
    });
  assert.equal(
    (
      await f.ws.confirm(f.s, {
        confirmationId: d.confirmationId,
        confirm: true,
      })
    ).deleted,
    true,
  );
  assert.equal(f.state.lessons.size, 1);
});

test("material keeps a complete legacy document even when attachments are empty; visual format is additive", async () => {
  const f = fixture(),
    chapter = await f.chapter(),
    id = chapter.lessons[0].id;
  f.state.nativeView =
    '<main><div id="descriptionContent"><p style="line-height:1.5">Actual lesson text</p></div><div id="TabFiles"></div></main>';
  const old = await f.ws.material(f.s, id, { visual: false });
  assert.equal(old.content, null);
  assert.match(JSON.stringify(old.document.tree), /Actual lesson text/);
  const current = await f.ws.material(f.s, id, { visual: true });
  assert.match(current.content.description, /Actual lesson text/);
  assert.match(JSON.stringify(current.document.tree), /Actual lesson text/);
  assert.deepEqual(current.attachments.tree, []);
});
test("read navigation avoids duplicate catalogue/base reads but revalidates the actual source page and honours revocation", async () => {
  const f = fixture(),
    c = await f.ws.catalog(f.s);
  f.state.gets = [];
  const o = await f.ws.outlineView(f.s, c.courses[0].id);
  assert.deepEqual(f.state.gets, ["/Course/Item"]);
  f.state.gets = [];
  await f.ws.material(f.s, o.chapters[0].lessons[0].id);
  assert.deepEqual(f.state.gets, ["/Course/Item", "/Course/LessonViewPartial"]);
  f.state.gets = [];
  f.state.courseDenied = true;
  await assert.rejects(() => f.ws.material(f.s, o.chapters[0].lessons[0].id), {
    code: "access-denied",
  });
  assert.deepEqual(f.state.gets, ["/Course/Item"]);
  f.s.revoked = true;
  f.state.gets = [];
  await assert.rejects(() => f.ws.outlineView(f.s, c.courses[0].id), {
    code: "local-session-revoked",
  });
  assert.deepEqual(f.state.gets, []);
});
test("write previews ignore the navigation metadata cache and recheck current course mode", async () => {
  const f = fixture(),
    ch = await f.chapter();
  await f.ws.outlineView(f.s, ch.id);
  f.state.mode = "view";
  f.state.gets = [];
  await assert.rejects(() => f.ws.newView(f.s, ch.id), {
    code: "laboratory-course-permission-required",
  });
  assert.equal(f.state.gets[0], "/Course");
});

test("course card modes belong only to the matching course badge", async () => {
  const f = fixture();
  const previous = (await f.ws.catalog(f.s)).courses[0];
  for (const [label, mode] of [
    ["Редагують усі", "edit-all"],
    ["Перегляд для всіх", "view"],
    ["", "unknown"],
    ['Редагують усі</span><span class="badge">Перегляд для всіх', "unknown"],
  ]) {
    f.state.courseHtml = courseCardSource(label).replace(
      "Алгебра",
      "Редагують усі",
    );
    const c = (await f.ws.catalog(f.s)).courses[0];
    assert.equal(c.mode, mode);
    assert.equal(c.stableKey, previous.stableKey);
    assert.deepEqual(c.details, ["Розділів 3"]);
    const outline = await f.ws.outlineView(f.s, c.id);
    assert.equal(outline.chapters[0].canCreate, mode === "edit-all");
  }
  f.state.courseHtml = courseCardSource("Редагують усі", "3");
  assert.deepEqual((await f.ws.catalog(f.s)).courses, []);
  assert.equal(f.state.posts.length, 0);
});
