import { createHash } from "node:crypto";

export const CATEGORIES = ["grades", "homework", "messages", "timetable"];
export const DEFAULT_CATEGORIES = Object.fromEntries(
  CATEGORIES.map((k) => [k, true]),
);
export const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const clean = (v) =>
  String(v || "")
    .replace(/\s+/g, " ")
    .trim();
function documentText(doc) {
  const walk = (n) =>
    n.type === "text" ? n.value || "" : (n.children || []).map(walk).join(" ");
  return clean((doc?.tree || []).map(walk).join(" "));
}
export function gradeSnapshot(model) {
  if (model.kind !== "performance") throw new Error("push-grades-schema");
  const counts = {},
    targets = {};
  const selections = {};
  for (const form of model.filters || [])
    for (const f of form.fields || [])
      if (["SchoolPeriodID", "SchoolYearID"].includes(f.name))
        selections[f.name] =
          f.options?.find((o) => o.selected)?.value ?? f.value;
  for (const subject of model.subjects)
    for (const grade of subject.entries) {
      const link = {
        subject: subject.name,
        date: grade.date,
        value: grade.value,
        type: grade.type,
        typeKnown: true,
        topic: grade.topic,
        comment: grade.comment,
        selections,
      };
      const id = digest(link);
      counts[id] = (counts[id] || 0) + 1;
      targets[id] = { section: "diary", gradeLink: link };
    }
  if (Object.keys(counts).length > 12000) throw new Error("push-grades-limit");
  return { scope: digest([model.periodLabel, selections]), counts, targets };
}
export function homeworkSnapshot(model, resources) {
  if (model.kind !== "daybook") throw new Error("push-homework-schema");
  const values = {},
    targets = {};
  for (const day of model.days)
    if (day.date)
      for (const lesson of day.lessons) {
        const homework = lesson.homeworkAssignments
          ? {
              tree: lesson.homeworkAssignments.flatMap(
                (part) => part.homework?.tree || [],
              ),
            }
          : lesson.homework;
        const text = documentText(homework);
        const files = [];
        const walk = (n) => {
          if (["link", "image"].includes(n.type)) {
            try {
              const raw = n.url || (n.id && resources?.get(n.id)?.url);
              if (raw) {
                const u = new URL(raw);
                files.push(u.origin + u.pathname);
              }
            } catch {}
          }
          for (const child of n.children || []) walk(child);
        };
        for (const n of homework?.tree || []) walk(n);
        const id = digest([day.date, lesson.number, lesson.subject]);
        values[id] = files.length ? digest([text, files]) : digest(text);
        targets[id] = {
          section: "daybook",
          day: day.date,
          week: model.selectedWeek,
          subject: lesson.subject,
        };
      }
  return { values, targets };
}
export function pushCopy(event) {
  const short = (value, max = 110) =>
    Array.from(clean(value)).slice(0, max).join("");
  if (event.category === "grades") {
    const grade = event.target?.gradeLink;
    return {
      title: "Нова оцінка",
      body: grade?.subject
        ? short(grade.subject) + " — " + short(grade.value, 30)
        : "Переглянь оновлення в успішності.",
    };
  }
  if (event.category === "homework")
    return {
      title: "Нове домашнє завдання",
      body: event.target?.subject
        ? short(event.target.subject)
        : "Переглянь завдання у SchoolToday+.",
    };
  return null;
}
export function timetableSnapshot(data, date) {
  if (!Array.isArray(data.events) || data.requirePayment)
    throw new Error("push-timetable-schema");
  // Only stable scheduling fields: ignore unread flags, URLs and presentation state.
  const events = data.events
    .map((e) =>
      Object.fromEntries(
        Object.entries(e).filter(([k]) =>
          /^(eventID|id|type|subject|title|start|end|startDate|endDate|startTime|endTime|date|lessonNumber|teacher|teacherName|classroom|room|location|discipline|disciplineName|isCanceled|isCancelled|isDeleted)$/i.test(
            k,
          ),
        ),
      ),
    )
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    scope:
      data.weekStart && data.weekEnd
        ? String(data.weekStart) + "/" + String(data.weekEnd)
        : date,
    hash: digest(events),
    target: { section: "timetable", date },
  };
}
export function compareGrades(previous, next) {
  if (!previous || previous.scope !== next.scope)
    return { snapshot: { scope: next.scope, counts: next.counts }, count: 0 };
  let count = 0,
    target;
  const counts = { ...previous.counts };
  for (const [id, n] of Object.entries(next.counts)) {
    if (n > (counts[id] || 0)) {
      count += n - (counts[id] || 0);
      target ||= next.targets[id];
    }
    counts[id] = Math.max(counts[id] || 0, n);
  }
  // Bound retained fingerprints without turning a shortened/reordered view into new grades.
  if (Object.keys(counts).length > 20000)
    return { snapshot: { scope: next.scope, counts: next.counts }, count: 0 };
  return { snapshot: { scope: next.scope, counts }, count, target };
}
export function compareHomework(previous, next) {
  const values = { ...previous?.values };
  let count = 0,
    target;
  const empty = digest("");
  for (const [id, hash] of Object.entries(next.values)) {
    // Newly encountered weeks/days establish a baseline; changing empty to assigned does notify.
    if (previous && id in values && values[id] !== hash && hash !== empty) {
      count++;
      target ||= next.targets[id];
    }
    values[id] = hash;
  }
  if (Object.keys(values).length > 2500)
    return { snapshot: { values: next.values }, count: 0 };
  return { snapshot: { values }, count, target };
}
export function compareTimetable(previous, next) {
  return {
    snapshot: { scope: next.scope, hash: next.hash },
    count:
      previous?.scope === next.scope && previous.hash !== next.hash ? 1 : 0,
    target: next.target,
  };
}
export function feedCategory(item) {
  if ([0, 11, 15].includes(item.pushType)) return "messages";
  if ([7, 13, 14].includes(item.pushType)) return "timetable";
  if (item.pushType === 18) return "homework";
  return null;
}
