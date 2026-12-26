import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash, randomUUID } from "node:crypto";
import { displacement, lensPixels } from "../web/liquid-optics.js";

import {
  spring,
  pressScale,
  lensShape,
  pullAmount,
  verticalFrequency,
} from "../web/liquid-motion.js";

test("header press peaks, undershoots and rebounds on the same timeline at 60 and 120 Hz", () => {
  for (const hz of [60, 120]) {
    const press = { value: 0, velocity: 0, target: 0.35 };
    const trace = (seconds) =>
      Array.from({ length: hz * seconds }, () => 1 + pressScale(press, 1 / hz));
    const down = trace(0.5);
    assert.ok(down[0] > 1);
    assert.ok(Math.abs(Math.max(...down) - 1.387) < 0.003);
    assert.ok(Math.abs(down.at(-1) - 1.35) < 0.001);
    press.target = 0;
    const up = trace(1.5);
    assert.ok(Math.abs(up[hz / 5 - 1] - 0.9) < 0.005);
    assert.ok(Math.abs(up[(2 * hz) / 5 - 1] - 1.028) < 0.004);
    assert.equal(up.at(-1), 1);
    press.target = 0.35;
    const tap = pressScale(press, 0.018);
    press.target = 0;
    assert.ok(pressScale(press, 1 / hz) > tap);
  }
});

test("glass springs preserve momentum and match between 60 and 120 Hz", () => {
  const trace = (hz) => {
    const axis = { value: 0, velocity: 0 };
    const samples = [];
    for (const target of [1, -1, 0]) {
      for (let frame = 1; frame <= hz / 10; frame++) {
        spring(axis, target, 1 / hz);
        if (frame % (hz / 60) === 0) samples.push(axis.value);
      }
    }
    assert.ok(Math.abs(axis.value) < 0.1);
    for (let frame = 0; frame < hz; frame++) spring(axis, 0, 1 / hz);
    assert.deepEqual(axis, { value: 0, velocity: 0 });
    return samples;
  };
  const sixty = trace(60);
  const fast = trace(120);
  assert.ok(sixty.every((v, i) => Math.abs(v - fast[i]) < 1e-6));
  const axis = { value: 0.25, velocity: 10 };
  assert.ok(spring(axis, -1, 1 / 120) > 0.25);
});

test("the lens preserves horizontal inertia and rebounds vertically after a stop", () => {
  const trace = (hz) => {
    const x = { value: 0, velocity: 0 },
      y = { value: 0, velocity: 0 };
    const heights = [];
    for (const speed of [2, -3, 0]) {
      const target = Math.tanh(speed / 1.05);
      for (let frame = 1; frame <= hz * (speed ? 0.15 : 0.5); frame++) {
        spring(x, target, 1 / hz);
        spring(y, Math.abs(target), 1 / hz, verticalFrequency);
        const { sx, sy, tx, ty } = lensShape(x.value, y.value, 1);
        assert.equal(sx, 1 + 0.146 * 2 * Math.abs(x.value));
        assert.equal(tx, -1.3 * x.value);
        if (speed && frame === hz * 0.15) {
          assert.ok(sy < 0.84 && ty > 1.8);
        }
        if (!speed && frame % (hz / 60) === 0) heights.push(sy);
      }
    }
    assert.equal(x.value, 0);
    assert.equal(y.value, 0);
    const peak = Math.max(...heights);
    assert.ok(peak > 1.02 && peak < 1.035);
    assert.ok(heights.slice(12).every((h) => Math.abs(h - 1) < 0.002));
    return heights;
  };
  const slow = trace(60),
    fast = trace(120);
  assert.ok(slow.every((h, i) => Math.abs(h - fast[i]) < 1e-6));
  assert.equal(lensShape(1, 1, 0).sx, 1);
  assert.ok(lensShape(1, 1, 2).sx > lensShape(1, 1, 1).sx);
  assert.ok(lensShape(1, 1, 2).sx < 1.42);
});

test("pulls retain useful range past 40px with progressively increasing resistance", () => {
  for (const mobility of [0, 0.5, 1]) {
    const amount = (distance) => pullAmount(distance, mobility);
    assert.equal(amount(2), 0);
    assert.ok(amount(120) - amount(40) > 0.15);
    let lastGain = Infinity;
    for (let offset = 2; offset < 300; offset += 10) {
      const gain = amount(offset + 10) - amount(offset);
      assert.ok(gain > 0 && gain < lastGain);
      lastGain = gain;
    }
  }
});

const source = readFileSync(
  new URL("../web/appearance.js", import.meta.url),
  "utf8",
);
const key = "vtoday-theme-mode";
const accentKey = "vtoday-accent-v3";

test("a rounded glass map leaves the centre and exterior clear and masks corners independently", () => {
  const map = lensPixels(360, 56, 28, 27, 49);
  const sample = (x, y) =>
    map.pixels.slice((y * map.columns + x) * 4, (y * map.columns + x) * 4 + 2);
  assert.deepEqual([...sample(0, 0)], [128, 128]);
  assert.deepEqual([...sample(179, 27)], [128, 128]);
  const [red, top] = sample(179, 4);
  assert.equal(red, 128);
  assert.ok(((top - 128) * displacement) / 255 > 16);
  assert.ok(Math.abs(top + sample(179, 51)[1] - 256) <= 1);
  assert.ok(sample(4, 27)[0] > 150);
  const large = lensPixels(1500, 120, 60, 18, 21);
  assert.equal(large.columns, 512);
  assert.ok(large.rows < 120);
  const coverage = (image, x, y) =>
    image.pixels[(y * image.columns + x) * 4 + 2];
  const sheet = lensPixels(360, 100, [18, 18, 0, 0], 23, 41);
  assert.equal(coverage(sheet, 4, 4), 0);
  assert.equal(coverage(sheet, 180, 50), 0);
  assert.ok(coverage(sheet, 4, 95) > 128);
});

