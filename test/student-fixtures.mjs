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
export function daybookFixture(week = "10.12.2026") {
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
                `<article class="lesson-card"><div class="lesson-time-info"><span class="lesson-number-badge">${j + 1}</span><div><span>${8 + j}:30</span><span>—</span><span>${9 + j}:15</span></div></div><div class="discipline-name">${subject}</div><div class="text-muted"><i class="fa-user-graduate"></i>Викладач із прикладу</div><div class="lesson-topic-box"><div>${j ? "Навчальна тема із прикладу" : "Лінійні рівняння"}</div></div><div><div class="homework-title">Оцінки</div><span class="badge">11</span></div><div class="homework-column"><div class="homework-title">Домашнє завдання</div><p>${i === 1 && j === 0 ? longHomework : "Опрацюй тему та виконай вправи 21–24."}</p><a href="https://schoolappweb.blob.core.windows.net/test/synthetic.txt" download>Файл завдання</a></div><button class="btnAnswer ${j === 1 ? "btn-success" : ""}" data-url="/PupilLesson/HomeworkAnswer?id=${123 + j}">Відповідь</button><button class="btnTest" data-url="/PupilLesson/LessonView?id=${123 + j}">Деталі</button></article>`,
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
export function performanceFixture() {
  return (
    `<main><form action="/Diary/PupilDiary"><input name="PupilID" value="123" type="hidden"><select name="SchoolPeriodID"><option value="1" selected>І семестр</option><option value="2">ІІ семестр</option></select></form><table id="diaryTable"><thead><tr><th>Предмет</th><th>Середній бал</th><th>12.10</th><th>13.10</th></tr></thead><tbody>` +
    ["Алгебра", "Українська мова", "Біологія", "Англійська мова"]
      .map(
        (name) =>
          `<tr><td class="sticky-disc">${name}</td><td class="sticky-avg">8,25</td><td data-details='${JSON.stringify([{ topic: "Самостійна робота із прикладу", marks: [{ label: "Самостійна робота — 11", comment: "Синтетичний коментар", characteristics: null }] }])}'>11</td><td data-details='${JSON.stringify([{ topic: "Нова навчальна тема", marks: [{ label: "Класна робота — 12", comment: null, characteristics: null }] }])}'>12</td></tr>`,
      )
      .join("") +
    `</tbody></table></main>`
  );
}
export const profileFixture = `<div class="content-wrapper"><div class="row"><div><img src="/images/synthetic-avatar.png"><button class="btn-profile-photo-edit" data-url="/Persons/EditPhoto/123">Фото</button></div><div><h3>Тестовий учень<small>Учень</small></h3></div><div><h6>Клас:</h6><h4>9-А (приклад)</h4></div><div><h6>Школа:</h6><h4>Демонстраційна школа</h4></div></div></div>`;
export const messagesFixture = `<main><form id="sender"><select id="SenderID" name="senderID"><option value="123" selected>Синтетичний відправник</option></select></form><div class="active"><div class="divRecipient" data-url="/Messages?senderID=123&recipientID=456">Розмова із прикладу</div></div><table id="MessageTable"><tr data-message-id="1" data-user="Синтетичний одержувач"><td>13 жовтня</td><td><div class="message-content">Повідомлення для перевірки інтерфейсу.</div><button class="reply-btn">Відповісти</button></td></tr></table></main><div id="sendMessageModal"><input id="senderID" value="123"><input id="recipientID" value="456"><button id="btnSend"></button></div>`;
