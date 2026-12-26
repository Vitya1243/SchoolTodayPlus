import test from "node:test";
import assert from "node:assert/strict";
import { SchoolClient } from "../src/school-client.mjs";
import { readOwnRecord } from "../src/own-record.mjs";
import { Laboratory } from "../src/laboratory.mjs";

function fixture() {
  const state = {
    pupilId: "7",
    classId: "3",
    reads: [],
    classes: [
      {
        id: 3,
        dateCreated: "2020-01-02T12:00:00Z",
        dateModified: null,
        fullName: "SECRET",
      },
    ],
    pupils: [
      {
        id: 7,
        classID: 3,
        startDate: "2019-09-01T00:00:00Z",
        dateCreated: "2020-01-01T12:00:00Z",
        dateModified: "2026-11-09T13:00:00Z",
        address: "SECRET",
        userCreated: 99,
        pupilDocument: [{ name: "SECRET" }],
      },
    ],
  };
  const client = new SchoolClient({
    readAttempts: 1,
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "GET");
      state.reads.push(url.pathname);
      if (url.pathname === "/Diary/PupilDiary")
        return new Response(
          `<table id="diaryTable"></table><select name="PupilID"><option selected value="${state.pupilId}"></option></select><select name="ClassID"><option selected value="${state.classId}"></option></select>`,
          { headers: { "Content-Type": "text/html" } },
        );
      if (url.pathname === "/api/TimetableApi/GetClasses")
        return Response.json(state.classes);
      if (url.pathname === "/api/TimetableApi/GetPupils") {
        assert.equal(url.searchParams.get("ClassId"), "3");
        return Response.json(state.pupils);
      }
      throw new Error("unexpected route");
    },
  });
  client.ownPupil = "7";
  const sessions = {};
  const s = { authenticated: true, client };
  const lab = new Laboratory(sessions, {});
  return { state, client, lab, s, sessions };
}

test("own record returns five allowlisted dates from a fresh verified identity, never rich models", async () => {
  const f = fixture();
  f.state.pupils.unshift({
    id: 8,
    classID: 3,
    startDate: "1999-01-01T00:00:00Z",
    fullName: "OTHER",
  });
  const value = await f.lab.ownRecord(f.s);
  assert.deepEqual(value, {
    pupil: {
      startDate: "2019-09-01T00:00:00Z",
      dateCreated: "2020-01-01T12:00:00Z",
      dateModified: "2026-11-09T13:00:00Z",
    },
    class: { dateCreated: "2020-01-02T12:00:00Z", dateModified: null },
  });
  assert.doesNotMatch(
    JSON.stringify(value),
    /SECRET|OTHER|userCreated|address|Document/,
  );
  assert.equal(f.state.reads.length, 3);
});

test("own record denies guests before reads and rechecks session access after reads", async () => {
  const f = fixture();
  f.s.authenticated = false;
  await assert.rejects(() => f.lab.ownRecord(f.s), {
    code: "school-session-required",
  });
  assert.equal(f.state.reads.length, 0);
  let checks = 0;
  f.s.authenticated = true;
  f.sessions.checkAccess = async () => {
    if (++checks === 2) throw new Error("session ended");
  };
  await assert.rejects(() => f.lab.ownRecord(f.s), /session ended/);
  assert.equal(checks, 2);
});

test("own record preserves class dates with an id-and-name-only native roster", async () => {
  const f = fixture();
  f.state.pupils = [
    { id: 7, fullName: "OWN NAME" },
    { id: 8, fullName: "OTHER NAME" },
  ];
  const record = await f.lab.ownRecord(f.s);
  assert.deepEqual(record, {
    pupil: { startDate: null, dateCreated: null, dateModified: null },
    class: { dateCreated: "2020-01-02T12:00:00Z", dateModified: null },
  });
  assert.equal(f.state.reads.length, 3);
});

for (const [label, change, maxReads] of [
  ["changed native identity", (s) => (s.pupilId = "8"), 1],
  ["unoffered class", (s) => (s.classes = []), 2],
  ["duplicate class", (s) => s.classes.push({ ...s.classes[0] }), 2],
  ["missing own pupil", (s) => (s.pupils[0].id = 8), 3],
  ["duplicate own pupil", (s) => s.pupils.push({ ...s.pupils[0] }), 3],
  ["wrong pupil class", (s) => (s.pupils[0].classID = 4), 3],
  ["full pupil model without a class", (s) => delete s.pupils[0].classID, 3],
  [
    "selector with a conflicting class",
    (s) => {
      s.pupils = [{ id: 7, fullName: "OWN", classID: 4 }];
    },
    3,
  ],
  ["deleted pupil", (s) => (s.pupils[0].isDeleted = true), 3],
])
  test("own record rejects " + label, async () => {
    const f = fixture();
    change(f.state);
    await assert.rejects(
      () => readOwnRecord(f.client),
      (e) =>
        e.code === "laboratory-own-record-unresolved" ||
        e.code === "diary-format-or-access-unexpected",
    );
    assert.equal(f.state.reads.length, maxReads);
  });

