import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Vault } from "../src/vault.mjs";
import { Cache } from "../src/cache.mjs";
import { readUrl, mutationAllowed } from "../src/policy.mjs";
import { Resources, parseDocument } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Sessions } from "../src/sessions.mjs";
import { Features } from "../src/features.mjs";

test("vault stores authenticated ciphertext, detects tampering and serializes deletion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vtoday-test-"));
  const v = new Vault(dir, randomBytes(32));
  await v.init();
  try {
    const write = v.set("synthetic", { privateData: "synthetic-not-real" });
    const deletion = v.delete("synthetic");
    await Promise.all([write, deletion]);
    assert.equal(await v.get("synthetic"), null);
    await v.set("synthetic", { privateData: "synthetic-not-real" });
    const bytes = await readFile(join(dir, v.name("synthetic")));
    assert.equal(bytes.includes(Buffer.from("synthetic-not-real")), false);
    const damaged = Buffer.from(bytes);
    damaged[35] ^= 1;
    assert.throws(() => v.decode(damaged, "synthetic"));
    assert.throws(() => v.decode(bytes, "different-record"));
    assert.equal((await v.get("synthetic")).privateData, "synthetic-not-real");
  } finally {
    await v.delete("synthetic");
    await rmdir(dir);
  }
});
test("cache deduplicates requests, survives a synchronous failure and cannot resurrect cleared data", async () => {
  const c = new Cache();
  let calls = 0;
  await assert.rejects(() =>
    c.load("bad", () => {
      throw new Error("synthetic");
    }),
  );
  await c.load("bad", async () => {
    calls++;
    return 2;
  });
  assert.equal(calls, 1);
  let finish;
  const pending = c.load(
    "one",
    () => new Promise((resolve) => (finish = resolve)),
  );
  await Promise.resolve();
  await Promise.resolve();
  const same = c.load("one", () => {
    throw new Error("duplicate");
  });
  c.clear();
  finish(1);
  assert.equal((await pending).value, 1);
  await same;
  assert.equal(c.entries.has("one"), false);
});
test("only classified read paths are allowed; side effects and foreign origins are rejected", () => {
  assert.equal(readUrl("/Diary/PupilDiary").pathname, "/Diary/PupilDiary");
  for (const url of [
    "/api/Notifications/MarkAllRead",
    "/Report/ExportCalendarToExcel",
    "/api/UnknownApi/GetSomething",
    "https://untrusted.invalid/Diary/PupilDiary",
    "/api/PaymentApi/GetPaymentModel",
  ])
    assert.throws(() => readUrl(url));
  assert.equal(mutationAllowed("/api/MessageApi/SendMessage"), true);
  assert.equal(mutationAllowed("/api/PersonApi/ChangeProfileSettings"), false);
});
test("inert document model preserves content inside forms and blocks executable content", () => {
  const client = new SchoolClient();
  const resources = new Resources(client);
  const html = `<main><form method="get" action="/PupilDaybook"><input type="hidden" name="PupilID" value="123"><table><tr><td data-details='[{"topic":"synthetic","marks":[]}]'>Synthetic mark</td></tr></table><select name="WeekDay"><option value="1">Synthetic week</option></select></form><script>throw new Error('never execute')</script><a href="javascript:alert(1)">bad URL</a><a href="/Unverified/Route">unknown</a><img src="/images/test.png"></main>`;
  const model = parseDocument(html, {
    url: "https://school-today.com/PupilDaybook",
    resources,
    ownPupil: "123",
  });
  const serialized = JSON.stringify(model);
  assert.ok(serialized.includes("Synthetic mark"));
  assert.ok(!serialized.includes("never execute"));
  assert.ok(!serialized.includes("javascript:"));
  assert.equal(model.metadata.tables, 1);
  assert.equal(model.metadata.forms, 1);
  assert.equal(model.metadata.unsupportedControls, 1);
  const filter = [...resources.records.values()].find(
    (r) => r.kind === "filter",
  );
  assert.equal(
    filter.definition.fields.find((f) => f.name === "PupilID").hidden,
    true,
  );
});
test("write preview does not contact upstream; confirmation is one use, cancel zeroes files", async () => {
  let calls = 0;
  const client = new SchoolClient({
    fetchImpl: async () => {
      calls++;
      return new Response('{"status":true}', {
        headers: { "content-type": "application/json" },
      });
    },
  });
  const resources = new Resources(client);
  const id = resources.add("/PupilLesson/HomeworkAnswer", {
    kind: "form",
    method: "POST",
    definition: {
      fields: [
        { name: "Answer", type: "text" },
        { name: "Upload", type: "file" },
        {
          name: "__RequestVerificationToken",
          type: "hidden",
          value: "synthetic-token",
        },
      ],
      buttons: [],
      enctype: "application/x-www-form-urlencoded",
    },
  });
  const s = { client, resources, pending: new Map(), cache: new Cache() };
  const f = new Features({ persist: async () => {} });
  const preview = await f.preview(s, id, { Answer: "synthetic answer" });
  assert.equal(calls, 0);
  assert.equal((await f.confirm(s, preview.confirmationId)).completed, true);
  assert.equal(calls, 1);
  await assert.rejects(() => f.confirm(s, preview.confirmationId));
  assert.equal(calls, 1);
  const bytes = Buffer.from("synthetic file");
  const cancel = await f.preview(s, id, {}, [
    { field: "Upload", name: "test.txt", mime: "text/plain", bytes },
  ]);
  f.cancel(s, cancel.confirmationId);
  assert.equal(
    bytes.every((x) => x === 0),
    true,
  );
  assert.equal(calls, 1);
});
test("HTTP 200 with form validation errors is not claimed as a successful mutation", async () => {
  const client = new SchoolClient({
    fetchImpl: async () =>
      new Response(
        '<div class="validation-summary-errors"><li>synthetic error</li></div><input name="IsValid" value="False">',
        { headers: { "content-type": "text/html" } },
      ),
  });
  const resources = new Resources(client);
  const id = resources.add("/PupilLesson/HomeworkAnswer", {
    kind: "form",
    method: "POST",
    definition: {
      fields: [],
      buttons: [],
      enctype: "application/x-www-form-urlencoded",
    },
  });
  const s = { client, resources, pending: new Map(), cache: new Cache() };
  const f = new Features({ persist: async () => {} });
  const p = await f.preview(s, id, {});
  const result = await f.confirm(s, p.confirmationId);
  assert.equal(result.outcome, "rejected");
  assert.equal(result.completed, false);
});
test("revoked sessions cannot be persisted or make queued upstream requests", async () => {
  const data = new Map();
  const vault = {
    get: async (k) => data.get(k) || null,
    set: async (k, v) => data.set(k, v),
    delete: async (k) => data.delete(k),
  };
  const manager = new Sessions(vault);
  const s = await manager.create();
  s.remember = true;
  s.authenticated = true;
  await manager.persist(s);
  await manager.logout(s);
  await manager.persist(s);
  assert.equal(data.has("session:" + s.id), false);
  assert.equal(await manager.get(s.id), null);
  await assert.rejects(
    () => s.client.request("/Profile"),
    (e) => e.code === "local-session-revoked",
  );
});
test("cross-pupil query forging is rejected before any upstream request", async () => {
  let calls = 0;
  const c = new SchoolClient({
    fetchImpl: async () => {
      calls++;
      return new Response("{}");
    },
  });
  c.ownPupil = "123";
  c.registerRead("/api/TimetableApi/GetTimetableByPupil");
  await assert.rejects(
    () => c.request("/api/TimetableApi/GetTimetableByPupil?pupilId=456"),
    (e) => e.code === "other-pupil-not-allowed",
  );
  assert.equal(calls, 0);
});

test("read retry keeps rotated cookies while a failed confirmed POST is never retried", async () => {
  let attempts = 0;
  const c = new SchoolClient({
    fetchImpl: async (url, opts) => {
      attempts++;
      if (attempts === 1)
        return new Response("temporary", {
          status: 503,
          headers: {
            "set-cookie": "identity=rotated-synthetic; Path=/; Secure",
          },
        });
      assert.equal(opts.headers.Cookie, "identity=rotated-synthetic");
      return new Response("<main>Synthetic</main>", {
        headers: { "content-type": "text/html" },
      });
    },
  });
  await c.request("/Profile");
  assert.equal(attempts, 2);
  let posts = 0;
  const bad = new SchoolClient({
    fetchImpl: async () => {
      posts++;
      throw new Error("synthetic connection failure");
    },
  });
  await assert.rejects(
    () =>
      bad.request("/api/MessageApi/SendMessage", {
        method: "POST",
        body: "synthetic",
        writeConfirmed: true,
      }),
    (e) => e.code === "upstream-network-unavailable",
  );
  assert.equal(posts, 1);
});
