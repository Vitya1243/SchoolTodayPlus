import { importantConfirmationsEnabled } from "./confirmation-preference.js";
import { el, button, icon, todayISO, dateLabel } from "./ui.js";
import {
  savePersonal,
  getPersonal,
  saveCompletionQueue,
  getCompletionQueue,
} from "./offline.js";
import { motion, pageOffset, restorePage } from "./experience.js";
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
  { force = false, background = false } = {},
) {
  if (cacheScope !== scope) {
    cacheScope = scope;
    state = null;
    loadedAt = 0;
  }
  if (!force && state && Date.now() - loadedAt < 30_000) return state;
  if (pendingPersonal?.scope === scope) return pendingPersonal.promise;
  const promise = (async () => {
    try {
      const value = await api("/api/personal", { background });
      return cacheScope === scope
        ? await rememberPersonal(scope, value)
        : value;
    } catch (e) {
      if (e.network) {
        const value =
          (cacheScope === scope ? state : null) || (await getPersonal(scope));
        if (value) {
          // Also seed immediate week previews after an offline page reload,
          // without making the disk snapshot appear freshly synchronized.
          if (cacheScope === scope && !state) state = value;
          return value;
        }
      }
      throw e;
    }
  })();
  pendingPersonal = { scope, promise };
  try {
    return await promise;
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
export async function openPersonalEditor({
  api,
  scope,
  date,
  lesson,
  mode = "create",
  onSaved,
  onLogout,
}) {
  const snapshot = await loadPersonal(api, scope, { force: true });
  const dialog = el("dialog", undefined, "personal-editor");
  dialog.id = "personal-editor";
  const wrap = el("div", undefined, "personal-panel");
  dialog.append(wrap);
  const header = el("header", undefined, "sheet-header");
  const title =
    mode === "create"
      ? "Новий власний урок"
      : mode === "homework"
        ? "Домашнє завдання"
        : mode === "delete"
          ? "Видалення уроку"
          : "Редагування уроку";
  dialog.setAttribute("aria-label", title);
  const close = button("", () => dialog.close(), "icon-button personal-close");
  close.setAttribute("aria-label", "Закрити");
  close.append(icon("close"));
  close.autofocus = true;
  header.append(el("h2", title), close);
  wrap.append(header);
  const scroll = pageOffset();
  document.documentElement.style.setProperty(
    "--personal-locked-top",
    -scroll + "px",
  );
  document.documentElement.classList.add("personal-open");
  document.body.append(dialog);
  dialog.addEventListener(
    "close",
    () => {
      document.documentElement.classList.remove("personal-open");
      restorePage(scroll);
      dialog.remove();
      window.dispatchEvent(new Event("personal-editor-closed"));
    },
    { once: true },
  );
  if (!snapshot.available || snapshot.requiresLogin) {
    wrap.append(
      el(
        "p",
        snapshot.requiresLogin
          ? "Для синхронізації власних уроків між пристроями потрібно один раз вийти й увійти в School Today у SchoolToday+. Після входу знову ввімкни Push у профілі, якщо користуєшся сповіщеннями."
          : "Власні уроки доступні у хмарній версії SchoolToday+.",
        "personal-hint",
      ),
    );
    if (snapshot.requiresLogin)
      wrap.append(
        button(
          "Вийти й підключити синхронізацію",
          () => {
            dialog.close();
            onLogout();
          },
          "primary-button",
        ),
      );
    dialog.showModal();
    return;
  }
  let revision = snapshot.revision;
  const original = lesson && snapshot.series.find((s) => s.id === lesson.id);
  const when = lesson?.date || (validDate(date) ? date : todayISO());
  const current = original && occurrence(original, when);
  if (lesson && !current) {
    document.documentElement.classList.remove("personal-open");
    dialog.remove();
    throw { code: "personal-lesson-not-found" };
  }
  const data = current
    ? {
        title: current.title,
        date: when,
        start: current.start,
        end: current.end,
        weekly: current.weekly,
        notes: current.notes,
        homework: snapshot.homework[lesson.id + ":" + when] || "",
      }
    : {
        title: "",
        date: when,
        start: "15:00",
        end: "15:45",
        weekly: false,
        notes: "",
        homework: "",
      };
  const form = el("form", undefined, "personal-form");
  wrap.append(form);
  const fields = {};
  const field = (name, label, type, max) => {
    const row = el("label", label),
      input = el(type === "textarea" ? "textarea" : "input");
    input.name = name;
    if (type !== "textarea") input.type = type;
    if (max) input.maxLength = max;
    input.value = data[name] || "";
    if (type === "textarea") input.rows = name === "homework" ? 5 : 3;
    fields[name] = input;
    row.append(input);
    form.append(row);
    return input;
  };
  const confirmDelete = importantConfirmationsEnabled(scope);
  if (mode === "delete") {
    form.append(
      el(
        "p",
        !confirmDelete
          ? ""
          : current.weekly
            ? `«${current.title}» зникне з ${dateLabel(when)} та всіх наступних повторень. Попередні уроки збережуться.`
            : `Видалити «${current.title}» за ${dateLabel(when)}?`,
        "personal-hint",
      ),
    );
  } else {
    if (mode !== "homework") {
      field("title", "Назва уроку", "text", 120).required = true;
      const dateInput = field("date", "Дата", "date");
      dateInput.required = true;
      dateInput.min = mode === "edit" ? when : "2000-01-01";
      dateInput.max = "2099-12-31";
      const times = el("div", undefined, "personal-times");
      form.append(times);
      for (const [name, label] of [
        ["start", "Початок"],
        ["end", "Завершення"],
      ]) {
        const input = field(name, label, "time");
        if (name === "start") input.required = true;
        times.append(input.parentElement);
      }
      const weeklyLabel = el("label", undefined, "personal-weekly"),
        weekly = el("input");
      weekly.type = "checkbox";
      weekly.checked = data.weekly;
      fields.weekly = weekly;
      weeklyLabel.append(weekly, el("span", "Повторювати щотижня"));
      form.append(weeklyLabel);
      field("notes", "Нотатки до уроку (необов’язково)", "textarea", 4000);
    } else
      form.append(
        el("p", `${current.title} · ${dateLabel(when)}`, "personal-hint"),
      );
    field("homework", "Домашнє завдання лише на цю дату", "textarea", 12000);
    if (mode === "homework" && data.homework)
      form.append(
        button(
          "Видалити ДЗ",
          () => {
            fields.homework.value = "";
            form.requestSubmit();
          },
          "text-button danger-text",
        ),
      );
    form.append(
      el(
        "p",
        mode === "edit" && current.weekly
          ? "Назва й розклад зміняться з цього заняття вперед. ДЗ інших дат не переноситься й не повторюється."
          : "Власні записи зберігаються тільки у SchoolToday+. Домашнє завдання не повторюється разом з уроком.",
        "muted personal-hint",
      ),
    );
  }
  const notice = el("p", undefined, "personal-error");
  notice.setAttribute("role", "status");
  form.append(notice);
  const submit = el(
    "button",
    mode === "delete"
      ? current.weekly
        ? "Видалити з цієї дати"
        : "Видалити урок"
      : "Зберегти",
    mode === "delete" ? "secondary-button danger-text" : "primary-button",
  );
  submit.type = "submit";
  form.append(submit);
  const id = lesson?.id || crypto.randomUUID();
  let previousPayload, operationId;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const values =
      mode === "delete"
        ? undefined
        : mode === "homework"
          ? { homework: fields.homework.value }
          : Object.fromEntries(
              Object.entries(fields).map(([k, n]) => [
                k,
                k === "weekly" ? n.checked : n.value,
              ]),
            );
    const request = { action: mode, id, date: when, revision, data: values };
    const fingerprint = JSON.stringify(request);
    if (previousPayload !== fingerprint) {
      previousPayload = fingerprint;
      operationId = crypto.randomUUID();
    }
    for (const input of form.elements) input.disabled = true;
    close.disabled = true;
    notice.textContent = "Збереження…";
    try {
      const result = await api("/api/personal", {
        method: "POST",
        data: { ...request, operationId },
      });
      await rememberPersonal(scope, result);
      await onSaved(result, values?.date || when);
      dialog.close();
    } catch (e) {
      if (e.code === "personal-conflict") {
        const fresh = await loadPersonal(api, scope, { force: true }).catch(
          () => null,
        );
        if (fresh) revision = fresh.revision;
      }
      notice.textContent =
        errors[e.code] ||
        (e.network
          ? "Немає зв’язку із сервером. Форму збережено; спробуй зберегти ще раз."
          : "Не вдалося зберегти власний урок. Спробуй ще раз.");
    } finally {
      for (const input of form.elements) input.disabled = false;
      close.disabled = false;
    }
  });
  dialog.addEventListener("cancel", (event) => {
    if (submit.disabled) event.preventDefault();
  });
  dialog.showModal();
  motion(wrap, { sheet: true });
  if (mode === "delete" && !confirmDelete) form.requestSubmit();
}