test("own record filters sentinel, invalid and non-date fields", async () => {
  const f = fixture();
  Object.assign(f.state.pupils[0], {
    startDate: "0001-01-01T00:00:00",
    dateCreated: "bad",
    dateModified: 12345,
  });
  assert.deepEqual((await readOwnRecord(f.client)).pupil, {
    startDate: null,
    dateCreated: null,
    dateModified: null,
  });
});

test("pupil model route remains unavailable to generic reads; special read validates class query before network", async () => {
  const f = fixture();
  for (const [url, options] of [
    ["/api/TimetableApi/GetPupils?ClassId=3", {}],
    ["/api/TimetableApi/GetPupils?ClassId=4", { pupilModelClass: "3" }],
    [
      "/api/TimetableApi/GetPupils?ClassId=3&ClassId=4",
      { pupilModelClass: "3" },
    ],
    ["/Profile", { pupilModelClass: "3" }],
  ])
    await assert.rejects(() => f.client.request(url, options));
  assert.equal(f.state.reads.length, 0);
});

test("record timestamps without an offset keep the server wall time; dates never shift a day", async () => {
  const { formatRecordDate } = await import("../web/laboratory.js");
  assert.match(
    formatRecordDate("2026-11-09T13:45:00.12"),
    /13:45.*часовий пояс не вказаний/,
  );
  assert.match(formatRecordDate("2026-11-09T13:45:00Z"), /15:45/);
  assert.match(formatRecordDate("2026-11-09T23:00:00Z", true), /9 листопада/);
  assert.equal(formatRecordDate(null), "Не вказано");
});

test("laboratory own record is read on demand and a late response cannot replace another screen", async () => {
  const { Window } = await import("happy-dom");
  const { renderLaboratory, mountLaboratory } =
    await import("../web/laboratory.js");
  const w = new Window(),
    prev = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: w.document, window: w });
  try {
    const calls = [];
    let release;
    const root = renderLaboratory();
    w.document.body.append(root);
    await mountLaboratory(
      root,
      async (path) => {
        calls.push(path);
        if (path === "/api/laboratory/catalog") return { courses: [] };
        return new Promise((resolve) => {
          release = resolve;
        });
      },
      { authenticated: true, admin: { role: "user" } },
    );
    assert.deepEqual(calls, ["/api/laboratory/catalog"]);
    const button = (text) =>
      [...root.querySelectorAll("button")].find((b) => b.textContent === text);
    button("Мої дані").click();
    button("Курси").click();
    release({ pupil: { startDate: "2020-01-01T00:00:00" }, class: {} });
    await new Promise((resolve) => setImmediate(resolve));
    assert.doesNotMatch(root.textContent, /Учнівська картка/);
    button("Мої дані").click();
    release({ pupil: { startDate: null }, class: {} });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(root.textContent, /School Today не передав дату/);
    assert.equal(root.querySelectorAll(".lab-data-row .is-empty").length, 5);
    button("Курси").click();
    button("Мої дані").click();
    release({ pupil: {}, class: { dateCreated: "2020-01-01T00:00:00" } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(root.querySelectorAll(".lab-data-row .is-empty").length, 4);
    assert.match(root.textContent, /Картка класу/);
    assert.match(root.textContent, /1 січня 2020/);
    root.querySelector('[aria-label="Про ці дати"]').click();
    assert.match(
      document.querySelector("dialog[open]").textContent,
      /не історія входів/,
    );
    document.querySelector("dialog[open]").close();
    assert.equal(root.querySelector("form"), null);
    assert.ok(
      calls.every((p) =>
        ["/api/laboratory/catalog", "/api/laboratory/own-record"].includes(p),
      ),
    );
  } finally {
    Object.assign(globalThis, prev);
    await w.happyDOM.abort();
  }
});

test("HTTP own record rejects selectors before reads and returns only dates to an authenticated user", async () => {
  const { createApplication } = await import("../src/server.mjs");
  const f = fixture();
  Object.assign(f.s, {
    id: "own-record-session",
    csrf: "synthetic-csrf",
    expires: Date.now() + 60000,
    cookieRefreshedAt: Date.now(),
  });
  Object.assign(f.sessions, {
    sessions: new Map([[f.s.id, f.s]]),
    persist: async () => {},
    get: async (id) => (id === f.s.id ? f.s : null),
  });
  const app = await createApplication({
    vault: { init: async () => {} },
    sessionsFactory: () => f.sessions,
    backgroundCleanup: false,
  });
  try {
    const path = app.origin + "/api/laboratory/own-record";
    assert.equal((await fetch(path)).status, 401);
    const headers = { "X-vToday-Session": f.s.id };
    assert.equal((await fetch(path + "?pupilId=8", { headers })).status, 400);
    assert.equal(f.state.reads.length, 0);
    const response = await fetch(path, { headers });
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /SECRET|address|userCreated/);
    f.s.revoked = true;
    const before = f.state.reads.length;
    assert.equal((await fetch(path, { headers })).status, 401);
    assert.equal(f.state.reads.length, before);
  } finally {
    await app.close();
  }
});
