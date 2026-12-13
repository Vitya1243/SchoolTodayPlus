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
  initializing: "Готуємо першу перевірку — старі дані не сповіщатимуться.",
  active: "Фонові перевірки працюють на Cloudflare.",
  partial: "Частина джерел тимчасово недоступна. Повторимо перевірку пізніше.",
  "upstream-error":
    "School Today тимчасово недоступний. Перевірки повторяться автоматично.",
  "capacity-paused":
    "Досягнуто безкоштовного ліміту фонових перевірок. Вони відновляться автоматично.",
  "delivery-error":
    "Сервіс Push відхилив доставку. Спробуйте вимкнути й увімкнути сповіщення.",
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
export async function syncPushAccount(api, authenticated) {
  const version = ++accountVersion;
  if (!("serviceWorker" in navigator)) return;
  const state = authenticated ? await api("/api/push/status") : null;
  if (version === accountVersion)
    await tellWorker(state?.enabled ? state.binding : null, version);
}
export async function clearPushDevice({ timeoutMs } = {}) {
  accountVersion++;
  if (!("serviceWorker" in navigator)) return;
  // Logout must also work when this browser never installed a service worker.
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  await tellWorker(null, accountVersion, registration);
  if (!registration.pushManager) return;
  if (timeoutMs && globalThis.Notification?.permission !== "granted") return;
  const unsubscribe = registration.pushManager
    .getSubscription()
    .then((subscription) => subscription?.unsubscribe());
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
export async function mountPushSettings(root, api) {
  const box = root.querySelector(".push-settings");
  if (!box) return;
  const pending = el("p", "Завантаження налаштувань…", "muted");
  box.replaceChildren(pending);
  try {
    let state = await api("/api/push/status");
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
    const heading = el("h3", "На цьому пристрої");
    const note = el("p", undefined, "muted push-note");
    note.setAttribute("role", "status");
    note.setAttribute("aria-live", "polite");
    box.replaceChildren(heading, note);
    if (!state.available) {
      note.textContent =
        "Push доступний у хмарній версії після налаштування сервера.";
      return;
    }
    if (!supported || (ios && !installed)) {
      note.textContent = ios
        ? "Відкрий SchoolToday+ з початкового екрана iPhone. Якщо ще не встановлено: Safari → Поширити → На початковий екран (iOS 16.4 або новіша)."
        : "Цей браузер не підтримує Web Push. Спробуй актуальний Safari, Chrome, Edge або Firefox.";
      return;
    }
    const registration = await navigator.serviceWorker.ready;
    if (!root.isConnected) return;
    const controls = el("fieldset", undefined, "push-categories");
    controls.append(el("legend", "Повідомляти про"));
    const inputs = {};
    for (const [key, label] of Object.entries(labels)) {
      const { row, control: input } = settingSwitch(
        key,
        label,
        !!state.categories[key],
      );
      inputs[key] = input;
      controls.append(row);
    }
    const readCategories = () =>
      Object.fromEntries(
        Object.entries(inputs).map(([k, n]) => [k, n.checked]),
      );
    const buttons = el("div", undefined, "push-buttons");
    const enable = button("Увімкнути Push", null, "primary-button");
    const disable = button("Вимкнути на цьому пристрої", null, "text-button");

    const test = button("Надіслати тестове сповіщення", null, "text-button");
    const all = [enable, test, disable];
    for (const b of all) delete b.dataset.read;
    const update = () => {
      enable.hidden = state.enabled;
      disable.hidden = test.hidden = !state.enabled;
      note.textContent =
        Notification.permission === "denied"
          ? "Дозвіл заблоковано. Увімкни сповіщення для SchoolToday+ у налаштуваннях iPhone або браузера."
          : state.enabled
            ? (statusText[state.status] || "Сповіщення увімкнено.") +
              ` Приблизно кожні ${state.intervalMinutes} хв. Уночі перевірки рідші.`
            : "Вимкнено. У сповіщеннях можуть відображатися предмет і оцінка. Текст повідомлень і завдань залишається в застосунку.";
    };
    const busy = (value) => {
      for (const b of all) b.disabled = value;
      controls.disabled = value;
    };
    const fail = () => {
      note.textContent =
        "Не вдалося виконати дію. Перевір дозвіл і з’єднання та спробуй ще раз.";
    };
    enable.addEventListener("click", async () => {
      if (!Object.values(readCategories()).some(Boolean)) {
        note.textContent = "Вибери хоча б одну категорію.";
        return;
      }
      if (Notification.permission === "denied") {
        update();
        return;
      }
      // Called synchronously from the user's gesture, before any network await.
      const subscriptionPromise = registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(
          atob(state.publicKey.replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        ),
      });
      busy(true);
      let subscription;
      try {
        subscription = await subscriptionPromise;
        state = await api("/api/push/subscribe", {
          method: "POST",
          data: {
            subscription: subscription.toJSON(),
            categories: readCategories(),
          },
        });
        accountVersion++;
        await tellWorker(state.binding);
        update();
      } catch {
        await subscription?.unsubscribe().catch(() => {});
        fail();
      } finally {
        busy(false);
      }
    });
    disable.addEventListener("click", async () => {
      busy(true);
      try {
        state = await api("/api/push/disable", { method: "POST", data: {} });
        await clearPushDevice();
        update();
      } catch {
        fail();
      } finally {
        busy(false);
      }
    });
    controls.addEventListener("change", async (event) => {
      if (!state.enabled) return;
      if (!Object.values(readCategories()).some(Boolean)) {
        event.target.checked = true;
        note.textContent =
          "Залиш хоча б одну категорію або вимкни сповіщення на пристрої.";
        return;
      }
      const restore = () => {
        for (const [key, input] of Object.entries(inputs))
          input.checked = !!state.categories[key];
      };

      busy(true);
      try {
        state = await api("/api/push/preferences", {
          method: "POST",
          data: { categories: readCategories() },
        });
        if (!state.enabled) await clearPushDevice();
        restore();
        update();
      } catch {
        restore();
        fail();
      } finally {
        busy(false);
      }
    });
    test.addEventListener("click", async () => {
      busy(true);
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
        busy(false);
      }
    });
    buttons.append(...all);
    box.append(
      controls,
      buttons,
      el(
        "p",
        "Перевірки працюють, доки активний сеанс School Today. Для тривалого входу вибери «Запам’ятати мене».",
        "muted push-note",
      ),
    );
    update();
  } catch {
    box.replaceChildren(pending);
    pending.textContent =
      "Налаштування Push зараз недоступні. Перевір підключення.";
  }
}
