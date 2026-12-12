import * as cheerio from "cheerio";
import { randomUUID, createHash } from "node:crypto";
import {
  readUrl,
  externalUrl,
  mutationAllowed,
  SCHOOL_ORIGIN,
  safeRoute,
  readPostAllowed,
  messageModalPath,
} from "./policy.mjs";
import { AppError } from "./errors.mjs";
import { externalFileUrl } from "./files.mjs";
import { adaptSourceForms } from "./source-forms.mjs";
import { ADAPTER_VERSION } from "./version.mjs";
import { attachmentInfo } from "./homework-attachments.mjs";

export class Resources {
  constructor(client, records = []) {
    this.client = client;
    this.records = new Map(records);
    this.byUrl = new Map(records.map(([id, r]) => [this.key(r), id]));
  }
  key(r) {
    return (
      r.kind +
      "|" +
      r.method +
      "|" +
      r.url +
      "|" +
      (r.definition
        ? createHash("sha256")
            .update(JSON.stringify(r.definition))
            .digest("hex")
        : "")
    );
  }
  add(url, { kind = "page", title = "", method = "GET", ...extra } = {}) {
    const u = new URL(url, SCHOOL_ORIGIN);
    const external =
      kind === "file" && method === "GET" && !!externalFileUrl(u);
    if ((!external && u.origin !== SCHOOL_ORIGIN) || u.protocol !== "https:")
      throw new AppError("external-source-not-proxied");
    if (
      method === "GET" &&
      messageModalPath.test(u.pathname) &&
      kind !== "message-operation"
    )
      throw new AppError("unclassified-source-route", 409);
    if (method === "GET") {
      if (!external) this.client.registerRead(u);
    } else if (
      !(kind === "read-page" && readPostAllowed(u)) &&
      !mutationAllowed(u.pathname)
    )
      throw new AppError("unsupported-write-operation", 409);
    const key = this.key({ kind, method, url: u.href, ...extra });
    let id = this.byUrl.get(key);
    if (!id) {
      id = randomUUID();
      this.byUrl.set(key, id);
    }
    this.records.set(id, {
      url: u.href,
      kind,
      title,
      method,
      external,
      adapterVersion: ADAPTER_VERSION,
      ...extra,
    });
    return id;
  }
  get(id) {
    const r = this.records.get(id);
    if (!r) throw new AppError("source-handle-not-found", 404);
    return r;
  }
  serialize() {
    return [...this.records];
  }
}
const skipTags = new Set([
  "script",
  "style",
  "meta",
  "link",
  "svg",
  "iframe",
  "object",
  "embed",
  "noscript",
  "header",
  "aside",
  "nav",
  "footer",
]);
const validTags = new Set([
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
function fieldModel($, e) {
  const q = $(e),
    name = q.attr("name");
  if (!name || q.is("[disabled]")) return null;
  const tag = e.name;
  const type =
    tag === "select"
      ? "select"
      : tag === "textarea"
        ? "textarea"
        : q.attr("type") || "text";
  const hidden = type === "hidden" || /token|password|secret/i.test(name);
  const label =
    q.attr("aria-label") ||
    q.attr("placeholder") ||
    q.closest(".form-group").find("label").first().text().trim() ||
    q.closest("label").text().trim() ||
    name;
  if (tag === "select")
    return {
      name,
      type,
      label,
      multiple: q.is("[multiple]"),
      joinValues: q.attr("data-join-values"),
      options: q
        .find("option")
        .toArray()
        .map((o) => ({
          value: $(o).attr("value") || "",
          label: $(o).text().trim(),
          selected: $(o).is("[selected]"),
          disabled: $(o).is("[disabled]"),
        })),
      hidden,
      disabled: q.is("[disabled]"),
    };
  return {
    name,
    type,
    label,
    value: tag === "textarea" ? q.text() : q.attr("value") || "",
    checked: q.is("[checked]"),
    hidden,
    required: q.is("[required]"),
    accept: q.attr("accept") || "",
    multiple: q.is("[multiple]"),
    indexedUpload: q.attr("data-indexed-upload") === "true",
  };
}
export function parseDocument(
  html,
  {
    url,
    resources,
    ownPupil,
    interactive = true,
    preserveTextLines = false,
    preserveTableCells = false,
  } = {},
) {
  const $ = cheerio.load(html);
  if (interactive) adaptSourceForms($, url);
  const homeworkAnswer =
    interactive && new URL(url).pathname === "/PupilLesson/HomeworkAnswer";
  let closedAnswer = false;
  if (homeworkAnswer) {
    // A closed submission can have a disabled editor but no writable form.
    // Keep its text inert, without making a second editable field.
    const editor = $("textarea[name=HomeworkAnswer]").first();
    if (
      editor.length &&
      !$(
        "form[method=post i] textarea[name=HomeworkAnswer]:enabled:not([readonly])",
      ).length
    ) {
      closedAnswer = true;
      const reply = $("<section>");
      if (editor.val()?.trim())
        reply.append(
          $("<strong>").text("Моя відповідь"),
          $("<p>").text(editor.val()),
        );
      editor.replaceWith(reply);
    }
  }
  if (
    $("input[type=password]").length &&
    $('form[action*="Account/Login"]').length
  )
    throw new AppError("session-expired", 401);
  const metadata = {
    tables: 0,
    forms: 0,
    links: 0,
    files: 0,
    unsupportedControls: 0,
    unclassifiedRoutes: [],
    declaredPaths: [],
    formDefinitions: [],
  };
  const title =
    $(".content-heading")
      .first()
      .clone()
      .children()
      .remove()
      .end()
      .text()
      .trim() ||
    $("title").text().trim() ||
    "School Today";
  let root = $(".content-wrapper").first();
  if (!root.length) root = $("main").first();
  if (!root.length) root = $(".modal-content").first();
  if (!root.length) root = $("body");
  const lessonView =
    interactive && new URL(url).pathname === "/PupilLesson/LessonView";
  const modal =
    !homeworkAnswer && !lessonView
      ? $()
      : root.is(".modal-content")
        ? root
        : root.find(".modal-content").first();
  const body = modal.children(".modal-body").first();
  if (homeworkAnswer && body.length) {
    root = body;
    // The source keeps its editor outside the upload form. adaptSourceForms
    // already bound it to that form. Preserve deadlines and validation alerts.
    root
      .find(
        ".form-group > label.control-label, .outside-form > label.control-label",
      )
      .each((_, label) => {
        if (/^(Завдання|Відповідь|Файли)\s*:?$/i.test($(label).text().trim()))
          $(label).remove();
      });
    root
      .find(".outside-form input.form-control:disabled:not([type=hidden])")
      .each((_, input) => {
        $(input).replaceWith($("<span>").text($(input).val()));
      });
  }
  let lessonMaterial;
  const viewer = lessonView
    ? body.find("#TabEditor,[data-lesson-pages-viewer]")
    : $();
  if (viewer.length) {
    root = body;
    root.children("hr").remove();
    lessonMaterial = {
      title: modal.find(".modal-header .modal-title").first().text().trim(),
      fullscreen: !!modal.find(".modal-header .btn-lesson-fullscreen[href]")
        .length,
    };
    // Keep video playback external. Never execute embedded material.
    viewer.find("iframe.note-video-clip[src]").each((i, frame) => {
      const href = externalUrl($(frame).attr("src"), url);
      if (!href) return;
      const link = new URL(href);
      if (link.protocol !== "https:" || link.origin === SCHOOL_ORIGIN) return;
      const youtube =
        ["youtube.com", "www.youtube.com", "www.youtube-nocookie.com"].includes(
          link.hostname,
        ) && link.pathname.match(/^\/embed\/([\w-]+)$/);
      $(frame).replaceWith(
        $("<a>")
          .attr(
            "href",
            youtube ? "https://www.youtube.com/watch?v=" + youtube[1] : href,
          )
          .text(
            "Переглянути відео " + (i + 1) + (youtube ? " на YouTube" : ""),
          ),
      );
    });
  }
  const handle = (value, kind, label) => {
    try {
      const absolute = new URL(value, url);
      if (
        absolute.origin === SCHOOL_ORIGIN ||
        (kind === "file" && externalFileUrl(absolute))
      )
        return {
          kind,
          id: resources.add(absolute, { kind, title: label }),
          label,
        };
      const external = externalUrl(value, url);
      return external ? { kind: "external", url: external, label } : null;
    } catch {
      try {
        metadata.unclassifiedRoutes.push(
          safeRoute(new URL(value, url).pathname),
        );
      } catch {}
      return null;
    }
  };
  const forms = new Map();
  function formNode(e) {
    const q = $(e);
    if (
      !interactive ||
      lessonMaterial ||
      q.closest(
        ".message-content,.badge-message,.st-editor-content,.summernote-content,[data-user-content]",
      ).length
    )
      return {
        type: "unavailable",
        label: "Форма у тексті матеріалу не виконується.",
      };
    const method = (q.attr("method") || "GET").toUpperCase();
    if (
      method !== "GET" &&
      !/^\/Persons\/EditPhoto\/\d+$/.test(new URL(url).pathname) &&
      ![
        "/PupilLesson/HomeworkAnswer",
        "/Messages/SendMessage",
        "/ClassWall/Comments",
      ].includes(new URL(url).pathname)
    )
      return {
        type: "unavailable",
        label: "Надсилання цієї форми ще не перевірено.",
      };
    if (closedAnswer && method === "POST") return null;
    const action = new URL(q.attr("action") || url, url);
    const fields = q
      .find("input[name],select[name],textarea[name]")
      .toArray()
      .map((el) => fieldModel($, el))
      .filter(Boolean);
    const buttons = q
      .find("button[type=submit],input[type=submit]")
      .toArray()
      .map((b) => ({
        name: $(b).attr("name") || "",
        value: $(b).attr("value") || "",
        label: $(b).text().trim() || $(b).attr("value") || "Виконати",
      }));
    if (!fields.length && !buttons.length) return null;
    if (ownPupil)
      for (const f of fields)
        if (/^pupilid$/i.test(f.name)) {
          f.hidden = true;
          f.type = "hidden";
          f.value = ownPupil;
        }
    const editable = fields.filter(
      (f) => !f.hidden && !["submit", "button", "reset"].includes(f.type),
    );
    const definition = {
      method,
      fields,
      buttons,
      enctype: q.attr("enctype") || "application/x-www-form-urlencoded",
      points:
        q.attr("data-points-initial-type") !== undefined
          ? {
              initialType: q.attr("data-points-initial-type"),
              customType: q.attr("data-points-custom-type"),
            }
          : undefined,
    };
    let id;
    try {
      id = resources.add(action, {
        kind: method === "GET" ? "filter" : "form",
        method,
        title:
          method === "GET"
            ? "Фільтри"
            : q.attr("data-action-title") ||
              (new URL(url).pathname === "/PupilLesson/HomeworkAnswer"
                ? "Зберегти відповідь на завдання"
                : new URL(url).pathname === "/Messages/SendMessage"
                  ? "Надіслати повідомлення із вкладеннями"
                  : "Надсилання форми"),
        definition,
      });
    } catch {
      metadata.unsupportedControls++;
      return {
        type: "unavailable",
        label: "Операція цієї форми поки недоступна у SchoolToday+.",
      };
    }
    metadata.forms++;
    metadata.formDefinitions.push({
      method,
      path: safeRoute(action.pathname),
      fields: fields.map((f) => ({
        name: /^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name) ? f.name : "<dynamic>",
        type: f.type,
        hidden: f.hidden,
      })),
    });
    forms.set(e, id);
    return {
      type: "form",
      id,
      method,
      fields: editable,
      ...(homeworkAnswer && e.answerRules
        ? { answerRules: e.answerRules }
        : {}),
      buttons: buttons.length
        ? buttons
        : [
            {
              name: "",
              value: "",
              label:
                method === "GET" ? "Застосувати" : "Підготувати надсилання",
            },
          ],
      confirmationRequired: method !== "GET",
    };
  }
  function walk(e, depth = 0) {
    if (depth > 40) return null;
    if (e.type === "text") {
      let value = preserveTextLines
        ? (e.data || "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ")
        : (e.data || "").replace(/\s+/g, " ");
      if (
        preserveTextLines &&
        e.parent?.children?.every((n) => n.type === "text")
      )
        value = value.trim();
      return value.trim() ? { type: "text", value } : null;
    }
    if (e.type !== "tag") return null;
    const q = $(e);
    const tag = e.name?.toLowerCase();
    if (q.is('[data-bs-dismiss="modal"],[data-dismiss="modal"]')) return null;
    if (
      interactive &&
      ["/ClassWall", "/ClassWall/LoadMore"].includes(new URL(url).pathname) &&
      q.is(".btn-message-reaction[data-id]") &&
      !q.closest("[hidden],.d-none,[disabled],[aria-disabled=true]").length &&
      !q.closest(
        ".message-content,.wall-message-text,.comment-text,[data-user-content]",
      ).length
    ) {
      const id = q.attr("data-id");
      if (/^[-A-Za-z0-9_]{1,160}$/.test(id)) {
        const resourceId = resources.add(
          "/api/MessageApi/ChangeWallMessageReaction",
          {
            kind: "form",
            method: "POST",
            title: "Змінити власну реакцію на допис стіни класу",
            definition: {
              fields: [{ name: "ID", type: "hidden", hidden: true, value: id }],
              buttons: [],
              enctype: "application/x-www-form-urlencoded",
            },
          },
        );
        return {
          type: "action",
          id: resourceId,
          label: q.text().trim() || "Змінити реакцію",
          details: (() => {
            try {
              return JSON.parse(q.attr("data-reaction-details") || "[]");
            } catch {
              return [];
            }
          })(),
        };
      }
    }
    if (
      skipTags.has(tag) ||
      q.is("[hidden],.d-none") ||
      /display\s*:\s*none/i.test(q.attr("style") || "")
    )
      return null;
    if (tag === "form") {
      const content = (e.children || [])
        .filter(
          (x) => !["input", "select", "textarea", "button"].includes(x.name),
        )
        .map((x) => walk(x, depth + 1))
        .filter(Boolean);
      const controls = formNode(e);
      if (controls) content.push(controls);
      return content.length
        ? { type: "element", tag: "div", children: content }
        : null;
    }
    if (["input", "select", "textarea"].includes(tag)) return null;
    if (tag === "table") metadata.tables++;
    if (tag === "a") {
      const label =
        q.text().trim() ||
        q.attr("title") ||
        q.attr("aria-label") ||
        "Відкрити";
      if (
        q.hasClass("button-report") &&
        q.attr("data-url") &&
        !q.closest(".message-content,[data-user-content]").length
      ) {
        const link = handle(q.attr("data-url"), "report", label);
        if (link) return { type: "link", ...link };
      }
      const raw = q.attr("href");
      if (raw && !raw.startsWith("#") && !/^javascript:/i.test(raw)) {
        const kind =
          q.is("[download],.app-file,.app-photo,.app-video") ||
          /\.(?:pdf|docx?|xlsx?|pptx?|zip|png|jpe?g|webp|mp[34]|wav)(?:\?|$)/i.test(
            raw,
          )
            ? "file"
            : "page";
        const link = handle(raw, kind, label);
        if (link) {
          metadata.links++;
          if (kind === "file") metadata.files++;
          return {
            type: "link",
            ...link,
            ...(homeworkAnswer && kind === "file" && e.answerFileId
              ? { answerFileId: e.answerFileId }
              : {}),
            ...(kind === "file" ? attachmentInfo(new URL(raw, url).href) : {}),
          };
        }
        metadata.unsupportedControls++;
        return {
          type: "unavailable",
          label: label + " — маршрут ще не класифікований",
        };
      }
      if (q.attr("data-url")) {
        const link = handle(q.attr("data-url"), "page", label);
        if (link) {
          metadata.links++;
          return { type: "link", ...link };
        }
      }
    }
    if (tag === "button" || q.attr("data-toggle")?.includes("ajax-modal")) {
      const label = q.text().trim() || q.attr("title") || "Деталі";
      const raw = q.attr("data-url");
      if (raw) {
        const link = handle(raw, "page", label);
        if (link) return { type: "link", ...link };
      }
      if (q.attr("data-markline") || q.attr("data-commenttext"))
        return {
          type: "details",
          label,
          value: [
            q.attr("data-markline"),
            q.attr("data-description"),
            q.attr("data-commenttext"),
          ]
            .filter(Boolean)
            .join("\n"),
        };
      metadata.unsupportedControls++;
      return {
        type: "unavailable",
        label: label + " — потребує перевірки механізму",
      };
    }
    if (tag === "img") {
      const raw = q.attr("src");
      if (!raw || raw.startsWith("data:")) return null;
      const img = handle(raw, "file", q.attr("alt") || "Зображення");
      if (img && img.kind === "file") {
        metadata.files++;
        return {
          type: "image",
          id: img.id,
          alt: q.attr("alt") || "",
          ...attachmentInfo(new URL(raw, url).href, true),
        };
      }
      return null;
    }
    if (["video", "audio"].includes(tag)) {
      const raw = q.attr("src") || q.find("source[src]").first().attr("src");
      if (!raw) return null;
      const media = handle(raw, "file", tag === "video" ? "Відео" : "Аудіо");
      if (media?.kind === "file") {
        metadata.files++;
        return { type: "media", mediaType: tag, id: media.id };
      }
      return media?.kind === "external" ? { type: "link", ...media } : null;
    }
    const children = (e.children || [])
      .map((x) => walk(x, depth + 1))
      .filter(Boolean);
    if (q.attr("data-partial") === "ajax-partial" && q.attr("data-url")) {
      const link = handle(q.attr("data-url"), "page", "Завантажити дані");
      if (link) children.push({ type: "link", ...link });
    }
    let details;
    if (q.attr("data-details")) {
      try {
        details = JSON.parse(q.attr("data-details"));
      } catch {
        metadata.unsupportedControls++;
      }
    }
    if (q.attr("data-reaction-details")) {
      try {
        details = JSON.parse(q.attr("data-reaction-details"));
      } catch {}
    }
    if (
      !children.length &&
      !details &&
      !["br", "hr"].includes(tag) &&
      !(preserveTableCells && ["td", "th"].includes(tag))
    )
      return null;
    const node = {
      type: "element",
      tag: validTags.has(tag) ? tag : "div",
      children,
    };
    if (tag === "ol") {
      if (/^-?\d{1,6}$/.test(q.attr("start") || ""))
        node.start = Number(q.attr("start"));
      if (q.is("[reversed]")) node.reversed = true;
      if (["1", "a", "A", "i", "I"].includes(q.attr("type")))
        node.listType = q.attr("type");
    }
    if (tag === "li" && /^-?\d{1,6}$/.test(q.attr("value") || ""))
      node.listValue = Number(q.attr("value"));
    if (["td", "th"].includes(tag)) {
      node.colspan = Math.min(200, Math.max(1, Number(q.attr("colspan") || 1)));
      node.rowspan = Math.min(200, Math.max(1, Number(q.attr("rowspan") || 1)));
    }
    if (details?.length) node.details = details;
    return node;
  }
  const tree = root
    .toArray()
    .flatMap((e) => (e.children || []).map((x) => walk(x)))
    .filter(Boolean);
  for (const script of $("script:not([src])").toArray())
    for (const m of $(script)
      .text()
      .matchAll(/['"](\/[A-Za-z][A-Za-z0-9_/?=&.-]*)['"]/g))
      metadata.declaredPaths.push(safeRoute(m[1]));
  metadata.declaredPaths = [...new Set(metadata.declaredPaths)];
  metadata.unclassifiedRoutes = [...new Set(metadata.unclassifiedRoutes)];
  const rejected =
    $("input[name=IsValid]")
      .toArray()
      .some((e) => String($(e).attr("value")).toLowerCase() === "false") ||
    $(".validation-summary-errors li,.field-validation-error")
      .toArray()
      .some((e) => $(e).text().trim());
  return {
    kind: "document",
    ...(homeworkAnswer ? { homeworkAnswer: true } : {}),
    ...(lessonMaterial ? { lessonMaterial } : {}),
    title,
    tree,
    metadata,
    validationRejected: rejected,
    validationAccepted:
      !rejected &&
      $("input[name=IsValid]")
        .toArray()
        .some((e) => String($(e).attr("value")).toLowerCase() === "true"),
  };
}

export function discoverMenu(html) {
  const $ = cheerio.load(html);
  const links = [];
  $("aside a[href],nav a[href],.sidebar a[href]").each((i, e) => {
    const q = $(e),
      raw = q.attr("href");
    try {
      const u = readUrl(raw);
      const title =
        q.attr("title") ||
        q
          .text()
          .replace(/[\uF000-\uF8FF]/g, "")
          .trim();
      if (title && u.pathname !== "/Profile")
        links.push({ title, path: u.pathname, url: u.href });
    } catch {}
  });
  return [...new Map(links.map((x) => [x.url, x])).values()];
}

export function schema(value, depth = 0) {
  if (value === null) return "null";
  if (Array.isArray(value))
    return {
      type: "array",
      count: value.length,
      item: depth < 3 && value.length ? schema(value[0], depth + 1) : undefined,
    };
  if (typeof value === "object")
    return depth < 3
      ? Object.fromEntries(
          Object.entries(value)
            .slice(0, 70)
            .map(([k, v]) => [
              /^[A-Za-z_][A-Za-z0-9_]{0,69}$/.test(k) ? k : "<dynamic-key>",
              schema(v, depth + 1),
            ]),
        )
      : "object";
  return typeof value;
}
