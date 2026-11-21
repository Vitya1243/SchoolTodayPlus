import test from "node:test";
import assert from "node:assert/strict";
import { RequestQueue } from "../cloud/request-queue.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { PublicSessions } from "../cloud/public-sessions.mjs";

test("independent account and admin checks start together and both must authorize access", async () => {
  let accountDone, adminDone;
  const started = [];
  const sessions = new PublicSessions(
    {},
    {
      secret: Buffer.alloc(32, 7).toString("base64"),
      requireAccounts: true,
      accounts: {
        getByName: () => ({
          account: () => {
            started.push("account");
            return new Promise((r) => {
              accountDone = r;
            });
          },
        }),
      },
      admin: {
        getByName: () => ({
          call: () => {
            started.push("admin");
            return new Promise((r) => {
              adminDone = r;
            });
          },
        }),
      },
    },
  );
  const id = "1".repeat(64),
    s = {
      id,
      authenticated: true,
      managedSession: true,
      personalAccount: "2".repeat(64),
      identityEmail: "synthetic@example.invalid",
      client: { ownPupil: "101" },
      expires: Date.now() + 86400000,
    };
  sessions.sessions.set(id, s);
  const access = sessions.get(id);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started.sort(), ["account", "admin"]);
  accountDone({ ok: true, value: { active: true } });
  adminDone({ ok: true, value: { role: "none" } });
  assert.equal(await access, s);
  const denied = sessions.get(id);
  await new Promise((r) => setImmediate(r));
  accountDone({ ok: true, value: { active: true } });
  adminDone({ ok: false, code: "vtoday-access-blocked", status: 403 });
  await assert.rejects(denied, (e) => e.code === "vtoday-access-blocked");
});

test("foreground work overtakes queued prefetches without overlapping session commits or losing FIFO writes", async () => {
  const queue = new RequestQueue(),
    order = [];
  let release,
    active = 0;
  const first = queue.run(async () => {
    active++;
    await new Promise((resolve) => {
      release = resolve;
    });
    order.push("active");
    active--;
  }, 0);
  await Promise.resolve();
  const work = (name, priority) =>
    queue.run(async () => {
      assert.equal(active, 0);
      active++;
      order.push(name);
      await Promise.resolve();
      active--;
    }, priority);
  const tasks = [
    work("thumbnail", 0),
    work("write-one", 10),
    work("write-two", 10),
    work("bootstrap", 20),
  ];
  assert.equal(queue.foregroundWaiting, true);
  release();
  await Promise.all([first, ...tasks]);
  assert.deepEqual(order, [
    "active",
    "bootstrap",
    "write-one",
    "write-two",
    "thumbnail",
  ]);
  await assert.rejects(
    queue.run(() => {
      throw Error("failed");
    }),
  );
  await work("recovery", 10);
  assert.equal(order.at(-1), "recovery");
});

test("read-only responses persist cookies only when the source actually changes them", async () => {
  let commits = 0,
    changed = false;
  const client = new SchoolClient({
    onCookies: () => {
      commits++;
    },
    fetchImpl: async () =>
      new Response("<main>Read only</main>", {
        headers: {
          "content-type": "text/html",
          ...(changed
            ? { "set-cookie": "synthetic=one; Path=/; Secure; HttpOnly" }
            : {}),
        },
      }),
  });
  await client.request("/Profile");
  assert.equal(commits, 0);
  changed = true;
  await client.request("/Profile");
  assert.equal(commits, 1);
  assert.match(
    await client.jar.getCookieString("https://school-today.com/Profile"),
    /synthetic=one/,
  );
});
