// Synthetic fixtures only. No School Today account data or responses.
export const longHomework =
  "Розв’яжи рівняння та поясни кожен крок. Перевір отримані корені підстановкою. ".repeat(
    9,
  );
export const homeworkAttachmentsFixture = `<div class="modal-content"><div class="modal-body">
  <div class="form-group outside-form"><label>Домашнє завдання</label><div class="form-control" disabled>1. Перше завдання\n2. Друге завдання</div></div>
  <div class="form-group outside-form"><label>Прикріплені файли</label><div>
    ${Array.from({ length: 6 }, (_, i) => `<img class="img-fluid img-thumbnail timetableImage" src="https://schoolappweb.blob.core.windows.net/test/teacher-${i + 1}.jpg" alt="Фото ${i + 1}">`).join("")}
    <a href="https://schoolappweb.blob.core.windows.net/test/task.pdf" download>Завдання PDF</a>
    <a href="https://schoolappweb.blob.core.windows.net/test/task.txt" download>Текстовий файл</a>
  </div></div>
  <div class="form-group outside-form"><label>Відповідь</label><textarea name="HomeworkAnswer">Особиста відповідь</textarea></div>
  <form method="post" action="/PupilLesson/HomeworkAnswer"><input type="hidden" name="__RequestVerificationToken" value="synthetic-only"><img src="https://schoolappweb.blob.core.windows.net/test/student-only.jpg"></form>
  </div><script>globalThis.untrustedScriptExecuted=true;</script></div>`;
