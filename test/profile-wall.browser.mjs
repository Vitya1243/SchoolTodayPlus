import { test, expect } from "@playwright/test";
import sharp from "sharp";
import { createApplication } from "../src/server.mjs";
import { PersonalStore } from "../src/personal-store.mjs";
import {
  courseCardSource,
  courseSource,
  ebookLanding,
  ebookList,
  messengerSource,
  otherSources,
} from "./other-fixtures.mjs";
import {
  daybookFixture,
  nativeProfileFixture,
  nativeWallFixture,
  performanceFixture,
} from "./student-fixtures.mjs";

const html = (value, headers = {}) =>
  new Response(value, { headers: { "content-type": "text/html", ...headers } });
const photoForm = `<div class="modal-content"><form action="/Persons/EditPhoto/123" method="post">
<input type="hidden" name="ID" value="123"><input type="hidden" name="__RequestVerificationToken" value="synthetic">
<input type="file" name="file"><button type="button" id="saveBtn">Save</button>
<button type="button" id="removeBtn">Remove</button></form></div>
<script>formData.append("croppedImage", blob); form.serialize();</script>`;
const loginFields =
  '<input type="email" name="Email"><input type="password" name="Password"><input type="checkbox" name="RememberMe" value="true">';
const authForm = (fields = loginFields, extra = "") =>
  '<form action="/Account/Login" method="post"><input type="hidden" name="__RequestVerificationToken" value="synthetic">' +
  fields +
  extra +
  "</form>";
let releaseLogin;
let pausedWeek;
let splitHomework = false;
let lessonCase;
function answerSource() {
  const { text, filename } = lessonCase;
  const files = filename
    ? [
        {
          id: "sample-only",
          name: filename,
          path: "https://schoolappweb.blob.core.windows.net/test/synthetic.txt",
        },
      ]
    : [];
  return `<div class="modal-content"><div class="modal-body">
  <div class="form-group outside-form"><label class="control-label">Завдання</label><div class="form-control" disabled>Виконай вправи 21–24 та поясни розв’язання.</div></div>
  <div class="form-group outside-form"><label class="control-label">Відповідь</label><textarea name="HomeworkAnswer">${text}</textarea></div>
  <div class="form-group"><label class="control-label">Файли</label>
  <form id="dropzone-area" method="post" action="/PupilLesson/HomeworkAnswer">
  <input type="hidden" name="HomeworkAnswer"><input type="hidden" name="RemovedFiles">
  <input type="hidden" name="__RequestVerificationToken" value="synthetic-only"></form>
  </div><button id="btnSaveHomeworkAnswer">Save</button>
  </div></div><script>var myArray=${JSON.stringify(files)}; var options={paramName:"file",maxFilesize:8,acceptedFiles:"image/*,.txt"}; function isValidAnswerOrFiles(){}</script>`;
}
let app, image, chatImage;
let rejectedWrites = 0;
let uploadedProfilePhoto = false;
const ownReactions = new Map();
let rejectReaction = false;
let unrelatedReaction = false;
let reactionWrites = 0;
let sentMessages = [],
  messageWrites = 0,
  reacted = false,
  replyContract,
  sendGate,
  historyGate,
  galleryPhotos,
  batchDeletes,
  editedMessage,
  voiceBytes;
const messageForm = `<form id="main-form" method="post" action="/Messages/SendMessage">
<input type="hidden" name="SenderID" value="123"><input type="hidden" name="RecipientID" value="456">
<textarea name="Message"></textarea><input type="checkbox" name="SendPush" value="true"></form>
<button id="btnSave">Надіслати</button>
<script>const formData = new FormData(); formData.append("files", file); formData.append("audios", blob); formData.append("images", file); const path = "/Messages/SendMessage";</script>`;
const sourceFiles = new Map();
let receiptScenario, currentCatalogue, termChange, extendedDirectory;
let localVault;
test.beforeAll(async () => {
  image = await sharp({
    create: { width: 360, height: 250, channels: 3, background: "#36756e" },
  })
    .jpeg()
    .toBuffer();
  chatImage = await sharp({
    create: { width: 1536, height: 1024, channels: 3, background: "#36756e" },
  })
    .jpeg()
    .toBuffer();
  const records = new Map([["account-binding", { pupil: "123" }]]);
  localVault = records;
  app = await createApplication({
    personal: {
      async api(session, operation) {
        const key = "notebook:" + session.id;
        const store = new PersonalStore({
          get: async () => records.get(key),
          set: async (_, value) => records.set(key, structuredClone(value)),
        });
        return operation
          ? store.mutate(operation)
          : store.view(await store.read());
      },
    },
    vault: {
      init: async () => {},
      get: async (key) => records.get(key),
      set: async (key, value) => records.set(key, structuredClone(value)),
      delete: async (key) => records.delete(key),
    },
    fetchImpl: async (url, opts) => {
      if (url.pathname === "/Account/Login" && opts.method === "POST") {
        const values = new URLSearchParams(opts.body);
        const email = values.get("Email") || "";
        if (email.startsWith("reject@")) {
          await new Promise((resolve) => {
            releaseLogin = resolve;
          });
          return html(
            authForm(
              loginFields,
              '<span class="field-validation-error">Synthetic rejection</span>',
            ),
          );
        }
        if (email.startsWith("captcha@"))
          return html(
            authForm(loginFields, '<div class="captcha-widget"></div>'),
          );
        if (email.startsWith("verify@"))
          return html(
            authForm(
              '<input name="Verification" type="tel" autocomplete="one-time-code">',
            ),
          );
        if (
          values.has("Verification") &&
          values.get("Verification") !== "123456"
        )
          throw new Error("Wrong synthetic verification");
        const withPhoto = email.startsWith("photo@");
        return new Response(null, {
          status: 302,
          headers: {
            location: "/Diary/PupilDiary",
            "set-cookie":
              "identity=" +
              (withPhoto ? "photo" : "initials") +
              "; Path=/; HttpOnly; Secure",
          },
        });
      }
      if (
        url.pathname === "/api/MessageApi/ChangeWallMessageReaction" &&
        opts.method === "POST"
      ) {
        const data = new URLSearchParams(opts.body);
        const match = data.get("ID")?.match(/^(1[0-7]|100)_([0-4])$/);
        if (
          !match ||
          data.get("__RequestVerificationToken") !== "synthetic-token"
        )
          throw new Error("Wrong native reaction contract");
        reactionWrites++;
        if (rejectReaction) return Response.json({ status: false });
        if (unrelatedReaction) return Response.json([{ name: "99_0", id: 1 }]);
        const post = Number(match[1]);
        const choice = Number(match[2]);
        const previous = ownReactions.get(post);
        const changes = [];
        if (previous !== undefined)
          changes.push({ name: post + "_" + previous, id: 2 });
        if (previous === choice) ownReactions.delete(post);
        else {
          ownReactions.set(post, choice);
          changes.push({ name: match[0], id: 1 });
        }
        return Response.json(changes);
      }
      if (url.pathname === "/Messages/LoadMore" && opts.method === "POST") {
        if (url.searchParams.get("lastID") !== "21")
          throw new Error("Wrong message history cursor");
        await historyGate;
        return html(messengerSource({ history: true, galleryPhotos }));
      }
      if (
        url.pathname === "/api/MessageApi/SendMessage" &&
        opts.method === "POST"
      ) {
        const data = new URLSearchParams(opts.body);
        messageWrites++;
        replyContract = [
          data.get("SenderID"),
          data.get("RecipientID"),
          data.get("ReplyMessageID"),
        ];
        if (data.get("Message") === "Невизначене повідомлення")
          throw new Error("Synthetic interrupted write");
        if (data.get("Message") === "Відхилене повідомлення")
          return Response.json({ status: false });
        await sendGate;
        sentMessages.push(data.get("Message"));
        return Response.json({ status: true });
      }
      const operation =
        /^\/Messages\/(EditMessage|DeleteMessage)\/(22|23|26)$/.exec(
          url.pathname,
        );
      if (operation) {
        const edit = operation[1] === "EditMessage";
        if (opts.method === "GET")
          return html(
            `<form method="post" action="${url.pathname}"><input type="hidden" name="ID" value="${operation[2]}"><input type="hidden" name="IsValid" value="true"><input type="hidden" name="__RequestVerificationToken" value="mock">${edit ? '<textarea name="Text">Гаразд, підготую.</textarea>' : ""}</form>`,
          );
        const fields = new URLSearchParams(opts.body);
        if (
          fields.get("ID") !== operation[2] ||
          fields.get("__RequestVerificationToken") !== "mock"
        )
          throw new Error("Wrong message operation");
        if (!edit) batchDeletes?.push(operation[2]);
        if (operation[2] === "23")
          return html('<input type="hidden" name="IsValid" value="false">');
        if (operation[2] === "22")
          editedMessage = edit ? fields.get("Text") : null;
        return html("<main><p>Збережено</p></main>");
      }
      if (url.pathname === "/Messages/SendMessage" && opts.method === "POST") {
        const data = opts.body;
        const voice = data.get("audios");
        if (voice) {
          voiceBytes = Buffer.from(await voice.arrayBuffer());
          sentMessages.push("voice-fixture");
          return Response.json({ status: true });
        }
        if (data.get("images")?.name === "чат.jpg") {
          messageWrites++;
          sentMessages.push(data.get("Message") || "photo-fixture");
          return Response.json({ status: true });
        }
        if (
          data.get("files")?.name !== "ідеї.txt" ||
          data.get("RecipientID") !== "456"
        )
          throw new Error("Wrong message attachment contract");
        messageWrites++;
        sentMessages.push(data.get("Message") || "Вкладення");
        return html(
          '<main><div class="validation-summary-valid"></div></main>',
        );
      }
      if (
        ["/Messages/AddReaction", "/Messages/RemoveReaction"].includes(
          url.pathname,
        ) &&
        opts.method === "POST"
      ) {
        const data = new URLSearchParams(opts.body);
        if (data.get("messageID") !== "21" || data.get("reaction") !== "👍")
          throw new Error("Wrong message reaction contract");
        reacted = url.pathname.endsWith("/AddReaction");
        return html("<span>Confirmed reaction fragment</span>");
      }
      if (url.pathname === "/Messages/SendMessage" && opts.method === "GET")
        return html(messageForm);
      if (url.pathname === "/Messages" && opts.method === "GET") {
        const recipient = url.searchParams.get("recipientID");
        if (receiptScenario && recipient === "456") {
          receiptScenario.opens++;
          receiptScenario.incomingUnread = false;
        }
        return html(
          messengerSource({
            extraTeacher: !!lessonCase,
            recipient: lessonCase?.wrongThread ? "457" : recipient || "456",
            sent: sentMessages,
            reacted,
            own: editedMessage,
            deletableSent: !!batchDeletes,
            photoDeleted: batchDeletes?.includes("26"),
            read: receiptScenario?.outgoingRead ? [22] : [],
            galleryPhotos,
          }),
        );
      }
      if (url.pathname === "/Persons/EditPhoto/123" && opts.method === "POST") {
        const photo = opts.body.get("croppedImage");
        if (
          opts.body.get("ID") !== "123" ||
          opts.body.get("__RequestVerificationToken") !== "synthetic" ||
          photo?.type !== "image/jpeg" ||
          !photo.size
        )
          throw new Error("Wrong synthetic profile upload");
        uploadedProfilePhoto = true;
        return html('<input type="hidden" name="IsValid" value="true">');
      }
      if (lessonCase && url.pathname === "/PupilLesson/LessonView")
        return html(`<div class="modal-content"><div class="modal-header"><h5 class="modal-title">Лінійні рівняння</h5><a class="btn-lesson-fullscreen" href="/PupilLesson/LessonFull?id=123">На весь екран</a></div>
        <div class="modal-body"><div id="TabEditor" data-lesson-pages-viewer><p>Як переносити доданки</p><iframe class="note-video-clip" src="https://www.youtube.com/embed/example"></iframe></div></div></div>`);
      if (lessonCase && url.pathname === "/PupilLesson/HomeworkAnswer") {
        if (opts.method === "POST") {
          lessonCase.posts++;
          expect(opts.body.get("__RequestVerificationToken")).toBe(
            "synthetic-only",
          );
          if (lessonCase.reject) return Response.json({ status: false });
          if (lessonCase.noChange) return Response.json({ status: true });
          lessonCase.text = opts.body.get("HomeworkAnswer");
          if (opts.body.get("RemovedFiles") === "sample-only")
            lessonCase.filename = "";
          lessonCase.filename =
            opts.body.get("file[0]")?.name || lessonCase.filename;
          return Response.json({ status: true });
        }
        return html(answerSource());
      }
      if (opts.method !== "GET") {
        rejectedWrites++;
        throw new Error("Unexpected synthetic school write");
      }
      if (url.pathname === "/Account/Login") return html(authForm());
      if (url.pathname === "/Diary/PupilDiary")
        return html(
          '<select name="PupilID"><option value="123" selected>Олена Приклад</option></select>' +
            '<select name="ClassID"><option value="31" selected>Клас із прикладу</option></select>' +
            performanceFixture(["14.10", "15.10", "16.10", "19.10"])
              .replace(
                'value="1" selected>І семестр',
                url.searchParams.get("SchoolPeriodID") === "2"
                  ? 'value="1">І семестр'
                  : 'value="1" selected>І семестр',
              )
              .replace(
                'value="2">ІІ семестр',
                url.searchParams.get("SchoolPeriodID") === "2"
                  ? 'value="2" selected>ІІ семестр'
                  : 'value="2">ІІ семестр',
              )
              .replace(
                '<select name="SchoolPeriodID">',
                (extendedDirectory
                  ? '<select name="SchoolYearID">' +
                    Array.from(
                      { length: 18 },
                      (_, i) =>
                        '<option value="' +
                        (i + 1) +
                        '" ' +
                        (i === 1
                          ? "disabled"
                          : i + 1 ===
                              Number(url.searchParams.get("SchoolYearID") || 1)
                            ? "selected"
                            : "") +
                        ">" +
                        (2026 - i) +
                        " / " +
                        (2027 - i) +
                        "</option>",
                    ).join("") +
                    "</select>"
                  : "") + '<select name="SchoolPeriodID">',
              ),
        );
      if (url.pathname === "/api/Notifications/Recent")
        return Response.json([
          { header: "Сповіщення з прикладу", text: "Текст" },
        ]);
      if (url.pathname === "/Calendar/Calendar")
        return html(
          '<select id="class"></select><script>let url="/api/CalendarApi/GetClasses"</script>',
        );
      if (url.pathname === "/api/CalendarApi/GetClasses")
        return Response.json([{ id: 31, name: "Приклад" }]);
      if (url.pathname === "/api/CalendarApi/GetCalendarByClass") {
        expect(url.searchParams.get("classId")).toBe("31");
        return Response.json([]);
      }
      if (url.pathname === "/Course/Item") return html(courseSource);
      if (url.pathname === "/Course")
        return html(
          currentCatalogue ? courseCardSource() : otherSources.courses,
        );
      if (currentCatalogue && url.pathname === "/api/TimetableApi/GetClasses")
        return Response.json([{ id: 31, name: "Приклад" }]);
      if (url.pathname === "/api/TimetableApi/GetClasses")
        return Response.json([
          {
            id: 31,
            dateCreated: "2025-09-01T08:00:00",
            dateModified: "2026-11-20T12:30:00",
          },
        ]);
      if (url.pathname === "/api/TimetableApi/GetPupils") {
        expect(url.searchParams.get("ClassId")).toBe("31");
        return Response.json([{ id: 123, fullName: "Олена Приклад" }]);
      }
      if (url.pathname === "/PupilDaybook") {
        const week = url.searchParams.get("WeekDay") || undefined;
        if (termChange) {
          const period = url.searchParams.get("SchoolPeriodID") || "2";
          if (period === "1") return html(daybookFixture(week));
          return html(
            daybookFixture()
              .replace('value="1" selected>І семестр', 'value="1">І семестр')
              .replace('value="2">ІІ семестр', 'value="2" selected>ІІ семестр')
              .replace(
                /<select name="WeekDay">.*?<\/select>/,
                '<select name="WeekDay"><option value="11.02.2026" selected>2–6 листопада</option></select>',
              )
              .replace(
                /(1[2-6])\.10\.2026/g,
                (_, d) => String(Number(d) - 10).padStart(2, "0") + ".11.2026",
              )
              .replaceAll("Алгебра", "Геометрія"),
          );
        }
        if (week === "10.19.2026") await pausedWeek;
        const book = daybookFixture(week, splitHomework);
        return html(
          lessonCase
            ? book
                .replace("Викладач із прикладу", "Марта Приклад")
                .replace(
                  "Опрацюй тему та виконай вправи 21–24.",
                  'Опрацюй тему та виконай вправи 21–24.<img src="https://schoolappweb.blob.core.windows.net/sample/task.jpg" alt="Приклад вправи">',
                )
                .replace("Викладач із прикладу", "Олена Нова")
            : book,
        );
      }
      if (url.pathname === "/PupilLesson/HomeworkAnswer")
        return html(
          '<div class="modal-content"><div class="modal-body"><div class="outside-form"><div class="form-control" disabled>Домашнє завдання із прикладу</div></div></div></div>',
        );
      if (url.pathname === "/ElectronicLibrary") return html(ebookLanding);
      if (url.pathname === "/ElectronicLibrary/List")
        return html(ebookList(Number(url.searchParams.get("page") || 1)));
      if (
        url.pathname === "/sample/ebook.pdf" &&
        url.hostname === "schoolappweb.blob.core.windows.net"
      )
        return new Response("%PDF-1.4\n%%EOF", {
          headers: { "content-type": "application/pdf" },
        });
      if (url.pathname === "/Profile")
        return html(
          nativeProfileFixture(
            uploadedProfilePhoto ||
              /identity=photo/.test(
                opts.headers.Cookie || opts.headers.cookie || "",
              ),
          )
            .replace(
              '<div class="row row-profile">',
              '<div class="row row-profile"><div data-module-url="/ProfileModule/PupilClassPupilsPartial/123?type=5"></div>',
            )
            .replace(
              '<nav class="sidebar">',
              '<nav class="sidebar"><a href="/ElectronicLibrary">Е-бібліотека</a><a href="/Messages">Повідомлення</a><a href="/Course">Курси</a>' +
                (currentCatalogue
                  ? '<a href="/Calendar/Calendar">Календар</a>'
                  : ""),
            ),
        );
      if (url.pathname === "/ClassWall")
        return html(nativeWallFixture({ ownReactions }));
      if (url.pathname === "/ProfileModule/PupilClassPupilsPartial/123")
        return html(
          '<div class="list-group"><div class="list-group-item"><div class="d-flex"><div class="align-self-start"><img class="circle thumb64" src="https://schoolappweb.blob.core.windows.net/sample/classmate.jpg"></div><div class="flex-fill"><p><strong>Приклад Богдан</strong></p></div></div></div>' +
            (extendedDirectory
              ? Array.from(
                  { length: 9 },
                  (_, i) =>
                    '<div class="list-group-item"><div class="media-body"><p>Учень ' +
                    (i + 1) +
                    "</p></div></div>",
                ).join("")
              : "") +
            "</div>",
        );
      if (url.pathname === "/ProfileModule/PupilTeachersPartial/123")
        return html(
          '<div class="list-group"><div class="list-group-item"><div class="d-flex"><div class="align-self-start"><img class="thumb64 circle" src="https://schoolappweb.blob.core.windows.net/sample/teacher.jpg"></div><div class="flex-fill"><p><strong><span>Марта Приклад</span></strong></p><small>Геометрія</small><a href="/Messages?senderID=123&amp;recipientID=456">Чат</a></div></div></div></div>',
        );
      if (url.pathname === "/ClassWall/LoadMore") {
        if (url.searchParams.get("lastTicks") !== "1000")
          throw new Error("Incorrect synthetic feed cursor");
        return html(nativeWallFixture({ morePage: true, ownReactions }));
      }
      if (url.pathname === "/Persons/EditPhoto/123") return html(photoForm);
      if (url.pathname === "/sample/voice-message.wav" && voiceBytes)
        return new Response(voiceBytes, {
          headers: { "content-type": "audio/wav" },
        });
      if (
        url.hostname === "schoolappweb.blob.core.windows.net" &&
        url.pathname.startsWith("/sample/")
      ) {
        sourceFiles.set(url.pathname, (sourceFiles.get(url.pathname) || 0) + 1);
        return new Response(
          /^\/sample\/chat-(picture|gallery-\w+)\.jpg$/.test(url.pathname)
            ? chatImage
            : image,
          {
            headers: { "content-type": "application/octet-stream" },
          },
        );
      }
      throw new Error("Unexpected synthetic read: " + url.pathname);
    },
  });
});
test.afterAll(async () => {
  await app.close();
  expect(rejectedWrites).toBe(0);
});

async function skipOnboarding(page) {
  const guide = page.locator("#onboarding");
  await guide.locator(".intro-skip").click();
  await expect(guide).toHaveCount(0);
}

async function login(page, withPhoto, { skipGuide = true } = {}) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => {
    if (!/abort|cancel/i.test(request.failure()?.errorText || ""))
      errors.push(request.failure()?.errorText);
  });
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      new URL(response.url()).pathname.startsWith("/api/")
    )
      errors.push(response.status() + ": " + new URL(response.url()).pathname);
  });
  await page.addInitScript(() =>
    sessionStorage.setItem("vtoday-browser-continue", "yes"),
  );
  await page.goto(app.origin);
  await page
    .locator('[name="Email"]')
    .fill(withPhoto ? "photo@example.invalid" : "initials@example.invalid");
  await page.locator('[name="Password"]').fill("synthetic-password");
  await page.locator("#login-form button[type=submit]").click();
  if (skipGuide) await skipOnboarding(page);
  await expect(
    page.getByRole("navigation", { name: "Основні розділи" }),
  ).toBeVisible();
  return errors;
}

async function capture(page, info, name) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: info.outputPath(name + ".png"),
    animations: "disabled",
  });
}

