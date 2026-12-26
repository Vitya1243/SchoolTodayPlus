import test from "node:test";
import assert from "node:assert/strict";
import { Sessions } from "../src/sessions.mjs";
import { Features } from "../src/features.mjs";

function memoryVault() {
  const records = new Map();
  return {
    records,
    get: async (id) => structuredClone(records.get(id) || null),
    set: async (id, value) => records.set(id, structuredClone(value)),
    delete: async (id) => records.delete(id),
  };
}

test("remembered session restores its own cookie jar, cache and opaque handles after restart", async () => {
  const vault = memoryVault();
  const first = new Sessions(vault);
  const s = await first.create();
  s.remember = true;
  s.authenticated = true;
  s.cacheGeneration = "synthetic-generation";
  s.client.ownPupil = "123";
  await s.client.jar.setCookie(
    "identity=synthetic; Path=/; HttpOnly; Secure",
    "https://school-today.com",
  );
  const id = s.resources.add("/PupilLessonTask", { title: "Synthetic" });
  await s.cache.load("synthetic", async () => ({ kind: "document", tree: [] }));
  await first.persist(s);
  const fresh = new Sessions(vault);
  const restored = await fresh.get(s.id);
  assert.equal(restored.authenticated, true);
  assert.equal(restored.csrf, s.csrf);
  assert.equal(fresh.view(restored).cacheScope, first.view(s).cacheScope);
  assert.equal(
    await restored.client.jar.getCookieString("https://school-today.com"),
    "identity=synthetic",
  );
  assert.equal(
    restored.resources.get(id).url,
    "https://school-today.com/PupilLessonTask",
  );
  assert.equal(restored.cache.entries.size, 1);
  assert.equal(restored.pending.size, 0);
  assert.equal(restored.client.authForm, null);
  const guest = await first.create();
  guest.authenticated = true;
  await guest.client.jar.setCookie(
    "identity=not-remembered; Path=/",
    "https://school-today.com",
  );
  await first.persist(guest);
  const guestRestored = await fresh.get(guest.id);
  assert.equal(guestRestored.authenticated, false);
  assert.equal(
    await guestRestored.client.jar.getCookieString("https://school-today.com"),
    "",
  );
});

test("session expiry destroys pending values and upload bytes", async () => {
  const manager = new Sessions(memoryVault());
  const s = await manager.create();
  const bytes = Buffer.from("synthetic-upload");
  const values = { Answer: "synthetic-answer" };
  s.pending.set("synthetic", { values, files: [{ bytes }] });
  await manager.expire(s);
  assert.equal(s.pending.size, 0);
  assert.equal(values.Answer, "");
  assert.equal(
    bytes.every((v) => v === 0),
    true,
  );
});

test("adapter upgrades retain authentication but invalidate data and pending source forms", async () => {
  const vault = memoryVault();
  const first = new Sessions(vault);
  const s = await first.create();
  s.remember = s.authenticated = true;
  await s.client.jar.setCookie(
    "identity=synthetic; Path=/; Secure",
    "https://school-today.com",
  );
  await s.cache.load("synthetic", async () => ({ kind: "old-document" }));
  const formId = s.resources.add("/Messages/SendMessage", {
    kind: "form",
    method: "POST",
    definition: {
      fields: [],
      buttons: [],
      enctype: "application/x-www-form-urlencoded",
    },
  });
  await first.persist(s);
  const old = vault.records.get("session:" + s.id);
  old.adapterVersion = "synthetic-obsolete-version";
  old.resources.find(([id]) => id === formId)[1].adapterVersion =
    old.adapterVersion;
  const fresh = new Sessions(vault);
  const restored = await fresh.get(s.id);
  assert.equal(restored.authenticated, true);
  assert.equal(
    await restored.client.jar.getCookieString("https://school-today.com"),
    "identity=synthetic",
  );
  assert.equal(restored.cache.entries.size, 0);
  await assert.rejects(
    () => new Features(fresh).preview(restored, formId, {}),
    (e) => e.code === "source-form-outdated",
  );
});

