// Only complete, unfiltered source contracts can prove a section empty.
// A zero score, missing markup or a failed request is not an empty account.
export function otherSectionState(model) {
  if (!model || model.sourceUnavailable) return "unknown";
  if (
    model.availabilityBasis === "section" &&
    ["empty", "nonempty"].includes(model.contentState)
  )
    return model.contentState;
  if (model.kind === "workshops" && Array.isArray(model.data?.workshopSelects))
    return model.data.workshopSelects.length ? "nonempty" : "empty";
  if (model.kind === "ebooks" && Array.isArray(model.items))
    return model.items.length ? "nonempty" : "empty";
  if (model.kind === "collection" && Array.isArray(model.groups)) {
    const count = model.groups.reduce((n, g) => n + (g.rows?.length || 0), 0);
    if (count || model.posts?.length) return "nonempty";
    if (
      ["polls", "library", "my-library", "courses"].includes(model.section) &&
      !model.filters?.length &&
      model.groups.length
    )
      return "empty";
  }
  return "unknown";
}
export function isHiddenSection(record, now = Date.now()) {
  const age = now - (record?.at || 0);
  return record?.state === "empty" && age >= 0 && age < 24 * 3600_000;
}
