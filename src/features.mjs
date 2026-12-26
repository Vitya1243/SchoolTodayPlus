import { parseDocument, schema } from "./document.mjs";
import {
  SECTIONS,
  SCHOOL_ORIGIN,
  validateOwnPupil,
  messageModalPath,
} from "./policy.mjs";
import { AppError } from "./errors.mjs";
import * as cheerio from "cheerio";
import {
  MESSENGER_VERSION,
  messageThreadUrl,
  parseMessages,
  ownMessageSender,
  parseMessageOperation,
} from "./messages.mjs";
import { ADAPTER_VERSION } from "./version.mjs";
import { notificationItems, notificationsHistory } from "./notifications.mjs";
import { ebookListLink, parseEbooks, readEbookCatalogue } from "./ebooks.mjs";
import { parseOther } from "./other-view.mjs";
import { parseHomeworkAttachments } from "./homework-attachments.mjs";
import {
  parseDaybook,
  parsePerformance,
  parseProfile,
  parseProfileContacts,
} from "./student-view.mjs";
const secondaryPaths = new Set([
  ...SECTIONS.filter(
    (s) => !["daybook", "diary", "profile"].includes(s.id),
  ).map((s) => s.path),
  "/Course/Item",
  "/ClassWall/LoadMore",
]);
const wallReactionPath = "/api/MessageApi/ChangeWallMessageReaction";

function confirmedWallReaction(data, resource) {
  const nativeId = resource.definition.fields.find(
    (field) => field.name === "ID" && field.hidden,
  )?.value;
  const requested =
    typeof nativeId === "string" && nativeId.match(/^(\d+)_(\d+)$/);
  if (!requested || !Array.isArray(data) || !data.length || data.length > 2)
    return;
  const changes = [];
  for (const entry of data) {
    const match =
      typeof entry?.name === "string" && entry.name.match(/^(\d+)_(\d+)$/);
    const kind = entry?.id;
    if (
      !match ||
      match[1] !== requested[1] ||
      !(
        typeof kind === "number" ||
        (typeof kind === "string" && /^-?\d+$/.test(kind))
      ) ||
      !Number.isSafeInteger(Number(kind))
    )
      return;
    const slot = Number(match[2]);
    const added = Number(kind) === 1;
    if (
      !Number.isSafeInteger(slot) ||
      changes.some((change) => change.slot === slot) ||
      (added && match[2] !== requested[2])
    )
      return;
    changes.push({ slot, added });
  }
  if (!changes.some(({ slot }) => slot === Number(requested[2]))) return;
  if (changes.length === 2 && !changes.some(({ added }) => added)) return;
  return changes;
}