test.describe("Liquid Glass at high pixel density", () => {
  test.use({
    deviceScaleFactor: async ({ viewport }, use) => {
      await use(viewport.width < 500 ? 3 : viewport.width < 1000 ? 2 : 1);
    },
  });
  test("lesson workspace opens an authorized teacher, returns and verifies homework uploads", async ({
    page,
    browserName,
  }, info) => {
    lessonCase = { text: "", filename: "", posts: 0, reject: false };
    try {
      const writes = messageWrites;
      await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
      const auth = page.waitForResponse((r) =>
        r.url().endsWith("/api/auth/login"),
      );
      const errors = await login(page, false);
      const { cacheScope } = await (await auth).json();
      await page.evaluate(
        (scope) =>
          localStorage.setItem(
            "vtoday-confirmation:" + scope + ":important",
            "on",
          ),
        cacheScope,
      );
      const sheet = page.locator("#lesson-sheet");
      await page.locator(".lesson-tap").first().press("Enter");
      await expect(sheet).toBeVisible();
      await expect(sheet.locator(".homework-photo img")).toBeVisible();
      await sheet.locator(".homework-photo button").click();
      await expect(
        page.locator(".attachment-gallery[open] img").first(),
      ).toBeVisible();
      await page
        .locator('.attachment-gallery [aria-label="Закрити фото"]')
        .click();
      await expect(page.locator(".attachment-gallery[open]")).toHaveCount(0);
      await capture(page, info, "lesson-plain");
      await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(true));
      const contact = sheet.getByRole("button", { name: "Написати вчителю" });
      const filter = browserName === "webkit" ? "pane" : "backdrop";
      await expect(contact).not.toHaveAttribute("data-liquid-filter", filter);
      await expect(sheet.locator(".lesson-initials")).toHaveCount(0);
      await expect(page.locator("#close-lesson")).toHaveAttribute(
        "data-liquid-filter",
        filter,
      );
      await capture(page, info, "lesson-glass");
      await contact.click();
      await expect(page.locator(".messenger.chat-active")).toBeVisible();
      await expect(page.locator("#view-title")).toContainText("Марта Приклад");
      await expect(page.locator(".chat-input-line .chat-bell")).toHaveAttribute(
        "data-liquid-filter",
        filter,
      );
      await capture(page, info, "lesson-chat");
      const draft = page.locator(".chat-input-line textarea");
      await draft.fill("Чернетка повідомлення");
      await expect(page.locator(".chat-input-line .chat-send")).toHaveAttribute(
        "data-liquid-filter",
        filter,
      );
      await page.getByRole("button", { name: "До уроку" }).click();
      await expect(sheet).toBeVisible();
      await contact.click();
      await expect(draft).toHaveValue("Чернетка повідомлення");
      await page.getByRole("button", { name: "До уроку" }).click();
      await expect(sheet).toBeVisible();
      expect(messageWrites).toBe(writes);
      await sheet.locator(".lesson-materials").click();
      const reader = page.locator(".lesson-reader");
      await expect(reader.locator("h2")).toHaveText("Лінійні рівняння");
      await expect(reader.locator("a")).toHaveAttribute(
        "href",
        "https://www.youtube.com/watch?v=example",
      );
      await reader.getByRole("button", { name: "На весь екран" }).click();
      await expect(reader.locator("dialog")).toContainText(
        "Як переносити доданки",
      );
      await capture(page, info, "lesson-materials");
      await reader.getByRole("button", { name: "Згорнути" }).click();
      await expect(reader.locator("dialog")).toHaveCount(0);
      await page.locator("#back").click();
      await expect(sheet).toBeVisible();
      await sheet.locator(".lesson-answer").click();
      const editor = page.locator(".answer-editor");
      const input = editor.locator("textarea");
      await expect(input).toBeVisible();
      const assignment = page.locator(".answer-screen > .source-document");
      await expect(assignment).toContainText("Виконай вправи");
      await expect(assignment.locator(".homework-photo img")).toBeVisible();
      await expect(assignment).not.toContainText(/Завдання|Відповідь|Файли/);
      await expect(editor.locator("input[type=file]")).toHaveAttribute(
        "accept",
        "image/*,.txt",
      );
      await input.fill("1");
      await editor.locator(".answer-submit").click();
      await expect(editor.locator(".answer-status-line")).toContainText(
        "5 літер",
      );
      expect(lessonCase.posts).toBe(0);
      await input.fill("Отримала x = 7.");
      const size = page.viewportSize();
      await page.setViewportSize({ ...size, height: size.height - 315 });
      await expect(input).toBeFocused();
      await expect(input).toBeInViewport();
      await page.setViewportSize(size);
      const file = editor.locator("input[type=file]");
      await file.setInputFiles({
        name: "unsupported.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.from("test"),
      });
      await expect(editor.locator(".answer-status-line")).toContainText(
        "формат файлу",
      );
      await expect(editor.locator(".answer-file-open")).toHaveCount(0);
      await file.setInputFiles({
        name: "Розв’язання.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("x = 7"),
      });
      await editor.locator(".answer-file-open").click();
      await expect(page.locator(".answer-preview pre")).toHaveText("x = 7");
      await page.getByRole("button", { name: "Закрити перегляд" }).click();
      expect(lessonCase.posts).toBe(0);
      await capture(page, info, "answer-draft");
      await page.locator('#navigation button[data-primary="daybook"]').click();
      await expect(sheet).toBeVisible();
      await sheet.locator(".lesson-answer").click();
      await expect(input).toHaveValue("Отримала x = 7.");
      await expect(editor.locator(".answer-file-open")).toContainText(
        "Розв’язання.txt",
      );
      const submit = editor.locator(".answer-submit");
      lessonCase.reject = true;
      await submit.click();
      await expect(editor.getByRole("status")).toContainText("відхилив");
      await expect(input).toHaveValue("Отримала x = 7.");
      lessonCase.reject = false;
      lessonCase.noChange = true;
      await submit.click();
      await expect(editor.getByRole("status")).toContainText("не підтверджено");
      await expect(editor.locator(".answer-file-open")).toContainText(
        "Розв’язання.txt",
      );
      lessonCase.noChange = false;
      await submit.click();
      await expect(editor.getByRole("status")).toHaveText(
        "Відповідь збережено",
      );
      expect(lessonCase.filename).toBe("Розв’язання.txt");
      await expect(
        editor.locator(".answer-saved [data-answer-file-id]"),
      ).toContainText("Розв’язання.txt");
      await capture(page, info, "answer-saved");
      await submit.click();
      await expect(editor.getByRole("status")).toHaveText(
        "У відповіді немає змін.",
      );
      await editor.getByRole("checkbox").check();
      await submit.click();
      await expect(page.locator("#confirmation")).toBeVisible();
      await page.locator("#cancel-action").click();
      expect(lessonCase.posts).toBe(3);
      await submit.click();
      await page.locator("#confirm-action").click();
      await expect(editor.getByRole("status")).toHaveText(
        "Відповідь збережено",
      );
      expect(lessonCase.filename).toBe("");
      expect(lessonCase.posts).toBe(4);
      await page.getByRole("button", { name: "До уроку" }).click();
      await expect(sheet).toBeVisible();
      await expect(sheet.locator(".lesson-answer")).toContainText(
        "Переглянути відповідь",
      );
      await sheet.locator("#close-lesson").click();
      await expect(sheet).toBeHidden();
      await page.locator(".lesson-tap").nth(1).press("Enter");
      await sheet.getByRole("button", { name: "Написати вчителю" }).click();
      await expect(page.locator(".messenger.chat-active")).toBeVisible();
      await expect(page.locator("#view-title")).toContainText("Олена Нова");
      await page.locator("#back").click();
      await expect(sheet).toBeVisible();
      await sheet.locator("#close-lesson").click();
      await expect(sheet).toBeHidden();
      lessonCase.wrongThread = true;
      await page.locator(".lesson-tap").first().press("Enter");
      await contact.click();
      await expect(page.locator(".lesson-picker-note")).toBeVisible();
      await expect(page.locator(".messenger.chat-active")).toHaveCount(0);
      await page.locator("#back").click();
      await expect(sheet).toBeVisible();
      lessonCase.wrongThread = false;
      await sheet.locator("#close-lesson").click();
      await expect(sheet).toBeHidden();
      await page.locator(".lesson-tap").nth(2).press("Enter");
      await sheet.getByRole("button", { name: "Написати вчителю" }).click();
      await expect(
        page.locator(".chat-contact-tabs [data-category=teachers]"),
      ).toHaveAttribute("aria-pressed", "true");
      await page.locator(".chat-person").first().click();
      await expect(page.locator(".messenger.chat-active")).toBeVisible();
      await page.locator("#back").click();
      await expect(sheet).toBeVisible();
      expect(messageWrites).toBe(writes);
      expect(errors).toEqual([]);
    } finally {
      lessonCase = null;
    }
  });
  test("section headers pin their original controls and preserve scroll through appearance changes", async ({
    page,
    browserName,
  }, info) => {
    await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
    const mobile = info.project.use.hasTouch;
    if (mobile)
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "platform", { value: "MacIntel" });
        Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
        Object.defineProperty(navigator, "standalone", { value: true });
      });
    const errors = await login(page, false);
    await expect(page.locator("#workspace")).not.toHaveClass(/login-arrival/);
    const tabs = page.getByRole("navigation", { name: "Основні розділи" });
    const header = page.locator("#app-header");
    const title = header.locator(".section-title");
    const checkLenses = async (count) => {
      await expect(header).not.toHaveAttribute("data-liquid-filter", /.+/);
      await expect(header).toHaveCSS("backdrop-filter", "none");
      await expect(header).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const kind = browserName === "webkit" ? "pane" : "backdrop";
      count += await header.locator(".choice-trigger").count();
      await expect(
        header.locator('[data-liquid-filter="' + kind + '"]'),
      ).toHaveCount(count);
      const parts = await header.evaluate((node) =>
        [...node.querySelectorAll("[data-liquid-filter]")].map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            x: rect.x,
            right: rect.right,
            w: rect.width,
            h: rect.height,
            r: parseFloat(getComputedStyle(el).borderRadius),
            button: el.matches("button:not(.choice-trigger)"),
            filter: (
              el.querySelector(":scope > .liquid-pane") || el
            ).style.getPropertyValue("--liquid-optical-filter"),
          };
        }),
      );
      expect(new Set(parts.map((p) => p.filter)).size).toBe(count);
      for (const [i, part] of parts.entries()) {
        expect(part.h).toBe(44);
        if (part.button) expect(part.w).toBe(44);
        expect(part.r).toBeGreaterThanOrEqual(22);
        if (i) expect(part.x - parts[i - 1].right).toBeGreaterThanOrEqual(7);
      }
    };
    const pull = async (lens) => {
      const box = await lens.boundingBox();
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await expect(lens).toHaveAttribute("data-liquid-pressed", "");
      // A stationary contact must lift before the first pointermove.
      await expect
        .poll(async () => (await lens.boundingBox()).width)
        .toBeGreaterThan(box.width + 14);
      const lifted = await lens.boundingBox();
      expect(lifted.width).toBeLessThan(box.width + 18);
      expect(lifted.y).toBeGreaterThanOrEqual(0);
      await expect(lens).toHaveAttribute("data-liquid-pull", "press");
      await page.mouse.move(x, y + 58, { steps: 4 });
      await expect
        .poll(() =>
          lens.evaluate((el) =>
            parseFloat(getComputedStyle(el).getPropertyValue("--pull-sy")),
          ),
        )
        .toBeGreaterThan(1.01);
      await expect
        .poll(async () => {
          const bounds = await lens.boundingBox();
          return bounds.height / box.height / (bounds.width / box.width);
        })
        .toBeGreaterThan(1.04);
      await expect(header.locator("[data-liquid-pull]")).toHaveCount(1);
      await expect(header.locator("[data-liquid-pressed]")).toHaveCount(1);
      await page.mouse.up();
      await expect(lens).not.toHaveAttribute("data-liquid-pull", /.+/);
    };
    const boxes = () =>
      header.evaluate((node) =>
        [node.querySelector("h1"), node.querySelector(".header-actions")].map(
          (el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [x, y, width, height];
          },
        ),
      );
    const glass = (on) =>
      page.evaluate((on) => window.vTodayAppearance.setLiquidGlass(on), on);
    const scroll = (y) =>
      page.evaluate(
        ({ mobile, y }) => {
          const port =
            document.querySelector(".wide-workspace #view .marks-overview") ||
            (mobile ? document.body : document.scrollingElement);
          if (y !== null) port.scrollTop = y;
          return port.scrollTop;
        },
        { mobile, y },
      );
    await page
      .locator("#main-content")
      .evaluate((node) => (node.style.minHeight = "230vh"));
    const wide = await page.locator("html.wide-workspace").count();
    for (const [i, name] of ["Успішність", "Інше", "Профіль"].entries()) {
      await glass(false);
      await tabs.getByRole("button", { name }).click();
      await expect(header.locator("h1")).toHaveText(
        wide && i === 1 ? "Стіна класу" : name,
      );
      await expect(
        header.getByRole("button", {
          name: i === 1 && !wide ? "Сповіщення School Today" : "Оновити дані",
        }),
      ).toBeVisible();
      await header.evaluate((node) =>
        Promise.allSettled(
          node.getAnimations({ subtree: true }).map((a) => a.finished),
        ),
      );
      await expect(header).toHaveCSS("position", "fixed");
      await expect(header).toHaveCSS("backdrop-filter", "none");
      const bounded = await page
        .locator(".wide-workspace #view .marks-overview")
        .count();
      await page.locator("#main-content").evaluate((n, bounded) => {
        n.style.minHeight = bounded ? "" : "230vh";
        if (bounded)
          n.querySelector(".marks-overview").lastElementChild.style.minHeight =
            "230vh";
      }, bounded);
      const original = await boxes();
      expect(original[1][3]).toBe(44);
      await scroll(0);
      const view = page.locator("#view");
      const start = await view.boundingBox();
      const panel = await header.boundingBox();
      expect(start.y).toBeGreaterThanOrEqual(panel.y + panel.height);
      expect(await scroll(128)).toBe(128);
      expect(await boxes()).toEqual(original);
      await glass(true);
      await checkLenses(2);
      expect(panel.height).toBe(52);
      expect((await title.boundingBox()).width).toBeLessThan(panel.width / 2);
      expect(await boxes()).toEqual(original);
      expect(await scroll(null)).toBe(128);
      expect((await view.boundingBox()).y).toBeCloseTo(
        start.y - (bounded ? 0 : 128),
        1,
      );
      await page.screenshot({
        path: info.outputPath("section-header-" + i + ".png"),
        scale: "css",
      });
      if (name === "Успішність") {
        await scroll(0);
        await page
          .locator(".subject-master")
          .getByRole("button", { name: /Біологія/ })
          .click();
        await expect(header.locator("h1")).toHaveText(
          wide ? "Успішність" : "Біологія",
        );
        await expect(page.locator(".grade-list")).toBeVisible();
        await checkLenses(wide ? 2 : 3);
        await page.screenshot({
          path: info.outputPath("biology.png"),
          scale: "css",
        });
        await pull(header.locator("#refresh"));
        await pull(title);
        if (wide) await page.locator(".marks-home").click();
        else {
          await pull(header.locator("#back"));
          await header.locator("#back").click();
        }
        await expect(header.locator("h1")).toHaveText(name);
        await checkLenses(2);
        await expect.poll(boxes).toEqual(original);
      }
      if (name === "Інше" && !wide) {
        await pull(header.locator(".header-actions button:visible"));
        await header
          .getByRole("button", { name: "Сповіщення School Today" })
          .click();
        await expect(page.locator(".other-notification")).toHaveText(
          /Сповіщення з прикладу/,
        );
        await header.locator("#back").click();
        await expect(header.locator("h1")).toHaveText(name);
        await expect.poll(() => scroll(null)).toBe(128);
        await expect.poll(boxes).toEqual(original);
      }
      await scroll(1e5);
      expect(await boxes()).toEqual(original);
      await glass(false);
      await expect(
        header.locator("[data-liquid-filter], .liquid-pane"),
      ).toHaveCount(0);
      expect(await boxes()).toEqual(original);
      await scroll(0);
    }
    await glass(true);
    await page
      .getByRole("button", { name: "Налаштування SchoolToday+" })
      .click();
    await expect(title).toHaveText(
      wide ? /Оформлення/ : /Налаштування SchoolToday/,
    );
    await expect(header.locator("#refresh")).toBeHidden();
    await checkLenses(2);
    await page.screenshot({
      path: info.outputPath("settings-header.png"),
      scale: "css",
    });
    // Text zoom and long nested titles must leave the first notice accessible.
    await header.locator("h1").evaluate((title) => {
      title.textContent = "Довгий заголовок розділу ".repeat(4);
      title.style.fontSize = "26px";
      document.getElementById("notice").textContent = "Статус";
    });
    await expect
      .poll(async () => {
        const box = await header.boundingBox();
        const notice = await page.locator("#notice").boundingBox();
        return box.height > 58 && notice.y >= box.y + box.height;
      })
      .toBe(true);
    await header.locator("h1").evaluate((title) => {
      title.style.removeProperty("font-size");
      document.getElementById("notice").textContent = "";
    });
    await glass(true);
    await tabs.getByRole("button", { name: "Щоденник" }).click();
    await expect(header).toBeHidden();
    await expect(header.locator(".liquid-pane")).toHaveCount(0);
    await expect(page.locator(".diary-top #refresh")).not.toHaveAttribute(
      "data-liquid-filter",
      /.+/,
    );
    await expect(page.locator(".diary-top")).toHaveAttribute(
      "data-liquid-filter",
      /.+/,
    );
    expect(errors).toEqual([]);
  });
  test("native iOS scrolling keeps both glass panels pinned and restores the lesson position", async ({
    page,
    browserName,
  }, info) => {
    await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
    await page.addInitScript(() => {
      // Exercise the iOS scrollport branch on desktop engines too.
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
      Object.defineProperty(navigator, "standalone", { value: true });
      const attach = Element.prototype.attachShadow;
      window.pageMirrors = new WeakMap();
      Element.prototype.attachShadow = function (options) {
        const shadow = attach.call(this, options);
        if (this.classList.contains("liquid-pane-renderer"))
          window.pageMirrors.set(this, shadow);
        return shadow;
      };
    });
    const errors = await login(page, false);
    const list = page.locator(".lesson-list");
    await expect(list).toBeVisible();
    await expect(page.locator("#workspace")).not.toHaveClass(/login-arrival/);
    await page.evaluate(() => {
      window.vTodayAppearance.setLiquidGlass(true);
      document.querySelector("#main-content").style.minHeight = "230vh";
    });
    const bar = page.locator(".diary-top"),
      dock = page.locator("#navigation");
    await expect(dock).toHaveAttribute(
      "data-liquid-filter",
      browserName === "chromium" ? "backdrop" : "pane",
    );
    await expect(page.locator("body")).toHaveCSS(
      "overscroll-behavior-y",
      "contain",
    );
    await expect(page.locator("html")).toHaveCSS(
      "overscroll-behavior-y",
      "none",
    );
    const position = () =>
      page.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        return [
          scrollY,
          document.body.scrollTop,
          box(".diary-top").top,
          box("#navigation").top,
          box(".lesson-list").top,
        ];
      });
    const rest = await position();
    const notice = page.locator("#notice");
    await notice.evaluate((node) => (node.textContent = "Test notice"));
    expect((await notice.boundingBox()).y).toBeGreaterThanOrEqual(
      (await bar.boundingBox()).y + (await bar.boundingBox()).height,
    );
    await notice.evaluate((node) => (node.textContent = ""));
    const max = await page.evaluate(
      () => document.body.scrollHeight - document.body.clientHeight,
    );
    expect(max).toBeGreaterThan(120);
    for (const y of [max, 0, 85]) {
      await page.evaluate((y) => document.body.scrollTo(0, y), y);
      await expect
        .poll(position)
        .toEqual([0, y, rest[2], rest[3], rest[4] - y]);
    }
    if (browserName === "webkit") {
      // Desktop engines clamp programmatic overscroll. Approach both
      // edges and reverse while checking the real mirror, not a mock.
      for (const [y, delta, selector] of [
        [0, 64, "#navigation"],
        [max, -64, ".diary-top"],
      ]) {
        const probe = await page.evaluate(
          ({ y, selector }) => {
            document.body.scrollTo(0, y);
            const node = document.createElement("div");
            node.className = "elastic-probe";
            node.style.cssText =
              "position:relative;width:60%;height:200px;margin-bottom:-200px;background:repeating-linear-gradient(120deg,#004170 0 12px,#f99416 12px 24px);pointer-events:none";
            document.querySelector(".lesson-list").prepend(node);
            node.style.top =
              document.querySelector(selector).getBoundingClientRect().top -
              node.getBoundingClientRect().top -
              55 +
              "px";
            return selector + " .liquid-pane-renderer";
          },
          { y, selector },
        );
        await expect(page.locator(probe)).toBeAttached();
        for (const shift of [0, delta, delta / 2, 0]) {
          await page.evaluate((y) => document.body.scrollTo(0, y), y + shift);
          await expect
            .poll(() =>
              page.evaluate((selector) => {
                const panel = document.querySelector(selector);
                const original = document.querySelector(".elastic-probe");
                const mirror = window.pageMirrors
                  .get(panel.querySelector(".liquid-pane-renderer"))
                  ?.querySelector(".elastic-probe");
                if (!mirror) return Infinity;
                const copy = mirror.closest(".optics-piece");
                const actual =
                  original.getBoundingClientRect().top -
                  panel.getBoundingClientRect().top -
                  panel.clientTop;
                return Math.abs(
                  parseFloat(copy.style.marginTop) +
                    parseFloat(
                      mirror.closest(".optics-position").style.marginTop,
                    ) -
                    actual,
                );
              }, selector),
            )
            .toBeLessThan(0.6);
        }
        await page.evaluate(() => {
          document.querySelector(".elastic-probe").remove();
        });
      }
    }
    await page.evaluate(() => (document.body.scrollTop = 85));
    await expect(bar).toBeVisible();
    await page.screenshot({ path: info.outputPath("pinned-diary.png") });
    await page
      .locator(".lesson-tap")
      .first()
      .evaluate((node) => node.click());
    const sheet = page.locator("#lesson-sheet");
    await expect(sheet).toBeVisible();
    await expect(page.locator("body")).toHaveCSS(
      "overflow-y",
      page.viewportSize().width >= 760 ? "auto" : "hidden",
    );
    await sheet.getByRole("button", { name: "Закрити урок" }).click();
    await expect(sheet).not.toBeVisible();
    await expect
      .poll(position)
      .toEqual([0, 85, rest[2], rest[3], rest[4] - 85]);
    await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(false));
    await expect(dock).not.toHaveAttribute("data-liquid-filter", /.+/);
    await expect
      .poll(() => page.evaluate(() => document.body.scrollTop))
      .toBe(85);
    expect(errors).toEqual([]);
  });
  test("Liquid Glass keeps the lesson mirror aligned during a live drag", async ({
    page,
    browserName,
  }, info) => {
    await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
    await page.addInitScript(() => {
      const attach = Element.prototype.attachShadow;
      window.sheetScenes = new WeakMap();
      Element.prototype.attachShadow = function (options) {
        const shadow = attach.call(this, options);
        if (this.classList.contains("liquid-pane-renderer"))
          window.sheetScenes.set(this, shadow);
        return shadow;
      };
    });
    const errors = await login(page, false);
    await page.locator(".daybook-view").evaluate((view) => {
      window.vTodayAppearance.setLiquidGlass(true);
      const stripe = document.createElement("div");
      stripe.className = "drag-probe";
      Object.assign(stripe.style, {
        position: "fixed",
        ...(document.documentElement.classList.contains("wide-workspace")
          ? { top: "164px" }
          : { bottom: "26px" }),
        left: "20%",
        width: "60%",
        height: "65px",
        background:
          "repeating-linear-gradient(120deg,#004170 0 12px,#f99416 12px 24px)",
        pointerEvents: "none",
      });
      view.append(stripe);
    });
    await expect(page.locator("html")).toHaveCSS(
      "overscroll-behavior-y",
      await page.evaluate(() =>
        document.documentElement.classList.contains("native-page")
          ? "none"
          : "auto",
      ),
    );
    await page.locator(".lesson-tap").first().click();
    const sheet = page.locator("#lesson-sheet");
    await expect(sheet).toHaveAttribute(
      "data-liquid-filter",
      browserName === "chromium" ? "backdrop" : "pane",
    );
    await expect(sheet).not.toHaveAttribute("data-motion", /.+/);
    await expect(sheet.locator("#lesson-content")).toHaveCSS(
      "overscroll-behavior-y",
      "contain",
    );
    const header = sheet.locator(".sheet-header");
    const box = await header.boundingBox();
    const x = box.x + 30,
      y = box.y + 10;
    await page.mouse.move(x, y);
    await page.mouse.down();
    if (browserName === "webkit") {
      await sheet.evaluate((node) => {
        window.offsetErrors = [];
        node.addEventListener("vtoday-sheet-move", () => {
          const scene = window.sheetScenes.get(
            node.querySelector(".liquid-pane-renderer"),
          );
          const copy = scene.querySelector(".drag-probe");
          const top =
            document.querySelector(".drag-probe").getBoundingClientRect().top -
            node.getBoundingClientRect().top -
            node.clientTop;
          window.offsetErrors.push(
            copy
              ? Math.abs(
                  parseFloat(copy.closest(".optics-piece").style.marginTop) -
                    top,
                )
              : Infinity,
          );
        });
      });
    }
    for (const dy of [25, 65, 100, 60, 24]) {
      await page.mouse.move(x, y + dy);
      await expect
        .poll(async () => Math.abs((await header.boundingBox()).y - box.y - dy))
        .toBeLessThan(1);
      if (dy === 100)
        await page.screenshot({ path: info.outputPath("lesson-drag.png") });
    }
    if (browserName === "webkit") {
      const deltas = await page.evaluate(() => window.offsetErrors);
      expect(deltas.length).toBeGreaterThanOrEqual(5);
      expect(Math.max(...deltas)).toBeLessThan(0.6);
    }
    await page.mouse.up();
    await expect(sheet).toBeVisible();
    await expect(sheet).not.toHaveAttribute("data-dragging", /.+/);
    await sheet.getByRole("button", { name: "Закрити урок" }).click();
    await expect(sheet).not.toBeVisible();
    expect(errors).toEqual([]);
  });
  test("Liquid Glass springs follow pulls, damp reversals and leave navigation usable", async ({
    page,
  }, info) => {
    await page.clock.install({ time: new Date("2026-10-12T12:00:00Z") });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const errors = await login(page, false);
    await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(true));
    const panel = page.locator(".diary-top");
    // The week picker can be replaced as the calendar syncs. Refresh persists.
    const button = panel.locator("#refresh");
    const tabs = page.getByRole("navigation", { name: "Основні розділи" });
    await expect(
      page.locator(".daybook-view .lesson-card").first(),
    ).toBeVisible();
    const lens = tabs.locator(".nav-lens");
    await button.click({ trial: true });
    const pointer = async (node, type, dx = 0, dy = 0) =>
      node.evaluate(
        (node, { type, dx, dy }) => {
          if (type === "pointerdown") {
            const box = node.getBoundingClientRect();
            node.origin = [box.left + box.width / 2, box.top + box.height / 2];
          }
          const [x, y] = node.origin;
          node.dispatchEvent(
            new PointerEvent(type, {
              pointerType: "touch",
              pointerId: 12,
              isPrimary: true,
              bubbles: true,
              clientX: x + dx,
              clientY: y + dy,
            }),
          );
        },
        { type, dx, dy },
      );
    const pull = (node) =>
      node.evaluate((node) => {
        const style = getComputedStyle(node);
        return [
          "--pull-x",
          "--pull-y",
          "--pull-sx",
          "--pull-sy",
          "--pull-light",
        ].map((key) => parseFloat(style.getPropertyValue(key)));
      });
    for (const [element, dx, dy] of [
      [button, 22, -14],
      [panel, -22, 14],
    ]) {
      await pointer(element, "pointerdown");
      await pointer(element, "pointermove", dx, dy);
      await expect
        .poll(async () => (await pull(element))[4])
        .toBeGreaterThan(24);
      const [x, y, sx, sy] = await pull(element);
      expect(Math.sign(x)).toBe(Math.sign(dx));
      expect(Math.sign(y)).toBe(Math.sign(dy));
      expect(Math.abs(x)).toBeLessThan(element === panel ? 1 : 6);
      if (element === button) expect(Math.abs(x)).toBeGreaterThan(2);
      expect(sx).toBeGreaterThan(1);
      expect(sx).toBeLessThan(element === panel ? 1.02 : 1.15);
      expect(sy).toBeGreaterThan(0.96);
      await page.screenshot({
        path: info.outputPath(
          element === panel ? "panel-pull.png" : "button-pull.png",
        ),
        scale: "css",
      });
      await pointer(element, "pointermove", dx * 2, dy * 2);
      await expect
        .poll(async () => (await pull(element))[2])
        .toBeGreaterThan(sx);
      const mid = (await pull(element))[2];
      await pointer(element, "pointermove", dx * 5, dy * 5);
      await expect
        .poll(async () => (await pull(element))[2])
        .toBeGreaterThan(mid);
      await pointer(element, "pointercancel");
      await expect(element).not.toHaveAttribute("data-liquid-pull", /.+/);
      expect(
        await element.evaluate((node) =>
          node.style.getPropertyValue("--pull-sx"),
        ),
      ).toBe("");
    }
    const day = panel.locator(".date-strip .date-button.selected");
    const checkStrip = async (active) => {
      const pose = () =>
        active.evaluate(
          (button) =>
            getComputedStyle(button.parentElement, "::before").transform,
        );
      const before = await pose();
      await pointer(active, "pointerdown");
      await pointer(active, "pointermove", 14, 3);
      await expect.poll(pose).not.toBe(before);
      await pointer(active, "pointercancel");
      await expect.poll(pose).toBe(before);
    };
    await checkStrip(day);
    const first = tabs.getByRole("button", { name: "Щоденник" });
    await pointer(first, "pointerdown");
    await expect(lens).toHaveCSS("opacity", "1");
    await expect(lens).toHaveAttribute("data-liquid-filter", "pane");
    // Drive the same 16 ms input cadence even on software-rendered WebKit.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 3000));
    await first.evaluate((node) => {
      const nav = node.parentElement;
      const lens = nav.querySelector(".nav-lens");
      const [x, y] = node.origin;
      window.pullFrames = [];
      let i = 0;
      function move() {
        const sign = ++i <= 10 ? 1 : -1;
        const dx = (sign > 0 ? i : 20 - i) * 12;
        node.dispatchEvent(
          new PointerEvent("pointermove", {
            pointerType: "touch",
            pointerId: 12,
            isPrimary: true,
            bubbles: true,
            clientX: x + dx,
            clientY: y + Math.min(12, dx * 0.22),
          }),
        );
        const style = getComputedStyle(nav);
        const { left, width } = lens.getBoundingClientRect();
        window.pullFrames.push({
          sign,
          dockMoved: nav.parentElement.hasAttribute("data-liquid-pull"),
          shift: parseFloat(style.getPropertyValue("--pull-x")),
          scale: parseFloat(style.getPropertyValue("--pull-sx") || "1"),
          error: Math.abs(left + width / 2 - x - dx),
        });
        if (i < 20) requestAnimationFrame(move);
      }
      requestAnimationFrame(move);
    });
    await page.clock.runFor(160);
    await page.screenshot({
      path: info.outputPath("lens-moving.png"),
      scale: "css",
    });
    await page.clock.runFor(160);
    const samples = await page.evaluate(() => window.pullFrames);
    await page.clock.resume();
    expect(samples.some((s) => s.sign === 1 && s.shift < 0)).toBe(true);
    expect(samples.some((s) => s.sign === -1 && s.shift > 0)).toBe(true);
    expect(samples.every((s) => !s.dockMoved)).toBe(true);
    expect(Math.max(...samples.map((s) => s.scale))).toBeGreaterThan(1.16);
    expect(Math.max(...samples.map((s) => s.scale))).toBeLessThan(1.31);
    expect(samples.every((s) => s.error < 2)).toBe(true);
    await expect.poll(async () => (await pull(tabs))[2]).toBeCloseTo(1, 3);
    await pointer(first, "pointerup");
    await expect(tabs).not.toHaveAttribute("data-nav-gesture", /.+/);
    await expect(first).toHaveAttribute("aria-current", "page");
    // A pull that starts on an inactive tab should flex the dock without
    // committing the preview, including after a long hold.
    const dock = page.locator("#navigation");
    const other = tabs.getByRole("button", { name: "Інше" });
    const initial = await dock.boundingBox();
    await pointer(other, "pointerdown");
    await expect(lens).toHaveCSS("opacity", "1");
    await pointer(other, "pointermove", 19, -36);
    await expect
      .poll(async () => (await dock.boundingBox()).height)
      .toBeGreaterThan(initial.height + 1);
    await expect(tabs).toHaveAttribute("data-nav-gesture", "dragging");
    const moved = await dock.boundingBox();
    const centerShift = (box) => [
      box.x - initial.x + (box.width - initial.width) / 2,
      box.y - initial.y + (box.height - initial.height) / 2,
    ];
    const [offsetX, offsetY] = centerShift(moved);
    expect(Math.abs(offsetX)).toBeLessThan(0.5);
    expect(offsetY).toBeGreaterThan(-0.8);
    expect(offsetY).toBeLessThan(0);
    await page.screenshot({
      path: info.outputPath("dock-pull.png"),
      scale: "css",
    });
    await pointer(other, "pointerup", 19, -36);
    await expect(dock).not.toHaveAttribute("data-liquid-pull", /.+/);
    await expect(first).toHaveAttribute("aria-current", "page");
    expect(await dock.boundingBox()).toEqual(initial);
    // Compose pulls and slides in either order without lifting the finger.
    for (const verticalFirst of [false, true]) {
      const width = (await first.boundingBox()).width;
      await pointer(first, "pointerdown");
      await pointer(
        first,
        "pointermove",
        verticalFirst ? 0 : width / 2,
        verticalFirst ? -38 : 0,
      );
      await pointer(first, "pointermove", width, -38);
      await expect(tabs.locator(".nav-drag-target")).toHaveText("Успішність");
      await expect.poll(async () => (await pull(dock))[1]).toBeLessThan(-0.25);
      await expect(lens).toHaveCSS("opacity", "1");
      await pointer(first, "pointermove", 2 * width, -38);
      await expect(other).toHaveClass(/nav-drag-target/);
      expect((await dock.boundingBox()).height).toBeGreaterThan(
        initial.height + 1,
      );
      await pointer(first, "pointercancel");
      await expect(tabs).not.toHaveAttribute("data-nav-gesture", /.+/);
      await expect(dock).not.toHaveAttribute("data-liquid-pull", /.+/);
      await expect(first).toHaveAttribute("aria-current", "page");
    }
    const tune = (value) =>
      page.evaluate(
        (value) => window.vTodayAppearance.setGlassTuning("elasticity", value),
        value,
      );
    await pointer(first, "pointerdown");
    await pointer(first, "pointermove", -40, 0);
    await expect
      .poll(async () => (await dock.boundingBox()).width)
      .toBeGreaterThan(initial.width + 3);
    expect(Math.abs(centerShift(await dock.boundingBox())[0])).toBeLessThan(
      0.5,
    );
    await pointer(first, "pointermove", -135, 0);
    await expect
      .poll(async () => (await dock.boundingBox()).width)
      .toBeGreaterThan(initial.width + 5);
    const shifted = centerShift(await dock.boundingBox())[0];
    expect(shifted).toBeLessThan(-0.7);
    expect(shifted).toBeGreaterThan(-1.5);
    await pointer(first, "pointercancel");
    await tune(200);
    await pointer(button, "pointerdown");
    await pointer(button, "pointermove", 24, 0);
    await expect.poll(async () => (await pull(button))[0]).toBeGreaterThan(5);
    await tune(0);
    await expect(page.locator("[data-liquid-pull]")).toHaveCount(0);
    await pointer(button, "pointerup");
    await pointer(first, "pointerdown");
    await pointer(first, "pointermove", 42, 5);
    await expect(lens).toHaveCSS("opacity", "1");
    await expect(lens).toHaveAttribute("data-liquid-filter", "pane");
    await expect(page.locator("[data-liquid-pull]")).toHaveCount(0);
    await pointer(first, "pointercancel");
    await tune(100);
    await page.evaluate(() =>
      window.vTodayAppearance.setGlassTuning("refraction", 0),
    );
    await pointer(button, "pointerdown");
    await pointer(button, "pointermove", 18, 8);
    await expect(button).toHaveAttribute("data-liquid-pull", "surface");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(button).not.toHaveAttribute("data-liquid-pull", /.+/);
    await pointer(button, "pointercancel");
    await pointer(button, "pointerdown");
    await pointer(button, "pointermove", 18, 8);
    await pointer(button, "pointerup");
    await expect(button).not.toHaveAttribute("data-liquid-pull", /.+/);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await tabs.getByRole("button", { name: "Успішність" }).click();
    for (const selector of [".subject-row", ".grade-entry"]) {
      const row = page.locator(selector).first();
      await row.click({ trial: true });
      await pointer(row, "pointerdown");
      await pointer(row, "pointermove", 40, 0);
      await expect.poll(async () => (await pull(row))[0]).toBeGreaterThan(1.6);
      await pointer(row, "pointercancel");
      await expect(row).not.toHaveAttribute("data-liquid-pull", /.+/);
      if (selector === ".subject-row") await row.click();
    }
    await tabs.getByRole("button", { name: "Інше" }).click();
    await page
      .getByRole("button", { name: "Повідомлення", exact: true })
      .click();
    await page.getByRole("button", { name: "Нове повідомлення" }).click();
    await checkStrip(
      page.locator(".chat-contact-tabs button[aria-pressed=true]"),
    );
    await first.click();
    await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(false));
    await pointer(button, "pointerdown");
    await pointer(button, "pointermove", 18, 8);
    await pointer(button, "pointerup");
    await expect(button).not.toHaveAttribute("data-liquid-pull", /.+/);
    expect(errors).toEqual([]);
  });
  test("Liquid Glass capsule follows a held tab and settles at the dropped tab", async ({
    page,
    browserName,
    hasTouch,
  }, info) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
      const attach = Element.prototype.attachShadow;
      window.capsuleScenes = new WeakMap();
      Element.prototype.attachShadow = function (options) {
        const shadow = attach.call(this, options);
        if (this.classList.contains("liquid-pane-renderer"))
          window.capsuleScenes.set(this, shadow);
        return shadow;
      };
    });
    const errors = await login(page, false);
    const tabs = page.getByRole("navigation", { name: "Основні розділи" });
    const lens = tabs.locator(".nav-lens");
    const diary = tabs.getByRole("button", { name: "Щоденник" });
    const performance = tabs.getByRole("button", { name: "Успішність" });
    const other = tabs.getByRole("button", { name: "Інше" });
    const profile = tabs.getByRole("button", { name: "Профіль" });
    await expect(page.locator(".daybook-view")).toBeVisible();
    if (info.project.name.endsWith("desktop"))
      await page.evaluate(() =>
        window.vTodayAppearance.setNavigationStyle("regular"),
      );
    await page.evaluate(() => {
      window.vTodayAppearance.setLiquidGlass(true);
      const nav = document.getElementById("navigation").getBoundingClientRect();
      const backdrop = document.createElement("div");
      backdrop.className = "capsule-test-backdrop";
      Object.assign(backdrop.style, {
        position: "absolute",
        pointerEvents: "none",
        top: scrollY + nav.top - 17 + "px",
        left: nav.left + "px",
        width: nav.width + "px",
        height: nav.height + 22 + "px",
        color: "white",
        padding: "4px",
        background:
          "repeating-linear-gradient(125deg, #356171 0 9px, #d3a567 9px 15px, #254460 15px 23px)",
      });
      backdrop.textContent = "SchoolToday+";
      document.querySelector(".daybook-view").append(backdrop);
    });
    const center = async (locator) => {
      const box = await locator.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const origin = await center(diary);
    const middle = await center(performance);
    const target = await center(other);
    const beyond = await center(profile);
    // For side-by-side labels, position the edge of the moving lens over
    // the glyph instead of over the blank space between adjacent tabs.
    const dropX =
      target.x +
      (beyond.x - target.x) / 2 -
      (page.viewportSize().width >= 760 ? 34 : 5);
    const historyLength = await page.evaluate(() => history.length);
    const cdp =
      hasTouch && browserName === "chromium"
        ? await page.context().newCDPSession(page)
        : null;
    async function point(type, x, y) {
      if (cdp) {
        await cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: ["touchCancel", "touchEnd"].includes(type)
            ? []
            : [{ x, y }],
        });
      } else if (type === "touchStart") {
        await page.mouse.move(x, y);
        await page.mouse.down();
      } else if (type === "touchMove") await page.mouse.move(x, y);
      else await page.mouse.up();
    }
    await page.screenshot({
      path: info.outputPath("capsule-at-rest.png"),
      scale: "css",
    });
    await tabs.evaluate((nav) => {
      nav.addEventListener(
        "vtoday-nav-lens-change",
        () => {
          nav
            .getAnimations()
            .find(
              ({ transitionProperty }) =>
                transitionProperty === "--nav-lens-lift",
            )
            ?.pause();
        },
        { once: true },
      );
    });
    // The gesture can start on an inactive tab without activating it first.
    await point("touchStart", middle.x, middle.y);
    await expect(tabs).toHaveAttribute("data-nav-gesture", "dragging");
    await expect(lens).toHaveAttribute("data-liquid-filter", "pane");
    await expect(lens.locator(".liquid-pane")).toBeVisible();
    const lifting = await tabs.evaluate((nav) => {
      const animation = nav
        .getAnimations()
        .find(
          ({ transitionProperty }) => transitionProperty === "--nav-lens-lift",
        );
      const values = [0, 80, 255].map((ms) => {
        animation.currentTime = ms;
        const lens = nav.querySelector(".nav-lens");
        const rect = lens.getBoundingClientRect();
        return {
          opacity: Number(getComputedStyle(lens).opacity),
          x: rect.x + rect.width / 2,
        };
      });
      animation.finish();
      return values;
    });
    expect(Math.abs(lifting[0].x - origin.x)).toBeLessThan(2);
    expect(lifting[1].x).toBeGreaterThan(origin.x + 10);
    expect(lifting[1].x).toBeLessThan(middle.x - 1);
    expect(Math.abs(lifting[2].x - middle.x)).toBeLessThan(2);
    expect(lifting[0].opacity).toBe(0);
    expect(lifting[1].opacity).toBeGreaterThan(0.25);
    expect(lifting[1].opacity).toBeLessThan(0.95);
    expect(lifting[2].opacity).toBe(1);
    await point("touchMove", middle.x + 9, middle.y);
    await expect
      .poll(async () => Math.abs((await center(lens)).x - (middle.x + 9)))
      .toBeLessThan(2);
    await expect(performance).toHaveClass(/nav-drag-target/);
    await expect(diary).toHaveAttribute("aria-current", "page");
    await point("touchMove", beyond.x - 7, middle.y);
    await expect(profile).toHaveClass(/nav-drag-target/);
    await point("touchMove", dropX, middle.y);
    await expect(other).toHaveClass(/nav-drag-target/);
    await expect
      .poll(async () => Math.abs((await center(lens)).x - dropX))
      .toBeLessThan(2);
    // Measure the steady silhouette once the velocity impulse has decayed.
    await expect(lens).toHaveCSS(
      "transform",
      /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/,
    );
    const region = await lens.boundingBox();
    const dock = await page.locator("#navigation").boundingBox();
    expect(dock.y - region.y).toBeGreaterThanOrEqual(5);
    expect(dock.y - region.y).toBeLessThanOrEqual(8);
    expect(region.width).toBeGreaterThan(
      (await other.boundingBox()).width + 18,
    );
    if (!info.project.name.endsWith("desktop"))
      expect(
        region.y + region.height - dock.y - dock.height,
      ).toBeGreaterThanOrEqual(4);
    await expect(lens).toHaveCSS("opacity", "1");
    const displacement = lens.locator("feDisplacementMap");
    await expect
      .poll(async () =>
        Number(await displacement.first().getAttribute("scale")),
      )
      .toBeCloseTo(57.6);
    const shot = await page.screenshot({
      path: info.outputPath("capsule-tracking.png"),
      scale: "css",
    });
    const dispersion = lens.locator('feDisplacementMap[result^="bent-"]');
    await expect(dispersion).toHaveCount(2);
    const flipSpectrum = (enabled) =>
      dispersion.evaluateAll((nodes, on) => {
        for (const node of nodes) {
          node.dataset.field ||= node.getAttribute("in2");
          node.setAttribute("in2", on ? node.dataset.field : "rays");
        }
      }, enabled);
    await flipSpectrum(false);
    const noFringe = await page.screenshot({ scale: "css" });
    await flipSpectrum(true);
    const scale = await displacement.first().getAttribute("scale");
    expect(Number(scale)).toBeGreaterThan(0);
    const setBend = (scale) =>
      displacement.evaluateAll(
        (nodes, scale) =>
          nodes.forEach((node) => node.setAttribute("scale", scale)),
        scale,
      );
    await setBend("0");
    const flat = await page.screenshot({ scale: "css" });
    const vectors = lens.locator(".liquid-dock-vectors");
    const symbols = vectors.locator(".liquid-dock-glyph");
    await expect(symbols).toHaveCount(4);
    await expect(vectors.locator(".liquid-dock-edge")).toHaveAttribute(
      "height",
      /.+/,
    );
    const showSymbols = (visible) =>
      symbols.evaluateAll(async (nodes, visible) => {
        for (const node of nodes) {
          for (const path of node.querySelectorAll("path"))
            path.style.opacity = visible ? "" : "0";
        }
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      }, visible);
    await showSymbols(false);
    const flatWithoutVectors = await page.screenshot({ scale: "css" });
    await setBend(scale);
    const bentWithoutVectors = await page.screenshot({ scale: "css" });
    await showSymbols(true);
    const pixels = (image) =>
      sharp(image)
        .extract({
          left: Math.ceil(region.x + 15),
          top: Math.ceil(region.y + 4),
          width: Math.floor(region.width - 30),
          height: Math.floor(region.height - 9),
        })
        .removeAlpha()
        .raw()
        .toBuffer();
    const [warped, straight] = await Promise.all([pixels(shot), pixels(flat)]);
    const ratio = (a, b, threshold) =>
      a.reduce(
        (sum, value, index) =>
          sum + Number(Math.abs(value - b[index]) >= threshold),
        0,
      ) / a.length;
    expect(ratio(warped, straight, 10)).toBeGreaterThan(0.035);
    expect(ratio(warped, await pixels(noFringe), 4)).toBeGreaterThan(0.001);
    const [noFlatVectors, noBentVectors] = await Promise.all([
      pixels(flatWithoutVectors),
      pixels(bentWithoutVectors),
    ]);
    // Difference-of-differences isolates just the SVG glyphs from the page
    // and the dock rim. A glyph drawn outside the filter would not move.
    const refractedGlyphs = warped.reduce((sum, value, i) => {
      const bentInk = value - noBentVectors[i];
      const straightInk = straight[i] - noFlatVectors[i];
      return sum + Number(Math.abs(bentInk - straightInk) >= 12);
    }, 0);
    expect(refractedGlyphs / warped.length).toBeGreaterThan(0.0025);
    const glyphs = await lens.evaluate((node) => {
      const scene = window.capsuleScenes.get(
        node.querySelector(".liquid-pane-renderer"),
      );
      const button = scene.querySelector(
        'button[data-primary="other"].optics-copy',
      );
      if (!button) return [];
      button.querySelector("span").style.opacity = "0";
      return [
        getComputedStyle(button.querySelector(".icon")).visibility,
        button.querySelector("span").textContent,
      ];
    });
    expect(glyphs).toEqual(["hidden", "Інше"]);
    await expect
      .poll(async () =>
        ratio(
          warped,
          await pixels(await page.screenshot({ scale: "css" })),
          12,
        ),
      )
      .toBeGreaterThan(0.004);
    await expect(page.locator(".capsule-test-backdrop")).toHaveCSS(
      "filter",
      "none",
    );
    await tabs.evaluate((nav) => {
      nav.addEventListener(
        "pointerup",
        () => {
          nav.settleAnimations = nav
            .getAnimations({ subtree: true })
            .filter(({ transitionProperty }) =>
              ["--nav-lens-lift", "translate", "transform"].includes(
                transitionProperty,
              ),
            );
          for (const animation of nav.settleAnimations) animation.pause();
        },
        { once: true },
      );
    });
    await point("touchEnd", dropX, middle.y);
    await expect(other).toHaveAttribute("aria-current", "page");
    await expect(tabs).toHaveAttribute("data-nav-gesture", "settling");
    const sampleSettle = (ms) =>
      lens.evaluate(async (node, time) => {
        const nav = node.parentElement;
        for (const animation of nav.settleAnimations)
          animation.currentTime = time;
        nav.dispatchEvent(
          new Event("vtoday-nav-lens-change", { bubbles: true }),
        );
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const { left, width } = node.getBoundingClientRect();
        const pill = getComputedStyle(nav, "::before");
        const scene = window.capsuleScenes.get(
          node.querySelector(".liquid-pane-renderer"),
        );
        const wrapper = scene.querySelector(".bottom-nav.optics-context");
        return {
          x: left + width / 2,
          width: parseFloat(pill.width),
          centerGap: Math.abs(
            left +
              width / 2 -
              (nav.getBoundingClientRect().left +
                parseFloat(pill.left) +
                parseFloat(pill.width) / 2 +
                new DOMMatrix(pill.transform).m41),
          ),
          opacity: Number(getComputedStyle(node).opacity),
          power: Number(
            node.querySelector("feDisplacementMap").getAttribute("scale"),
          ),
          totalOpacity:
            Number(pill.opacity) + Number(getComputedStyle(node).opacity),
          mirrorPill: getComputedStyle(wrapper, "::before").content,
        };
      }, ms);
    const start = await sampleSettle(0);
    const mid = await sampleSettle(96);
    await page.screenshot({
      path: info.outputPath("capsule-settling.png"),
      scale: "css",
    });
    const end = await sampleSettle(319);
    expect(start.x).toBeGreaterThan(target.x + 8);
    expect(mid.x).toBeLessThan(start.x - 4);
    expect(Math.abs(end.x - target.x)).toBeLessThan(2);
    expect(start.width).toBeGreaterThan(mid.width);
    expect(mid.width).toBeGreaterThan(end.width);
    expect(start.opacity).toBeGreaterThan(mid.opacity);
    expect(mid.opacity).toBeGreaterThan(end.opacity);
    expect(start.power).toBeCloseTo(57.6);
    expect(mid.power).toBeLessThan(57.6 * mid.opacity);
    expect(end.power).toBeLessThan(0.03);
    for (const frame of [start, mid, end]) {
      expect(frame.totalOpacity).toBeCloseTo(1, 5);
      expect(frame.centerGap).toBeLessThan(1);
      expect(frame.mirrorPill).toBe("none");
    }
    await tabs.evaluate((node) => {
      for (const transition of node.settleAnimations) transition.finish();
    });
    await expect(tabs).not.toHaveAttribute("data-nav-gesture", /.+/);
    await expect(lens).not.toHaveAttribute("data-liquid-filter", /.+/);
    await expect(page.locator(".other-view")).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(historyLength);

    // A cancelled drag restores the current tab and cannot trigger a tap.
    const last = await center(profile);
    await point("touchStart", last.x, last.y);
    await expect(tabs).toHaveAttribute("data-nav-gesture", "dragging");
    await point("touchMove", middle.x, last.y);
    if (cdp) await point("touchCancel");
    else {
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page.mouse.up();
    }
    await expect(tabs).not.toHaveAttribute("data-nav-gesture", /.+/);
    await expect(other).toHaveAttribute("aria-current", "page");

    // Taking hold again during a return uses the resting slot width and
    // retargets the same lens. The earlier completion cannot remove it.
    await point("touchStart", last.x, last.y);
    await point("touchMove", middle.x + 18, last.y);
    await point("touchEnd", middle.x + 18, last.y);
    await expect(performance).toHaveAttribute("aria-current", "page");
    await expect(tabs).toHaveAttribute("data-nav-gesture", "settling");
    await point("touchStart", middle.x, middle.y);
    await point("touchMove", middle.x + 12, middle.y);
    await expect(tabs).toHaveAttribute("data-nav-gesture", "dragging");
    await point("touchMove", target.x - 8, middle.y);
    await expect(other).toHaveClass(/nav-drag-target/);
    await point("touchEnd", target.x - 8, middle.y);
    await expect(other).toHaveAttribute("aria-current", "page");
    await expect(tabs).not.toHaveAttribute("data-nav-gesture", /.+/);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(false));
    await point("touchStart", last.x, last.y);
    await point("touchMove", middle.x, last.y);
    await expect(tabs).toHaveAttribute("data-nav-gesture", "dragging");
    await expect(lens.locator(".liquid-pane")).toHaveCount(0);
    await point("touchEnd", middle.x, last.y);
    await expect(performance).toHaveAttribute("aria-current", "page");
    await expect(tabs).not.toHaveAttribute("data-nav-gesture", /.+/);
    await diary.press("Enter");
    await expect(diary).toHaveAttribute("aria-current", "page");
    if (hasTouch) await profile.tap();
    else await profile.click();
    await expect(profile).toHaveAttribute("aria-current", "page");
    expect(errors).toEqual([]);
  });

  test("Liquid Glass touch light stays on the pressed list row", async ({
    page,
    colorScheme,
  }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors = await login(page, false);
    await page.evaluate((theme) => {
      window.vTodayAppearance.setMode(theme);
      window.vTodayAppearance.setLiquidGlass(true);
    }, colorScheme);
    const tabs = page.getByRole("navigation", { name: "Основні розділи" });
    const subjectTab = tabs.getByRole("button", { name: "Успішність" });
    const settingsButton = page.getByRole("button", {
      name: "Налаштування SchoolToday+",
    });
    const checkLight = async (list, selector, name) => {
      const selected = list.locator(selector).first();
      const sibling = list.locator(selector).nth(1);
      await expect(selected).toBeVisible();
      await expect(sibling).toBeVisible();
      await selected.evaluate((row) =>
        row.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      // White light over a near-white hover fill can round to the same
      // 8-bit color. Give both sample rows the same neutral test surface
      // without changing the glow, its opacity or the sibling threshold.
      if (
        colorScheme === "light" &&
        (name.startsWith("settings-") ||
          name === "subjects" ||
          name === "metrics" ||
          name === "profile")
      ) {
        for (const row of [selected, sibling])
          await row.evaluate((node) => {
            node.style.backgroundColor = "rgb(210 216 220)";
          });
      }
      const box = await selected.boundingBox();
      const siblingBox = await sibling.boundingBox();
      if (
        await page.evaluate(
          () => matchMedia("(prefers-reduced-motion: reduce)").matches,
        )
      ) {
        await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
        await page.mouse.down();
        await expect(selected).toHaveAttribute("data-liquid-row", "");
        expect(
          await selected.evaluate((row) =>
            row.getAnimations().some(({ id }) => id === "liquid-touch"),
          ),
        ).toBe(false);
        await page.mouse.move(box.x + box.width * 0.3, box.y - 2);
        await page.mouse.up();
        await expect(selected).not.toHaveAttribute("data-liquid-row", "");
      }
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await selected.evaluate((row) => {
        row.addEventListener(
          "pointerdown",
          () => {
            const pulse = row
              .getAnimations()
              .find(({ id }) => id === "liquid-touch");
            pulse?.pause();
          },
          { once: true },
        );
      });
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
      await page.mouse.down();
      await expect(selected).toHaveAttribute("data-liquid-row", "");
      await expect(list).not.toHaveAttribute("data-liquid-light", "");
      await expect(sibling).not.toHaveAttribute("data-liquid-row", "");
      async function frame(ms, suffix) {
        await selected.evaluate(async (row, time) => {
          const pulse = row
            .getAnimations()
            .find(({ id }) => id === "liquid-touch");
          // WebKit can still be committing the pause or painting the previous
          // frame when the screenshot is requested immediately after a seek.
          await pulse.ready;
          pulse.currentTime = time;
          // Exclude the independent pressed-button scale from both shots.
          await Promise.all(
            row
              .getAnimations()
              .filter((a) => a.transitionProperty === "transform")
              .map((a) => a.finished.catch(() => {})),
          );
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        }, ms);
        return page.screenshot({
          path: info.outputPath(name + "-" + suffix + ".png"),
          scale: "css",
        });
      }
      const dark = await frame(0, "rest");
      let lit;
      const pixels = (frame, bounds) =>
        sharp(frame)
          .extract({
            left: Math.round(bounds.x + bounds.width * 0.25),
            top: Math.round(bounds.y + 6),
            width: Math.floor(bounds.width * 0.35),
            height: Math.floor(bounds.height - 12),
          })
          .removeAlpha()
          .raw()
          .toBuffer();
      const difference = async (bounds) => {
        const [before, after] = await Promise.all([
          pixels(dark, bounds),
          pixels(lit, bounds),
        ]);
        return (
          before.reduce(
            (sum, pixel, index) => sum + Math.abs(pixel - after[index]),
            0,
          ) / before.length
        );
      };
      // Capture the same paused instant until the compositor has presented it.
      await expect
        .poll(async () => {
          lit = await frame(115, "light");
          return difference(box);
        })
        .toBeGreaterThan(0.6);
      if (name === "metrics" || name === "profile") {
        // Probe the far side separately. A bright spot at the pointer alone
        // must not pass the whole-surface check.
        const far = {
          ...box,
          x: box.x + box.width * 0.72,
          width: box.width * 0.22,
        };
        await expect
          .poll(async () => {
            lit = await frame(195, "spread");
            return difference(far);
          })
          .toBeGreaterThan(0.5);
        expect(
          await selected.evaluate(
            (n) => getComputedStyle(n, "::before").borderRadius,
          ),
        ).toEqual(
          await selected.evaluate((n) => getComputedStyle(n).borderRadius),
        );
      }
      if (name === "subjects") await frame(315, "fade");
      expect(await difference(siblingBox)).toBeLessThan(0.5);
      await page.mouse.move(box.x + box.width * 0.3, box.y - 2);
      await page.mouse.up();
      await selected.evaluate((row) =>
        row
          .getAnimations()
          .find(({ id }) => id === "liquid-touch")
          .finish(),
      );
      await expect(selected).not.toHaveAttribute("data-liquid-row", "");
      await page.emulateMedia({ reducedMotion: "reduce" });
    };
    await subjectTab.click();
    await checkLight(
      page.locator(".subject-list").first(),
      ".subject-row",
      "subjects",
    );
    if (await page.locator(".marks-preview").isVisible())
      await page.locator(".marks-preview").click();
    await checkLight(page.locator(".marks-metrics"), ":scope > div", "metrics");
    await tabs.getByRole("button", { name: "Профіль" }).click();
    await checkLight(page.locator(".account-index"), ".profile-row", "profile");
    await settingsButton.click();
    const settings = page.locator(".settings-view");
    await checkLight(page.locator(".pref-menu"), ".menu-row", "settings-menu");
    await page.getByRole("button", { name: "Оформлення", exact: true }).click();
    await checkLight(
      settings.locator(".liquid-controls-content"),
      ".liquid-control",
      "settings-sliders",
    );
    expect(errors).toEqual([]);
  });

  test("Liquid Glass refracts the live scene and restores the original material", async ({
    page,
    browserName,
  }, info) => {
    test.setTimeout(180_000);
    if (browserName === "webkit") {
      await page.addInitScript(() => {
        const attach = Element.prototype.attachShadow;
        window.glassTestRoots = new WeakMap();
        Element.prototype.attachShadow = function (options) {
          const root = attach.call(this, options);
          if (this.classList.contains("liquid-pane-renderer"))
            window.glassTestRoots.set(this, root);
          return root;
        };
      });
    }
    await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors = await login(page, false);
    const tabs = page.getByRole("navigation", { name: "Основні розділи" });
    const nav = page.locator("#navigation");
    const root = page.locator("html");
    const diaryBar = page.locator(".diary-top");
    const diaryBounds = () =>
      diaryBar.evaluate((panel) =>
        [
          panel,
          ...panel.querySelectorAll(
            ".diary-toolbar, .week-viewport, .diary-meta",
          ),
        ].map((element) => {
          const { left, right } = element.getBoundingClientRect();
          return [left, right];
        }),
      );
    const openAppearance = async () => {
      await tabs.getByRole("button", { name: "Профіль" }).click();
      await page
        .getByRole("button", { name: "Налаштування SchoolToday+" })
        .click();
      await page
        .getByRole("button", { name: "Оформлення", exact: true })
        .click();
    };
    const navStyle = () =>
      nav.evaluate((node) => {
        const style = getComputedStyle(node);
        return [
          style.backgroundColor,
          style.backgroundImage,
          style.backdropFilter,
          style.boxShadow,
        ];
      });
    const original = await navStyle();
    const diaryBefore = await diaryBounds();
    await openAppearance();
    const setting = page.getByRole("switch", {
      name: "Liquid Glass",
      exact: true,
    });
    const controls = page.locator("#liquid-glass-controls");
    const [refraction, blur, opacity, elasticity, ambient, highlights] = [
      "Інтенсивність заломлення",
      "Інтенсивність розмиття",
      "Непрозорість скла",
      "Інтенсивність пружності",
      "Постійні відблиски",
      "Відблиски під час взаємодії",
    ].map((name) => controls.getByRole("slider", { name }));
    const resetGlass = controls.getByRole("button", {
      name: "Скинути параметри скла",
    });
    await expect(setting).not.toBeChecked();
    await expect(controls).toHaveAttribute("inert", "");
    await expect(controls.getByRole("slider")).toHaveCount(0);
    await setting.press("Space");
    await expect(setting).toBeChecked();
    await expect(root).toHaveAttribute("data-liquid", "");
    await expect(controls.getByRole("slider")).toHaveCount(6);
    const expectDefaults = async () => {
      await expect(refraction).toHaveValue("60");
      await expect(blur).toHaveValue("10");
      await expect(opacity).toHaveValue("70");
      await expect(highlights).toHaveValue("35");
      await expect(ambient).toHaveValue("30");
      await expect(elasticity).toHaveValue("100");
      expect(
        await elasticity.evaluate((node) =>
          getComputedStyle(node).getPropertyValue("--liquid-control-progress"),
        ),
      ).toBe("50%");
    };
    await expectDefaults();
    const sample = await refraction.evaluate((node) => {
      node.value = "60.34";
      node.dispatchEvent(new Event("input", { bubbles: true }));
      const progress = parseFloat(
        node.parentElement.style.getPropertyValue("--liquid-control-progress"),
      );
      const saved = window.vTodayAppearance.glassTuning().refraction;
      node.dispatchEvent(new Event("change", { bubbles: true }));
      return { progress, saved };
    });
    expect(sample.progress).toBeCloseTo(60.34);
    expect(sample.saved).toBe(60);
    await expect(refraction).toHaveValue("60");
    await refraction.press("ArrowRight");
    await expect(refraction).toHaveValue("61");
    await refraction.press("Home");
    await blur.fill("50");
    await highlights.press("Home");
    await elasticity.press("Home");
    await expect(root).not.toHaveAttribute("data-elastic", "");
    await opacity.press("Home");
    await expect(refraction).toHaveValue("0");
    await expect(highlights).toHaveValue("0");
    await expect(nav).toHaveCSS("backdrop-filter", "blur(4px)");
    await expect(page.locator(".liquid-definitions")).toHaveCount(0);
    const colorAlpha = (token, surface = nav) =>
      surface.evaluate((node, property) => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = getComputedStyle(node)
          .getPropertyValue(property)
          .trim();
        ctx.fillRect(0, 0, 1, 1);
        return ctx.getImageData(0, 0, 1, 1).data[3];
      }, token);
    expect(await colorAlpha("background-color")).toBe(0);
    expect(await colorAlpha("--liquid-light")).toBeGreaterThan(0);
    expect(await colorAlpha("--liquid-touch")).toBe(0);
    await ambient.press("Home");
    await highlights.press("End");
    expect(await colorAlpha("--liquid-light")).toBe(0);
    expect(await colorAlpha("--liquid-touch")).toBeGreaterThan(0);
    await elasticity.press("End");
    await expect(elasticity).toHaveValue("200");
    await opacity.press("End");
    await expect.poll(() => colorAlpha("background-color")).toBe(255);
    await resetGlass.click();
    await expect(setting).toBeChecked();
    await expectDefaults();
    await expect
      .poll(async () =>
        Math.abs((await colorAlpha("background-color")) - 178.5),
      )
      .toBeLessThanOrEqual(1);
    await capture(page, info, "liquid-glass-controls");
    await tabs.getByRole("button", { name: "Щоденник" }).click();
    await expect(
      page.locator(".daybook-view .lesson-card").first(),
    ).toBeVisible();
    await expect(diaryBar).toHaveCSS("border-top-left-radius", "16px");
    await expect(diaryBar).toHaveCSS("background-clip", "padding-box");
    for (const token of ["--liquid-light", "--liquid-edge-light"]) {
      const ambient = await colorAlpha(token);
      expect(ambient).toBeGreaterThan(20);
      expect(
        Math.abs((await colorAlpha(token, diaryBar)) - ambient * 0.2),
      ).toBeLessThanOrEqual(1);
      expect(
        await colorAlpha(
          token,
          diaryBar.locator(".date-strip[data-selection]"),
        ),
      ).toBe(ambient);
    }
    expect(await colorAlpha("--liquid-touch", diaryBar)).toBe(
      await colorAlpha("--liquid-touch"),
    );
    const [widerBar, ...diaryContent] = await diaryBounds();
    expect(widerBar[0]).toBeCloseTo(diaryBefore[0][0] - 8, 1);
    expect(widerBar[1]).toBeCloseTo(diaryBefore[0][1] + 8, 1);
    expect(diaryContent).toEqual(diaryBefore.slice(1));
    const tapes = page.locator(".liquid-test-scene");
    // Two differently sized pieces of live DOM. One spans both glass panels
    // and is wider in area than the old device-pixel budget allowed.
    await page.locator(".daybook-view").evaluate((view) => {
      const nav = document.getElementById("navigation").getBoundingClientRect();
      const header = view.querySelector(".diary-top").getBoundingClientRect();
      view.style.minHeight = innerHeight + 180 + "px";
      for (const [index, top] of [nav.top - 40, header.top - 30].entries()) {
        // These samples have no card or component classes. The first is an
        // ordinary button, which the old WebKit scene allowlist missed.
        const strip = document.createElement(index ? "div" : "button");
        strip.className = "liquid-test-scene";
        if (!index) {
          strip.type = "button";
          strip.textContent = "Кнопка під склом";
        }
        const edge = (offset) =>
          `calc(${nav.top - top + 14 + offset}px + var(--probe-shift, 0px))`;
        const bands = index ? "#073250 0 40px, #fbb45c 40px 76px, " : "";
        Object.assign(strip.style, {
          position: "absolute",
          zIndex: "1",
          pointerEvents: "none",
          top: top + scrollY + "px",
          left: nav.left + (index * nav.width) / 2 + "px",
          width: nav.width / 2 + "px",
          height: nav.bottom - top + 30 + "px",
          border: "0",
          borderRadius: "0",
          background: `linear-gradient(to bottom, ${bands}#073250 0 ${edge(0)}, #fbb45c ${edge(0)} ${edge(9)}, #073250 ${edge(9)} ${edge(17)}, #fbb45c ${edge(17)} ${edge(26)}, #073250 ${edge(26)})`,
        });
        view.append(strip);
        // On a split diary the calendar no longer spans the right half of the dock.
        if (index && header.right <= nav.left + nav.width / 2) {
          const sample = strip.cloneNode();
          sample.className = "header-edge-sample";
          Object.assign(sample.style, {
            left: header.left + "px",
            width: header.width + "px",
            height: "100px",
          });
          view.append(sample);
        }
      }
    });
    const native = browserName === "chromium";
    const assertOptics = async () => {
      await expect(nav).toHaveAttribute(
        "data-liquid-filter",
        native ? "backdrop" : "pane",
      );
      if (!native)
        await expect(nav.locator(":scope > .liquid-pane")).toBeVisible();
      for (const tape of [tapes.first(), tapes.last()])
        await expect(tape).toHaveCSS("filter", "none");
    };
    await assertOptics();
    const panelFilter = (lens) =>
      lens.evaluate((node) =>
        (
          node.querySelector(":scope > .liquid-pane") || node
        ).style.getPropertyValue("--liquid-optical-filter"),
      );
    const assertDisplacement = async (lens, amount = 72) =>
      expect
        .poll(() =>
          lens.evaluate((node) => {
            const pane = node.querySelector(":scope > .liquid-pane");
            const value = (pane || node).style.getPropertyValue(
              "--liquid-optical-filter",
            );
            const id = value.match(/#([\w-]+)/)?.[1];
            const filter = id && document.getElementById(id);
            if (!filter) return 0;
            const scale = Number(
              filter.querySelector("feDisplacementMap").getAttribute("scale"),
            );
            if (filter.getAttribute("primitiveUnits") !== "userSpaceOnUse")
              return 0;
            return scale;
          }),
        )
        .toBeCloseTo(amount, 2);
    await assertDisplacement(nav, 57.6);
    await assertDisplacement(diaryBar, 57.6);
    const diagnosticTuning = () =>
      page.evaluate(() => {
        const appearance = window.vTodayAppearance;
        appearance.setGlassTuning("refraction", 75);
        appearance.setGlassTuning("blur", 40);
        appearance.setGlassTuning("opacity", 40);
      });
    const frame = async () => {
      await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
      return page.screenshot({ scale: "css" });
    };
    const pixels = (image, bounds) =>
      sharp(image).extract(bounds).removeAlpha().raw().toBuffer();
    const difference = (before, after, threshold = 18) =>
      before.reduce(
        (count, value, i) =>
          count + Number(Math.abs(value - after[i]) > threshold),
        0,
      ) / before.length;
    const bypass = (lens, disabled) =>
      lens.evaluate(
        (node, { native, disabled }) => {
          const soft = "blur(var(--glass-blur, 0.8px))";
          if (native) node.style.backdropFilter = disabled ? soft : "";
          else
            // Keep the sampled content and mask in the same position. Only
            // the mathematical displacement can change these pixels.
            node.querySelector(".liquid-pane-sample").style.filter = disabled
              ? soft
              : "";
        },
        { native, disabled },
      );
    async function opticalDifference() {
      const box = await nav.boundingBox();
      const clip = {
        left: Math.ceil(box.x + 34),
        top: Math.ceil(box.y + 3),
        width: Math.floor(box.width - 68),
        height: 34,
      };
      const before = await frame();
      await bypass(nav, true);
      const after = await frame();
      await bypass(nav, false);
      // Painted content immediately above the dock and outside its rounded
      // corner must be the same with and without the optical pass.
      for (const [i, outside] of [
        {
          left: clip.left,
          top: Math.ceil(box.y - 12),
          width: clip.width,
          height: 9,
        },
        {
          left: Math.ceil(box.x + 1),
          top: Math.ceil(box.y + 1),
          width: 7,
          height: 5,
        },
      ].entries()) {
        const changed = difference(
          await pixels(before, outside),
          await pixels(after, outside),
        );
        if (changed >= 0.04) {
          await info.attach("Outside glass with optics", {
            body: before,
            contentType: "image/png",
          });
          await info.attach("Outside glass without optics", {
            body: after,
            contentType: "image/png",
          });
        }
        expect(changed, "Outside lens sample " + i).toBeLessThan(0.04);
      }
      return difference(await pixels(before, clip), await pixels(after, clip));
    }
    expect(await opticalDifference()).toBeGreaterThan(0.015);
    // Use a stronger test pattern for pixel checks of individual edges.
    await diagnosticTuning();
    await assertDisplacement(nav);
    expect(await opticalDifference()).toBeGreaterThan(0.065);
    const innerPanelDifference = async (lens, region) => {
      const painted = await frame();
      await bypass(lens, true);
      const flat = await frame();
      await bypass(lens, false);
      return difference(
        await pixels(painted, region),
        await pixels(flat, region),
        8,
      );
    };
    const dockBox = await nav.boundingBox();
    expect(
      await innerPanelDifference(nav, {
        left: Math.ceil(dockBox.x + 28),
        top: Math.round(dockBox.y + dockBox.height / 2 - 7),
        width: Math.floor(dockBox.width / 2 - 35),
        height: 14,
      }),
      "the button refracts within the dock’s centre band",
    ).toBeGreaterThan(0.006);
    await expect(diaryBar).toHaveAttribute(
      "data-liquid-filter",
      native ? "backdrop" : "pane",
    );
    const diaryBox = await diaryBar.boundingBox();
    expect(
      await innerPanelDifference(diaryBar, {
        left: Math.ceil(diaryBox.x + diaryBox.width * 0.56),
        top: Math.ceil(diaryBox.y + 7),
        width: Math.floor(diaryBox.width * 0.35),
        height: 44,
      }),
      "the diary lens refracts unclassified content",
    ).toBeGreaterThan(0.008);
    await capture(page, info, "liquid-glass-refraction");
    const softened = await frame();
    const softFilter = await panelFilter(nav);
    await page.evaluate(() =>
      window.vTodayAppearance.setGlassTuning("blur", 0),
    );
    await expect.poll(() => panelFilter(nav)).not.toBe(softFilter);
    const crispFilter = await panelFilter(nav);
    const sharpFrame = await frame();
    const blurSample = {
      left: Math.ceil(dockBox.x + 30),
      top: Math.ceil(dockBox.y + 6),
      width: Math.floor(dockBox.width - 60),
      height: 39,
    };
    expect(
      difference(
        await pixels(softened, blurSample),
        await pixels(sharpFrame, blurSample),
        8,
      ),
    ).toBeGreaterThan(0.014);
    await diagnosticTuning();
    await expect.poll(() => panelFilter(nav)).not.toBe(crispFilter);
    const navFilter = await panelFilter(nav);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await nav.evaluate((node) => {
      node.addEventListener(
        "pointerdown",
        () => {
          node
            .getAnimations()
            .find(({ id }) => id === "liquid-touch")
            ?.pause();
        },
        { once: true },
      );
    });
    await page.mouse.move(dockBox.x + 50, dockBox.y + dockBox.height * 0.55);
    await page.mouse.down();
    await expect(nav).toHaveAttribute("data-liquid-pressed", "");
    const pulse = (time) =>
      nav.evaluate((node, ms) => {
        const animation = node
          .getAnimations()
          .find(({ id }) => id === "liquid-touch");
        if (animation.effect.getTiming().duration !== 450)
          throw new Error("Unexpected contact glow duration");
        animation.pause();
        animation.currentTime = ms;
        const computed = getComputedStyle(node);
        return ["--liquid-core", "--liquid-halo", "--liquid-spread"].map(
          (property) => parseFloat(computed.getPropertyValue(property)),
        );
      }, time);
    const initial = await pulse(0);
    const early = await pulse(18);
    const peak = await pulse(122);
    expect(initial).toEqual([0, 0, 0.42]);
    expect(peak[0]).toBeGreaterThan(early[0] + 15);
    expect(peak[0]).toBeLessThan(50);
    expect(peak[0] - peak[1]).toBeLessThan(15);
    expect(peak[2] - initial[2]).toBeGreaterThan(0.5);
    await page.mouse.move(dockBox.x + 50, dockBox.y - 15);
    await page.mouse.up();
    await expect(nav).not.toHaveAttribute("data-liquid-pressed", "");
    const wider = await pulse(216);
    expect(wider[2]).toBeGreaterThan(peak[2]);
    expect(wider[1]).toBeLessThan(peak[1]);
    await page.screenshot({
      path: info.outputPath("liquid-glass-touch-light.png"),
    });
    const tail = await pulse(348);
    expect(tail[0]).toBe(0);
    expect(tail[1]).toBeGreaterThan(0);
    expect(tail[1]).toBeLessThan(10);
    expect(tail[2]).toBeGreaterThan(wider[2]);
    expect(tail[2] - wider[2]).toBeLessThan(peak[2] - early[2]);
    await nav.evaluate((node) =>
      node
        .getAnimations()
        .find(({ id }) => id === "liquid-touch")
        .finish(),
    );
    await expect.poll(() => colorAlpha("--liquid-contact")).toBe(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // A zero 8-bit canvas alpha can still leave fractional CSS alpha in
    // the gradient until the last frame of the pressure spring.
    await expect(nav).not.toHaveAttribute("data-liquid-pull", /.+/);
    await expect(nav).not.toHaveAttribute("data-liquid-pressed", /.+/);
    const material = await navStyle();
    // Switch directions on consecutive frames. The lens definition belongs
    // to the panel and stays at the same URL throughout the scroll.
    await page.evaluate(async () => {
      for (const y of [12, 32, 96, 141, 54, 3, 28]) {
        window.scrollTo(0, y);
        await new Promise(requestAnimationFrame);
      }
    });
    for (const y of [28, 0]) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
      await assertOptics();
      expect(await navStyle()).toEqual(material);
      expect(await panelFilter(nav)).toBe(navFilter);
      if (y === 28) {
        // Put the diagnostic edge back at the same screen coordinate.
        await tapes.evaluateAll((nodes, top) => {
          for (const node of nodes)
            node.style.setProperty("--probe-shift", top + "px");
        }, y);
        expect(await opticalDifference()).toBeGreaterThan(0.035);
        await tapes.evaluateAll((nodes) => {
          for (const node of nodes) node.style.removeProperty("--probe-shift");
        });
      }
    }
    // Move the panel while the scene stays still. Linux cannot reproduce
    // iOS rubber banding, but a moving lens must not paint its old position.
    const restingDock = await nav.boundingBox();
    await nav.evaluate((node) => {
      node.style.translate = "0 -60px";
      window.visualViewport?.dispatchEvent(new Event("scroll"));
    });
    const movingDock = await nav.boundingBox();
    expect(restingDock.y - movingDock.y).toBeCloseTo(60, 0);
    const exposed = {
      left: Math.round(restingDock.x + 36),
      top: Math.round(
        Math.max(restingDock.y + 12, movingDock.y + movingDock.height + 2),
      ),
      width: Math.floor(restingDock.width - 72),
      height: 10,
    };
    const moved = await frame();
    await bypass(nav, true);
    expect(
      difference(
        await pixels(moved, exposed),
        await pixels(await frame(), exposed),
      ),
    ).toBe(0);
    await bypass(nav, false);
    await nav.evaluate((node) => node.style.removeProperty("translate"));
    if (!native) {
      // Emulate positions exposed by the browser during elastic motion.
      // Paused WAAPI changes geometry without DOM mutations or scroll events.
      for (const edge of ["top", "bottom"]) {
        const positions = await nav.evaluate(async (node, end) => {
          const view = document.getElementById("view");
          const tape = view.querySelector("button.liquid-test-scene");
          const renderer = node.querySelector(".liquid-pane-renderer");
          const scene = window.glassTestRoots.get(renderer);
          window.scrollTo(
            0,
            end === "top" ? 0 : document.scrollingElement.scrollHeight,
          );
          tape.style.top =
            node.getBoundingClientRect().top + scrollY - 40 + "px";
          const delta = end === "top" ? 32 : -32;
          const animation = view.animate(
            [{ translate: "0 0" }, { translate: `0 ${delta}px` }],
            { duration: 1000, fill: "both" },
          );
          animation.pause();
          animation.currentTime = 0;
          await animation.ready;
          // The zero translation establishes a containing block for the
          // absolute probe. Align its resting position after that change.
          tape.style.top =
            parseFloat(tape.style.top) +
            node.getBoundingClientRect().top -
            40 -
            tape.getBoundingClientRect().top +
            "px";
          const bound = scrollY;
          document.dispatchEvent(new Event("touchstart"));
          const samples = [];
          for (const time of [0, 750, 375, 125, 0]) {
            animation.currentTime = time;
            let sample;
            for (let i = 0; i < 5; i++) {
              await new Promise(requestAnimationFrame);
              const mirror = scene.querySelector("button.liquid-test-scene");
              const copied = mirror
                ? parseFloat(mirror.closest(".optics-piece").style.marginTop) +
                  parseFloat(mirror.closest(".optics-position").style.marginTop)
                : null;
              const actual =
                tape.getBoundingClientRect().top -
                node.getBoundingClientRect().top -
                node.clientTop;
              sample = { copied, actual, scroll: scrollY, bound };
              if (copied !== null && Math.abs(copied - actual) < 0.6) break;
            }
            samples.push(sample);
            if (time === 750) document.dispatchEvent(new Event("touchend"));
          }
          animation.cancel();
          return samples;
        }, edge);
        expect(positions[1].actual - positions[0].actual).toBeCloseTo(
          edge === "top" ? 24 : -24,
          0,
        );
        for (const { copied, actual, scroll, bound } of positions) {
          expect(scroll, edge).toBe(bound);
          expect(copied, edge).not.toBeNull();
          expect(Math.abs(copied - actual), edge).toBeLessThan(0.6);
        }
        expect(await panelFilter(nav)).toBe(navFilter);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await page
      .locator(".liquid-test-scene, .header-edge-sample")
      .evaluateAll((nodes) => nodes.forEach((node) => node.remove()));
    await page
      .locator(".daybook-view")
      .evaluate((node) => node.style.removeProperty("min-height"));
    const nested = page.locator("#glass-nested-probe");
    await page.locator(".daybook-view").evaluate((view) => {
      const spacer = document.createElement("div");
      spacer.style.height = innerHeight + "px";
      const lesson = document.createElement("article");
      lesson.id = "glass-nested-probe";
      lesson.className = "lesson-card";
      lesson.innerHTML = `
        <div class="lesson-heading"><h3>Навчальний приклад</h3><button class="grade-chip grade-link">11</button></div>
        <div class="lesson-homework homework-split">
          <section class="homework-part homework-completed">
            <h4>ДЗ на поточний урок</h4><button class="homework-toggle" aria-label="Приклад"></button>
            <p>Текст завдання для оптичної перевірки.</p>
          </section>
          <section class="homework-part"><h4>ДЗ на наступний урок</h4><p>Наступна вправа.</p></section>
        </div>
        <div><span class="glass-transformed-probe" style="display:inline-block;width:120px;height:36px;transform:translateX(7px)">Позначка</span></div>`;
      view.append(lesson, spacer);
      for (const leaf of lesson.querySelectorAll(
        ".grade-link, .homework-part, .homework-toggle, .glass-transformed-probe",
      )) {
        leaf.style.background =
          "repeating-linear-gradient(168deg, #003835 0 6px, #faca6b 6px 12px, #2544a9 12px 21px)";
      }
    });
    for (const selector of [
      ".grade-link",
      ".homework-part",
      ".homework-toggle",
      ".glass-transformed-probe",
    ]) {
      const leaf = nested.locator(selector).first();
      await leaf.evaluate(async (node) => {
        const lens = document.querySelector(".diary-top");
        for (let i = 0; i < 3; i++) {
          window.scrollBy(
            0,
            node.getBoundingClientRect().top -
              lens.getBoundingClientRect().top -
              12,
          );
          await new Promise(requestAnimationFrame);
        }
      });
      const target = await leaf.boundingBox();
      const lens = await diaryBar.boundingBox();
      expect(target.y - lens.y, selector).toBeGreaterThanOrEqual(8);
      expect(target.y - lens.y, selector).toBeLessThan(20);
      const region = {
        left: Math.ceil(target.x + 5),
        top: Math.ceil(target.y + 5),
        width: Math.floor(target.width - 10),
        height: Math.floor(Math.min(target.height - 10, 20)),
      };
      expect(
        await innerPanelDifference(diaryBar, region),
        selector + " refracts as part of the lesson",
      ).toBeGreaterThan(0.035);
    }
    await capture(page, info, "liquid-glass-nested-diary");
    await nested.evaluate((node) => {
      node.nextElementSibling.remove();
      node.remove();
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (name) => window.vTodayAppearance.setMode(name),
        theme,
      );
      await expect(root).toHaveAttribute("data-theme", theme);
      await expect(nav).toBeVisible();
      await capture(page, info, "liquid-glass-" + theme);
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(".lesson-tap").first().click();
    const sheet = page.locator("#lesson-sheet");
    await expect(sheet).toBeVisible();
    const wide = page.viewportSize().width >= 760;
    await expect(sheet).toHaveCSS(
      "border-top-left-radius",
      wide ? "20px" : "18px",
    );
    await expect(sheet).toHaveCSS(
      "border-bottom-left-radius",
      wide ? "20px" : "0px",
    );
    await expect(sheet).not.toHaveAttribute("data-motion", /.+/);
    // The dock can sit over a uniform background. Put a real patterned
    // surface behind it to verify the same live displacement as a modal.
    if (wide)
      await page.evaluate(() => {
        const probe = document.createElement("div");
        probe.id = "dock-probe";
        Object.assign(probe.style, {
          position: "fixed",
          inset: "10% 10% 60% 60%",
          background:
            "repeating-linear-gradient(45deg,#ada 0 6px,#224 6px 12px)",
        });
        document.querySelector("#view").append(probe);
      });
    await assertDisplacement(sheet);
    if (wide) await page.locator("#dock-probe").evaluate((n) => n.remove());
    await expect(sheet.locator(".lesson-card")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    for (const theme of ["dark", "light"]) {
      await page.evaluate(
        (name) => window.vTodayAppearance.setMode(name),
        theme,
      );
      for (const opacity of [0, 40, 70, 100]) {
        await page.evaluate(
          (value) => window.vTodayAppearance.setGlassTuning("opacity", value),
          opacity,
        );
        const alpha = await page.evaluate(() =>
          ["#navigation", ".diary-top", "#lesson-sheet"].map((selector) => {
            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");
            context.fillStyle = getComputedStyle(
              document.querySelector(selector),
            ).backgroundColor;
            context.fillRect(0, 0, 1, 1);
            return context.getImageData(0, 0, 1, 1).data[3];
          }),
        );
        for (const result of alpha)
          expect(Math.abs(result - opacity * 2.55)).toBeLessThanOrEqual(1);
        if (opacity === 70)
          await capture(page, info, "liquid-glass-lesson-" + theme + "-70");
      }
    }
    await page.evaluate(() => {
      window.vTodayAppearance.setMode("dark");
      window.vTodayAppearance.resetGlassTuning();
    });
    await capture(page, info, "liquid-glass-lesson");
    await sheet.getByRole("button", { name: "Закрити урок" }).click();
    await expect(sheet).toBeHidden();
    await page.evaluate(() => {
      window.vTodayAppearance.setAccent("#9568cd");
      window.vTodayAppearance.setBackground("#201a2e", "dark");
    });
    await nav.evaluate((node) => {
      node.addEventListener(
        "pointerdown",
        (event) => {
          const bounds = node.getBoundingClientRect();
          node.dataset.testLight = String(
            ((event.clientX - bounds.left) / bounds.width) * 100,
          );
        },
        { once: true, capture: true },
      );
    });
    await tabs.getByRole("button", { name: "Успішність" }).click();
    await expect(page.locator(".subject-list")).toBeVisible();
    await expect
      .poll(() =>
        nav.evaluate((node) =>
          Math.abs(
            parseFloat(node.style.getPropertyValue("--liquid-light-x")) -
              Number(node.dataset.testLight),
          ),
        ),
      )
      .toBeLessThan(0.1);
    await capture(page, info, "liquid-glass-custom");
    const section = page.locator("#app-header .section-title");
    const checkBending = async (lens, amount, context) => {
      await assertDisplacement(lens, amount);
      const box = await lens.boundingBox();
      const region = {
        left: Math.ceil(box.x + 6),
        top: Math.ceil(box.y + 4),
        width: Math.floor(box.width - 12),
        height: Math.floor(box.height - 8),
      };
      expect(await innerPanelDifference(lens, region), context).toBeGreaterThan(
        0.015,
      );
    };
    await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.id = "header-probe";
      probe.style.cssText =
        "height:160vh;background:repeating-linear-gradient(120deg,#073250 0 7px,#fbb45c 7px 14px)";
      if (document.documentElement.classList.contains("wide-workspace"))
        Object.assign(probe.style, {
          position: "fixed",
          inset: "0",
          pointerEvents: "none",
        });
      document.querySelector("#view").prepend(probe);
      window.scrollTo(0, 120);
    });
    await checkBending(section, 57.6, "Title bends the subject list");
    await checkBending(
      page.locator("#refresh"),
      57.6,
      "Refresh bends the subject list",
    );
    const refresh = page.locator("#refresh");
    const staticLight = await colorAlpha("--liquid-light", section);
    const highlightsBefore = await page.evaluate(
      () => window.vTodayAppearance.glassTuning().highlights,
    );
    const setHighlights = (value) =>
      page.evaluate(
        (n) => window.vTodayAppearance.setGlassTuning("highlights", n),
        value,
      );
    await setHighlights(35);
    for (const target of [section, refresh]) {
      expect(
        Math.abs(
          (await colorAlpha("--liquid-touch", target)) -
            2 * (await colorAlpha("--liquid-touch")),
        ),
      ).toBeLessThanOrEqual(2);
    }
    await setHighlights(0);
    expect(await colorAlpha("--liquid-touch", section)).toBe(0);
    await setHighlights(100);
    expect(await colorAlpha("--liquid-touch", refresh)).toBe(
      await colorAlpha("--liquid-touch"),
    );
    expect(await colorAlpha("--liquid-light", section)).toBe(staticLight);
    await setHighlights(highlightsBefore);
    const { x: buttonX, y: buttonY } = await refresh.boundingBox();
    const contact = (type, dx = 0) =>
      refresh.evaluate(
        (node, { type, clientX, clientY }) =>
          node.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              isPrimary: true,
              pointerType: "touch",
              pointerId: 72,
              clientX,
              clientY,
            }),
          ),
        { type, clientX: buttonX + 22 + dx, clientY: buttonY + 22 },
      );
    const originalFilter = await panelFilter(refresh);
    await contact("pointerdown");
    // Compare after the existing 450ms highlight fades, with the spring held.
    await refresh.evaluate((node) =>
      Promise.all(
        node
          .getAnimations()
          .filter((a) => a.id === "liquid-touch")
          .map((a) => a.finished),
      ),
    );
    await expect
      .poll(async () => (await refresh.boundingBox()).width)
      .toBeCloseTo(59.4, 1);
    await checkBending(refresh, 57.6, "Held button still bends the list");
    await contact("pointermove", -52);
    await expect
      .poll(async () => (await refresh.boundingBox()).width)
      .toBeGreaterThan(64);
    await checkBending(refresh, 57.6, "Stretched button still bends the list");
    expect(await panelFilter(refresh)).toBe(originalFilter);
    await contact("pointercancel");
    await expect(refresh).not.toHaveAttribute("data-liquid-pull", /.+/);
    await expect(refresh).toHaveCSS("scale", "none");
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById("header-probe").remove();
    });
    await page
      .locator(".subject-master")
      .getByRole("button", { name: /Алгебра/ })
      .click();
    const grades = page.locator(".grade-list");
    const firstGrade = grades.locator(".grade-entry").first();
    const lastGrade = grades.locator(".grade-entry").last();
    await expect(firstGrade).toBeVisible();
    const contentRadius = await grades.evaluate((card) => {
      const style = getComputedStyle(card);
      return (
        parseFloat(style.borderTopLeftRadius) -
        parseFloat(style.borderTopWidth) +
        "px"
      );
    });
    await expect(firstGrade).toHaveCSS("border-top-left-radius", contentRadius);
    await expect(firstGrade).toHaveCSS(
      "border-top-right-radius",
      contentRadius,
    );
    await expect(lastGrade).toHaveCSS(
      "border-bottom-left-radius",
      contentRadius,
    );
    await expect(lastGrade).toHaveCSS(
      "border-bottom-right-radius",
      contentRadius,
    );
    const middleGrade = grades.locator(".grade-entry").nth(1);
    await expect(middleGrade).toHaveCSS("border-top-left-radius", "0px");
    await expect(middleGrade).toHaveCSS("border-bottom-left-radius", "0px");
    await capture(page, info, "liquid-glass-grades-dark");
    await page.evaluate(() => window.vTodayAppearance.setMode("light"));
    await capture(page, info, "liquid-glass-grades-light");
    await page.evaluate(() => window.vTodayAppearance.setMode("dark"));
    await tabs.getByRole("button", { name: "Інше" }).click();
    await page
      .getByRole("button", { name: "Повідомлення", exact: true })
      .click();
    await diagnosticTuning();
    sentMessages = Array.from(
      { length: 48 },
      (_, i) => "Повідомлення з прикладу " + (i + 1),
    );
    await page.locator(".other-conversation").first().click();
    const line = page.locator(".chat-input-line");
    const composer = line.locator(".chat-input-field");
    await expect(line).toHaveCSS("backdrop-filter", "none");
    await expect(line).not.toHaveAttribute("data-liquid-filter", /.+/);
    await expect(line.locator(":scope > .liquid-pane")).toHaveCount(0);
    await expect(composer).toHaveCSS("margin", "0px");
    const input = composer.getByRole("textbox");
    await expect(input).toBeVisible();
    const inputFits = () =>
      input.evaluate((field) => {
        const line = field.parentElement.getBoundingClientRect();
        const control = field.getBoundingClientRect();
        return Math.min(
          control.left - line.left,
          line.right - control.right,
          control.top - line.top,
          line.bottom - control.bottom,
        );
      });
    await expect.poll(inputFits).toBeGreaterThanOrEqual(4);
    expect((await input.boundingBox()).height).toBeLessThan(39);
    await expect(composer).not.toHaveCSS("backdrop-filter", "none");
    await composer.evaluate(async (node) => {
      const animations = [];
      for (let parent = node; parent; parent = parent.parentElement)
        animations.push(...parent.getAnimations());
      await Promise.allSettled(
        animations.map((animation) => animation.finished),
      );
    });
    const lastRow = page.locator(".chat-row").last();
    await expect(lastRow).toContainText("Повідомлення з прикладу 48");
    const history = page.getByRole("log", { name: "Історія повідомлень" });
    const distanceFromControls = () =>
      lastRow.evaluate(
        (row) =>
          row
            .closest(".chat-active")
            .querySelector(".chat-composer")
            .getBoundingClientRect().top - row.getBoundingClientRect().bottom,
      );
    await expect.poll(distanceFromControls).toBeCloseTo(8, 0);
    expect(
      await history.evaluate(
        (node) =>
          node.getBoundingClientRect().bottom >=
          document.getElementById("navigation").getBoundingClientRect().bottom -
            1,
      ),
    ).toBe(true);
    // The nested history extends behind the pinned title too. Check pixels
    // against the same frame with displacement bypassed on that lens alone.
    const chatHeader = section;
    await expect(chatHeader.locator(".chat-avatar")).toBeVisible();
    await page.screenshot({
      path: info.outputPath("chat-header.png"),
      scale: "css",
    });
    const topBox = await chatHeader.boundingBox();
    const band = page.locator(".chat-row").nth(14);
    await band.evaluate((row, top) => {
      row.style.background =
        "repeating-linear-gradient(120deg,#073250 0 7px,#fbb45c 7px 14px)";
      row.style.minHeight = "110px";
      row.closest(".chat-history").scrollTop +=
        row.getBoundingClientRect().top - top + 15;
    }, topBox.y);
    await expect
      .poll(async () => {
        const row = await band.boundingBox();
        return (
          row.y < topBox.y && row.y + row.height > topBox.y + topBox.height
        );
      })
      .toBe(true);
    await checkBending(chatHeader, 72, "Title bends the chat row");
    const backLens = page.locator("#back");
    const railHeading = page.locator(".chat-rail .chat-list-heading");
    if (await railHeading.isVisible()) {
      // On tablets the left lens now sits over the conversations rail.
      // Measure the same per-pixel displacement under its actual footprint.
      const bounds = await backLens.boundingBox();
      const rail = await railHeading.boundingBox();
      expect(
        bounds.x >= rail.x - 1 &&
          bounds.x + bounds.width <= rail.x + rail.width + 1,
      ).toBe(true);
      await railHeading.evaluate(
        (n) =>
          (n.style.backgroundImage =
            "repeating-linear-gradient(120deg,#073250 0 7px,#fbb45c 7px 14px)"),
      );
      await checkBending(backLens, 72, "Back bends the left rail");
      await railHeading.evaluate((n) =>
        n.style.removeProperty("background-image"),
      );
    } else await checkBending(backLens, 72, "Back bends the chat row");
    await band.evaluate((row) => {
      row.style.removeProperty("background");
      row.style.removeProperty("min-height");
    });
    // Scroll a real row through both lenses and measure bent pixels, not just
    // the presence of SVG or CSS. The bands make refraction measurable.
    await lastRow.evaluate((row) => {
      row.style.background =
        "repeating-linear-gradient(#073250 0 7px, #fbb45c 7px 14px)";
    });
    await expect
      .poll(() =>
        lastRow.evaluate((row) => {
          const port = row.closest(".chat-history");
          const input = port.parentElement
            .querySelector(".chat-input-line")
            .getBoundingClientRect();
          const dock = document
            .getElementById("navigation")
            .getBoundingClientRect();
          row.style.minHeight = Math.ceil(dock.bottom - input.top + 100) + "px";
          port.scrollTop += row.getBoundingClientRect().top - input.top + 18;
          const bounds = row.getBoundingClientRect();
          return (
            bounds.top <= input.top - 12 && bounds.bottom >= dock.bottom + 6
          );
        }),
      )
      .toBe(true);
    const lenses = [composer, nav];
    await assertDisplacement(composer);
    for (const lens of lenses) {
      await expect(lens).toHaveAttribute(
        "data-liquid-filter",
        native ? "backdrop" : "pane",
      );
      if (!native)
        await expect(lens.locator(":scope > .liquid-pane")).toBeVisible();
    }
    await expect(lastRow).toHaveCSS("filter", "none");
    const withRefraction = await frame();
    for (const lens of lenses) await bypass(lens, true);
    const withoutRefraction = await frame();
    for (const [lens, name] of [
      [composer, "Composer"],
      [nav, "Navigation"],
    ]) {
      const bounds = await lens.boundingBox();
      const area = {
        left: Math.ceil(bounds.x + 24),
        top: Math.ceil(bounds.y + 3),
        width: Math.floor(bounds.width - 48),
        height: Math.floor(bounds.height - 6),
      };
      const changed = difference(
        await pixels(withRefraction, area),
        await pixels(withoutRefraction, area),
        8,
      );
      if (changed <= 0.015) {
        await info.attach(name + " with refraction", {
          body: withRefraction,
          contentType: "image/png",
        });
        await info.attach(name + " without refraction", {
          body: withoutRefraction,
          contentType: "image/png",
        });
      }
      expect(changed, name + " bends the chat row").toBeGreaterThan(0.015);
    }
    for (const lens of lenses) await bypass(lens, false);
    await lastRow.evaluate((row) => {
      for (const property of ["background", "min-height", "filter"])
        row.style.removeProperty(property);
    });
    galleryPhotos = {
      37: ["chat-gallery-first.jpg"],
      47: ["chat-gallery-middle.jpg"],
    };
    await page.locator("#refresh").click();
    const filterKeys = await Promise.all(lenses.map(panelFilter));
    const photoButton = history
      .locator(".chat-bubble")
      .filter({ hasText: "Повідомлення з прикладу 25" })
      .locator(".homework-photo");
    const positionPhoto = (offset) =>
      photoButton.evaluate((button, offset) => {
        const port = button.closest(".chat-history");
        const anchor =
          offset === "composer"
            ? port.parentElement
                .querySelector(".chat-input-line")
                .getBoundingClientRect().top - 65
            : port.getBoundingClientRect().top + offset;
        port.scrollTop += button.getBoundingClientRect().top - anchor;
      }, offset);
    await positionPhoto(65);
    const photo = photoButton.locator("img");
    await expect
      .poll(
        async () => {
          await positionPhoto(65);
          return photo.evaluate((image) => image.naturalWidth);
        },
        { timeout: 20000 },
      )
      .toBeGreaterThan(0);
    // Exercise abrupt jumps and both clamped ends with decoded photographs
    // in the scene. These jumps do not emulate iOS rubber-band physics.
    await history.evaluate(async (node) => {
      const end = node.scrollHeight - node.clientHeight;
      for (const y of [end + 80, end - 318, 240, -80, end - 178, end]) {
        node.scrollTop = y;
        await new Promise(requestAnimationFrame);
      }
    });
    expect(await Promise.all(lenses.map(panelFilter))).toEqual(filterKeys);
    let photoSample, photoPixels;
    await expect
      .poll(async () => {
        await positionPhoto(65);
        const ordinaryPhoto = await frame();
        const photoBox = await photo.boundingBox();
        photoSample = {
          left: Math.round(photoBox.x + photoBox.width / 2),
          top: Math.round(photoBox.y + 30),
          width: 24,
          height: 18,
        };
        if (
          photoSample.top < 0 ||
          photoSample.top + photoSample.height >=
            (await composer.boundingBox()).y
        )
          return false;
        photoPixels = await pixels(ordinaryPhoto, photoSample);
        return photoPixels[1] > photoPixels[0] + 35;
      })
      .toBe(true);
    for (const lens of lenses) await bypass(lens, true);
    expect(
      difference(photoPixels, await pixels(await frame(), photoSample)),
    ).toBe(0);
    for (const lens of lenses) await bypass(lens, false);
    await positionPhoto("composer");
    await capture(page, info, "liquid-glass-chat-photo");
    await history.evaluate((node) => {
      node.scrollTop = node.scrollHeight - node.clientHeight - 140;
    });
    await capture(page, info, "liquid-glass-chat-scroll");
    await page.evaluate(() => window.vTodayAppearance.setMode("light"));
    await expect(root).toHaveAttribute("data-theme", "light");
    await capture(page, info, "liquid-glass-chat-scroll-light");
    await page.evaluate(() => window.vTodayAppearance.setMode("dark"));
    await history.press("End");
    await expect.poll(distanceFromControls).toBeCloseTo(8, 0);
    const initialLens = await panelFilter(composer);
    await input.fill("Кілька\nрядків\nдля\nперевірки поля");
    await expect.poll(() => panelFilter(composer)).not.toBe(initialLens);
    await assertDisplacement(composer);
    await expect.poll(distanceFromControls).toBeCloseTo(8, 0);
    await expect.poll(inputFits).toBeGreaterThanOrEqual(4);
    await page.evaluate(() => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, "height", {
        configurable: true,
        value: viewport.height - 290,
      });
      viewport.dispatchEvent(new Event("resize"));
    });
    await expect(root).toHaveClass(/keyboard-open/);
    await expect(nav).toBeHidden();
    await expect(input).toBeInViewport();
    await expect.poll(distanceFromControls).toBeCloseTo(8, 0);
    await page.evaluate(() => {
      delete window.visualViewport.height;
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    await expect(nav).toBeVisible();
    await input.clear();
    await expect.poll(distanceFromControls).toBeCloseTo(8, 0);
    await input.blur();
    await capture(page, info, "liquid-glass-composer");
    await page
      .locator(".chat-bubble[data-message-key]")
      .nth(1)
      .press("Shift+F10");
    const menu = page.getByRole("dialog", { name: "Дії з повідомленням" });
    await expect(menu).toBeVisible();
    await capture(page, info, "liquid-glass-chat");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    sentMessages = [];
    galleryPhotos = undefined;
    await openAppearance();
    await expect(setting).toBeChecked();
    await refraction.fill("55");
    await blur.fill("58");
    await opacity.fill("61");
    await highlights.fill("30");
    await elasticity.fill("162");
    await ambient.fill("7");
    await page.reload();
    await expect(root).toHaveAttribute("data-liquid", "");
    await openAppearance();
    await expect(setting).toBeChecked();
    await expect(refraction).toHaveValue("55");
    await expect(blur).toHaveValue("58");
    await expect(opacity).toHaveValue("61");
    await expect(highlights).toHaveValue("30");
    await expect(elasticity).toHaveValue("162");
    await expect(ambient).toHaveValue("7");
    await resetGlass.click();
    await expectDefaults();
    await page.emulateMedia({ contrast: "more", reducedMotion: "reduce" });
    await expect(root).not.toHaveAttribute("data-liquid", "");
    await expect(page.locator(".liquid-definitions")).toHaveCount(0);
    await expect(setting).toBeChecked();
    await page.emulateMedia({ contrast: "no-preference" });
    await expect(root).toHaveAttribute("data-liquid", "");
    await setting.uncheck();
    await page.evaluate(() => {
      window.vTodayAppearance.setAccent("standard");
      window.vTodayAppearance.setBackground("standard", "dark");
      window.vTodayAppearance.setMode("system");
    });
    await expect(root).not.toHaveAttribute("data-liquid", "");
    await expect(page.locator(".liquid-definitions")).toHaveCount(0);
    expect(await navStyle()).toEqual(original);
    expect(errors).toEqual([]);
  });
});

