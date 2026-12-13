import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AdminState,
  accountEmail,
  statisticsDay,
  statisticsSinceDay,
  statisticsSinceTime,
} from "../cloud/admin-state.mjs";

function fixture() {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (query, ...args) => db.prepare(query).all(...args) };
  let now = Date.parse("2026-10-19T09:00:00Z");
  const options = {
    secret: randomBytes(32).toString("base64"),
    ownerEmail: "owner@example.invalid",
    privacyContact: "contact@example.invalid",
    now: () => now,
  };
  const state = new AdminState(sql, options);
  const person = (email, n) => ({
    email,
    session: String(n).repeat(64),
    device: String(n).repeat(64),
    account: "f".repeat(64),
    pupil: "synthetic-" + n,
    expires: now + 30 * 86400000,
    metadata: {
      device: "iPhone",
      os: "iOS",
      browser: "Safari",
      city: "Synthetic city",
      country: "UA",
    },
  });
  const owner = person(options.ownerEmail, "a"),
    user = person("student@example.invalid", "b"),
    admin = person("delegate@example.invalid", "c");
  for (const p of [owner, user, admin]) state.enroll(p);
  return {
    db,
    sql,
    options,
    state,
    owner,
    user,
    admin,
    advance: (n) => (now += n),
  };
}
const denies = (fn, code) => assert.throws(fn, (e) => e.code === code);
test("admin authority is bound to verified e-mail AND live server session; IDs cannot impersonate another user", () => {
  const f = fixture(),
    { state, owner, user } = f;
  assert.equal(state.check(owner).role, "owner");
  assert.equal(
    state.check({ ...owner, pupil: "changed-school-id" }).role,
    "owner",
  );
  denies(() => state.admin(user, "overview"), "admin-forbidden");
  denies(
    () => state.admin({ ...user, email: owner.email }, "overview"),
    "local-session-required",
  );
  denies(
    () => state.admin({ ...owner, session: "d".repeat(64) }, "overview"),
    "local-session-required",
  );
  state.end(owner);
  denies(() => state.admin(owner, "overview"), "local-session-required");
  denies(() => state.enroll(owner), "local-session-required");
  f.db.close();
});
test("delegation has least privilege, only owner may manage admins/contact, and owner is protected", () => {
  const f = fixture(),
    { state, owner, user, admin } = f;
  state.admin(owner, "grant", {
    email: admin.email,
    canBlock: false,
    confirm: true,
  });
  assert.equal(state.check(admin).role, "admin");
  assert.equal(state.admin(admin, "overview").users, 3);
  const target = state.key(user.email);
  denies(
    () =>
      state.admin(admin, "block", { id: target, blocked: true, confirm: true }),
    "admin-forbidden",
  );
  denies(
    () =>
      state.admin(admin, "grant", {
        email: user.email,
        canBlock: true,
        confirm: true,
      }),
    "admin-owner-required",
  );
  denies(
    () =>
      state.admin(admin, "contact", {
        email: "x@example.invalid",
        confirm: true,
      }),
    "admin-owner-required",
  );
  state.admin(owner, "grant", {
    email: admin.email,
    canBlock: true,
    confirm: true,
  });
  denies(
    () =>
      state.admin(admin, "block", {
        id: state.key(owner.email),
        blocked: true,
        confirm: true,
      }),
    "admin-protected-account",
  );
  denies(
    () => state.admin(owner, "revoke", { email: owner.email, confirm: true }),
    "admin-protected-account",
  );
  denies(
    () =>
      state.admin(owner, "block", {
        id: state.key(owner.email),
        blocked: true,
        confirm: true,
      }),
    "admin-protected-account",
  );
  denies(
    () => state.admin(owner, "block", { id: target, blocked: true }),
    "explicit-confirmation-required",
  );
  state.admin(admin, "block", { id: target, blocked: true, confirm: true });
  denies(() => state.check(user), "vtoday-access-blocked");
  denies(
    () => state.legacy({ account: user.account }),
    "vtoday-access-blocked",
  );
  assert.equal(
    state.admin(owner, "user", { id: target }).user.activeSessions,
    0,
  );
  denies(
    () => state.enroll({ ...user, session: "e".repeat(64) }),
    "vtoday-access-blocked",
  );
  state.admin(owner, "block", { id: target, blocked: false, confirm: true });
  assert.equal(state.check(user).role, "user");
  state.admin(owner, "revoke", { email: admin.email, confirm: true });
  denies(() => state.admin(admin, "management"), "admin-forbidden");
  assert.ok(
    state.admin(owner, "management").audit.some((a) => a.action === "block"),
  );
  f.db.close();
});
test("accounts, devices, sessions and deduplicated launches have different identities and remain durable", () => {
  const f = fixture(),
    { state, owner, user } = f;
  const launch = randomUUID();
  state.activity(user, { launch });
  state.activity(user, { launch });
  let v = state.admin(owner, "overview");
  assert.equal(v.users, 3);
  assert.equal(v.devices, 3);
  assert.equal(v.activeSessions, 3);
  assert.equal(v.launches[0].value, 1);
  const next = { ...user, session: "d".repeat(64) };
  state.end(user);
  state.enroll(next);
  state.activity(next, { launch: randomUUID() });
  const other = {
    ...user,
    session: "e".repeat(64),
    device: "e".repeat(64),
    pupil: "changed-id",
  };
  state.enroll(other);
  v = new AdminState(f.sql, f.options).admin(owner, "overview");
  assert.equal(v.users, 3);
  assert.equal(v.devices, 4);
  assert.equal(v.activeSessions, 4);
  assert.equal(v.launches[0].value, 2);
  const detail = state.admin(owner, "user", { id: state.key(user.email) });
  assert.equal(detail.user.pupil, "changed-id");
  assert.equal(detail.devices.length, 2);
  assert.equal(detail.sessions.length, 3);
  state.reconcile(next, { active: [next.session] });
  assert.equal(
    state.admin(owner, "user", { id: state.key(user.email) }).user
      .activeSessions,
    1,
  );
  assert.equal(state.admin(owner, "users", { search: "student@" }).total, 1);
  assert.equal(state.admin(owner, "users", { search: "%" }).total, 0);
  f.db.close();
});
test("background checks never imply user presence; expiry and per-device launch caps are real", () => {
  const f = fixture(),
    { state, owner, user } = f;
  f.advance(180000);
  state.check({ ...user, background: true });
  assert.equal(
    state.admin(owner, "user", { id: state.key(user.email) }).user.online,
    false,
  );
  state.activity(user, { launch: randomUUID() });
  assert.equal(
    state.admin(owner, "user", { id: state.key(user.email) }).user.online,
    true,
  );
  for (let n = 0; n < 220; n++) state.activity(user, { launch: randomUUID() });
  assert.equal(state.admin(owner, "overview").launches[0].value, 200);
  f.advance(31 * 86400000);
  denies(() => state.check(user), "local-session-required");
  assert.equal(statisticsDay(Date.parse("2026-10-18T22:30:00Z")), "2026-10-19");
  assert.equal(
    statisticsSinceDay(Date.parse("2026-03-29T21:30:00Z"), 2),
    "2026-03-29",
  );
  assert.equal(
    new Date(
      statisticsSinceTime(Date.parse("2026-03-29T21:30:00Z"), 2),
    ).toISOString(),
    "2026-03-28T22:00:00.000Z",
  );
  f.db.close();
});
test("public contact is configurable, isolated from owner identity; telemetry never pretends to be billing", () => {
  const f = fixture(),
    { state, owner } = f;
  state.admin(owner, "contact", {
    email: "new-contact@example.invalid",
    confirm: true,
  });
  assert.deepEqual(Object.keys(state.publicInfo()).sort(), [
    "contact",
    "updatedAt",
  ]);
  assert.equal(state.publicInfo().contact, "new-contact@example.invalid");
  assert.equal(
    new AdminState(f.sql, f.options).publicInfo().contact,
    "new-contact@example.invalid",
  );
  assert.equal(state.check(owner).role, "owner");
  state.telemetry({
    requests: 5,
    errors: 1,
    rejected: 2,
    duration_ms: 500,
    slow: 0,
    password: "must-not-store",
  });
  const system = state.admin(owner, "system");
  assert.equal(system.metrics[0].requests, 5);
  assert.equal(system.officialCloudflareUsage, null);
  assert.equal(JSON.stringify(system).includes("must-not-store"), false);
  denies(
    () => state.admin(owner, "users; DROP TABLE users", {}),
    "explicit-confirmation-required",
  );
  assert.equal(accountEmail(" OWNER@EXAMPLE.INVALID "), owner.email);
  assert.equal(accountEmail("a@example.invalid\nInjected"), null);
  f.db.close();
});
test("retention removes old activity and inactive unprivileged accounts, retains blocked/privileged authority", () => {
  const f = fixture(),
    { state, owner, user, admin } = f;
  state.admin(owner, "grant", {
    email: admin.email,
    canBlock: false,
    confirm: true,
  });
  state.activity(user, { launch: randomUUID() });
  f.advance(367 * 86400000);
  state.prune();
  assert.equal(state.one("SELECT COUNT(*) AS n FROM users").n, 2);
  assert.equal(state.one("SELECT COUNT(*) AS n FROM launches").n, 0);
  assert.equal(state.one("SELECT COUNT(*) AS n FROM activity").n, 0);
  f.db.close();
});

