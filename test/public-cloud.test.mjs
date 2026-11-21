import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  browserRoute,
  createBrowserRoute,
  tenantKey,
  opaque,
} from "../cloud/routing.mjs";
import { publicFetch } from "../cloud/public-router.mjs";
import { CloudVault } from "../cloud/vault.mjs";
import { PublicSessions } from "../cloud/public-sessions.mjs";
import { AccountState } from "../cloud/account-state.mjs";
const origin = "https://vtoday.example";
const secret = randomBytes(32).toString("base64");

test("outer Worker replaces forged device/geo headers with Cloudflare request metadata", async () => {
  const env = environment(),
    route = createBrowserRoute(secret);
  let meta;
  env.USER_APPS = {
    getByName: () => ({
      fetch: async (request) => {
        meta = JSON.parse(
          decodeURIComponent(request.headers.get("X-vToday-Metadata")),
        );
        return Response.json({ safe: true });
      },
    }),
  };
  const request = new Request(origin + "/api/session", {
    headers: {
      Cookie: route.cookie,
      "User-Agent": "iPhone Safari/604.1",
      "X-vToday-Metadata": encodeURIComponent(
        JSON.stringify({ city: "forged" }),
      ),
    },
  });
  Object.defineProperty(request, "cf", {
    value: { city: "Trusted City", country: "UA" },
  });
  assert.equal((await publicFetch(request, env)).status, 200);
  assert.equal(meta.city, "Trusted City");
  assert.equal(meta.device, "iPhone");
});
test("revocation is enforced when restoring a session for Push, cannot re-enroll after eviction, and registry failure denies access", async () => {
  const records = new Map(),
    vault = {
      get: async (k) => structuredClone(records.get(k) || null),
      set: async (k, v) => records.set(k, structuredClone(v)),
      delete: async (k) => records.delete(k),
    };
  let stored;
  const account = new AccountState({
    get: async () => structuredClone(stored),
    set: async (k, v) => {
      stored = structuredClone(v);
    },
  });
  const accounts = {
    getByName: () => ({
      account: async (action, data) => ({
        ok: true,
        value: await account.call(action, data),
      }),
    }),
  };
  const manager = new PublicSessions(vault, {
    secret,
    accounts,
    requireAccounts: true,
  });
  let revoked = 0;
  manager.push = {
    revoke: async () => {
      revoked++;
    },
  };
  const s = await manager.create();
  s.personalAccount = "a".repeat(64);
  s.authenticated = true;
  s.remember = true;
  await manager.persist(s);
  await manager.get(s.id);
  assert.equal(s.managedSession, true);
  assert.equal(stored.sessions.length, 1);
  const id = manager.managedId(s);
  await account.call("remove", { id });
  manager.sessions.clear();
  manager.backgroundRead = true;
  assert.equal(await manager.get(s.id), null);
  assert.equal(revoked, 1);
  assert.equal((await account.read()).sessions.length, 0);
  assert.equal(await manager.get(s.id), null);
  const fresh = await manager.create();
  fresh.personalAccount = "a".repeat(64);
  fresh.authenticated = true;
  fresh.remember = true;
  await manager.registerManaged(fresh);
  await manager.persist(fresh);
  manager.sessions.clear();
  manager.accounts = {
    getByName: () => ({
      account: async () => {
        throw new Error("unavailable");
      },
    }),
  };
  await assert.rejects(manager.get(fresh.id));
  assert.equal(
    (await vault.get("session:" + fresh.id)).authenticated,
    true,
    "temporary outage does not silently log the user out or authorize requests",
  );
});
const cookieRequest = (cookie) =>
  new Request(origin, { headers: { Cookie: cookie } });

test("external legacy-cookie navigation bridges without overwriting identity; same-origin root renews the same namespace", async () => {
  const env = environment();
  const bridge = await publicFetch(
    new Request(origin, { headers: { "Sec-Fetch-Site": "cross-site" } }),
    env,
  );
  assert.equal(bridge.status, 200);
  assert.match(await bridge.text(), /session-bridge\.js/);
  assert.equal(bridge.headers.get("Set-Cookie"), null);
  assert.equal(bridge.headers.get("Cache-Control"), "no-store");
  assert.equal(env.routed.length, 0);
  const route = createBrowserRoute(secret);
  const response = await publicFetch(cookieRequest(route.cookie), env);
  const renewed = response.headers
    .getSetCookie()
    .find((c) => c.startsWith("__Host-vtodayBrowser="));
  assert.equal(browserRoute(cookieRequest(renewed), secret), route.id);
  assert.ok(
    response.headers
      .getSetCookie()
      .some((c) => c.startsWith("__Host-vtodayDevice=")),
  );
});

test("public browser routing rejects tampering and derives different storage keys", () => {
  const a = createBrowserRoute(secret),
    b = createBrowserRoute(secret);
  assert.equal(browserRoute(cookieRequest(a.cookie), secret), a.id);
  assert.notEqual(a.id, b.id);
  assert.equal(
    browserRoute(cookieRequest(a.cookie.replace(a.id, b.id)), secret),
    null,
  );
  assert.equal(
    browserRoute(cookieRequest(a.cookie), randomBytes(32).toString("base64")),
    null,
  );
  assert.notEqual(tenantKey(secret, a.id), tenantKey(secret, b.id));
  const vaultA = new CloudVault({}, tenantKey(secret, a.id));
  const vaultB = new CloudVault({}, tenantKey(secret, b.id));
  const encrypted = vaultA.encrypt(
    Buffer.from("synthetic-private-record"),
    "test",
  );
  assert.throws(
    () => vaultB.decrypt(encrypted, "test"),
    /cloud-record-invalid/,
  );
});

