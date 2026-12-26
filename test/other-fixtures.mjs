// Synthetic contracts for secondary sections; never real School Today data.
import { SECTIONS } from "../src/policy.mjs";
export const otherMenu =
  "<nav>" +
  SECTIONS.map((s) => `<a href="${s.path}">${s.title}</a>`).join("") +
  "</nav>";
const wrap = (content) => `<main>${content}</main>`;
const table = (headers, rows, id = "datatable") =>
  `<table id="${id}" class="table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const filter = (path, extra = "") =>
  `<form action="${path}" method="get"><input name="PupilID" value="101" type="hidden"><select name="ClassID" aria-label="Клас"><option value="1" selected>9-А · приклад</option><option value="2">10-А · приклад</option></select>${extra}</form>`;
export const otherSources = {
  tasks: wrap(
    filter("/PupilLessonTask") +
      table(
        [
          "",
          "",
          "",
          "Дата",
          "Предмет/Тема",
          "Кінцевий термін",
          "Завдання",
          "Статус",
          "Оцінки",
        ],
        Array.from({ length: 65 }, (_, i) => [
          "",
          "",
          "",
          `${String((i % 28) + 1).padStart(2, "0")}.10.2026`,
          `Математика ${i}<br><button data-url="/PupilLesson/LessonView?courseLessonID=${100 + i}">Тема уроку ${i}</button>`,
          "",
          `<p>1. Опрацювати тему ${i}.</p><p>2. Виконати вправи.</p><button data-url="/PupilLesson/HomeworkAnswer?ID=${200 + i}&lessonType=0">Відповідь та вкладення</button>`,
          "До виконання",
          "11",
        ]),
      ),
  ),
  lessons: wrap(
    filter("/PupilLesson") +
      table(
        ["Дата", "Час", "Тема", "Домашнє завдання", "Тест", "Тест додому"],
        [
          [
            "12.10.2026",
            "09:00–09:45",
            "Рівняння",
            "<p>Перша дія.</p><p>Друга дія.</p>",
            "",
            "",
          ],
        ],
        "lessonTable",
      ),
  ),
  courses: wrap(
    `<div class="card-course">${table(["Математика", "Паралелі", "Розділи", "Уроки", "Тести", "Створено", "Відповідальний"], [[`<a href="/Course/Item?sourceid=1&courseID=2">Алгебра</a>`, "9", "3", "12", "2", "Викладач із прикладу", "Викладач із прикладу"]])}</div><div class="card-course">${table(["Хімія", "Уроки"], [])}</div>`,
  ),
  library: wrap(
    table(
      [
        "Назва",
        "Коротка назва",
        "Опис",
        "Категорія",
        "Вид матеріалу",
        "Автор",
        "Рік",
        "Видання",
        "Кількість сторінок",
        "Обкладинка",
        "Розміщення",
        "ISBN",
      ],
      [
        [
          "Алгебра 9",
          "",
          "Навчальний посібник",
          "Навчання",
          "Книга",
          "Автор із прикладу",
          "2026",
          "Видавництво",
          "200",
          `<img src="/images/synthetic-avatar.png" alt="Обкладинка">`,
          "Бібліотека",
          "1234567890",
        ],
      ],
    ),
  ),
  "my-library": wrap(
    table(
      [
        "Назва",
        "Коротка назва",
        "Статус",
        "Дата отримання",
        "Дата повернення",
        "Автор",
      ],
      [["Алгебра 9", "", "Видано", "01.09.2026", "", "Автор із прикладу"]],
    ),
  ),
  timesheet: wrap(
    filter(
      "/PupilTimesheet",
      '<select name="SchoolYearID"><option value="2026" selected>Навчальний рік 2026/2027</option><option value="2025">Навчальний рік 2025/2026</option></select>',
    ) +
      table(
        ["Предмет", "І семестр", "ІІ семестр", "Річна оцінка"],
        [
          [
            "Математика",
            '<input disabled class="markinput" value="11">',
            '<input disabled value="_">',
            '<input readonly value="10">',
          ],
          [
            "Фізика",
            '<input disabled value="12">',
            '<input disabled value="_">',
            '<input readonly value="_">',
          ],
        ],
      ),
  ),
  evaluation: wrap(
    filter("/PupilEvaluation") +
      '<div class="card-body"><h3>Особисті досягнення</h3><p>Співпрацює з іншими учнями.</p><div class="form-group"><label>Завершено</label><input disabled value="Ні"></div></div>',
  ),
  points: wrap(
    filter("/PupilPoints") +
      table(
        [
          "Учень",
          "Academic success",
          "Eco",
          "Self-development",
          "Кількість балів",
          "",
        ],
        [
          [
            "Учень із прикладу",
            "5",
            "3",
            "2",
            "10",
            '<button data-url="/PupilPoints/History?pupilID=101">Історія</button>',
          ],
        ],
      ),
  ),
  meals: wrap(
    filter("/MenuPupilOverview/PupilOverview") +
      table(
        ["Учень", "пн, 12 жовтня", "вт, 13 жовтня", "ср, 14 жовтня"],
        [["Учень із прикладу", "Суп і салат", "", "Каша та овочі"]],
      ),
  ),
  news: wrap(
    filter("/SchoolNews") +
      table(
        ["Заголовок", "Повідомлення", "Автор", "Дата створення", "Термін дії"],
        [
          [
            `<a data-url="/SchoolNews/View?id=1">День науки</a>`,
            "<p>Запрошуємо на зустріч.</p>",
            "Школа",
            "12.10.2026",
            "30.10.2026",
          ],
        ],
      ),
  ),
  polls: wrap(
    table(
      ["Назва", "Термін дії", "Анонімне опитування", "Кількість питань", ""],
      [
        [
          "Опитування із прикладу",
          "31.10.2026",
          "Так",
          "3",
          '<button data-url="/SchoolPolls?id=1">Відкрити</button>',
        ],
      ],
    ),
  ),
  wall: wrap(
    filter("/ClassWall") +
      '<div class="timeline"><div class="timeline-card"><strong>Вчитель із прикладу</strong><p>Матеріали до заняття.</p><button class="btn-show-comments" data-id="5">Коментарі</button><button class="btn-message-reaction" data-id="5_0">🙂 0</button></div></div>',
  ),
  messages:
    wrap(
      '<form id="sender" method="get" action="/Messages"><select id="SenderID" name="SenderID"><option value="101" selected>Учень із прикладу</option></select></form><div class="active"><div class="divRecipient" data-url="/Messages?senderID=101&recipientID=456">Вчитель із прикладу · Домашнє завдання</div></div><div><div class="divRecipient" data-url="/Messages?senderID=101&recipientID=457">Інший вчитель із прикладу</div></div><button data-url="/Messages/SendMessage?senderID=101&recipientID=456">Написати</button><table id="MessageTable"><tbody><tr data-message-id="21" data-user="Вчитель із прикладу"><td>12.10.2026, 10:00</td><td><div class="message-content"><p>Перевір розв’язання.</p><a href="https://schoolappweb.blob.core.windows.net/test/task.pdf" download>Файл PDF</a></div><button class="reply-btn">Відповісти</button></td></tr></tbody></table>',
    ) +
    '<div id="sendMessageModal"><input id="senderID" value="101"><input id="recipientID" value="456"><button id="btnSend"></button></div>',
  ebooks:
    wrap(
      '<div class="card-book item-g-9"><img src="/images/synthetic-avatar.png" alt="Підручник"><div><p>Автор із прикладу, 2026</p><strong>Фізика</strong><p>Підручник для 9 класу</p><a href="https://schoolappweb.blob.core.windows.net/test/task.pdf" download>Завантажити</a></div></div><div id="grades"><input name="grade" id="g9" value="9"><label for="g9">9 клас</label></div>',
    ) +
    '<script>const filterGroups=[{name:"grade",listId:"#grades",prefix:"item-g-"}];</script>',
  calendar:
    '<main><select id="class"><option value="1" selected>9-А · приклад</option></select></main>',
  workshops:
    '<main><script>const route="/Workshops/GetWorkshopSelectList";</script></main>',
};
export const courseSource =
  '<main><a href="/Course/Item?courseID=2&chapterId=3">Розділ 1</a><a href="/Course/Item?courseID=2&chapterId=3&itemId=8&itemType=0">Урок 1</a><div id="LessonPartial"></div></main><script>var selectedLessonId=8;var selectedType=0;function LessonViewLoad(){var url="/Course/LessonViewPartial?id="+selectedLessonId;}</script>';
export const calendarEvents = [
  {
    eventID: 1,
    subject: "Тиждень науки",
    start: "2026-10-12",
    end: "2026-10-17",
    isFullDay: true,
    notes: "<p>Тематичний тиждень.</p>",
  },
  {
    eventID: 2,
    subject: "Зустріч класу",
    start: "2026-10-13T12:00:00+03:00",
    end: "2026-10-13T13:00:00+03:00",
  },
];

export const ebookLanding =
  '<main><form role="search" method="get" action="/ElectronicLibrary/List"><input type="search" name="q"><a href="/ElectronicLibrary/List">Усі матеріали (2)</a></form></main>';
export function ebookList(page) {
  return `<main><form id="libraryFilters" method="get" action="/ElectronicLibrary/List">
    <select name="degree"><option value="9">9 клас (1)</option><option value="none">Для всіх паралелей (1)</option></select>
    <select name="discipline"><option value="1">STEM(7-9) (1)</option><option value="2">Фізика (1)</option><option value="none">Без предмета (1)</option></select>
    <select name="type"><option value="file">Файли (1)</option><option value="link">Посилання (1)</option></select></form>
    <div class="st-cover-grid" id="libraryCards"><div class="st-cover-card"><div class="st-cover">${page === 1 ? '<img src="https://schoolappweb.blob.core.windows.net/sample/ebook.jpg" alt="Тестова обкладинка">' : ""}</div><div class="card-body">
    ${page === 1 ? "<strong class=st-cover-title>Алгебра з прикладу</strong><small>Укладач із прикладу</small><small>8–9 класи · STEM (7-9), Фізика · 2026</small>" : "<strong class=st-cover-title>Геометрія з прикладу</strong><small>Пояснення із другої сторінки</small>"}
    <div class="st-cover-actions-main">${page === 1 ? '<a href="https://schoolappweb.blob.core.windows.net/sample/ebook.pdf"><i class="fa-download"></i>Завантажити</a>' : '<a href="https://example.invalid/material"><i class="fa-external-link-alt"></i>Відкрити посилання</a>'}</div></div></div></div>
    <small id="libraryShown">${page} з 2</small>
    ${page === 1 ? '<ul class="pagination"><li class="page-item"><a href="/ElectronicLibrary/List?page=2" aria-label="Наступні">Далі</a></li></ul>' : ""}
    </main>`;
}

export function messengerSource({
  recipient = "456",
  sent = [],
  reacted = false,
  history = false,
  own = "Гаразд, підготую.",
  read = [],
  deletableSent = false,
  photoDeleted = false,
  galleryPhotos = {},
  extraTeacher = false,
} = {}) {
  const conversation = (id, name, snippet, photo = "") => `
    <div class="list-group-item list-group-item-action ${id === recipient ? "active" : ""}">
      <div class="d-flex align-items-start"><div class="align-self-start me-2">${photo}</div>
        <div class="flex-fill text-truncate"><p class="mb-1"><a class="stretched-link text-reset text-decoration-none" href="/Messages?recipientID=${id}&amp;senderID=123"><strong><span>${name}</span></strong></a></p>
          <p class="mb-1 text-sm">${snippet}</p></div>
        <div class="ms-auto"><small>12.10.2026, 10:10</small><button class="st-important-toggle" aria-pressed="${id === "456"}"></button></div>
      </div>
    </div>`;
  const row = (id, text, outgoing, controls = "") => `
    <tr data-message-id="${id}" data-user="${outgoing ? "Олена Приклад" : "Марта Приклад"}">
      <td><div class="message-container ${outgoing ? "outgoing" : "incoming"}">
        <div class="message-content">${text === "Нова відповідь із прикладу" ? '<div class="reply-block" data-scroll-id="21">Надішли мені, будь ласка, ідеї.</div>' : ""}
          <div class="badge-message">${text === "voice-fixture" ? '<audio src="https://schoolappweb.blob.core.windows.net/sample/voice-message.wav"></audio>' : text === "photo-fixture" ? "" : text}</div>
          ${["Фото із чату", "photo-fixture"].includes(text) ? '<a href="https://schoolappweb.blob.core.windows.net/sample/chat-picture.jpg" download>чат.jpg</a>' : ""}
          ${(galleryPhotos[id] || []).map((name) => `<a href="https://schoolappweb.blob.core.windows.net/sample/${name}" download>${name}</a>`).join("")}
          ${text === "Матеріал із вкладенням" ? '<a href="https://schoolappweb.blob.core.windows.net/sample/chat-attachment.txt" download>ідеї.txt</a>' : ""}
          <div class="divbutton"><button class="reply-btn" data-message-id="${id}" data-reply-text="${["voice-fixture", "photo-fixture"].includes(text) ? "" : text}">Reply</button></div>
        </div>
        <small class="text-muted">12.10.2026, 10:10${read.includes(id) ? '<i class="fas fa-check-double ms-1"></i>' : ""}</small>${controls}
        ${id === 22 ? '<button data-url="/Messages/EditMessage/22">Edit</button><button data-url="/Messages/DeleteMessage/22">Delete</button>' : [23, 26].includes(id) && deletableSent ? `<button data-url="/Messages/DeleteMessage/${id}">Delete</button>` : ""}
      </div></td>
    </tr>`;
  if (history) return row(20, "Раніше в цій розмові.", false);
  const choices = reacted
    ? '<div class="reaction-summary"><button class="reaction-remove" data-reaction="👍" data-message-id="21">👍 1</button></div>'
    : '<div class="reaction-popup"><button class="reaction-option" data-reaction="👍" data-message-id="21">👍</button></div>';
  return `
    <main><form id="sender" method="get" action="/Messages"><select id="SenderID" name="SenderID"><option value="123" selected>Олена Приклад</option></select></form>
      <div class="list-group">
        ${conversation(
          "456",
          "Марта Приклад",
          sent.at(-1) === "photo-fixture"
            ? "Фото"
            : sent.at(-1) || "Надішли мені, будь ласка, ідеї.",
          '<img src="https://schoolappweb.blob.core.windows.net/sample/teacher.jpg">',
        )}
        ${conversation("457", "Богдан Приклад", "Дякую за матеріали.")}
      </div>
      <form method="get" action="/Messages?senderID=123"><label>Персонал</label><select id="recipientID" name="recipientID"><option value="0">Вибрати</option><option value="458">Назар Приклад</option></select></form>
      <form method="get" action="/Messages?senderID=123"><label>Вчителі</label><select id="recipientID" name="recipientID"><option value="456">Марта Приклад</option>${extraTeacher ? '<option value="459">Олена Нова</option>' : ""}</select>${extraTeacher ? '<input type="hidden" name="senderID" value="123">' : ""}</form>
      <form method="get" action="/Messages?senderID=123"><label>Учні</label><select id="recipientID" name="recipientID"><option value="457">Богдан Приклад</option></select></form>
      <button data-url="/Messages/SendMessage?senderID=123&amp;recipientID=${recipient}">Compose</button>
      <table id="MessageTable"><tbody>
        ${
          recipient === "456"
            ? sent
                .map((text, index) =>
                  index === 3 && photoDeleted
                    ? ""
                    : row(index + 23, text, true),
                )
                .reverse()
                .join("") +
              (own === null ? "" : row(22, own, true)) +
              row(21, "Надішли мені, будь ласка, ідеї.", false, choices) +
              '<tr><td><button id="btnLoadMore" data-id="21">More</button></td></tr>'
            : ""
        }
      </tbody></table>
    </main><div id="sendMessageModal"><input id="senderID" value="123"><input id="recipientID" value="${recipient}"><button id="btnSend"></button></div>`;
}

export const courseCardSource = (access = "Редагують усі", key = "2") =>
  wrap(`<div class="list-group-item st-course-row" data-course-id="${key}">
    <div class="st-course-row-inner">
      <div class="st-course-row-main">
        <a class="st-course-row-name" href="/Course/Item?sourceid=1&amp;courseID=2">Алгебра</a>
        <div class="small text-muted st-course-row-meta">Розділів 3</div>
      </div>
      <div class="st-course-row-tags"><span class="badge"><i class="fas fa-edit"></i> ${access}</span></div>
    </div>
  </div>`);
