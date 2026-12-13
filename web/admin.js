import { deviceCard } from "./settings-controls.js";
import { importantConfirmationsEnabled } from "./confirmation-preference.js";
import { el, button, icon } from "./ui.js";

const titles = {
  overview: "Огляд",
  users: "Користувачі",
  system: "Система",
  management: "Керування",
};
const times = (value) =>
  value
    ? new Date(Number(value)).toLocaleString("uk-UA", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
const number = (value) => Number(value || 0).toLocaleString("uk-UA");
const note = (text) => el("p", text, "muted admin-note");
const card = (title) => {
  const n = el("section", undefined, "admin-card");
  if (title) n.append(el("h2", title));
  return n;
};
function pair(root, label, value) {
  const n = el("div", undefined, "admin-pair");
  n.append(el("span", label, "muted"), el("strong", String(value)));
  root.append(n);
}
function empty(root, text) {
  root.append(note(text));
}
function metric(root, label, value) {
  const n = card();
  n.append(
    el("strong", number(value), "admin-value"),
    el("span", label, "muted"),
  );
  root.append(n);
}
function series(root, rows, title) {
  const c = card(title);
  root.append(c);
  if (!rows?.length) {
    empty(c, "Поки немає подій за цей період.");
    return;
  }
  c.append(
    note(
      "Запуски за період: " +
        number(rows.reduce((sum, r) => sum + r.launches, 0)) +
        " · днів з активністю: " +
        rows.length,
    ),
  );
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 600 140");
  svg.setAttribute("role", "img");
  svg.setAttribute(
    "aria-label",
    title + ": " + rows.map((r) => r.day + " — " + r.launches).join(", "),
  );
  svg.classList.add("admin-chart");
  const max = Math.max(1, ...rows.map((r) => r.launches)),
    points = rows.map((r, i) => [
      12 + (rows.length === 1 ? 276 : (i * 576) / (rows.length - 1)),
      122 - (r.launches / max) * 104,
    ]);
  const grid = document.createElementNS(ns, "path");
  grid.setAttribute("d", "M12 122H588 M12 70H588 M12 18H588");
  grid.classList.add("admin-chart-grid");
  svg.append(grid);
  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    points.map(([x, y], i) => (i ? "L" : "M") + x + " " + y).join(" "),
  );
  path.classList.add("admin-chart-line");
  svg.append(path);
  for (const [index, [x, y]] of points.entries()) {
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(x));
    dot.setAttribute("cy", String(y));
    dot.setAttribute("r", rows.length > 90 ? "2" : "3");
    const t = document.createElementNS(ns, "title");
    t.textContent = rows[index].day + ": " + rows[index].launches;
    dot.append(t);
    svg.append(dot);
  }
  c.append(svg);
  const axis = el("div", undefined, "admin-chart-axis");
  axis.append(el("span", rows[0].day), el("span", rows.at(-1).day));
  c.append(axis);
  const detail = el("details"),
    table = el("table", undefined, "admin-table"),
    head = el("tr");
  for (const h of ["Дата", "Запуски", "Активні акаунти"])
    head.append(el("th", h));
  table.append(head);
  for (const row of rows) {
    const tr = el("tr");
    for (const v of [row.day, number(row.launches), number(row.users)])
      tr.append(el("td", v));
    table.append(tr);
  }
  detail.append(el("summary", "Дані графіка"), table);
  c.append(detail);
}
async function confirmAction(root, title, copy, run) {
  if (document.getElementById("admin-confirm")) return;
  const dialog = el("dialog");
  dialog.id = "admin-confirm";
  const h = el("h2", title);
  h.id = "admin-confirm-title";
  dialog.setAttribute("aria-labelledby", h.id);
  const message = el("p", copy),
    status = el("p", "", "admin-error");
  status.setAttribute("role", "alert");
  const cancel = button("Скасувати", () => dialog.close(), "secondary-button"),
    ok = button(
      "Підтвердити",
      async () => {
        ok.disabled = true;
        cancel.disabled = true;
        try {
          await run();
          dialog.close();
        } catch (e) {
          status.textContent = errorText(e);
          ok.disabled = false;
          cancel.disabled = false;
        }
      },
      "primary-button",
    );
  cancel.autofocus = true;
  const actions = el("div", undefined, "dialog-actions");
  actions.append(cancel, ok);
  dialog.append(h, message, status, actions);
  const leave = () => dialog.close();
  window.addEventListener("popstate", leave);
  dialog.addEventListener(
    "close",
    () => {
      window.removeEventListener("popstate", leave);
      dialog.remove();
      if (root.isConnected)
        root
          .querySelector(".admin-nav button.active")
          ?.focus({ preventScroll: true });
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
}
const errorText = (e) =>
  ({
    "admin-forbidden": "Немає прав адміністратора. Можливо, доступ відкликано.",
    "admin-owner-required": "Ця дія доступна лише власнику.",
    "admin-protected-account": "Цей акаунт захищено від такої дії.",
    "admin-reauthentication-required":
      "Для підтвердження e-mail вийди з SchoolToday+ й увійди знову.",
    "vtoday-access-blocked": "Доступ до SchoolToday+ заблоковано.",
    "invalid-contact-email": "Перевір адресу e-mail.",
    "admin-user-not-found": "Користувача не знайдено.",
    offline: "Для адмінпанелі потрібне з’єднання з сервером.",
  })[e.code] || "Не вдалося отримати дані або виконати дію. Спробуй ще раз.";

export function renderAdmin() {
  const root = el("div", undefined, "admin-view");
  root.dataset.admin = "true";
  return root;
}
export async function mountAdmin(root, api, session) {
  const current = root.adminState || {
    tab: "overview",
    days: 30,
    page: 0,
    search: "",
    version: 0,
  };
  root.adminState = current;
  const importantAction = async (root, title, copy, run) => {
    if (importantConfirmationsEnabled(session.cacheScope))
      return confirmAction(root, title, copy, run);
    if (current.writing) return;
    current.writing = true;
    try {
      await run();
    } catch (e) {
      stamp.textContent = errorText(e);
    } finally {
      current.writing = false;
    }
  };
  const authority = session.admin;
  root.replaceChildren();
  if (!navigator.onLine) {
    empty(
      root,
      "Адмінпанель працює онлайн. Адміністративні дані не зберігаються в офлайн-кеші.",
    );
    return;
  }
  if (!["owner", "admin"].includes(authority?.role)) {
    empty(
      root,
      "Адміністративний доступ відсутній. Якщо права щойно надано, відкрий застосунок повторно.",
    );
    return;
  }
  const nav = el("nav", undefined, "admin-nav");
  nav.setAttribute("aria-label", "Розділи адмінпанелі");
  const toolbar = el("div", undefined, "admin-toolbar"),
    select = el("select"),
    refresh = button("Оновити", () => load(), "secondary-button");
  select.setAttribute("aria-label", "Період статистики");
  for (const days of [1, 7, 30, 90, 365]) {
    const o = el("option", days === 1 ? "Сьогодні" : days + " днів");
    o.value = days;
    select.append(o);
  }
  select.value = current.days;
  select.addEventListener("change", () => {
    current.days = Number(select.value);
    load();
  });
  toolbar.append(select, refresh);
  const stamp = el("p", "", "muted admin-note"),
    pane = el("div", undefined, "admin-pane");
  stamp.setAttribute("role", "status");
  root.append(nav, toolbar, stamp, pane);
  for (const [key, title] of Object.entries(titles)) {
    const b = button(
      title,
      () => {
        current.tab = key;
        current.user = null;
        load();
      },
      "admin-tab",
    );
    b.dataset.adminTab = key;
    nav.append(b);
  }
  const read = (action, params = {}) =>
    api(
      "/api/admin/" +
        action +
        "?" +
        new URLSearchParams({ days: current.days, ...params }),
    );
  const mutate = (action, data) =>
    api("/api/admin/" + action, {
      method: "POST",
      data: { ...data, confirm: true },
    });
  async function load() {
    const version = ++current.version;
    for (const b of nav.children) {
      b.classList.toggle("active", b.dataset.adminTab === current.tab);
      b.setAttribute(
        "aria-current",
        b.dataset.adminTab === current.tab ? "page" : "false",
      );
    }
    const action =
      current.tab === "users" && current.user ? "user" : current.tab;
    select.hidden = !["overview", "users"].includes(current.tab);
    pane.replaceChildren(note("Завантаження…"));
    pane.setAttribute("aria-busy", "true");
    try {
      const data = await read(action, {
        ...(action === "users"
          ? { search: current.search, page: current.page }
          : {}),
        ...(action === "user" ? { id: current.user } : {}),
      });
      if (!root.isConnected || version !== current.version) return;
      pane.replaceChildren();
      stamp.textContent = "Оновлено · " + times(Date.now());
      if (action === "overview") overview(data);
      else if (action === "users") users(data);
      else if (action === "user") user(data);
      else if (action === "system") system(data);
      else management(data);
    } catch (e) {
      if (root.isConnected && version === current.version) {
        pane.replaceChildren(note(errorText(e)));
      }
    } finally {
      if (version === current.version) pane.removeAttribute("aria-busy");
    }
  }
  function overview(data) {
    const grid = el("div", undefined, "admin-metrics");
    for (const [label, value] of [
      ["Користувачі", data.users],
      ["Браузери в історії", data.devices],
      ["Активні сеанси", data.activeSessions],
      ["Підключені пристрої", data.connectedDevices],
      ["Нещодавно активні", data.online],
      ["Нові акаунти за період", data.newUsers],
      ["Нові браузери за період", data.newDevices],
    ])
      metric(grid, label, value);
    pane.append(grid);
    const launches = card("Запуски застосунку");
    for (const row of data.launches)
      pair(
        launches,
        row.days === 1 ? "Сьогодні" : "За " + row.days + " днів",
        number(row.value),
      );
    pane.append(launches);
    series(pane, data.series, "Активність за днями");
    pane.append(
      note(
        "Облік почався " +
          times(data.started) +
          ". Історичні входи й запуски не відновлюються; старі сеанси потраплять у статистику після повторного входу. Дні графіка — за Києвом.",
      ),
    );
    const definitions = el("details"),
      list = el("ul");
    for (const text of [
      "Користувач — унікальний e-mail успішного входу School Today; зміна ID учня не створює новий акаунт у статистиці.",
      "Підключений пристрій — браузер або PWA з чинним сеансом. Повторний вхід у тому самому середовищі не створює новий пристрій. Історія містить також завершені й старі неперевірені записи; це не кількість фізичних телефонів. Інший браузер, перевстановлення чи очищення cookies можуть утворити окремий запис; апаратний fingerprint не збираємо.",
      "Сеанс — окремий вхід до SchoolToday+, до виходу, відкликання або закінчення строку.",
      "Запуск — відкриття чи оновлення сторінки після входу. Перемикання вкладок і повернення з фону не є новим запуском.",
      "Нещодавно активний — запит або сигнал відкритого застосунку за останні 2,5 хвилини. Це приблизний статус на час оновлення.",
      "Нові акаунти, пристрої, графік і запуски — за календарними днями, за часом Києва.",
    ])
      list.append(el("li", text));
    definitions.append(el("summary", "Як рахуються показники"), list);
    pane.append(definitions);
  }
  function users(data) {
    const form = el("form", undefined, "admin-search"),
      input = el("input"),
      submit = button("Знайти", () => {}, "secondary-button");
    submit.type = "submit";
    input.type = "search";
    input.placeholder = "E-mail або ID School Today";
    input.setAttribute("aria-label", "Пошук користувачів");
    input.value = current.search;
    form.append(input, submit);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      current.search = input.value;
      current.page = 0;
      load();
    });
    pane.append(form, note("Знайдено: " + number(data.total)));
    for (const u of data.users) {
      const row = button(
        "",
        () => {
          current.user = u.id;
          load();
        },
        "admin-user-row",
      );
      const copy = el("span");
      copy.append(
        el("strong", u.email),
        el(
          "small",
          u.blocked
            ? "Заблокований"
            : u.online
              ? "Нещодавно активний"
              : "Активність: " + times(u.last_seen),
          u.blocked ? "danger-text" : "muted",
        ),
        el(
          "small",
          (u.connectedDevices ?? u.devices) +
            " підключ. · " +
            u.activeSessions +
            " сеанс.",
          "muted",
        ),
      );
      row.append(copy, icon("next"));
      pane.append(row);
    }
    if (!data.users.length) empty(pane, "Користувачів за цим запитом немає.");
    const pages = el("div", undefined, "admin-pagination"),
      prev = button(
        "Попередні",
        () => {
          current.page--;
          load();
        },
        "secondary-button",
      ),
      next = button(
        "Наступні",
        () => {
          current.page++;
          load();
        },
        "secondary-button",
      );
    prev.disabled = !data.page;
    next.disabled = (data.page + 1) * 25 >= data.total;
    pages.append(prev, next);
    pane.append(pages);
  }
  function user(data) {
    const u = data.user;
    pane.append(
      button(
        "← До списку",
        () => {
          current.user = null;
          load();
        },
        "text-button",
      ),
    );
    const profile = card(u.email);
    for (const [label, value] of [
      ["ID School Today", u.pupil],
      ["ID SchoolToday+", u.id],
      ["Перший вхід", times(u.first_seen)],
      ["Остання активність", times(u.last_seen)],
      [
        "Стан",
        u.blocked
          ? "Заблокований"
          : u.online
            ? "Нещодавно активний"
            : "Неактивний",
      ],
      ["Підключених пристроїв", u.connectedDevices ?? u.devices],
      ["Браузерів в історії", u.devices],
      ["Активних сеансів", u.activeSessions],
      ["Потребують перевірки", u.unverifiedSessions || 0],
    ])
      pair(profile, label, value);
    pane.append(profile);
    if (
      authority.canBlock &&
      u.role !== "owner" &&
      (authority.canManage || u.role === "user")
    ) {
      const action = u.blocked ? "Розблокувати" : "Заблокувати";
      pane.append(
        button(
          action + " доступ до SchoolToday+",
          () =>
            importantAction(
              root,
              action + " користувача?",
              u.email +
                ". Це стосується тільки SchoolToday+; дані School Today не зміняться.",
              async () => {
                await mutate("block", { id: u.id, blocked: !u.blocked });
                await load();
              },
            ),
          "secondary-button",
        ),
      );
    }
    series(pane, data.series, "Запуски користувача");
    pane.append(deviceSection(data));
  }
  function system(data) {
    const health = card("Бекенд");
    pair(health, "Стан", "Працює · відповідь сервера отримано");
    pair(health, "Час сервера", times(data.now));
    pair(health, "Версія адаптера", data.backendVersion || "—");
    pair(
      health,
      "Адміністративне сховище",
      data.adminStorageBytes === null
        ? "Недоступно"
        : number(Math.round(data.adminStorageBytes / 1024)) + " KB",
    );
    health.append(
      note(
        "Розмір стосується лише адміністративної бази; це не повне сховище акаунта Cloudflare. Доступність School Today перевіряється під час звичайної синхронізації.",
      ),
    );
    pane.append(health);
    const today = new Date(data.now).toISOString().slice(0, 10),
      m = data.metrics.find((r) => r.day === today) || {},
      c = card("Зафіксовані запити сьогодні (UTC)");
    pair(c, "Запити до API й головної сторінки", number(m.requests));
    pair(c, "Серверні помилки 5xx", number(m.errors));
    pair(c, "Відхилені запити 4xx", number(m.rejected));
    pair(
      c,
      "Середній час відповіді",
      m.requests ? Math.round(m.duration_ms / m.requests) + " мс" : "—",
    );
    pair(c, "Відповіді довші за 3 с", number(m.slow));
    c.append(
      note(
        "Це власні пакетні лічильники без URL і вмісту запитів. Останній неповний пакет може втратитися при перезапуску ізоляту. Статика, внутрішні RPC та помилки до запуску Worker не охоплені; це не офіційне споживання квот Cloudflare.",
      ),
    );
    pane.append(c);
    const quota = card("Cloudflare Free");
    pair(
      quota,
      "Worker-запити / день",
      number(data.limits.workerRequestsDaily),
    );
    pair(
      quota,
      "Durable Object-запити / день",
      number(data.limits.doRequestsDaily),
    );
    pair(
      quota,
      "Читання SQL-рядків / день",
      number(data.limits.sqlRowsReadDaily),
    );
    pair(
      quota,
      "Запис SQL-рядків / день",
      number(data.limits.sqlRowsWrittenDaily),
    );
    pair(quota, "Спільне сховище DO", "5 GB");
    quota.append(
      note(
        "Це ліміти тарифу, а не залишок. Квоти спільні для акаунта Cloudflare; при вичерпанні безкоштовних квот можливі відмови.",
      ),
      note(data.officialUsageReason),
    );
    pane.append(quota);
    const push = card("Push-сповіщення");
    if (data.push) {
      pair(push, "Активні підписки", number(data.push.activeSubscriptions));
      pair(
        push,
        "Фонові цикли сьогодні (UTC)",
        number(data.push.cyclesToday) +
          " / " +
          number(data.push.dailyCycleBudget),
      );
      const totals = data.push.deliveries.reduce((a, d) => {
        for (const k of ["sent", "retry", "rejected", "gone"])
          a[k] = (a[k] || 0) + d[k];
        return a;
      }, {});
      pair(push, "Прийнято провайдером (до 31 дня)", number(totals.sent));
      pair(push, "Спроби з повторною доставкою", number(totals.retry));
      pair(push, "Відхилені спроби", number(totals.rejected));
      pair(push, "Недійсні підписки", number(totals.gone));
      push.append(
        note(data.push.deliveryMeaning),
        note(
          "Облік спроб доставки почався з появою адмінпанелі; попередня історія не відновлюється.",
        ),
        note(
          "Ліміт циклів — внутрішній бюджет SchoolToday+ для зменшення навантаження на School Today, не квота Cloudflare.",
        ),
      );
    } else empty(push, "Метрики Push зараз недоступні.");
    pane.append(push);
    const history = el("details"),
      table = el("table", undefined, "admin-table"),
      h = el("tr");
    for (const s of ["Дата UTC", "Запити", "5xx"]) h.append(el("th", s));
    table.append(h);
    for (const row of data.metrics) {
      const tr = el("tr");
      for (const v of [row.day, number(row.requests), number(row.errors)])
        tr.append(el("td", v));
      table.append(tr);
    }
    history.append(el("summary", "Історія запитів за 30 днів"), table);
    pane.append(history);
  }
  function management(data) {
    const list = card("Адміністратори");
    for (const a of data.admins) {
      const row = el("div", undefined, "admin-device");
      row.append(
        el("strong", a.email),
        note(
          a.role === "owner"
            ? "Власник · повний доступ"
            : a.canBlock
              ? "Адміністратор · перегляд і блокування звичайних користувачів"
              : "Адміністратор · лише перегляд",
        ),
      );
      if (data.canManage && a.role !== "owner") {
        row.append(
          button(
            "Змінити права",
            () => {
              email.value = a.email;
              canBlock.checked = a.canBlock;
              email.focus();
            },
            "text-button",
          ),
          button(
            "Відкликати доступ",
            () =>
              importantAction(
                root,
                "Відкликати адміністративні права?",
                a.email,
                async () => {
                  await mutate("revoke", { email: a.email });
                  await load();
                },
              ),
            "text-button danger-text",
          ),
        );
      }
      list.append(row);
    }
    pane.append(list);
    const email = el("input"),
      canBlock = el("input");
    email.type = "email";
    email.required = true;
    email.autocomplete = "off";
    email.placeholder = "E-mail School Today";
    email.setAttribute("aria-label", "E-mail адміністратора");
    canBlock.type = "checkbox";
    if (data.canManage) {
      const c = card("Надати або змінити права"),
        form = el("form"),
        label = el("label", undefined, "admin-check");
      label.append(
        canBlock,
        el("span", "Дозволити блокування звичайних користувачів"),
      );
      const save = button("Зберегти права", () => {}, "primary-button");
      save.type = "submit";
      form.append(email, label, save);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const target = email.value;
        const block = canBlock.checked;
        importantAction(
          root,
          "Зберегти права адміністратора?",
          target +
            " · " +
            (block
              ? "Перегляд і блокування звичайних користувачів."
              : "Лише перегляд."),
          async () => {
            await mutate("grant", { email: target, canBlock: block });
            await load();
          },
        );
      });
      c.append(
        form,
        note(
          "Доступ активується після успішного входу за цим e-mail. Лише власник може призначати адміністраторів та змінювати публічний контакт.",
        ),
      );
      pane.append(c);
    }
    const contact = card("Конфіденційність"),
      link = el("a", "Відкрити сторінку конфіденційності");
    link.href = "/privacy.html";
    link.target = "_blank";
    link.rel = "noopener";
    contact.append(link);
    if (data.canManage) {
      const form = el("form"),
        input = el("input"),
        save = button("Зберегти контакт", () => {}, "secondary-button");
      input.type = "email";
      input.required = true;
      input.value = data.contact || "";
      input.setAttribute("aria-label", "Публічний контакт щодо даних");
      save.type = "submit";
      form.append(
        input,
        note(
          "Цю адресу бачитимуть усі відвідувачі. Вона не змінює e-mail власника та адміністративні права.",
        ),
        save,
      );
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const email = input.value;
        importantAction(root, "Змінити публічний контакт?", email, async () => {
          await mutate("contact", { email });
          await load();
        });
      });
      contact.append(form);
    } else contact.append(note(data.contact || "Контакт не вказано"));
    pane.append(contact);
    const audit = card("Журнал важливих дій"),
      labels = {
        block: "Блокування",
        unblock: "Розблокування",
        "grant-reader": "Надано перегляд",
        "grant-moderator": "Надано перегляд і блокування",
        "revoke-admin": "Відкликано права",
        "privacy-contact": "Змінено контакт",
      };
    for (const row of data.audit) {
      const item = el("div", undefined, "admin-device");
      item.append(
        el("strong", labels[row.action] || row.action),
        note(row.target),
        note(times(row.at) + " · " + row.actor),
      );
      audit.append(item);
    }
    if (!data.audit.length) empty(audit, "Адміністративних дій ще не було.");
    audit.append(note("Останні 100 дій; журнал зберігається 180 днів."));
    pane.append(audit);
  }
  await load();
}

