import assert from "node:assert/strict";
import test from "node:test";
import { settingsChannel } from "../web/settings-sync.js";

const state = (a, b) => ({ available: true, values: { a, b } });
const turn = () => new Promise((resolve) => setImmediate(resolve));
function harness() {
  const reads = [],
    writes = [],
    saved = [],
    ui = [];
  let signedIn = true;
  const store = settingsChannel({
    active: () => signedIn,
    values: (s) => s.values,
    read() {
      const r = Promise.withResolvers();
      reads.push(r);
      return r.promise;
    },
    write(changes, selected) {
      const w = Promise.withResolvers();
      writes.push({ ...w, changes, selected });
      return w.promise;
    },
    persist: (s) => saved.push(s),
  });
  store.replace(state(false, true));
  store.watch((s) => ui.push(s));
  return {
    store,
    ui,
    writes,
    reads,
    saved,
    signOut: () => {
      signedIn = false;
    },
  };
}
test("cache renders before GET and a late read never overrides newer switches", async () => {
  const { store, ui, writes, reads, saved } = harness();
  assert.deepEqual(ui.at(-1).selected, { a: false, b: true });
  store.change("a", true);
  store.change("b", false);
  store.change("a", false);
  assert.equal(writes.length, 1);
  assert.equal(saved.length, 1);
  assert.deepEqual(ui.at(-1).selected, { a: false, b: false });
  writes[0].resolve(state(true, true));
  await turn();
  assert.deepEqual(ui.at(-1).selected, { a: false, b: false });
  assert.deepEqual(writes[1].changes, { a: false, b: false });
  writes[1].resolve(state(false, false));
  await turn();
  reads[0].resolve(state(true, true));
  await turn();
  assert.equal(store.saving, false);
  assert.deepEqual(saved.at(-1), { a: false, b: false });
  assert.deepEqual(ui.at(-1).selected, saved.at(-1));
});
test("rapid flips coalesce and failed optimistic changes are not persisted", async () => {
  const { store, writes, saved, ui } = harness();
  store.change("a", true);
  store.change("a", false);
  store.change("a", true);
  writes[0].resolve(state(true, true));
  await turn();
  assert.equal(writes.length, 1);
  store.change("a", false);
  store.change("b", false);
  writes[1].reject(new Error("offline"));
  await turn();
  assert.deepEqual(writes[2].selected, { a: true, b: false });
  writes[2].reject(new Error("offline"));
  await turn();
  assert.equal(store.saving, false);
  assert.deepEqual(saved, [
    { a: false, b: true },
    { a: true, b: true },
  ]);
  assert.deepEqual(ui.at(-1).selected, saved.at(-1));
  assert.match(ui.at(-1).error, /Не вдалося/);
});
test("old account responses cannot issue queued writes, update the UI or seed offline data", async () => {
  const { store, ui, writes, reads, saved, signOut } = harness();
  store.change("a", true);
  store.change("b", false);
  const before = ui.length;
  signOut();
  reads[0].resolve(state(false, false));
  writes[0].resolve(state(true, true));
  await turn();
  store.change("b", true);
  await store.refresh();
  assert.equal(ui.length, before);
  assert.equal(writes.length, 1);
  assert.equal(reads.length, 1);
  assert.equal(saved.length, 1);
});
test("an interrupted read and subscription operations do not restore an old binding", async () => {
  const { store, ui, reads, writes } = harness();
  store.lock(true);
  store.change("a", true);
  await store.refresh();
  assert.equal(reads.length, 1);
  assert.equal(writes.length, 0);
  store.replace(state(true, false));
  store.lock(false);
  reads[0].resolve(state(false, true));
  await turn();
  assert.deepEqual(ui.at(-1).selected, { a: true, b: false });
});
test("a new category selection supersedes a failed pause as a whole", async () => {
  const { store, writes, ui } = harness();
  store.changeMany({ a: false, b: false });
  store.changeMany({ a: true, b: false });
  writes[0].reject(new Error("offline"));
  await turn();
  assert.deepEqual(writes[1].selected, { a: true, b: false });
  writes[1].resolve(state(true, false));
  await turn();
  assert.equal(ui.at(-1).error, "");
  assert.deepEqual(ui.at(-1).selected, { a: true, b: false });
});

test("resuming from onboarding only confirms a matching, active account response", async () => {
  const { store, writes, signOut } = harness();
  const resume = () => store.changeMany({ a: true, b: true });
  const partial = resume();
  writes[0].resolve(state(true, false));
  assert.equal(await partial, undefined);
  const complete = resume();
  writes[1].resolve(state(true, true));
  assert.deepEqual(await complete, state(true, true));
  const stale = resume();
  signOut();
  writes[2].resolve(state(true, true));
  assert.equal(await stale, undefined);
});
