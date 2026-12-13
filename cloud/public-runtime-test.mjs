// Independent synthetic accounts. Never contacts the real School Today.
import assert from "node:assert/strict";
import { randomBytes, createECDH, randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename, dirname, resolve } from "node:path";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import {
  daybookFixture,
  performanceFixture,
  profileFixture,
} from "../test/student-fixtures.mjs";
import { opaque } from "./routing.mjs";

const origin = "https://vtoday.example";
const directory = await mkdtemp(join(tmpdir(), "vtoday-public-test-"));
const secret = randomBytes(32).toString("base64");
const vapid = createECDH("prime256v1");
vapid.generateKeys();
const pushDeliveries = [];
let sourceCalls = 0,
  sourceWrites = 0,
  nonce = 0;
const accounts = {
  "alpha@example.invalid": "101",
  "beta@example.invalid": "202",
};
const marker = (id) => (id === "101" ? "alpha-only" : "beta-only");
const profile = (id) =>
  `<nav><a href="/PupilDaybook">Щоденник</a><a href="/Messages">Повідомлення</a></nav>` +
  profileFixture.replace("Тестовий учень", marker(id));
const answer = `<form action="/PupilLesson/HomeworkAnswer" method="post"><input name="__RequestVerificationToken" value="synthetic-action" type="hidden"><textarea name="HomeworkAnswer"></textarea><button type="submit">Надіслати</button></form>`;
async function upstream(request) {
  if (new URL(request.url).hostname === "web.push.apple.com") {
    assert.equal(request.headers.get("cookie"), null);
    assert.equal(request.headers.get("content-encoding"), "aes128gcm");
    assert.ok(request.headers.get("authorization").startsWith("vapid "));
    pushDeliveries.push(new Uint8Array(await request.arrayBuffer()));
    return new Response(null, { status: 201 });
  }
  sourceCalls++;
  const url = new URL(request.url);
  if (process.env.VTODAY_TEST_VERBOSE)
    console.info("synthetic source", request.method, url.pathname);
  if (url.origin === "https://schoolappweb.blob.core.windows.net") {
    assert.equal(request.headers.get("cookie"), null);
    if (url.pathname.endsWith("-large.bin"))
      return new Response(new Uint8Array(40_000_000).fill(7), {
        headers: { "Content-Type": "application/octet-stream" },
      });
    return new Response(
      url.pathname.includes("101") ? "alpha-only-file" : "beta-only-file",
    );
  }
  assert.equal(url.origin, "https://school-today.com");
  const html = (value) =>
    new Response(value, { headers: { "Content-Type": "text/html" } });
  if (url.pathname === "/Account/Login") {
    if (request.method === "GET") {
      const token = "fixture-" + ++nonce;
      return new Response(
        `<form method="post" action="/Account/Login"><input name="__RequestVerificationToken" type="hidden" value="${token}"><input name="Email" type="email"><input name="Password" type="password"><input name="RememberMe" type="checkbox" value="true"></form>`,
        {
          headers: {
            "Content-Type": "text/html",
            "Set-Cookie": "antiforgery=" + token + "; Path=/; HttpOnly; Secure",
          },
        },
      );
    }
    const data = new URLSearchParams(await request.text());
    const token = request.headers
      .get("cookie")
      ?.match(/antiforgery=([^;]+)/)?.[1];
    assert.equal(data.get("__RequestVerificationToken"), token);
    assert.equal(data.get("Password"), "synthetic-password");
    const id = accounts[data.get("Email")];
    assert.ok(id);
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/Diary/PupilDiary",
        "Set-Cookie": `identity=${id}; Path=/; HttpOnly; Secure`,
      },
    });
  }
  if (request.method !== "GET") {
    sourceWrites++;
    throw new Error("real-writes-prohibited");
  }
  const id = request.headers.get("cookie")?.match(/identity=(\d+)/)?.[1];
  assert.ok(["101", "202"].includes(id));
  if (url.pathname === "/Profile") return html(profile(id));
  if (url.pathname === "/api/Notifications/History")
    return Response.json({
      items: [{ id: 1, pushType: 0, navigationJson: "{}" }],
      hasMore: false,
    });
  if (url.pathname === "/api/TimetableApi/GetTimetableByPupil")
    return Response.json({ events: [], requirePayment: false });
  if (url.pathname === "/images/synthetic-avatar.png")
    return new Response(
      await readFile(new URL("../web/icon-192.png", import.meta.url)),
      { headers: { "Content-Type": "image/png" } },
    );
  if (url.pathname === "/Diary/PupilDiary")
    return html(
      `<select name="PupilID"><option value="${id}" selected>Fixture</option></select>` +
        performanceFixture()
          .replaceAll("Нова навчальна тема", marker(id))
          .replaceAll('value="123"', `value="${id}"`),
    );
  if (url.pathname === "/PupilDaybook")
    return html(
      daybookFixture(url.searchParams.get("WeekDay") || undefined)
        .replaceAll('value="123"', `value="${id}"`)
        .replaceAll("synthetic.txt", `${id}.txt`)
        .replaceAll(
          "Файл завдання</a>",
          `Файл завдання</a><a href="https://schoolappweb.blob.core.windows.net/test/${id}-large.bin" download>Великий файл</a>`,
        ),
    );
  if (url.pathname === "/PupilLesson/HomeworkAnswer") return html(answer);
  if (url.pathname === "/Messages")
    return html(`<main>${marker(id)}-messages</main>`);
  throw new Error("unexpected-synthetic-route");
}
const rate = (namespace_id, limit) => ({
  namespace_id,
  simple: { limit, period: 60 },
});
const config = {
  modules: true,
  scriptPath: "dist/cloud/worker.js",
  compatibilityDate: "2026-10-15",
  compatibilityFlags: ["nodejs_compat"],
  bindings: {
    PUBLIC_ORIGIN: origin,
    APP_MODE: "public",
    VTODAY_CLOUD_KEY: secret,
    VAPID_PUBLIC_KEY: vapid.getPublicKey().toString("base64url"),
    VAPID_PRIVATE_KEY: vapid.getPrivateKey().toString("base64url"),
  },
  durableObjects: {
    PERSONAL_APP: { className: "PersonalApp", useSQLite: true },
    USER_APPS: { className: "PublicSessionApp", useSQLite: true },
    LOGIN_GUARD: { className: "LoginGuard", useSQLite: true },
    PUSH_QUOTA: { className: "PushQuota", useSQLite: true },
    NOTEBOOKS: { className: "PersonalNotebook", useSQLite: true },
  },
  ratelimits: {
    PUBLIC_REQUESTS: rate("1001", 180),
    AUTH_ATTEMPTS: rate("1002", 8),
    AUTH_NETWORK: rate("1003", 120),
    NEW_BROWSERS: rate("1004", 120),
  },
  resourcePersistencePath: directory,
  serviceBindings: {
    ASSETS: async (request) => {
      const file = basename(new URL(request.url).pathname);
      try {
        return new Response(
          await readFile(new URL("../web/" + file, import.meta.url)),
        );
      } catch {
        return new Response(null, { status: 404 });
      }
    },
  },
  outboundService: upstream,
  log: new Log(
    process.env.VTODAY_TEST_VERBOSE ? LogLevel.DEBUG : LogLevel.ERROR,
  ),
};
let mf;
async function restart() {
  await mf?.dispose();
  mf = new Miniflare(convertV4MiniflareOptions(config));
}
class Browser {
  constructor(ip) {
    this.cookies = new Map();
    this.ip = ip;
  }
  async request(path, { method = "GET", data, headers = {} } = {}) {
    const response = await mf.dispatchFetch(origin + path, {
      method,
      headers: {
        Cookie: [...this.cookies].map(([k, v]) => k + "=" + v).join("; "),
        "CF-Connecting-IP": this.ip,
        ...(this.token
          ? { "X-vToday-Session": this.token, "X-CSRF-Token": this.csrf }
          : {}),
        ...(method === "POST"
          ? { Origin: origin, "Content-Type": "application/json" }
          : {}),
        ...headers,
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(";")[0].split("=");
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return response;
  }
  async root() {
    const response = await this.request("/");
    assert.equal(response.status, 200);
    const source = await response.text();
    const boot = JSON.parse(
      source.match(
        /<script id="bootstrap" type="application\/json">([\s\S]*?)<\/script>/,
      )[1],
    );
    this.token = boot.clientToken;
    this.csrf = boot.csrf;
  }
  async json(path, options) {
    const response = await this.request(path, options);
    const data = await response.json();
    if (data.clientToken) {
      this.token = data.clientToken;
      this.csrf = data.csrf;
    }
    return { status: response.status, data };
  }
  login(email) {
    return this.json("/api/auth/login", {
      method: "POST",
      data: { Email: email, Password: "synthetic-password", RememberMe: true },
    });
  }
}
const walk = (n) => [n, ...(n.children || []).flatMap(walk)];
try {
  await restart();
  const a = new Browser("192.0.2.1"),
    b = new Browser("192.0.2.2");
  const noCookie = await mf.dispatchFetch(origin + "/api/session", {
    headers: { "Cf-Access-Jwt-Assertion": "forged" },
  });
  assert.equal(noCookie.status, 401);
  await Promise.all([a.root(), b.root()]);
  const guestA = a.token,
    guestB = b.token;
  assert.notEqual(guestA, guestB);
  assert.notEqual(
    a.cookies.get("__Host-vtodayBrowser"),
    b.cookies.get("__Host-vtodayBrowser"),
  );
  const guests = await Promise.all([
    a.json("/api/session"),
    b.json("/api/session"),
  ]);
  assert.ok(
    guests.every((r) => r.data.form.fields.some((f) => f.type === "password")),
  );
  assert.equal(
    sourceCalls,
    0,
    "visiting public login must not contact School Today",
  );
  const login = await Promise.all([
    a.login("alpha@example.invalid"),
    b.login("beta@example.invalid"),
  ]);
  assert.ok(login.every((r) => r.status === 200 && r.data.authenticated));
  assert.notEqual(a.token, guestA);
  assert.notEqual(b.token, guestB);
  const c = new Browser("192.0.2.3");
  await c.root();
  await c.login("alpha@example.invalid");
  const tabletHeaders = {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.2 Safari/605.1.15",
    "X-vToday-Display": "pwa-ipad",
  };
  const tablet = (
    await c.json("/api/settings", { headers: tabletHeaders })
  ).data.sessions.find((s) => s.current);
  assert.equal(tablet.device, "iPad");
  assert.equal(tablet.launchMode, "pwa");
  assert.equal(tablet.engine, "WebKit");
  const settingsA = (await a.json("/api/settings")).data;
  assert.equal(
    settingsA.sessions.find((s) => !s.current).browserVersion,
    "26.2",
  );
  assert.equal(settingsA.sessions.length, 2);
  assert.equal(settingsA.sessions.filter((s) => s.current).length, 1);
  assert.equal((await b.json("/api/settings")).data.sessions.length, 1);
  assert.ok(
    !JSON.stringify(settingsA).includes(a.token),
    "management IDs cannot be used as authentication tokens",
  );
  assert.equal(settingsA.showWeekends, false);
  await a.json("/api/settings", {
    method: "POST",
    data: { action: "preferences", showWeekends: true },
  });
  assert.equal((await c.json("/api/settings")).data.showWeekends, true);
  assert.equal((await b.json("/api/settings")).data.showWeekends, false);
  const personalId = randomUUID();
  const personalRequest = {
    action: "create",
    id: personalId,
    revision: 0,
    operationId: randomUUID(),
    data: {
      title: "vtoday-only-alpha",
      date: "2026-10-16",
      start: "15:00",
      end: "15:45",
      weekly: true,
      homework: "Only this date",
      notes: "Synthetic private note",
    },
  };
  const beforePersonalWrites = sourceCalls;
  const personalCreated = await a.json("/api/personal", {
    method: "POST",
    data: personalRequest,
  });
  assert.equal(
    personalCreated.status,
    200,
    JSON.stringify(personalCreated.data),
  );
  assert.equal(
    (await c.json("/api/personal")).data.series[0].id,
    personalId,
    "same login on a second browser shares the notebook",
  );
  assert.equal(
    (await b.json("/api/personal")).data.series.length,
    0,
    "a different login cannot read another notebook",
  );
  const [editOne, editTwo] = await Promise.all([
    a.json("/api/personal", {
      method: "POST",
      data: {
        action: "homework",
        id: personalId,
        date: "2026-10-23",
        revision: 1,
        operationId: randomUUID(),
        data: { homework: "Device A" },
      },
    }),
    c.json("/api/personal", {
      method: "POST",
      data: {
        action: "homework",
        id: personalId,
        date: "2026-10-23",
        revision: 1,
        operationId: randomUUID(),
        data: { homework: "Device C" },
      },
    }),
  ]);
  assert.deepEqual(
    [editOne.status, editTwo.status].sort(),
    [200, 409],
    "concurrent writes cannot silently overwrite each other",
  );
  assert.equal(
    (await a.json("/api/personal", { method: "POST", data: personalRequest }))
      .data.revision,
    2,
    "retry after lost response is idempotent",
  );
  assert.equal(
    sourceCalls,
    beforePersonalWrites,
    "personal operations never call School Today",
  );
  const beforeDuplicateLogin = sourceCalls;
  assert.equal((await a.login("beta@example.invalid")).status, 409);
  assert.equal(
    sourceCalls,
    beforeDuplicateLogin,
    "an authenticated browser cannot replace its source identity without logout",
  );
  assert.equal(
    (
      await a.request("/api/session", {
        headers: { "X-vToday-Session": guestA },
      })
    ).status,
    401,
  );
  const [gradesA, gradesB] = await Promise.all([
    a.json("/api/sections/diary"),
    b.json("/api/sections/diary"),
  ]);
  assert.equal(gradesA.status, 200);
  assert.equal(gradesB.status, 200);
  assert.ok(JSON.stringify(gradesA.data).includes("alpha-only"));
  assert.ok(!JSON.stringify(gradesA.data).includes("beta-only"));
  assert.ok(JSON.stringify(gradesB.data).includes("beta-only"));
  const [daysA, daysB] = await Promise.all([
    a.json("/api/sections/daybook"),
    b.json("/api/sections/daybook"),
  ]);
  const lessonA = daysA.data.value.days[0].lessons[0],
    lessonB = daysB.data.value.days[0].lessons[0];
  const fileA = lessonA.homework.tree
      .flatMap(walk)
      .find((n) => n.kind === "file"),
    fileB = lessonB.homework.tree.flatMap(walk).find((n) => n.kind === "file");
  assert.equal(
    await (await a.request("/api/files/" + fileA.id)).text(),
    "alpha-only-file",
  );
  assert.equal(
    await (await b.request("/api/files/" + fileB.id)).text(),
    "beta-only-file",
  );
  const largeFile = lessonA.homework.tree
    .flatMap(walk)
    .find((n) => n.kind === "file" && n.label === "Великий файл");
  assert.ok(largeFile);
  const large = await a.request("/api/files/" + largeFile.id);
  assert.equal(large.status, 200);
  assert.equal(
    (await large.arrayBuffer()).byteLength,
    40_000_000,
    "existing 40 MB download limit works through the public HTTP bridge",
  );
  assert.equal((await b.request("/api/files/" + fileA.id)).status, 404);
  assert.equal(
    (await b.request("/api/resources/" + lessonA.answer.id)).status,
    404,
  );
  assert.equal(
    (
      await b.request("/api/sections/diary", {
        headers: { "X-vToday-Session": a.token },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await b.request("/api/auth/logout", {
        method: "POST",
        data: {},
        headers: { "X-CSRF-Token": a.csrf },
      })
    ).status,
    403,
  );
  const answerPage = await a.json("/api/resources/" + lessonA.answer.id);
  const form = answerPage.data.value.tree
    .flatMap(walk)
    .find((n) => n.type === "form");
  const preview = await a.json("/api/actions/preview", {
    method: "POST",
    data: {
      resourceId: form.id,
      values: { HomeworkAnswer: "private-alpha" },
      button: form.buttons[0],
    },
  });
  assert.equal(preview.status, 200);
  const confirmationId = preview.data.confirmationId;
  assert.equal(
    (
      await b.json("/api/actions/confirm", {
        method: "POST",
        data: { confirmationId, confirm: true },
      })
    ).status,
    409,
  );
  await b.json("/api/actions/cancel", {
    method: "POST",
    data: { confirmationId },
  });
  assert.equal((await a.json("/api/diagnostics")).data.pendingWriteActions, 1);
  await restart();
  assert.equal((await a.json("/api/diagnostics")).data.pendingWriteActions, 1);
  assert.equal(
    (await c.json("/api/personal")).data.series[0].id,
    personalId,
    "notebook survives runtime restart",
  );
  const before = sourceCalls;
  const restored = await Promise.all([
    a.json("/api/sections/diary"),
    b.json("/api/sections/diary"),
  ]);
  assert.ok(restored.every((r) => r.status === 200 && r.data.cached));
  assert.equal(
    sourceCalls,
    before,
    "both persisted caches restore without cross-account reads",
  );
  await a.json("/api/actions/cancel", {
    method: "POST",
    data: { confirmationId },
  });
  // Real production alarm/HTTP/crypto path, with synthetic source and push provider.
  const categories = {
    grades: true,
    homework: true,
    messages: true,
    timetable: true,
  };
  const subscription = {
    endpoint: "https://web.push.apple.com/synthetic-runtime",
    keys: {
      p256dh: vapid.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
  assert.equal((await a.json("/api/push/status")).data.available, true);
  assert.equal(
    (
      await a.json("/api/push/subscribe", {
        method: "POST",
        data: { subscription, categories },
      })
    ).status,
    200,
  );
  assert.equal((await b.json("/api/push/status")).data.enabled, false);
  await new Promise((resolve) => setTimeout(resolve, 12000));
  const pushState = (await a.json("/api/push/status")).data;
  assert.equal(pushState.status, "active");
  assert.ok(pushState.lastCheck);
  assert.equal(
    pushDeliveries.length,
    0,
    "initial alarm must not notify old data",
  );
  const pausedCategories = Object.fromEntries(
    Object.keys(categories).map((key) => [key, false]),
  );
  const pausedPush = await a.json("/api/push/preferences", {
    method: "POST",
    data: { categories: pausedCategories },
  });
  assert.equal(pausedPush.status, 200);
  assert.equal(pausedPush.data.enabled, true);
  assert.equal(pausedPush.data.binding, pushState.binding);
  assert.equal(pausedPush.data.nextCheck, null);
  const pushTest = await a.json("/api/push/test", { method: "POST", data: {} });
  assert.equal(pushTest.status, 200, JSON.stringify(pushTest.data));
  assert.equal(pushTest.data.scheduled, true);
  await new Promise((resolve) => setTimeout(resolve, 18000));
  assert.equal(pushDeliveries.length, 1);
  assert.equal(pushDeliveries[0].byteLength, 4096);
  assert.equal(
    (
      await b.json("/api/push/open", {
        method: "POST",
        data: { id: "a".repeat(32) },
      })
    ).status,
    409,
  );
  await restart();
  const restoredPush = (await a.json("/api/push/status")).data;
  assert.equal(restoredPush.enabled, true);
  assert.deepEqual(restoredPush.categories, pausedCategories);
  const resumedPush = await a.json("/api/push/preferences", {
    method: "POST",
    data: { categories },
  });
  assert.equal(resumedPush.status, 200);
  assert.ok(resumedPush.data.nextCheck);
  assert.equal(resumedPush.data.binding, pushState.binding);
  assert.equal(
    (await a.json("/api/auth/logout", { method: "POST", data: {} })).status,
    200,
  );
  assert.equal((await b.json("/api/sections/diary?refresh=1")).status, 200);
  assert.equal((await a.request("/api/session")).status, 401);
  assert.equal(
    (await c.json("/api/personal")).data.series[0].id,
    personalId,
    "logout in another browser does not delete shared notes",
  );
  await a.root();
  assert.equal(
    (await a.login("beta@example.invalid")).status,
    200,
    "another user can sign in after logout in the same browser",
  );
  assert.ok(
    JSON.stringify((await a.json("/api/sections/diary")).data).includes(
      "beta-only",
    ),
  );
  assert.equal(
    (await a.json("/api/personal")).data.series.length,
    0,
    "switching login must switch notebooks",
  );
  assert.equal(
    (await a.json("/api/push/status")).data.enabled,
    false,
    "new login must not inherit a former subscription",
  );
  assert.equal((await b.json("/api/push/status")).data.enabled, false);
  // Browser A now belongs to beta, while C remains alpha. Registry scope must
  // come from verified authentication, never a posted account/id/target.
  const ownB = (await b.json("/api/settings")).data;
  const foreignC = (await c.json("/api/settings")).data.sessions.find(
    (s) => s.current,
  ).id;
  await b.json("/api/settings", {
    method: "POST",
    data: {
      action: "revoke",
      target: foreignC,
      personalAccount: "f".repeat(64),
      id: foreignC,
    },
  });
  assert.equal((await c.json("/api/session")).data.authenticated, true);
  const targetA = ownB.sessions.find((s) => !s.current).id;
  const beforeRevocation = sourceCalls;
  assert.equal(
    (
      await b.json("/api/settings", {
        method: "POST",
        data: { action: "revoke", target: targetA },
      })
    ).status,
    200,
  );
  await restart();
  for (const path of [
    "/api/sections/diary?refresh=1",
    "/api/personal",
    "/api/push/status",
    "/api/settings",
  ])
    assert.equal(
      (await a.json(path)).status,
      401,
      "revocation persists after eviction and covers all private APIs",
    );
  assert.equal(
    sourceCalls,
    beforeRevocation,
    "revoked sessions cannot contact School Today",
  );
  await a.root();
  await a.login("beta@example.invalid");
  assert.equal((await b.json("/api/settings")).data.sessions.length, 2);
  await b.json("/api/settings", {
    method: "POST",
    data: { action: "revoke", others: true },
  });
  assert.equal((await a.json("/api/session")).status, 401);
  assert.equal((await b.json("/api/session")).data.authenticated, true);
  assert.equal((await c.json("/api/session")).data.authenticated, true);
  // Restore the existing file-isolation checks below with a fresh beta login.
  await a.root();
  await a.login("beta@example.invalid");
  const quotaNs = await mf.getDurableObjectNamespace("PUSH_QUOTA");
  const quota = quotaNs.get(quotaNs.idFromName("push-free-v1"));
  await quota.join("f".repeat(64), "e".repeat(64));
  const reservations = await Promise.all(
    Array.from({ length: 8 }, () => quota.reserve("f".repeat(64))),
  );
  assert.ok(reservations.every((r) => r.allowed && r.active >= 1));
  await quota.join("d".repeat(64), "e".repeat(64));
  assert.equal(
    (await quota.reserve("f".repeat(64))).revoked,
    true,
    "endpoint moves atomically to a new browser context",
  );
  await quota.release("f".repeat(64));
  assert.equal(
    (await quota.reserve("d".repeat(64))).allowed,
    true,
    "old browser cleanup cannot revoke new owner",
  );
  let quotaDenied = 0;
  for (let batch = 0; batch < 19; batch++) {
    const results = await Promise.all(
      Array.from({ length: 100 }, () => quota.reserve("d".repeat(64))),
    );
    quotaDenied += results.filter((r) => !r.allowed).length;
  }
  assert.ok(quotaDenied > 0, "background work stops at the global daily cap");
  assert.equal((await quota.reserve("d".repeat(64))).allowed, false);
  assert.equal((await a.request("/api/files/" + fileA.id)).status, 404);
  const guardNamespace = await mf.getDurableObjectNamespace("LOGIN_GUARD");
  const guard = guardNamespace.get(
    guardNamespace.idFromName(opaque(secret, "test-counter", "synthetic")),
  );
  const attempts = await Promise.all(
    Array.from({ length: 12 }, () => guard.reserve()),
  );
  assert.equal(attempts.filter((x) => x.allowed).length, 8);
  await restart();
  const restoredGuardNs = await mf.getDurableObjectNamespace("LOGIN_GUARD");
  assert.equal(
    (
      await restoredGuardNs
        .get(
          restoredGuardNs.idFromName(
            opaque(secret, "test-counter", "synthetic"),
          ),
        )
        .reserve()
    ).allowed,
    false,
  );
  assert.equal(sourceWrites, 0);
  console.info(
    "Public runtime passed: two concurrent independent accounts; isolated cookies, grades, caches, resources, files and confirmations; rotation, cross-account attacks, restart, logout/account switching and durable login throttling. No real School Today calls or writes.",
  );
} finally {
  await mf?.dispose();
  if (
    dirname(resolve(directory)) === resolve(tmpdir()) &&
    basename(directory).startsWith("vtoday-public-test-")
  )
    await rm(directory, { recursive: true, force: true });
}
