import { el, button, icon, defaultValues } from "./ui.js";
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

export function renderMessenger(
  model,
  actions,
  options,
  { preview, empty, formNodes },
) {
  const root = el("div", undefined, "other-ui other-messages messenger");
  let mode = "list";
  const title =
    model.conversations?.find((c) => c.active)?.name ||
    model.threadTitle ||
    "Розмова";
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
    root.replaceChildren(el("h2", "Нове повідомлення", "other-thread-title"));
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
        b.append(icon("profile"), el("span", option.label), icon("next"));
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
    search.addEventListener("input", draw);
    root.append(search, list);
    draw();
    root.mount();
  };
  function paintList() {
    mode = "list";
    root.classList.remove("chat-active");
    const bar = el("div", undefined, "other-toolbar");
    bar.append(
      el("span", "Розмови", "muted"),
      button("Нове повідомлення", () => switchView(contacts), "other-link"),
    );
    const search = el("input");
    search.type = "search";
    search.placeholder = "Пошук розмови";
    search.setAttribute("aria-label", "Пошук розмови");
    const list = el("div", undefined, "other-conversations");
    root.replaceChildren(bar, search, list);
    const draw = () => {
      list.replaceChildren();
      for (const item of model.conversations || []) {
        if (
          !item.title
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
        if (item.name && item.title !== item.name)
          copy.append(
            el("small", item.title.replace(item.name, "").trim(), "muted"),
          );
        b.append(icon("message"), copy, icon("next"));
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
    search.addEventListener("input", draw);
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
      moreId = model.loadMoreId,
      reply = null,
      fileForm = null,
      fileFormTask,
      thumbnailQueue = Promise.resolve(),
      sending = false,
      files = [];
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
    push.name = "SendPush";
    const pushLabel = el("label");
    pushLabel.append(push, el("span", "Сповістити одержувача"));
    extra.append(pushLabel);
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
    composer.append(replyBar, fileList, line, picker, extra, note);
    root.replaceChildren(history, composer);
    history.append(older, stream);
    function draw() {
      stream.replaceChildren();
      for (const message of ordered()) {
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
        meta.append(el("small", message.date));
        if (message.reply) {
          const b = button(
            "Відповісти",
            () => {
              if (files.length) {
                note.textContent =
                  "Прибери вкладення, щоб вибрати відповідь на повідомлення.";
                return;
              }
              reply = message;
              replyBar.replaceChildren(
                el("span", message.author || "Відповідь на повідомлення"),
                button(
                  "Скасувати",
                  () => {
                    reply = null;
                    replyBar.hidden = true;
                  },
                  "other-link",
                ),
              );
              replyBar.hidden = false;
              entry.focus({ preventScroll: true });
            },
            "chat-reply",
          );
          meta.append(b);
        }
        bubble.append(meta);
        if (message.reactions?.length) {
          const reactions = el("div", undefined, "other-reactions");
          for (const r of message.reactions)
            reactions.append(
              button(
                r.label,
                () => actions.preview(r.id, {}, [], {}),
                "other-reaction",
              ),
            );
          bubble.append(reactions);
        }
        stream.append(bubble);
      }
      if (!all.length)
        stream.append(
          empty("Повідомлень поки немає", "Напиши перше повідомлення внизу."),
        );
      history.classList.toggle("chat-empty", !all.length && !moreId);
      older.hidden = !moreId;
    }
    async function loadOlder() {
      if (!moreId) return;
      older.disabled = true;
      const height = history.scrollHeight,
        scroll = history.scrollTop;
      try {
        const next = await actions.readResource(moreId);
        if (model.threadId && next.threadId && next.threadId !== model.threadId)
          throw Error("Невідповідна розмова");
        const ids = new Set(all.map((m) => m.key));
        all.push(...(next.messages || []).filter((m) => !ids.has(m.key)));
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
          .readResource(model.composeResourceId)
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
      if (reply) {
        note.textContent = "Скасуй вибрану відповідь, щоб додати вкладення.";
        return;
      }
      if (!model.composeResourceId) {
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
      if (!files.length && !reply?.reply && !model.sendForm) {
        note.textContent = "School Today не дозволив надсилання у цій розмові.";
        return;
      }
      if (!entry.value.trim() && !files.length) return;
      sending = true;
      send.disabled = true;
      try {
        const target = files.length
          ? await prepareFileForm()
          : reply?.reply || model.sendForm;
        if (
          !root.isConnected ||
          actions.canSend?.() === false ||
          (!entry.value.trim() && !files.length)
        )
          return;
        const uploads = [];
        for (const item of files) {
          const field = messageUploadField(target.fields, item.file, uploads);
          if (!field) {
            note.textContent =
              "School Today не надав відповідного поля для файлу: " +
              item.file.name;
            return;
          }
          uploads.push({ field: field.name, file: item.file });
        }
        const values = { Message: entry.value };
        if (push.checked) values.SendPush = "true";
        await actions.preview(
          target.id,
          values,
          uploads,
          target.buttons?.[0] || { name: "", value: "" },
        );
      } catch {
        note.textContent =
          "Не вдалося отримати форму вкладень. Спробуй надіслати ще раз.";
      } finally {
        sending = false;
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
    if (!model.sendForm) {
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