test("repeated credentials on a verified device replace sessions, preserve history, and source expiry is not counted as active", () => {
  const f = fixture(),
    { state, owner, user } = f;
  const replacement = { ...user, session: "d".repeat(64) };
  state.enroll(replacement);
  const view = () => state.admin(owner, "user", { id: state.key(user.email) });
  let data = view();
  assert.equal(data.devices.length, 1);
  assert.equal(data.user.connectedDevices, 1);
  assert.equal(data.sessions.filter((s) => s.active).length, 1);
  assert.equal(
    data.sessions.find((s) => s.id === user.session).end_reason,
    "replaced",
  );
  denies(() => state.check(user), "local-session-required");
  state.source({ ...replacement, sourceExpires: f.options.now() - 1 });
  data = view();
  assert.equal(data.user.connectedDevices, 0);
  assert.equal(data.user.activeSessions, 0);
  assert.equal(data.user.unverifiedSessions, 1);
  assert.equal(
    data.sessions.find((s) => s.id === replacement.session).requiresSourceCheck,
    true,
  );
  state.source({
    ...replacement,
    sourceExpires: f.options.now() + 7 * 86400000,
  });
  assert.equal(view().user.connectedDevices, 1);
  f.db.close();
});

test("legacy source deadlines remain unverified until foreground confirmation and local deadline renews at throttle boundary", () => {
  const f = fixture(),
    { state, owner, user } = f;
  state.q(
    "UPDATE sessions SET source_expires=NULL,expires=? WHERE id=?",
    f.options.now() + 30000,
    user.session,
  );
  state.check({ ...user, background: true, sourceExpires: user.expires });
  assert.equal(
    state.admin(owner, "user", { id: state.key(user.email) }).user
      .activeSessions,
    0,
  );
  state.source({ ...user, background: true, sourceExpires: user.expires });
  assert.equal(
    state.one("SELECT source_expires FROM sessions WHERE id=?", user.session)
      .source_expires,
    null,
  );
  state.check({ ...user, sourceExpires: user.expires });
  f.advance(31000);
  assert.equal(state.check(user).available, true);
  assert.equal(
    state.admin(owner, "user", { id: state.key(user.email) }).user
      .activeSessions,
    1,
  );
  f.db.close();
});

