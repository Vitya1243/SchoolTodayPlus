import { gestureClickGuard } from "./experience.js";

// Native scrolling owns velocity, deceleration and interruption. JS only
// observes the visible week for early data loading, then reconciles date DOM
// only at rest. It never animates or predicts native scroll position.
export function bindWeekPager(viewport, track, { render, commit }) {
  const guard = gestureClickGuard(viewport);
  let pages = [],
    current,
    desired,
    pageWidth = 0,
    initialized = false,
    writtenOffset = null;
  let alignUntil = 0,
    touching = false,
    pointer = false,
    moving = false,
    cancelled = false,
    timer;
  const busy = () => touching || pointer || moving;
  const width = () => viewport.getBoundingClientRect().width;
  const unwatch = () => {
    viewport.ownerDocument.removeEventListener("pointerdown", outside, true);
    viewport.ownerDocument.removeEventListener("keydown", outside, true);
  };
  const outside = (e) => {
    if (viewport.contains(e.target)) return;
    cancelled = true;
    moving = false;
    clearTimeout(timer);
    unwatch();
  };
  const watch = () => {
    viewport.ownerDocument.addEventListener("pointerdown", outside, true);
    viewport.ownerDocument.addEventListener("keydown", outside, true);
  };
  const fill = () => {
    for (let i = 0; i < pages.length; i++) {
      const page = track.children[i],
        active = pages[i].date === current;
      page.inert = !active;
      if (active) page.removeAttribute("aria-hidden");
      else page.setAttribute("aria-hidden", "true");
      const content = render(pages[i], active),
        old = page.firstElementChild;
      const buttons = [
        ...(old?.querySelectorAll(".date-button[data-day]") || []),
      ];
      const fresh = [...content.querySelectorAll(".date-button[data-day]")];
      if (
        active &&
        buttons.length &&
        buttons.map((b) => b.dataset.day).join() ===
          fresh.map((b) => b.dataset.day).join()
      ) {
        // Keep the focused button and the moving date highlight alive on refresh.
        if (content.dataset?.selection === "") {
          old.dataset.selection = "";
          old.style.setProperty(
            "--active-day",
            content.style.getPropertyValue("--active-day"),
          );
        }
        for (let j = 0; j < buttons.length; j++) {
          buttons[j].className = fresh[j].className;
          buttons[j].setAttribute(
            "aria-pressed",
            fresh[j].getAttribute("aria-pressed"),
          );
          if (fresh[j].hasAttribute("aria-current"))
            buttons[j].setAttribute("aria-current", "date");
          else buttons[j].removeAttribute("aria-current");
        }
      } else page.replaceChildren(content);
    }
  };
  // A split-window resize can emit scroll and scrollend with the old
  // pixel offset and the new page width before ResizeObserver runs.
  // Re-anchor the selected week instead of interpreting this as a swipe.
  function realign(size) {
    if (
      !initialized ||
      !size ||
      !viewport.isConnected ||
      Math.abs(size - pageWidth) < 0.5
    )
      return false;
    const index = pages.findIndex((w) => w.date === current);
    if (index < 0) return false;
    clearTimeout(timer);
    moving = false;
    unwatch();
    // WebKit can apply a queued snap from the old width even after this
    // write. Treat it as geometry briefly, unless a new gesture or goTo takes over.
    alignUntil = performance.now() + 350;
    pageWidth = size;
    writtenOffset = index * size;
    viewport.scrollLeft = writtenOffset;
    return true;
  }
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => realign(width()));
    observer.observe(viewport);
  }
  const update = (next) => {
    desired = next;
    const changed = current !== next.current;
    current = next.current;
    // Data may advance during coasting. Keep the native snap targets, page
    // geometry and scroll position completely untouched until the engine stops.
    if (busy()) return;
    const index = pages.findIndex((w) => w.date === current);
    const nearEdge = index < 2 || index >= pages.length - 2;
    const newRange =
      pages.length !== next.pages.length ||
      next.pages.some((page, i) => page.date !== pages[i].date);
    // A short calendar is always near an edge. Keep the current strip while
    // the offered dates still fit in the existing native track.
    const rebuild = index < 0 || (nearEdge && newRange);
    if (rebuild) {
      pages = next.pages;
      track.replaceChildren(
        ...pages.map((w) => {
          const page = viewport.ownerDocument.createElement("div");
          page.className = "week-page";
          page.dataset.week = w.date;
          return page;
        }),
      );
      initialized = false;
    } else {
      pages = pages.map((w) => next.pages.find((n) => n.date === w.date) || w);
    }
    fill();
    const size = width();
    const target = pages.findIndex((w) => w.date === current) * size;
    if (viewport.isConnected && target >= 0 && size) {
      if (!initialized || changed) {
        alignUntil = 0;
        // At a native snap this is already the correct offset. No scrollTo,
        // style transition or position write may interrupt in-flight momentum.
        if (Math.abs(viewport.scrollLeft - target) > 1) {
          writtenOffset = target;
          viewport.scrollLeft = target;
        }
        pageWidth = size;
        initialized = true;
      }
    }
  };
  const activateVisible = () => {
    if (
      !initialized ||
      cancelled ||
      touching ||
      pointer ||
      !moving ||
      !viewport.isConnected
    )
      return;
    const size = width();
    if (!size || realign(size)) return;
    const position = viewport.scrollLeft / size,
      index = Math.round(position),
      selected = pages[index],
      active = pages.findIndex((w) => w.date === current);
    // A little hysteresis around the midpoint avoids repeatedly switching data
    // at a boundary. This affects loading only, never the native snap physics.
    if (
      selected &&
      selected.date !== current &&
      Math.abs(position - active) > 0.55
    )
      commit(selected);
  };
  const finish = () => {
    clearTimeout(timer);
    if (!viewport.isConnected) {
      unwatch();
      return;
    }
    if (
      !initialized ||
      cancelled ||
      touching ||
      pointer ||
      performance.now() < alignUntil
    )
      return;
    const size = width();
    if (!size || realign(size)) return;
    const index = Math.round(viewport.scrollLeft / size),
      selected = pages[index];
    if (!selected || Math.abs(viewport.scrollLeft - index * size) > 1) return;
    moving = false;
    unwatch();
    if (selected.date !== current) commit(selected);
    else if (desired) update(desired);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(finish, 180);
  };
  viewport.addEventListener(
    "scroll",
    () => {
      if (!initialized || cancelled || !viewport.isConnected) return;
      if (performance.now() < alignUntil && !touching && !pointer) {
        if (
          !realign(width()) &&
          writtenOffset !== null &&
          Math.abs(viewport.scrollLeft - writtenOffset) > 1
        )
          viewport.scrollLeft = writtenOffset;
        return;
      }
      if (
        writtenOffset !== null &&
        !touching &&
        !pointer &&
        Math.abs(viewport.scrollLeft - writtenOffset) <= 1
      ) {
        writtenOffset = null;
        return;
      }
      writtenOffset = null;
      moving = true;
      guard.until = performance.now() + 400;
      watch();
      activateVisible();
      schedule();
    },
    { passive: true },
  );
  viewport.addEventListener("scrollend", finish, { passive: true });
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (!e.deltaX) return;
      alignUntil = 0;
      cancelled = false;
      watch();
      schedule();
    },
    { passive: true },
  );
  viewport.addEventListener(
    "touchstart",
    () => {
      touching = true;
      alignUntil = 0;
      cancelled = false;
      watch();
    },
    { passive: true },
  );
  const touchEnd = (e) => {
    touching = e.touches.length > 0;
    if (!touching) {
      activateVisible();
      schedule();
    }
  };
  viewport.addEventListener("touchend", touchEnd, { passive: true });
  viewport.addEventListener("touchcancel", touchEnd, { passive: true });
  viewport.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || e.pointerType === "mouse") return;
      pointer = true;
      alignUntil = 0;
      cancelled = false;
      watch();
    },
    { passive: true },
  );
  const pointerEnd = () => {
    pointer = false;
    activateVisible();
    schedule();
  };
  viewport.addEventListener("pointerup", pointerEnd, { passive: true });
  viewport.addEventListener("pointercancel", pointerEnd, { passive: true });
  return {
    update,
    goTo(date, { behavior = "smooth" } = {}) {
      const index = pages.findIndex((page) => page.date === date),
        size = width();
      if (!initialized || index < 0 || !size || !viewport.isConnected)
        return false;
      alignUntil = 0;
      cancelled = false;
      watch();
      viewport.scrollTo({ left: index * size, behavior });
      schedule();
      return true;
    },
    layout({ remounted = false } = {}) {
      if (!desired || !viewport.isConnected) return;
      if (remounted) {
        // A retained DOM node can lose scrollLeft when detached. Its old
        // gesture flags and offset are not a live native scroll session.
        clearTimeout(timer);
        unwatch();
        touching = pointer = moving = false;
        alignUntil = 0;
        cancelled = false;
        initialized = false;
        writtenOffset = null;
      }
      if (cancelled) {
        alignUntil = 0;
        cancelled = false;
        initialized = false;
      }
      if (!initialized) update(desired);
    },
  };
}
