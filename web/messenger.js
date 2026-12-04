import { el, button, icon, defaultValues, initials } from "./ui.js";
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
    node.animate?.(frames, { duration, easing: "cubic-bezier(.2,.72,.23,1)" });
}

export function renderMessenger(
  model,
  actions,
  options,
  { preview, empty, formNodes, teacherPhoto },
) {
  const root = el("div", undefined, "other-ui other-messages messenger");
  let mode = "list",
    teacherPhotos;
  const title =
    model.conversations?.find((c) => c.active)?.name ||
    model.threadTitle ||
    "Розмова";
  const activeConversation = model.conversations?.find((item) => item.active);
  const avatar = (name, file) => {
    const badge = el("span", initials(name), "chat-avatar");
    badge.setAttribute("aria-hidden", "true");
    badge.dataset.tone =
      [...name].reduce((value, char) => value + char.charCodeAt(0), 0) % 4;
    if (actions.image)
      badge.loadPhoto = async () => {
        try {
          if (!file && teacherPhoto && actions.wallTeachers) {
            teacherPhotos ??= actions.wallTeachers().catch(() => []);
            file = teacherPhoto(await teacherPhotos, name);
          }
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
  function filterBox(search) {
    const box = el("label", undefined, "chat-search");
    box.append(icon("search"), search);
    return box;
  }
  const switchView = (paint) => {
    paint();
    if (root.isConnected) motion(root, { direction: 1 });
  };
  root.localBack = () => {
    if (mode === "contacts") {
      switchView(paintList);
      return true;
    }
    (actions.backSection || actions.section)(
      mode === "thread" ? "messages" : "other",
    );
    return true;
  };
  const contacts = () => {
    mode = "contacts";
    root.classList.remove("chat-active");
    const bar = el("div", undefined, "chat-list-heading");
    bar.append(el("h2", "Нове повідомлення"));
    root.replaceChildren(bar);
    const search = el("input");
    search.type = "search";
    search.placeholder = "Ім’я одержувача";
    search.setAttribute("aria-label", "Пошук одержувача");
    const list = el("div", undefined, "other-conversations"),
      entries = [],
      seen = new Set();
    for (const doc of model.contactFilters || [])
      for (const form of formNodes(doc.tree)) {
        const field = form.fields.find((f) => /^recipientid$/i.test(f.name));
        for (const option of field?.options || []) {
          if (
            option.disabled ||
            !option.value ||
            option.value === "0" ||
            seen.has(option.value)
          )
            continue;
          seen.add(option.value);
          entries.push({ form, field, option });
        }
      }
    const draw = () => {
      list.replaceChildren();
      for (const { form, field, option } of entries) {
        if (
          !option.label
            .toLocaleLowerCase("uk-UA")
            .includes(search.value.trim().toLocaleLowerCase("uk-UA"))
        )
          continue;
        const b = button(
          "",
          () =>
            actions.filter(form.id, {
              ...defaultValues(form),
              [field.name]: option.value,
            }),
          "chat-person",
        );
        b.append(
          avatar(option.label),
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
    root.append(filterBox(search), list);
    draw();
    root.mount();
  };
  function paintList() {
    mode = "list";
    root.classList.remove("chat-active");
    const bar = el("div", undefined, "chat-list-heading");
    bar.append(
      el("h2", "Розмови"),
      chatIcon(
        "compose",
        "Нове повідомлення",
        () => switchView(contacts),
        "chat-new-message",
      ),
    );
    const search = el("input");
    search.type = "search";
    search.placeholder = "Пошук розмови";
    search.setAttribute("aria-label", "Пошук розмови");
    const list = el("div", undefined, "other-conversations");
    root.replaceChildren(bar, filterBox(search), list);
    const draw = () => {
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
              ? actions.conversation(item, model)
              : actions.resource(item.id),
          "other-conversation",
        );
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
    root.mount();
  }
  function paintThread() {
    mode = "thread";
    root.classList.add("chat-active");
    const history = el("div", undefined, "chat-history");
    history.setAttribute("role", "log");
    history.setAttribute("aria-label", "Історія повідомлень");
    const stream = el("div", undefined, "chat-stream"),
      older = button("Попередні повідомлення", loadOlder, "other-more");
    let all = [...(model.messages || [])],
      live = model,
      moreId = model.loadMoreId,
      reply = null,
      fileForm = null,
      fileFormTask,
      thumbnailQueue = Promise.resolve(),
      sending = false,
      files = [],
      temporary = null;
    const rendered = new Map(),
      days = new Map(),
      historyPages = new Map();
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
      send = button("", sendMessage, "chat-send"),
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
    line.append(attach, entry, send);
    const extra = el("div", undefined, "chat-extra"),
      fileList = el("div", undefined, "chat-files"),
      push = el("input");
    push.type = "checkbox";
    push.addEventListener("change", () => {
      toggleOptions.classList.toggle("chat-notify-enabled", push.checked);
      sendOptions.open = false;
    });
    push.name = "SendPush";
    const pushLabel = el("label");
    pushLabel.append(push, el("span", "Сповістити одержувача"));
    extra.append(pushLabel);
    const sendOptions = el("details", undefined, "chat-options");
    const toggleOptions = el("summary");
    toggleOptions.append(icon("bell"));
    toggleOptions.setAttribute("aria-label", "Параметри надсилання");
    sendOptions.append(toggleOptions, extra);
    if (model.ignoreActionId)
      extra.append(
        button(
          "Ігнорувати розмову",
          () => actions.preview(model.ignoreActionId, {}, [], {}),
          "other-link chat-ignore",
        ),
      );
    composer.dataset.operation = "write";
    composer.hasLocalDraft = () => files.length > 0;
    composer.addEventListener("submit", (event) => event.preventDefault());
    line.insertBefore(sendOptions, send);
    composer.append(replyBar, fileList, line, picker, note);
    root.replaceChildren(history, composer);
    history.append(older, stream);
    const blank = empty(
      "Повідомлень поки немає",
      "Напиши перше повідомлення внизу.",
    );
    function stopReply() {
      reply = null;
      replyBar.hidden = true;
    }
    function selectReply(message) {
      if (sending) return;
      if (files.length) {
        note.textContent = "Прибери вкладення, щоб вибрати відповідь.";
        return;
      }
      reply = message;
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
    function syncMessages(next) {
      if (next.threadId && model.threadId && next.threadId !== model.threadId)
        return false;
      const fresh = new Map(next.messages.map((m) => [m.key, m]));
      const latestPreviouslyLoaded = new Set(
        live.messages.map((item) => item.key),
      );
      all = all.filter(
        (item) => !latestPreviouslyLoaded.has(item.key) || fresh.has(item.key),
      );
      all = all.map((item) => {
        const nextItem = fresh.get(item.key);
        fresh.delete(item.key);
        return nextItem || item;
      });
      all.push(...fresh.values());
      if (moreId === live.loadMoreId) moreId = next.loadMoreId;
      live = next;
      return true;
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
        const fingerprint = JSON.stringify(message);
        let cached = rendered.get(message.key);
        if (cached?.fingerprint !== fingerprint) {
          const bubble = el(
            "article",
            undefined,
            "chat-bubble" + (message.sent === true ? " outgoing" : ""),
          );
          bubble.dataset.messageKey = message.key;
          if (message.author && message.sent !== true)
            bubble.append(el("strong", message.author, "chat-author"));
          bubble.append(preview(message.content, actions));
          const meta = el("footer", undefined, "chat-message-meta");
          const stamp = el("time", time);
          stamp.title = message.date;
          meta.append(stamp);
          if (message.reply)
            meta.append(
              chatIcon(
                "reply",
                "Відповісти",
                () => selectReply(message),
                "chat-reply",
              ),
            );
          bubble.append(meta);
          if (message.reactions?.length)
            bubble.append(reactionControls(message));
          if (cached)
            play(
              bubble.querySelector(".chat-reactions") || bubble,
              [{ opacity: 0.65 }, { opacity: 1 }],
              175,
            );
          cached = { bubble, fingerprint };
          rendered.set(message.key, cached);
        }
        cached.bubble.classList.toggle("chat-grouped", !!grouped);
        nodes.push(cached.bubble);
      }
      if (temporary) nodes.push(temporary);
      if (!nodes.length) nodes.push(blank);
      const wanted = new Set(nodes);
      for (const child of [...stream.children])
        if (!wanted.has(child)) child.remove();
      let cursor = stream.firstChild;
      for (const node of nodes) {
        if (node === cursor) cursor = cursor.nextSibling;
        else stream.insertBefore(node, cursor);
      }
      const liveKeys = new Set(all.map((item) => item.key));
      for (const key of rendered.keys())
        if (!liveKeys.has(key)) rendered.delete(key);
      history.classList.toggle(
        "chat-empty",
        !all.length && !moreId && !temporary,
      );
      older.hidden = !moreId;
    }
    async function loadOlder() {
      if (!moreId) return;
      older.disabled = true;
      const sourcePage = moreId;
      const height = history.scrollHeight,
        scroll = history.scrollTop;
      try {
        const next = await actions.readResource(moreId);
        if (model.threadId && next.threadId && next.threadId !== model.threadId)
          throw Error("Невідповідна розмова");
        const ids = new Set(all.map((m) => m.key));
        const previous = (next.messages || []).filter(
          (message) => !ids.has(message.key),
        );
        for (const message of previous)
          historyPages.set(message.key, sourcePage);
        all.push(...previous);
        moreId = next.loadMoreId;
        draw();
        history.scrollTop = scroll + history.scrollHeight - height;
      } catch {
        note.textContent =
          "Не вдалося завантажити попередні повідомлення. Спробуй ще раз.";
      } finally {
        older.disabled = false;
      }
    }
    function drawFiles() {
      fileList.replaceChildren();
      for (const [i, item] of files.entries()) {
        const b = button(
          "",
          () => {
            if (sending) return;
            files.splice(i, 1);
            drawFiles();
            updateSend();
          },
          "chat-file-chip",
        );
        b.setAttribute("aria-label", "Прибрати вкладення: " + item.file.name);
        if (item.thumbnail) {
          const image = el("img");
          image.src = item.thumbnail;
          image.alt = "";
          image.width = image.height = 36;
          b.append(image);
        } else b.append(icon("paperclip"));
        b.append(el("span", item.file.name), icon("close"));
        fileList.append(b);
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
        files.push(item);
        if (/^image\//i.test(file.type))
          thumbnailQueue = thumbnailQueue
            .then(async () => {
              if (!files.includes(item) || !attachmentMedia.makeThumbnail)
                return;
              const blob = await attachmentMedia.makeThumbnail(file, {
                nativeImages: true,
              });
              const data = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
              });
              if (files.includes(item)) {
                item.thumbnail = data;
                drawFiles();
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
      send.disabled =
        sending ||
        (!entry.value.trim() && !files.length) ||
        actions.canSend?.() === false;
      entry.style.height = "auto";
      entry.style.height =
        Math.min(112, Math.max(40, entry.scrollHeight)) + "px";
    }
    async function sendMessage() {
      if (sending) return;
      if (actions.canSend?.() === false) {
        note.textContent =
          "Офлайн або сеанс завершено. Надсилання зараз недоступне.";
        updateSend();
        return;
      }
      if (!files.length && !reply?.reply && !live.sendForm) {
        note.textContent = "School Today не дозволив надсилання у цій розмові.";
        return;
      }
      const text = entry.value;
      if (!text.trim() && !files.length) return;
      sending = true;
      note.textContent = "";
      attach.disabled = true;
      updateSend();
      try {
        const target = files.length
          ? await prepareFileForm()
          : reply?.reply || live.sendForm;
        if (!root.isConnected || actions.canSend?.() === false) return;
        const uploads = [];
        for (const item of files) {
          const field = messageUploadField(target.fields, item.file, uploads);
          if (!field) {
            note.textContent =
              "School Today не дозволив додати файл «" + item.file.name + "».";
            return;
          }
          uploads.push({ field: field.name, file: item.file });
        }
        const values = { Message: text };
        const known = new Set(all.map((message) => message.key));
        if (push.checked) values.SendPush = "true";
        let matched = false;
        const result = await actions.preview(
          target.id,
          values,
          uploads,
          target.buttons?.[0] || { name: "", value: "" },
          {
            inline: true,
            start: () => {
              temporary = el(
                "article",
                undefined,
                "chat-bubble outgoing chat-pending",
              );
              if (text.trim()) temporary.append(el("p", text));
              for (const { file } of files)
                temporary.append(el("small", file.name));
              const status = el("footer", "Надсилаємо…", "chat-message-meta");
              status.append(icon("clock"));
              temporary.append(status);
              draw();
              play(
                temporary,
                [
                  { opacity: 0.42, transform: "translateY(10px) scale(.97)" },
                  { opacity: 1, transform: "translateY(-1px) scale(1)" },
                  { opacity: 1, transform: "none" },
                ],
                300,
              );
              history.scrollTop = history.scrollHeight;
            },
            apply: () =>
              actions.refreshConversation(root, (next) => {
                if (!syncMessages(next)) return false;
                matched = next.messages.some(
                  (message) =>
                    message.sent === true &&
                    !known.has(message.key) &&
                    (!text.trim() ||
                      (message.replyText || messageText(message.content))
                        .replace(/\s+/g, " ")
                        .trim()
                        .includes(text.replace(/\s+/g, " ").trim())),
                );
                temporary = null;
                draw();
                history.scrollTop = history.scrollHeight;
                return true;
              }),
          },
        );
        if (!root.isConnected) return;
        if (matched || result?.completed) {
          if (entry.value === text) entry.value = "";
          files = [];
          drawFiles();
          stopReply();
          if (!matched)
            note.textContent =
              "Надсилання підтверджено. Онови розмову, щоб побачити повідомлення.";
        } else if (
          result?.outcome === "rejected" ||
          result?.outcome === "failed"
        ) {
          note.textContent = "Не вдалося надіслати. Чернетку збережено.";
        } else if (result?.outcome === "unavailable") {
          note.textContent = "Інша дія ще виконується або мережа недоступна.";
        } else if (result?.outcome !== "cancelled") {
          note.textContent =
            "Результат невідомий. Онови розмову перед повторним надсиланням.";
        }
      } catch {
        note.textContent =
          "Не вдалося підготувати повідомлення. Чернетку збережено.";
      } finally {
        temporary = null;
        sending = false;
        attach.disabled = !live.composeResourceId;
        draw();
        updateSend();
      }
    }
    entry.addEventListener("input", updateSend);
    entry.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        sendMessage();
      }
    });
    root.updateComposer = updateSend;
    draw();
    updateSend();
    attach.disabled = !live.composeResourceId;
    if (!live.sendForm) {
      line.hidden = true;
      extra.hidden = true;
      note.textContent = "Надсилання в цій розмові недоступне.";
    }
    requestAnimationFrame(() => {
      root.mount();
      history.scrollTop = history.scrollHeight;
    });
    let lastHeight = 0,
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
        if (lastHeight && height !== lastHeight && stickBottom)
          history.scrollTop = history.scrollHeight;
        lastHeight = height;
      });
      observer.observe(history);
      root.mountThread = () => observer.observe(history);
    }
  }
  root.mount = () => {
    if (!root.isConnected) return;
    root.viewMode = mode;
    root.pageTitle = mode === "thread" ? title : "Повідомлення";
    if (mode === "thread" && !root.titleAvatar)
      root.titleAvatar = avatar(title, activeConversation?.avatar);
    mountAvatars();
    root.updateComposer?.();
    root.mountThread?.();
    actions.messengerView?.(root);
  };
  root.toConversationList = () => switchView(paintList);
  if (options.type === "resource") paintThread();
  else paintList();
  requestAnimationFrame(() => root.mount());
  return root;
}