test("touch hides automatic focus rings and keyboard navigation restores them", async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const errors = await login(page, false);
  // macOS WebKit uses Option+Tab to include buttons in keyboard traversal.
  const tab =
    process.platform === "darwin" && info.project.use.browserName === "webkit"
      ? "Alt+Tab"
      : "Tab";
  const lesson = page.getByRole("group", { name: "Алгебра. Відкрити урок" });
  const sheet = page.locator("#lesson-sheet");
  const close = sheet.getByRole("button", { name: "Закрити урок" });

  if (info.project.use.hasTouch) {
    // A preceding physical key press must not leak its ring into modal autofocus.
    await page.keyboard.press(tab);
    await lesson.getByText("Алгебра", { exact: true }).tap();
    await expect(close).toBeFocused();
    await expect(close).toHaveCSS("outline-style", "none");
    await capture(page, info, "focus-lesson-touch");
    await close.tap();
    await expect(sheet).not.toBeVisible();
    await lesson.focus();
    await expect(lesson).toBeFocused();
    await expect(lesson).toHaveCSS("outline-style", "none");

    const confirmation = page.locator("#confirmation");
    await confirmation.evaluate((dialog) => dialog.showModal());
    const cancel = confirmation.getByRole("button", { name: "Скасувати" });
    await expect(cancel).toBeFocused();
    await expect(cancel).toHaveCSS("outline-style", "none");
    await page.keyboard.press(tab);
    const confirm = confirmation.getByRole("button", { name: "Підтвердити" });
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveCSS("outline-style", "solid");
    await confirmation.evaluate((dialog) => dialog.close());
  }

  await expect(async () => {
    // An initial background diary refresh can replace the article during Tab.
    await lesson.focus();
    await page.keyboard.press("Shift+" + tab);
    await page.keyboard.press(tab);
    await expect(lesson).toBeFocused({ timeout: 350 });
    await expect(lesson).toHaveCSS("outline-style", "solid", { timeout: 350 });
    await page.keyboard.press("Enter");
    await expect(close).toBeFocused({ timeout: 1200 });
  }).toPass({ timeout: 5000 });
  await expect(close).toHaveCSS("outline-style", "solid");
  await capture(page, info, "focus-lesson-keyboard");
  await page.keyboard.press("Enter");
  await expect(sheet).not.toBeVisible();
  await expect(lesson).toBeFocused();
  await expect(lesson).toHaveCSS("outline-style", "solid");
  expect(errors).toEqual([]);
});

