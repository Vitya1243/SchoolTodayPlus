// A blocking, same-origin head script applies the palette before first paint.
// Keep this independent of account data, the app module and network requests.
(() => {
  const KEY = "vtoday-theme-mode";
  // v1's "mint" meant the original two-color palette, not a single-hue accent.
  // Read it only as a migration fallback so existing choices keep their meaning.
  const ACCENT_KEY = "vtoday-accent-v3";
  const PREVIOUS_ACCENT_KEY = "vtoday-accent-v2";
  const LEGACY_ACCENT_KEY = "vtoday-accent";
  const NAVIGATION_KEY = "vtoday-navigation-style";
  const modes = new Set(["light", "dark", "system"]);
  const BACKGROUND_KEY = "vtoday-light-background-v1";
  const DARK_BACKGROUND_KEY = "vtoday-dark-background-v1";
  const backgrounds = Object.freeze(
    [
      { id: "standard", label: "Стандартний", color: "#f1f3f1" },
      { id: "mint", label: "Сіро-м’ятний", color: "#e5eee9" },
      { id: "gray", label: "Нейтральний", color: "#e9edef" },
      { id: "warm", label: "Теплий", color: "#f2ede4" },
    ].map(Object.freeze),
  );
  const darkBackgrounds = Object.freeze(
    [
      { id: "standard", label: "Стандартний", color: "#111a20" },
      { id: "neutral", label: "Нейтральний", color: "#141619" },
      { id: "graphite", label: "Графітовий", color: "#191b20" },
      { id: "navy", label: "Нічний синій", color: "#101c2c" },
      { id: "forest", label: "Темний м’ятний", color: "#13221e" },
      { id: "warm", label: "Теплий", color: "#221c1a" },
    ].map(Object.freeze),
  );
  const backgroundPresets = { light: backgrounds, dark: darkBackgrounds };
  const defaultBackgrounds = { light: "#f1f3f1", dark: "#111a20" };
  const customBackgrounds = { light: "#e5eee9", dark: "#111a20" };
  const MAX_CUSTOM_COLORS = 6;
  const initialCustomColors = () => [
    { id: "00000000000000000000000000000001", color: "#197d75" },
  ];
  let customColors = initialCustomColors();
  const normalizeHex = (value) =>
    typeof value === "string" && /^#[a-f\d]{6}$/i.test(value)
      ? value.toLowerCase()
      : null;
  const accents = Object.freeze(
    [
      {
        id: "standard",
        label: "Стандартний",
        color: "#197d75",
        secondary: "#356598",
      },
      { id: "mint", label: "Бірюзовий", color: "#197d75" },
      { id: "blue", label: "Синій", color: "#356598" },
      { id: "purple", label: "Фіолетовий", color: "#8055b8" },
      { id: "pink", label: "Рожевий", color: "#b74782" },
      { id: "green", label: "Зелений", color: "#34764b" },
      { id: "orange", label: "Помаранчевий", color: "#b46120" },
    ].map(Object.freeze),
  );
  const normalizeAccent = (value) => {
    if (accents.some((item) => item.id === value)) return value;
    if (customColors.some((item) => "custom:" + item.id === value))
      return value;
    return normalizeHex(value);
  };
  const accentColor = (value) =>
    accents.find((item) => item.id === value)?.color ||
    customColors.find((item) => "custom:" + item.id === value)?.color ||
    value;
  const rgb = (hex) =>
    hex
      .slice(1)
      .match(/../g)
      .map((n) => parseInt(n, 16));
  const mix = (a, b, amount) =>
    "#" +
    rgb(a)
      .map((n, i) =>
        Math.round(n + (rgb(b)[i] - n) * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
  const luminance = (hex) => {
    const values = rgb(hex).map((n) => {
      const c = n / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
  };
  const contrast = (a, b) => {
    const x = luminance(a),
      y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  // Preserve the chosen hue; only mix toward white/black as far as readability
  // requires. Test against both cards and tinted selected states, not just body.
  const readable = (color, backgrounds, toward, minimum = 4.7) => {
    const passes = (candidate) =>
      backgrounds.every((bg) => contrast(candidate, bg) >= minimum);
    if (passes(color)) return color;
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 14; i++) {
      const amount = (lo + hi) / 2;
      if (passes(mix(color, toward, amount))) hi = amount;
      else lo = amount;
    }
    return mix(color, toward, hi);
  };
  function homeworkPalette(surface, accent, dark) {
    const color = accent || (dark ? "#98c5f5" : "#356598");
    const background = mix(surface, color, dark ? 0.15 : 0.115);
    return {
      "homework-bg": background,
      "homework-border": mix(surface, color, dark ? 0.48 : 0.38),
      "homework-label": readable(
        color,
        [background],
        dark ? "#ffffff" : "#000000",
      ),
    };
  }
  // The accent and its button pair are resolved independently of the canvas.
  // Surface-specific text may need more contrast than the button itself.
  const palette = (
    value,
    theme,
    background = theme === "dark" ? "#111a20" : "#f1f3f1",
  ) => {
    const valid = normalizeAccent(value);
    const customCanvas = background !== defaultBackgrounds[theme];
    if (!valid || valid === "standard")
      return customCanvas ? surfacePalette(background, theme) : {};
    const dark = theme === "dark",
      seed = accentColor(valid),
      surface = dark ? "#1a272f" : "#ffffff",
      soft = mix(surface, seed, dark ? 0.2 : 0.09),
      ink = readable(
        seed,
        [surface, soft, defaultBackgrounds[theme]],
        dark ? "#ffffff" : "#000000",
      ),
      onAccent = dark ? "#122432" : "#ffffff",
      primary = readable(ink, [onAccent], dark ? "#ffffff" : "#000000");
    const buttons = {
      "primary-bg": primary,
      "primary-hover": mix(primary, dark ? "#ffffff" : "#000000", 0.1),
      "on-accent": onAccent,
      "checkbox-accent": ink,
    };
    if (customCanvas)
      return { ...buttons, ...surfacePalette(background, theme, seed, ink) };

    // Preserve the original surfaces on both stock backgrounds.
    const border = mix(surface, ink, dark ? 0.6 : 0.44),
      quietBorder = mix(surface, ink, dark ? 0.23 : 0.2),
      fieldBorder = mix(surface, ink, dark ? 0.42 : 0.32),
      neutralTint = mix(surface, seed, dark ? 0.08 : 0.025),
      hover = mix(surface, seed, dark ? 0.1 : 0.04);
    const roles = {
      blue: ink,
      mint: ink,
      "mint-soft": soft,
      ...buttons,
      "nav-active-bg": soft,
      "nav-active-ink": ink,
      "selected-bg": soft,
      "selected-border": border,
      "date-bg": soft,
      "date-border": border,
      "border-hover": border,
      "row-hover": mix(surface, seed, 0.06),
      "lesson-pressed-bg": mix(surface, seed, dark ? 0.12 : 0.04),
      "lesson-pressed-border": border,
      "sheet-action-bg": soft,
      "sheet-action-border": border,
      "homework-rule": border,
      ...homeworkPalette(surface, ink, dark),
      // The selected row is decoration; badge/type colors stay independent.
      "grade-target-bg": neutralTint,
      "grade-target-border": border,
      "surface-hover": hover,
      "soft-panel": hover,
      "sheet-grip": fieldBorder,
    };
    for (const name of [
      "line",
      "divider-soft",
      "divider-row",
      "divider-detail",
      "post-border",
      "post-divider",
      "desktop-border",
      "lesson-border",
      "personal-border",
      "personal-form-border",
      "badge-border",
    ])
      roles[name] = quietBorder;
    for (const name of [
      "button-border",
      "filter-border",
      "input-border-legacy",
      "input-border",
    ])
      roles[name] = fieldBorder;
    for (const name of ["badge-bg", "post-bg", "series-bg", "table-head-bg"])
      roles[name] = neutralTint;
    // Older source-view captions used greenish greys. Keep these neutral.
    for (const name of [
      "caption-soft",
      "caption-legacy",
      "subtle-ink",
      "lesson-meta-legacy",
      "secondary-legacy",
      "placeholder-legacy",
      "placeholder-ink",
      "chevron-ink",
      "quiet-ink",
      "nav-muted-legacy",
    ])
      roles[name] = dark ? "#a9bac5" : "#526775";
    return roles;
  };
  // The canvas determines elevation. Only interactive states pick up the accent.
  // These are the limiting fixed grade inks in themes.css.
  const gradeInk = { light: "#3c7e44", dark: "#e89ba8" };
  function surfacePalette(bg, theme, seed, accentInk) {
    const dark = theme === "dark";
    const white = "#ffffff",
      black = "#000000";
    const text = dark ? white : black;
    const paper = dark ? black : white;
    const channels = rgb(bg);
    const spread = Math.max(...channels) - Math.min(...channels);
    // A slight cool cast on charcoal fades away on chromatic backgrounds.
    const lift = (cool) =>
      mix(cool, white, Math.min(1, Math.max(0, spread - 5) / 18));
    const grade = gradeInk[theme];
    const surface = dark
      ? mix(bg, lift("#b7dcfa"), 0.08)
      : readable(mix(bg, white, 0.68), [grade], white, 4.6);
    const line = dark
      ? mix(surface, lift("#a0b9d1"), 0.15)
      : mix(bg, black, 0.095);
    const ink = mix(surface, text, dark ? 0.91 : 0.82);
    const divider = mix(surface, line, 0.66);
    const field = mix(line, text, dark ? 0.13 : 0.09);
    const panel = mix(surface, line, dark ? 0.33 : 0.23);
    const raised = mix(surface, line, dark ? 0.55 : 0.35);
    const muted = readable(
      mix(surface, text, 0.64),
      [surface, bg, raised],
      text,
    );
    const active = accentInk
      ? readable(accentInk, [bg, surface, panel], text, 4.5)
      : dark
        ? "#83d7c8"
        : "#197d75";
    seed ??= active;
    const selected = readable(
      mix(surface, seed, dark ? 0.15 : 0.09),
      [active, muted],
      paper,
      4.5,
    );
    const outline = mix(line, active, dark ? 0.34 : 0.4);

    const target = readable(
      mix(surface, seed, dark ? 0.075 : 0.025),
      [grade],
      paper,
      4.5,
    );
    // Homework has its own reading surface, separate from neutral panels
    // and the green completed state. Keep the stock two-tone theme blue.
    const roles = {
      bg,
      surface,
      ink,
      muted,
      line,
      "soft-panel": panel,
      "surface-hover": raised,
      "row-hover": raised,
      "sheet-grip": mix(line, ink, 0.28),
      "border-hover": field,
      "lesson-pressed-bg": raised,
      "grade-pressed-bg": target,
      "grade-target-bg": target,
      ...homeworkPalette(surface, accentInk, dark),
      "homework-ink": ink,
      "homework-rule": outline,
      "mint-soft": selected,
      "nav-active-ink": active,
    };
    if (accentInk) roles.blue = roles.mint = active;
    const assign = (color, names) => {
      for (const name of names) roles[name] = color;
    };
    assign(line, [
      "lesson-border",
      "personal-border",
      "personal-form-border",
      "badge-border",
      "post-border",
      "desktop-border",
    ]);
    assign(divider, [
      "divider-soft",
      "divider-row",
      "divider-detail",
      "post-divider",
    ]);
    assign(field, [
      "button-border",
      "filter-border",
      "input-border",
      "input-border-legacy",
    ]);
    assign(panel, ["table-head-bg", "post-bg"]);
    assign(raised, ["badge-bg", "series-bg"]);
    assign(selected, [
      "selected-bg",
      "nav-active-bg",
      "sheet-action-bg",
      "date-bg",
    ]);
    assign(outline, [
      "selected-border",
      "lesson-pressed-border",
      "date-border",
      "sheet-action-border",
      "grade-target-border",
    ]);
    assign(muted, [
      "quiet-ink",
      "subtle-ink",
      "caption-soft",
      "caption-legacy",
      "lesson-meta-legacy",
      "secondary-legacy",
      "placeholder-ink",
      "placeholder-legacy",
      "nav-muted",
      "nav-muted-legacy",
      "icon-muted",
      "chevron-ink",
      "topic-ink",
      "number-ink",
    ]);
    assign(mix(ink, muted, 0.4), [
      "grade-date",
      "grade-topic",
      "time-ink",
      "series-ink",
    ]);
    if (dark) {
      roles["material-highlight"] = rgb(mix(surface, white, 0.94)).join(" ");
      roles["material-contact"] = rgb(mix(surface, white, 0.86)).join(" ");
      roles["material-shadow"] = rgb(mix(bg, black, 0.73)).join(" ");
    }
    return roles;
  }
  const backgroundColor = (choice, theme = "light") => {
    const seed =
      backgroundPresets[theme].find((p) => p.id === choice)?.color ||
      customBackgrounds[theme];
    // Reserve enough headroom for lighter dark cards without recoloring grades.
    return theme === "dark"
      ? readable(seed, [gradeInk.dark], "#000000", 6.4)
      : readable(seed, ["#526775"], "#ffffff");
  };
  const readBackground = (stored, theme) => {
    if (stored === null) {
      customBackgrounds[theme] = theme === "dark" ? "#111a20" : "#e5eee9";
      return "standard";
    }
    try {
      if (stored.length > 256) throw Error("oversized");
      const data = JSON.parse(stored);
      customBackgrounds[theme] =
        normalizeHex(data.custom) || defaultBackgrounds[theme];
      // The former light "original" preset is now the standard background.
      const selected =
        theme === "light" && data.selected === "original"
          ? "standard"
          : data.selected;
      return backgroundPresets[theme].some((p) => p.id === selected) ||
        selected === "custom"
        ? selected
        : "standard";
    } catch {
      return "standard";
    }
  };
  const root = document.documentElement;
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  const glassDefaults = Object.freeze({
    refraction: 60,
    blur: 10,
    opacity: 70,
    highlights: 35,
    ambient: 30,
    elasticity: 100,
  });
  const glassMaximum = (name) => (name === "elasticity" ? 200 : 100);
  const validTuning = (name, value) =>
    Number.isInteger(value) && value >= 0 && value <= glassMaximum(name);
  const readGlassTuning = (stored) => {
    try {
      if (!stored || stored.length > 256) return glassDefaults;
      const data = JSON.parse(stored);
      // The old control governed both kinds of light. Respect an explicit opt-out.
      if (data?.highlights === 0 && !Object.hasOwn(data, "ambient"))
        data.ambient = 0;
      return Object.fromEntries(
        Object.entries(glassDefaults).map(([key, fallback]) => [
          key,
          validTuning(key, data?.[key]) ? data[key] : fallback,
        ]),
      );
    } catch {
      return glassDefaults;
    }
  };
  // Register future appearance preferences here: reset covers the full registry,
  // never prefix-deletes localStorage or touches account/offline/Push data.
  const preferences = {
    background: {
      key: BACKGROUND_KEY,
      default: "standard",
      normalize: (v) =>
        backgrounds.some((p) => p.id === v) || v === "custom" ? v : null,
    },
    darkBackground: {
      key: DARK_BACKGROUND_KEY,
      default: "standard",
      normalize: (v) =>
        darkBackgrounds.some((p) => p.id === v) || v === "custom" ? v : null,
    },
    mode: {
      key: KEY,
      default: "system",
      normalize: (v) => (modes.has(v) ? v : null),
    },
    accent: {
      key: ACCENT_KEY,
      default: "standard",
      normalize: normalizeAccent,
    },
    navigation: {
      key: NAVIGATION_KEY,
      default: "floating",
      normalize: (v) => (["regular", "floating"].includes(v) ? v : null),
    },
    glass: {
      key: "vtoday-liquid-glass",
      default: "off",
      // The retired experimental value ("on") does not opt anyone into new optics.
      normalize: (v) => (["optics", "off"].includes(v) ? v : null),
    },
    glassTuning: {
      key: "vtoday-liquid-glass-tuning-v1",
      default: glassDefaults,
      normalize: readGlassTuning,
    },
    diaryScale: {
      key: "vtoday-diary-scale-v1",
      default: "85",
      normalize: (v) =>
        ["70", "80", "85", "90", "100", "110"].includes(String(v))
          ? String(v)
          : null,
    },
  };
  const values = Object.fromEntries(
    Object.entries(preferences).map(([name, pref]) => [name, pref.default]),
  );
  const volatile = new Set();
  let appliedTokens = [];
  const save = (name) => {
    try {
      // Selection and its colors are one atomic record, including across tabs.
      const stored =
        name === "accent"
          ? JSON.stringify({ selected: values.accent, colors: customColors })
          : name === "background" || name === "darkBackground"
            ? JSON.stringify({
                selected: values[name],
                custom:
                  customBackgrounds[
                    name === "darkBackground" ? "dark" : "light"
                  ],
              })
            : name === "glassTuning"
              ? JSON.stringify(values.glassTuning)
              : values[name];
      localStorage.setItem(preferences[name].key, stored);
      volatile.delete(name);
      return true;
    } catch {
      volatile.add(name);
      return false;
    }
  };
  const readAccent = (stored) => {
    if (stored === null) {
      const previous = localStorage.getItem(PREVIOUS_ACCENT_KEY);
      const legacy =
        previous === null ? localStorage.getItem(LEGACY_ACCENT_KEY) : previous;
      const choice =
        previous === null && legacy === "mint" ? "standard" : legacy;
      customColors = initialCustomColors();
      const hex = normalizeHex(choice);
      if (hex) {
        customColors[0].color = hex;
        return "custom:" + customColors[0].id;
      }
      return accents.some((item) => item.id === choice) ? choice : "standard";
    }
    try {
      if (stored.length > 4096) throw Error("oversized");
      const state = JSON.parse(stored);
      if (!state || !Array.isArray(state.colors)) throw Error("invalid");
      const ids = new Set();
      customColors = state.colors
        .filter((item) => {
          if (
            !item ||
            typeof item.id !== "string" ||
            !/^[a-f\d]{32}$/.test(item.id) ||
            !normalizeHex(item.color) ||
            ids.has(item.id)
          )
            return false;
          ids.add(item.id);
          return true;
        })
        .slice(0, MAX_CUSTOM_COLORS)
        .map((item) => ({ id: item.id, color: normalizeHex(item.color) }));
      return accents.some((item) => item.id === state.selected) ||
        customColors.some((item) => "custom:" + item.id === state.selected)
        ? state.selected
        : "standard";
    } catch {
      customColors = initialCustomColors();
      return "standard";
    }
  };
  const read = () => {
    for (const [name, pref] of Object.entries(preferences)) {
      if (volatile.has(name)) continue;
      try {
        const stored = localStorage.getItem(pref.key);
        values[name] =
          name === "accent"
            ? readAccent(stored)
            : name === "background" || name === "darkBackground"
              ? readBackground(
                  stored,
                  name === "darkBackground" ? "dark" : "light",
                )
              : pref.normalize(stored) || pref.default;
      } catch {}
    }
  };
  function applyChrome(theme, background) {
    const loginColor = document.querySelector("#login:not([hidden])")
      ? getComputedStyle(root).getPropertyValue("--login-bg").trim()
      : "";
    const standalone = window.navigator?.standalone === true;
    let color = loginColor || background;
    const guide = document.querySelector("#onboarding[open]");
    if (guide) {
      // Share the glow's exact sRGB endpoint with the system bar.
      const blue = normalizeHex(
        getComputedStyle(root).getPropertyValue("--blue").trim(),
      );
      color = blue ? mix(background, blue, 0.09) : background;
      guide.style.setProperty("--intro-edge", color);
    }
    if (standalone) {
      // iOS samples a fixed top edge independently from the browser theme tag.
      if (root.style.getPropertyValue("--system-edge") !== color) {
        root.dataset.standalone = "ios";
        root.style.setProperty("--system-edge", color);
        // Invalidate the sampled layer even when the page is stationary.
        for (const edge of document.querySelectorAll(".system-edge"))
          edge.replaceWith(edge.cloneNode(false));
      }
    }
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", color);
    document
      .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
      ?.setAttribute(
        "content",
        !standalone && theme === "dark" ? "black" : "default",
      );
  }
  function applyGlassTuning() {
    for (const name of ["blur", "opacity", "highlights", "ambient"]) {
      const value = values.glassTuning[name];
      const token = "--glass-" + name;
      if (value === glassDefaults[name]) root.style.removeProperty(token);
      else
        root.style.setProperty(
          token,
          name === "blur" ? value * 0.08 + "px" : value + "%",
        );
    }
  }
  const apply = () => {
    const { mode, accent, navigation } = values;
    const theme =
      mode === "system" ? (media?.matches ? "dark" : "light") : mode;
    root.dataset.themeMode = mode;
    root.dataset.theme = theme;
    root.dataset.accent = accent;
    root.dataset.glass = values.glass === "optics" ? "on" : "off";
    applyGlassTuning();
    root.style.setProperty("--diary-scale", Number(values.diaryScale) / 100);
    for (const name of appliedTokens) root.style.removeProperty("--" + name);
    const bg = backgroundColor(
      values[theme === "dark" ? "darkBackground" : "background"],
      theme,
    );
    const tokens = palette(accent, theme, bg);
    for (const [name, color] of Object.entries(tokens))
      root.style.setProperty("--" + name, color);
    appliedTokens = Object.keys(tokens);
    applyChrome(theme, bg);
    document.querySelectorAll('select[name="themeMode"]').forEach((select) => {
      select.value = mode;
    });
    document.querySelectorAll('select[name="diaryScale"]').forEach((select) => {
      select.value = values.diaryScale;
    });
    document
      .querySelector("#navigation")
      ?.setAttribute("data-style", navigation);
    window.dispatchEvent(new Event("vtoday-appearance-change"));
  };
  window.vTodayAppearance = Object.freeze({
    syncChrome() {
      const theme = root.dataset.theme;
      applyChrome(
        theme,
        backgroundColor(
          values[theme === "dark" ? "darkBackground" : "background"],
          theme,
        ),
      );
    },
    mode: () => values.mode,
    previewPalette(theme) {
      const bg = backgroundColor(
        values[theme === "dark" ? "darkBackground" : "background"],
        theme,
      );
      const colors = palette(values.accent, theme, bg);
      return {
        bg,
        primary:
          colors["primary-bg"] || (theme === "dark" ? "#98c5f5" : "#356598"),
        secondary: colors.mint || (theme === "dark" ? "#83d7c8" : "#197d75"),
      };
    },
    backgrounds,
    darkBackgrounds,
    theme: () => root.dataset.theme,
    background: (theme = "light") =>
      values[theme === "dark" ? "darkBackground" : "background"],
    backgroundColor: (theme = "light") =>
      backgroundColor(
        values[theme === "dark" ? "darkBackground" : "background"],
        theme === "dark" ? "dark" : "light",
      ),
    customBackground: (theme = "light") =>
      customBackgrounds[theme === "dark" ? "dark" : "light"],
    setBackground(value, theme = "light") {
      theme = theme === "dark" ? "dark" : "light";
      const name = theme === "dark" ? "darkBackground" : "background";
      const hex = normalizeHex(value);
      if (hex) {
        customBackgrounds[theme] = hex;
        values[name] = "custom";
      } else if (preferences[name].normalize(value)) values[name] = value;
      else return false;
      const saved = save(name);
      apply();
      return saved;
    },
    accents,
    accent: () => values.accent,
    accentColor: () => accentColor(values.accent),
    maxCustomColors: MAX_CUSTOM_COLORS,
    customColors: () => customColors.map((item) => ({ ...item })),
    addCustomColor() {
      if (customColors.length >= MAX_CUSTOM_COLORS) return null;
      const item = {
        id: crypto.randomUUID().replaceAll("-", ""),
        color: accentColor(values.accent),
      };
      customColors.push(item);
      values.accent = "custom:" + item.id;
      const saved = save("accent");
      apply();
      return { id: item.id, saved };
    },
    updateCustomColor(id, color) {
      const item = customColors.find((entry) => entry.id === id),
        hex = normalizeHex(color);
      if (!item || !hex) return false;
      item.color = hex;
      values.accent = "custom:" + id;
      const saved = save("accent");
      apply();
      return saved;
    },
    removeCustomColor(id) {
      if (!customColors.some((item) => item.id === id)) return false;
      customColors = customColors.filter((item) => item.id !== id);
      if (values.accent === "custom:" + id) values.accent = "standard";
      const saved = save("accent");
      apply();
      return saved;
    },
    navigationStyle: () => values.navigation,
    diaryScale: () => Number(values.diaryScale),
    setDiaryScale(value) {
      const normalized = preferences.diaryScale.normalize(value);
      if (!normalized) return false;
      values.diaryScale = normalized;
      const saved = save("diaryScale");
      apply();
      return saved;
    },
    liquidGlass: () => values.glass === "optics",
    initializeFirstLogin() {
      // Appearance is device-local. Another account may have configured it.
      if (volatile.size) return;
      try {
        const keys = Object.values(preferences).map((pref) => pref.key);
        keys.push(PREVIOUS_ACCENT_KEY, LEGACY_ACCENT_KEY);
        if (keys.some((key) => localStorage.getItem(key) !== null)) return;
      } catch {
        return;
      }
      window.vTodayAppearance.setLiquidGlass(true);
    },
    glassMaximum,
    glassTuning: () => ({ ...values.glassTuning }),
    setGlassTuning(name, value) {
      if (!Object.hasOwn(glassDefaults, name) || !validTuning(name, value))
        return false;
      values.glassTuning = { ...values.glassTuning, [name]: value };
      const saved = save("glassTuning");
      applyGlassTuning();
      window.dispatchEvent(new Event("vtoday-glass-change"));
      return saved;
    },
    resetGlassTuning() {
      values.glassTuning = glassDefaults;
      const saved = save("glassTuning");
      applyGlassTuning();
      window.dispatchEvent(new Event("vtoday-glass-change"));
      return saved;
    },
    setLiquidGlass(value) {
      if (typeof value !== "boolean") return false;
      values.glass = value ? "optics" : "off";
      const saved = save("glass");
      apply();
      return saved;
    },
    setNavigationStyle(value) {
      if (!preferences.navigation.normalize(value)) return false;
      values.navigation = value;
      const saved = save("navigation");
      apply();
      return saved;
    },
    reset() {
      let saved = true;
      let accentSaved = false;
      for (const [name, pref] of Object.entries(preferences)) {
        values[name] = pref.default;
        const ok = save(name);
        if (name === "accent") accentSaved = ok;
        if (!ok) saved = false;
      }
      // Never discard the migration source if saving its colors failed.
      if (accentSaved) {
        try {
          localStorage.removeItem(LEGACY_ACCENT_KEY);
          localStorage.removeItem(PREVIOUS_ACCENT_KEY);
        } catch {
          saved = false;
        }
      }
      apply();
      return saved;
    },
    palette,
    swatchInk: (color) =>
      contrast(color, "#ffffff") >= 4.5 ? "#ffffff" : "#000000",
    setAccent(value) {
      const normalized = normalizeAccent(value);
      if (!normalized) return false;
      const hex = normalizeHex(normalized);
      if (hex) {
        let item = customColors.find((entry) => entry.color === hex);
        if (!item) {
          if (customColors.length >= MAX_CUSTOM_COLORS) return false;
          item = { id: crypto.randomUUID().replaceAll("-", ""), color: hex };
          customColors.push(item);
        }
        values.accent = "custom:" + item.id;
      } else values.accent = normalized;
      const saved = save("accent");
      apply();
      return saved;
    },
    setMode(value) {
      if (!modes.has(value)) return false;
      values.mode = value;
      const saved = save("mode");
      apply();
      return saved;
    },
  });
  read();
  apply();
  const systemChanged = () => {
    if (values.mode === "system") apply();
  };
  if (media?.addEventListener) media.addEventListener("change", systemChanged);
  else media?.addListener?.(systemChanged);
  window.addEventListener("storage", (event) => {
    if (
      ![
        ...Object.values(preferences).map((pref) => pref.key),
        LEGACY_ACCENT_KEY,
        PREVIOUS_ACCENT_KEY,
        null,
      ].includes(event.key)
    )
      return;
    read();
    apply();
  });
  window.addEventListener("pageshow", () => {
    read();
    apply();
  });
})();
