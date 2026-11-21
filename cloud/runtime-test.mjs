// Synthetic School Today responses only. No real credentials or local vaults.
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename, dirname, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import {
  daybookFixture,
  performanceFixture,
  messagesFixture,
} from "../test/student-fixtures.mjs";

const directory = await mkdtemp(join(tmpdir(), "vtoday-cloud-test-"));
const origin = "https://vtoday.example";
const stateKey = randomBytes(32).toString("base64");
const login = `<form method="post" action="/Account/Login"><input type="hidden" name="__RequestVerificationToken" value="synthetic-antiforgery"><input name="Email" type="email"><input name="Password" type="password"><input name="RememberMe" type="checkbox" value="true"></form>`;
const diary =
  `<select name="PupilID"><option selected value="123">Synthetic</option></select>` +
  performanceFixture();
const profile = `<nav><a href="/PupilDaybook">Щоденник</a><a href="/Messages">Повідомлення</a></nav><main>Synthetic profile</main>`;
let calls = 0,
  loginCalls = 0,
  syntheticWrites = 0,
  unexpectedWrites = 0,
  expired = false;
async function upstream(request) {
  calls++;
  const url = new URL(request.url);
  if (url.origin === "https://schoolappweb.blob.core.windows.net") {
    assert.equal(request.headers.get("cookie"), null);
    return new Response("synthetic-file-content", {
      headers: { "Content-Type": "text/plain" },
    });
  }
  if (url.origin !== "https://school-today.com")
    throw new Error("external-network-blocked");
  const html = (text) =>
    new Response(text, { headers: { "Content-Type": "text/html" } });
  if (url.pathname === "/Account/Login") {
    if (request.method === "GET")
      return new Response(login, {
        headers: {
          "Content-Type": "text/html",
          "Set-Cookie": "antiforgery=synthetic; Path=/; HttpOnly; Secure",
        },
      });
    loginCalls++;
    const fields = new URLSearchParams(await request.text());
    assert.equal(
      fields.get("__RequestVerificationToken"),
      "synthetic-antiforgery",
    );
    assert.equal(fields.get("Password"), "synthetic-only-password");
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/Diary/PupilDiary",
        "Set-Cookie": "identity=synthetic; Path=/; HttpOnly; Secure",
      },
    });
  }
  if (
    url.pathname === "/PupilLesson/HomeworkAnswer" &&
    request.method === "POST"
  ) {
    const data = await request.formData();
    assert.equal(data.get("__RequestVerificationToken"), "synthetic-token");
    assert.equal(data.get("HomeworkAnswer"), "Synthetic answer");
    assert.equal(data.get("file[0]").size, 25_000_000);
    syntheticWrites++;
    return Response.json({ status: true });
  }
  if (request.method !== "GET") {
    unexpectedWrites++;
    throw new Error("real-write-prohibited");
  }
  if (expired) return new Response(null, { status: 401 });
  assert.match(request.headers.get("cookie") || "", /identity=synthetic/);
  if (url.pathname === "/Diary/PupilDiary") return html(diary);
  if (url.pathname === "/Profile") return html(profile);
  if (url.pathname === "/PupilDaybook") return html(daybookFixture());
  if (url.pathname === "/Messages") return html(messagesFixture);
  if (url.pathname === "/PupilLesson/HomeworkAnswer")
    return html(
      '<div class="modal-content"><div class="outside-form"><textarea name="HomeworkAnswer">Synthetic previous</textarea></div><form method="post" action="/PupilLesson/HomeworkAnswer"><input type="hidden" name="HomeworkAnswer"><input type="hidden" name="RemovedFiles"><input type="hidden" name="__RequestVerificationToken" value="synthetic-token"></form><div id="dropzone-area"></div><button id="btnSaveHomeworkAnswer">Save</button></div><script>var dropzoneOptions={paramName:"file"};</script>',
    );
  throw new Error("unexpected-upstream-route");
}
const config = {
  modules: true,
  scriptPath: "dist/cloud/worker.js",
  compatibilityDate: "2026-10-15",
  compatibilityFlags: ["nodejs_compat"],
  bindings: { PUBLIC_ORIGIN: origin, VTODAY_CLOUD_KEY: stateKey },
  durableObjects: {
    PERSONAL_APP: { className: "PersonalApp", useSQLite: true },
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
  log: new Log(LogLevel.ERROR),
};
let mf;
async function restart() {
  if (mf) await mf.dispose();
  mf = new Miniflare(convertV4MiniflareOptions(config));
  const namespace = await mf.getDurableObjectNamespace("PERSONAL_APP");
  return namespace.get(namespace.idFromName("personal-v1"));
}
try {
  let actor = await restart();
  assert.equal((await mf.dispatchFetch(origin + "/")).status, 503);
  assert.equal(
    calls,
    0,
    "unconfigured private access must never reach School Today",
  );
  const root = await actor.fetch(origin + "/");
  assert.equal(root.status, 200, "HTTP bridge serves the existing interface");
  assert.match(
    root.headers.get("set-cookie"),
    /HttpOnly.*SameSite=Lax.*Secure/,
  );
  const source = await root.text();
  const bootstrap = JSON.parse(
    source.match(
      /<script id="bootstrap" type="application\/json">([\s\S]*?)<\/script>/,
    )[1],
  );
  const headers = {
    "X-vToday-Session": bootstrap.clientToken,
    "X-CSRF-Token": bootstrap.csrf,
    "Content-Type": "application/json",
  };
  const post = (path, body = {}) =>
    actor.fetch(origin + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  assert.equal((await actor.fetch(origin + "/api/sections/diary")).status, 401);
  const prepare = await post("/api/auth/prepare");
  if (prepare.status !== 200) console.info(await prepare.clone().text());
  assert.equal(prepare.status, 200);
  assert.ok(
    (await prepare.json()).form.fields.some((f) => f.type === "password"),
  );
  actor = await restart();
  const restoredGuest = await actor.fetch(origin + "/api/session", { headers });
  assert.ok(
    (await restoredGuest.json()).form,
    "prepared login survives runtime restart",
  );
  assert.equal(
    (
      await post("/api/auth/login", {
        Email: "synthetic@example.invalid",
        Password: "synthetic-only-password",
        RememberMe: true,
      })
    ).status,
    200,
  );
  assert.equal(loginCalls, 1);
  const session = await actor.fetch(origin + "/api/session", { headers });
  assert.equal((await session.json()).authenticated, true);
  const grades = await actor.fetch(origin + "/api/sections/diary", { headers });
  assert.equal(grades.status, 200);
  assert.equal((await grades.json()).value.kind, "performance");
  const daybook = await actor.fetch(origin + "/api/sections/daybook", {
    headers,
  });
  assert.equal(daybook.status, 200);
  const daybookModel = (await daybook.json()).value;
  assert.equal(daybookModel.kind, "daybook");
  const walk = (node) => [node, ...(node.children || []).flatMap(walk)];
  const file = daybookModel.days[0].lessons[0].homework.tree
    .flatMap(walk)
    .find((n) => n.type === "link" && n.kind === "file");
  assert.ok(file);
  assert.equal(
    await (
      await actor.fetch(origin + "/api/files/" + file.id, { headers })
    ).text(),
    "synthetic-file-content",
  );
  const answerPage = await actor.fetch(
    origin + "/api/resources/" + daybookModel.days[0].lessons[0].answer.id,
    { headers },
  );
  const answer = (await answerPage.json()).value.tree
    .flatMap(walk)
    .find((n) => n.type === "form" && n.method === "POST");
  assert.ok(answer);
  const multipart = new FormData();
  multipart.append(
    "meta",
    JSON.stringify({
      resourceId: answer.id,
      values: { HomeworkAnswer: "Synthetic answer" },
      button: answer.buttons[0],
    }),
  );
  multipart.append(
    "file",
    new Blob([new Uint8Array(25_000_000)]),
    "synthetic.bin",
  );
  const upload = new Request(origin + "/api/actions/preview", {
    method: "POST",
    headers: {
      "X-vToday-Session": bootstrap.clientToken,
      "X-CSRF-Token": bootstrap.csrf,
    },
    body: multipart,
  });
  const preview = await actor.fetch(upload.url, {
    method: "POST",
    headers: upload.headers,
    body: await upload.arrayBuffer(),
  });
  assert.equal(
    preview.status,
    200,
    "25 MB upload preview fits the Worker runtime",
  );
  const previewModel = await preview.json();
  assert.equal(syntheticWrites, 0, "preview never writes upstream");
  actor = await restart();
  const confirm = await post("/api/actions/confirm", {
    confirmationId: previewModel.confirmationId,
    confirm: true,
  });
  assert.equal(confirm.status, 200);
  assert.equal((await confirm.json()).completed, true);
  assert.equal(syntheticWrites, 1);
  actor = await restart();
  assert.equal(
    (
      await post("/api/actions/confirm", {
        confirmationId: previewModel.confirmationId,
        confirm: true,
      })
    ).status,
    409,
  );
  assert.equal(
    syntheticWrites,
    1,
    "confirmed actions cannot be replayed after a restart",
  );
  actor = await restart();
  const before = calls;
  const cached = await actor.fetch(origin + "/api/sections/diary", { headers });
  const restored = await cached.json();
  assert.equal(cached.status, 200);
  // A confirmed synthetic write invalidates the cache, then a normal read
  // repopulates it and the next read must use that persisted cache.
  const beforeCachedRead = calls;
  assert.equal(
    (
      await (
        await actor.fetch(origin + "/api/sections/diary", { headers })
      ).json()
    ).cached,
    true,
  );
  assert.equal(
    calls,
    beforeCachedRead,
    "persisted cache avoids upstream requests",
  );
  const fresh = await actor.fetch(origin + "/api/sections/diary?refresh=1", {
    headers,
  });
  assert.equal(
    fresh.status,
    200,
    "restored School Today cookies support fresh reads",
  );
  assert.equal(
    (await actor.fetch(origin + "/api/sections/messages", { headers })).status,
    200,
  );
  expired = true;
  assert.equal(
    (await actor.fetch(origin + "/api/sections/diary?refresh=1", { headers }))
      .status,
    401,
  );
  actor = await restart();
  assert.equal(
    (await (await actor.fetch(origin + "/api/session", { headers })).json())
      .authenticated,
    false,
  );
  assert.equal((await post("/api/auth/logout")).status, 200);
  actor = await restart();
  assert.equal(
    (await actor.fetch(origin + "/api/session", { headers })).status,
    401,
  );
  assert.equal(unexpectedWrites, 0);
  console.info(
    "Cloudflare runtime: independent synthetic login, restarts, cache, fresh reads, messages, attachment isolation, 25 MB upload, one-use confirmation, expiry and logout passed. All upstream responses are synthetic; no real School Today writes.",
  );
} finally {
  await mf?.dispose();
  if (
    dirname(resolve(directory)) === resolve(tmpdir()) &&
    basename(directory).startsWith("vtoday-cloud-test-")
  )
    await rm(directory, { recursive: true, force: true });
}
