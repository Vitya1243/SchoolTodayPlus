import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { CloudVault } from "../cloud/vault.mjs";
import { CloudSessions } from "../cloud/sessions.mjs";
import { verifyAccess } from "../cloud/access.mjs";

function storage() {
  const entries = new Map();
  const store = {
    get: async (id) => structuredClone(entries.get(id)),
    put: async (id, value) => entries.set(id, structuredClone(value)),
    delete: async (id) => entries.delete(id),
    list: async ({ prefix }) =>
      new Map([...entries].filter(([k]) => k.startsWith(prefix))),
    transaction: async (fn) => {
      const snapshot = structuredClone(entries);
      try {
        return await fn(store);
      } catch (e) {
        entries.clear();
        for (const [k, v] of snapshot) entries.set(k, v);
        throw e;
      }
    },
    entries,
  };
  return store;
}
const make = () =>
  new CloudVault(storage(), randomBytes(32).toString("base64"));

test("cloud vault chunks encrypted records, authenticates context, atomically replaces and expires them", async () => {
  const vault = make();
  const bytes = randomBytes(2_200_000);
  await vault.setBytes("test", bytes);
  assert.deepEqual(await vault.getBytes("test"), bytes);
  const chunks = [...vault.storage.entries].filter(([k]) => k.startsWith("c:"));
  assert.equal(chunks.length, 5);
  assert.ok(chunks.every(([, v]) => v.length < 600_000));
  await vault.set("test", { changed: true });
  assert.equal(vault.storage.entries.size, 2);
  assert.deepEqual(await vault.get("test"), { changed: true });
  const unchanged = structuredClone([...vault.storage.entries]);
  await vault.set("test", { changed: true });
  assert.deepEqual(
    [...vault.storage.entries],
    unchanged,
    "cache hits do not rewrite ciphertext or consume SQL write quota",
  );
  const key = [...vault.storage.entries.keys()].find((k) => k.startsWith("c:"));
  const encrypted = vault.storage.entries.get(key);
  encrypted[20] ^= 1;
  await assert.rejects(() => vault.get("test"), /cloud-record-invalid/);
  await vault.set("expired", { private: "synthetic" }, Date.now() - 1);
  await vault.sweep();
  assert.equal(await vault.get("expired"), null);
  await vault.delete("test");
  assert.equal(vault.storage.entries.size, 0);
});

test("cloud eviction restores guest authentication challenge without persisting a password", async () => {
  const vault = make();
  const manager = new CloudSessions(vault);
  const s = await manager.create();
  s.client.authForm = {
    action: "https://school-today.com/Account/Login",
    fields: [
      { type: "hidden", name: "__Token", value: "synthetic" },
      { type: "password", name: "Password", value: "never-persist-this" },
    ],
    visible: [
      { type: "password", name: "Password", value: "never-persist-this" },
    ],
  };
  s.client.authPosts.add("/Account/Login");
  await manager.flush();
  assert.ok(
    !JSON.stringify(await vault.get("session:" + s.id)).includes(
      "never-persist-this",
    ),
  );
  const restored = await new CloudSessions(vault).get(s.id);
  assert.equal(restored.client.authForm.fields[0].value, "synthetic");
  assert.ok(restored.client.authPosts.has("/Account/Login"));
  assert.equal(restored.client.authForm.fields[1].value, "");
});

test("cloud eviction preserves cookies, cache, handles and uploaded confirmations; consumption is durable", async () => {
  const vault = make();
  const manager = new CloudSessions(vault);
  const s = await manager.create();
  s.authenticated = true;
  await s.client.jar.setCookie(
    "identity=synthetic; Secure; Path=/",
    "https://school-today.com",
  );
  await s.cache.load("synthetic", async () => ({ kind: "fixture" }));
  const handle = s.resources.add("/Profile", { title: "Synthetic" });
  const bytes = randomBytes(1_100_000);
  const expected = Buffer.from(bytes);
  s.pending.set("confirmation", {
    resource: { kind: "form" },
    values: { Text: "synthetic" },
    files: [{ name: "fixture.bin", field: "File", bytes }],
    expires: Date.now() + 120_000,
  });
  await manager.flush();
  const next = new CloudSessions(vault);
  const restored = await next.get(s.id);
  assert.equal(restored.authenticated, true);
  assert.equal(
    await restored.client.jar.getCookieString("https://school-today.com"),
    "identity=synthetic",
  );
  assert.equal(restored.cache.entries.get("synthetic").value.kind, "fixture");
  assert.equal(restored.resources.get(handle).title, "Synthetic");
  assert.deepEqual(
    restored.pending.get("confirmation").files[0].bytes,
    expected,
  );
  restored.pending.delete("confirmation");
  await next.consumeConfirmation(restored, "confirmation");
  // Deliberately do not flush session metadata: simulate a crash immediately
  // after consuming the capability, before an upstream write returns.
  const crashed = await new CloudSessions(vault).get(s.id);
  assert.equal(crashed.pending.size, 0);
  await next.logout(restored);
  assert.equal(await new CloudSessions(vault).get(s.id), null);
});

test("Access validates signature, issuer, audience and expiration; spoofed headers fail closed", async () => {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "synthetic-key";
  const issuer = "https://synthetic-unit.cloudflareaccess.com";
  const env = { ACCESS_ISSUER: issuer, ACCESS_AUD: "synthetic-audience" };
  const certs = async () => Response.json({ keys: [jwk] });
  async function request(override = {}) {
    const head = Buffer.from(
      JSON.stringify({ alg: "RS256", kid: jwk.kid }),
    ).toString("base64url");
    const body = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: [env.ACCESS_AUD],
        exp: Date.now() / 1000 + 600,
        iat: Date.now() / 1000 - 1,
        ...override,
      }),
    ).toString("base64url");
    const signature = Buffer.from(
      await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        pair.privateKey,
        Buffer.from(head + "." + body),
      ),
    ).toString("base64url");
    return new Request("https://vtoday.example", {
      headers: {
        "Cf-Access-Jwt-Assertion": head + "." + body + "." + signature,
      },
    });
  }
  assert.equal((await verifyAccess(await request(), env, certs)).allowed, true);
  assert.equal(
    (await verifyAccess(await request({ aud: ["other"] }), env, certs)).allowed,
    false,
  );
  assert.equal(
    (await verifyAccess(await request({ exp: 1 }), env, certs)).allowed,
    false,
  );
  assert.equal(
    (await verifyAccess(new Request("https://vtoday.example"), env, certs))
      .allowed,
    false,
  );
  assert.equal((await verifyAccess(await request(), {}, certs)).status, 503);
});
