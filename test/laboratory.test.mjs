import test from "node:test";
import assert from "node:assert/strict";
import { Laboratory, parseLessonEditor } from "../src/laboratory.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { Features } from "../src/features.mjs";
import { Cache } from "../src/cache.mjs";
import { Window } from "happy-dom";
import { bottomNav } from "../web/ui.js";
import { renderLaboratory, mountLaboratory } from "../web/laboratory.js";
const lessonURL = "/Course/Item?courseID=2&chapterId=3&itemId=8&itemType=0";
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
function fixture() {
  const state = {
    posts: 0,
    gets: [],
    token: 0,
    mode: "save",
    files: [],
    blobs: new Map(),
    values: {
      ID: "8",
      IsValid: "True",
      DisciplineCourseChapterID: "3",
      DescriptionString: "<p>Old description</p>",
      Name: "Old name",
      Homework: "Old homework",
      DisciplineCourseTestClassID: "",
      DisciplineCourseTestHomeworkID: "",
      RemovedFiles: "",
    },
  };
  const editor = () =>
    `<form method="post" action="/Course/LessonEditPartial">${Object.entries({
      ...state.values,
      ...(state.visibleSource ? { DescriptionString: "", Homework: "" } : {}),
      __RequestVerificationToken: "csrf-" + state.token,
    })
      .map(([k, v]) => `<input name="${k}" value="${esc(v)}">`)
      .join(
        "",
      )}</form>${state.visibleSource ? `<input id="NameEditor" value="${esc(state.values.Name)}"><div class="descriptionEditor">\n  ${state.values.DescriptionString}\n</div><textarea id="HomeworkEditor">${esc(state.values.Homework)}</textarea>` : ""}<script>var myArray=[];${state.files.map((f) => `myArray.push(${JSON.stringify(f)});`).join("")}</script>`;
  const client = new SchoolClient({
    fetchImpl: async (url, options) => {
      if (url.origin === "https://schoolappweb.blob.core.windows.net") {
        assert.equal(options.headers.Cookie, undefined);
        return new Response(state.blobs.get(url.href) || "bad bytes");
      }
      const html = (value) =>
        new Response(value, { headers: { "content-type": "text/html" } });
      if (options.method === "POST") {
        state.posts++;
        assert.equal(url.pathname, "/Course/LessonEditPartial");
        const p = options.body;
        assert.equal(
          p.get("__RequestVerificationToken"),
          "csrf-" + state.token,
        );
        assert.equal(p.get("DisciplineCourseChapterID"), "3");
        if (state.mode === "timeout") throw new Error("synthetic timeout");
        if (state.mode === "save" || state.mode === "view-stale") {
          for (const k of ["Name", "DescriptionString", "Homework"])
            state.values[k] = p.get(k);
          state.files = state.files.filter(
            (f) => !p.get("RemovedFiles").split(",").includes(String(f.id)),
          );
          if (p.has("file[0]")) {
            const file = p.get("file[0]"),
              path =
                "https://schoolappweb.blob.core.windows.net/synthetic/added.txt";
            state.files.push({ id: 12, name: file.name, path });
            state.blobs.set(path, new Uint8Array(await file.arrayBuffer()));
          }
        }
        return html('<input name="IsValid" value="True">');
      }
      state.gets.push(url.pathname);
      if (url.pathname === "/Course/LessonEditPartial") {
        state.token++;
        return html(editor());
      }
      if (url.pathname === "/Course")
        return html(
          `<main><div class="card-course"><table id="datatable"><thead><tr><th>Курс</th></tr></thead><tbody><tr><td><h4><a href="/Course/Item?courseID=2">Synthetic course</a></h4></td></tr></tbody></table></div></main>`,
        );
      if (url.pathname === "/Course/Item")
        return html(
          `<main><a href="${lessonURL}">${state.values.Name}</a><script>var selectedLessonId=8; var selectedType=0; var path='/Course/LessonViewPartial?id=';</script></main>`,
        );
      if (url.pathname === "/Course/LessonViewPartial")
        return html(
          `<main>${state.mode === "view-stale" ? "Old description Old homework" : state.values.DescriptionString + " " + state.values.Homework}${state.files.map((f) => `<a href="${f.path}">${f.name}</a>`).join("")}</main>`,
        );
      throw Error("unexpected synthetic URL");
    },
  });
  const s = {
    capabilities: {},
    authenticated: true,
    client,
    resources: new Resources(client),
    pending: new Map(),
    cache: new Cache(),
    menu: [{ path: "/Course" }],
  };
  const sessions = {
    persist: async () => {},
    consumeConfirmation: async (_, key) => {
      assert.equal(s.pending.has(key), false);
    },
  };
  const features = new Features(sessions),
    lab = new Laboratory(sessions, features);
  const id = s.resources.add(lessonURL, {
    title: "Old name",
    definition: { adapter: "course-item" },
  });
  const prepare = async (overrides = {}, files = []) => {
    const lesson = await lab.open(s, id);
    return lab.preview(
      s,
      {
        resourceId: id,
        revision: lesson.revision,
        permissionConfirmed: true,
        values: {
          ...lesson.values,
          Name: "New name",
          DescriptionString: "<p>New description</p>",
          Homework: "New homework",
        },
        ...overrides,
      },
      files,
    );
  };
  return { state, s, sessions, features, lab, id, prepare, editor };
}
const rejects = (work, code) => assert.rejects(work, (e) => e.code === code);
test("laboratory denies guests and revoked sessions before source reads and rejects forged objects", async () => {
  const f = fixture();
  f.s.authenticated = false;
  for (const action of [
    () => f.lab.browse(f.s),
    () => f.lab.open(f.s, f.id),
    () => f.prepare(),
    () => f.lab.confirm(f.s, { confirm: true }),
  ])
    await rejects(action, "school-session-required");
  assert.equal(f.state.gets.length, 0);
  assert.equal(f.state.posts, 0);
  f.s.authenticated = true;
  const bad = f.s.resources.add(
    "/Course/Item?courseID=2&chapterId=3&itemId=99&itemType=0",
    { definition: { adapter: "course-item" } },
  );
  await rejects(() => f.lab.open(f.s, bad), "laboratory-lesson-not-offered");
  const p = await f.prepare();
  f.s.revoked = true;
  await rejects(
    () =>
      f.lab.confirm(f.s, { confirmationId: p.confirmationId, confirm: true }),
    "local-session-revoked",
  );
  assert.equal(f.state.posts, 0);
});
test("catalogue navigation discovers only observed lesson capabilities", async () => {
  const f = fixture(),
    courses = await f.lab.browse(f.s);
  assert.equal(courses.items.length, 1);
  const lessons = await f.lab.browse(f.s, courses.items[0].id);
  assert.equal(lessons.items.length, 1);
  assert.equal(lessons.items[0].lesson, true);
  assert.equal((await f.lab.open(f.s, lessons.items[0].id)).title, "Old name");
});
test("preview requires per-object permission, preserves hidden fields, and does no POST; confirmation verifies changed values via fresh independent reads", async () => {
  const f = fixture();
  await rejects(
    () => f.prepare({ permissionConfirmed: false }),
    "laboratory-object-permission-required",
  );
  const p = await f.prepare();
  assert.equal(f.state.posts, 0);
  await rejects(
    () => f.lab.confirm(f.s, { confirmationId: p.confirmationId }),
    "explicit-confirmation-required",
  );
  const result = await f.lab.confirm(f.s, {
    confirmationId: p.confirmationId,
    confirm: true,
  });
  assert.equal(result.completed, true);
  assert.equal(f.state.posts, 1);
  assert.ok(f.state.gets.includes("/Course/LessonViewPartial"));
  await rejects(
    () =>
      f.lab.confirm(f.s, { confirmationId: p.confirmationId, confirm: true }),
    "confirmation-expired",
  );
});
test("HTTP 200/IsValid without persisted B and stale ordinary view never count as saved", async () => {
  for (const mode of ["ignore", "view-stale"]) {
    const f = fixture(),
      p = await f.prepare();
    f.state.mode = mode;
    const r = await f.lab.confirm(f.s, {
      confirmationId: p.confirmationId,
      confirm: true,
    });
    assert.equal(r.completed, false);
    assert.equal(r.outcome, "verification-required");
    assert.equal(f.state.posts, 1);
  }
});
test("changed object and expired preview fail before POST; unknown upload/removal fields are denied", async () => {
  const f = fixture(),
    p = await f.prepare();
  f.state.values.Homework = "Concurrent edit";
  await rejects(
    () =>
      f.lab.confirm(f.s, { confirmationId: p.confirmationId, confirm: true }),
    "laboratory-source-changed",
  );
  assert.equal(f.state.posts, 0);
  await rejects(
    () => f.prepare({ removedFiles: ["999"] }),
    "laboratory-file-not-offered",
  );
  await rejects(
    () =>
      f.prepare({
        values: { Name: "n", DescriptionString: "", Homework: "", ID: "99" },
      }),
    "invalid-form-value",
  );
  await rejects(
    () =>
      f.prepare({}, [
        {
          field: "file",
          name: "unsupported.png",
          mime: "image/png",
          bytes: Buffer.from("synthetic"),
        },
      ]),
    "laboratory-upload-unsupported",
  );
  const p2 = await f.prepare();
  f.s.pending.get(p2.confirmationId).expires = 0;
  await rejects(
    () =>
      f.lab.confirm(f.s, { confirmationId: p2.confirmationId, confirm: true }),
    "confirmation-expired",
  );
});
test("single TXT upload is independently read and hash verified; detach affects only offered attachment", async () => {
  const f = fixture(),
    file = {
      field: "file",
      name: "synthetic.txt",
      mime: "text/plain",
      bytes: Buffer.from("synthetic file"),
    };
  const p = await f.prepare({}, [file]);
  assert.equal(
    (
      await f.lab.confirm(f.s, {
        confirmationId: p.confirmationId,
        confirm: true,
      })
    ).completed,
    true,
  );
  assert.equal(file.bytes.toString(), "synthetic file");
  const p2 = await f.prepare({ removedFiles: ["12"] });
  assert.equal(
    (
      await f.lab.confirm(f.s, {
        confirmationId: p2.confirmationId,
        confirm: true,
      })
    ).completed,
    true,
  );
  assert.equal(f.state.files.length, 0);
  assert.equal(f.state.blobs.size, 1); // Detachment is not blob deletion.
});
test("timeout consumes confirmation, clears bytes and never retries POST; generic confirm cannot bypass authorization", async () => {
  const f = fixture(),
    p = await f.prepare();
  await rejects(
    () => f.features.confirm(f.s, p.confirmationId),
    "admin-forbidden",
  );
  f.state.mode = "timeout";
  const r = await f.lab.confirm(f.s, {
    confirmationId: p.confirmationId,
    confirm: true,
  });
  assert.equal(r.outcome, "unknown");
  assert.equal(f.state.posts, 1);
  await rejects(
    () =>
      f.lab.confirm(f.s, { confirmationId: p.confirmationId, confirm: true }),
    "confirmation-expired",
  );
  assert.equal(f.state.posts, 1);
});
test("editor parser rejects missing/duplicate CSRF and reads push metadata without executing code", () => {
  const f = fixture();
  assert.equal(parseLessonEditor(f.editor(), "8").values.ID, "8");
  assert.throws(() =>
    parseLessonEditor(
      f.editor().replace('name="__RequestVerificationToken"', 'name="Other"'),
      "8",
    ),
  );
  assert.throws(() =>
    parseLessonEditor(
      f.editor().replace("</form>", '<input name="ID" value="8"></form>'),
      "8",
    ),
  );
  f.state.files.push({
    id: 12,
    name: "synthetic.txt",
    path: "https://schoolappweb.blob.core.windows.net/test.txt",
  });
  assert.equal(parseLessonEditor(f.editor(), "8").files.length, 1);
});
test("bottom navigation stays at four tabs for every role; unauthorized lab mount makes no API call", async () => {
  const w = new Window(),
    prev = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: w.document, window: w });
  try {
    const sections = ["daybook", "diary", "other", "profile"].map((id) => ({
      id,
      available: true,
    }));
    assert.equal(
      bottomNav(sections, {}, "daybook").querySelectorAll("button").length,
      4,
    );
    const nav = bottomNav(
      [...sections, { id: "laboratory", available: true }],
      {},
      "laboratory",
    );
    assert.equal(nav.querySelectorAll("button").length, 4);
    assert.equal(nav.style.getPropertyValue("--tab-count"), "4");
    const root = renderLaboratory();
    w.document.body.append(root);
    await mountLaboratory(
      root,
      () => {
        throw Error("must not request");
      },
      { admin: { role: "user" } },
    );
    assert.match(root.textContent, /Увійдіть/);
  } finally {
    Object.assign(globalThis, prev);
    await w.happyDOM.abort();
  }
});

