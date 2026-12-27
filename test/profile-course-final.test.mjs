import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { parseMessages } from "../src/messages.mjs";
import { messengerSource } from "./other-fixtures.mjs";
import { profileRecipient, recipients } from "../web/recipients.js";
import { parseOther } from "../src/other-view.mjs";
import { parseProfile, parseProfileContacts } from "../src/student-view.mjs";
import { readUrl, validateOwnPupil } from "../src/policy.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import {
  courseIdentity,
  numberCourseNames,
  renderOtherSection,
} from "../web/other.js";
import { renderMobile, performanceStats } from "../web/mobile.js";
import { profileFields } from "../web/profile.js";
import { profileFixture } from "./student-fixtures.mjs";

const options = (path) => ({
  url: "https://school-today.com" + path,
  ownPupil: "123",
  resources: new Resources(new SchoolClient()),
});
const encodedEmail = Buffer.from(
  [37, ...Buffer.from("student@example.invalid")].map((v, i) =>
    i ? v ^ 37 : v,
  ),
).toString("hex");
export const adaptedProfileFixture = profileFixture.replace(
  "</div></div>",
  `<div><h6>E-mail:</h6><h4><a class="__cf_email__" data-cfemail="${encodedEmail}">[email protected]</a></h4></div><div><h6>Паралель:</h6><h4>9</h4></div><div><h6>Куратор:</h6><h4>Вчитель із прикладу</h4></div><div><h6>Телефон:</h6><h4>Не вказано</h4></div><div data-module-url="/ProfileModule/PupilTeachersPartial/123?type=5"></div><div data-module-url="/ProfileModule/PupilParentsPartial/123?type=5"></div><div data-module-url="/ProfileModule/PupilClassPupilsPartial/999?type=5"></div><div class="old-metric">0 / 100</div><nav>Зайва навігація</nav><script>throw Error("source-script")</script></div></div>`,
);
export const contactsFixture =
  '<div class="list-group"><div class="list-group-item"><div class="media-body"><p>Вчитель із прикладу</p><small>Алгебра<br>Геометрія</small></div><a href="/Messages?senderID=123&recipientID=456">Чат</a></div></div>';
async function dom(run) {
  const window = new Window(),
    keys = ["window", "document", "requestAnimationFrame"],
    before = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, {
    window,
    document: window.document,
    requestAnimationFrame: (cb) => queueMicrotask(cb),
  });
  window.Element.prototype.animate = undefined;
  try {
    await run(window);
  } finally {
    Object.assign(globalThis, before);
    window.happyDOM.abort();
  }
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("exact duplicate course names have stable per-source-course numbers, independent of order and opaque resource IDs", () => {
  const html =
    '<main><div class="card-course"><table><thead><tr><th>Математика</th><th>Розділи</th></tr></thead><tbody>' +
    [2, 3, 4]
      .map(
        (id, i) =>
          `<tr><td><h4><a href="/Course/Item?courseID=${id}">${i === 2 ? "math.Algebra 9" : "Math.Algebra 9"}</a></h4></td><td>3</td></tr>`,
      )
      .join("") +
    "</tbody></table></div></main>";
  const first = parseOther(html, options("/Course")),
    second = parseOther(html, options("/Course"));
  const rows = first.groups[0].rows.map((row) => ({
      ...row,
      identity: courseIdentity(row.cells[0]),
    })),
    copy = JSON.stringify(first);
  const names = numberCourseNames(rows);
  assert.equal(new Set(names).size, 3);
  assert.match(names[0], /^Math\.Algebra 9 \([12]\)$/);
  assert.match(names[1], /^Math\.Algebra 9 \([12]\)$/);
  assert.equal(names[2], "math.Algebra 9");
  assert.deepEqual(numberCourseNames([...rows].reverse()).reverse(), names);
  assert.deepEqual(
    second.groups[0].rows.map((r) => r.courseKey),
    first.groups[0].rows.map((r) => r.courseKey),
  );
  assert.equal(JSON.stringify(first), copy);
  assert.deepEqual(numberCourseNames([rows[0], rows[0]]), [
    "Math.Algebra 9",
    "Math.Algebra 9",
  ]);
  const different = [
    "Math.Algebra 9",
    "Math.Algebra 9.",
    "Math.Algebra 10",
  ].map((name, i) => ({ identity: { name }, courseKey: String(i) }));
  assert.deepEqual(
    numberCourseNames(different),
    different.map((r) => r.identity.name),
  );
});

