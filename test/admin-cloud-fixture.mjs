// Independent synthetic accounts. Never contacts the real School Today.
import assert from "node:assert/strict";
import { randomBytes, createECDH, randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename, dirname, resolve } from "node:path";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import {
  daybookFixture,
  performanceFixture,
  profileFixture,
} from "../test/student-fixtures.mjs";
import { opaque } from "../cloud/routing.mjs";

const origin = "https://localhost:8791";
const directory = await mkdtemp(join(tmpdir(), "vtoday-public-test-"));
const secret = randomBytes(32).toString("base64");
const vapid = createECDH("prime256v1");
vapid.generateKeys();
const pushDeliveries = [];
const weekReads = [];
let sourceCalls = 0,
  sourceWrites = 0,
  nonce = 0;
let syntheticLaboratoryWrites = 0;
const laboratoryLessons = new Map([
  [
    "8",
    {
      Name: "Existing synthetic material",
      DescriptionString: "<p>Existing</p>",
      Homework: "",
    },
  ],
]);
const htmlEscape = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
const laboratoryEditor = (id) => {
  const v = laboratoryLessons.get(id) || {
    Name: "",
    DescriptionString: "",
    Homework: "",
  };
  const fields = {
    ID: id,
    IsValid: "True",
    DisciplineCourseChapterID: "3",
    DescriptionString: "",
    Name: v.Name,
    Homework: "",
    DisciplineCourseTestClassID: "-1",
    DisciplineCourseTestHomeworkID: "-1",
    RemovedFiles: "",
    __RequestVerificationToken: "synthetic-lab-csrf",
  };
  return `<main><input id="NameEditor" value="${htmlEscape(v.Name)}"><div class="descriptionEditor">${v.DescriptionString}</div><textarea id="HomeworkEditor">${htmlEscape(v.Homework)}</textarea><form action="/Course/LessonEditPartial" method="post">${Object.entries(
    fields,
  )
    .map(([k, v]) => `<input name="${k}" value="${htmlEscape(v)}">`)
    .join("")}</form><script>var myArray=[];</script></main>`;
};
const accounts = {
  "alpha@example.invalid": "101",
  "beta@example.invalid": "202",
  "gamma@example.invalid": "303",
};
const marker = (id) => (id === "101" ? "alpha-only" : "beta-only");
const profile = (id) =>
  `<nav><a href="/PupilDaybook">Щоденник</a><a href="/Messages">Повідомлення</a><a href="/Course">Курси</a></nav>` +
  profileFixture.replace("Тестовий учень", marker(id));
