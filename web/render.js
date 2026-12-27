import { choice } from "./choice.js";
import { answerForm } from "./homework-answer.js";
import { downloadTable } from "./export.js";
const safeTags = new Set([
  "div",
  "section",
  "article",
  "p",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "small",
  "mark",
  "blockquote",
  "pre",
  "code",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "hr",
  "br",
  "details",
  "summary",
]);
const element = (tag, text) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  return n;
};
function date(value) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? String(value)
    : d.toLocaleString("uk-UA", { timeZone: "Europe/Kiev" });
}
function details(value) {
  const d = element("details");
  d.className = "json-details";
  d.append(element("summary", "Деталі оцінок / уроку"));
  const p = element("pre", JSON.stringify(value, null, 2));
  d.append(p);
  return d;
}
function field(f) {
  const translated = {
    ClassID: "Клас",
    SchoolPeriodID: "Період",
    SchoolYearID: "Навчальний рік",
    SourceID: "Джерело",
    WeekDay: "Тиждень",
    TimeTypeID: "Тип періоду",
    SelectedTimeID: "Період",
    SenderID: "Відправник",
    senderID: "Відправник",
    RecipientID: "Одержувач",
    recipientID: "Одержувач",
    Message: "Повідомлення",
    HomeworkAnswer: "Відповідь",
    SendPush: "Сповіщення одержувачу",
  };
  const label = element("label", translated[f.name] || f.label || f.name);
  let input;
  if (f.type === "select") {
    input = element("select");
    input.multiple = !!f.multiple;
    for (const o of f.options || []) {
      const opt = element("option", o.label);
      opt.value = o.value;
      opt.defaultSelected = !!o.selected;
      opt.selected = !!o.selected;
      opt.disabled = !!o.disabled;
      input.append(opt);
    }
  } else if (f.type === "textarea") {
    input = element("textarea");
    input.value = f.value || "";
    input.defaultValue = f.value || "";
  } else {
    input = element("input");
    input.type = [
      "text",
      "date",
      "datetime-local",
      "time",
      "number",
      "checkbox",
      "radio",
      "file",
      "email",
      "tel",
      "url",
    ].includes(f.type)
      ? f.type
      : "text";
    if (f.type !== "file") {
      input.value = f.value || "";
      input.defaultValue = f.value || "";
    }
    input.checked = !!f.checked;
    input.defaultChecked = !!f.checked;
    if (f.accept) input.accept = f.accept;
    input.multiple = !!f.multiple;
  }
  input.name = f.name;
  if (f.sourceDateFormat === "MM-DD-YYYY" && f.type === "date") {
    const m = String(f.value || "").match(/^(\d{2})-(\d{2})-(\d{4})$/);
    input.value = m ? `${m[3]}-${m[1]}-${m[2]}` : "";
    input.defaultValue = input.value;
    input.dataset.sourceDateFormat = f.sourceDateFormat;
  }
  input.required = !!f.required;
  label.append(input);
  return label;
}
function formValues(form) {
  const values = {};
  const files = [];
  for (const [name, value] of new FormData(form)) {
    if (value instanceof File) {
      if (value.size) files.push({ field: name, file: value });
    } else if (Object.hasOwn(values, name)) {
      values[name] = [].concat(values[name], value);
    } else values[name] = value;
  }
  for (const input of form.querySelectorAll(
    '[data-source-date-format="MM-DD-YYYY"]',
  )) {
    if (!input.value) continue;
    const [year, month, day] = input.value.split("-");
    values[input.name] = `${month}-${day}-${year}`;
  }
  return { values, files };
}
export function render(
  model,
  actions,
  {
    answer = false,
    attachments = false,
    attachmentKey,
    tableExport = true,
    fileAttachments = false,
    imageEager = false,
    imageThumbnail = false,
  } = {},
) {
  const root = element("div");
  root.className = model.kind + "-view";
  const attachment = (node) => {
    const view = actions.attachment(node);
    if (answer || model.lessonMaterial) view.prepareThumbnail?.(85, "detail");
    if (attachmentKey)
      view.dataset.inlineAttachmentKey = attachmentKey + "|" + node.id;
    return view;
  };
  const link = (node) => {
    if (attachments === "hidden" && node.kind === "file")
      return document.createTextNode("");
    if (
      (attachments || fileAttachments) &&
      node.kind === "file" &&
      actions.attachment
    )
      return attachment(node);
    if (node.kind === "external") {
      const a = element("a", node.label);
      a.href = node.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      return a;
    }
    const b = element("button", node.label);
    b.type = "button";
    if (node.kind !== "file") b.dataset.read = "true";
    b.addEventListener("click", () =>
      node.kind === "file"
        ? actions.download(node.id, node.label)
        : actions.resource(node.id),
    );
    return b;
  };
  function node(n) {
    if (
      answer &&
      actions.attachment &&
      !n.answerFileId &&
      (n.type === "image" || (n.type === "link" && n.kind === "file"))
    )
      return document.createTextNode("");
    if (attachments === "hidden" && n.type === "image")
      return document.createTextNode("");
    if (n.type === "text") return document.createTextNode(n.value || "");
    if (n.type === "link") {
      if (
        n.kind === "file" &&
        !n.answerFileId &&
        actions.voicePlayer &&
        /\.(?:wav|m4a|mp3|ogg|aac)$/i.test(n.filename || n.label || "")
      )
        return actions.voicePlayer(n.id);
      const control = link(n);
      if (answer && n.answerFileId)
        control.dataset.answerFileId = n.answerFileId;
      return control;
    }
    if (n.type === "action") {
      const b = element("button", n.label);
      b.addEventListener("click", () => actions.preview(n.id, {}, [], {}));
      if (n.details?.length) {
        const wrap = element("span");
        wrap.append(b, details(n.details));
        return wrap;
      }
      return b;
    }
    if (n.type === "image") {
      if (attachments && actions.attachment)
        return attachment({
          ...n,
          kind: "file",
          mediaType: "image",
          label: n.alt || "Фото",
        });
      const img = element("img");
      img.alt = n.alt || "";
      img.loading = "lazy";
      img.decoding = "async";
      const load = () =>
        actions
          .image(n.id, n, { thumbnail: imageThumbnail })
          .then((url) => {
            if (url && img.src !== url) img.src = url;
          })
          .catch(() => {
            img.alt = "Зображення недоступне";
          });
      if (imageThumbnail) img.refreshImage = load;
      if (imageEager) {
        img.loading = "eager";
        img.fetchPriority = "high";
        load();
      } else if (typeof IntersectionObserver === "function") {
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              observer.disconnect();
              load();
            }
          },
          { rootMargin: "200px" },
        );
        observer.observe(img);
        setTimeout(() => observer.disconnect(), 300_000);
      } else {
        const wrapper = element("div");
        const button = element("button", "Показати зображення");
        button.addEventListener("click", () => {
          button.disabled = true;
          load().finally(() => (button.hidden = true));
        });
        wrapper.append(img, button);
        return wrapper;
      }
      return img;
    }
    if (n.type === "media") {
      if (n.mediaType === "audio" && actions.voicePlayer)
        return actions.voicePlayer(n.id);
      const wrapper = element("div");
      const player = element(n.mediaType === "audio" ? "audio" : "video");
      player.controls = true;
      player.preload = "none";
      const button = element(
        "button",
        "Завантажити " + (n.mediaType === "audio" ? "аудіо" : "відео"),
      );
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          const url = await actions.image(n.id);
          if (url) {
            player.src = url;
            button.hidden = true;
          }
        } catch {
          button.textContent = "Медіа недоступне";
        } finally {
          button.disabled = false;
        }
      });
      wrapper.append(
        player,
        button,
        link({ kind: "file", id: n.id, label: "Завантажити файл" }),
      );
      return wrapper;
    }
    if (n.type === "unavailable") {
      const p = element("span", n.label);
      p.className = "unavailable";
      return p;
    }
    if (n.type === "details") return details(n.value);
    if (n.type === "form") {
      if (
        answer &&
        n.method === "POST" &&
        n.fields.some(
          (f) =>
            f.name === "HomeworkAnswer" ||
            f.name === "RemovedFiles" ||
            f.indexedUpload,
        )
      )
        return answerForm(n, actions, field, formValues);
      const form = element("form");
      form.dataset.operation = n.method === "GET" ? "filter" : "write";
      form.addEventListener("submit", (event) => event.preventDefault());
      for (const f of n.fields || []) {
        const fieldNode = field(f);
        if (n.method === "GET" && f.type === "select" && !f.multiple) {
          const select = fieldNode.querySelector("select");
          if (select)
            fieldNode.append(choice(select, fieldNode.firstChild.textContent));
        }
        form.append(fieldNode);
      }
      for (const b of n.buttons || []) {
        const button = element(
          "button",
          n.method === "GET"
            ? b.label || "Застосувати"
            : "Підготувати: " + (b.label || "надсилання"),
        );
        button.type = "button";
        button.addEventListener("click", () => {
          if (!form.reportValidity()) return;
          const data = formValues(form);
          if (n.method === "GET") actions.filter(n.id, data.values);
          else actions.preview(n.id, data.values, data.files, b);
        });
        form.append(button);
      }
      return form;
    }
    if (n.type === "element") {
      const tag = safeTags.has(n.tag) ? n.tag : "div";
      const e = element(tag);
      if (tag === "ol") {
        if (Number.isSafeInteger(n.start)) e.start = n.start;
        if (n.reversed === true) e.reversed = true;
        if (["1", "a", "A", "i", "I"].includes(n.listType)) e.type = n.listType;
      }
      if (tag === "li" && Number.isSafeInteger(n.listValue))
        e.value = n.listValue;
      if (["td", "th"].includes(tag)) {
        e.colSpan = n.colspan || 1;
        e.rowSpan = n.rowspan || 1;
      }
      for (const c of n.children || []) e.append(node(c));
      if (n.details) e.append(details(n.details));
      return e;
    }
    return element("span");
  }
  if (model.kind === "messages") {
    if (model.filters) root.append(render(model.filters, actions));
    if (model.contactFilters?.length) {
      const contacts = element("details");
      contacts.append(element("summary", "Обрати іншого одержувача"));
      for (const filter of model.contactFilters)
        contacts.append(render(filter, actions));
      root.append(contacts);
    }
    const conversations = element("div");
    for (const c of model.conversations || [])
      conversations.append(
        link({
          kind: "page",
          id: c.id,
          label: (c.active ? "● " : "") + c.title,
        }),
      );
    root.append(conversations, element("h3", model.threadTitle));
    if (model.composeResourceId)
      root.append(
        link({
          kind: "page",
          id: model.composeResourceId,
          label: "Нове повідомлення / вкладення",
        }),
      );
    for (const message of model.messages || []) {
      const card = element("article");
      card.className = "item";
      card.dataset.messageKey = message.key;
      card.append(
        element("h4", message.author),
        element("small", message.date),
        render(message.content, actions),
      );
      for (const r of message.reactions || []) {
        const b = element("button", r.label);
        b.addEventListener("click", () => actions.preview(r.id, {}, [], {}));
        card.append(b);
        if (r.details?.length) card.append(details(r.details));
      }
      if (message.reply) {
        const d = element("details");
        d.append(
          element("summary", "Відповісти"),
          render({ kind: "document", tree: [message.reply] }, actions),
        );
        card.append(d);
      }
      root.append(card);
    }
    if (model.loadMoreId)
      root.append(
        link({
          kind: "page",
          id: model.loadMoreId,
          label: "Попередні повідомлення",
        }),
      );
    if (model.sendForm)
      root.append(
        render({ kind: "document", tree: [model.sendForm] }, actions),
      );
    if (model.ignoreActionId) {
      const b = element("button", "Ігнорувати розмову");
      b.addEventListener("click", () =>
        actions.preview(model.ignoreActionId, {}, [], {}),
      );
      root.append(b);
    }
    if (!model.messages?.length)
      root.append(element("p", "У цій відповіді джерела повідомлень немає."));
  } else if (model.kind === "ebooks") {
    const search = element("input");
    search.type = "search";
    search.placeholder = "Пошук у каталозі";
    search.setAttribute("aria-label", "Пошук у каталозі");
    const selected = new Map();
    const cards = [];
    const count = element("p");
    const update = () => {
      let visible = 0;
      for (const { item, card } of cards) {
        card.hidden =
          !item.text
            .toLocaleLowerCase("uk-UA")
            .includes(search.value.trim().toLocaleLowerCase("uk-UA")) ||
          [...selected].some(
            ([name, values]) =>
              values.size && !item.categories[name]?.some((v) => values.has(v)),
          );
        if (!card.hidden) visible++;
      }
      count.textContent = "Показано: " + visible + " із " + cards.length;
    };
    root.append(search);
    search.addEventListener("input", update);
    for (const group of model.filters) {
      const filters = element("details");
      filters.append(element("summary", group.label));
      const values = new Set();
      selected.set(group.name, values);
      for (const option of group.options) {
        const label = element("label", option.label),
          input = element("input");
        input.type = "checkbox";
        input.addEventListener("change", () => {
          if (input.checked) values.add(option.value);
          else values.delete(option.value);
          update();
        });
        label.prepend(input);
        filters.append(label);
      }
      root.append(filters);
    }
    root.append(count);
    for (const item of model.items) {
      const card = element("article");
      card.className = "card";
      card.append(render(item.content, actions));
      cards.push({ item, card });
      root.append(card);
    }
    update();
  } else if (model.kind === "document") {
    root.className = "source-document";
    for (const n of model.tree || []) root.append(node(n));
    if (
      !answer &&
      !model.lessonMaterial &&
      !root.textContent.trim() &&
      !root.querySelector("img")
    )
      root.append(element("p", "Джерело повернуло порожній вміст."));
    if (model.metadata?.unsupportedControls) {
      const p = element(
        "p",
        "Частина елементів оригінального JavaScript ще потребує адаптації. Недоступні дії позначено у вмісті.",
      );
      p.className = "muted";
      root.prepend(p);
    }
  } else if (model.kind === "timetable" || model.kind === "calendar") {
    if (model.kind === "calendar" && model.classes?.length > 1) {
      const select = element("select");
      select.setAttribute("aria-label", "Клас календаря");
      for (const c of model.classes) {
        const option = element("option", c.name);
        option.value = c.id;
        option.selected = c.id === model.selectedClassId;
        select.append(option);
      }
      select.addEventListener("change", () =>
        actions.calendarClass(select.value),
      );
      root.append(select, choice(select));
    }
    if (model.kind === "timetable") {
      const controls = element("div");
      const input = element("input");
      input.type = "date";
      input.value = String(model.weekStart || "").slice(0, 10);
      input.defaultValue = input.value;
      const go = element("button", "Перейти до тижня");
      go.addEventListener(
        "click",
        () => input.value && actions.week(input.value),
      );
      controls.append(input, go);
      for (const [delta, label] of [
        [-7, "← Попередній"],
        [7, "Наступний →"],
      ]) {
        const b = element("button", label);
        b.addEventListener("click", () => {
          const d = new Date(
            String(model.weekStart).slice(0, 10) + "T12:00:00Z",
          );
          d.setUTCDate(d.getUTCDate() + delta);
          actions.week(d.toISOString().slice(0, 10));
        });
        controls.append(b);
      }
      root.append(
        controls,
        element(
          "p",
          "Тиждень: " +
            String(model.weekStart || "").slice(0, 10) +
            " — " +
            String(model.weekEnd || "").slice(0, 10),
        ),
      );
    }
    let events = model.events || [];
    if (model.kind === "calendar") {
      const filter = element("input");
      filter.type = "search";
      filter.placeholder = "Пошук події";
      filter.addEventListener("input", () => {
        for (const card of root.querySelectorAll(".item"))
          card.hidden = !card.textContent
            .toLowerCase()
            .includes(filter.value.toLowerCase());
      });
      root.append(filter);
      events = [...events].sort((a, b) =>
        String(a.start).localeCompare(String(b.start)),
      );
    }
    for (const item of events) {
      const card = element("article");
      card.className = "item";
      card.append(
        element("h3", item.subject || "Подія"),
        element(
          "p",
          (item.isFullDay
            ? String(item.start).slice(0, 10)
            : date(item.start)) +
            " — " +
            (item.isFullDay
              ? String(item.end || "").slice(0, 10)
              : date(item.end)),
        ),
      );
      if (item.topic) card.append(element("p", item.topic));
      if (item.detailsResourceId)
        card.append(
          link({
            kind: "page",
            id: item.detailsResourceId,
            label: "Деталі уроку / матеріали",
          }),
        );
      if (item.noteDocument) card.append(render(item.noteDocument, actions));
      if (item.tasksResourceId)
        card.append(
          link({
            kind: "page",
            id: item.tasksResourceId,
            label: "Завдання події",
          }),
        );
      if (item.isCanceled) card.append(element("strong", "Скасовано"));
      if (item.isDeleted) card.append(element("strong", "Видалено у джерелі"));
      if (item.videoConferenceLink) {
        const a = element("a", "Відеозустріч");
        try {
          const u = new URL(item.videoConferenceLink);
          if (["http:", "https:"].includes(u.protocol)) {
            a.href = u.href;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            card.append(a);
          }
        } catch {}
      }
      root.append(card);
    }
    if (!events.length)
      root.append(
        element(
          "p",
          "Джерело не повернуло подій для вибраного періоду / класу.",
        ),
      );
  } else if (model.kind === "workshops") {
    const days = [
      "Неділя",
      "Понеділок",
      "Вівторок",
      "Середа",
      "Четвер",
      "П’ятниця",
      "Субота",
    ];
    for (const slot of model.data.workshopSelects) {
      const card = element("article");
      card.className = "item";
      card.append(
        element(
          "h3",
          (days[slot.dayOfWeek] || "День") +
            " · " +
            String(slot.startTime || "") +
            " — " +
            String(slot.endTime || ""),
        ),
      );
      for (const w of slot.workshops || []) {
        card.append(
          element(
            "h4",
            (w.isSelected ? "● " : "") + (w.workshopName || "Гурток"),
          ),
        );
        if (w.maximumPlaces !== undefined)
          card.append(
            element(
              "p",
              "Місця: " +
                String(w.takenPlaces ?? "") +
                " / " +
                String(w.maximumPlaces),
            ),
          );
        if (w.membershipPlans?.length) card.append(details(w.membershipPlans));
      }
      root.append(card);
    }
    if (!model.data.workshopSelects.length)
      root.append(element("p", "School Today не повернув доступних гуртків."));
    if (model.data.isEditable)
      root.append(
        element(
          "p",
          "Вибір і скасування участі ще потребують адаптації; поточний перегляд доступний лише для читання.",
        ),
      );
  } else if (model.kind === "records") {
    root.append(element("pre", JSON.stringify(model.data, null, 2)));
  } else if (model.kind === "notifications") {
    if (model.moreResourceId)
      root.append(
        link({
          kind: "page",
          id: model.moreResourceId,
          label: "Попередні сповіщення",
        }),
      );
    if (model.historyResourceId)
      root.append(
        link({
          kind: "page",
          id: model.historyResourceId,
          label: "Історія сповіщень",
        }),
      );
    if (model.markAllReadActionId) {
      const b = element("button", "Позначити всі прочитаними");
      b.addEventListener("click", () =>
        actions.preview(model.markAllReadActionId, {}, [], {}),
      );
      root.append(b);
    }
    for (const item of model.items || []) {
      const card = element("article");
      card.className = "item";
      card.append(
        element("h3", (item.isNew ? "● " : "") + (item.header || "Сповіщення")),
        element("p", item.text || ""),
        element("small", date(item.timestamp)),
      );
      if (item.resourceId)
        card.append(
          link({ kind: "page", id: item.resourceId, label: "Відкрити" }),
        );
      root.append(card);
    }
    if (!model.items?.length) root.append(element("p", "Сповіщень немає."));
  }
  if (model.kind === "document" && tableExport)
    for (const [index, table] of [
      ...root.querySelectorAll("table"),
    ].entries()) {
      const button = element("button", "Завантажити таблицю CSV");
      button.addEventListener("click", () =>
        downloadTable(
          table,
          (model.title || "SchoolToday+") + "_" + (index + 1),
        ),
      );
      table.before(button);
    }
  return root;
}
