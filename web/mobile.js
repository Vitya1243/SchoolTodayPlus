import {
  homeworkHasText,
  inlineAttachments,
  fileKey,
  homeworkParts,
  homeworkAttachmentKey,
  legacyHomework,
} from "./attachment-model.js";
import { render } from "./render.js";
import { bindWeekPager } from "./week-pager.js";
import { plusDays, weekStart } from "./personal-model.js";
import { lessonGradeLink } from "./grade-links.js";
import { renderSettings } from "./settings.js";
import { renderLaboratory } from "./laboratory.js";
import { renderAdmin } from "./admin.js";
import {
  profileInformation,
  renderProfileContacts,
  profilePhotoControls,
} from "./profile.js";
import {
  assessmentTone,
  subjectsWithMarksFirst,
  bindSwipe,
  motion,
} from "./experience.js";
import {
  el,
  initials,
  icon,
  button,
  labels,
  renderOther,
  defaultValues,
  selectedDay,
  dateLabel,
  weekday,
  todayISO,
  calendarDays,
} from "./ui.js";

function content(doc) {
  return (doc?.tree || []).length > 0;
}
// Native HTML collapses the newline before the first homework text node.
// Trim that edge for the pre-line view without changing internal breaks or cached data.
function trimHomeworkStart([first, ...rest]) {
  if (first?.type === "text")
    return [
      {
        ...first,
        value: (first.value || "").replace(/^[ \t\r\n]*\n[ \t]*/, ""),
      },
      ...rest,
    ];
  if (first?.type === "element" && first.children?.length)
    return [{ ...first, children: trimHomeworkStart(first.children) }, ...rest];
  return first ? [first, ...rest] : [];
}
function gradeBadge(grade, activate) {
  const tone =
    grade.typeKnown === false
      ? "assessment-neutral"
      : assessmentTone(grade.type);
  const chip = el(
    activate ? "button" : "strong",
    grade.value,
    "grade-value grade-chip " + tone,
  );
  chip.setAttribute(
    "aria-label",
    `${grade.type || "Оцінка"}: ${grade.value}${activate ? ". Відкрити в успішності" : ""}`,
  );
  if (activate) {
    chip.type = "button";
    chip.classList.add("grade-link");
    chip.dataset.read = "true";
    chip.addEventListener("click", (e) => {
      e.stopPropagation();
      activate();
    });
    chip.addEventListener("keydown", (e) => e.stopPropagation());
  }
  return chip;
}
export function refreshHomeworkUI(root, actions) {
  for (const toggle of root.querySelectorAll(".homework-toggle")) {
    if (!toggle.homeworkRef) continue;
    const state = actions.homeworkState?.(toggle.homeworkRef) || {};
    renderHomeworkToggle(toggle, state);
  }
}
export function renderHomeworkToggle(toggle, state) {
  const enabled = state.enabled !== false;
  // A notebook revalidation also runs when opening the editor. Rewriting
  // identical attributes invalidates every visible homework mirror in WebKit.
  if (toggle.hidden !== !enabled) toggle.hidden = !enabled;
  const wasDone = toggle.getAttribute("aria-pressed");
  if (enabled && wasDone !== null && wasDone !== String(!!state.done)) {
    const check = toggle.firstElementChild;
    if (
      check?.animate &&
      !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      toggle.homeworkMotion?.cancel();
      toggle.homeworkMotion = check.animate(
        state.done
          ? [
              { transform: "scale(.76)" },
              { transform: "scale(1.15)", offset: 0.53 },
              { transform: "scale(1)" },
            ]
          : [
              { transform: "scale(1)" },
              { transform: "scale(.84)", offset: 0.45 },
              { transform: "scale(1)" },
            ],
        {
          duration: state.done ? 300 : 230,
          easing: "cubic-bezier(.25,.7,.28,1)",
        },
      );
      toggle.homeworkMotion.finished.catch(() => {});
    }
  }
  if (wasDone !== String(!!state.done))
    toggle.setAttribute("aria-pressed", String(!!state.done));
  const homeworkLabel =
    toggle.homeworkDirection === "next"
      ? "ДЗ на наступний урок"
      : toggle.homeworkDirection === "current"
        ? "ДЗ на поточний урок"
        : "ДЗ";
  toggle.setAttribute(
    "aria-label",
    `Позначити ${homeworkLabel} ${state.done ? "невиконаним" : "виконаним"}`,
  );
  toggle.title = state.pending
    ? "Збережено на пристрої, очікує синхронізації"
    : state.done
      ? "ДЗ виконано"
      : "Позначити ДЗ виконаним";
  toggle
    .closest(".homework-part,.lesson-homework")
    .classList.toggle("homework-completed", enabled && !!state.done);
  toggle
    .closest(".homework-part,.lesson-homework")
    .classList.toggle("homework-checkable", enabled);
}
function attendanceBadge(attendance) {
  if (!attendance || !["present", "absent", "late"].includes(attendance.status))
    return null;
  const label =
    attendance.status === "present"
      ? "Присутній"
      : attendance.status === "absent"
        ? "Відсутній"
        : "Запізнився" +
          (attendance.minutes ? ` на ${attendance.minutes} хв` : "");
  const badge = el(
    "span",
    undefined,
    "lesson-attendance attendance-" + attendance.status,
  );
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", label);
  badge.title = label;
  badge.append(
    icon(
      attendance.status === "present"
        ? "check"
        : attendance.status === "absent"
          ? "close"
          : "clock",
    ),
  );
  if (attendance.status === "late" && attendance.minutes)
    badge.append(el("span", String(attendance.minutes)));
  return badge;
}
function disclosure(label, child, cls = "") {
  const d = el("details", undefined, cls);
  d.append(el("summary", label));
  if (typeof child === "function") {
    let built = false;
    d.addEventListener("toggle", () => {
      if (!d.open) return;
      if (!built) {
        d.append(child());
        built = true;
      }
      motion(d.lastElementChild);
    });
  } else d.append(child);
  return d;
}
function sourceFilters(model, actions, { exclude = [] } = {}) {
  const filters = model.filters || [];
  const wrap = el("div", undefined, "read-filters");
  const translated = {
    ClassID: "Клас",
    SchoolPeriodID: "Період",
    SchoolYearID: "Навчальний рік",
    DisciplineID: "Предмет",
    SourceID: "Джерело",
    WeekDay: "Тиждень",
    TimeTypeID: "Тип періоду",
    SelectedTimeID: "Період",
  };
  for (const form of filters) {
    if (form === model.weekFilter) continue;
    const values = defaultValues(form),
      row = el("div", undefined, "filter-row");
    for (const field of form.fields) {
      if (exclude.includes(field.name) || field.type !== "select") continue;
      if (field.options.length < 2) continue;
      const label = el(
        "label",
        translated[field.name] || field.label || field.name,
      );
      const select = el("select");
      select.name = field.name;
      select.setAttribute(
        "aria-label",
        translated[field.name] || field.label || field.name,
      );
      for (const o of field.options) {
        const opt = el("option", o.label);
        opt.value = o.value;
        opt.defaultSelected = !!o.selected;
        opt.selected = !!o.selected;
        opt.disabled = !!o.disabled;
        select.append(opt);
      }
      select.addEventListener("change", () =>
        actions.filter(form.id, { ...values, [field.name]: select.value }),
      );
      label.append(select);
      row.append(label);
    }
    if (row.children.length) wrap.append(row);
  }
  return wrap;
}
const daybookStates = new WeakMap();
function weekControl(model, actions) {
  const weekIndex = model.weeks.findIndex(
    (w) => w.value === model.selectedWeek,
  );
  if (model.weekFilter && model.weeks.length) {
    const bar = el("div", undefined, "week-control");
    const change = (week) =>
      actions.diaryWeek
        ? actions.diaryWeek(week)
        : week.personalOnly
          ? actions.personalWeek(week.date)
          : actions.filter(model.weekFilter.id, {
              ...defaultValues(model.weekFilter),
              WeekDay: week.value,
            });
    const prev = button(
      "",
      () => change(model.weeks[weekIndex - 1]),
      "icon-button",
    );
    prev.append(icon("back"));
    prev.setAttribute("aria-label", "Попередній тиждень");
    prev.disabled = weekIndex <= 0;
    const label = el("label", undefined, "week-picker");
    label.append(el("span", "Тиждень", "sr-only"));
    const select = el("select");
    select.setAttribute("aria-label", "Вибрати тиждень");
    select.dataset.read = "true";
    for (const w of model.weeks) {
      const opt = el("option", w.label);
      opt.value = w.value;
      opt.defaultSelected = w.value === model.selectedWeek;
      opt.selected = w.value === model.selectedWeek;
      opt.disabled = !!w.disabled;
      select.append(opt);
    }
    select.addEventListener("change", () =>
      change(model.weeks.find((w) => w.value === select.value)),
    );
    label.append(select);
    const next = button(
      "",
      () => change(model.weeks[weekIndex + 1]),
      "icon-button",
    );
    next.append(icon("next"));
    next.setAttribute("aria-label", "Наступний тиждень");
    next.disabled = weekIndex < 0 || weekIndex >= model.weeks.length - 1;
    bar.append(prev, label, next);
    return bar;
  }
  return null;
}
function weekPages(model) {
  const firstDate = model.days?.find((d) => d.date)?.date;
  const selected =
    model.personalWeek ||
    model.weeks.find((w) => w.value === model.selectedWeek)?.date ||
    (firstDate && weekStart(firstDate)) ||
    "undated";
  const all = new Map(
    model.weeks.filter((w) => w.date && !w.disabled).map((w) => [w.date, w]),
  );
  if (!all.has(selected))
    all.set(selected, {
      date: selected,
      value: model.selectedWeek || selected,
    });
  if (selected && model.personalMeta)
    for (let i = -8; i <= 8; i++) {
      const date = plusDays(selected, i * 7);
      if (!all.has(date))
        all.set(date, { date, value: date, label: date, personalOnly: true });
    }
  const sorted = [...all.values()].sort((a, b) => a.date.localeCompare(b.date));
  const at = sorted.findIndex((w) => w.date === selected);
  return {
    current: selected,
    pages: sorted.slice(Math.max(0, at - 8), at + 9),
  };
}
function dateStrip(model, actions, showWeekends, desired, week, active) {
  const dates = el(
    "div",
    undefined,
    "date-strip" + (active ? "" : " date-preview"),
  );
  dates.setAttribute("aria-label", "Дні тижня");
  const selectedWeekday = desired
    ? Math.min(
        new Date(desired + "T12:00:00Z").getUTCDay() || 7,
        showWeekends ? 7 : 5,
      ) - 1
    : 0;
  const days = active
    ? calendarDays(model, showWeekends, desired)
    : Array.from({ length: showWeekends ? 7 : 5 }, (_, i) => ({
        date: plusDays(week.date, i),
      }));
  if (active) dates.style.setProperty("--day-count", days.length);
  for (const [i, d] of days.entries()) {
    const b = active
      ? button("", () => actions.day(d.date || d.key), "date-button")
      : el("div", undefined, "date-preview-day");
    if (active) b.dataset.day = d.date || d.key;
    if (d.date) {
      b.append(
        el("span", weekday(d.date)),
        el("strong", Number(d.date.slice(-2))),
      );
      if (active) b.setAttribute("aria-label", dateLabel(d.date));
    } else b.append(el("span", d.label));
    const selected = active
      ? (d.date || d.key) === desired
      : i === selectedWeekday;
    b.classList.toggle("selected", selected);
    if (active && selected) {
      dates.dataset.selection = "";
      dates.style.setProperty("--active-day", i);
    }
    if (active) b.setAttribute("aria-pressed", String(selected));
    const today = d.date === todayISO();
    b.classList.toggle("today", today);
    if (today && active) b.setAttribute("aria-current", "date");
    dates.append(b);
  }
  return dates;
}
export function layoutDaybook(root, options) {
  daybookStates.get(root)?.pager.layout(options);
}

