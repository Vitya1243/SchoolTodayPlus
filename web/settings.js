import {
  settingsGroup,
  settingIcon,
  settingSwitch,
  settingChoices,
} from "./settings-controls.js";
import { cacheSizes } from "./offline.js";
import {
  el,
  button,
  icon,
  navigationStyle,
  saveNavigationStyle,
} from "./ui.js";
export const settingsTitles = {
  settings: "Налаштування SchoolToday+",
  "settings-push": "Push-сповіщення",
  "settings-appearance": "Оформлення",
  "settings-calendar": "Календар щоденника",
  "settings-sessions": "Активні сеанси",
  "settings-confirmations": "Підтвердження дій",
  "settings-offline": "Дані та сховище",
};
const themes = [
  ["system", "Системна"],
  ["light", "Світла"],
  ["dark", "Темна"],
];
const navigation = [
  ["regular", "Звичайна"],
  ["floating", "Плаваюча"],
];
export function settingsMenu(actions) {
  const list = el("div", undefined, "menu-list pref-menu");
  const appearance = window.vTodayAppearance;
  const values = [];
  for (const [title, entries] of [
    [
      "Персоналізація",
      [
        [
          "appearance",
          "palette",
          "violet",
          () => themes.find(([key]) => key === appearance?.mode())?.[1],
        ],
        [
          "calendar",
          "calendar",
          "green",
          () => (appearance?.diaryScale() ?? 85) + "%",
        ],
      ],
    ],
    [
      "На пристрої",
      [
        [
          "push",
          "bell",
          "coral",
          () =>
            typeof Notification === "undefined"
              ? ""
              : Notification.permission === "denied"
                ? "Заблоковано"
                : "",
        ],
        ["offline", "storage", "blue"],
      ],
    ],
    [
      "Безпека",
      [
        [
          "confirmations",
          "shield",
          "amber",
          () => (actions.confirmationEnabled?.() ? "Увімкнено" : "Вимкнено"),
        ],
        ["sessions", "devices", "teal"],
      ],
    ],
  ]) {
    const group = settingsGroup(title);
    for (const [key, symbol, tone, read] of entries) {
      const id = "settings-" + key;
      const row = button("", () => actions.settings(id), "menu-row");
      row.setAttribute("aria-label", settingsTitles[id]);
      const value = el("span", "", "pref-value");
      if (read)
        values.push(() => {
          value.textContent = read();
          row.setAttribute("aria-description", value.textContent);
        });
      row.append(
        settingIcon(symbol, tone),
        el("span", settingsTitles[id], "pref-name"),
        value,
        icon("next"),
      );
      group.lastElementChild.append(row);
    }
    list.append(group);
  }
  list.refresh = () => values.forEach((fn) => fn());
  list.refresh();
  return list;
}

