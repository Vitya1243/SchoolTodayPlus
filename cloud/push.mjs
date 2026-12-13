import { randomBytes } from "node:crypto";
import { buildPushPayload } from "@block65/webcrypto-web-push";
import { AppError } from "../src/errors.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { parseDaybook, parsePerformance } from "../src/student-view.mjs";
import { notificationItems } from "../src/notifications.mjs";
import { opaque } from "./routing.mjs";
import {
  CATEGORIES,
  DEFAULT_CATEGORIES,
  digest,
  gradeSnapshot,
  homeworkSnapshot,
  timetableSnapshot,
  compareGrades,
  compareHomework,
  compareTimetable,
  feedCategory,
  pushCopy,
} from "./push-changes.mjs";

const MINUTE = 60_000,
  DAY = 86_400_000;
export const PUSH_INTERVAL = 5 * MINUTE;
export const PUSH_DAILY_CYCLES = 1800;
const labels = {
  grades: "Нова оцінка",
  homework: "Нове домашнє завдання",
  messages: "Нове повідомлення",
  timetable: "Зміни розкладу",
};
export function categories(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !CATEGORIES.includes(k)) ||
    CATEGORIES.some((k) => typeof value[k] !== "boolean")
  )
    throw new AppError("push-invalid-categories");
  return Object.fromEntries(CATEGORIES.map((k) => [k, value[k]]));
}
export function validateSubscription(value) {
  if (
    !value ||
    typeof value.endpoint !== "string" ||
    value.endpoint.length > 2048
  )
    throw new AppError("push-invalid-subscription");
  let u;
  try {
    u = new URL(value.endpoint);
  } catch {
    throw new AppError("push-invalid-subscription");
  }
  // Positive vendor catalogue prevents authenticated SSRF and redirects into private services.
  const host = u.hostname;
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.hash ||
    u.port ||
    !(
      host === "web.push.apple.com" ||
      host.endsWith(".push.apple.com") ||
      host === "fcm.googleapis.com" ||
      host === "updates.push.services.mozilla.com" ||
      host.endsWith(".notify.windows.com")
    )
  )
    throw new AppError("push-endpoint-not-supported");
  const p256dh = value.keys?.p256dh,
    auth = value.keys?.auth;
  if (
    typeof p256dh !== "string" ||
    !/^[\w-]{87}$/.test(p256dh) ||
    Buffer.from(p256dh, "base64url").length !== 65 ||
    Buffer.from(p256dh, "base64url")[0] !== 4 ||
    typeof auth !== "string" ||
    !/^[\w-]{22}$/.test(auth) ||
    Buffer.from(auth, "base64url").length !== 16
  )
    throw new AppError("push-invalid-subscription");
  return { endpoint: u.href, expirationTime: null, keys: { p256dh, auth } };
}
export function nextInterval(active, now = Date.now()) {
  const hour = +new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Kyiv",
    hour: "numeric",
    hourCycle: "h23",
  }).format(now);
  const base = Math.max(
    PUSH_INTERVAL,
    Math.ceil(
      (Math.max(1, active) * DAY) / (PUSH_DAILY_CYCLES * 0.85) / MINUTE,
    ) * MINUTE,
  );
  return Math.max(base, hour < 6 || hour >= 23 ? 30 * MINUTE : 0);
}

