export const fileKey = (file) => file.cacheKey || file.id;
const legacyHomeworkModels = new WeakMap();
export function legacyHomework(model) {
  if (model.homeworkSchema === 2 || !model.source) return false;
  if (!legacyHomeworkModels.has(model)) {
    const walk = (node) =>
      node.type === "text"
        ? /Домашнє\s+завдання\s+на\s+майбутнє/i.test(node.value || "")
        : (node.children || []).some(walk);
    legacyHomeworkModels.set(model, (model.source.tree || []).some(walk));
  }
  return legacyHomeworkModels.get(model);
}
export function homeworkParts(lesson, showNext = true) {
  return (
    lesson.homeworkAssignments || [
      {
        direction: "current",
        homework: lesson.homework,
        homeworkAttachments: lesson.homeworkAttachments,
        homeworkRef: lesson.homeworkRef,
      },
    ]
  )
    .filter((part) => showNext || part.direction === "current")
    .map((part) => ({ ...lesson, ...part }));
}
export function homeworkAttachmentKey(part, date) {
  return (
    (part.homeworkRef?.key ||
      (date || part.homeworkRef?.date) +
        ":" +
        part.key +
        (part.direction && part.direction !== "current"
          ? ":" + part.direction
          : "")) +
    ":" +
    (part.homeworkRef?.version || "")
  );
}
export function inlineAttachments(lesson) {
  const result = [],
    seen = new Set();
  const walk = (node) => {
    if (
      node.type === "image" ||
      (node.type === "link" && node.kind === "file")
    ) {
      const file = {
        ...node,
        kind: "file",
        mediaType: node.type === "image" ? "image" : node.mediaType || "file",
        label: node.label || node.alt || node.filename || "Фото",
      };
      const key = fileKey(file);
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(file);
      }
      return;
    }
    for (const child of node.children || []) walk(child);
  };
  for (const node of lesson.homework?.tree || []) walk(node);
  return result;
}
export function homeworkHasText(doc) {
  const meaningful = (node) =>
    node.type === "text"
      ? !!node.value?.trim()
      : node.type === "link"
        ? node.kind !== "file"
        : node.type === "image"
          ? false
          : node.type === "media"
            ? true
            : (node.children || []).some(meaningful);
  return (doc?.tree || []).some(meaningful);
}
export function attachmentLabel(files) {
  const n = files.length,
    photos = files.every((f) => f.mediaType === "image");
  const mod = n % 100,
    last = n % 10;
  return (
    n +
    " " +
    (photos
      ? mod >= 11 && mod <= 14
        ? "фотографій"
        : last === 1
          ? "фотографія"
          : last >= 2 && last <= 4
            ? "фотографії"
            : "фотографій"
      : mod >= 11 && mod <= 14
        ? "вкладень"
        : last === 1
          ? "вкладення"
          : last >= 2 && last <= 4
            ? "вкладення"
            : "вкладень")
  );
}
