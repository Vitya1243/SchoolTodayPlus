import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { Features } from "../src/features.mjs";
import { Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Cache } from "../src/cache.mjs";
import { parseOther } from "../src/other-view.mjs";
import { parseMessages } from "../src/messages.mjs";
import {
  otherSectionState,
  isHiddenSection,
} from "../web/other-availability.js";
import { renderOtherSection } from "../web/other.js";
import { renderOther, defaultValues } from "../web/ui.js";
import { otherSources } from "./other-fixtures.mjs";
import { SECTIONS } from "../src/policy.mjs";
function options(path) {
  return {
    url: "https://school-today.com" + path,
    resources: new Resources(new SchoolClient()),
    ownPupil: "101",
  };
}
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
    requestAnimationFrame: (cb) => cb(),
  });
  try {
    await run(window);
  } finally {
    Object.assign(globalThis, saved);
    window.happyDOM.abort();
  }
}
test("historical report year never carries a prior enrolment's pupil/class IDs", async () => {
  const calls = [],
    client = new SchoolClient({
      fetchImpl: async (url) => {
        calls.push(url);
        assert.equal(url.searchParams.has("PupilID"), false);
        assert.equal(url.searchParams.has("ClassID"), false);
        assert.equal(url.searchParams.get("SchoolYearID"), "2025");
        return new Response(
          otherSources.timesheet
            .replace('value="2026" selected', 'value="2026"')
            .replace('value="2025"', 'value="2025" selected'),
          { headers: { "content-type": "text/html" } },
        );
      },
    });
  client.ownPupil = "101";
  const resources = new Resources(client),
    s = { client, resources, cache: new Cache() },
    features = new Features({ persist: async () => {} }),
    model = parseOther(otherSources.timesheet, {
      url: "https://school-today.com/PupilTimesheet?schoolYearId=2026&ClassID=1&PupilID=101",
      resources,
      ownPupil: "101",
    });
  const form = model.filters[0],
    result = await features.filter(s, form.id, {
      ...defaultValues(form),
      SchoolYearID: "2025",
    });
  assert.equal(calls.length, 1);
  assert.equal(
    result.value.filters[0].fields
      .find((f) => f.name === "SchoolYearID")
      .options.find((o) => o.selected).value,
    "2025",
  );
  await assert.rejects(
    () => features.filter(s, form.id, { SchoolYearID: "unoffered" }),
    (e) => e.code === "filter-value-not-offered",
  );
  assert.equal(calls.length, 1);
});
test("a report for a different year is rejected instead of mislabelled", async () => {
  const client = new SchoolClient({
      fetchImpl: async () =>
        new Response(otherSources.timesheet, {
          headers: { "content-type": "text/html" },
        }),
    }),
    resources = new Resources(client),
    features = new Features({ persist: async () => {} });
  await assert.rejects(
    () =>
      features.document(
        { client, resources },
        "/PupilTimesheet?SchoolYearID=2025",
      ),
    (e) => e.code === "source-report-year-unexpected",
  );
});
test("empty sections need a complete contract, and errors, filters, zero points and unknown markup stay visible", () => {
  assert.equal(
    otherSectionState({ kind: "workshops", data: { workshopSelects: [] } }),
    "empty",
  );
  assert.equal(
    otherSectionState({
      kind: "collection",
      section: "polls",
      groups: [{ rows: [] }],
      filters: [],
    }),
    "empty",
  );
  assert.equal(
    otherSectionState({
      kind: "collection",
      section: "points",
      groups: [{ rows: [{ cells: [] }] }],
      filters: [],
    }),
    "nonempty",
  );
  for (const model of [
    null,
    { kind: "other-document" },
    {
      kind: "collection",
      section: "meals",
      groups: [{ rows: [] }],
      filters: [{}],
    },
    { kind: "collection", section: "polls", groups: [], filters: [] },
  ])
    assert.equal(otherSectionState(model), "unknown");
  assert.equal(isHiddenSection({ state: "empty", at: 1000 }, 2000), true);
  assert.equal(isHiddenSection({ state: "unknown", at: 1000 }, 2000), false);
  assert.equal(
    isHiddenSection({ state: "empty", at: 1000 }, 1000 + 86400_000),
    false,
  );
});
test("hidden menu entries remain accessible and return immediately when data or an error arrives", () =>
  dom(() => {
    const records = { workshops: { state: "empty", at: Date.now() } },
      menu = renderOther(
        SECTIONS.map((s) => ({ ...s, available: true })),
        { section: () => {}, otherAvailability: () => records },
      );
    assert.equal(menu.querySelectorAll(".other-hidden .menu-row").length, 1);
    assert.equal(menu.querySelectorAll(".menu-row").length, 15);
    assert.equal(menu.textContent.includes("Домашні завдання"), false);
    records.workshops = { state: "nonempty", at: Date.now() };
    menu.refreshAvailability();
    assert.equal(menu.querySelector(".other-hidden"), null);
    records.workshops = { state: "unknown", at: Date.now() };
    menu.refreshAvailability();
    assert.equal(menu.querySelector(".other-hidden"), null);
  }));
