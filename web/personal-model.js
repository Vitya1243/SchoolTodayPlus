// Shared browser/server domain model. Dates are calendar dates, never UTC offsets.
const fail = (code, status = 400) => {
  throw Object.assign(new Error(code), { code, status });
};
export const validDate = (s) =>
  typeof s === "string" &&
  /^20\d{2}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s + "T12:00:00Z")) &&
  new Date(s + "T12:00:00Z").toISOString().slice(0, 10) === s;
export const plusDays = (s, n) =>
  new Date(Date.parse(s + "T12:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
export const weekStart = (s) =>
  plusDays(s, -((new Date(s + "T12:00:00Z").getUTCDay() + 6) % 7));
const uuid = (s) =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    s,
  );
const text = (s, max) => {
  if (typeof s !== "string" || s.length > max || /\0/.test(s))
    fail("personal-invalid-input");
  return s.trim();
};
export const emptyNotebook = () => ({
  revision: 0,
  series: [],
  homework: {},
  completions: {},
  receipts: [],
});
export function occurrence(series, date) {
  if (!validDate(date)) return null;
  const v = series.versions.find(
    (v) =>
      v.from <= date &&
      (!v.until || date < v.until) &&
      (v.weekly
        ? new Date(date + "T12:00:00Z").getUTCDay() ===
          new Date(v.from + "T12:00:00Z").getUTCDay()
        : v.from === date),
  );
  return v ? { id: series.id, date, ...v } : null;
}
function lessonFields(data) {
  if (
    !data ||
    typeof data !== "object" ||
    !validDate(data.date) ||
    typeof data.weekly !== "boolean"
  )
    fail("personal-invalid-input");
  const title = text(data.title, 120).replace(/\s+/g, " "),
    notes = text(data.notes ?? "", 4000),
    homework = text(data.homework ?? "", 12000);
  if (
    !title ||
    typeof data.start !== "string" ||
    typeof (data.end ?? "") !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.start || "") ||
    (data.end &&
      (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.end) || data.end <= data.start))
  )
    fail("personal-invalid-time");
  return {
    version: {
      from: data.date,
      until: null,
      title,
      start: data.start,
      end: data.end || "",
      weekly: data.weekly,
      notes,
    },
    homework,
  };
}
export function applyPersonalMutation(state, request) {
  if (!request || !uuid(request.id) || !uuid(request.operationId))
    fail("personal-invalid-input");
  if (
    !Number.isSafeInteger(request.revision) ||
    (request.action !== "completion" && request.revision !== state.revision)
  )
    fail("personal-conflict", 409);
  const next = structuredClone(state),
    series = next.series.find((s) => s.id === request.id);
  const key = (date) => request.id + ":" + date;
  const putHomework = (date, value) => {
    if (value) next.homework[key(date)] = value;
    else delete next.homework[key(date)];
  };
  if (request.action === "completion") {
    const data = request.data;
    if (
      !data ||
      typeof data.done !== "boolean" ||
      !validDate(data.date) ||
      !/^[a-f0-9]{64}$/.test(data.version || "") ||
      !/^(?:[a-f0-9]{64}|personal:[a-f0-9-]{36}:20\d{2}-\d{2}-\d{2})$/.test(
        data.key || "",
      )
    )
      fail("personal-invalid-input");
    next.completions ||= {};
    if (data.done)
      next.completions[data.key] = { version: data.version, date: data.date };
    else if (next.completions[data.key]?.version === data.version)
      delete next.completions[data.key];
  } else if (request.action === "create") {
    if (series) fail("personal-conflict", 409);
    const { version, homework } = lessonFields(request.data);
    next.series.push({ id: request.id, versions: [version] });
    putHomework(version.from, homework);
  } else {
    if (!series || !occurrence(series, request.date))
      fail("personal-lesson-not-found", 404);
    if (request.action === "homework")
      putHomework(request.date, text(request.data?.homework ?? "", 12000));
    else if (["edit", "delete"].includes(request.action)) {
      const cutoff = request.date;
      const past = series.versions
        .filter((v) => v.from < cutoff)
        .map((v) => ({
          ...v,
          until: v.until && v.until < cutoff ? v.until : cutoff,
        }));
      if (request.action === "edit") {
        const { version, homework } = lessonFields(request.data);
        if (version.from < cutoff) fail("personal-date-before-occurrence");
        past.push(version);
        if (version.from !== cutoff) delete next.homework[key(cutoff)];
        putHomework(version.from, homework);
      } else {
        for (const k of Object.keys(next.homework))
          if (k.startsWith(request.id + ":") && k.slice(-10) >= cutoff)
            delete next.homework[k];
      }
      series.versions = past;
      if (!past.length)
        next.series = next.series.filter((s) => s.id !== series.id);
    } else fail("personal-invalid-action");
  }
  next.revision++;
  if (
    next.series.length > 200 ||
    next.series.reduce((n, s) => n + s.versions.length, 0) > 2000 ||
    Object.keys(next.homework).length > 3000 ||
    Object.keys(next.completions || {}).length > 5000 ||
    JSON.stringify(next).length > 1_000_000
  )
    fail("personal-storage-limit", 413);
  return next;
}
const doc = (value) => ({
  kind: "document",
  tree: value
    ? [{ type: "element", tag: "p", children: [{ type: "text", value }] }]
    : [],
});
export function mergePersonal(model, state) {
  if (
    model.kind !== "daybook" ||
    !state ||
    state.requiresLogin ||
    state.available === false
  )
    return model;
  if (
    model.personalMeta?.revision === state.revision &&
    model.personalMeta?.homeworkRefs === !!state.homeworkVersions
  )
    return model;
  const start =
    model.personalWeek ||
    model.weeks.find((w) => w.value === model.selectedWeek)?.date ||
    (model.days.find((d) => d.date)?.date &&
      weekStart(model.days.find((d) => d.date).date));
  if (!validDate(start)) return model;
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = plusDays(start, i),
      original = model.days.find((d) => d.date === date);
    const lessons = (original?.lessons || []).filter((l) => !l.personal);
    for (const series of state.series || []) {
      const item = occurrence(series, date);
      if (!item) continue;
      lessons.push({
        key: `personal:${series.id}:${date}`,
        personal: {
          id: series.id,
          date,
          weekly: item.weekly,
          title: item.title,
          start: item.start,
          end: item.end,
          notes: item.notes,
          homework: state.homework[series.id + ":" + date] || "",
        },
        subject: item.title,
        number: "",
        start: item.start,
        end: item.end,
        teacher: "Власний урок",
        topic: doc(item.notes),
        homework: doc(state.homework[series.id + ":" + date] || ""),
        homeworkRef: state.homeworkVersions?.[series.id + ":" + date]
          ? {
              key: `personal:${series.id}:${date}`,
              date,
              version: state.homeworkVersions[series.id + ":" + date],
            }
          : null,
        marks: [],
        assessments: [],
        attendance: "",
        hasAnswer: false,
      });
    }
    lessons.sort((a, b) =>
      (a.start || "99:99")
        .padStart(5, "0")
        .localeCompare((b.start || "99:99").padStart(5, "0")),
    );
    return {
      ...original,
      key: original?.key || "personal-day-" + date,
      date,
      label: original?.label || date,
      lessons,
    };
  });
  const weeks = model.weeks
    .filter((w) => !w.personalOnly)
    .map((w) => ({ ...w }));
  for (const date of [plusDays(start, -7), start, plusDays(start, 7)])
    if (!weeks.some((w) => w.date === date))
      weeks.push({
        value: date,
        date,
        label: date + " — " + plusDays(date, 6),
        personalOnly: true,
      });
  weeks.sort((a, b) => a.date.localeCompare(b.date));
  return {
    ...model,
    days,
    weeks,
    selectedWeek: model.personalWeek || model.selectedWeek,
    personalMeta: {
      revision: state.revision,
      homeworkRefs: !!state.homeworkVersions,
    },
    personalWeek: model.personalWeek,
  };
}