test("native Back and the app button share a branch without stacking tabs or weeks", async ({
  page,
}, info) => {
  if (info.project.use.browserName === "webkit" && info.project.use.hasTouch)
    await page.addInitScript(() => {
      // Desktop WebKit lacks the iOS-only CSS capability. Exercise the same
      // scroll handoff with its actual History and layout engines.
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
      Object.defineProperty(navigator, "standalone", { value: true });
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (...args) =>
        args[0] === "-webkit-touch-callout" || supports(...args);
    });
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const errors = await login(page, false);
  const tabs = page.getByRole("navigation", { name: "Основні розділи" });
  const back = page.locator("#back");
  const title = page.locator("#view-title");
  let profileReads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/sections/profile")
      profileReads++;
  });
  const stack = () =>
    page.evaluate(() => [history.length, history.state?.depth]);
  await expect.poll(async () => (await stack())[1]).toBe(0);
  const [initialLength] = await stack();
  await page.evaluate(() => {
    window.navigationTestDocument = document;
    window.testScrollPort = document.documentElement.classList.contains(
      "native-page",
    )
      ? document.body
      : document.scrollingElement;
  });
  await tabs.getByRole("button", { name: "Профіль" }).click();
  const settings = page.getByRole("button", {
    name: "Налаштування SchoolToday+",
  });
  await expect(settings).toBeVisible();
  await expect(back).toBeHidden();
  expect(await stack()).toEqual([initialLength, 0]);
  const beforeBack = profileReads;
  await settings.click();

  const appearance = page.getByRole("button", {
    name: "Оформлення",
    exact: true,
  });
  if (await page.locator("html.wide-workspace").count()) {
    await expect(title).toHaveText("Оформлення");
    await page.locator("[data-pane-id=settings-calendar]").click();
    await expect(title).toHaveText("Календар щоденника");
    expect(await stack()).toEqual([initialLength + 1, 1]);
  } else {
    await expect(title).toHaveText("Налаштування SchoolToday+");
    await page.locator("#view > :first-child").evaluate((node) => {
      node.style.minHeight = "160vh";
      window.testScrollPort.scrollTo(0, 85);
    });
    const scroll = () => page.evaluate(() => window.testScrollPort.scrollTop);
    await expect.poll(scroll).toBe(85);
    await appearance.evaluate((node) => node.click());
    await expect(title).toHaveText("Оформлення");
    expect(await stack()).toEqual([initialLength + 2, 2]);
    await page.evaluate(() => {
      const replaceState = history.replaceState.bind(history);
      let replacements = 0;
      history.replaceState = (...args) => {
        replacements++;
        return replaceState(...args);
      };
      window.addEventListener(
        "popstate",
        () => {
          window.nativeBackCommit = {
            title: document.querySelector("#view-title").textContent,
            scroll: window.testScrollPort.scrollTop,
            replacements,
          };
          history.replaceState = replaceState;
        },
        { once: true },
      );
    });
    await page.goBack();
    await expect(appearance).toBeVisible();
    await expect.poll(scroll).toBe(85);
    expect(await page.evaluate(() => window.nativeBackCommit)).toEqual({
      title: "Налаштування SchoolToday+",
      scroll: 85,
      replacements: 0,
    });
  }
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          history.scrollRestoration ===
          (CSS.supports("-webkit-touch-callout", "none") ? "auto" : "manual"),
      ),
    )
    .toBe(true);
  await expect.poll(async () => (await stack())[1]).toBe(1);
  await back.click();
  await expect(settings).toBeVisible();
  await expect(back).toBeHidden();
  expect(profileReads).toBe(beforeBack);
  await page.goForward();
  await expect(appearance).toBeVisible();
  await tabs.getByRole("button", { name: "Щоденник" }).click();
  await expect(page.locator(".daybook-view")).toBeVisible();
  await expect.poll(async () => (await stack())[1]).toBe(0);
  await expect(back).toBeHidden();
  const [rootLength] = await stack();
  await page.getByRole("button", { name: "Наступний тиждень" }).click();
  await expect(
    page.locator('.date-button[data-day="2026-10-19"]'),
  ).toBeVisible();
  expect(await stack()).toEqual([rootLength, 0]);
  await expect(back).toBeHidden();
  // A stale Forward entry from the previous tab is ignored and the native
  // position returns to the current root without mounting the settings page.
  await page.evaluate(() => {
    window.navigationPopCount = 0;
    window.addEventListener("popstate", () => window.navigationPopCount++);
    history.forward();
  });
  await expect
    .poll(() => page.evaluate(() => window.navigationPopCount))
    .toBe(2);
  await expect(
    page.locator('.date-button[data-day="2026-10-19"]'),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document === window.navigationTestDocument),
  ).toBe(true);
  await capture(page, info, "native-history-diary-root");
  expect(errors).toEqual([]);
});

test("restoring an authenticated cached document verifies the session without a reload", async ({
  page,
}, info) => {
  const errors = await login(page, false);
  await page
    .getByRole("navigation", { name: "Основні розділи" })
    .getByRole("button", { name: "Профіль" })
    .click();
  await page.getByRole("button", { name: "Налаштування SchoolToday+" }).click();
  const appearance = page.getByRole("button", {
    name: "Оформлення",
    exact: true,
  });
  await expect(appearance).toBeVisible();
  try {
    await page.evaluate(() => {
      const fetchOriginal = window.fetch;
      const verify = new Promise((resolve) => {
        window.releaseSessionCheck = resolve;
      });
      window.sessionCheckCount = 0;
      window.fetch = async (...args) => {
        if (args[0] === "/api/session") {
          window.sessionCheckCount++;
          await verify;
          window.fetch = fetchOriginal;
        }
        return fetchOriginal(...args);
      };
      window.savedDocument = document;
      window.savedSettings = document.querySelector("#view > :first-child");
      window.dispatchEvent(
        new PageTransitionEvent("pagehide", { persisted: true }),
      );
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    await expect(page.getByText("Перевіряємо сеанс…")).toBeVisible();
    await expect(page.locator(".app-shell")).toHaveAttribute("inert", "");
    await expect
      .poll(() => page.evaluate(() => window.sessionCheckCount))
      .toBe(1);
    await page.evaluate(() => window.releaseSessionCheck());
    await expect(page.locator(".session-resume")).toHaveCount(0);
    await expect(appearance).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document === window.savedDocument &&
          document.querySelector("#view > :first-child") ===
            window.savedSettings,
      ),
    ).toBe(true);
    await expect(page.locator("#onboarding")).toHaveCount(0);
    await capture(page, info, "cached-session-restored");
    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(() => window.releaseSessionCheck?.());
  }
});

test("native wall identifies its teacher, reuses original photos and paginates", async ({
  page,
}, info) => {
  ownReactions.clear();
  sourceFiles.clear();
  const errors = await login(page, false);
  await page.getByRole("button", { name: "Інше", exact: true }).click();
  await page.getByRole("button", { name: "Стіна класу", exact: true }).click();
  const post = page.locator(".wall-post").first();
  await expect(post.locator(".wall-author strong")).toHaveText("Марта Приклад");
  await expect(post.locator(".wall-meta")).toContainText("Геометрія");
  await expect(post.locator("footer time")).toHaveText("25.11.2026 · 09:55");
  await expect(page.locator('select[name="SchoolYearID"]')).toHaveCount(0);
  await expect(page.locator('select[name="ClassID"]')).toHaveCount(0);
  await expect(
    page.locator(".wall-post").nth(1).locator(".wall-avatar"),
  ).toHaveText("НЗ");
  await expect
    .poll(() =>
      post.locator(".wall-avatar img").evaluate((n) => n.naturalWidth),
    )
    .toBeGreaterThan(0);
  const photo = post.getByRole("button", { name: "Відкрити фото: Фото 1 з 2" });
  await expect
    .poll(() => photo.locator("img").evaluate((n) => n.naturalWidth))
    .toBeGreaterThan(0);
  await capture(page, info, "wall");
  const gallery = page.getByRole("dialog", { name: "Перегляд фотографій" });
  const timings = [];
  for (let turn = 0; turn < 2; turn++) {
    const start = Date.now();
    await photo.click();
    await expect(gallery.locator(".gallery-counter")).toHaveText("1 / 2");
    await expect
      .poll(() =>
        gallery
          .locator(".gallery-page img")
          .first()
          .evaluate((n) => n.naturalWidth),
      )
      .toBe(360);
    timings.push(Date.now() - start);
    if (turn && page.viewportSize().width >= 760) {
      await gallery
        .getByRole("button", { name: "Наступне фото", exact: true })
        .click();
      await expect(gallery.locator(".gallery-counter")).toHaveText("2 / 2");
      await gallery
        .getByRole("button", { name: "Попереднє фото", exact: true })
        .click();
      await expect(gallery.locator(".gallery-counter")).toHaveText("1 / 2");
    }
    if (!turn) {
      await gallery.getByRole("button", { name: "Збільшити фото" }).click();
      await expect(gallery.locator(".gallery-zoomed")).toBeVisible();
    }
    await gallery.getByRole("button", { name: "Закрити фото" }).click();
    await expect(gallery).not.toBeVisible();
  }
  expect(sourceFiles.get("/sample/0-one.jpeg")).toBe(1);
  await info.attach("gallery timings in milliseconds", {
    body: JSON.stringify(timings),
    contentType: "application/json",
  });
  await page.getByRole("button", { name: "Завантажити ще" }).click();
  await expect(page.locator(".wall-post")).toHaveCount(9);
  expect(errors).toEqual([]);
});

