import test from "node:test";
import assert from "node:assert/strict";
import { createApplication } from "../src/server.mjs";
const login = `<form action="/Account/Login?returnurl=%2FDiary%2FPupilDiary" method="post"><input type="hidden" name="__RequestVerificationToken" value="synthetic-token"><input type="email" name="Email"><input type="password" name="Password"><input type="checkbox" name="RememberMe" value="true"><input type="hidden" name="RememberMe" value="false"></form>`;
const diary = `<select name="PupilID"><option value="123" selected>Synthetic</option></select><table id="diaryTable"><tr><td data-details='[{"topic":"synthetic","marks":[]}]'>Synthetic grade</td></tr></table>`;
const profile = `<nav class="sidebar"><a href="/Calendar/Calendar">Календар</a><a href="/PupilDaybook">Щоденник</a></nav><main>Synthetic profile</main>`;
test("HTTP flow: csrf, malformed login recovery, independent auth, private APIs, cache and expiry", async () => {
  const records = new Map();
  const vault = {
    init: async () => {},
    get: async (k) => records.get(k) || null,
    set: async (k, v) => records.set(k, structuredClone(v)),
    delete: async (k) => records.delete(k),
    metadata: async () => ({
      encryptedRecords: records.size,
      keyProtection: "synthetic-test-only",
    }),
  };
  let expired = false;
  let loginCalls = 0;
  let timetableCalls = 0;
  const upstream = async (url, opts) => {
    if (url.pathname === "/Account/Login" && opts.method === "GET")
      return new Response(login, {
        headers: {
          "content-type": "text/html",
          "set-cookie": "antiforgery=synthetic; Path=/; HttpOnly; Secure",
        },
      });
    if (url.pathname === "/Account/Login" && opts.method === "POST") {
      loginCalls++;
      assert.equal(
        new URLSearchParams(opts.body).get("__RequestVerificationToken"),
        "synthetic-token",
      );
      assert.equal(new URLSearchParams(opts.body).get("RememberMe"), "true");
      return new Response(null, {
        status: 302,
        headers: {
          location: "/Diary/PupilDiary",
          "set-cookie": "identity=synthetic; Path=/; HttpOnly; Secure",
        },
      });
    }
    if (expired) return new Response(null, { status: 401 });
    if (url.pathname === "/Diary/PupilDiary")
      return new Response(diary, { headers: { "content-type": "text/html" } });
    if (url.pathname === "/Profile")
      return new Response(profile, {
        headers: { "content-type": "text/html" },
      });
    if (url.pathname === "/api/TimetableApi/GetTimetableByPupil") {
      timetableCalls++;
      assert.equal(url.searchParams.get("pupilId"), "123");
      return new Response(
        JSON.stringify({
          events: [
            { subject: "Synthetic subject", start: "2026-10-12T09:00:00" },
          ],
          weekStart: "2026-10-12",
          weekEnd: "2026-10-18",
        }),
        { headers: { "content-type": "application/json" } },
      );
    }
    throw new Error("unexpected synthetic route");
  };
  const app = await createApplication({ vault, fetchImpl: upstream });
  try {
    const root = await fetch(app.origin + "/");
    assert.equal(root.status, 200);
    const html = await root.text();
    const bootstrap = JSON.parse(
      html.match(
        /<script id="bootstrap" type="application\/json">([\s\S]*?)<\/script>/,
      )[1],
    );
    const headers = {
      "X-vToday-Session": bootstrap.clientToken,
      "X-CSRF-Token": bootstrap.csrf,
      "Content-Type": "application/json",
    };
    assert.equal(bootstrap.session.authenticated, false);
    assert.equal(bootstrap.session.csrf, bootstrap.csrf);
    assert.ok(bootstrap.session.cacheScope);
    assert.equal((await fetch(app.origin + "/api/sections/diary")).status, 401);
    assert.equal(
      (
        await fetch(app.origin + "/api/auth/prepare", {
          method: "POST",
          headers: { ...headers, "X-CSRF-Token": "bad" },
          body: "{}",
        })
      ).status,
      403,
    );
    await fetch(app.origin + "/api/auth/prepare", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(
      (
        await fetch(app.origin + "/api/auth/login", {
          method: "POST",
          headers,
          body: "not-json",
        })
      ).status,
      400,
    );
    assert.equal((await app.sessions.get(bootstrap.clientToken)).busy, false);
    const signed = await fetch(app.origin + "/api/auth/login", {
      method: "POST",
      headers,
      body: JSON.stringify({
        Email: "synthetic@example.invalid",
        Password: "synthetic-test-password",
        RememberMe: true,
      }),
    });
    assert.equal(signed.status, 200);
    const signedState = await signed.json();
    assert.equal(signedState.authenticated, true);
    const signedPage = await fetch(app.origin + "/", {
      headers: { Cookie: signed.headers.get("set-cookie").split(";")[0] },
    });
    const signedHtml = await signedPage.text();
    const signedBoot = JSON.parse(
      signedHtml.match(/<script id="bootstrap"[^>]*>([\s\S]*?)<\/script>/)[1],
    );
    assert.equal(signedBoot.session.authenticated, true);
    assert.equal(signedBoot.session.cacheScope, signedState.cacheScope);
    assert.equal(signedPage.headers.get("cache-control"), "no-store");
    assert.equal(signedHtml.includes("synthetic-test-password"), false);
    assert.equal(loginCalls, 1);
    const first = await (
      await fetch(app.origin + "/api/sections/timetable", { headers })
    ).json();
    assert.equal(first.value.events.length, 1);
    const second = await (
      await fetch(app.origin + "/api/sections/timetable", { headers })
    ).json();
    assert.equal(second.cached, true);
    assert.equal(timetableCalls, 1);
    expired = true;
    assert.equal(
      (
        await fetch(app.origin + "/api/sections/timetable?refresh=1", {
          headers,
        })
      ).status,
      401,
    );
    const state = await (
      await fetch(app.origin + "/api/session", { headers })
    ).json();
    assert.equal(state.authenticated, false);
    assert.equal(
      (await app.sessions.get(bootstrap.clientToken)).cache.entries.size,
      0,
    );
    const out = await fetch(app.origin + "/api/auth/logout", {
      method: "POST",
      headers,
      body: "{}",
    });
    assert.equal(out.status, 200);
    assert.equal(
      (await fetch(app.origin + "/api/session", { headers })).status,
      401,
    );
    assert.equal(records.has("session:" + bootstrap.clientToken), false);
  } finally {
    await app.close();
  }
});
