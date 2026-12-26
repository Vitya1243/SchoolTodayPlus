import { courseCards, courseMode } from "./course-cards.mjs";
import { Cache } from "./cache.mjs";
import { lessonContent } from "./lesson-content.mjs";
import * as cheerio from "cheerio";
import { createHash, randomUUID } from "node:crypto";
import { AppError } from "./errors.mjs";
import { SCHOOL_ORIGIN } from "./policy.mjs";
import { parseDocument } from "./document.mjs";
import { parseLessonEditor } from "./laboratory.mjs";
const fail = (code, status = 409) => {
  throw new AppError(code, status);
};
const plain = (q) => q.text().replace(/\s+/g, " ").trim();
const number = (v) => /^[1-9]\d*$/.test(v || "");
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const url = (v) => new URL(v, SCHOOL_ORIGIN);
const courseKey = (u) =>
  [...u.searchParams].find(([k]) => k.toLowerCase() === "courseid")?.[1];
const editable = ["Name", "DescriptionString", "Homework"];
const comparable = (v) =>
  Object.fromEntries(
    editable.map((k) => [
      k,
      k === "Name"
        ? v[k].trim()
        : cheerio.load(v[k], null, false).html().trim(),
    ]),
  );
function values(v) {
  if (
    !v ||
    Object.keys(v).some((k) => !editable.includes(k)) ||
    editable.some((k) => typeof v[k] !== "string" || v[k].length > 200000) ||
    !v.Name.trim() ||
    v.Name.length > 500
  )
    fail("invalid-form-value", 400);
  return Object.fromEntries(editable.map((k) => [k, v[k]]));
}
export function parseDeleteForm(html, id) {
  const $ = cheerio.load(html),
    form = $("form");
  if (form.length !== 1 || (form.attr("method") || "").toLowerCase() !== "post")
    fail("laboratory-contract-unrecognized");
  const action = url(form.attr("action") || "");
  if (
    action.origin !== SCHOOL_ORIGIN ||
    action.pathname !== "/Course/LessonDelete/" + id ||
    action.search
  )
    fail("laboratory-contract-unrecognized");
  const fields = form.find("[name]");
  if (fields.length !== 3) fail("laboratory-contract-unrecognized");
  const v = {};
  for (const key of ["ID", "IsValid", "__RequestVerificationToken"]) {
    if (fields.filter(`[name="${key}"]`).length !== 1)
      fail("laboratory-contract-unrecognized");
    v[key] = fields.filter(`[name="${key}"]`).val();
  }
  if (
    v.ID !== id ||
    !/^true$/i.test(v.IsValid) ||
    !v.__RequestVerificationToken
  )
    fail("laboratory-contract-unrecognized");
  return { action: action.pathname, values: v };
}

