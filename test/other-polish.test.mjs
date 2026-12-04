import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { messageUploadField } from "../web/messenger.js";
import { renderOtherSection, calendarEventTone } from "../web/other.js";
import { hasDraft } from "../web/experience.js";
import { todayISO } from "../web/ui.js";
import { parseOther } from "../src/other-view.mjs";
import { parseMessages } from "../src/messages.mjs";
import { Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { otherSources } from "./other-fixtures.mjs";
const fields = [
  { type: "file", name: "files", multiple: true },
  { type: "file", name: "images", accept: "image/*", multiple: true },
  { type: "file", name: "videos", accept: "video/*", multiple: true },
  { type: "file", name: "audios", accept: "audio/*", multiple: true },
];
const options = (path) => ({
  url: "https://school-today.com" + path,
  resources: new Resources(new SchoolClient()),
  ownPupil: "101",
});
async function dom(run) {
  const window = new Window(),
    keys = ["window", "document", "File", "FormData", "requestAnimationFrame"],
    saved = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  window.Element.prototype.animate = undefined;
  Object.assign(globalThis, {
    window,
    document: window.document,
    File: window.File,
    FormData: window.FormData,
    requestAnimationFrame: (cb) => queueMicrotask(cb),
  });
  try {
    await run(window);
  } finally {
    Object.assign(globalThis, saved);
    window.happyDOM.abort();
  }
}
test("one native picker routes all available file categories to offered source fields and respects per-field constraints", () => {
  for (const [type, name, expected] of [
    ["image/jpeg", "photo.jpg", "images"],
    ["video/mp4", "clip.mp4", "videos"],
    ["audio/mpeg", "sound.mp3", "audios"],
    ["application/pdf", "book.pdf", "files"],
    ["", "archive.zip", "files"],
  ])
    assert.equal(messageUploadField(fields, { type, name }).name, expected);
  assert.equal(
    messageUploadField(
      [{ type: "file", name: "document", accept: ".pdf", multiple: false }],
      { name: "BOOK.PDF", type: "" },
    ).name,
    "document",
  );
  assert.equal(
    messageUploadField(
      [{ type: "file", name: "document", accept: ".pdf", multiple: false }],
      { name: "book.pdf", type: "application/pdf" },
      [{ field: "document" }],
    ),
    undefined,
  );
  assert.equal(
    messageUploadField([{ type: "file", name: "images", accept: "image/*" }], {
      name: "book.pdf",
      type: "application/pdf",
    }),
    undefined,
  );
});
test("paperclip opens the same native picker synchronously, cancellation adds nothing, and attachment-only drafts and send previews survive", () =>
  dom(async (w) => {
    let reads = 0,
      picks = 0;
    const previews = [];
    const model = parseMessages(otherSources.messages, options("/Messages"));
    const root = renderOtherSection(
      model,
      {
        section: () => {},
        readResource: async () => {
          reads++;
          return {
            tree: [
              {
                type: "form",
                id: "synthetic-compose",
                method: "POST",
                fields,
                buttons: [],
              },
            ],
          };
        },
        preview: async (...args) => previews.push(args),
      },
      { type: "resource" },
    );
    document.body.append(root);
    const picker = root.querySelector("input[type=file]"),
      clip = root.querySelector('[aria-label="Додати вкладення"]');
    picker.click = () => picks++;
    for (let i = 0; i < 5; i++) clip.click();
    assert.equal(picks, 5);
    assert.equal(root.querySelectorAll("input[type=file]").length, 1);
    assert.equal(root.querySelector(".chat-attachment-options"), null);
    let chosen = [];
    Object.defineProperty(picker, "files", {
      configurable: true,
      get: () => chosen,
    });
    picker.dispatchEvent(new w.Event("change"));
    assert.equal(root.querySelectorAll(".chat-file-chip").length, 0);
    chosen = [new w.File(["synthetic"], "example.txt", { type: "text/plain" })];
    picker.dispatchEvent(new w.Event("change"));
    assert.equal(root.querySelectorAll(".chat-file-chip").length, 1);
    assert.equal(hasDraft(root), true);
    chosen = [];
    picker.dispatchEvent(new w.Event("change"));
    assert.equal(root.querySelectorAll(".chat-file-chip").length, 1);
    root.querySelector(".chat-send").click();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    assert.equal(reads, 1);
    assert.equal(previews.length, 1);
    assert.equal(previews[0][2][0].field, "files");
    assert.equal(previews[0][2][0].file.name, "example.txt");
    assert.equal(root.querySelectorAll(".chat-file-chip").length, 0);
    assert.equal(hasDraft(root), true);
    root.querySelector('[aria-label="Прибрати локальне повідомлення"]').click();
    assert.equal(hasDraft(root), false);
  }));
test("empty chat history has a dedicated centered state without changing nonempty conversations", () =>
  dom(() => {
    const model = parseMessages(otherSources.messages, options("/Messages"));
    model.messages = [];
    model.loadMoreId = null;
    const root = renderOtherSection(
      model,
      { section: () => {} },
      { type: "resource" },
    );
    assert.ok(root.querySelector(".chat-history.chat-empty"));
    assert.match(
      root.querySelector(".chat-stream").textContent,
      /Повідомлень поки немає/,
    );
  }));
test("calendar keeps native month pages, selected dates and real inclusive/exclusive event boundaries", () =>
  dom(() => {
    const month = todayISO().slice(0, 7),
      events = [
        {
          subject: "д.н. Учень із прикладу",
          start: month + "-05",
          end: month + "-06",
          isFullDay: true,
        },
        {
          subject: "Канікули",
          start: month + "-12",
          end: month + "-17",
          isFullDay: true,
          isHoliday: true,
        },
      ];
    const root = renderOtherSection(
      { kind: "calendar", events, classes: [] },
      { calendarClass: () => {} },
    );
    assert.equal(root.querySelectorAll(".week-page").length, 9);
    const page = root.querySelector('[data-week="' + month + '-01"]');
    assert.ok(
      page.querySelector('[data-day="' + month + '-05"].event-birthday'),
    );
    assert.equal(
      page.querySelector('[data-day="' + month + '-05"].event-range'),
      null,
    );
    assert.ok(
      page.querySelector('[data-day="' + month + '-16"].range-holiday'),
    );
    assert.equal(
      page.querySelector('[data-day="' + month + '-17"].range-holiday'),
      null,
    );
    const day = page.querySelector('[data-day="' + month + '-15"]');
    day.click();
    assert.equal(day.getAttribute("aria-pressed"), "true");
    assert.equal(calendarEventTone({ subject: "Зустріч", type: 999 }), "event");
  }));
test("courses start as compact names, drill into complete source metadata and restore the searchable list", () =>
  dom(async () => {
    const calls = [],
      model = parseOther(otherSources.courses, options("/Course")),
      root = renderOtherSection(
        model,
        {
          section: () => {},
          resource: (id) => calls.push(id),
          readResource: async () => ({
            kind: "course",
            chapters: [{ id: "chapter", label: "Розділ 1" }],
          }),
        },
        { type: "section" },
      );
    document.body.append(root);
    assert.equal(root.querySelector(".other-record"), null);
    assert.equal(root.querySelectorAll(".course-row").length, 1);
    root.querySelector(".course-row").click();
    assert.equal(calls.length, 0);
    assert.ok(root.querySelector(".other-record"));
    assert.match(root.textContent, /Розділи/);
    await new Promise((resolve) => setImmediate(resolve));
    root.querySelector(".course-section-row").click();
    assert.equal(calls.length, 1);
    root.localBack();
    assert.equal(root.querySelector(".other-record"), null);
    const search = root.querySelector("input[type=search]");
    search.value = "нічого";
    search.dispatchEvent(new window.Event("input"));
    assert.equal(root.querySelectorAll(".course-row").length, 0);
    search.value = "";
    search.dispatchEvent(new window.Event("input"));
    assert.equal(root.querySelectorAll(".course-row").length, 1);
  }));
