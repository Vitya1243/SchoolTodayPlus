import test from "node:test";
import assert from "node:assert/strict";
import { createApplication } from "../src/server.mjs";
import { request } from "node:http";
const withHost = (url, host) =>
  new Promise((resolve, reject) => {
    const req = request(url, { headers: { Host: host } }, (r) => {
      r.resume();
      r.on("end", () =>
        resolve({
          status: r.statusCode,
          cookie: r.headers["set-cookie"]?.join("; "),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
const vault = () => ({
  init: async () => {},
  get: async () => null,
  set: async () => {},
  delete: async () => {},
});
test("explicit public origin allows configured reverse-proxy Host and secures cookies; arbitrary Hosts stay denied", async () => {
  const app = await createApplication({
    vault: vault(),
    publicOrigin: "https://vtoday.example",
  });
  try {
    const r = await withHost(app.origin, "vtoday.example");
    assert.equal(r.status, 200);
    assert.ok(r.cookie.includes("; Secure"));
    assert.equal(app.publicOrigin, "https://vtoday.example");
    assert.equal((await withHost(app.origin, "evil.example")).status, 403);
  } finally {
    await app.close();
  }
});
test("network binding requires a public origin and credential-bearing configuration is rejected", async () => {
  await assert.rejects(
    () => createApplication({ vault: vault(), host: "0.0.0.0" }),
    (e) => e.code === "public-origin-required-for-network-binding",
  );
  await assert.rejects(
    () =>
      createApplication({
        vault: vault(),
        publicOrigin: "https://person:secret@vtoday.example",
      }),
    (e) => e.code === "public-origin-invalid",
  );
});
test("only the empty material canvas permits isolated inline styles; application CSP remains strict", async () => {
  const app = await createApplication({ vault: vault() });
  try {
    const canvas = await fetch(app.origin + "/lesson-frame.html");
    assert.equal(canvas.status, 200);
    assert.equal(canvas.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.match(
      canvas.headers.get("content-security-policy"),
      /script-src 'none'/,
    );
    assert.match(
      canvas.headers.get("content-security-policy"),
      /style-src 'unsafe-inline'/,
    );
    assert.match(
      canvas.headers.get("content-security-policy"),
      /connect-src 'none'/,
    );
    const html = await canvas.text();
    assert.equal(/<script|__BOOTSTRAP__|iframe/i.test(html), false);
    const shell = await fetch(app.origin + "/");
    assert.equal(shell.status, 200);
    assert.match(
      shell.headers.get("content-security-policy"),
      /style-src 'self'/,
    );
    assert.equal(shell.headers.get("x-frame-options"), "DENY");
    assert.equal((await fetch(app.origin + "/lesson-content.js")).status, 200);
  } finally {
    await app.close();
  }
});
test("shell metadata and content-addressed entry are public, match their bytes and bypass the legacy URL", async () => {
  const { createHash } = await import("node:crypto");
  const app = await createApplication({ vault: vault() });
  try {
    const metadata = await fetch(app.origin + "/api/shell-version");
    assert.equal(metadata.status, 200);
    assert.equal(metadata.headers.get("cache-control"), "no-store");
    const { entry, hash, styles } = await metadata.json();
    assert.equal(styles.length, 4);
    for (const style of styles) {
      const response = await fetch(app.origin + style);
      assert.equal(response.status, 200);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(
        style.includes(
          createHash("sha256").update(bytes).digest("hex").slice(0, 16),
        ),
      );
    }
    assert.equal(entry, "/start." + hash + ".js");
    const asset = await fetch(app.origin + entry);
    assert.equal(asset.status, 200);
    const bytes = Buffer.from(await asset.arrayBuffer());
    assert.equal(
      createHash("sha256").update(bytes).digest("hex").slice(0, 16),
      hash,
    );
    assert.ok(
      (await (await fetch(app.origin + "/")).text()).includes(
        'src="' + entry + '"',
      ),
    );
    assert.ok(
      (await (await fetch(app.origin + "/offline.html")).text()).includes(
        'src="' + entry + '"',
      ),
    );
    assert.equal(
      bytes.equals(
        Buffer.from(
          await (await fetch(app.origin + "/start.bundle.js")).arrayBuffer(),
        ),
      ),
      true,
    );
  } finally {
    await app.close();
  }
});
