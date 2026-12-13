import { dragSpring } from "./drag-physics.js";
import { bindDismissDrag } from "./dismiss-drag.js";
import { el, button, icon } from "./ui.js";

export function openAttachmentGallery({
  photos,
  index,
  load,
  save,
  thumbnail,
  active,
  onClose,
  touch = false,
  presentation,
  earlier,
  errorText = () => "Не вдалося завантажити фото. Перевір з’єднання.",
}) {
  const dialog = el(
      "dialog",
      undefined,
      "attachment-viewer attachment-gallery",
    ),
    header = el("div", undefined, "attachment-viewer-header"),
    counter = el("strong", undefined, "gallery-counter"),
    scroller = el("div", undefined, "gallery-scroller");
  dialog.setAttribute(
    "aria-label",
    presentation?.label || "Перегляд фотографій",
  );
  counter.setAttribute("aria-live", "polite");
  const zoom = button("", () => toggleZoom(), "icon-button"),
    download = button(
      "Зберегти",
      async () => {
        const at = current;
        try {
          const photo = photoAt(at);
          const entry = prepared.get(at) || (await load(photo, 100, "gallery"));
          if (alive()) save(entry, photo);
        } catch {
          status.textContent = "Не вдалося завантажити оригінал.";
        }
      },
      "text-button",
    ),
    close = button("", () => closeViewer(), "icon-button");
  zoom.append(icon("zoom"));
  zoom.setAttribute("aria-label", "Збільшити фото");
  zoom.setAttribute("aria-pressed", "false");
  close.append(icon("close"));
  close.setAttribute("aria-label", "Закрити фото");
  close.autofocus = !touch;
  if (touch) {
    dialog.autofocus = true;
  }
  const steps = [-1, 1].map((direction) => {
    const control = button(
      "",
      () => step(direction),
      "icon-button gallery-step",
    );
    control.setAttribute(
      "aria-label",
      direction < 0 ? "Попереднє фото" : "Наступне фото",
    );
    control.append(icon("next"));
    return control;
  });
  header.append(
    counter,
    ...steps,
    zoom,
    ...(presentation?.controls ?? [download]),
    close,
  );
  if (presentation) {
    dialog.classList.add("profile-photo-viewer");
    counter.classList.add("profile-photo-counter");
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeViewer();
    });
  }
  let transition;
  function animatePhoto(closing) {
    const origin = presentation?.origin;
    if (
      !origin?.isConnected ||
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !scroller.animate
    )
      return null;
    const from = origin.getBoundingClientRect();
    const to = scroller.getBoundingClientRect();
    if (!from.width || !to.width || !to.height) return null;
    const delta = {
      transform: `translate(${from.x + from.width / 2 - (to.x + to.width / 2)}px, ${from.y + from.height / 2 - (to.y + to.height / 2)}px) scale(${from.width / Math.min(to.width, to.height)})`,
      opacity: 0.5,
    };
    const full = { transform: "none", opacity: 1 };
    transition?.cancel();
    transition = scroller.animate(closing ? [full, delta] : [delta, full], {
      duration: closing ? 170 : 240,
      easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
      fill: closing ? "forwards" : "none",
    });
    return transition;
  }
  function closeViewer() {
    if (dialog.dataset.closing) return;
    if (zoomed) resetZoom();
    const animation = animatePhoto(true);
    if (!animation) return dialog.close();
    dialog.dataset.closing = "true";
    animation.finished.then(() => dialog.close()).catch(() => {});
  }
  const status = el("p", "", "attachment-status gallery-status");
  status.setAttribute("role", "status");
  const earlierButton =
    earlier && button("Попередні фото", () => loadEarlier(), "text-button");
  if (earlierButton) {
    earlierButton.hidden = true;
    header.insertBefore(earlierButton, zoom);
  }
  // Older pages get negative indexes. Existing photo loads, zoom and the
  // selection keep their identity when more of the conversation is discovered.
  let first = 0,
    current = Math.max(0, Math.min(index, photos.length - 1)),
    closed = false,
    raf = null,
    zoomed = false,
    preloadVersion = 0,
    loadingEarlier = false,
    attemptedEarlier;
  const photoAt = (at) => photos[at - first],
    last = () => first + photos.length - 1,
    scrollOffset = (at) => (at - first) * scroller.clientWidth;
  const prepared = new Map(),
    preparing = new Map(),
    pages = new Map();
  const smallGallery = !earlier && photos.length <= 10;
  const limits = { count: 12, bytes: 64_000_000, pixels: 40_000_000 };
  const alive = () => !closed && active();
  let dragAnimation = null,
    dragVersion = 0,
    dragBase = 0,
    dragBaseX = 0,
    dragOpacity = 1;
  function clearDrag() {
    scroller.style.transform = "";
    header.style.opacity = "";
    status.style.opacity = "";
    dialog.style.removeProperty("--dismiss-opacity");
    dialog.style.removeProperty("--dismiss-alpha");
    dialog.style.removeProperty("--dismiss-duration");
    delete dialog.dataset.dragging;
    delete dialog.dataset.dragSettling;
  }
  const drag = bindDismissDrag(dialog, {
    diagonal: true,
    enabled: () =>
      alive() &&
      !zoomed &&
      (window.visualViewport?.scale || 1) <= 1.01 &&
      dialog.dataset.dragSettling !== "closing",
    canStart: (event) =>
      !!event.target.closest(".gallery-scroller,.attachment-viewer-header"),
    height: () => dialog.clientHeight,
    onStart: () => {
      const matrix = getComputedStyle(scroller).transform;
      dragBase = matrix === "none" ? 0 : new DOMMatrixReadOnly(matrix).m42;
      dragBaseX = matrix === "none" ? 0 : new DOMMatrixReadOnly(matrix).m41;
      const opacity = Number(getComputedStyle(dialog, "::backdrop").opacity);
      dragOpacity = Number.isFinite(opacity) ? opacity : 1;
      dragVersion++;
      dragAnimation?.cancel();
      for (const a of dialog.getAnimations()) a.finish();
      delete dialog.dataset.dragSettling;
      dialog.dataset.dragging = "true";
    },
    onMove: (distance, progress, offset) => {
      scroller.style.transform = `translate3d(${dragBaseX + (offset?.x || 0)}px,${dragBase + distance}px,0)`;
      const opacity = dragOpacity * (1 - progress);
      dialog.style.setProperty("--dismiss-opacity", String(opacity));
      dialog.style.setProperty("--dismiss-alpha", `${opacity * 100}%`);
      header.style.opacity = String(opacity);
      status.style.opacity = String(opacity);
    },
    onEnd: (gesture) => settleDrag(gesture.dismiss, gesture),
    onCancel: () => settleDrag(false),
  });
  function settleDrag(dismiss, gesture = {}) {
    if (!alive()) return;
    const from = getComputedStyle(scroller).transform,
      token = ++dragVersion;
    const matrix = from === "none" ? null : new DOMMatrixReadOnly(from);
    const { frames, ...timing } = dragSpring({
      x: matrix?.m41 || 0,
      y: matrix?.m42 || 0,
      vx: gesture.velocityX || 0,
      vy: gesture.velocity || 0,
      height: dialog.clientHeight,
      dismiss,
    });
    dialog.style.setProperty("--dismiss-duration", `${timing.duration}ms`);
    delete dialog.dataset.dragging;
    dialog.dataset.dragSettling = dismiss ? "closing" : "returning";
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    dialog.style.setProperty("--dismiss-opacity", dismiss ? "0" : "1");
    dialog.style.setProperty("--dismiss-alpha", dismiss ? "0%" : "100%");
    header.style.opacity = dismiss ? "0" : "1";
    status.style.opacity = dismiss ? "0" : "1";
    if (reduce || !scroller.animate) {
      if (dismiss) dialog.close();
      else clearDrag();
      return;
    }
    dragAnimation = scroller.animate(frames, timing);
    dragAnimation.finished
      .then(() => {
        if (!alive() || token !== dragVersion) return;
        if (dismiss) dialog.close();
        else {
          clearDrag();
          dragAnimation.cancel();
          dragAnimation = null;
        }
      })
      .catch(() => {});
  }
  function createPage(photo, at) {
    const page = el("div", undefined, "gallery-page"),
      image = el("img");
    page.setAttribute("role", "group");
    image.alt = photo.label || "Фото";
    image.decoding = "async";
    image.draggable = false;
    const small = thumbnail(photo);
    if (small) image.src = small;
    else image.hidden = true;
    page.append(image);
    page.addEventListener("dblclick", (event) => {
      event.preventDefault();
      if (at === current) toggleZoom();
    });
    pages.set(at, { page, image });
    return page;
  }
  for (const [at, photo] of photos.entries())
    scroller.append(createPage(photo, at));
  function updatePageLabels() {
    for (const [at, { page }] of pages)
      page.setAttribute("aria-label", `${at - first + 1} з ${photos.length}`);
  }
  updatePageLabels();
  function updateCounter() {
    steps[0].disabled = current === first;
    steps[1].disabled = current === last();
    for (const control of steps) control.hidden = photos.length <= 1;
    counter.textContent = `${current - first + 1} / ${photos.length}`;
    if (earlierButton)
      earlierButton.hidden = current !== first || !earlier.available();
  }
  async function loadEarlier() {
    if (loadingEarlier || !earlier?.available()) return;
    loadingEarlier = true;
    earlierButton.disabled = true;
    earlierButton.setAttribute("aria-busy", "true");
    try {
      const previous = await earlier.load();
      if (!alive() || !previous.length) return;
      const width = scroller.clientWidth,
        left = scroller.scrollLeft,
        newPages = document.createDocumentFragment();
      first -= previous.length;
      photos.unshift(...previous);
      previous.forEach((photo, i) =>
        newPages.append(createPage(photo, first + i)),
      );
      scroller.prepend(newPages);
      scroller.scrollLeft = left + previous.length * width;
      updatePageLabels();
      if (current === first + previous.length) preload(current);
    } finally {
      loadingEarlier = false;
      earlierButton.disabled = false;
      earlierButton.removeAttribute("aria-busy");
      if (alive()) updateCounter();
    }
  }
  function toggleZoom() {
    zoomed = !zoomed;
    scroller.classList.toggle("gallery-zoomed", zoomed);
    pages.get(current).page.classList.toggle("photo-zoomed", zoomed);
    zoom.setAttribute("aria-pressed", String(zoomed));
    zoom.setAttribute(
      "aria-label",
      zoomed ? "Зменшити фото" : "Збільшити фото",
    );
    if (!zoomed) {
      pages.get(current).page.scrollTo(0, 0);
      scroller.scrollLeft = scrollOffset(current);
    }
  }
  function resetZoom() {
    if (zoomed) toggleZoom();
  }
  function release(at) {
    const entry = prepared.get(at);
    if (!entry) return;
    prepared.delete(at);
    const { image } = pages.get(at);
    const small = thumbnail(photoAt(at));
    if (small) {
      image.src = small;
      image.hidden = false;
    } else {
      image.removeAttribute("src");
      image.hidden = true;
    }
    URL.revokeObjectURL(entry.url);
  }
  function trim() {
    let bytes = 0,
      pixels = 0;
    for (const entry of prepared.values()) {
      bytes += entry.blob.size;
      pixels += entry.pixels;
    }
    const oldest = [...prepared.keys()]
      .filter((at) => at !== current)
      .sort((a, b) => Math.abs(b - current) - Math.abs(a - current));
    while (
      oldest.length &&
      (prepared.size > limits.count ||
        bytes > limits.bytes ||
        pixels > limits.pixels)
    ) {
      const at = oldest.shift(),
        entry = prepared.get(at);
      bytes -= entry.blob.size;
      pixels -= entry.pixels;
      release(at);
    }
  }
  function ensure(at, priority = 75) {
    if (prepared.has(at)) return Promise.resolve(prepared.get(at));
    if (preparing.has(at)) {
      // Promote a queued neighbour when it becomes the selected photo. The
      // underlying byte queue is singleflight, so this does not fetch twice.
      if (priority >= 90)
        load(photoAt(at), priority, "gallery").catch(() => {});
      return preparing.get(at);
    }
    const task = (async () => {
      const source = await load(
        photoAt(at),
        priority,
        priority >= 90 ? "gallery" : "gallery-neighbor",
      );
      if (!alive()) return null;
      // The dialog owns these URLs independently of the three-file service
      // cache. Evicting a service cache entry cannot invalidate a visible page.
      const url = URL.createObjectURL(source.blob),
        probe = new Image();
      probe.decoding = "async";
      probe.src = url;
      try {
        await probe.decode();
      } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
      }
      if (!alive()) {
        URL.revokeObjectURL(url);
        return null;
      }
      const entry = {
        ...source,
        url,
        pixels: probe.naturalWidth * probe.naturalHeight,
      };
      prepared.set(at, entry);
      const { image } = pages.get(at);
      image.src = url;
      image.hidden = false;
      trim();
      return entry;
    })().finally(() => preparing.delete(at));
    preparing.set(at, task);
    return task;
  }
  async function preload(at) {
    const upcoming = smallGallery
      ? photos
          .map((_, i) => i)
          .filter((i) => i !== at)
          .sort((a, b) => Math.abs(a - at) - Math.abs(b - at))
      : [at + 1, at - 1].filter((i) => photoAt(i));
    const token = ++preloadVersion;
    // One background decode at a time; selection keeps the foreground slot.
    for (const i of upcoming) {
      if (!alive() || token !== preloadVersion || current !== at) return;
      const entry = await ensure(i).catch(() => null);
      if (entry && !prepared.has(i)) return;
    }
  }
  function select(next) {
    next = Math.max(first, Math.min(next, last()));
    if (next !== current) {
      resetZoom();
      current = next;
    }
    updateCounter();
    const at = current;
    if (at === first && attemptedEarlier !== at && earlier?.available()) {
      attemptedEarlier = at;
      void loadEarlier();
    }
    status.textContent = prepared.has(at) ? "" : "Завантаження оригіналу…";
    ensure(at, 100)
      .then((entry) => {
        if (!alive() || current !== at || !entry) return;
        dialog.dataset.url = entry.url;
        status.textContent = "";
        void preload(at);
      })
      .catch((error) => {
        if (alive() && current === at)
          status.textContent =
            (thumbnail(photoAt(at)) ? "Показано мініатюру. " : "") +
            errorText(error);
      });
    pages.get(at).image.onerror = () => {
      if (alive() && current === at)
        status.textContent =
          "Не вдалося показати фото. Можна завантажити оригінал.";
    };
  }
  scroller.addEventListener(
    "scroll",
    () => {
      if (zoomed || raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        // A queued scroll may run after close() hides the dialog, before
        // its close event. A zero-width page has no meaningful index.
        const width = scroller.clientWidth;
        if (!dialog.open || !width) return;
        const next = first + Math.round(scroller.scrollLeft / width);
        if (next !== current) select(next);
      });
    },
    { passive: true },
  );
  dialog.addEventListener("keydown", (event) => {
    if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      step(event.key === "ArrowRight" ? 1 : -1);
    }
  });
  function step(direction) {
    resetZoom();
    scroller.scrollTo({
      left: scrollOffset(
        Math.max(first, Math.min(current + direction, last())),
      ),
      behavior: "smooth",
    });
  }
  const resize = () => {
    if (alive() && !zoomed) scroller.scrollLeft = scrollOffset(current);
  };
  window.addEventListener("resize", resize);
  dialog.addEventListener(
    "close",
    () => {
      closed = true;
      drag.destroy();
      dragAnimation?.cancel();
      transition?.cancel();
      clearDrag();
      for (const entry of prepared.values()) URL.revokeObjectURL(entry.url);
      prepared.clear();
      if (raf !== null) cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      dialog.remove();
      onClose?.();
      if (document.documentElement.classList.contains("chat-screen"))
        requestAnimationFrame(() => {
          if (!document.querySelector(".attachment-gallery[open]"))
            window.vTodayAppearance?.syncChrome();
        });
    },
    { once: true },
  );
  dialog.append(header, scroller, status);
  document.body.append(dialog);
  dialog.showModal();
  animatePhoto(false);
  if (touch) dialog.focus({ preventScroll: true });
  scroller.scrollLeft = scrollOffset(current);
  select(current);
  return dialog;
}
