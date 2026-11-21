import * as cheerio from "cheerio";
import { createHash } from "node:crypto";
import { parseDocument } from "./document.mjs";
import { SECTIONS } from "./policy.mjs";
import { sourceLiteral } from "./source-forms.mjs";

const tableSections = new Set([
  "tasks",
  "lessons",
  "courses",
  "library",
  "my-library",
  "news",
  "polls",
  "timesheet",
  "points",
  "meals",
]);
const text = (q) => q.text().replace(/\s+/g, " ").trim();
function findForms(nodes, result = []) {
  for (const n of nodes || []) {
    if (n.type === "form") result.push(n);
    else findForms(n.children, result);
  }
  return result;
}
function elements(nodes, tag, result = []) {
  for (const node of nodes || []) {
    if (node.type === "element" && node.tag === tag) result.push(node);
    elements(node.children, tag, result);
  }
  return result;
}
const nodeText = (node) =>
  node.type === "text"
    ? node.value
    : node.label || (node.children || []).map(nodeText).join(" ");
const tableHeaders = (node) => {
  const head = elements(node.children, "thead")[0];
  const row = head && elements(head.children, "tr").at(-1);
  return (row?.children || [])
    .filter((n) => ["th", "td"].includes(n.tag))
    .map((n) => nodeText(n).replace(/\s+/g, " ").trim());
};