const answer = `<form action="/PupilLesson/HomeworkAnswer" method="post"><input name="__RequestVerificationToken" value="synthetic-action" type="hidden"><textarea name="HomeworkAnswer"></textarea><button type="submit">Надіслати</button></form>`;
async function upstream(request) {
  if (new URL(request.url).hostname === "web.push.apple.com") {
    assert.equal(request.headers.get("cookie"), null);
    assert.equal(request.headers.get("content-encoding"), "aes128gcm");
    assert.ok(request.headers.get("authorization").startsWith("vapid "));
    pushDeliveries.push(new Uint8Array(await request.arrayBuffer()));
    return new Response(null, { status: 201 });
  }
  sourceCalls++;
  const url = new URL(request.url);
  if (process.env.VTODAY_TEST_VERBOSE)
    console.info("synthetic source", request.method, url.pathname);
  if (url.origin === "https://schoolappweb.blob.core.windows.net") {
    assert.equal(request.headers.get("cookie"), null);
    if (url.pathname.endsWith("-large.bin"))
      return new Response(new Uint8Array(40_000_000).fill(7), {
        headers: { "Content-Type": "application/octet-stream" },
      });
    return new Response(
      url.pathname.includes("101") ? "alpha-only-file" : "beta-only-file",
    );
  }
  assert.equal(url.origin, "https://school-today.com");
  const html = (value) =>
    new Response(value, { headers: { "Content-Type": "text/html" } });
  if (url.pathname === "/Account/Login") {
    if (request.method === "GET") {
      const token = "fixture-" + ++nonce;
      return new Response(
        `<form method="post" action="/Account/Login"><input name="__RequestVerificationToken" type="hidden" value="${token}"><input name="Email" type="email"><input name="Password" type="password"><input name="RememberMe" type="checkbox" value="true"></form>`,
        {
          headers: {
            "Content-Type": "text/html",
            "Set-Cookie": "antiforgery=" + token + "; Path=/; HttpOnly; Secure",
          },
        },
      );
    }
    const data = new URLSearchParams(await request.text());
    const token = request.headers
      .get("cookie")
      ?.match(/antiforgery=([^;]+)/)?.[1];
    assert.equal(data.get("__RequestVerificationToken"), token);
    if (data.get("Password") !== "synthetic-password")
      return html(
        `<form method="post" action="/Account/Login"><input name="__RequestVerificationToken" type="hidden" value="synthetic"><input name="Email" type="email"><input name="Password" type="password"><div class="validation-summary-errors"><ul><li>Invalid credentials</li></ul></div></form>`,
      );
    const id = accounts[data.get("Email")];
    assert.ok(id);
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/Diary/PupilDiary",
        "Set-Cookie": `identity=${id}; Path=/; HttpOnly; Secure`,
      },
    });
  }
  const laboratoryPupil = request.headers
    .get("cookie")
    ?.match(/identity=(\d+)/)?.[1];
  if (
    request.method === "POST" &&
    ["/Course/LessonEditPartial", "/Course/LessonDelete/20"].includes(
      url.pathname,
    )
  ) {
    assert.equal(laboratoryPupil, "303"); // Native edit access belongs to the ordinary account.
    const fields = new URLSearchParams(await request.text());
    assert.equal(
      fields.get("__RequestVerificationToken"),
      "synthetic-lab-csrf",
    );
    syntheticLaboratoryWrites++;
    if (url.pathname === "/Course/LessonEditPartial") {
      assert.equal(fields.get("ID"), "0");
      assert.equal(fields.get("DisciplineCourseChapterID"), "3");
      laboratoryLessons.set(
        "20",
        Object.fromEntries(
          ["Name", "DescriptionString", "Homework"].map((k) => [
            k,
            fields.get(k),
          ]),
        ),
      );
      return html(laboratoryEditor("0") + '<input id="UpdatedID" value="20">');
    }
    assert.equal(fields.get("ID"), "20");
    laboratoryLessons.delete("20");
    return html("");
  }
  if (request.method !== "GET") {
    sourceWrites++;
    throw new Error("real-writes-prohibited");
  }
  const id = request.headers.get("cookie")?.match(/identity=(\d+)/)?.[1];
  assert.ok(["101", "202", "303"].includes(id));
  if (url.pathname === "/Course")
    return html(
      '<main><table><tr><td><a href="/Course/Item?courseID=2">Synthetic course</a></td><td>Редагують всі</td></tr></table></main>',
    );
  if (url.pathname === "/Course/Item")
    return html(
      '<main><div class="divChapterButton active"><a href="/Course/Item?courseID=2&chapterId=3">Synthetic chapter</a></div>' +
        [...laboratoryLessons]
          .map(
            ([id, v]) =>
              `<a href="/Course/Item?courseID=2&chapterId=3&itemId=${id}&itemType=0">${htmlEscape(v.Name)}</a>`,
          )
          .join("") +
        "</main>",
    );
  if (url.pathname === "/Course/LessonEditPartial") {
    const target = url.searchParams.get("id");
    return target === "0" || laboratoryLessons.has(target)
      ? html(laboratoryEditor(target))
      : new Response("missing", { status: 404 });
  }
  if (url.pathname === "/Course/LessonDelete/20")
    return html(
      '<form action="/Course/LessonDelete/20" method="post"><input name="ID" value="20"><input name="IsValid" value="True"><input name="__RequestVerificationToken" value="synthetic-lab-csrf"></form>',
    );
  if (url.pathname === "/Course/LessonViewPartial")
    return html(
      "<main>" +
        laboratoryLessons.get(url.searchParams.get("id"))?.DescriptionString +
        "</main>",
    );
  if (url.pathname === "/Profile") return html(profile(id));
  if (url.pathname === "/api/Notifications/History")
    return Response.json({
      items: [{ id: 1, pushType: 0, navigationJson: "{}" }],
      hasMore: false,
    });
  if (url.pathname === "/api/TimetableApi/GetTimetableByPupil")
    return Response.json({ events: [], requirePayment: false });
  if (url.pathname === "/api/TimetableApi/GetClasses")
    return Response.json([
      {
        id: Number(id),
        dateCreated: "2020-01-01T12:00:00",
        dateModified: null,
      },
    ]);
  if (url.pathname === "/api/TimetableApi/GetPupils") {
    assert.equal(url.searchParams.get("ClassId"), id);
    return Response.json([
      {
        id: Number(id),
        classID: Number(id),
        startDate: "2020-09-01T00:00:00",
        dateCreated: "2020-01-01T12:00:00",
        dateModified: null,
        address: "synthetic-private-address",
      },
    ]);
  }
  if (url.pathname === "/images/synthetic-avatar.png")
    return new Response(
      await readFile(new URL("../web/icon-192.png", import.meta.url)),
      { headers: { "Content-Type": "image/png" } },
    );
  if (url.pathname === "/Diary/PupilDiary")
    return html(
      `<select name="PupilID"><option value="${id}" selected>Fixture</option></select>` +
        `<select name="ClassID"><option value="${id}" selected>Fixture class</option></select>` +
        performanceFixture()
          .replaceAll("Нова навчальна тема", marker(id))
          .replaceAll('value="123"', `value="${id}"`),
    );
  if (url.pathname === "/PupilDaybook") {
    weekReads.push(url.searchParams.get("WeekDay") || "default");
    return html(
      daybookFixture(url.searchParams.get("WeekDay") || undefined)
        .replaceAll('value="123"', `value="${id}"`)
        .replaceAll("synthetic.txt", `${id}.txt`)
        .replaceAll(
          "Файл завдання</a>",
          `Файл завдання</a><a href="https://schoolappweb.blob.core.windows.net/test/${id}-large.bin" download>Великий файл</a>`,
        ),
    );
  }
  if (url.pathname === "/PupilLesson/HomeworkAnswer") return html(answer);
  if (url.pathname === "/Messages")
    return html(`<main>${marker(id)}-messages</main>`);
  throw new Error("unexpected-synthetic-route");
}
const rate = (namespace_id, limit) => ({
  namespace_id,
  simple: { limit, period: 60 },
});
const config = {
  port: 8791,
  https: true,
  modules: true,
  scriptPath: "dist/cloud/worker.js",
  compatibilityDate: "2026-10-15",
  compatibilityFlags: ["nodejs_compat"],
  bindings: {
    PUBLIC_ORIGIN: origin,
    APP_MODE: "public",
    VTODAY_CLOUD_KEY: secret,
    ADMIN_OWNER_EMAIL: "alpha@example.invalid",
    PRIVACY_CONTACT_EMAIL: "contact@example.invalid",
    VAPID_PUBLIC_KEY: vapid.getPublicKey().toString("base64url"),
    VAPID_PRIVATE_KEY: vapid.getPrivateKey().toString("base64url"),
  },
  durableObjects: {
    PERSONAL_APP: { className: "PersonalApp", useSQLite: true },
    USER_APPS: { className: "PublicSessionApp", useSQLite: true },
    LOGIN_GUARD: { className: "LoginGuard", useSQLite: true },
    PUSH_QUOTA: { className: "PushQuota", useSQLite: true },
    NOTEBOOKS: { className: "PersonalNotebook", useSQLite: true },
    ADMIN_CONTROL: { className: "AdminControl", useSQLite: true },
  },
  ratelimits: {
    PUBLIC_REQUESTS: rate("1001", 180),
    AUTH_ATTEMPTS: rate("1002", 8),
    AUTH_NETWORK: rate("1003", 120),
    NEW_BROWSERS: rate("1004", 120),
  },
  resourcePersistencePath: directory,
  serviceBindings: {
    ASSETS: async (request) => {
      const file = basename(new URL(request.url).pathname);
      try {
        return new Response(
          await readFile(new URL("../web/" + file, import.meta.url)),
          {
            headers: {
              "Content-Type": file.endsWith(".js")
                ? "text/javascript"
                : file.endsWith(".css")
                  ? "text/css"
                  : file.endsWith(".webmanifest")
                    ? "application/manifest+json"
                    : file.endsWith(".html")
                      ? "text/html"
                      : "image/png",
            },
          },
        );
      } catch {
        return new Response(null, { status: 404 });
      }
    },
  },
  outboundService: upstream,
  log: new Log(
    process.env.VTODAY_TEST_VERBOSE ? LogLevel.DEBUG : LogLevel.ERROR,
  ),
};

export { config, origin, directory };
export const stats = () => ({
  sourceCalls,
  sourceWrites,
  syntheticLaboratoryWrites,
  laboratoryLessons: laboratoryLessons.size,
});

export const weekStats = () => [...weekReads];
