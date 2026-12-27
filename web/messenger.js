import { recipients, recipientValues } from "./recipients.js";
import {
  messageGestures,
  voiceWav,
  compactVoice,
  anchorChatMenu,
  animateChatSend,
  animateChatReflow,
  soundWave,
} from "./chat-interactions.js";
import { el, button, icon, initials } from "./ui.js";
import { motion } from "./experience.js";
import * as attachmentMedia from "./attachments.js";

export function messageUploadField(fields, file, existing = []) {
  const category = String(file.type || "").split("/")[0];
  const offered = fields.filter(
    (f) =>
      f.type === "file" &&
      (f.multiple || !existing.some((item) => item.field === f.name)),
  );
  const accepts = (field) =>
    !field.accept ||
    field.accept.split(",").some((raw) => {
      const value = raw.trim().toLowerCase(),
        type = String(file.type || "").toLowerCase();
      return value.startsWith(".")
        ? file.name.toLowerCase().endsWith(value)
        : value.endsWith("/*")
          ? type.startsWith(value.slice(0, -1))
          : value === type;
    });
  return (
    offered.find(
      (f) =>
        accepts(f) &&
        (category === "image"
          ? /^images?$/i.test(f.name)
          : category === "video"
            ? /^videos?$/i.test(f.name)
            : category === "audio"
              ? /^audios?$/i.test(f.name)
              : false),
    ) ||
    offered.find((f) => accepts(f) && /^files?$/i.test(f.name)) ||
    offered.find(accepts)
  );
}

function messageText(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(messageText).join(" ");
  return node?.value || messageText(node?.children || node?.tree || []);
}

const comparable = (text) => text.replace(/\s+/g, " ").trim();

function chatIcon(name, label, action, className = "") {
  const control = button("", action, "chat-icon " + className);
  control.append(icon(name));
  control.setAttribute("aria-label", label);
  control.title = label;
  return control;
}