test("native wall animates confirmed reactions and keeps the date readable", async ({
  page,
}, info) => {
  ownReactions.clear();
  reactionWrites = 0;
  rejectReaction = false;
  unrelatedReaction = false;
  const narrow = info.project.use.viewport.width < 500;
  if (narrow)
    await page.setViewportSize({
      width: 320,
      height: info.project.use.viewport.height,
    });
  const errors = await login(page, false);
  const settings = page.getByRole("button", {
    name: /Налаштування/,
    exact: true,
  });
  await page.getByRole("button", { name: "Профіль", exact: true }).click();
  await settings.click();
  await page
    .getByRole("button", { name: "Підтвердження дій", exact: true })
    .click();
  await page
    .getByRole("switch", { name: "Підтверджувати важливі дії" })
    .check();
  await page.getByRole("button", { name: "Інше", exact: true }).click();
  await page.getByRole("button", { name: "Стіна класу", exact: true }).click();
  const cards = page.locator(".wall-post");
  const first = cards.nth(0);
  const empty = cards.nth(1);
  const multiple = cards.nth(2);
  const chip = (card, count) =>
    card
      .locator(".wall-reaction-chip")
      .getByText(String(count), { exact: true });
  const heart = (card) => card.getByRole("button", { name: "Додати реакцію" });
  const picker = (card) => card.locator(".wall-reaction-picker");
  const footer = (card) => card.locator(".wall-post-footer");
  const choose = (card, name, count) =>
    card.getByRole("button", {
      name: "Реакція " + name + ", " + count,
      exact: true,
    });
  await expect(empty.locator(".wall-reaction-chip")).toHaveCount(0);
  await expect(first.locator(".wall-reaction-chip")).toHaveCount(1);
  await expect(multiple.locator(".wall-reaction-chip")).toHaveCount(4);
  await expect(cards.nth(3).locator(".wall-reaction-chip")).toHaveCount(1);
  await expect(heart(cards.nth(3))).toBeDisabled();
  for (const card of [first, empty, multiple]) {
    const box = await footer(card).boundingBox();
    const date = await footer(card).locator("time").boundingBox();
    const controls = await footer(card).locator(".wall-controls").boundingBox();
    expect(date.x + date.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(box.x + box.width).toBeLessThanOrEqual(
      info.project.use.viewport.width,
    );
    expect(controls.x + controls.width).toBeLessThan(date.x);
  }
  await expect
    .poll(() =>
      first.locator(".wall-avatar img").evaluate((image) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      empty
        .locator(".homework-photo img")
        .first()
        .evaluate((image) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  await capture(page, info, "reactions-closed");
  await heart(empty).focus();
  await heart(empty).press("Enter");
  await expect(heart(empty)).toHaveAttribute("aria-expanded", "true");
  await expect(picker(empty).getByRole("button")).toHaveCount(5);
  const anchor = await heart(empty).boundingBox();
  const panel = await picker(empty).boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(anchor.x + anchor.width);
  expect(Math.abs(panel.y - anchor.y)).toBeLessThanOrEqual(1);
  const delays = await picker(empty)
    .getByRole("button")
    .evaluateAll((options) =>
      options.map((option) =>
        Number.parseFloat(getComputedStyle(option).transitionDelay),
      ),
    );
  expect(delays[4]).toBeGreaterThan(delays[0]);
  if (narrow) {
    await expect(footer(empty)).toHaveAttribute(
      "data-reaction-date-hidden",
      "",
    );
    await expect(footer(empty).locator("time")).toHaveCSS("opacity", "0");
  } else await expect(footer(empty).locator("time")).toHaveCSS("opacity", "1");
  await capture(page, info, "reactions-expanded");
  await heart(empty).press("Escape");
  await expect(heart(empty)).toBeFocused();
  await expect(picker(empty)).toHaveCSS("visibility", "hidden");
  await expect(footer(empty).locator("time")).toHaveCSS("opacity", "1");

  if (info.project.use.hasTouch) await heart(empty).tap();
  else await heart(empty).click();
  await choose(empty, "🙂", 0).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(choose(empty, "🙂", 1)).toHaveAttribute("aria-pressed", "true");
  await expect(choose(empty, "🙂", 1)).toHaveClass(/selected/);
  await expect(picker(empty)).toHaveCSS("visibility", "hidden");

  // A direct reaction updates after the server response without a dialog.
  await choose(first, "🙂", 2).click();
  await expect(heart(first)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(choose(first, "🙂", 3)).toHaveAttribute("aria-pressed", "true");
  await expect(chip(first, 3)).toBeVisible();
  await heart(first).click();
  await expect(picker(first).getByRole("button")).toHaveCount(4);
  await expect(picker(first).getByRole("button", { name: /🙂/ })).toHaveCount(
    0,
  );
  await choose(first, "😍", 0).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(choose(first, "🙂", 2)).toHaveAttribute("aria-pressed", "false");
  await expect(choose(first, "😍", 1)).toHaveAttribute("aria-pressed", "true");
  await choose(first, "🙂", 2).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(choose(first, "🙂", 3)).toHaveAttribute("aria-pressed", "true");
  await expect(first.locator(".wall-reaction-chip")).toHaveCount(1);
  await choose(first, "🙂", 3).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(choose(first, "🙂", 2)).toHaveAttribute("aria-pressed", "false");
  expect(reactionWrites).toBe(5);

  rejectReaction = true;
  await choose(first, "🙂", 2).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(page.getByText(/School Today відхилив дію/)).toBeVisible();
  await expect(choose(first, "🙂", 2)).toHaveAttribute("aria-pressed", "false");
  expect(reactionWrites).toBe(6);
  rejectReaction = false;
  unrelatedReaction = true;
  await choose(first, "🙂", 2).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(
    page.getByText(/Успішність зміни потрібно перевірити/),
  ).toBeVisible();
  await expect(choose(first, "🙂", 2)).toHaveAttribute("aria-pressed", "false");
  expect(reactionWrites).toBe(7);
  unrelatedReaction = false;
  await page.getByRole("button", { name: "Завантажити ще" }).click();
  await expect(cards).toHaveCount(9);
  await choose(cards.last(), "🙂", 2).click();
  await expect(page.locator("#confirmation")).not.toBeVisible();
  await expect(cards).toHaveCount(9);
  await expect(choose(cards.last(), "🙂", 3)).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  await heart(multiple).click();
  await expect(picker(multiple)).toHaveCSS("transition-duration", "0s");
  await heart(multiple).press("Escape");
  await expect(picker(multiple)).toHaveCSS("visibility", "hidden");
  expect(errors).toEqual([]);
});

for (const withPhoto of [true, false])
  test(
    "native profile " + (withPhoto ? "with photo" : "without photo"),
    async ({ page }, info) => {
      uploadedProfilePhoto = false;
      const errors = await login(page, withPhoto);
      await page.getByRole("button", { name: "Профіль", exact: true }).click();
      await expect(page.getByText("Олена Приклад")).toBeVisible();
      if (withPhoto) {
        const avatar = page.getByRole("button", {
          name: "Переглянути фото профілю",
        });
        await expect(avatar).toBeVisible();
        await avatar.click();
        const viewer = page.getByRole("dialog", { name: "Фото профілю" });
        await expect(
          viewer.getByRole("button", { name: "Видалити", exact: true }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("button", { name: "Змінити", exact: true }),
        ).toBeVisible();
        await viewer.getByRole("button", { name: "Збільшити фото" }).click();
        await expect(viewer.locator(".gallery-zoomed")).toBeVisible();
        await capture(page, info, "profile-viewer");
        await viewer.getByRole("button", { name: "Закрити фото" }).click();
        await expect(viewer).not.toBeVisible();
      } else {
        await expect(page.locator(".avatar-letter")).toHaveText("ОП");
        await expect(
          page.getByRole("button", { name: "Видалити", exact: true }),
        ).toHaveCount(0);
        await capture(page, info, "profile-initials");
      }
      const pendingPicker = page.waitForEvent("filechooser");
      await page
        .getByRole("button", { name: "Змінити фото", exact: true })
        .click();
      const picker = await pendingPicker;
      await expect(page.locator(".profile-photo-sheet")).toHaveCount(0);
      await picker.setFiles({
        name: "synthetic.jpg",
        mimeType: "image/jpeg",
        buffer: image,
      });
      const crop = page.getByRole("dialog", { name: "Обрізати фото профілю" });
      await expect(crop.getByRole("img")).toBeVisible();
      await capture(page, info, "profile-crop");
      const write = page.waitForResponse((response) =>
        response.url().endsWith("/api/actions/confirm"),
      );
      await crop.getByRole("button", { name: "Зберегти фото" }).click();
      expect((await write).status()).toBe(200);
      expect(uploadedProfilePhoto).toBe(true);
      await expect(page.locator("#confirmation")).not.toBeVisible();
      await expect(
        page.getByRole("button", { name: "Переглянути фото профілю" }),
      ).toBeVisible();
      uploadedProfilePhoto = false;
      expect(errors).toEqual([]);
    },
  );

test("My Data renders class dates with the current selector-only roster", async ({
  page,
}, info) => {
  const errors = await login(page, false);
  await page.getByRole("button", { name: "Профіль", exact: true }).click();
  await page.getByRole("button", { name: "Лабораторія", exact: true }).click();
  await page
    .getByRole("button", { name: "Мої дані", exact: true })
    .click({ timeout: 8_000 });

  const pupil = page.locator(".lab-data-group").filter({
    has: page.getByRole("heading", { name: "Учнівська картка" }),
  });
  await expect(pupil.locator(".is-empty strong")).toHaveText(
    Array(3).fill("Не вказано"),
  );
  const schoolClass = page.locator(".lab-data-group").filter({
    has: page.getByRole("heading", { name: "Картка класу" }),
  });
  await expect(schoolClass.locator("strong")).toHaveText([
    /1 вересня 2025/,
    /20 листопада 2026/,
  ]);
  await capture(page, info, "own-record-current-roster");
  expect(errors).toEqual([]);
});

test("animated login handles loading, rejection, additional step and logout", async ({
  page,
}, info) => {
  await page.addInitScript(() =>
    sessionStorage.setItem("vtoday-browser-continue", "yes"),
  );
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.message));
  await page.goto(app.origin);
  const guest = page.locator("#login");
  const email = page.getByLabel("E-mail");
  const password = page.getByLabel("Пароль", { exact: true });
  const reveal = page.getByRole("button", { name: "Показати пароль" });
  const submit = guest.locator("[type=submit]");
  const remember = page.getByRole("checkbox", { name: "Залишатися в акаунті" });
  await expect(email).toBeVisible();
  await expect(page.locator(".login-art img")).toHaveCSS(
    "animation-iteration-count",
    "infinite",
  );
  await expect(page.locator(".login-orbit-near span")).toHaveCSS(
    "animation-name",
    "login-lap",
  );
  await expect
    .poll(() =>
      page.locator(".login-art img").evaluate((image) => image.naturalWidth),
    )
    .toBe(192);
  await capture(page, info, "login-idle");
  await email.focus();
  await email.press("Tab");
  await expect(password).toBeFocused();
  if (info.project.use.hasTouch) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, height: 420 });
    await expect(page.locator("html")).toHaveClass(/keyboard-open/);
    await expect(page.locator(".login-art")).toBeVisible();
    await expect
      .poll(() =>
        page.locator(".login-art").evaluate((art) => art.offsetHeight),
      )
      .toBeLessThan(125);
    await expect(password).toBeInViewport();
    await page.setViewportSize(viewport);
    await expect(page.locator(".login-art")).toBeVisible();
  }
  if (info.project.use.hasTouch) await reveal.tap();
  else await reveal.click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(reveal).toHaveAttribute("aria-pressed", "true");
  await reveal.click();
  await expect(password).toHaveAttribute("type", "password");
  await remember.uncheck();
  await expect(remember).not.toBeChecked();

  await email.fill("reject@example.invalid");
  await password.fill("synthetic-password");
  await submit.click();
  try {
    await expect(page.getByText("Входимо…", { exact: true })).toBeVisible();
    await expect(submit).toBeDisabled();
    await capture(page, info, "login-loading");
  } finally {
    releaseLogin?.();
  }
  await expect(page.locator("#login-notice")).toContainText(
    "School Today повернув відмову",
  );
  await expect(password).toHaveValue("");
  await expect(page.locator("#onboarding")).toHaveCount(0);
  await capture(page, info, "login-error");

  await email.fill("verify@example.invalid");
  await password.fill("synthetic-password");
  await submit.click();
  const code = page.getByLabel("Код підтвердження");
  await expect(code).toHaveAttribute("autocomplete", "one-time-code");
  await expect(password).toHaveCount(0);
  await expect(page.locator("#onboarding")).toHaveCount(0);
  await capture(page, info, "login-verification");
  await code.fill("123456");
  await submit.click();
  await skipOnboarding(page);
  await expect(
    page.getByRole("navigation", { name: "Основні розділи" }),
  ).toBeVisible();
  await expect(guest).not.toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const appearance = window.vTodayAppearance;
        return (
          document.querySelector('meta[name="theme-color"]').content ===
          appearance.backgroundColor(appearance.theme())
        );
      }),
    )
    .toBe(true);
  await expect(page.locator("#view .daybook-view")).toBeVisible();
  await page.getByRole("button", { name: "Профіль", exact: true }).click();
  await page.getByRole("button", { name: "Вийти з SchoolToday+" }).click();
  await expect(email).toBeVisible();
  await expect(page.locator("#workspace")).toBeHidden();
  await expect(password).toHaveValue("");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".login-art img")).toHaveCSS(
    "animation-name",
    "none",
  );
  await email.fill("captcha@example.invalid");
  await password.fill("synthetic-password");
  await submit.click();
  await expect(page.locator("#login-notice")).toContainText(
    "School Today вимагає CAPTCHA",
  );
  await expect(submit).toBeHidden();
  await expect(
    page.getByRole("link", { name: "Конфіденційність" }),
  ).toBeVisible();
  expect(faults).toEqual([]);
});

test("login composition follows viewport, theme and keyboard space", async ({
  page,
}, info) => {
  await page.addInitScript(() =>
    sessionStorage.setItem("vtoday-browser-continue", "yes"),
  );
  await page.goto(app.origin);
  const art = page.locator(".login-art");
  const form = page.locator(".login-panel");
  const password = page.getByLabel("Пароль", { exact: true });
  const submit = page.locator("#login-form [type=submit]");
  await expect(password).toBeVisible();
  await expect
    .poll(() => art.locator("img").evaluate((image) => image.naturalWidth))
    .toBe(192);
  const original = page.viewportSize();
  const layouts = [[info.project.name.split("-")[1], original]];
  if (info.project.name.endsWith("-tablet"))
    layouts.push([
      "landscape",
      { width: original.height, height: original.width },
    ]);
  for (const [device, viewport] of layouts) {
    for (const theme of ["light", "dark"]) {
      await password.evaluate((input) => input.blur());
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
        "content",
        theme === "dark" ? "#111c24" : "#f7f9fb",
      );
      await expect(
        page.locator('meta[name="apple-mobile-web-app-status-bar-style"]'),
      ).toHaveAttribute("content", theme === "dark" ? "black" : "default");
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(page.locator("#login")).toHaveCSS("border-top-width", "0px");
      await expect(page.locator("#login")).toHaveCSS("box-shadow", "none");
      await art.evaluate((node) =>
        Promise.allSettled(
          node.getAnimations().map(({ finished }) => finished),
        ),
      );
      const hero = await art.boundingBox();
      const panel = await form.boundingBox();
      if (viewport.width > viewport.height)
        expect(panel.x).toBeGreaterThan(hero.x + hero.width);
      else expect(panel.y).toBeGreaterThan(hero.y + hero.height);
      await capture(page, info, "layout-" + device + "-" + theme);
      if (!info.project.use.hasTouch) continue;
      await password.focus();
      if (device === "tablet") {
        await page.setViewportSize({ ...viewport, height: 870 });
        await expect(page.locator("html")).toHaveClass(/keyboard-open/);
        const uncompressed = await art.evaluate((node) => {
          const style = getComputedStyle(node);
          return (
            style.getPropertyValue("--art-height") ===
              style.getPropertyValue("--art-natural") ||
            node.offsetHeight >= 200
          );
        });
        expect(uncompressed).toBe(true);
      }
      await page.setViewportSize({ ...viewport, height: 420 });
      await expect(page.locator("html")).toHaveClass(/keyboard-open/);
      await expect(art).toBeVisible();
      if (device !== "landscape") {
        await expect
          .poll(() => art.evaluate((el) => el.offsetHeight))
          .toBeLessThan(hero.height * 0.72);
        await expect(page.locator("#login")).toHaveCSS(
          "grid-template-columns",
          /^[\d.]+px$/,
        );
      } else {
        await expect
          .poll(() => art.evaluate((el) => el.offsetHeight))
          .toBeGreaterThanOrEqual(178);
      }
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).toBeInViewport({ ratio: 1 });
      await capture(page, info, "keyboard-" + device + "-" + theme);
      await page.setViewportSize(viewport);
      await expect(page.locator("html")).not.toHaveClass(/keyboard-open/);
      await expect
        .poll(() => art.evaluate((el) => el.offsetHeight))
        .toBeCloseTo(hero.height, -1);
    }
  }
});

test("login retargets keyboard motion and keeps privacy navigation native", async ({
  page,
}, info) => {
  await page.addInitScript(() =>
    sessionStorage.setItem("vtoday-browser-continue", "yes"),
  );
  await page.goto(app.origin);
  const login = page.locator("#login");
  const art = page.locator(".login-art");
  const password = page.getByLabel("Пароль", { exact: true });
  const remember = page.getByRole("checkbox", { name: "Залишатися в акаунті" });
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  const getGlow = () =>
    page
      .locator(".app-shell")
      .evaluate((node) => getComputedStyle(node, "::after").animationName);
  expect(await getGlow()).toBe("login-glow-drift");
  await remember.focus();
  await remember.press("Space");
  await expect(remember).not.toBeChecked();
  await expect(page.locator(".login-switch")).toHaveCSS(
    "transition-property",
    /background-color.*transform/,
  );

  if (info.project.use.hasTouch) {
    const viewport = page.viewportSize();
    const short = { ...viewport, height: 410 };
    const normal = await art.evaluate((node) => node.offsetHeight);
    await password.focus();
    await page.setViewportSize(short);
    await expect(page.locator("html")).toHaveClass(/keyboard-open/);
    await expect
      .poll(() => art.evaluate((node) => node.offsetHeight))
      .toBeLessThan(normal * 0.75);
    await password.evaluate((node) => node.blur());
    await expect(page.locator("html")).toHaveClass(/keyboard-open/);
    await expect(art).toBeVisible();

    await page.setViewportSize(viewport);
    await expect(page.locator("html")).not.toHaveClass(/keyboard-open/);
    await expect(login).toHaveCSS("transition-property", "all");
    await password.focus();
    await page.setViewportSize(short);
    await expect(page.locator("html")).toHaveClass(/keyboard-open/);
    const submit = login.locator("[type=submit]");
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(viewport);
    await expect
      .poll(() => art.evaluate((node) => node.offsetHeight))
      .toBeCloseTo(normal, -1);
  }

  const privacyLink = page.getByRole("link", { name: "Конфіденційність" });
  await expect(privacyLink).toHaveAttribute("href", "/privacy.html");
  await privacyLink.click();
  await expect(page).toHaveURL(/\/privacy\.html$/);
  const privacy = page.locator(".privacy-page");
  await expect(privacy).toHaveCSS("animation-duration", "0.24s");
  await page.goBack();
  await expect(password).toBeVisible();
  await expect(login).toHaveClass(/login-from-privacy/);
  await expect(page.locator(".login-story")).toHaveCSS(
    "animation-duration",
    "0.23s",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await getGlow()).toBe("none");
  await expect(login).toHaveCSS("transition-property", "none");
  await expect(page.locator(".login-switch")).toHaveCSS(
    "transition-property",
    "none",
  );
  await privacyLink.click();
  await expect(privacy).toHaveCSS("animation-name", "none");
  await page.getByRole("link", { name: /До SchoolToday\+/ }).click();
  await expect(password).toBeVisible();
});

test("login scroll stays inside the visible viewport through repeated focus and autofill", async ({
  page,
}, info) => {
  test.skip(!info.project.use.hasTouch, "Mobile VisualViewport geometry");
  await page.addInitScript((height) => {
    sessionStorage.setItem("vtoday-browser-continue", "yes");
    const viewport = Object.assign(new EventTarget(), {
      height,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", { value: viewport });
    window.simulateKeyboard = (height, offsetTop, event) => {
      Object.assign(viewport, { height, offsetTop });
      viewport.dispatchEvent(new Event(event));
    };
  }, page.viewportSize().height);
  await page.goto(app.origin);
  const scrollport = page.locator(".app-shell");
  const email = page.getByLabel("E-mail");
  const password = page.getByLabel("Пароль", { exact: true });
  const submit = page.locator("#login-form [type=submit]");
  await expect(email).toHaveAttribute("autocomplete", "username");
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await expect(password).toBeVisible();
  const { height } = page.viewportSize();
  const viewport = (visible, top, event = "resize") =>
    page.evaluate(
      ([h, y, type]) => window.simulateKeyboard(h, y, type),
      [visible, top, event],
    );
  const assertFrame = async (visible, top) => {
    await expect
      .poll(() =>
        scrollport.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return [Math.round(box.top), Math.round(box.height), window.scrollY];
        }),
      )
      .toEqual([top, visible, 0]);
  };

  await email.focus();
  const frames = await page.evaluate(async (fullHeight) => {
    const login = document.querySelector("#login");
    const read = (key) =>
      Number.parseFloat(login.style.getPropertyValue("--login-motion-" + key));
    const sequence = [
      [365, 95],
      [455, 24],
      [315, 145],
      [fullHeight, 0],
      [315, 141],
      [fullHeight, 0],
    ];
    const sample = () => ({
      height: read("height"),
      top: read("top"),
      sceneTop: login.getBoundingClientRect().top,
      scroll: read("scroll"),
      viewportTop: login.parentElement.getBoundingClientRect().top,
    });
    const steps = [sample()];
    for (const [height, top] of sequence) {
      window.simulateKeyboard(height, top, "resize");
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      steps.push(sample());
    }
    return steps;
  }, height);
  expect(frames[0].height).toBe(height);
  expect(frames[1].height).toBeLessThan(height);
  expect(frames[1].height).toBeGreaterThan(365);
  expect(frames[1].top).toBeGreaterThan(0);
  expect(frames[1].top).toBeLessThan(95);
  expect(frames[1].viewportTop).toBe(95);
  expect(frames[1].sceneTop).toBeCloseTo(frames[1].top - frames[1].scroll, 0);
  expect(frames[1].sceneTop).toBeLessThan(frames[1].viewportTop);
  for (const [index, frame] of frames.slice(1).entries()) {
    expect(Math.abs(frame.height - frames[index].height)).toBeLessThan(
      height * 0.46,
    );
  }
  await expect
    .poll(() =>
      page
        .locator("#login")
        .evaluate((node) =>
          parseFloat(node.style.getPropertyValue("--login-motion-height")),
        ),
    )
    .toBe(height);
  for (let cycle = 0; cycle < 3; cycle++) {
    await (cycle === 0 ? email : password).focus();
    // Safari can pan before resize, then report another pan after field layout changes.
    await viewport(height, 115, "scroll");
    await viewport(330, 115);
    await assertFrame(330, 115);
    await password.focus();
    await viewport(310, 164, "scroll");
    await assertFrame(310, 164);
    await expect(password).toBeFocused();
    if (cycle === 1) {
      // Simulate a password manager filling both fields in the same event batch.
      await page.evaluate(() => {
        for (const [name, value] of [
          ["Email", "demo@example.invalid"],
          ["Password", "example-password"],
        ]) {
          const field = document.querySelector('[name="' + name + '"]');
          field.value = value;
          field.dispatchEvent(
            new InputEvent("input", {
              inputType: "insertReplacementText",
              bubbles: true,
            }),
          );
        }
      });
      await expect(email).toHaveValue("demo@example.invalid");
      await expect(password).toHaveValue("example-password");
    }
    await scrollport.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect
      .poll(() =>
        submit.evaluate((node) => {
          const box = node.getBoundingClientRect();
          const frame = node.closest(".app-shell").getBoundingClientRect();
          return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
        }),
      )
      .toBe(true);
    await email.focus();
    await password.focus();
    await password.evaluate((node) => node.blur());
    await viewport(310, 75, "scroll");
    await assertFrame(310, 75);
    await viewport(height, 75);
    await viewport(height, 0, "scroll");
    await assertFrame(height, 0);
    await expect(page.locator("html")).not.toHaveClass(/keyboard-open/);
  }
  // Some iOS keyboard dismissals leave the password field focused.
  await password.focus();
  await viewport(355, 96);
  await assertFrame(355, 96);
  await viewport(height, 0);
  await assertFrame(height, 0);
  await expect(password).toBeFocused();
  await viewport(300, 148, "scroll");
  await assertFrame(300, 148);
  await expect(page.locator("html")).toHaveClass(/keyboard-open/);
  await password.evaluate((node) => node.blur());
  await viewport(height, 0);
  await assertFrame(height, 0);
  await expect
    .poll(() => scrollport.evaluate((node) => node.scrollTop))
    .toBe(0);
});

test("diary motion follows the latest input and keeps reduced-motion selection immediate", async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  let releaseWeek;
  pausedWeek = new Promise((resolve) => {
    releaseWeek = resolve;
  });
  const errors = await login(page, false);
  const day = (date) =>
    page.locator(`.date-button[data-day="2026-10-${date}"]`);
  const list = page.locator(".lesson-list");
  await expect(list.getByText("Алгебра", { exact: true })).toBeVisible();
  await day(12).click();
  const { frames, rapid } = await day(13).evaluate((next) => {
    // Sample the same compositor animation on 60 Hz and 120 Hz frame grids.
    next.click();
    const list = document.querySelector(".lesson-list");
    const animation = list.getAnimations().at(-1);
    animation.pause();
    const readPose = () => {
      const style = getComputedStyle(list);
      const transform = new DOMMatrixReadOnly(style.transform);
      return {
        x: transform.m41,
        scale: transform.m11,
        opacity: Number(style.opacity),
      };
    };
    const frames = [0, 8.33, 16.67, 33.33, 80, 125, 200, 375, 425].map(
      (time) => {
        animation.currentTime = time;
        return readPose();
      },
    );
    let previous = animation;
    const switches = [
      [15, 80, 1],
      [12, 210, -1],
      [14, 391, 1],
      [13, 38, -1],
      [16, 170, 1],
    ];
    const changes = switches.map(([number, time, direction]) => {
      previous.currentTime = time;
      previous.play();
      const before = readPose();
      document
        .querySelector(`.date-button[data-day="2026-10-${number}"]`)
        .click();
      const current = list.getAnimations().at(-1);
      current.pause();
      current.currentTime = 0;
      const start = readPose();
      current.currentTime = 125;
      const cue = readPose().x;
      const change = {
        restarted: current !== previous,
        positionChange: Math.abs(start.x - before.x),
        opacityChange: Math.abs(start.opacity - before.opacity),
        directionalCue: cue * direction,
      };
      previous = current;
      return change;
    });
    previous.play();
    return {
      frames,
      rapid: {
        index: document
          .querySelector(".date-strip[data-selection]")
          .style.getPropertyValue("--active-day"),
        changes,
      },
    };
  });
  expect(frames[0].x).toBe(18);
  expect(frames[0].opacity).toBeGreaterThan(0.9);
  expect(frames[1].x).toBeGreaterThan(17);
  expect(frames[7].x).toBeGreaterThan(0);
  for (let i = 1; i < frames.length; i++) {
    expect(frames[i].x).toBeGreaterThanOrEqual(0);
    expect(frames[i].x).toBeLessThan(frames[i - 1].x);
    expect(frames[i].scale).toBe(1);
    expect(frames[i].opacity).toBeGreaterThan(frames[i - 1].opacity);
  }
  expect(frames.at(-1).x).toBe(0);
  expect(rapid.index).toBe("4");
  for (const change of rapid.changes) {
    expect(change.restarted).toBe(true);
    expect(change.positionChange).toBeLessThan(0.5);
    expect(change.opacityChange).toBeLessThan(0.005);
    expect(change.directionalCue).toBeGreaterThan(3);
    expect(change.directionalCue).toBeLessThan(13);
  }
  await expect(day(16)).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      day(16).evaluate((button) => {
        const strip = button.parentElement;
        const indicator = getComputedStyle(strip, "::before");
        const offset = new DOMMatrixReadOnly(indicator.transform).m41;
        return {
          duration: indicator.transitionDuration,
          aligned:
            Math.abs(
              offset -
                (button.getBoundingClientRect().left -
                  strip.getBoundingClientRect().left),
            ) < 1,
        };
      }),
    )
    .toEqual({ duration: "0.38s", aligned: true });

  const checkbox = list.locator(".homework-toggle").first();
  await checkbox.click();
  await expect(checkbox).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => scrollTo(0, 0));
  await capture(page, info, "diary-checked");
  await checkbox.click();
  await expect(checkbox).toHaveAttribute("aria-pressed", "false");
  await list.evaluate((node) => {
    // Record transitions on the live list across cached and newly fetched weeks.
    window.weekTransitions = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (this.classList.contains(node.className))
        window.weekTransitions.push({
          origin: new DOMMatrixReadOnly(frames[0].transform).m41,
          busy: this.getAttribute("aria-busy"),
          cards: this.querySelectorAll(".lesson-card").length,
        });
      return animate.call(this, frames, options);
    };
  });
  try {
    await page.getByRole("button", { name: "Наступний тиждень" }).click();
    await expect(day(23)).toHaveAttribute("aria-pressed", "true");
    await expect(list).toHaveAttribute("aria-busy", "true");
    expect(await page.evaluate(() => window.weekTransitions)).toEqual([]);
  } finally {
    releaseWeek();
  }
  await expect(list).toHaveAttribute("aria-busy", "false");
  await page.getByRole("button", { name: "Попередній тиждень" }).click();
  await expect(day(16)).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window.weekTransitions)).toEqual([
    { origin: 27, busy: "false", cards: 3 },
    { origin: -27, busy: "false", cards: 3 },
  ]);

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await day(14).evaluate((date) => {
      date.click();
      return document.querySelector(".lesson-list").getAnimations().length;
    }),
  ).toBe(0);
  await expect(day(14)).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("tab selection retargets immediately and performance keeps marks and history", async ({
  page,
}, info) => {
  const regular = info.project.name.endsWith("desktop");
  if (regular)
    await page.addInitScript(() =>
      localStorage.setItem("vtoday-navigation-style", "regular"),
    );
  const errors = await login(page, false);
  await expect(page.locator("#navigation")).toHaveAttribute(
    "data-style",
    regular ? "regular" : "floating",
  );
  const tabs = page.getByRole("navigation", { name: "Основні розділи" });
  const diaryTab = tabs.getByRole("button", { name: "Щоденник" });
  const diaryIcon = diaryTab.locator(".icon");
  await diaryTab.scrollIntoViewIfNeeded();
  const box = await diaryTab.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const iconScale = () =>
    diaryIcon.evaluate((icon) => getComputedStyle(icon).scale);
  await expect.poll(iconScale).toBe("0.88");
  await page.mouse.up();
  const recovery = await diaryIcon.evaluate((icon) => {
    const animation = icon
      .getAnimations()
      .find((item) => item.transitionProperty === "scale");
    if (!animation) return null;
    animation.pause();
    animation.currentTime = 135;
    const scale = Number(getComputedStyle(icon).scale);
    animation.play();
    return { duration: animation.effect.getTiming().duration, scale };
  });
  expect(recovery.duration).toBe(440);
  expect(recovery.scale).toBeGreaterThan(0.88);
  expect(recovery.scale).toBeLessThan(0.99);
  await expect.poll(iconScale).toBe("none");
  const performance = tabs.getByRole("button", { name: "Успішність" });
  await page.evaluate(() => {
    window.performanceMotion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const cls = this.className;
      if (["performance-view", "grade-list", "grade-entry"].includes(cls)) {
        const first = new DOMMatrixReadOnly(frames[0].transform);
        window.performanceMotion.push({
          cls,
          x: Math.abs(first.m41),
          y: first.m42,
          scale: first.m11,
          delay: options.delay ?? 0,
          duration: options.duration,
        });
      }
      return animate.call(this, frames, options);
    };
  });
  await tabs.evaluate((node) => {
    for (const id of ["profile", "other", "daybook", "diary"])
      node.querySelector(`[data-primary="${id}"]`).click();
  });
  await expect(performance).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".performance-view")).toBeVisible();
  await expect(
    page.locator(".subject-master").getByRole("button", { name: /Алгебра/ }),
  ).toContainText("8,25");
  await expect(page.getByText(/Повний журнал|Експорт/)).toHaveCount(0);
  await capture(page, info, "performance-subjects");
  await page
    .locator(".subject-master")
    .getByRole("button", { name: /Алгебра/ })
    .click();
  await expect(page.locator(".grade-entry")).toHaveCount(6);
  const motion = await page.evaluate(() => window.performanceMotion);
  const tabMotion = motion.find((entry) => entry.cls === "performance-view");
  expect(tabMotion.x).toBeLessThanOrEqual(11);
  expect(tabMotion.y).toBeLessThanOrEqual(5);
  expect(tabMotion.scale).toBe(1);
  expect(tabMotion.duration).toBe(405);
  expect(motion.filter(({ cls }) => cls.startsWith("grade-"))).toEqual([
    { cls: "grade-list", x: 0, y: 5, scale: 1, delay: 0, duration: 380 },
  ]);
  await expect(page.getByText("Нова навчальна тема")).toBeVisible();
  await capture(page, info, "performance-marks");
  if (await page.locator(".marks-home").isVisible())
    await page.locator(".marks-home").click();
  else await page.goBack();
  await expect(page.locator(".subject-list")).toBeVisible();
  await tabs.getByRole("button", { name: "Щоденник" }).press("Enter");
  await expect(page.locator(".lesson-list")).toBeVisible();
  expect(errors).toEqual([]);
});

test("split homework shares one outline in every completion state", async ({
  page,
}, info) => {
  splitHomework = true;
  try {
    await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
    const errors = await login(page, false);
    const diary = page.locator(".daybook-view .homework-split").first();
    const detail = page.locator("#lesson-content .homework-split");
    const toggle = (block, direction) =>
      block.locator(
        `[data-homework-direction="${direction}"] .homework-toggle`,
      );
    const body = (block) =>
      block.locator('[data-homework-direction="next"] .source-document');
    const outline = (block) =>
      block.evaluate((node) => {
        const wrapper = getComputedStyle(node);
        const [top, bottom] = [...node.querySelectorAll(".homework-part")].map(
          (part) => getComputedStyle(part),
        );
        return {
          outer: wrapper.borderWidth,
          padding: wrapper.padding,
          widths: [
            top.borderLeftWidth,
            top.borderTopWidth,
            top.borderBottomWidth,
            bottom.borderLeftWidth,
            bottom.borderTopWidth,
            bottom.borderBottomWidth,
          ],
          radii: [
            top.borderTopLeftRadius,
            top.borderBottomLeftRadius,
            bottom.borderTopLeftRadius,
            bottom.borderBottomLeftRadius,
          ],
          colors: [
            top.borderLeftColor,
            bottom.borderTopColor,
            bottom.borderLeftColor,
          ],
          shadows: [top.boxShadow, bottom.boxShadow],
        };
      });
    await expect(body(diary)).toHaveCSS("user-select", "text");
    await expect(toggle(diary, "current")).toHaveCSS("user-select", "none");
    const formatted = "Наступна вправа\nДругий рядок";
    await expect.poll(() => body(diary).textContent()).toBe(formatted);
    await diary.locator("..").press("Enter");
    await expect(detail).toBeVisible();
    await expect.poll(() => body(detail).textContent()).toBe(formatted);
    const neutral = (await outline(detail)).colors[0];
    const geometry = {
      outer: "0px",
      padding: "0px",
      widths: ["1px", "1px", "0px", "1px", "1px", "1px"],
      radii: ["9px", "0px", "0px", "9px"],
      shadows: ["none", "none"],
    };
    async function checkBoth(colors) {
      for (const block of [detail, diary])
        await expect
          .poll(() => outline(block))
          .toEqual({ ...geometry, colors });
    }
    async function setDone(direction, done) {
      const control = toggle(detail, direction);
      await control.click();
      await expect(control).toHaveAttribute("aria-pressed", String(done));
      await expect(toggle(diary, direction)).toHaveAttribute(
        "aria-pressed",
        String(done),
      );
    }
    await checkBoth([neutral, neutral, neutral]);
    await setDone("current", true);
    await expect
      .poll(async () => (await outline(detail)).colors[0])
      .not.toBe(neutral);
    // Screenshot with animations disabled settles the border-color transition.
    await capture(page, info, "homework-detail-current");
    const done = (await outline(detail)).colors[0];
    await checkBoth([done, done, neutral]);
    await setDone("next", true);
    await checkBoth([done, done, done]);
    await capture(page, info, "homework-detail-both");
    await setDone("current", false);
    await checkBoth([neutral, done, done]);
    await capture(page, info, "homework-detail-next");
    await page.locator("#close-lesson").click();
    await expect(page.locator("#lesson-sheet")).not.toBeVisible();
    await capture(page, info, "homework-diary-next");
    expect(errors).toEqual([]);
  } finally {
    splitHomework = false;
  }
});

test("ebook catalogue restores the existing interface from the paginated source", async ({
  page,
}, info) => {
  const errors = await login(page, false);
  await page.getByRole("button", { name: "Інше", exact: true }).click();
  await page.getByRole("button", { name: "Е-бібліотека", exact: true }).click();
  const cards = page.locator(".other-books .other-book");
  const search = page.getByRole("searchbox", { name: "Пошук у каталозі" });
  await expect(cards).toHaveCount(2);
  await expect
    .poll(() =>
      cards
        .first()
        .locator("img")
        .evaluate((img) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await search.fill("другої сторінки");
  await expect(cards).toHaveCount(1);
  await expect(
    cards.first().getByRole("link", { name: "Відкрити посилання" }),
  ).toHaveAttribute("href", "https://example.invalid/material");
  await search.clear();
  await page.getByText("Фільтри каталогу", { exact: true }).click();
  await page
    .locator(".other-book-filters summary")
    .getByText("Клас", { exact: true })
    .click();
  await page.getByRole("checkbox", { name: "9 клас", exact: true }).check();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Алгебра з прикладу");
  await page
    .locator(".other-book-filters summary")
    .getByText("Предмет", { exact: true })
    .click();
  await page.getByRole("checkbox", { name: "STEM(7-9)", exact: true }).check();
  await expect(cards).toHaveCount(1);
  await capture(page, info, "ebook-catalogue");
  const download = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.startsWith("/api/files/") &&
      response.headers()["content-type"]?.includes("application/pdf"),
  );
  await cards
    .first()
    .getByRole("button", { name: /^Відкрити або завантажити:/ })
    .click();
  expect((await download).ok()).toBe(true);
  expect(errors).toEqual([]);
});

test("surface palette follows custom backgrounds through glass, reload and chat", async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const errors = await login(page, false);
  const card = page.locator("#view .lesson-card").first();
  const choose = async (theme, value, glass) =>
    page.evaluate(
      ([mode, color, on]) => {
        const a = window.vTodayAppearance;
        a.setMode(mode);
        a.setBackground(color, mode);
        a.setLiquidGlass(on);
      },
      [theme, value, glass],
    );
  const expectRole = async (locator, role) => {
    await expect
      .poll(() =>
        locator.evaluate((node, token) => {
          const probe = document.createElement("span");
          probe.style.backgroundColor = "var(--" + token + ")";
          document.body.append(probe);
          const matches =
            getComputedStyle(probe).backgroundColor ===
            getComputedStyle(node).backgroundColor;
          probe.remove();
          return matches;
        }, role),
      )
      .toBe(true);
  };
  await expect(card).toBeVisible();
  await choose("light", "#ffe7cd", false);
  await expectRole(card, "surface");
  await capture(page, info, "warm-diary");
  await choose("dark", "neutral", false);
  await expect(card).toHaveCSS("background-color", "rgb(33, 38, 43)");
  await expect(card).toHaveCSS("border-top-color", "rgb(52, 60, 68)");
  // Let the post-login requests finish before testing persisted colors.
  // WebKit reports cancelled requests during reload as access control errors.
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(card).toHaveCSS("background-color", "rgb(33, 38, 43)");
  await choose("dark", "neutral", true);
  await expectRole(card, "liquid-paper");
  await capture(page, info, "neutral-glass");
  await choose("dark", "#281623", true);
  await expectRole(card, "liquid-paper");
  await capture(page, info, "plum-glass");
  const open = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await open("Інше");
  await open("Повідомлення");
  await page.locator(".other-conversation").first().click();
  const incoming = page.locator(".chat-bubble:not(.outgoing)").first();
  const outgoing = page.locator(".chat-bubble.outgoing").first();
  await expect(incoming).toBeVisible();
  await expectRole(incoming, "surface");
  await expectRole(outgoing, "mint-soft");
  await capture(page, info, "plum-chat");
  await choose("light", "#e3f4df", false);
  await expectRole(incoming, "surface");
  await expectRole(outgoing, "mint-soft");
  await capture(page, info, "sage-chat");
  expect(errors).toEqual([]);
});

