import { settingSwitch } from "./settings-controls.js";
import { el, button } from "./ui.js";
const labels = {
  grades: "Оцінки",
  homework: "Домашні завдання",
  messages: "Повідомлення",
  timetable: "Зміни розкладу",
};
let accountVersion = 0;
const statusText = {
  initializing: "Сповіщення ввімкнено. Очікуємо на нові події.",
  active: "Сповіщення ввімкнено.",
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
  if (!channel.active()) {
    box.bindChannel = null;
    box.replaceChildren(
      el(
        "p",
        "Для перевірки сповіщень потрібне підключення до інтернету.",
        "muted push-note",
      ),
    );
    return;
  }
  if (box.bindChannel === channel) return channel.watch(box.renderPush);
  box.bindChannel = channel;
  const heading = el("h3", "На цьому пристрої");
  const note = el("p", "Перевіряємо сповіщення…", "muted push-note");
  note.setAttribute("role", "status");
  box.replaceChildren(heading, note);
  let state,
    registration,
    busy = false,
    draft = false,
    mounted = false;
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
  if (supported)
    navigator.serviceWorker.ready
      .then((reg) => {
        registration = reg;
        enable.disabled = busy;
      })
      .catch(() => {
        note.textContent = "Сповіщення недоступні. Перевір дозвіл у браузері.";
      });
  const controls = el("fieldset", undefined, "push-categories");
  controls.append(el("legend", "Повідомляти про"));
  const inputs = {};
  for (const [key, label] of Object.entries(labels)) {
    const { row, control: input } = settingSwitch(key, label, false);
    inputs[key] = input;
    controls.append(row);
  }
  const readCategories = () =>
    Object.fromEntries(Object.entries(inputs).map(([k, n]) => [k, n.checked]));
  const buttons = el("div", undefined, "push-buttons");
  const enable = button("Увімкнути Push", null, "primary-button");
  const disable = button("Вимкнути на цьому пристрої", null, "text-button");

  const test = button("Надіслати тестове сповіщення", null, "text-button");
  const all = [enable, test, disable];
  for (const b of all) delete b.dataset.read;
  enable.disabled = true;
  const lock = (value) => {
    busy = value;
    for (const b of all) b.disabled = value;
    enable.disabled = value || !registration;
    controls.disabled = value;
    channel.lock(value);
  };
  function render({ state: next, selected, error, saving }) {
    if (!next?.available || !supported || (ios && !installed)) {
      note.textContent =
        error ||
        (!next?.available
          ? "Сповіщення зараз недоступні."
          : ios
            ? "Щоб отримувати сповіщення, додай SchoolToday+ на початковий екран і відкрий зі значка."
            : "Цей браузер не підтримує сповіщення.");
      controls.remove();
      buttons.remove();
      mounted = false;
      return;
    }
    if (!mounted) {
      box.append(controls, buttons);
      mounted = true;
    }
    state = next;
    if (state.enabled) draft = false;
    if (!draft)
      for (const [key, input] of Object.entries(inputs))
        input.checked = !!selected[key];
    enable.hidden = state.enabled;
    disable.hidden = test.hidden = !state.enabled;
    root.toggleAttribute("data-syncing", saving);
    disable.disabled = busy || saving;
    note.textContent =
      error ||
      (Notification.permission === "denied"
        ? "Дозвіл заблоковано. Увімкни сповіщення для SchoolToday+ у параметрах пристрою."
        : state.enabled
          ? statusText[state.status] || "Сповіщення ввімкнено."
          : "Вимкнено. Сповіщення можуть містити назву предмета й оцінку. Текст повідомлень та завдань залишається в застосунку.");
  }
  const fail = () => {
    note.textContent =
      "Не вдалося виконати дію. Перевір дозвіл і з’єднання та спробуй ще раз.";
  };
  enable.addEventListener("click", async () => {
    if (!channel.active()) return;
    if (!Object.values(readCategories()).some(Boolean)) {
      note.textContent = "Вибери хоча б одну категорію.";
      return;
    }
    if (Notification.permission === "denied") {
      note.textContent = "Дозволь сповіщення в параметрах пристрою.";
      return;
    }
    // Called synchronously from the user's gesture, before any network await.
    lock(true);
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
      state = await api("/api/push/subscribe", {
        method: "POST",
        data: {
          subscription: subscription.toJSON(),
          categories: readCategories(),
        },
      });
      if (!channel.active()) return;
      channel.replace(state);
      accountVersion++;
      await tellWorker(state.binding);
    } catch {
      if (!channel.active()) return;
      await subscription?.unsubscribe().catch(() => {});
      fail();
    } finally {
      lock(false);
    }
  });
  disable.addEventListener("click", async () => {
    if (!channel.active() || channel.saving) return;
    lock(true);
    try {
      state = await api("/api/push/disable", { method: "POST", data: {} });
      if (!channel.active()) return;
      channel.replace(state);
      await clearPushDevice();
    } catch {
      fail();
    } finally {
      lock(false);
    }
  });
  controls.addEventListener("change", (event) => {
    if (!channel.active()) return;
    if (!state.enabled) {
      draft = true;
      return;
    }
    if (!Object.values(readCategories()).some(Boolean)) {
      event.target.checked = true;
      note.textContent =
        "Залиш хоча б одну категорію або вимкни сповіщення на пристрої.";
      return;
    }
    channel.change(event.target.name, event.target.checked);
  });
  test.addEventListener("click", async () => {
    if (!channel.active()) return;
    test.disabled = true;
    try {
      await api("/api/push/test", { method: "POST", data: {} });
      note.textContent =
        "Тест заплановано через 15 секунд. Закрий SchoolToday+ й перевір сповіщення на пристрої.";
    } catch (e) {
      if (e.code === "push-test-rate-limited")
        note.textContent =
          "Тест доступний раз на хвилину, до трьох разів на день для цього браузера.";
      else fail();
    } finally {
      test.disabled = busy;
    }
  });
  buttons.append(...all);
  box.renderPush = render;
  return channel.watch(render);
}