for (const api of ["CalendarApi", "TimetableApi"]) {
  test(`calendar uses the declared ${api} class list and blocks unoffered classes before event fetch`, async () => {
    let eventCalls = 0;
    const manager = new Sessions(memoryVault(), {
      fetchImpl: async (url) => {
        if (url.pathname === "/Calendar/Calendar")
          return new Response(
            `<select id="class"></select><script>const url="/api/${api}/GetClasses";</script>`,
            { headers: { "content-type": "text/html" } },
          );
        if (url.pathname === `/api/${api}/GetClasses`)
          return Response.json([{ id: 12, name: "Synthetic class" }]);
        eventCalls++;
        assert.equal(url.searchParams.get("classId"), "12");
        return Response.json([]);
      },
    });
    const s = await manager.create();
    s.menu = [{ path: "/Calendar/Calendar" }];
    const f = new Features(manager);
    await assert.rejects(
      () => f.section(s, "calendar", { classId: "99" }),
      (e) => e.code === "calendar-class-not-offered",
    );
    assert.equal(eventCalls, 0);
    const result = await f.section(s, "calendar");
    assert.equal(result.value.selectedClassId, "12");
    assert.equal(eventCalls, 1);
  });
}
test("calendar follows the observed class selector and exposes only read task handles", async () => {
  const calls = [];
  const manager = new Sessions(memoryVault(), {
    fetchImpl: async (url, opts) => {
      calls.push(url);
      assert.equal(opts.method, "GET");
      if (url.pathname === "/Calendar/Calendar")
        return new Response(
          '<select id="class"><option value="12" selected>Synthetic class</option></select>',
          { headers: { "content-type": "text/html" } },
        );
      if (url.pathname === "/api/CalendarApi/GetCalendarByClass") {
        assert.equal(url.searchParams.get("classId"), "12");
        assert.equal(url.searchParams.get("showMyMeetings"), "false");
        return new Response(
          JSON.stringify([
            {
              eventID: 123,
              subject: "Synthetic event",
              start: "2026-10-12",
              notes: "<b>Synthetic note</b><script>never execute</script>",
            },
          ]),
          { headers: { "content-type": "application/json" } },
        );
      }
      throw new Error("unexpected synthetic request");
    },
  });
  const s = await manager.create();
  s.menu = [{ path: "/Calendar/Calendar" }];
  const f = new Features(manager);
  const result = await f.section(s, "calendar");
  const e = result.value.events[0];
  assert.equal(result.value.kind, "calendar");
  assert.equal(s.resources.get(e.tasksResourceId).method, "GET");
  assert.ok(JSON.stringify(e.noteDocument).includes("Synthetic note"));
  assert.ok(!JSON.stringify(e.noteDocument).includes("never execute"));
  assert.equal(calls.length, 2);
  await f.section(s, "calendar");
  assert.equal(calls.length, 2);
});

test("calendar does not guess a class identifier when its source selector is missing", async () => {
  let calls = 0;
  const manager = new Sessions(memoryVault(), {
    fetchImpl: async () => {
      calls++;
      return new Response("<main>Selector absent</main>", {
        headers: { "content-type": "text/html" },
      });
    },
  });
  const s = await manager.create();
  s.menu = [{ path: "/Calendar/Calendar" }];
  await assert.rejects(
    () => new Features(manager).section(s, "calendar"),
    (e) => e.code === "calendar-class-selector-unresolved",
  );
  assert.equal(calls, 1);
});

test("timetable date uses the source MM.DD.YYYY contract and rejects impossible dates before upstream", async () => {
  let calls = 0;
  const manager = new Sessions(memoryVault(), {
    fetchImpl: async (url) => {
      calls++;
      assert.equal(url.searchParams.get("date"), "10.12.2026");
      assert.equal(url.searchParams.get("pupilId"), "123");
      return new Response(
        JSON.stringify({
          events: [],
          weekStart: "2026-10-12",
          weekEnd: "2026-10-18",
        }),
        { headers: { "content-type": "application/json" } },
      );
    },
  });
  const s = await manager.create();
  s.client.ownPupil = "123";
  const f = new Features(manager);
  await assert.rejects(
    () => f.section(s, "timetable", { date: "2026-02-30" }),
    (e) => e.code === "invalid-calendar-date",
  );
  assert.equal(calls, 0);
  assert.equal(
    (await f.section(s, "timetable", { date: "2026-10-12" })).value.events
      .length,
    0,
  );
  assert.equal(calls, 1);
});
