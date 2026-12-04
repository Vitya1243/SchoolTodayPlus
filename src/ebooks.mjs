import * as cheerio from "cheerio";
import { AppError } from "./errors.mjs";
import { SCHOOL_ORIGIN, readUrl } from "./policy.mjs";
import { parseDocument } from "./document.mjs";
import { sourceLiteral } from "./source-forms.mjs";

// The source filters its already-delivered catalogue locally; no search API is invented.
export function parseEbooks(html, options) {
  const $ = cheerio.load(html);
  const groups = $("script:not([src])")
    .toArray()
    .map((e) => sourceLiteral($(e).text(), "filterGroups"))
    .find(Array.isArray);
  if (!groups || (!$(".card-book").length && !$(".card-columns").length))
    return parseDocument(html, options);
  const labels = {
    grade: "Клас",
    discipline: "Предмет",
    tag: "Теги",
    type: "Тип ресурсу",
  };
  const filters = groups
    .filter(
      (g) =>
        g &&
        Object.hasOwn(labels, g.name) &&
        /^#[\w-]+$/.test(g.listId) &&
        /^[\w-]+$/.test(g.prefix),
    )
    .map((g) => ({
      name: g.name,
      label: labels[g.name],
      prefix: g.prefix,
      options: $(g.listId)
        .find("input")
        .toArray()
        .filter(
          (e) => $(e).attr("name") === g.name && !$(e).is("[data-filter-all]"),
        )
        .map((e) => {
          const q = $(e),
            id = q.attr("id");
          return {
            value: q.attr("value") || "",
            label:
              $(g.listId)
                .find("label")
                .toArray()
                .filter((l) => $(l).attr("for") === id)
                .map((l) => $(l).text().trim())
                .join(" ") || "Без категорії",
          };
        }),
    }));
  const items = $(".card-book")
    .toArray()
    .map((e) => {
      const q = $(e),
        classes = new Set((q.attr("class") || "").split(/\s+/));
      const content = parseDocument("<main>" + q.html() + "</main>", {
        ...options,
        interactive: false,
      });
      return {
        text: q.text().trim(),
        categories: Object.fromEntries(
          filters.map((g) => [
            g.name,
            g.options
              .filter((o) => classes.has(g.prefix + o.value))
              .map((o) => o.value),
          ]),
        ),
        content,
      };
    });
  return catalogue(
    filters.map(({ prefix, ...g }) => g),
    items,
  );
}

function catalogue(filters, items) {
  return {
    kind: "ebooks",
    title: "Е-бібліотека",
    filters,
    items,
    metadata: {
      itemCount: items.length,
      filterCount: filters.length,
      fileCount: items.reduce((n, i) => n + i.content.metadata.files, 0),
      unsupportedControls: items.reduce(
        (n, i) => n + i.content.metadata.unsupportedControls,
        0,
      ),
    },
  };
}

// The redesigned landing page links to a paginated catalogue. Only follow
// its all-materials link and the exact next-page links exposed by the list.
export const ebookListPath = "/ElectronicLibrary/List";
export function ebookListLink(html, url) {
  const $ = cheerio.load(html);
  const form = $('form[role="search"][method="get"]').filter((_, node) => {
    const q = $(node);
    return (
      q.attr("action") === ebookListPath &&
      q.find('input[type="search"][name="q"]').length
    );
  });
  const link = form.find(`a[href="${ebookListPath}"]`).first();
  if (link.length) return new URL(ebookListPath, url).href;
}

const catalogueFacets = [
  { name: "grade", source: "degree", label: "Клас" },
  { name: "discipline", source: "discipline", label: "Предмет" },
  { name: "type", source: "type", label: "Тип ресурсу" },
];
const clean = (value) => value.replace(/\s+/g, " ").trim();
const subjectLabel = (value) => clean(value).replace(/ \(/g, "(");

function listPage(html, options) {
  const $ = cheerio.load(html);
  const grid = $("#libraryCards.st-cover-grid");
  if (grid.length !== 1)
    throw new AppError("ebook-list-schema-unexpected", 502);
  const filters = catalogueFacets
    .map(({ name, source, label }) => ({
      name,
      label,
      options: $(
        `#libraryFilters[method="get"][action="${ebookListPath}"] select[name="${source}"] option[value]`,
      )
        .toArray()
        .map((node) => ({
          value: $(node).attr("value"),
          label: clean($(node).text()).replace(/ \(\d+\)$/, ""),
        })),
    }))
    .filter(({ options }) => options.length);
  const items = grid
    .children(".st-cover-card")
    .toArray()
    .map((node) => {
      const card = $(node);
      const metadata = card
        .find(".card-body > small")
        .toArray()
        .flatMap((line) => $(line).text().split("·").map(clean));
      const gradeRanges = metadata
        .map((label) => /^(\d+)(?:\s*[-–—]\s*(\d+))? клас(?:и)?$/.exec(label))
        .filter(Boolean);
      const subjects = new Set(
        metadata.flatMap((label) =>
          [label, ...label.split(",")].map(subjectLabel),
        ),
      );
      const controls = card.find(".st-cover-actions-main a");
      const types = new Set();
      if (controls.find(".fa-download").length) types.add("file");
      if (controls.find(".fa-external-link-alt").length) types.add("link");
      const categories = Object.fromEntries(
        filters.map(({ name, options }) => {
          const values = options
            .filter(({ value, label }) => {
              if (name === "type") return types.has(value);
              if (value === "none") return false;
              if (name === "grade")
                return gradeRanges.some(
                  ([, from, to]) =>
                    Number(from) <= Number(value) &&
                    Number(value) <= Number(to ?? from),
                );
              return subjects.has(subjectLabel(label));
            })
            .map(({ value }) => value);
          if (
            name !== "type" &&
            !values.length &&
            options.some(({ value }) => value === "none")
          )
            values.push("none");
          return [name, values];
        }),
      );
      // The source uses Bootstrap display utilities, which the document
      // renderer drops. Preserve the title and metadata line breaks.
      const heading = card.find(
        ".card-body > .st-cover-title, .card-body > small",
      );
      heading.not(heading.last()).after("<br> ");
      return {
        text: clean(card.text()),
        categories,
        content: parseDocument("<main>" + card.html() + "</main>", {
          ...options,
          interactive: false,
        }),
      };
    });
  const next = $(
    ".pagination .page-item:not(.disabled) > a[aria-label='Наступні']",
  )
    .first()
    .attr("href");
  const totalText = clean($("#libraryShown").text());
  const total = /з (\d+)$/.exec(totalText)?.[1];
  return {
    filters,
    items,
    next,
    total: total === undefined ? null : Number(total),
  };
}

export async function readEbookCatalogue(client, url, options) {
  const items = [];
  let filters, total;
  for (let page = 1; ; page++) {
    client.registerRead(url);
    const response = await client.request(url);
    if (!response.contentType.includes("html") || response.url !== url)
      throw new AppError("ebook-list-schema-unexpected", 502);
    const list = listPage(response.text, { ...options, url: response.url });
    filters ??= list.filters;
    total ??= list.total;
    items.push(...list.items);
    if (!list.next) break;
    const next = new URL(list.next, url);
    if (
      page >= 24 ||
      next.origin !== SCHOOL_ORIGIN ||
      next.pathname !== ebookListPath ||
      next.search !== `?page=${page + 1}`
    )
      throw new AppError("ebook-list-pagination-unexpected", 502);
    url = readUrl(next).href;
  }
  if (total != null && total !== items.length)
    throw new AppError("ebook-list-pagination-unexpected", 502);
  return catalogue(filters, items);
}