test("HTTP laboratory endpoints require a live session and CSRF, with no admin dependency", async () => {
  const { createApplication } = await import("../src/server.mjs");
  const f = fixture();
  Object.assign(f.s, {
    id: "synthetic-session",
    csrf: "synthetic-csrf",
    expires: Date.now() + 60000,
    cookieRefreshedAt: Date.now(),
  });
  Object.assign(f.sessions, {
    sessions: new Map([[f.s.id, f.s]]),
    get: async (id) => (id === f.s.id ? f.s : null),
  });
  const app = await createApplication({
    vault: { init: async () => {} },
    sessionsFactory: () => f.sessions,
    backgroundCleanup: false,
  });
  try {
    const request = (path, method = "GET", data = {}, csrf = f.s.csrf) =>
      fetch(app.origin + path, {
        method,
        headers: {
          "X-vToday-Session": f.s.id,
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json",
          Origin: app.origin,
        },
        ...(method === "POST" ? { body: JSON.stringify(data) } : {}),
      });
    assert.equal((await fetch(app.origin + "/api/laboratory")).status, 401);
    f.s.authenticated = false;
    for (const path of [
      "/api/laboratory",
      "/api/laboratory/own-record",
      "/api/laboratory/lesson?resourceId=" + f.id,
    ])
      assert.equal((await request(path)).status, 401);
    for (const action of ["preview", "confirm", "cancel"])
      assert.equal(
        (await request("/api/laboratory/" + action, "POST")).status,
        401,
      );
    assert.equal(f.state.gets.length, 0);
    f.s.authenticated = true;
    const denied = await request(
      "/api/laboratory/confirm",
      "POST",
      { confirm: true },
      "wrong",
    );
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, "csrf-validation-failed");
    const open = await request("/api/laboratory/lesson?resourceId=" + f.id);
    assert.equal(open.status, 200);
    const data = await open.json();
    assert.ok(data.revision);
    assert.equal(JSON.stringify(data).includes("csrf-"), false);
    assert.equal(f.state.posts, 0);
  } finally {
    await app.close();
  }
});