test("messenger opens the native thread and updates server read receipts in place", async ({
  page,
}, info) => {
  const scenario = { opens: 0, incomingUnread: true, outgoingRead: false };
  receiptScenario = scenario;
  try {
    await page.clock.install();
    const errors = await login(page, false);
    await page.getByRole("button", { name: "Інше", exact: true }).click();
    await page
      .getByRole("button", { name: "Повідомлення", exact: true })
      .click();
    const conversation = page.locator(".other-conversation").first();
    await expect(conversation).toBeVisible();
    expect(scenario.incomingUnread).toBe(true);
    await conversation.click();
    const outgoing = page.locator('.chat-bubble[data-message-key="22"]');
    const incoming = page.locator('.chat-bubble[data-message-key="21"]');
    await expect(
      outgoing.getByRole("img", { name: "Надіслано" }),
    ).toBeVisible();
    await expect(incoming.locator(".chat-receipt")).toHaveCount(0);
    await expect.poll(() => scenario.incomingUnread).toBe(false);
    const input = page.getByRole("textbox", {
      name: "Повідомлення",
      exact: true,
    });
    await input.fill("Збережена чернетка");
    await outgoing.evaluate((node) => {
      window.receiptBubble = node;
    });
    scenario.outgoingRead = true;
    await page.clock.fastForward(21_000);
    await expect(
      outgoing.getByRole("img", { name: "Прочитано" }),
    ).toBeVisible();
    expect(
      await outgoing.evaluate((node) => node === window.receiptBubble),
    ).toBe(true);
    await expect(input).toHaveValue("Збережена чернетка");
    await capture(page, info, "messenger-read-receipt");
    await page.locator("#back").click();
    if (await page.locator("html.wide-workspace").count())
      await expect(page.locator("[data-pane-id=messages]")).toBeVisible();
    else await expect(conversation).toBeVisible();
    const opens = scenario.opens;
    await page.clock.fastForward(45_000);
    expect(scenario.opens).toBe(opens);
    expect(errors).toEqual([]);
  } finally {
    receiptScenario = undefined;
  }
});

test("recipient picker uses the existing navigation motion and slides its active category", async ({
  page,
}, info) => {
  const errors = await login(page, false);
  await page.getByRole("button", { name: "Інше", exact: true }).click();
  await page.getByRole("button", { name: "Повідомлення", exact: true }).click();
  const create = page.getByRole("button", { name: "Нове повідомлення" });
  await create.evaluate((control) => {
    const animate = Element.prototype.animate;
    const messenger = control.closest(".messenger");
    window.recipientMoves = [];
    Element.prototype.animate = function (frames, options) {
      if (
        ((this === messenger ||
          this.matches(".chat-placeholder,.chat-picker")) &&
          options.duration === 420) ||
        (this.matches(".other-conversations") && options.duration === 425)
      )
        window.recipientMoves.push(frames[0].transform);
      return animate.call(this, frames, options);
    };
  });
  await create.hover();
  await page.mouse.down();
  await expect
    .poll(() =>
      create.evaluate(
        (node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).a,
      ),
    )
    .toBeCloseTo(0.92, 2);
  await page.mouse.up();

  const search = page.getByRole("searchbox", { name: "Пошук одержувача" });
  await expect(search).toBeVisible();
  const tabs = page.locator(".chat-contact-tabs");
  const teachers = tabs.getByRole("button", { name: "Вчителі" });
  const classmates = tabs.getByRole("button", { name: "Однокласники" });
  const pillAligned = (index) =>
    tabs.evaluate((nav, i) => {
      const style = getComputedStyle(nav, "::before");
      const x = new DOMMatrixReadOnly(style.transform).m41;
      return (
        Math.abs(parseFloat(style.left) + x - nav.children[i].offsetLeft) < 1 &&
        Math.abs(parseFloat(style.width) - nav.children[i].offsetWidth) < 1
      );
    }, index);
  await expect.poll(() => pillAligned(0)).toBe(true);
  await teachers.click();
  await expect(teachers).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.locator(".chat-picker").getByRole("button", { name: "Марта Приклад" }),
  ).toBeVisible();
  await expect.poll(() => pillAligned(1)).toBe(true);
  await capture(page, info, "recipient-picker-teachers");
  await classmates.click();
  await expect.poll(() => pillAligned(2)).toBe(true);
  await expect(
    page
      .locator(".chat-picker")
      .getByRole("button", { name: "Богдан Приклад" }),
  ).toBeVisible();
  await page.locator("#back").click();
  await expect(create).toBeVisible();
  const moves = await page.evaluate(() => window.recipientMoves);
  expect(moves).toHaveLength(4);
  expect(moves[0]).toBe("translate3d(15px,0px,0)");
  expect(moves[1]).toBe("translate3d(18px,0px,0)");
  expect(moves.at(-1)).toBe("translate3d(-15px,0px,0)");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await create.click();
  await classmates.click();
  await expect.poll(() => pillAligned(2)).toBe(true);
  expect(await page.evaluate(() => window.recipientMoves)).toEqual(moves);
  expect(errors).toEqual([]);
});

test("chat photos share a chronological gallery across history pages", async ({
  page,
}, info) => {
  const oldPhoto = "chat-gallery-old.jpg",
    firstPhoto = "chat-gallery-first.jpg",
    middlePhoto = "chat-gallery-middle.jpg",
    secondInMessage = "chat-gallery-also.jpg",
    repeatedPhoto = "chat-gallery-shared.jpg";
  galleryPhotos = {
    20: [oldPhoto],
    21: [firstPhoto],
    22: [middlePhoto, secondInMessage],
    23: [repeatedPhoto],
    24: [repeatedPhoto],
  };
  sentMessages = ["Перше повідомлення з фото", "Повторне фото"];
  sourceFiles.clear();
  let releaseHistory;
  historyGate = new Promise((resolve) => {
    releaseHistory = resolve;
  });
  try {
    const errors = await login(page, false);
    await page.getByRole("button", { name: "Інше", exact: true }).click();
    await page
      .getByRole("button", { name: "Повідомлення", exact: true })
      .click();
    await page.locator(".other-conversation").first().click();
    const repeated = page
      .locator("[data-message-key='24']")
      .getByRole("button", { name: "Відкрити фото: " + repeatedPhoto });
    await repeated.click();
    const gallery = page.getByRole("dialog", { name: "Перегляд фотографій" }),
      counter = gallery.locator(".gallery-counter"),
      pages = gallery.locator(".gallery-page"),
      scroller = gallery.locator(".gallery-scroller");
    await expect(counter).toHaveText("5 / 5");
    await expect
      .poll(() =>
        pages
          .last()
          .locator("img")
          .evaluate((node) => node.naturalWidth),
      )
      .toBe(1536);
    expect(sourceFiles.get("/sample/" + repeatedPhoto)).toBe(1);
    expect(sourceFiles.has("/sample/" + oldPhoto)).toBe(false);
    expect(
      await pages
        .first()
        .locator("img")
        .evaluate((node) => node.naturalWidth),
    ).toBeLessThan(1536);
    const names = [
      firstPhoto,
      middlePhoto,
      secondInMessage,
      repeatedPhoto,
      repeatedPhoto,
    ];
    expect(
      await pages
        .locator("img")
        .evaluateAll((nodes) => nodes.map((node) => node.alt)),
    ).toEqual(names);
    const moveLeft = async (label) => {
      await page.keyboard.press("ArrowLeft");
      await expect(counter).toHaveText(label);
    };
    for (const position of [4, 3, 2, 1]) await moveLeft(`${position} / 5`);
    await expect(
      gallery.getByRole("button", { name: "Попередні фото" }),
    ).toBeDisabled();
    await capture(page, info, "messenger-gallery-older-loading");
    releaseHistory();
    await expect(counter).toHaveText("2 / 6");
    await expect(pages.first().locator("img")).toHaveAttribute("alt", oldPhoto);
    await expect
      .poll(() =>
        scroller.evaluate((node) =>
          Math.round(node.scrollLeft / node.clientWidth),
        ),
      )
      .toBe(1);
    if (info.project.name === "chromium-phone") {
      const touch = await page.context().newCDPSession(page);
      const bounds = await scroller.boundingBox(),
        startX = Math.round(bounds.width * 0.22),
        y = Math.round(bounds.y + bounds.height * 0.5);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: startX, y }],
      });
      for (let step = 1; step <= 8; step++)
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: startX + step * 25, y }],
        });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await touch.detach();
      await expect(counter).toHaveText("1 / 6");
    } else await moveLeft("1 / 6");
    await expect
      .poll(() =>
        pages
          .first()
          .locator("img")
          .evaluate((node) => node.naturalWidth),
      )
      .toBe(1536);
    await capture(page, info, "messenger-conversation-gallery");
    await gallery.getByRole("button", { name: "Закрити фото" }).click();
    await repeated.click();
    await expect(counter).toHaveText("6 / 6");
    expect(sourceFiles.get("/sample/" + repeatedPhoto)).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    releaseHistory?.();
    historyGate = galleryPhotos = undefined;
    sentMessages = [];
  }
});

test("modern messenger reconciles server writes without remounting the conversation", async ({
  page,
}, info) => {
  sourceFiles.clear();
  sentMessages = [];
  messageWrites = 0;
  reacted = false;
  editedMessage = undefined;
  let release, releaseHistory;
  batchDeletes = [];
  historyGate = new Promise((resolve) => {
    releaseHistory = resolve;
  });
  sendGate = new Promise((resolve) => {
    release = resolve;
  });
  try {
    const errors = await login(page, false);
    const back = page.locator("#back");
    await page.getByRole("button", { name: "Профіль", exact: true }).click();
    await page
      .getByRole("button", { name: "Налаштування SchoolToday+", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Підтвердження дій", exact: true })
      .click();
    const confirmations = page.getByRole("switch", {
      name: "Підтверджувати важливі дії",
    });
    await expect(
      page.locator(
        '.settings-view[data-settings="settings-confirmations"] input',
      ),
    ).toHaveCount(1);
    await expect(confirmations).not.toBeChecked();
    await confirmations.check();
    await page.getByRole("button", { name: "Інше", exact: true }).click();
    await page
      .getByRole("button", { name: "Повідомлення", exact: true })
      .click();
    const roster = page.locator(".other-conversation");
    await expect(roster).toHaveCount(2);
    await expect(roster.first()).toContainText("Надішли мені");
    await expect(roster.first().locator("img")).toBeVisible();
    await expect(roster.last().locator(".chat-avatar img")).toBeVisible();
    await capture(page, info, "messenger-roster");
    const search = page.getByRole("searchbox", { name: "Пошук розмови" });
    await search.fill("матеріали");
    await expect(roster).toHaveCount(1);
    await page.getByRole("button", { name: "Нове повідомлення" }).click();
    await expect(
      page.getByRole("searchbox", { name: "Пошук одержувача" }),
    ).toBeVisible();
    await page.goBack();
    await expect(search).toHaveValue("матеріали");
    await expect(roster).toHaveCount(1);
    await search.clear();
    await page.getByRole("button", { name: "Нове повідомлення" }).click();
    await page.getByRole("button", { name: "Вчителі", exact: true }).click();
    await expect(
      page
        .locator(".chat-picker")
        .getByRole("button", { name: "Марта Приклад" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Однокласники", exact: true })
      .click();
    await expect(
      page
        .locator(".chat-picker")
        .getByRole("button", { name: "Богдан Приклад" }),
    ).toBeVisible();
    await expect(page.locator(".chat-person .chat-avatar img")).toBeVisible();
    await page.getByRole("button", { name: "Загальні", exact: true }).click();
    await page
      .getByRole("searchbox", { name: "Пошук одержувача" })
      .fill("Назар");
    await expect(page.locator(".chat-person")).toHaveCount(1);
    await capture(page, info, "messenger-contacts");
    const pickerDepth = await page.evaluate(() => history.state.depth);
    await page.getByRole("button", { name: "Назар Приклад" }).click();
    await expect(page.getByText("Повідомлень поки немає")).toBeVisible();
    await expect(page.locator("#view-title")).toContainText("Назар Приклад");
    const splitInbox = await page.locator(".chat-rail").isVisible();
    expect(await page.evaluate(() => history.state.depth)).toBe(
      pickerDepth - Number(splitInbox),
    );
    await page.evaluate(() => {
      window.addEventListener(
        "popstate",
        () => {
          window.inboxReadyOnPop =
            !!document.querySelector(".other-conversation") &&
            !!document.querySelector(
              ".messenger.chat-inbox:not(:has(.chat-picker))",
            );
        },
        { once: true },
      );
    });
    await page.goBack();
    if (splitInbox) {
      await expect(page.locator(".workspace-sidebar")).toBeVisible();
      await expect(page.locator(".chat-placeholder")).toHaveCount(0);
      await page.locator("[data-pane-id=messages]").click();
    } else expect(await page.evaluate(() => window.inboxReadyOnPop)).toBe(true);
    await roster.first().click();
    const input = page.getByRole("textbox", {
      name: "Повідомлення",
      exact: true,
    });
    const send = page.getByRole("button", {
      name: "Надіслати повідомлення",
      exact: true,
    });
    const latest = page.locator(".chat-bubble[data-message-key='21']");
    await expect(latest).toBeVisible();
    await expect(page.locator("#view-title")).toContainText("Марта Приклад");
    expect(
      await latest.evaluate((node) => getComputedStyle(node).userSelect),
    ).toBe("none");
    expect(
      await input.evaluate((node) => getComputedStyle(node).userSelect),
    ).toBe("text");
    expect(
      await page
        .locator("#view-title")
        .evaluate((node) => getComputedStyle(node).webkitUserSelect),
    ).toBe("none");
    const scroller = page.locator(".chat-history");
    const hasNoHorizontalOverflow = () =>
      scroller.evaluate(
        (node) =>
          node.scrollWidth === node.clientWidth && node.scrollLeft === 0,
      );
    expect(await hasNoHorizontalOverflow()).toBe(true);
    await expect(page.locator("[data-message-key='22']")).toHaveClass(
      /chat-inline-status/,
    );
    await capture(page, info, "messenger-thread");
    if (info.project.use.hasTouch) {
      const size = page.viewportSize();
      await page.setViewportSize({ width: size.width, height: 470 });
      await input.fill("Чернетка");
      await input.focus();
      await expect
        .poll(() =>
          send.evaluate(
            (node) => node.getBoundingClientRect().bottom <= innerHeight,
          ),
        )
        .toBe(true);
      await capture(page, info, "messenger-compact-viewport");
      await input.clear();
      await input.blur();
      await page.setViewportSize(size);
    }
    await scroller.evaluate((node) => {
      node.scrollTop = 0;
      node.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
    });
    const progress = page.locator(".chat-history-progress");
    await expect(progress).toBeVisible();
    const capsule = await progress.boundingBox();
    const firstRow = await latest.boundingBox();
    expect(capsule.y + capsule.height).toBeLessThanOrEqual(firstRow.y);
    await capture(page, info, "messenger-history-progress");
    releaseHistory();
    await expect(progress).toBeHidden();
    await expect(page.getByText("Раніше в цій розмові.")).toBeVisible();
    const start = await latest.boundingBox();
    const x = Math.round(start.x + start.width - 24);
    const y = Math.round(start.y + 25);
    if (info.project.name === "chromium-phone") {
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      for (let dx = 12; dx <= 72; dx += 12)
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: x - dx, y }],
        });
      expect(await hasNoHorizontalOverflow()).toBe(true);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await touch.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 68, y, { steps: 6 });
      expect(await hasNoHorizontalOverflow()).toBe(true);
      await page.mouse.up();
    }
    await expect(page.locator(".chat-reply-bar")).toContainText(
      "Марта Приклад",
    );
    const bell = page.getByRole("button", {
      name: "Сповістити одержувача",
      exact: true,
    });
    await bell.click();
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Одержувач отримає сповіщення" }),
    ).toBeVisible();
    await bell.click();
    await expect(bell).toHaveAttribute("aria-pressed", "false");
    await input.fill("Нова відповідь із прикладу");
    await input.evaluate((node) => {
      window.originalComposer = node;
      const seen = [];
      const native = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (frames[0]?.translate && this.matches(".chat-row,.chat-day"))
          seen.push(document.querySelector(".chat-reply-bar").hidden);
        return native.call(this, frames, options);
      };
      window.chatReflow = seen;
    });
    await send.click();
    await expect(page.locator(".chat-pending")).toContainText("Надсилаємо");
    await expect(input).toHaveValue("");
    const reflow = await page.evaluate(() => window.chatReflow);
    expect(reflow.length).toBeGreaterThan(0);
    expect(reflow.every(Boolean)).toBe(true);
    await page.locator(".chat-pending").evaluate((node) => {
      window.pendingBubble = node;
    });
    await expect(page.locator("#confirmation")).not.toBeVisible();
    await expect(page.locator(".chat-send")).toBeDisabled();
    await expect.poll(() => messageWrites).toBe(1);
    await capture(page, info, "messenger-pending");
    release();
    await expect(page.locator(".chat-pending")).toHaveCount(0);
    await expect(page.locator(".chat-bubble.outgoing").last()).toContainText(
      "Нова відповідь із прикладу",
    );
    await expect(input).toHaveValue("");
    expect(replyContract).toEqual(["123", "456", "21"]);
    expect(
      await input.evaluate((node) => window.originalComposer === node),
    ).toBe(true);
    await expect(page.getByText("Раніше в цій розмові.")).toBeVisible();
    const confirmed = page.locator(".chat-bubble[data-message-key='23']");
    expect(
      await confirmed.evaluate((node) => node === window.pendingBubble),
    ).toBe(true);
    await confirmed.locator(".chat-quote").click();
    await expect(latest).toHaveClass(/chat-highlight/);
    const existing = page.locator(".chat-bubble[data-message-key='22']");
    await existing.press("Shift+F10");
    await page.getByRole("button", { name: "Вибрати", exact: true }).click();
    await existing.evaluate((bubble) => {
      document.documentElement.dataset.touchFocus = "true";
      bubble.focus();
    });
    await expect(existing).toHaveClass(/chat-selected/);
    await expect(existing).not.toHaveCSS("box-shadow", "none");
    const oldest = page.locator(".chat-row[data-key='20']");
    const oldCheck = oldest.getByRole("checkbox");
    await oldCheck.click();
    await expect(oldCheck).toBeChecked();
    const checkBox = await oldCheck.boundingBox();
    const oldBubble = await oldest.locator(".chat-bubble").boundingBox();
    expect(checkBox.x + checkBox.width).toBeLessThan(oldBubble.x);
    expect(await hasNoHorizontalOverflow()).toBe(true);
    await expect(page.locator(".chat-selected")).toHaveCount(2);
    await expect(page.locator(".chat-selection")).toContainText("Вибрано: 2");
    await capture(page, info, "messenger-selection");
    await page.getByRole("button", { name: "Скасувати вибір" }).click();
    const hold = await existing.boundingBox();
    await page.mouse.move(hold.x + hold.width / 2, hold.y + 12);
    await page.mouse.down();
    await expect(existing).toHaveClass(/chat-holding/);
    await expect(
      page.getByRole("dialog", { name: "Дії з повідомленням" }),
    ).toBeVisible();
    await page.mouse.up();
    const menu = page.getByRole("dialog", { name: "Дії з повідомленням" });
    const menuBounds = await menu.boundingBox();
    expect(menuBounds.width).toBeLessThanOrEqual(210);
    expect(
      Math.min(
        Math.abs(menuBounds.y - hold.y - hold.height),
        Math.abs(menuBounds.y + menuBounds.height - hold.y),
      ),
    ).toBeLessThan(18);
    await capture(page, info, "messenger-context");
    await page.getByRole("button", { name: "Редагувати", exact: true }).click();
    const editor = page.getByRole("textbox", { name: "Текст повідомлення" });
    await editor.fill("Уточнено у чаті.");
    await page.getByRole("button", { name: "Зберегти", exact: true }).click();
    await expect(page.locator("#confirmation")).not.toBeVisible();
    await expect(existing).toContainText("Уточнено у чаті.");
    await existing.press("Shift+F10");
    await page.getByRole("button", { name: "Вибрати", exact: true }).click();
    await latest.click();
    await confirmed.click();
    const deleteSelected = page.getByRole("button", {
      name: "Видалити вибрані власні повідомлення",
    });
    await deleteSelected.click();
    await page.locator("#cancel-action").click();
    expect(batchDeletes).toEqual([]);
    await deleteSelected.click();
    await expect(page.locator("#confirmation-notice")).toContainText("2");
    await page.evaluate(() => {
      const originalFetch = window.fetch;
      const gate = new Promise((resolve) => {
        window.releaseDelete = resolve;
      });
      window.fetch = async (...args) => {
        if (String(args[0]) === "/api/actions/preview") {
          window.fetch = originalFetch;
          await gate;
        }
        return originalFetch(...args);
      };
      const native = Element.prototype.animate;
      window.deleteVisual = { faded: 0, reflowed: 0 };
      Element.prototype.animate = function (frames, options) {
        if (this.matches(".chat-deletion-layer > .chat-row"))
          window.deleteVisual.faded++;
        if (this.matches(".chat-row") && options.duration === 360)
          window.deleteVisual.reflowed++;
        return native.call(this, frames, options);
      };
    });
    try {
      await page.locator("#confirm-action").click();
      await expect(existing).toHaveCount(0);
      await expect(confirmed).toHaveCount(0);
      await expect(page.locator(".chat-status")).toBeEmpty();
      await expect(page.locator(".chat-selection")).toBeHidden();
      await expect(input).toBeEditable();
      expect(batchDeletes).toEqual([]);
      const motion = await page.evaluate(() => window.deleteVisual);
      expect(motion.faded).toBe(2);
      expect(motion.reflowed).toBeGreaterThan(0);
      expect(
        await page
          .locator(".messenger.chat-active")
          .evaluate((thread) => thread.refreshThread({ background: true })),
      ).toBe(true);
      await expect(existing).toHaveCount(0);
      await expect(confirmed).toHaveCount(0);
      await expect(latest).toBeVisible();
      await input.fill("Відхилене повідомлення");
      await send.click();
      await expect(page.locator(".chat-pending")).toContainText(
        "Відхилене повідомлення",
      );
      expect(messageWrites).toBe(1);
    } finally {
      await page.evaluate(() => window.releaseDelete());
    }
    await expect(page.locator(".chat-status")).toContainText(
      "Повідомлень повернуто до чату: 1",
    );
    expect(batchDeletes).toEqual(["22", "23"]);
    await expect(page.locator("#confirmation")).not.toBeVisible();
    await expect(latest).not.toHaveClass(/chat-selected/);
    await expect(confirmed).toBeVisible();
    await expect(confirmed).not.toHaveClass(/chat-selected/);

    const failed = page
      .locator(".chat-bubble")
      .filter({ hasText: "Відхилене повідомлення" });
    await expect(failed).toContainText("Не надіслано");
    await expect(input).toHaveValue("");
    await failed
      .getByRole("button", { name: "Повторити", exact: true })
      .click();
    await expect(failed).toContainText("Не надіслано");
    expect(messageWrites).toBe(3);
    await failed
      .getByRole("button", { name: "Прибрати локальне повідомлення" })
      .click();
    await input.fill("Невизначене повідомлення");
    await send.click();
    const uncertain = page
      .locator(".chat-bubble")
      .filter({ hasText: "Невизначене повідомлення" });
    await expect(uncertain).toContainText("Статус невідомий");
    await expect(
      uncertain.getByRole("button", { name: "Повторити", exact: true }),
    ).toHaveCount(0);
    await uncertain
      .getByRole("button", { name: "Перевірити", exact: true })
      .click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Надсилання не підтверджено" }),
    ).toBeVisible();
    expect(messageWrites).toBe(4);
    await uncertain
      .getByRole("button", { name: "Прибрати локальне повідомлення" })
      .click();
    await input.fill("Матеріал із вкладенням");
    const selecting = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Додати вкладення" }).click();
    await (
      await selecting
    ).setFiles({
      name: "ідеї.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Synthetic attachment"),
    });
    await expect(
      page.getByRole("button", { name: "Прибрати вкладення: ідеї.txt" }),
    ).toBeVisible();
    await send.click();
    await expect(
      page
        .locator(".chat-bubble[data-message-key]")
        .getByText("Матеріал із вкладенням", { exact: true }),
    ).toBeVisible();
    expect(messageWrites).toBe(5);
    await latest.locator(".chat-reaction-picker > summary").click();
    await latest.getByRole("button", { name: "Додати реакцію 👍" }).click();
    await expect(
      latest.getByRole("button", { name: "Прибрати реакцію 👍" }),
    ).toHaveAttribute("aria-pressed", "true");
    await latest.getByRole("button", { name: "Прибрати реакцію 👍" }).click();
    await expect(
      latest.locator(".chat-reaction-picker > summary"),
    ).toBeVisible();
    expect(
      await input.evaluate((node) => window.originalComposer === node),
    ).toBe(true);
    await input.fill("Фото із чату");
    const photoPicker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Додати вкладення" }).click();
    await (
      await photoPicker
    ).setFiles({ name: "чат.jpg", mimeType: "image/jpeg", buffer: image });
    const draftPhoto = page.locator(".chat-files .chat-draft-photo");
    await expect(draftPhoto).toBeVisible();
    await expect
      .poll(() => draftPhoto.evaluate((image) => image.naturalWidth))
      .toBeGreaterThan(0);
    await send.click();
    const photo = page.locator(
      ".chat-bubble[data-message-key] .homework-photo img",
    );
    await expect(photo).toBeVisible();
    await expect
      .poll(() => photo.evaluate((image) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expect
      .poll(() => photo.evaluate((img) => img.naturalWidth))
      .toBe(960);
    expect(sourceFiles.get("/sample/chat-picture.jpg")).toBe(1);
    await expect(photo).toHaveCSS("outline-width", "1px");
    await expect(photo).toHaveCSS("outline-offset", "-1px");
    await expect(photo).toHaveAttribute("draggable", "false");
    // The upload can resolve during the bubble's entrance transform.
    // Check the final rendered dimensions after the animation settles.
    await expect(async () => {
      const renderedPhoto = await photo.evaluate((img) => {
        const b = img.getBoundingClientRect();
        const button = getComputedStyle(img.closest("button"));
        return {
          width: b.width,
          height: b.height,
          expected: img.naturalWidth / img.naturalHeight,
          border: button.borderWidth,
          padding: button.padding,
        };
      });
      expect(renderedPhoto.width).toBeGreaterThan(180);
      expect(renderedPhoto.width / renderedPhoto.height).toBeCloseTo(
        renderedPhoto.expected,
        1,
      );
      expect(renderedPhoto.border).toBe("0px");
      expect(renderedPhoto.padding).toBe("0px");
    }).toPass({ timeout: 5000 });
    const photoBubble = photo.locator(
      "xpath=ancestor::article[contains(@class,'chat-bubble')]",
    );
    await expect(photoBubble).toHaveCSS("border-width", "0px");
    await expect(photoBubble).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(photoBubble).toContainText("Фото із чату");
    const photoMeta = photoBubble.locator(
      ".chat-photo-frame > .chat-message-meta",
    );
    await expect(photoMeta.locator("time")).toBeVisible();
    await expect(
      photoMeta.getByRole("img", { name: "Надіслано" }),
    ).toBeVisible();
    const fitsPhoto = await photo.evaluate((img) => {
      const media = img.getBoundingClientRect();
      const meta = img
        .closest(".chat-photo-frame")
        .querySelector("footer")
        .getBoundingClientRect();
      return (
        meta.right <= media.right + 1 &&
        meta.bottom <= media.bottom + 1 &&
        meta.left >= media.left - 1 &&
        meta.top >= media.top - 1
      );
    });
    expect(fitsPhoto).toBe(true);
    await page.evaluate(() => {
      const appearance = window.vTodayAppearance;
      window.galleryChromeSyncs = 0;
      window.vTodayAppearance = {
        ...appearance,
        syncChrome() {
          window.galleryChromeSyncs++;
          return appearance.syncChrome();
        },
      };
    });
    const themeColor = page.locator('meta[name="theme-color"]');
    const themeBefore = await themeColor.getAttribute("content");
    await photo.click();
    const gallery = page.getByRole("dialog", { name: "Перегляд фотографій" });
    await expect(gallery).toBeVisible();
    await expect
      .poll(() =>
        gallery
          .locator(".gallery-page img")
          .evaluate((img) => img.naturalWidth),
      )
      .toBe(1536);
    expect(sourceFiles.get("/sample/chat-picture.jpg")).toBe(1);
    await gallery.getByRole("button", { name: "Закрити фото" }).click();
    await expect(gallery).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => window.galleryChromeSyncs))
      .toBeGreaterThan(0);
    await expect(themeColor).toHaveAttribute("content", themeBefore);
    await capture(page, info, "messenger-photo-caption");
    const secondPicker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Додати вкладення" }).click();
    await (
      await secondPicker
    ).setFiles({ name: "чат.jpg", mimeType: "image/jpeg", buffer: image });
    await expect(draftPhoto).toBeVisible();
    await send.click();
    const photoOnly = page
      .locator(".chat-bubble[data-message-key].chat-photo-message")
      .last();
    await expect(
      page.locator(".chat-bubble[data-message-key].chat-photo-message"),
    ).toHaveCount(2);
    await expect(
      photoOnly.locator(".chat-photo-frame > footer time"),
    ).toBeVisible();
    await expect(
      photoOnly.locator(".chat-photo-frame > footer .chat-receipt"),
    ).toBeVisible();
    await expect(photoOnly).not.toContainText("photo-fixture");
    await expect(photoOnly).toHaveCSS("padding", "0px");
    await expect(page.locator(".chat-pending")).toHaveCount(0);
    await capture(page, info, "messenger-photo-only");
    const heldPhoto = photoOnly.locator(".homework-photo img");
    await heldPhoto.scrollIntoViewIfNeeded();
    const holdBounds = await heldPhoto.boundingBox();
    const holdPoint = {
      x: holdBounds.x + holdBounds.width / 2,
      y: holdBounds.y + holdBounds.height / 2,
    };
    if (info.project.name === "chromium-phone") {
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [holdPoint],
      });
      await expect(menu).toBeVisible();
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await touch.detach();
    } else {
      await page.mouse.move(holdPoint.x, holdPoint.y);
      await page.mouse.down();
      await expect(menu).toBeVisible();
      await page.mouse.up();
    }
    await expect(gallery).toBeHidden();
    await expect(
      menu.getByRole("button", { name: "Видалити", exact: true }),
    ).toBeVisible();
    await capture(page, info, "messenger-photo-context");
    await menu.getByRole("button", { name: "Вибрати", exact: true }).click();
    await expect(photoOnly).toHaveClass(/chat-selected/);
    await deleteSelected.click();
    await page.locator("#confirm-action").click();
    await expect(input).toBeVisible();
    await expect.poll(() => batchDeletes).toEqual(["22", "23", "26"]);
    await expect(page.locator(".chat-status")).toBeEmpty();
    await expect(photo).toHaveCount(1);
    await expect(page.locator("[data-message-key='26']")).toHaveCount(0);
    await back.click();
    if (await page.locator("html.wide-workspace").count()) {
      await expect(page.locator(".messenger")).toHaveCount(0);
      await page.locator("[data-pane-id=messages]").click();
    }
    await expect(roster.first()).toContainText("Фото");
    await roster.first().click();
    await expect
      .poll(() => photo.evaluate((img) => img.naturalWidth))
      .toBe(960);
    expect(sourceFiles.get("/sample/chat-picture.jpg")).toBe(1);
    await page.getByRole("button", { name: "Профіль", exact: true }).click();
    await page
      .getByRole("button", { name: "Налаштування SchoolToday+", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Підтвердження дій", exact: true })
      .click();
    await expect(confirmations).toBeChecked();
    await confirmations.uncheck();
    expect(errors).toEqual(["502: /api/actions/confirm"]);
  } finally {
    release();
    sendGate = undefined;
    releaseHistory();
    historyGate = undefined;
    batchDeletes = undefined;
  }
});

test("voice recording produces the native WAV upload and plays it in chat", async ({
  page,
  browserName,
}, info) => {
  test.skip(browserName !== "chromium", "Chromium synthetic audio source");
  sentMessages = [];
  voiceBytes = undefined;
  editedMessage = undefined;
  await page.addInitScript(() => {
    const getUserMedia = async () => {
      const source = new AudioContext();
      const oscillator = source.createOscillator();
      const output = source.createMediaStreamDestination();
      oscillator.connect(output);
      oscillator.start();
      await source.resume();
      return output.stream;
    };
    if (navigator.mediaDevices)
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: getUserMedia,
      });
  });
  const errors = await login(page, false);
  await page.getByRole("button", { name: "Інше", exact: true }).click();
  await page.getByRole("button", { name: "Повідомлення", exact: true }).click();
  await page.locator(".other-conversation").first().click();
  await page
    .getByRole("button", { name: "Записати голосове повідомлення" })
    .click();
  await expect(page.locator(".chat-record-dot")).toBeVisible();
  await page.getByRole("button", { name: "Скасувати запис" }).click();
  await expect(page.locator(".chat-record-dot")).not.toBeVisible();
  expect(voiceBytes).toBeUndefined();
  await page
    .getByRole("button", { name: "Записати голосове повідомлення" })
    .click();
  await expect(page.locator(".chat-voice-bar strong")).toHaveText("0:01");
  await expect
    .poll(() =>
      page
        .locator(".chat-voice-bar .chat-wave i")
        .evaluateAll((bars) =>
          bars.some(
            (bar) => Number(bar.style.getPropertyValue("--level")) > 0.18,
          ),
        ),
    )
    .toBe(true);
  await capture(page, info, "chat-recording");
  await page.getByRole("button", { name: "Завершити запис" }).click();
  const preview = page.locator(".chat-files .chat-voice-player");
  await expect(preview).toBeVisible();
  await page
    .getByRole("button", { name: "Надіслати повідомлення", exact: true })
    .click();
  await expect
    .poll(() => voiceBytes?.subarray(0, 12).toString("latin1"))
    .toMatch(/^RIFF....WAVE$/s);
  const player = page.locator(
    ".chat-bubble[data-message-key] .chat-voice-player",
  );
  await expect(player).toBeVisible();
  await expect
    .poll(() =>
      player
        .locator(".chat-wave i")
        .evaluateAll((bars) =>
          bars.some(
            (bar) => Number(bar.style.getPropertyValue("--level")) > 0.18,
          ),
        ),
    )
    .toBe(true);
  await player.getByRole("button", { name: "Відтворити голосове" }).click();
  await expect(player.getByRole("button", { name: "Пауза" })).toBeVisible();
  await expect
    .poll(() =>
      player
        .locator(".chat-wave i")
        .evaluateAll((bars) =>
          bars.some(
            (bar) => Number(bar.style.getPropertyValue("--level")) > 0.18,
          ),
        ),
    )
    .toBe(true);
  await capture(page, info, "chat-voice-player");
  expect(errors).toEqual([]);
});