function themePreview(mode) {
  const demo = el("span", undefined, "pref-theme");
  demo.dataset.mode = mode;
  demo.setAttribute("aria-hidden", "true");
  demo.append(el("i"), el("i"), el("i"));
  return demo;
}
function navigationPreview(style) {
  const demo = el("span", undefined, "pref-nav");
  demo.dataset.style = style;
  demo.setAttribute("aria-hidden", "true");
  for (const name of ["daybook", "diary", "other", "profile"])
    demo.append(icon(name));
  return demo;
}
function lessonPreview() {
  const box = el("div", undefined, "pref-example daybook-view");
  box.setAttribute("aria-label", "Приклад картки уроку");
  const card = el("div", undefined, "lesson-card");
  const head = el("div", undefined, "lesson-heading");
  head.append(el("h3", "Алгебра"), el("span", "11", "pref-mark"));
  const task = el("div", undefined, "lesson-homework");
  const text = el("div", undefined, "source-document");
  text.append(el("p", "Розв’яжи рівняння з вправи 24."));
  task.append(el("h4", "ДЗ на поточний урок"), text);
  card.append(
    head,
    el("div", "08:30–09:15", "lesson-secondary lesson-time"),
    task,
  );
  box.append(card);
  return box;
}
const appearanceWindows = new WeakSet();
function editHexColor(id, appearance, saveColor, initialColor) {
  const item = initialColor
    ? { color: initialColor }
    : appearance.customColors().find((entry) => entry.id === id);
  if (!item || document.querySelector("#custom-color-editor")) return;
  const dialog = el("dialog");
  dialog.id = "custom-color-editor";
  dialog.setAttribute("aria-labelledby", "custom-color-title");
  const title = el("h2", "Змінити колір");
  title.id = "custom-color-title";
  const label = el("label", "Колір у форматі #RRGGBB"),
    input = el("input");
  input.name = "customColorHex";
  input.value = item.color;
  input.maxLength = 7;
  input.required = true;
  input.pattern = "#[0-9a-fA-F]{6}";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.autofocus = true;
  label.append(input);
  input.addEventListener("input", () => {
    if (/^#[\da-f]{6}$/i.test(input.value)) saveColor(input.value);
  });
  const done = button(
    "Готово",
    () => {
      if (!input.checkValidity()) {
        input.reportValidity();
        return;
      }
      saveColor(input.value);
      dialog.close();
    },
    "primary-button",
  );
  const controls = el("div", undefined, "dialog-actions");
  controls.append(done);
  dialog.append(title, label, controls);
  const back = () => dialog.close();
  window.addEventListener("popstate", back);
  dialog.addEventListener(
    "close",
    () => {
      window.removeEventListener("popstate", back);
      dialog.remove();
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
}
function accentPicker(root) {
  const appearance = window.vTodayAppearance;
  if (!appearance) return;
  const field = el("fieldset", undefined, "accent-picker");
  field.append(el("legend", "Акцентний колір"));
  const choices = el("div", undefined, "accent-choices");
  const status = el("p", "", "muted settings-note");
  status.setAttribute("role", "status");
  const savedMessage = (saved) => {
    status.textContent = saved ? "" : "Колір діятиме до закриття застосунку.";
  };
  for (const preset of appearance.accents) {
    const option = button(
      "",
      () => savedMessage(appearance.setAccent(preset.id)),
      "accent-option",
    );
    option.dataset.accentOption = preset.id;
    const swatch = el("span", undefined, "accent-swatch");
    swatch.style.setProperty("--swatch", preset.color);
    swatch.style.setProperty(
      "--swatch-ink",
      appearance.swatchInk(preset.color),
    );
    if (preset.secondary) {
      swatch.classList.add("accent-standard");
      swatch.style.setProperty("--swatch-secondary", preset.secondary);
    }
    swatch.append(icon("check"));
    option.append(swatch, el("span", preset.label));
    choices.append(option);
  }
  const customList = el("div", undefined, "accent-custom-list");
  const rows = new Map();
  const add = button(
    "+ Додати колір",
    () => {
      const result = appearance.addCustomColor();
      if (!result) return;
      savedMessage(result.saved);
      rows.get(result.id)?.select.focus({ preventScroll: true });
    },
    "secondary-button accent-add",
  );
  const makeRow = (item) => {
    const node = el("div", undefined, "accent-custom");
    node.dataset.customId = item.id;
    const select = button(
      "",
      () => savedMessage(appearance.setAccent("custom:" + item.id)),
      "accent-custom-select",
    );
    const name = el("strong"),
      hex = el("span", undefined, "accent-hex");
    select.append(name, hex);
    const native = el("input");
    native.type = "color";
    const saveColor = (color) => {
      if (!appearance.customColors().some((entry) => entry.id === item.id))
        return;
      savedMessage(appearance.updateCustomColor(item.id, color));
    };
    const editor =
      native.type === "color"
        ? native
        : button("", () => editHexColor(item.id, appearance, saveColor), "");
    editor.classList.add("accent-custom-editor");
    if (editor === native) {
      native.name = "accentCustom";
      native.addEventListener("input", () => saveColor(native.value));
      native.addEventListener("change", () => saveColor(native.value));
    }
    const remove = button(
      "",
      () => {
        const index = appearance
          .customColors()
          .findIndex((entry) => entry.id === item.id);
        savedMessage(appearance.removeCustomColor(item.id));
        const next =
          customList.children[Math.min(index, customList.children.length - 1)];
        (next?.querySelector(".accent-custom-select") || add).focus({
          preventScroll: true,
        });
      },
      "icon-button accent-custom-remove",
    );
    remove.append(icon("close"));
    node.append(editor, select, remove);
    node.addEventListener("click", (event) => {
      if (!event.target.closest("button,input"))
        savedMessage(appearance.setAccent("custom:" + item.id));
    });
    return { node, editor, select, name, hex, remove };
  };
  field.append(
    choices,
    customList,
    add,
    el(
      "p",
      "Торкнися зразка для редагування. До 6 власних кольорів.",
      "muted settings-note",
    ),
    status,
  );
  root.append(field);
  root.refreshAppearance = () => {
    const value = appearance.accent();
    for (const option of choices.children)
      option.setAttribute(
        "aria-pressed",
        String(option.dataset.accentOption === value),
      );
    const colors = appearance.customColors(),
      ids = new Set(colors.map((item) => item.id));
    for (const [id, row] of rows) {
      if (!ids.has(id)) {
        row.node.remove();
        rows.delete(id);
      }
    }
    for (const [index, item] of colors.entries()) {
      let row = rows.get(item.id);
      if (!row) {
        row = makeRow(item);
        rows.set(item.id, row);
        customList.append(row.node);
      }
      const label =
        index === 0 ? "Власний колір" : "Власний колір " + (index + 1);
      row.name.textContent = label;
      row.hex.textContent = item.color.toUpperCase();
      const selected = value === "custom:" + item.id;
      row.node.classList.toggle("selected", selected);
      row.select.setAttribute("aria-pressed", String(selected));
      row.editor.setAttribute("aria-label", "Змінити " + label.toLowerCase());
      row.remove.setAttribute("aria-label", "Видалити " + label.toLowerCase());
      row.editor.style.setProperty("--custom-color", item.color);
      if (row.editor.tagName === "INPUT" && row.editor.value !== item.color)
        row.editor.value = item.color;
    }
    add.disabled = colors.length >= appearance.maxCustomColors;
    root.refreshChoices?.();
    const glassSwitch = root.querySelector('input[name="liquidGlass"]');
    if (glassSwitch) glassSwitch.checked = appearance.liquidGlass();
    root.refreshGlass?.();
    root.refreshBackground?.();
  };
  root.refreshAppearance();
}
function observeAppearance() {
  if (!appearanceWindows.has(window)) {
    // One listener, without retaining detached/cached screens.
    window.addEventListener("vtoday-appearance-change", () => {
      document.querySelectorAll(".settings-view").forEach((view) => {
        view.refreshAppearance?.();
      });
    });
    window.addEventListener("vtoday-glass-change", () => {
      document
        .querySelectorAll('[data-settings="settings-appearance"]')
        .forEach((view) => view.refreshGlass?.());
    });
    appearanceWindows.add(window);
  }
}
function backgroundPicker(root, previousField) {
  const appearance = window.vTodayAppearance;
  if (!appearance?.backgrounds) return;
  const theme = appearance.theme();
  const presets =
    theme === "dark" ? appearance.darkBackgrounds : appearance.backgrounds;
  const field = el("fieldset", undefined, "accent-picker background-picker"),
    choices = el("div", undefined, "accent-choices background-choices"),
    status = el("p", "", "muted settings-note");
  field.dataset.backgroundTheme = theme;
  field.append(
    el("legend", theme === "dark" ? "Фон темної теми" : "Фон світлої теми"),
  );
  status.setAttribute("role", "status");
  const save = (value) => {
    const saved = appearance.setBackground(value, theme);
    status.textContent = saved
      ? ""
      : "Застосовано. Браузер заборонив збереження.";
  };
  for (const preset of presets) {
    const option = button("", () => save(preset.id), "accent-option");
    option.dataset.backgroundOption = preset.id;
    const swatch = el("span", undefined, "accent-swatch");
    swatch.style.setProperty("--swatch", preset.color);
    swatch.style.setProperty(
      "--swatch-ink",
      theme === "dark" ? "#e4edf2" : "#203544",
    );
    swatch.append(icon("check"));
    option.append(swatch, el("span", preset.label));
    choices.append(option);
  }
  const custom = el("div", undefined, "accent-custom background-custom"),
    select = button("", () => save("custom"), "accent-custom-select"),
    hex = el("span", undefined, "accent-hex"),
    native = el("input");
  select.append(el("strong", "Власний фон"), hex);
  native.type = "color";
  const editor =
    native.type === "color"
      ? native
      : button(
          "",
          () =>
            editHexColor(
              null,
              appearance,
              save,
              appearance.customBackground(theme),
            ),
          "",
        );
  editor.classList.add("accent-custom-editor");
  editor.setAttribute("aria-label", "Змінити власний колір фону");
  if (editor === native) {
    native.name = "backgroundCustom";
    native.addEventListener("input", () => save(native.value));
    native.addEventListener("change", () => save(native.value));
  }
  custom.append(editor, select);
  field.append(
    choices,
    custom,
    el(
      "p",
      theme === "dark"
        ? "Світлі відтінки автоматично затемнюються."
        : "Темні відтінки автоматично освітлюються.",
      "muted settings-note",
    ),
    status,
  );
  if (previousField) previousField.replaceWith(field);
  else root.append(field);
  root.refreshBackground = () => {
    if (appearance.theme() !== theme) {
      backgroundPicker(root, field);
      return;
    }
    const selected = appearance.background(theme);
    for (const option of choices.children)
      option.setAttribute(
        "aria-pressed",
        String(option.dataset.backgroundOption === selected),
      );
    custom.classList.toggle("selected", selected === "custom");
    select.setAttribute("aria-pressed", String(selected === "custom"));
    const color = appearance.customBackground(theme);
    hex.textContent = color.toUpperCase();
    if (editor === native && native.value !== color) native.value = color;
    editor.style.setProperty("--custom-color", color);
  };
  root.refreshBackground();
}
function glassControls(root, glassSwitch, status) {
  const appearance = window.vTodayAppearance;
  const controls = el("div", undefined, "liquid-controls");
  const content = el("div", undefined, "liquid-controls-content");
  const sliders = [];
  const supported = appearance.glassTuning();
  controls.id = "liquid-glass-controls";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Параметри Liquid Glass");
  glassSwitch.setAttribute("aria-controls", controls.id);
  for (const [name, title] of [
    ["refraction", "Інтенсивність заломлення"],
    ["blur", "Інтенсивність розмиття"],
    ["opacity", "Непрозорість скла"],
    ["elasticity", "Інтенсивність пружності"],
    ["ambient", "Постійні відблиски"],
    ["highlights", "Відблиски під час взаємодії"],
  ]) {
    // A previously installed PWA can serve its cached appearance.js once
    // while the replacement service worker installs the new shell.
    if (!Object.hasOwn(supported, name)) continue;
    const label = el("label", undefined, "liquid-control");
    const range = el("input");
    const value = el("span", "", "liquid-control-value");
    range.type = "range";
    range.min = "0";
    range.max = String(appearance.glassMaximum?.(name) ?? 100);
    range.step = "1";
    range.name = name;
    value.setAttribute("aria-hidden", "true");
    let saved;
    range.addEventListener("input", () => {
      saved = appearance.setGlassTuning(name, range.valueAsNumber);
    });
    range.addEventListener("change", () => {
      status.textContent = saved
        ? ""
        : "Параметри застосовано до закриття застосунку.";
    });
    label.append(el("span", title), value, range);
    content.append(label);
    sliders.push({ name, range, value });
  }
  content.append(
    button(
      "Скинути параметри скла",
      () => {
        status.textContent = appearance.resetGlassTuning()
          ? "Стандартні параметри скла відновлено."
          : "Стандартні параметри застосовано до закриття застосунку.";
      },
      "secondary-button liquid-controls-reset",
    ),
  );
  root.refreshGlass = () => {
    const open = appearance.liquidGlass();
    const tuning = appearance.glassTuning();
    controls.classList.toggle("open", open);
    controls.inert = !open;
    controls.setAttribute("aria-hidden", String(!open));
    for (const { name, range, value } of sliders) {
      const selected = String(tuning[name]);
      const label = selected + "%";
      if (range.value !== selected) range.value = selected;
      if (value.textContent !== label) {
        value.textContent = label;
        range.setAttribute("aria-valuetext", label);
        range.style.setProperty(
          "--liquid-control-progress",
          (tuning[name] / Number(range.max)) * 100 + "%",
        );
      }
    }
  };
  controls.append(content);
  root.refreshGlass();
  return controls;
}
function resetAppearanceButton(root, actions) {
  const section = el("div", undefined, "appearance-reset-section");
  const status = el("p", "", "muted settings-note");
  status.setAttribute("role", "status");
  const apply = () => {
    const saved = window.vTodayAppearance.reset();
    actions.navigationStyle?.();
    root.refreshAppearance?.();
    status.textContent = saved
      ? "Стандартне оформлення відновлено."
      : "Стандартне оформлення застосовано. Браузер заборонив збереження — воно діятиме до закриття застосунку.";
  };
  const reset = button(
    "Скинути оформлення",
    () => {
      if (!actions.confirmationEnabled?.()) return apply();
      if (document.querySelector("#appearance-reset")) return;
      const dialog = el("dialog");
      dialog.id = "appearance-reset";
      dialog.setAttribute("aria-labelledby", "appearance-reset-title");
      const title = el("h2", "Скинути оформлення?");
      title.id = "appearance-reset-title";
      const copy = el(
        "p",
        "Тема стане системною, палітра — стандартною, нижня навігація — плаваючою, фони обох тем — стандартними, масштаб щоденника — 85%. Збережені власні кольори залишаться.",
      );
      copy.id = "appearance-reset-description";
      dialog.setAttribute("aria-describedby", copy.id);
      const cancel = button(
        "Скасувати",
        () => dialog.close(),
        "secondary-button",
      );
      cancel.autofocus = true;
      const confirm = button(
        "Скинути",
        () => {
          apply();
          dialog.close();
        },
        "primary-button",
      );
      const controls = el("div", undefined, "dialog-actions");
      controls.append(cancel, confirm);
      dialog.append(title, copy, controls);
      const back = () => dialog.close();
      window.addEventListener("popstate", back);
      dialog.addEventListener(
        "close",
        () => {
          window.removeEventListener("popstate", back);
          dialog.remove();
          if (reset.isConnected) reset.focus({ preventScroll: true });
        },
        { once: true },
      );
      document.body.append(dialog);
      dialog.showModal();
    },
    "secondary-button",
  );
  section.append(reset, status);
  root.append(section);
}
export function renderSettings(id, actions) {
  observeAppearance();
  const root = el("div", undefined, "settings-view");
  root.dataset.settings = id;
  if (id === "settings") {
    const menu = settingsMenu(actions);
    root.refreshAppearance = menu.refresh;
    root.append(menu);
  } else if (id === "settings-push")
    root.append(el("section", undefined, "push-settings"));
  else if (id === "settings-confirmations") {
    const status = el("p", undefined, "muted settings-note");
    status.setAttribute("role", "status");
    const { row: label, control: input } = settingSwitch(
      "confirmActions",
      "Підтверджувати важливі дії",
    );
    const sync = (root.refreshConfirmation = () => {
      input.checked = actions.confirmationEnabled();
    });
    sync();
    input.addEventListener("focus", sync);
    input.addEventListener("change", () => {
      const saved = actions.setConfirmationEnabled(input.checked);
      if (!saved) sync();
      status.textContent = saved ? "" : "Не вдалося зберегти налаштування.";
    });

    root.append(
      label,
      el(
        "p",
        "Запитувати підтвердження перед видаленням повідомлень, фото профілю та записом змін у Лабораторії. Діє для цього акаунта на пристрої.",
        "muted settings-note",
      ),
      status,
    );
  } else if (id === "settings-appearance") {
    const appearance = window.vTodayAppearance;
    const theme = settingChoices(
      "themeMode",
      "Тема",
      themes,
      () => appearance.mode(),
      (v) => appearance.setMode(v),
      themePreview,
    );
    const nav = settingChoices(
      "navigationStyle",
      "Нижня навігація",
      navigation,
      navigationStyle,
      (v) => {
        const saved = saveNavigationStyle(v);
        actions.navigationStyle?.();
        return saved;
      },
      navigationPreview,
    );
    root.refreshChoices = () => {
      theme.refresh();
      nav.refresh();
    };
    root.append(theme.field);
    accentPicker(root);
    backgroundPicker(root);
    root.append(nav.field);
    const { row: glassLabel, control: glassSwitch } = settingSwitch(
      "liquidGlass",
      "Liquid Glass",
      appearance.liquidGlass(),
    );
    glassLabel.classList.add("liquid-setting");
    glassLabel.firstElementChild.append(
      el("small", "Заломлення, відблиски й пружність", "muted"),
    );
    const glassStatus = el("p", "", "muted settings-note");
    glassStatus.setAttribute("role", "status");
    glassSwitch.addEventListener("change", () => {
      const saved = window.vTodayAppearance?.setLiquidGlass(
        glassSwitch.checked,
      );
      glassStatus.textContent = saved
        ? ""
        : "Застосовано. Браузер заборонив збереження — вибір діятиме до закриття застосунку.";
    });
    root.append(
      glassLabel,
      glassControls(root, glassSwitch, glassStatus),
      glassStatus,
    );
    resetAppearanceButton(root, actions);
  } else if (id === "settings-calendar") {
    const appearance = window.vTodayAppearance;
    const scale = settingChoices(
      "diaryScale",
      "Масштаб карток",
      [70, 80, 85, 90, 100, 110].map((n) => [String(n), n + "%"]),
      () => appearance.diaryScale(),
      (v) => appearance.setDiaryScale(v),
    );
    root.refreshAppearance = scale.refresh;
    scale.field.append(lessonPreview());
    const group = settingsGroup("Календар і домашні завдання");
    for (const [name, title] of [
      ["showWeekends", "Показувати суботу й неділю"],
      ["markHomework", "Позначення виконаного ДЗ"],
      ["showNextHomework", "Показувати ДЗ на наступний урок"],
    ]) {
      const { row, control } = settingSwitch(name, title);
      control.disabled = true;
      group.lastElementChild.append(row);
    }
    const status = el("p", "Завантаження…", "settings-status muted");
    status.setAttribute("role", "status");
    root.append(
      scale.field,
      el(
        "p",
        "85% — стандартний розмір. Масштаб діє лише на цьому пристрої.",
        "settings-note",
      ),
      group,
      el(
        "p",
        "Вибір синхронізується між пристроями. Приховані уроки й позначки ДЗ зберігаються.",
        "settings-note",
      ),
      status,
    );
  } else if (id === "settings-offline") root.append(storagePanel(actions));
  else if (id === "settings-sessions")
    root.append(
      el("p", "Завантаження сеансів…", "settings-status muted"),
      el("div", undefined, "managed-sessions"),
    );
  return root;
}
const when = (n) =>
  n
    ? new Date(n).toLocaleString("uk-UA", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Невідомо";
const place = (s) =>
  [s.city, s.country].filter(Boolean).join(", ") || "Місце невідоме";
export async function mountSettings(
  root,
  api,
  { onWeekends, onHomework, onNextHomework, onLogout },
) {
  const id = root.dataset.settings;
  root.refreshAppearance?.();
  if (id === "settings-offline") return root.firstElementChild.refresh();
  root.refreshConfirmation?.();
  if (!["settings-calendar", "settings-sessions"].includes(id)) return;
  const status = root.querySelector(".settings-status");
  try {
    let state = await api("/api/settings");
    if (!root.isConnected) return;
    if (!state.available) {
      status.textContent = "Доступно у хмарній версії SchoolToday+.";
      return;
    }
    if (id === "settings-calendar") {
      status.textContent = "";
      for (const [name, callback] of [
        ["showWeekends", onWeekends],
        ["markHomework", onHomework],
        ["showNextHomework", onNextHomework],
      ]) {
        const input = root.querySelector('input[name="' + name + '"]');
        const read = (state) =>
          name === "showWeekends" ? !!state[name] : state[name] !== false;
        input.checked = read(state);
        input.disabled = false;
        input.onchange = async () => {
          input.disabled = true;
          const wanted = input.checked;
          try {
            const result = await api("/api/settings", {
              method: "POST",
              data: { action: "preferences", [name]: wanted },
            });
            input.checked = read(result);
            callback?.(input.checked);
            status.textContent = "";
          } catch {
            input.checked = !wanted;
            status.textContent = "Не вдалося зберегти. Спробуй ще раз.";
          } finally {
            input.disabled = false;
          }
        };
      }
      return;
    }
    const list = root.querySelector(".managed-sessions");
    const draw = () => {
      list.replaceChildren();
      status.textContent =
        "Місце визначено приблизно за IP. Активність оновлюється протягом 5 хвилин.";
      if (state.sessions.some((s) => s.migrated))
        list.append(
          el(
            "p",
            "Старі сеанси з’являться після підключення з датою додавання. Загальний вихід охоплює й невидимі сеанси.",
            "muted settings-note",
          ),
        );
      for (const s of state.sessions.sort(
        (a, b) =>
          Number(b.current) - Number(a.current) || b.lastActive - a.lastActive,
      )) {
        const card = el("details", undefined, "managed-session");
        const title = el("summary");
        const copy = el("span", undefined, "session-heading");
        copy.append(
          el("strong", s.device + " · " + s.browser),
          el("small", place(s)),
        );
        if (s.current)
          copy.append(el("small", "Цей пристрій", "current-session"));
        else copy.append(el("small", when(s.lastActive)));
        title.append(
          settingIcon("devices", s.current ? "green" : "blue"),
          copy,
          icon("next"),
        );
        const fields = el("dl", undefined, "session-details");
        for (const [label, value] of [
          ["Система", s.os],
          ["Активність", when(s.lastActive)],
          [s.migrated ? "Додано до списку" : "Вхід", when(s.created)],
          ["Сеанс дійсний до", when(s.expires)],
          ["Регіон", s.region],
          ["Часовий пояс мережі", s.timezone],
          ["Мережа", s.network],
          ["Вузол Cloudflare", s.colo],
        ])
          if (value) fields.append(el("dt", label), el("dd", value));
        card.append(title, fields);
        const revoke = button(
          s.current ? "Вийти на цьому пристрої" : "Завершити сеанс",
          () => {
            const confirm = el("div", undefined, "session-confirm");
            confirm.append(
              el(
                "p",
                s.current
                  ? "Вийти з SchoolToday+ на цьому пристрої?"
                  : "Цей пристрій втратить доступ до SchoolToday+. Для повернення потрібен новий вхід.",
              ),
            );
            const yes = button(
              "Так, завершити",
              async () => {
                yes.disabled = true;
                try {
                  if (s.current) {
                    await onLogout();
                    return;
                  }
                  state = await api("/api/settings", {
                    method: "POST",
                    data: { action: "revoke", target: s.id },
                  });
                  draw();
                } catch {
                  status.textContent =
                    "Не вдалося завершити сеанс. Спробуй ще раз.";
                  yes.disabled = false;
                }
              },
              "secondary-button danger-text",
            );
            delete yes.dataset.read;
            confirm.append(
              yes,
              button(
                "Скасувати",
                () => {
                  confirm.remove();
                  revoke.hidden = false;
                },
                "text-button",
              ),
            );
            revoke.hidden = true;
            card.append(confirm);
          },
          "text-button danger-text",
        );
        delete revoke.dataset.read;
        card.append(revoke);
        list.append(card);
      }
      if (state.sessions.some((s) => !s.current)) {
        const others = button(
          "Вийти з усіх інших пристроїв",
          () => {
            others.disabled = true;
            const confirm = el("div", undefined, "session-confirm");
            const yes = button(
              "Завершити інші сеанси",
              async () => {
                yes.disabled = true;
                try {
                  state = await api("/api/settings", {
                    method: "POST",
                    data: { action: "revoke", others: true },
                  });
                  draw();
                } catch {
                  status.textContent =
                    "Не вдалося завершити сеанси. Спробуй ще раз.";
                  yes.disabled = false;
                }
              },
              "secondary-button danger-text",
            );
            delete yes.dataset.read;
            confirm.append(
              el(
                "p",
                "На інших пристроях знадобиться новий вхід. Цей пристрій залишиться підключеним.",
              ),
              yes,
              button(
                "Скасувати",
                () => {
                  confirm.remove();
                  others.disabled = false;
                },
                "text-button",
              ),
            );
            list.append(confirm);
          },
          "secondary-button danger-text",
        );
        delete others.dataset.read;
        list.append(others);
      }
    };
    draw();
  } catch (e) {
    if (root.isConnected)
      status.textContent =
        e.code === "account-settings-relogin-required"
          ? "Для керування сеансами й синхронізації налаштувань потрібно один раз вийти та ввійти у SchoolToday+ заново."
          : "Не вдалося завантажити. Перевір з’єднання й відкрий цей розділ знову.";
  }
}

const bytes = (n) => {
  if (n === 0) return "0 Б";
  const i = Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
  return (
    Number((n / 1024 ** i).toFixed(1)).toLocaleString("uk-UA") +
    " " +
    ["Б", "КБ", "МБ", "ГБ"][i]
  );
};
function storagePanel(actions) {
  const panel = settingsGroup("Кеш цього акаунта");
  const body = panel.lastElementChild;
  const report = el("div", "Підрахунок…", "pref-usage");
  const status = el("p", "", "settings-note");
  status.setAttribute("role", "status");
  const total = el("p", "", "settings-note");
  const clear = button(
    "Очистити кеш",
    () => {
      clear.hidden = true;
      confirm.hidden = false;
      cancel.focus({ preventScroll: true });
    },
    "text-button danger-text",
  );
  const confirm = el("div", undefined, "session-confirm");
  confirm.hidden = true;
  const cancel = button(
    "Скасувати",
    () => {
      confirm.hidden = true;
      clear.hidden = false;
      clear.focus({ preventScroll: true });
    },
    "text-button",
  );
  const yes = button(
    "Очистити",
    async () => {
      yes.disabled = cancel.disabled = true;
      const success = await actions.clearOffline();
      yes.disabled = cancel.disabled = false;
      confirm.hidden = true;
      clear.hidden = false;
      await panel.refresh();
      status.textContent = success
        ? "Кеш очищено."
        : "Не вдалося очистити кеш.";
    },
    "text-button danger-text",
  );
  delete yes.dataset.read;
  confirm.append(
    el(
      "p",
      "Для повторного відкриття сторінок і вкладень знадобиться інтернет.",
    ),
    cancel,
    yes,
  );
  body.append(report, clear, confirm);
  panel.append(
    status,
    el(
      "p",
      "Очищення не зачіпає чернетки, власні уроки, налаштування й позначки ДЗ, які очікують синхронізації.",
      "settings-note",
    ),
    total,
  );
  panel.refresh = async () => {
    const scope = actions.storageScope();
    total.textContent = "";
    status.textContent = "";
    try {
      const sizes = await cacheSizes(scope);
      const sum = Object.values(sizes).reduce((a, b) => a + b, 0);
      const bar = el("div", undefined, "pref-bar");
      report.replaceChildren(el("strong", "≈ " + bytes(sum)), bar);
      for (const [key, label] of [
        ["views", "Сторінки"],
        ["thumb", "Мініатюри"],
        ["original", "Вкладення"],
      ]) {
        const row = el("div", undefined, "pref-meter");
        const part = el("span");
        part.dataset.size = row.dataset.size = key;
        part.style.width = (sum ? (sizes[key] / sum) * 100 : 0) + "%";
        bar.append(part);
        row.append(el("span", label), el("span", bytes(sizes[key])));
        report.append(row);
      }
      clear.disabled = !sum;
    } catch {
      report.textContent = "Браузер не надав розмір кешу.";
    }
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (Number.isFinite(estimate?.usage))
        total.textContent =
          "Для всього сайту браузер оцінює використання у " +
          bytes(estimate.usage) +
          ". Це включає застосунок та інші локальні дані.";
    } catch {}
  };
  return panel;
}
