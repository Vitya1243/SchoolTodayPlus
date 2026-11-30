import test from "node:test";
import assert from "node:assert/strict";
import {
  parseDaybook,
  parsePerformance,
  parseProfile,
  schoolDate,
  parseAssessmentLabel,
} from "../src/student-view.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import {
  daybookFixture,
  emptyDaybookFixture,
  performanceFixture,
  profileFixture,
  longHomework,
} from "./student-fixtures.mjs";
function options(path) {
  return {
    url: "https://school-today.com" + path,
    resources: new Resources(new SchoolClient()),
    ownPupil: "123",
  };
}
test("daybook preserves full homework, all days, native handles and teacher/time fields", () => {
  const o = options("/PupilDaybook"),
    model = parseDaybook(daybookFixture(), o);
  assert.equal(model.kind, "daybook");
  assert.equal(model.days.length, 5);
  assert.equal(model.days[4].date, "2026-10-16");
  const lesson = model.days[1].lessons[0];
  assert.equal(lesson.subject, "Алгебра");
  assert.equal(lesson.teacher, "Викладач із прикладу");
  assert.equal(lesson.start, "8:30");
  assert.equal(lesson.end, "9:15");
  assert.ok(JSON.stringify(lesson.homework.tree).includes(longHomework.trim()));
  assert.equal(o.resources.get(lesson.answer.id).method, "GET");
  assert.equal(model.days[1].lessons[1].hasAnswer, true);
  assert.equal(model.weeks[1].date, "2026-10-19");
  assert.equal(model.weekFilter.method, "GET");
});
test("weekday fallback handles Ukrainian modifier apostrophe without guessing absent labels", () => {
  const html = daybookFixture()
    .replace("Пʼятниця, 16.10.2026", "Пʼятниця")
    .replace("Середа, 14.10.2026", "Невідома дата");
  const model = parseDaybook(html, options("/PupilDaybook"));
  assert.equal(model.days[4].date, "2026-10-16");
  assert.equal(model.days[2].date, null);
  assert.equal(schoolDate("10.12.2026", true), "2026-10-12");
  assert.equal(schoolDate("31.02.2026"), null);
});
test("verified native empty-week response keeps the selected week and confirms all seven dates", () => {
  const model = parseDaybook(emptyDaybookFixture(), options("/PupilDaybook"));
  assert.equal(model.kind, "daybook");
  assert.equal(model.selectedWeek, "10.26.2026");
  assert.equal(model.metadata.emptyWeekConfirmed, true);
  assert.equal(model.days.length, 7);
  assert.equal(model.days[0].date, "2026-10-26");
  assert.equal(model.days.at(-1).date, "2026-11-01");
  assert.equal(model.days[2].date, "2026-10-28");
  assert.ok(model.days.every((d) => d.noLessonsConfirmed && !d.lessons.length));
  // An offered next week is not proof of a next lesson date.
  assert.equal(model.nextLessonDate, undefined);
});
test("missing markup, ambiguous selection and malformed lessons never confirm an empty week", () => {
  const html = emptyDaybookFixture();
  for (const invalid of [
    html.replace('value="10.19.2026"', 'value="10.19.2026" selected disabled'),
    html.replace(
      "На цей тиждень занять не знайдено.",
      "Не вдалося отримати розклад.",
    ),
    html.replace('value="10.26.2026" selected', 'value="10.26.2026"'),
    html.replace(
      'value="10.26.2026" selected',
      'value="10.26.2026" selected disabled',
    ),
    html.replace('value="10.26.2026" selected', 'value="10.27.2026" selected'),
    html.replace('class="homework-title text-muted"', 'class="unknown"'),
    html.replace(
      "</main>",
      '<div class="lesson-card">Unknown lesson layout</div></main>',
    ),
    "<main>School Today temporarily unavailable</main>",
  ])
    assert.equal(
      parseDaybook(invalid, options("/PupilDaybook")).kind,
      "document",
    );
});
test("a native empty day is confirmed but an unreadable lesson card is not", () => {
  const section = (card) =>
    emptyDaybookFixture().replace(
      "</main>",
      `<section class="day-section"><div class="day-header"><div class="homework-title">Середа, 28.10.2026</div></div>${card}</section></main>`,
    );
  const empty = parseDaybook(section(""), options("/PupilDaybook"));
  assert.equal(empty.days[0].noLessonsConfirmed, true);
  const unknown = parseDaybook(
    section('<article class="lesson-card">Unrecognized markup</article>'),
    options("/PupilDaybook"),
  );
  assert.equal(unknown.days[0].lessons.length, 0);
  assert.equal(unknown.days[0].noLessonsConfirmed, false);
  assert.equal(unknown.metadata.emptyWeekConfirmed, false);
});
test("performance retains source averages rather than recomputing and splits verified Type — mark labels", () => {
  const model = parsePerformance(
    performanceFixture(),
    options("/Diary/PupilDiary"),
  );
  assert.equal(model.kind, "performance");
  assert.equal(model.subjects.length, 4);
  const s = model.subjects[0];
  assert.equal(s.average, "8,25");
  assert.equal(s.entries.length, 2);
  assert.equal(s.entries[0].value, "12");
  assert.equal(s.entries[0].type, "Класна робота");
  assert.equal(s.entries[0].date, "13.10");
  assert.equal(s.entries[1].comment, "Синтетичний коментар");
  assert.equal(
    model.filters[0].fields.some((f) => f.name === "PupilID"),
    false,
  );
});
test("profile uses only supplied identity fields and a classified photo handle", () => {
  const model = parseProfile(profileFixture, options("/Profile"));
  assert.equal(model.kind, "profile");
  assert.equal(model.name, "Тестовий учень");
  assert.equal(model.className, "9-А (приклад)");
  assert.equal(model.school, "Демонстраційна школа");
  assert.ok(model.avatar);
  assert.ok(model.photo);
  const empty = parseProfile(
    "<main>Not an identity</main>",
    options("/Profile"),
  );
  assert.equal(empty.kind, "profile");
  assert.equal(empty.name, "");
  assert.equal(empty.tree, undefined);
});
test("daybook reads evaluation type from native data-comment, ignores popup title and preserves unsupported metadata conservatively", () => {
  const html = daybookFixture().replace(
    '<span class="badge">11</span>',
    '<span class="badge" data-title="Оцінювання" data-comment="Домашнє завдання — 11" data-comment-text="Синтетичний коментар">11</span><span class="badge" data-comment="Не відповідає значенню — 12">10</span>',
  );
  const model = parseDaybook(html, options("/PupilDaybook"));
  const marks = model.days[0].lessons[0].assessments;
  assert.deepEqual(marks[0], {
    value: "11",
    type: "Домашнє завдання",
    typeKnown: true,
    comment: "Синтетичний коментар",
    description: "",
  });
  assert.equal(marks[1].typeKnown, false);
  assert.equal(marks[1].type, "");
  assert.deepEqual(model.days[0].lessons[0].marks, ["11", "10"]);
  assert.deepEqual(parseAssessmentLabel("Диктант — 10"), {
    value: "10",
    type: "Диктант",
  });
  assert.deepEqual(parseAssessmentLabel("12"), { value: "12", type: "" });
});
