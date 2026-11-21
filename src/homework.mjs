import { createHash } from "node:crypto";

export const homeworkDigest = (value) =>
  createHash("sha256").update(value).digest("hex");

// Digest source content, never ephemeral proxy handles or an array position.
export function sourceHomeworkRef(
  $,
  card,
  { date, context, lesson, block: sourceBlock, direction = "current" },
) {
  if (!date) return null;
  const block = (sourceBlock || card.find(".homework-column").first()).clone();
  block.find(".homework-title,button,input,script,style").remove();
  const text = block.text().replace(/\s+/g, " ").trim();
  const links = block
    .find("a[href],img[src],audio[src],video[src],source[src]")
    .toArray()
    .map((node) => {
      const raw = $(node).attr("href") || $(node).attr("src");
      try {
        const url = new URL(raw, "https://school-today.com");
        // Signed storage URL credentials rotate independently of an assignment.
        if (url.hostname.endsWith(".blob.core.windows.net")) url.search = "";
        url.hash = "";
        return url.href;
      } catch {
        return raw;
      }
    });
  if (!text && !links.length) return null;
  const raw = card.find(".btnTest[data-url]").first().attr("data-url");
  let sourceId;
  try {
    const url = new URL(raw, "https://school-today.com");
    if (
      url.origin === "https://school-today.com" &&
      /^\/PupilLesson\/LessonView$/i.test(url.pathname)
    )
      sourceId = url.searchParams.get("id") || url.searchParams.get("lessonID");
  } catch {}
  const identity = sourceId
    ? ["source", sourceId]
    : [
        "schedule",
        lesson.subject,
        lesson.teacher,
        lesson.number,
        lesson.start,
        lesson.end,
      ];
  return {
    key: homeworkDigest(
      JSON.stringify([
        direction === "current"
          ? "school-homework-v1"
          : "school-homework-next-v1",
        context,
        date,
        identity,
      ]),
    ),
    version: homeworkDigest(JSON.stringify([text, links])),
    date,
  };
}

// The web source uses the same arrow class for both directions. Its explicit
// homework headings and their containers are the reliable semantic boundary.
export function sourceHomeworkBlocks($, card) {
  const column = card.find(".homework-column").first();
  const groups = [];
  for (const title of column.find(".homework-title").toArray()) {
    const label = $(title).text().replace(/\s+/g, " ").trim();
    const direction = /на (?:сьогодні|поточн)|з попередн/i.test(label)
      ? "current"
      : /на (?:майбутн|наступн)/i.test(label)
        ? "next"
        : null;
    if (!direction) continue;
    let block = $(title);
    while (
      block.parent().length &&
      block.parent()[0] !== column[0] &&
      block.parent().find(".homework-title").length === 1
    )
      block = block.parent();
    if (!groups.some((group) => group.block[0] === block[0]))
      groups.push({ direction, block });
  }
  if (!groups.length)
    return column.length
      ? [
          {
            direction: column
              .find(".homework-title")
              .toArray()
              .some(
                (title) =>
                  !/^(?:Домашнє завдання|Homework)$/i.test(
                    $(title).text().trim(),
                  ),
              )
              ? "unknown"
              : "current",
            block: column,
            legacy: true,
          },
        ]
      : [];
  // Preserve any text/files outside recognized groups rather than silently
  // dropping them or pretending their direction has been confirmed.
  const remainder = column.clone();
  const copies = groups.map(({ block }) => {
    const path = [];
    for (let node = block; node[0] !== column[0]; node = node.parent())
      path.unshift(node.parent().children().index(node));
    return path.reduce((node, index) => node.children().eq(index), remainder);
  });
  for (const copy of copies) copy.remove();
  if (
    remainder.text().trim() ||
    remainder.find("a[href],img[src],button[data-url]").length
  )
    groups.push({ direction: "unknown", block: remainder });
  return groups;
}