test("settings choices, scoped cache, device details and local homework light", async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    const attach = Element.prototype.attachShadow;
    window.settingsMirrors = new WeakMap();
    Element.prototype.attachShadow = function (options) {
      const shadow = attach.call(this, options);
      if (this.classList.contains("liquid-pane-renderer"))
        window.settingsMirrors.set(this, shadow);
      return shadow;
    };
    window.calendarWrites = [];
    const original = window.fetch;
    const settings = {
      available: true,
      showWeekends: false,
      markHomework: true,
      showNextHomework: true,
      sessions: [
        { device: "Телефон", browser: "Safari", os: "iOS", current: true },
        {
          device: "Комп’ютер",
          browser: "Firefox",
          os: "Linux",
          engine: "Gecko",
          id: "desktop",
          current: false,
          lastActive: 20,
        },
        {
          device: "iPad",
          browser: "Safari",
          os: "iPadOS",
          engine: "WebKit",
          launchMode: "pwa",
          browserVersion: "26.2",
          current: false,
          lastActive: 10,
          id: "demo",
        },
      ],
    };
    window.fetch = async (path, options) => {
      if (path === "/api/settings") {
        if (options.body) {
          const data = JSON.parse(options.body);
          if (data.action !== "preferences")
            throw Error("unexpected session change");
          window.calendarWrites.push(data);
          if (window.calendarWrites.length === 1)
            await new Promise((resolve) => (window.releaseCalendar = resolve));
          Object.assign(settings, data);
        }
        window.calendarReady = true;
        return Response.json(settings);
      }
      return original(path, options);
    };
  });
  const auth = page.waitForResponse((r) => r.url().endsWith("/api/auth/login"));
  const errors = await login(page, false);
  const { cacheScope } = await (await auth).json();
  await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(true));
  await page.waitForFunction(
    () =>
      window.calendarReady &&
      !document.querySelector("#workspace.login-arrival"),
  );
  const check = page.locator("#view .daybook-view .homework-toggle").first();
  await expect(check).toBeVisible();
  const assertLocal = async (button) => {
    // The first diary render can be replaced by the fresh week during login.
    // Resolve the visible, stable control at the time the pointer moves.
    await button.hover();
    await page.mouse.down();
    await expect(button).toHaveAttribute("data-liquid-light", "");
    await expect(
      page.locator(
        "#lesson-sheet[data-liquid-light],.lesson-card[data-liquid-light]",
      ),
    ).toHaveCount(0);
    await page.mouse.up();
  };
  await assertLocal(check);
  await page.locator(".lesson-tap").first().press("Enter");
  await expect(page.locator("#lesson-sheet")).toBeVisible();
  await expect(page.locator("#lesson-sheet")).not.toHaveAttribute(
    "data-motion",
    /.+/,
  );
  await assertLocal(page.locator("#lesson-sheet .homework-toggle").first());
  await page.locator("#close-lesson").click();
  const open = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const back = async () => {
    if (!(await page.locator("html.wide-workspace").count()))
      await page.locator("#back").click();
  };
  await open("Профіль");
  await open("Налаштування SchoolToday+");
  const view = page.locator(".settings-view");
  await expect(page.locator(".pref-menu .pref-icon")).toHaveCount(7);
  await capture(page, info, "preferences");
  await open("Оформлення");
  await expect(view.locator("select")).toHaveCount(0);
  const edge = page.locator(".system-edge");
  await view.getByRole("radio", { name: "Світла", exact: true }).check();
  await expect(edge).toHaveCSS("background-color", "rgb(241, 243, 241)");
  await view.getByRole("radio", { name: "Темна", exact: true }).check();
  await expect(edge).toHaveCSS("background-color", "rgb(17, 26, 32)");
  await expect(edge).toHaveCSS("pointer-events", "none");
  await expect(
    view.locator(".pref-theme[data-mode=dark] i:last-child"),
  ).toHaveCSS("background-color", "rgb(131, 215, 200)");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await view.locator('[data-background-option="neutral"]').click();
  await expect(edge).toHaveCSS("background-color", "rgb(20, 22, 25)");
  await expect(view.locator(".background-choices")).toHaveCSS(
    "background-color",
    "rgb(33, 38, 43)",
  );
  await capture(page, info, "neutral-settings");
  await view.locator('[data-background-option="graphite"]').click();
  const dimensions = await view.evaluate(async (node) => {
    const group = node.querySelector(".accent-choices");
    const ring = group.querySelector(".accent-ring");
    const buttons = group.querySelectorAll("button");
    const sizes = [];
    for (let i = 0; i < 18; i++) {
      if (i % 3 === 0) buttons[(i + 1) % buttons.length].click();
      await new Promise(requestAnimationFrame);
      const { width, height } = ring.getBoundingClientRect();
      sizes.push([width, height]);
    }
    return sizes;
  });
  expect(
    dimensions.every(([w, h]) => w > 20 && w < 45 && Math.abs(w - h) < 0.1),
  ).toBe(true);
  for (const group of await view.locator(".accent-choices").all()) {
    await expect(group.locator("[aria-pressed=true]")).toHaveCSS(
      "background-image",
      "none",
    );
    await expect
      .poll(() =>
        group.evaluate((el) => {
          const ring = el.querySelector(".accent-ring").getBoundingClientRect();
          const sample = el
            .querySelector("[aria-pressed=true] .accent-swatch")
            .getBoundingClientRect();
          return Math.hypot(
            ring.x + ring.width / 2 - sample.x - sample.width / 2,
            ring.y + ring.height / 2 - sample.y - sample.height / 2,
          );
        }),
      )
      .toBeLessThan(1);
  }
  if (info.project.name === "webkit-phone") {
    // Both header lenses must sample the same source geometry, even after
    // a scrolled piece has left the viewport and been restored from cache.
    for (const y of [36, -34, 36]) {
      await view.evaluate((node, top) => {
        const port = document.documentElement.classList.contains("native-page")
          ? document.body
          : document.scrollingElement;
        port.scrollTop +=
          node.querySelector(".accent-choices").getBoundingClientRect().top -
          top;
      }, y);
      await expect
        .poll(() =>
          view.evaluate((node, top) => {
            if (
              Math.abs(
                node.querySelector(".accent-choices").getBoundingClientRect()
                  .top - top,
              ) > 2
            )
              return false;
            const hosts = [
              ...document.querySelectorAll("#app-header .liquid-pane-renderer"),
            ];
            return (
              hosts.length >= 2 &&
              hosts.every((host) => {
                const shadow = window.settingsMirrors.get(host);
                if (
                  [...shadow.querySelectorAll(".optics-context")].some(
                    (context) =>
                      getComputedStyle(context, "::before").content !== "none",
                  )
                )
                  return false;
                return [
                  ".accent-ring",
                  ".color-editor .icon",
                  ".accent-swatch",
                ].every((selector) => {
                  const original = node
                    .querySelector(selector)
                    .getBoundingClientRect();
                  const copy = shadow
                    .querySelector(selector)
                    ?.getBoundingClientRect();
                  return (
                    copy &&
                    Math.hypot(original.x - copy.x, original.y - copy.y) < 2
                  );
                });
              })
            );
          }, y),
        )
        .toBe(true);
    }
    await view.evaluate(() => {
      document.body.scrollTop = document.scrollingElement.scrollTop = 0;
    });
  }
  await view.locator('[data-accent-option="purple"]').click();
  await expect(
    view.locator(".pref-theme[data-mode=dark] i:last-child"),
  ).not.toHaveCSS("background-color", "rgb(131, 215, 200)");
  await view.getByRole("radio", { name: "Звичайна" }).check();
  await expect(page.locator("#navigation")).toHaveAttribute(
    "data-style",
    "regular",
  );
  const before = await view
    .locator(".accent-custom-list .accent-custom")
    .count();
  await view.locator(".accent-add").click();
  await expect(view.locator(".accent-custom-list .accent-custom")).toHaveCount(
    before + 1,
  );
  await capture(page, info, "appearance-new");
  await back();
  await expect(page.locator(".pref-menu .menu-row").first()).toContainText(
    "Темна",
  );
  await open("Календар щоденника");
  const preview = view.locator(".pref-example h3");
  await view.getByRole("radio", { name: "70%" }).check();
  await expect(preview).toHaveCSS("font-size", "14px");
  await page.evaluate(() => {
    const key = "vtoday-diary-scale-v1";
    localStorage.setItem(key, "100");
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  await expect(view.getByRole("radio", { name: "100%" })).toBeChecked();
  await view.getByRole("radio", { name: "100%" }).press("ArrowRight");
  await expect(view.getByRole("radio", { name: "110%" })).toBeChecked();
  await expect
    .poll(() =>
      preview.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
    )
    .toBeCloseTo(19.8, 2);
  const weekends = view.getByRole("switch", {
    name: "Показувати суботу й неділю",
  });
  await weekends.check();
  await expect(weekends).toBeEnabled();
  await weekends.uncheck();
  await view.locator("[name=markHomework]").uncheck();
  await expect(weekends).not.toBeChecked();
  expect(await page.evaluate(() => window.calendarWrites.length)).toBe(1);
  await page.evaluate(() => window.releaseCalendar());
  await expect(view).not.toHaveAttribute("data-syncing", "");
  expect(await page.evaluate(() => window.calendarWrites)).toEqual([
    { action: "preferences", showWeekends: true },
    { action: "preferences", showWeekends: false, markHomework: false },
  ]);
  await expect(weekends).not.toBeChecked();
  await capture(page, info, "calendar-new");
  await back();
  await expect(page.locator(".pref-menu .menu-row").nth(1)).toContainText(
    "110%",
  );
  await open("Активні сеанси");
  const session = view.locator(".managed-session").last();
  await session.locator("summary").click();
  await expect(session.locator("dl")).toContainText("iPadOS");
  await expect(session.locator("dl")).toContainText("WebKit");
  await expect(session.locator("dl")).toContainText("Встановлена PWA");
  await expect(session.locator("dl")).toContainText("Safari 26.2");
  const icons = await view
    .locator(".managed-session summary .pref-icon")
    .evaluateAll((nodes) => nodes.map((n) => n.innerHTML));
  expect(new Set(icons).size).toBe(3);
  // The button already has a stable box while the opening body clips it.
  // Wait for the disclosure itself before clicking inside the revealed area.
  const waitForReveal = (selector) =>
    session.locator(selector).evaluate(async (body) => {
      await Promise.all(
        body.getAnimations().map((animation) => animation.finished),
      );
    });
  await waitForReveal(".session-body");
  await session
    .getByRole("button", { name: "Завершити сеанс", exact: true })
    .click();
  await waitForReveal(".session-confirm");
  await session.getByRole("button", { name: "Скасувати" }).click();
  await expect(session.locator(".session-confirm")).toHaveCount(0);
  await capture(page, info, "sessions-new");
  await back();
  await page.evaluate(async (scope) => {
    const cache = await import("/offline.js");
    await cache.saveView("second-scope", "example", { other: true });
    await cache.saveCompletionQueue(scope, { local: true });
    await cache.savePersonal(scope, { demo: true });
    await cache.saveAttachmentBlob(
      scope,
      "thumb",
      "example",
      new Blob(["example"]),
    );
  }, cacheScope);
  await open("Дані та сховище");
  await expect(view.locator(".pref-meter")).toHaveCount(3);
  await capture(page, info, "storage-new");
  await open("Очистити кеш");
  await open("Очистити");
  await expect(view.getByRole("status")).toHaveText("Кеш очищено.");
  await expect(view.locator(".pref-usage strong")).toHaveText("0 Б");
  expect(
    await page.evaluate(async (scope) => {
      const cache = await import("/offline.js");
      return [
        await cache.getCompletionQueue(scope),
        await cache.getPersonal(scope),
        await cache.getView("second-scope", "example"),
        !!(await cache.getAttachmentBlob(scope, "thumb", "example")),
      ];
    }, cacheScope),
  ).toEqual([{ local: true }, { demo: true }, { other: true }, false]);
  expect(errors).toEqual([]);
});

test("push categories save immediately, recover on failure and keep a subscription", async ({
  page,
}) => {
  await login(page, false);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    Object.defineProperty(navigator, "serviceWorker", {
      value: { ready: Promise.resolve({}) },
    });
    Object.defineProperty(window, "Notification", {
      value: { permission: "granted" },
    });
    Object.defineProperty(window, "PushManager", { value: class {} });
    window.pushWrites = [];
    const state = {
      available: true,
      enabled: true,
      status: "active",
      intervalMinutes: 10,
      categories: {
        grades: true,
        homework: true,
        messages: false,
        timetable: false,
      },
    };
    const original = window.fetch;
    window.fetch = async (path, options) => {
      if (path === "/api/push/status") {
        if (window.delayRefresh)
          await new Promise((resolve) => (window.releasePushRead = resolve));
        return Response.json(state);
      }
      if (path === "/api/push/disable" || path === "/api/push/subscribe")
        throw Error("Unexpected binding change");
      if (path !== "/api/push/preferences") return original(path, options);
      const { categories } = JSON.parse(options.body);
      window.pushWrites.push([options.method, categories]);
      if (window.pushWrites.length === 6) {
        await new Promise((resolve) => (window.failDisable = resolve));
        return Response.json({}, { status: 503 });
      }
      if (window.pushWrites.length === 3)
        return Response.json({}, { status: 503 });
      if (window.pushWrites.length === 1)
        await new Promise((resolve) => (window.releasePush = resolve));
      state.categories = categories;
      return Response.json(state);
    };
  });
  for (const name of [
    "Профіль",
    "Налаштування SchoolToday+",
    "Push-сповіщення",
  ])
    await page.getByRole("button", { name, exact: true }).click();
  const push = page.locator(".push-settings");
  const change = (name) =>
    push.getByRole("switch", { name, exact: true }).click();
  await change("Оцінки");
  await expect(push.locator("[name=grades]")).not.toBeChecked();
  await expect(push.locator("[name=grades]")).toBeEnabled();
  await expect(push.locator("[name=messages]")).toBeEnabled();
  await page.evaluate(() => window.releasePush());
  await expect(page.locator(".settings-view")).not.toHaveAttribute(
    "data-syncing",
    "",
  );
  await page.evaluate(() => (window.delayRefresh = true));
  if (await page.locator("html.wide-workspace").count())
    await page.locator("[data-pane-id=settings-calendar]").click();
  else await page.locator("#back").click();
  await page
    .getByRole("button", { name: "Push-сповіщення", exact: true })
    .click();
  await expect(push.locator("[name=grades]")).toBeVisible();
  await expect(push.locator("[name=grades]")).not.toBeChecked();
  await expect(push).not.toContainText(/Cloudflare|кожні|хвилин/);
  await page.evaluate(() => window.releasePushRead());
  await change("Домашні завдання");
  await expect(push.locator("[name=homework]")).not.toBeChecked();
  await expect(push.getByRole("status")).toHaveText("Вимкнено");
  const master = push.locator("[name=pushEnabled]");
  await expect(master).not.toBeChecked();
  await change("Повідомлення");
  await expect(push.getByRole("status")).toContainText("Не вдалося");
  await expect(push.locator("[name=messages]")).not.toBeChecked();
  expect(await page.evaluate(() => window.pushWrites)).toEqual(
    [
      [true, false],
      [false, false],
      [false, true],
    ].map(([homework, messages]) => [
      "POST",
      { grades: false, homework, messages, timetable: false },
    ]),
  );
  await expect(master).not.toBeChecked();
  const checked = push.locator(".push-categories input:checked");
  await change("Повідомлення");
  await expect(master).toBeChecked();
  await expect(checked).toHaveCount(1);
  await expect(checked).toHaveAttribute("name", "messages");
  await change("Повідомлення");
  await expect(master).not.toBeChecked();
  await master.click();
  await expect(checked).toHaveCount(4);
  await expect
    .poll(() => page.evaluate(() => window.pushWrites.length))
    .toBe(6);
  await page.evaluate(() => window.failDisable());
  await expect(master).not.toBeChecked();
  await expect(checked).toHaveCount(0);
  await master.click();
  await expect(checked).toHaveCount(4);
  await master.click();
  await expect(master).not.toBeChecked();
  await expect(push.locator(".push-test")).toBeHidden();
  await expect(checked).toHaveCount(0);
  await expect(push.getByRole("status")).toHaveText("Вимкнено");
  expect(await page.evaluate(() => window.pushWrites.length)).toBe(8);
});

test("push restart shows confirmed categories while the new status is pending", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), {
        ready: Promise.resolve({}),
        register: async () => ({}),
        getRegistration: async () => null,
      }),
    });
    Object.defineProperty(window, "Notification", {
      value: { permission: "granted" },
    });
    Object.defineProperty(window, "PushManager", { value: class {} });
    const original = window.fetch;
    window.fetch = async (path, options) => {
      if (path === "/api/push/status") {
        const delayed = sessionStorage.getItem("holdStatus");
        if (delayed)
          await new Promise((resolve) => (window.completeStatus = resolve));
        return Response.json({
          available: true,
          enabled: true,
          status: "active",
          categories: {
            grades: !delayed,
            homework: false,
            messages: false,
            timetable: true,
          },
        });
      }
      if (path === "/api/push/test") {
        await new Promise((resolve) => (window.finishTest = resolve));
        return Response.json({ scheduled: true, delaySeconds: 15 });
      }
      if (path === "/api/push/preferences") {
        const { categories } = JSON.parse(options.body);
        await new Promise((resolve) => (window.finishDisable = resolve));
        return Response.json({
          available: true,
          enabled: true,
          status: "paused",
          categories,
        });
      }
      return original(path, options);
    };
  });
  await login(page, false);
  const push = page.locator(".push-settings");
  const navigate = async () => {
    for (const name of [
      "Профіль",
      "Налаштування SchoolToday+",
      "Push-сповіщення",
    ])
      await page.getByRole("button", { name, exact: true }).first().click();
  };
  await navigate();
  const master = push.locator("[name=pushEnabled]");
  await expect(master).toBeChecked();
  await capture(page, info, "push");
  const testButton = push.locator(".push-test");
  await testButton.click();
  await expect(testButton).toHaveAttribute("aria-busy", "true");
  await page.evaluate(() => window.finishTest());
  await expect(push).toContainText("Тест заплановано");
  await page.locator("#navigation button[data-primary=daybook]").click();
  await expect(page.locator(".daybook-view")).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("holdStatus", "1"));
  await page.reload();
  await navigate();
  await expect(push.locator(".push-categories input")).toHaveCount(4);
  await expect(master).toBeChecked();
  await expect(push.locator("[name=grades]")).toBeChecked();
  await expect(push.locator("[name=messages]")).not.toBeChecked();
  await expect(push.locator("[name=timetable]")).toBeChecked();
  await page.waitForFunction(() => !!window.completeStatus);
  await page.evaluate(() => window.completeStatus());
  await expect(push.locator("[name=grades]")).not.toBeChecked();
  await master.click();
  await expect(master).not.toBeChecked();
  await expect(push.getByRole("status")).toHaveText("Вимикаємо…");
  await page.evaluate(() => window.finishDisable());
  await expect(push.getByRole("status")).toHaveText("Вимкнено");
});

test("new settings menu visits start at the top, retained pages keep their position", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  const headers = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/settings")
      headers.push(r.headers()["x-vtoday-display"]);
  });
  await login(page, false);
  await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(true));
  const open = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await open("Профіль");
  await open("Налаштування SchoolToday+");
  await open("Оформлення");
  const scrolled = () => page.evaluate(() => document.body.scrollTop);
  await page.locator(".accent-choices").first().waitFor();
  await page.evaluate(() => (document.body.scrollTop = 180));
  await expect.poll(scrolled).toBeGreaterThan(50);
  const start = await scrolled();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("vtoday-appearance-change")),
  );
  expect(await scrolled()).toBe(start);
  if (await page.locator("html.wide-workspace").count())
    await open("Календар щоденника");
  else await page.locator("#back").click();
  await open("Оформлення");
  await expect.poll(scrolled).toBe(0);
  if (!(await page.locator("html.wide-workspace").count()))
    await page.locator("#back").click();
  await open("Активні сеанси");
  await expect.poll(() => headers.at(-1)).toBe("pwa-ipad");
});

async function mockPush(page, mode = "settings") {
  await page.evaluate((mode) => {
    const calls = (window.subscriptionCalls = []);
    const reg = {
      pushManager: {
        getSubscription: async () =>
          mode === "active" || mode === "paused" ? {} : null,
        subscribe: async () => {
          calls.push("subscribe");
          if (mode === "decline") {
            Notification.permission = "denied";
            throw Error("denied");
          }
          Notification.permission = "granted";
          return {
            toJSON: () => ({}),
            unsubscribe: async () => calls.push("unsubscribe"),
          };
        },
      },
    };
    Object.defineProperty(navigator, "standalone", { value: true });
    Object.defineProperty(navigator, "serviceWorker", {
      value: { ready: Promise.resolve(reg), getRegistration: async () => reg },
    });
    Object.defineProperty(window, "Notification", {
      value: {
        permission: ["active", "paused", "settings"].includes(mode)
          ? "granted"
          : "default",
      },
    });
    Object.defineProperty(window, "PushManager", { value: class {} });
    const original = window.fetch;
    const state = {
      available: true,
      enabled: mode === "active" || mode === "paused",
      publicKey: "AA",
      categories: {
        grades: mode !== "paused",
        homework: mode !== "paused",
        messages: mode !== "paused",
        timetable: mode !== "paused",
      },
    };
    window.fetch = async (path, options) => {
      if (path === "/api/push/status") return Response.json(state);
      if (path === "/api/push/subscribe" || path === "/api/push/preferences") {
        const { categories } = JSON.parse(options.body);
        calls.push([path, categories]);
        state.enabled = mode !== "failure";
        state.categories = categories;
        return Response.json(state);
      }
      if (path === "/api/push/disable") throw Error("Unexpected revocation");
      return original(path, options);
    };
  }, mode);
}
test("onboarding Push asks only on a tap and respects an existing binding", async ({
  page,
}, info) => {
  localVault.delete("account-binding");
  const errors = await login(page, false, { skipGuide: false });
  const mode = {
    "webkit-phone": "decline",
    "chromium-phone": "fresh",
    "webkit-tablet": "fresh",
    "chromium-tablet": "paused",
    "webkit-desktop": "active",
    "chromium-desktop": "failure",
  }[info.project.name];
  await mockPush(page, mode);
  const guide = page.locator("#onboarding"),
    next = guide.locator(".intro-next");
  for (let i = 0; i < 4; i++) await next.click();
  const calls = () => page.evaluate(() => window.subscriptionCalls);
  const enable = guide.locator(".intro-enable");
  const status = guide.getByRole("status");
  if (mode === "active") {
    await expect(status).toContainText("увімкнено");
    await expect(enable).toBeHidden();
    expect(await calls()).toEqual([]);
  } else {
    await expect(enable).toBeEnabled();
    await expect(next).toHaveText("Пізніше");
    await capture(page, info, "intro-push");
    if (info.project.name.endsWith("-phone")) {
      const portrait = page.viewportSize();
      await page.setViewportSize({ width: 844, height: 390 });
      await expect(guide.locator("#intro-heading")).toBeInViewport({
        ratio: 1,
      });
      await expect(status).toBeInViewport({ ratio: 1 });
      await expect(enable).toBeInViewport({ ratio: 1 });
      await capture(page, info, "intro-landscape");
      await page.setViewportSize(portrait);
    }
    await guide.locator(".intro-back").click();
    await next.click();
    expect(await calls()).toEqual([]);
    await enable.click();
    if (mode === "decline") {
      await expect(status).toContainText("Дозволь");
      expect(await calls()).toEqual(["subscribe"]);
    } else if (mode === "failure") {
      await expect(status).toContainText("Не вдалося");
      await expect(enable).toHaveText("Перевірити ще раз");
      await expect.poll(async () => (await calls()).at(-1)).toBe("unsubscribe");
    } else {
      await expect(status).toContainText("увімкнено");
      const all = {
        grades: true,
        homework: true,
        messages: true,
        timetable: true,
      };
      expect(await calls()).toEqual(
        mode === "paused"
          ? [["/api/push/preferences", all]]
          : ["subscribe", ["/api/push/subscribe", all]],
      );
      await expect(enable).toBeHidden();
    }
  }
  await next.click();
  await expect(guide).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("first Push opt-in subscribes to exactly the chosen categories, pause keeps the binding", async ({
  page,
}, info) => {
  await login(page, false);
  await mockPush(page);
  for (const name of [
    "Профіль",
    "Налаштування SchoolToday+",
    "Push-сповіщення",
  ])
    await page.getByRole("button", { name, exact: true }).first().click();
  const push = page.locator(".push-settings");
  const master = push.locator("[name=pushEnabled]");
  await expect(master).toBeEnabled();
  await expect(push.locator("input:checked")).toHaveCount(0);
  const all = info.project.name.endsWith("desktop");
  await (all ? master : push.locator("[name=homework]")).click();
  await expect(master).toBeChecked();
  await expect(push.getByRole("status")).toHaveText("Увімкнено");
  await master.click();
  await expect(push.getByRole("status")).toHaveText("Вимкнено");
  await push.locator("[name=messages]").click();
  await expect(push.getByRole("status")).toHaveText("Увімкнено");
  await expect(master).toBeChecked();
  const none = {
    grades: false,
    homework: false,
    messages: false,
    timetable: false,
  };
  expect(await page.evaluate(() => window.subscriptionCalls)).toEqual([
    "subscribe",
    [
      "/api/push/subscribe",
      { grades: all, homework: true, messages: all, timetable: all },
    ],
    ["/api/push/preferences", none],
    ["/api/push/preferences", { ...none, messages: true }],
  ]);
});

test("onboarding first login, live choices, safe practice, replay and return", async ({
  page,
  hasTouch,
}, info) => {
  if (hasTouch)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
    });
  localVault.delete("account-binding");
  const writes = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/personal")
      writes.push(r.url());
  });
  const errors = await login(page, false, { skipGuide: false });
  const guide = page.locator("#onboarding");
  const next = guide.locator(".intro-next");
  const open = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await expect(guide).toBeVisible();
  await expect(guide.locator(".intro-orbit img")).toBeVisible();
  await capture(page, info, "welcome");
  await guide.getByRole("button", { name: "Успішність", exact: true }).click();
  await expect(guide.locator(".intro-copy")).toContainText("оцінки");
  await next.click();
  const theme = guide.locator("[name=themeMode][value=dark]");
  const choose = async (selector) => {
    const input = guide.locator(selector);
    const tile = guide.locator("label").filter({ has: page.locator(selector) });
    if (hasTouch) await tile.tap();
    else await tile.click();
    await expect(input).toBeChecked();
  };
  await choose("[name=themeMode][value=dark]");
  await guide.locator("[data-accent-option=purple]").click();
  const star = guide.locator(".intro-star");
  const glass = guide.locator("[name=liquidGlass]");
  await expect(glass).toBeChecked();
  await expect(star).toHaveAccessibleName("Спробувати фізику Liquid Glass");
  await expect(star).toHaveAttribute("data-liquid-filter", /pane|backdrop/);
  await star.hover();
  await page.mouse.down();
  await expect(star).toHaveAttribute("data-liquid-pressed", "");
  const box = await star.boundingBox();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
  await expect(star).toHaveAttribute("data-liquid-pull", "surface");
  await page.mouse.up();
  await expect(glass).toBeChecked();
  if (hasTouch) await star.tap();
  else await star.click();
  await expect(glass).toBeChecked();
  await guide.locator(".liquid-setting").click();
  await expect(glass).not.toBeChecked();
  await star.click();
  await expect(glass).not.toBeChecked();
  await expect(star.locator(".icon")).toHaveCSS("fill-opacity", "0");
  await guide.locator(".liquid-setting").click();
  await expect(glass).toBeChecked();
  await expect(star.locator(".icon")).toHaveCSS("animation-name", "none");
  await expect(star.locator(".icon")).toHaveCSS("fill-opacity", "1");
  await expect(star).toHaveAttribute("data-liquid-filter", /pane|backdrop/);
  await expect(guide).not.toHaveAttribute("data-liquid-filter", /.+/);
  await capture(page, info, "intro-style");
  await next.click();
  const example = guide.locator(".lesson-card h3");
  const size = () =>
    example.evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
  const oldSize = await size();
  await choose('[name=diaryScale][value="110"]');
  await expect.poll(size).toBeGreaterThan(oldSize);
  const check = guide.locator(".homework-toggle");
  if (hasTouch) await check.tap();
  else await check.click();
  await expect(check).toHaveAttribute("aria-pressed", "true");
  await capture(page, info, "intro-diary");
  await next.click();
  await guide.locator(".intro-add").click();
  await guide.locator(".intro-add").click();
  await expect(guide.getByText("Англійська з репетитором")).toBeHidden();
  await guide.locator(".intro-add").click();
  await expect(guide.getByText("Англійська з репетитором")).toBeVisible();
  await capture(page, info, "intro-schedule");
  await guide.locator(".intro-back").click();
  await expect(check).toHaveAttribute("aria-pressed", "true");
  await next.click();
  await next.click();
  await expect(guide.locator(".intro-alert")).toBeVisible();
  await guide.locator(".intro-alert").click();
  await expect(guide.locator(".intro-alert")).toContainText("Нова оцінка");
  await guide.locator(".intro-back").click();
  await expect(guide.getByText("Англійська з репетитором")).toBeVisible();
  await next.click();
  await expect(guide.locator(".intro-alert")).toContainText("Нова оцінка");
  await next.click();
  await expect(guide).toHaveCount(0);
  await expect(page.locator("#view .daybook-view")).toBeVisible();
  expect(writes).toEqual([]);
  await open("Профіль");
  await open("Налаштування SchoolToday+");
  await open("Знайомство зі SchoolToday+");
  await next.click();
  await expect(theme).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(guide).toHaveAttribute("data-step", "0");
  await guide.locator(".intro-skip").click();
  await expect(page.locator(".pref-menu")).toBeVisible();
  await page.reload();
  await expect(page.locator("#workspace")).toBeVisible();
  await expect(guide).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const a = window.vTodayAppearance;
      return [a.mode(), a.accent(), a.liquidGlass(), a.diaryScale()];
    }),
  ).toEqual(["dark", "purple", true, 110]);
  expect(errors).toEqual([]);
});
test("onboarding keeps the installed app edge in sync and respects saved glass", async ({
  page,
}, info) => {
  localVault.delete("account-binding");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    localStorage.setItem("vtoday-liquid-glass", "off");
  });
  const errors = await login(page, false, { skipGuide: false });
  const guide = page.locator("#onboarding");
  const edge = guide.locator(".system-edge");
  await expect(edge).toBeVisible();
  await guide.locator(".intro-next").click();
  await expect(guide.locator("[name=liquidGlass]")).not.toBeChecked();
  const checkEdge = async () =>
    edge.evaluate((layer) => {
      const dialog = layer.parentElement;
      const meta = document.querySelector('meta[name="theme-color"]').content;
      const color = getComputedStyle(layer).backgroundColor;
      const { top, width } = layer.getBoundingClientRect();
      return top === 0 &&
        width === innerWidth &&
        getComputedStyle(dialog).backgroundColor === color &&
        dialog.style.getPropertyValue("--intro-edge") === meta &&
        document.documentElement.style.getPropertyValue("--system-edge") ===
          meta
        ? meta
        : null;
    });
  for (const [mode, color] of [
    ["light", "#e0e6e9"],
    ["dark", "#1d2933"],
  ]) {
    await guide.locator(`label:has([name=themeMode][value=${mode}])`).click();
    await expect.poll(checkEdge).toBe(color);
    await capture(page, info, "intro-edge-" + mode);
  }
  await guide.locator("[data-accent-option=purple]").click();
  expect(await checkEdge()).toMatch(/^#[0-9a-f]{6}$/);
  expect(await checkEdge()).not.toBe("#1d2933");
  await guide.locator(".intro-skip").click();
  await expect(guide).toHaveCount(0);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#111a20",
  );
  await expect(page.locator(".system-edge")).toHaveCSS(
    "background-color",
    "rgb(17, 26, 32)",
  );
  expect(errors).toEqual([]);
});
test("onboarding returns on manual login after skip but not on session restore", async ({
  page,
}) => {
  localVault.delete("account-binding");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, false, { skipGuide: false });
  const guide = page.locator("#onboarding");
  await guide.locator(".intro-next").click();
  await guide.locator("[data-accent-option=purple]").click();
  await guide.locator(".liquid-setting").click();
  await skipOnboarding(page);
  await page.reload();
  await expect(page.locator("#view .daybook-view")).toBeVisible();
  await expect(guide).toHaveCount(0);
  await page.getByRole("button", { name: "Профіль", exact: true }).click();
  await page.getByRole("button", { name: "Вийти з SchoolToday+" }).click();
  await expect(page.locator("[name=Email]")).toBeVisible();
  await login(page, false, { skipGuide: false });
  await expect(guide).toHaveAttribute("data-step", "0");
  await guide.locator(".intro-next").click();
  await expect(guide.locator("[name=liquidGlass]")).not.toBeChecked();
  expect(await page.evaluate(() => window.vTodayAppearance.accent())).toBe(
    "purple",
  );
  await skipOnboarding(page);
  await expect(page.locator("#view .daybook-view")).toBeVisible();
});
test("admin groups current and historical sessions by stable device key", async ({
  page,
}, info) => {
  const errors = await login(page, false);
  await expect(page.locator("#view .daybook-view")).toBeVisible();
  await page.evaluate(async () => {
    const { deviceSection } = await import("/admin.js");
    const now = Date.now();
    const device = {
      id: "tab",
      device: "iPad",
      os: "iPadOS",
      browser: "Safari",
      browserVersion: "27.0",
      launchMode: "pwa",
      engine: "WebKit",
      active_sessions: 1,
      first_seen: now - 86400000,
      last_seen: now,
    };
    const row = {
      device_id: device.id,
      created: now - 480000,
      last_seen: now,
      expires: now + 86400000,
      active: true,
    };
    const ended = {
      ...row,
      active: false,
      ended: now - 120000,
      end_reason: "replaced",
    };
    const root = document.createElement("section");
    root.className = "admin-view";
    root.append(
      deviceSection({
        user: {},
        devices: [device, { ...device, id: "old", active_sessions: 0 }],
        sessions: [
          row,
          ended,
          { ...ended, device_id: "old", end_reason: "logout" },
          { ...ended, device_id: "missing", end_reason: "revoked" },
        ],
      }),
    );
    document.querySelector("#view").replaceChildren(root);
  });
  const panel = page.locator(".admin-devices");
  await expect(panel.locator(".managed-session")).toHaveCount(3);
  const tablet = panel.locator(".managed-session").first();
  await tablet.locator("summary").first().click();
  await expect(tablet).toContainText("WebKit");
  await expect(tablet).toContainText("Встановлена PWA");
  await expect(tablet.locator(".admin-device:visible")).toHaveCount(1);
  await tablet.locator(".admin-history summary").click();
  await expect(
    tablet.getByText("Повторний вхід на цьому пристрої"),
  ).toBeVisible();
  await capture(page, info, "admin-devices");
  await panel.locator(":scope > .admin-history > summary").click();
  await expect(panel.locator(".managed-session:visible")).toHaveCount(3);
  await expect(panel.locator("button")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("wide workspace follows window size without losing the lesson, grades or chat draft", async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  await page.setViewportSize({ width: 820, height: 1180 });
  const errors = await login(page, false);
  const lesson = page.locator(".lesson-tap");
  const detail = page.locator("#lesson-sheet");
  const sideBySide = async (left, right) => {
    await expect(left).toBeVisible();
    await expect(right).toBeVisible();
    await expect
      .poll(async () => {
        const a = await left.boundingBox(),
          b = await right.boundingBox();
        return (
          a &&
          b &&
          a.x + a.width <= b.x &&
          b.x + b.width <= page.viewportSize().width
        );
      })
      .toBe(true);
  };
  await expect(page.locator(".day-outline")).toHaveCount(0);
  const centered = async () =>
    expect
      .poll(async () => {
        const box = await page.locator("#view > .daybook-view").boundingBox();
        return Math.abs(box.x * 2 + box.width - page.viewportSize().width);
      })
      .toBeLessThan(2);
  await centered();
  await lesson.first().press("Enter");
  await expect(detail).toHaveAttribute("data-docked", "");
  await sideBySide(page.locator(".diary-top"), detail);
  await lesson.nth(1).press("Enter");
  await expect(lesson.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#lesson-title")).toHaveText(
    await lesson.nth(1).locator("h3").first().innerText(),
  );
  await capture(page, info, "portrait-lesson");
  const content = await detail.locator(".lesson-card").elementHandle();
  const date = page.locator(
    '#view .week-viewport .date-button[aria-pressed="true"]',
  );
  const selected = await date.getAttribute("data-day");
  for (const width of [1194, 820]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        date.evaluate((btn) => {
          const box = btn.closest(".week-viewport")?.getBoundingClientRect();
          if (!box) return false;
          const day = btn.getBoundingClientRect();
          return day.left >= box.left - 1 && day.right <= box.right + 1;
        }),
      )
      .toBe(true);
    await expect(date).toHaveAttribute("data-day", selected);
    await expect(detail).toBeVisible();
  }
  await page.setViewportSize({ width: 550, height: 810 });
  await expect(page.locator("#lesson-sheet:modal")).toBeVisible();
  await expect(page.locator(".day-outline")).toBeHidden();
  await page.setViewportSize({ width: 1194, height: 748 });
  await expect(detail).toHaveAttribute("data-docked", "");
  expect(await content.evaluate((node) => node.isConnected)).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await centered();
  await lesson.first().press("Enter");
  await expect(detail).toBeVisible();
  await page.locator('.date-button[data-day="2026-10-13"]').click();
  await expect(date).toHaveAttribute("data-day", "2026-10-13");
  await expect(detail).toBeHidden();
  await expect(page.locator(".lesson-tap[aria-current]")).toHaveCount(0);
  await page.locator("[data-primary=diary]").evaluate((tab) => {
    const box = tab.getBoundingClientRect();
    for (const type of ["pointerdown", "pointerup"]) {
      const down = type === "pointerdown";
      tab.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 91,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          clientX: down ? box.x + box.width / 2 : 0,
          clientY: down ? box.y + box.height / 2 : 0,
        }),
      );
    }
  });
  await page.locator(".subject-row").first().click();
  await sideBySide(
    page.locator(".subject-master"),
    page.locator(".subject-detail"),
  );
  await page.locator(".subject-row").nth(1).click();
  await expect(page.locator(".subject-row").nth(1)).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page.setViewportSize({ width: 560, height: 820 });
  await expect(page.locator(".subject-master")).toBeHidden();
  await expect(page.locator(".subject-detail")).toBeVisible();
  await page.locator("[data-primary=other]").click();
  await page.getByRole("button", { name: "Повідомлення", exact: true }).click();
  await page.locator(".other-conversation").first().click();
  const composer = page.locator(".chat-composer textarea");
  await composer.fill("Ненадіслана чернетка");
  const rail = page.locator(".chat-rail");
  for (const glass of [true, false]) {
    await page.evaluate(
      (value) => window.vTodayAppearance.setLiquidGlass(value),
      glass,
    );
    await page.setViewportSize({ width: 1024, height: 768 });
    await sideBySide(rail, page.locator(".chat-history"));
    await sideBySide(rail, composer);
    await expect(rail.locator(".other-conversation[aria-current]")).toHaveCount(
      1,
    );
    await capture(page, info, "landscape-chat-" + glass);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rail).toBeHidden();
    await expect(composer).toHaveValue("Ненадіслана чернетка");
  }
  await page.setViewportSize({ width: 834, height: 1108 });
  const rows = rail.locator(".other-conversation");
  await expect(rows).toHaveCount(2);
  await rows.last().click();
  await expect(page.locator("#view-title")).toContainText("Богдан Приклад");
  await expect(composer).toHaveValue("");
  await rows.first().click();
  await expect(page.locator("#view-title")).toContainText("Марта Приклад");
  await expect(composer).toHaveValue("Ненадіслана чернетка");
  await page.locator("#back").click();
  await expect(page.locator("[data-pane-id=messages]")).toBeVisible();
  await expect(page.locator(".messenger")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("personal editor opens before sync and manages a weekly lesson and dated homework", async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const auth = page.waitForResponse((r) => r.url().endsWith("/api/auth/login"));
  const errors = await login(page, false);
  const { cacheScope } = await (await auth).json();
  await page.evaluate((scope) => {
    localStorage.setItem("vtoday-confirmation:" + scope + ":important", "on");
    window.vTodayAppearance.setLiquidGlass(true);
  }, cacheScope);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    const network = window.fetch;
    const gate = new Promise((resolve) => {
      window.releasePersonal = resolve;
    });
    window.personalWrites = [];
    window.fetch = async (url, opts) => {
      if (new URL(url, location.href).pathname === "/api/personal") {
        if (opts?.method === "POST")
          window.personalWrites.push(JSON.parse(opts.body));
        else await gate;
      }
      return network(url, opts);
    };
  });
  const editor = page.locator("#personal-editor");
  const field = (name) => editor.locator('[name="' + name + '"]');
  const save = editor.locator(".personal-submit");
  const card = page.locator("#view .lesson-tap.personal-card").first();
  const open = async (label) => {
    await card.press("Enter");
    await page
      .locator("#lesson-sheet .personal-actions")
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(editor).toBeVisible();
  };
  await page.locator("#view .personal-add").click();
  await expect(editor).toBeVisible();
  await field("title").fill("Гра на гітарі");
  await expect(save).toBeDisabled();
  await page.evaluate(() => window.releasePersonal());
  await expect(save).toBeEnabled();
  await expect(field("title")).toHaveValue("Гра на гітарі");
  await field("start").fill("16:00");
  await expect(field("end")).toHaveValue("16:45");
  await expect(
    editor.locator(".personal-times .personal-picker-value"),
  ).toHaveText(["16:00", "16:45"]);
  expect(
    await editor
      .locator(".personal-picker")
      .evaluateAll((fields) => fields.map((n) => n.offsetHeight)),
  ).toEqual([40, 40, 40]);
  await editor.locator(".pref-toggle").click();
  const notes = editor.locator(".personal-notes-toggle");
  await expect(field("notes")).toBeHidden();
  await expect(editor.locator(".pref-toggle")).not.toHaveAttribute(
    "data-liquid-light",
    "",
  );
  expect(
    await editor.evaluate((el) => {
      const rect = (name) =>
        el.querySelector("[name=" + name + "]").getBoundingClientRect();
      return rect("end").left - rect("start").right;
    }),
  ).toBeGreaterThanOrEqual(12);
  await notes.click();
  await field("notes").fill("Студія 2");
  await notes.click();
  await expect(field("notes")).toBeHidden();
  await expect(editor.locator(".personal-preview")).toContainText("Студія 2");
  await field("homework").fill("Вивчити акорди");
  await expect(editor.locator(".personal-preview")).toContainText(
    "Вивчити акорди",
  );
  await expect(editor).not.toHaveAttribute("data-liquid-light", "");
  await field("homework").blur();
  await capture(page, info, "pe-create");
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(card).toContainText("Гра на гітарі");
  await expect(card).toContainText("Вивчити акорди");
  await open("Редагувати ДЗ");
  await editor.getByText("Видалити ДЗ").click();
  await expect(field("homework")).toHaveValue("");
  await editor.getByText("Відновити ДЗ").click();
  await expect(field("homework")).toHaveValue("Вивчити акорди");
  await field("homework").fill("Повторити гами");
  await capture(page, info, "pe-task");
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(card).toContainText("Повторити гами");
  await open("Редагувати урок");
  await expect(field("notes")).toBeHidden();
  await notes.click();
  await expect(field("notes")).toHaveValue("Студія 2");
  await field("title").fill("Гітара");
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(card).toContainText("Гітара");
  await open("Видалити урок");
  await expect(editor).toContainText("наступні повторення");
  await capture(page, info, "pe-delete");
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(card).toHaveCount(0);
  const writes = await page.evaluate(() => window.personalWrites);
  expect(writes.map((w) => w.action)).toEqual([
    "create",
    "homework",
    "edit",
    "delete",
  ]);
  expect(writes[0].data.weekly).toBe(true);
  expect(writes[1].data).toEqual({ homework: "Повторити гами" });
  expect(errors).toEqual([]);
});

