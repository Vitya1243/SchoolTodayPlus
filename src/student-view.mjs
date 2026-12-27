import * as cheerio from "cheerio";
import { parseDocument } from "./document.mjs";
import { sourceHomeworkRef, sourceHomeworkBlocks } from "./homework.mjs";
import { parseAttendance } from "./attendance.mjs";
import { profileContactRead, validateOwnPupil } from "./policy.mjs";
import { attachmentInfo } from "./homework-attachments.mjs";
import { AppError } from "./errors.mjs";

const text = (q) => q.text().replace(/\s+/g, " ").trim();
function forms(document) {
  const out = [];
  const walk = (n) => {
    if (n?.type === "form" && n.method === "GET") out.push(n);
    for (const c of n?.children || []) walk(c);
  };
  document.tree.forEach(walk);
  return out;
}
export function schoolDate(value, monthFirst = false) {
  const s = String(value || "");
  const iso = s.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  const dot = s.match(/\b(\d{1,2})[./](\d{1,2})[./](20\d{2})\b/);
  let y, m, d;
  if (iso) [, y, m, d] = iso;
  else if (dot) {
    y = dot[3];
    m = dot[monthFirst ? 1 : 2];
    d = dot[monthFirst ? 2 : 1];
  } else return null;
  const result = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const date = new Date(result + "T12:00:00Z");
  return Number.isNaN(+date) || date.toISOString().slice(0, 10) !== result
    ? null
    : result;
}
function fragment($, q, options) {
  const copy = q.clone();
  copy
    .find(".homework-title,button,input,select,textarea,script,style")
    .remove();
  return parseDocument("<main>" + (copy.html() || "") + "</main>", {
    ...options,
    interactive: false,
    preserveTextLines: true,
  });
}
function readLink($, q, resources, label) {
  const raw = q.attr("data-url") || q.attr("href");
  if (!raw) return null;
  try {
    return { id: resources.add(raw, { title: label }), label };
  } catch {
    return null;
  }
}
export function parseAssessmentLabel(label) {
  const s = String(label || "");
  const leading = s.match(/^\s*(\d{1,2}(?:[.,]\d+)?|н\/а|н|зарах\.)\s*(.*)$/i);
  const trailing = s.match(/^(.*?)\s+[—–-]\s+(.+)$/);
  return {
    value: trailing?.[2] || leading?.[1] || s,
    type: trailing?.[1] || leading?.[2]?.replace(/^[\s(]+|[\s)]+$/g, "") || "",
  };
}
export function parseDaybook(html, options) {
  const source = parseDocument(html, options),
    $ = cheerio.load(html);
  const filters = forms(source);
  const weekFilter = filters.find((f) =>
    f.fields.some((x) => x.name === "WeekDay" && x.type === "select"),
  );
  const weekField = weekFilter?.fields.find((f) => f.name === "WeekDay");
  const weeks = (weekField?.options || [])
    .map((o) => ({ ...o, date: schoolDate(o.value, true) }))
    .filter((o) => o.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const selectedWeek = weeks.find((o) => o.selected) || weeks[0];
  // Verified School Today holiday-week response: no day/lesson containers,
  // an explicit native empty-state message and an explicitly selected week.
  // Missing markup or a failed response alone is never proof of no lessons.
  const emptyWeekConfirmed =
    !$(".day-section,.lesson-card").length &&
    weeks.filter((w) => w.selected).length === 1 &&
    selectedWeek?.selected &&
    !selectedWeek.disabled &&
    new Date(selectedWeek.date + "T12:00:00Z").getUTCDay() === 1 &&
    $(".card-body .homework-title.text-muted")
      .toArray()
      .some((e) => text($(e)) === "На цей тиждень занять не знайдено.");
  if (!$(".day-section").length && !emptyWeekConfirmed) return source;
  const classField = filters
    .flatMap((f) => f.fields)
    .find((f) => f.name === "ClassID" && f.options);
  const classLabel =
    classField?.options.find((o) => o.selected)?.label ||
    classField?.options[0]?.label ||
    "";
  const days = $(".day-section")
    .toArray()
    .map((section, i) => {
      const day = $(section),
        label = text(day.find(".day-header .homework-title").first());
      let date = schoolDate(label);
      // Only assign an offset when the source explicitly names a weekday in this selected week.
      if (!date && selectedWeek) {
        const names = [
          "понеділ",
          "вівтор",
          "серед",
          "четвер",
          "пят",
          "пят",
          "субот",
          "неділ",
        ];
        let offset = names.findIndex((n) =>
          label
            .toLowerCase()
            .replace(/[’'ʼ`]/g, "")
            .includes(n),
        );
        if (offset === 5) offset = 4;
        else if (offset > 5) offset--;
        if (offset >= 0) {
          const d = new Date(selectedWeek.date + "T12:00:00Z");
          d.setUTCDate(d.getUTCDate() + offset);
          date = d.toISOString().slice(0, 10);
        }
      }
      const lessons = day
        .find(".lesson-card")
        .toArray()
        .map((element, j) => {
          const q = $(element),
            subject = text(q.find(".discipline-name").first());
          const teacherNode = q.find(".fa-user-graduate").first().parent();
          const times = q
            .find(".lesson-time-info span")
            .toArray()
            .map((e) => text($(e)))
            .filter((t) => /^\d{1,2}:\d{2}$/.test(t));
          const marksLabel = q
            .find(".homework-title")
            .toArray()
            .find((e) => /^оцін/i.test(text($(e))));
          const marks = marksLabel
            ? $(marksLabel)
                .parent()
                .find(".badge")
                .toArray()
                .map((e) => text($(e)))
                .filter(Boolean)
            : [];
          const assessments = marksLabel
            ? $(marksLabel)
                .parent()
                .find(".badge")
                .toArray()
                .map((e) => {
                  const badge = $(e),
                    value = text(badge);
                  // School Today puts the evaluation label in data-comment; data-title is the popup heading.
                  const label =
                    badge.attr("data-comment") ||
                    badge.attr("data-markline") ||
                    "";
                  const parsed = parseAssessmentLabel(label);
                  const typeKnown = !label || parsed.value === value;
                  return {
                    value,
                    type: typeKnown ? parsed.type : "",
                    typeKnown,
                    comment: badge.attr("data-comment-text") || "",
                    description: badge.attr("data-description") || "",
                  };
                })
                .filter((a) => a.value)
            : [];
          const attendance = parseAttendance($, q);
          const blocks = sourceHomeworkBlocks($, q);
          const current = blocks.find((part) => part.direction === "current");
          // A split lesson can offer independent replies. A single legacy
          // action outside the column belongs to the lesson as a whole.
          const buttons = q.find(".btnAnswer[data-url]");
          const standalone =
            buttons.length === 1 && !buttons.closest(".homework-column").length;
          const answer =
            current?.legacy || standalone
              ? buttons.first()
              : current?.block.find(".btnAnswer[data-url]").first() || $();
          const answerLink = readLink(
            $,
            answer,
            options.resources,
            "Відкрити відповідь",
          );
          const detailsLink = readLink(
            $,
            q.find(".btnTest[data-url]").first(),
            options.resources,
            "Деталі уроку",
          );
          const lesson = {
            key: `lesson-${i}-${j}`,
            subject,
            number: text(q.find(".lesson-number-badge").first()),
            start: times[0] || "",
            end: times.at(-1) || "",
            teacher: text(teacherNode),
            topic: fragment($, q.find(".lesson-topic-box").first(), options),
            homework: { kind: "document", tree: [] },
            homeworkAttachments: [],
            marks,
            assessments,
            attendance,
            answer: answerLink,
            details: detailsLink,
            hasAnswer: answer.hasClass("btn-success"),
          };
          const context = filters
            .flatMap((form) => form.fields)
            .filter((field) =>
              ["ClassID", "SchoolPeriodID", "SchoolYearID", "PupilID"].includes(
                field.name,
              ),
            )
            .map((field) => [
              field.name,
              field.options?.find((o) => o.selected)?.value ?? field.value,
            ])
            .sort(([a], [b]) => a.localeCompare(b));
          lesson.homeworkAssignments = blocks.map(
            ({ direction, block, legacy }) => ({
              direction,
              homework: fragment($, block, options),
              homeworkAttachments: [
                ...new Set(
                  (legacy || (direction === "current" && standalone)
                    ? q
                    : block
                  )
                    .find(".btnAnswer[data-url]")
                    .toArray()
                    .map(
                      (e) =>
                        readLink(
                          $,
                          $(e),
                          options.resources,
                          "Відкрити відповідь",
                        )?.id,
                    )
                    .filter(Boolean),
                ),
              ],
              homeworkRef:
                direction === "unknown"
                  ? null
                  : sourceHomeworkRef($, q, {
                      date,
                      context,
                      lesson,
                      block,
                      direction,
                    }),
            }),
          );
          const currentHomework = lesson.homeworkAssignments.find(
            (assignment) => assignment.direction === "current",
          );
          if (currentHomework) {
            lesson.homework = currentHomework.homework;
            lesson.homeworkAttachments = currentHomework.homeworkAttachments;
            lesson.homeworkRef = currentHomework.homeworkRef;
          } else {
            lesson.homeworkRef = null;
            lesson.answer = null;
            lesson.hasAnswer = false;
          }
          return lesson;
        })
        .filter((l) => l.subject);
      // Ambiguous duplicate source identities must not share a personal status.
      const keys = new Map();
      for (const lesson of lessons)
        for (const assignment of lesson.homeworkAssignments || [])
          if (assignment.homeworkRef) {
            const key = assignment.homeworkRef.key;
            if (keys.has(key)) {
              const previous = keys.get(key);
              previous.assignment.homeworkRef = null;
              if (previous.assignment.direction === "current")
                previous.lesson.homeworkRef = null;
              assignment.homeworkRef = null;
              if (assignment.direction === "current") lesson.homeworkRef = null;
            } else keys.set(key, { assignment, lesson });
          }
      return {
        key: `day-${i}`,
        label,
        date,
        lessons,
        noLessonsConfirmed: !day.find(".lesson-card").length,
      };
    });
  if (emptyWeekConfirmed)
    for (let i = 0; i < 7; i++) {
      const date = new Date(selectedWeek.date + "T12:00:00Z");
      date.setUTCDate(date.getUTCDate() + i);
      days.push({
        key: `day-${i}`,
        label: "",
        date: date.toISOString().slice(0, 10),
        lessons: [],
        noLessonsConfirmed: true,
      });
    }
  return {
    kind: "daybook",
    homeworkSchema: 2,
    title: "Щоденник",
    days,
    weeks,
    selectedWeek: selectedWeek?.value,
    weekFilter,
    filters,
    classLabel,
    metadata: {
      ...source.metadata,
      dayCount: days.length,
      lessonCount: days.reduce((n, d) => n + d.lessons.length, 0),
      datedDays: days.filter((d) => d.date).length,
      emptyWeekConfirmed: !!emptyWeekConfirmed,
    },
  };
}
export function parsePerformance(html, options) {
  const source = parseDocument(html, options),
    $ = cheerio.load(html);
  if (!$("#diaryTable .sticky-disc").length) return source;
  const headers = $("#diaryTable thead tr").last().children("th,td").toArray();
  const subjects = $("#diaryTable tbody tr")
    .toArray()
    .map((row, i) => {
      const q = $(row),
        name = text(q.find("td.sticky-disc").first());
      const entries = [];
      q.children("td").each((index, e) => {
        const cell = $(e);
        let data = [];
        try {
          data = JSON.parse(cell.attr("data-details") || "[]");
        } catch {}
        for (const detail of Array.isArray(data) ? data : [])
          for (const mark of Array.isArray(detail.marks) ? detail.marks : []) {
            const label =
              typeof mark === "string" ? mark : String(mark.label || "");
            if (!label) continue;
            const { value, type } = parseAssessmentLabel(label);
            entries.push({
              key: `grade-${i}-${entries.length}`,
              value,
              label,
              type,
              column: index,
              date: headers[index] ? text($(headers[index])) : "",
              topic: String(detail.topic || ""),
              comment: typeof mark.comment === "string" ? mark.comment : "",
              characteristics: mark.characteristics || null,
            });
          }
      });
      return {
        key: `subject-${i}`,
        name,
        average: text(q.find("td.sticky-avg").first()) || null,
        entries: entries.reverse(),
      };
    })
    .filter((s) => s.name);
  const filters = forms(source);
  const period = filters
    .flatMap((f) => f.fields)
    .find((f) => f.name === "SchoolPeriodID");
  return {
    kind: "performance",
    title: "Успішність",
    subjects,
    filters,
    periodLabel: period?.options.find((o) => o.selected)?.label || "",
    source,
    metadata: {
      ...source.metadata,
      subjectCount: subjects.length,
      markCount: subjects.reduce((n, s) => n + s.entries.length, 0),
      averageSource: "School Today",
    },
  };
}
export function parseProfile(html, options) {
  const source = parseDocument(html, { ...options, interactive: false }),
    $ = cheerio.load(html);
  const wrapper = $(".content-wrapper,main").first();
  const root = wrapper.length ? wrapper : $("body");
  const profileRoot = root.find(".row-profile").first();
  const scope = profileRoot.length ? profileRoot : root;
  const photoControl = scope.find(".btn-profile-photo-edit").first();
  // The photo and name can sit in different nested rows of the same native card.
  const identityCard = photoControl.closest(".card-body.div-static-module");
  const headingScope = identityCard.length ? identityCard : scope;
  const heading = headingScope
    .find("h3,h4.profile-name,[data-profile-name],.profile-name")
    .filter((_, e) => {
      const q = $(e);
      const row = q.closest(".row");
      return (
        q.is("[data-profile-name],.profile-name") ||
        row.find("h6,.btn-profile-photo-edit").length > 0 ||
        (profileRoot.length && !q.closest("[data-module-url]").length) ||
        q.find("small").length > 0
      );
    })
    .first();
  const row = heading.closest(".row");
  const identity = identityCard.length
    ? identityCard
    : row.length
      ? row
      : scope;
  const name =
    heading.attr("data-profile-name") ||
    text(heading.clone().find("small").remove().end());
  const image = heading.length
    ? identity
        .find(".profile-avatar img,img.avatar,img")
        .filter((_, e) => !$(e).closest("[data-module-url],.timeline").length)
        .first()
    : $();
  const fields = identity
    .find("h6")
    .toArray()
    .map((e) => ({
      label: text($(e)),
      value: profileFieldValue($(e).siblings("h4").first()),
    }))
    .filter(
      (f) =>
        f.value &&
        !/^(?:не вказано|не задано|немає даних|undefined|null|[—–-])$/i.test(
          f.value,
        ),
    );
  let avatar, photo;
  const src = image.attr("src");
  if (src && !/^(?:data:|#)/i.test(src))
    try {
      avatar = options.resources.add(new URL(src, options.url), {
        kind: "file",
        title: "Фото профілю",
      });
    } catch {}
  const photoUrl = photoControl.attr("data-url") || photoControl.attr("href");
  if (photoUrl)
    try {
      const url = new URL(photoUrl, options.url);
      if (
        url.pathname.match(/^\/Persons\/EditPhoto\/(\d+)$/)?.[1] ===
        String(options.ownPupil)
      ) {
        validateOwnPupil(url, options.ownPupil);
        photo = {
          id: options.resources.add(url, { title: "Змінити фото" }),
          label: "Змінити фото",
        };
      }
    } catch {}
  const information = [];
  const modules = [
    ["PupilTeachersPartial", "Вчителі"],
    ["PupilClassPupilsPartial", "Однокласники"],
    ["PupilParentsPartial", "Батьки"],
  ];
  for (const [path, label] of modules) {
    const node = scope
      .find("[data-module-url]")
      .toArray()
      .find((e) =>
        ($(e).attr("data-module-url") || "").includes(
          "/ProfileModule/" + path + "/",
        ),
      );
    if (!node) continue;
    try {
      const url = new URL($(node).attr("data-module-url"), options.url);
      if (!profileContactRead(url)) continue;
      validateOwnPupil(url, options.ownPupil);
      information.push({
        id: options.resources.add(url, { title: label }),
        label,
      });
    } catch {}
  }
  return {
    kind: "profile",
    profileSchema: 3,
    title: "Профіль",
    name,
    avatar,
    photo,
    className: fields.find((f) => /клас/i.test(f.label))?.value || "",
    school: fields.find((f) => /школ|заклад/i.test(f.label))?.value || "",
    fields,
    role: text(heading.find("small").first()),
    information,
    metadata: source.metadata,
  };
}
function profileFieldValue(node) {
  const encoded = node.find("[data-cfemail]").first().attr("data-cfemail");
  if (!encoded) return node.find("a.__cf_email__").length ? "" : text(node);
  if (!/^(?:[0-9a-f]{2}){4,260}$/i.test(encoded)) return "";
  const bytes = Buffer.from(encoded, "hex"),
    key = bytes[0];
  const value = Buffer.from(
    bytes.subarray(1).map((byte) => byte ^ key),
  ).toString("utf8");
  return value.length <= 254 &&
    /^[^\s\x00-\x1f@]+@[^\s\x00-\x1f@]+\.[^\s\x00-\x1f@]+$/.test(value)
    ? value
    : "";
}
function contactMessage($, item, options) {
  const links = item.find('a[href^="/Messages?"]');
  if (links.length !== 1) return null;
  const url = new URL(links.attr("href"), options.url);
  const sender = url.searchParams.get("senderID"),
    recipient = url.searchParams.get("recipientID");
  if (
    url.pathname !== "/Messages" ||
    url.searchParams.size !== 2 ||
    !/^[1-9]\d*$/.test(sender) ||
    !/^[1-9]\d*$/.test(recipient)
  )
    return null;
  const link = readLink($, links, options.resources, "Написати повідомлення");
  return link && { ...link, sender, recipient };
}
export function parseProfileContacts(html, options) {
  const url = new URL(options.url);
  if (!profileContactRead(url))
    throw new AppError("unclassified-source-route", 409);
  validateOwnPupil(url, options.ownPupil);
  const $ = cheerio.load(html);
  if (!$(".list-group").length)
    throw new AppError("profile-contacts-format-unexpected", 502);
  const isTeacherList = url.pathname.includes("PupilTeachersPartial");
  const isClassmateList = url.pathname.includes("PupilClassPupilsPartial");
  const teacherPhotos = [],
    classmatePhotos = [];
  const people = $(".list-group > .list-group-item")
    .toArray()
    .flatMap((e) => {
      const item = $(e);
      const body = item.find(".media-body,.flex-fill").first();
      const name =
        text(body.children("p").first().find("strong").first()) ||
        text(body.children("p").first());
      // The wall's lesson cards omit portraits. The same authenticated teacher
      // list can expose names and portraits in either native contact layout.
      let avatar;
      if ((isTeacherList || isClassmateList) && name) {
        const src = item
          .find(".align-self-start img.circle[src],img.thumb64[src]")
          .first()
          .attr("src");
        if (src)
          try {
            const image = new URL(src, url);
            avatar = {
              ...attachmentInfo(image, true),
              id: options.resources.add(image, {
                kind: "file",
                title: isTeacherList ? "Фото вчителя" : "Фото однокласника",
              }),
            };
          } catch {}
        (isTeacherList ? teacherPhotos : classmatePhotos).push({
          name,
          avatar,
        });
      }
      if (!name || /^(?:не вказано|немає даних|[—–-])$/i.test(name)) return [];
      const description = body.children("small").clone();
      description.find("br").replaceWith(" · ");
      return [
        {
          name,
          description: text(description),
          avatar,
          message: contactMessage($, item, options),
        },
      ];
    });
  const title = url.pathname.includes("PupilTeachersPartial")
    ? "Вчителі"
    : url.pathname.includes("PupilClassPupilsPartial")
      ? "Однокласники"
      : "Батьки";
  return {
    kind: "profile-contacts",
    title,
    people,
    ...(isTeacherList ? { teacherPhotos } : {}),
    ...(isClassmateList ? { classmatePhotos } : {}),
  };
}
