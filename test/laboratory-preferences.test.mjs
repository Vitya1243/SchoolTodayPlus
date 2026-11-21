import test from "node:test";
import assert from "node:assert/strict";
import { laboratoryPreferences } from "../src/laboratory-preferences.mjs";
import { AccountState } from "../cloud/account-state.mjs";
import { Sessions } from "../src/sessions.mjs";
import { LaboratoryWorkspace } from "../src/laboratory-workspace.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { AppError } from "../src/errors.mjs";
const key = (n) => n.toString(16).padStart(64, "0");
const vault = () => {
  const map = new Map();
  return {
    get: async (k) => structuredClone(map.get(k)),
    set: async (k, v) => map.set(k, structuredClone(v)),
  };
};
test("pins and recency keep independent orders, remove duplicates and bound history without storing course content", () => {
  let p = laboratoryPreferences(undefined, { key: key(1), action: "pin" });
  p = laboratoryPreferences(p, { key: key(2), action: "pin" });
  p = laboratoryPreferences(p, { key: key(1), action: "pin" });
  assert.deepEqual(p.pinned, [key(2), key(1)]);
  for (let i = 1; i <= 15; i++)
    p = laboratoryPreferences(p, { key: key(i), action: "visit" });
  assert.equal(p.recent.length, 12);
  assert.equal(p.recent[0], key(15));
  p = laboratoryPreferences(p, { key: key(5), action: "visit" });
  assert.equal(p.recent[0], key(5));
  assert.equal(new Set(p.recent).size, 12);
  p = laboratoryPreferences(p, { key: key(1), action: "unpin" });
  assert.deepEqual(p.pinned, [key(2)]);
  assert.deepEqual(
    laboratoryPreferences({
      pinned: [key(2), key(2), "foreign-label"],
      recent: [null, key(1)],
    }),
    { pinned: [key(2)], recent: [key(1)] },
  );
});
test("malformed preference actions cannot change state or accept raw IDs, labels or whole list replacement", () => {
  const p = { pinned: [key(1)], recent: [] };
  for (const change of [
    { key: "123", action: "pin" },
    { key: key(2), action: "remove-all" },
    { key: key(2), action: "pin", title: "Private name" },
    { key: key(2), action: "pin", pinned: [] },
  ])
    assert.throws(
      () => laboratoryPreferences(p, change),
      (e) => e.status === 400,
    );
  const full = {
    pinned: Array.from({ length: 50 }, (_, i) => key(i + 1)),
    recent: [],
  };
  assert.throws(
    () => laboratoryPreferences(full, { key: key(51), action: "pin" }),
    (e) => e.code === "laboratory-pins-limit",
  );
  assert.equal(full.pinned.length, 50);
});
test("encrypted account preferences survive logout and a new managed session, stay separate from lesson provenance and other accounts", async () => {
  const store = vault(),
    a = new AccountState(store),
    id = "a".repeat(64),
    next = "b".repeat(64);
  await a.call("register", { id, expires: Date.now() + 60000 });
  await a.call("laboratory-preferences", {
    id,
    change: { key: key(1), action: "pin" },
  });
  await a.call("laboratory-preferences", {
    id,
    change: { key: key(2), action: "visit" },
  });
  assert.deepEqual((await a.call("laboratory-list", { id })).records, []);
  await a.call("remove", { id });
  assert.equal((await a.call("laboratory-preferences", { id })).active, false);
  const restarted = new AccountState(store);
  await restarted.call("register", { id: next, expires: Date.now() + 60000 });
  assert.deepEqual(
    (await restarted.call("laboratory-preferences", { id: next })).preferences,
    { pinned: [key(1)], recent: [key(2)] },
  );
  const other = new AccountState(vault());
  await other.call("register", { id: next, expires: Date.now() + 60000 });
  assert.deepEqual(
    (await other.call("laboratory-preferences", { id: next })).preferences,
    { pinned: [], recent: [] },
  );
});
test("local preferences bind to the confirmed pupil rather than browser session handles", async () => {
  const store = vault(),
    s = new Sessions(store),
    own = { authenticated: true, client: { ownPupil: "77" } },
    other = { authenticated: true, client: { ownPupil: "88" } };
  await s.laboratoryPreferences(own, { key: key(3), action: "pin" });
  assert.deepEqual(await new Sessions(store).laboratoryPreferences(own), {
    pinned: [key(3)],
    recent: [],
  });
  assert.deepEqual(await s.laboratoryPreferences(other), {
    pinned: [],
    recent: [],
  });
  await assert.rejects(
    () =>
      s.laboratoryPreferences({
        authenticated: false,
        client: { ownPupil: "77" },
      }),
    { code: "admin-forbidden" },
  );
});
test("workspace accepts offered course handles only, retains stable keys across sessions and never posts to School Today for preferences", async () => {
  let requests = 0,
    revoked = false,
    preferences = laboratoryPreferences();
  const sessions = {
      persist: async () => {},
      laboratoryPreferences: async (_, c) =>
        (preferences = laboratoryPreferences(preferences, c)),
    },
    lab = {
      authorize: async () => {
        if (revoked) throw new AppError("local-session-revoked", 401);
      },
    },
    ws = new LaboratoryWorkspace(sessions, {}, lab);
  function session() {
    const client = new SchoolClient({
      fetchImpl: async (_, o) => {
        requests++;
        assert.equal(o.method, "GET");
        return new Response(
          '<main><table><tr><td><a href="/Course/Item?courseID=2">Synthetic course</a></td><td>Редагують всі</td></tr></table></main>',
          { headers: { "content-type": "text/html" } },
        );
      },
    });
    return {
      client,
      menu: [{ path: "/Course" }],
      resources: new Resources(client),
    };
  }
  const s = session(),
    first = await ws.catalog(s),
    course = first.courses[0],
    before = requests;
  assert.match(course.stableKey, /^[a-f0-9]{64}$/);
  await ws.courseState(s, { resourceId: course.id, action: "pin" });
  await ws.courseState(s, { resourceId: course.id, action: "visit" });
  assert.equal(requests, before);
  const second = await ws.catalog(session());
  assert.notEqual(second.courses[0].id, course.id);
  assert.equal(second.courses[0].stableKey, course.stableKey);
  assert.deepEqual(second.preferences, {
    pinned: [course.stableKey],
    recent: [course.stableKey],
  });
  await assert.rejects(
    () =>
      ws.courseState(s, { resourceId: course.id, action: "pin", key: key(5) }),
    { code: "invalid-laboratory-preference" },
  );
  const foreign = s.resources.add("/Profile");
  await assert.rejects(
    () => ws.courseState(s, { resourceId: foreign, action: "visit" }),
    { code: "laboratory-course-not-offered" },
  );
  revoked = true;
  await assert.rejects(
    () => ws.courseState(s, { resourceId: course.id, action: "unpin" }),
    { code: "local-session-revoked" },
  );
});
