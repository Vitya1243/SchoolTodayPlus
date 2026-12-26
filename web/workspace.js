// Tablet presentation only. Navigation, network reads and drafts stay in app.js.
import {
  button,
  el,
  icon,
  renderOther,
  primaryFor,
  todayISO,
  weekday,
  dateLabel,
} from "./ui.js";
import { settingsMenu, settingsTitles } from "./settings.js";
import { plusDays, weekStart } from "./personal-model.js";
import { pinDiaryDates, pageOffset, restorePage } from "./experience.js";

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

function landing(actions, sections) {
  const box = el("section", undefined, "other-overview");
  const today = todayISO(),
    start = weekStart(today);
  const week = el("div", undefined, "workspace-week");
  week.append(el("h2", dateLabel(today)), el("p", "Цього тижня", "muted"));
  const strip = el("div");
  for (let i = 0; i < (actions.weekends() ? 7 : 5); i++) {
    const date = plusDays(start, i);
    const b = button("", () => actions.openDate(date));
    b.setAttribute("aria-label", "Щоденник за " + dateLabel(date));
    if (date === today) b.setAttribute("aria-current", "date");
    b.append(el("small", weekday(date)), el("strong", String(+date.slice(-2))));
    strip.append(b);
  }
  week.append(strip);
  const cards = el("div", undefined, "workspace-shortcuts");
  for (const [id, label, art] of [
    ["daybook", "До щоденника", "daybook"],
    ["diary", "Переглянути оцінки", "diary"],
    ["messages", "Мої розмови", "message"],
    ["calendar", "Календар подій", "calendar"],
  ]) {
    if (!sections.some((s) => s.id === id && s.available)) continue;
    const b = button("", () =>
      ["diary", "daybook"].includes(id) ? actions.tab(id) : actions.section(id),
    );
    b.append(icon(art), el("span", label), icon("next"));
    cards.append(b);
  }
  box.append(week, el("h3", "Швидкий доступ", "group-title"), cards);
  return box;
}

// A menu is a peer of the active view, never part of its animated/scrolling
// subtree. Only the root route owns a menu in the phone layout.
export function workspacePanels() {
  const host = document.getElementById("workspace");
  const main = document.getElementById("main-content");
  let sidebar,
    home,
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
    home?.remove();
    sidebar = home = menu = kind = selected = undefined;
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
    if (!wide.matches || !section) {
      clear();
      return;
    }
    const root = route.id === section;
    const messages = model.kind === "messages" || route.id === "messages";
    if (section !== kind) clear();
    kind = section;
    html.dataset.panes = messages ? "messages" : kind;
    home?.remove();
    home = undefined;
    if (root) {
      sidebar?.remove();
      sidebar = undefined;
      menu = kind === "settings" ? screen.querySelector(".pref-menu") : screen;
      if (kind === "other") {
        home = landing(actions, sections);
        main.append(home);
      }
      selected = undefined;
    } else {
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
      }
      selected = messages
        ? "messages"
        : route.type !== "resource"
          ? route.id
          : route.parentSection || selected;
      menu.refresh?.();
    }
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
