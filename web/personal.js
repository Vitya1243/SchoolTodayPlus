import { importantConfirmationsEnabled } from "./confirmation-preference.js";
import { el, button, icon, todayISO, dateLabel } from "./ui.js";
import {
  savePersonal,
  getPersonal,
  saveCompletionQueue,
  getCompletionQueue,
} from "./offline.js";
import { lessonPreview } from "./settings.js";
import { settingIcon, settingSwitch } from "./settings-controls.js";
import { pageOffset, restorePage } from "./experience.js";
import { validDate, weekStart, occurrence } from "./personal-model.js";
let cacheScope = null,
  state = null,
  loadedAt = 0;
let pendingPersonal = null;
let personalGeneration = 0;
let completionQueue = {},
  completionScope = null,
  completionFlush = null;
let completionWrites = Promise.resolve();
function completionChanged(scope) {
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new window.CustomEvent("vtoday-homework-change", { detail: { scope } }),
    );
}
function persistCompletions(scope) {
  const snapshot = structuredClone(completionQueue),
    generation = personalGeneration;
  const write = completionWrites
    .catch(() => {})
    .then(() => {
      if (generation === personalGeneration && completionScope === scope)
        return saveCompletionQueue(scope, snapshot);
    });
  completionWrites = write;
  return write;
}
export function homeworkState(scope, ref) {
  if (!ref) return { done: false, pending: false };
  const pending =
    completionScope === scope ? completionQueue[ref.key] : undefined;
  return {
    done:
      pending?.data.version === ref.version
        ? pending.data.done
        : peekPersonal(scope)?.completions?.[ref.key]?.version === ref.version,
    pending: pending?.data.version === ref.version,
  };
}
export async function flushHomework(api, scope) {
  if (completionScope !== scope || !navigator.onLine) return;
  if (completionFlush?.scope === scope) return completionFlush.promise;
  const generation = personalGeneration;
  const active = () =>
    generation === personalGeneration && completionScope === scope;
  const promise = (async () => {
    while (active() && navigator.onLine) {
      const operation = Object.values(completionQueue)[0];
      if (!operation) return;
      let value;
      try {
        value = await api("/api/personal", { method: "POST", data: operation });
      } catch (e) {
        // A disconnected or rate-limited write stays queued with its stable
        // operation ID. A retry cannot duplicate a committed server write.
        if (
          !active() ||
          e.network ||
          [
            "personal-rate-limited",
            "personal-storage-unavailable",
            "cloud-state-unavailable",
            "cloud-rate-limited",
          ].includes(e.code)
        )
          return;
        if (
          completionQueue[operation.data.key]?.operationId ===
          operation.operationId
        )
          delete completionQueue[operation.data.key];
        await persistCompletions(scope);
        completionChanged(scope);
        throw e;
      }
      if (!active()) return;
      await rememberPersonal(scope, value);
      if (
        completionQueue[operation.data.key]?.operationId ===
        operation.operationId
      )
        delete completionQueue[operation.data.key];
      await persistCompletions(scope);
      completionChanged(scope);
    }
  })();
  completionFlush = { scope, promise };
  try {
    return await promise;
  } finally {
    if (completionFlush?.promise === promise) completionFlush = null;
  }
}
export async function toggleHomework(api, scope, ref) {
  const snapshot = peekPersonal(scope);
  if (cacheScope && cacheScope !== scope) return;
  cacheScope = scope;
  if (snapshot?.available === false || snapshot?.requiresLogin)
    throw {
      code: snapshot?.requiresLogin
        ? "personal-login-required"
        : "personal-unavailable",
    };
  const previous = completionQueue[ref.key];
  if (!previous && Object.keys(completionQueue).length >= 200)
    throw { code: "personal-storage-limit" };
  const operationId = crypto.randomUUID();
  completionScope = scope;
  completionQueue[ref.key] = {
    action: "completion",
    id: operationId,
    operationId,
    revision: snapshot?.revision ?? 0,
    data: { ...ref, done: !homeworkState(scope, ref).done },
  };
  completionChanged(scope);
  try {
    await persistCompletions(scope);
  } catch (e) {
    if (completionQueue[ref.key]?.operationId === operationId) {
      if (previous) completionQueue[ref.key] = previous;
      else delete completionQueue[ref.key];
      completionChanged(scope);
    }
    throw e;
  }
  return flushHomework(api, scope);
}
export function peekPersonal(scope) {
  return cacheScope === scope ? state : null;
}
export function resetPersonal() {
  personalGeneration++;
  document.getElementById("personal-editor")?.close();
  cacheScope = null;
  state = null;
  loadedAt = 0;
  pendingPersonal = null;
  completionQueue = {};
  completionScope = null;
  completionFlush = null;
}
export async function primePersonal(scope) {
  const generation = personalGeneration;
  const [value, queue] = await Promise.all([
    getPersonal(scope).catch(() => null),
    getCompletionQueue(scope).catch(() => ({})),
  ]);
  if (generation !== personalGeneration) return;
  if (cacheScope && cacheScope !== scope) return;
  if (completionScope !== scope) {
    completionScope = scope;
    completionQueue = queue;
  }
  if (!state && value) {
    cacheScope = scope;
    state = value;
  }
}
export async function rememberPersonal(scope, value) {
  if (
    cacheScope === scope &&
    typeof state?.revision === "number" &&
    typeof value?.revision === "number" &&
    value.revision < state.revision
  )
    return state;
  cacheScope = scope;
  state = value;
  loadedAt = Date.now();
  savePersonal(scope, value).catch(() => {});
  completionChanged(scope);
  return value;
}
export async function loadPersonal(
  api,
  scope,
  { force = false, background = false, requireFresh = false } = {},
) {
  if (cacheScope !== scope) {
    cacheScope = scope;
    state = null;
    loadedAt = 0;
  }
  if (!force && !requireFresh && state && Date.now() - loadedAt < 30_000)
    return state;
  const generation = personalGeneration;
  const active = () =>
    generation === personalGeneration && cacheScope === scope;
  // Share the network request, never the diary's offline fallback with a writer.
  if (pendingPersonal?.scope !== scope) {
    const promise = (async () => {
      const value = await api("/api/personal", { background });
      return active() ? rememberPersonal(scope, value) : value;
    })();
    pendingPersonal = { scope, promise };
  }
  const { promise } = pendingPersonal;
  try {
    return await promise;
  } catch (error) {
    if (!requireFresh && error.network && active()) {
      const value = state || (await getPersonal(scope));
      if (value && active()) {
        state ||= value;
        return state;
      }
    }
    throw error;
  } finally {
    if (pendingPersonal?.promise === promise) pendingPersonal = null;
  }
}
export function personalWeekModel(template, date) {
  return {
    ...template,
    kind: "daybook",
    title: "Щоденник",
    days: [],
    weeks: template.weeks || [],
    personalWeek: weekStart(date),
    personalMeta: undefined,
    selectedWeek: weekStart(date),
    sourceUnavailable: true,
  };
}
const errors = {
  "personal-rate-limited":
    "Забагато змін за короткий час. Зачекай і спробуй пізніше (до 120 збережень на день для акаунта).",
  "personal-conflict":
    "Записи змінилися на іншому пристрої. Форму збережено. Перевір дані й натисни збереження ще раз.",
  "personal-invalid-time": "Перевір час: завершення має бути пізніше початку.",
  "personal-date-before-occurrence":
    "Нова дата має бути не раніше вибраного заняття.",
  "personal-storage-limit": "Досягнуто ліміту власних записів.",
  "personal-lesson-not-found":
    "Цей урок уже змінено або видалено на іншому пристрої. Закрий форму й онови щоденник.",
};
function personalPreview(body, hint, editingSeries, values) {
  const preview = el("aside", undefined, "personal-preview");
  const sample = lessonPreview();
  sample.querySelector(".pref-mark").remove();
  const task = sample.querySelector(".lesson-homework");
  task.querySelector("h4").textContent = "Домашнє завдання";
  const topic = el("p", undefined, "lesson-secondary personal-topic");
  task.before(topic);
  const label = el("h3", undefined, "pref-title");
  preview.append(label, sample);
  body.append(preview);
  const subject = sample.querySelector("h3"),
    time = sample.querySelector(".lesson-time"),
    homework = task.querySelector("p");
  const recurrence = el("span", "ДЗ стосується тільки вибраної дати.");
  hint.append(
    editingSeries
      ? "Зміни діятимуть із цього заняття."
      : "Лише в SchoolToday+.",
    recurrence,
  );
  const update = (n, text) => {
    if (n.textContent !== text) n.textContent = text;
  };
  return () => {
    const data = values();
    const day = validDate(data.date) ? dateLabel(data.date) : "";
    update(label, day ? "У щоденнику · " + day : "У щоденнику");
    update(subject, data.title.trim() || "Власний урок");
    update(
      time,
      [data.start, data.end].filter(Boolean).join("–") +
        (data.weekly ? " · щотижня" : ""),
    );
    update(topic, data.notes.trim().slice(0, 250));
    update(homework, data.homework.trim().slice(0, 250));
    if (task.hidden !== !homework.textContent)
      task.hidden = !homework.textContent;
    if (recurrence.getAttribute("aria-hidden") !== String(!data.weekly))
      recurrence.setAttribute("aria-hidden", String(!data.weekly));
  };
}