export class LaboratoryWorkspace {
  constructor(sessions, features, laboratory) {
    Object.assign(this, { sessions, features, laboratory });
    this.catalogCaches = new WeakMap();
  }
  async authorize(s) {
    return this.laboratory.authorize(s);
  }
  async storage(s, action = "list", record) {
    if (!this.sessions.laboratoryState)
      fail("laboratory-storage-unavailable", 503);
    return this.sessions.laboratoryState(s, action, record);
  }
  async catalog(s, { fresh = true, preferences = true } = {}) {
    await this.authorize(s);
    if (!(s.menu || []).some((m) => m.path === "/Course"))
      fail("section-not-in-account-menu", 403);
    let cache = this.catalogCaches.get(s.resources);
    if (!cache)
      this.catalogCaches.set(
        s.resources,
        (cache = new Cache({ ttl: 30_000, max: 1 })),
      );
    const loaded = await cache.load(
      "catalog",
      async () => {
        s.client.registerRead("/Course");
        const response = await s.client.request("/Course"),
          $ = cheerio.load(response.text),
          courses = new Map();
        const cards = courseCards($, $.root());
        if (cards)
          return cards.map(({ key, url, label, mode, details }) => ({
            id: s.resources.add(url.href, { title: label }),
            stableKey: digest(["laboratory-course-v1", key]),
            label,
            mode,
            details,
          }));
        for (const a of $("a[href]").toArray()) {
          let u;
          try {
            u = url($(a).attr("href"));
          } catch {
            continue;
          }
          const key = courseKey(u);
          if (
            u.origin !== SCHOOL_ORIGIN ||
            u.pathname !== "/Course/Item" ||
            !number(key) ||
            u.searchParams.has("itemId")
          )
            continue;
          const label = plain($(a));
          if (!label) continue;
          const row = $(a).closest("tr"),
            cells = row
              .children("td")
              .toArray()
              .map((e) => plain($(e)));
          const mode = courseMode(cells.slice(1));
          const id = s.resources.add(u.href, { title: label });
          courses.set(key, {
            id,
            stableKey: digest(["laboratory-course-v1", key]),
            label,
            mode,
            details: cells
              .slice(1)
              .filter((x) => x && courseMode([x]) === "unknown")
              .slice(0, 3),
          });
        }
        return [...courses.values()];
      },
      { force: fresh, allowStale: false },
    );
    await this.authorize(s);
    await this.sessions.persist(s);
    const state =
      preferences && this.sessions.laboratoryPreferences
        ? await this.sessions.laboratoryPreferences(s)
        : { pinned: [], recent: [] };
    return { courses: loaded.value, preferences: state };
  }
  async courseState(s, data) {
    await this.authorize(s);
    if (
      !data ||
      Object.keys(data).some((k) => !["resourceId", "action"].includes(k)) ||
      !["pin", "unpin", "visit"].includes(data.action)
    )
      fail("invalid-laboratory-preference", 400);
    const r = s.resources.get(data.resourceId),
      u = url(r.url),
      key = courseKey(u);
    if (
      r.kind !== "page" ||
      r.method !== "GET" ||
      u.origin !== SCHOOL_ORIGIN ||
      u.pathname !== "/Course/Item" ||
      !number(key)
    )
      fail("laboratory-course-not-offered", 403);
    if (!this.sessions.laboratoryPreferences)
      fail("laboratory-storage-unavailable", 503);
    const preferences = await this.sessions.laboratoryPreferences(s, {
      key: digest(["laboratory-course-v1", key]),
      action: data.action,
    });
    return { preferences };
  }
  async course(s, resourceId, { fresh = true } = {}) {
    const r = s.resources.get(resourceId),
      u = url(r.url),
      key = courseKey(u);
    if (
      u.origin !== SCHOOL_ORIGIN ||
      u.pathname !== "/Course/Item" ||
      !number(key)
    )
      fail("laboratory-course-not-offered", 403);
    const catalog = await this.catalog(s, { fresh, preferences: false });
    const found = catalog.courses.find(
      (c) => courseKey(url(s.resources.get(c.id).url)) === key,
    );
    if (!found) fail("laboratory-course-not-offered", 403);
    return { ...found, key, url: s.resources.get(found.id).url };
  }
  async outline(s, resourceId, { fresh = true } = {}) {
    await this.authorize(s);
    const course = await this.course(s, resourceId, { fresh });
    const readURL = !fresh ? s.resources.get(resourceId).url : course.url;
    let response = await s.client.request(readURL),
      $ = cheerio.load(response.text);
    const wantedChapter = url(s.resources.get(resourceId).url).searchParams.get(
      "chapterId",
    );
    if (wantedChapter) {
      const offered = $("a[href]")
        .toArray()
        .map((a) => {
          try {
            return url($(a).attr("href"));
          } catch {
            return null;
          }
        })
        .find(
          (u) =>
            u?.origin === SCHOOL_ORIGIN &&
            u.pathname === "/Course/Item" &&
            courseKey(u) === course.key &&
            u.searchParams.get("chapterId") === wantedChapter &&
            !u.searchParams.has("itemId"),
        );
      if (!offered) fail("laboratory-chapter-not-offered", 403);
      if (fresh) {
        s.client.registerRead(offered.href);
        response = await s.client.request(offered.href);
        $ = cheerio.load(response.text);
      }
    }
    const selectedLink = $(".divChapterButton.active a[href]")
      .first()
      .attr("href");
    let selectedChapter = wantedChapter;
    if (selectedLink) {
      try {
        selectedChapter = url(selectedLink).searchParams.get("chapterId");
      } catch {}
    }
    if (wantedChapter && selectedChapter !== wantedChapter)
      fail("laboratory-object-mismatch", 403);
    const chapters = new Map(),
      lessons = [],
      records = await this.storage(s);
    for (const a of $(".content-wrapper a[href],main a[href]").toArray()) {
      let u;
      try {
        u = url($(a).attr("href"));
      } catch {
        continue;
      }
      if (
        u.origin !== SCHOOL_ORIGIN ||
        u.pathname !== "/Course/Item" ||
        courseKey(u) !== course.key
      )
        continue;
      const chapter = u.searchParams.get("chapterId"),
        item = u.searchParams.get("itemId"),
        label = plain($(a));
      if (!number(chapter) || !label) continue;
      if (!chapters.has(chapter))
        chapters.set(chapter, { label: "Розділ", id: null, lessons: [] });
      const group = chapters.get(chapter);
      if (!item) {
        group.label = label;
        group.id = s.resources.add(u.href, { title: label });
      } else if (
        number(item) &&
        ["0", "1"].includes(u.searchParams.get("itemType"))
      ) {
        const lesson = u.searchParams.get("itemType") === "0",
          id = s.resources.add(u.href, {
            title: label,
            definition: { adapter: "course-item" },
          });
        const entry = {
          id,
          label,
          lesson,
          owned:
            lesson &&
            records.some(
              (r) =>
                r.lessonId === item &&
                r.courseId === course.key &&
                r.chapterId === chapter &&
                r.status === "verified",
            ),
        };
        if (!group.lessons.some((l) => l.id === id)) group.lessons.push(entry);
        lessons.push({ id, item, chapter, url: u.href, label, lesson });
      }
    }
    await this.authorize(s);
    await this.sessions.persist(s);
    return {
      course: {
        id: course.id,
        stableKey: course.stableKey,
        label: course.label,
        mode: course.mode,
      },
      chapters: [...chapters.entries()].map(([chapterId, g]) => ({
        ...g,
        loaded:
          chapterId === selectedChapter ||
          (!selectedChapter && g.lessons.length > 0),
        canCreate: !!g.id && course.mode === "edit-all",
      })),
      _lessons: lessons,
      _course: course,
    };
  }
  async outlineView(s, id, { fresh = false } = {}) {
    const { _lessons, _course, ...view } = await this.outline(s, id, { fresh });
    return view;
  }
  async resolve(s, id, options) {
    const t = this.laboratory.target(s, id),
      outline = await this.outline(s, id, options),
      item = outline._lessons.find(
        (l) => l.item === t.id && l.url === t.url && l.lesson,
      );
    if (!item) fail("laboratory-lesson-not-offered", 403);
    return { t, outline, item };
  }
  async material(s, id, { visual = true, fresh = false } = {}) {
    let t,
      outline,
      canEdit = true;
    const native = url(s.resources.get(id).url);
    if (native.searchParams.get("itemType") === "1") {
      outline = await this.outline(s, id, { fresh });
      const item = outline._lessons.find((l) => l.id === id && !l.lesson);
      if (!item) fail("laboratory-lesson-not-offered", 403);
      t = { id: item.item, title: item.label };
      canEdit = false;
    } else ({ t, outline } = await this.resolve(s, id, { fresh }));
    const path =
      (canEdit
        ? "/Course/LessonViewPartial?id="
        : "/Course/TestViewPartial?id=") + t.id;
    s.client.registerRead(path);
    const r = await s.client.request(path);
    const content = canEdit ? lessonContent(r.text, s.resources, r.url) : null;
    const parse = (html) =>
      parseDocument(html, {
        url: r.url,
        resources: s.resources,
        ownPupil: s.client.ownPupil,
        interactive: false,
      });
    // The public legacy document remains complete. Older running PWA bundles
    // must never mistake an attachments-only model for the lesson itself.
    const document = parse(r.text);
    const attachments = content
      ? parse(
          "<main>" +
            (cheerio.load(r.text)("#TabFiles").html() || "") +
            "</main>",
        )
      : null;
    const owned = (await this.storage(s)).some(
      (r) =>
        r.lessonId === t.id &&
        r.courseId === outline._course.key &&
        r.status === "verified",
    );
    await this.authorize(s);
    await this.sessions.persist(s);
    return {
      resourceId: id,
      title: t.title,
      document,
      content: visual ? content : null,
      attachments,
      owned,
      canEdit,
      course: outline.course,
      parentId: outline.chapters.find((c) => c.lessons.some((l) => l.id === id))
        ?.id,
    };
  }
  async newForm(s, id) {
    const r = s.resources.get(id),
      u = url(r.url);
    if (
      u.searchParams.has("itemId") ||
      !number(u.searchParams.get("chapterId"))
    )
      fail("laboratory-chapter-not-offered", 403);
    const outline = await this.outline(s, id),
      chapter = outline.chapters.find((c) => c.id === id);
    if (!chapter || !chapter.canCreate)
      fail("laboratory-course-permission-required", 403);
    const chapterId = u.searchParams.get("chapterId");
    const response = await s.client.request(
      "/Course/LessonEditPartial?id=0&chapterID=" + chapterId,
      { courseChapter: chapterId, redirect: false },
    );
    const editor = parseLessonEditor(response.text, "0");
    if (
      editor.values.DisciplineCourseChapterID !== chapterId ||
      editor.files.length ||
      editable.some((k) => editor.values[k])
    )
      fail("laboratory-contract-unrecognized");
    return { editor, outline, chapter, chapterId };
  }
  async newView(s, id) {
    await this.authorize(s);
    const { editor, outline, chapter } = await this.newForm(s, id);
    return {
      resourceId: id,
      title: "Новий урок",
      revision: editor.revision,
      values: { Name: "", DescriptionString: "", Homework: "" },
      files: [],
      creating: true,
      chapter: chapter.label,
      course: outline.course,
    };
  }
  async pending(s, p) {
    for (const [id, item] of s.pending)
      if (item.expires < Date.now()) this.features.cancel(s, id);
    if (s.pending.size >= 3) fail("too-many-pending-actions", 429);
    const id = randomUUID();
    s.pending.set(id, {
      ...p,
      laboratory: true,
      files: [],
      removed: [],
      expires: Date.now() + 120000,
    });
    await this.sessions.persist(s);
    return {
      confirmationId: id,
      title: p.values.Name || p.title,
      values: p.values,
      files: [],
      removed: [],
      operation: p.operation,
    };
  }
  async createPreview(s, data) {
    await this.authorize(s);
    if (data.permissionConfirmed !== true)
      fail("laboratory-object-permission-required", 403);
    const { editor, outline, chapterId } = await this.newForm(
      s,
      data.resourceId,
    );
    if (editor.revision !== data.revision) fail("laboratory-source-changed");
    return this.pending(s, {
      operation: "create",
      resourceId: data.resourceId,
      revision: editor.revision,
      values: values(data.values),
      courseId: outline._course.key,
      chapterId,
    });
  }
  async owned(s, id, outline) {
    if (outline._course.mode !== "edit-all")
      fail("laboratory-course-permission-required", 403);
    const record = (await this.storage(s)).find(
      (r) =>
        r.lessonId === id &&
        r.courseId === outline._course.key &&
        r.status === "verified",
    );
    if (!record) fail("laboratory-delete-not-owned", 403);
    return record;
  }
  async deletion(s, t) {
    const r = await s.client.request("/Course/LessonDelete/" + t.id, {
      courseDeleteId: t.id,
      redirect: false,
    });
    return parseDeleteForm(r.text, t.id);
  }
  async deletePreview(s, data) {
    await this.authorize(s);
    if (data.permissionConfirmed !== true)
      fail("laboratory-object-permission-required", 403);
    const { t, outline } = await this.resolve(s, data.resourceId);
    const record = await this.owned(s, t.id, outline),
      editor = await this.laboratory.read(s, t);
    if (editor.revision !== data.revision) fail("laboratory-source-changed");
    await this.deletion(s, t);
    return this.pending(s, {
      operation: "delete",
      resourceId: data.resourceId,
      revision: editor.revision,
      values: {},
      title: editor.values.Name,
      recordId: record.id,
    });
  }
  async confirm(s, data) {
    await this.authorize(s);
    if (data.confirm !== true) fail("explicit-confirmation-required", 400);
    const p = s.pending.get(data.confirmationId);
    if (
      !p?.laboratory ||
      !["create", "delete"].includes(p.operation) ||
      p.expires < Date.now()
    )
      fail("confirmation-expired");
    s.pending.delete(data.confirmationId);
    let posted = false,
      postReturned = false,
      record;
    try {
      await this.sessions.consumeConfirmation?.(s, data.confirmationId);
      if (p.operation === "create") {
        const { editor, outline, chapterId } = await this.newForm(
          s,
          p.resourceId,
        );
        if (
          editor.revision !== p.revision ||
          outline._course.key !== p.courseId ||
          chapterId !== p.chapterId
        )
          fail("laboratory-source-changed");
        record = {
          id: randomUUID(),
          status: "creating",
          courseId: p.courseId,
          chapterId,
          courseUrl: outline._course.url,
          chapterUrl: s.resources.get(p.resourceId).url,
          name: p.values.Name,
          valueDigest: digest(comparable(p.values)),
          createdAt: new Date().toISOString(),
          beforeIds: outline._lessons
            .filter((l) => l.lesson)
            .map((l) => l.item),
        };
        await this.storage(s, "put", record);
        await this.authorize(s);
        const params = new URLSearchParams({ ...editor.values, ...p.values });
        posted = true;
        const result = await s.client.request("/Course/LessonEditPartial", {
          method: "POST",
          body: params.toString(),
          contentType: "application/x-www-form-urlencoded",
          writeConfirmed: true,
          redirect: false,
        });
        postReturned = true;
        const $ = cheerio.load(result.text),
          id = $("#UpdatedID");
        if (
          $('form [name="IsValid"]').length === 1 &&
          /^false$/i.test($('form [name="IsValid"]').val() || "")
        ) {
          await this.storage(s, "put", { ...record, status: "rejected" });
          return {
            completed: false,
            outcome: "rejected",
            operation: "create",
            code: "laboratory-source-rejected",
          };
        }
        if (
          id.length !== 1 ||
          !number(id.val()) ||
          record.beforeIds.includes(id.val())
        )
          return { completed: false, outcome: "unknown", operation: "create" };
        record = { ...record, lessonId: id.val(), status: "unverified" };
        await this.storage(s, "put", record);
        const verified = await this.verifyCreated(s, record, p.resourceId);
        return { ...verified, operation: "create" };
      }
      const { t, outline } = await this.resolve(s, p.resourceId);
      record = await this.owned(s, t.id, outline);
      if (record.id !== p.recordId) fail("laboratory-delete-not-owned", 403);
      const e = await this.laboratory.read(s, t);
      if (e.revision !== p.revision) fail("laboratory-source-changed");
      const form = await this.deletion(s, t);
      await this.authorize(s);
      await this.storage(s, "put", {
        ...record,
        status: "deleting",
        expectedStatus: "verified",
      });
      posted = true;
      await s.client.request(form.action, {
        method: "POST",
        body: new URLSearchParams(form.values).toString(),
        contentType: "application/x-www-form-urlencoded",
        writeConfirmed: true,
        redirect: false,
      });
      postReturned = true;
      return {
        ...(await this.verifyDeleted(s, record, p.resourceId)),
        operation: "delete",
      };
    } catch (error) {
      if (!posted) throw error;
      if (!postReturned && [403, 404].includes(error.status)) {
        if (record)
          await this.storage(s, "put", {
            ...record,
            status: p.operation === "delete" ? "verified" : "rejected",
          });
        throw error;
      }
      return {
        completed: false,
        outcome: "unknown",
        operation: p.operation,
        operationId: record?.id,
      };
    } finally {
      s.cache.clear();
      await this.sessions.persist(s);
    }
  }
  async verifyCreated(s, record, resourceId) {
    const outline = await this.outline(s, resourceId),
      item = outline._lessons.find(
        (l) =>
          l.item === record.lessonId &&
          l.chapter === record.chapterId &&
          l.lesson,
      );
    if (!item || record.beforeIds.includes(item.item))
      return {
        completed: false,
        outcome: "verification-required",
        operationId: record.id,
      };
    const t = this.laboratory.target(s, item.id),
      editor = await this.laboratory.read(s, t);
    if (digest(comparable(editor.values)) !== record.valueDigest)
      return {
        completed: false,
        outcome: "verification-required",
        operationId: record.id,
      };
    await this.storage(s, "put", {
      ...record,
      status: "verified",
      beforeIds: [],
    });
    return {
      completed: true,
      outcome: "verified",
      lesson: { ...this.laboratory.view(t, editor), owned: true },
    };
  }
  async verifyDeleted(s, record, resourceId) {
    const outline = await this.outline(s, resourceId);
    if (outline._lessons.some((l) => l.lesson && l.item === record.lessonId))
      return {
        completed: false,
        outcome: "verification-required",
        operationId: record.id,
      };
    let missing = false;
    try {
      await s.client.request(
        "/Course/LessonEditPartial?id=" + record.lessonId,
        { courseEditor: true, redirect: false },
      );
    } catch (e) {
      if (e.code === "source-not-found") missing = true;
      else throw e;
    }
    if (!missing)
      return {
        completed: false,
        outcome: "verification-required",
        operationId: record.id,
      };
    await this.storage(s, "put", { ...record, status: "deleted" });
    return { completed: true, outcome: "verified", deleted: true };
  }
  async recover(s) {
    await this.authorize(s);
    const out = [];
    for (const r of (await this.storage(s))
      .filter((r) => ["creating", "unverified", "deleting"].includes(r.status))
      .slice(-10)) {
      if (!r.lessonId) {
        out.push({
          name: r.name,
          status: "unknown",
          notice:
            "Відповідь створення не підтверджена. Перевірте курс; запис не повторюється.",
        });
        continue;
      }
      const handle = s.resources.add(r.chapterUrl || r.courseUrl, {
        title: "Курс",
      });
      try {
        const v =
          r.status === "deleting"
            ? await this.verifyDeleted(s, r, handle)
            : await this.verifyCreated(s, r, handle);
        out.push({
          name: r.name,
          status: v.completed ? "verified" : "unknown",
          ...v,
        });
      } catch (e) {
        out.push({ name: r.name, status: "unknown", code: e.code });
      }
    }
    return { operations: out };
  }
  async agenda(s) {
    await this.authorize(s);
    const result = await this.features.section(s, "daybook", { force: true }),
      model = result.value;
    if (model.kind !== "daybook") fail("laboratory-agenda-unavailable", 502);
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Kyiv",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    let days = [...model.days],
      partial = false;
    // Follow only the next native, offered week selector; never invent a date.
    const current = model.weeks?.find((w) => w.value === model.selectedWeek),
      next = model.weeks?.find(
        (w) => !w.disabled && current && w.date > current.date,
      );
    if (next && model.weekFilter?.id) {
      try {
        const data = await this.features.filter(
          s,
          model.weekFilter.id,
          { WeekDay: next.value },
          { force: true },
        );
        if (data.value.kind === "daybook") days.push(...data.value.days);
        else partial = true;
      } catch {
        partial = true;
      }
    }
    const upcoming = days
      .filter((d) => d.date && d.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 14)
      .map((d) => ({
        date: d.date,
        label: d.label,
        lessons: d.lessons.map((l) => ({
          subject: l.subject,
          number: l.number,
          start: l.start,
          end: l.end,
          teacher: l.teacher,
          topic: l.topic,
          homework: l.homework,
          assignments: l.homeworkAssignments?.map((a) => ({
            direction: a.direction,
            document: a.homework,
          })),
          details: l.details,
        })),
      }));
    await this.authorize(s);
    await this.sessions.persist(s);
    return {
      today,
      days: upcoming,
      partial,
      timezone: "Europe/Kyiv",
      source: "Щоденник School Today",
    };
  }
}