export function daybookFixture(week = "10.12.2026", splitHomework = false) {
  const nextHomework = splitHomework
    ? '<div><div class="homework-title">Домашнє завдання на майбутнє</div><div class="small text-break">\nНаступна вправа\nДругий рядок<div><a href="https://schoolappweb.blob.core.windows.net/test/synthetic.txt" download>Файл</a></div></div></div>'
    : "";
  const start = week === "10.19.2026" ? 19 : 12;
  return (
    `<main><form action="/PupilDaybook"><input type="hidden" name="PupilID" value="123"><select name="ClassID"><option value="1" selected>9-А (синтетичний клас)</option></select><select name="SchoolPeriodID"><option value="1" selected>І семестр</option><option value="2">ІІ семестр</option></select></form><form action="/PupilDaybook"><input name="PupilID" type="hidden" value="123"><select name="WeekDay"><option value="10.12.2026" ${week === "10.12.2026" ? "selected" : ""}>12–16 жовтня</option><option value="10.19.2026" ${week === "10.19.2026" ? "selected" : ""}>19–23 жовтня</option></select></form>` +
    ["Понеділок", "Вівторок", "Середа", "Четвер", "Пʼятниця"]
      .map(
        (name, i) =>
          `<section class="day-section"><div class="day-header"><div class="homework-title">${name}, ${start + i}.10.2026</div></div>` +
          ["Алгебра", "Українська мова", "Біологія"]
            .map(
              (subject, j) =>
                `<article class="lesson-card"><div class="lesson-time-info"><span class="lesson-number-badge">${j + 1}</span><div><span>${8 + j}:30</span><span>—</span><span>${9 + j}:15</span></div></div><div class="discipline-name">${subject}</div><div class="text-muted"><i class="fa-user-graduate"></i>Викладач із прикладу</div><div class="lesson-topic-box"><div>${j ? "Навчальна тема із прикладу" : "Лінійні рівняння"}</div></div><div><div class="homework-title">Оцінки</div><span class="badge">11</span></div><div class="homework-column">${splitHomework ? "<div>" : ""}<div class="homework-title">${splitHomework ? "Домашнє завдання на сьогодні" : "Домашнє завдання"}</div><p>${i === 1 && j === 0 ? longHomework : "Опрацюй тему та виконай вправи 21–24."}</p><a href="https://schoolappweb.blob.core.windows.net/test/synthetic.txt" download>Файл завдання</a>${splitHomework ? "</div>" : ""}${nextHomework}</div><button class="btnAnswer ${j === 1 ? "btn-success" : ""}" data-url="/PupilLesson/HomeworkAnswer?id=${123 + j}">Відповідь</button><button class="btnTest" data-url="/PupilLesson/LessonView?id=${123 + j}">Деталі</button></article>`,
            )
            .join("") +
          `</section>`,
      )
      .join("") +
    `</main>`
  );
}
// Matches the verified empty-week HTML shape; synthetic selectors/account only.
export function emptyDaybookFixture() {
  return `<main>
    <form action="/PupilDaybook"><input name="PupilID" value="123" type="hidden"><select name="ClassID"><option value="1" selected>Приклад</option></select><select name="SchoolPeriodID"><option value="1" selected>І семестр</option></select></form>
    <form action="/PupilDaybook"><input name="PupilID" value="123" type="hidden"><select name="WeekDay"><option value="10.19.2026">19–23 жовтня</option><option value="10.26.2026" selected>26–30 жовтня</option><option value="11.02.2026">2–6 листопада</option></select></form>
    <div class="card shadow-sm border-0"><div class="card-body text-center p-5"><div class="homework-title text-muted">На цей тиждень занять не знайдено.</div></div></div>
  </main>`;
}
export function performanceFixture(extraDates = []) {
  const extraGrades = extraDates
    .map(
      () => `<td data-details='${JSON.stringify([{ marks: ["10"] }])}'>10</td>`,
    )
    .join("");
  return (
    `<main><form action="/Diary/PupilDiary"><input name="PupilID" value="123" type="hidden"><select name="SchoolPeriodID"><option value="1" selected>І семестр</option><option value="2">ІІ семестр</option></select></form><table id="diaryTable"><thead><tr><th>Предмет</th><th>Середній бал</th><th>12.10</th><th>13.10</th>${extraDates.map((date) => `<th>${date}</th>`).join("")}</tr></thead><tbody>` +
    ["Алгебра", "Українська мова", "Біологія", "Англійська мова"]
      .map(
        (name) =>
          `<tr><td class="sticky-disc">${name}</td><td class="sticky-avg">8,25</td><td data-details='${JSON.stringify([{ topic: "Самостійна робота із прикладу", marks: [{ label: "Самостійна робота — 11", comment: "Синтетичний коментар", characteristics: null }] }])}'>11</td><td data-details='${JSON.stringify([{ topic: "Нова навчальна тема", marks: [{ label: "Класна робота — 12", comment: null, characteristics: null }] }])}'>12</td>${extraGrades}</tr>`,
      )
      .join("") +
    `</tbody></table></main>`
  );
}
export const profileFixture = `<div class="content-wrapper"><div class="row"><div><img src="/images/synthetic-avatar.png"><button class="btn-profile-photo-edit" data-url="/Persons/EditPhoto/123">Фото</button></div><div><h3>Тестовий учень<small>Учень</small></h3></div><div><h6>Клас:</h6><h4>9-А (приклад)</h4></div><div><h6>Школа:</h6><h4>Демонстраційна школа</h4></div></div></div>`;
export const messagesFixture = `<main><form id="sender"><select id="SenderID" name="senderID"><option value="123" selected>Синтетичний відправник</option></select></form><div class="active"><div class="divRecipient" data-url="/Messages?senderID=123&recipientID=456">Розмова із прикладу</div></div><table id="MessageTable"><tr data-message-id="1" data-user="Синтетичний одержувач"><td>13 жовтня</td><td><div class="message-content">Повідомлення для перевірки інтерфейсу.</div><button class="reply-btn">Відповісти</button></td></tr></table></main><div id="sendMessageModal"><input id="senderID" value="123"><input id="recipientID" value="456"><button id="btnSend"></button></div>`;