export class PushManager {
  constructor({
    vault,
    sessions,
    storage,
    env,
    actor,
    fetchImpl = (url, options) => fetch(url, options),
    now = () => Date.now(),
  }) {
    Object.assign(this, {
      vault,
      sessions,
      storage,
      env,
      actor,
      fetchImpl,
      now,
    });
  }
  configured() {
    return !!(
      this.env.VAPID_PUBLIC_KEY &&
      this.env.VAPID_PRIVATE_KEY &&
      this.env.PUSH_QUOTA
    );
  }
  async state(s) {
    const state = await this.vault.get("push-state");
    return state?.session === s.id && state.generation === s.cacheGeneration
      ? state
      : null;
  }
  async save(state) {
    await this.vault.set("push-state", state, state.expires);
  }
  async status(s) {
    const p = await this.state(s);
    return {
      available: this.configured(),
      publicKey: this.configured() ? this.env.VAPID_PUBLIC_KEY : null,
      enabled: !!p?.enabled,
      categories: p?.categories || DEFAULT_CATEGORIES,
      binding: p?.binding || null,
      status: p?.status || "disabled",
      lastCheck: p?.lastCheck || null,
      nextCheck: p?.nextCheck || null,
      unavailable: p?.unavailable || [],
      intervalMinutes: p?.interval ? Math.ceil(p.interval / MINUTE) : 5,
      expires: s.expires,
    };
  }
  quota() {
    return this.env.PUSH_QUOTA.getByName("push-free-v1");
  }
  async adminStats() {
    return this.quota().stats();
  }
  key() {
    return opaque(this.env.VTODAY_CLOUD_KEY, "push-budget", this.actor);
  }
  async revoke(s) {
    const p = await this.vault.get("push-state");
    if (p && (!s || p.session === s.id)) {
      await this.vault.delete("push-state");
      if (this.env.PUSH_QUOTA)
        await this.quota()
          .release(this.key())
          .catch(() => {});
    }
  }
  updateCategories(p, selected) {
    for (const k of CATEGORIES)
      if (!p.categories[k] && selected[k]) delete p.snapshots[k];
    if (CATEGORIES.some((k) => !p.categories[k] && selected[k]))
      delete p.snapshots.feed;
    p.categories = selected;
    p.outbox = p.outbox.filter(
      (e) => e.category === "test" || selected[e.category],
    );
  }
  async api(s, action, data = {}) {
    if (action === "status") return this.status(s);
    if (action === "disable") {
      await this.revoke(s);
      return this.status(s);
    }
    if (!this.configured()) throw new AppError("push-not-configured", 503);
    if (action === "subscribe") {
      const subscription = validateSubscription(data.subscription);
      try {
        await crypto.subtle.importKey(
          "raw",
          Buffer.from(subscription.keys.p256dh, "base64url"),
          { name: "ECDH", namedCurve: "P-256" },
          false,
          [],
        );
      } catch {
        throw new AppError("push-invalid-subscription");
      }
      const selected = categories(data.categories || DEFAULT_CATEGORIES);
      const monitoring = Object.values(selected).some(Boolean);
      const old = await this.state(s);
      const control = await this.control();
      if (control.subscribes >= 10)
        throw new AppError("push-subscribe-rate-limited", 429);
      control.subscribes++;
      await this.vault.set("push-control", control, (control.day + 1) * DAY);
      // A repeated registration of the same endpoint keeps its baseline/outbox.
      const same =
        old?.enabled && old.subscription.endpoint === subscription.endpoint;
      const p = same
        ? old
        : {
            session: s.id,
            generation: s.cacheGeneration,
            binding: randomBytes(16).toString("hex"),
            expires: s.expires,
            snapshots: {},
            outbox: [],
            events: [],
            created: this.now(),
          };
      if (same) this.updateCategories(p, selected);
      Object.assign(p, {
        subscription,
        categories: selected,
        enabled: true,
        status: monitoring ? "initializing" : "paused",
        nextCheck: monitoring ? this.now() + 10_000 : null,
      });
      await this.quota().join(
        this.key(),
        opaque(
          this.env.VTODAY_CLOUD_KEY,
          "push-endpoint",
          subscription.endpoint,
        ),
      );
      await this.save(p);
      if (p.nextCheck) await this.schedule(p.nextCheck);
      return this.status(s);
    }
    const p = await this.state(s);
    if (!p?.enabled) throw new AppError("push-not-enabled", 409);
    if (action === "preferences") {
      const selected = categories(data.categories);
      // Pausing all sources preserves the device binding and test delivery.
      const monitoring = Object.values(selected).some(Boolean);
      const resume = monitoring && !Object.values(p.categories).some(Boolean);
      if (!monitoring) {
        p.status = "paused";
        p.nextCheck = null;
      } else if (resume) {
        p.status = "initializing";
        p.nextCheck = this.now() + 10_000;
      }
      this.updateCategories(p, selected);
      await this.save(p);
      if (resume) await this.schedule(p.nextCheck);
      return this.status(s);
    }
    if (action === "test") {
      const control = await this.control();
      if (
        control.tests >= 3 ||
        (control.testAt && this.now() - control.testAt < MINUTE)
      )
        throw new AppError("push-test-rate-limited", 429);
      control.tests++;
      control.testAt = this.now();
      await this.vault.set("push-control", control, (control.day + 1) * DAY);
      const event = {
        id: randomBytes(16).toString("hex"),
        category: "test",
        count: 1,
        created: this.now(),
        target: { section: "profile" },
        expires: this.now() + 5 * MINUTE,
        attempts: 0,
        retryAt: this.now() + 15_000,
      };
      p.events.push(event);
      p.events = p.events.slice(-100);
      p.outbox.push({ ...event });
      await this.save(p);
      await this.schedule(event.retryAt);
      return { scheduled: true, delaySeconds: 15 };
    }
    if (action === "open") {
      if (!/^[a-f0-9]{32}$/.test(data.id || ""))
        throw new AppError("push-event-not-found", 404);
      const event = p.events.find(
        (e) => e.id === data.id && e.created > this.now() - 7 * DAY,
      );
      if (!event) throw new AppError("push-event-not-found", 404);
      if (event.target?.notification) {
        const mapped = notificationItems([event.target.notification], s)
          .items[0];
        await this.sessions.persist(s);
        return mapped.resourceId
          ? { resourceId: mapped.resourceId }
          : { section: "notifications" };
      }
      return event.target || { section: "notifications" };
    }
    throw new AppError("route-not-found", 404);
  }
  async schedule(when) {
    const alarm = await this.storage.getAlarm();
    if (!alarm || alarm > when) await this.storage.setAlarm(when);
  }
  async control() {
    const day = Math.floor(this.now() / DAY),
      old = await this.vault.get("push-control");
    return old?.day === day ? old : { day, tests: 0, subscribes: 0, testAt: 0 };
  }
  async deliver(p, event) {
    if (!(await this.quota().owns(this.key()))) return "gone";
    const subscription = validateSubscription(p.subscription);
    const copy = pushCopy(event);
    const message = {
      data: JSON.stringify({
        id: event.id,
        binding: p.binding,
        category: event.category,
        title:
          event.category === "test"
            ? "Тестове сповіщення"
            : copy?.title || labels[event.category] || "Оновлення",
        body:
          event.category === "test"
            ? "Сповіщення працюють."
            : copy?.body || "Відкрийте застосунок, щоб переглянути оновлення.",
        url: "/?push=" + event.id,
        tag: "vtoday-" + event.id,
      }),
      options: { ttl: 3600 },
    };
    const payload = await buildPushPayload(message, subscription, {
      subject: this.env.PUBLIC_ORIGIN,
      publicKey: this.env.VAPID_PUBLIC_KEY,
      privateKey: this.env.VAPID_PRIVATE_KEY,
    });
    const headers = new Headers(payload.headers);
    headers.set("Topic", event.id);
    headers.set("Urgency", "normal");
    const response = await this.fetchImpl(subscription.endpoint, {
      ...payload,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) return "gone";
    if (response.status >= 200 && response.status < 300) return "sent";
    return response.status === 429 || response.status >= 500
      ? "retry"
      : "rejected";
  }
  async drain(p) {
    for (const event of [...p.outbox]) {
      if (
        event.expires <= this.now() ||
        (event.category !== "test" && !p.categories[event.category]) ||
        event.attempts >= 3
      ) {
        p.outbox = p.outbox.filter((e) => e.id !== event.id);
        await this.save(p);
        continue;
      }
      if (event.retryAt > this.now()) continue;
      // Persist the attempt before the network request. Retries share event ID/Topic.
      event.attempts++;
      event.retryAt = this.now() + Math.min(30, 2 ** event.attempts) * MINUTE;
      await this.save(p);
      let result;
      try {
        result = await this.deliver(p, event);
      } catch {
        result = "retry";
      }
      // Telemetry failure must never change delivery, retries or deduplication.
      if (this.env.ADMIN_CONTROL)
        await this.quota()
          .delivery(result)
          .catch(() => {});
      if (result === "gone") {
        await this.revoke();
        return false;
      }
      if (result === "sent" || result === "rejected")
        p.outbox = p.outbox.filter((e) => e.id !== event.id);
      if (result === "rejected") p.status = "delivery-error";
      await this.save(p);
    }
    return true;
  }
  nextWake(p) {
    if (!p.nextCheck && !p.outbox.length) return null;
    return Math.min(
      p.nextCheck ?? Infinity,
      ...p.outbox.map((e) =>
        Math.max(this.now() + 1000, e.retryAt || this.now() + 1000),
      ),
    );
  }
  async check({ shouldYield = () => false } = {}) {
    const p = await this.vault.get("push-state");
    if (!p?.enabled) return null;
    const s = await this.sessions.get(p.session);
    if (
      !s?.authenticated ||
      s.cacheGeneration !== p.generation ||
      s.expires <= this.now()
    ) {
      await this.revoke();
      return null;
    }
    const paused = !Object.values(p.categories).some(Boolean);
    if (paused && !p.outbox.length) return null;
    if (!this.configured()) {
      p.status = "configuration-error";
      const retry = this.now() + 60 * MINUTE;
      p.nextCheck = paused ? null : retry;
      await this.save(p);
      return retry;
    }
    if (!(await this.drain(p))) return null;
    if (paused || p.nextCheck > this.now()) return this.nextWake(p);
    if (shouldYield()) {
      p.nextCheck = this.now() + MINUTE;
      await this.save(p);
      return this.nextWake(p);
    }
    const budget = await this.quota().reserve(this.key());
    if (budget.revoked) {
      await this.revoke();
      return null;
    }
    if (!budget.allowed) {
      p.status = "capacity-paused";
      p.nextCheck = budget.retryAt;
      await this.save(p);
      return this.nextWake(p);
    }
    p.interval = nextInterval(budget.active, this.now());
    const checkpoint = structuredClone(p);
    const updates = {},
      failures = [];
    p.sources ||= {};
    let succeeded = 0;
    // Use a fresh read-only client with no cache/receipts/pending uploads. Persist cookies only if changed.
    const before = s.client.serialize();
    const deadline = Date.now() + 18_000;
    const sourceFetch =
      this.sessions.fetchImpl || ((url, options) => fetch(url, options));
    const client = new SchoolClient({
      jar: before.jar,
      readAttempts: 1,
      sessionRecovery: true,
      fetchImpl: (url, options) => {
        const remaining = deadline - Date.now();
        if (remaining <= 0)
          throw new AppError("upstream-network-unavailable", 503);
        return sourceFetch(url, {
          ...options,
          signal: AbortSignal.any([
            options.signal,
            AbortSignal.timeout(Math.min(6000, remaining)),
          ]),
        });
      },
    });
    client.restore(before);
    const resources = new Resources(client);
    const read = async (path) => {
      if (shouldYield()) throw new AppError("background-preempted", 503);
      client.registerRead(path);
      return client.request(path);
    };
    const parseOptions = (path) => ({
      url: "https://school-today.com" + path,
      resources,
      ownPupil: client.ownPupil,
    });
    const step = async (k, work) => {
      if (shouldYield()) throw new AppError("background-preempted", 503);
      const previous = p.sources[k];
      if (previous?.retryAt > this.now()) {
        failures.push(k);
        return;
      }
      try {
        await work();
        succeeded++;
        delete p.sources[k];
      } catch (e) {
        if (["session-expired", "source-account-changed"].includes(e.code))
          throw e;
        if (shouldYield()) throw new AppError("background-preempted", 503);
        failures.push(k);
        const attempts = (previous?.failures || 0) + 1;
        p.sources[k] = {
          failures: attempts,
          retryAt:
            this.now() +
            Math.min(360, 10 * 2 ** Math.min(attempts, 5)) * MINUTE,
        };
      }
    };
    try {
      await step("feed", async () => {
        const response = await read("/api/Notifications/History");
        const data = JSON.parse(response.text);
        if (
          !response.contentType.includes("json") ||
          !Array.isArray(data.items) ||
          typeof data.hasMore !== "boolean"
        )
          throw new Error("push-feed-schema");
        const items = data.items.filter(
          (i) => Number.isSafeInteger(i.id) && i.id > 0,
        );
        const high = Math.max(p.snapshots.feed || 0, ...items.map((i) => i.id));
        if (p.snapshots.feed != null)
          for (const item of items.filter((i) => i.id > p.snapshots.feed)) {
            const k = feedCategory(item);
            if (k && p.categories[k])
              updates[k] = {
                count: (updates[k]?.count || 0) + 1,
                target: {
                  notification: {
                    pushType: item.pushType,
                    navigationJson: item.navigationJson,
                  },
                },
              };
          }
        p.snapshots.feed = high;
        // First page only: never crawl full history in the background.
      });
      if (p.categories.grades)
        await step("grades", async () => {
          const r = await read("/Diary/PupilDiary");
          const next = gradeSnapshot(
            parsePerformance(r.text, parseOptions("/Diary/PupilDiary")),
          );
          const result = compareGrades(p.snapshots.grades, next);
          p.snapshots.grades = result.snapshot;
          if (result.count) updates.grades = result;
        });
      if (
        p.categories.homework &&
        (s.menu || []).some((l) => l.path === "/PupilDaybook")
      )
        await step("homework", async () => {
          const r = await read("/PupilDaybook");
          const model = parseDaybook(r.text, parseOptions("/PupilDaybook"));
          const next = homeworkSnapshot(model, resources);
          // Only the immediately following offered week, never an all-year crawl.
          const index = model.weeks.findIndex(
            (w) => w.value === model.selectedWeek,
          );
          const following = model.weeks[index + 1];
          if (
            index >= 0 &&
            following &&
            !following.disabled &&
            model.weekFilter
          ) {
            await step("homework-future", async () => {
              const definition = resources.get(model.weekFilter.id);
              const url = new URL(definition.url);
              for (const f of model.weekFilter.fields) {
                if (["submit", "button"].includes(f.type)) continue;
                const value =
                  f.name === "WeekDay"
                    ? following.value
                    : f.hidden
                      ? f.value
                      : (f.options?.find((o) => o.selected)?.value ?? f.value);
                if (value != null) url.searchParams.set(f.name, String(value));
              }
              const future = await read(url.href);
              const snapshot = homeworkSnapshot(
                parseDaybook(future.text, parseOptions("/PupilDaybook")),
                resources,
              );
              Object.assign(next.values, snapshot.values);
              Object.assign(next.targets, snapshot.targets);
            });
          }
          const result = compareHomework(p.snapshots.homework, next);
          p.snapshots.homework = result.snapshot;
          if (result.count) updates.homework = result;
        });
      if (p.categories.timetable)
        await step("timetable", async () => {
          const date = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Europe/Kyiv",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(this.now());
          const dates = [
            date,
            new Date(Date.parse(date + "T12:00:00Z") + 7 * DAY)
              .toISOString()
              .slice(0, 10),
          ];
          const scopes = p.snapshots.timetable?.scopes || {};
          const retained = {};
          let count = 0,
            target;
          for (const day of dates) {
            const [year, month, d] = day.split("-");
            const r = await read(
              "/api/TimetableApi/GetTimetableByPupil?pupilId=" +
                encodeURIComponent(client.ownPupil) +
                "&date=" +
                month +
                "." +
                d +
                "." +
                year,
            );
            if (!r.contentType.includes("json"))
              throw new Error("push-timetable-schema");
            const next = timetableSnapshot(JSON.parse(r.text), day);
            const result = compareTimetable(scopes[next.scope], next);
            retained[next.scope] = result.snapshot;
            if (result.count) {
              count += result.count;
              target ||= result.target;
            }
          }
          p.snapshots.timetable = { scopes: retained };
          if (count) updates.timetable = { count, target };
        });
      // A category enabled later must silently baseline its source feed too.
      const baseline = !p.initialized;
      p.initialized = true;
      p.status = failures.length ? "partial" : "active";
      p.unavailable = failures;
      p.lastCheck = this.now();
      p.nextCheck = succeeded
        ? this.now() + p.interval
        : Math.max(
            this.now() + p.interval,
            Math.min(
              ...Object.values(p.sources).map((source) => source.retryAt),
            ),
          );
      if (!baseline)
        for (const [category, change] of Object.entries(updates)) {
          const event = {
            id: randomBytes(16).toString("hex"),
            category,
            count: change.count,
            target: change.target,
            created: this.now(),
            expires: this.now() + 60 * MINUTE,
            attempts: 0,
            retryAt: 0,
          };
          // One digest per category per cycle; bounded durable outbox and private deep links.
          p.outbox.push(event);
          p.events.push({ ...event });
        }
      p.events = p.events
        .filter((e) => e.created > this.now() - 7 * DAY)
        .slice(-100);
      p.outbox = p.outbox.slice(-12);
      await this.save(p);
      const stableJar = (jar) => ({
        ...jar,
        cookies: (jar.cookies || []).map(
          ({ lastAccessed, ...cookie }) => cookie,
        ),
      });
      if (
        digest(stableJar(before.jar)) !==
        digest(stableJar(client.serialize().jar))
      ) {
        s.client.jar = client.jar;
        s.client.sourceExpires = client.authenticationExpiresAt();
        s.client.recoveryRetryAt = client.recoveryRetryAt;
        await this.sessions.persist(s);
      }
      if (!(await this.drain(p))) return null;
      return this.nextWake(p);
    } catch (e) {
      if (e.code === "background-preempted") {
        // Discard partial comparisons: resuming must neither lose updates nor
        // replay old events. An active read can finish; later categories wait.
        checkpoint.nextCheck = this.now() + MINUTE;
        await this.save(checkpoint);
        return checkpoint.nextCheck;
      }
      if (["session-expired", "source-account-changed"].includes(e.code)) {
        await this.revoke(s);
        await this.sessions.expire(s, e.code);
        return null;
      }
      p.failures = (p.failures || 0) + 1;
      p.status = "upstream-error";
      p.nextCheck =
        this.now() + Math.min(360, 10 * 2 ** Math.min(p.failures, 5)) * MINUTE;
      await this.save(p);
      return p.nextCheck;
    }
  }
}
