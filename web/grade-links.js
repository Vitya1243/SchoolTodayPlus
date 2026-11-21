// Read-only cross-view matching. Source models have no shared assessment ID.
const normalize = (value) =>
  String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase("uk-UA")
    .replace(/[’ʼ`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const typeKey = (value) => {
  const key = normalize(value);
  return /^(?:поточна|оцінка|звичайна оцінка|без типу)?$/.test(key) ? "" : key;
};
function dateParts(value) {
  const s = String(value || "").trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return { year: iso[1], month: +iso[2], day: +iso[3] };
  const dot = s.match(
    /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?(?:\s+(?:пн|вт|ср|чт|пт|сб|нд)\.?)?$/i,
  );
  return dot ? { day: +dot[1], month: +dot[2], year: dot[3] } : null;
}
function sameDate(a, b) {
  const x = dateParts(a),
    y = dateParts(b);
  return !!(
    x &&
    y &&
    x.day === y.day &&
    x.month === y.month &&
    (!x.year || !y.year || x.year === y.year)
  );
}
function documentText(doc) {
  const text = (n) =>
    n.type === "text" ? n.value || "" : (n.children || []).map(text).join(" ");
  return (doc?.tree || []).map(text).join(" ");
}
const subjectNames = (value) => {
  const name = normalize(value);
  // School Today can display a teaching-group label followed by the journal
  // subject in square brackets, e.g. German [2nd language]. Keep qualifiers
  // such as (special); they distinguish actual journal subjects.
  const bracket = name.match(/\[([^\[\]]+)\]\s*$/);
  return bracket ? [name, bracket[1].trim()] : [name];
};
const topicKey = (value) => normalize(value).replace(/^тема\s*:\s*/, "");
export function lessonGradeLink(lesson, grade, date, filters = []) {
  const selections = {};
  for (const form of filters)
    for (const f of form.fields || [])
      if (["SchoolPeriodID", "SchoolYearID"].includes(f.name)) {
        const value = f.options?.find((o) => o.selected)?.value ?? f.value;
        if (value != null) selections[f.name] = value;
      }
  return {
    subject: lesson.subject,
    date,
    value: grade.value,
    type: grade.type,
    typeKnown: grade.typeKnown,
    topic: documentText(lesson.topic),
    comment: grade.comment || "",
    selections,
  };
}
export function resolveGradeLink(model, link) {
  const all = model?.subjects || [];
  let subjects = all.filter(
    (s) => normalize(s.name) === normalize(link.subject),
  );
  if (!subjects.length) {
    const names = subjectNames(link.subject).slice(1);
    subjects = all.filter(
      (s) =>
        names.includes(normalize(s.name)) ||
        subjectNames(s.name).slice(1).includes(normalize(link.subject)),
    );
  }
  let qualifiedName = false;
  if (!subjects.length) {
    // Some source labels append a qualifier. Only accept a unique whole-phrase
    // prefix backed by a verified type and the same date/value; never fuzzy text.
    const name = normalize(link.subject);
    subjects = all.filter((s) => {
      const other = normalize(s.name);
      return (
        Math.min(name.length, other.length) >= 4 &&
        (name.startsWith(other + " ") || other.startsWith(name + " "))
      );
    });
    qualifiedName = true;
  }
  if (subjects.length !== 1) return { status: "subject-missing" };
  const subject = subjects[0];
  let candidates = subject.entries.filter(
    (g) =>
      normalize(g.value) === normalize(link.value) &&
      sameDate(g.date, link.date) &&
      (link.typeKnown === false || typeKey(g.type) === typeKey(link.type)),
  );
  if (qualifiedName) {
    if (link.typeKnown === false || !candidates.length)
      return { subject: subject.key, status: "missing", grade: null };
  }
  // Never disambiguate by source order: journal groups can reverse that order.
  for (const field of ["topic", "comment"]) {
    if (!normalize(link[field])) continue;
    const key = field === "topic" ? topicKey : normalize;
    const exact = candidates.filter((g) => key(g[field]) === key(link[field]));
    if (exact.length) candidates = exact;
  }
  return {
    subject: subject.key,
    status:
      candidates.length === 1
        ? "matched"
        : candidates.length
          ? "ambiguous"
          : "missing",
    grade: candidates.length === 1 ? candidates[0].key : null,
  };
}