test("continuous glass carries coverage through the centre and joins opposing rays smoothly", () => {
  for (const [profile, height, radius, rim, depth] of [
    ["dock", 56, 28, 27, 49],
    ["diary", 132, 16, 23, 41],
    ["composer", 48, 24, 23, 41],
  ]) {
    const image = lensPixels(390, height, radius, rim, depth, profile);
    const sample = (x, y) => {
      const i = (y * image.columns + x) * 4;
      return [...image.pixels.subarray(i, i + 3)];
    };
    assert.deepEqual(sample(0, 0), [128, 128, 0]);
    const x = 195;
    const centre = height / 2;
    assert.equal(sample(x, centre)[2], 255, profile);
    assert.ok(sample(x, 6)[1] > 165, profile);
    let previous = sample(x, 7)[1];
    for (let y = 8; y < height - 7; y++) {
      const [, shift, coverage] = sample(x, y);
      assert.equal(coverage, 255, profile);
      assert.ok(previous >= shift && previous - shift <= 6, profile);
      assert.ok(
        Math.abs(shift + sample(x, height - 1 - y)[1] - 256) <= 1,
        profile,
      );
      previous = shift;
    }
    if (profile === "dock") assert.ok(sample(x, centre - 6)[1] > 133);
  }
});

test("header buttons are radial and meet the straight sides of a title capsule continuously", () => {
  const sample = (width) => {
    const { pixels } = lensPixels(width, 44, 999, 23, 41, "pill");
    return (x, y) => {
      const offset = (y * width + x) * 4;
      return [...pixels.slice(offset, offset + 3)];
    };
  };
  const button = sample(44);
  const title = sample(132);
  assert.equal(button(0, 0)[2], 0);
  assert.ok(button(21, 6)[1] > 140);
  for (let y = 0; y < 44; y++) {
    for (let x = 0; x < 22; x++) {
      const [dx, dy, coverage] = button(x, y);
      assert.deepEqual(button(y, x), [dy, dx, coverage]);
      assert.deepEqual(title(x, y), button(x, y));
      assert.deepEqual(title(x + 110, y), button(x + 22, y));
    }
    assert.deepEqual(title(22, y), title(75, y));
    assert.equal(title(75, y)[0], 128);
  }
});

test("the lesson lens has continuous coverage without a rectangular inner mask", () => {
  const map = lensPixels(390, 300, [18, 18, 0, 0], 23, 41, "sheet");
  const sample = (x, y, channel = 2) =>
    map.pixels[(y * map.columns + x) * 4 + channel];
  assert.equal(sample(1, 1), 0);
  assert.equal(sample(5, 290), 255);
  for (let y = 3; y < 297; y++) assert.equal(sample(195, y), 255);
  assert.ok(sample(195, 8, 1) > 145);
  assert.ok(sample(8, 150, 0) > 145);
  assert.equal(sample(195, 150, 0), 128);
  assert.equal(sample(195, 150, 1), 128);
});

test("the moving capsule disperses light only in its bevel", () => {
  const { columns, rows, pixels, spectrum } = lensPixels(
    120,
    77,
    39,
    23,
    41,
    "capsule",
  );
  const sample = (map, x, y) => map[(y * columns + x) * 4 + 1];
  const rays = (x, y) =>
    [spectrum[0], pixels, spectrum[1]].map((map) => sample(map, x, y));
  assert.deepEqual(rays(0, 0), [128, 128, 128]);
  assert.deepEqual(rays(60, Math.floor(rows / 2)), [128, 128, 128]);
  const inner = rays(60, 20);
  assert.deepEqual(inner, [inner[1], inner[1], inner[1]]);
  const top = rays(60, 6);
  const bottom = rays(60, rows - 7);
  assert.ok(top[0] > top[1] && top[1] > top[2]);
  assert.ok(top.every((ray, i) => Math.abs(ray + bottom[i] - 256) <= 1));
  // At the dock contours the top ray samples up and the bottom samples down,
  // bringing their displayed positions closer together within the lifted lens.
  assert.ok(rays(60, 10)[1] < 116);
  assert.ok(rays(60, rows - 11)[1] > 140);
  assert.equal(lensPixels(120, 77, 39, 23, 41, "dock").spectrum, undefined);
});

test("diary density applies before paint, persists, validates and resets independently of account data", () => {
  const s = boot();
  assert.equal(s.api.diaryScale(), 85);
  assert.equal(s.styles.get("--diary-scale"), 0.85);
  s.data.set("vtoday-private-marker", "preserved");
  for (const value of [70, 80, 85, 90, 100, 110]) {
    assert.equal(s.api.setDiaryScale(value), true);
    assert.equal(
      boot({
        diaryScale: s.data.get("vtoday-diary-scale-v1"),
      }).api.diaryScale(),
      value,
    );
  }
  for (const value of [null, "", 0, 79, 120, "85;display:none"]) {
    assert.equal(s.api.setDiaryScale(value), false);
    assert.equal(s.api.diaryScale(), 110);
  }
  s.data.set("vtoday-diary-scale-v1", "70");
  s.listeners.storage({ key: "vtoday-diary-scale-v1" });
  assert.equal(s.api.diaryScale(), 70);
  assert.equal(s.styles.get("--diary-scale"), 0.7);
  s.api.reset();
  assert.equal(s.api.diaryScale(), 85);
  assert.equal(s.data.get("vtoday-private-marker"), "preserved");
  assert.equal(boot({ diaryScale: "nonsense" }).api.diaryScale(), 85);
  const blocked = boot({ writeBlocked: true });
  assert.equal(blocked.api.setDiaryScale(70), false);
  blocked.listeners.pageshow();
  assert.equal(blocked.api.diaryScale(), 70);
});
function boot({
  stored,
  accent,
  legacyAccent,
  navigation,
  background,
  darkBackground,
  glass,
  diaryScale,
  dark = false,
  blocked = false,
  writeBlocked = false,
} = {}) {
  const listeners = {},
    mediaListeners = {};
  const data = new Map(stored === undefined ? [] : [[key, stored]]);
  if (accent !== undefined)
    data.set(
      typeof accent === "string" && accent.startsWith("{")
        ? accentKey
        : "vtoday-accent-v2",
      accent,
    );
  if (legacyAccent !== undefined) data.set("vtoday-accent", legacyAccent);
  if (navigation !== undefined) data.set("vtoday-navigation-style", navigation);
  if (background !== undefined)
    data.set("vtoday-light-background-v1", background);
  if (darkBackground !== undefined)
    data.set("vtoday-dark-background-v1", darkBackground);
  if (glass !== undefined) data.set("vtoday-liquid-glass", glass);
  if (diaryScale !== undefined) data.set("vtoday-diary-scale-v1", diaryScale);
  const styles = new Map();
  const root = {
      dataset: {},
      style: {
        setProperty: (name, value) => styles.set(name, value),
        removeProperty: (name) => styles.delete(name),
      },
    },
    meta = {},
    select = {};
  const media = {
    matches: dark,
    addEventListener: (name, listener) => (mediaListeners[name] = listener),
  };
  const storage = {
    getItem(name) {
      if (blocked) throw Error("denied");
      return data.get(name) ?? null;
    },
    setItem(name, value) {
      if (blocked || writeBlocked) throw Error("denied");
      data.set(name, value);
    },
    removeItem(name) {
      if (blocked) throw Error("denied");
      data.delete(name);
    },
  };
  const window = {
    matchMedia: () => media,
    addEventListener: (name, listener) => (listeners[name] = listener),
    dispatchEvent: (event) => listeners[event.type]?.(event),
  };
  runInNewContext(source, {
    window,
    localStorage: storage,
    crypto: { randomUUID },
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    document: {
      documentElement: root,
      querySelector: (selector) =>
        selector === "#login:not([hidden])" || selector === "#onboarding[open]"
          ? null
          : { setAttribute: (_, value) => (meta[selector] = value) },
      querySelectorAll: (selector) =>
        selector === 'select[name="themeMode"]' ? [select] : [],
    },
  });
  return {
    api: window.vTodayAppearance,
    root,
    media,
    mediaListeners,
    listeners,
    data,
    select,
    meta,
    styles,
  };
}

