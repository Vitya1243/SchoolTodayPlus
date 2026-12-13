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
  const note = el("p", "", "settings-note");
  note.setAttribute("role", "status");
  const controls = [];
  const refresh = () => {
    const selected = String(read());
    for (const radio of controls) radio.checked = radio.value === selected;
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
