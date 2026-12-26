import { importantConfirmationsEnabled } from "./confirmation-preference.js";
import { laboratoryReads } from "./laboratory-cache.js";
import { isolatedContent } from "./lesson-content.js";
import { el, button, icon } from "./ui.js";
import { render } from "./render.js";
import { richEditor } from "./laboratory-editor.js";
export function formatRecordDate(value, dateOnly = false) {
  if (!value) return "Не вказано";
  const zoned = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  const input = dateOnly
    ? value.slice(0, 10) + "T00:00:00Z"
    : value + (zoned ? "" : "Z");
  const formatted = new Intl.DateTimeFormat("uk-UA", {
    timeZone: !dateOnly && zoned ? "Europe/Kyiv" : "UTC",
    dateStyle: "long",
    ...(dateOnly ? {} : { timeStyle: "short" }),
  }).format(new Date(input));
  return formatted + (!dateOnly && !zoned ? " (часовий пояс не вказаний)" : "");
}
export function renderLaboratory() {
  return el("div", undefined, "laboratory-view lab-workspace");
}
export async function mountLaboratory(
  root,
  api,
  session,
  isCurrent = () => true,
  { readTimeoutMs = 90000, target, navigate, mediaActions, remember } = {},
) {
  if (!session?.authenticated) {
    root.labGeneration = null;
    root.labMounted = false;
    root.replaceChildren(el("p", "Увійдіть, щоб відкрити Лабораторію."));
    return;
  }
  if (root.labMounted) return root.refreshLaboratory?.(target);
  const reads = laboratoryReads(session);
  let forceReads = false;
  const generation = {};
  root.labGeneration = generation;
  const alive = () =>
    root.isConnected && isCurrent() && root.labGeneration === generation;
  root.labMounted = true;
  let screen = 0,
    current = target || { type: "courses" },
    course,
    lesson,
    dirty = false,
    preparing = false,
    saving = false;
  const status = el("div", undefined, "laboratory-status lab-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const tabs = el("nav", undefined, "lab-tabs");
  tabs.setAttribute("aria-label", "Розділи Лабораторії");
  const pane = el("section", undefined, "lab-pane");
  root.replaceChildren(tabs, status, pane);
  let dialog;
  const imageUrls = new Map();
  function overlay(
    title,
    description,
    {
      kind = "info",
      action,
      actionLabel = "Повторити читання",
      danger = false,
      closeLabel = "Зрозуміло",
      close = true,
      sheet = false,
    } = {},
  ) {
    dialog?.close();
    const d = el(
      "dialog",
      undefined,
      "lab-overlay" + (sheet ? " lab-sheet" : ""),
    );
    dialog = d;
    d.setAttribute("aria-label", title);
    d.setAttribute("role", kind === "confirm" ? "dialog" : "alertdialog");
    const body = el("div", undefined, "lab-overlay-card"),
      art = el("div", undefined, "lab-overlay-art " + kind);
    art.append(
      icon(
        kind === "success"
          ? "check"
          : kind === "confirm"
            ? "laboratory"
            : kind === "forbidden"
              ? "profile"
              : "refresh",
      ),
    );
    if (!sheet) body.append(art);
    body.append(el("h2", title));
    if (typeof description === "string")
      body.append(el("p", description, "lab-overlay-message"));
    else body.append(description);
    if (action) {
      const b = button(
        actionLabel,
        async () => {
          b.disabled = true;
          await action(d, b);
        },
        danger ? "lab-danger-button" : "lab-primary-button",
      );
      body.append(b);
    }
    if (close)
      body.append(button(closeLabel, () => d.close(), "lab-secondary-button"));
    d.append(body);
    document.body.append(d);
    d.addEventListener(
      "close",
      () => {
        d.remove();
        if (dialog === d) dialog = null;
      },
      { once: true },
    );
    d.addEventListener("cancel", (e) => {
      if (saving) e.preventDefault();
    });
    d.showModal();
    if (sheet) {
      const title = d.querySelector("h2");
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
    return d;
  }
  root.beforeLeave = async () => {
    if (preparing || saving) {
      overlay(
        "Триває збереження",
        "Дочекайтеся відповіді або перевірки стану. Повторний запис не виконується.",
      );
      return false;
    }
    if (!dirty) return true;
    return new Promise((resolve) => {
      const d = overlay(
        "Залишити редактор?",
        "Є незбережені зміни. Збережіть їх або вийдіть без збереження.",
        {
          kind: "confirm",
          actionLabel: "Вийти без збереження",
          closeLabel: "Продовжити редагування",
          danger: true,
          action: (d) => {
            dirty = false;
            resolve(true);
            d.close();
          },
        },
      );
      d.addEventListener("close", () => resolve(false), { once: true });
    });
  };
  const beforeUnload = (e) => {
    if (alive() && dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  window.addEventListener("beforeunload", beforeUnload);
  const observer = new window.MutationObserver(() => {
    if (!root.isConnected) {
      dialog?.close();
      root.labMounted = false;
      if (root.labGeneration === generation) root.labGeneration = null;
      for (const value of imageUrls.values())
        value.then((url) => URL.revokeObjectURL(url)).catch(() => {});
      imageUrls.clear();
      window.removeEventListener("beforeunload", beforeUnload);
      observer.disconnect();
    }
  });
  observer.observe(root.parentNode, { childList: true });
  function state(kind, message, retry) {
    if (!alive()) return;
    status.dataset.state = kind;
    pane.setAttribute("aria-busy", String(kind === "loading"));
    status.replaceChildren();
    if (kind === "loading") {
      const spinner = el("span", undefined, "laboratory-spinner");
      spinner.setAttribute("aria-hidden", "true");
      status.append(spinner);
    }
    status.append(el("span", message));
    if (retry)
      status.append(button("Повторити читання", retry, "lab-text-button"));
    if (kind === "loading" && !dialog?.open) {
      const bounds = status.getBoundingClientRect(),
        top =
          document.getElementById("app-header")?.getBoundingClientRect()
            .bottom || 0;
      if (bounds.top < top || bounds.bottom > window.innerHeight)
        status.scrollIntoView?.({
          block: "nearest",
          behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")
            .matches
            ? "instant"
            : "smooth",
        });
    }
  }
  function error(e, retry, write = false) {
    if (!alive()) return;
    const code = e?.code;
    let kind = "error",
      title = "Не вдалося виконати дію",
      message =
        "Сервер повернув неочікувану відповідь. Ваші незбережені зміни залишаються в редакторі.";
    if (
      ["request-timeout", "upstream-request-timeout"].includes(code) ||
      e?.name === "TimeoutError"
    ) {
      kind = "timeout";
      title = "Час очікування вичерпано";
      message =
        "School Today не встиг відповісти. Можна повторити лише читання.";
    } else if (
      e?.network ||
      ["offline", "upstream-network-unavailable"].includes(code)
    ) {
      kind = "network";
      title = "Мережева помилка";
      message =
        "Перевірте підключення до інтернету. Втрата зв’язку не означає відсутність прав.";
    } else if (
      e?.status === 403 ||
      [
        "access-denied",
        "admin-forbidden",
        "laboratory-course-permission-required",
        "laboratory-delete-not-owned",
        "laboratory-object-permission-required",
      ].includes(code)
    ) {
      kind = "forbidden";
      title = "Немає доступу (403)";
      message =
        code === "laboratory-delete-not-owned"
          ? "Видаляти можна лише уроки, створення яких підтвердила й записала Лабораторія для вашого акаунта."
          : "School Today або сервер SchoolToday+ не дозволив цю дію для поточного акаунта й об’єкта. Адмін-роль SchoolToday+ не замінює права вчителя чи дозвіл автора.";
    } else if (
      e?.status === 404 ||
      ["source-not-found", "source-handle-not-found"].includes(code)
    ) {
      kind = "not-found";
      title = "Об’єкт не знайдено (404)";
      message =
        "Урок міг бути видалений або посилання застаріло. Оновіть список курсів.";
    } else if (code === "lesson-content-preservation-required") {
      title = "Вбудований блок потрібно зберегти";
      message =
        "Під час редагування зник захищений блок оформлення або інтерактивного вмісту. Запис не підготовлено. Скасуйте останню зміну кнопкою «Скасувати» в редакторі; чернетка залишається на екрані.";
      retry = null;
    } else if (code === "laboratory-operation-in-progress") {
      title = "Урок уже обробляється";
      message =
        "Інший пристрій уже розпочав операцію з цим уроком. Спочатку перевірте поточний стан; запис не повторюється.";
    } else if (code === "laboratory-source-changed") {
      title = "Матеріал уже змінився";
      message =
        "Хтось оновив урок після вашого відкриття. Запис заблоковано. Перечитайте матеріал перед наступною правкою.";
    } else if (code === "laboratory-upload-unsupported") {
      title = "Файл поки не підтримується";
      message =
        "Наразі можна додати один непорожній TXT-файл до 1 МБ. Інші типи серверного завантаження ще не підтверджені.";
    } else if (code === "laboratory-contract-unrecognized") {
      title = "Формат School Today змінився";
      message =
        "Не вдалося надійно прочитати форму. Запис заблоковано, щоб зберегти матеріали.";
    } else if (code === "laboratory-source-rejected") {
      title = "School Today відхилив дані";
      message =
        "Сервер не прийняв форму. Перевірте назву, зміст та обмеження полів. Ваші зміни залишаються в редакторі; автоматичного повтору немає.";
    } else if (code === "confirmation-expired") {
      title = "Підтвердження вже завершилося";
      message =
        "Одноразове підтвердження використане або застаріло. Перечитайте матеріал; запис не повторюється.";
    }
    if (write && ![400, 403, 404, 409, 415, 422].includes(e?.status))
      message +=
        " Результат запису може бути невідомим. Спочатку перевірте стан; POST не повторюється.";
    state(kind, title, retry);
    overlay(title, message, {
      kind,
      action: retry
        ? async (d) => {
            d.close();
            await retry();
          }
        : null,
    });
  }
  async function request(path, options = {}) {
    if (
      (options.method || "GET") === "GET" &&
      /^\/api\/laboratory\/(catalog|outline|material)(?:\?|$)/.test(path)
    ) {
      const u = new URL(path, "https://vtoday.invalid");
      if (u.pathname.endsWith("/material"))
        u.searchParams.set("view", "visual");
      const key = u.pathname + u.search;
      if (forceReads) u.searchParams.set("fresh", "1");
      return reads.read(key, () => network(u.pathname + u.search, options), {
        fresh: forceReads,
      });
    }
    if (path.endsWith("/confirm")) reads.clear();
    return network(path, options).catch((e) => {
      if ([401, 403, 404].includes(e?.status)) reads.clear();
      throw e;
    });
  }
  async function network(path, options = {}) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        api(path, { ...options, signal: controller.signal }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject({ code: "request-timeout" });
            controller.abort();
          }, readTimeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function load(label, work, retry) {
    const token = ++screen;
    state("loading", label);
    try {
      const result = await work();
      if (!alive() || token !== screen) return null;
      state("success", "Дані завантажено.");
      if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
        pane.animate?.(
          [
            { opacity: 0, transform: "translateY(8px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          { duration: 200, easing: "ease-out" },
        );
      return result;
    } catch (e) {
      if (alive() && token === screen) error(e, retry);
      return null;
    }
  }
  async function go(view, { replace = false } = {}) {
    if (dirty && !(await root.beforeLeave())) return;
    if (navigate) {
      navigate(view, { replace });
      return;
    }
    current = view;
    await show();
  }
  function tabBar() {
    tabs.replaceChildren();
    for (const [type, label, name] of [
      ["courses", "Курси", "course"],
      ["record", "Мої дані", "profile"],
    ]) {
      const b = button("", () => go({ type }), "lab-tab");
      b.append(icon(name), el("span", label));
      b.setAttribute(
        "aria-current",
        type === (current.type === "record" ? "record" : "courses")
          ? "page"
          : "false",
      );
      tabs.append(b);
    }
    tabs.hidden = ["course", "material", "edit", "create"].includes(
      current.type,
    );
  }
  function heading(eyebrow, title, subtitle) {
    const h = el("div", undefined, "lab-section-heading");
    h.append(el("span", eyebrow, "lab-eyebrow"), el("h2", title));
    if (subtitle) h.append(el("p", subtitle, "lab-hint"));
    return h;
  }
  function empty(title, message) {
    const d = el("div", undefined, "lab-empty");
    d.append(icon("books"), el("h3", title), el("p", message));
    return d;
  }
  function pill(text, kind = "") {
    return el("span", text, "lab-pill " + kind);
  }
  function crumbs(items) {
    const nav = el("nav", undefined, "lab-breadcrumbs");
    nav.setAttribute("aria-label", "Шлях до матеріалу");
    for (const [label, view] of items)
      nav.append(button(label, () => go(view), "lab-text-button"));
    return nav;
  }
  const actions = {
    image:
      mediaActions?.image ||
      (async (id) => {
        if (!imageUrls.has(id))
          imageUrls.set(
            id,
            request("/api/files/" + encodeURIComponent(id), {
              binary: true,
            }).then((blob) => URL.createObjectURL(blob)),
          );
        return imageUrls.get(id);
      }),
    attachment: mediaActions?.attachment,
    filter: () =>
      overlay(
        "Лише перегляд",
        "Цей екран показує надані School Today відомості. Змінювати фільтри й записи можна у відповідному розділі застосунку.",
      ),
    preview: () =>
      overlay(
        "Лише перегляд",
        "Ця дія виконується через окремий підтверджений інструмент.",
      ),
    resource: (id) => readDetail(id),
    download: async (id, label) => {
      state("loading", "Завантаження файла…");
      try {
        const blob = await request("/api/files/" + encodeURIComponent(id), {
          binary: true,
        });
        const href = URL.createObjectURL(blob),
          a = el("a");
        a.href = href;
        a.download = label || "material";
        a.click();
        setTimeout(() => URL.revokeObjectURL(href), 30000);
        state("success", "Файл завантажено.");
      } catch (e) {
        error(e, () => actions.download(id, label));
      }
    },
  };
  const documentView = (doc) =>
    render(doc || { kind: "document", tree: [] }, actions, {
      tableExport: false,
      attachments: !!mediaActions?.attachment,
      fileAttachments: !!mediaActions?.attachment,
    });
  async function readDetail(id) {
    const data = await load(
      "Читання матеріалу…",
      () => request("/api/resources/" + encodeURIComponent(id)),
      () => readDetail(id),
    );
    if (data) {
      const content = documentView(data.value),
        d = overlay("Матеріали заняття", content);
      d.classList.add("lab-detail-overlay");
    }
  }
  const emptyPreferences = () => ({ pinned: [], recent: [] });
  async function courseState(id, action) {
    const result = await request("/api/laboratory/course-state", {
      method: "POST",
      background: action === "visit",
      data: { resourceId: id, action },
    });
    reads.preferences(result.preferences);
    return result;
  }
  function courseAccess(mode) {
    const access = el(
      "span",
      mode === "edit-all"
        ? "Редагують всі"
        : mode === "view"
          ? "Перегляд"
          : "Права уточнюються",
      "lab-access",
    );
    access.prepend(icon(mode === "edit-all" ? "edit" : "lock"));
    return access;
  }
  async function courses() {
    const data = await load(
      "Завантаження курсів…",
      () => request("/api/laboratory/catalog"),
      () => courses(),
    );
    if (!data) return;
    let preferences = data.preferences || emptyPreferences(),
      filter = current.filter || "all";
    const searchWrap = el("div", undefined, "lab-searchbox"),
      search = el("input"),
      clear = button(
        "",
        () => {
          search.value = "";
          draw();
          search.focus();
        },
        "lab-icon-button",
      );
    search.type = "search";
    search.placeholder = "Знайти курс";
    search.maxLength = 200;
    search.setAttribute("aria-label", "Пошук курсу");
    search.value = current.query || "";
    clear.append(icon("close"));
    clear.setAttribute("aria-label", "Очистити пошук");
    searchWrap.append(icon("search"), search, clear);
    const filters = el("div", undefined, "lab-filters"),
      list = el("div", undefined, "lab-course-list"),
      tools = el("div", undefined, "lab-home-tools"),
      refresh = button("", () => courses(), "lab-icon-button");
    refresh.append(icon("refresh"));
    refresh.setAttribute("aria-label", "Оновити курси");
    tools.append(filters, refresh);
    function row(c) {
      const key = c.stableKey || c.id,
        pinned = preferences.pinned.includes(key),
        r = el("div", undefined, "lab-course-row"),
        open = button(
          "",
          () => go({ type: "course", id: c.id }),
          "lab-course-open",
        ),
        art = el("span", undefined, "lab-course-icon"),
        text = el("span", undefined, "lab-course-text");
      art.append(icon("course"));
      text.append(el("strong", c.label), courseAccess(c.mode));
      open.append(art, text, icon("next"));
      const pin = button(
        "",
        async () => {
          pin.disabled = true;
          pin.replaceChildren(el("span", undefined, "laboratory-spinner"));
          try {
            const out = await courseState(c.id, pinned ? "unpin" : "pin");
            if (!alive()) return;
            preferences = out.preferences;
            draw();
            list
              .querySelector(`[data-pin-key="${key}"]`)
              ?.focus({ preventScroll: true });
          } catch (e) {
            error(e, () => courses());
            pin.disabled = false;
            pin.replaceChildren(icon("pin"));
          }
        },
        "lab-icon-button lab-pin" + (pinned ? " is-pinned" : ""),
      );
      pin.dataset.pinKey = key;
      pin.append(icon("pin"));
      pin.setAttribute(
        "aria-label",
        (pinned ? "Відкріпити курс «" : "Закріпити курс «") + c.label + "»",
      );
      pin.setAttribute("aria-pressed", String(pinned));
      r.append(open, pin);
      return r;
    }
    function group(title, items) {
      if (!items.length) return;
      const section = el("section", undefined, "lab-course-group");
      if (title) section.append(el("h3", title));
      const rows = el("div", undefined, "lab-rows");
      items.forEach((c) => rows.append(row(c)));
      section.append(rows);
      list.append(section);
    }
    function draw() {
      list.replaceChildren();
      filters.replaceChildren();
      clear.hidden = !search.value;
      const key = (c) => c.stableKey || c.id,
        byKey = new Map(data.courses.map((c) => [key(c), c]));
      for (const [type, label] of [
        ["all", "Усі"],
        ["pinned", "Закріплені"],
        ["recent", "Недавні"],
      ]) {
        const b = button(
          label,
          () => {
            filter = type;
            draw();
          },
          "lab-filter",
        );
        b.setAttribute("aria-pressed", String(type === filter));
        filters.append(b);
      }
      current = {
        ...current,
        type: "courses",
        filter,
        query: search.value.slice(0, 200),
      };
      remember?.(current);
      const query = search.value.trim().toLocaleLowerCase(),
        matches = (c) =>
          [c.label, ...(c.details || [])]
            .join(" ")
            .toLocaleLowerCase()
            .includes(query);
      const pinned = preferences.pinned
          .map((k) => byKey.get(k))
          .filter(Boolean)
          .filter(matches),
        recent = preferences.recent
          .map((k) => byKey.get(k))
          .filter(Boolean)
          .filter(matches);
      if (filter === "pinned") group("", pinned);
      else if (filter === "recent") group("", recent);
      else if (query) group("", data.courses.filter(matches));
      else {
        group("Закріплені", pinned);
        const recentPreview = recent
          .filter((c) => !preferences.pinned.includes(key(c)))
          .slice(0, 3);
        group("Недавно відкриті", recentPreview);
        group(
          pinned.length || recentPreview.length ? "Усі курси" : "",
          data.courses.filter(
            (c) =>
              !preferences.pinned.includes(key(c)) &&
              !recentPreview.some((r) => key(r) === key(c)),
          ),
        );
      }
      if (!list.children.length)
        list.append(
          empty(
            query
              ? "Нічого не знайдено"
              : filter === "pinned"
                ? "Ще немає закріплених"
                : filter === "recent"
                  ? "Ще немає недавніх курсів"
                  : "Курсів поки немає",
            query
              ? "Спробуйте іншу назву."
              : filter === "pinned"
                ? "Натисніть на шпильку біля потрібного курсу."
                : filter === "recent"
                  ? "Відкриті курси з’являться тут."
                  : "Оновіть список пізніше.",
          ),
        );
    }
    search.addEventListener("input", draw);
    pane.replaceChildren(searchWrap, tools, list);
    draw();
    state("success", "Список завантажено.");
  }
  function chapterPicker(data, selected) {
    const body = el("div", undefined, "lab-chapter-picker"),
      search = el("input", undefined, "lab-search");
    search.type = "search";
    search.placeholder = "Знайти розділ";
    search.setAttribute("aria-label", "Пошук розділу");
    const list = el("div", undefined, "lab-picker-list");
    const draw = () => {
      list.replaceChildren();
      for (const [index, ch] of data.chapters.entries()) {
        if (
          !ch.label
            .toLocaleLowerCase()
            .includes(search.value.toLocaleLowerCase())
        )
          continue;
        const b = button(
          "",
          () => {
            dialog?.close();
            if (ch.id !== selected?.id || ch.loaded === false)
              go({ type: "course", id: ch.id });
          },
          "lab-picker-option",
        );
        b.disabled = !ch.id;
        b.append(
          el("span", String(index + 1).padStart(2, "0"), "lab-picker-number"),
          el("span", ch.label),
        );
        if (ch.id === selected?.id) {
          b.append(icon("check"));
          b.setAttribute("aria-current", "true");
        }
        list.append(b);
      }
      if (!list.children.length)
        list.append(el("p", "Розділів не знайдено.", "lab-hint"));
    };
    search.addEventListener("input", draw);
    body.append(search, list);
    draw();
    overlay("Розділи", body, { sheet: true, closeLabel: "Готово" });
  }
  async function courseView() {
    const data = await load(
      "Завантаження уроків…",
      () =>
        request(
          "/api/laboratory/outline?resourceId=" +
            encodeURIComponent(current.id),
        ),
      () => courseView(),
    );
    if (!data) return;
    course = data.course;
    const selected =
        data.chapters.find((c) => c.loaded) || data.chapters.find((c) => c.id),
      head = el("div", undefined, "lab-course-heading"),
      title = el("div");
    title.append(el("h2", course.label), courseAccess(course.mode));
    head.append(title);
    pane.replaceChildren(crumbs([["Курси", { type: "courses" }]]), head);
    if (!selected) {
      pane.append(
        empty(
          "Розділів поки немає",
          "School Today не надав розділів цього курсу.",
        ),
      );
      return;
    }
    const picker = button(
        "",
        () => chapterPicker(data, selected),
        "lab-chapter-switch",
      ),
      label = el("span");
    label.append(
      el(
        "small",
        "Розділ " +
          (data.chapters.indexOf(selected) + 1) +
          " з " +
          data.chapters.length,
      ),
      el("strong", selected.label),
    );
    picker.append(icon("folder"), label, icon("down"));
    pane.append(picker);
    if (selected.loaded === false) {
      pane.append(
        button(
          "Відкрити розділ",
          () => go({ type: "course", id: selected.id }),
          "lab-primary-button",
        ),
      );
      return;
    }
    const tools = el("div", undefined, "lab-lesson-tools"),
      search = el("input", undefined, "lab-search");
    search.type = "search";
    search.placeholder = "Знайти урок у розділі";
    search.setAttribute("aria-label", "Пошук уроку в розділі");
    tools.append(search);
    if (selected.canCreate)
      tools.append(
        button(
          "+ Урок",
          () => go({ type: "create", id: selected.id, courseId: selected.id }),
          "lab-primary-button lab-new-lesson",
        ),
      );
    pane.append(tools);
    const list = el("div", undefined, "lab-lesson-list lab-rows");
    pane.append(list);
    const draw = () => {
      list.replaceChildren();
      const found = selected.lessons.filter((l) =>
        l.label
          .toLocaleLowerCase()
          .includes(search.value.trim().toLocaleLowerCase()),
      );
      for (const l of found) {
        const b = button(
            "",
            () => go({ type: "material", id: l.id, courseId: selected.id }),
            "lab-lesson-row menu-row",
          ),
          art = el("span", undefined, "lab-lesson-icon");
        art.append(icon(l.lesson ? "file" : "list"));
        const text = el("span");
        text.append(
          el("strong", l.label),
          el(
            "small",
            l.owned ? "Ваш урок" : l.lesson ? "Урок" : "Тест · перегляд",
          ),
        );
        b.append(art, text, icon("next"));
        list.append(b);
      }
      if (!found.length)
        list.append(
          empty(
            search.value ? "Урок не знайдено" : "Розділ порожній",
            search.value
              ? "Перевірте інший розділ."
              : "Тут ще немає матеріалів.",
          ),
        );
    };
    search.addEventListener("input", draw);
    draw();
    // Personal recency only: never a School Today mutation or automatic replay.
    const key = course.stableKey || course.id;
    if (reads.lastVisit !== key) {
      reads.lastVisit = key;
      courseState(course.id, "visit").catch((e) => {
        if (alive()) error(e, () => courseView());
      });
    }
  }
  function assetReader(assets = []) {
    const bySource = new Map(assets.map((a) => [a.source, a.id]));
    return (source) =>
      bySource.has(source) ? actions.image(bySource.get(source)) : null;
  }
  function referenceActions(content = {}) {
    const images = [
      ...new Map(
        (content.assets || [])
          .filter((a) => a.mediaType === "image")
          .map((a) => [a.id, a]),
      ).values(),
    ];
    return {
      imageAction: (source) => {
        const file = images.find((a) => a.source === source);
        return file
          ? () =>
              mediaActions?.viewImage
                ? mediaActions.viewImage(file, images)
                : actions.download(file.id, file.filename || "Фото")
          : null;
      },
      linkAction: (source) => {
        const ref = content.links?.find((a) => a.source === source);
        return ref
          ? () =>
              ref.kind === "file"
                ? actions.download(ref.id, ref.filename || ref.label)
                : readDetail(ref.id)
          : null;
      },
    };
  }
  async function materialView() {
    const data = await load(
      "Читання матеріалу…",
      () =>
        request(
          "/api/laboratory/material?resourceId=" +
            encodeURIComponent(current.id),
        ),
      () => materialView(),
    );
    if (!data) return;
    course = data.course;
    lesson = data;
    const parentId = current.courseId || data.parentId || course.id,
      head = el("div", undefined, "lab-material-heading"),
      text = el("div");
    text.append(el("h2", data.title));
    if (data.owned) text.append(pill("Ваш урок", "editable"));
    head.append(text);
    if (data.canEdit !== false) {
      const edit = button(
        "Редагувати",
        () =>
          go({
            type: "edit",
            id: data.resourceId,
            courseId: parentId,
            owned: data.owned,
          }),
        "lab-primary-button",
      );
      edit.prepend(icon("edit"));
      head.append(edit);
    }
    const content = el("article", undefined, "lab-material-body");
    if (data.content) {
      let fallbackShown = false;
      const fallback = () => {
        if (fallbackShown) return true;
        if (!alive() || !content.isConnected) return false;
        const readable = (n) =>
          (n?.type === "text" && !!n.value?.trim()) ||
          ["image", "media", "link"].includes(n?.type) ||
          n?.children?.some(readable);
        if (!data.document?.tree?.some(readable)) return false;
        fallbackShown = true;
        content.replaceChildren(documentView(data.document));
      };
      for (const [html, label] of [
        [data.content.description, "Зміст уроку"],
        [data.content.homework, "Завдання курсу"],
      ]) {
        if (!html.trim()) continue;
        if (label === "Завдання курсу") content.append(el("h3", label));
        content.append(
          isolatedContent(html, {
            label,
            asset: assetReader(data.content.assets),
            ...referenceActions(data.content),
            onFailure: fallback,
          }).root,
        );
      }
      if (data.attachments?.tree?.length)
        content.append(documentView(data.attachments));
      if (!content.children.length)
        content.append(
          empty(
            "Матеріал поки порожній",
            "У цьому уроці ще немає тексту чи вкладень.",
          ),
        );
    } else content.append(documentView(data.document));
    pane.replaceChildren(
      crumbs([[course.label, { type: "course", id: parentId }]]),
      head,
      content,
    );
  }
  async function editorView() {
    const creating = current.type === "create";
    const data = await load(
      creating ? "Підготовка нового уроку…" : "Перевірка доступу до редактора…",
      () =>
        request(
          "/api/laboratory/" +
            (creating ? "new" : "lesson") +
            "?resourceId=" +
            encodeURIComponent(current.id),
        ),
      () => editorView(),
    );
    if (!data) return;
    lesson = { ...data, owned: data.owned || current.owned };
    pane.replaceChildren(
      crumbs([["До уроків", { type: "course", id: current.courseId }]]),
      heading("", creating ? "Новий урок" : "Редагування уроку"),
    );
    const form = el("form", undefined, "lab-editor-form");
    form.dataset.operation = "write";
    const dirtyNote = el("span", "Без змін", "lab-draft-state");
    const markDirty = () => {
      dirty = true;
      dirtyNote.textContent = "Є незбережені зміни";
      dirtyNote.classList.add("has-changes");
    };

    const nameLabel = el("label", "Назва уроку", "lab-field"),
      name = el("input");
    name.name = "Name";
    name.value = data.values.Name;
    name.defaultValue = name.value;
    name.placeholder = "Назва нового уроку";
    name.required = true;
    name.maxLength = 500;
    nameLabel.append(name);
    name.addEventListener("input", markDirty);
    const description = richEditor(data.values.DescriptionString, {
        label: "Зміст уроку",
        asset: assetReader(data.assets),
        onChange: markDirty,
      }),
      homework = richEditor(data.values.Homework, {
        label: "Завдання курсу",
        asset: assetReader(data.assets),
        onChange: markDirty,
      });
    form.hasLocalDraft = () => dirty;
    const editorTabs = el("div", undefined, "lab-editor-tabs");
    editorTabs.setAttribute("role", "tablist");
    editorTabs.setAttribute("aria-label", "Вміст уроку");
    const contentPanel = el("section", undefined, "lab-editor-panel"),
      homeworkPanel = el("section", undefined, "lab-editor-panel"),
      filesPanel = el("section", undefined, "lab-editor-panel");
    contentPanel.append(description.root);
    homeworkPanel.append(homework.root);
    const panels = [contentPanel, homeworkPanel, filesPanel],
      tabButtons = [];
    const idPrefix = "lab-editor-" + Math.random().toString(36).slice(2);
    function selectPanel(index, focus = false) {
      panels.forEach((p, i) => {
        p.hidden = i !== index;
        tabButtons[i].setAttribute("aria-selected", String(i === index));
        tabButtons[i].tabIndex = i === index ? 0 : -1;
      });
      form.dataset.editorTab = String(index);
      if (focus) tabButtons[index].focus();
    }
    for (const [index, label] of [
      "Зміст",
      "Завдання",
      "Файли" + (data.files.length ? " · " + data.files.length : ""),
    ].entries()) {
      const b = button(label, () => selectPanel(index), "lab-editor-tab"),
        panel = panels[index];
      b.id = idPrefix + "-tab-" + index;
      panel.id = idPrefix + "-panel-" + index;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", b.id);
      b.addEventListener("keydown", (e) => {
        let next;
        if (e.key === "ArrowRight") next = (index + 1) % 3;
        if (e.key === "ArrowLeft") next = (index + 2) % 3;
        if (e.key === "Home") next = 0;
        if (e.key === "End") next = 2;
        if (next !== undefined) {
          e.preventDefault();
          selectPanel(next, true);
        }
      });
      tabButtons.push(b);
      editorTabs.append(b);
    }
    selectPanel(0);
    form.append(nameLabel, editorTabs, ...panels);
    const removed = [];
    const attachments = el("section", undefined, "lab-attachments");
    attachments.append(el("h3", "Вкладення"));
    for (const f of data.files) {
      const label = el("label", undefined, "lab-check"),
        check = el("input");
      check.type = "checkbox";
      check.addEventListener("change", markDirty);
      label.append(check, icon("file"), el("span", "Відкріпити: " + f.name));
      removed.push({ check, id: f.id });
      attachments.append(label);
    }
    const uploadLabel = el(
        "label",
        creating
          ? "Вкладення можна додати після створення уроку."
          : "Додати TXT-файл до 1 МБ",
        "lab-upload",
      ),
      upload = el("input");
    upload.type = "file";
    upload.accept = ".txt,text/plain";
    upload.disabled = creating;
    upload.addEventListener("change", markDirty);
    const selectedFile = el(
      "span",
      creating ? "Спочатку збережіть новий урок" : "Вибрати TXT-файл",
      "lab-upload-picker",
    );
    selectedFile.prepend(icon("paperclip"));
    uploadLabel.append(selectedFile, upload);
    upload.classList.add("lab-native-file");
    upload.addEventListener("change", () => {
      selectedFile.replaceChildren(
        icon("paperclip"),
        document.createTextNode(upload.files[0]?.name || "Вибрати TXT-файл"),
      );
    });
    if (!creating) {
      uploadLabel.tabIndex = 0;
      uploadLabel.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          upload.click();
        }
      });
    }
    uploadLabel.hidden = creating;
    if (creating)
      attachments.append(
        el("p", "Файли можна додати після створення уроку.", "lab-hint"),
      );
    attachments.append(
      uploadLabel,
      el(
        "p",
        "Відкріплення не гарантує видалення файла зі сховища School Today.",
        "lab-hint",
      ),
    );
    filesPanel.append(attachments);
    const permission = el("input");
    permission.type = "checkbox";
    permission.required = true;
    const permitted = el("label", undefined, "lab-check lab-permission");
    permitted.append(
      permission,
      el(
        "span",
        creating
          ? "Маю дозвіл автора або школи створити урок у цьому курсі."
          : lesson.owned
            ? "Маю дозвіл автора або школи редагувати й видаляти цей мій урок."
            : "Маю дозвіл автора або школи редагувати цей урок і його вкладення.",
      ),
    );
    const footer = el("div", undefined, "lab-editor-footer"),
      save = button(
        creating ? "Створити урок" : "Зберегти зміни",
        null,
        "lab-primary-button",
      );
    save.type = "submit";
    footer.append(permitted, dirtyNote, save);
    form.append(footer);
    if (!creating && lesson.owned)
      filesPanel.append(
        button(
          "Видалити мій урок",
          () =>
            permission.checked
              ? prepareDelete(true)
              : overlay(
                  "Потрібен дозвіл",
                  "Спочатку підтвердіть дозвіл автора або школи під редактором.",
                ),
          "lab-delete-link",
        ),
      );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (preparing || saving || save.disabled) return;
      preparing = true;
      let p;
      save.disabled = true;
      save.textContent = "Перевірка змін…";
      state("loading", "Перевірка змін…");
      try {
        const values = {
            Name: name.value,
            DescriptionString: description.value,
            Homework: homework.value,
          },
          meta = {
            resourceId: data.resourceId,
            revision: data.revision,
            permissionConfirmed: permission.checked,
            values,
            removedFiles: removed
              .filter((x) => x.check.checked)
              .map((x) => x.id),
          };
        if (creating)
          p = await request("/api/laboratory/create-preview", {
            method: "POST",
            data: meta,
          });
        else {
          const form = new FormData();
          form.append("meta", JSON.stringify(meta));
          if (upload.files[0]) form.append("file", upload.files[0]);
          p = await request("/api/laboratory/preview", {
            method: "POST",
            form,
          });
        }
      } catch (e) {
        error(e, () => editorView());
      } finally {
        preparing = false;
        save.disabled = false;
        save.textContent = creating ? "Створити урок" : "Зберегти зміни";
      }
      if (p && alive())
        await confirmation(p, data, creating ? "create" : "edit");
    });
    pane.append(form);
    state(
      "success",
      creating
        ? "Форму створення завантажено. Заповніть урок."
        : "Урок завантажено. Редактор готовий.",
    );
  }
  async function prepareDelete(permission) {
    if (preparing || saving) return;
    preparing = true;
    let p;
    state("loading", "Перевірка власності й форми видалення…");
    try {
      p = await request("/api/laboratory/delete-preview", {
        method: "POST",
        data: {
          resourceId: lesson.resourceId,
          revision: lesson.revision,
          permissionConfirmed: permission,
        },
      });
    } catch (e) {
      error(e, () => editorView());
    } finally {
      preparing = false;
    }
    if (p && alive()) await confirmation(p, lesson, "delete");
  }
  function confirmation(p, before, operation) {
    let sent = false;
    const commit = async (d, b) => {
      if (sent || saving || !alive()) return;
      sent = true;
      saving = true;
      if (b) b.textContent = "Збереження й перевірка…";
      d?.querySelectorAll("button").forEach((x) => (x.disabled = true));
      state(
        "loading",
        "Збереження та незалежна перевірка… Не повторюйте запис.",
      );
      try {
        const r = await request("/api/laboratory/confirm", {
          method: "POST",
          data: { confirmationId: p.confirmationId, confirm: true },
        });
        d?.close();
        saving = false;
        if (!alive()) return;
        if (r.completed) {
          dirty = false;
          state(
            "success",
            operation === "delete"
              ? "Урок видалено."
              : "Збереження підтверджено незалежними читаннями.",
          );
          overlay(
            operation === "delete"
              ? "Урок видалено"
              : operation === "create"
                ? "Новий урок створено"
                : "Зміни збережено",
            "Результат підтверджено незалежним читанням School Today.",
            {
              kind: "success",
              actionLabel:
                operation === "delete" ? "До курсу" : "Відкрити урок",
              closeLabel: "Залишитися тут",
              action: async (d) => {
                d.close();
                await go(
                  operation === "delete"
                    ? { type: "course", id: current.courseId }
                    : {
                        type: "material",
                        id: r.lesson?.resourceId || before.resourceId,
                        courseId: current.courseId,
                      },
                );
              },
            },
          );
          if (operation !== "delete") {
            pane.replaceChildren(
              empty(
                operation === "create"
                  ? "Новий урок створено"
                  : "Зміни збережено",
                "Стан підтверджено School Today.",
              ),
              button(
                "Переглянути матеріал",
                () =>
                  go({
                    type: "material",
                    id: r.lesson?.resourceId || before.resourceId,
                    courseId: current.courseId,
                  }),
                "lab-primary-button",
              ),
              button(
                "Редагувати урок",
                () =>
                  go({
                    type: "edit",
                    id: r.lesson?.resourceId || before.resourceId,
                    courseId: current.courseId,
                    owned: r.lesson?.owned || lesson?.owned,
                  }),
                "lab-secondary-button",
              ),
            );
          }
          if (operation === "delete") {
            pane.replaceChildren(
              empty(
                "Урок видалено",
                "Початковий матеріал більше не доступний.",
              ),
              button(
                "До курсу",
                () => go({ type: "course", id: current.courseId }),
                "lab-primary-button",
              ),
            );
          } else if (r.lesson) {
            lesson = {
              ...r.lesson,
              owned: r.lesson.owned || lesson?.owned,
            };
          }
        } else if (r.outcome === "rejected") {
          error(
            { code: r.code || "laboratory-source-rejected", status: 422 },
            () => editorView(),
          );
        } else {
          pane
            .querySelectorAll('form button[type="submit"],.lab-delete-link')
            .forEach((b) => (b.disabled = true));
          state("unknown", "Результат запису не підтверджено.");
          overlay(
            "Перевірте результат запису",
            "Відповідь не підтверджує завершення. Не повторюйте створення, видалення або збереження. Спочатку перечитайте стан.",
            {
              kind: "unknown",
              actionLabel: "Перевірити стан",
              action: async (d) => {
                d.close();
                await reconcile(operation, before);
              },
            },
          );
        }
      } catch (e) {
        d?.close();
        saving = false;
        pane
          .querySelectorAll('form button[type="submit"],.lab-delete-link')
          .forEach((b) => (b.disabled = true));
        error(e, () => reconcile(operation, before), true);
      } finally {
        saving = false;
      }
    };
    if (!importantConfirmationsEnabled(session.cacheScope)) return commit();

    const body = el("div", undefined, "lab-change-summary");
    body.append(
      el(
        "p",
        operation === "delete"
          ? "Цей створений вами урок буде видалений. Скасувати видалення неможливо."
          : "Перевірте зміст перед збереженням у School Today.",
      ),
    );
    if (operation !== "delete")
      for (const [key, label] of [
        ["Name", "Назва"],
        ["DescriptionString", "Зміст"],
        ["Homework", "Завдання"],
      ])
        if (p.values[key] !== before.values[key]) {
          const d = el("details"),
            s = el("summary", label);
          d.append(s);
          if (key === "Name") d.append(el("p", p.values[key] || "Порожньо"));
          else
            d.append(
              isolatedContent(p.values[key] || "<p>Порожньо</p>", {
                label,
                asset: assetReader(before.assets),
                ...referenceActions(before),
              }).root,
            );
          body.append(d);
        }
    if (p.files?.length) body.append(el("p", "Додати: " + p.files.join(", ")));
    if (p.removed?.length)
      body.append(el("p", "Відкріпити: " + p.removed.join(", ")));
    body.append(
      el(
        "p",
        "Один запис із незалежною перевіркою. Автоматичних повторів немає.",
        "lab-hint",
      ),
    );
    const d = overlay(
      operation === "delete"
        ? "Видалити «" + p.title + "»?"
        : operation === "create"
          ? "Створити урок?"
          : "Зберегти зміни?",
      body,
      {
        kind: "confirm",
        actionLabel:
          operation === "delete"
            ? "Підтвердити видалення"
            : "Підтвердити запис",
        danger: operation === "delete",
        closeLabel: "Повернутися до редактора",
        action: commit,
      },
    );
    d.id = "laboratory-confirm";
    d.addEventListener(
      "close",
      () => {
        if (!sent) {
          state(
            "ready",
            "Підтвердження закрито. Запис у School Today не виконувався.",
          );
          api("/api/laboratory/cancel", {
            method: "POST",
            data: { confirmationId: p.confirmationId },
          }).catch(() => {});
        }
      },
      { once: true },
    );
    state("ready", "Зміни підготовлено. Перевірте підтвердження.");
  }
  async function reconcile(operation, before) {
    if (operation === "edit") return editorView();
    const result = await load(
      "Незалежна перевірка стану…",
      () => request("/api/laboratory/recover"),
      () => reconcile(operation, before),
    );
    if (!result) return;
    const verified = result.operations.filter((o) => o.completed);
    state(
      verified.length ? "success" : "unknown",
      verified.length
        ? "Стан операції підтверджено."
        : "Потрібна перевірка матеріалів курсу. Запис не повторюється.",
    );
    overlay(
      verified.length ? "Стан оновлено" : "Результат ще невідомий",
      "Відкрийте курс і перевірте його поточні матеріали. Повторних POST не виконувалося.",
      {
        actionLabel: "До курсу",
        action: async (d) => {
          d.close();
          dirty = false;
          await go({ type: "course", id: current.courseId });
        },
      },
    );
  }
  async function recordView() {
    const data = await load(
      "Читання ваших даних…",
      () => request("/api/laboratory/own-record"),
      () => recordView(),
    );
    if (!data) return;
    const head = el("div", undefined, "lab-data-heading"),
      help = button(
        "",
        () =>
          overlay(
            "Про ці дати",
            "Це дати з карток School Today, а не історія входів. Дата початку не обов’язково є датою вступу до школи, а дати картки класу — датою зарахування до нього.",
          ),
        "lab-icon-button",
      );
    help.append(icon("info"));
    help.setAttribute("aria-label", "Про ці дати");
    head.append(el("h2", "Мої дані"), help);
    pane.replaceChildren(head);
    for (const [title, glyph, record, fields] of [
      [
        "Учнівська картка",
        "profile",
        data.pupil,
        [
          ["startDate", "Дата початку", "calendar"],
          ["dateCreated", "Картку створено", "file"],
          ["dateModified", "Останнє оновлення", "refresh"],
        ],
      ],
      [
        "Картка класу",
        "books",
        data.class,
        [
          ["dateCreated", "Картку створено", "file"],
          ["dateModified", "Останнє оновлення", "refresh"],
        ],
      ],
    ]) {
      const available = fields.filter(([key]) => record?.[key]);
      if (!available.length) continue;
      const card = el("section", undefined, "lab-data-group"),
        heading = el("header");
      heading.append(icon(glyph), el("h3", title));
      card.append(heading);
      for (const [key, label, glyph] of available) {
        const row = el("div", undefined, "lab-data-row"),
          art = el("span", undefined, "lab-data-icon"),
          text = el("div");
        art.append(icon(glyph));
        const formatted = formatRecordDate(record?.[key], key === "startDate"),
          parts = formatted.split(" о ");
        text.append(el("span", label), el("strong", parts[0]));
        if (parts.length > 1)
          text.append(
            el(
              "small",
              parts
                .slice(1)
                .join(" о ")
                .replace(
                  " (часовий пояс не вказаний)",
                  " · без часового поясу",
                ),
            ),
          );
        row.append(art, text);
        card.append(row);
      }
      pane.append(card);
    }
    if (!pane.querySelector(".lab-data-group")) {
      pane.append(
        empty(
          "Дати недоступні",
          "School Today зараз не надає дат учнівської картки та картки класу.",
        ),
      );
      state("ready", "Дати недоступні.");
      return;
    }
    state("success", "Власну картку завантажено.");
  }
  async function show() {
    if (current.type === "agenda") current = { type: "courses" };
    root.dataset.screen = current.type;
    tabBar();
    dirty = false;
    const fn =
      {
        courses,
        course: courseView,
        material: materialView,
        edit: editorView,
        create: editorView,
        record: recordView,
      }[current.type] || courses;
    await fn();
  }
  root.refreshLaboratory = async (next, { fresh = false } = {}) => {
    current = next || { type: "courses" };
    if (fresh) reads.clear();
    forceReads = fresh;
    try {
      await show();
    } finally {
      forceReads = false;
    }
  };
  await show();
}
