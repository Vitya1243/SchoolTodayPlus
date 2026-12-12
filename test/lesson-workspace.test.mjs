import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument, Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { teacherRecipient, recipientValues } from "../web/recipients.js";
import { formNodes } from "../web/ui.js";
import { answerMatches } from "../web/homework-answer.js";

const teacher = { value: "21", label: "Мар’яна Зразкова" };
function directory(options, category = "teachers", method = "GET") {
  return {
    category,
    tree: [
      {
        type: "form",
        method,
        id: "choice",
        fields: [
          { name: "recipientID", type: "select", options },
          { name: "period", type: "text", value: "current" },
        ],
      },
    ],
  };
}
test("only a unique enabled teacher from the authenticated GET selector can be preselected", () => {
  const model = {
    contactFilters: [
      directory([teacher, { ...teacher, value: "22", disabled: true }]),
      directory([teacher]),
      directory([{ ...teacher, value: "23" }], "classmates"),
      directory([{ ...teacher, value: "24" }], "teachers", "POST"),
    ],
  };
  const match = teacherRecipient(model, "  ЗРАЗКОВА   Мар'яна ");
  assert.equal(match.form.id, "choice");
  assert.deepEqual(recipientValues(match), {
    recipientID: "21",
    period: "current",
  });
  for (const name of [
    "Зразкова",
    "Зразкова М.",
    "Зразкова М",
    "Мар’яна Зразкова та інші",
    "Мар’яна Зразкова (історія)",
    "",
  ])
    assert.equal(teacherRecipient(model, name), undefined);
  model.contactFilters.push(directory([{ ...teacher, value: "25" }]));
  assert.equal(teacherRecipient(model, teacher.label), undefined);
  for (const value of ["0", "-1", "", "sample"])
    assert.equal(
      teacherRecipient(
        { contactFilters: [directory([{ ...teacher, value }])] },
        teacher.label,
      ),
      undefined,
    );
});
const saved = (value, label) => ({ value, label });
const answer = (value, options = []) => ({
  type: "form",
  method: "POST",
  fields: [
    { type: "textarea", name: "HomeworkAnswer", value },
    { type: "select", name: "RemovedFiles", options },
  ],
});
test("a receipt requires changed text and/or the actual file delta on a fresh read", () => {
  const keep = saved("one", "alpha.txt"),
    remove = saved("two", "beta.txt");
  const before = answer("before", [keep, remove]);
  const values = { HomeworkAnswer: "a\nb", RemovedFiles: "two" };
  const uploads = [{ file: { name: "answer.txt" } }];
  const matches = (files, text = "a\r\nb") =>
    answerMatches(before, { tree: [answer(text, files)] }, values, uploads);
  const uploaded = saved("three", "answer.txt");
  assert.equal(matches([uploaded, keep]), true);
  assert.equal(matches([keep, uploaded], "before"), false);
  assert.equal(matches([keep, remove, uploaded]), false);
  assert.equal(matches([keep, saved("three", "other.txt")]), false);
  assert.equal(matches([keep, saved("two", "answer.txt")]), false);
  assert.equal(matches([uploaded]), false);
  assert.equal(
    answerMatches(before, { tree: [before] }, { HomeworkAnswer: "before" }, []),
    false,
  );
  assert.equal(answerMatches(before, { tree: [] }, values, uploads), false);
  assert.equal(
    answerMatches(
      before,
      { tree: [answer("a\nb", [keep, uploaded])], validationRejected: true },
      values,
      uploads,
    ),
    false,
  );
});
test("closed answers stay readable without a write form or active markup", () => {
  for (const attr of ["disabled", "readonly"]) {
    const model = parseDocument(
      `<main><form method="POST"><textarea name="HomeworkAnswer" ${attr}>Текст &lt;img&gt;</textarea><button type="submit">Save</button></form></main>`,
      {
        url: "https://school-today.com/PupilLesson/HomeworkAnswer",
        resources: new Resources(new SchoolClient()),
      },
    );
    assert.equal(model.homeworkAnswer, true);
    assert.deepEqual(formNodes(model.tree), []);
    assert.match(JSON.stringify(model.tree), /Текст <img>/);
  }
});
