import { inputMode } from "./input-mode.js";
import { el, button, icon } from "./ui.js";
import {
  getView,
  saveView,
  getAttachmentBlob,
  saveAttachmentBlob,
} from "./offline.js";
import { AttachmentTasks } from "./attachment-tasks.js";
import {
  fileKey,
  inlineAttachments,
  attachmentLabel,
  homeworkHasText,
  homeworkParts,
  homeworkAttachmentKey,
} from "./attachment-model.js";
import { openAttachmentGallery } from "./attachment-gallery.js";

const imageType = (type) =>
  /^image\/(png|jpeg|gif|webp|avif)(?:;|$)/i.test(type);
const pdfType = (type) => /^application\/pdf(?:;|$)/i.test(type);
const failureText = (e) =>
  ({
    "attachment-link-expired": "Посилання застаріло. Онови щоденник.",
    "attachment-unavailable":
      "Файл видалено або тимчасово недоступний у School Today.",
    "attachment-too-large": "Файл перевищує доступний розмір 40 МБ.",
    offline: "Для завантаження потрібен інтернет.",
    unsupported:
      "Частина вкладень має непідтримуване джерело й не може бути безпечно завантажена.",
  })[e?.code] || "Не вдалося отримати вкладення. Перевір з’єднання.";

const thumbnailEdge = 240;
const chatPreviewEdge = 960;

export async function makeThumbnail(
  blob,
  { nativeImages = false, edge = thumbnailEdge } = {},
) {
  if (
    !imageType(blob.type) &&
    !(nativeImages && /^image\/(?:heic|heif)$/i.test(blob.type))
  )
    throw { code: "not-image" };
  let source, url;
  try {
    if (typeof createImageBitmap === "function") {
      try {
        source = await createImageBitmap(blob, {
          resizeWidth: edge,
          resizeQuality: "high",
          imageOrientation: "from-image",
        });
      } catch {}
    }
    if (!source) {
      url = URL.createObjectURL(blob);
      source = new Image();
      source.decoding = "async";
      source.src = url;
      await source.decode();
    }
    const w = source.width || source.naturalWidth,
      h = source.height || source.naturalHeight,
      ratio = Math.min(edge / w, edge / h, 1),
      canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * ratio));
    canvas.height = Math.max(1, Math.round(h * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const small = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", edge === thumbnailEdge ? 0.78 : 0.9),
    );
    canvas.width = canvas.height = 1;
    if (!small) throw new Error("decode");
    return small;
  } finally {
    source?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}