test("appearance resolves before app startup, follows the OS only in system mode, and survives reopening", () => {
  const s = boot({ dark: true });
  assert.equal(s.root.dataset.themeMode, "system");
  assert.equal(s.root.dataset.theme, "dark");
  assert.equal(s.meta['meta[name="theme-color"]'], "#111a20");
  assert.equal(s.api.setMode("light"), true);
  s.mediaListeners.change();
  assert.equal(s.root.dataset.theme, "light");
  assert.equal(
    boot({ stored: s.data.get(key), dark: true }).root.dataset.theme,
    "light",
  );
  s.api.setMode("system");
  s.media.matches = false;
  s.mediaListeners.change();
  assert.equal(s.root.dataset.theme, "light");
  s.media.matches = true;
  s.mediaListeners.change();
  assert.equal(s.root.dataset.theme, "dark");
  assert.equal(s.api.setMode("untrusted-value"), false);
  assert.equal(s.api.mode(), "system");
});

test("appearance handles cross-tab changes, bfcache return, cleared/invalid storage and denied persistence", () => {
  const s = boot({ stored: "light", dark: true });
  s.data.set(key, "dark");
  s.listeners.storage({ key });
  assert.equal(s.root.dataset.theme, "dark");
  assert.equal(s.select.value, "dark");
  s.data.set(key, "light");
  s.listeners.pageshow();
  assert.equal(s.root.dataset.theme, "light");
  s.data.clear();
  s.listeners.storage({ key: null });
  assert.equal(s.api.mode(), "system");
  assert.equal(boot({ stored: "invalid", dark: false }).api.mode(), "system");
  const privateMode = boot({ blocked: true });
  assert.equal(privateMode.api.setMode("dark"), false);
  privateMode.listeners.pageshow();
  assert.equal(privateMode.root.dataset.theme, "dark");
});

test("online/offline shells load appearance before blocking styles and precache both theme assets", () => {
  const { styles } = JSON.parse(
    readFileSync(new URL("../web/shell-version.json", import.meta.url), "utf8"),
  );
  const path = (name) =>
    styles.find((value) => value.startsWith("/" + name + "."));
  for (const file of ["index.html", "offline.html"]) {
    const html = readFileSync(
      new URL("../web/" + file, import.meta.url),
      "utf8",
    );
    const bootAt = html.indexOf('<script src="/appearance.js"></script>');
    assert.ok(bootAt > 0 && bootAt < html.indexOf(`href="${path("themes")}"`));
    assert.ok(bootAt < html.indexOf(`href="${path("style")}"`));
    assert.ok(
      html.indexOf(`href="${path("glass")}"`) >
        html.indexOf(`href="${path("style")}"`),
    );
  }
  const sw = readFileSync(new URL("../web/sw.js", import.meta.url), "utf8");
  for (const asset of ["appearance.js", "themes.css", "glass.css"])
    assert.ok(sw.includes('"/' + asset + '"'));
  for (const style of styles) assert.ok(sw.includes(JSON.stringify(style)));
});

test("first login enables optics only on an unconfigured device", () => {
  const fresh = boot();
  fresh.api.initializeFirstLogin();
  assert.equal(fresh.api.liquidGlass(), true);
  assert.equal(fresh.data.get("vtoday-liquid-glass"), "optics");
  fresh.api.setLiquidGlass(false);
  fresh.api.initializeFirstLogin();
  assert.equal(fresh.api.liquidGlass(), false);
  for (const options of [
    { glass: "off" },
    { glass: "optics" },
    { glass: "on" },
    { stored: "dark" },
    { accent: "mint" },
    { legacyAccent: "mint" },
    { background: "warm" },
    { blocked: true },
  ]) {
    const s = boot(options);
    const before = [...s.data];
    s.api.initializeFirstLogin();
    assert.equal(s.api.liquidGlass(), options.glass === "optics");
    assert.deepEqual([...s.data], before);
  }
  const temporary = boot({ writeBlocked: true });
  temporary.api.setLiquidGlass(false);
  temporary.api.initializeFirstLogin();
  assert.equal(temporary.api.liquidGlass(), false);
});

test("existing glass preferences apply before paint, persist independently and reset without losing colors or account settings", () => {
  const s = boot({ glass: "optics", stored: "dark", accent: "purple" });
  assert.equal(s.root.dataset.glass, "on");
  assert.equal(s.api.liquidGlass(), true);
  const colors = JSON.stringify(s.api.customColors());
  const tokens = JSON.stringify([...s.styles]);
  s.data.set("vtoday-push-marker", "retained");
  assert.equal(s.api.setLiquidGlass(false), true);
  assert.equal(s.root.dataset.glass, "off");
  assert.equal(JSON.stringify([...s.styles]), tokens);
  assert.equal(s.api.mode(), "dark");
  assert.equal(s.api.accent(), "purple");
  assert.equal(s.api.setLiquidGlass("on"), false);
  s.api.setLiquidGlass(true);
  assert.equal(
    boot({ glass: s.data.get("vtoday-liquid-glass") }).api.liquidGlass(),
    true,
  );
  s.api.reset();
  assert.equal(s.api.liquidGlass(), false);
  assert.equal(s.data.get("vtoday-liquid-glass"), "off");
  assert.equal(JSON.stringify(s.api.customColors()), colors);
  assert.equal(s.data.get("vtoday-push-marker"), "retained");
  for (const glass of [undefined, "on", "invalid", "true", "<style>"])
    assert.equal(boot({ glass }).root.dataset.glass, "off");
});

