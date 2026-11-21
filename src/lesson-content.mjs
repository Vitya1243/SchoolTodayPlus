import { attachmentInfo } from "./homework-attachments.mjs";
import * as cheerio from "cheerio";
import { SCHOOL_ORIGIN } from "./policy.mjs";
import { externalFileUrl } from "./files.mjs";
// Only URLs already present in this authorized material can become opaque assets.
// Never accept a client URL or teach the file proxy an additional origin/route.
export function lessonAssets(html, resources, base = SCHOOL_ORIGIN, depth = 0) {
  const $ = cheerio.load(html, null, false),
    assets = [];
  for (const e of $("img[src],video[src],audio[src],source[src]").toArray()) {
    const raw = $(e).attr("src");
    try {
      const u = new URL(raw, base);
      if (u.protocol !== "https:" || u.username || u.password) continue;
      if (u.origin !== SCHOOL_ORIGIN && !externalFileUrl(u)) continue;
      const id = resources.add(u.href, { kind: "file", title: "Медіа уроку" });
      assets.push({
        source: raw,
        id,
        kind: "file",
        ...attachmentInfo(u.href, e.name === "img"),
      });
    } catch {
      /* Unclassified School Today paths stay unavailable. */
    }
  }
  if (depth < 3)
    for (const e of $("iframe[srcdoc]").toArray())
      assets.push(
        ...lessonAssets($(e).attr("srcdoc"), resources, base, depth + 1),
      );
  return assets;
}
export function lessonContent(html, resources, base) {
  const $ = cheerio.load(html),
    body = $("#descriptionContent");
  if (body.length !== 1) return null;
  const description = body.html() || "",
    homework = $("#TabHomework").children("div").first().html() || "";
  return {
    description,
    homework,
    assets: lessonAssets(description + homework, resources, base),
    links: lessonLinks(description + homework, resources, base),
  };
}

export function lessonLinks(html, resources, base = SCHOOL_ORIGIN, depth = 0) {
  const $ = cheerio.load(html, null, false),
    links = [];
  for (const e of $("a[href]").toArray()) {
    const source = $(e).attr("href");
    if (!source || source.startsWith("#")) continue;
    try {
      const u = new URL(source, base);
      if (u.protocol !== "https:" || u.username || u.password) continue;
      if (u.origin !== SCHOOL_ORIGIN && !externalFileUrl(u)) continue;
      const kind =
        externalFileUrl(u) ||
        $(e).is("[download],.app-file,.app-photo,.app-video") ||
        /\.(?:pdf|docx?|xlsx?|pptx?|zip|png|jpe?g|webp|mp[34]|wav)(?:\?|$)/i.test(
          u.href,
        )
          ? "file"
          : "page";
      const label = $(e).text().trim() || "Матеріал";
      links.push({
        source,
        id: resources.add(u.href, { kind, title: label }),
        kind,
        label,
        ...(kind === "file" ? attachmentInfo(u.href) : {}),
      });
    } catch {}
  }
  if (depth < 3)
    for (const e of $("iframe[srcdoc]").toArray())
      links.push(
        ...lessonLinks($(e).attr("srcdoc"), resources, base, depth + 1),
      );
  return links;
}
