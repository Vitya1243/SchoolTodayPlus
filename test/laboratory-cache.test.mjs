import test from "node:test";
import assert from "node:assert/strict";
import {
  LaboratoryReads,
  laboratoryReads,
  clearLaboratoryReads,
} from "../web/laboratory-cache.js";
const account = (scope) => ({
  authenticated: true,
  cacheScope: scope,
  admin: { role: "owner" },
});
test("read models are own-session, bounded, expire, and never serve stale content on a failed reread", async () => {
  let time = 0,
    calls = 0;
  const a = account("a"),
    cache = new LaboratoryReads(a, { now: () => time, ttl: 30, limit: 2 }),
    load = async () => ++calls;
  assert.equal(await cache.read("lesson", load), 1);
  assert.equal(await cache.read("lesson", load), 1);
  time = 31;
  assert.equal(await cache.read("lesson", load), 2);
  await cache.read("other", load);
  await cache.read("third", load);
  assert.equal(cache.entries.has("lesson"), false);
  await assert.rejects(() =>
    cache.read(
      "third",
      async () => {
        throw { status: 403 };
      },
      { fresh: true },
    ),
  );
  assert.equal(cache.entries.size, 0);
});
test("pending reads share work; invalidation prevents an old response from repopulating the cache", async () => {
  const cache = new LaboratoryReads(account("a"));
  let finish,
    calls = 0;
  const one = cache.read("x", () => {
      calls++;
      return new Promise((r) => (finish = r));
    }),
    two = cache.read("x", () => {
      throw Error("duplicate");
    });
  await Promise.resolve();
  cache.clear();
  finish("old");
  assert.deepEqual(await Promise.all([one, two]), ["old", "old"]);
  assert.equal(calls, 1);
  assert.equal(cache.entries.size, 0);
});
test("logout, account scope changes and role revocation erase the read cache", async () => {
  const a = account("a"),
    b = account("b"),
    ca = laboratoryReads(a),
    cb = laboratoryReads(b);
  await ca.read("same", async () => "a");
  assert.equal(await cb.read("same", async () => "b"), "b");
  clearLaboratoryReads(a);
  assert.equal(ca.entries.size, 0);
  await ca.read("same", async () => "a");
  a.cacheScope = "new";
  assert.equal(ca.enabled(), false);
  assert.equal(ca.entries.size, 0);
  a.authenticated = false;
  assert.equal(ca.enabled(), false);
  b.admin.role = "user";
  assert.equal(cb.enabled(), false);
  assert.equal(cb.entries.size, 0);
});
