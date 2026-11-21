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
    sourceWeek: week?.value,
    personalOnly: !!week?.personalOnly,
    filterId: model.weekFilter?.id,
    filterValues: model.weekFilter ? defaultValues(model.weekFilter) : {},
    contextFilter: contextForm
      ? { resourceId: contextForm.id, values: defaultValues(contextForm) }
      : undefined,
  };
}

export function weekContext(model) {
  const fields = new Map();
  for (const form of model.filters || [])
    for (const field of form.fields || [])
      if (!field.hidden && field.name !== "WeekDay" && field.options)
        fields.set(field.name, defaultValues(form)[field.name]);
  return JSON.stringify([...fields].sort(([a], [b]) => a.localeCompare(b)));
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
export function weekPreview(template, week, personal) {
  let value = {
    ...template,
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
export class DiaryWeeks {
  constructor({ ttl = 120_000, limit = 16, now = () => Date.now() } = {}) {
    this.ttl = ttl;
    this.limit = limit;
    this.now = now;
    this.entries = new Map();
    this.active = null;
    this.queued = null;
    this.generation = 0;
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