test("profile adapts actual fields and explicit own-account modules, omits the full legacy page and unknown placeholders", () => {
  const model = parseProfile(adaptedProfileFixture, options("/Profile"));
  assert.equal(model.kind, "profile");
  assert.equal(model.name, "Тестовий учень");
  assert.ok(model.photo);
  assert.equal(model.source, undefined);
  assert.equal(
    model.fields.find((f) => f.label === "E-mail:").value,
    "student@example.invalid",
  );
  assert.equal(
    model.fields.some((f) => f.value === "Не вказано"),
    false,
  );
  assert.equal(model.information.length, 2);
  const nested = parseProfile(
    '<div class="content-wrapper"><div class="row row-profile"><div class="row"><img src="/images/example.png"><h3>Учень із прикладу</h3></div><div data-module-url="/ProfileModule/PupilTeachersPartial/123?type=5"></div></div></div>',
    options("/Profile"),
  );
  assert.equal(nested.information.length, 1);
  const fields = profileFields(model);
  assert.deepEqual(
    fields.map((f) => f.label),
    ["E-mail", "Куратор", "Роль"],
  );
  assert.equal(
    profileFields({ fields: [{ label: "Пошта", value: "[email protected]" }] })
      .length,
    0,
  );
});

test("profile contacts preserve offered real entries and message handles, while malformed source is not treated as empty", () => {
  const model = parseProfileContacts(
    contactsFixture,
    options("/ProfileModule/PupilTeachersPartial/123?type=5"),
  );
  assert.equal(model.people.length, 1);
  assert.equal(model.people[0].name, "Вчитель із прикладу");
  assert.equal(model.people[0].description, "Алгебра · Геометрія");
  assert.ok(model.people[0].message.id);
  assert.equal(model.people[0].message.sender, "123");
  assert.equal(model.people[0].message.recipient, "456");
  for (const target of ["0", "456&recipientID=789", "456&senderID=789", ""]) {
    const ambiguous = parseProfileContacts(
      contactsFixture.replace("recipientID=456", "recipientID=" + target),
      options("/ProfileModule/PupilTeachersPartial/123?type=5"),
    );
    assert.equal(ambiguous.people[0].message, null);
  }
  const alternate = parseProfileContacts(
    contactsFixture
      .replace("media-body", "flex-fill")
      .replace(
        "<p>Вчитель із прикладу</p>",
        "<p><strong>Вчитель із прикладу</strong> · клас</p>",
      ),
    options("/ProfileModule/PupilTeachersPartial/123?type=5"),
  );
  assert.equal(alternate.people[0].name, model.people[0].name);
  assert.equal(alternate.people[0].description, model.people[0].description);
  assert.ok(alternate.people[0].message.id);
  assert.equal(
    parseProfileContacts(
      '<div class="list-group"></div>',
      options("/ProfileModule/PupilParentsPartial/123?type=5"),
    ).people.length,
    0,
  );
  assert.throws(
    () =>
      parseProfileContacts(
        "<main>Server error</main>",
        options("/ProfileModule/PupilTeachersPartial/123?type=5"),
      ),
    /profile-contacts-format-unexpected/,
  );
  assert.throws(
    () =>
      parseProfileContacts(
        contactsFixture,
        options("/ProfileModule/PupilTeachersPartial/999?type=5"),
      ),
    /other-pupil-not-allowed/,
  );
});

test("profile module GETs are limited to the observed pupil type and own pupil path before network access", async () => {
  let calls = 0;
  const client = new SchoolClient({
    fetchImpl: async () => {
      calls++;
      return new Response('<div class="list-group"></div>', {
        headers: { "content-type": "text/html" },
      });
    },
  });
  client.ownPupil = "123";
  for (const path of [
    "/ProfileModule/PupilTeachersPartial/123?type=5",
    "/ProfileModule/PupilParentsPartial/123?type=5",
    "/ProfileModule/PupilClassPupilsPartial/123?type=5",
  ]) {
    validateOwnPupil(readUrl(path), "123");
    client.registerRead(path);
  }
  client.registerRead("/ProfileModule/PupilTeachersPartial/999?type=5");
  await assert.rejects(
    client.request("/ProfileModule/PupilTeachersPartial/999?type=5"),
    /other-pupil-not-allowed/,
  );
  assert.equal(calls, 0);
  for (const path of [
    "/ProfileModule/PupilTeachersPartial/123?type=4",
    "/ProfileModule/PupilTeachersPartial/123?type=5&type=5",
    "/ProfileModule/PupilTeachersPartial/123?type=5&personID=999",
    "/ProfileModule/Unknown/123?type=5",
  ])
    assert.throws(() => readUrl(path));
  await client.request("/ProfileModule/PupilTeachersPartial/123?type=5");
  assert.equal(calls, 1);
});

