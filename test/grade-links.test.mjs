import test from "node:test";
import assert from "node:assert/strict";
import { lessonGradeLink, resolveGradeLink } from "../web/grade-links.js";

const entry = (key, extra = {}) => ({
  key,
  date: "14.10",
  value: "10",
  type: "Поточна",
  topic: "Тема А",
  ...extra,
});
const model = (entries) => ({
  subjects: [
    { key: "other", name: "Інший предмет", entries: [entry("wrong-subject")] },
    { key: "selected", name: "2nd language", entries },
  ],
});
const link = {
  subject: "2nd language",
  date: "2026-10-14",
  value: "10",
  type: "Поточна",
  typeKnown: true,
  topic: "Тема А",
};

test("grade links distinguish repeated values by subject, date, type and topic, never source order", () => {
  const data = model([
    entry("wrong-day", { date: "13.10" }),
    entry("wrong-value", { value: "4" }),
    entry("wrong-type", { type: "Домашнє завдання" }),
    entry("wrong-topic", { topic: "Тема Б" }),
    entry("correct"),
  ]);
  assert.deepEqual(resolveGradeLink(data, link), {
    subject: "selected",
    grade: "correct",
    status: "matched",
  });
  data.subjects[1].entries.reverse();
  assert.equal(resolveGradeLink(data, link).grade, "correct");
  data.subjects[1].entries[0].date = "14.10 ср";
  assert.equal(resolveGradeLink(data, link).grade, "correct");
  assert.equal(data.subjects[1].entries[0].type, "Поточна");
  assert.equal(
    resolveGradeLink(model([entry("untyped", { type: "" })]), link).grade,
    "untyped",
  );
});

test("indistinguishable grades, absent dates and duplicate subjects never choose a random record", () => {
  assert.equal(
    resolveGradeLink(model([entry("a"), entry("b")]), link).status,
    "ambiguous",
  );
  assert.equal(
    resolveGradeLink(model([entry("a", { date: "14.10.2025" })]), link).status,
    "missing",
  );
  assert.equal(
    resolveGradeLink(model([entry("a")]), { ...link, date: "" }).status,
    "missing",
  );
  const data = model([entry("a")]);
  data.subjects.push({ ...data.subjects[1], key: "duplicate-subject" });
  assert.equal(resolveGradeLink(data, link).status, "subject-missing");
  assert.equal(resolveGradeLink(model([]), link).grade, null);
});

test("qualified subject labels require a unique phrase match backed by date, value and verified type", () => {
  const data = model([entry("correct")]);
  const target = { ...link, subject: "2nd language (група з прикладу)" };
  assert.equal(resolveGradeLink(data, target).grade, "correct");
  assert.equal(
    resolveGradeLink(data, { ...target, date: "2026-10-13" }).status,
    "missing",
  );
  assert.equal(
    resolveGradeLink(data, { ...target, typeKnown: false }).status,
    "missing",
  );
  data.subjects.push({
    key: "similar",
    name: "2nd language (інша група)",
    entries: [entry("wrong")],
  });
  assert.equal(
    resolveGradeLink(data, { ...link, subject: "2nd" }).status,
    "subject-missing",
  );
});

test("grade links preserve source labels and offered period, and use comments only for disambiguation", () => {
  const target = lessonGradeLink(
    {
      subject: link.subject,
      topic: {
        tree: [
          { type: "element", children: [{ type: "text", value: "Тема А" }] },
        ],
      },
    },
    {
      value: "10",
      type: "Поточна",
      typeKnown: true,
      comment: "Синтетичний коментар",
    },
    link.date,
    [
      {
        fields: [
          { name: "SchoolPeriodID", options: [{ value: "2", selected: true }] },
        ],
      },
    ],
  );
  assert.equal(target.type, "Поточна");
  assert.equal(target.topic, "Тема А");
  assert.equal(target.selections.SchoolPeriodID, "2");
  assert.equal(
    resolveGradeLink(
      model([entry("a"), entry("b", { comment: "Синтетичний коментар" })]),
      target,
    ).grade,
    "b",
  );
});
test("journal subject in source group brackets outranks a misleading prefix and topic labels do not merge distinct grades", () => {
  const data = {
    subjects: [
      { key: "general", name: "English", entries: [entry("wrong")] },
      {
        key: "special",
        name: "English (special)",
        entries: [
          entry("correct", { topic: "Тема: Тема А" }),
          entry("other-topic", { topic: "Тема: Тема Б" }),
        ],
      },
      { key: "second", name: "2nd language", entries: [entry("language")] },
    ],
  };
  assert.equal(
    resolveGradeLink(data, {
      ...link,
      subject: "English A2 [English (special)]",
    }).grade,
    "correct",
  );
  assert.equal(
    resolveGradeLink(data, { ...link, subject: "German [2nd language]" }).grade,
    "language",
  );
  data.subjects[1].entries.push(entry("duplicate", { topic: "Тема: Тема А" }));
  assert.equal(
    resolveGradeLink(data, {
      ...link,
      subject: "English A2 [English (special)]",
    }).status,
    "ambiguous",
  );
  assert.equal(
    resolveGradeLink(data, { ...link, subject: "Some unrelated group" }).status,
    "subject-missing",
  );
});
