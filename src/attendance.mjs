// Native School Today attendance badges are separate from assessment badges
// and homework-answer controls. Never infer attendance from a grade or colour.
export function parseAttendance($, card) {
  const states = [];
  for (const node of card
    .find(".badge,[data-attendance],.attendance-status,.attendance-badge")
    .toArray()) {
    const badge = $(node);
    if (
      badge.closest("button,.homework-column,.lesson-topic-box").length ||
      badge.is(".mark-badge,.comment-item")
    )
      continue;
    const labels = [
      badge.attr("data-attendance"),
      badge.attr("aria-label"),
      badge.attr("title"),
      badge.text(),
    ]
      .filter(Boolean)
      .map((s) => s.replace(/\s+/g, " ").trim());
    const label =
      labels.find((s) =>
        /^(?:присутн|відсутн|запізн|present|absent|late)/i.test(s),
      ) || "";
    let status;
    const nativeLate =
      badge.is(".badge.bg-warning.text-dark.p-1.x-small") &&
      badge.find("i.fa-clock").length > 0;
    if (/^(?:присутн(?:ій|я)|present)$/i.test(label)) status = "present";
    else if (/^(?:відсутн(?:ій|я)|absent)$/i.test(label)) status = "absent";
    else if (
      /^(?:запізн(?:ився|илася|ення)|late)(?:\s*[:—–-]?\s*(?:на\s+)?\d+\s*(?:хв(?:илин(?:и|у)?)?\.?|min(?:utes?)?\.?)?)?$/i.test(
        label,
      )
    )
      status = "late";
    // Verified native icon-only markup (read-only source inspection).
    else if (
      badge.is(".badge.bg-success.p-1.x-small") &&
      badge.find("i.fa-check-circle").length
    )
      status = "present";
    else if (
      badge.is(".badge.bg-danger.p-1.x-small") &&
      badge.find("i.fa-times-circle").length
    )
      status = "absent";
    else if (nativeLate) status = "late";
    if (!status) continue;
    const minutes =
      status === "late"
        ? label.match(/\b(\d{1,3})\s*(?:хв|min)/i)?.[1] ||
          (nativeLate &&
            badge
              .text()
              .trim()
              .match(/^\d{1,3}$/)?.[0])
        : undefined;
    states.push({
      status,
      ...(minutes && +minutes > 0 ? { minutes: +minutes } : {}),
    });
  }
  const statuses = new Set(states.map((s) => s.status));
  // Conflicting or unspecified badges do not establish an attendance state.
  if (statuses.size !== 1) return null;
  const minutes = new Set(
    states.map((s) => s.minutes).filter((n) => n !== undefined),
  );
  return {
    status: states[0].status,
    ...(minutes.size === 1 ? { minutes: [...minutes][0] } : {}),
  };
}
