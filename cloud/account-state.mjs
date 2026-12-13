import { laboratoryPreferences } from "../src/laboratory-preferences.mjs";
import { AppError } from "../src/errors.mjs";

const clean = (s, max = 100) =>
  String(s || "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, max);
// Only coarse, display-only hints cross the Worker boundary. No device
// identity or session authorization is derived from the reported platform.
export const deviceFields = [
  "device",
  "os",
  "browser",
  "engine",
  "launchMode",
  "browserVersion",
  "osVersion",
];
export function deviceMetadata(metadata) {
  const defaults = deviceInfo();
  return Object.fromEntries(
    deviceFields.map((key) => [key, clean(metadata?.[key] || defaults[key])]),
  );
}
export function deviceUpdate(metadata, background) {
  if (background || !["pwa", "browser"].includes(metadata?.launchMode))
    return null;
  return deviceMetadata(metadata);
}
const locationFields = [
  "city",
  "country",
  "region",
  "timezone",
  "network",
  "colo",
];
const browsers = [
  ["Edge", /Edg(?:e|A|iOS)?\/([\d.]+)/],
  ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
  ["Opera", /OPR\/([\d.]+)/],
  ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
  ["Chromium", /Chromium\/([\d.]+)/],
  ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
  ["Safari", /Version\/([\d.]+).*Safari\//],
];
export function deviceInfo(agent = "", display = "") {
  const ua = clean(agent, 500);
  const hint = /^(browser|pwa)(-ipad)?$/.exec(display);
  const ipad =
    /iPad/.test(ua) ||
    (/Macintosh/.test(ua) && (hint?.[2] || /Mobile\//.test(ua)));
  const phone = /iPhone|iPod/.test(ua);
  const android = /Android/.test(ua);
  const os = ipad
    ? "iPadOS"
    : phone
      ? "iOS"
      : android
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Macintosh|Mac OS X/.test(ua)
            ? "macOS"
            : /CrOS/.test(ua)
              ? "ChromeOS"
              : /Linux/.test(ua)
                ? "Linux"
                : "Невідома ОС";
  const device = ipad
    ? "iPad"
    : /iPhone/.test(ua)
      ? "iPhone"
      : android || phone
        ? phone || /Mobile/.test(ua)
          ? "Телефон"
          : "Планшет"
        : os === "Невідома ОС"
          ? "Пристрій"
          : "Комп’ютер";
  const [browser, pattern] = browsers.find(([, pattern]) =>
    pattern.test(ua),
  ) || ["Браузер"];
  const version = pattern?.exec(ua)?.[1];
  const engine =
    /AppleWebKit\//.test(ua) && (ipad || phone)
      ? "WebKit"
      : /(?:Chrome|Chromium)\//.test(ua)
        ? "Chromium / Blink"
        : /Gecko\/\d/.test(ua)
          ? "Gecko"
          : /AppleWebKit\//.test(ua) && !/Edge\//.test(ua)
            ? "WebKit"
            : "";
  // Safari freezes the OS in modern mobile/desktop UAs. Chromium can
  // report Android 10; K and zeroes after the browser major on every device.
  const apple = /CPU (?:iPhone )?OS (\d+(?:_\d+){1,2})\b/
    .exec(ua)?.[1]
    ?.replaceAll("_", ".");
  const droid = /Android (\d+(?:\.\d+){0,2})\b/.exec(ua)?.[1];
  const [major, minor] = apple?.split(".").map(Number) ?? [];
  let osVersion = "";
  if (
    (ipad || phone) &&
    apple &&
    (major < 18 || (major === 18 && minor < 6)) &&
    !(browser === "Safari" && parseInt(version) >= 26)
  )
    osVersion = apple;
  if (android && droid && !/Android 10; K\b/.test(ua)) osVersion = droid;
  return {
    device,
    os,
    browser,
    engine,
    launchMode: hint?.[1] || "",
    browserVersion:
      version && /^\d{1,4}(?:\.\d{1,6}){0,3}$/.test(version)
        ? version.replace(/\.0\.0\.0$/, "")
        : "",
    osVersion,
  };
}
export function requestMetadata(request) {
  // Only the outer Worker reads Cloudflare's trusted metadata. No raw IP,
  // coordinates, password, account name or complete User-Agent is retained.
  const cf = request.cf || {};
  return {
    ...deviceInfo(
      request.headers.get("User-Agent"),
      request.headers.get("X-vToday-Display"),
    ),
    city: clean(cf.city),
    country: clean(cf.country, 2),
    region: clean(cf.region),
    timezone: clean(cf.timezone),
    network: clean(cf.asOrganization),
    colo: clean(cf.colo, 5),
  };
}

// This encrypted record lives in the existing per-account Notebook actor.
// RPC callers are Worker-internal; account namespace is never taken from input.
export class AccountState {
  constructor(vault, now = () => Date.now()) {
    this.vault = vault;
    this.now = now;
  }
  async read() {
    return (
      (await this.vault.get("account-settings-v1")) || {
        sessions: [],
        showWeekends: false,
      }
    );
  }
  async call(action, data = {}) {
    const state = await this.read(),
      now = this.now();
    const live = state.sessions.filter((s) => s.expires > now);
    state.sessions = live;
    const own = live.find((s) => s.id === data.id);
    if (action === "register") {
      if (!/^[a-f0-9]{64}$/.test(data.id || ""))
        throw new AppError("invalid-session-id");
      if (data.migrated && state.legacyBlocked) return { active: false };
      if (!own) {
        // The same signed installation can replace its own old login. Never
        // infer this relationship from IP, city, UA or client-supplied IDs.
        if (/^[a-f0-9]{64}$/.test(data.deviceKey || ""))
          for (let i = live.length - 1; i >= 0; i--)
            if (live[i].deviceKey === data.deviceKey) live.splice(i, 1);
        if (live.length >= 50)
          live.sort((a, b) => a.lastActive - b.lastActive).shift();
        live.push({
          id: data.id,
          deviceKey: /^[a-f0-9]{64}$/.test(data.deviceKey || "")
            ? data.deviceKey
            : undefined,
          ...deviceMetadata(data.metadata),
          ...Object.fromEntries(
            locationFields.map((k) => [k, clean(data.metadata?.[k])]),
          ),
          metadataPending: !data.metadata?.device,
          created: now,
          migrated: !!data.migrated,
          lastActive: now,
          expires: data.expires,
        });
        await this.vault.set("account-settings-v1", state);
      }
      return { active: true };
    }
    if (!own) return { active: false };
    if (action === "check") {
      // Every request checks authority, but foreground activity is written at
      // most once per five minutes. Background Push never impersonates activity.
      const bindDevice =
        !own.deviceKey && /^[a-f0-9]{64}$/.test(data.deviceKey || "");
      const renew =
        Number.isFinite(data.expires) &&
        data.expires > own.expires &&
        own.expires - now <= 300_000;
      const metadata = data.metadata;
      const fill = own.metadataPending && metadata?.device;
      // A legacy request without display hints must not undo an iPad
      // correction. Refresh changed device fields even inside the heartbeat
      // throttle, independently of login, expiry and last-active timestamps.
      const next = deviceUpdate(metadata, data.background);
      const update =
        next && deviceFields.some((key) => next[key] !== (own[key] || ""));
      const touch =
        now - own.lastActive >= 300_000 || fill || bindDevice || renew;
      if (!data.background && (touch || update)) {
        if (touch) {
          own.lastActive = now;
          own.expires = data.expires;
          if (bindDevice) own.deviceKey = data.deviceKey;
        }
        if (fill || update) {
          Object.assign(own, next || deviceMetadata(metadata));
          if (fill)
            for (const key of locationFields) own[key] = clean(metadata[key]);
          own.metadataPending = false;
        }
        await this.vault.set("account-settings-v1", state);
      }
      return { active: true };
    }
    if (action === "laboratory-preferences") {
      const preferences = laboratoryPreferences(
        state.laboratoryCoursePreferences,
        data.change,
      );
      if (data.change) {
        state.laboratoryCoursePreferences = preferences;
        await this.vault.set("account-settings-v1", state);
      }
      return { active: true, preferences };
    }
    if (action === "laboratory-list")
      return { active: true, records: state.laboratoryLessons || [] };
    if (action === "laboratory-put") {
      const r = data.record;
      if (
        !r ||
        !/^[a-f0-9-]{36}$/.test(r.id || "") ||
        !/^[1-9]\d*$/.test(r.courseId || "") ||
        !/^[1-9]\d*$/.test(r.chapterId || "") ||
        ![
          "creating",
          "unverified",
          "verified",
          "deleting",
          "deleted",
          "rejected",
        ].includes(r.status) ||
        JSON.stringify(r).length > 100000
      )
        throw new AppError("invalid-laboratory-record");
      if (
        r.expectedStatus &&
        (state.laboratoryLessons || []).find((x) => x.id === r.id)?.status !==
          r.expectedStatus
      )
        throw new AppError("laboratory-operation-in-progress", 409);
      const { expectedStatus, ...stored } = r;
      const records = (state.laboratoryLessons || []).filter(
        (x) => x.id !== r.id,
      );
      if (records.length >= 500)
        throw new AppError("laboratory-record-limit", 429);
      records.push(stored);
      state.laboratoryLessons = records;
      await this.vault.set("account-settings-v1", state);
      return { active: true, records };
    }
    if (action === "remove")
      state.sessions = live.filter((s) => s.id !== own.id);
    else if (action === "revoke") {
      if (data.others === true) {
        state.sessions = live.filter((s) => s.id === own.id);
        // Dormant actors may not have contacted this registry yet. Revoking all
        // others must also prevent those old sessions migrating into access.
        state.legacyBlocked = true;
      } else {
        if (!/^[a-f0-9]{64}$/.test(data.target || ""))
          throw new AppError("invalid-session-id");
        state.sessions = live.filter((s) => s.id !== data.target);
      }
    } else if (action === "preferences") {
      const keys = ["showWeekends", "markHomework", "showNextHomework"].filter(
        (k) => k in data,
      );
      if (!keys.length || keys.some((k) => typeof data[k] !== "boolean"))
        throw new AppError("invalid-preferences");
      for (const key of keys) state[key] = data[key];
    } else if (action !== "view") throw new AppError("invalid-account-action");
    if (action !== "view") await this.vault.set("account-settings-v1", state);
    return {
      active: true,
      showWeekends: state.showWeekends === true,
      markHomework: state.markHomework !== false,
      showNextHomework: state.showNextHomework !== false,
      sessions: state.sessions.map(({ metadataPending, deviceKey, ...s }) => ({
        ...s,
        current: s.id === data.id,
      })),
    };
  }
}
