import * as cheerio from "cheerio";
import { parseDocument } from "./document.mjs";
import { messageModalPath, SCHOOL_ORIGIN } from "./policy.mjs";
import { AppError } from "./errors.mjs";

export const MESSENGER_VERSION = 4;

const numeric = (v) => /^-?\d+$/.test(String(v ?? ""));
export function ownMessageSender(html) {
  const $ = cheerio.load(html);
  const options = $("form#sender select#SenderID option").toArray();
  const selected = options.filter((e) => $(e).is("[selected]"));
  const option =
    selected.length === 1
      ? selected[0]
      : options.length === 1
        ? options[0]
        : null;
  const value = option ? $(option).attr("value") : null;
  return numeric(value) && Number(value) > 0 ? String(value) : null;
}
function action(resources, url, title, fields, buttons = []) {
  return resources.add(url, {
    kind: "form",
    method: "POST",
    title,
    definition: {
      fields,
      buttons,
      enctype: "application/x-www-form-urlencoded",
    },
  });
}
const hidden = (name, value) => ({
  name,
  value: String(value ?? ""),
  type: "hidden",
  hidden: true,
});
export const messageThreadUrl = (sender, recipient) =>
  "/Messages?senderID=" + sender + "&recipientID=" + recipient;

export function parseMessageOperation(html, options) {
  const url = new URL(options.url);
  const [, operation, id] = messageModalPath.exec(url.pathname) || [];
  const $ = cheerio.load(html);
  const form = $("form").filter((_, node) => {
    const candidate = $(node);
    return (
      candidate.attr("method")?.toLowerCase() === "post" &&
      candidate.attr("action") === url.pathname &&
      candidate.find("input[type=hidden][name=ID]").val() === id &&
      !!candidate
        .find("input[type=hidden][name=__RequestVerificationToken]")
        .val()
    );
  });
  const edit = operation === "EditMessage";
  if (
    !id ||
    form.length !== 1 ||
    (edit && form.find("textarea[name=Text]").length !== 1)
  )
    throw new AppError("source-document-format-unexpected", 502);
  const fields = [
    hidden("ID", id),
    hidden(
      "__RequestVerificationToken",
      form.find("input[name=__RequestVerificationToken]").val(),
    ),
  ];
  const validity = form.find("input[type=hidden][name=IsValid]").val();
  if (validity != null) fields.push(hidden("IsValid", validity));
  const visible = edit
    ? [
        {
          name: "Text",
          type: "textarea",
          value: form.find("textarea[name=Text]").val(),
          label: "Текст повідомлення",
          required: true,
        },
      ]
    : [];
  const title = edit ? "Редагувати повідомлення" : "Видалити повідомлення";
  const buttons = [
    { name: "", value: "", label: edit ? "Зберегти" : "Видалити" },
  ];
  return {
    kind: "message-operation",
    tree: [
      {
        type: "form",
        method: "POST",
        id: action(
          options.resources,
          url.pathname,
          title,
          [...fields, ...visible],
          buttons,
        ),
        fields: visible,
        buttons,
      },
    ],
  };
}

