// All accounts, subscriptions, keys and source responses here are synthetic.
import test from "node:test";
import assert from "node:assert/strict";
import {
  createECDH,
  randomBytes,
  hkdfSync,
  createDecipheriv,
} from "node:crypto";
import {
  PushManager,
  validateSubscription,
  nextInterval,
} from "../cloud/push.mjs";
import {
  DEFAULT_CATEGORIES,
  gradeSnapshot,
  compareGrades,
  homeworkSnapshot,
  compareHomework,
  timetableSnapshot,
  compareTimetable,
} from "../cloud/push-changes.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { CloudSessions } from "../cloud/sessions.mjs";
import { Resources } from "../src/document.mjs";
import { parsePerformance } from "../src/student-view.mjs";
import { performanceFixture, daybookFixture } from "./student-fixtures.mjs";

const keypair = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return ecdh;
};
function subscription(ecdh = keypair()) {
  return {
    endpoint: "https://web.push.apple.com/synthetic-endpoint",
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
}
function setup() {
  let now = Date.parse("2026-10-16T10:00:00Z"),
    revision = 0,
    feedId = 1,
    sourceCalls = 0,
    sourceWrites = 0,
    expired = false,
    quotaAllowed = true,
    provider = 201;
  const values = new Map(),
    sent = [];
  const vault = {
    get: async (k) => structuredClone(values.get(k) ?? null),
    set: async (k, v) => values.set(k, structuredClone(v)),
    delete: async (k) => values.delete(k),
  };
  let alarm = 0;
  const storage = {
    getAlarm: async () => alarm,
    setAlarm: async (x) => {
      alarm = x;
    },
  };
  const vapid = keypair(),
    receiver = keypair(),
    sub = subscription(receiver);
  const env = {
    PUBLIC_ORIGIN: "https://vtoday.example",
    VTODAY_CLOUD_KEY: randomBytes(32).toString("base64"),
    VAPID_PUBLIC_KEY: vapid.getPublicKey().toString("base64url"),
    VAPID_PRIVATE_KEY: vapid.getPrivateKey().toString("base64url"),
    PUSH_QUOTA: {
      getByName: () => ({
        join: async () => {},
        owns: async () => true,
        release: async () => {},
        reserve: async () => ({
          allowed: quotaAllowed,
          active: 1,
          retryAt: now + 86400000,
        }),
      }),
    },
  };
  const upstream = async (url, options) => {
    sourceCalls++;
    if (options.method !== "GET") sourceWrites++;
    assert.equal(options.method, "GET");
    if (expired) return new Response(null, { status: 401 });
    if (url.pathname === "/api/Notifications/History")
      return Response.json({
        items: [
          {
            id: feedId,
            pushType: 0,
            header: "Private example",
            text: "Never send this text",
            navigationJson: "{}",
            isNew: true,
          },
        ],
        hasMore: false,
      });
    if (url.pathname === "/Diary/PupilDiary")
      return new Response(
        performanceFixture().replace(
          "Самостійна робота — 11",
          revision ? "Самостійна робота — 10" : "Самостійна робота — 11",
        ),
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/PupilDaybook")
      return new Response(
        daybookFixture().replace(
          "Опрацюй тему та виконай вправи 21–24.",
          revision
            ? "Нове завдання 99"
            : "Опрацюй тему та виконай вправи 21–24.",
        ),
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/api/TimetableApi/GetTimetableByPupil")
      return Response.json({
        events: [
          {
            eventID: 1,
            subject: "Synthetic",
            start: revision ? "2026-10-16T12:00" : "2026-10-16T11:00",
            end: "2026-10-16T13:00",
          },
        ],
        requirePayment: false,
      });
    throw new Error("unexpected-synthetic-route");
  };
  const s = {
    id: "a".repeat(64),
    cacheGeneration: "one",
    expires: now + 30 * 86400000,
    authenticated: true,
    menu: [{ path: "/PupilDaybook" }],
    client: new SchoolClient(),
  };
  s.client.ownPupil = "123";
  s.resources = new Resources(s.client);
  const sessions = {
    fetchImpl: upstream,
    get: async (id) => (id === s.id ? s : null),
    persist: async () => {},
    expire: async () => {
      s.authenticated = false;
    },
  };
  const make = () =>
    new PushManager({
      vault,
      sessions,
      storage,
      env,
      actor: "synthetic-actor",
      now: () => now,
      fetchImpl: async (endpoint, payload) => {
        sent.push({ endpoint, payload });
        return new Response(null, { status: provider });
      },
    });
  let manager = make();
  const advance = async (ms = 600000) => {
    const state = await vault.get("push-state");
    now = Math.max(now + ms, state.nextCheck);
    return manager.check();
  };
  return {
    vault,
    sessions,
    s,
    env,
    sub,
    receiver,
    sent,
    get manager() {
      return manager;
    },
    restart: () => {
      manager = make();
    },
    advance,
    change: () => {
      revision++;
      feedId++;
    },
    expire: () => {
      expired = true;
    },
    denyQuota: () => {
      quotaAllowed = false;
    },
    provider: (status) => {
      provider = status;
    },
    stats: () => ({ sourceCalls, sourceWrites, now }),
  };
}
function decryptDelivery(delivery, receiver, sub) {
  const bytes = Buffer.from(delivery.payload.body),
    salt = bytes.subarray(0, 16),
    serverKey = bytes.subarray(21, 21 + bytes[20]);
  const shared = receiver.computeSecret(serverKey);
  const info = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    receiver.getPublicKey(),
    serverKey,
  ]);
  const ikm = Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      Buffer.from(sub.keys.auth, "base64url"),
      info,
      32,
    ),
  );
  const cek = Buffer.from(
    hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: aes128gcm\0"),
      16,
    ),
  );
  const iv = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const encrypted = bytes.subarray(21 + bytes[20]);
  const cipher = createDecipheriv("aes-128-gcm", cek, iv);
  cipher.setAuthTag(encrypted.subarray(-16));
  const plain = Buffer.concat([
    cipher.update(encrypted.subarray(0, -16)),
    cipher.final(),
  ]);
  let end = plain.length - 1;
  while (plain[end] === 0) end--;
  assert.equal(plain[end], 2);
  return JSON.parse(plain.subarray(0, end).toString());
}
test("background checks do not extend a non-remembered session's inactivity deadline", async () => {
  const t = setup(),
    sessions = new CloudSessions(t.vault);
  const s = await sessions.create();
  s.authenticated = true;
  s.expires = Date.now() + 8 * 3600000;
  const deadline = s.expires;
  sessions.backgroundRead = true;
  await sessions.persist(s);
  assert.equal(s.expires, deadline);
  sessions.backgroundRead = false;
  await sessions.persist(s);
  assert.ok(s.expires > deadline);
});
test("push baseline sends no old data; changes use encrypted RFC8291 delivery and durable dedup/deep links", async () => {
  const t = setup();
  await t.manager.api(t.s, "subscribe", {
    subscription: t.sub,
    categories: DEFAULT_CATEGORIES,
  });
  await t.advance();
  assert.equal(t.sent.length, 0);
  t.restart();
  await t.advance();
  assert.equal(t.sent.length, 0);
  t.change();
  await t.advance();
  assert.equal(t.sent.length, 4);
  const payloads = t.sent.map((d) => decryptDelivery(d, t.receiver, t.sub));
  assert.deepEqual(
    new Set(payloads.map((p) => p.category)),
    new Set(Object.keys(DEFAULT_CATEGORIES)),
  );
  for (const [i, p] of payloads.entries()) {
    const delivery = t.sent[i];
    assert.equal(delivery.payload.headers.get("content-encoding"), "aes128gcm");
    assert.ok(
      delivery.payload.headers.get("authorization").startsWith("vapid "),
    );
    assert.equal(delivery.payload.headers.get("cookie"), null);
    assert.equal(delivery.payload.redirect, "manual");
    assert.equal(delivery.payload.body.byteLength, 4096);
    assert.ok(!JSON.stringify(p).includes("Private example"));
    assert.ok(!JSON.stringify(p).includes("Never send"));
    assert.ok(
      (await t.manager.api(t.s, "open", { id: p.id })).section ||
        p.category === "messages",
    );
  }
  const grade = payloads.find((p) => p.category === "grades");
  assert.equal(grade.body, "Алгебра — 10");
  assert.equal(grade.title, "Нова оцінка");
  assert.equal(
    payloads.find((p) => p.category === "homework").title,
    "Нове домашнє завдання",
  );
  assert.equal(
    payloads.find((p) => p.category === "messages").title,
    "Нове повідомлення",
  );
  assert.ok(payloads.every((p) => !p.title.includes("SchoolToday+")));
  assert.equal(payloads.find((p) => p.category === "homework").body, "Алгебра");
  assert.equal(
    (await t.manager.api(t.s, "open", { id: grade.id })).gradeLink.value,
    "10",
  );
  await assert.rejects(
    () =>
      t.manager.api({ ...t.s, id: "b".repeat(64) }, "open", { id: grade.id }),
    (e) => e.code === "push-not-enabled",
  );
  t.restart();
  await t.advance();
  assert.equal(t.sent.length, 4);
  assert.equal(t.stats().sourceWrites, 0);
});
test("foreground navigation defers a Push cycle without committing partial baselines or losing changes", async () => {
  const t = setup();
  await t.manager.api(t.s, "subscribe", {
    subscription: t.sub,
    categories: DEFAULT_CATEGORIES,
  });
  await t.advance();
  t.change();
  const before = await t.vault.get("push-state");
  before.nextCheck = t.stats().now;
  await t.vault.set("push-state", before);
  const calls = t.stats().sourceCalls;
  await t.manager.check({ shouldYield: () => t.stats().sourceCalls > calls });
  const deferred = await t.vault.get("push-state");
  assert.deepEqual(deferred.snapshots, before.snapshots);
  assert.equal(t.sent.length, 0);
  assert.equal(t.stats().sourceCalls, calls + 1);
  await t.advance();
  assert.equal(t.sent.length, 4);
  await t.advance();
  assert.equal(t.sent.length, 4, "no duplicate notifications after resuming");
});
test("push retries keep an event ID across restart and stop after endpoint revocation", async () => {
  const t = setup();
  await t.manager.api(t.s, "subscribe", {
    subscription: t.sub,
    categories: DEFAULT_CATEGORIES,
  });
  await t.advance();
  t.provider(503);
  t.change();
  await t.advance();
  assert.equal(t.sent.length, 4);
  const ids = t.sent.map((d) => decryptDelivery(d, t.receiver, t.sub).id);
  t.restart();
  t.provider(201);
  await t.advance();
  assert.equal(t.sent.length, 8);
  assert.deepEqual(
    t.sent.slice(4).map((d) => decryptDelivery(d, t.receiver, t.sub).id),
    ids,
  );
  await t.advance();
  assert.equal(t.sent.length, 8);
  t.provider(410);
  t.change();
  await t.advance();
  assert.equal(await t.vault.get("push-state"), null);
  const calls = t.stats().sourceCalls;
  await t.manager.check();
  assert.equal(t.stats().sourceCalls, calls);
});
test("push logout, account switch, expiry, preferences and global capacity never fetch/send for the wrong account", async () => {
  const t = setup();
  await t.manager.api(t.s, "subscribe", {
    subscription: t.sub,
    categories: DEFAULT_CATEGORIES,
  });
  await t.advance();
  t.denyQuota();
  const calls = t.stats().sourceCalls;
  await t.advance();
  assert.equal(t.stats().sourceCalls, calls);
  assert.equal((await t.manager.status(t.s)).status, "capacity-paused");
  await t.manager.api(t.s, "disable");
  assert.equal(await t.vault.get("push-state"), null);
  const a = setup();
  await a.manager.api(a.s, "subscribe", {
    subscription: a.sub,
    categories: { ...DEFAULT_CATEGORIES, messages: false },
  });
  await a.advance();
  a.change();
  await a.advance();
  assert.equal(a.sent.length, 3);
  await a.manager.api(a.s, "preferences", {
    categories: { ...DEFAULT_CATEGORIES },
  });
  await a.advance();
  assert.equal(a.sent.length, 3);
  a.expire();
  await a.advance();
  assert.equal(a.s.authenticated, false);
  assert.equal(await a.vault.get("push-state"), null);
  const b = setup();
  await b.manager.api(b.s, "subscribe", {
    subscription: b.sub,
    categories: DEFAULT_CATEGORIES,
  });
  b.s.cacheGeneration = "switched";
  await b.advance();
  assert.equal(b.stats().sourceCalls, 0);
  assert.equal(await b.vault.get("push-state"), null);
});
test("multiple devices of one pupil have independent preferences, baselines, delivery and logout", async () => {
  const a = setup(),
    b = setup();
  for (const t of [a, b]) {
    await t.manager.api(t.s, "subscribe", {
      subscription: t.sub,
      categories: DEFAULT_CATEGORIES,
    });
    await t.advance();
    t.change();
    await t.advance();
  }
  assert.equal(a.sent.length, 4);
  assert.equal(b.sent.length, 4);
  assert.notEqual(
    (await a.manager.status(a.s)).binding,
    (await b.manager.status(b.s)).binding,
  );
  await a.manager.revoke(a.s);
  b.change();
  await b.advance();
  assert.equal(b.sent.length, 5);
});
test("subscription validation blocks SSRF/redirect targets and malformed keys; polling slows as capacity grows", () => {
  const s = subscription();
  assert.equal(validateSubscription(s).endpoint, s.endpoint);
  for (const endpoint of [
    "https://127.0.0.1/x",
    "https://school-today.com/x",
    "https://web.push.apple.com.evil.invalid/x",
    "http://web.push.apple.com/x",
    "https://u:p@web.push.apple.com/x",
    "https://web.push.apple.com:8443/x",
  ])
    assert.throws(() => validateSubscription({ ...s, endpoint }));
  assert.throws(() =>
    validateSubscription({
      ...s,
      keys: { auth: "bad", p256dh: s.keys.p256dh },
    }),
  );
  assert.ok(
    nextInterval(100, Date.parse("2026-10-16T10:00Z")) >
      nextInterval(1, Date.parse("2026-10-16T10:00Z")),
  );
});
test("grade multiset handles equal values, reorder, disappearing data and term changes without old-data storms", () => {
  const client = new SchoolClient(),
    resources = new Resources(client);
  const model = parsePerformance(performanceFixture(), {
    url: "https://school-today.com/Diary/PupilDiary",
    resources,
    ownPupil: "123",
  });
  const first = gradeSnapshot(model);
  const baseline = compareGrades(null, first).snapshot;
  assert.equal(
    compareGrades(
      baseline,
      gradeSnapshot({ ...model, subjects: [...model.subjects].reverse() }),
    ).count,
    0,
  );
  const repeated = structuredClone(model);
  repeated.subjects[0].entries.push({ ...repeated.subjects[0].entries[0] });
  assert.equal(compareGrades(baseline, gradeSnapshot(repeated)).count, 1);
  const shortened = compareGrades(
    baseline,
    gradeSnapshot({ ...model, subjects: [] }),
  ).snapshot;
  assert.equal(compareGrades(shortened, first).count, 0);
  assert.equal(
    compareGrades(baseline, { ...first, scope: "new-semester" }).count,
    0,
  );
  const empty = {
    kind: "daybook",
    days: [
      {
        date: "2026-10-16",
        lessons: [
          { number: "1", subject: "Synthetic", homework: { tree: [] } },
        ],
      },
    ],
  };
  const hw = compareHomework(null, homeworkSnapshot(empty)).snapshot;
  empty.days[0].lessons[0].homework.tree = [
    { type: "text", value: "New synthetic task" },
  ];
  assert.equal(compareHomework(hw, homeworkSnapshot(empty)).count, 1);
  const timetable = timetableSnapshot(
    { events: [{ eventID: 1, start: "11:00", subject: "Math" }] },
    "2026-10-16",
  );
  assert.equal(
    compareTimetable(compareTimetable(null, timetable).snapshot, {
      ...timetable,
      scope: "2026-10-17",
    }).count,
    0,
  );
});

