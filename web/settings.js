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
  "settings-offline": "Офлайн-дані",
};
export function settingsMenu(actions) {
  const list = el("div", undefined, "menu-list");
  for (const id of Object.keys(settingsTitles).slice(1)) {
    const b = button("", () => actions.settings(id), "menu-row");
    b.append(el("span", settingsTitles[id]), icon("next"));
    list.append(b);
  }
  return list;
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
  const status = el(
    "p",
    "Зберігається на цьому пристрої.",
    "muted settings-note",
  );
  status.setAttribute("role", "status");
  const savedMessage = (
    saved,
    success = "Колір збережено на цьому пристрої.",
  ) => {
    const text = saved
      ? success
      : "Застосовано. Браузер заборонив збереження — колір діятиме до закриття застосунку.";
    if (status.textContent !== text) status.textContent = text;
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
      savedMessage(result.saved, "Новий колір додано.");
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
        savedMessage(appearance.removeCustomColor(item.id), "Колір видалено.");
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
      "До 6 власних кольорів на цьому пристрої. Квадратик змінює колір, плашка — вибирає. Кольори оцінок School Today залишаються незмінними.",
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
    const themeSelect = root.querySelector('select[name="themeMode"]');
    if (themeSelect) themeSelect.value = appearance.mode();
    const navigationSelect = root.querySelector(
      'select[name="navigationStyle"]',
    );
    if (navigationSelect) navigationSelect.value = navigationStyle();
    const glassSwitch = root.querySelector('input[name="liquidGlass"]');
    if (glassSwitch) glassSwitch.checked = appearance.liquidGlass();
    root.refreshGlass?.();
    root.refreshBackground?.();
  };
  root.refreshAppearance();
  if (!appearanceWindows.has(window)) {
    // One listener, without retaining detached/cached screens.
    window.addEventListener("vtoday-appearance-change", () => {
      document
        .querySelectorAll('[data-settings="settings-appearance"]')
        .forEach((view) => view.refreshAppearance?.());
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
      ? "Збережено на цьому пристрої."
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
        ? "Лише для темної теми. Надто світлі власні відтінки затемнюються для читабельності."
        : "Лише для світлої теми. Темні власні відтінки освітлюються для читабельності.",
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
        ? "Параметри скла збережено."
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
  const root = el("div", undefined, "settings-view");
  root.dataset.settings = id;
  if (id === "settings") root.append(settingsMenu(actions));
  else if (id === "settings-push")
    root.append(el("section", undefined, "push-settings"));
  else if (id === "settings-confirmations") {
    const status = el("p", undefined, "muted settings-note");
    status.setAttribute("role", "status");
    const label = el("label", undefined, "setting-row weekend-setting");
    const input = el("input");
    input.type = "checkbox";
    const sync = () => {
      input.checked = actions.confirmationEnabled();
    };
    sync();
    input.addEventListener("focus", sync);
    input.addEventListener("change", () => {
      const saved = actions.setConfirmationEnabled(input.checked);
      if (!saved) sync();
      status.textContent = saved
        ? "Збережено на цьому пристрої."
        : "Не вдалося зберегти налаштування.";
    });
    label.append(el("span", "Підтверджувати важливі дії"), input);
    root.append(
      label,
      el(
        "p",
        "Наприклад, видалення повідомлень, фото профілю та запис змін у Лабораторії. Налаштування зберігається для цього акаунта на пристрої.",
        "muted settings-note",
      ),
      status,
    );
  } else if (id === "settings-appearance") {
    const themeLabel = el("label", undefined, "theme-mode-setting"),
      themeSelect = el("select"),
      themeStatus = el(
        "p",
        "Системна тема повторює оформлення пристрою. Вибір зберігається на цьому пристрої.",
        "muted settings-note",
      );
    themeLabel.append(el("span", "Тема"));
    themeSelect.name = "themeMode";
    for (const [value, text] of [
      ["system", "Системна"],
      ["light", "Світла"],
      ["dark", "Темна"],
    ]) {
      const option = el("option", text);
      option.value = value;
      themeSelect.append(option);
    }
    const syncTheme = () => {
      themeSelect.value = window.vTodayAppearance?.mode() || "system";
    };
    syncTheme();
    // Cached screens also refresh the selector when reached by keyboard/touch.
    themeSelect.addEventListener("focus", syncTheme);
    themeSelect.addEventListener("change", () => {
      const saved = window.vTodayAppearance?.setMode(themeSelect.value);
      themeStatus.textContent = saved
        ? "Збережено на цьому пристрої. Системна тема автоматично враховує оформлення ОС."
        : "Застосовано. Браузер заборонив збереження — вибір діятиме до закриття застосунку.";
    });
    themeLabel.append(themeSelect);
    themeStatus.setAttribute("role", "status");
    root.append(themeLabel, themeStatus);
    accentPicker(root);
    backgroundPicker(root);
    const label = el("label", undefined, "navigation-style-setting"),
      select = el("select"),
      status = el(
        "p",
        "Зберігається на цьому пристрої.",
        "muted settings-note",
      );
    label.append(el("span", "Нижня навігація"));
    select.name = "navigationStyle";
    for (const [value, text] of [
      ["regular", "Звичайна"],
      ["floating", "Плаваюча"],
    ]) {
      const option = el("option", text);
      option.value = value;
      select.append(option);
    }
    select.value = navigationStyle();
    select.addEventListener("change", () => {
      const saved = saveNavigationStyle(select.value);
      actions.navigationStyle?.();
      status.textContent = saved
        ? "Збережено на цьому пристрої."
        : "Застосовано. Браузер заборонив збереження — вибір діятиме до закриття застосунку.";
    });
    label.append(select);
    status.setAttribute("role", "status");
    root.append(label, status);
    const glassLabel = el("label", undefined, "setting-row liquid-setting"),
      glassSwitch = el("input"),
      glassCopy = el("span"),
      glassStatus = el("p", "", "muted settings-note");
    glassSwitch.type = "checkbox";
    glassSwitch.name = "liquidGlass";
    glassSwitch.setAttribute("role", "switch");
    glassSwitch.setAttribute("aria-label", "Liquid Glass");
    glassSwitch.setAttribute("aria-describedby", "liquid-glass-description");
    glassSwitch.checked = window.vTodayAppearance?.liquidGlass() || false;
    glassCopy.append(
      el("strong", "Liquid Glass"),
      el(
        "span",
        "Прозорі панелі з відблисками та заломленням під час прокручування.",
        "muted",
      ),
    );
    glassCopy.lastElementChild.id = "liquid-glass-description";
    glassLabel.append(
      glassCopy,
      glassSwitch,
      el("span", undefined, "liquid-switch"),
    );
    glassLabel.lastElementChild.setAttribute("aria-hidden", "true");
    glassStatus.setAttribute("role", "status");
    glassSwitch.addEventListener("change", () => {
      const saved = window.vTodayAppearance?.setLiquidGlass(
        glassSwitch.checked,
      );
      glassStatus.textContent = saved
        ? "Збережено на цьому пристрої."
        : "Застосовано. Браузер заборонив збереження — вибір діятиме до закриття застосунку.";
    });
    root.append(
      glassLabel,
      glassControls(root, glassSwitch, glassStatus),
      glassStatus,
    );
    resetAppearanceButton(root, actions);
  } else if (id === "settings-calendar") {
    const scaleLabel = el("label", undefined, "diary-scale-setting"),
      scaleSelect = el("select"),
      scaleStatus = el(
        "p",
        "Зберігається на цьому пристрої. Змінює лише картки щоденника.",
        "muted settings-note",
      );
    scaleLabel.append(el("span", "Масштаб щоденника"));
    scaleSelect.name = "diaryScale";
    for (const value of [70, 80, 85, 90, 100, 110]) {
      const option = el(
        "option",
        `${value}%${value === 85 ? " — стандартний" : ""}`,
      );
      option.value = String(value);
      scaleSelect.append(option);
    }
    scaleSelect.value = String(window.vTodayAppearance?.diaryScale() ?? 85);
    scaleStatus.setAttribute("role", "status");
    scaleSelect.addEventListener("change", () => {
      const saved = window.vTodayAppearance?.setDiaryScale(scaleSelect.value);
      scaleStatus.textContent = saved
        ? "Збережено на цьому пристрої. Змінює лише картки щоденника."
        : "Застосовано. Браузер заборонив збереження — вибір діятиме до закриття застосунку.";
    });
    scaleLabel.append(scaleSelect);
    root.append(scaleLabel, scaleStatus);
    const label = el("label", undefined, "setting-row weekend-setting"),
      input = el("input");
    input.type = "checkbox";
    input.name = "showWeekends";
    input.disabled = true;
    label.append(el("span", "Показувати суботу й неділю"), input);
    root.append(
      label,
      el(
        "p",
        "Власні уроки на вихідних зберігаються незалежно від цього налаштування. Вибрана дата з Push також може відкритися окремо.",
        "muted settings-note",
      ),
      el("p", "Завантаження…", "settings-status muted"),
    );
    const homeworkLabel = el("label", undefined, "setting-row weekend-setting"),
      homeworkInput = el("input");
    homeworkInput.type = "checkbox";
    homeworkInput.name = "markHomework";
    homeworkInput.disabled = true;
    homeworkLabel.append(el("span", "Позначення виконаного ДЗ"), homeworkInput);
    root.append(homeworkLabel);
    const nextLabel = el("label", undefined, "setting-row weekend-setting"),
      nextInput = el("input");
    nextInput.type = "checkbox";
    nextInput.name = "showNextHomework";
    nextInput.disabled = true;
    nextLabel.append(el("span", "Показувати ДЗ на наступний урок"), nextInput);
    root.append(nextLabel);
  } else if (id === "settings-offline")
    root.append(
      el(
        "p",
        "Останні відкриті розділи та власні уроки доступні без інтернету на цьому пристрої. Очищення не видаляє дані з сервера й не вимикає Push.",
        "settings-note",
      ),
      button(
        "Очистити офлайн-дані",
        () => actions.clearOffline(),
        "secondary-button",
      ),
    );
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
  if (id === "settings-appearance") {
    root.refreshAppearance?.();
    return;
  }
  if (!["settings-calendar", "settings-sessions"].includes(id)) return;
  const scale = root.querySelector('select[name="diaryScale"]');
  if (scale) scale.value = String(window.vTodayAppearance?.diaryScale() ?? 85);
  const status = root.querySelector(".settings-status");
  try {
    let state = await api("/api/settings");
    if (!root.isConnected) return;
    if (!state.available) {
      status.textContent = "Доступно у хмарній версії SchoolToday+.";
      return;
    }
    if (id === "settings-calendar") {
      const input = root.querySelector('input[name="showWeekends"]');
      input.checked = !!state.showWeekends;
      input.disabled = false;
      status.textContent = "Синхронізується між пристроями твого акаунта.";
      input.onchange = async () => {
        input.disabled = true;
        const wanted = input.checked;
        try {
          state = await api("/api/settings", {
            method: "POST",
            data: { action: "preferences", showWeekends: wanted },
          });
          input.checked = !!state.showWeekends;
          onWeekends(input.checked);
          status.textContent = "Збережено.";
        } catch {
          input.checked = !wanted;
          status.textContent = "Не вдалося зберегти. Спробуй ще раз.";
        } finally {
          input.disabled = false;
        }
      };
      const homework = root.querySelector('input[name="markHomework"]');
      homework.checked = state.markHomework !== false;
      homework.disabled = false;
      homework.onchange = async () => {
        const wanted = homework.checked;
        homework.disabled = true;
        try {
          state = await api("/api/settings", {
            method: "POST",
            data: { action: "preferences", markHomework: wanted },
          });
          homework.checked = state.markHomework !== false;
          onHomework?.(homework.checked);
          status.textContent =
            "Збережено. Позначки ДЗ залишаються у твоєму акаунті.";
        } catch {
          homework.checked = !wanted;
          status.textContent = "Не вдалося зберегти. Спробуй ще раз.";
        } finally {
          homework.disabled = false;
        }
      };
      const nextHomework = root.querySelector('input[name="showNextHomework"]');
      nextHomework.checked = state.showNextHomework !== false;
      nextHomework.disabled = false;
      nextHomework.onchange = async () => {
        const wanted = nextHomework.checked;
        nextHomework.disabled = true;
        try {
          state = await api("/api/settings", {
            method: "POST",
            data: { action: "preferences", showNextHomework: wanted },
          });
          nextHomework.checked = state.showNextHomework !== false;
          onNextHomework?.(nextHomework.checked);
          status.textContent = "Збережено. Позначки виконання не видаляються.";
        } catch {
          nextHomework.checked = !wanted;
          status.textContent = "Не вдалося зберегти. Спробуй ще раз.";
        } finally {
          nextHomework.disabled = false;
        }
      };
      return;
    }
    const list = root.querySelector(".managed-sessions");
    const draw = () => {
      list.replaceChildren();
      status.textContent =
        "Сеанси лише SchoolToday+. Місце приблизне, за IP; VPN і мобільна мережа можуть змінювати його. Активність оновлюється до 5 хвилин. Вкладки одного браузера використовують спільний сеанс.";
      if (state.sessions.some((s) => s.migrated))
        list.append(
          el(
            "p",
            "Сеанси старих версій з’являються після наступного з’єднання. Для них час входу невідомий — показано час додавання до списку. «Вийти з усіх інших пристроїв» також блокує старі сеанси, які ще не з’явилися.",
            "muted settings-note",
          ),
        );
      for (const s of state.sessions.sort(
        (a, b) =>
          Number(b.current) - Number(a.current) || b.lastActive - a.lastActive,
      )) {
        const card = el("article", undefined, "managed-session");
        const title = el("div", undefined, "session-heading");
        title.append(el("h2", `${s.device} · ${s.browser}`));
        if (s.current)
          title.append(el("span", "Цей пристрій", "current-session"));
        card.append(
          title,
          el("p", `${s.os} · ${place(s)}`, "session-location"),
          el("p", `Остання активність: ${when(s.lastActive)}`, "muted"),
        );
        const details = el("details"),
          summary = el("summary", "Деталі сеансу"),
          fields = el("dl", undefined, "session-details");
        for (const [label, value] of [
          [s.migrated ? "Додано до списку" : "Вхід", when(s.created)],
          ["Сеанс дійсний до", when(s.expires)],
          ["Регіон", s.region],
          ["Часовий пояс мережі", s.timezone],
          ["Мережа", s.network],
          ["Вузол Cloudflare", s.colo],
        ])
          if (value) fields.append(el("dt", label), el("dd", value));
        details.append(summary, fields);
        card.append(details);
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
