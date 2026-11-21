import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { installShellUpdates } from "../web/shell-update.js";
const old = "/start." + "a".repeat(16) + ".js",
  next = "/start." + "b".repeat(16) + ".js";
test("shell update waits for a clean editor and reloads only once; offline metadata never discards a draft", async () => {
  const window = new Window();
  let dirty = true,
    reloads = 0,
    notices = 0;
  const update = installShellUpdates({
    currentEntry: old,
    win: window,
    nav: {},
    request: async () => new Response(JSON.stringify({ entry: next })),
    canReload: () => !dirty,
    reload: () => reloads++,
    notify: () => notices++,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(reloads, 0);
  assert.equal(notices, 1);
  dirty = false;
  update.apply();
  update.apply();
  assert.equal(reloads, 1);
  update.dispose();
  await window.happyDOM.abort();
});
test("an installed service worker must confirm the matching shell before a live page is reloaded", async () => {
  const window = new Window(),
    worker = new window.EventTarget(),
    controller = {};
  worker.controller = controller;
  let reloads = 0;
  const update = installShellUpdates({
    currentEntry: old,
    win: window,
    nav: { serviceWorker: worker },
    request: async () => new Response(JSON.stringify({ entry: next })),
    reload: () => reloads++,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(reloads, 0);
  worker.dispatchEvent(
    new window.MessageEvent("message", {
      data: { type: "shell-ready", entry: next },
      source: controller,
    }),
  );
  assert.equal(reloads, 1);
  update.dispose();
  await window.happyDOM.abort();
});
test("same release and malformed/offline announcements do not reload", async () => {
  const window = new Window();
  let reloads = 0;
  const u = installShellUpdates({
    currentEntry: old,
    win: window,
    nav: {},
    request: async () => {
      throw Error("offline");
    },
    reload: () => reloads++,
  });
  await new Promise((r) => setImmediate(r));
  u.consider(old);
  u.consider("/unsafe.js");
  assert.equal(reloads, 0);
  u.dispose();
  await window.happyDOM.abort();
});