export function parseMessages(
  html,
  { url, resources, ownPupil, context } = {},
) {
  const check = cheerio.load(html);
  if (
    check("input[type=password]").length &&
    check('form[action*="Account/Login"]').length
  )
    throw new AppError("session-expired", 401);
  if (
    !context &&
    !check("form#sender,#MessageTable,.divRecipient[data-url]").length
  )
    throw new AppError("messages-schema-unexpected", 502);
  const partial = !!context && !check("#MessageTable").length;
  const $ = cheerio.load(
    partial
      ? '<main><table id="MessageTable"><tbody>' +
          html +
          "</tbody></table></main>"
      : html,
  );
  const sender = $("#sendMessageModal #senderID").val() ?? context?.sender;
  const recipient =
    $("#sendMessageModal #recipientID").val() ?? context?.recipient;
  const clean = (text) => text.replace(/\s+/g, " ").trim();
  const conversations = [];
  const seen = new Set();
  for (const e of $(
    ".list-group-item a.stretched-link[href], .divRecipient[data-url]",
  ).toArray()) {
    const link = $(e);
    const modern = link.is("a");
    const row = modern ? link.closest(".list-group-item") : link.parent();
    let target;
    try {
      target = new URL(link.attr(modern ? "href" : "data-url"), url);
    } catch {
      continue;
    }
    const selectedSender = target.searchParams.get("senderID");
    const selectedRecipient = target.searchParams.get("recipientID");
    if (
      target.origin !== SCHOOL_ORIGIN ||
      target.pathname !== "/Messages" ||
      target.searchParams.size !== 2 ||
      target.username ||
      target.password ||
      !numeric(selectedSender) ||
      !numeric(selectedRecipient) ||
      Number(selectedRecipient) === 0 ||
      (numeric(sender) && String(sender) !== selectedSender) ||
      seen.has(selectedRecipient)
    )
      continue;
    const name =
      clean(
        modern
          ? link.text()
          : link.find(".media-body p,.media-body strong").first().text(),
      ) || clean(link.text());
    if (!name) continue;
    const snippet = modern
      ? clean(row.find("p.text-sm").first().text())
      : clean(link.text())
          .replace(name, "")
          .replace(/^\s*·\s*/, "")
          .trim();
    const photo = row.find("img[src]").first();
    const avatar = photo.length
      ? parseDocument("<main>" + $.html(photo) + "</main>", {
          url,
          resources,
          ownPupil,
          interactive: false,
        }).tree.find((node) => node.type === "image")
      : undefined;
    try {
      const id = resources.add(
        messageThreadUrl(selectedSender, selectedRecipient),
        { title: name },
      );
      seen.add(selectedRecipient);
      conversations.push({
        id,
        name,
        title: name,
        snippet,
        avatar,
        date: modern ? clean(row.find("small").first().text()) : "",
        active: row.hasClass("active"),
        important:
          row.find('.st-important-toggle[aria-pressed="true"]').length > 0,
      });
    } catch {}
  }
  const title =
    context?.title ||
    conversations.find((conversation) => conversation.active)?.name ||
    clean(
      $("select#recipientID[name=recipientID] option")
        .filter(
          (_, option) =>
            $(option).attr("value") === String(recipient) &&
            Number(recipient) !== 0,
        )
        .first()
        .text(),
    ) ||
    "Поточна розмова";
  const thread = { sender, recipient, title };
  const canSend =
    numeric(sender) &&
    numeric(recipient) &&
    String(recipient) !== "0" &&
    ($("#btnSend").length || context?.canSend);
  const makeSend = (replyId) => {
    const fields = [
      hidden("SenderID", sender),
      hidden("RecipientID", recipient),
      hidden("ReplyMessageID", replyId || ""),
      {
        name: "Message",
        type: "textarea",
        label: "Текст повідомлення",
        required: true,
        value: "",
      },
      {
        name: "SendPush",
        type: "checkbox",
        label: "Надіслати push-сповіщення",
        value: "true",
        checked: false,
      },
    ];
    const id = action(
      resources,
      "/api/MessageApi/SendMessage",
      "Надіслати повідомлення: " + title + (replyId ? " (відповідь)" : ""),
      fields,
    );
    return {
      type: "form",
      id,
      method: "POST",
      fields: fields.filter((f) => !f.hidden),
      buttons: [{ name: "", value: "", label: "Надіслати повідомлення" }],
    };
  };
  const messages = [];
  for (const row of $("#MessageTable tr[data-message-id]").toArray()) {
    const q = $(row);
    const container = q
      .find(".message-container")
      .filter((_, e) => !$(e).closest(".message-content").length)
      .first();
    const stamp = q
      .find(".text-muted,time")
      .filter((_, e) => !$(e).closest(".message-content").length)
      .last();
    const dateText = stamp.text().trim();
    const sent = container.hasClass("outgoing")
      ? true
      : container.hasClass("incoming")
        ? false
        : null;
    const id = q.attr("data-message-id");
    const content = q.find(".message-content").first().clone();
    content
      .find(".reaction-popup,.reaction-summary,.divbutton,.reply-btn")
      .remove();
    const original = q.find(".reply-block[data-scroll-id]").first();
    const originalKey = original.attr("data-scroll-id");
    const quote = /^\d{1,24}$/.test(originalKey || "")
      ? { key: originalKey, text: clean(original.text()) }
      : undefined;
    if (quote) content.find(".reply-block[data-scroll-id]").remove();
    function operation(name, label) {
      const path = "/Messages/" + name + "/" + id;
      if (
        container.hasClass("outgoing") &&
        messageModalPath.test(path) &&
        q.find(
          'button[data-url="' +
            path +
            '"]:not([disabled],[aria-disabled=true])',
        ).length
      )
        return resources.add(path, { title: label, kind: "message-operation" });
    }
    const doc = parseDocument(
      "<main>" +
        (content.length ? content.html() : q.find("td").last().html() || "") +
        "</main>",
      { url, resources, ownPupil, interactive: false },
    );
    const reactions = [];
    for (const e of q
      .find(
        ".reaction-option[data-reaction][data-message-id], .reaction-remove[data-reaction][data-message-id], .reaction-popup [data-reaction][data-message-id]",
      )
      .toArray()) {
      const x = $(e);
      const value = x.attr("data-reaction");
      if (!numeric(id) || x.attr("data-message-id") !== id || !value) continue;
      const target =
        x.is(".reaction-option") || x.closest(".reaction-popup").length
          ? "/Messages/AddReaction"
          : "/Messages/RemoveReaction";
      const resourceId = action(
        resources,
        target,
        (target.includes("Add") ? "Додати" : "Прибрати") +
          " реакцію " +
          value +
          " · " +
          title,
        [hidden("messageID", id), hidden("reaction", value)],
      );
      let details = [];
      try {
        details = JSON.parse(x.attr("data-reaction-details") || "[]");
      } catch {}
      reactions.push({
        label: clean(x.text()) || value,
        emoji: value,
        pressed: target === "/Messages/RemoveReaction",
        id: resourceId,
        details,
      });
    }
    messages.push({
      key: id,
      author: q.attr("data-user") || "",
      date:
        dateText ||
        (!q.find("td").first().find(".message-content").length
          ? q.find("td").first().text().trim()
          : ""),
      replyText: q.find(".reply-btn").first().attr("data-reply-text") || "",
      sent,
      read: sent === true && stamp.find(".fa-check-double").length > 0,
      order: /^\d{1,24}$/.test(id) ? id : null,
      content: doc,
      quote,
      editId: operation("EditMessage", "Редагувати повідомлення"),
      deleteId: operation("DeleteMessage", "Видалити повідомлення"),
      reply: canSend && q.find(".reply-btn").length ? makeSend(id) : null,
      reactions,
    });
  }
  const compose = $("[data-url]")
    .toArray()
    .map((e) => $(e).attr("data-url"))
    .find((u) => u.startsWith("/Messages/SendMessage"));
  const composeResourceId = compose
    ? resources.add(compose, { title: "Нове повідомлення" })
    : context?.composeResourceId;
  let loadMoreId;
  const cursor = $("#btnLoadMore").attr("data-id");
  if (cursor && numeric(cursor) && numeric(sender) && numeric(recipient)) {
    const next = new URL("/Messages/LoadMore", SCHOOL_ORIGIN);
    next.searchParams.set("senderID", sender);
    next.searchParams.set("recipientID", recipient);
    next.searchParams.set("lastID", cursor);
    loadMoreId = resources.add(next, {
      kind: "read-page",
      method: "POST",
      title: "Попередні повідомлення",
      definition: {
        messageContext: { ...thread, canSend: !!canSend, composeResourceId },
      },
    });
  }
  const filters = $("form#sender").length
    ? parseDocument("<main>" + $.html($("form#sender")) + "</main>", {
        url,
        resources,
        ownPupil,
      })
    : null;
  const contactFilters = $("select#recipientID[name=recipientID]")
    .toArray()
    .map((e) => $(e).closest("form"))
    .filter(
      (q) => q.length && (q.attr("method") || "GET").toUpperCase() === "GET",
    )
    .map((q) => {
      const label = clean(q.find("label").first().text());
      const action = q.attr("action") || url;
      const actionURL = URL.canParse(action, url) ? new URL(action, url) : null;
      const senders = new Set([
        ...q
          .find("input[type=hidden][name=senderID]:not([disabled])")
          .toArray()
          .map((n) => $(n).val()),
        ...(actionURL?.searchParams.getAll("senderID") || []),
      ]);
      const offeredSender =
        actionURL?.origin === SCHOOL_ORIGIN &&
        actionURL.pathname === "/Messages" &&
        senders.size === 1
          ? [...senders][0]
          : null;
      const category = {
        Персонал: "general",
        Вчителі: "teachers",
        Учні: "classmates",
      }[label];
      return {
        ...parseDocument("<main>" + $.html(q) + "</main>", {
          url,
          resources,
          ownPupil,
        }),
        category,
        sender:
          /^[1-9]\d*$/.test(offeredSender) &&
          (!sender || String(sender) === offeredSender)
            ? String(offeredSender)
            : undefined,
      };
    });
  let ignoreActionId;
  if (numeric(sender) && numeric(recipient) && $("#IgnoreMessage").length)
    ignoreActionId = action(
      resources,
      "/api/MessageApi/IgnoreMessage",
      "Ігнорувати розмову: " + title,
      [hidden("SenderID", sender), hidden("RecipientID", recipient)],
    );
  return {
    kind: "messages",
    messengerVersion: MESSENGER_VERSION,
    title: "Повідомлення",
    threadTitle: title,
    threadId:
      numeric(sender) && numeric(recipient)
        ? resources.add(messageThreadUrl(sender, recipient), { title })
        : undefined,
    conversations,
    messages,
    loadMoreId,
    composeResourceId,
    sendForm: canSend ? makeSend() : null,
    ignoreActionId,
    filters,
    contactFilters,
    metadata: {
      conversationCount: conversations.length,
      messageCount: messages.length,
      historyAvailable: !!loadMoreId,
      composeAvailable: !!composeResourceId,
      sendAvailable: !!canSend,
      replyAvailable: messages.some((m) => m.reply),
      reactionControls: messages.reduce((n, m) => n + m.reactions.length, 0),
      fileCount: messages.reduce((n, m) => n + m.content.metadata.files, 0),
    },
  };
}