test("reports open from an offered year into a compact subject/mark list", () =>
  dom(() => {
    const model = parseOther(
        otherSources.timesheet,
        options("/PupilTimesheet"),
      ),
      view = renderOtherSection(
        model,
        { filter: () => {} },
        { type: "section" },
      );
    document.body.append(view);
    assert.equal(view.querySelectorAll(".report-row").length, 0);
    view.querySelector(".menu-row").click();
    assert.equal(view.querySelectorAll(".report-row").length, 0);
    view.querySelector(".menu-row").click();
    assert.equal(view.querySelectorAll(".report-row").length, 3);
    assert.match(view.textContent, /Математика/);
    assert.match(view.textContent, /11/);
    assert.equal(view.querySelector(".other-record"), null);
    assert.equal(view.localBack(), true);
    assert.equal(view.querySelector(".report-list"), null);
  }));
test("messenger orders real native message IDs, preserves direction, and only prepares a send after explicit action", () =>
  dom(async (window) => {
    const native =
      '<main><div class="active"><div class="divRecipient" data-url="/Messages?senderID=101&recipientID=456">Вчитель із прикладу</div></div><table id="MessageTable"><tbody><tr data-message-id="22" data-user="Учень"><td><div class="message-container outgoing"><div class="message-content">Друге повідомлення</div><small class="text-muted">12.10.2026, 10:02</small><button class="reply-btn">Відповісти</button></div></td></tr><tr data-message-id="21" data-user="Вчитель"><td><div class="message-container incoming"><div class="message-content">Перше повідомлення</div><small class="text-muted">12.10.2026, 10:01</small></div></td></tr></tbody></table></main><div id="sendMessageModal"><input id="senderID" value="101"><input id="recipientID" value="456"><button id="btnSend"></button></div>';
    const model = parseMessages(native, options("/Messages")),
      calls = [],
      view = renderOtherSection(
        model,
        { preview: async (...args) => calls.push(args), section: () => {} },
        { type: "resource" },
      );
    document.body.append(view);
    assert.deepEqual(
      [...view.querySelectorAll(".chat-bubble")].map(
        (n) => n.dataset.messageKey,
      ),
      ["21", "22"],
    );
    assert.equal(view.querySelectorAll(".chat-bubble.outgoing").length, 1);
    assert.equal(model.messages[0].date, "12.10.2026, 10:02");
    assert.equal(calls.length, 0);
    assert.ok(view.querySelector(".chat-send").disabled);
    const entry = view.querySelector("textarea");
    entry.value = "Синтетична відповідь";
    entry.dispatchEvent(new window.Event("input"));
    view.querySelector(".chat-send").click();
    await Promise.resolve();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].Message, "Синтетична відповідь");
    assert.equal(view.querySelector("form").dataset.operation, "write");
  }));
