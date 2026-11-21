import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { SchoolClient } from "../src/school-client.mjs";
import { CloudSessions } from "../cloud/sessions.mjs";
import { PublicSessions } from "../cloud/public-sessions.mjs";
import { AccountState } from "../cloud/account-state.mjs";
import {
  browserRoute,
  browserDevice,
  createBrowserRoute,
  createBrowserDevice,
} from "../cloud/routing.mjs";

const DAY = 86400_000;
const diary = (id = "123") =>
  new Response(
    `<select name="PupilID"><option selected value="${id}">Synthetic</option></select><table id="diaryTable"></table>`,
    { headers: { "Content-Type": "text/html" } },
  );
const login = () =>
  new Response(null, {
    status: 302,
    headers: { Location: "/Account/Login" },
  });
const denied = (code) => (e) => e.code === code;

test("legacy-cookie bridge reloads hash destinations without waiting for discarded response bodies", async () => {
  const script = await readFile(
    new URL("../web/session-bridge.js", import.meta.url),
    "utf8",
  );
  const href = "https://example.invalid/?v=old#daybook";
  let reloads = 0;
  runInNewContext(script, {
    location: {
      href,
      reload: () => {
        reloads++;
      },
    },
    fetch: async (url, options) => {
      assert.equal(url, href);
      assert.equal(options.credentials, "same-origin");
      return { ok: true, body: { cancel: () => new Promise(() => {}) } };
    },
    document: { body: {} },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reloads, 1);
});
function vault() {
  const records = new Map();
  return {
    get: async (k) => structuredClone(records.get(k) ?? null),
    set: async (k, v) => records.set(k, structuredClone(v)),
    delete: async (k) => records.delete(k),
  };
}
function client(fetchImpl) {
  const c = new SchoolClient({
    fetchImpl,
    sessionRecovery: true,
    readAttempts: 1,
  });
  c.ownPupil = "123";
  return c;
}

test("source access denial does not expire the whole session; safe reads retry once after native identity proof", async () => {
  const calls = [];
  const c = client(async (url, options) => {
    calls.push([url.pathname, options.method]);
    if (url.pathname === "/Diary/PupilDiary") return diary();
    return new Response(null, { status: 401 });
  });
  await assert.rejects(c.request("/Profile"), denied("access-denied"));
  assert.deepEqual(
    calls.map(([p]) => p),
    ["/Profile", "/Diary/PupilDiary", "/Profile"],
  );
  calls.length = 0;
  c.fetchImpl = async (url) => {
    calls.push(url.pathname);
    return new Response(null, {
      status: 302,
      headers: { Location: "/Account/AccessDenied" },
    });
  };
  await assert.rejects(c.request("/Profile"), denied("access-denied"));
  assert.equal(calls.length, 1);
  assert.equal(c.ownPupil, "123");
});

test("native recovery uses GET only, validates pupil before committing refreshed cookies, preserves expiry on restart", async () => {
  const calls = [];
  const c = client(async (url, options) => {
    calls.push([url.pathname, options.method]);
    const response = diary();
    response.headers.append(
      "Set-Cookie",
      ".AspNetCore.Identity.Application=synthetic; Path=/; Secure; HttpOnly; Max-Age=604800",
    );
    return response;
  });
  let saves = 0;
  c.onCookies = () => {
    saves++;
  };
  assert.equal(await c.restoreAuthentication(), true);
  assert.deepEqual(calls, [["/Diary/PupilDiary", "GET"]]);
  assert.equal(saves, 1);
  assert.ok(c.authenticationExpiresAt() > Date.now() + 6 * DAY);
  const saved = c.serialize();
  const restored = new SchoolClient({ jar: saved.jar });
  restored.restore(saved);
  assert.equal(restored.authenticationExpiresAt(), c.authenticationExpiresAt());
  c.fetchImpl = async () => {
    const response = diary("456");
    response.headers.append(
      "Set-Cookie",
      ".AspNetCore.Identity.Application=other-person; Path=/; Secure",
    );
    return response;
  };
  await assert.rejects(
    c.restoreAuthentication(),
    denied("source-account-changed"),
  );
  assert.ok(
    !(await c.jar.getCookieString("https://school-today.com/")).includes(
      "other-person",
    ),
  );
  assert.equal(saves, 1);
});

test("network/ambiguous HTML are temporary failures; actual native login is expiry; confirmed writes are never replayed", async () => {
  for (const fetchImpl of [
    async () => {
      throw new Error("offline");
    },
    async () => new Response("Maintenance"),
  ]) {
    const c = client(fetchImpl);
    await assert.rejects(
      c.restoreAuthentication(),
      denied("source-session-verification-unavailable"),
    );
    assert.equal(c.ownPupil, "123");
    assert.ok(c.recoveryRetryAt > Date.now());
  }
  const expired = client(async (url) =>
    url.pathname === "/Account/Login" ? new Response("Sign in") : login(),
  );
  assert.equal(await expired.restoreAuthentication(), false);
  await assert.rejects(expired.request("/Profile"), denied("session-expired"));
  let writes = 0;
  const c = client(async (url, options) => {
    if (options.method === "POST") {
      writes++;
      return login();
    }
    return diary();
  });
  await assert.rejects(
    c.request("/api/MessageApi/SendMessage", {
      method: "POST",
      writeConfirmed: true,
      body: "Text=synthetic",
    }),
    denied("access-denied"),
  );
  assert.equal(writes, 1);
});

test("rolling foreground deadlines survive worker restart; background work never prolongs inactivity or restores expired sessions", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (const remember of [true, false]) {
    const store = vault();
    let manager = new CloudSessions(store);
    const s = await manager.create();
    s.authenticated = true;
    s.remember = remember;
    await manager.persist(s);
    const initial = s.expires;
    t.mock.timers.tick(30 * 60_000);
    await manager.persist(s);
    assert.equal(s.expires, initial + 30 * 60_000);
    manager.backgroundRead = true;
    t.mock.timers.tick(30 * 60_000);
    await manager.persist(s);
    const deadline = s.expires;
    assert.equal(deadline, initial + 30 * 60_000);
    await manager.flush();
    manager = new CloudSessions(store);
    assert.equal((await manager.get(s.id)).expires, deadline);
    t.mock.timers.tick(deadline - Date.now() + 1);
    assert.equal(await manager.get(s.id), null);
    assert.equal(await store.get("session:" + s.id), null);
  }
});