test("enrollment offers the guide once and display hints refresh only the verified device", () => {
  const { state, db, owner, user, options, sql } = fixture();
  const newcomer = {
    ...user,
    email: "new@example.invalid",
    session: "8".repeat(64),
    device: "7".repeat(64),
  };
  assert.equal(state.enroll(newcomer).firstLogin, true);
  assert.equal(
    state.enroll({ ...newcomer, session: "9".repeat(64) }).firstLogin,
    false,
  );
  const get = () => state.admin(owner, "user", { id: state.key(user.email) });
  const first = get();
  const metadata = {
    device: "iPad",
    os: "iPadOS",
    browser: "Safari",
    engine: "WebKit",
    browserVersion: "27.0",
    launchMode: "pwa",
    city: "Unrelated",
  };
  state.check({ ...user, metadata, background: true });
  assert.deepEqual(get(), first);
  state.check({ ...user, device: owner.device, metadata });
  const updated = get();
  assert.equal(updated.devices.length, 1);
  assert.equal(updated.devices[0].city, first.devices[0].city);
  assert.equal(updated.devices[0].engine, "WebKit");
  assert.equal(updated.devices[0].device, "iPad");
  assert.equal(updated.devices[0].launchMode, "pwa");
  assert.equal(updated.devices[0].browserVersion, "27.0");
  assert.equal(updated.sessions[0].id, first.sessions[0].id);
  assert.equal(updated.sessions[0].device_id, updated.devices[0].id);
  assert.deepEqual(updated.series, first.series);
  assert.equal(
    state.admin(owner, "user", { id: state.key(owner.email) }).devices[0]
      .device,
    "iPhone",
  );
  const changes = () => db.prepare("SELECT total_changes() AS n").get().n;
  const n = changes();
  state.check({ ...user, metadata });
  state.check(user);
  assert.equal(changes(), n);
  for (const field of ["osVersion", "browserVersion", "launchMode", "engine"])
    db.exec("ALTER TABLE devices DROP COLUMN " + field);
  const upgraded = new AdminState(sql, options);
  upgraded.check({ ...user, metadata });
  assert.deepEqual(
    upgraded.admin(owner, "user", { id: state.key(user.email) }),
    updated,
  );
});
