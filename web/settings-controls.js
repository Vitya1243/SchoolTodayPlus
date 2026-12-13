import { el, icon } from "./ui.js";

export function settingsGroup(title) {
  const group = el("section", undefined, "pref-group");
  group.append(
    el("h2", title, "pref-title"),
    el("div", undefined, "pref-card"),
  );
  return group;
}

export function settingIcon(name, tone) {
  const holder = el("span", undefined, "pref-icon");
  holder.dataset.tone = tone;
  holder.append(icon(name));
  return holder;
}

export function settingSwitch(name, title, checked = false) {
  const row = el("label", undefined, "setting-row pref-toggle");
  const control = el("input");
  control.name = name;
  control.type = "checkbox";
  control.setAttribute("role", "switch");
  control.setAttribute("aria-label", title);
  control.checked = checked;
  const track = el("span", undefined, "liquid-switch");
  track.setAttribute("aria-hidden", "true");
  row.append(el("span", title), control, track);
  return { row, control };
}

// Native radio semantics give each set a single tab stop and arrow navigation.
export function settingChoices(name, title, options, read, save, preview) {
  const field = el("fieldset", undefined, "pref-choices");
  field.dataset.choice = name;
  const items = el("div", undefined, "pref-options");
  const marker = el("span", undefined, "pref-marker");
  marker.setAttribute("aria-hidden", "true");
  items.style.setProperty("--choices", options.length);
  items.append(marker);
  const note = el("p", "", "settings-note");
  note.setAttribute("role", "status");
  const controls = [];
  const refresh = () => {
    const selected = String(read());
    const index = controls.findIndex((radio) => radio.value === selected);
    controls.forEach((radio, i) => {
      radio.checked = i === index;
    });
    marker.style.setProperty("--selected", Math.max(0, index));
  };
  for (const [value, text] of options) {
    const label = el("label");
    const radio = el("input");
    radio.type = "radio";
    radio.name = name;
    radio.value = value;
    const tile = el("span", undefined, "pref-tile");
    if (preview) tile.append(preview(value));
    tile.append(el("span", text));
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      const saved = save(value);
      refresh();
      note.textContent = saved
        ? ""
        : "Вибір діятиме до закриття застосунку. Браузер заборонив збереження.";
    });
    controls.push(radio);
    label.append(radio, tile);
    items.append(label);
  }
  field.append(el("legend", title, "pref-title"), items, note);
  refresh();
  return { field, refresh };
}

// Reverse from the current rendered height, including during rapid taps.
export function revealPanel(panel, open, after) {
  const start = panel.hidden ? 0 : panel.getBoundingClientRect().height;
  panel._motion?.cancel();
  panel.hidden = false;
  panel.inert = !open;
  const finish = () => {
    panel.hidden = !open;
    panel._motion = null;
    after?.();
  };
  if (
    !panel.isConnected ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    finish();
    return;
  }
  const end = open ? panel.getBoundingClientRect().height : 0;
  const motion = panel.animate(
    [
      { height: start + "px", overflow: "hidden", opacity: start ? 1 : 0 },
      { height: end + "px", overflow: "hidden", opacity: open ? 1 : 0 },
    ],
    { duration: open ? 285 : 205, easing: "cubic-bezier(.2,.78,.23,1)" },
  );
  panel._motion = motion;
  motion.onfinish = () => {
    if (panel._motion === motion) finish();
  };
}

export function styleAction(node, symbol) {
  node.classList.add("pref-action");
  if (symbol) node.prepend(icon(symbol));
  return node;
}

const sessionIcon = (device) => {
  if (device === "iPhone" || device === "Телефон") return "smartphone";
  if (device === "iPad" || device === "Планшет") return "tablet";
  return device === "Комп’ютер" ? "computer" : "devices";
};
const place = (s) =>
  [s.city, s.country].filter(Boolean).join(", ") || "Місце невідоме";
export function deviceCard(
  s,
  extra,
  { active = s.current, subtitle = "" } = {},
) {
  const card = el("details", undefined, "managed-session");
  const title = el("summary");
  const copy = el("span", undefined, "session-heading");
  copy.append(
    el("strong", s.device + " · " + s.browser),
    el("small", place(s)),
  );
  if (subtitle) copy.append(el("small", subtitle));
  else if (s.current)
    copy.append(el("small", "Цей пристрій", "current-session"));

  title.append(
    settingIcon(sessionIcon(s.device), active ? "green" : "blue"),
    copy,
    icon("next"),
  );
  const fields = el("dl", undefined, "session-details");
  for (const [label, value] of [
    ["Система", [s.os, s.osVersion].filter(Boolean).join(" ")],
    ["Браузер", s.browserVersion && [s.browser, s.browserVersion].join(" ")],
    ["Рушій", s.engine],
    [
      "Запуск",
      s.launchMode === "pwa"
        ? "Встановлена PWA"
        : s.launchMode === "browser"
          ? "У браузері"
          : "",
    ],
    ...extra,
  ])
    if (value) fields.append(el("dt", label), el("dd", value));
  const body = el("div", undefined, "session-body");
  body.append(fields);
  card.append(title, body);
  title.setAttribute("aria-expanded", "false");
  let expanded = false;
  title.addEventListener("click", (event) => {
    event.preventDefault();
    expanded = !expanded;
    if (!card.open) {
      body.hidden = true;
      card.open = true;
    }
    title.setAttribute("aria-expanded", String(expanded));
    revealPanel(body, expanded, () => {
      card.open = expanded;
    });
  });
  return { card, body };
}