test("laboratory UI submits only preview until explicit separate confirmation; upstream markup stays inert", async () => {
  const w = new Window({ url: "https://example.invalid" }),
    prev = {
      document: globalThis.document,
      window: globalThis.window,
      localStorage: globalThis.localStorage,
    };
  Object.assign(globalThis, {
    document: w.document,
    window: w,
    localStorage: w.localStorage,
  });
  localStorage.setItem("vtoday-confirmation:synthetic:important", "on");
  let root;
  try {
    root = renderLaboratory();
    w.document.body.append(root);
    const calls = [];
    const lesson = {
      resourceId: "opaque-lesson",
      revision: "snapshot",
      title: "Synthetic lesson",
      values: {
        Name: "Synthetic lesson",
        DescriptionString: '<img src=x onerror="throw Error()">',
        Homework: "Synthetic task",
      },
      files: [],
    };
    const api = async (path, options) => {
      calls.push({ path, options });
      if (path === "/api/laboratory")
        return {
          items: [{ id: lesson.resourceId, label: lesson.title, lesson: true }],
        };
      if (path.startsWith("/api/laboratory/lesson")) return lesson;
      if (path.endsWith("/preview"))
        return {
          confirmationId: "one-use",
          title: lesson.title,
          values: { ...lesson.values, Name: "Changed" },
          files: [],
          removed: [],
        };
      if (path.endsWith("/confirm")) return { completed: true, lesson };
      return {};
    };
    await mountLaboratory(
      root,
      api,
      { authenticated: true, cacheScope: "synthetic", admin: { role: "user" } },
      () => true,
      {
        target: { type: "edit", id: lesson.resourceId },
      },
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(root.querySelector("script,[onerror]"), null);
    root.querySelector('[name="Name"]').value = "Changed";
    root.querySelector('input[type="checkbox"]').checked = true;
    root
      .querySelector("form")
      .dispatchEvent(new w.Event("submit", { cancelable: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.filter((c) => c.path.endsWith("/confirm")).length, 0);
    const dialog = w.document.querySelector("dialog");
    assert.ok(dialog);
    assert.match(dialog.textContent, /Changed/);
    [...dialog.querySelectorAll("button")]
      .find((b) => b.textContent === "Підтвердити запис")
      .click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.filter((c) => c.path.endsWith("/confirm")).length, 1);
    assert.match(root.textContent, /підтверджено незалежними/);
  } finally {
    root?.remove();
    await new Promise((resolve) => setImmediate(resolve));
    Object.assign(globalThis, prev);
    await w.happyDOM.abort();
  }
});

test("durable laboratory confirmation survives restart, stays account-scoped and is consumed before a timeout", async () => {
  const { CloudSessions } = await import("../cloud/sessions.mjs");
  const objects = new Map(),
    bytes = new Map();
  const vault = {
    get: async (k) => structuredClone(objects.get(k)),
    set: async (k, v) => objects.set(k, structuredClone(v)),
    delete: async (k) => {
      objects.delete(k);
      bytes.delete(k);
    },
    setBytes: async (k, v) => bytes.set(k, Buffer.from(v)),
    getBytes: async (k) => (bytes.has(k) ? Buffer.from(bytes.get(k)) : null),
  };
  const f = fixture();
  const sessions = new CloudSessions(vault, {
    fetchImpl: f.s.client.fetchImpl,
  });
  const initial = await sessions.create();
  Object.assign(initial, { ...f.s, id: initial.id, csrf: initial.csrf });
  const features = new Features(sessions),
    lab = new Laboratory(sessions, features);
  const lesson = await lab.open(initial, f.id),
    p = await lab.preview(
      initial,
      {
        resourceId: f.id,
        revision: lesson.revision,
        permissionConfirmed: true,
        values: { ...lesson.values, Name: "Durable change" },
      },
      [
        {
          field: "file",
          name: "durable.txt",
          mime: "text/plain",
          bytes: Buffer.from("durable bytes"),
        },
      ],
    );
  const stranger = await sessions.create();
  stranger.authenticated = true;
  await rejects(
    () =>
      lab.confirm(stranger, {
        confirm: true,
        confirmationId: p.confirmationId,
      }),
    "confirmation-expired",
  );
  sessions.sessions.clear();
  const restored = await sessions.get(initial.id);
  assert.equal(restored.pending.size, 1);
  f.state.mode = "timeout";
  const result = await lab.confirm(restored, {
    confirm: true,
    confirmationId: p.confirmationId,
  });
  assert.equal(result.outcome, "unknown");
  assert.equal(f.state.posts, 1);
  sessions.sessions.clear();
  const again = await sessions.get(initial.id);
  assert.equal(again.pending.size, 0);
  await rejects(
    () =>
      lab.confirm(again, { confirm: true, confirmationId: p.confirmationId }),
    "confirmation-expired",
  );
  assert.equal(f.state.posts, 1);
  assert.equal(bytes.size, 0);
});

test("laboratory reads current native editor sources and preserves content during a name-only save", async () => {
  const f = fixture();
  f.state.visibleSource = true;
  f.state.values.DescriptionString =
    "<p>Existing <strong>content &amp; entities</strong></p>";
  f.state.values.Homework = "<p>Existing homework & details</p>";
  const lesson = await f.lab.open(f.s, f.id);
  assert.equal(
    lesson.values.DescriptionString,
    f.state.values.DescriptionString,
  );
  assert.equal(lesson.values.Homework, f.state.values.Homework);
  const pending = await f.lab.preview(f.s, {
    resourceId: f.id,
    revision: lesson.revision,
    permissionConfirmed: true,
    values: { ...lesson.values, Name: "Only name changed" },
    removedFiles: [],
  });
  const result = await f.lab.confirm(f.s, {
    confirmationId: pending.confirmationId,
    confirm: true,
  });
  assert.equal(result.completed, true);
  assert.equal(
    result.lesson.values.DescriptionString,
    lesson.values.DescriptionString,
  );
  assert.equal(result.lesson.values.Homework, lesson.values.Homework);
  assert.equal(f.state.posts, 1);
});

test("laboratory revision includes actual editor content even when hidden POST values are empty", async () => {
  const f = fixture();
  f.state.visibleSource = true;
  const lesson = await f.lab.open(f.s, f.id);
  f.state.values.DescriptionString = "<p>Concurrent source edit</p>";
  await rejects(
    () =>
      f.lab.preview(f.s, {
        resourceId: f.id,
        revision: lesson.revision,
        permissionConfirmed: true,
        values: lesson.values,
      }),
    "laboratory-source-changed",
  );
  assert.equal(f.state.posts, 0);
});

test("laboratory rejects duplicate or conflicting editor sources", () => {
  const f = fixture();
  f.state.visibleSource = true;
  assert.throws(
    () =>
      parseLessonEditor(
        f.editor() + '<div class="descriptionEditor">Ambiguous</div>',
        "8",
      ),
    (e) => e.code === "laboratory-contract-unrecognized",
  );
  assert.throws(
    () =>
      parseLessonEditor(
        f
          .editor()
          .replace(
            'id="NameEditor" value="Old name"',
            'id="NameEditor" value="Conflicting name"',
          ),
        "8",
      ),
    (e) => e.code === "laboratory-contract-unrecognized",
  );
});