test("pausing every category keeps the binding, drains tests only and resumes with a fresh baseline", async () => {
  const t = setup();
  const none = Object.fromEntries(
    Object.keys(DEFAULT_CATEGORIES).map((key) => [key, false]),
  );
  const first = await t.manager.api(t.s, "subscribe", {
    subscription: t.sub,
    categories: none,
  });
  assert.equal(first.enabled, true);
  assert.equal(await t.advance(), null);
  assert.equal(t.stats().sourceCalls, 0);
  await t.manager.api(t.s, "preferences", { categories: DEFAULT_CATEGORIES });
  await t.advance();
  const calls = t.stats().sourceCalls;
  assert.ok(calls > 0);
  const paused = await t.manager.api(t.s, "preferences", { categories: none });
  assert.equal(paused.enabled, true);
  assert.equal(paused.binding, first.binding);
  assert.deepEqual(paused.categories, none);
  assert.equal(paused.nextCheck, null);
  t.change();
  t.restart();
  assert.equal(await t.advance(), null);
  assert.equal(t.stats().sourceCalls, calls);
  await t.manager.api(t.s, "test");
  const queued = await t.vault.get("push-state");
  assert.equal(queued.outbox.length, 1);
  assert.ok(Number.isFinite(t.manager.nextWake(queued)));
  assert.equal(await t.advance(16000), null);
  assert.equal(t.sent.length, 1);
  assert.equal(decryptDelivery(t.sent[0], t.receiver, t.sub).category, "test");
  assert.equal(t.stats().sourceCalls, calls);
  const resumed = await t.manager.api(t.s, "preferences", {
    categories: DEFAULT_CATEGORIES,
  });
  assert.ok(resumed.nextCheck > t.stats().now);
  await t.advance();
  assert.equal(t.sent.length, 1);
  assert.ok(t.stats().sourceCalls > calls);
});
