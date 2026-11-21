import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { renderMobile, renderLesson, updateDaybook } from "../web/mobile.js";
import { bottomNav, groups } from "../web/ui.js";
import { parseDaybook, parsePerformance } from "../src/student-view.mjs";
import { Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { SECTIONS } from "../src/policy.mjs";
import {
  daybookFixture,
  performanceFixture,
  longHomework,
} from "./student-fixtures.mjs";

function withDOM(work) {
  const window = new Window();
  const previous = globalThis.document;
  globalThis.document = window.document;
  try {
    work(window);
  } finally {
    globalThis.document = previous;
    window.happyDOM.abort();
  }
}
function options(path) {
  return {
    url: "https://school-today.com" + path,
    ownPupil: "123",
    resources: new Resources(new SchoolClient()),
  };
}
test("mobile diary preserves long homework and opens answer reader without preparing a write", () =>
  withDOM(() => {
    const calls = [];
    const model = parseDaybook(daybookFixture(), options("/PupilDaybook"));
    const view = renderMobile(
      model,
      {
        resource: (id) => calls.push(["read", id]),
        lesson: (key) => calls.push(["lesson", key]),
        preview: () => calls.push(["write"]),
        filter: () => {},
        day: () => {},
        section: () => {},
      },
      { day: "2026-10-13" },
    );
    assert.equal(view.querySelectorAll(".lesson-card").length, 3);
    assert.ok(
      view
        .querySelector(".lesson-homework")
        .textContent.includes(longHomework.trim()),
    );
    assert.equal(calls.length, 0);
    assert.equal(view.querySelector(".lesson-actions"), null);
    view.querySelector(".lesson-card").click();
    assert.deepEqual(calls, [["lesson", model.days[1].lessons[0].key]]);
    calls.length = 0;
    const panel = renderLesson(
      model.days[1].lessons[0],
      { resource: (id) => calls.push(["read", id]) },
      { detail: true },
    );
    panel.querySelector(".lesson-actions button").click();
    assert.deepEqual(calls, [["read", model.days[1].lessons[0].answer.id]]);
    assert.ok(
      panel
        .querySelector(".lesson-detail-meta")
        .textContent.includes("8:30–9:15"),
    );
    const top = view.querySelector(".diary-top");
    const weekPicker = view.querySelector(".week-picker select");
    updateDaybook(view, model, {}, "2026-10-14");
    assert.equal(view.querySelector(".diary-top"), top);
    assert.equal(view.querySelector(".week-picker select"), weekPicker);
    assert.equal(
      view.querySelector(".date-button.selected").dataset.day,
      "2026-10-14",
    );
  }));
test("personal refresh retains in-flight attachment controls only for the same lesson date and task version", () =>
  withDOM(() => {
    const model = parseDaybook(daybookFixture(), options("/PupilDaybook"));
    const actions = {
      attachment: () => {
        const node = document.createElement("span");
        node.textContent = "Файл";
        return node;
      },
      homeworkAttachments: (lesson, key) => {
        const node = document.createElement("div");
        node.className = "homework-attachments";
        node.dataset.attachmentKey =
          key + (lesson.homeworkAttachments || []).join();
        return node;
      },
    };
    const root = renderMobile(model, actions, { day: "2026-10-13" });
    const first = root.querySelector(".homework-attachments");
    const inline = root.querySelector("[data-inline-attachment-key]");
    first.textContent = "Перелік відкрито";
    updateDaybook(
      root,
      { ...model, personalMeta: { revision: 3 } },
      actions,
      "2026-10-13",
    );
    assert.equal(root.querySelector(".homework-attachments"), first);
    assert.equal(root.querySelector("[data-inline-attachment-key]"), inline);
    assert.equal(first.textContent, "Перелік відкрито");
    updateDaybook(root, model, actions, "2026-10-14");
    assert.notEqual(root.querySelector(".homework-attachments"), first);
  }));

test("background week-offer changes update navigation without replacing the date viewport", () =>
  withDOM(() => {
    const model = parseDaybook(daybookFixture(), options("/PupilDaybook"));
    const one = {
      ...model,
      weeks: model.weeks.filter((week) => week.value === model.selectedWeek),
    };
    const root = renderMobile(one, {}, { day: "2026-10-13" });
    const viewport = root.querySelector(".week-viewport");
    assert.equal(
      root.querySelector('[aria-label="Наступний тиждень"]').disabled,
      true,
    );
    updateDaybook(root, model, {}, "2026-10-13");
    assert.equal(
      root.querySelector('[aria-label="Наступний тиждень"]').disabled,
      false,
    );
    assert.equal(root.querySelector(".week-viewport"), viewport);
    assert.equal(
      root.querySelector(".date-button.selected").dataset.day,
      "2026-10-13",
    );
    updateDaybook(root, one, {}, "2026-10-13");
    assert.equal(
      root.querySelector('[aria-label="Наступний тиждень"]').disabled,
      true,
    );
  }));

test("mobile performance keeps source averages and renders untrusted grade topics as text", () =>
  withDOM(() => {
    const model = parsePerformance(
      performanceFixture(),
      options("/Diary/PupilDiary"),
    );
    const list = renderMobile(model, { subject: () => {}, filter: () => {} });
    assert.equal(list.querySelector(".subject-row strong").textContent, "8,25");
    model.subjects[0].entries[0].topic = '<img src=x onerror="synthetic()">';
    const detail = renderMobile(
      model,
      { filter: () => {} },
      { subject: model.subjects[0].key },
    );
    assert.equal(detail.querySelectorAll(".grade-entry").length, 2);
    assert.equal(detail.querySelector(".grade-value").textContent, "12");
    assert.equal(
      detail.querySelector(".grade-type").textContent,
      "Класна робота",
    );
    assert.equal(detail.querySelector(".grade-topic img"), null);
    assert.ok(
      detail.querySelector(".grade-topic").textContent.includes("<img"),
    );
  }));
test("four primary tabs and Other cover each available source section exactly once", () =>
  withDOM(() => {
    const primary = ["daybook", "diary", "profile"];
    const secondary = groups.flatMap((g) => g.ids);
    const duplicated = ["timetable", "tasks", "lessons"];
    assert.equal(
      new Set([...primary, ...secondary]).size,
      SECTIONS.length - duplicated.length,
    );
    assert.deepEqual(
      [...primary, ...secondary].sort(),
      SECTIONS.filter((s) => !duplicated.includes(s.id))
        .map((s) => s.id)
        .sort(),
    );
    const sections = SECTIONS.map((s) => ({
      ...s,
      available: s.id !== "meals",
    }));
    const nav = bottomNav(sections, { section: () => {} }, "daybook");
    assert.equal(nav.querySelectorAll("button").length, 4);
    assert.equal(
      nav.querySelector('[aria-current="page"]').dataset.primary,
      "daybook",
    );
    const view = renderMobile(
      { kind: "other" },
      { section: () => {} },
      { session: { sections } },
    );
    assert.equal(view.querySelectorAll(".menu-row").length, 14);
    assert.ok(!view.textContent.includes("Харчування"));
  }));
test("lesson and subject details share grade chips by evaluation type, without duplicated footer marks", () =>
  withDOM(() => {
    const lesson = {
      key: "synthetic",
      subject: "Предмет із прикладу",
      number: "1",
      start: "8:30",
      end: "9:15",
      teacher: "Синтетичний викладач",
      assessments: [
        { value: "10", type: "Домашнє завдання" },
        { value: "12", type: "Домашнє завдання" },
        { value: "11", type: "Тест" },
      ],
      marks: ["10", "12", "11"],
    };
    const card = renderLesson(lesson, { lesson: () => {} });
    assert.equal(
      card.querySelectorAll(".lesson-heading .grade-chip").length,
      3,
    );
    assert.equal(card.querySelector(".lesson-footer .grade-chip"), null);
    assert.equal(
      card.querySelector(".lesson-time").parentElement.className,
      "lesson-secondary",
    );
    assert.equal(
      card.querySelectorAll(".grade-chip.assessment-homework").length,
      2,
    );
    assert.equal(
      card.querySelectorAll(".grade-chip.assessment-neutral").length,
      1,
    );
    const model = parsePerformance(
      performanceFixture(),
      options("/Diary/PupilDiary"),
    );
    model.subjects[0].entries[0].type = "Домашнє завдання";
    const detail = renderMobile(
      model,
      { filter: () => {} },
      { subject: model.subjects[0].key },
    );
    assert.equal(
      detail
        .querySelector(".grade-chip")
        .classList.contains("assessment-homework"),
      true,
    );
    assert.equal(
      detail
        .querySelector(".grade-type")
        .classList.contains("assessment-homework"),
      true,
    );
    assert.equal(
      detail.querySelectorAll(".grade-date").length,
      model.subjects[0].entries.length,
    );
  }));

test("diary grade buttons have no visible type label and do not open the lesson by click or keyboard", () =>
  withDOM(() => {
    let opened = 0;
    const links = [];
    const card = renderLesson(
      {
        key: "lesson",
        subject: "Приклад",
        teacher: "Синтетичний викладач",
        assessments: [{ value: "4", type: "Поточна" }],
      },
      { lesson: () => opened++, grade: (link) => links.push(link) },
      { date: "2026-10-14" },
    );
    assert.equal(card.querySelector(".lesson-assessment-type"), null);
    const badge = card.querySelector("button.grade-link");
    assert.ok(badge.classList.contains("assessment-regular"));
    badge.click();
    badge.dispatchEvent(
      new document.defaultView.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
      }),
    );
    badge.dispatchEvent(
      new document.defaultView.KeyboardEvent("keydown", {
        key: " ",
        bubbles: true,
      }),
    );
    assert.equal(opened, 0);
    assert.equal(links.length, 1);
    assert.equal(links[0].date, "2026-10-14");
    assert.equal(links[0].type, "Поточна");
    card.click();
    assert.equal(opened, 1);
  }));
