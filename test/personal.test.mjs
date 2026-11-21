import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { Window } from "happy-dom";
import {
  emptyNotebook,
  applyPersonalMutation,
  occurrence,
  mergePersonal,
  weekStart,
} from "../web/personal-model.js";
import { PersonalStore, PersonalGateway } from "../src/personal-store.mjs";
import { PublicSessions } from "../cloud/public-sessions.mjs";
import { renderMobile } from "../web/mobile.js";
import { todayISO } from "../web/ui.js";
import { pushCopy } from "../cloud/push-changes.mjs";
import { personalWeekModel } from "../web/personal.js";

const vault = () => {
  const records = new Map();
  return {
    get: async (k) => structuredClone(records.get(k) || null),
    set: async (k, v) => records.set(k, structuredClone(v)),
    delete: async (k) => records.delete(k),
  };
};
const fields = (date = "2026-10-16") => ({
  title: "Власна англійська",
  date,
  start: "15:00",
  end: "15:45",
  weekly: true,
  notes: "Особиста нотатка",
  homework: "Перше ДЗ",
});
const mutation = (state, action, id, data, date = "2026-10-16") => ({
  revision: state.revision,
  action,
  id,
  data,
  date,
  operationId: randomUUID(),
});
test("weekly personal lessons keep per-date homework and truncate only selected/future occurrences", () => {
  const id = randomUUID();
  let state = emptyNotebook();
  state = applyPersonalMutation(state, mutation(state, "create", id, fields()));
  assert.ok(occurrence(state.series[0], "2026-10-16"));
  assert.ok(occurrence(state.series[0], "2026-10-23"));
  assert.equal(occurrence(state.series[0], "2026-10-15"), null);
  assert.equal(state.homework[id + ":2026-10-23"], undefined);
  state = applyPersonalMutation(
    state,
    mutation(state, "homework", id, { homework: "Друге ДЗ" }, "2026-10-23"),
  );
  state = applyPersonalMutation(
    state,
    mutation(state, "homework", id, { homework: "" }),
  );
  assert.equal(state.homework[id + ":2026-10-16"], undefined);
  assert.equal(state.homework[id + ":2026-10-23"], "Друге ДЗ");
  state = applyPersonalMutation(
    state,
    mutation(state, "delete", id, undefined, "2026-10-23"),
  );
  assert.ok(occurrence(state.series[0], "2026-10-16"));
  assert.equal(occurrence(state.series[0], "2026-10-23"), null);
  assert.equal(occurrence(state.series[0], "2027-01-01"), null);
  assert.equal(state.homework[id + ":2026-10-23"], undefined);
});
test("editing a series can move weekday/time while keeping history; a one-off does not repeat", () => {
  const id = randomUUID();
  let s = emptyNotebook();
  s = applyPersonalMutation(s, mutation(s, "create", id, fields()));
  s = applyPersonalMutation(
    s,
    mutation(
      s,
      "edit",
      id,
      {
        ...fields("2026-10-26"),
        title: "Новий розклад",
        start: "16:00",
        end: "17:00",
        homework: "Лише понеділок",
      },
      "2026-10-23",
    ),
  );
  assert.equal(
    occurrence(s.series[0], "2026-10-16").title,
    "Власна англійська",
  );
  assert.equal(occurrence(s.series[0], "2026-10-23"), null);
  assert.equal(occurrence(s.series[0], "2026-10-30"), null);
  assert.equal(occurrence(s.series[0], "2026-11-02").start, "16:00");
  assert.equal(s.homework[id + ":2026-11-02"], undefined);
  assert.equal(s.homework[id + ":2026-10-26"], "Лише понеділок");
  const one = randomUUID();
  s = applyPersonalMutation(
    s,
    mutation(s, "create", one, { ...fields(), weekly: false }),
  );
  assert.equal(
    occurrence(
      s.series.find((x) => x.id === one),
      "2026-10-23",
    ),
    null,
  );
  assert.throws(
    () =>
      applyPersonalMutation(
        s,
        mutation(s, "edit", id, fields("2026-10-20"), "2026-10-26"),
      ),
    (e) => e.code === "personal-date-before-occurrence",
  );
});
test("notebook saves are idempotent across restarts and reject stale-device changes without losing records", async () => {
  const storage = vault(),
    id = randomUUID(),
    first = new PersonalStore(storage),
    request = mutation(emptyNotebook(), "create", id, fields());
  const created = await first.mutate(request),
    second = new PersonalStore(storage);
  assert.equal((await second.mutate(request)).revision, created.revision);
  assert.equal((await second.read()).series.length, 1);
  await assert.rejects(
    () =>
      second.mutate({ ...request, data: { ...fields(), title: "Changed" } }),
    (e) => e.code === "personal-conflict",
  );
  await assert.rejects(
    () =>
      second.mutate({
        ...mutation(emptyNotebook(), "create", randomUUID(), fields()),
      }),
    (e) => e.code === "personal-conflict",
  );
  assert.equal(
    (await second.read()).series[0].versions[0].title,
    "Власна англійська",
  );
  assert.ok(!("receipts" in second.view(await second.read())));
});
test("notebook routing uses only a verified server account, never a client-supplied owner", async () => {
  const stores = new Map(),
    binding = {
      getByName(key) {
        if (!stores.has(key)) stores.set(key, new PersonalStore(vault()));
        const store = stores.get(key);
        return {
          read: async () => store.view(await store.read()),
          mutate: async (request) => ({
            ok: true,
            value: await store.mutate(request),
          }),
        };
      },
    };
  const gateway = new PersonalGateway(binding),
    a = { personalAccount: "a".repeat(64) },
    b = { personalAccount: "b".repeat(64) };
  const req = mutation(emptyNotebook(), "create", randomUUID(), fields());
  await gateway.api(a, { ...req, personalAccount: b.personalAccount });
  assert.equal((await gateway.api(a)).series.length, 1);
  assert.equal((await gateway.api(b)).series.length, 0);
  assert.equal((await gateway.api({})).requiresLogin, true);
  await assert.rejects(
    () => gateway.api({}, req),
    (e) => e.code === "personal-login-required",
  );
  assert.equal(stores.size, 2);
});
test("verified account identity is stable across devices and distinct for another login or pupil; expiry clears it", async () => {
  const secret = randomBytes(32).toString("base64");
  async function identify(email, pupil) {
    const sessions = new PublicSessions(vault(), {
      secret,
      loginGuard: {
        getByName: () => ({ reserve: async () => ({ allowed: true }) }),
      },
    });
    const s = await sessions.create();
    await sessions.beforeLogin(s, { Email: email, Password: "synthetic-only" });
    assert.equal(s.personalAccount, undefined);
    s.client.ownPupil = pupil;
    await sessions.beforeAuthenticated(s);
    s.authenticated = true;
    await sessions.persist(s);
    return { sessions, s };
  }
  const a = await identify("Student@example.invalid", "101"),
    same = await identify(" student@EXAMPLE.invalid ", "101"),
    other = await identify("other@example.invalid", "101"),
    otherPupil = await identify("student@example.invalid", "202");
  assert.equal(a.s.personalAccount, same.s.personalAccount);
  assert.notEqual(a.s.personalAccount, other.s.personalAccount);
  assert.notEqual(a.s.personalAccount, otherPupil.s.personalAccount);
  assert.ok(
    !JSON.stringify(a.sessions.view(a.s)).includes(a.s.personalAccount),
  );
  assert.ok(
    !JSON.stringify(a.sessions.record(a.s)).includes("Student@example.invalid"),
  );
  await a.sessions.expire(a.s);
  assert.equal(a.s.personalAccount, undefined);
  assert.equal(a.s.pendingPersonalLogin, undefined);
});
test("personal merge includes weekends, orders by time and leaves School Today objects unchanged", () => {
  let state = emptyNotebook(),
    id = randomUUID();
  state = applyPersonalMutation(
    state,
    mutation(state, "create", id, {
      ...fields("2026-10-17"),
      start: "09:00",
      end: "10:00",
    }),
  );
  const source = {
    kind: "daybook",
    days: [
      {
        date: "2026-10-17",
        key: "school-sat",
        lessons: [{ subject: "School lesson", start: "8:30", key: "source" }],
      },
    ],
    weeks: [{ value: "10.12.2026", date: "2026-10-12" }],
    selectedWeek: "10.12.2026",
  };
  const before = JSON.stringify(source),
    merged = mergePersonal(source, { available: true, ...state });
  assert.equal(merged.days.length, 7);
  const sat = merged.days.find((d) => d.date === "2026-10-17");
  assert.equal(sat.lessons[0].key, "source");
  assert.equal(sat.lessons[1].personal.id, id);
  assert.equal(JSON.stringify(source), before);
  assert.equal(mergePersonal(merged, { available: true, ...state }), merged);
  const following = mergePersonal(personalWeekModel(merged, "2026-10-24"), {
    available: true,
    ...state,
  });
  assert.equal(
    following.days.find((d) => d.date === "2026-10-24").lessons[0].personal.id,
    id,
  );
});
test("today stays marked independently of selection and the diary exposes only the add-lesson footer", () => {
  const window = new Window(),
    old = globalThis.document;
  globalThis.document = window.document;
  try {
    const start = weekStart(todayISO()),
      state = { available: true, ...emptyNotebook() },
      source = {
        kind: "daybook",
        days: [{ date: start, lessons: [] }],
        weeks: [{ value: start, date: start }],
        selectedWeek: start,
        filters: [],
      };
    const merged = mergePersonal(source, state),
      other = merged.days.find((d) => d.date !== todayISO()).date;
    const view = renderMobile(
      merged,
      { day: () => {}, addPersonal: () => {} },
      { day: other, showWeekends: true },
    );
    assert.equal(view.querySelectorAll(".date-button.today").length, 1);
    assert.equal(
      view.querySelector(".date-button.today").dataset.day,
      todayISO(),
    );
    assert.equal(
      view.querySelector(".date-button.selected").dataset.day,
      other,
    );
    assert.ok(view.textContent.includes("+ Додати урок"));
    assert.ok(!view.textContent.includes("Повний розклад"));
  } finally {
    globalThis.document = old;
    window.happyDOM.abort();
  }
});
test("informative push is short, contains only subject/mark, and does not alter its private destination", () => {
  const event = {
      category: "grades",
      target: {
        gradeLink: {
          subject: "Алгебра",
          value: "11",
          topic: "Never expose full topic",
        },
      },
    },
    before = JSON.stringify(event);
  assert.deepEqual(pushCopy(event), {
    title: "Нова оцінка",
    body: "Алгебра — 11",
  });
  assert.equal(JSON.stringify(event), before);
  assert.deepEqual(
    pushCopy({
      category: "homework",
      target: { subject: "Хімія", day: "2026-10-16", week: "private" },
    }),
    { title: "Нове домашнє завдання", body: "Хімія" },
  );
  assert.ok(!pushCopy(event).body.includes("topic"));
});
test("malformed times and oversized text cannot enter persistent personal records", () => {
  for (const data of [
    { ...fields(), start: ["15:00"] },
    { ...fields(), end: "14:00" },
    { ...fields(), title: "a".repeat(121) },
    { ...fields(), date: "2026-02-30" },
    { ...fields(), homework: "x".repeat(12001) },
  ])
    assert.throws(() =>
      applyPersonalMutation(
        emptyNotebook(),
        mutation(emptyNotebook(), "create", randomUUID(), data),
      ),
    );
});
test("idempotent retries do not consume a second notebook write allowance", async () => {
  let reservations = 0;
  const store = new PersonalStore(vault(), {
    reserveWrite: async () => {
      reservations++;
    },
  });
  const request = mutation(emptyNotebook(), "create", randomUUID(), fields());
  await store.mutate(request);
  await store.mutate(request);
  assert.equal(reservations, 1);
});
