import * as cheerio from "cheerio";
import { parseDocument } from "./document.mjs";
import { SCHOOL_ORIGIN } from "./policy.mjs";
import { AppError } from "./errors.mjs";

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
  const partial = !!context && !html.includes('id="MessageTable"');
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
  const title =
    context?.title ||
    $(".divRecipient")
      .filter((i, e) => $(e).parent().hasClass("active"))
      .first()
      .text()
      .trim() ||
    "Поточна розмова";
  const thread = { sender, recipient, title };
  const conversations = [];
  for (const e of $(".divRecipient[data-url]").toArray()) {
    try {
      conversations.push({
        title: $(e).text().trim(),
        id: resources.add(new URL($(e).attr("data-url"), url), {
          title: $(e).text().trim(),
        }),
        active: $(e).parent().hasClass("active"),
        name:
          $(e).find(".media-body p,.media-body strong").first().text().trim() ||
          $(e).text().trim(),
      });
    } catch {}
  }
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
    const dateText = q
      .find(".text-muted,time")
      .filter((_, e) => !$(e).closest(".message-content").length)
      .last()
      .text()
      .trim();
    const id = q.attr("data-message-id");
    const content = q.find(".message-content").first().clone();
    content.find(".reaction-popup,.divbutton,.reply-btn").remove();
    const doc = parseDocument(
      "<main>" +
        (content.length ? content.html() : q.find("td").last().html() || "") +
        "</main>",
      { url, resources, ownPupil, interactive: false },
    );
    const reactions = [];
    for (const e of q.find("[data-reaction][data-message-id]").toArray()) {
      const x = $(e);
      const value = x.attr("data-reaction");
      const target = x.closest(".reaction-popup").length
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
        label: x.text().trim() || value,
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
      sent: container.hasClass("outgoing")
        ? true
        : container.hasClass("incoming")
          ? false
          : null,
      order: /^\d{1,24}$/.test(id) ? id : null,
      content: doc,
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
    .map((q) =>
      parseDocument("<main>" + $.html(q) + "</main>", {
        url,
        resources,
        ownPupil,
      }),
    );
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
    messengerVersion: 1,
    title: "Повідомлення",
    threadTitle: title,
    threadId:
      numeric(sender) && numeric(recipient)
        ? resources.add(
            `/Messages?senderID=${sender}&recipientID=${recipient}`,
            { title },
          )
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
