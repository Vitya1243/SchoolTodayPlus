import { defaultValues } from "./ui.js";
import { plusDays, weekStart, mergePersonal } from "./personal-model.js";

// Only new documents choose a launch date. A live document keeps its selection,
// including when it resumes after midnight. Hidden weekends use the nearest
// weekday: Friday on Saturday, Monday on Sunday.
export function launchDay(today, showWeekends = false) {
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();
  return showWeekends
    ? today
    : plusDays(today, weekday === 6 ? -1 : weekday === 0 ? 1 : 0);
}

export function diaryWeekTarget(model, day, offeredWeek) {
  const date = weekStart(day);
  const week =
    offeredWeek || model.weeks?.find((w) => w.date === date && !w.disabled);
  const contextForm = model.filters?.find((f) =>
    f.fields.some(
      (field) =>
        ["ClassID", "SchoolPeriodID", "SchoolYearID"].includes(field.name) &&
        field.options,
    ),
  );
  return {
    type: "diary-week",
    id: "daybook",
    primary: "daybook",
    week: date,
    day,
    context: weekContext(model),
    sourceWeek: week?.otherPeriod ? undefined : week?.value,
    personalOnly: !!week?.personalOnly,
    filterId: model.weekFilter?.id,
    filterValues: model.weekFilter ? defaultValues(model.weekFilter) : {},
    contextFilter: contextForm
      ? { resourceId: contextForm.id, values: defaultValues(contextForm) }
      : undefined,
  };
}

function contextFields(model) {
  const fields = new Map();
  for (const form of model.filters || [])
    for (const field of form.fields || [])
      if (!field.hidden && field.name !== "WeekDay" && field.options)
        fields.set(field.name, defaultValues(form)[field.name]);
  return fields;
}
export function weekContext(model) {
  return JSON.stringify(
    [...contextFields(model)].sort(([a], [b]) => a.localeCompare(b)),
  );
}
export const diaryWeekKey = (context, date) =>
  "diary-week:" + context + ":" + date;
export function modelWeek(model) {
  return (
    model.personalWeek ||
    model.weeks?.find((w) => w.value === model.selectedWeek)?.date ||
    (model.days?.find((d) => d.date)?.date &&
      weekStart(model.days.find((d) => d.date).date))
  );
}
function placeholder(date, value = date) {
  return {
    date,
    value,
    personalOnly: true,
    label: date + " — " + plusDays(date, 6),
  };
}
export function weekPreview(template, week, personal) {
  let value = {
    ...template,
    weeks: template.weeks.some((w) => w.value === week.value)
      ? template.weeks
      : [
          ...template.weeks.filter((w) => w.date !== week.date),
          placeholder(week.date, week.value),
        ].sort((a, b) => a.date.localeCompare(b.date)),
    days: Array.from({ length: 7 }, (_, i) => ({
      key: "week-day-" + plusDays(week.date, i),
      date: plusDays(week.date, i),
      lessons: [],
    })),
    selectedWeek: week.value,
    personalWeek: week.personalOnly ? week.date : undefined,
    personalMeta: undefined,
    sourceUnavailable: !!week.personalOnly,
    weekLoading: !week.personalOnly,
    weekError: false,
  };
  if (personal?.available && !personal.requiresLogin)
    value = mergePersonal(value, personal);
  return { value, updatedAt: null };
}
// A school year can have several disjoint week selectors. Keep only filter
// handles and dates here. Lessons remain keyed by the full, verified context.
function periods(model) {
  const form = model.filters?.find((f) =>
    f.fields.some((x) => x.name === "SchoolPeriodID" && x.options),
  );
  if (!form) return [];
  const field = form.fields.find((x) => x.name === "SchoolPeriodID");
  const selected = defaultValues(form);
  const fields = contextFields(model);
  return field.options
    .filter(
      (o) => !o.disabled && o.value && o.value !== selected.SchoolPeriodID,
    )
    .map((o) => {
      fields.set("SchoolPeriodID", o.value);
      return {
        context: JSON.stringify(
          [...fields].sort(([a], [b]) => a.localeCompare(b)),
        ),
        resourceId: form.id,
        values: { ...selected, SchoolPeriodID: o.value },
      };
    });
}