function sessionRow(s) {
  const row = el("div", undefined, "admin-device");
  row.append(
    el(
      "strong",
      s.active
        ? "Активний"
        : s.paused
          ? "Призупинений блокуванням"
          : s.requiresSourceCheck
            ? "Потребує перевірки School Today"
            : !s.ended && s.expires <= Date.now()
              ? "Строк дії минув"
              : "Завершений",
    ),
    note("Вхід: " + times(s.created) + " · Активність: " + times(s.last_seen)),
    note("Дійсний до: " + times(s.expires)),
  );
  if (s.ended) row.append(note("Завершено: " + times(s.ended)));
  const reason = {
    replaced: "Повторний вхід на цьому пристрої",
    logout: "Вихід із застосунку",
    revoked: "Доступ відкликано",
    expired: "Завершився строк неактивності",
    "source-expired": "School Today потребує нового входу",
    "session-expired": "School Today потребує нового входу",
    "source-account-changed": "School Today повернув інший акаунт",
  }[s.end_reason];
  if (reason) row.append(note(reason));

  return row;
}
function historyGroup(label, items) {
  const group = el("details", undefined, "admin-history");
  group.append(el("summary", label + " · " + items.length), ...items);
  return group;
}
export function deviceSection({ user, devices, sessions }) {
  const panel = card("Пристрої та сеанси");
  panel.classList.add("settings-view", "admin-devices");
  const list = el("div", undefined, "managed-sessions");
  const groups = new Map(devices.map((d) => [d.id, { d, rows: [] }]));
  // Device and login history are independently bounded. Retain sessions
  // outside the device page by their server-side key, never by name or UA.
  for (const s of sessions) {
    if (!groups.has(s.device_id))
      groups.set(s.device_id, {
        d: {
          device: s.device || "Пристрій",
          browser: s.browser || "Браузер",
          os: s.os,
          city: s.city,
          country: s.country,
        },
        rows: [],
      });
    groups.get(s.device_id).rows.push(s);
  }
  const previous = [];
  for (const { d, rows } of groups.values()) {
    const live = rows.filter((s) => s.active);
    const count = user.blocked ? 0 : (d.active_sessions ?? live.length);
    const recent = rows.filter(
      (s) => !s.active && (s.paused || s.requiresSourceCheck),
    );
    const past = rows.filter(
      (s) => !s.active && !s.paused && !s.requiresSourceCheck,
    );
    const subtitle = count
      ? "Активних сеансів · " + count
      : recent.length
        ? user.blocked
          ? "Призупинено"
          : "Потрібна перевірка"
        : "Остання активність · " + times(d.last_seen || rows[0]?.last_seen);
    const { card: entry, body } = deviceCard(
      d,
      [
        ["Перший вхід", d.first_seen && times(d.first_seen)],
        ["Активність", d.last_seen && times(d.last_seen)],
      ],
      { active: count > 0, subtitle },
    );
    body.append(...live.map(sessionRow), ...recent.map(sessionRow));
    if (past.length)
      body.append(historyGroup("Завершені входи", past.map(sessionRow)));
    if (count || recent.length) list.append(entry);
    else previous.push(entry);
  }
  if (!list.childElementCount) panel.append(note("Активних сеансів немає."));
  else panel.append(list);
  if (previous.length)
    panel.append(historyGroup("Попередні пристрої", previous));
  panel.append(
    note(
      "Дані пристрою за останнім підключенням. Місце за IP приблизне. Показано до 100 пристроїв і 100 входів.",
    ),
  );
  return panel;
}
