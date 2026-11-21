import { lessonAssets, lessonLinks } from "./lesson-content.mjs";
import * as cheerio from "cheerio";
import { parse } from "acorn";
import { createHash, randomUUID } from "node:crypto";
import { AppError } from "./errors.mjs";
import { SCHOOL_ORIGIN } from "./policy.mjs";
import { readAttachment, externalFileUrl } from "./files.mjs";
import { readOwnRecord } from "./own-record.mjs";

const fields = [
  "ID",
  "IsValid",
  "DisciplineCourseChapterID",
  "DescriptionString",
  "Name",
  "Homework",
  "DisciplineCourseTestClassID",
  "DisciplineCourseTestHomeworkID",
  "RemovedFiles",
  "__RequestVerificationToken",
];
const editable = ["Name", "DescriptionString", "Homework"];
const fail = (code = "laboratory-contract-unrecognized", status = 409) => {
  throw new AppError(code, status);
};
const hash = (value) =>
  createHash("sha256")
    .update(
      typeof value === "string" || Buffer.isBuffer(value)
        ? value
        : JSON.stringify(value),
    )
    .digest("hex");
const text = (html) => {
  const $ = cheerio.load(html);
  $("script,style,noscript,template").remove();
  return $.root().text().replace(/\s+/g, " ").trim();
};
// Read literal metadata only. Never execute upstream scripts, including myArray.push.
export function lessonFiles($) {
  const files = [];
  let declared = 0;
  function literal(n) {
    if (n?.type === "Literal") return n.value;
    if (n?.type === "ObjectExpression")
      return Object.fromEntries(
        n.properties.map((p) => {
          if (p.type !== "Property" || p.computed) fail();
          return [p.key.name ?? p.key.value, literal(p.value)];
        }),
      );
    fail();
  }
  for (const e of $("script:not([src])").toArray()) {
    let ast;
    try {
      ast = parse($(e).text(), { ecmaVersion: "latest" });
    } catch {
      fail();
    }
    function walk(n) {
      if (!n || typeof n !== "object") return;
      if (n.type === "VariableDeclarator" && n.id?.name === "myArray") {
        if (n.init?.type !== "ArrayExpression") fail();
        declared++;
        files.push(...n.init.elements.map(literal));
      }
      if (
        n.type === "CallExpression" &&
        n.callee?.object?.name === "myArray" &&
        n.callee?.property?.name === "push"
      )
        files.push(...n.arguments.map(literal));
      for (const v of Object.values(n))
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") walk(v);
    }
    walk(ast);
  }
  if (declared !== 1) fail();
  const ids = new Set();
  return files.map((f) => {
    const id = String(f.id ?? "");
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(id) ||
      ids.has(id) ||
      typeof f.path !== "string" ||
      typeof f.name !== "string"
    )
      fail();
    ids.add(id);
    const url = new URL(f.path, SCHOOL_ORIGIN);
    if (!externalFileUrl(url)) fail("laboratory-file-origin-unrecognized");
    return { id, name: f.name, url: url.href };
  });
}
export function parseLessonEditor(html, id) {
  const $ = cheerio.load(html);
  const form = $("form").filter(
    (_, e) => $(e).find('[name="ID"]').val() === id,
  );
  if (
    form.length !== 1 ||
    (form.attr("method") || "").toLowerCase() !== "post" ||
    form.find("[name]").length !== fields.length
  )
    fail();
  const action = new URL(
    form.attr("action") || "/Course/LessonEditPartial",
    SCHOOL_ORIGIN,
  );
  if (
    action.origin !== SCHOOL_ORIGIN ||
    action.pathname !== "/Course/LessonEditPartial" ||
    action.search
  )
    fail();
  if (
    form
      .find(".validation-summary-errors li,.field-validation-error")
      .toArray()
      .some((e) => $(e).text().trim())
  )
    fail("laboratory-source-rejected");
  const values = {};
  for (const name of fields) {
    const input = form.find(`[name="${name}"]`);
    if (input.length !== 1) fail();
    values[name] = String(input.val() ?? "");
  }
  if (
    values.ID !== id ||
    !values.__RequestVerificationToken ||
    !/^true$/i.test(values.IsValid) ||
    !/^[1-9]\d*$/.test(values.DisciplineCourseChapterID) ||
    values.RemovedFiles
  )
    fail();
  // Current native forms populate these hidden POST fields only on Save.
  // Read the inert editor sources too, so a name/file edit preserves content
  // and the revision detects changes to the actual description/homework.
  for (const [name, selector, html] of [
    ["Name", "#NameEditor", false],
    ["DescriptionString", ".descriptionEditor", true],
    ["Homework", "#HomeworkEditor", false],
  ]) {
    const source = $(selector);
    if (source.length > 1) fail();
    if (!source.length) continue; // Historical forms carry their values directly.
    const value = String(
      html ? (source.html()?.trim() ?? "") : (source.val() ?? ""),
    );
    if (values[name] && values[name] !== value) fail();
    values[name] = value;
  }
  const files = lessonFiles($);
  const semantic = { ...values };
  delete semantic.__RequestVerificationToken;
  return { values, files, revision: hash({ values: semantic, files }) };
}
export class Laboratory {
  constructor(sessions, features) {
    this.sessions = sessions;
    this.features = features;
  }
  async authorize(s) {
    if (s?.revoked) fail("local-session-revoked", 401);
    if (!s?.authenticated) fail("school-session-required", 401);
    await this.sessions.checkAccess?.(s);
  }
  target(s, resourceId) {
    const r = s.resources.get(resourceId),
      u = new URL(r.url);
    if (
      r.definition?.adapter !== "course-item" ||
      u.pathname !== "/Course/Item" ||
      u.searchParams.get("itemType") !== "0" ||
      !/^[1-9]\d*$/.test(u.searchParams.get("itemId") || "")
    )
      fail("laboratory-lesson-not-offered", 403);
    return {
      resourceId,
      id: u.searchParams.get("itemId"),
      url: u.href,
      title: r.title,
    };
  }
  async read(s, t) {
    // Refresh the catalogue relationship before touching the editor.
    const r = await s.client.request(t.url);
    const $ = cheerio.load(r.text);
    const links = $("a[href]")
      .toArray()
      .filter((e) => {
        const u = new URL($(e).attr("href"), SCHOOL_ORIGIN),
          wanted = new URL(t.url);
        return (
          u.origin === SCHOOL_ORIGIN &&
          u.pathname === wanted.pathname &&
          ["courseID", "chapterId", "itemId", "itemType"].every(
            (k) => u.searchParams.get(k) === wanted.searchParams.get(k),
          )
        );
      });
    if (links.length !== 1) fail("laboratory-lesson-not-offered", 403);
    const response = await s.client.request(
      "/Course/LessonEditPartial?id=" + t.id,
      { courseEditor: true, redirect: false },
    );
    const editor = parseLessonEditor(response.text, t.id);
    const chapter = new URL(t.url).searchParams.get("chapterId");
    if (chapter !== editor.values.DisciplineCourseChapterID)
      fail("laboratory-object-mismatch", 403);
    return editor;
  }
  view(t, e) {
    return {
      resourceId: t.resourceId,
      title: e.values.Name,
      revision: e.revision,
      values: Object.fromEntries(editable.map((k) => [k, e.values[k]])),
      files: e.files.map(({ id, name }) => ({ id, name })),
    };
  }
  async browse(s, resourceId) {
    await this.authorize(s);
    let result;
    if (resourceId) {
      const u = new URL(s.resources.get(resourceId).url);
      if (u.pathname !== "/Course/Item")
        fail("laboratory-course-not-offered", 403);
      result = await this.features.resource(s, resourceId, { force: true });
    } else result = await this.features.section(s, "courses", { force: true });
    const offered = [];
    const visit = (n) => {
      if (!n || typeof n !== "object") return;
      if (n.id && s.resources.records.has(n.id)) {
        const r = s.resources.get(n.id),
          u = new URL(r.url);
        if (u.pathname === "/Course/Item")
          offered.push({
            id: n.id,
            label: n.label || r.title || "Курс",
            lesson:
              r.definition?.adapter === "course-item" &&
              u.searchParams.get("itemType") === "0",
          });
      }
      for (const v of Object.values(n))
        if (Array.isArray(v)) v.forEach(visit);
        else if (v && typeof v === "object") visit(v);
    };
    visit(result.value);
    await this.sessions.persist(s);
    return { items: [...new Map(offered.map((i) => [i.id, i])).values()] };
  }
  async ownRecord(s) {
    await this.authorize(s);
    const value = await readOwnRecord(s.client);
    await this.authorize(s);
    return value;
  }
  async open(s, resourceId) {
    await this.authorize(s);
    const t = this.target(s, resourceId);
    const e = await this.read(s, t),
      assets = lessonAssets(
        e.values.DescriptionString + e.values.Homework,
        s.resources,
      );
    const links = lessonLinks(
      e.values.DescriptionString + e.values.Homework,
      s.resources,
    );
    await this.authorize(s);
    await this.sessions.persist(s);
    return { ...this.view(t, e), assets, links };
  }
  async preview(s, data, files = []) {
    await this.authorize(s);
    if (data.permissionConfirmed !== true)
      fail("laboratory-object-permission-required", 403);
    const t = this.target(s, data.resourceId),
      e = await this.read(s, t);
    if (e.revision !== data.revision) fail("laboratory-source-changed");
    if (
      Object.keys(data.values || {}).some((k) => !editable.includes(k)) ||
      editable.some(
        (k) =>
          typeof data.values?.[k] !== "string" ||
          data.values[k].length > 200000,
      ) ||
      !data.values.Name.trim()
    )
      fail("invalid-form-value");
    const removed = data.removedFiles || [];
    if (
      !Array.isArray(removed) ||
      new Set(removed).size !== removed.length ||
      removed.some((id) => !e.files.some((f) => f.id === id))
    )
      fail("laboratory-file-not-offered", 403);
    // V1 deliberately implements the experimentally verified single TXT upload.
    if (
      files.length > 1 ||
      files.some(
        (f) =>
          f.field !== "file" ||
          !/\.txt$/i.test(f.name) ||
          f.bytes.length > 1000000 ||
          !f.bytes.length,
      )
    )
      fail("laboratory-upload-unsupported", 415);
    for (const [key, p] of s.pending)
      if (p.expires < Date.now()) this.features.cancel(s, key);
    if (s.pending.size >= 3) fail("too-many-pending-actions", 429);
    const key = randomUUID();
    s.pending.set(key, {
      laboratory: true,
      target: t,
      revision: e.revision,
      values: { ...data.values },
      removed: [...removed],
      files: files.map((f) => ({ ...f, bytes: Buffer.from(f.bytes) })),
      expires: Date.now() + 120000,
    });
    await this.sessions.persist(s);
    return {
      confirmationId: key,
      title: e.values.Name,
      values: data.values,
      removed: e.files.filter((f) => removed.includes(f.id)).map((f) => f.name),
      files: files.map((f) => f.name),
    };
  }
  async confirm(s, data) {
    await this.authorize(s);
    if (data.confirm !== true) fail("explicit-confirmation-required");
    const p = s.pending.get(data.confirmationId);
    if (!p?.laboratory || p.expires < Date.now()) fail("confirmation-expired");
    s.pending.delete(data.confirmationId);
    // Durable capability is consumed before the first possible POST, including on errors.
    let posted = false,
      postReturned = false;
    try {
      await this.sessions.consumeConfirmation?.(s, data.confirmationId);
      const e = await this.read(s, p.target);
      if (e.revision !== p.revision) fail("laboratory-source-changed");
      const params = new FormData();
      for (const [k, v] of Object.entries({
        ...e.values,
        ...p.values,
        RemovedFiles: p.removed.join(","),
      }))
        params.append(k, v);
      p.files.forEach((f, i) =>
        params.append(
          `file[${i}]`,
          new Blob([f.bytes], { type: f.mime }),
          f.name,
        ),
      );
      await this.authorize(s);
      posted = true;
      await s.client.request("/Course/LessonEditPartial", {
        method: "POST",
        body: params,
        writeConfirmed: true,
        redirect: false,
      });
      postReturned = true;
      s.cache.clear();
      const after = await this.read(s, p.target);
      s.client.registerRead("/Course/LessonViewPartial?id=" + p.target.id);
      const normal = await s.client.request(
        "/Course/LessonViewPartial?id=" + p.target.id,
      );
      const visible = text(normal.text),
        $ = cheerio.load(normal.text);
      $("script,style,noscript,template").remove();
      const linked = new Set(
        $("a[href]")
          .toArray()
          .map((a) => new URL($(a).attr("href"), SCHOOL_ORIGIN).href),
      );
      let verified = editable.every((k) => after.values[k] === p.values[k]);
      verified &&= [
        "ID",
        "DisciplineCourseChapterID",
        "DisciplineCourseTestClassID",
        "DisciplineCourseTestHomeworkID",
      ].every((k) => after.values[k] === e.values[k]);
      const outline = await s.client.request(p.target.url),
        o = cheerio.load(outline.text);
      const name = o("a[href]")
        .toArray()
        .filter((a) => {
          const u = new URL(o(a).attr("href"), SCHOOL_ORIGIN);
          return (
            u.origin === SCHOOL_ORIGIN &&
            u.pathname === "/Course/Item" &&
            u.searchParams.get("itemId") === p.target.id
          );
        })
        .some((a) => o(a).text().trim() === p.values.Name.trim());
      verified &&= name;
      for (const k of ["DescriptionString", "Homework"]) {
        const next = text(p.values[k]),
          old = text(e.values[k]);
        verified &&= next
          ? visible.includes(next)
          : !old || !visible.includes(old);
      }
      verified &&= e.files
        .filter((f) => !p.removed.includes(f.id))
        .every(
          (f) => after.files.some((a) => a.id === f.id) && linked.has(f.url),
        );
      verified &&= p.removed.every(
        (id) =>
          !after.files.some((f) => f.id === id) &&
          !linked.has(e.files.find((f) => f.id === id).url),
      );
      const added = after.files.filter(
        (f) => !e.files.some((old) => old.id === f.id),
      );
      verified &&= added.length === p.files.length;
      for (const [i, f] of p.files.entries()) {
        const found = added[i];
        if (!found || found.name !== f.name || !linked.has(found.url)) {
          verified = false;
          continue;
        }
        const bytes = await readAttachment(s.client, {
          url: found.url,
          external: true,
        });
        verified &&= hash(bytes.bytes) === hash(f.bytes);
      }
      return {
        completed: verified,
        outcome: verified ? "verified" : "verification-required",
        lesson: this.view(p.target, after),
      };
    } catch (error) {
      if (posted && !postReturned && [403, 404].includes(error.status))
        throw error;
      if (posted)
        return {
          completed: false,
          outcome: "unknown",
          notice:
            "Результат запису невідомий. Перечитайте урок; не повторюйте запис автоматично.",
        };
      throw error;
    } finally {
      s.cache.clear();
      for (const f of p.files) f.bytes.fill(0);
      await this.sessions.persist(s);
    }
  }
}
