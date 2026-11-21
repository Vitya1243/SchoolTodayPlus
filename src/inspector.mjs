// Authenticated, read-only contract inspection. Never returns original HTML or literal data.
import { parse } from "acorn";
import * as cheerio from "cheerio";
import { safeRoute, SCHOOL_ORIGIN } from "./policy.mjs";
import { schema } from "./document.mjs";

const staticWords = new Set([
  "GET",
  "POST",
  "json",
  "html",
  "text",
  "true",
  "false",
  "application/json",
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "MM.DD.YYYY",
  "YYYY-MM-DD",
  "DD.MM.YYYY",
  "HH:mm",
  "change",
  "click",
  "submit",
  "input",
  "keydown",
  "scroll",
  "shown.bs.modal",
  "hidden.bs.modal",
  "Content-Type",
  "Accept",
  "RequestVerificationToken",
  "X-Requested-With",
  "application/x-www-form-urlencoded; charset=UTF-8",
]);
const memberName = (n) =>
  n?.type === "MemberExpression" && !n.computed
    ? n.property.name
    : n?.type === "Identifier"
      ? n.name
      : "";
export function redactScript(code) {
  const comments = [];
  let ast;
  try {
    ast = parse(code, { ecmaVersion: "latest", onComment: comments });
  } catch {
    return "// Script could not be safely parsed; original source withheld.";
  }
  const changes = comments.map((c) => ({
    start: c.start,
    end: c.end,
    text: "",
  }));
  function walk(node, parent, key) {
    if (!node || typeof node !== "object") return;
    if (node.type === "Literal") {
      let text = "null /*redacted*/";
      if (typeof node.value === "string") {
        const value = node.value;
        let visible = null;
        if (staticWords.has(value)) visible = value;
        else if (/^[?&]?[A-Za-z_][A-Za-z0-9_]*=$/.test(value)) visible = value;
        else if (
          parent?.type === "Property" &&
          key === "key" &&
          /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)
        )
          visible = value;
        else if (
          parent?.type === "Property" &&
          key === "value" &&
          [
            "paramName",
            "acceptedFiles",
            "clickable",
            "previewsContainer",
          ].includes(parent.key.name ?? parent.key.value) &&
          /^[#.A-Za-z][A-Za-z0-9_.#/*, -]*$/.test(value)
        )
          visible = value.replace(/\d+/g, "<n>");
        else if (
          value.startsWith("/") &&
          !value.startsWith("//") &&
          /^\/[A-Za-z][A-Za-z0-9_/?=&.%+-]*$/.test(value)
        )
          visible =
            safeRoute(value) +
            (value.includes("?")
              ? "?" +
                [...new URL(value, SCHOOL_ORIGIN).searchParams.keys()]
                  .map((k) => k + "=<redacted>")
                  .join("&")
              : "");
        else if (parent?.type === "CallExpression") {
          const method = memberName(parent.callee);
          if (
            [
              "attr",
              "data",
              "getAttribute",
              "append",
              "get",
              "set",
              "delete",
              "has",
              "addClass",
              "removeClass",
              "hasClass",
            ].includes(method) &&
            parent.arguments[0] === node &&
            /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value)
          )
            visible = value.replace(/\d+/g, "<n>");
          else if (
            [
              "$",
              "find",
              "on",
              "off",
              "closest",
              "children",
              "querySelector",
              "querySelectorAll",
            ].includes(method) &&
            parent.arguments[0] === node &&
            /^[#.A-Za-z][#.A-Za-z0-9_ :>+,-]*$/.test(value)
          )
            visible = value.replace(/\d+/g, "<n>");
        }
        if (
          parent?.type === "CallExpression" &&
          ["on", "off"].includes(memberName(parent.callee)) &&
          parent.arguments[1] === node &&
          /^[#.][A-Za-z][A-Za-z0-9_.# -]*$/.test(value)
        )
          visible = value.replace(/\d+/g, "<n>");
        text = JSON.stringify(visible ?? "<redacted>");
      } else if (typeof node.value === "boolean" || node.value === null)
        text = JSON.stringify(node.value);
      else if (typeof node.value === "number") text = "0 /*number redacted*/";
      changes.push({ start: node.start, end: node.end, text });
      return;
    }
    if (node.type === "TemplateElement") {
      changes.push({ start: node.start, end: node.end, text: "<redacted>" });
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (Array.isArray(v)) for (const child of v) walk(child, node, k);
      else if (v && typeof v === "object") walk(v, node, k);
    }
  }
  walk(ast);
  let result = code;
  for (const c of changes.sort((a, b) => b.start - a.start))
    result = result.slice(0, c.start) + c.text + result.slice(c.end);
  return result;
}
export function inspectHtml(html, { path, resources, scriptMatch } = {}) {
  const $ = cheerio.load(html);
  let root = $(".content-wrapper").first();
  if (!root.length) root = $("main").first();
  if (!root.length) root = $("body");
  const controls = root
    .find(
      "input,select,textarea,button,a[data-url],[data-object],.app-file,.app-photo,.app-video",
    )
    .toArray()
    .map((e) => {
      const q = $(e);
      const attrs = e.attribs || {};
      return {
        tag: e.name,
        id: (q.attr("id") || "").replace(/\d+/g, "<n>"),
        name: /^[A-Za-z_][A-Za-z0-9_]*$/.test(q.attr("name") || "")
          ? q.attr("name")
          : undefined,
        type: q.attr("type"),
        classes: (q.attr("class") || "").replace(/\d+/g, "<n>"),
        attributes: Object.keys(attrs).filter((x) => x.startsWith("data-")),
        optionCount: q.find("option").length,
        hasValue: !!q.val(),
        route: q.attr("data-url") ? safeRoute(q.attr("data-url")) : undefined,
      };
    });
  const scripts = $("script:not([src])")
    .toArray()
    .map((e) => $(e).text())
    .filter((code) => (scriptMatch ? code.includes(scriptMatch) : true))
    .map(redactScript);
  const assets = [];
  for (const e of $("script[src]").toArray()) {
    try {
      const u = new URL($(e).attr("src"), SCHOOL_ORIGIN);
      if (u.origin === SCHOOL_ORIGIN) {
        const id = resources.add(u, {
          kind: "asset",
          title: "Technical source",
        });
        assets.push({ id, path: safeRoute(u.pathname) });
      }
    } catch {}
  }
  const elementCounts = Object.fromEntries(
    [
      "table",
      "tr",
      "form",
      "img",
      "video",
      "audio",
      "[data-message-id]",
      ".message",
      ".app-file",
      "[data-details]",
    ].map((sel) => [sel, root.find(sel).length]),
  );
  const nodes = $(
    "[data-url],[data-message-id],[data-id],#MessageTable,#loadMore,#sendMessageModal,#recipientID,#senderID,.divRecipient,.message-content,.badge-message,.reaction-item",
  )
    .toArray()
    .slice(0, 80)
    .map((e) => {
      const q = $(e);
      return {
        tag: e.name,
        id: (q.attr("id") || "").replace(/\d+/g, "<n>"),
        classes: (q.attr("class") || "").replace(/\d+/g, "<n>"),
        parentClasses: (q.parent().attr("class") || "").replace(/\d+/g, "<n>"),
        attrs: Object.keys(e.attribs || {}),
        childTags: q
          .children()
          .toArray()
          .map((x) => x.name),
        route: q.attr("data-url") ? safeRoute(q.attr("data-url")) : undefined,
      };
    });
  const forms = $("form")
    .toArray()
    .map((e) => ({
      method: ($(e).attr("method") || "GET").toUpperCase(),
      action: safeRoute($(e).attr("action") || path),
      enctype: $(e).attr("enctype"),
      fields: $(e)
        .find("input[name],select[name],textarea[name]")
        .toArray()
        .map((x) => ({
          name: $(x).attr("name"),
          type: x.name === "input" ? $(x).attr("type") : x.name,
        })),
    }));
  return {
    layoutSamples: (() => {
      let count = 0;
      const outline = (e, depth = 0) => {
        if (!e || depth > 6 || ++count > 180) return undefined;
        const q = $(e);
        let detailSchema;
        try {
          if (q.attr("data-details"))
            detailSchema = schema(JSON.parse(q.attr("data-details")));
        } catch {}
        return {
          tag: e.name,
          classes: (q.attr("class") || "").replace(/\d+/g, "<n>"),
          attrs: Object.keys(e.attribs || {}),
          hasText: !!q.clone().children().remove().end().text().trim(),
          detailSchema,
          children: q
            .children()
            .toArray()
            .slice(0, 12)
            .map((x) => outline(x, depth + 1))
            .filter(Boolean),
        };
      };
      const samples = {};
      const lesson = root.find(".lesson-topic-box").first();
      if (lesson.length)
        samples.lesson = outline(lesson.closest(".lesson-card")[0]);
      const day = root.find(".header-collapse-button").first();
      count = 0;
      if (day.length) samples.day = outline(day.parent()[0]);
      const row = root.find("#diaryTable tbody tr").first();
      count = 0;
      if (row.length) samples.gradeRow = outline(row[0]);
      count = 0;
      if (path === "/Profile")
        samples.profile = outline(root.find(".card").first()[0]);
      count = 0;
      if (path === "/Profile")
        samples.identity = outline(
          root.find("img").first().parent().parent()[0],
        );
      count = 0;
      if (path === "/Diary/PupilDiary")
        samples.gradeHeaders = outline(root.find("#diaryTable thead")[0]);
      return samples;
    })(),
    detailSchemas: root
      .find("[data-details]")
      .toArray()
      .flatMap((e) => {
        try {
          const data = JSON.parse($(e).attr("data-details"));
          return data?.length ? [schema(data)] : [];
        } catch {
          return [];
        }
      })
      .slice(0, 2),
    markSchemas: root
      .find("[data-details]")
      .toArray()
      .flatMap((e) => {
        try {
          return JSON.parse($(e).attr("data-details")).flatMap((d) =>
            (d.marks || []).slice(0, 1).map((m) => schema(m)),
          );
        } catch {
          return [];
        }
      })
      .slice(0, 2),
    dateShapes: root
      .find("select[name=WeekDay],input[name=WeekDay]")
      .toArray()
      .map((e) => ({
        tag: e.name,
        shape: String($(e).val() || "")
          .replace(/[0-9]/g, "N")
          .replace(/[A-Za-zА-Яа-яІіЇїЄє]+/g, "word"),
        optionCount: $(e).find("option").length,
        firstPartOver12: $(e)
          .find("option")
          .toArray()
          .some(
            (o) => Number(($(o).attr("value") || "").split(/[./-]/)[0]) > 12,
          ),
        secondPartOver12: $(e)
          .find("option")
          .toArray()
          .some(
            (o) => Number(($(o).attr("value") || "").split(/[./-]/)[1]) > 12,
          ),
      })),
    onclickFunctions: [
      ...new Set(
        $("[onclick]")
          .toArray()
          .map(
            (e) =>
              $(e)
                .attr("onclick")
                ?.match(
                  /(?:^|\s)(?:return\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/,
                )?.[1],
          )
          .filter(Boolean),
      ),
    ],
    structuralFlags: Object.fromEntries(
      [".btn-message-reaction", ".btn-show-comments", ".btnLoadMore"].map(
        (selector) => {
          const items = $(selector).toArray();
          return [
            selector,
            {
              count: items.length,
              numericId: items.filter((e) =>
                /^\d+$/.test($(e).attr("data-id") || ""),
              ).length,
              opaqueId: items.filter((e) =>
                /^[-A-Za-z0-9_]{1,160}$/.test($(e).attr("data-id") || ""),
              ).length,
              nestedMessageContent: items.filter(
                (e) => $(e).closest(".message-content").length,
              ).length,
              hiddenAncestor: items.filter(
                (e) =>
                  $(e).parents(
                    '[hidden],.d-none,[style*="display: none"],[style*="display:none"]',
                  ).length,
              ).length,
            },
          ];
        },
      ),
    ),
    path: safeRoute(path),
    forms,
    controls,
    elementCounts,
    nodes,
    scripts,
    assets,
  };
}
