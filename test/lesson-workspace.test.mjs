import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument, Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { teacherRecipient, recipientValues } from "../web/recipients.js";
import { formNodes } from "../web/ui.js";
import { inlineAttachments } from "../web/attachment-model.js";
import { parseDaybook } from "../src/student-view.mjs";
import { daybookFixture } from "./student-fixtures.mjs";
import { answerMatches, meaningfulAnswer } from "../web/homework-answer.js";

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

function documentFor(path, body, head = "", scripts = "") {
  const client = new SchoolClient();
  client.ownPupil = "123";
  return parseDocument(
    `<div class="modal-content"><div class="modal-header">${head}</div><div class="modal-body">${body}</div></div>${scripts}`,
    {
      url: "https://school-today.com/PupilLesson/" + path,
      resources: new Resources(client),
      ownPupil: "123",
    },
  );
}

test("answer editor keeps the assignment, limits, deadline and saved work separate", () => {
  const model = documentFor(
    "HomeworkAnswer",
    `<div class="form-group outside-form"><label class="control-label">Завдання</label>
  <div class="form-control" disabled>Вправа 4<img src="https://schoolappweb.blob.core.windows.net/test/one.jpg"></div></div>
  <div class="form-group outside-form"><label class="control-label">Термін</label><input disabled class="form-control" value="До середи"></div>
  <div class="alert">Перевір результат</div>
  <div class="form-group outside-form"><label class="control-label">Відповідь</label><textarea name="HomeworkAnswer">Моє розв’язання</textarea></div>
  <div class="form-group"><label class="control-label">Файли</label><form method="POST" id="dropzone-area"><input type="hidden" name="HomeworkAnswer"><input type="hidden" name="RemovedFiles"></form></div>
  <button id="btnSaveHomeworkAnswer">Зберегти</button>`,
    "",
    `<script>
  var myArray=[{id:"file1",name:"one.txt",path:"https://schoolappweb.blob.core.windows.net/test/one.txt"}];
  const options={paramName:"file",acceptedFiles:"image/*,.txt", maxFilesize:8};
  function isValidAnswerOrFiles(){}
  </script>`,
  );
  const tree = JSON.stringify(model.tree);
  assert.doesNotMatch(tree, /"value":"(Завдання|Відповідь|Файли)"/);
  for (const text of [
    "Вправа 4",
    "До середи",
    "Перевір результат",
    "Моє розв’язання",
  ])
    assert.equal(tree.split(text).length, 2);
  const [editor] = formNodes(model.tree);
  assert.deepEqual(editor.answerRules, { meaningfulText: true, maxMiB: 8 });
  assert.equal(
    editor.fields.find((f) => f.type === "file").accept,
    "image/*,.txt",
  );
  const files = inlineAttachments({ homework: model });
  assert.equal(files.find((x) => !x.answerFileId).mediaType, "image");
  assert.equal(files.find((x) => x.answerFileId === "file1").label, "one.txt");
  assert.equal(meaningfulAnswer("<b>я</b> 12!"), false);
  assert.equal(meaningfulAnswer("це 14"), true);
  assert.equal(meaningfulAnswer("ґіїє2"), true);
  assert.equal(meaningfulAnswer("1234"), false);
});

test("lesson reader only exposes the source topic, material and safe video links", () => {
  const model = documentFor(
    "LessonView",
    `<hr><div id="TabEditor" data-lesson-pages-viewer>
 <p>Пояснення</p><a href="https://example.invalid/topic">Посилання</a>
 <iframe class="note-video-clip" src="https://www.youtube.com/embed/abc"></iframe>
 <iframe class="note-video-clip" src="javascript:alert(1)"></iframe>
 <iframe src="https://example.invalid/untrusted"></iframe></div>`,
    '<h5 class="modal-title">Рівняння</h5><a class="btn-lesson-fullscreen" href="/PupilLesson/LessonFull?id=1">На весь екран</a>',
  );
  assert.deepEqual(model.lessonMaterial, {
    title: "Рівняння",
    fullscreen: true,
  });
  assert.equal(model.metadata.unsupportedControls, 0);
  const tree = JSON.stringify(model.tree);
  assert.match(tree, /Пояснення/);
  assert.match(tree, /youtube.com\/watch\?v=abc/);
  assert.doesNotMatch(
    tree,
    /iframe|javascript|untrusted|На весь екран|LessonFull/,
  );
  const empty = documentFor(
    "LessonView",
    '<div id="TabEditor"></div>',
    '<h5 class="modal-title">Тема</h5>',
  );
  assert.deepEqual(empty.lessonMaterial, { title: "Тема", fullscreen: false });
});

test("a next-lesson action never takes the place of the current reply", () => {
  const client = new SchoolClient();
  client.ownPupil = "123";
  const resources = new Resources(client);
  const action = (n) =>
    `<button class="btnAnswer" data-url="/PupilLesson/HomeworkAnswer?id=${n}">Відповісти</button>`;
  const html = daybookFixture(undefined, true)
    .replace("Наступна вправа", action(1))
    .replace("на сьогодні</div>", "на сьогодні</div>" + action(2));
  const lesson = parseDaybook(html, {
    resources,
    ownPupil: "123",
    url: "https://school-today.com/PupilDaybook",
  }).days[0].lessons[0];
  assert.equal(
    new URL(resources.get(lesson.answer.id).url).searchParams.get("id"),
    "2",
  );
  assert.deepEqual(lesson.homeworkAttachments, [lesson.answer.id]);
  const onlyNext = parseDaybook(html.replace(action(2), ""), {
    resources,
    ownPupil: "123",
    url: "https://school-today.com/PupilDaybook",
  }).days[0].lessons[0];
  assert.equal(onlyNext.answer, null);
});
