import * as cheerio from "cheerio";
import { AppError } from "./errors.mjs";
import { createHash } from "node:crypto";

export function attachmentInfo(raw, image = false) {
  const url = new URL(raw, "https://school-today.com");
  const identity = new URL(url);
  if (identity.hostname.endsWith(".blob.core.windows.net"))
    for (const key of [...identity.searchParams.keys()])
      if (
        /^(sig|sv|se|st|sp|sr|spr|sip|skoid|sktid|skt|ske|sks|skv)$/i.test(key)
      )
        identity.searchParams.delete(key);
  identity.hash = "";
  identity.searchParams.sort();
  let filename;
  try {
    filename = decodeURIComponent(url.pathname.split("/").at(-1));
  } catch {
    filename = "attachment";
  }
  filename =
    filename.replace(/[\x00-\x1f\x7f\\/]/g, "_").slice(0, 150) || "attachment";
  const extension = filename.match(/\.([a-z0-9]{1,8})$/i)?.[1].toLowerCase();
  return {
    cacheKey: createHash("sha256").update(identity.href).digest("hex"),
    filename,
    mediaType:
      image || /^(png|jpe?g|gif|webp|avif)$/.test(extension || "")
        ? "image"
        : extension === "pdf"
          ? "pdf"
          : "file",
  };
}

// Verified teacher-owned, read-only groups in HomeworkAnswer. The reply form,
// student uploads, hidden fields and scripts are deliberately never parsed.
export function parseHomeworkAttachments(html, { resources, url }) {
  const $ = cheerio.load(html),
    groups = $(".modal-body .outside-form");
  if (
    $('input[type="password"]').length &&
    $('form[action*="Account/Login"]').length
  )
    throw new AppError("session-expired", 401);
  if (
    !$(".modal-content").length ||
    !groups.find(".form-control[disabled]").length
  )
    throw new AppError("homework-attachments-schema-unexpected", 502);
  const files = [],
    seen = new Set();
  let unavailable = 0;
  const teacherGroups = groups.filter(
    (_, node) => !$(node).find("form,input,textarea").length,
  );
  for (const element of teacherGroups
    .find("img[src],a[href],audio[src],video[src],source[src]")
    .toArray()) {
    const node = $(element);
    if (node.closest("form,textarea,script").length) continue;
    const raw = node.attr("src") || node.attr("href");
    if (!raw?.trim() || raw.trim().startsWith("#")) continue;
    try {
      const absolute = new URL(raw, url);
      if (seen.has(absolute.href)) continue;
      seen.add(absolute.href);
      const info = attachmentInfo(absolute.href, element.tagName === "img");
      const label =
        node.attr("title") ||
        (element.tagName === "img" ? node.attr("alt") : node.text().trim()) ||
        (info.mediaType === "image"
          ? `Фото ${files.filter((f) => f.mediaType === "image").length + 1}`
          : info.filename);
      const id = resources.add(absolute.href, {
        kind: "file",
        title: info.filename,
      });
      files.push({
        type: "link",
        kind: "file",
        id,
        label: label.slice(0, 150),
        ...info,
      });
    } catch {
      unavailable++;
    }
  }
  return { kind: "homework-attachments", files, unavailable };
}
