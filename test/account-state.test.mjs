import test from "node:test";
import assert from "node:assert/strict";
import {
  AccountState,
  deviceInfo,
  requestMetadata,
} from "../cloud/account-state.mjs";
import { calendarDays } from "../web/ui.js";
const fixture = () => {
  let saved,
    writes = 0,
    now = 1000;
  const state = new AccountState(
    {
      get: async () => structuredClone(saved),
      set: async (k, v) => {
        saved = structuredClone(v);
        writes++;
      },
    },
    () => now,
  );
  return { state, setNow: (n) => (now = n), writes: () => writes };
};
test("account session authority revokes one or all others durably, cannot act as an absent session, and bounds the list", async () => {
  const { state } = fixture(),
    a = "a".repeat(64),
    b = "b".repeat(64),
    c = "c".repeat(64);
  for (const id of [a, b, c])
    await state.call("register", {
      id,
      expires: 999999,
      metadata: { device: "iPhone" },
    });
  let view = await state.call("view", { id: a });
  assert.equal(view.sessions.length, 3);
  assert.equal(view.sessions.filter((s) => s.current).length, 1);
  assert.equal(
    (await state.call("revoke", { id: "d".repeat(64), others: true })).active,
    false,
  );
  await state.call("revoke", { id: a, target: b });
  assert.equal((await state.call("check", { id: b })).active, false);
  assert.equal((await state.call("check", { id: c })).active, true);
  await state.call("revoke", { id: a, others: true });
  assert.equal((await state.call("check", { id: c })).active, false);
  assert.equal((await state.call("check", { id: a })).active, true);
  assert.equal(
    (await state.call("register", { id: b, expires: 999999, migrated: true }))
      .active,
    false,
    "dormant old sessions cannot re-enroll after revoke-all",
  );
  for (let i = 0; i < 60; i++)
    await state.call("register", {
      id: i.toString(16).padStart(64, "0"),
      expires: 999999,
    });
  assert.equal((await state.read()).sessions.length, 50);
});
test("foreground activity writes are throttled, alarms do not extend activity, preferences persist separately from notebooks", async () => {
  const f = fixture(),
    id = "a".repeat(64);
  await f.state.call("register", { id, expires: 2000000 });
  await f.state.call("check", { id, expires: 3000000 });
  assert.equal(f.writes(), 1);
  f.setNow(400000);
  await f.state.call("check", { id, background: true, expires: 3000000 });
  assert.equal(f.writes(), 1);
  await f.state.call("check", { id, expires: 3000000 });
  assert.equal(f.writes(), 2);
  assert.equal(
    (await f.state.call("view", { id })).sessions[0].lastActive,
    400000,
  );
  assert.equal((await f.state.call("view", { id })).showWeekends, false);
  await f.state.call("preferences", { id, showWeekends: true });
  assert.equal((await f.state.call("view", { id })).showWeekends, true);
  await assert.rejects(
    f.state.call("preferences", { id, showWeekends: "true" }),
  );
  f.setNow(3000001);
  assert.equal((await f.state.call("check", { id })).active, false);
});
test("device hints are approximate and trusted geo stores no raw IP, complete agent or coordinates", () => {
  assert.equal(
    deviceInfo(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15 Safari/604.1",
    ).os,
    "iOS",
  );
  assert.equal(
    deviceInfo(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X) Version/18 Mobile/15 Safari/605",
    ).device,
    "iPad",
  );
  const metadata = requestMetadata({
    headers: new Headers({
      "User-Agent": "Windows Chrome/123",
      "CF-Connecting-IP": "192.0.2.1",
      "X-vToday-Metadata": "forged",
    }),
    cf: { city: "Example", country: "UA", latitude: 12, longitude: 45 },
  });
  assert.equal(metadata.city, "Example");
  assert.equal(metadata.browser, "Chrome");
  assert.ok(!JSON.stringify(metadata).includes("192.0.2.1"));
  assert.equal(metadata.latitude, undefined);
});
test("calendar hides weekends by default without touching lessons and can expose a specific weekend push destination", () => {
  const model = {
    days: Array.from({ length: 7 }, (_, i) => ({
      date: `2026-10-${12 + i}`,
      lessons: [{ personal: true }],
    })),
  };
  assert.equal(calendarDays(model).length, 5);
  assert.equal(calendarDays(model, true).length, 7);
  assert.equal(calendarDays(model, false, "2026-10-17").length, 6);
  assert.equal(model.days[5].lessons.length, 1);
});

test("desktop iPad hints correct an existing session without changing identity or activity", async () => {
  const f = fixture(),
    id = "2".repeat(64);
  const ua =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15";
  const base = deviceInfo(ua);
  assert.equal(base.os, "macOS");
  const metadata = requestMetadata({
    headers: new Headers({ "User-Agent": ua, "X-vToday-Display": "pwa-ipad" }),
  });
  assert.equal(metadata.device, "iPad");
  assert.equal(metadata.os, "iPadOS");
  assert.equal(metadata.engine, "WebKit");
  assert.equal(metadata.osVersion, "");
  assert.equal(metadata.browserVersion, "26.1");
  await f.state.call("register", {
    id,
    expires: 999999,
    metadata: { device: "Комп’ютер", os: "macOS", city: "Test" },
  });
  f.setNow(3000);
  await f.state.call("check", { id, metadata, background: true });
  assert.equal(f.writes(), 1);
  await f.state.call("check", { id, metadata });
  await f.state.call("check", { id, metadata });
  await f.state.call("check", { id, metadata: base });
  assert.equal(f.writes(), 2);
  const [s] = (await f.state.call("view", { id })).sessions;
  assert.equal(s.device, "iPad");
  assert.equal(s.launchMode, "pwa");
  assert.equal(s.city, "Test");
  assert.equal(s.expires, 999999);
  assert.equal(s.lastActive, 1000);
  assert.equal(s.id, id);
  await f.state.call("check", { id, metadata: deviceInfo(ua, "browser-ipad") });
  assert.equal(
    (await f.state.call("view", { id })).sessions[0].launchMode,
    "browser",
  );
});
test("engine and versions distinguish frozen tokens, browser brands and platforms", () => {
  const chrome = deviceInfo(
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36",
    "browser-ipad",
  );
  assert.equal(chrome.engine, "Chromium / Blink");
  assert.equal(chrome.browserVersion, "140");
  assert.equal(chrome.osVersion, "");
  assert.equal(chrome.device, "Телефон");
  assert.equal(
    deviceInfo("Android 15; Tablet Chrome/130.0.0.0").osVersion,
    "15",
  );
  const ios = deviceInfo(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 FxiOS/142.0 Mobile/15 Safari/605.1.15",
    "pwa",
  );
  assert.equal(ios.engine, "WebKit");
  assert.equal(ios.osVersion, "");
  assert.equal(ios.browser, "Firefox");
  assert.equal(
    deviceInfo("Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/135.0")
      .engine,
    "Gecko",
  );
  assert.equal(deviceInfo("unknown", "forged").launchMode, "");
  assert.equal(deviceInfo().browserVersion, "");
});