const dateParts = (value) => {
  const [, day, month, year] =
    /(\d{2})\.(\d{2})\.(\d{4})/.exec(value || "") || [];
  const date = year ? new Date(Date.UTC(+year, +month - 1, +day)) : null;
  return {
    group: date ? date.toISOString().slice(0, 10) : "",
    label: date?.toLocaleDateString("uk-UA", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
    time: /\b\d{2}:\d{2}\b/.exec(value || "")?.[0] || value || "",
    shortDate: day && month ? day + "." + month : "",
  };
};

function play(node, frames, duration = 230) {
  if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
    return node.animate?.(frames, {
      duration,
      easing: "cubic-bezier(.2,.72,.23,1)",
    });
}

export function renderMessenger(
  model,
  actions,
  options,
  { preview, empty, formNodes },
) {
  const root = el("div", undefined, "other-ui other-messages messenger");
  let mode = "list",
    listNodes;
  const photoLists = new Map();
  const identity = (name) =>
    (
      name
        .toLocaleLowerCase("uk-UA")
        .normalize("NFC")
        .match(/[\p{L}]+(?:[’'ʼ-][\p{L}]+)*/gu) || []
    )
      .map((part) => part.replace(/[’ʼ]/g, "'"))
      .sort()
      .join(" ");
  async function contactPhoto(name, category) {
    const key = identity(name);
    if (!key.includes(" ") || category === "general") return;
    const sources = [
      ["teachers", actions.wallTeachers],
      ["classmates", actions.chatClassmates],
    ].filter(([group, read]) => read && (!category || group === category));
    const groups = await Promise.all(
      sources.map(([group, read]) => {
        if (!photoLists.has(group))
          photoLists.set(
            group,
            read().catch(() => []),
          );
        return photoLists.get(group);
      }),
    );
    const matches = groups
      .flat()
      .filter((person) => identity(person.name) === key);
    return matches.length === 1 ? matches[0].avatar : undefined;
  }
  const title =
    model.conversations?.find((c) => c.active)?.name ||
    model.threadTitle ||
    "Розмова";
  const activeConversation = model.conversations?.find((item) => item.active);
  const avatar = (name, file, category) => {
    const badge = el("span", initials(name), "chat-avatar");
    badge.setAttribute("aria-hidden", "true");
    badge.dataset.tone =
      [...name].reduce((value, char) => value + char.charCodeAt(0), 0) % 4;
    if (actions.image)
      badge.loadPhoto = async () => {
        try {
          file ||= await contactPhoto(name, category);
          if (!file || !badge.isConnected) return;
          const src = await actions.image(file.id, file, { thumbnail: true });
          if (!src || !badge.isConnected) return;
          const image = el("img");
          image.alt = "";
          image.onload = () => badge.replaceChildren(image);
          image.src = src;
        } catch {}
      };
    return badge;
  };
  const observer =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries) {
              if (!isIntersecting) continue;
              observer.unobserve(target);
              target.loadPhoto?.();
            }
          },
          { rootMargin: "100px" },
        )
      : null;
  const mountAvatars = () => {
    observer?.disconnect();
    for (const badge of root.querySelectorAll(".chat-avatar"))
      if (observer) observer.observe(badge);
      else badge.loadPhoto?.();
  };
  // The viewport owns the dock clearance. Keep the list's rounded material
  // around actual rows only, even when the conversation list is short.
  function rosterPort(list) {
    const port = el("div", undefined, "chat-roster-port");
    port.append(list);
    return port;
  }
  function filterBox(search) {
    const box = el("label", undefined, "chat-search");
    box.append(icon("search"), search);
    return box;
  }
  const switchView = (paint, direction = 1) => {
    paint();
    if (root.isConnected) {
      const content =
        document.documentElement.classList.contains("wide-workspace") &&
        root.querySelector(".chat-picker,.chat-placeholder");
      motion(content || root, { direction, kind: "detail" });
    }
  };
  root.localBack = () => {
    if (mode === "contacts") {
      switchView(paintList, -1);
      return true;
    }
    (actions.backSection || actions.section)(
      mode === "thread" ? "messages" : "other",
    );
    return true;
  };
  const contacts = () => {
    mode = "contacts";
    const lessonPicker = options.context === "lesson-picker";
    const profilePicker = options.context === "profile-picker";
    const side = !lessonPicker && !profilePicker && listNodes?.[0];
    root.classList.toggle("chat-inbox", !!side);
    root.classList.remove("chat-active");
    const picker = el("section", undefined, "chat-picker");
    const bar = el("div", undefined, "chat-list-heading");
    bar.append(el("h2", "Нове повідомлення"));
    picker.append(bar);
    root.replaceChildren(picker);
    if (side) root.prepend(side);
    const search = el("input");
    search.type = "search";
    search.placeholder = "Ім’я одержувача";
    search.setAttribute("aria-label", "Пошук одержувача");
    const list = el("div", undefined, "other-conversations");
    const entries = recipients(model).filter(
      (e) => !profilePicker || e.category === options.contactCategory,
    );
    if (profilePicker && model.profileHint) {
      const name = identity(model.profileHint);
      const labels = new Set(
        entries
          .filter((e) => identity(e.option.label) === name)
          .map((e) => e.option.label),
      );
      if (name.includes(" ") && labels.size === 1)
        search.value = [...labels][0];
    }
    if (profilePicker)
      picker.append(
        el(
          "p",
          "Підтвердь одержувача зі списку School Today.",
          "muted lesson-picker-note",
        ),
      );
    if (lessonPicker)
      picker.append(
        el(
          "p",
          "Не вдалося однозначно визначити вчителя. Вибери одержувача зі списку.",
          "muted lesson-picker-note",
        ),
      );
    const groups = [
      ["general", "Загальні"],
      ["teachers", "Вчителі"],
      ["classmates", "Однокласники"],
    ];
    const tabs = el("div", undefined, "chat-contact-tabs");
    tabs.setAttribute("aria-label", "Категорії одержувачів");
    let selected = "general";
    const draw = () => {
      list.replaceChildren();
      for (const entry of entries) {
        const { form, option, category } = entry;
        if (category !== selected) continue;
        if (
          !option.label
            .toLocaleLowerCase("uk-UA")
            .includes(search.value.trim().toLocaleLowerCase("uk-UA"))
        )
          continue;
        const b = button(
          "",
          () => actions.filter(form.id, recipientValues(entry)),
          "chat-person",
        );
        b.append(
          avatar(option.label, null, category),
          el("strong", option.label),
          icon("next"),
        );
        list.append(b);
      }
      if (!list.children.length)
        list.append(
          empty(
            entries.length
              ? "Нікого не знайдено"
              : "School Today не надав списку одержувачів",
          ),
        );
    };
    search.addEventListener("input", () => {
      draw();
      mountAvatars();
    });
    selected =
      (lessonPicker &&
        entries.some((e) => e.category === "teachers") &&
        "teachers") ||
      groups.find(([name]) =>
        entries.some((entry) => entry.category === name),
      )?.[0] ||
      "general";
    const available = groups.filter(([name]) =>
      entries.some((entry) => entry.category === name),
    );
    tabs.style.setProperty("--contact-count", available.length);
    const choices = available.map(([name, label], index) => {
      const control = button(label, () => {
        if (selected === name) return;
        const direction =
          index -
          choices.findIndex((choice) => choice.dataset.category === selected);
        selected = name;
        updateTabs();
        draw();
        mountAvatars();
        motion(list, { direction, kind: "day" });
      });
      control.dataset.category = name;
      tabs.append(control);
      return control;
    });
    function updateTabs() {
      tabs.style.setProperty(
        "--active-contact",
        choices.findIndex((control) => control.dataset.category === selected),
      );
      for (const control of choices)
        control.setAttribute(
          "aria-pressed",
          String(control.dataset.category === selected),
        );
    }
    updateTabs();
    picker.append(filterBox(search));
    if (choices.length > 1) picker.append(tabs);
    picker.append(rosterPort(list));
    draw();
    root.mount();
  };
  function paintList() {
    mode = "list";
    root.classList.add("chat-inbox");
    root.classList.remove("chat-active");
    if (listNodes) {
      root.replaceChildren(...listNodes);
      root.mount();
      return;
    }
    const bar = el("div", undefined, "chat-list-heading");
    bar.append(
      el("h2", "Розмови"),
      chatIcon(
        "compose",
        "Нове повідомлення",
        () =>
          actions.localView
            ? actions.localView(root, "contacts")
            : switchView(contacts),
        "chat-new-message glass-control",
      ),
    );
    const { filter, list } = conversationList(() => model);
    const side = el("aside", undefined, "chat-rail");
    side.append(bar, filter, list);
    const placeholder = el("section", undefined, "chat-placeholder");
    placeholder.append(
      icon("message"),
      el("h2", "Вибери розмову"),
      el("p", "Відкрий чат зі списку або почни нову розмову."),
    );
    root.replaceChildren(side, placeholder);
    listNodes = [...root.childNodes];
    root.mount();
  }
  function conversationList(source, sidebar = false) {
    const search = el("input");
    search.type = "search";
    search.placeholder = "Пошук розмови";
    search.setAttribute("aria-label", "Пошук розмови");
    const list = el("div", undefined, "other-conversations");
    const filter = filterBox(search);
    const draw = () => {
      const model = source();
      list.replaceChildren();
      for (const item of model.conversations || []) {
        if (
          ![item.name || item.title, item.snippet]
            .join(" ")
            .toLocaleLowerCase("uk-UA")
            .includes(search.value.trim().toLocaleLowerCase("uk-UA"))
        )
          continue;
        const b = button(
          "",
          () =>
            actions.conversation
              ? actions.conversation(item, model, sidebar)
              : actions.resource(item.id),
          "other-conversation",
        );
        if (sidebar && item.active) {
          b.setAttribute("aria-current", "true");
          b.disabled = true;
        }
        b.dataset.thread = item.id;
        const copy = el("span", undefined, "chat-conversation-copy");
        copy.append(el("strong", item.name || item.title));
        copy.append(el("small", item.snippet || "Відкрити розмову", "muted"));
        const meta = el("span", undefined, "chat-conversation-meta");
        const date = dateParts(item.date);
        if (item.date) {
          const today = new Date().toLocaleDateString("en-CA", {
            timeZone: "Europe/Kyiv",
          });
          const clock =
            date.group === today ? date.time : date.shortDate || date.time;
          const time = el("time", clock);
          time.title = item.date;
          meta.append(time);
        }
        if (item.important) {
          const star = icon("star");
          star.setAttribute("aria-label", "Важлива розмова");
          meta.append(star);
        }
        b.append(avatar(item.name || item.title, item.avatar), copy, meta);
        list.append(b);
      }
      if (!list.children.length)
        list.append(
          empty(
            search.value ? "Розмов не знайдено" : "Розмов поки немає",
            "Нове листування можна почати через кнопку вгорі.",
          ),
        );
    };
    search.addEventListener("input", () => {
      draw();
      mountAvatars();
    });
    draw();
    return { filter, list: rosterPort(list), draw };
  }
  function paintThread() {
    mode = "thread";
    root.classList.add("chat-active");
    const history = el("div", undefined, "chat-history");
    history.setAttribute("role", "log");
    history.setAttribute("aria-label", "Історія повідомлень");
    const stream = el("div", undefined, "chat-stream"),
      older = el("div", undefined, "chat-history-progress");
    older.append(
      el("span", undefined, "chat-history-spinner"),
      "Завантаження історії…",
    );
    older.setAttribute("role", "status");
    older.hidden = true;
    let loadingHistory;
    let all = [...(model.messages || [])],
      live = model,
      moreId = model.loadMoreId,
      reply = null,
      fileForm = null,
      fileFormTask,
      thumbnailQueue = Promise.resolve(),
      sending = false,
      files = [];
    const outbox = [];
    const draftUrls = new Set();
    const watchDrafts = new window.MutationObserver(() => {
      if (root.isConnected) return;
      watchDrafts.disconnect();
      for (const url of draftUrls) URL.revokeObjectURL(url);
      draftUrls.clear();
    });
    function draftUrl(blob) {
      if (!draftUrls.size)
        watchDrafts.observe(document.body, { childList: true, subtree: true });
      const url = URL.createObjectURL(blob);
      draftUrls.add(url);
      return url;
    }
    function releaseDraftUrl(url) {
      if (draftUrls.delete(url)) URL.revokeObjectURL(url);
      if (!draftUrls.size) watchDrafts.disconnect();
    }
    let recording,
      openingMic = false;
    const rendered = new Map(),
      days = new Map(),
      historyPages = new Map(),
      // Refreshes may still contain a row while its deletion is being verified.
      pendingDeletion = new Set(),
      deleted = new Set();
    let threadLifetime, refreshTimer, refreshing;
    const note = el("p", "", "chat-status");
    note.setAttribute("role", "status");
    const ordered = () =>
      [...all].sort((a, b) =>
        a.order && b.order
          ? BigInt(a.order) < BigInt(b.order)
            ? -1
            : BigInt(a.order) > BigInt(b.order)
              ? 1
              : 0
          : 0,
      );
    const replyBar = el("div", undefined, "chat-reply-bar");
    replyBar.hidden = true;
    const composer = el("form", undefined, "chat-composer"),
      entry = el("textarea"),
      send = button("", () => sendMessage(), "chat-send"),
      attach = button("", chooseFiles, "icon-button"),
      picker = el("input");
    picker.type = "file";
    picker.multiple = true;
    picker.hidden = true;
    picker.setAttribute("aria-label", "Вибір вкладень");
    entry.name = "Message";
    entry.placeholder = "Повідомлення";
    entry.rows = 1;
    entry.setAttribute("aria-label", "Повідомлення");
    send.append(icon("send"));
    send.setAttribute("aria-label", "Надіслати повідомлення");
    attach.append(icon("paperclip"));
    attach.setAttribute("aria-label", "Додати вкладення");
    const line = el("div", undefined, "chat-input-line");
    const field = el("label", undefined, "chat-input-field");
    field.append(entry);
    line.append(attach, field, send);
    const fileList = el("div", undefined, "chat-files");
    const push = el("input");
    push.type = "checkbox";
    const hint = el("span", "", "chat-bell-hint");
    hint.setAttribute("role", "status");
    let hintTimer;
    const bell = chatIcon(
      "bell",
      "Сповістити одержувача",
      () => {
        push.checked = !push.checked;
        bell.setAttribute("aria-pressed", String(push.checked));
        hint.textContent = push.checked
          ? "Одержувач отримає сповіщення"
          : "Надсилання без сповіщення";
        hint.hidden = false;
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => {
          hint.hidden = true;
        }, 1900);
        play(
          bell.querySelector(".icon"),
          [
            { transform: "rotate(-13deg) scale(.9)" },
            { transform: "rotate(9deg) scale(1.09)", offset: 0.58 },
            { transform: "none" },
          ],
          340,
        );
      },
      "chat-bell",
    );
    bell.setAttribute("aria-pressed", "false");
    hint.hidden = true;
    const mic = chatIcon(
      "mic",
      "Записати голосове повідомлення",
      startVoice,
      "chat-mic",
    );
    const voiceBar = el("div", undefined, "chat-voice-bar");
    voiceBar.hidden = true;
    line.insertBefore(bell, send);
    line.insertBefore(mic, send);
    line.append(hint);
    for (const control of [attach, send, bell, mic])
      control.classList.add("glass-control");
    if (model.ignoreActionId)
      composer.append(
        button(
          "Ігнорувати розмову",
          () => actions.preview(model.ignoreActionId, {}, [], {}),
          "other-link chat-ignore",
        ),
      );
    composer.dataset.operation = "write";
    composer.hasLocalDraft = () =>
      files.length > 0 ||
      outbox.some((item) => item.state !== "sent") ||
      !!recording;
    composer.addEventListener("submit", (event) => event.preventDefault());
    composer.append(replyBar, fileList, voiceBar, line, picker, note);
    const selected = new Set();
    let selecting = false,
      deletion;
    const selectionBar = el("div", undefined, "chat-selection");
    const count = el("strong");
    count.setAttribute("aria-live", "polite");
    const chosen = () => ordered().filter((item) => selected.has(item.key));
    const removable = () =>
      chosen().filter((item) => item.sent && item.deleteId);
    const copy = chatIcon("copy", "Копіювати вибрані", async () => {
      try {
        await navigator.clipboard.writeText(
          chosen()
            .map((item) => messageText(item.content).trim())
            .filter(Boolean)
            .join("\n"),
        );
        exitSelection();
      } catch {
        note.textContent = "Не вдалося скопіювати текст.";
      }
    });
    const remove = chatIcon(
      "trash",
      "Видалити вибрані власні повідомлення",
      () => deleteMessages(removable()),
    );
    function deleteMessages(batch) {
      if (deletion || !batch.length) return;
      if (actions.canSend?.() === false) {
        note.textContent =
          "Видалення недоступне без з’єднання або після завершення сеансу.";
        return;
      }
      deletion = runDeletion(batch).finally(() => {
        deletion = null;
        updateSelection();
      });
      updateSelection();
    }
    async function runDeletion(batch) {
      if (
        !(await actions.confirmMessageDeletion(batch.length)) ||
        !root.isConnected
      )
        return;

      const before = visibleRows();
      const rows = batch
        .map(({ key }) => rendered.get(key)?.row)
        .filter(Boolean);
      fadeDeletedRows(rows, before);
      for (const { key } of batch) pendingDeletion.add(key);
      note.textContent = "";
      if (selecting) exitSelection();
      reflowHistory(before);

      for (const item of batch) {
        if (!root.isConnected) break;
        const result = await mutateMessage(item, false, {
          batchConfirmed: true,
        });
        if (result?.outcome === "cancelled") break;
        if (result?.applied) deleted.add(item.key);
      }

      const after = visibleRows();
      const restored = [];
      for (const item of batch) {
        pendingDeletion.delete(item.key);
        if (!deleted.has(item.key)) {
          restored.push(item);
          if (!all.some(({ key }) => key === item.key)) all.push(item);
        }
      }
      reflowHistory(after);
      for (const { key } of restored) {
        const row = rendered.get(key)?.row;
        if (row) play(row, [{ opacity: 0 }, { opacity: 1 }], 210);
      }

      if (restored.length)
        note.textContent =
          "Не вдалося підтвердити видалення. Повідомлень повернуто до чату: " +
          restored.length +
          ".";
    }
    function visibleRows() {
      const bounds = history.getBoundingClientRect();
      return [...stream.children].flatMap((row) => {
        const box = row.getBoundingClientRect();
        return box.bottom > bounds.top && box.top < bounds.bottom
          ? [[row, box]]
          : [];
      });
    }
    function reflowHistory(before) {
      const atBottom =
        history.scrollHeight - history.scrollTop - history.clientHeight < 40;
      draw();
      if (atBottom) history.scrollTop = history.scrollHeight;
      else {
        const anchor = before.find(([row]) => row.isConnected);
        if (anchor)
          history.scrollTop +=
            anchor[0].getBoundingClientRect().top - anchor[1].top;
      }
      animateChatReflow(
        before.map(([row, box]) => [row, box.top]),
        360,
      );
    }
    function fadeDeletedRows(rows, before) {
      if (
        matchMedia("(prefers-reduced-motion: reduce)").matches ||
        !stream.animate
      )
        return;
      const bounds = history.getBoundingClientRect();
      const layer = el(
        "div",
        undefined,
        "other-ui messenger chat-deletion-layer",
      );
      layer.inert = true;
      layer.classList.toggle("chat-selecting", selecting);
      layer.setAttribute("aria-hidden", "true");
      Object.assign(layer.style, {
        top: bounds.top + "px",
        left: bounds.left + "px",
        width: bounds.width + "px",
        height: bounds.height + "px",
      });
      for (const [row, box] of before) {
        if (!rows.includes(row)) continue;
        const ghost = row.cloneNode(true);
        delete ghost.dataset.key;
        delete ghost.querySelector(".chat-bubble").dataset.messageKey;
        ghost.querySelectorAll("audio, video, [id]").forEach((node) => {
          if (node.matches("audio, video")) node.removeAttribute("src");
          node.removeAttribute("id");
        });
        Object.assign(ghost.style, {
          position: "absolute",
          top: box.top - bounds.top + "px",
          left: box.left - bounds.left + "px",
          width: box.width + "px",
          height: box.height + "px",
          margin: 0,
          paddingInlineStart: getComputedStyle(row).paddingInlineStart,
        });
        layer.append(ghost);
      }
      if (!layer.children.length) return;
      root.append(layer);
      const animations = [...layer.children]
        .map((row) => {
          const bubble = row.querySelector(".chat-bubble");
          bubble.style.transformOrigin = bubble.classList.contains("outgoing")
            ? "right center"
            : "left center";
          return [
            play(
              row,
              [{ opacity: 1 }, { opacity: 0, offset: 0.9 }, { opacity: 0 }],
              265,
            ),
            play(
              bubble,
              [
                { transform: "scale(1)" },
                { transform: "translateY(-2px) scale(.975)", offset: 0.46 },
                { transform: "translateY(-5px) scale(.93)" },
              ],
              265,
            ),
          ];
        })
        .flat();
      Promise.allSettled(
        animations.map((animation) => animation?.finished),
      ).then(() => layer.remove());
    }
    const exit = chatIcon("close", "Скасувати вибір", exitSelection);
    selectionBar.append(count, copy, remove, exit);
    selectionBar.hidden = true;
    function updateSelection() {
      stream.classList.toggle("chat-selecting", selecting);
      line.hidden = selecting || !live.sendForm;
      if (selectionBar.hidden === selecting) {
        selectionBar.hidden = !selecting;
        play(
          selecting ? selectionBar : line,
          [
            { opacity: 0, transform: "translateY(4px)" },
            { opacity: 1, transform: "none" },
          ],
          190,
        );
      }
      count.textContent = "Вибрано: " + selected.size;
      copy.disabled = !chosen().some((item) =>
        messageText(item.content).trim(),
      );
      remove.disabled = !!deletion || !removable().length;
      for (const [key, { bubble, row, check }] of rendered) {
        if (!check) continue;
        const checked = selected.has(key);
        row.classList.toggle("chat-row-selected", checked);
        bubble.classList.toggle("chat-selected", checked);
        check.setAttribute("aria-checked", String(checked));
        check.tabIndex = selecting ? 0 : -1;
      }
    }
    function exitSelection() {
      selected.clear();
      selecting = false;
      updateSelection();
    }
    function select(key) {
      selecting = true;
      if (selected.has(key)) selected.delete(key);
      else selected.add(key);
      updateSelection();
    }
    stream.addEventListener(
      "click",
      (event) => {
        const row = event.target.closest(".chat-row[data-key]");
        if (!row || !selecting) return;
        event.preventDefault();
        event.stopPropagation();
        select(row.dataset.key);
      },
      true,
    );
    root.addEventListener(
      "keydown",
      (event) => {
        const bubble = event.target.closest("[data-message-key]");
        if (selecting && bubble && ["Enter", " "].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          select(bubble.dataset.messageKey);
        }
        if (event.key === "Escape" && selecting) exitSelection();
      },
      true,
    );
    function messageRow(bubble) {
      const row = el("div", undefined, "chat-row");
      row.append(bubble);
      return row;
    }
    composer.prepend(selectionBar);
    root.replaceChildren(history, composer);
    let rail;
    function mountRail() {
      if (
        rail ||
        !document.documentElement.classList.contains("wide-workspace")
      )
        return;
      rail = conversationList(() => live, true);
      const side = el("aside", undefined, "chat-rail");
      const heading = el("div", undefined, "chat-list-heading");
      heading.append(
        el("h2", "Розмови"),
        chatIcon(
          "compose",
          "Нове повідомлення",
          () => actions.newConversation(),
          "chat-new-message glass-control",
        ),
      );
      side.append(heading, rail.filter, rail.list);
      root.prepend(side);
      mountAvatars();
    }
    // Changing columns inside the history's ResizeObserver would resize
    // its own observed box again during the same delivery.
    root.mountWide = mountRail;
    history.append(older, stream);
    const blank = el("div", undefined, "chat-welcome");
    blank.append(
      icon("message"),
      el("strong", "Повідомлень поки немає"),
      el("p", "Напиши щось, щоб розпочати розмову."),
    );
    function stopReply({ immediately = false } = {}) {
      reply = null;
      if (replyBar.hidden) return;
      if (immediately) {
        replyBar.hidden = true;
        return;
      }
      const fade = play(
        replyBar,
        [{ opacity: 1 }, { opacity: 0, transform: "translateY(4px)" }],
        140,
      );
      if (!fade) replyBar.hidden = true;
      else
        fade.finished.then(
          () => {
            if (!reply) replyBar.hidden = true;
          },
          () => {},
        );
    }
    function selectReply(message) {
      if (sending || !message.reply) return;
      if (files.length) {
        note.textContent = "Прибери вкладення, щоб вибрати відповідь.";
        return;
      }
      reply = message;
      replyBar.getAnimations?.().forEach((animation) => animation.cancel());
      const copy = el("span");
      copy.append(
        el("strong", message.sent ? "Ти" : message.author || title),
        el("small", message.replyText || "Відповідь на повідомлення"),
      );
      replyBar.replaceChildren(
        copy,
        chatIcon("close", "Скасувати відповідь", stopReply),
      );
      replyBar.hidden = false;
      play(replyBar, [
        { opacity: 0, transform: "translateY(5px)" },
        { opacity: 1, transform: "none" },
      ]);
      entry.focus({ preventScroll: true });
    }
    let voiceQueue = Promise.resolve();
    const photoObserver =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver(
            (entries) => {
              for (const { target, isIntersecting } of entries) {
                if (!isIntersecting && target.isConnected) continue;
                photoObserver.unobserve(target);
                if (
                  isIntersecting &&
                  target.prepareVoice &&
                  !navigator.connection?.saveData
                ) {
                  voiceQueue = voiceQueue
                    .then(() => {
                      if (!target.isConnected || document.hidden) return;
                      return target.prepareVoice();
                    })
                    .catch(() => {});
                } else if (isIntersecting)
                  target.prepareThumbnail?.(60, "image");
              }
            },
            { root: history, rootMargin: "140px" },
          )
        : null;
    const mediaNodes = (tree) =>
      (tree || []).flatMap((node) =>
        ["image", "media"].includes(node.type) ||
        (node.type === "link" && node.kind === "file")
          ? [node]
          : mediaNodes(node.children),
      );
    const photosIn = (message) =>
      mediaNodes(message.content.tree)
        .filter((item) => item.type === "image" || item.mediaType === "image")
        .map((item) => ({
          ...item,
          mediaType: "image",
          label: item.label || item.alt || "Фото",
        }));
    const galleryMessages = () =>
      ordered().filter(
        ({ key }) => !pendingDeletion.has(key) && !deleted.has(key),
      );
    function photoGallery(key, photoIndex) {
      const messages = galleryMessages(),
        files = [];
      let index = -1,
        oldest;
      for (const message of messages) {
        const photos = photosIn(message);
        if (!photos.length) continue;
        oldest ??= message.key;
        if (message.key === key && photoIndex < photos.length)
          index = files.length + photoIndex;
        files.push(...photos);
      }
      if (index < 0 || !files[index]) return null;
      return {
        files,
        index,
        earlier: {
          available: () => root.isConnected && !!moreId,
          async load() {
            await loadOlder();
            if (!root.isConnected) return [];
            const current = galleryMessages(),
              boundary = current.findIndex((message) => message.key === oldest);
            if (boundary <= 0) return [];
            const previous = [];
            for (const message of current.slice(0, boundary)) {
              const photos = photosIn(message);
              if (!photos.length) continue;
              if (!previous.length) oldest = message.key;
              previous.push(...photos);
            }
            return previous;
          },
        },
      };
    }
    function messageBody(message, filesOnly = false) {
      const content = message.content;
      const attachments = mediaNodes(content.tree);
      let photoIndex = 0;
      const view = preview(
        filesOnly ? { ...content, tree: attachments } : content,
        {
          ...actions,
          voicePlayer: (id) => {
            const player = compactVoice((background) =>
              actions.voiceFile(id, background),
            );
            photoObserver?.observe(player);
            return player;
          },
          attachment:
            actions.attachment &&
            ((file) => {
              if (file.mediaType !== "image") return actions.attachment(file);
              const index = photoIndex++;
              const tile = actions.attachment(file, undefined, {
                chatPhoto: true,
                photoGallery: () => photoGallery(message.key, index),
              });
              if (photoObserver) photoObserver.observe(tile);
              else tile.prepareThumbnail?.(60, "image");
              return tile;
            }),
        },
        { attachments: true },
      );
      return view;
    }
    function placePhotoMeta(bubble, meta) {
      const photos = bubble.querySelectorAll(
        ".homework-photo, .chat-local-files .chat-photo-frame",
      );
      const lastPhoto = photos[photos.length - 1];
      bubble.classList.toggle("chat-photo-message", !!lastPhoto);
      if (!lastPhoto) return;
      const control = lastPhoto.querySelector(".homework-file-control");
      if (control) {
        const frame = el("span", undefined, "chat-photo-frame");
        control.replaceWith(frame);
        frame.append(control, meta);
      } else lastPhoto.append(meta);
    }
    async function jumpTo(key) {
      while (!rendered.has(key) && moreId && !loadingHistory) {
        const cursor = moreId;
        await loadOlder();
        if (cursor === moreId || !root.isConnected) break;
      }
      const target = rendered.get(key)?.bubble;
      if (!target?.isConnected) {
        note.textContent = "Оригінал повідомлення недоступний.";
        return;
      }
      const reduced = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const bounds = history.getBoundingClientRect();
      // Centre the original between the visible controls, excluding the
      // part of the history that scrolls beneath the glass header.
      const visibleTop =
        bounds.top +
        (parseFloat(getComputedStyle(history).scrollPaddingTop) || 0);
      const visibleHeight =
        Math.min(bounds.bottom, composer.getBoundingClientRect().top) -
        visibleTop;
      history.scrollTo({
        top:
          history.scrollTop +
          target.getBoundingClientRect().top -
          visibleTop -
          (visibleHeight - target.offsetHeight) / 2,
        behavior: reduced ? "instant" : "smooth",
      });
      target.classList.add("chat-highlight");
      setTimeout(() => target.classList.remove("chat-highlight"), 1450);
    }
    function quoteButton(quote) {
      return button(
        quote.text || "Оригінал повідомлення",
        () => jumpTo(quote.key),
        "chat-quote",
      );
    }
    async function mutateMessage(
      message,
      edit,
      { batchConfirmed = false } = {},
    ) {
      if (edit) note.textContent = "";
      try {
        const document = await actions.readResource(
          edit ? message.editId : message.deleteId,
          { fresh: true },
        );
        if (!root.isConnected) return;
        const form = formNodes(document.tree).find(
          (item) => item.method === "POST",
        );
        if (!form) throw Error("Form missing");
        let text;
        if (edit) {
          const field = form.fields.find((item) => item.name === "Text");
          if (!field) throw Error("Field missing");
          text = await editMessage(field.value);
          if (text === null || text === field.value || !text.trim()) return;
        }
        const apply = async () => {
          const page = historyPages.get(message.key);
          if (page) {
            const previous = await actions.readResource(page, {
              fresh: true,
            });
            if (
              previous.threadId !== model.threadId ||
              !Array.isArray(previous.messages)
            )
              return false;
            const updated = previous.messages.find(
              (item) => item.key === message.key,
            );
            if (!updated && edit) return false;
            all = all.flatMap((item) =>
              item.key !== message.key ? [item] : updated ? [updated] : [],
            );
            draw();
            return edit ? !!updated : !updated;
          }
          return actions.refreshConversation(root, (next) => {
            if (!syncMessages(next)) return false;
            draw();
            const updated = next.messages.find(
              (item) => item.key === message.key,
            );
            return edit
              ? !!updated &&
                  comparable(messageText(updated.content)) === comparable(text)
              : !updated;
          });
        };
        const result = await actions.preview(
          form.id,
          edit ? { Text: text } : {},
          [],
          form.buttons?.[0] || {},
          {
            inline: true,
            batchConfirmed,
            apply,
          },
        );
        if (!edit && result?.outcome === "unknown" && root.isConnected) {
          const verified = await apply().catch(() => false);
          if (verified) return { ...result, applied: true };
        }

        if (edit && result && result.outcome !== "cancelled" && !result.applied)
          note.textContent =
            result.outcome === "rejected" || result.outcome === "failed"
              ? "School Today відхилив зміну."
              : "Не вдалося підтвердити зміну. Онови розмову.";
        return result;
      } catch {
        if (edit)
          note.textContent =
            "School Today не надав актуальної форми для цієї дії.";
      }
    }
    function editMessage(value) {
      return new Promise((resolve) => {
        const dialog = el("dialog", undefined, "chat-menu chat-edit-dialog");
        const field = el("textarea");
        field.value = value;
        field.setAttribute("aria-label", "Текст повідомлення");
        const controls = el("div", undefined, "dialog-actions");
        controls.append(
          button("Скасувати", () => dialog.close(), "secondary-button"),
          button("Зберегти", () => dialog.close("save"), "primary-button"),
        );
        dialog.append(el("h2", "Редагувати повідомлення"), field, controls);
        dialog.addEventListener(
          "close",
          () => {
            resolve(dialog.returnValue === "save" ? field.value : null);
            dialog.remove();
          },
          { once: true },
        );
        root.append(dialog);
        dialog.showModal();
      });
    }
    function addMessageMenu(bubble, message) {
      const text = (message.replyText || messageText(message.content)).trim();

      const open = ({ ignoreRelease = false } = {}) => {
        if (selecting) return;
        if (!bubble.isConnected || root.querySelector(".chat-menu[open]"))
          return;
        const dialog = el("dialog", undefined, "chat-menu chat-context-menu");
        let closing = false;
        const dismiss = (action) => {
          if (closing) return;
          closing = true;
          const finish = () => {
            dialog.close();
            action?.();
          };
          if (action) return finish();
          const animation = play(
            dialog,
            [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: "translateY(2px) scale(.95)" },
            ],
            155,
          );
          if (animation) animation.finished.then(finish, finish);
          else finish();
        };
        dialog.setAttribute("aria-label", "Дії з повідомленням");
        const handle = (name, label, action, danger = false) => {
          const control = button(
            "",
            () => {
              dismiss(action);
            },
            "chat-menu-item",
          );
          control.append(icon(name), el("span", label));
          if (danger) control.classList.add("chat-danger");
          dialog.append(control);
        };
        handle("check", "Вибрати", () => select(message.key));
        if (message.reply)
          handle("reply", "Відповісти", () => selectReply(message));
        if (text)
          handle("copy", "Копіювати", () => {
            navigator.clipboard?.writeText(text).catch(() => {
              note.textContent = "Не вдалося скопіювати повідомлення.";
            });
          });
        if (message.editId)
          handle("edit", "Редагувати", () => mutateMessage(message, true));
        if (message.deleteId)
          handle("trash", "Видалити", () => deleteMessages([message]), true);

        if (ignoreRelease)
          dialog.addEventListener(
            "pointerdown",
            () => {
              ignoreRelease = false;
            },
            { once: true },
          );
        dialog.addEventListener("click", (event) => {
          // A touch released after the menu appeared can click its backdrop.
          if (event.target === dialog && !ignoreRelease) dismiss();
        });
        dialog.addEventListener("cancel", (event) => {
          event.preventDefault();
          dismiss();
        });
        const position = () => anchorChatMenu(dialog, bubble);
        const viewport = window.visualViewport;
        dialog.addEventListener(
          "close",
          () => {
            viewport?.removeEventListener("resize", position);
            viewport?.removeEventListener("scroll", position);
            dialog.remove();
          },
          { once: true },
        );
        root.append(dialog);
        dialog.showModal();
        position();
        viewport?.addEventListener("resize", position);
        viewport?.addEventListener("scroll", position);
        play(
          dialog,
          [
            { opacity: 0, transform: "translateY(4px) scale(.92)" },
            { opacity: 1, transform: "none" },
          ],
          230,
        );
      };
      bubble.tabIndex = 0;
      bubble.setAttribute("aria-haspopup", "dialog");
      bubble.setAttribute("aria-keyshortcuts", "Enter Shift+F10 ContextMenu");
      if (message.reply) {
        const marker = icon("reply");
        marker.classList.add("chat-swipe-mark");
        bubble.append(marker);
      }
      messageGestures(bubble, {
        reply: message.reply
          ? () => {
              if (!selecting) selectReply(message);
            }
          : null,
        menu: open,
        enabled: () => !selecting,
      });
    }
    async function startVoice() {
      if (
        openingMic ||
        recording ||
        sending ||
        !root.isConnected ||
        !live.composeResourceId
      )
        return;
      if (reply || files.length >= 5) {
        note.textContent = "Заверши відповідь або звільни місце для вкладення.";
        return;
      }
      openingMic = true;
      note.textContent = "";
      let audioContext, source;
      try {
        audioContext = new AudioContext();
        source = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!root.isConnected) throw Error("Detached");
        const recorder = new MediaRecorder(source);
        const chunks = [];
        let keep = false,
          timer,
          timeout;
        const stop = (save) => {
          keep = save;
          if (recorder.state !== "inactive") recorder.stop();
          source.getTracks().forEach((track) => track.stop());
        };
        const observer = new MutationObserver(() => {
          if (!root.isConnected) stop(false);
        });
        recorder.addEventListener("dataavailable", (event) => {
          if (event.data.size) chunks.push(event.data);
        });
        recorder.addEventListener(
          "stop",
          async () => {
            observer.disconnect();
            clearTimeout(timeout);
            clearInterval(timer);
            recording = null;
            voiceBar.hidden = true;
            try {
              if (keep && root.isConnected && chunks.length) {
                const file = await voiceWav(
                  new Blob(chunks, { type: recorder.mimeType }),
                  audioContext,
                );
                if (root.isConnected) {
                  files.push({ file, voice: true });
                  drawFiles();
                }
              }
            } catch {
              note.textContent =
                "Не вдалося підготувати запис. Спробуй записати знову.";
            } finally {
              await audioContext.close().catch(() => {});
              updateSend();
            }
          },
          { once: true },
        );
        const duration = el("strong", "0:00");
        const started = Date.now();
        const wave = soundWave();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 512;
        const input = audioContext.createMediaStreamSource(source);
        input.connect(analyser);
        await audioContext.resume();
        if (!root.isConnected) throw Error("Detached");
        const samples = new Float32Array(analyser.fftSize);
        const levels = Array(27).fill(0);
        voiceBar.replaceChildren(
          el("span", "", "chat-record-dot"),
          wave.element,
          duration,
          chatIcon("close", "Скасувати запис", () => stop(false)),
          chatIcon("check", "Завершити запис", () => stop(true)),
        );
        recorder.start();
        recording = recorder;
        observer.observe(document.body, { childList: true, subtree: true });
        voiceBar.hidden = false;
        timer = setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          let energy = 0;
          for (const sample of samples) energy += sample * sample;
          levels.shift();
          levels.push(Math.min(1, Math.sqrt(energy / samples.length) * 4.8));
          wave.levels(levels);
          const seconds = Math.floor((Date.now() - started) / 1000);
          duration.textContent =
            Math.floor(seconds / 60) +
            ":" +
            String(seconds % 60).padStart(2, "0");
        }, 72);
        timeout = setTimeout(() => stop(true), 90000);
      } catch {
        source?.getTracks().forEach((track) => track.stop());
        await audioContext?.close().catch(() => {});
        note.textContent =
          "Мікрофон недоступний. Перевір дозвіл у налаштуваннях браузера.";
      } finally {
        openingMic = false;
        updateSend();
      }
    }
    function syncMessages(next, { keepHistory = false } = {}) {
      if (
        !model.threadId ||
        next.threadId !== model.threadId ||
        !Array.isArray(next.messages)
      )
        return false;
      const fresh = new Map(
        next.messages.filter((m) => !deleted.has(m.key)).map((m) => [m.key, m]),
      );
      const latestPreviouslyLoaded = new Set(
        live.messages.map((item) => item.key),
      );
      const first = keepHistory
        ? next.messages.reduce(
            (min, item) =>
              item.order && (min === null || BigInt(item.order) < min)
                ? BigInt(item.order)
                : min,
            null,
          )
        : null;
      const beforeLatest = (item) =>
        first !== null && item.order && BigInt(item.order) < first;
      const keepCursor = all.some(
        (item) =>
          latestPreviouslyLoaded.has(item.key) &&
          !fresh.has(item.key) &&
          beforeLatest(item),
      );
      all = all.filter(
        (item) =>
          !latestPreviouslyLoaded.has(item.key) ||
          fresh.has(item.key) ||
          beforeLatest(item),
      );
      all = all.map((item) => {
        const nextItem = fresh.get(item.key);
        fresh.delete(item.key);
        return nextItem || item;
      });
      all.push(...fresh.values());
      if (!keepCursor && moreId === live.loadMoreId) moreId = next.loadMoreId;
      const changed =
        rail &&
        JSON.stringify(live.conversations) !==
          JSON.stringify(next.conversations);
      live = next;
      if (changed) {
        const offset = rail.list.scrollTop;
        rail.draw();
        rail.list.scrollTop = offset;
        mountAvatars();
      } else mountRail();
      return true;
    }
    const refreshThread = ({ background = false } = {}) => {
      if (refreshing) return refreshing;
      if (!root.isConnected || !actions.canSend?.() || sending)
        return Promise.resolve(false);
      refreshing = actions
        .refreshConversation(
          root,
          (next) => {
            if (sending || !syncMessages(next, { keepHistory: background }))
              return false;
            for (const item of [...outbox])
              if (item.state === "sent" || item.state === "unknown")
                reconcileSend(item, next);
            const height = history.scrollHeight;
            const atBottom =
              height - history.scrollTop - history.clientHeight < 40;
            draw();
            if (atBottom && height !== history.scrollHeight)
              history.scrollTop = history.scrollHeight;
            return true;
          },
          { background },
        )
        .finally(() => {
          refreshing = null;
        });
      return refreshing;
    };
    root.refreshThread = refreshThread;
    function scheduleRefresh(delay = 20_000) {
      clearTimeout(refreshTimer);
      if (document.hidden || !root.isConnected || !model.threadId) return;
      const lifetime = threadLifetime;
      refreshTimer = setTimeout(async () => {
        if (root.isConnected && !document.hidden)
          await refreshThread({ background: true }).catch(() => {});
        if (threadLifetime === lifetime) scheduleRefresh();
      }, delay);
    }
    function mountRefresh() {
      if (threadLifetime || !model.threadId || !actions.refreshConversation)
        return;
      threadLifetime = new window.AbortController();
      document.addEventListener("visibilitychange", () => scheduleRefresh(0), {
        signal: threadLifetime.signal,
      });
      window.addEventListener("online", () => scheduleRefresh(0), {
        signal: threadLifetime.signal,
      });
      const observer = new window.MutationObserver(() => {
        if (root.isConnected) return;
        observer.disconnect();
        clearTimeout(refreshTimer);
        threadLifetime.abort();
        threadLifetime = null;
      });
      observer.observe(document.body, { childList: true, subtree: true });
      scheduleRefresh(0);
    }
    function reactionControls(message) {
      const group = el("div", undefined, "chat-reactions");
      let busy = false;
      async function react(reaction) {
        if (busy) return;
        busy = true;
        note.textContent = "";
        group.classList.add("is-pending");
        if (picker?.open) picker.open = false;
        await actions
          .preview(
            reaction.id,
            {},
            [],
            {},
            {
              inline: true,
              apply: async () => {
                const page = historyPages.get(message.key);
                if (page) {
                  const older = await actions.readResource(page, {
                    fresh: true,
                  });
                  const updated = older.messages?.find(
                    (item) => item.key === message.key,
                  );
                  if (!updated) throw Error("Старе повідомлення не знайдено");
                  all = all.map((item) =>
                    item.key === updated.key ? updated : item,
                  );
                  draw();
                  return true;
                }
                return actions.refreshConversation(root, (next) => {
                  if (!syncMessages(next)) return false;
                  draw();
                  return true;
                });
              },
            },
          )
          .then((result) => {
            if (!result || result.outcome === "cancelled") return;
            if (
              result.outcome === "rejected" ||
              result.outcome === "failed" ||
              result.outcome === "unavailable"
            )
              note.textContent = "Не вдалося змінити реакцію.";
            else if (result.outcome === "unknown" || result.refreshFailed)
              note.textContent =
                "Не вдалося перевірити реакцію. Онови розмову.";
          })
          .finally(() => {
            busy = false;
            group.classList.remove("is-pending");
          });
      }
      const visible = message.reactions.filter((reaction) => reaction.pressed);
      for (const reaction of visible) {
        const chip = button(
          reaction.label,
          () => react(reaction),
          "chat-reaction",
        );
        chip.setAttribute("aria-label", "Прибрати реакцію " + reaction.emoji);
        chip.setAttribute("aria-pressed", "true");
        group.append(chip);
      }
      const choices = message.reactions.filter((reaction) => !reaction.pressed);
      const picker = choices.length
        ? el("details", undefined, "chat-reaction-picker")
        : null;
      if (picker) {
        const summary = el("summary");
        summary.setAttribute("aria-label", "Додати реакцію");
        summary.append(icon("heart"));
        const tray = el("div", undefined, "chat-reaction-tray");
        for (const reaction of choices) {
          const chip = button(
            reaction.label,
            () => react(reaction),
            "chat-reaction",
          );
          chip.setAttribute("aria-label", "Додати реакцію " + reaction.emoji);
          tray.append(chip);
        }
        picker.append(summary, tray);
        group.append(picker);
      }
      return group;
    }
    function draw() {
      const nodes = [];
      let currentDay = "";
      let previous = null;
      for (const message of ordered()) {
        if (pendingDeletion.has(message.key) || deleted.has(message.key))
          continue;
        const { group, label, time } = dateParts(message.date);
        if (group && group !== currentDay) {
          currentDay = group;
          if (!days.has(group)) days.set(group, el("time", label, "chat-day"));
          nodes.push(days.get(group));
        }
        const grouped =
          previous &&
          dateParts(previous.date).group === group &&
          previous.sent === message.sent &&
          previous.author === message.author;
        previous = message;
        const { read, ...body } = message;
        const fingerprint = JSON.stringify(body);
        let cached = rendered.get(message.key);
        if (cached?.fingerprint !== fingerprint) {
          const reused = cached?.bubble?.dataset.optimistic === "true";
          const bubble = reused
            ? cached.bubble
            : el(
                "article",
                undefined,
                "chat-bubble" + (message.sent === true ? " outgoing" : ""),
              );
          bubble.dataset.messageKey = message.key;
          const plain = messageText(message.content).trim();
          bubble.classList.toggle(
            "chat-inline-status",
            plain.length > 0 &&
              plain.length <= 40 &&
              !plain.includes("\n") &&
              !message.quote &&
              !message.reactions?.length &&
              !mediaNodes(message.content.tree).length,
          );

          const meta = el("footer", undefined, "chat-message-meta");
          const stamp = el("time", time);
          stamp.title = message.date;
          meta.append(stamp);
          if (message.sent === true)
            meta.append(el("span", undefined, "chat-receipt"));
          if (reused) {
            delete bubble.dataset.optimistic;
            bubble.classList.remove("chat-pending");
            bubble.querySelector(".chat-message-meta")?.remove();
            bubble.append(meta);
            if (cached.item.files.length) {
              bubble
                .querySelector(".chat-local-files")
                ?.replaceWith(messageBody(message, true));
              for (const file of cached.item.files)
                releaseDraftUrl(file.thumbnail);
            }
            play(
              meta,
              [
                { opacity: 0.25, transform: "scale(.8)" },
                { opacity: 1, transform: "none" },
              ],
              235,
            );
          } else {
            if (message.author && message.sent !== true)
              bubble.append(el("strong", message.author, "chat-author"));
            if (message.quote) bubble.append(quoteButton(message.quote));
            bubble.append(messageBody(message), meta);
          }
          placePhotoMeta(bubble, meta);
          if (message.reactions?.length)
            bubble.append(reactionControls(message));
          addMessageMenu(bubble, message);
          const row = reused ? cached.item.row : messageRow(bubble);
          row.dataset.key = message.key;
          const check = chatIcon("check", "Вибрати повідомлення");
          check.classList.add("chat-select-check");
          check.setAttribute("role", "checkbox");
          row.prepend(check);
          cached = {
            bubble,
            row,
            check,
            fingerprint,
            receipt: meta.lastElementChild,
          };
          rendered.set(message.key, cached);
        }
        const receipt = message.sent === true && cached.receipt;
        if (receipt && receipt.dataset.readReceipt !== String(read === true)) {
          const isRead = read === true;
          const label = isRead ? "Прочитано" : "Надіслано";
          receipt.dataset.readReceipt = String(isRead);
          receipt.title = label;
          receipt.setAttribute("role", "img");
          receipt.setAttribute("aria-label", label);
          receipt.replaceChildren(icon(isRead ? "checkDouble" : "check"));
        }
        cached.bubble.classList.toggle("chat-grouped", !!grouped);
        nodes.push(cached.row);
      }
      nodes.push(...outbox.map((item) => item.row));
      if (!nodes.length) nodes.push(blank);
      const wanted = new Set(nodes);
      for (const child of [...stream.children])
        if (!wanted.has(child)) child.remove();
      let cursor = stream.firstChild;
      for (const node of nodes) {
        if (node === cursor) cursor = cursor.nextSibling;
        else stream.insertBefore(node, cursor);
      }
      const liveKeys = new Set(
        all.filter((item) => !deleted.has(item.key)).map((item) => item.key),
      );
      for (const key of rendered.keys())
        if (!liveKeys.has(key)) rendered.delete(key);
      history.classList.toggle("chat-empty", nodes[0] === blank && !moreId);
      for (const key of selected)
        if (!liveKeys.has(key) && !pendingDeletion.has(key))
          selected.delete(key);
      updateSelection();
    }
    function loadOlder() {
      if (loadingHistory) return loadingHistory;
      if (!moreId) return;
      older.hidden = false;
      const sourcePage = moreId;
      loadingHistory = actions
        .readResource(sourcePage)
        .then((next) => {
          if (
            model.threadId &&
            next.threadId &&
            next.threadId !== model.threadId
          )
            throw Error("Невідповідна розмова");
          const ids = new Set(all.map((m) => m.key));
          const previous = (next.messages || []).filter(
            (message) => !ids.has(message.key) && !deleted.has(message.key),
          );
          for (const message of previous)
            historyPages.set(message.key, sourcePage);
          const anchor = [...stream.children].find(
            (node) =>
              node.getBoundingClientRect().bottom >
              history.getBoundingClientRect().top,
          );
          const top = anchor?.getBoundingClientRect().top;
          all.push(...previous);
          moreId = next.loadMoreId === sourcePage ? null : next.loadMoreId;
          older.hidden = true;
          draw();
          if (anchor?.isConnected)
            history.scrollTop += anchor.getBoundingClientRect().top - top;
        })
        .catch(() => {
          note.textContent =
            "Не вдалося завантажити попередні повідомлення. Спробуй ще раз.";
        })
        .finally(() => {
          loadingHistory = null;
          older.hidden = true;
        });
      return loadingHistory;
    }
    function drawFiles() {
      fileList.replaceChildren();
      for (const item of files) {
        const b = button(
          "",
          () => {
            if (sending) return;
            if (!files.includes(item)) return;
            files.splice(files.indexOf(item), 1);
            const chip = b.closest(".chat-voice-player") || b;
            chip.inert = true;
            chip.querySelector("audio")?.pause();
            const leaving = play(
              chip,
              [
                { opacity: 1, transform: "none" },
                { opacity: 0, transform: "translateY(5px) scale(.89)" },
              ],
              180,
            );
            const remove = () => {
              chip.remove();
              releaseDraftUrl(item.thumbnail);
            };
            if (leaving) leaving.finished.then(remove, remove);
            else remove();
            updateSend();
          },
          "chat-file-chip",
        );
        b.setAttribute("aria-label", "Прибрати вкладення: " + item.file.name);
        if (item.voice) {
          const preview = compactVoice(async () => item.file);
          preview.append(b);
          fileList.append(preview);
          b.append(icon("close"));
          continue;
        }
        if (item.thumbnail) {
          const image = el("img");
          image.src = item.thumbnail;
          image.alt = "";
          image.className = "chat-draft-photo";
          b.append(image);
        } else b.append(icon("paperclip"));
        if (!item.thumbnail) b.append(el("span", item.file.name));
        b.append(icon("close"));
        fileList.append(b);
        if (!item.drawn) {
          item.drawn = true;
          play(
            b,
            [
              { opacity: 0, transform: "translateY(6px) scale(.9)" },
              { opacity: 1, transform: "none" },
            ],
            230,
          );
        }
      }
    }
    async function prepareFileForm() {
      if (fileForm) return fileForm;
      if (!fileFormTask)
        fileFormTask = actions
          .readResource(live.composeResourceId)
          .then((doc) => {
            fileForm = formNodes(doc.tree).find(
              (f) =>
                f.method === "POST" &&
                f.fields.some((field) => field.type === "file"),
            );
            if (!fileForm) throw Error("Форма вкладень недоступна");
            return fileForm;
          })
          .finally(() => {
            fileFormTask = null;
          });
      return fileFormTask;
    }
    function chooseFiles() {
      if (sending) return;
      if (reply) {
        note.textContent = "Скасуй вибрану відповідь, щоб додати вкладення.";
        return;
      }
      if (!live.composeResourceId) {
        note.textContent = "School Today не надав можливості додати вкладення.";
        return;
      }
      // Keep this synchronous: iOS requires the original user activation.
      picker.click();
      play(
        attach.querySelector(".icon"),
        [
          { transform: "rotate(0)" },
          { transform: "rotate(-24deg) scale(1.13)", offset: 0.42 },
          { transform: "none" },
        ],
        330,
      );
    }
    picker.addEventListener("change", () => {
      const selected = [...picker.files].filter(
        (file) =>
          !files.some(
            (item) =>
              item.file.name === file.name &&
              item.file.size === file.size &&
              item.file.lastModified === file.lastModified &&
              item.file.type === file.type,
          ),
      );
      picker.value = "";
      if (!selected.length) return;
      const total =
        files.reduce((n, item) => n + item.file.size, 0) +
        selected.reduce((n, file) => n + file.size, 0);
      if (
        files.length + selected.length > 5 ||
        selected.some((file) => file.size > 25_000_000) ||
        total > 29_000_000
      ) {
        note.textContent =
          "Можна додати до 5 файлів: до 25 МБ кожен і до 29 МБ разом.";
        return;
      }
      for (const file of selected) {
        const item = { file, field: null };
        if (/^image\/(?:jpeg|png|webp|gif|avif)$/i.test(file.type))
          item.thumbnail = draftUrl(file);
        files.push(item);
        if (/^image\//i.test(file.type))
          thumbnailQueue = thumbnailQueue
            .then(async () => {
              if (!files.includes(item) || !attachmentMedia.makeThumbnail)
                return;
              const blob = await attachmentMedia.makeThumbnail(file, {
                nativeImages: true,
              });
              if (root.isConnected && files.includes(item)) {
                const previous = item.thumbnail;
                item.thumbnail = draftUrl(blob);
                drawFiles();
                releaseDraftUrl(previous);
              }
            })
            .catch(() => {});
      }
      drawFiles();
      updateSend();
      note.textContent = "";
      prepareFileForm().catch(() => {});
    });
    function updateSend() {
      mic.hidden =
        !live.composeResourceId ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder !== "function" ||
        !!entry.value.trim() ||
        files.length > 0;
      mic.disabled = openingMic || !!recording || sending;
      attach.disabled = !live.composeResourceId || !!recording;
      send.disabled =
        sending ||
        !!recording ||
        (!entry.value.trim() && !files.length) ||
        actions.canSend?.() === false;
      entry.style.height = "auto";
      entry.style.height = Math.min(112, entry.scrollHeight) + "px";
    }
    async function sendMessage(retry) {
      if (sending) return;
      if (actions.canSend?.() === false) {
        note.textContent =
          "Офлайн або сеанс завершено. Надсилання зараз недоступне.";
        updateSend();
        return;
      }
      const item = retry || {
        text: entry.value,
        files,
        reply,
        push: push.checked,
      };
      if (!item.text.trim() && !item.files.length) return;
      if (!item.files.length && !item.reply?.reply && !live.sendForm) return;
      const before = !retry
        ? Array.from(stream.children)
            .slice(-30)
            .map((node) => [node, node.getBoundingClientRect().top])
        : [];
      const inputBounds = !retry ? entry.getBoundingClientRect() : null;
      sending = true;
      hint.hidden = true;
      note.textContent = "";
      if (!retry) {
        entry.value = "";
        files = [];
        stopReply({ immediately: true });
        drawFiles();
        item.bubble = el(
          "article",
          undefined,
          "chat-bubble outgoing chat-pending",
        );
        item.row = messageRow(item.bubble);
        item.bubble.dataset.optimistic = "true";
        if (item.reply)
          item.bubble.append(
            quoteButton({
              key: item.reply.key,
              text: item.reply.replyText || messageText(item.reply.content),
            }),
          );
        if (item.text.trim()) item.bubble.append(el("p", item.text));
        item.bubble.classList.toggle(
          "chat-inline-status",
          !item.reply &&
            !item.files.length &&
            item.text.length <= 40 &&
            !item.text.includes("\n"),
        );
        if (item.files.length) {
          const labels = el("div", undefined, "chat-local-files");
          for (const { file, voice, thumbnail } of item.files) {
            if (thumbnail) {
              const photo = el("img");
              photo.src = thumbnail;
              photo.alt = "Фото";
              photo.className = "chat-draft-photo";
              const frame = el("div", undefined, "chat-photo-frame");
              frame.append(photo);
              labels.append(frame);
            } else
              labels.append(
                el("small", voice ? "Голосове повідомлення" : file.name),
              );
          }
          item.bubble.append(labels);
        }
        item.status = el("footer", undefined, "chat-message-meta");
        item.bubble.append(item.status);
        placePhotoMeta(item.bubble, item.status);
        outbox.push(item);
      }
      item.known = new Set(all.map((message) => message.key));
      setSendStatus(item, "pending", "Надсилаємо…", "clock");
      draw();
      updateSend();
      history.scrollTop = history.scrollHeight;
      if (!retry) animateChatSend(before, item.bubble, inputBounds);
      try {
        // The action dialog and server confirmation are shared by sends and deletes.
        await deletion;
        if (!root.isConnected) return;
        const target = item.files.length
          ? await prepareFileForm()
          : item.reply?.reply || live.sendForm;
        if (!root.isConnected) return;
        const uploads = [];
        for (const { file, voice } of item.files) {
          const field = voice
            ? target.fields.find(
                (field) => field.type === "file" && field.name === "audios",
              )
            : messageUploadField(target.fields, file, uploads);
          if (!field) throw Error("Unsupported file");
          uploads.push({ field: field.name, file });
        }
        const values = { Message: item.text };
        if (item.push) values.SendPush = "true";
        let matched = false;
        const result = await actions.preview(
          target.id,
          values,
          uploads,
          target.buttons?.[0] || {},
          {
            inline: true,
            apply: () =>
              actions.refreshConversation(root, (next) => {
                if (!syncMessages(next)) return false;
                matched = reconcileSend(item, next);
                draw();
                return true;
              }),
          },
        );
        if (matched || result?.completed) {
          if (!matched) setSendStatus(item, "sent", "Надіслано", "check");
        } else if (
          ["rejected", "failed", "unavailable", "cancelled"].includes(
            result?.outcome,
          )
        ) {
          setSendStatus(
            item,
            "failed",
            result.outcome === "cancelled" ? "Скасовано" : "Не надіслано",
            "info",
          );
        } else setSendStatus(item, "unknown", "Статус невідомий", "info");
      } catch {
        setSendStatus(item, "failed", "Не вдалося підготувати", "info");
      } finally {
        sending = false;
        updateSend();
      }
    }
    function reconcileSend(item, next) {
      const candidates = next.messages.filter(
        (message) =>
          message.sent === true &&
          !item.known.has(message.key) &&
          comparable(message.replyText || messageText(message.content)) ===
            comparable(item.text) &&
          (!item.files.length ||
            item.text.trim() ||
            message.content?.metadata?.files > 0) &&
          (!item.reply || message.quote?.key === item.reply.key),
      );
      if (candidates.length !== 1) return false;
      const message = candidates[0];
      rendered.set(message.key, { bubble: item.bubble, item });
      if (!outbox.includes(item)) return false;
      outbox.splice(outbox.indexOf(item), 1);
      return true;
    }
    function setSendStatus(item, state, label, glyph) {
      item.state = state;
      item.bubble.classList.toggle("chat-pending", state === "pending");
      item.status.replaceChildren(el("span", label), icon(glyph));
      if (state === "failed")
        item.status.append(
          button("Повторити", () => sendMessage(item), "chat-retry"),
        );
      if (state === "unknown")
        item.status.append(
          button(
            "Перевірити",
            async () => {
              if (sending) return;
              try {
                await actions.refreshConversation(root, (next) => {
                  if (!syncMessages(next)) return false;
                  if (!reconcileSend(item, next))
                    note.textContent =
                      "Надсилання не підтверджено. Перевір розмову в School Today.";
                  draw();
                  return true;
                });
              } catch {
                note.textContent = "Не вдалося перевірити розмову.";
              }
            },
            "chat-retry",
          ),
        );
      if (state === "failed" || state === "unknown")
        item.status.append(
          chatIcon(
            "close",
            "Прибрати локальне повідомлення",
            () => {
              outbox.splice(outbox.indexOf(item), 1);
              draw();
              for (const file of item.files) releaseDraftUrl(file.thumbnail);
            },
            "chat-message-options",
          ),
        );
    }
    for (const control of [send, bell])
      control.addEventListener("mousedown", (event) => {
        if (document.activeElement === entry) event.preventDefault();
      });
    entry.addEventListener("input", updateSend);
    entry.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        sendMessage();
      }
    });
    root.updateComposer = () => {
      // Detached threads release blob URLs but keep the local File objects.
      // Rehydrate previews on return without re-uploading anything.
      let redraw = false;
      for (const item of files)
        if (item.thumbnail && !draftUrls.has(item.thumbnail)) {
          item.thumbnail = draftUrl(item.file);
          redraw = true;
        }
      if (redraw) drawFiles();
      updateSend();
    };
    draw();
    updateSend();
    attach.disabled = !live.composeResourceId;
    if (!live.sendForm) {
      line.hidden = true;
      note.textContent = "Надсилання в цій розмові недоступне.";
    }
    requestAnimationFrame(() => {
      root.mount();
      history.scrollTop = history.scrollHeight;
    });
    const nearTop = () => {
      if (history.scrollTop < 70) void loadOlder();
    };
    let previousTop = 0;
    history.addEventListener(
      "scroll",
      () => {
        if (history.scrollTop < previousTop) nearTop();
        previousTop = history.scrollTop;
      },
      { passive: true },
    );
    history.addEventListener(
      "wheel",
      (event) => {
        if (event.deltaY < 0) nearTop();
      },
      { passive: true },
    );
    let touchStart;
    history.addEventListener(
      "touchstart",
      (event) => {
        touchStart = event.touches[0].clientY;
      },
      { passive: true },
    );
    history.addEventListener(
      "touchmove",
      (event) => {
        if (event.touches[0].clientY > touchStart + 14) nearTop();
      },
      { passive: true },
    );
    history.addEventListener("keydown", (event) => {
      if (["PageUp", "Home", "ArrowUp"].includes(event.key)) nearTop();
    });
    history.tabIndex = 0;
    let lastHeight = 0,
      lastComposerHeight = 0,
      lastViewportHeight = 0,
      lastKeyboardMotion = -Infinity,
      keyboardMotion,
      stickBottom = true;
    history.addEventListener(
      "scroll",
      () => {
        if (!lastHeight || history.clientHeight === lastHeight)
          stickBottom =
            history.scrollHeight - history.scrollTop - history.clientHeight <
            40;
      },
      { passive: true },
    );
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(() => {
        if (!root.isConnected) {
          observer.disconnect();
          return;
        }
        const height = history.clientHeight;
        const composerHeight = composer.offsetHeight;
        const composerResized = composerHeight !== lastComposerHeight;
        if (composerResized) {
          lastComposerHeight = composerHeight;
          history.style.setProperty(
            "--chat-composer-height",
            composerHeight + "px",
          );
        }
        const viewportHeight =
          window.visualViewport?.height || window.innerHeight;
        const delta = lastViewportHeight - viewportHeight;
        // Continuous native keyboard frames need no second animation. A sparse
        // WebKit resize gets a tiny settle, always within the 8px keyboard gap.
        if (
          lastViewportHeight &&
          Math.abs(delta) > 90 &&
          performance.now() - lastKeyboardMotion > 220 &&
          composer.animate &&
          !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        ) {
          keyboardMotion?.cancel();
          keyboardMotion = composer.animate(
            [
              { transform: `translateY(${delta > 0 ? 6 : -6}px)` },
              { transform: "translateY(0)" },
            ],
            { duration: 200, easing: "cubic-bezier(.2,.7,.2,1)" },
          );
          lastKeyboardMotion = performance.now();
        }
        lastViewportHeight = viewportHeight;
        if (
          stickBottom &&
          (composerResized || (lastHeight && height !== lastHeight))
        )
          history.scrollTop = history.scrollHeight;
        lastHeight = height;
      });
      observer.observe(history);
      observer.observe(composer);
      root.mountThread = () => {
        observer.observe(history);
        observer.observe(composer);
      };
    }
    root.mountRefresh = mountRefresh;
  }
  root.restoreRail = ({ query, offset }) => {
    const side = root.querySelector(".chat-rail");
    if (!side) return;
    const input = side.querySelector("input");
    if (input.value !== query) {
      input.value = query;
      input.dispatchEvent(new Event("input"));
    }
    side.querySelector(".chat-roster-port").scrollTop = offset;
  };
  root.mount = () => {
    if (!root.isConnected) return;
    root.viewMode = mode;
    root.pageTitle = mode === "thread" ? title : "Повідомлення";
    if (mode === "thread" && !root.titleAvatar)
      root.titleAvatar = avatar(title, activeConversation?.avatar);
    mountAvatars();
    root.updateComposer?.();
    root.mountWide?.();
    root.mountThread?.();
    root.mountRefresh?.();
    actions.messengerView?.(root);
  };
  root.restoreLocalView = (view, animate = false) => {
    if (mode === "thread" || mode === (view === "contacts" ? view : "list"))
      return;
    const paint = view === "contacts" ? contacts : paintList;
    if (animate) switchView(paint, view === "contacts" ? 1 : -1);
    else paint();
  };
  if (options.type === "resource") paintThread();
  else paintList();
  requestAnimationFrame(() => root.mount());
  return root;
}