// Native card hierarchy projected from the read-only Profile response.
// All names, identifiers and URLs in these fixtures are replacements.
export function nativeProfileFixture(withPhoto = true) {
  return `<nav class="sidebar"><a href="/ClassWall">Стіна класу</a>
    <a href="/PupilDaybook">Щоденник</a></nav><div class="content-wrapper">
    <div class="row row-profile"><div data-module-url="/ProfileModule/PupilTeachersPartial/123?type=5"></div><div class="card"><div class="card-body div-static-module">
      <div class="row"><div class="col-auto position-relative">
        ${withPhoto ? '<img class="rounded-circle" src="https://schoolappweb.blob.core.windows.net/sample/profile.jpg">' : '<span class="rounded-circle">ОП</span>'}
        <button class="btn-profile-photo-edit" data-url="/Persons/EditPhoto/123?typeID=1">Фото</button>
      </div><div class="col"><div class="align-items-center"><div class="row mt-3">
        <div class="col-12"><h3>Олена Приклад<small>Учень</small></h3></div>
      </div><div><h6>Клас</h6><h4>9-А</h4></div></div></div></div>
    </div></div></div></div>`;
}

// Projection of #div-timeline from the live ClassWall response. No real
// text, file paths, cookies, CSRF values or account identifiers are retained.
export function nativeWallFixture({
  morePage = false,
  ownReactions = new Map(),
} = {}) {
  const posts = (count) =>
    Array.from({ length: count }, (_, i) => {
      const post = i + (morePage ? 100 : 10);
      const counts = [
        [2, 0, 0, 0, 0],
        [0, 0, 0, 0, 0],
        [2, 1, 14, 1, 0],
      ][i % 3];
      const reactions = ["🙂", "😍", "😐", "🙇", "😡"].map((emoji, slot) => {
        const pressed = ownReactions.get(post) === slot;
        const count = counts[slot] + Number(pressed);
        return i === 3
          ? `<span class="cw-react-ro">${emoji} <span>${count}</span></span>`
          : `<button class="cw-react" data-id="${post}_${slot}" aria-pressed="${pressed}">${emoji} <span>${count}</span></button>`;
      });
      return `
    <article class="cw-card cw-post" data-id="${post}"><header class="cw-post-head">
    <span class="cw-av cw-av-lesson">МП</span>
    <div class="cw-post-author"><div class="cw-post-title">Геометрія, 25.11 09:55</div>
    <div class="cw-post-meta"><span class="cw-badge cw-badge-lesson">Урок</span>
    <span class="cw-muted">${i % 2 ? "Назар Зразок" : "Марта Приклад"}</span></div></div></header>
    <div class="cw-post-text"><p>Матеріали для класу.</p></div>
    <div class="cw-tiles"><a class="cw-tile" aria-label="Фото 1 з 2" href="https://schoolappweb.blob.core.windows.net/sample/${i}-one.jpeg"><img src="https://schoolappweb.blob.core.windows.net/sample/thumb.jpeg"></a>
    <a class="cw-tile" aria-label="Фото 2 з 2" href="https://schoolappweb.blob.core.windows.net/sample/${i}-two.jpeg"><img src="https://schoolappweb.blob.core.windows.net/sample/thumb.jpeg"></a></div>
    <div class="cw-post-foot"><div class="cw-reactions">${reactions.join("")}</div></div>
    </article>`;
    }).join("");
  const stream =
    '<h2 class="cw-day" data-day="2026-11-25">Середа, 25.11</h2>' +
    posts(morePage ? 1 : 8);
  if (morePage) return stream;
  return `<div class="content-wrapper"><form action="/ClassWall" method="get">
    <label>Навчальний рік<select name="SchoolYearID"><option value="1">Навчальний рік 2026/2027</option></select></label>
    <label>Клас<select name="ClassID"><option value="2">9-А</option></select></label>
    </form><input type="hidden" name="__RequestVerificationToken" value="synthetic-token">
    <div id="div-timeline" data-url="/ClassWall?schoolYearID=1&amp;classID=2&amp;drafts=False">
      <div class="cw-feed">${stream}<div class="cw-feed-end"><button class="cw-load-more" data-ticks="1000">Завантажити ще</button></div></div>
    </div></div>`;
}
