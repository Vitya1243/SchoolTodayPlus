import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { parseOther } from "../src/other-view.mjs";
import { Resources, parseDocument } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Features } from "../src/features.mjs";
import { Cache } from "../src/cache.mjs";
import { readUrl } from "../src/policy.mjs";
import { otherSectionState } from "../web/other-availability.js";
import { renderOtherSection } from "../web/other.js";
import { otherSources } from "./other-fixtures.mjs";
const options = (path) => ({
  url: "https://school-today.com" + path,
  resources: new Resources(new SchoolClient()),
  ownPupil: "101",
});
const table = (headers, values) =>
  `<main><table id="datatable"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody><tr>${values.map((v) => `<td>${v}</td>`).join("")}</tr></tbody></table></main>`;
test("default section availability uses actual food, points, news and report content; a filtered result cannot hide the menu", () => {
  for (const [path, html] of [
    [
      "/PupilPoints",
      table(
        ["Учень", "Academic success", "Кількість балів", ""],
        [
          "Учень із прикладу",
          "0",
          "0",
          '<button data-url="/PupilPoints/History?pupilID=101">Деталі</button>',
        ],
      ),
    ],
    [
      "/MenuPupilOverview/PupilOverview",
      table(
        ["Учень", "Понеділок", "Вівторок", ""],
        ["Учень із прикладу", "Не вказано", "", ""],
      ),
    ],
    [
      "/SchoolNews",
      '<main><table id="datatable"><thead><tr><th>Назва</th></tr></thead><tbody></tbody></table></main>',
    ],
    [
      "/PupilEvaluation",
      '<main><form method="post"><input name="ReportID" type="hidden" value="0"><label>Статус</label><input disabled value="Ні"></form></main>',
    ],
  ]) {
    const model = parseOther(html, options(path));
    assert.equal(model.contentState, "empty", path);
    assert.equal(
      otherSectionState({ ...model, availabilityBasis: "section" }),
      "empty",
      path,
    );
    assert.notEqual(
      otherSectionState(model),
      "empty",
      path + " explicit filter remains visible",
    );
  }
  const points = parseOther(
    table(
      ["Учень", "Academic success", "Кількість балів", ""],
      ["Приклад", "5", "5", ""],
    ),
    options("/PupilPoints"),
  );
  assert.equal(points.contentState, "nonempty");
  const photoMenu = parseOther(
    table(
      ["Учень", "Понеділок", ""],
      ["Приклад", '<img src="/images/menu.png" alt="Меню">', ""],
    ),
    options("/MenuPupilOverview/PupilOverview"),
  );
  assert.equal(photoMenu.contentState, "nonempty");
  assert.equal(
    otherSectionState({
      ...points,
      availabilityBasis: "section",
      sourceUnavailable: true,
    }),
    "unknown",
  );
});
test("achievement content inside a teacher POST form is retained read-only, and unknown markup does not prove absence", () => {
  const model = parseOther(
    '<main><form method="post" action="/PupilEvaluation/Save"><input type="hidden" name="ReportID" value="123"><h2>Математика</h2><input disabled value="11"><textarea name="PedagogicalDecision">Переведено до наступного класу</textarea><button>Зберегти</button></form></main>',
    options("/PupilEvaluation"),
  );
  assert.match(JSON.stringify(model.content), /11/);
  assert.match(JSON.stringify(model.content), /Переведено/);
  assert.equal(JSON.stringify(model.content).includes('"type":"form"'), false);
  assert.equal(
    otherSectionState({ ...model, availabilityBasis: "section" }),
    "unknown",
  );
  const unknown = parseOther(
    '<main><form method="post"><p>Невідома нова структура</p></form></main>',
    options("/PupilEvaluation"),
  );
  assert.notEqual(unknown.contentState, "empty");
});
test("the new library catalogue allows only its exact paging reads", () => {
  const catalogue = "/ElectronicLibrary/List";
  assert.equal(readUrl(catalogue).search, "");
  assert.equal(readUrl(catalogue + "?page=2").search, "?page=2");
  for (const query of [
    "?page=0",
    "?page=25",
    "?page=2&page=3",
    "?page=2&folder=class",
    "?q=book",
  ])
    assert.throws(() => readUrl(catalogue + query));
});
test("only exact report generation/status/file contracts pass the source read gate", () => {
  for (const path of [
    "/Report/PupilTimesheetExport?pupilID=101&yearID=2025&convertToPdf=true",
    "/Report/ClassPupilEvaluationExport?pupilID=101&schoolYearID=2025&schoolPeriodID=2&classID=1&convertToPdf=true",
    "/Report/GetExportStatus?id=synthetic-job",
    "/Report/GetReport?id=synthetic-job",
  ])
    assert.ok(readUrl(path));
  for (const path of [
    "/Report/GetReport?id=a&id=b",
    "/Report/PupilTimesheetExport?pupilID=101&yearID=1&delete=true",
    "/Report/UnknownExport?pupilID=101",
    "/Report/GetExportStatus?id=https://example.invalid/",
  ])
    assert.throws(() => readUrl(path));
});
test("reports start only on explicit resource read, poll uncached progress and register a private file without School writes", async () => {
  let starts = 0,
    polls = 0,
    writes = 0;
  const client = new SchoolClient({
    fetchImpl: async (url, options) => {
      if (options.method !== "GET") writes++;
      if (url.pathname.endsWith("PupilTimesheetExport")) {
        starts++;
        return Response.json("synthetic-job");
      }
      polls++;
      return Response.json({
        progressType: polls === 1 ? 1 : 2,
        percentage: polls === 1 ? 30 : 100,
        hasError: false,
      });
    },
  });
  client.ownPupil = "101";
  const resources = new Resources(client),
    s = { client, resources, cache: new Cache() },
    features = new Features({ persist: async () => {} });
  const doc = parseDocument(
    '<main><a class="button-report" data-url="/Report/PupilTimesheetExport?pupilID=101&yearID=2025&convertToPdf=true">PDF</a></main>',
    { url: "https://school-today.com/PupilTimesheet", resources },
  );
  const link = doc.tree[0];
  assert.equal(starts, 0);
  assert.equal(link.kind, "report");
  const start = await features.resource(s, link.id);
  await features.resource(s, link.id);
  assert.equal(starts, 1);
  const first = await features.resource(s, start.value.nextId),
    second = await features.resource(s, start.value.nextId);
  assert.equal(first.value.percentage, 30);
  assert.equal(second.value.file.mediaType, "pdf");
  assert.equal(resources.get(second.value.file.id).kind, "file");
  assert.equal(polls, 2);
  assert.equal(writes, 0);
  const other = {
    client,
    resources: new Resources(client),
    cache: new Cache(),
  };
  await assert.rejects(
    () => features.resource(other, start.value.nextId),
    (e) => e.code === "source-handle-not-found",
  );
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
test("chat has one application back path, no duplicate header or Parameters disclosure, and toggles recipient notification directly", () =>
  dom(async () => {
    const { parseMessages } = await import("../src/messages.mjs"),
      calls = [];
    const model = parseMessages(otherSources.messages, options("/Messages"));
    const root = renderOtherSection(
      model,
      { section: (id) => calls.push(id) },
      { type: "resource" },
    );
    document.body.append(root);
    await Promise.resolve();
    assert.equal(root.querySelector(".chat-header"), null);
    assert.equal(root.querySelector(".chat-extra details"), null);
    const bell = root.querySelector(".chat-bell");
    assert.equal(bell.getAttribute("aria-pressed"), "false");
    bell.click();
    assert.equal(bell.getAttribute("aria-pressed"), "true");
    root.localBack();
    assert.deepEqual(calls, ["messages"]);
    const list = renderOtherSection(
      model,
      { section: (id) => calls.push(id) },
      { type: "section" },
    );
    list.localBack();
    assert.deepEqual(calls, ["messages", "other"]);
  }));
test("report year list contains only verified marks; failed and empty years are not falsely shown as reports", () =>
  dom(async () => {
    const model = parseOther(
        otherSources.timesheet,
        options("/PupilTimesheet"),
      ),
      calls = [];
    const field = model.filters[0].fields.find(
      (f) => f.name === "SchoolYearID",
    );
    field.options.push({ value: "2024", label: "2024/2025" });
    const root = renderOtherSection(
      model,
      {
        section: () => {},
        readReportYear: async (id, values) => {
          calls.push(values.SchoolYearID);
          if (values.SchoolYearID === "2024") throw Error("offline");
          return { value: { ...model, groups: [] } };
        },
      },
      { type: "section" },
    );
    document.body.append(root);
    for (let i = 0; i < 8; i++) await Promise.resolve();
    assert.deepEqual(calls, ["2025", "2024"]);
    assert.equal(root.querySelectorAll(".menu-row").length, 1);
    assert.match(root.textContent, /не вдалося перевірити/);
    root.querySelector(".menu-row").click();
    assert.equal(root.textContent.includes("Усі навчальні роки"), false);
  }));
