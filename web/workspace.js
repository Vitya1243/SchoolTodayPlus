// Tablet presentation only. Navigation, network reads and drafts stay in app.js.
import { el, renderOther, primaryFor, groups } from "./ui.js";
import { isHiddenSection } from "./other-availability.js";
import { settingsMenu, settingsTitles } from "./settings.js";
import {
  motion,
  pinDiaryDates,
  pageOffset,
  restorePage,
} from "./experience.js";

export const wide = matchMedia("(min-width: 760px) and (min-height: 440px)");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const html = document.documentElement;
const moves = new WeakMap();

// Change layout once. Never animate width (which would regenerate the
// displacement maps and reflow every lesson on every frame). A transformed
// ancestor would turn the fixed iOS date strip into a scrolling child.
export function splitDiary(open, immediate = false) {
  const node = document.querySelector("#view > .daybook-view");
  const split = !!(open && wide.matches && node);
  if (html.classList.contains("diary-split") === split) return;
  const items = node
    ? [node.querySelector(".diary-top"), node.querySelector(".lesson-list")]
    : [];
  const before = items.map((n) => n.getBoundingClientRect().left);
  const offset = pageOffset();
  html.classList.toggle("diary-split", split);
  if (!node) return;
  for (const n of items) moves.get(n)?.cancel();
  pinDiaryDates(node);
  if (pageOffset() !== offset) restorePage(offset);
  if (immediate || reduced.matches || !wide.matches) return;
  const left = items.map((n) => n.getBoundingClientRect().left);
  for (const [i, n] of items.entries()) {
    const x = before[i] - left[i];
    if (Math.abs(x) < 1 || !n.animate) continue;
    const motion = n.animate(
      [{ translate: x + "px 0" }, { translate: "0px 0" }],
      { duration: 340, easing: "cubic-bezier(.2,.78,.24,1)" },
    );
    moves.set(n, motion);
  }
  return Math.max(0, before[1] - left[1]);
}

export function standaloneSection(route) {
  return ["courses", "messages"].includes(route.parentSection || route.id);
}

// The rail and content move independently so the fixed header and glass
// layers never acquire a transformed ancestor. Category changes stay local.
export function workspaceKind(screen) {
  if (!wide.matches || !screen) return;
  if (html.dataset.panes) return html.dataset.panes;
  if (screen.querySelector(".account-index")) return "profile";
  if (screen.querySelector(".chat-rail,.course-list-panel"))
    return "standalone";
}

const destinations = {
  other: ["standalone"],
  profile: ["standalone", "settings"],
};

export function animateWorkspace(from, screen) {
  if (!from) return false;
  const to = workspaceKind(screen);
  const direction = destinations[from]?.includes(to)
    ? 1
    : destinations[to]?.includes(from)
      ? -1
      : 0;
  if (!direction) return false;
  const rail = html.dataset.panes
    ? document.querySelector(".workspace-sidebar > :first-child")
    : screen.querySelector(".account-index,.chat-rail,.course-list-panel");
  const detail =
    to === "profile"
      ? screen.querySelector(".account-detail")
      : to === "standalone"
        ? screen.querySelector(
            ".chat-placeholder,.course-detail,.chat-history,.chat-picker",
          )
        : screen;
  if (!rail || !detail) return false;
  motion(rail, { direction, kind: "rail" });
  motion(detail, { direction, kind: "workspace" });
  return true;
}

// Only open ordinary sections automatically. Reading a thread or an
// inbox is always an explicit action.
export function tabletStart(route, sections, actions) {
  if (!wide.matches || route.type !== "local") return route;
  if (route.id === "settings") {
    let id;
    try {
      id = localStorage.getItem(
        "vtoday-settings-pane:" + actions.storageScope(),
      );
    } catch {}
    return {
      ...route,
      id:
        id?.startsWith("settings-") && Object.hasOwn(settingsTitles, id)
          ? id
          : "settings-appearance",
    };
  }
  if (route.id !== "other") return route;
  const records = actions.otherAvailability();
  const id = groups
    .flatMap((g) => g.ids)
    .find(
      (id) =>
        !["messages", "courses", "notifications"].includes(id) &&
        sections?.some((s) => s.available && s.id === id) &&
        !isHiddenSection(records[id]),
    );
  return id ? { type: "section", id, primary: "other" } : route;
}

// A menu is a peer of the active view, never part of its animated/scrolling
// subtree. Only the root route owns a menu in the phone layout.
export function workspacePanels() {
  const host = document.getElementById("workspace");

  let sidebar,
    kind,
    menu,
    position = 0,
    expanded = false,
    selected;
  function save() {
    if (!menu?.isConnected || !kind || !menu.clientHeight) return;
    position = menu.scrollTop;
    expanded = !!menu.querySelector(".other-hidden")?.open;
  }
  function clear() {
    sidebar?.remove();

    sidebar = menu = kind = selected = undefined;
    position = 0;
    expanded = false;
    delete html.dataset.panes;
  }
  function mount(route, model, screen, actions, sections) {
    const section = settingsTitles[route.id]
      ? "settings"
      : primaryFor(route) === "other" && !route.fromLesson
        ? "other"
        : null;
    if (
      !wide.matches ||
      !section ||
      standaloneSection(route) ||
      model.kind === "messages" ||
      route.id === section
    ) {
      clear();
      return;
    }
    if (section !== kind) clear();
    kind = section;
    html.dataset.panes = kind;
    if (!sidebar) {
      sidebar = el("aside", undefined, "workspace-sidebar");
      sidebar.setAttribute(
        "aria-label",
        kind === "settings" ? "Категорії налаштувань" : "Розділи",
      );
      if (kind === "settings") {
        menu = settingsMenu(actions);
        sidebar.classList.add("settings-index");
      } else menu = renderOther(sections, actions);
      sidebar.append(menu);
      host.prepend(sidebar);
      if (kind === "other") actions.warmOther?.();
    }
    if (kind === "settings") {
      try {
        localStorage.setItem(
          "vtoday-settings-pane:" + actions.storageScope(),
          route.id,
        );
      } catch {}
    }
    selected =
      route.type !== "resource" ? route.id : route.parentSection || selected;
    menu.refresh?.();
    mark();
    menu.scrollTop = position;
  }
  function mark() {
    if (!menu) return;
    for (const row of menu.querySelectorAll("[data-pane-id]")) {
      if (row.dataset.paneId === selected)
        row.setAttribute("aria-current", "page");
      else row.removeAttribute("aria-current");
    }
    const more = menu.querySelector(".other-hidden");
    if (more) more.open = expanded || !!more.querySelector("[aria-current]");
  }
  function refresh() {
    if (!sidebar) return;
    save();
    menu.refreshAvailability?.();
    mark();
    menu.scrollTop = position;
  }
  window.addEventListener("vtoday-appearance-change", () => menu?.refresh?.());
  return { mount, save, clear, refresh };
}