function renderDaybook(
  model,
  actions,
  { day: desired, showWeekends = false } = {},
) {
  const root = el("div", undefined, "daybook-view");
  const top = el("div", undefined, "diary-top");
  const toolbar = el("div", undefined, "diary-toolbar");
  top.append(toolbar);
  root.append(top);
  const control = weekControl(model, actions);
  if (control) toolbar.append(control);
  toolbar.append(el("div", undefined, "diary-tools"));
  root.dataset.showWeekends = String(showWeekends);
  const viewport = el("div", undefined, "week-viewport"),
    track = el("div", undefined, "week-track");
  viewport.append(track);
  top.append(viewport);
  const state = { model, actions, showWeekends };
  daybookStates.set(root, state);
  state.pager = bindWeekPager(viewport, track, {
    render: (week, active) =>
      dateStrip(
        state.model,
        state.actions,
        state.showWeekends,
        root.dataset.day,
        week,
        active,
      ),
    commit: (week) =>
      state.actions.diaryWeek?.(week, { calendarGesture: true }),
  });
  const meta = el("div", undefined, "diary-meta");
  const heading = el("div", undefined, "day-heading");
  meta.append(heading, el("div", undefined, "diary-updated"));
  top.append(meta);
  const list = el("div", undefined, "lesson-list");
  if (model.sourceUnavailable)
    root.append(
      el(
        "p",
        "Цього тижня показано власні уроки SchoolToday+. School Today не надав цей тиждень у своєму календарі.",
        "muted personal-hint personal-source-hint",
      ),
    );
  root.append(list);
  bindSwipe(list, (direction) => actions.shiftDay(direction));
  updateDaybook(root, model, actions, desired);
  const filters = sourceFilters(model, actions, { exclude: ["WeekDay"] });
  if (filters.children.length)
    root.append(disclosure("Період і клас", filters, "compact-filters"));
  const addPersonalButton = button(
    "Додати урок",
    () => actions.addPersonal(root.dataset.day),
    "personal-add",
  );
  addPersonalButton.prepend(icon("plus"));
  delete addPersonalButton.dataset.read;
  root.append(addPersonalButton);
  return root;
}
export function updateDaybook(root, model, actions, desired) {
  const day = selectedDay(
    {
      days: calendarDays(model, root.dataset.showWeekends === "true", desired),
    },
    desired,
  );
  const dayKey = day?.date || day?.key || "";
  const sameDay = root.dataset.day === dayKey;
  root.dataset.day = dayKey;
  const state = daybookStates.get(root);
  if (state) {
    const before = state.model;
    const previous = weekPages(state.model).current,
      next = weekPages(model).current;
    state.model = model;
    state.actions = actions;
    const offeredChanged =
      before.weeks.length !== model.weeks.length ||
      before.weeks.some((week, index) => {
        const other = model.weeks[index];
        return (
          week.value !== other?.value ||
          week.date !== other?.date ||
          week.disabled !== other?.disabled
        );
      });
    if (
      previous !== next ||
      offeredChanged ||
      before.sourceUnavailable !== model.sourceUnavailable
    ) {
      const control = weekControl(model, actions),
        old = root.querySelector(".week-control");
      if (control) {
        if (old) old.replaceWith(control);
        else root.querySelector(".diary-toolbar").prepend(control);
      }
      root.querySelector(".personal-source-hint")?.remove();
      if (model.sourceUnavailable) {
        const hint = el(
          "p",
          "Цього тижня показано власні уроки SchoolToday+. School Today не надав цей тиждень у своєму календарі.",
          "muted personal-hint personal-source-hint",
        );
        root.querySelector(".lesson-list").before(hint);
      }
    }
    state.pager.update(weekPages(model));
  }
  // A date tap stays immediate even while the native scroller is settling.
  const dateButtons = root.querySelectorAll(".date-button[data-day]");
  for (const [index, b] of dateButtons.entries()) {
    const selected = b.dataset.day === root.dataset.day;
    b.classList.toggle("selected", selected);
    b.setAttribute("aria-pressed", String(selected));
    if (selected) {
      b.parentElement.dataset.selection = "";
      b.parentElement.style.setProperty("--active-day", index);
    }
  }
  const unknownDay =
    !day?.lessons.length &&
    !day?.noLessonsConfirmed &&
    !model.sourceUnavailable;
  const heading = root.querySelector(".day-heading");
  heading.replaceChildren(
    el(
      "span",
      day
        ? `${day.date ? dateLabel(day.date) : day.label}${model.weekLoading || model.weekError || unknownDay ? "" : ` · ${day.lessons.length} уроків`}`
        : "Уроків немає",
    ),
  );
  const list = root.querySelector(".lesson-list");
  const focused = root.ownerDocument.activeElement;
  const focusedLesson =
    sameDay && list.contains(focused) && focused.matches(".lesson-tap")
      ? focused.dataset.lessonKey
      : null;
  list.setAttribute("aria-busy", String(!!model.weekLoading));
  const attachmentSelector =
    ".homework-attachments[data-attachment-key],[data-inline-attachment-key]";
  const attachmentViews = new Map();
  for (const node of list.querySelectorAll(attachmentSelector)) {
    const key = node.dataset.inlineAttachmentKey || node.dataset.attachmentKey;
    if (!attachmentViews.has(key)) attachmentViews.set(key, []);
    attachmentViews.get(key).push(node);
  }
  const cards = (day?.lessons || []).map((lesson) =>
    renderLesson(lesson, actions, {
      date: day.date,
      filters: model.filters,
      legacyHomework: legacyHomework(model),
    }),
  );
  // Personal synchronization must not replace a pressed file button or an
  // expanded/in-flight attachment list. Different dates/task versions never mix.
  for (const card of cards)
    for (const node of card.querySelectorAll(attachmentSelector)) {
      const retained = attachmentViews
        .get(node.dataset.inlineAttachmentKey || node.dataset.attachmentKey)
        ?.shift();
      if (retained) node.replaceWith(retained);
    }
  const selected = list.querySelector(".lesson-tap[aria-current]")?.dataset
    .lessonKey;
  list.replaceChildren(...cards);
  if (selected)
    cards
      .find((card) => card.dataset.lessonKey === selected)
      ?.setAttribute("aria-current", "true");
  if (focusedLesson)
    cards
      .find((card) => card.dataset.lessonKey === focusedLesson)
      ?.focus({ preventScroll: true });
  if (legacyHomework(model))
    list.prepend(
      el(
        "p",
        "Збережені ДЗ потребують оновлення, щоб правильно розділити завдання на поточний і наступний урок. Після підключення вони оновляться автоматично.",
        "muted personal-hint",
      ),
    );
  if (model.weekLoading || model.weekError) {
    const status = el(
      "p",
      model.weekLoading
        ? "Завантажуємо уроки School Today…"
        : "Не вдалося завантажити уроки School Today. Спробуй оновити щоденник.",
      "week-load-status muted",
    );
    status.setAttribute("role", "status");
    list.prepend(status);
    if (model.weekLoading && !day?.lessons.length)
      for (let i = 0; i < 3; i++) {
        const p = el("div", undefined, "week-placeholder");
        p.setAttribute("aria-hidden", "true");
        list.append(p);
      }
  } else if (!day?.lessons.length) {
    if (day?.noLessonsConfirmed) {
      const empty = el("section", undefined, "empty-state diary-empty");
      empty.setAttribute("role", "status");
      const symbol = el("span", undefined, "diary-empty-symbol");
      symbol.append(icon("daybook"));
      empty.append(
        symbol,
        el("h2", "На цей день уроків немає"),
        el("p", "Обери інший день або додай власний урок."),
      );
      list.append(empty);
    } else
      list.append(
        el(
          "p",
          model.sourceUnavailable
            ? "Власних уроків на цю дату немає."
            : "School Today не надав підтверджених даних про заняття на цю дату. Спробуй оновити щоденник.",
          "empty-state",
        ),
      );
  }
}
export function renderLesson(
  lesson,
  actions,
  { detail = false, date, filters, legacyHomework: legacy = false } = {},
) {
  const card = el("article", undefined, "lesson-card");
  card.dataset.lessonKey = lesson.key;
  const feedback = detail && el("p", "", "lesson-feedback");
  const destination = (kind, control) => async () => {
    if (card.hasAttribute("aria-busy")) return;
    if (!actions.lessonDestination)
      return actions.resource(
        kind === "materials" ? lesson.details.id : lesson.answer.id,
      );
    card.setAttribute("aria-busy", "true");
    control.setAttribute("aria-busy", "true");
    feedback.textContent = "";
    try {
      await actions.lessonDestination(lesson, kind);
      feedback.textContent = "";
    } catch {
      feedback.textContent =
        kind === "teacher"
          ? "Не вдалося відкрити список одержувачів. Спробуй ще раз."
          : "Не вдалося завантажити матеріали. Спробуй ще раз.";
    } finally {
      card.removeAttribute("aria-busy");
      control.removeAttribute("aria-busy");
    }
  };
  if (detail)
    card.append(
      el(
        "p",
        [
          lesson.number
            ? "Урок " + lesson.number.replace(/урок/iu, "").trim()
            : "",
          lesson.start
            ? lesson.start +
              (lesson.end && lesson.end !== lesson.start
                ? "–" + lesson.end
                : "")
            : "",
          /^\d{4}-\d{2}-\d{2}$/.test(date) ? dateLabel(date) : "",
        ]
          .filter(Boolean)
          .join(" · "),
        "lesson-detail-meta",
      ),
    );
  if (detail && lesson.teacher) {
    const teacher = el("div", undefined, "lesson-detail-teacher");
    if (!lesson.personal && actions.lessonDestination) {
      const contact = button(lesson.teacher, null, "lesson-contact");
      contact.setAttribute("aria-label", "Написати вчителю");
      contact.title = "Написати вчителю";
      contact.append(icon("message"));
      contact.addEventListener("click", destination("teacher", contact));
      delete contact.dataset.read;
      teacher.append(contact);
    } else teacher.textContent = lesson.teacher;
    card.append(teacher);
  }
  if (lesson.personal) card.classList.add("personal-card");
  if (!detail) {
    card.classList.add("lesson-tap");
    card.tabIndex = 0;
    card.setAttribute("role", "group");
    card.setAttribute("aria-haspopup", "dialog");
    card.setAttribute("aria-label", `${lesson.subject}. Відкрити урок`);
    card.addEventListener("click", (event) => {
      if (event.target.closest("a,button,summary,audio,video")) return;
      actions.lesson(lesson.key);
    });
    card.addEventListener("keydown", (e) => {
      if (e.target !== card) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        actions.lesson(lesson.key);
      }
    });
  }
  const head = el("div", undefined, "lesson-heading");
  const subject = el("div", undefined, "lesson-subject");
  if (lesson.number)
    subject.append(
      el("span", lesson.number.replace(/\s*урок\w*/i, ""), "lesson-number"),
    );
  subject.append(el("h3", lesson.subject));
  const primary = el("div", undefined, "lesson-primary");
  primary.append(subject);
  head.append(primary);
  const right = el("div", undefined, "lesson-right");
  const assessments =
    lesson.assessments ||
    (lesson.marks || []).map((value) => ({
      value,
      type: "",
      typeKnown: false,
    }));
  const attendance = attendanceBadge(lesson.attendance);
  if (assessments.length || attendance) {
    const grades = el("div", undefined, "lesson-grades");
    grades.setAttribute(
      "aria-label",
      attendance ? "Оцінки та відвідуваність" : "Оцінки за урок",
    );
    for (const grade of assessments) {
      const item = el(
        "div",
        undefined,
        "lesson-grade-item " +
          (grade.typeKnown === false
            ? "assessment-neutral"
            : assessmentTone(grade.type)),
      );
      item.append(
        gradeBadge(
          grade,
          !detail && actions.grade
            ? () => actions.grade(lessonGradeLink(lesson, grade, date, filters))
            : undefined,
        ),
      );
      if (detail && grade.type)
        item.append(el("span", grade.type, "lesson-assessment-type"));
      grades.append(item);
    }
    if (attendance) grades.append(attendance);
    right.append(grades);
  }
  const secondary = el("div", undefined, "lesson-secondary");
  if (lesson.start)
    secondary.append(
      el(
        "span",
        lesson.start +
          (lesson.end && lesson.end !== lesson.start ? "–" + lesson.end : ""),
        "lesson-time",
      ),
    );
  if (!detail && lesson.teacher)
    secondary.append(el("p", lesson.teacher, "lesson-teacher"));
  if (right.children.length) head.append(right);
  if (!detail || right.children.length) card.append(head);
  if (!detail && secondary.children.length) card.append(secondary);
  if (content(lesson.topic)) {
    const topic = el("div", undefined, "lesson-topic");
    topic.append(
      el("span", lesson.personal ? "Нотатки" : "Тема", "field-caption"),
      render(lesson.topic, actions, { fileAttachments: detail }),
    );
    card.append(topic);
  }
  const showNext = actions.showNextHomework?.() !== false;
  const homeworkLesson =
    legacy && !lesson.personal && !lesson.homeworkAssignments
      ? {
          ...lesson,
          homeworkAssignments: [
            {
              direction: "unknown",
              homework: lesson.homework,
              homeworkAttachments: lesson.homeworkAttachments,
              homeworkRef: null,
            },
          ],
        }
      : lesson;
  const parts = homeworkParts(homeworkLesson, showNext).filter(
    (part) => content(part.homework) || part.homeworkAttachments?.length,
  );
  if (parts.length) {
    const homework = el("div", undefined, "lesson-homework");
    homework.setAttribute("aria-label", "Домашнє завдання");
    const split = parts.length > 1;
    if (split) homework.classList.add("homework-split");
    for (const part of parts) {
      const block = split ? el("div", undefined, "homework-part") : homework;
      block.dataset.homeworkDirection = part.direction;
      block.hidden = !homeworkHasText(part.homework);
      const attachmentKey = homeworkAttachmentKey(part, date);
      const heading = el("h4");
      if (showNext && !lesson.personal && part.direction !== "unknown") {
        heading.className = "homework-direction";
        heading.append(
          icon(part.direction === "next" ? "next" : "back"),
          el(
            "span",
            part.direction === "next"
              ? "ДЗ на наступний урок"
              : "ДЗ на поточний урок",
          ),
        );
      } else
        heading.textContent =
          legacy && part.direction === "unknown"
            ? "Збережене домашнє завдання"
            : "Домашнє завдання";
      block.append(
        heading,
        render(
          {
            ...part.homework,
            tree: trimHomeworkStart(part.homework.tree || []),
          },
          actions,
          { attachments: "hidden", attachmentKey },
        ),
      );
      if (actions.homeworkAttachments)
        block.append(
          actions.homeworkAttachments(part, attachmentKey, {
            detail,
            open: () => actions.lesson(lesson.key),
          }),
        );
      if (part.homeworkRef && actions.toggleHomework) {
        const toggle = el("button", undefined, "homework-toggle");
        toggle.type = "button";
        toggle.dataset.read = "true";
        toggle.homeworkRef = part.homeworkRef;
        toggle.homeworkDirection = part.direction;
        toggle.append(icon("check"));
        toggle.addEventListener("click", (event) => {
          event.stopPropagation();
          actions.toggleHomework(toggle.homeworkRef);
        });
        toggle.addEventListener("keydown", (event) => event.stopPropagation());
        block.append(toggle);
      }
      if (split) homework.append(block);
    }
    if (split)
      homework.hidden = parts.every((part) => !homeworkHasText(part.homework));
    card.append(homework);
    refreshHomeworkUI(card, actions);
  }
  const foot = el("div", undefined, "lesson-footer");
  if (lesson.hasAnswer) {
    const status = el("span", undefined, "answer-status");
    status.append(icon("check"), el("span", "Є відповідь"));
    foot.append(status);
  }
  if (foot.children.length) card.append(foot);
  if (detail)
    for (const grade of assessments) {
      if (grade.comment || grade.description) {
        const note = el("div", undefined, "lesson-grade-note");
        note.append(el("h4", `${grade.type || "Оцінка"} · ${grade.value}`));
        if (grade.description) note.append(el("p", grade.description));
        if (grade.comment) note.append(el("p", grade.comment));
        card.append(note);
      }
    }
  if (!detail) {
    // Attachment names stay readable; their controls live in the lesson panel.
    for (const n of card.querySelectorAll(
      "button:not(.grade-link):not(.homework-toggle),a,summary",
    )) {
      if (!n.closest(".lesson-homework"))
        n.replaceWith(el("span", n.textContent, "attachment-label"));
    }
    for (const n of card.querySelectorAll("audio,video"))
      n.removeAttribute("controls");
    return card;
  }
  const links = el("div", undefined, "lesson-actions");
  if (lesson.personal) {
    if (lesson.personal.weekly)
      card.append(el("p", "Повторюється щотижня", "muted personal-repeat"));
    links.classList.add("personal-actions");
    for (const [label, mode, glyph] of [
      [
        lesson.personal.homework ? "Редагувати ДЗ" : "Додати ДЗ",
        "homework",
        "file",
      ],
      ["Редагувати урок", "edit", "edit"],
      ["Видалити урок", "delete", "trash"],
    ]) {
      const b = button(
        label,
        () => actions.editPersonal(lesson.personal, mode),
        "personal-pill" + (mode === "delete" ? " danger-text" : ""),
      );
      b.prepend(icon(glyph));
      delete b.dataset.read;
      links.append(b);
    }
  }
  if (lesson.answer) {
    const reply = button(
      lesson.hasAnswer ? "Переглянути відповідь" : "Відповісти",
      null,
      "text-button lesson-answer",
    );
    reply.addEventListener("click", destination("answer", reply));
    links.append(reply);
  }
  if (lesson.details) {
    const details = button(
      "Деталі уроку",
      null,
      "text-button lesson-materials",
    );
    details.addEventListener("click", destination("materials", details));
    links.append(details);
  }
  if (links.children.length) card.append(links);
  feedback.setAttribute("role", "status");
  card.append(feedback);
  return card;
}
function renderPerformance(model, actions, { subject: key } = {}) {
  const root = el("div", undefined, "performance-view");
  root.append(sourceFilters(model, actions));
  const subject = model.subjects.find((s) => s.key === key);
  const master = el("div", undefined, "subject-master");
  root.append(master);
  if (subject) master.classList.add("wide-only");
  function mountSubjects() {
    if (master.childElementCount) return;
    const header = el("div", undefined, "list-caption");
    header.append(el("span", "Предмет"), el("span", "Середній бал"));
    master.append(header);
    const list = el("div", undefined, "subject-list");
    for (const s of subjectsWithMarksFirst(model.subjects)) {
      const b = button("", () => actions.subject(s.key), "subject-row");
      if (s === subject) b.setAttribute("aria-current", "true");
      b.append(
        el("span", s.name),
        el("strong", s.average || "—", "subject-average"),
        icon("next"),
      );
      list.append(b);
    }
    master.append(list);
    if (!model.subjects.length)
      master.append(el("p", "Предметів за цей період немає.", "empty-state"));
  }
  if (!subject) {
    mountSubjects();
    // Build the overview only on wide screens, from this exact period.
    root.mountWide = () => {
      if (root.querySelector(".marks-overview")) return;
      const overview = el("section", undefined, "marks-overview");
      const marked = model.subjects.filter((s) => s.entries.length);
      const total = marked.reduce((n, s) => n + s.entries.length, 0);
      const heading = el("header");
      heading.append(el("h2", "Огляд успішності"));
      if (model.periodLabel)
        heading.append(el("p", model.periodLabel, "muted"));
      overview.append(heading);
      const metrics = el("div", undefined, "marks-metrics");
      for (const [label, value] of [
        ["Оцінок", total],
        ["Предметів з оцінками", marked.length],
        ["Усього предметів", model.subjects.length],
      ]) {
        const block = el("div");
        block.append(el("strong", String(value)), el("span", label));
        metrics.append(block);
      }
      overview.append(metrics);
      if (marked.length) {
        overview.append(el("h3", "Оцінки за предметами", "group-title"));
        const groups = el("div", undefined, "marks-groups");
        for (const s of marked) {
          const row = button("", () => actions.subject(s.key), "marks-group");
          const caption = el("span", s.name);
          const chips = el("span", undefined, "marks-sample");
          for (const grade of s.entries.slice(0, 5))
            chips.append(gradeBadge(grade));
          if (s.entries.length > 5)
            chips.append(el("small", "+" + (s.entries.length - 5)));
          row.append(caption, chips, icon("next"));
          groups.append(row);
        }
        overview.append(groups);
      } else
        overview.append(
          el("p", "За цей період оцінок ще немає.", "empty-state"),
        );
      root.append(overview);
    };
  } else {
    root.mountWide = mountSubjects;
    const detail = el("div", undefined, "subject-detail");
    root.append(detail);

    const summary = el("div", undefined, "subject-summary");
    const avg = el("div", undefined, "average-line");
    const caption = el("div", undefined, "average-caption");
    caption.append(el("span", "Середній бал"));
    if (model.periodLabel) caption.append(el("p", model.periodLabel, "muted"));
    avg.append(caption, el("strong", subject.average || "—"));
    summary.append(avg);
    detail.append(summary);
    if (!subject.entries.length)
      detail.append(el("p", "За цей період оцінок ще немає.", "empty-state"));
    const grades = el("div", undefined, "grade-list");
    for (const grade of subject.entries) {
      const row = el("article", undefined, "grade-entry");
      row.dataset.gradeKey = grade.key;
      row.append(gradeBadge(grade));
      const copy = el("div", undefined, "grade-copy");
      const meta = el("div", undefined, "grade-meta");
      if (grade.date) meta.append(el("p", grade.date, "grade-date"));
      if (grade.type)
        meta.append(
          el("p", grade.type, "grade-type " + assessmentTone(grade.type)),
        );
      copy.append(meta);
      if (grade.topic) copy.append(el("p", grade.topic, "grade-topic"));
      if (!grade.type && grade.label !== grade.value)
        copy.append(el("p", grade.label, "grade-description"));
      if (grade.comment) copy.append(el("p", grade.comment, "grade-comment"));
      if (grade.characteristics)
        copy.append(
          render({ kind: "records", data: grade.characteristics }, actions),
        );
      row.append(copy);
      grades.append(row);
    }
    if (grades.children.length) {
      // The glass can sample a long card one row at a time.
      grades.firstElementChild.dataset.gradeStart = "";
      grades.lastElementChild.dataset.gradeEnd = "";
      detail.append(grades);
    }
  }
  return root;
}
function settingsRow(label, value) {
  const r = el("div", undefined, "setting-row");
  r.append(el("span", label), el("span", value, "setting-value"));
  return r;
}
function renderProfile(model, actions, { session, accountClass } = {}) {
  const root = el("div", undefined, "profile-view"),
    card = el("div", undefined, "profile-identity");
  const photo = profilePhotoControls(root, model, actions);
  const avatar = el("span", initials(model.name), "avatar avatar-letter");
  avatar.setAttribute("aria-hidden", "true");
  card.append(avatar);
  if (model.avatar && actions.image) {
    const image = el("img");
    image.alt = "";
    image.className = "avatar";
    image.onload = () => {
      const view = button(
        "",
        () => photo.view(view, image),
        "profile-avatar-button",
      );
      view.setAttribute("aria-label", "Переглянути фото профілю");
      view.append(image);
      avatar.replaceWith(view);
    };
    actions
      .image(model.avatar)
      .then((url) => {
        if (url) image.src = url;
      })
      .catch(() => {});
  }
  const copy = el("div");
  copy.append(el("h2", model.name || "Профіль"));
  const school = [model.className || accountClass, model.school]
    .filter(Boolean)
    .join(" · ");
  if (school) copy.append(el("p", school, "muted"));
  card.append(copy);
  root.append(card);
  if (model.photo)
    root.append(button("Змінити фото", photo.choose, "text-button"));
  root.append(el("h2", "SchoolToday+", "group-title"));
  const settings = el("div", undefined, "menu-list");
  const appSettings = button(
    "",
    () => actions.settings("settings"),
    "menu-row",
  );
  appSettings.append(el("span", "Налаштування SchoolToday+"), icon("next"));
  settings.append(
    appSettings,
    settingsRow(
      "Збереження сесії",
      session?.remember ? "Увімкнено" : "На цей вхід",
    ),
  );
  if (["owner", "admin"].includes(session?.admin?.role)) {
    const admin = button("", () => actions.admin(), "menu-row");
    admin.append(el("span", "Адмінпанель"), icon("next"));
    settings.append(admin);
  }
  if (session?.authenticated) {
    const laboratory = button("", () => actions.laboratory(), "menu-row");
    laboratory.append(
      icon("laboratory"),
      el("span", "Лабораторія"),
      icon("next"),
    );
    settings.append(laboratory);
  }
  root.append(settings);
  const local = el("div", undefined, "menu-list profile-local");
  local.append(
    button(
      "Вийти з SchoolToday+",
      () => actions.logout(),
      "menu-row danger-text",
    ),
  );
  root.append(local);
  const information = profileInformation(model, actions, { accountClass });
  if (information)
    root.append(
      disclosure("Додаткова інформація", () => information, "profile-details"),
    );
  return root;
}
let otherRenderer, otherLoading;
function loadOtherRenderer() {
  if (!otherLoading)
    otherLoading = import("./other.js")
      .then((module) => {
        otherRenderer = module.renderOtherSection;
        return otherRenderer;
      })
      .catch((error) => {
        otherLoading = null;
        throw error;
      });
  return otherLoading;
}
function renderSecondary(model, actions, options) {
  if (otherRenderer)
    return otherRenderer(model, actions, options) || render(model, actions);
  const root = el("div", undefined, "other-entry");
  root.setAttribute("aria-busy", "true");
  root.append(el("p", "Відкриваємо розділ…", "muted"));
  const prepare = () =>
    loadOtherRenderer()
      .then((renderer) => {
        root.replaceChildren(
          renderer(model, actions, options) || render(model, actions),
        );
        root.mountOther?.();
        root.removeAttribute("aria-busy");
      })
      .catch(() => {
        root.removeAttribute("aria-busy");
        root.replaceChildren(
          el(
            "p",
            "Не вдалося завантажити оформлення розділу. Перевір з’єднання.",
          ),
          button("Спробувати ще", prepare),
        );
      });
  root.mountOther = () => root.firstElementChild?.mountOther?.();
  prepare();
  return root;
}
function lessonMaterials(model, actions) {
  const page = el("article", undefined, "lesson-reader");
  const { title, fullscreen } = model.lessonMaterial;
  const header = el("header");
  header.append(el("h2", title || "Матеріали уроку"));
  page.append(header);
  const content = render(model, actions, { attachments: true });
  if (
    !content.textContent.trim() &&
    !content.querySelector("img,button,video,audio,table")
  ) {
    page.append(el("p", "Додаткових матеріалів немає.", "muted"));
    return page;
  }
  page.append(content);
  if (fullscreen) {
    const expand = button(
      "На весь екран",
      () => {
        const dialog = el(
          "dialog",
          undefined,
          "attachment-viewer material-reader",
        );
        const bar = el("header", undefined, "attachment-viewer-header");
        bar.append(
          el("strong", title || "Матеріали уроку"),
          button("Згорнути", () => dialog.close(), "text-button"),
        );
        dialog.setAttribute("aria-label", "Матеріали уроку");
        const scroll = window.scrollY;
        dialog.append(bar, content);
        page.append(dialog);
        const close = () => dialog.close();
        window.addEventListener("popstate", close, { once: true });
        dialog.addEventListener(
          "close",
          () => {
            window.removeEventListener("popstate", close);
            page.append(content);
            dialog.remove();
            content.scrollTop = 0;
            if (page.isConnected) {
              expand.focus({ preventScroll: true });
              window.scrollTo({ top: scroll, behavior: "instant" });
            }
          },
          { once: true },
        );
        dialog.showModal();
      },
      "text-button",
    );
    header.append(expand);
  }
  return page;
}