test("glass follows cross-tab/bfcache updates and remains usable when persistence is blocked", () => {
  const s = boot();
  s.data.set("vtoday-liquid-glass", "optics");
  s.listeners.storage({ key: "vtoday-liquid-glass" });
  assert.equal(s.api.liquidGlass(), true);
  s.data.delete("vtoday-liquid-glass");
  s.listeners.pageshow();
  assert.equal(s.api.liquidGlass(), false);
  const denied = boot({ blocked: true });
  assert.equal(denied.api.setLiquidGlass(true), false);
  denied.listeners.pageshow();
  assert.equal(denied.root.dataset.glass, "on");
});

test("glass tuning accepts zero, restores per-field defaults and resets independently", () => {
  const key = "vtoday-liquid-glass-tuning-v1";
  const s = boot({ glass: "optics", stored: "dark" });
  const standard =
    '{"refraction":60,"blur":10,"opacity":70,"highlights":35,"ambient":30,"elasticity":100}';
  assert.equal(JSON.stringify(s.api.glassTuning()), standard);
  assert.equal(s.api.setGlassTuning("refraction", 0), true);
  assert.equal(s.api.setGlassTuning("highlights", 0), true);
  assert.equal(s.api.setGlassTuning("ambient", 21), true);
  assert.equal(s.styles.get("--glass-ambient"), "21%");
  assert.equal(s.api.setGlassTuning("elasticity", 0), true);
  assert.equal(s.api.setGlassTuning("elasticity", 200), true);
  for (const invalid of [-1, 201, 30.5, "100", NaN])
    assert.equal(s.api.setGlassTuning("elasticity", invalid), false);
  assert.equal(s.api.setGlassTuning("opacity", 100), true);
  assert.equal(s.api.setGlassTuning("blur", 50), true);
  assert.equal(s.styles.get("--glass-blur"), "4px");
  assert.equal(s.styles.get("--glass-highlights"), "0%");
  assert.equal(s.api.setGlassTuning("blur", 101), false);
  assert.equal(s.api.setGlassTuning("blur", 2.5), false);
  assert.equal(s.api.setGlassTuning("__proto__", 10), false);
  const reopened = boot();
  reopened.data.set(key, s.data.get(key));
  reopened.listeners.pageshow();
  assert.equal(reopened.api.glassTuning().refraction, 0);
  assert.equal(reopened.api.glassTuning().highlights, 0);
  assert.equal(reopened.api.glassTuning().opacity, 100);
  assert.equal(reopened.api.glassTuning().ambient, 21);
  assert.equal(reopened.api.glassTuning().elasticity, 200);
  assert.equal(reopened.api.glassTuning().blur, 50);
  reopened.data.set(key, '{"blur":15,"highlights":50}');
  reopened.listeners.storage({ key });
  assert.equal(reopened.api.glassTuning().blur, 15);
  assert.equal(reopened.api.glassTuning().highlights, 50);
  reopened.data.set(key, '{"blur":"25","highlights":0,"refraction":-1}');
  reopened.listeners.storage({ key });
  assert.equal(reopened.api.glassTuning().blur, 10);
  assert.equal(reopened.api.glassTuning().highlights, 0);
  assert.equal(reopened.api.glassTuning().refraction, 60);
  assert.equal(reopened.api.glassTuning().ambient, 0);
  assert.equal(reopened.api.glassTuning().elasticity, 100);
  reopened.data.set(key, '{"highlights":76,"elasticity":999}');
  reopened.listeners.storage({ key });
  assert.equal(reopened.api.glassTuning().highlights, 76);
  assert.equal(reopened.api.glassTuning().ambient, 30);
  assert.equal(reopened.api.glassTuning().elasticity, 100);
  assert.equal(reopened.api.glassTuning().opacity, 70);
  assert.equal(s.api.resetGlassTuning(), true);
  assert.equal(JSON.stringify(s.api.glassTuning()), standard);
  assert.equal(s.api.liquidGlass(), true);
  assert.equal(s.api.mode(), "dark");
  s.api.setGlassTuning("opacity", 0);
  s.api.reset();
  assert.equal(s.data.get(key), standard);
  assert.equal(s.api.liquidGlass(), false);
  const denied = boot({ writeBlocked: true });
  assert.equal(denied.api.setGlassTuning("blur", 0), false);
  denied.listeners.pageshow();
  assert.equal(denied.api.glassTuning().blur, 0);
});