function personalFields({ form, body, inputs, mode, original, action }) {
  const when = original.date,
    deleting = mode === "delete",
    taskOnly = mode === "homework";
  const fields = {};
  function field(group, name, label, type, max, placeholder) {
    const row = el("label", undefined, "personal-field");
    const caption = el("span", label);
    const input = el(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") input.type = type;
    else input.rows = taskOnly ? 6 : 2;
    input.name = name;
    input.value = original[name] || "";
    if (max) input.maxLength = max;
    if (placeholder) input.placeholder = placeholder;
    fields[name] = input;
    row.append(caption, input);
    group.append(row);
    return input;
  }
  const values = () =>
    Object.fromEntries(
      Object.entries(fields).map(([key, n]) => [
        key,
        key === "weekly" ? n.checked : n.value,
      ]),
    );
  if (!deleting && !taskOnly) {
    const identity = el("div", undefined, "personal-group personal-identity");
    identity.append(settingIcon("daybook", "blue"));
    field(
      identity,
      "title",
      "Назва уроку",
      "text",
      120,
      "Наприклад, англійська",
    ).required = true;
    const schedule = el("div", undefined, "personal-group personal-schedule");
    const day = field(schedule, "date", "Дата", "date");
    day.parentElement.prepend(settingIcon("calendar", "coral"));
    day.required = true;
    day.min = mode === "edit" ? when : "2000-01-01";
    day.max = "2099-12-31";
    const times = el("div", undefined, "personal-times");
    times.append(settingIcon("clock", "violet"));
    const start = field(times, "start", "Початок", "time"),
      end = field(times, "end", "Кінець", "time");
    start.required = true;
    // Moving the start preserves duration until the end is explicitly edited.
    let previous = start.value,
      follow = mode === "create";
    const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    end.addEventListener("input", () => {
      follow = false;
    });
    start.addEventListener("input", () => {
      if (!start.value) return;
      if (follow && end.value && previous) {
        const next =
          minutes(start.value) + minutes(end.value) - minutes(previous);
        end.value =
          next < 1440
            ? String(Math.floor(next / 60)).padStart(2, "0") +
              ":" +
              String(next % 60).padStart(2, "0")
            : "";
      }
      previous = start.value;
    });
    // Keep native pickers, but centre their displayed values independently
    // of the internal iOS controls and their locale-specific baseline.
    const dateFormat = new Intl.DateTimeFormat("uk-UA", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    for (const input of [day, start, end]) {
      const holder = el("span", undefined, "personal-picker");
      const value = el("span", undefined, "personal-picker-value");
      value.setAttribute("aria-hidden", "true");
      input.replaceWith(holder);
      holder.append(input, value);
      const update = () => {
        const text =
          input === day && input.valueAsDate
            ? dateFormat.format(input.valueAsDate)
            : input.value;
        value.textContent = text || (input === end ? "Не задано" : "—");
        holder.classList.toggle("is-empty", !text);
      };
      update();
      input.addEventListener("input", update);
      input.addEventListener("change", update);
      if (input === end) start.addEventListener("input", update);
    }
    const weekly = settingSwitch("weekly", "Щотижня", original.weekly);
    fields.weekly = weekly.control;
    weekly.row.prepend(settingIcon("refresh", "green"));
    schedule.append(times, weekly.row);
    const notes = el("div", undefined, "personal-group personal-copy");
    field(
      notes,
      "homework",
      "Домашнє завдання",
      "textarea",
      12000,
      "Що потрібно зробити?",
    );
    const toggle = action("Нотатки", toggleNotes, "personal-notes-toggle");
    toggle.append(icon("down"));
    toggle.setAttribute("aria-expanded", "false");
    notes.append(toggle);
    const note = field(
      notes,
      "notes",
      "Нотатки",
      "textarea",
      4000,
      "Тема, місце або посилання",
    );
    const section = el("div", undefined, "personal-notes-fold");
    section.id = "personal-notes";
    section.append(note.parentElement);
    notes.append(section);
    note.setAttribute("aria-label", "Нотатки");
    section.inert = true;
    toggle.setAttribute("aria-controls", section.id);
    const noteState = () =>
      toggle.classList.toggle("has-note", !!note.value.trim());
    noteState();
    note.addEventListener("input", noteState);
    function toggleNotes() {
      const open = section.inert;
      section.inert = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (!open) return;
      // Reveal inside the scrollport only. Never scroll the underlying diary.
      const bottom =
        section.getBoundingClientRect().top + note.offsetHeight + 12;
      const overflow = bottom - body.getBoundingClientRect().bottom + 8;
      if (overflow > 0)
        body.scrollBy({
          top: overflow,
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
        });
    }
    const hint = el("p", undefined, "personal-hint");
    inputs.append(identity, schedule, notes, hint);
    const refreshPreview = personalPreview(
      body,
      hint,
      mode === "edit" && original.weekly,
      values,
    );
    refreshPreview();
    form.addEventListener("input", () => {
      fields.title.setCustomValidity("");
      end.setCustomValidity("");
      refreshPreview();
    });
  } else {
    const summary = el("div", undefined, "personal-summary");
    summary.append(
      settingIcon(deleting ? "trash" : "daybook", deleting ? "coral" : "blue"),
    );
    const details = el("div");
    details.append(
      el("strong", original.title),
      el(
        "p",
        dateLabel(when) +
          " · " +
          [original.start, original.end].filter(Boolean).join("–"),
      ),
    );
    summary.append(details);
    inputs.append(summary);
    if (deleting) {
      inputs.append(
        el(
          "p",
          original.weekly
            ? "Це заняття та всі наступні повторення разом із завданнями буде видалено. Попередні заняття залишаться."
            : "Урок, нотатки та домашнє завдання буде видалено. Цю дію не можна скасувати.",
          "personal-consequence",
        ),
      );
    } else {
      const task = el("div", undefined, "personal-group personal-copy");
      const text = field(
        task,
        "homework",
        "Завдання на цю дату",
        "textarea",
        12000,
        "Що потрібно зробити?",
      );
      inputs.append(task);
      if (original.homework) {
        let backup;
        const clear = action(
          "Видалити ДЗ",
          () => {
            if (backup === undefined) {
              backup = text.value;
              text.value = "";
              clear.textContent = "Відновити ДЗ";
            } else {
              text.value = backup;
              backup = undefined;
              clear.textContent = "Видалити ДЗ";
            }
            text.focus();
          },
          "personal-pill danger-text",
        );
        text.addEventListener("input", () => {
          backup = undefined;
          clear.textContent = "Видалити ДЗ";
        });
        inputs.append(clear);
      }
    }
  }
  return { fields, values };
}

export async function openPersonalEditor({
  api,
  scope,
  date,
  lesson,
  mode = "create",
  onSaved,
  onLogout,
}) {
  const generation = personalGeneration;
  const when = lesson?.date || (validDate(date) ? date : todayISO());
  const id = lesson?.id || crypto.randomUUID();
  const deleting = mode === "delete",
    taskOnly = mode === "homework";
  const full = !deleting && !taskOnly;
  const confirmDelete = importantConfirmationsEnabled(scope);
  const original = lesson || {
    title: "",
    date: when,
    start: "15:00",
    end: "15:45",
    weekly: false,
    notes: "",
    homework: "",
  };
  const dialog = el("dialog", undefined, "personal-editor");
  dialog.id = "personal-editor";
  dialog.dataset.mode = mode;
  const form = el("form", undefined, "settings-view personal-form");
  const header = el("header", undefined, "personal-header");
  const title = {
    create: "Новий урок",
    edit: "Редагувати урок",
    homework: "Домашнє завдання",
    delete: "Видалити урок?",
  }[mode];
  dialog.setAttribute("aria-label", title);
  const action = (label, handler, style = "personal-pill") => {
    const node = button(label, handler, style);
    delete node.dataset.read;
    return node;
  };
  const close = action(
    "",
    requestClose,
    "icon-button glass-control personal-close",
  );
  close.append(icon("close"));
  close.setAttribute("aria-label", "Закрити");
  const heading = el("h2", title);
  heading.tabIndex = -1;
  heading.autofocus = true;
  header.append(heading, close);
  const body = el("div", undefined, "personal-body");
  const inputs = el("div", undefined, "personal-inputs");
  const footer = el("footer", undefined, "personal-footer");
  const notice = el("p", undefined, "personal-notice");
  notice.setAttribute("role", "status");
  const submit = el(
    "button",
    deleting
      ? original.weekly
        ? "Видалити з цієї дати"
        : "Видалити урок"
      : mode === "create"
        ? "Додати урок"
        : "Зберегти",
    "primary-button personal-submit",
  );
  submit.type = "submit";
  submit.disabled = true;
  const retry = action("Повторити", () => sync(!!previousPayload));
  retry.hidden = true;
  const cancel = action("Скасувати", requestClose);
  cancel.hidden = !deleting;
  const status = el("div", undefined, "personal-status");
  status.append(notice, retry);
  footer.append(cancel, submit);
  body.append(inputs);
  form.append(header, body, status, footer);
  dialog.append(form);

  const { fields, values } = personalFields({
    form,
    body,
    inputs,
    mode,
    original,
    action,
  });
  const baseline = JSON.stringify(values());
  let busy = false,
    closing = false,
    committed = false,
    revision,
    previousPayload,
    operationId;
  const active = () =>
    dialog.open &&
    !closing &&
    generation === personalGeneration &&
    cacheScope === scope;
  const discard = el("div", undefined, "personal-discard");
  discard.hidden = true;
  discard.setAttribute("role", "group");
  discard.setAttribute("aria-label", "Відкинути незбережені зміни?");
  const stay = action("Продовжити", () => setDiscard(false, true));
  discard.append(
    stay,
    action("Відкинути зміни", dismiss, "personal-pill danger-text"),
  );
  form.append(discard);
  let previousFocus;
  function setDiscard(show, focus = false) {
    if (show === !discard.hidden || busy || closing) return;
    status.hidden = footer.hidden = show;
    discard.hidden = !show;
    const bar = show ? discard : footer;
    if (!reduced.matches)
      bar.animate(
        [
          { opacity: 0, transform: "translateY(5px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 190, easing: "ease-out" },
      );
    if (focus)
      (show ? stay : previousFocus || close).focus({ preventScroll: true });
  }
  function requestClose() {
    if (busy || closing) return;
    if (!discard.hidden) {
      setDiscard(false, true);
      return;
    }
    if (!committed && JSON.stringify(values()) !== baseline)
      setDiscard(true, true);
    else dismiss();
  }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let entrance;
  function animate(out) {
    if (reduced.matches) return;
    const compact = !matchMedia("(min-width: 600px)").matches;
    // Apply easing to each segment. Global easing used to run through
    // almost all travel before WebKit had painted the first glass frames.
    const offset = compact ? "translateY(34%)" : "translateY(16%)";
    const from = out ? getComputedStyle(dialog).transform : offset;
    const opacity = out ? getComputedStyle(dialog).opacity : 0.12;
    entrance?.forEach((animation) => animation.cancel());
    const move = dialog.animate(
      out
        ? [
            { transform: from },
            { transform: compact ? "translateY(44px)" : "translateY(22px)" },
          ]
        : [
            { transform: offset, easing: "cubic-bezier(.22,.42,.28,1)" },
            { transform: "translateY(-3px)", offset: 0.76, easing: "ease-out" },
            { transform: "translateY(0px)" },
          ],
      out
        ? {
            duration: 215,
            easing: "cubic-bezier(.4,0,.8,.45)",
            fill: "forwards",
          }
        : { duration: 410 },
    );
    const fade = dialog.animate(
      [{ opacity }, { opacity: out ? 0 : 1 }],
      out
        ? {
            duration: 215,
            easing: "cubic-bezier(.4,0,.8,.45)",
            fill: "forwards",
          }
        : { duration: 205, easing: "ease-out" },
    );
    entrance = [move, fade];
    return fade;
  }
  function dismiss() {
    if (closing) return;
    closing = true;
    dialog.classList.add("is-closing");
    const motion = animate(true);
    if (motion)
      motion.finished.then(
        () => dialog.close(),
        () => dialog.close(),
      );
    else dialog.close();
  }
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    requestClose();
  });
  let frame;
  const ensureVisible = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (!body.contains(focused)) return;
      const box = body.getBoundingClientRect(),
        field = focused.getBoundingClientRect();
      if (field.bottom > box.bottom - 10)
        body.scrollTop += field.bottom - box.bottom + 10;
      else if (field.top < box.top + 8)
        body.scrollTop += field.top - box.top - 8;
    });
  };
  const scroll = pageOffset();
  document.documentElement.style.setProperty(
    "--personal-locked-top",
    -scroll + "px",
  );
  document.documentElement.classList.add("personal-open");
  document.body.append(dialog);
  body.addEventListener("focusin", (event) => {
    previousFocus = event.target;
    setDiscard(false);
    ensureVisible();
  });
  body.addEventListener("input", () => setDiscard(false));
  // Observe the final scrollport after the viewport, split layout and footer
  // have settled. A keyboard resize event alone can precede all three.
  const resize = new ResizeObserver(ensureVisible);
  resize.observe(body);
  dialog.addEventListener(
    "close",
    () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      dialog.remove();
      document.documentElement.classList.remove("personal-open");
      document.documentElement.style.removeProperty("--personal-locked-top");
      if (
        !committed &&
        generation === personalGeneration &&
        Math.abs(pageOffset() - scroll) > 0.5
      )
        restorePage(scroll);
      window.dispatchEvent(new Event("personal-editor-closed"));
    },
    { once: true },
  );
  async function sync(conflict = false) {
    retry.hidden = true;
    submit.disabled = true;
    notice.textContent = "";
    const timer = setTimeout(() => {
      if (!active()) return;
      submit.setAttribute("aria-busy", "true");
      submit.setAttribute(
        "aria-description",
        "Перевіряємо актуальність записів",
      );
    }, 1200);
    let snapshot;
    try {
      snapshot = await loadPersonal(api, scope, {
        force: true,
        background: true,
        requireFresh: true,
      });
    } catch {
      if (active()) {
        notice.textContent =
          "Не вдалося перевірити записи. Введені дані залишилися у формі.";
        retry.hidden = false;
      }
      return;
    } finally {
      clearTimeout(timer);
      submit.removeAttribute("aria-busy");
      submit.removeAttribute("aria-description");
    }
    if (!active()) return;
    notice.textContent = "";
    if (!snapshot.available || snapshot.requiresLogin) {
      discard.hidden = body.hidden = status.hidden = footer.hidden = true;
      dialog.dataset.mode = "info";
      const info = el("div", undefined, "personal-info");
      info.append(
        el(
          "p",
          snapshot.requiresLogin
            ? "Для синхронізації власних уроків вийди й увійди в SchoolToday+ ще раз. Після входу знову ввімкни Push, якщо користуєшся сповіщеннями."
            : "Власні уроки доступні у хмарній версії SchoolToday+.",
        ),
      );
      if (snapshot.requiresLogin)
        info.append(
          action(
            "Вийти й підключити синхронізацію",
            () => {
              dialog.close();
              onLogout();
            },
            "primary-button",
          ),
        );
      header.after(info);
      return;
    }
    revision = snapshot.revision;
    if (lesson) {
      const series = snapshot.series.find((s) => s.id === id);
      const latest = series && occurrence(series, when);
      if (!latest) {
        notice.textContent = errors["personal-lesson-not-found"];
        return;
      }
      // A newer revision may only concern a different lesson. Never silently
      // overwrite a changed occurrence or delete a series after a stale read.
      const changed =
        ["title", "start", "end", "weekly", "notes"].some(
          (key) => latest[key] !== original[key],
        ) || (snapshot.homework[id + ":" + when] || "") !== original.homework;
      if (changed) {
        notice.textContent =
          "Урок змінився на іншому пристрої. Закрий форму й онови щоденник перед змінами.";
        return;
      }
    }
    submit.disabled = false;
    if (conflict) notice.textContent = errors["personal-conflict"];
    else if (deleting && !confirmDelete) form.requestSubmit();
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!active() || !discard.hidden || submit.disabled || busy || committed)
      return;
    if (full) {
      if (!fields.title.value.trim())
        fields.title.setCustomValidity("Введи назву уроку.");
      if (fields.end.value && fields.end.value <= fields.start.value)
        fields.end.setCustomValidity(errors["personal-invalid-time"]);
      if (!form.reportValidity()) return;
    }
    const data = deleting ? undefined : values();
    const request = { action: mode, id, date: when, revision, data };
    const fingerprint = JSON.stringify(request);
    if (previousPayload !== fingerprint) {
      previousPayload = fingerprint;
      operationId = crypto.randomUUID();
    }
    busy = true;
    form.setAttribute("aria-busy", "true");
    for (const node of form.elements) node.disabled = true;
    notice.textContent = "";
    try {
      const result = await api("/api/personal", {
        method: "POST",
        data: { ...request, operationId },
      });
      if (!active()) return;
      committed = true;
      const saved = await rememberPersonal(scope, result);
      if (!active()) return;
      await onSaved(saved, data?.date || when);
      dismiss();
    } catch (error) {
      if (!active()) return;
      busy = false;
      form.removeAttribute("aria-busy");
      for (const node of form.elements) node.disabled = false;
      if (committed) {
        notice.textContent =
          "Зміни збережено. Онови щоденник, щоб побачити їх.";
        submit.disabled = true;
      } else if (error.code === "personal-conflict") await sync(true);
      else
        notice.textContent =
          errors[error.code] ||
          (error.network
            ? "Немає підтвердження від сервера. Перевір з’єднання і спробуй ще раз."
            : "Не вдалося зберегти зміни. Спробуй ще раз.");
    }
  });
  dialog.showModal();
  animate(false);
  await sync();
}