function assignmentGallery(content, model, actions, extra = []) {
  if (!actions.attachment) return;
  const files = new Map();
  for (const file of [...inlineAttachments({ homework: model }), ...extra])
    if (!file.answerFileId && !files.has(fileKey(file)))
      files.set(fileKey(file), file);
  if (!files.size) return;
  const list = el("div", undefined, "homework-file-list attachment-grid");
  const group = [...files.values()];
  for (const file of group) {
    const node = actions.attachment(file, group);
    list.append(node);
    node.prepareThumbnail?.(85, "detail");
  }
  content.append(list);
}

export function renderMobile(model, actions, options = {}) {
  if (model.kind === "document" && model.lessonMaterial)
    return lessonMaterials(model, actions);
  if (
    model.kind === "document" &&
    (options.context === "answer" || model.homeworkAnswer)
  ) {
    const page = el("article", undefined, "answer-screen");
    const content = render(model, actions, {
      answer: true,
      fileAttachments: true,
    });
    const editors = Array.from(content.querySelectorAll(".answer-editor"));
    if (editors.length === 1) {
      const previews = new Map(
        Array.from(
          content.querySelectorAll("[data-answer-file-id]"),
          (node) => [node.dataset.answerFileId, node],
        ),
      );
      for (const row of editors[0].querySelectorAll(".answer-saved-item")) {
        const preview = previews.get(row.querySelector("input").value);
        if (preview) row.firstElementChild.replaceWith(preview);
      }
    }
    for (const editor of editors) editor.remove();
    assignmentGallery(content, model, actions, options.assignmentFiles);
    const caption = el("header", undefined, "answer-caption");
    caption.append(
      icon("daybook"),
      el("strong", options.answerSubject || "Домашнє завдання"),
    );
    page.append(caption);
    if (
      content.textContent.trim() ||
      content.querySelector("img,button,video,audio")
    )
      page.append(content);
    if (editors.length) page.append(...editors);
    else
      page.append(el("p", "Перегляд без редагування", "muted answer-readonly"));
    return page;
  }
  if (model.kind === "laboratory") return renderLaboratory();
  if (model.kind === "admin") return renderAdmin();
  if (model.kind === "settings" || model.kind?.startsWith("settings-"))
    return renderSettings(model.kind, actions);
  if (model.kind === "daybook") return renderDaybook(model, actions, options);
  if (model.kind === "performance")
    return renderPerformance(model, actions, options);
  if (model.kind === "profile") return renderProfile(model, actions, options);
  if (model.kind === "profile-contacts")
    return renderProfileContacts(model, actions);
  if (model.kind === "other") {
    loadOtherRenderer().catch(() => {});
    return renderOther(options.session?.sections, actions);
  }
  return renderSecondary(model, actions, options);
}
export { labels };
