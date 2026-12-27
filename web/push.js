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
function pushUnavailable() {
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
  return ios && !installed
    ? "Додай SchoolToday+ на початковий екран і відкрий зі значка."
    : !supported
      ? "Цей браузер не підтримує сповіщення."
      : "";
}

// Both entry points must reach subscribe synchronously in the tap handler.
async function subscribePush(api, channel, state, registration, categories) {
  channel.lock(true);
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

    return next;
  } catch (error) {
    if (channel.active() && !state.enabled)
      await subscription?.unsubscribe().catch(() => {});
    throw error;
  } finally {
    channel.lock(false);
  }
}

// An existing server binding can outlive the browser subscription. Read
// both without replacing the settings screen's watcher or asking permission.
async function pushReadiness(channel) {
  const state = await channel.refresh();
  if (!state) throw Error("unconfirmed");
  if (!state.available || !state.publicKey) return;
  const registration = await navigator.serviceWorker.ready;
  if (!registration?.pushManager) return;
  const bound =
    state.enabled &&
    Notification.permission === "granted" &&
    (await registration.pushManager.getSubscription());
  return { state, registration, bound };
}

export function introPush(api, channel, render) {
  const denied = "Дозволь сповіщення в параметрах пристрою.";
  const active =
    "Сповіщення увімкнено. Категорії можна змінити в налаштуваннях.";
  const selected = (state) =>
    state.enabled && Object.values(state.categories).some(Boolean);
  async function prepare() {
    const unavailable = pushUnavailable();
    if (unavailable) return render(unavailable);
    if (Notification.permission === "denied") return render(denied);
    if (!channel.active()) return render("Немає з’єднання.");
    render("Перевіряємо доступність…", { pending: true });
    let ready, timer;
    try {
      ready = await Promise.race([
        pushReadiness(channel),
        new Promise((_, reject) => {
          timer = setTimeout(reject, 8000);
        }),
      ]);
    } catch {
      if (channel.active())
        render("Не вдалося перевірити стан сповіщень.", {
          action: prepare,
          label: "Повторити",
        });
      return;
    } finally {
      clearTimeout(timer);
    }
    if (!channel.active()) return;
    if (!ready)
      return render(
        "Сповіщення зараз недоступні. Спробуй пізніше в налаштуваннях.",
      );
    const { state, registration, bound } = ready;
    if (bound && selected(state)) {
      const issue =
        !["initializing", "active"].includes(state.status) &&
        statusText[state.status];
      return render(issue || active, { enabled: !issue });
    }
    const categories = selected(state)
      ? state.categories
      : Object.fromEntries(Object.keys(labels).map((k) => [k, true]));
    async function enable() {
      if (!channel.active() || channel.saving) return;
      render("Вмикаємо сповіщення…", { pending: true });
      try {
        const result = bound
          ? await channel.changeMany(categories)
          : await subscribePush(api, channel, state, registration, categories);
        if (!channel.active()) return;
        if (!result || !selected(result)) throw Error("unconfirmed");
        render(active, { enabled: true });
      } catch {
        if (!channel.active()) return;
        if (Notification.permission === "denied") render(denied);
        else
          render("Не вдалося ввімкнути. Перевір дозвіл і з’єднання.", {
            action: prepare,
            label: "Перевірити ще раз",
          });
      }
    }
    render("Категорії можна змінити в налаштуваннях.", { action: enable });
  }
  void prepare();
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
  const unavailable = pushUnavailable();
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
  if (!unavailable)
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
    updateControls();
    note.textContent = "Вмикаємо…";
    try {
      await subscribePush(api, channel, state, registration, categories);
    } catch {
      if (!channel.active()) return;
      reflect(null);
      note.textContent = "Не вдалося ввімкнути. Перевір дозвіл і з’єднання.";
    } finally {
      busy = false;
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
