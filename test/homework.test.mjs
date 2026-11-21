import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Window } from "happy-dom";
import * as cheerio from "cheerio";
import { parseAttendance } from "../src/attendance.mjs";
import { parseDaybook } from "../src/student-view.mjs";
import { Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { PersonalStore, PersonalGateway } from "../src/personal-store.mjs";
import {
  emptyNotebook,
  applyPersonalMutation,
  mergePersonal,
} from "../web/personal-model.js";
import { homeworkDigest } from "../src/homework.mjs";
import { renderLesson, refreshHomeworkUI } from "../web/mobile.js";
import { AccountState } from "../cloud/account-state.mjs";
import { daybookFixture } from "./student-fixtures.mjs";

function parse(html = daybookFixture()) {
  const client = new SchoolClient();
  client.ownPupil = "123";
  return parseDaybook(html, {
    url: "https://school-today.com/PupilDaybook",
    resources: new Resources(client),
    ownPupil: "123",
  });
}
const vault = () => {
  const records = new Map();
  return {
    get: async (k) => structuredClone(records.get(k)),
    set: async (k, v) => records.set(k, structuredClone(v)),
  };
};
const complete = (ref, done = true, revision = 0) => ({
  id: randomUUID(),
  operationId: randomUUID(),
  action: "completion",
  revision,
  data: { ...ref, done },
});
test("homework references survive opaque resource rotation and source reordering, separate dates/classes and change with text or attachments", () => {
  const first = parse(),
    again = parse();
  const ref = first.days[0].lessons[0].homeworkRef;
  assert.deepEqual(again.days[0].lessons[0].homeworkRef, ref);
  assert.notEqual(
    first.days[0].lessons[0].details.id,
    again.days[0].lessons[0].details.id,
  );
  assert.notEqual(first.days[1].lessons[0].homeworkRef.key, ref.key);
  assert.notEqual(first.days[0].lessons[1].homeworkRef.key, ref.key);
  assert.notEqual(
    parse(daybookFixture("10.19.2026")).days[0].lessons[0].homeworkRef.key,
    ref.key,
  );
  const changedText = parse(
    daybookFixture().replaceAll(
      "Опрацюй тему та виконай вправи 21–24.",
      "Нове ДЗ",
    ),
  );
  assert.equal(changedText.days[0].lessons[0].homeworkRef.key, ref.key);
  assert.notEqual(
    changedText.days[0].lessons[0].homeworkRef.version,
    ref.version,
  );
  const changedFile = parse(
    daybookFixture().replaceAll("synthetic.txt", "updated.txt"),
  );
  assert.notEqual(
    changedFile.days[0].lessons[0].homeworkRef.version,
    ref.version,
  );
  const changedClass = parse(
    daybookFixture().replace(
      'value="1" selected>9-А',
      'value="2" selected>9-А',
    ),
  );
  assert.notEqual(changedClass.days[0].lessons[0].homeworkRef.key, ref.key);
  const $ = cheerio.load(daybookFixture());
  const card = $(".day-section").first().find(".lesson-card").first();
  card.after(card.clone());
  assert.equal(
    parse($.html()).days[0].lessons.filter((l) => l.homeworkRef === null)
      .length,
    2,
  );
});
test("completion writes merge atomically into existing notebooks, retry idempotently, do not overwrite lessons or another task version", async () => {
  const storage = vault();
  let writes = 0;
  const store = new PersonalStore(storage, {
    reserveWrite: async () => writes++,
  });
  const ref = parse().days[0].lessons[0].homeworkRef;
  const request = complete(ref);
  const one = await store.mutate(request);
  assert.equal(one.completions[ref.key].version, ref.version);
  await store.mutate(request);
  assert.equal(writes, 1);
  assert.equal(
    (await new PersonalStore(storage).read()).completions[ref.key].version,
    ref.version,
  );
  const other = parse().days[1].lessons[0].homeworkRef;
  const two = await store.mutate(complete(other, true, 0)); // independent device's stale notebook revision
  assert.equal(Object.keys(two.completions).length, 2);
  assert.deepEqual(two.series, []);
  const changed = { ...ref, version: homeworkDigest("changed assignment") };
  await store.mutate(complete(changed));
  await store.mutate(complete(ref, false));
  assert.equal(
    (await store.read()).completions[ref.key].version,
    changed.version,
  );
  await store.mutate(complete(changed, false));
  assert.equal((await store.read()).completions[ref.key], undefined);
  for (const bad of [
    { key: "__proto__" },
    { version: "bad" },
    { date: "2026-02-30" },
    { done: "true" },
  ])
    await assert.rejects(
      () =>
        store.mutate({
          ...complete(ref),
          data: { ...ref, done: true, ...bad },
        }),
      (e) => e.code === "personal-invalid-input",
    );
  const old = emptyNotebook();
  delete old.completions;
  assert.equal(
    applyPersonalMutation(old, complete(ref)).completions[ref.key].version,
    ref.version,
  );
});
test("personal per-date homework has versioned completion references and never repeats a completion into next week's homework", async () => {
  const store = new PersonalStore(vault()),
    id = randomUUID(),
    date = "2026-10-12";
  const created = await store.mutate({
    action: "create",
    id,
    operationId: randomUUID(),
    revision: 0,
    data: {
      date,
      title: "Особистий урок",
      start: "16:00",
      end: "16:45",
      weekly: true,
      notes: "",
      homework: "Перше ДЗ",
    },
  });
  const model = mergePersonal(parse(), created);
  const personal = model.days[0].lessons.find((l) => l.personal);
  assert.equal(personal.homeworkRef.key, `personal:${id}:${date}`);
  assert.equal(personal.homeworkRef.version, homeworkDigest("Перше ДЗ"));
  const legacy = structuredClone(model);
  delete legacy.personalMeta.homeworkRefs;
  delete legacy.days[0].lessons.find((l) => l.personal).homeworkRef;
  assert.equal(
    mergePersonal(legacy, created).days[0].lessons.find((l) => l.personal)
      .homeworkRef.version,
    homeworkDigest("Перше ДЗ"),
  );
  assert.equal(mergePersonal(model, created), model);
  const saved = await store.mutate(complete(personal.homeworkRef));
  const changed = await store.mutate({
    action: "homework",
    id,
    operationId: randomUUID(),
    revision: saved.revision,
    date,
    data: { homework: "Друге ДЗ" },
  });
  const updated = mergePersonal(parse(), changed).days[0].lessons.find(
    (l) => l.personal,
  );
  assert.notEqual(
    updated.homeworkRef.version,
    saved.completions[personal.homeworkRef.key].version,
  );
  assert.equal(
    mergePersonal(
      parse(daybookFixture("10.19.2026")),
      changed,
    ).days[0].lessons.find((l) => l.personal).homeworkRef,
    null,
  );
});
test("completion authority is confined to the authenticated notebook, not a submitted account or another device's ID", async () => {
  const a = new PersonalStore(vault()),
    b = new PersonalStore(vault());
  const gateway = new PersonalGateway({
    getByName: (key) => {
      const store = key === "a".repeat(64) ? a : b;
      return {
        read: async () => store.view(await store.read()),
        mutate: async (r) => ({ ok: true, value: await store.mutate(r) }),
      };
    },
  });
  const ref = parse().days[0].lessons[0].homeworkRef;
  await gateway.api(
    { personalAccount: "a".repeat(64) },
    { ...complete(ref), owner: "b".repeat(64) },
  );
  assert.equal(
    (await gateway.api({ personalAccount: "b".repeat(64) })).completions[
      ref.key
    ],
    undefined,
  );
  await assert.rejects(
    () => gateway.api({}, complete(ref)),
    (e) => e.code === "personal-login-required",
  );
});
test("attendance parses verified native icons and explicit lateness, ignores grade/answer icons, colours and conflicting states", () => {
  const attendance = (html) => {
    const $ = cheerio.load(`<article>${html}</article>`);
    return parseAttendance($, $("article"));
  };
  assert.deepEqual(
    attendance(
      '<span class="badge bg-success p-1 shadow-sm x-small"><i class="fas fa-check-circle"></i></span>',
    ),
    { status: "present" },
  );
  assert.deepEqual(
    attendance(
      '<span class="badge bg-danger p-1 shadow-sm x-small"><i class="fas fa-times-circle"></i></span>',
    ),
    { status: "absent" },
  );
  assert.deepEqual(
    attendance('<span class="attendance-status">Запізнився на 7 хв</span>'),
    { status: "late", minutes: 7 },
  );
  assert.deepEqual(
    attendance(
      '<span class="badge bg-warning text-dark p-1 x-small" title="Запізнення: 20 хвилин"><i class="fas fa-clock"></i>20</span>',
    ),
    { status: "late", minutes: 20 },
  );
  assert.deepEqual(
    attendance(
      '<span class="badge bg-warning text-dark p-1 x-small"><i class="fas fa-clock"></i></span>',
    ),
    { status: "late" },
  );
  assert.deepEqual(
    attendance('<span class="badge" title="Запізнився">Запізнився</span>'),
    { status: "late" },
  );
  assert.equal(
    attendance(
      '<span class="badge bg-success">11</span><button class="btnAnswer"><i class="fa-check-circle"></i></button>',
    ),
    null,
  );
  assert.equal(
    attendance(
      '<span class="badge bg-warning"><i class="fa-clock"></i>5</span>',
    ),
    null,
  );
  assert.equal(
    attendance(
      '<span class="badge">Присутній</span><span class="badge">Відсутній</span>',
    ),
    null,
  );
});
test("compact homework buttons are independent from lesson/grade navigation; disabling hides controls and green states without deleting completion", () => {
  const window = new Window();
  const original = { window: globalThis.window, document: globalThis.document };
  globalThis.window = window;
  globalThis.document = window.document;
  try {
    let done = false,
      enabled = true,
      opens = 0;
    const lesson = parse().days[0].lessons[0];
    lesson.attendance = { status: "late", minutes: 6 };
    const actions = {
      homeworkState: () => ({ done, enabled }),
      toggleHomework: () => {
        done = !done;
        refreshHomeworkUI(card, actions);
      },
      lesson: () => opens++,
    };
    const card = renderLesson(lesson, actions, { date: "2026-10-12" });
    const button = card.querySelector(".homework-toggle");
    button.click();
    assert.equal(done, true);
    assert.equal(opens, 0);
    assert.ok(card.querySelector(".homework-completed"));
    assert.equal(
      card.querySelector(".lesson-attendance").getAttribute("aria-label"),
      "Запізнився на 6 хв",
    );
    enabled = false;
    refreshHomeworkUI(card, actions);
    assert.equal(button.hidden, true);
    assert.equal(card.querySelector(".homework-completed"), null);
    assert.equal(done, true);
    enabled = true;
    refreshHomeworkUI(card, actions);
    button.click();
    assert.equal(done, false);
  } finally {
    globalThis.window = original.window;
    globalThis.document = original.document;
    window.happyDOM.abort();
  }
});
test("homework visibility defaults on, persists independently of weekends and cannot erase completions", async () => {
  const state = new AccountState(vault(), () => 100),
    id = "a".repeat(64);
  await state.call("register", { id, expires: 100000 });
  assert.equal((await state.call("view", { id })).markHomework, true);
  await state.call("preferences", { id, markHomework: false });
  await state.call("preferences", { id, showWeekends: true });
  const view = await state.call("view", { id });
  assert.equal(view.markHomework, false);
  assert.equal(view.showWeekends, true);
  await assert.rejects(
    () => state.call("preferences", { id, markHomework: "false" }),
    (e) => e.code === "invalid-preferences",
  );
});