function environment() {
  const routed = [],
    guards = [];
  const allow = { limit: async () => ({ success: true }) };
  return {
    PUBLIC_ORIGIN: origin,
    VTODAY_CLOUD_KEY: secret,
    APP_MODE: "public",
    PUBLIC_REQUESTS: allow,
    AUTH_NETWORK: allow,
    AUTH_ATTEMPTS: allow,
    NEW_BROWSERS: allow,
    ASSETS: { fetch: async () => new Response("synthetic-shell") },
    USER_APPS: {
      getByName: (id) => ({
        fetch: async () => {
          routed.push(id);
          return Response.json({ safe: true });
        },
      }),
    },
    LOGIN_GUARD: {
      getByName: (id) => ({
        reserve: async () => {
          guards.push(id);
          return { allowed: true };
        },
      }),
    },
    routed,
    guards,
  };
}
test("public static assets allocate no sessions; API tokens alone cannot select a namespace", async () => {
  const env = environment();
  assert.equal(
    (await publicFetch(new Request(origin + "/style.css"), env)).status,
    200,
  );
  assert.equal(env.routed.length, 0);
  assert.equal(
    (
      await publicFetch(
        new Request(origin + "/api/session", {
          headers: { "X-vToday-Session": "a".repeat(64) },
        }),
        env,
      )
    ).status,
    401,
  );
  assert.equal(env.routed.length, 0);
  const a = createBrowserRoute(secret),
    b = createBrowserRoute(secret);
  await publicFetch(
    new Request(origin + "/api/session", {
      headers: { Cookie: a.cookie, "X-vToday-Session": b.id },
    }),
    env,
  );
  assert.equal(env.routed[0], opaque(secret, "browser-namespace", a.id));
  assert.notEqual(env.routed[0], opaque(secret, "browser-namespace", b.id));
});
test("public login rejects cross-origin and oversized requests; guard identifiers never contain credentials", async () => {
  const env = environment(),
    a = createBrowserRoute(secret);
  const request = (headers = {}, data = {}) =>
    new Request(origin + "/api/auth/login", {
      method: "POST",
      headers: {
        Cookie: a.cookie,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(data),
    });
  assert.equal(
    (await publicFetch(request({ Origin: "https://evil.example" }), env))
      .status,
    403,
  );
  assert.equal(env.routed.length, 0);
  assert.equal(
    (
      await publicFetch(
        request(
          { Origin: origin },
          { Email: "synthetic@example.invalid", Password: "synthetic-only" },
        ),
        env,
      )
    ).status,
    200,
  );
  assert.equal(
    env.guards.length,
    0,
    "credential throttling follows CSRF validation in the actor",
  );
  assert.equal(
    (
      await publicFetch(
        request(
          { Origin: origin, "Content-Length": "33020" },
          { Password: "x".repeat(33000) },
        ),
        env,
      )
    ).status,
    413,
  );
  env.AUTH_ATTEMPTS = { limit: async () => ({ success: false }) };
  assert.equal(
    (await publicFetch(request({ Origin: origin }), env)).status,
    429,
  );
  env.NEW_BROWSERS = undefined;
  assert.equal((await publicFetch(new Request(origin), env)).status, 503);
});

test("public expiry clears prior cookies, identity metadata and source handles; login guards use opaque identifiers", async () => {
  const records = new Map(),
    guards = [];
  const vault = {
    get: async (id) => structuredClone(records.get(id) || null),
    set: async (id, value) => records.set(id, structuredClone(value)),
    delete: async (id) => records.delete(id),
  };
  const manager = new PublicSessions(vault, {
    secret,
    loginGuard: {
      getByName: (id) => ({
        reserve: async () => {
          guards.push(id);
          return { allowed: true };
        },
      }),
    },
  });
  const s = await manager.create();
  s.authenticated = true;
  s.client.ownPupil = "101";
  s.client.ownSender = "101";
  await s.client.jar.setCookie(
    "identity=synthetic; Path=/; Secure",
    "https://school-today.com",
  );
  s.menu = [{ path: "/PupilDaybook" }];
  s.receipts = [{ path: "/Profile", status: 200 }];
  s.resources.add("/Profile");
  await manager.expire(s);
  assert.equal(
    await s.client.jar.getCookieString("https://school-today.com"),
    "",
  );
  assert.equal(s.client.ownPupil, null);
  assert.equal(s.resources.records.size, 0);
  assert.deepEqual(s.menu, []);
  assert.deepEqual(s.receipts, []);
  await manager.beforeLogin(s, {
    Email: "synthetic@example.invalid",
    Password: "synthetic-credential",
  });
  assert.match(guards[0], /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify([...records]).includes("synthetic-credential"));
});