test("signed device identity survives route renewal but grants no session authority and cannot impersonate a route", () => {
  const secret = randomBytes(32).toString("base64");
  const route = createBrowserRoute(secret);
  const device = createBrowserDevice(secret, route.id);
  const request = (cookie) =>
    new Request("https://example.invalid/", { headers: { Cookie: cookie } });
  assert.match(route.cookie, /SameSite=Lax/);
  assert.equal(browserDevice(request(device.cookie), secret).id, route.id);
  assert.equal(browserRoute(request(device.cookie), secret), null);
  assert.equal(
    browserRoute(
      request(
        device.cookie.replace("__Host-vtodayDevice", "__Host-vtodayBrowser"),
      ),
      secret,
    ),
    null,
  );
  assert.equal(createBrowserRoute(secret, route.id).id, route.id);
});

test("same verified device replaces its old session, independent devices remain, and near-expiry renewal bypasses write throttle", async () => {
  let saved;
  let now = 1000;
  const state = new AccountState(
    {
      get: async () => structuredClone(saved),
      set: async (k, v) => {
        saved = structuredClone(v);
      },
    },
    () => now,
  );
  const a = "a".repeat(64),
    b = "b".repeat(64),
    c = "c".repeat(64);
  const one = "1".repeat(64),
    two = "2".repeat(64);
  await state.call("register", { id: a, deviceKey: one, expires: 10000 });
  await state.call("register", { id: b, deviceKey: two, expires: 10000 });
  await state.call("register", { id: c, deviceKey: one, expires: 10000 });
  assert.equal((await state.call("check", { id: a })).active, false);
  assert.equal((await state.call("check", { id: b })).active, true);
  await state.call("check", { id: c, expires: 500000 });
  now = 10001;
  assert.equal((await state.call("check", { id: c })).active, true);
  assert.ok(
    !JSON.stringify(await state.call("view", { id: c })).includes("deviceKey"),
  );
});

test("native maintenance is bounded, yields to foreground, respects revocation and never extends local idle expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const store = vault();
  let reads = 0;
  const manager = new PublicSessions(store, {
    fetchImpl: async () => {
      reads++;
      return diary();
    },
  });
  const s = await manager.create();
  s.authenticated = true;
  s.remember = true;
  s.client.ownPupil = "123";
  s.client.sourceExpires = Date.now() + 7 * DAY;
  await manager.persist(s);
  const localExpiry = s.expires;
  manager.backgroundRead = true;
  assert.equal(await manager.maintainAuthentication(), Date.now() + 5 * DAY);
  assert.equal(reads, 0);
  t.mock.timers.tick(5 * DAY + 1);
  await manager.maintainAuthentication({ shouldYield: () => true });
  assert.equal(reads, 0);
  await manager.maintainAuthentication();
  assert.equal(reads, 1);
  assert.equal(s.authMaintenanceAfter, 0);
  assert.equal(s.expires, localExpiry);
  manager.fetchImpl = async () => {
    throw new Error("offline");
  };
  s.client.fetchImpl = manager.fetchImpl;
  s.client.sourceExpires = Date.now() + DAY;
  const retry = await manager.maintainAuthentication();
  assert.equal(retry, Date.now() + 6 * 3600_000);
  assert.equal(s.authenticated, true);
  assert.equal(s.expires, localExpiry);
  s.revoked = true;
  t.mock.timers.tick(6 * 3600_000 + 1);
  await manager.maintainAuthentication();
  assert.equal(reads, 1);
});