// Only observed section structures are adapted here. Text, files and actions
// still pass through the existing sanitizer and per-session opaque resources.
export function parseOther(html, options) {
  const path = new URL(options.url).pathname;
  if (path === "/Course/Item") return parseCourse(html, options);
  const section = SECTIONS.find(
    (s) =>
      s.path === path || (path === "/ClassWall/LoadMore" && s.id === "wall"),
  );
  if (
    !section ||
    ![...tableSections, "wall", "evaluation"].includes(section.id)
  )
    return parseDocument(html, options);
  const $ = cheerio.load(html);
  let root = $(".content-wrapper").first();
  if (!root.length) root = $("main").first();
  if (!root.length) root = $("body");
  // Reports put read-only marks/statuses in inputs. Normalize data only,
  // never hidden fields, passwords or verification tokens.
  root
    .find(
      "input[disabled]:not([type=hidden]):not([type=password]),input[readonly]:not([type=hidden]):not([type=password]),textarea[readonly]",
    )
    .each((_, e) => {
      const input = $(e),
        value = input.val();
      input.replaceWith(
        $("<span>").text(value === "_" ? "—" : String(value ?? "")),
      );
    });
  const source = parseDocument($.html(), {
    ...options,
    preserveTextLines: true,
    preserveTableCells: true,
  });
  const fragment = (q) => {
    const doc = parseDocument("<main>" + (q.html() || "") + "</main>", {
      ...options,
      preserveTextLines: true,
    });
    return {
      kind: doc.kind,
      tree: doc.tree,
      metadata: { unsupportedControls: doc.metadata.unsupportedControls },
    };
  };
  const base = {
    kind: "collection",
    section: section.id,
    title: section.title,
    filters: findForms(source.tree).filter((f) => f.method === "GET"),
    groups: [],
    metadata: source.metadata,
  };
  const reports = [];
  const collectReports = (nodes) => {
    for (const node of nodes || []) {
      if (node.type === "link" && node.kind === "report") reports.push(node);
      collectReports(node.children);
    }
  };
  collectReports(source.tree);
  if (reports.length) base.reports = reports;
  for (const form of base.filters)
    for (const field of form.fields)
      if (
        ["StartDate", "EndDate"].includes(field.name) &&
        /^\d{2}-\d{2}-\d{4}$/.test(field.value || "")
      ) {
        field.type = "date";
        field.sourceDateFormat = "MM-DD-YYYY";
        field.label =
          field.name === "StartDate" ? "Початок періоду" : "Кінець періоду";
      }
  if (section.id === "wall") {
    const posts = root.find(".timeline-card");
    if (!posts.length && !root.find(".timeline").length)
      return {
        kind: "other-document",
        section: section.id,
        content: source,
        title: section.title,
      };
    base.posts = posts.toArray().map((e) => {
      const q = $(e).clone();
      q.find(".thumb48,.timeline-badge,.arrow").remove();
      return fragment(q);
    });
    const more = [];
    const collect = (nodes) => {
      for (const n of nodes || []) {
        if (n.type === "link" && /ще|більше|попередн|наступн/i.test(n.label))
          more.push(n);
        else collect(n.children);
      }
    };
    collect(source.tree);
    base.more = more;
    return base;
  }
  if (section.id === "evaluation") {
    const body = root.clone();
    body.find(".content-heading,.button-report,.modal,script,style").remove();
    const report = root.find('form[method="post"],form[method="POST"]').first();
    const reportId = report.find('[name="ReportID"]').val();
    body
      .find("table")
      .filter((_, e) => $(e).find("select").length > 0)
      .remove();
    body.find("form").each((_, e) => {
      const form = $(e);
      if ((form.attr("method") || "GET").toUpperCase() === "GET") form.remove();
      else form.replaceWith(form.contents());
    });
    // Keep report text/read-only marks that used to be discarded with its
    // enclosing POST form. Never expose teacher editing controls as a write.
    body.find('textarea[name="PedagogicalDecision"]').each((_, e) => {
      const q = $(e);
      q.replaceWith($("<p>").text(String(q.val() || "")));
    });
    body.find("input,select,textarea,button").remove();
    // Selector tables outside the forms contain labels, not achievement data.
    body
      .find("table")
      .filter((_, e) => $(e).find("select").length > 0)
      .remove();
    return {
      ...base,
      kind: "other-document",
      content: fragment(body),
      contentState:
        report.length &&
        reportId !== undefined &&
        String(reportId) === "0" &&
        !body.find(".markinput,table thead").length
          ? "empty"
          : undefined,
    };
  }
  let tables = root.find(
    "#datatable,#lessonTable,table.table-responsive,.card-course table",
  );
  if (!tables.length)
    tables = root
      .find("table")
      .filter((_, e) => $(e).find("thead th").length > 0);
  if (!tables.length)
    return { ...base, kind: "other-document", content: source };
  const safeTables = elements(source.tree, "table"),
    used = new Set();
  for (const table of tables.toArray()) {
    const q = $(table),
      headers = q
        .find("thead tr")
        .last()
        .children("th,td")
        .toArray()
        .map((e) => text($(e)));
    const rawRows = q.children("tbody").children("tr").toArray();
    const safe = safeTables.find(
      (node) =>
        !used.has(node) &&
        JSON.stringify(tableHeaders(node)) === JSON.stringify(headers),
    );
    if (safe) used.add(safe);
    // Reuse the single sanitized tree; a large task list must not parse HTML
    // once per cell or carry hundreds of repeated metadata envelopes.
    const sanitizedRows =
      safe &&
      (safe.children || [])
        .filter((n) => n.tag === "tbody")
        .flatMap((n) => (n.children || []).filter((r) => r.tag === "tr"));
    const rows =
      sanitizedRows?.length === rawRows.length
        ? sanitizedRows.flatMap((row, index) =>
            $(rawRows[index]).find(".dataTables_empty").length
              ? []
              : [
                  {
                    cells: (row.children || [])
                      .filter((n) => ["td", "th"].includes(n.tag))
                      .map((cell) => ({
                        kind: "document",
                        tree: cell.children || [],
                      })),
                  },
                ],
          )
        : rawRows
            .filter((e) => !$(e).find(".dataTables_empty").length)
            .map((row) => ({
              cells: $(row)
                .children("td,th")
                .toArray()
                .map((cell) => fragment($(cell))),
            }));
    if (section.id === "courses") {
      const courseRows = rawRows.filter(
        (row) => !$(row).find(".dataTables_empty").length,
      );
      for (const [index, row] of rows.entries()) {
        const raw = $(courseRows[index])
          .find('a[href*="/Course/Item"]')
          .first()
          .attr("href");
        if (!raw) continue;
        try {
          const url = new URL(raw, options.url);
          const course = [...url.searchParams].find(
            ([key]) => key.toLowerCase() === "courseid",
          )?.[1];
          if (
            url.origin === new URL(options.url).origin &&
            /^\d+$/.test(course || "")
          )
            row.courseKey = createHash("sha256")
              .update("course:" + course)
              .digest("hex");
        } catch {}
      }
    }
    base.groups.push({
      title: section.id === "courses" ? headers[0] : "",
      headers,
      rows,
    });
  }
  if (["timesheet", "evaluation"].includes(section.id))
    base.notice = reports.length
      ? undefined
      : "School Today не надав посилання для формування офіційного звіту.";
  if (section.id === "meals")
    base.notice =
      "Показано меню та наявні замовлення. Оформлення, оплата й скасування харчування виконуються у School Today.";
  const rows = base.groups.flatMap((g) => g.rows);
  if (section.id === "news")
    base.contentState = rows.length ? "nonempty" : "empty";
  if (
    ["points", "meals"].includes(section.id) &&
    base.groups.every(
      (g) => /^Учень$/i.test(g.headers[0]) && g.headers.length >= 3,
    )
  ) {
    const cells = rows.flatMap((r) => r.cells.slice(1, -1));
    const values = cells.map((c) =>
      (c.tree || []).map(nodeText).join(" ").trim(),
    );
    const hasMedia = cells.some((cell) =>
      /"type":"image"|"kind":"file"/.test(JSON.stringify(cell.tree)),
    );
    const meaningful =
      section.id === "points"
        ? values.some(
            (v) =>
              /^-?\d+(?:[.,]\d+)?$/.test(v) &&
              Number(v.replace(",", ".")) !== 0,
          )
        : hasMedia ||
          values.some((v) => v && !/^(?:не вказано|[—–_\-])$/i.test(v));
    const understood =
      section.id === "meals" ||
      values.every((v) => !v || /^(?:-?\d+(?:[.,]\d+)?|[—–_\-])$/.test(v));
    if (meaningful) base.contentState = "nonempty";
    else if (understood && (cells.length || !rows.length))
      base.contentState = "empty";
  }
  return base;
}