test("personal editor protects drafts on sync errors, conflicts, resize and manual retry", async ({
  page,
  hasTouch,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const errors = await login(page, false);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    const theme = vTodayAppearance.theme();
    vTodayAppearance.setBackground(
      theme === "dark" ? "#221728" : "#faf2ec",
      theme,
    );
    vTodayAppearance.setLiquidGlass(false);
    const network = window.fetch;
    window.blockPersonal = true;
    window.attempts = [];
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname === "/api/personal") {
        if (options?.method === "POST") {
          window.attempts.push(JSON.parse(options.body));
          if (window.attempts.length === 1)
            return Response.json(
              { code: "personal-conflict" },
              { status: 409 },
            );
          const response = await network(url, options);
          if (window.attempts.length === 2)
            throw new TypeError("lost response");
          return response;
        }
        if (
          window.blockPersonal &&
          document.querySelector("#personal-editor[open]")
        ) {
          throw new TypeError("offline");
        }
      }
      return network(url, options);
    };
  });
  const add = page.locator("#view .personal-add"),
    editor = page.locator("#personal-editor");
  const name = editor.locator("[name=title]"),
    save = editor.locator(".personal-submit");
  if (hasTouch) await add.tap();
  else await add.press("Enter");
  await expect(editor.locator(".personal-notice")).toContainText("перевірити");
  await page.evaluate(() => {
    window.blockPersonal = false;
  });
  await name.fill("Студія");
  await expect(save).toBeDisabled();
  await editor.getByText("Повторити", { exact: true }).click();
  await expect(save).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(save).toBeHidden();
  await editor.getByText("Продовжити").click();
  await expect(save).toBeVisible();
  await expect(name).toHaveValue("Студія");
  await editor.locator("[name=end]").fill("10:00");
  await save.click();
  expect(
    await editor.locator("[name=end]").evaluate((n) => n.validity.valid),
  ).toBe(false);
  await editor.locator("[name=end]").fill("16:00");
  const initial = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 480 });
  await editor.locator("[name=homework]").fill("Повторити вправу");
  await expect
    .poll(() =>
      editor.evaluate((el) => {
        const b = el.querySelector(".personal-body");
        const h = el.querySelector("[name=homework]").getBoundingClientRect();
        return (
          b.scrollWidth <= b.clientWidth + 1 &&
          h.top >= b.getBoundingClientRect().top - 1 &&
          h.bottom <= b.getBoundingClientRect().bottom + 1 &&
          el.getBoundingClientRect().bottom <= innerHeight + 1
        );
      }),
    )
    .toBe(true);
  await capture(page, info, "pe-narrow");
  await page.setViewportSize(initial);
  await expect(name).toHaveValue("Студія");
  await save.click();
  await expect(editor.locator(".personal-notice")).toContainText(
    "іншому пристрої",
  );
  await save.click();
  await expect(editor.locator(".personal-notice")).toContainText(
    "підтвердження",
  );
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#view .personal-card.lesson-tap")).toHaveCount(1);
  const attempts = await page.evaluate(() => window.attempts);
  expect(attempts).toHaveLength(3);
  expect(attempts[1]).toEqual(attempts[2]);
  await add.click();
  await name.fill("Чернетка");
  await editor.locator(".personal-close").click();
  await editor.getByText("Відкинути зміни").click();
  await expect(editor).toHaveCount(0);
  expect(await page.evaluate(() => window.attempts.length)).toBe(3);
  expect(errors).toEqual([]);
});

test("personal editor keeps the glass registered and restores a scrolled diary on quick reopens", async ({
  page,
  hasTouch,
}, info) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const errors = await login(page, false);
  await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(true));
  await page.waitForLoadState("networkidle");
  const add = page.locator("#view .personal-add");
  const editor = page.locator("#personal-editor");
  await add.scrollIntoViewIfNeeded();
  const offset = () =>
    page.evaluate(
      () =>
        document.querySelector("#view .lesson-tap").getBoundingClientRect().top,
    );
  await add.evaluate((n) =>
    n.addEventListener(
      "click",
      () => {
        window.beforeOpen = document
          .querySelector("#view .lesson-tap")
          .getBoundingClientRect().top;
      },
      { capture: true, once: true },
    ),
  );
  await page.evaluate(() => {
    window.originalLens = document.querySelector(".diary-top > .liquid-pane");
    window.personalScale = [];
    window.personalTravel = [];
    const frame = () => {
      const panel = document.querySelector("#personal-editor");
      if (panel && !panel.classList.contains("is-closing"))
        window.personalTravel.push(panel.getBoundingClientRect().top);
      if (panel)
        window.personalScale.push(
          Math.abs(panel.offsetWidth - panel.getBoundingClientRect().width),
        );
      else if (window.personalScale.length) return;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  if (hasTouch) await add.tap();
  else await add.click();
  const y = await page.evaluate(() => window.beforeOpen);
  await expect(editor).toHaveAttribute("data-liquid-filter", /pane|backdrop/);
  await expect(editor.locator(".personal-close")).toHaveAttribute(
    "data-liquid-filter",
    /pane|backdrop/,
  );
  await editor.locator("[name=title]").click();
  await expect(
    editor.locator(".personal-field[data-liquid-light]"),
  ).toHaveCount(0);
  await expect(editor).not.toHaveAttribute("data-liquid-light", "");
  expect(
    await page.evaluate(
      () =>
        Math.max(...window.personalTravel) - Math.min(...window.personalTravel),
    ),
  ).toBeGreaterThan(35);
  const entry = editor.locator("[name=title]");
  await entry.fill("Чернетка");
  await editor.locator(".personal-close").click();
  await expect(editor.locator(".personal-submit")).toBeHidden();
  await expect(editor.locator(".personal-discard")).toBeVisible();
  await capture(page, info, "po-discard");
  await page.keyboard.press("Escape");
  await expect(entry).toHaveValue("Чернетка");
  await expect(editor.locator(".personal-discard")).toBeHidden();
  await editor.locator(".personal-close").click();
  await editor.getByText("Відкинути зміни").click();
  await expect(editor).toHaveCount(0);
  expect(
    await page.evaluate(() => Math.max(...window.personalScale)),
  ).toBeLessThan(1);
  await expect.poll(async () => Math.abs((await offset()) - y)).toBeLessThan(2);
  for (let i = 0; i < 2; i++) {
    await add.evaluate((n) => n.click());
    await expect(entry).toHaveValue("");
    await editor.locator(".personal-close").evaluate((n) => n.click());
    await expect(editor).toHaveCount(0);
  }
  await expect.poll(async () => Math.abs((await offset()) - y)).toBeLessThan(2);
  expect(
    await page.evaluate(
      () =>
        !document.documentElement.classList.contains("personal-open") &&
        (!window.originalLens || window.originalLens.isConnected),
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("personal editor keeps the panel and footer fixed during slow sync, weekly changes and notes", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  const errors = await login(page, false);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    window.vTodayAppearance.setLiquidGlass(true);
    const request = window.fetch;
    const gate = new Promise((resolve) => (window.releaseEditorRead = resolve));
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname === "/api/personal") await gate;
      return request(url, options);
    };
  });
  const add = page.locator("#view .personal-add"),
    editor = page.locator("#personal-editor");
  await add.click();
  const save = editor.locator(".personal-submit");
  await expect(editor).toHaveAttribute("data-liquid-filter", /pane|backdrop/);
  await editor.evaluate(async (d) => {
    await Promise.all(d.getAnimations().map((a) => a.finished.catch(() => {})));
    const selectors = [
      ".personal-header",
      ".personal-body",
      ".personal-submit",
      ".personal-preview",
    ];
    window.editorFrames = [];
    function record() {
      if (!d.open) return;
      const frame = [d, ...selectors.map((s) => d.querySelector(s))].flatMap(
        (n) => {
          const rect = n.getBoundingClientRect();
          return [rect.left, rect.top, rect.width, rect.height];
        },
      );
      window.editorFrames.push(frame);
      window.editorRaf = requestAnimationFrame(record);
    }
    record();
  });
  await expect(save).toHaveAttribute("aria-busy", "true");
  await expect(save).toBeDisabled();
  await expect(editor.locator(".personal-notice")).toBeEmpty();
  const weekly = editor.locator(".pref-toggle");
  await weekly.click();
  await expect(editor.locator("[name=weekly]")).toBeChecked();
  await page.evaluate(() => window.releaseEditorRead());
  await expect(save).toBeEnabled();
  await expect(save).not.toHaveAttribute("aria-busy", "true");
  await weekly.click();
  await expect(editor.locator("[name=weekly]")).not.toBeChecked();
  const stable = await page.evaluate(() =>
    window.editorFrames.map((f) => f[17]),
  );
  expect(Math.max(...stable) - Math.min(...stable)).toBeLessThan(1);
  await editor.locator("[name=homework]").fill("Завдання ".repeat(90));
  const notes = editor.locator(".personal-notes-toggle");
  await notes.click();
  await editor.locator("[name=notes]").fill("Друга частина");
  await notes.click();
  await expect(editor.locator("#personal-notes")).toBeHidden();
  const deltas = await page.evaluate(() => {
    cancelAnimationFrame(window.editorRaf);
    return window.editorFrames[0]
      .slice(0, 16)
      .map((v, i) =>
        Math.max(...window.editorFrames.map((f) => Math.abs(f[i] - v))),
      );
  });
  expect(Math.max(...deltas)).toBeLessThan(1);
  await editor.locator(".personal-close").click();
  await editor.getByText("Відкинути зміни").click();
  await expect(editor).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(false));
  await add.click();
  expect(await editor.evaluate((d) => d.getAnimations().length)).toBe(0);
  await notes.click();
  await expect(editor.locator("[name=notes]")).toBeVisible();
  expect(
    await editor
      .locator("#personal-notes")
      .evaluate((n) => n.getAnimations().length),
  ).toBe(0);
  await editor.locator(".personal-close").click();
  await expect(editor).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("calendar, courses and laboratory follow current School Today cards and class selector", async ({
  page,
}, info) => {
  currentCatalogue = true;
  try {
    const errors = await login(page, false);
    const tab = (name) =>
      page
        .getByRole("navigation", { name: "Основні розділи" })
        .getByRole("button", { name })
        .click();
    const open = (name) =>
      page.locator("#view button").filter({ hasText: name }).first().click();
    await tab("Інше");
    const split = await page.locator("html.wide-workspace").count();
    if (!split) await open("Календар");
    await expect(page.locator(".other-month-toolbar")).toBeVisible();
    await page.getByRole("button", { name: "Наступний місяць" }).click();
    await capture(page, info, "calendar-api");
    if (!split) await page.locator("#back").click();
    await page.locator("[data-pane-id=courses]").click();
    await expect(page.locator(".workspace-sidebar")).toHaveCount(0);
    await page.locator(".course-row").filter({ hasText: "Алгебра" }).click();
    await expect(page.locator(".course-materials")).toContainText("Розділ 1");
    await tab("Профіль");
    await open("Лабораторія");
    await expect(page.locator(".lab-course-open .lab-access")).toHaveText(
      "Редагують всі",
    );
    await page.evaluate(() => window.vTodayAppearance.setLiquidGlass(true));
    await expect(page.locator(".lab-course-group")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await expect(page.locator(".lab-course-group")).toHaveCSS(
      "box-shadow",
      "none",
    );
    await capture(page, info, "course-lab");
    await open("Мої дані");
    await expect(page.locator(".lab-data-group")).toHaveCount(2);
    await expect(page.locator(".lab-data-row .is-empty strong")).toHaveText(
      Array(5).fill("Не вказано"),
    );
    await capture(page, info, "lab-dates");
    await page
      .locator(".lab-workspace button")
      .filter({ hasText: "Курси" })
      .first()
      .click();
    await expect(page.locator(".lab-course-open")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    currentCatalogue = false;
  }
});

test("diary opens the requested school week across terms and returns through a holiday", async ({
  page,
}, info) => {
  termChange = true;
  try {
    await page.clock.setFixedTime(new Date("2026-10-20T12:00:00Z"));
    const errors = await login(page, false);
    const diary = page.locator("#view .daybook-view");
    const picker = diary.locator(".week-picker select");
    const lesson = diary.locator(".lesson-tap h3").first();
    await expect(lesson).toHaveText("Алгебра");
    await expect(diary).toHaveAttribute("data-day", "2026-10-20");
    await expect(picker).toHaveValue("10.19.2026");
    await diary.locator(".week-control button").first().click();
    await expect(diary).toHaveAttribute("data-day", "2026-10-13");
    await expect(lesson).toHaveText("Алгебра");
    await capture(page, info, "previous-term");
    await diary.locator(".week-picker .choice-trigger").click();
    await page.getByRole("option", { name: /2–6 листопада/ }).click();
    await expect(lesson).toHaveText("Геометрія");
    await expect(diary).toHaveAttribute("data-day", "2026-11-03");
    await expect(picker.locator('option[value="2026-10-26"]')).toHaveCount(1);
    await diary.locator(".week-control button").first().click();
    await expect(diary.locator(".personal-source-hint")).toBeVisible();
    await expect(diary.locator(".lesson-tap")).toHaveCount(0);
    await diary.locator(".week-control button").first().click();
    await expect(lesson).toHaveText("Алгебра");
    await expect(picker).toHaveValue("10.19.2026");
    await page.locator("#refresh").click();
    await expect(lesson).toHaveText("Алгебра");
    expect(errors).toEqual([]);
  } finally {
    termChange = false;
  }
});

test("tablet panes retain diary and subject offsets and keep the chat column stable", async ({
  page,
}, info) => {
  test.setTimeout(75000);
  await page.clock.setFixedTime(new Date("2026-10-12T12:00:00Z"));
  await page.setViewportSize({ width: 1194, height: 834 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
  });
  await page.route("**/style.*.css", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body:
        (await response.text()) +
        "\n.subject-list,.marks-groups {min-height:1800px}",
    });
  });
  const errors = await login(page, false);
  const view = page.locator("#view");
  // Extend just the content, so each scrollport has a measurable range.
  await view
    .locator(".lesson-list")
    .evaluate((n) => (n.style.minHeight = "1800px"));
  const lessons = view.locator(".lesson-tap");
  await expect(lessons.first()).toBeVisible();
  const port = () => page.evaluate(() => document.body.scrollTop);
  await page.evaluate(() => (document.body.scrollTop = 170));
  const button = lessons.nth(1);
  await button.evaluate((b) => b.click());
  await expect(page.locator("#lesson-sheet[data-docked]")).toBeVisible();
  await expect.poll(port).toBe(170);
  await page.locator("#close-lesson").click();
  await expect(page.locator("html")).not.toHaveClass(/diary-split/);
  await expect.poll(port).toBe(170);
  await page.locator("[data-primary=diary]").click();
  const left = view.locator(".subject-master"),
    right = view.locator(".marks-overview");
  await expect(right).toBeVisible();
  await expect(left.locator(".marks-home")).toHaveAttribute(
    "aria-current",
    "true",
  );
  const master = await left.elementHandle();
  for (const pane of [left, right])
    expect(
      await pane.evaluate((n) =>
        Math.abs(n.getBoundingClientRect().bottom - innerHeight),
      ),
    ).toBeLessThan(2);
  await expect(right.locator(".marks-metrics strong")).toHaveText([
    "10,5",
    "24",
    "4",
  ]);
  await capture(page, info, "statistics");
  const scrub = right.locator(".trend-plot input");
  await scrub.press("Home");
  await expect(scrub).toHaveValue("0");
  await expect(right.locator("output")).toHaveText(
    (await right.locator(".trend-dates span").first().innerText()) + " · 11",
  );
  await right.evaluate((n) => (n.scrollTop = n.scrollHeight));
  expect(
    await right
      .locator(".marks-group")
      .last()
      .evaluate(
        (row) =>
          row.getBoundingClientRect().bottom <=
          document.getElementById("navigation").getBoundingClientRect().top,
      ),
  ).toBe(true);
  await left.evaluate((n) => (n.scrollTop = 100));
  await right.evaluate((n) => (n.scrollTop = 192));
  await expect.poll(port).toBe(0);
  expect(await right.evaluate((n) => n.scrollTop)).toBe(192);
  for (const i of [2, 3]) {
    await left
      .locator(".subject-row")
      .nth(i)
      .evaluate((b) => b.click());
    await expect(left.locator(".subject-row").nth(i)).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(await left.evaluate((n) => n.scrollTop)).toBe(100);
    expect(await master.evaluate((n) => n.isConnected)).toBe(true);
    await expect(page.locator("#view-title")).toHaveText("Успішність");
    await expect(page.locator("#back")).toBeHidden();
    await expect(view.locator(".subject-detail")).toBeVisible();
  }
  await left.locator(".marks-home").click();
  await expect(right).toBeVisible();
  await page.locator("[data-primary=other]").click();
  await expect(
    page.locator(".workspace-sidebar [aria-current=page]"),
  ).toBeVisible();
  await expect(page.locator(".workspace-week")).toHaveCount(0);
  await page.locator("[data-pane-id=messages]").click();
  await expect(page.locator(".workspace-sidebar")).toHaveCount(0);
  await expect(view.locator(".chat-placeholder")).toBeVisible();
  const rail = view.locator(".chat-rail");
  await view.evaluate((n) =>
    Promise.allSettled(
      n.firstElementChild.getAnimations().map((a) => a.finished),
    ),
  );
  const x = () =>
    rail.evaluate((n) => [
      Math.round(n.getBoundingClientRect().left),
      n.offsetWidth,
    ]);
  // Measure resting geometry, after the two independent entrance animations.
  await rail.evaluate((n) =>
    Promise.allSettled(n.getAnimations().map((a) => a.finished)),
  );
  const pos = await x();
  const historyDepth = await page.evaluate(() => history.length);
  await capture(page, info, "inbox");
  const rows = rail.locator(".other-conversation");
  await rows.first().click();
  const input = view.locator(".chat-composer textarea");
  await input.fill("Тестова чернетка");
  expect(await x()).toEqual(pos);
  const file = view.locator("input[type=file]");
  await file.setInputFiles({
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: chatImage,
  });
  const attachment = view.locator(".chat-file-chip");
  await expect(attachment).toBeVisible();
  await rows.last().click();
  await expect(input).toHaveValue("");
  await expect(attachment).toHaveCount(0);
  await rows.first().click();
  await expect(input).toHaveValue("Тестова чернетка");
  await expect(attachment).toBeVisible();
  expect(await x()).toEqual(pos);
  await expect
    .poll(() => attachment.locator("img").evaluate((n) => n.naturalWidth))
    .toBeGreaterThan(0);
  await input.focus();
  await page.evaluate(() => {
    Object.defineProperties(visualViewport, {
      height: { value: innerHeight - 340, configurable: true },
      offsetTop: { value: 135, configurable: true },
    });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).toHaveClass(/keyboard-open/);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const top = visualViewport.offsetTop;
        const end = top + visualViewport.height;
        return ["#view .chat-rail", "#view .chat-composer"].every(
          (selector) => {
            const b = document.querySelector(selector).getBoundingClientRect();
            return b.top >= top - 1 && b.bottom <= end + 1 && b.height > 0;
          },
        );
      }),
    )
    .toBe(true);
  await page.evaluate(() => {
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await input.blur();
  await expect(page.locator("html")).not.toHaveClass(/keyboard-open/);
  await capture(page, info, "thread");
  await page.setViewportSize({ width: 834, height: 1194 });
  await expect(page.locator(".workspace-sidebar")).toBeHidden();
  await expect(rail).toBeVisible();
  await expect(input).toHaveValue("Тестова чернетка");
  expect(await page.evaluate(() => history.length)).toBe(historyDepth);
  await page.locator("#back").click();
  await expect(
    page.locator(".workspace-sidebar [aria-current=page]"),
  ).toBeVisible();
  await expect(rail).toBeHidden();
  await page.locator("[data-primary=profile]").click();
  await view.getByRole("button", { name: "Налаштування SchoolToday+" }).click();
  await expect(
    view.locator("[data-settings=settings-appearance]"),
  ).toBeVisible();
  const index = page.locator(".workspace-sidebar");
  await expect(index.locator("[aria-current=page]")).toHaveAttribute(
    "data-pane-id",
    "settings-appearance",
  );
  await index.locator("[data-pane-id=settings-calendar]").click();
  await expect(view.locator("[data-settings=settings-calendar]")).toBeVisible();
  await capture(page, info, "settings-detail");
  await page.setViewportSize({ width: 520, height: 820 });
  await expect(index).toHaveCount(0);
  await expect(view.locator("[data-settings=settings-calendar]")).toBeVisible();
  expect(errors).toEqual([]);
});

test("profile directory keeps identity, session and contact pages across breakpoints", async ({
  page,
}, info) => {
  const errors = await login(page, false);
  await page.locator("[data-primary=profile]").click();
  const profile = page.locator(".profile-view");
  const index = profile.locator(".account-index");
  await expect(index).toBeVisible();
  await capture(page, info, "identity");
  await index.getByRole("button", { name: "Вчителі", exact: true }).click();
  await expect(profile.locator(".profile-contact")).toContainText("Геометрія");
  await capture(page, info, "directory");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(index).toBeHidden();
  await page.locator("#back").click();
  await expect(index).toBeVisible();
  await index
    .getByRole("button", { name: "Однокласники", exact: true })
    .click();
  await expect(profile.locator(".profile-contact")).toBeVisible();
  await page.setViewportSize({ width: 834, height: 1108 });
  await expect(index).toBeVisible();
  await expect(profile.locator(".profile-contact")).toBeVisible();
  await index.locator(".account-directory button").first().click();
  await expect(profile.getByText("Збереження сесії")).toBeVisible();
  const settings = index.getByRole("button", {
    name: "Налаштування SchoolToday+",
  });
  await settings.click();
  await expect(page.locator(".accent-choices").first()).toBeVisible();
  const menu = await page.locator(".workspace-sidebar").elementHandle();
  await page.locator("[data-pane-id=settings-calendar]").click();
  await expect(page.locator("[data-settings=settings-calendar]")).toBeVisible();
  expect(await menu.evaluate((n) => n.isConnected)).toBe(true);
  await page.locator("#back").click();
  await settings.click();
  await expect(page.locator("[data-settings=settings-calendar]")).toBeVisible();
  expect(errors).toEqual([]);
});

test("shared period menu and phone statistics preserve the authorized selection", async ({
  page,
  colorScheme,
}, info) => {
  extendedDirectory = true;
  try {
    const errors = await login(page, false);
    await page.evaluate((theme) => {
      window.vTodayAppearance.setMode(theme);
      window.vTodayAppearance.setLiquidGlass(true);
    }, colorScheme);
    await page.locator("[data-primary=diary]").click();
    const wide = !!(await page.locator("html.wide-workspace").count());
    const filters = page.locator(
      wide ? "#app-header .read-filters" : ".performance-view .read-filters",
    );
    const year = filters.getByRole("button", { name: /Навчальний рік/ });
    const period = filters.getByRole("button", { name: /Період/ });
    await expect(year).toBeVisible();
    if (!wide) {
      const card = page.locator(".marks-preview");
      await expect(card).toContainText("10,5");
      await capture(page, info, "phone-card");
      await card.click();
      await expect(page.locator("#view-title")).toHaveText(
        "Загальна статистика",
      );
      await expect(page.locator(".subject-master")).toBeHidden();
    }
    await expect(page.locator(".marks-metrics strong")).toHaveText([
      "10,5",
      "24",
      "4",
    ]);
    await capture(page, info, "summary");
    await year.press("ArrowDown");
    const menu = page.getByRole("listbox");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("option", { selected: true })).toHaveText(
      "2026 / 2027",
    );
    await page.keyboard.press("ArrowDown");
    await expect(menu.locator(".choice-active")).toHaveText("2024 / 2025");
    await page.keyboard.press("End");
    expect(await menu.evaluate((n) => n.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(year).toBeFocused();
    await year.click();
    await capture(page, info, "year");
    await page.locator("#view-title").click();
    await expect(menu).toHaveCount(0);
    await period.click();
    await menu.getByRole("option", { name: "ІІ семестр", exact: true }).click();
    await expect(page.locator(".marks-overview header p")).toHaveText(
      "ІІ семестр",
    );
    await year.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(year).toContainText("2024 / 2025");
    await expect(period).toContainText("ІІ семестр");
    await expect(page.locator(".marks-overview")).toBeVisible();
    await page.locator(".marks-group").first().click();
    await expect(page.locator(".subject-detail")).toBeVisible();
    if (!wide) {
      await page.locator("#back").click();
      await expect(page.locator(".marks-overview")).toBeVisible();
    }
    await page.setViewportSize({ width: 834, height: 1108 });
    await expect(page.locator("#app-header .choice-trigger")).toHaveCount(2);
    await page.setViewportSize({ width: 375, height: 740 });
    await expect(page.locator("#view .choice-trigger")).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    extendedDirectory = false;
  }
});

test("profile portraits, verified teacher and direct classmate chat return to the directory", async ({
  page,
}, info) => {
  extendedDirectory = true;
  try {
    const errors = await login(page, false);
    const before = messageWrites;
    await page.locator("[data-primary=profile]").click();
    const index = page.locator(".account-index");
    await index.getByRole("button", { name: "Вчителі", exact: true }).click();
    await expect(page.locator(".contact-monogram img")).toBeVisible();
    await page.locator(".profile-contact-message").click();
    await expect(page.locator(".chat-composer")).toBeVisible();
    await expect(page.locator("#view-title")).toContainText("Марта Приклад");
    await page.locator("#back").click();
    await expect(page.locator(".profile-contact")).toContainText("Геометрія");
    if (!(await index.isVisible())) await page.locator("#back").click();
    await index
      .getByRole("button", { name: "Однокласники", exact: true })
      .click();
    const search = page.getByRole("searchbox", { name: "Пошук контактів" });
    await expect(page.locator(".contact-monogram img")).toBeVisible();
    await expect(page.locator(".contact-monogram").nth(1)).toHaveText("У1");
    await capture(page, info, "classmates");
    await search.fill("богд");
    await expect(page.locator(".profile-contact:visible")).toHaveCount(1);
    await page.locator(".profile-contact-message:visible").click();
    await expect(page.locator(".chat-composer")).toBeVisible();
    await expect(page.locator(".chat-picker")).toHaveCount(0);
    await expect(page.locator("#view-title")).toContainText("Богдан Приклад");
    await page.locator("#back").click();
    await expect(search).toHaveValue("богд");
    // A single remaining option is not a match for a different classmate.
    await search.clear();
    await page.locator(".profile-contact-message").nth(1).click();
    await expect(page.locator(".chat-picker .chat-person")).toBeVisible();
    await expect(page.locator(".chat-composer")).toHaveCount(0);
    await page.locator("#back").click();
    await expect(search).toBeVisible();
    expect(messageWrites).toBe(before);
    expect(errors).toEqual([]);
  } finally {
    extendedDirectory = false;
  }
});

test("tablet workspace transitions move both panes, reverse and respect reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1194, height: 834 });
  const errors = await login(page, false);
  await page.locator("[data-primary=profile]").click();
  const settings = page.getByRole("button", {
    name: "Налаштування SchoolToday+",
    exact: true,
  });
  await expect(settings).toBeVisible();
  await page.evaluate(() => {
    window.paneMoves = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, opts) {
      if (/^translate3d\(-?(44|76)px,0px,0\)$/.test(frames[0]?.transform))
        window.paneMoves.push(parseInt(frames[0].transform.slice(12)));
      return animate.call(this, frames, opts);
    };
  });
  const moves = () => page.evaluate(() => window.paneMoves.splice(0));
  await page
    .locator(".account-index")
    .getByRole("button", { name: "Однокласники", exact: true })
    .click();
  await page.locator(".profile-contact-message").first().click();
  await expect(page.locator(".chat-composer")).toBeVisible();
  expect(await moves()).toEqual([44, 76]);
  await page.locator("#back").click();
  await expect(page.locator(".profile-contact").first()).toBeVisible();
  expect(await moves()).toEqual([-44, -76]);
  await settings.click();
  await expect(page.locator(".workspace-sidebar .pref-menu")).toBeVisible();
  expect(await moves()).toEqual([44, 76]);
  await page.locator(".pref-menu [data-pane-id=settings-calendar]").click();
  await expect(page.locator("[data-settings=settings-calendar]")).toBeVisible();
  expect(await moves()).toEqual([]);
  await page.locator("#back").click();
  await expect(settings).toBeVisible();
  expect(await moves()).toEqual([-44, -76]);
  await page.locator("[data-primary=other]").click();
  await expect(page.locator(".workspace-sidebar")).toBeVisible();
  for (const [id, selector] of [
    ["messages", ".chat-placeholder"],
    ["courses", ".course-list-panel"],
  ]) {
    await page.locator("[data-pane-id=" + id + "]").click();
    await expect(page.locator(selector)).toBeVisible();
    expect(await moves()).toEqual([44, 76]);
    await page.locator("#back").click();
    await expect(page.locator(".workspace-sidebar")).toBeVisible();
    expect(await moves()).toEqual([-44, -76]);
  }
  await page.locator("[data-primary=profile]").click();
  await expect(settings).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await settings.click();
  await expect(page.locator(".workspace-sidebar .pref-menu")).toBeVisible();
  expect(await moves()).toEqual([]);
  expect(errors).toEqual([]);
});
