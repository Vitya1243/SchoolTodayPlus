import { SCHOOL_ORIGIN } from "./policy.mjs";

const plain = (q) => q.text().replace(/\s+/g, " ").trim();
export function courseMode(labels) {
  const modes = labels.flatMap((label) =>
    /^Редагують (?:всі|усі)$/i.test(label)
      ? ["edit-all"]
      : /^(?:Лише переглядають|Перегляд для всіх)$/i.test(label)
        ? ["view"]
        : [],
  );
  return modes.length === 1 ? modes[0] : "unknown";
}

// School Today now renders a list instead of the older course table.
// Only the access badge on the linked course can describe its mode.
export function courseCards($, root) {
  const rows = root.find(".st-course-row");
  if (!rows.length) return null;
  const cards = new Map();
  for (const row of rows.toArray()) {
    const card = $(row),
      link = card.find("a.st-course-row-name[href]");
    if (link.length !== 1 || !plain(link)) continue;
    let url;
    try {
      url = new URL(link.attr("href"), SCHOOL_ORIGIN);
    } catch {
      continue;
    }
    const key = card.attr("data-course-id");
    if (
      url.origin !== SCHOOL_ORIGIN ||
      url.username ||
      url.password ||
      url.pathname !== "/Course/Item" ||
      !/^[1-9]\d*$/.test(key || "") ||
      url.searchParams.getAll("courseID").length !== 1 ||
      url.searchParams.get("courseID") !== key ||
      [...url.searchParams.keys()].some(
        (k) => !["sourceid", "courseID"].includes(k),
      )
    )
      continue;
    const badges = card
      .find(".st-course-row-tags .badge")
      .toArray()
      .map((e) => plain($(e)))
      .filter(Boolean);
    const mode = badges.length === 1 ? courseMode(badges) : "unknown";
    const existing = cards.get(key);
    if (existing) {
      if (existing.mode !== mode) existing.mode = "unknown";
      continue;
    }
    cards.set(key, {
      key,
      url,
      label: plain(link),
      mode,
      badges,
      details: card
        .find(".st-course-row-meta")
        .toArray()
        .map((e) => plain($(e)))
        .filter(Boolean),
    });
  }
  return [...cards.values()];
}