export function createAttachments({
  api,
  getScope,
  online,
  showNextHomework = () => true,
}) {
  const input = inputMode(document);
  const tasks = new AttachmentTasks(),
    manifests = new Map(),
    records = new Map(),
    thumbs = new Map(),
    files = new Map(),
    pending = new Map();
  let generation = 0,
    metadataVersion = 0,
    viewer = null,
    warmTag = "",
    planVersion = 0,
    detailOpen = false;
  const active = (scope, epoch) => scope === getScope() && epoch === generation;
  const key = (file) => getScope() + "|" + fileKey(file);
  const allowed = (tag) =>
    tag === "image" ||
    (!!tag && tag === warmTag) ||
    (tag === "detail" && detailOpen) ||
    tag === "gallery" ||
    tag === "gallery-neighbor";
  function clear() {
    generation++;
    planVersion++;
    tasks.clear();
    viewer?.close();
    viewer = null;
    for (const e of files.values()) URL.revokeObjectURL(e.url);
    for (const url of thumbs.values()) URL.revokeObjectURL(url);
    files.clear();
    thumbs.clear();
    records.clear();
    manifests.clear();
    pending.clear();
    warmTag = "";
    metadataVersion = 0;
    detailOpen = false;
  }
  async function manifest(id, priority, tag) {
    const scope = getScope(),
      epoch = generation,
      k = scope + "|" + metadataVersion + "|" + id,
      cached = manifests.get(k);
    if (cached && Date.now() - cached.at < 120000) return cached.value;
    return tasks.run(
      "manifest:" + k,
      async () => {
        if (!active(scope, epoch)) throw { code: "account-changed" };
        const diskKey = "homework-attachments:" + id,
          disk = await getView(scope, diskKey).catch(() => null);
        let result = disk;
        if (
          online() &&
          (!disk ||
            metadataVersion ||
            Date.now() - Date.parse(disk.updatedAt || 0) > 120000)
        ) {
          result = await api(
            "/api/homework-attachments/" +
              encodeURIComponent(id) +
              (metadataVersion ? "?refresh=1" : ""),
            { background: priority < 90 },
          );
          if (active(scope, epoch))
            saveView(scope, diskKey, result).catch(() => {});
        }
        if (!result) throw { code: "offline" };
        if (!active(scope, epoch)) throw { code: "account-changed" };
        manifests.set(k, { at: Date.now(), value: result });
        while (manifests.size > 96)
          manifests.delete(manifests.keys().next().value);
        return result;
      },
      priority,
      tag,
    );
  }
  async function bytes(file, priority, tag) {
    const scope = getScope(),
      epoch = generation,
      k = key(file);
    return tasks.run(
      "bytes:" + k,
      async () => {
        let blob = await getAttachmentBlob(
          scope,
          "original",
          fileKey(file),
        ).catch(() => null);
        if (!active(scope, epoch)) throw { code: "account-changed" };
        if (!blob) {
          if (!online()) throw { code: "offline" };
          blob = await api(
            "/api/files/" + encodeURIComponent(file.id) + "?inline=1",
            { binary: true, background: priority < 90 },
          );
          if (active(scope, epoch))
            await saveAttachmentBlob(
              scope,
              "original",
              fileKey(file),
              blob,
            ).catch(() => {});
        }
        if (!active(scope, epoch)) throw { code: "account-changed" };
        return blob;
      },
      priority,
      tag,
    );
  }
  function thumbnailKey(file, edge) {
    const id = fileKey(file);
    return edge === thumbnailEdge ? id : "preview-" + edge + ":" + id;
  }
  function thumbnail(file, priority = 40, tag = warmTag, edge = thumbnailEdge) {
    const scope = getScope(),
      diskKey = thumbnailKey(file, edge),
      k = scope + "|" + diskKey,
      epoch = generation;
    if (thumbs.has(k)) return Promise.resolve(thumbs.get(k));
    const previous = pending.get(k);
    if (previous) {
      previous.priority = Math.max(priority, previous.priority);
      previous.tag = tag;
      tasks.promote("bytes:" + key(file), priority, tag);
      tasks.promote("decode:" + k, priority, tag);
      return previous.promise;
    }
    const job = { priority, tag };
    job.promise = (async () => {
      let small = await getAttachmentBlob(scope, "thumb", diskKey).catch(
        () => null,
      );
      if (!active(scope, epoch)) throw { code: "account-changed" };
      if (!small) {
        if (!allowed(job.tag)) throw { code: "attachment-job-superseded" };
        const blob = await bytes(file, job.priority, job.tag);
        if (!allowed(job.tag) || !active(scope, epoch))
          throw { code: "attachment-job-superseded" };
        small = await tasks.run(
          "decode:" + k,
          () => makeThumbnail(blob, { edge }),
          job.priority,
          job.tag,
        );
        if (active(scope, epoch))
          await saveAttachmentBlob(scope, "thumb", diskKey, small).catch(
            () => {},
          );
      }
      if (!active(scope, epoch)) throw { code: "account-changed" };
      const url = URL.createObjectURL(small);
      thumbs.set(k, url);
      while (thumbs.size > 96) {
        const old = thumbs.keys().next().value;
        URL.revokeObjectURL(thumbs.get(old));
        thumbs.delete(old);
      }
      return url;
    })().finally(() => {
      if (pending.get(k) === job) pending.delete(k);
    });
    pending.set(k, job);
    return job.promise;
  }
  function expireFile(k, url) {
    // Timer closures keep only identity strings, not evicted original blobs.
    setTimeout(() => {
      const cached = files.get(k);
      if (cached?.url === url && viewer?.dataset.url !== url) {
        URL.revokeObjectURL(url);
        files.delete(k);
      }
    }, 180000);
  }
  async function load(file, priority = 100, tag = "gallery") {
    const k = key(file),
      scope = getScope(),
      epoch = generation,
      cached = files.get(k);
    if (cached) {
      files.delete(k);
      files.set(k, cached);
      return cached;
    }
    const blob = await bytes(file, priority, tag);
    if (!active(scope, epoch)) throw { code: "account-changed" };
    if (files.has(k)) return files.get(k);
    const entry = { blob, url: URL.createObjectURL(blob), at: Date.now() };
    files.set(k, entry);
    while (
      files.size > 3 ||
      (files.size > 1 &&
        [...files.values()].reduce((n, e) => n + e.blob.size, 0) > 24000000)
    ) {
      const old = [...files.keys()].find(
        (id) => id !== k && files.get(id).url !== viewer?.dataset.url,
      );
      if (!old) break;
      URL.revokeObjectURL(files.get(old).url);
      files.delete(old);
    }
    expireFile(k, entry.url);
    return entry;
  }
  function save(entry, file) {
    const blob =
        imageType(entry.blob.type) || pdfType(entry.blob.type)
          ? entry.blob
          : new Blob([entry.blob], { type: "application/octet-stream" }),
      url = URL.createObjectURL(blob),
      a = el("a");
    a.href = url;
    a.download = file.filename || file.label || "attachment";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function gallery(record, file, options) {
    viewer?.close();
    const scope = getScope(),
      epoch = generation,
      photos = record.files.filter((f) => f.mediaType === "image");
    const dialog = openAttachmentGallery({
      photos,
      touch: input.touch(),
      index:
        record.index ?? photos.findIndex((f) => fileKey(f) === fileKey(file)),
      earlier: record.earlier,
      load,
      save,
      errorText: failureText,
      thumbnail: (f) =>
        options?.preview ||
        thumbs.get(scope + "|" + thumbnailKey(f, chatPreviewEdge)) ||
        thumbs.get(key(f)),
      presentation: options,
      active: () => active(scope, epoch),
      onClose: () => {
        if (viewer === dialog) {
          viewer = null;
          tasks.prune((j) => j.tag !== "gallery-neighbor");
        }
      },
    });
    viewer = dialog;
    return dialog;
  }
  function renderFile(
    file,
    record = { files: [file] },
    { chatPhoto = false, photoGallery } = {},
  ) {
    const root = el(
        "span",
        undefined,
        "homework-file" + (file.mediaType === "image" ? " homework-photo" : ""),
      ),
      control = button("", null, "homework-file-control"),
      status = el("span", "", "attachment-status");
    const scope = getScope(),
      epoch = generation;
    status.setAttribute("role", "status");
    control.dataset.read = "true";
    if (file.mediaType === "image") {
      const img = el("img");
      img.alt = file.label || "Фото";
      img.decoding = "async";
      img.hidden = true;
      if (chatPhoto) img.draggable = false;
      const edge = chatPhoto ? chatPreviewEdge : thumbnailEdge;
      control.append(icon("photo"), img);
      const show = (url) => {
        if (active(scope, epoch)) {
          if (img.src !== url) img.src = url;
          img.hidden = false;
          root.classList.add("photo-loaded");
          status.textContent = "";
        }
      };
      root.refreshThumbnail = () => {
        const url =
          thumbs.get(scope + "|" + thumbnailKey(file, edge)) ||
          thumbs.get(key(file));
        if (url) show(url);
      };
      root.refreshThumbnail();
      root.prepareThumbnail = (priority, tag) =>
        thumbnail(file, priority, tag, edge)
          .catch(async (error) => {
            if (
              !chatPhoto ||
              !active(scope, epoch) ||
              error.code === "attachment-job-superseded" ||
              !(await getAttachmentBlob(scope, "thumb", fileKey(file)).catch(
                () => null,
              ))
            )
              throw error;
            return thumbnail(file, priority, tag);
          })
          .then(show)
          .catch((e) => {
            if (
              active(scope, epoch) &&
              img.hidden &&
              e.code !== "attachment-job-superseded"
            )
              status.textContent = "Мініатюра недоступна";
          });
    } else control.append(icon("file"));
    control.append(
      el("span", file.label || file.filename || "Файл", "homework-file-label"),
    );
    control.setAttribute(
      "aria-label",
      (file.mediaType === "image"
        ? "Відкрити фото: "
        : "Відкрити або завантажити: ") +
        (file.label || file.filename || "Файл"),
    );
    control.addEventListener("keydown", (e) => e.stopPropagation());
    control.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!active(scope, epoch)) return;
      if (file.mediaType === "image") {
        gallery(photoGallery?.() ?? record, file);
        return;
      }
      let tab =
        file.mediaType === "pdf" ? window.open("about:blank", "_blank") : null;
      if (tab) tab.opener = null;
      if (tab && file.openFeedback) {
        try {
          tab.document.title = "SchoolToday+ — відкриття документа";
          const viewport = tab.document.createElement("meta");
          viewport.name = "viewport";
          viewport.content =
            "width=device-width,initial-scale=1,viewport-fit=cover";
          tab.document.head.append(viewport);
          const heading = tab.document.createElement("h1"),
            text = tab.document.createElement("p"),
            progress = tab.document.createElement("progress");
          heading.textContent = "Відкриваємо документ";
          text.textContent = "SchoolToday+ · PDF";
          heading.style.cssText =
            "font-size:22px;line-height:1.35;margin:0;text-align:center";
          text.style.cssText =
            "font-size:14px;opacity:.7;margin:0 0 12px;text-align:center";
          progress.style.cssText =
            "display:block;width:min(260px,75vw);height:8px;margin:0 auto";
          progress.setAttribute("aria-label", "Завантаження документа");
          tab.document.body.replaceChildren(heading, text, progress);
          const palette = getComputedStyle(document.documentElement);
          tab.document.body.style.background = palette.getPropertyValue("--bg");
          tab.document.body.style.color = palette.getPropertyValue("--ink");
          tab.document.body.style.fontFamily = "system-ui";
          tab.document.body.style.display = "grid";
          tab.document.body.style.placeContent = "center";
          tab.document.body.style.cssText +=
            ";min-height:100dvh;margin:0;padding:24px;box-sizing:border-box;gap:16px";
          progress.style.accentColor = palette.getPropertyValue("--blue");
          if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
            tab.document.body.animate?.([{ opacity: 0 }, { opacity: 1 }], {
              duration: 160,
              easing: "ease-out",
            });
        } catch {}
      }
      control.disabled = true;
      try {
        status.textContent = "Завантаження…";
        const entry = await load(file, 100, "gallery");
        if (
          !active(scope, epoch) ||
          !root.isConnected ||
          root.closest("[hidden]")
        ) {
          tab?.close();
          return;
        }
        status.textContent = "";
        if (pdfType(entry.blob.type)) {
          if (tab) {
            if (file.openFeedback)
              try {
                const text = tab.document.createElement("p"),
                  link = tab.document.createElement("a");
                text.textContent = "Документ готовий до перегляду.";
                link.textContent = "Відкрити PDF";
                link.href = entry.url;
                tab.document.body.replaceChildren(text, link);
              } catch {}
            tab.location.replace(entry.url);
          } else {
            const a = el("a", "Відкрити PDF");
            a.href = entry.url;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            status.append(a);
          }
        } else {
          tab?.close();
          save(entry, file);
        }
      } catch (error) {
        tab?.close();
        if (active(scope, epoch)) status.textContent = failureText(error);
      } finally {
        control.disabled = false;
      }
    });
    root.append(control, status);
    return root;
  }
  function recordFor(lesson, instance) {
    const k =
      getScope() +
      "|" +
      instance +
      "|" +
      (lesson.homeworkAttachments || []).join(",");
    let record = records.get(k);
    if (!record) {
      record = {
        key: k,
        ids: [...new Set(lesson.homeworkAttachments || [])],
        inline: inlineAttachments(lesson),
        files: inlineAttachments(lesson),
        subscribers: new Set(),
        at: 0,
        version: -1,
        error: null,
      };
      records.set(k, record);
      while (records.size > 96) records.delete(records.keys().next().value);
    }
    return record;
  }
  function notify(record) {
    for (const ref of record.subscribers) {
      const node = ref.deref();
      if (node) node.updateAttachments(record);
      else record.subscribers.delete(ref);
    }
  }
  async function prepare(record, priority, tag) {
    record.priority = priority;
    record.tag = tag;
    if (record.loading) {
      for (const id of record.ids)
        tasks.promote(
          "manifest:" + getScope() + "|" + metadataVersion + "|" + id,
          priority,
          tag,
        );
      return record.loading;
    }
    if (
      !record.error &&
      record.version === metadataVersion &&
      Date.now() - record.at < 120000
    ) {
      prepareThumbs(record, priority, tag);
      return;
    }
    if (
      record.error &&
      Date.now() - record.at < 15000 &&
      record.version === metadataVersion
    )
      return;
    const scope = getScope(),
      epoch = generation,
      version = metadataVersion;
    record.loading = (async () => {
      const results = await Promise.allSettled(
        record.ids.map((id) => manifest(id, priority, tag)),
      );
      if (!active(scope, epoch) || version !== metadataVersion) return;
      const seen = new Set(),
        items = [...record.inline];
      let error = null;
      for (const result of results) {
        if (result.status === "fulfilled") {
          items.push(...result.value.value.files);
          if (result.value.value.unavailable) error = { code: "unsupported" };
        } else if (result.reason?.code !== "attachment-job-superseded")
          error = result.reason;
        else throw result.reason;
      }
      record.files = items.filter((f) => {
        const k = fileKey(f);
        if (seen.has(k) || seen.has("id:" + f.id)) return false;
        seen.add(k);
        seen.add("id:" + f.id);
        return true;
      });
      record.error = error;
      record.at = Date.now();
      record.version = version;
      notify(record);
      prepareThumbs(record, priority, tag);
    })()
      .catch((e) => {
        if (active(scope, epoch) && e.code !== "attachment-job-superseded") {
          record.error = e;
          record.at = Date.now();
          notify(record);
        }
      })
      .finally(() => {
        record.loading = null;
        if (active(scope, epoch) && record.tag !== tag && allowed(record.tag))
          prepare(record, record.priority, record.tag).catch(() => {});
      });
    return record.loading;
  }
  function prepareThumbs(record, priority, tag) {
    if (!allowed(tag)) return;
    const scope = getScope(),
      epoch = generation;
    const update = () => {
      if (active(scope, epoch)) notify(record);
    };
    for (const file of record.files)
      if (file.mediaType === "image")
        thumbnail(file, Math.min(priority, 60), tag)
          .then(update)
          .catch((error) => {
            if (error?.code === "attachment-job-superseded")
              setTimeout(() => {
                if (active(scope, epoch) && allowed(tag))
                  thumbnail(file, Math.min(priority, 60), tag)
                    .then(update)
                    .catch(() => {});
              }, 0);
          });
  }
  function renderDiscovery(
    lesson,
    instance = "",
    { detail = false, open } = {},
  ) {
    const root = el(
      "div",
      undefined,
      "homework-attachments" +
        (detail ? " attachment-details" : " attachment-summary"),
    );
    root.hidden = true;
    const subscription = new WeakRef(root);
    let signature = "",
      record = recordFor(lesson, instance);
    root.dataset.attachmentKey = record.key + (detail ? "|detail" : "");
    root.updateAttachments = (r) => {
      if (r !== record) return;
      // Thumbnail completion updates its existing <img>, never replaces a
      // button under a finger or a keyboard focus while other photos arrive.
      const next =
        r.files
          .map((f) => [fileKey(f), f.id, f.label, f.mediaType].join(":"))
          .join("|") +
        ":" +
        (r.error?.code || "");
      root.hidden = !r.files.length && (!detail || !r.error);
      const block = root.closest(".homework-part,.lesson-homework");
      if (block && !homeworkHasText(lesson.homework))
        block.hidden = !r.files.length && !(detail && r.error);
      const split = block?.closest(".homework-split");
      if (split)
        split.hidden = [...split.children].every((part) => part.hidden);
      for (const node of root.querySelectorAll(".homework-photo"))
        node.refreshThumbnail?.();
      if (signature === next) return;
      signature = next;
      if (!detail) {
        root.replaceChildren();
        if (r.files.length) {
          const count = button(
            "",
            (e) => {
              e?.stopPropagation?.();
              open?.();
            },
            "attachment-count",
          );
          count.dataset.read = "true";
          count.append(icon("paperclip"), el("span", attachmentLabel(r.files)));
          root.append(count);
        }
        return;
      }
      const list = el("div", undefined, "homework-file-list attachment-grid");
      for (const file of r.files) {
        const node = renderFile(file, r);
        list.append(node);
        if (file.mediaType === "image") node.prepareThumbnail(85, "detail");
      }
      root.replaceChildren(list);
      if (r.error)
        root.append(el("p", failureText(r.error), "attachment-status"));
    };
    root.autoLoad = (priority = 85, tag = "detail") => {
      const latest = recordFor(lesson, instance);
      if (latest !== record) {
        record.subscribers.delete(subscription);
        record = latest;
        signature = "";
      }
      record.subscribers.add(subscription);
      root.updateAttachments(record);
      prepare(record, priority, tag).catch(() => {});
    };
    root.autoLoadSnapshot = () => root.updateAttachments(record);
    record.subscribers.add(subscription);
    root.updateAttachments(record);
    return root;
  }
  function mount(root, { detail = false } = {}) {
    if (detail) detailOpen = true;
    for (const node of root.querySelectorAll(".homework-attachments"))
      if (detail) node.autoLoad?.(85, "detail");
      else node.autoLoad?.(70, warmTag);
  }
  function planDays(days) {
    warmTag = "day:" + ++planVersion;
    const tag = warmTag;
    tasks.prune((j) => allowed(j.tag));
    for (const { date, lessons, priority = 40 } of days)
      for (const lesson of lessons || [])
        for (const part of homeworkParts(lesson, showNextHomework())) {
          const instance = homeworkAttachmentKey(part, date);
          prepare(recordFor(part, instance), priority, tag).catch(() => {});
        }
    return tag;
  }
  return {
    voice: (id, background) => bytes({ id }, background ? 45 : 100, "voice"),
    // Reuse the bounded thumbnail/singleflight/IndexedDB cache for book covers.
    image: async (file) => {
      try {
        return await thumbnail(file, 60, "image");
      } catch (error) {
        if (error.code !== "not-image") throw error;
        return (await load(file, 60, "image")).url;
      }
    },
    async warmWallPhotos(photos, isVisible) {
      if (!online() || navigator.connection?.saveData) return;
      const scope = getScope(),
        epoch = generation;
      // The same queue and cache serve the visible tiles and the gallery. A
      // click can promote the current read while only one warmup runs at a time.
      for (const photo of photos.slice(0, 3)) {
        if (!isVisible() || !active(scope, epoch)) return;
        await load(photo, 48, "wall-original").catch(() => {});
      }
    },
    renderFile,
    openImage: (file, files = [file], options) =>
      gallery({ files }, file, options),
    renderDiscovery,
    mount,
    planDays,
    clear,
    closeDetail: () => {
      detailOpen = false;
      tasks.prune((j) => j.tag !== "detail");
    },
    background: (key, work, priority, tag) =>
      tasks.run("background:" + getScope() + "|" + key, work, priority, tag),
    isCurrent: (tag) => tag === warmTag,
    pause: () => {
      warmTag = "";
      planVersion++;
      tasks.prune(
        (j) =>
          j.tag === "gallery" ||
          j.tag === "gallery-neighbor" ||
          j.tag === "image" ||
          j.tag === "detail" ||
          j.tag === "wall-original",
      );
    },
    refresh: () => {
      metadataVersion++;
      manifests.clear();
      for (const record of records.values()) {
        record.error = null;
        record.at = 0;
      }
    },
  };
}
