import * as cheerio from "cheerio";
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
  return {
    kind: "ebooks",
    title: "Е-бібліотека",
    filters: filters.map(({ prefix, ...g }) => g),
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