const themes = readFileSync(
  new URL("../web/themes.css", import.meta.url),
  "utf8",
);
const darkTokens = Object.fromEntries(
  [
    ...themes
      .split(':root[data-theme="dark"]')[1]
      .matchAll(/--([\w-]+): (#[a-f0-9]+);/g),
  ].map((m) => [m[1], m[2]]),
);
function luminance(hex) {
  const rgb = hex
    .slice(1)
    .match(/../g)
    .map((n) => parseInt(n, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a, b) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test("glass label colors contrast with their local halo and assessment colors stay readable on opaque cards", () => {
  const light = Object.fromEntries(
    [
      ...themes
        .split(':root[data-theme="dark"]')[0]
        .matchAll(/--([\w-]+): (#[a-f0-9]+);/g),
    ].map((m) => [m[1], m[2]]),
  );
  const mix = (a, b, amount) => {
    const rgb = (s) =>
      (s.length === 4
        ? s
            .slice(1)
            .split("")
            .map((n) => n + n)
        : s.slice(1).match(/../g)
      ).map((n) => parseInt(n, 16));
    const x = rgb(a),
      y = rgb(b);
    return (
      "#" +
      x
        .map((v, i) =>
          Math.round(v * amount + y[i] * (1 - amount))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  };
  // WCAG helper accepts six-digit colors.
  light.surface = "#ffffff";
  const s = boot();
  for (const theme of ["light", "dark"]) {
    const base = theme === "light" ? light : darkTokens;
    assert.ok(
      contrast(mix(base["nav-muted"], base.ink, 0.35), base.surface) >= 4.5,
      `${theme} inactive tabs against the text halo`,
    );
    for (const accent of [
      "standard",
      "pink",
      "orange",
      "#ffffff",
      "#000000",
      "#ff00ff",
    ]) {
      const p = { ...base, ...s.api.palette(accent, theme) };
      const card = mix(base.surface, base.bg, 0.94);
      for (const role of [
        "ink",
        "muted",
        "grade-regular",
        "grade-homework",
        "grade-independent",
        "grade-control",
        "grade-dictation",
        "grade-thematic",
        "grade-neutral",
      ])
        assert.ok(contrast(p[role], card) >= 4.5, `${theme} ${accent} ${role}`);
    }
  }
});
test("dark text, assessment semantics and critical UI states have readable contrast", () => {
  for (const bg of ["bg", "surface", "grade-target-bg"]) {
    for (const ink of [
      "ink",
      "muted",
      "blue",
      "mint",
      "grade-regular",
      "grade-homework",
      "grade-independent",
      "grade-control",
      "grade-dictation",
      "grade-thematic",
      "grade-neutral",
    ]) {
      assert.ok(
        contrast(darkTokens[ink], darkTokens[bg]) >= 4.5,
        `${ink} on ${bg}`,
      );
    }
  }
  for (const [ink, bg] of [
    ["homework-ink", "homework-bg"],
    ["homework-label", "homework-bg"],
    ["warning-ink", "warning-bg"],
    ["today-ink", "today-bg"],
    ["nav-active-ink", "nav-active-bg"],
    ["on-accent", "primary-bg"],
  ]) {
    assert.ok(
      contrast(darkTokens[ink], darkTokens[bg]) >= 4.5,
      `${ink} on ${bg}`,
    );
  }
});

test("accent preferences validate input, persist before paint, follow theme changes and preserve the default palette", () => {
  const s = boot({ accent: "purple", dark: true });
  assert.equal(s.root.dataset.accent, "purple");
  assert.equal(s.styles.get("--mint"), s.api.palette("purple", "dark").mint);
  const darkInk = s.styles.get("--mint");
  s.api.setMode("light");
  assert.notEqual(s.styles.get("--mint"), darkInk);
  assert.equal(s.api.setAccent("#Ab12Cd"), true);
  assert.equal(s.api.accentColor(), "#ab12cd");
  assert.equal(
    boot({ accent: s.data.get(accentKey) }).api.accentColor(),
    "#ab12cd",
  );
  for (const invalid of [
    "#fff",
    "red",
    "#123456; color:red",
    "url(https://example.invalid)",
    null,
    {},
    "unknown",
  ])
    assert.equal(s.api.setAccent(invalid), false);
  assert.equal(s.api.accentColor(), "#ab12cd");
  s.styles.set("--visible-height", "800px");
  s.api.setAccent("standard");
  assert.deepEqual([...s.styles.keys()].sort(), [
    "--diary-scale",
    "--visible-height",
  ]);
  assert.equal(boot({ accent: "invalid" }).api.accent(), "standard");
  const ephemeral = boot({ blocked: true });
  assert.equal(ephemeral.api.setAccent("orange"), false);
  ephemeral.listeners.pageshow();
  assert.equal(ephemeral.api.accent(), "orange");
});

test("accent sync handles another tab and clearing storage independently of theme mode", () => {
  const s = boot({ stored: "dark", accent: "blue" });
  s.data.set(
    accentKey,
    JSON.stringify({ selected: "pink", colors: s.api.customColors() }),
  );
  s.listeners.storage({ key: accentKey });
  assert.equal(s.api.accent(), "pink");
  assert.equal(s.api.mode(), "dark");
  s.data.set(
    accentKey,
    JSON.stringify({ selected: "green", colors: s.api.customColors() }),
  );
  s.listeners.pageshow();
  assert.equal(s.api.accent(), "green");
  s.data.delete(accentKey);
  s.data.delete("vtoday-accent-v2");
  s.listeners.storage({ key: accentKey });
  assert.equal(s.api.accent(), "standard");
  assert.deepEqual([...s.styles.keys()], ["--diary-scale"]);
});

test("every accent and extreme custom color keeps readable active states in both themes without changing assessment colors", () => {
  const s = boot();
  const seeds = [
    ...s.api.accents.filter((p) => p.id !== "standard").map((p) => p.id),
    "#ffffff",
    "#000000",
    "#ffff00",
    "#00ff00",
    "#0000ff",
    "#ff00ff",
    "#00ffff",
    "#777777",
    "#123456",
  ];
  for (const theme of ["light", "dark"]) {
    for (const seed of seeds) {
      const p = s.api.palette(seed, theme);
      for (const bg of [
        theme === "dark" ? "#1a272f" : "#ffffff",
        p["nav-active-bg"],
        p["selected-bg"],
      ])
        assert.ok(contrast(p.mint, bg) >= 4.5, `${seed} ${theme} active ink`);
      assert.ok(
        contrast(p["on-accent"], p["primary-bg"]) >= 4.5,
        `${seed} ${theme} button`,
      );
      assert.ok(
        contrast(p["on-accent"], p["primary-hover"]) >= 4.5,
        `${seed} ${theme} button hover`,
      );
      for (const name of [
        "bg",
        "surface",
        "ink",
        "muted",
        ...Object.keys(darkTokens).filter((n) =>
          /^(today|warning|danger|grade-(?!target-))/.test(n),
        ),
      ])
        assert.equal(name in p, false, `preserve semantic role ${name}`);
      for (const name of [
        "button-border",
        "filter-border",
        "input-border-legacy",
        "input-border",
        "surface-hover",
        "post-border",
        "post-bg",
        "badge-border",
        "lesson-border",
        "personal-form-border",
      ])
        assert.ok(p[name], `complete decorative role ${name}`);
      const gradeTokens =
        theme === "dark"
          ? darkTokens
          : Object.fromEntries(
              [
                ...themes
                  .split(':root[data-theme="dark"]')[0]
                  .matchAll(/--([\w-]+): (#[a-f0-9]+);/g),
              ].map((m) => [m[1], m[2]]),
            );
      for (const category of [
        "regular",
        "homework",
        "independent",
        "control",
        "dictation",
        "thematic",
        "neutral",
      ])
        assert.ok(
          contrast(gradeTokens["grade-" + category], p["grade-target-bg"]) >=
            4.5,
          `grade ${category} on selected row ${seed} ${theme}`,
        );
    }
  }
});

test("standard is first and default; legacy mint migrates without changing appearance, new mint is a single hue", () => {
  const fresh = boot();
  assert.equal(fresh.api.accent(), "standard");
  assert.equal(fresh.api.accents[0].id, "standard");
  assert.equal(fresh.api.accents.length, 7);
  assert.deepEqual([...fresh.styles.keys()], ["--diary-scale"]);
  for (const dark of [false, true]) {
    const migrated = boot({ legacyAccent: "mint", dark });
    assert.equal(migrated.api.accent(), "standard");
    assert.deepEqual([...migrated.styles.keys()], ["--diary-scale"]);
    migrated.api.setAccent("mint");
    assert.equal(migrated.styles.get("--mint"), migrated.styles.get("--blue"));
    assert.ok(migrated.styles.size > 0);
    assert.equal(
      boot({
        accent: migrated.data.get(accentKey),
        legacyAccent: "mint",
      }).api.accent(),
      "mint",
    );
  }
  for (const choice of ["purple", "orange"])
    assert.equal(boot({ legacyAccent: choice }).api.accent(), choice);
  assert.equal(boot({ legacyAccent: "#a1b2c3" }).api.accentColor(), "#a1b2c3");
});

test("custom colors survive preset selection, reload and reset; editing and selecting are independent", () => {
  const s = boot({ accent: "#aabbcc" });
  const first = s.api.customColors()[0];
  assert.equal(first.color, "#aabbcc");
  assert.equal(s.api.accent(), "custom:" + first.id);
  s.api.setAccent("purple");
  assert.equal(s.api.customColors()[0].color, "#aabbcc");
  assert.equal(s.api.setAccent("custom:" + first.id), true);
  assert.equal(s.api.accentColor(), "#aabbcc");
  assert.equal(s.api.updateCustomColor(first.id, "#Ab1234"), true);
  assert.equal(s.api.accentColor(), "#ab1234");
  const copy = s.api.customColors();
  copy[0].color = "#ffffff";
  assert.equal(s.api.customColors()[0].color, "#ab1234");
  s.api.reset();
  assert.equal(s.api.accent(), "standard");
  const reopened = boot({ accent: s.data.get(accentKey) });
  assert.equal(reopened.api.accent(), "standard");
  assert.equal(reopened.api.customColors()[0].color, "#ab1234");
  assert.equal(reopened.api.setAccent("custom:" + first.id), true);
  assert.equal(reopened.api.accentColor(), "#ab1234");
});

test("six stable custom identities support duplicate hues, deletion and an intentionally empty collection", () => {
  const s = boot();
  while (s.api.customColors().length < 6)
    assert.equal(s.api.addCustomColor().saved, true);
  assert.equal(s.api.addCustomColor(), null);
  const colors = s.api.customColors();
  assert.equal(new Set(colors.map((item) => item.id)).size, 6);
  s.api.updateCustomColor(colors[0].id, "#556677");
  s.api.updateCustomColor(colors[1].id, "#556677");
  s.api.removeCustomColor(colors[0].id);
  assert.equal(s.api.accent(), "custom:" + colors[1].id);
  assert.equal(
    s.api.customColors().find((item) => item.id === colors[1].id).color,
    "#556677",
  );
  s.api.removeCustomColor(colors[1].id);
  assert.equal(s.api.accent(), "standard");
  assert.equal(s.api.removeCustomColor("missing"), false);
  assert.equal(s.api.updateCustomColor("missing", "#123456"), false);
  for (const item of s.api.customColors()) s.api.removeCustomColor(item.id);
  assert.equal(s.api.customColors().length, 0);
  assert.equal(
    boot({ accent: s.data.get(accentKey) }).api.customColors().length,
    0,
  );
  assert.equal(s.api.addCustomColor().saved, true);
  assert.equal(s.api.customColors().length, 1);
});

test("custom state validates input and updates atomically across tabs; failed migration/reset never discards saved legacy color", () => {
  const s = boot(),
    id = "0123456789abcdef0123456789abcdef";
  const record = JSON.stringify({
    selected: "custom:" + id,
    colors: [
      { id, color: "#AbCdEf" },
      { id, color: "#112233" },
      { id: "bad", color: "url(x)" },
    ],
  });
  s.data.set(accentKey, record);
  s.listeners.storage({ key: accentKey });
  assert.equal(s.api.customColors().length, 1);
  assert.equal(s.api.accentColor(), "#abcdef");
  assert.equal(s.styles.get("--mint"), s.api.palette("#abcdef", "light").mint);
  assert.equal(s.api.updateCustomColor(id, "#fff; color:red"), false);
  assert.equal(s.api.accentColor(), "#abcdef");
  assert.equal(
    boot({ accent: '{"colors":[],"selected":"custom:missing"}' }).api.accent(),
    "standard",
  );
  const quota = boot({ accent: "#aabbcc", writeBlocked: true });
  assert.equal(quota.api.reset(), false);
  assert.equal(quota.data.get("vtoday-accent-v2"), "#aabbcc");
  assert.equal(quota.api.customColors()[0].color, "#aabbcc");
});

test("reset restores every registered appearance preference, preserves unrelated data, and survives reload", () => {
  const s = boot({
    stored: "dark",
    accent: "purple",
    navigation: "regular",
    legacyAccent: "blue",
  });
  s.data.set("vtoday-auth-change", "untouched-auth-marker");
  s.data.set("vtoday-push-marker", "untouched-push-marker");
  s.styles.set("--visible-height", "700px");
  assert.equal(s.api.reset(), true);
  assert.equal(s.api.mode(), "system");
  assert.equal(s.api.accent(), "standard");
  assert.equal(s.api.navigationStyle(), "floating");
  assert.equal(s.meta["#navigation"], "floating");
  assert.deepEqual([...s.styles.keys()].sort(), [
    "--diary-scale",
    "--visible-height",
  ]);
  assert.equal(s.data.has("vtoday-accent"), false);
  assert.equal(s.data.get("vtoday-auth-change"), "untouched-auth-marker");
  assert.equal(s.data.get("vtoday-push-marker"), "untouched-push-marker");
  const reopened = boot({
    stored: s.data.get(key),
    accent: s.data.get(accentKey),
    navigation: s.data.get("vtoday-navigation-style"),
  });
  assert.equal(reopened.api.mode(), "system");
  assert.equal(reopened.api.accent(), "standard");
  assert.equal(reopened.api.navigationStyle(), "floating");
  const quota = boot({
    stored: "dark",
    accent: "pink",
    navigation: "regular",
    writeBlocked: true,
  });
  assert.equal(quota.api.reset(), false);
  quota.listeners.pageshow();
  assert.equal(quota.api.mode(), "system");
  assert.equal(quota.api.accent(), "standard");
  assert.equal(quota.api.navigationStyle(), "floating");
});

test("surface elevation follows the canvas and restores the stock palette", () => {
  const s = boot({ dark: true });
  const get = (name) => s.styles.get("--" + name);
  for (const accent of ["standard", "pink", "#ffea00"]) {
    s.api.setBackground("standard", "dark");
    s.api.setAccent(accent);
    const before = Object.fromEntries(s.styles);
    const savedAccent = s.data.get(accentKey);
    s.api.setBackground("neutral", "dark");
    assert.equal(get("bg"), "#141619");
    assert.equal(get("surface"), "#21262b");
    assert.equal(get("line"), "#343c44");
    assert.equal(get("lesson-border"), get("line"));
    assert.equal(s.data.get(accentKey), savedAccent);
    assert.equal(get("primary-bg"), before["--primary-bg"]);
    assert.equal(get("mint"), before["--mint"]);
    const restored = boot({
      dark: true,
      darkBackground: s.data.get("vtoday-dark-background-v1"),
      accent: savedAccent,
    });
    assert.equal(restored.api.background("dark"), "neutral");
    assert.equal(restored.styles.get("--surface"), get("surface"));
    s.api.setBackground("standard", "dark");
    assert.deepEqual(Object.fromEntries(s.styles), before);
  }
});

test("custom canvases preserve contrast, grade and status semantics with independent accents", () => {
  const s = boot();
  const light = Object.fromEntries(
    [
      ...themes
        .split(':root[data-theme="dark"]')[0]
        .matchAll(/--([\w-]+): (#[a-f0-9]{6});/g),
    ].map((m) => [m[1], m[2]]),
  );
  for (const theme of ["light", "dark"]) {
    s.api.setMode(theme);
    const base =
      theme === "dark" ? darkTokens : { ...light, "on-accent": "#ffffff" };
    for (const accent of [
      "standard",
      "orange",
      "#ff00ff",
      "#ffffff",
      "#000000",
    ]) {
      s.api.setAccent(accent);
      s.api.setBackground("standard", theme);
      const primaryBefore = s.styles.get("--primary-bg");
      for (const color of [
        "#000000",
        "#ffffff",
        "#ff0000",
        "#00ffff",
        "#0000ff",
        "#ffff00",
        "#ffe7cd",
        "#e0e1ff",
        "#12251a",
        "#261520",
        "#404040",
      ]) {
        s.api.setBackground(color, theme);
        const get = (name) => s.styles.get("--" + name) || base[name];
        assert.equal(s.api.customBackground(theme), color);
        assert.notEqual(get("homework-border"), get("line"));
        assert.notEqual(get("homework-bg"), get("surface"));
        assert.ok(contrast(get("homework-label"), get("homework-bg")) >= 4.5);
        assert.equal(s.styles.get("--primary-bg"), primaryBefore);
        for (const name of Object.keys(base).filter((name) =>
          /^(grade-(regular|homework|independent|control|dictation|thematic|neutral)|warning-|status-|attendance-|today-|danger-|homework-done-)/.test(
            name,
          ),
        )) {
          assert.equal(get(name), base[name]);
          if (name.startsWith("grade-"))
            for (const role of ["surface", "grade-target-bg"])
              assert.ok(contrast(get(name), get(role)) >= 4.5, [
                theme,
                accent,
                color,
                name,
                role,
              ]);
        }
        for (const role of [
          "surface",
          "soft-panel",
          "mint-soft",
          "bg",
          "series-bg",
        ])
          for (const ink of ["ink", "muted"])
            assert.ok(contrast(get(ink), get(role)) >= 4.5, [
              theme,
              accent,
              color,
              ink,
              role,
            ]);
        assert.ok(contrast(get("nav-active-ink"), get("nav-active-bg")) >= 4.5);
        assert.ok(contrast(get("primary-bg"), get("on-accent")) >= 4.5);
      }
    }
  }
});

test("light background presets persist independently, adapt custom contrast and leave dark surfaces untouched", () => {
  const s = boot();
  assert.equal(s.api.background(), "standard");
  assert.equal(s.api.backgroundColor(), "#f1f3f1");
  s.api.setBackground("warm");
  assert.equal(s.styles.get("--bg"), "#f2ede4");
  s.api.setBackground("#d9e7e1");
  assert.equal(s.api.background(), "custom");
  assert.equal(s.api.customBackground(), "#d9e7e1");
  s.api.setBackground("warm");
  s.api.setBackground("custom");
  assert.equal(s.api.customBackground(), "#d9e7e1");
  const reopened = boot({
    background: s.data.get("vtoday-light-background-v1"),
  });
  assert.equal(reopened.api.background(), "custom");
  assert.equal(reopened.api.customBackground(), "#d9e7e1");
  reopened.api.setBackground("#000000");
  assert.notEqual(reopened.api.backgroundColor(), "#000000");
  assert.equal(reopened.api.setBackground("url(bad)"), false);
  reopened.api.setMode("dark");
  assert.equal(reopened.styles.has("--bg"), false);
  assert.equal(reopened.meta['meta[name="theme-color"]'], "#111a20");
  reopened.api.reset();
  assert.equal(reopened.api.background(), "standard");
  assert.equal(reopened.api.customBackground(), "#000000");
});

test("existing light background choices keep their exact selection and custom color", () => {
  for (const selected of ["standard", "mint", "gray", "warm", "custom"]) {
    const record = JSON.stringify({ selected, custom: "#e2ebe8" });
    const s = boot({ background: record });
    assert.equal(s.api.background(), selected);
    assert.equal(s.api.customBackground(), "#e2ebe8");
    assert.equal(s.data.get("vtoday-light-background-v1"), record);
    if (selected === "mint") assert.equal(s.styles.get("--bg"), "#e5eee9");
  }
});

test("the old original light background migrates to standard without losing custom or dark choices", () => {
  const record = JSON.stringify({ selected: "original", custom: "#e2ebe8" });
  const darkRecord = JSON.stringify({ selected: "navy", custom: "#23202b" });
  const s = boot({ background: record, darkBackground: darkRecord });
  assert.equal(s.api.background(), "standard");
  assert.equal(s.api.backgroundColor(), "#f1f3f1");
  assert.equal(
    s.api.backgrounds.some((p) => p.id === "original"),
    false,
  );
  assert.equal(s.api.customBackground(), "#e2ebe8");
  assert.equal(s.api.background("dark"), "navy");
  assert.equal(s.data.get("vtoday-dark-background-v1"), darkRecord);
  s.listeners.pageshow();
  assert.equal(s.api.background(), "standard");
  s.api.setBackground(s.api.background());
  assert.equal(
    JSON.parse(s.data.get("vtoday-light-background-v1")).selected,
    "standard",
  );
  assert.equal(s.api.setBackground("original"), false);
  s.api.setBackground("custom");
  assert.equal(s.api.backgroundColor(), "#e2ebe8");
});

test("dark backgrounds persist independently and follow the resolved system theme", () => {
  const s = boot();
  s.api.setBackground("mint");
  s.api.setBackground("navy", "dark");
  assert.equal(s.styles.get("--bg"), "#e5eee9");
  s.media.matches = true;
  s.mediaListeners.change();
  assert.equal(s.api.theme(), "dark");
  assert.equal(s.styles.get("--bg"), "#101c2c");
  assert.equal(s.meta['meta[name="theme-color"]'], "#101c2c");
  s.api.setBackground("#23202b", "dark");
  s.api.setBackground("graphite", "dark");
  s.api.setBackground("custom", "dark");
  assert.equal(s.api.backgroundColor("dark"), "#23202b");
  s.api.setMode("light");
  assert.equal(s.styles.get("--bg"), "#e5eee9");
  const reopened = boot({
    dark: true,
    background: s.data.get("vtoday-light-background-v1"),
    darkBackground: s.data.get("vtoday-dark-background-v1"),
  });
  assert.equal(reopened.styles.get("--bg"), "#23202b");
  assert.equal(reopened.api.background(), "mint");
  reopened.api.reset();
  assert.equal(reopened.api.background("dark"), "standard");
  assert.equal(reopened.api.customBackground("dark"), "#23202b");
  assert.equal(reopened.styles.has("--bg"), false);
  reopened.media.matches = false;
  reopened.mediaListeners.change();
  assert.equal(reopened.meta['meta[name="theme-color"]'], "#f1f3f1");
});

test("dark background validation, cross-tab updates and unavailable storage stay safe", () => {
  const s = boot({ dark: true });
  for (const preset of s.api.darkBackgrounds) {
    s.api.setBackground(preset.id, "dark");
    assert.equal(s.api.backgroundColor("dark"), preset.color);
    assert.ok(contrast(s.api.backgroundColor("dark"), "#a9bac5") >= 4.7);
  }
  s.api.setBackground("#ffffff", "dark");
  assert.notEqual(s.api.backgroundColor("dark"), "#ffffff");
  assert.ok(contrast(s.api.backgroundColor("dark"), "#a9bac5") >= 4.7);
  assert.equal(s.api.customBackground("dark"), "#ffffff");
  assert.equal(s.api.setBackground("url(bad)", "dark"), false);
  s.data.set(
    "vtoday-dark-background-v1",
    JSON.stringify({ selected: "forest", custom: "#131a20" }),
  );
  s.listeners.storage({ key: "vtoday-dark-background-v1" });
  assert.equal(s.styles.get("--bg"), "#13221e");
  s.data.delete("vtoday-dark-background-v1");
  s.listeners.pageshow();
  assert.equal(s.styles.has("--bg"), false);
  const denied = boot({ dark: true, writeBlocked: true });
  assert.equal(denied.api.setBackground("warm", "dark"), false);
  denied.listeners.pageshow();
  assert.equal(denied.styles.get("--bg"), "#221c1a");
});

test("the full-size lesson ray field matches the original trace byte for byte", () => {
  const { pixels, columns, rows } = lensPixels(
    758,
    414,
    [18, 18, 0, 0],
    23,
    41,
    "sheet",
  );
  assert.deepEqual([columns, rows], [512, 280]);
  assert.equal(
    createHash("sha256").update(pixels).digest("hex"),
    "67308c4e1bd0e846713a3a178a4b37c7a0a58dcfd29ce07545099c505928c0cf",
  );
});

test("dialog rim optimization preserves every byte of the original displacement and coverage", () => {
  for (const [width, height, expected] of [
    [
      836,
      584,
      "c147d9c57a1e391776d95515ceb37406dffc1b3b21833850add1d99fe2afdc3d",
    ],
    [
      370,
      717,
      "b4a0dffd0adae7003b1b6e2a29a4655b9ffb69defb668da02a6e59e40f2f0e27",
    ],
  ]) {
    const { pixels } = lensPixels(width, height, 28, 23, 41);
    assert.equal(createHash("sha256").update(pixels).digest("hex"), expected);
  }
});

test("editor glass has a symmetric tapered bevel with a clear native centre", () => {
  for (const [width, height] of [
    [370, 710],
    [836, 608],
    [300, 264],
  ]) {
    const { pixels, columns, rows } = lensPixels(
      width,
      height,
      28,
      19,
      16,
      "editor",
    );
    const ray = (x, y) =>
      Array.from(
        pixels.slice((y * columns + x) * 4, (y * columns + x) * 4 + 3),
      );
    const horizontal = Math.floor(columns / 2),
      vertical = Math.floor(rows / 2);
    assert.deepEqual(ray(horizontal, vertical), [128, 128, 0]);
    assert.deepEqual(ray(0, 0), [128, 128, 0]);
    for (let i = 0; i < Math.ceil((21 * columns) / width); i++) {
      const [x, y, alpha] = ray(i, vertical);
      assert.deepEqual(ray(columns - 1 - i, vertical), [256 - x, 128, alpha]);
      assert.equal(y, 128);
      const v = ray(horizontal, i);
      assert.deepEqual(ray(horizontal, rows - 1 - i), [128, 256 - v[1], v[2]]);
      assert.ok(Math.abs(v[1] - x) <= 2);
      const distance = ((i + 0.5) * width) / columns;
      if (distance > 4 && distance < 10) assert.ok(x >= 135 && alpha === 255);
      if (distance >= 19) assert.deepEqual([x, y, alpha], [128, 128, 0]);
    }
    const corner = ray(
      Math.round((11 * columns) / width),
      Math.round((11 * rows) / height),
    );
    assert.ok(corner[0] > 128 && Math.abs(corner[0] - corner[1]) <= 2);
  }
});
