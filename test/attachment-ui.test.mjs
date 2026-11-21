import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createAttachments } from "../web/attachments.js";
async function browser(work) {
  const window = new Window(),
    before = { document: globalThis.document, window: globalThis.window };
  globalThis.document = window.document;
  globalThis.window = window;
  try {
    await work(window.document);
  } finally {
    globalThis.document = before.document;
    globalThis.window = before.window;
    await window.happyDOM.close();
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
test("unknown and confirmed-empty attachment manifests never add an empty diary control", () =>
  browser(async (document) => {
    let release,
      calls = 0;
    const service = createAttachments({
      api: () => {
        calls++;
        return new Promise((r) => (release = r));
      },
      getScope: () => "alpha",
      online: () => true,
    });
    const lesson = {
      homeworkAttachments: ["teacher"],
      homework: { tree: [{ type: "text", value: "Вправа" }] },
    };
    const compact = service.renderDiscovery(lesson, "date:lesson");
    document.body.append(compact);
    compact.autoLoad();
    await settle();
    assert.equal(compact.hidden, true);
    assert.equal(compact.textContent, "");
    release({ value: { files: [] }, updatedAt: new Date().toISOString() });
    await settle();
    assert.equal(compact.hidden, true);
    assert.equal(compact.textContent, "");
    compact.autoLoad();
    await settle();
    assert.equal(calls, 1);
    service.clear();
  }));
test("metadata fills a compact count automatically while detail exposes documents without extra clicks", () =>
  browser(async (document) => {
    const file = {
      id: "file",
      cacheKey: "stable",
      filename: "task.pdf",
      mediaType: "pdf",
      label: "Файл",
    };
    let calls = 0;
    const service = createAttachments({
      api: async () => {
        calls++;
        return {
          value: { files: [file] },
          updatedAt: new Date().toISOString(),
        };
      },
      getScope: () => "alpha",
      online: () => true,
    });
    const lesson = { homeworkAttachments: ["teacher"], homework: { tree: [] } };
    let opened = 0;
    const compact = service.renderDiscovery(lesson, "date:lesson", {
      open: () => opened++,
    });
    document.body.append(compact);
    compact.autoLoad();
    await settle();
    assert.equal(compact.hidden, false);
    assert.match(compact.textContent, /1 вкладення/);
    assert.equal(compact.querySelectorAll(".homework-file").length, 0);
    compact.querySelector("button").click();
    assert.equal(opened, 1);
    const detail = service.renderDiscovery(lesson, "date:lesson", {
      detail: true,
    });
    document.body.append(detail);
    service.mount(document.body, { detail: true });
    await settle();
    assert.equal(detail.querySelectorAll(".homework-file-control").length, 1);
    assert.equal(calls, 1);
    service.clear();
  }));
test("manifest failures remain distinguishable from absence and late results never cross account boundaries", () =>
  browser(async (document) => {
    let scope = "alpha",
      release;
    const service = createAttachments({
      api: () => new Promise((r) => (release = r)),
      getScope: () => scope,
      online: () => true,
    });
    const lesson = { homeworkAttachments: ["teacher"], homework: { tree: [] } },
      old = service.renderDiscovery(lesson, "old");
    document.body.append(old);
    old.autoLoad();
    await settle();
    scope = "beta";
    service.clear();
    release({ value: { files: [{ id: "secret", mediaType: "pdf" }] } });
    await settle();
    assert.equal(old.hidden, true);
    assert.equal(old.textContent, "");
    const failed = createAttachments({
      api: async () => {
        throw { code: "attachment-unavailable" };
      },
      getScope: () => "beta",
      online: () => true,
    });
    const detail = failed.renderDiscovery(lesson, "new", { detail: true });
    document.body.append(detail);
    failed.mount(document.body, { detail: true });
    await settle();
    assert.equal(detail.hidden, false);
    assert.match(detail.textContent, /недоступний/);
    assert.doesNotMatch(detail.textContent, /вкладень немає/i);
    failed.clear();
    service.clear();
  }));