export class DiaryWeeks {
  constructor({ ttl = 120_000, limit = 16, now = () => Date.now() } = {}) {
    this.ttl = ttl;
    this.limit = limit;
    this.now = now;
    this.entries = new Map();
    this.periods = new Map();
    this.active = null;
    this.queued = null;
    this.generation = 0;
  }
  indexPeriod(model) {
    if (
      !model.weekFilter ||
      model.weekLoading ||
      model.weekError ||
      model.sourceUnavailable
    )
      return;
    const { filters, weekFilter } = model;
    const weeks = model.weeks.filter(
      (w) => !w.personalOnly && !w.otherPeriod && !w.disabled,
    );
    if (!weeks.length) return;
    const key = weekContext(model);
    this.periods.set(key, { weeks, filters, weekFilter });
    if (this.periods.size > this.limit)
      this.periods.delete(this.periods.keys().next().value);
  }
  calendar(model) {
    this.indexPeriod(model);
    const alternatives = periods(model);
    if (!alternatives.length) return model;
    const others = alternatives.flatMap(
      (p) => this.periods.get(p.context)?.weeks || [],
    );
    const weeks = new Map(
      model.weeks.filter((w) => !w.otherPeriod).map((w) => [w.date, w]),
    );
    // At a semester boundary the arrow must also work before the
    // independent personal-lessons request finishes (or when it fails).
    const selected = modelWeek(model);
    if (
      selected &&
      !model.personalMeta &&
      alternatives.some((p) => !this.periods.has(p.context))
    ) {
      for (const offset of [-7, 7]) {
        const date = plusDays(selected, offset);
        if (!weeks.has(date)) weeks.set(date, placeholder(date));
      }
    }
    if (
      !others.length &&
      weeks.size === model.weeks.length &&
      !model.weeks.some((w) => w.otherPeriod)
    )
      return model;
    for (const week of others) {
      const old = weeks.get(week.date);
      if (!old || (old.personalOnly && old.value !== model.selectedWeek))
        weeks.set(week.date, { ...week, otherPeriod: true });
    }
    return {
      ...model,
      weeks: [...weeks.values()].sort((a, b) => a.date.localeCompare(b.date)),
    };
  }
  knownPeriod(model, day) {
    const date = weekStart(day);
    for (const { context } of periods(model)) {
      const index = this.periods.get(context);
      const week = index?.weeks.find((w) => w.date === date);
      if (week) return diaryWeekTarget(index, day, week);
    }
  }
  async resolvePeriod(model, day, read, refresh = false) {
    const date = weekStart(day),
      generation = this.generation;
    for (const { context, resourceId, values } of periods(model)) {
      let index = this.periods.get(context);
      if (!index || refresh) {
        const reply = await read({ resourceId, values, refresh });
        if (!reply || generation !== this.generation) return;
        const m = reply.value;
        if (
          reply.stale ||
          m?.kind !== "daybook" ||
          !m.weekFilter ||
          weekContext(m) !== context
        )
          throw { code: "source-week-unexpected" };
        this.indexPeriod(m);
        index = this.periods.get(context);
      }
      const week = index?.weeks.find((w) => w.date === date);
      if (week) return diaryWeekTarget(index, day, week);
    }
  }
  remember(context, date, result) {
    if (
      result.value?.weekLoading ||
      result.value?.weekError ||
      result.value?.sourceUnavailable
    )
      return;
    const key = diaryWeekKey(context, date);
    this.entries.delete(key);
    this.entries.set(key, result);
    while (this.entries.size > this.limit)
      this.entries.delete(this.entries.keys().next().value);
  }
  get(context, date) {
    return this.entries.get(diaryWeekKey(context, date));
  }
  fresh(result) {
    return (
      !!result &&
      !result.stale &&
      this.now() - Date.parse(result.updatedAt) < this.ttl
    );
  }
  cancelQueued() {
    if (this.queued) this.queued.resolve(null);
    this.queued = null;
  }
  clear() {
    this.generation++;
    this.entries.clear();
    this.periods.clear();
    this.cancelQueued();
  }
  load(key, loader) {
    if (
      this.active?.key === key &&
      this.active.generation === this.generation
    ) {
      this.cancelQueued();
      return this.active.promise;
    }
    if (this.queued?.key === key) return this.queued.promise;
    this.cancelQueued();
    let resolve, reject;
    const promise = new Promise((a, b) => {
      resolve = a;
      reject = b;
    });
    const task = {
      key,
      loader,
      promise,
      resolve,
      reject,
      generation: this.generation,
    };
    if (this.active) this.queued = task;
    else this.start(task);
    return promise;
  }
  start(task) {
    this.active = task;
    Promise.resolve()
      .then(task.loader)
      .then(task.resolve, task.reject)
      .finally(() => {
        this.active = null;
        const next = this.queued;
        this.queued = null;
        if (next) {
          if (next.generation === this.generation) this.start(next);
          else next.resolve(null);
        }
      });
  }
}