export class Features {
  constructor(sessions) {
    this.sessions = sessions;
  }
  async document(
    s,
    url,
    { force = false, wallReactionToken, messageOperation } = {},
  ) {
    const path = new URL(url, SCHOOL_ORIGIN).pathname;
    if (
      (path === "/Messages" || path === "/Messages/SendMessage") &&
      !s.client.ownSender &&
      new URL(url, SCHOOL_ORIGIN).searchParams.size
    ) {
      await this.messageIdentity(s);
    }
    if (messageModalPath.test(path) && !messageOperation)
      throw new AppError("unclassified-source-route", 409);
    s.client.registerRead(url);
    const r = await s.client.request(url);
    if (!r.contentType.includes("html"))
      throw new AppError("source-document-format-unexpected", 502);
    if (
      new URL(r.url).pathname === "/Notifications" &&
      r.text.includes("/api/Notifications/History")
    )
      return notificationsHistory(this, s);
    if (path === "/Messages" && !s.client.ownSender) {
      const own = ownMessageSender(r.text);
      if (!own) throw new AppError("own-message-sender-unresolved", 409);
      s.client.ownSender = own;
    }
    if (new URL(r.url).pathname === "/ElectronicLibrary") {
      const list = ebookListLink(r.text, r.url);
      if (list)
        return readEbookCatalogue(s.client, list, {
          resources: s.resources,
          ownPupil: s.client.ownPupil,
        });
    }
    if (messageModalPath.test(path)) {
      if (new URL(r.url).pathname !== path)
        throw new AppError("source-document-format-unexpected", 502);
      return parseMessageOperation(r.text, {
        url: r.url,
        resources: s.resources,
        ownPupil: s.client.ownPupil,
      });
    }
    const value = (
      new URL(r.url).pathname === "/Messages"
        ? parseMessages
        : new URL(r.url).pathname === "/ElectronicLibrary"
          ? parseEbooks
          : new URL(r.url).pathname === "/PupilDaybook"
            ? parseDaybook
            : new URL(r.url).pathname === "/Diary/PupilDiary"
              ? parsePerformance
              : new URL(r.url).pathname === "/Profile"
                ? parseProfile
                : new URL(r.url).pathname.startsWith("/ProfileModule/")
                  ? parseProfileContacts
                  : parseOther
    )(r.text, {
      url: r.url,
      resources: s.resources,
      ownPupil: s.client.ownPupil,
      wallReactionToken,
    });
    if (path === "/PupilTimesheet") {
      const requested = new URL(url, SCHOOL_ORIGIN).searchParams.get(
        "SchoolYearID",
      );
      const field = value.filters
        ?.flatMap((f) => f.fields || [])
        .find((f) => f.name === "SchoolYearID");
      const selected =
        field?.options?.find((o) => o.selected) || field?.options?.[0];
      if (requested && String(selected?.value) !== requested)
        throw new AppError("source-report-year-unexpected", 409);
    }
    // School Today auto-selects a lesson even on the course/chapter index.
    // Only an explicit item link needs its contents; never delay the index.
    return this.courseMaterial(s, value, { force });
  }
  async courseMaterial(s, value, { force = false } = {}) {
    if (
      value.kind === "course" &&
      value.materialId &&
      value.materialRequested
    ) {
      try {
        const material = await s.cache.load(
          "resource:" + value.materialId,
          () => this.document(s, s.resources.get(value.materialId).url),
          { force },
        );
        value.material = material.value;
        if (material.stale) value.materialStale = true;
      } catch (error) {
        if (error.status === 401) throw error;
        value.materialDenied = error.status === 403;
        value.materialUnavailable = true;
      }
    }
    return value;
  }
  async courseItem(s, resource, { force = false } = {}) {
    const id = resource.definition.outlineId;
    const outline = s.cache.entries.get(
      "resource:" + id + ":course-lazy-v1:other-v4",
    );
    if (
      force ||
      !outline ||
      Date.now() - outline.time >= s.cache.ttl ||
      outline.value.kind !== "course"
    )
      return this.document(s, resource.url, { force });
    return this.courseMaterial(s, {
      ...outline.value,
      materialId: resource.definition.materialId,
      materialRequested: true,
    });
  }
  async messageIdentity(s) {
    if (s.client.ownSender) return;
    s.client.registerRead("/Messages");
    const source = await s.client.request("/Messages");
    const own = ownMessageSender(source.text);
    if (!own) throw new AppError("own-message-sender-unresolved", 409);
    s.client.ownSender = own;
    await this.sessions.persist(s);
  }
  async json(s, url) {
    s.client.registerRead(url);
    const r = await s.client.request(url);
    if (!r.contentType.includes("json"))
      throw new AppError("source-json-format-unexpected", 502);
    let data;
    try {
      data = JSON.parse(r.text);
    } catch {
      throw new AppError("source-json-invalid", 502);
    }
    return data;
  }
  async section(s, id, { force = false, date, classId } = {}) {
    const section = SECTIONS.find((x) => x.id === id);
    if (!section) throw new AppError("section-not-found", 404);
    if (
      id !== "notifications" &&
      !["profile", "timetable", "diary"].includes(id) &&
      !(s.menu || []).some((x) => x.path === section.path)
    )
      throw new AppError("section-not-in-account-menu", 403);
    if (
      date &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date)
    )
      throw new AppError("invalid-calendar-date");
    const result = await s.cache.load(
      "section:" +
        id +
        (id === "daybook" ? ":homework-v2" : "") +
        (id === "ebooks" ? ":catalogue-v2" : "") +
        (id === "courses" ? ":cards-v1" : "") +
        (id === "messages" ? ":messenger-v" + MESSENGER_VERSION : "") +
        (id === "wall"
          ? ":profile-wall-v5"
          : id === "profile"
            ? ":profile-wall-v3"
            : "") +
        (!["daybook", "diary", "profile"].includes(id) ? ":other-v4" : "") +
        (date ? ":" + date : "") +
        (classId ? ":class:" + classId : ""),
      async () => {
        if (id === "timetable") {
          const [year, month, day] = (date || "").split("-");
          const filter = date
            ? "&date=" + encodeURIComponent(month + "." + day + "." + year)
            : "";
          const data = await this.json(
            s,
            "/api/TimetableApi/GetTimetableByPupil?pupilId=" +
              encodeURIComponent(s.client.ownPupil) +
              filter,
          );
          if (!Array.isArray(data.events))
            throw new AppError("timetable-schema-unexpected", 502);
          if (data.requirePayment)
            throw new AppError("timetable-access-restricted", 403);
          for (const item of data.events)
            if (
              Number.isSafeInteger(item.eventID) &&
              item.eventID > 0 &&
              Number.isSafeInteger(item.type) &&
              ![0, 3].includes(item.type)
            )
              item.detailsResourceId = s.resources.add(
                "/Timetable/LessonView?lessonID=" +
                  item.eventID +
                  "&lessonType=" +
                  item.type,
                {
                  kind: "read-page",
                  method: "POST",
                  title: "Деталі уроку",
                  definition: { adapter: "lesson-view" },
                },
              );
          return { kind: "timetable", title: section.title, ...data };
        }
        if (id === "calendar") {
          s.client.registerRead(section.path);
          const source = await s.client.request(section.path);
          const $ = cheerio.load(source.text);
          const options = $("select#class option").toArray();
          let classes = options.map((e) => ({
            id: $(e).attr("value"),
            name: $(e).text(),
          }));
          if (!options.length && $("select#class").length) {
            const endpoint = [
              "/api/CalendarApi/GetClasses",
              "/api/TimetableApi/GetClasses",
            ].find((path) => source.text.includes(path));
            if (endpoint) classes = await this.json(s, endpoint);
            if (
              !Array.isArray(classes) ||
              classes.some(
                (c) =>
                  !c ||
                  !/^-?\d+$/.test(String(c.id)) ||
                  typeof c.name !== "string",
              )
            )
              throw new AppError("calendar-class-schema-unexpected", 502);
          }
          const option =
            options.find((e) => $(e).is("[selected]")) || options[0];
          const selectedClassId =
            classId || (option ? $(option).attr("value") : classes[0]?.id);
          if (!/^-?\d+$/.test(String(selectedClassId ?? "")))
            throw new AppError("calendar-class-selector-unresolved", 409);
          if (!classes.some((c) => String(c.id) === String(selectedClassId)))
            throw new AppError("calendar-class-not-offered", 403);
          const events = await this.json(
            s,
            "/api/CalendarApi/GetCalendarByClass?classId=" +
              encodeURIComponent(selectedClassId) +
              "&showMyMeetings=false",
          );
          if (!Array.isArray(events))
            throw new AppError("calendar-schema-unexpected", 502);
          for (const event of events) {
            if (event.notes)
              event.noteDocument = parseDocument(event.notes, {
                url: source.url,
                resources: s.resources,
                ownPupil: s.client.ownPupil,
                interactive: false,
              });
            if (Number.isInteger(event.eventID) && event.eventID > 0)
              event.tasksResourceId = s.resources.add(
                "/api/CalendarApi/GetCalendarEventTasks?calendarId=" +
                  event.eventID,
                { kind: "json", title: "Завдання події" },
              );
          }
          return {
            kind: "calendar",
            title: section.title,
            events,
            classes: classes.map((c) => ({ id: String(c.id), name: c.name })),
            selectedClassId: String(selectedClassId),
          };
        }
        if (id === "workshops") {
          s.client.registerRead(section.path);
          const source = await s.client.request(section.path);
          if (!source.text.includes("/Workshops/GetWorkshopSelectList"))
            throw new AppError("workshop-list-contract-unresolved", 409);
          const response = await s.client.request(
            "/Workshops/GetWorkshopSelectList",
            {
              method: "POST",
              body: new URLSearchParams({
                pupilID: s.client.ownPupil,
              }).toString(),
              contentType: "application/x-www-form-urlencoded",
              readOnlyPost: true,
            },
          );
          let data;
          try {
            data = JSON.parse(response.text);
          } catch {
            throw new AppError("workshop-list-format-unexpected", 502);
          }
          if (!Array.isArray(data.workshopSelects))
            throw new AppError("workshop-list-schema-unexpected", 502);
          return {
            kind: "workshops",
            title: section.title,
            data,
            metadata: {
              schema: schema(data),
              editableInSource: data.isEditable === true,
            },
          };
        }
        if (id === "notifications") {
          const items = await this.json(s, "/api/Notifications/Recent");
          if (!Array.isArray(items))
            throw new AppError("notifications-schema-unexpected", 502);
          const navigation = notificationItems(items, s);
          const markAllReadActionId = s.resources.add(
            "/api/Notifications/MarkAllRead",
            {
              kind: "form",
              method: "POST",
              title: "Позначити всі сповіщення прочитаними",
              definition: {
                fields: [],
                buttons: [],
                enctype: "application/x-www-form-urlencoded",
              },
            },
          );
          const historyResourceId = s.resources.add("/Notifications", {
            title: "Історія сповіщень",
          });
          return {
            kind: "notifications",
            title: section.title,
            items,
            markAllReadActionId,
            historyResourceId,
            metadata: {
              itemCount: items.length,
              unsupportedNavigation: navigation.unsupported,
            },
          };
        }
        const value = await this.document(s, section.path);
        return ["daybook", "diary", "profile"].includes(id)
          ? value
          : { ...value, availabilityBasis: "section" };
      },
      { force },
    );
    const metadata = result.value.metadata || {
      schema: schema(
        ["timetable", "calendar"].includes(id)
          ? { events: result.value.events }
          : result.value.items,
      ),
    };
    s.capabilities[id] = {
      status:
        result.value.kind === "document"
          ? "document-received"
          : "read-verified",
      checkedAt: result.updatedAt,
      format: result.value.kind,
      metadata,
    };
    await this.sessions.persist(s);
    return { ...result, id };
  }
  async homeworkAttachments(s, id, { force = false } = {}) {
    const resource = s.resources.get(id);
    if (
      resource.kind !== "page" ||
      resource.method !== "GET" ||
      new URL(resource.url).pathname !== "/PupilLesson/HomeworkAnswer"
    )
      throw new AppError("not-homework-attachments", 403);
    const result = await s.cache.load(
      "homework-attachments:" + id,
      async () => {
        s.client.registerRead(resource.url);
        const reply = await s.client.request(resource.url);
        if (!reply.contentType.includes("html"))
          throw new AppError("source-document-format-unexpected", 502);
        return parseHomeworkAttachments(reply.text, {
          url: reply.url,
          resources: s.resources,
        });
      },
      { force },
    );
    await this.sessions.persist(s);
    return result;
  }
  async resource(s, id, { force = false } = {}) {
    const r = s.resources.get(id);
    if (["report", "report-job"].includes(r.kind)) {
      const result = await s.cache.load(
        "report:" + id,
        async () => {
          const reply = await s.client.request(r.url);
          let data;
          try {
            data = JSON.parse(reply.text);
          } catch {
            data = reply.text.trim();
          }
          if (r.kind === "report") {
            if (
              typeof data !== "string" ||
              !/^[A-Za-z0-9_-]{1,128}$/.test(data)
            )
              throw new AppError("source-report-response-unexpected", 502);
            const nextId = s.resources.add(
              "/Report/GetExportStatus?id=" + encodeURIComponent(data),
              {
                kind: "report-job",
                title: r.title,
                definition: {
                  pdf:
                    new URL(r.url).searchParams
                      .get("convertToPdf")
                      ?.toLowerCase() === "true",
                },
              },
            );
            return { kind: "report-progress", title: r.title, nextId };
          }
          if (
            !data ||
            typeof data !== "object" ||
            ![0, 1, 2].includes(Number(data.progressType))
          )
            throw new AppError("source-report-response-unexpected", 502);
          if (data.hasError) throw new AppError("source-report-failed", 502);
          const jobId = new URL(r.url).searchParams.get("id");
          const complete = Number(data.progressType) === 2;
          return {
            kind: "report-progress",
            title: r.title,
            percentage: Number.isFinite(data.percentage)
              ? Math.max(0, Math.min(100, data.percentage))
              : undefined,
            status:
              typeof data.statusText === "string"
                ? data.statusText.slice(0, 300)
                : "",
            ...(complete
              ? {
                  file: {
                    id: s.resources.add(
                      "/Report/GetReport?id=" + encodeURIComponent(jobId),
                      {
                        kind: "file",
                        title: r.definition?.pdf ? "Звіт.pdf" : "Звіт.docx",
                      },
                    ),
                    label: "Відкрити звіт",
                    filename: r.definition?.pdf ? "Звіт.pdf" : "Звіт.docx",
                    mediaType: r.definition?.pdf ? "pdf" : "file",
                    openFeedback: true,
                  },
                }
              : { nextId: id }),
          };
        },
        { force: r.kind === "report-job", allowStale: false },
      );
      await this.sessions.persist(s);
      return result;
    }
    if (r.kind === "file") throw new AppError("use-file-endpoint");
    if (r.method !== "GET" && r.kind !== "read-page")
      throw new AppError("write-confirmation-required", 409);
    const result = await s.cache.load(
      "resource:" +
        id +
        (["/PupilLesson/LessonView", "/PupilLesson/HomeworkAnswer"].includes(
          new URL(r.url).pathname,
        )
          ? ":lesson-content-v2"
          : "") +
        (new URL(r.url).pathname === "/Course/Item" ? ":course-lazy-v1" : "") +
        (new URL(r.url).pathname === "/PupilDaybook" ? ":homework-v2" : "") +
        (["/Messages", "/Messages/LoadMore"].includes(new URL(r.url).pathname)
          ? ":messenger-v" + MESSENGER_VERSION
          : "") +
        (["/ClassWall", "/ClassWall/LoadMore"].includes(new URL(r.url).pathname)
          ? ":profile-wall-v5"
          : new URL(r.url).pathname === "/Profile"
            ? ":profile-wall-v3"
            : "") +
        (secondaryPaths.has(new URL(r.url).pathname) ? ":other-v4" : ""),
      async () =>
        r.kind === "notification-page"
          ? await notificationsHistory(this, s, r.url)
          : r.kind === "read-page"
            ? await this.readPage(s, r)
            : r.kind === "json"
              ? {
                  kind: "records",
                  title: r.title,
                  data: await this.json(s, r.url),
                }
              : r.definition?.adapter === "course-item"
                ? this.courseItem(s, r, { force })
                : this.document(s, r.url, {
                    force,
                    wallReactionToken: r.definition?.wallReactionToken,
                    messageOperation: r.kind === "message-operation",
                  }),
      { force },
    );
    await this.sessions.persist(s);
    return {
      ...result,
      ...(result.value.materialStale
        ? { stale: true, warning: "upstream-unavailable" }
        : {}),
      resourceTitle: r.title,
    };
  }
  async readPage(s, r) {
    const response = await s.client.request(r.url, {
      method: "POST",
      body: "",
      readOnlyPost: true,
      contentType:
        r.definition?.adapter === "lesson-view"
          ? "application/json; charset=utf-8"
          : undefined,
    });
    if (!response.contentType.includes("html"))
      throw new AppError("source-document-format-unexpected", 502);
    if (r.definition?.adapter === "lesson-view")
      return parseDocument(response.text, {
        url: response.url,
        resources: s.resources,
        ownPupil: s.client.ownPupil,
      });
    return parseMessages(response.text, {
      url: response.url,
      resources: s.resources,
      ownPupil: s.client.ownPupil,
      context: r.definition.messageContext,
    });
  }
  async filter(s, id, values, { force = false, contextFilter } = {}) {
    const r = s.resources.get(id);
    if (r.kind !== "filter" || r.method !== "GET")
      throw new AppError("not-a-read-filter");
    const url = new URL(r.url);
    const reportYear = url.pathname === "/PupilTimesheet";
    if (reportYear)
      for (const key of [...url.searchParams.keys()])
        if (/^(?:classid|pupilid|schoolyearid)$/i.test(key))
          url.searchParams.delete(key);
    for (const f of r.definition.fields) {
      // Historical enrolments can have different pupil/class IDs. Let the
      // authenticated School Today account select its own enrolment for the
      // offered year; never carry an ID from a different year's form.
      if (reportYear && /^(?:classid|pupilid)$/i.test(f.name)) continue;
      if (["submit", "button"].includes(f.type)) continue;
      const value = f.hidden ? f.value : values[f.name];
      if (value === undefined) continue;
      url.searchParams.delete(f.name);
      const list = Array.isArray(value) ? value : [String(value)];
      if (f.options && list.some((v) => !f.options.some((o) => o.value === v)))
        throw new AppError("filter-value-not-offered", 403);
      for (const x of list) url.searchParams.append(f.name, x);
    }
    if (contextFilter && url.pathname === "/PupilDaybook") {
      const context = s.resources.get(contextFilter.resourceId);
      if (
        context.kind !== "filter" ||
        context.method !== "GET" ||
        new URL(context.url).pathname !== url.pathname
      )
        throw new AppError("not-a-read-filter");
      // Merge only selectors actually offered by the other native daybook
      // form. Term/class become part of the URL and therefore its cache key.
      for (const f of context.definition.fields) {
        if (
          !["ClassID", "SchoolPeriodID", "SchoolYearID"].includes(f.name) ||
          !f.options
        )
          continue;
        const value = contextFilter.values?.[f.name];
        if (
          typeof value !== "string" ||
          !f.options.some((o) => o.value === value && !o.disabled)
        )
          throw new AppError("filter-value-not-offered", 403);
        url.searchParams.set(f.name, value);
      }
    }
    if (r.definition.points) {
      const p = r.definition.points;
      const type = String(values.TimeTypeID ?? p.initialType);
      url.searchParams.set(
        "TimeID",
        type === p.initialType
          ? String(
              values.SelectedTimeID ?? url.searchParams.get("TimeID") ?? "",
            )
          : "",
      );
      if (p.customType !== undefined)
        url.searchParams.set("IsCustomPeriod", String(type === p.customType));
    }
    // School Today repeats senderID in a hidden field after recipientID.
    // Register the same GET as the composer, regardless of form field order.
    if (
      url.pathname === "/Messages" &&
      url.searchParams.size === 2 &&
      url.searchParams.has("senderID") &&
      url.searchParams.has("recipientID")
    ) {
      const sender = url.searchParams.get("senderID");
      const recipient = url.searchParams.get("recipientID");
      if (!/^\d+$/.test(sender) || !/^[1-9]\d*$/.test(recipient))
        throw new AppError("filter-value-not-offered", 403);
      url.search = new URL(messageThreadUrl(sender, recipient), url).search;
    }
    const navigationResourceId = s.resources.add(url.href, {
      kind: "page",
      title: "Вибрані дані",
    });
    const result = await this.resource(s, navigationResourceId, {
      // Week selectors are safe reads with their own complete URL cache key.
      // Revisit within the normal TTL without another source round trip.
      force:
        force ||
        !(
          reportYear ||
          (url.pathname === "/PupilDaybook" &&
            typeof values.WeekDay === "string" &&
            r.definition.fields.some((f) => f.name === "WeekDay" && f.options))
        ),
    });
    return { ...result, navigationResourceId };
  }
  confirmationCategory(resource, values) {
    const path = new URL(resource.url).pathname;
    if (
      [
        "/Messages/SendMessage",
        "/api/MessageApi/SendMessage",
        "/Messages/AddReaction",
        "/Messages/RemoveReaction",
        "/api/Notifications/MarkAllRead",
        "/api/Notifications/MarkRead",
        wallReactionPath,
      ].includes(path)
    )
      return "routine";
    if (messageModalPath.exec(path)?.[1] === "DeleteMessage")
      return "message-delete";
    if (
      messageModalPath.exec(path)?.[1] === "EditMessage" ||
      (path === "/PupilLesson/HomeworkAnswer" &&
        ![values.RemovedFiles].flat().some(Boolean)) ||
      (/^\/Persons\/EditPhoto\/\d+$/.test(path) &&
        resource.definition.fields.some(
          (f) => f.type === "file" && f.name === "croppedImage",
        ))
    )
      return "editable";
    if (
      (path === "/PupilLesson/HomeworkAnswer" &&
        [values.RemovedFiles].flat().some(Boolean)) ||
      (/^\/Persons\/EditPhoto\/\d+$/.test(path) &&
        resource.title === "Видалити фото профілю")
    )
      return "destructive";
    return "required";
  }
  async preview(s, id, values, files = [], button = {}) {
    for (const [key, pending] of s.pending)
      if (pending.expires < Date.now()) this.cancel(s, key);
    if (s.pending.size >= 3)
      throw new AppError("too-many-pending-actions", 429);
    const r = s.resources.get(id);
    if (/^\/Persons\/EditPhoto\/\d+$/.test(new URL(r.url).pathname))
      validateOwnPupil(new URL(r.url), s.client.ownPupil);
    if (r.kind !== "form" || r.method !== "POST")
      throw new AppError("unsupported-write-operation", 409);
    if (r.adapterVersion !== ADAPTER_VERSION)
      throw new AppError("source-form-outdated", 409);
    const allowed = new Set(
      r.definition.fields.filter((f) => !f.hidden).map((f) => f.name),
    );
    for (const name of Object.keys(values))
      if (!allowed.has(name)) throw new AppError("unknown-form-field");
    for (const f of files)
      if (
        !r.definition.fields.some(
          (field) =>
            !field.hidden && field.type === "file" && field.name === f.field,
        )
      )
        throw new AppError("unknown-upload-field");
    for (const f of r.definition.fields)
      if (
        f.type === "file" &&
        f.required &&
        !files.some((upload) => upload.field === f.name && upload.bytes.length)
      )
        throw new AppError("required-upload-missing");
    for (const [name, value] of Object.entries(values)) {
      const list = Array.isArray(value) ? value : [value];
      if (list.some((v) => !["string", "number", "boolean"].includes(typeof v)))
        throw new AppError("invalid-form-value");
      const options = r.definition.fields.find(
        (f) => !f.hidden && f.name === name,
      )?.options;
      if (
        options &&
        list.some((v) => !options.some((o) => o.value === String(v)))
      )
        throw new AppError("form-value-not-offered", 403);
    }
    const offered = r.definition.buttons.find(
      (b) => b.name === button.name && b.value === button.value,
    );
    if (r.definition.buttons.length && !offered)
      throw new AppError("unoffered-form-action");
    const key = crypto.randomUUID();
    s.pending.set(key, {
      resource: r,
      values,
      files,
      button: offered || null,
      expires: Date.now() + 120_000,
    });
    let title = r.title;
    if (new URL(r.url).pathname === "/Messages/SendMessage") {
      const recipient = r.definition.fields.find((f) =>
        /^recipientid$/i.test(f.name),
      );
      const target = recipient?.hidden
        ? recipient.value
        : values[recipient?.name];
      const conversation = [...s.resources.records.values()].find(
        (record) =>
          record.kind === "form" &&
          new URL(record.url).pathname === "/api/MessageApi/SendMessage" &&
          record.definition.fields.some(
            (f) =>
              /^recipientid$/i.test(f.name) && f.hidden && f.value === target,
          ),
      );
      if (conversation) title += " · " + conversation.title;
    }
    return {
      confirmationId: key,
      confirmationCategory: this.confirmationCategory(r, values),
      expiresInSeconds: 120,
      title:
        title +
        (offered?.label && offered.label !== r.title
          ? " · " + offered.label
          : ""),
      target: { method: r.method, path: new URL(r.url).pathname },
      fields: Object.entries(values).map(([name, value]) => {
        const f = r.definition.fields.find((f) => !f.hidden && f.name === name);
        const displayValue = f?.options
          ? (Array.isArray(value) ? value : [value])
              .map(
                (v) =>
                  f.options.find((o) => o.value === String(v))?.label ||
                  String(v),
              )
              .join(", ")
          : f?.type === "checkbox"
            ? value
              ? "Так"
              : "Ні"
            : undefined;
        return { name, value, label: f?.label, displayValue };
      }),
      files: files.map((f) => ({ name: f.name, size: f.bytes.length })),
      notice:
        "Це змінить дані School Today. Запит виконається лише після окремого підтвердження.",
    };
  }
  cancel(s, key) {
    const pending = s.pending.get(key);
    s.pending.delete(key);
    if (pending) {
      for (const f of pending.files) f.bytes.fill(0);
      for (const name of Object.keys(pending.values)) pending.values[name] = "";
    }
    return { cancelled: true };
  }
  async confirm(s, key) {
    const action = s.pending.get(key);
    if (!action || action.expires < Date.now()) {
      this.cancel(s, key);
      throw new AppError("confirmation-expired", 409);
    }
    if (action.laboratory) throw new AppError("admin-forbidden", 403);
    s.pending.delete(key);
    const { resource: r, values, files, button } = action;
    // Durable deployments must consume the confirmation before any upstream
    // write. A crash must never make a one-use confirmation replayable.
    await this.sessions.consumeConfirmation?.(s, key);
    const multipart =
      r.definition.enctype.includes("multipart") || files.length;
    const params = multipart ? new FormData() : new URLSearchParams();
    for (const f of r.definition.fields) {
      if (["submit", "button", "file"].includes(f.type)) continue;
      const v = f.hidden ? f.value : values[f.name];
      if (f.type === "checkbox" && !v) continue;
      if (f.type === "radio" && String(v) !== String(f.value)) continue;
      const list = f.joinValues
        ? [Array.isArray(v) ? v.join(f.joinValues) : (v ?? "")]
        : Array.isArray(v)
          ? v
          : [v ?? ""];
      for (const item of list) params.append(f.name, String(item));
    }
    if (button?.name) params.append(button.name, button.value);
    const indices = new Map();
    for (const f of files) {
      const index = indices.get(f.field) || 0;
      indices.set(f.field, index + 1);
      const indexed = r.definition.fields.find(
        (x) => x.name === f.field && x.type === "file",
      )?.indexedUpload;
      params.append(
        indexed ? f.field + "[" + index + "]" : f.field,
        new Blob([f.bytes], { type: f.mime }),
        f.name,
      );
    }
    try {
      if (/^\/Persons\/EditPhoto\/\d+$/.test(new URL(r.url).pathname))
        validateOwnPupil(new URL(r.url), s.client.ownPupil);
      const response = await s.client.request(r.url, {
        method: "POST",
        body: multipart ? params : params.toString(),
        contentType: multipart
          ? undefined
          : "application/x-www-form-urlencoded",
        writeConfirmed: true,
      });
      s.cache.clear();
      await this.sessions.persist(s);
      if (response.contentType.includes("html")) {
        const value = parseDocument(response.text, {
          url: response.url,
          resources: s.resources,
          ownPupil: s.client.ownPupil,
        });
        const refreshSource =
          /^\/Messages\/(?:SendMessage|AddReaction|RemoveReaction)$/.test(
            new URL(r.url).pathname,
          ) ||
          /^\/Persons\/EditPhoto\/\d+$/.test(new URL(r.url).pathname) ||
          new URL(r.url).pathname === wallReactionPath ||
          messageModalPath.test(new URL(r.url).pathname);
        if (refreshSource)
          return {
            completed: false,
            outcome: value.validationRejected
              ? "rejected"
              : "verification-required",
          };
        return {
          value,
          completed: value.validationAccepted === true,
          outcome: value.validationRejected
            ? "rejected"
            : value.validationAccepted
              ? "completed"
              : "verification-required",
          updatedAt: new Date().toISOString(),
        };
      }
      if (response.contentType.includes("json")) {
        const data = JSON.parse(response.text);
        if (data?.status === false)
          return { completed: false, outcome: "rejected" };
        if (new URL(r.url).pathname === wallReactionPath) {
          const wallReactionChanges = confirmedWallReaction(data, r);
          return wallReactionChanges
            ? { completed: true, outcome: "completed", wallReactionChanges }
            : { completed: false, outcome: "verification-required" };
        }
        return {
          completed: data.status === true,
          outcome: data.status === true ? "completed" : "verification-required",
        };
      }
      return { completed: false, outcome: "verification-required" };
    } catch (e) {
      s.cache.clear();
      if (e.code === "upstream-network-unavailable")
        throw new AppError("action-result-unknown", 502);
      throw e;
    } finally {
      for (const file of files) file.bytes.fill(0);
      for (const name of Object.keys(values)) values[name] = "";
    }
  }
}