function parseCourse(html, options) {
  const $ = cheerio.load(html),
    source = parseDocument(html, options);
  const chapters = [],
    lessons = [],
    lessonSources = [];
  const requestedChapter = new URL(options.url).searchParams.get("chapterId");
  let chapterTitle;
  for (const a of $(".content-wrapper a[href],main a[href]").toArray()) {
    const q = $(a);
    let url;
    try {
      url = new URL(q.attr("href"), options.url);
    } catch {
      continue;
    }
    if (
      url.pathname !== "/Course/Item" ||
      url.origin !== new URL(options.url).origin
    )
      continue;
    let item;
    try {
      item = {
        label: text(q),
        id: options.resources.add(url, { title: text(q) }),
      };
    } catch {
      continue;
    }
    if (!item.label) continue;
    if (
      !url.searchParams.has("itemId") &&
      requestedChapter &&
      url.searchParams.get("chapterId") === requestedChapter
    )
      chapterTitle = item.label;
    (url.searchParams.has("itemId") ? lessons : chapters).push(item);
    if (url.searchParams.has("itemId")) lessonSources.push({ item, url });
  }
  const scripts = $("script:not([src])")
    .toArray()
    .map((e) => $(e).text());
  const selected = scripts
    .map((s) => sourceLiteral(s, "selectedLessonId"))
    .find((v) => Number.isSafeInteger(v) && v > 0);
  const type = scripts
    .map((s) => sourceLiteral(s, "selectedType"))
    .find((v) => Number.isSafeInteger(v));
  let materialId;
  const route =
    type === 0
      ? "/Course/LessonViewPartial"
      : type === 1
        ? "/Course/TestViewPartial"
        : null;
  if (selected && route && scripts.some((s) => s.includes(route + "?id=")))
    materialId = options.resources.add(route + "?id=" + selected, {
      title: "Матеріали курсу",
    });
  // Resolve only native, observed lesson links. Opaque capabilities keep the
  // relationship to this outline and its partial route entirely server-side.
  const outlineId = options.resources.add(options.url);
  for (const { item, url } of lessonSources) {
    const id = url.searchParams.get("itemId"),
      type = url.searchParams.get("itemType");
    const path =
      type === "0"
        ? "/Course/LessonViewPartial"
        : type === "1"
          ? "/Course/TestViewPartial"
          : null;
    if (
      !/^\d+$/.test(id || "") ||
      !path ||
      !scripts.some((s) => s.includes(path + "?id="))
    )
      continue;
    item.id = options.resources.add(url, {
      title: item.label,
      definition: {
        adapter: "course-item",
        outlineId,
        materialId: options.resources.add(path + "?id=" + id, {
          title: "Матеріали курсу",
        }),
      },
    });
  }
  return {
    kind: "course",
    title:
      text($("#CourseID option:selected").first()) ||
      text($("#SourceID option:selected").first()) ||
      "Курс",
    chapterTitle,
    chapters,
    lessons,
    materialId,
    materialRequested: new URL(options.url).searchParams.has("itemId"),
    metadata: source.metadata,
  };
}
