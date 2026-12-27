import { isHiddenSection } from "./other-availability.js";
import { capsuleGesture } from "./nav-gesture.js";
export const labels = {
  daybook: "Щоденник",
  diary: "Успішність",
  other: "Інше",
  profile: "Профіль",
  laboratory: "Лабораторія",
  timetable: "Розклад",
  tasks: "Домашні завдання",
  lessons: "Уроки",
  calendar: "Календар",
  messages: "Повідомлення",
  notifications: "Сповіщення",
  news: "Новини",
  wall: "Стіна класу",
  polls: "Опитування",
  courses: "Курси",
  ebooks: "Е-бібліотека",
  library: "Бібліотека",
  "my-library": "Моя бібліотека",
  evaluation: "Свідоцтво досягнень",
  timesheet: "Табель",
  points: "Заохочення",
  workshops: "Гуртки",
  meals: "Харчування",
};
export const groups = [
  {
    title: "Навчання",
    ids: ["calendar", "courses"],
  },
  {
    title: "Спілкування",
    ids: ["messages", "notifications", "news", "wall", "polls"],
  },
  { title: "Результати", ids: ["timesheet", "evaluation", "points"] },
  { title: "Матеріали", ids: ["ebooks", "library", "my-library"] },
  { title: "Шкільне життя", ids: ["workshops", "meals"] },
];
export function el(tag, text, className) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  if (className) n.className = className;
  return n;
}
const paths = {
  signOut: ["M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M10 12h11m-4-4 4 4-4 4"],
  group: [
    "M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M1 21a7 7 0 0 1 14 0M16 5a3.5 3.5 0 0 1 0 7M17 15a6 6 0 0 1 6 6",
  ],
  sliders: [
    "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M11 6a2 2 0 1 0-4 0 2 2 0 0 0 4 0M17 12a2 2 0 1 0-4 0 2 2 0 0 0 4 0M11 18a2 2 0 1 0-4 0 2 2 0 0 0 4 0",
  ],
  plus: ["M5 12h14M12 5v14"],
  palette: [
    "M12 3a9 9 0 1 0 0 18c2 0 3-1.5 2-3s0-3 2-3h2a4 4 0 0 0 4-4c0-4-5-8-10-8Z",
    "M7 11h.3M10 7.5h.3M15 7.5h.3M18 11h.3",
  ],
  smartphone: [
    "M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2Z",
    "M10 5h4M11 19h2",
  ],
  tablet: ["M6 2h12q2 0 2 2v16q0 2-2 2H6q-2 0-2-2V4q0-2 2-2Z", "M10 19h4"],
  computer: [
    "M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Z",
    "M12 18v3m-4 0h8",
  ],
  devices: [
    "M12 17H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1M9 17v3m-4 0h7",
    "M15 10h7v11h-7zM18 18.5h1",
  ],
  storage: [
    "M3 7a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0M3 7v10a9 3.5 0 0 0 18 0V7M3 12a9 3.5 0 0 0 18 0",
  ],
  shield: [
    "M12 2 3.8 5v6q0 7 8.2 11 8.2-4 8.2-11V5z",
    "m8.5 11.5 2.5 2.6 4.8-5",
  ],
  loginMail: ["M3 5h18v14H3z", "m3 6 9 7 9-7"],
  loginCode: ["M7 8h10M7 12h10M7 16h5", "M4 4h16v16H4z"],
  loginEye: [
    "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z",
    "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  ],
  loginEyeOff: [
    "m3 3 18 18",
    "M10 6.2a11.4 11.4 0 0 1 2-.2c6.5 0 10 6 10 6a15 15 0 0 1-3 3.4M6.5 7.5A16 16 0 0 0 2 12s3.5 6 10 6a11 11 0 0 0 4-.8",
  ],

  pin: ["m16 3 5 5-4 1-3 5-4-4 5-3z", "M3 21l7-7M7 9l8 8"],
  search: ["M21 21l-5-5", "M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0"],
  edit: ["m15 4 5 5-11 11-6 1 1-6z", "m13 6 5 5"],
  folder: ["M3 6h7l2 3h9v11H3z", "M3 6V4h7l2 2h8v3"],
  down: ["m6 9 6 6 6-6"],
  lock: ["M6 10h12v11H6z", "M8 10V7a4 4 0 0 1 8 0v3"],
  info: ["M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0", "M12 11v6M12 7h.01"],
  daybook: [
    "M4 4h6a3 3 0 0 1 3 3v14a3 3 0 0 0-3-3H4z",
    "M13 7a3 3 0 0 1 3-3h4v14h-4a3 3 0 0 0-3 3",
  ],
  diary: ["M5 19V12M12 19V5M19 19V9M3 21h18"],
  other: ["M4 5h16M4 12h16M4 19h16"],
  profile: ["M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0", "M4 21a8 8 0 0 1 16 0"],
  laboratory: ["M9 3h6M10 3v6L4 20h16L14 9V3M7 15h10"],
  back: ["m15 5-7 7 7 7"],
  next: ["m9 5 7 7-7 7"],
  refresh: ["M20 7V3l-3 3a8 8 0 1 0 3 10M20 7h-5"],
  bell: ["M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9M10 21h4"],
  check: ["m5 12 4 4L19 6"],
  checkDouble: ["m2 12 4 4L16 6m-4 10L22 6"],
  clock: ["M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0", "M12 7v5l3 2"],
  heart: [
    "M20.8 8.5c0 4.3-8.8 9.3-8.8 9.3s-8.8-5-8.8-9.3a4.3 4.3 0 0 1 8.8-.7 4.3 4.3 0 0 1 8.8.7Z",
  ],
  photo: ["M3 4h18v16H3z", "m3 16 6-6 4 4 3-3 5 5", "M17 8h.01"],
  file: ["M5 3h9l5 5v13H5z", "M14 3v6h5", "M8 13h8M8 17h6"],
  paperclip: [
    "m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9a2 2 0 0 1 3 3l-9 9a1 1 0 0 0 2 2l7-7",
  ],
  zoom: [
    "M15 15 21 21",
    "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    "M10 6v8M6 10h8",
  ],
  share: ["M12 16V3m-4 4 4-4 4 4", "M7 11H4v10h16V11h-3"],
  close: ["m6 6 12 12M18 6 6 18"],
  compose: ["M12 4H5v15h15v-7", "m10 14 2-.5 8-8-2-2-8 8z"],
  play: ["m8 5 12 7-12 7z"],
  pause: ["M9 5v14M15 5v14"],
  mic: [
    "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z",
    "M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6",
  ],
  more: ["M5 12h.01M12 12h.01M19 12h.01"],
  copy: ["M8 8h12v13H8zM16 8V3H4v13h4"],
  trash: ["M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v6M14 10v6"],
  reply: ["m9 6-5 5 5 5", "M4 11h10a5 5 0 0 1 5 5v2"],
  star: [
    "m12 3 2.8 5.6 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.5l6.2-.9z",
  ],
  send: ["m3 3 19 9-19 9 4-9z", "M7 12h15"],
  calendar: ["M4 5h16v16H4z", "M8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 18h2"],
  message: ["M4 4h16v12H9l-5 4z", "M8 8h8M8 12h5"],
  books: ["M3 4h5v17H3zM10 4h5v17h-5zM17 5l4-1 3 16-4 1z"],
  award: ["M17 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0", "m8 12-1 9 5-3 5 3-1-9"],
  utensils: ["M5 3v7a3 3 0 0 0 6 0V3M8 3v18", "M19 3c-4 3-4 9 0 9V3v18"],
  course: ["m2 8 10-5 10 5-10 5z", "M6 10v7l6 3 6-3v-7M22 8v8"],
  list: ["M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"],
  chart: ["M4 20V10h4v10M10 20V4h4v16M16 20v-7h4v7"],
  globe: [
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18",
    "M12 3c-5 5-5 13 0 18 5-5 5-13 0-18",
  ],
};
export function icon(name) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.6",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    class: "icon",
  }))
    n.setAttribute(k, v);
  for (const d of paths[name] || paths.next) {
    const p = document.createElementNS(n.namespaceURI, "path");
    p.setAttribute("d", d);
    n.append(p);
  }
  return n;
}
export function button(text, action, className = "") {
  const b = el("button", text, className);
  b.type = "button";
  b.dataset.read = "true";
  if (action) b.addEventListener("click", action);
  return b;
}
export function primaryFor(target) {
  if (target.id === "laboratory") return "profile";
  return (
    target.primary ||
    { daybook: "daybook", diary: "diary", profile: "profile", other: "other" }[
      target.id
    ] ||
    "other"
  );
}
const navigationStyleKey = "vtoday-navigation-style";
let fallbackNavigationStyle = "floating";
export function navigationStyle() {
  if (globalThis.vTodayAppearance?.navigationStyle)
    return globalThis.vTodayAppearance.navigationStyle();
  try {
    const value = globalThis.localStorage?.getItem(navigationStyleKey);
    if (["regular", "floating"].includes(value)) return value;
  } catch {}
  return fallbackNavigationStyle;
}
export function saveNavigationStyle(value) {
  if (globalThis.vTodayAppearance?.setNavigationStyle)
    return globalThis.vTodayAppearance.setNavigationStyle(value);
  if (!["regular", "floating"].includes(value)) return false;
  fallbackNavigationStyle = value;
  try {
    globalThis.localStorage.setItem(navigationStyleKey, value);
    return true;
  } catch {
    return false;
  }
}
export function updateBottomNav(nav, sections, current) {
  const buttons = [...nav.querySelectorAll("button[data-primary]")];
  const index = buttons.findIndex((b) => b.dataset.primary === current);
  nav.style.setProperty("--tab-count", buttons.length);
  nav.style.setProperty("--active-tab", Math.max(0, index));
  for (const b of buttons) {
    const id = b.dataset.primary,
      active = id === current;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
    b.disabled =
      id !== "other" && !sections?.some((s) => s.id === id && s.available);
  }
}
function bindNavigationTap(nav, lens, activate) {
  let pointerTouch = false;
  let pressed = null;
  const capsule = capsuleGesture(nav, lens, activate);
  // The pressed state also covers platforms with delayed :active styling.
  const press = (button) => {
    if (pressed === button) return;
    pressed?.classList.remove("touch-pressed");
    pressed = button;
    pressed?.classList.add("touch-pressed");
  };
  const target = (e) => {
    const b = e.target.closest?.("button[data-primary]");
    return b && nav.contains(b) && !b.disabled ? b : null;
  };
  const start = (b) => {
    activate(b.dataset.primary);
  };
  nav.addEventListener(
    "pointerdown",
    (e) => {
      if (e.isPrimary === false) {
        capsule.cancel();
        return;
      }
      if (e.button !== 0) return;
      const b = target(e);
      if (!b) return;
      pointerTouch = e.pointerType === "touch";
      if (pointerTouch) press(b);
      capsule.begin(e, b);
    },
    { passive: true },
  );
  // Older Safari can send a Touch Event without the corresponding pointer.
  nav.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      const b = target(e);
      if (!b) return;
      if (!pointerTouch) {
        press(b);
        start(b);
      }
      pointerTouch = false;
    },
    { passive: true },
  );
  const release = (e) => {
    if (e.isPrimary === false) return;
    pointerTouch = false;
    press(null);
  };
  for (const event of ["touchend", "touchcancel"])
    nav.addEventListener(event, release, { passive: true });
  nav.addEventListener("pointerup", (e) => {
    release(e);
    capsule.finish(e);
  });
  nav.addEventListener("pointercancel", (e) => {
    release(e);
    capsule.finish(e, true);
  });
  nav.addEventListener("lostpointercapture", release);
  nav.addEventListener("click", (e) => {
    const b = target(e);
    if (!b) return;
    // Physical presses resolve through the gesture. Ignore their clicks even
    // when delivered late/out of order; semantic keyboard/AT clicks remain.
    if (e.detail > 0 || e.pointerType === "touch") {
      e.preventDefault();
      return;
    }
    activate(b.dataset.primary); // Keyboard, assistive tech, HTMLElement.click.
  });
}
export function bottomNav(sections, actions, current) {
  const nav = el("nav", undefined, "bottom-nav");
  const lens = el("div", undefined, "nav-lens");
  lens.setAttribute("aria-hidden", "true");
  nav.setAttribute("aria-label", "Основні розділи");
  for (const id of ["daybook", "diary", "other", "profile"]) {
    const b = button("");
    b.append(icon(id), el("span", labels[id]));
    b.dataset.primary = id;
    b.setAttribute("aria-label", labels[id]);
    nav.append(b);
  }
  nav.append(lens);
  bindNavigationTap(nav, lens, (id) => (actions.tab || actions.section)(id));
  updateBottomNav(nav, sections, current);
  return nav;
}
export function renderOther(sections, actions) {
  const root = el("div", undefined, "other-view");
  root.refreshAvailability = () => {
    const expanded = root.querySelector(".other-hidden")?.open;
    root.replaceChildren();
    const hidden = [];
    for (const group of groups) {
      const items = group.ids.filter((id) =>
        sections?.some((s) => s.id === id && s.available),
      );
      if (!items.length) continue;
      const list = el("div", undefined, "menu-list");
      for (const id of items) {
        const b = button("", () => actions.section(id), "menu-row");
        b.dataset.paneId = id;
        const symbols = {
          timetable: "clock",
          tasks: "check",
          lessons: "list",
          calendar: "calendar",
          courses: "course",
          messages: "message",
          notifications: "bell",
          news: "file",
          wall: "message",
          polls: "chart",
          timesheet: "file",
          evaluation: "award",
          points: "award",
          ebooks: "globe",
          library: "books",
          "my-library": "daybook",
          workshops: "course",
          meals: "utensils",
        };
        const symbol = icon(symbols[id]);
        symbol.classList.add("menu-symbol");
        b.append(symbol, el("span", labels[id]), icon("next"));
        if (isHiddenSection(actions.otherAvailability?.()[id])) hidden.push(b);
        else list.append(b);
      }
      if (list.children.length) {
        const section = el("section", undefined, "other-group");
        section.append(el("h2", group.title, "group-title"), list);
        root.append(section);
      }
    }
    if (hidden.length) {
      const details = el("details", undefined, "other-hidden"),
        list = el("div", undefined, "menu-list");
      list.append(...hidden);
      details.append(
        el("summary", `Приховані розділи · ${hidden.length}`),
        el(
          "p",
          "У стандартному перегляді поки немає даних. Тут можна відкрити будь-який розділ і змінити період.",
          "muted settings-note",
        ),
        list,
      );
      details.open = !!expanded;
      root.append(details);
    }
    if (!root.children.length)
      root.append(el("p", "Інших доступних розділів немає.", "empty-state"));
  };
  root.mountOther = () => {
    root.refreshAvailability();
    actions.warmOther?.();
  };
  root.refreshAvailability();
  return root;
}
const todayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Kiev",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const weekdayFormat = new Intl.DateTimeFormat("uk-UA", {
  weekday: "short",
  timeZone: "UTC",
});
const dateFormat = new Intl.DateTimeFormat("uk-UA", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
export function todayISO(now = new Date()) {
  const parts = todayFormat.formatToParts(now);
  return ["year", "month", "day"]
    .map((t) => parts.find((p) => p.type === t).value)
    .join("-");
}
export function weekday(iso) {
  return weekdayFormat.format(new Date(iso + "T12:00:00Z"));
}
export function dateLabel(iso) {
  return dateFormat.format(new Date(iso + "T12:00:00Z"));
}
export function formNodes(nodes) {
  return (nodes || []).flatMap((node) =>
    node.type === "form" ? [node] : formNodes(node.children),
  );
}

export function defaultValues(form) {
  return Object.fromEntries(
    (form.fields || []).map((f) => [
      f.name,
      f.options
        ? (
            f.options.find((o) => o.selected && !o.disabled) ||
            f.options.find((o) => !o.disabled)
          )?.value
        : f.type === "checkbox"
          ? f.checked
            ? f.value
            : undefined
          : f.value,
    ]),
  );
}
export function selectedDay(model, desired) {
  return (
    model.days.find((d) => d.date === desired || d.key === desired) ||
    model.days.find((d) => d.date === todayISO()) ||
    model.days[0]
  );
}
export function calendarDays(model, showWeekends = false, desired) {
  return (model.days || []).filter(
    (d) =>
      !d.date ||
      showWeekends ||
      d.date === desired ||
      ![0, 6].includes(new Date(d.date + "T12:00:00Z").getUTCDay()),
  );
}

export function initials(name) {
  return (
    String(name || "")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => Array.from(word)[0] || "")
      .join("")
      .toLocaleUpperCase("uk-UA") || "•"
  );
}