test("profile keeps identity/settings/admin/logout, replaces the source fallback and reads contacts only when opened", () =>
  dom(async (window) => {
    const model = parseProfile(adaptedProfileFixture, options("/Profile")),
      calls = [];
    const contacts = parseProfileContacts(
      contactsFixture,
      options("/ProfileModule/PupilTeachersPartial/123?type=5"),
    );
    const actions = {
      image: async () => null,
      resource: (id) => calls.push(["resource", id]),
      readResource: async (id) => {
        calls.push(["read", id]);
        return contacts;
      },
      settings: () => calls.push(["settings"]),
      admin: () => calls.push(["admin"]),
      laboratory: () => calls.push(["laboratory"]),
      logout: () => calls.push(["logout"]),
    };
    const root = renderMobile(model, actions, {
      session: {
        authenticated: true,
        remember: true,
        admin: { role: "owner" },
      },
    });
    document.body.append(root);
    assert.equal(root.querySelector(".source-fallback"), null);
    assert.equal(root.querySelectorAll(".profile-identity").length, 1);
    const choices = root.querySelectorAll(".account-directory button");
    assert.equal(choices.length, 3);
    assert.equal(choices[0].textContent, "Особиста інформація");
    assert.equal(calls.length, 0);
    choices[0].click();
    assert.equal(calls.length, 0);
    assert.doesNotMatch(
      root.textContent,
      /0 \/ 100|Зайва навігація|Інші дані профілю/,
    );
    const group = [...choices].find((c) => c.textContent === "Вчителі");
    group.click();
    await settle();
    assert.equal(calls.filter((c) => c[0] === "read").length, 1);
    assert.equal(root.querySelectorAll(".profile-contact").length, 1);
    choices[0].click();
    group.click();
    await settle();
    assert.equal(calls.filter((c) => c[0] === "read").length, 1);
    root.querySelector(".profile-contact-message").click();
    assert.equal(calls.at(-1)[0], "resource");
    for (const label of [
      "Налаштування SchoolToday+",
      "Адмінпанель",
      "Лабораторія",
      "Вийти з SchoolToday+",
    ])
      [...root.querySelectorAll("button")]
        .find((b) => b.textContent.includes(label))
        .click();
    assert.deepEqual(
      calls.slice(-4).map((c) => c[0]),
      ["settings", "admin", "laboratory", "logout"],
    );
  }));

test("numbered course rows keep their own source actions and unmodified search/list navigation", () =>
  dom(async () => {
    const html =
      '<main><div class="card-course"><table><thead><tr><th>Математика</th></tr></thead><tbody>' +
      [2, 3]
        .map(
          (id) =>
            `<tr><td><h4><a href="/Course/Item?courseID=${id}">Math.Algebra 9</a></h4></td></tr>`,
        )
        .join("") +
      "</tbody></table></div></main>";
    const model = parseOther(html, options("/Course")),
      calls = [],
      root = renderOtherSection(model, {
        readResource: async (id) => {
          calls.push(id);
          return {
            kind: "course",
            chapters: [{ id: "chapter", label: "Розділ" }],
          };
        },
        section: () => {},
      });
    document.body.append(root);
    const original = [...root.querySelectorAll(".course-row strong")].map(
      (n) => n.textContent,
    );
    root.querySelectorAll(".course-row")[1].click();
    await settle();
    assert.equal(root.querySelector("h2").textContent, original[1]);
    root.localBack();
    const search = root.querySelector("input");
    search.value = original[0];
    search.dispatchEvent(new window.Event("input"));
    assert.equal(root.querySelectorAll(".course-row").length, 1);
    root.querySelector(".course-row").click();
    await settle();
    assert.notEqual(calls[0], calls[1]);
  }));

