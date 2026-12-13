import { settingSwitch } from "./settings-controls.js";
import { el, button, icon } from "./ui.js";
const labels = {
  grades: "Оцінки",
  homework: "Домашні завдання",
  messages: "Повідомлення",
  timetable: "Зміни розкладу",
};
let accountVersion = 0;
const statusText = {
  initializing: "Увімкнено",
  active: "Увімкнено",
  partial: "Частина джерел тимчасово недоступна. Повторимо перевірку пізніше.",
  "upstream-error":
    "School Today тимчасово недоступний. Перевірки повторяться автоматично.",
  "capacity-paused": "Сповіщення призупинено. Вони відновляться автоматично.",
  "delivery-error":
    "Не вдалося доставити сповіщення. Спробуйте вимкнути й увімкнути сповіщення.",
  "configuration-error": "Push тимчасово недоступний на сервері.",
};
async function tellWorker(
  binding,
  version = accountVersion,
  existingRegistration,
) {
  if (!("serviceWorker" in navigator)) return;
  const registration =
    existingRegistration || (await navigator.serviceWorker.ready);
  if (version !== accountVersion) return;
  const worker = navigator.serviceWorker.controller || registration.active;
  if (!worker) return;
  await new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(resolve, 1500);
    channel.port1.onmessage = () => {
      clearTimeout(timer);
      channel.port1.close();
      resolve();
    };
    worker.postMessage({ type: "push-binding", binding: binding || null }, [
      channel.port2,
    ]);
  });
}
export async function syncPushAccount(channel) {
  const version = ++accountVersion;
  if (!("serviceWorker" in navigator)) return;
  const state = channel ? await channel.refresh() : null;
  if (channel && (!state || !channel.active())) return;
  if (version === accountVersion)
    await tellWorker(state?.enabled ? state.binding : null, version);
}
export async function clearPushDevice({ timeoutMs } = {}) {
  const version = ++accountVersion;
  if (!("serviceWorker" in navigator)) return;
  // Logout must also work when this browser never installed a service worker.
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration || version !== accountVersion) return;
  await tellWorker(null, version, registration);
  if (version !== accountVersion || !registration.pushManager) return;
  if (timeoutMs && globalThis.Notification?.permission !== "granted") return;
  const unsubscribe = registration.pushManager
    .getSubscription()
    .then(
      (subscription) =>
        version === accountVersion && subscription?.unsubscribe(),
    );
  if (!timeoutMs) return unsubscribe;
  // Some WebKit builds leave getSubscription pending. The binding has already
  // been cleared, so a stalled browser API must not block local logout cleanup.
  let timeout;
  try {
    await Promise.race([
      unsubscribe,
      new Promise((resolve) => {
        timeout = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}
export async function mountPushSettings(root, api, channel) {
  const box = root.querySelector(".push-settings");
  if (!box) return;
  if (box.bindChannel === channel) return channel.watch(box.renderPush);
  box.bindChannel = channel;
  const { row, control: master } = settingSwitch("pushEnabled", "Сповіщення");
  row.classList.add("push-master");
  const note = el("span", "", "muted push-note");
  note.setAttribute("role", "status");
  row.firstElementChild.append(note);
  const controls = el("fieldset", undefined, "push-categories");
  controls.setAttribute("aria-label", "Повідомляти про");
  const inputs = {};
  for (const [key, label] of Object.entries(labels)) {
    const { row, control } = settingSwitch(key, label);
    inputs[key] = control;
    controls.append(row);
  }
  const readCategories = () =>
    Object.fromEntries(Object.entries(inputs).map(([k, n]) => [k, n.checked]));
  const test = button("", null, "pref-action push-test");
  delete test.dataset.read;
  const caption = el("span", "Тестове сповіщення");
  test.append(icon("bell"), caption);
  const feedback = el("p", "", "muted settings-note");
  feedback.setAttribute("aria-live", "polite");
  box.replaceChildren(row, controls, test, feedback);
  const supported =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed =
    matchMedia("(display-mode: standalone)").matches ||
    navigator.standalone === true;
  const unavailable =
    ios && !installed
      ? "Додай SchoolToday+ на початковий екран і відкрий зі значка."
      : !supported
        ? "Цей браузер не підтримує сповіщення."
        : "";
  let state,
    registration,
    busy = false,
    testing = false,
    saving = false;
  function updateControls() {
    const ready = channel.active() && state?.available && !unavailable;
    const disabled =
      !ready || busy || (!state.enabled && (!registration || !state.publicKey));
    master.disabled = controls.disabled = disabled;
    test.hidden = !ready || !master.checked || busy;
    test.disabled = testing || saving || busy;
  }
  function reflect(selected) {
    for (const [key, input] of Object.entries(inputs))
      input.checked = !!selected?.[key];
    master.checked = Object.values(inputs).some((input) => input.checked);
  }
  function render({ state: next, selected, error, saving: pending = false }) {
    saving = pending;
    if (next) {
      state = next;
      if (!busy || state.enabled) reflect(state.enabled ? selected : null);
    }
    root.toggleAttribute("data-syncing", saving);
    updateControls();
    note.textContent = error || unavailable || status();
  }
  function status() {
    if (!channel.active()) return "Немає з’єднання";
    if (!state || state.available === undefined) return "Оновлюємо…";
    if (!state.available) return "Сповіщення зараз недоступні.";
    if (busy && !state.enabled) return "Вмикаємо…";
    if (saving && !master.checked) return "Вимикаємо…";
    if (Notification.permission === "denied")
      return "Дозволь сповіщення в параметрах пристрою.";
    if (!master.checked) return "Вимкнено";
    if (saving && !Object.values(state.categories).some(Boolean))
      return "Вмикаємо…";
    return statusText[state.status] || "Увімкнено";
  }
  render({});
  if (supported && !unavailable)
    navigator.serviceWorker.ready
      .then((reg) => {
        registration = reg;
        updateControls();
      })
      .catch(() => {
        note.textContent = "Сповіщення недоступні. Перевір дозвіл у браузері.";
      });
  async function selectCategories(event) {
    if (!channel.active() || busy) return;
    feedback.textContent = "";
    const all = event.target === master;
    if (all)
      for (const input of Object.values(inputs)) input.checked = master.checked;
    const categories = readCategories();
    reflect(categories);
    if (state.enabled) {
      channel.changeMany(categories);
      return;
    }
    if (!master.checked) return;
    if (Notification.permission === "denied") {
      reflect(null);
      note.textContent = "Дозволь сповіщення в параметрах пристрою.";
      return;
    }
    // Subscribe in the user gesture, before awaiting any network operations.
    busy = true;
    channel.lock(true);
    updateControls();
    note.textContent = "Вмикаємо…";
    let subscription;
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(
          atob(state.publicKey.replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        ),
      });
      if (!channel.active()) return;
      const next = await api("/api/push/subscribe", {
        method: "POST",
        data: {
          subscription: subscription.toJSON(),
          categories,
        },
      });
      if (!channel.active()) return;
      if (!next?.available || !next.enabled) throw Error("unconfirmed");
      channel.replace(next);
      accountVersion++;
      void tellWorker(next.binding).catch(() => {});
    } catch {
      if (!channel.active()) return;
      reflect(null);
      note.textContent = "Не вдалося ввімкнути. Перевір дозвіл і з’єднання.";
      await subscription?.unsubscribe().catch(() => {});
    } finally {
      busy = false;
      channel.lock(false);
      updateControls();
    }
  }
  master.addEventListener("change", selectCategories);
  controls.addEventListener("change", selectCategories);
  test.addEventListener("click", async () => {
    if (!channel.active() || testing) return;
    testing = true;
    updateControls();
    test.setAttribute("aria-busy", "true");
    caption.textContent = "Плануємо тест…";
    feedback.textContent = "";
    try {
      const result = await api("/api/push/test", { method: "POST", data: {} });
      if (result?.scheduled !== true) throw Error("unconfirmed");
      if (channel.active() && master.checked)
        feedback.textContent =
          "Тест заплановано через 15 секунд. Закрий SchoolToday+ й перевір сповіщення.";
    } catch (e) {
      if (channel.active() && master.checked)
        feedback.textContent =
          e.code === "push-test-rate-limited"
            ? "Тест доступний раз на хвилину, до трьох разів на день для цього браузера."
            : "Не вдалося запланувати тест. Перевір з’єднання.";
    } finally {
      testing = false;
      test.removeAttribute("aria-busy");
      caption.textContent = "Тестове сповіщення";
      updateControls();
    }
  });
  box.renderPush = render;
  return channel.watch(render);
}