test("photo-free profile keeps identity, fields, own edit action, and initials", () =>
  dom(async () => {
    const noPhoto = adaptedProfileFixture.replace(/<img[^>]*>/g, "");
    const model = parseProfile(noPhoto, options("/Profile"));
    assert.equal(model.kind, "profile");
    assert.equal(model.name, "Тестовий учень");
    assert.equal(model.role, "Учень");
    assert.equal(model.avatar, undefined);
    assert.ok(model.photo);
    assert.equal(model.information.length, 2);
    const root = renderMobile(model, {});
    assert.equal(root.querySelector(".avatar").textContent, "ТУ");
    assert.ok(
      [...root.querySelectorAll("button")].some(
        (button) => button.textContent === "Змінити фото",
      ),
    );
    assert.equal(root.querySelector(".profile-avatar-button"), null);
    assert.equal(root.querySelector(".source-document"), null);
    const unrelated = parseProfile(
      '<main><div data-module-url="/ProfileModule/PupilTeachersPartial/123?type=5"><img src="/images/widget.png"><h3>Віджет</h3></div>' +
        noPhoto.replace(/\/EditPhoto\/123/g, "/EditPhoto/321") +
        "</main>",
      options("/Profile"),
    );
    assert.equal(unrelated.name, "Тестовий учень");
    assert.equal(unrelated.photo, undefined);
    assert.equal(unrelated.avatar, undefined);
  }));

test("statistics use individual 12-point marks, date columns and an unrounded denominator", () => {
  const stats = performanceStats([
    {
      average: "12",
      entries: [
        { date: "09.01 пт", column: 3, value: "9,5" },
        { date: "12.12", column: 2, value: "4" },
        { value: "н/а" },
      ],
    },
    { entries: [{ value: "11", date: "12.12", column: 2 }] },
    {
      entries: [
        { value: "зарах." },
        { value: "12 балів" },
        { value: "0" },
        { value: "13" },
      ],
    },
  ]);
  assert.equal(stats.count, 3);
  assert.equal(stats.marked, 2);
  assert.equal(stats.average, 24.5 / 3);
  assert.deepEqual(
    stats.timeline.map((x) => [x.date, x.average]),
    [
      ["12.12", 7.5],
      ["09.01", 9.5],
    ],
  );
  assert.equal(stats.buckets.get(9.5), 1);
  assert.equal(performanceStats([]).average, null);
});

test("profile recipients must come from an enabled selector with a consistent sender", () => {
  const teacher = (html) =>
    recipients(parseMessages(html, options("/Messages"))).find(
      (e) => e.category === "teachers",
    );
  const html = messengerSource({ extraTeacher: true });
  assert.equal(teacher(html).sender, "123");
  assert.equal(teacher(html).option.value, "456");
  assert.equal(
    teacher(
      html.replace(
        'name="senderID" value="123"',
        'name="senderID" value="456"',
      ),
    ).sender,
    undefined,
  );
  assert.equal(
    teacher(
      html.replace('id="senderID" value="123"', 'id="senderID" value="456"'),
    ).sender,
    undefined,
  );
  assert.notEqual(
    teacher(
      html.replace(
        '<option value="456">Марта',
        '<option disabled value="456">Марта',
      ),
    )?.option.value,
    "456",
  );
});

test("only an unambiguous authorized classmate can bypass the picker", () => {
  const person = { name: "Приклад Богдан" };
  const source = messengerSource({});
  const choice = (html = source, roster = [person]) =>
    profileRecipient(
      parseMessages(html, options("/Messages")),
      person,
      "classmates",
      roster,
    );
  assert.equal(choice().option.value, "457");
  assert.equal(
    choice(source, [person, { name: "БОГДАН  Приклад" }]),
    undefined,
  );
  for (const value of [
    '<option value="457">Інший Учень</option><option value="457">',
    '<option value="459">Приклад Богдан</option><option value="457">',
    '<option disabled value="457">',
    '<option value="123">',
  ])
    assert.equal(
      choice(source.replace('<option value="457">', value)),
      undefined,
    );
  assert.equal(
    choice(
      source.replace('id="senderID" value="123"', 'id="senderID" value="300"'),
    ),
    undefined,
  );
  assert.equal(
    choice(source.replace("Богдан Приклад</option>", "Богдан Інший</option>")),
    undefined,
  );
  assert.equal(
    choice(source.replace("<label>Учні", "<label>Вчителі")),
    undefined,
  );
  assert.equal(
    choice(
      source.replace(
        "<label>Учні</label><select",
        "<label>Учні</label><select disabled",
      ),
    ),
    undefined,
  );
  person.message = { sender: "123", recipient: "459" };
  assert.equal(choice(), undefined);
});
