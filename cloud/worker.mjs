import { DurableObject } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import { createApplication } from "../src/server.mjs";
import { CloudVault } from "./vault.mjs";
import { CloudSessions } from "./sessions.mjs";
import { verifyAccess, denied } from "./access.mjs";
import { PublicSessions } from "./public-sessions.mjs";
import { publicFetch } from "./public-router.mjs";
import { tenantKey } from "./routing.mjs";
import { PushManager, PUSH_DAILY_CYCLES } from "./push.mjs";
import { PersonalStore, PersonalGateway } from "../src/personal-store.mjs";
import { AccountState } from "./account-state.mjs";
import { RequestQueue } from "./request-queue.mjs";
export { AdminControl } from "./admin-control.mjs";

export class PersonalApp extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = new RequestQueue();
  }
  vaultKey() {
    return this.env.VTODAY_CLOUD_KEY;
  }
  sessionManager(vault, options) {
    return new CloudSessions(vault, options);
  }
  pushFactory() {
    return undefined;
  }
  async application() {
    if (!this.appPromise)
      this.appPromise = (async () => {
        this.vault = new CloudVault(this.ctx.storage, this.vaultKey());
        await this.vault.sweep();
        const app = await createApplication({
          vault: this.vault,
          fetchImpl: (url, options) => fetch(url, options),
          publicOrigin: this.env.PUBLIC_ORIGIN,
          sessionsFactory: (vault, options) =>
            this.sessionManager(vault, options),
          readStatic: async (file) => {
            const r = await this.env.ASSETS.fetch(
              new Request("https://assets.internal/" + file),
            );
            if (!r.ok) throw new Error("static-asset-unavailable");
            return Buffer.from(await r.arrayBuffer());
          },
          backgroundCleanup: false,
          pushFactory: this.pushFactory(),
          personal:
            this.env.APP_MODE === "public"
              ? new PersonalGateway(this.env.NOTEBOOKS)
              : undefined,
        });
        this.bridge = httpServerHandler(app.server);
        return app;
      })().catch((error) => {
        this.appPromise = null;
        throw error;
      });
    return this.appPromise;
  }
  fetch(request) {
    const path = new URL(request.url).pathname;
    const priority =
      request.headers.get("X-vToday-Priority") === "background"
        ? 0
        : ["/", "/index.html", "/api/session"].includes(path)
          ? 20
          : 10;
    return this.queue.run(() => this.handle(request), priority);
  }
  async handle(request) {
    let app;
    try {
      app = await this.application();
      if (new URL(request.url).origin !== this.env.PUBLIC_ORIGIN)
        return denied(403);
      const headers = new Headers(request.headers);
      try {
        app.sessions.requestMetadata = JSON.parse(
          decodeURIComponent(headers.get("X-vToday-Metadata") || "{}"),
        );
      } catch {
        app.sessions.requestMetadata = {};
      }
      headers.delete("X-vToday-Metadata");
      headers.set("Host", new URL(this.env.PUBLIC_ORIGIN).host);
      const response = await this.bridge.fetch(
        new Request(request, { headers }),
      );
      // Downloads already commit cookie changes before headers; pass through
      // the body instead of allocating a second complete attachment buffer.
      if (new URL(request.url).pathname.startsWith("/api/files/")) {
        await app.sessions.flush();
        return response;
      }
      const bytes = await response.arrayBuffer();
      await app.sessions.flush();
      // Expired encrypted uploads and abandoned guest sessions get removed
      // without a permanent process or periodic polling of School Today.
      const alarm = await this.ctx.storage.getAlarm();
      const soon = Date.now() + 120_000;
      if (!alarm || alarm > soon) await this.ctx.storage.setAlarm(soon);
      return new Response(bytes, {
        status: response.status,
        headers: response.headers,
      });
    } catch {
      // Roll back uncommitted in-memory state. A failed preview must not poison
      // later requests or become a usable confirmation after an error.
      if (app) {
        for (const s of app.sessions.sessions.values())
          app.sessions.clearPending(s);
        app.sessions.sessions.clear();
      }
      // Never expose stack traces, request bodies, cookies or upstream HTML.
      return Response.json(
        { code: "cloud-state-unavailable" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  }
  async alarm() {
    return this.queue.run(async () => {
      if (!this.vault)
        this.vault = new CloudVault(this.ctx.storage, this.vaultKey());
      if (this.appPromise) {
        const app = await this.appPromise;
        for (const s of [...app.sessions.sessions.values()]) {
          if (s.expires <= Date.now()) await app.sessions.logout(s);
          else await app.sessions.persist(s);
        }
      }
      await this.vault.sweep();
      // Daily housekeeping only; no School Today network requests.
      await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    }, 0);
  }
}

// Durable lifetime is independent of browser-session expiry and logout.
export class PersonalNotebook extends DurableObject {
  async account(action, data) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = new AccountState(
        new CloudVault(
          this.ctx.storage,
          tenantKey(
            this.env.VTODAY_CLOUD_KEY,
            "notebook:" + this.ctx.id.toString(),
          ),
        ),
      );
      try {
        return { ok: true, value: await state.call(action, data) };
      } catch (error) {
        return {
          ok: false,
          ...(error.code?.startsWith("laboratory-")
            ? { code: error.code, status: error.status }
            : {}),
        };
      }
    });
  }
  async reserveWrite() {
    const now = Date.now(),
      minute = Math.floor(now / 60_000),
      day = Math.floor(now / 86_400_000);
    const old = (await this.ctx.storage.get("write-window")) || {};
    const state = {
      minute,
      day,
      minuteCount: old.minute === minute ? old.minuteCount : 0,
      dayCount: old.day === day ? old.dayCount : 0,
    };
    if (state.minuteCount >= 30 || state.dayCount >= 120)
      throw Object.assign(new Error("personal-rate-limited"), {
        code: "personal-rate-limited",
        status: 429,
      });
    state.minuteCount++;
    state.dayCount++;
    await this.ctx.storage.put("write-window", state);
  }
  store() {
    return new PersonalStore(
      new CloudVault(
        this.ctx.storage,
        tenantKey(
          this.env.VTODAY_CLOUD_KEY,
          "notebook:" + this.ctx.id.toString(),
        ),
      ),
      { reserveWrite: () => this.reserveWrite() },
    );
  }
  async read() {
    const store = this.store();
    return store.view(await store.read());
  }
  async mutate(request) {
    return this.ctx.blockConcurrencyWhile(async () => {
      try {
        return { ok: true, value: await this.store().mutate(request) };
      } catch (e) {
        return {
          ok: false,
          code: /^personal-[a-z-]+$/.test(e.code || "")
            ? e.code
            : "personal-storage-unavailable",
          status: e.status || 503,
        };
      }
    });
  }
}

export class PublicSessionApp extends PersonalApp {
  pushFactory() {
    return ({ vault, sessions }) =>
      new PushManager({
        vault,
        sessions,
        storage: this.ctx.storage,
        env: this.env,
        actor: this.ctx.id.toString(),
      });
  }
  vaultKey() {
    return tenantKey(this.env.VTODAY_CLOUD_KEY, this.ctx.id.toString());
  }
  sessionManager(vault, options) {
    return new PublicSessions(vault, {
      ...options,
      loginGuard: this.env.LOGIN_GUARD,
      secret: this.env.VTODAY_CLOUD_KEY,
      accounts: this.env.NOTEBOOKS,
      requireAccounts: true,
      admin: this.env.ADMIN_CONTROL,
    });
  }
  async handle(request) {
    // Even an interrupted first bootstrap gets a cleanup alarm.
    if (!(await this.ctx.storage.getAlarm()))
      await this.ctx.storage.setAlarm(Date.now() + 1_800_000);
    if (
      request.method === "POST" &&
      /^\/api\/auth\/(login|prepare)$/.test(new URL(request.url).pathname)
    ) {
      const now = Date.now();
      let window = await this.ctx.storage.get("auth-window");
      if (!window || window.expires <= now)
        window = { expires: now + 900_000, count: 0 };
      if (window.count >= 10)
        return Response.json(
          { code: "cloud-rate-limited" },
          {
            status: 429,
            headers: {
              "Cache-Control": "no-store",
              "Retry-After": String(Math.ceil((window.expires - now) / 1000)),
            },
          },
        );
      window.count++;
      await this.ctx.storage.put("auth-window", window);
    }
    try {
      return await super.handle(request);
    } finally {
      // Node's HTTP bridge registers servers in an isolate-wide table. Closing
      // each public request prevents retired browser actors retaining contexts.
      const app = this.appPromise && (await this.appPromise.catch(() => null));
      await app?.close();
      this.appPromise = null;
      this.bridge = null;
    }
  }
  async alarm() {
    return this.queue.run(async () => {
      let app;
      try {
        app = await this.application();
        app.sessions.backgroundRead = true;
        const nextPush = await app.push.check({
          shouldYield: () => this.queue.foregroundWaiting,
        });
        const nextAuth = await app.sessions.maintainAuthentication({
          shouldYield: () => this.queue.foregroundWaiting,
        });
        await app.sessions.flush();
        const nextBackground = Math.min(
          nextPush || Infinity,
          nextAuth || Infinity,
        );
        if (Number.isFinite(nextBackground)) {
          await this.ctx.storage.setAlarm(
            Math.max(
              Date.now() + 1000,
              Math.min(nextBackground, Date.now() + 86_400_000),
            ),
          );
          return;
        }
      } catch {
        // Bounded recovery only; do not let automatic alarm retries hammer School Today.
        await this.ctx.storage.setAlarm(Date.now() + 3_600_000);
        return;
      } finally {
        await app?.close();
        this.appPromise = null;
        this.bridge = null;
      }
      const vault = new CloudVault(this.ctx.storage, this.vaultKey());
      await vault.sweep();
      const index = (await vault.get("cloud-sessions")) || [];
      let live = false,
        next = Date.now() + 86_400_000;
      for (const { id } of index) {
        const record = await vault.get("session:" + id);
        if (!record) continue;
        live = true;
        next = Math.min(next, record.expires);
        for (const key of record.cloudPending || []) {
          const pending = await vault.get(`pending:${id}:${key}`);
          if (pending) next = Math.min(next, pending.expires);
        }
      }
      if (!live) await this.ctx.storage.deleteAll();
      else await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, next));
    }, 0);
  }
}

// Global background-only budget. Values are opaque browser hashes and timestamps,
// never School Today identities, subscriptions or session credentials.
export class PushQuota extends DurableObject {
  async delivery(result) {
    if (!["sent", "retry", "rejected", "gone"].includes(result)) return;
    return this.ctx.blockConcurrencyWhile(async () => {
      const day = new Date().toISOString().slice(0, 10),
        key = "delivery:" + day;
      const counts = (await this.ctx.storage.get(key)) || {
        sent: 0,
        retry: 0,
        rejected: 0,
        gone: 0,
      };
      counts[result]++;
      await this.ctx.storage.put(key, counts);
      const old = await this.ctx.storage.list({ prefix: "delivery:" });
      const before = new Date(Date.now() - 31 * 86400000)
        .toISOString()
        .slice(0, 10);
      for (const name of old.keys())
        if (name.slice(9) < before) await this.ctx.storage.delete(name);
    });
  }
  async stats() {
    const state = await this.ctx.storage.get("quota"),
      now = Date.now();
    return {
      checkedAt: now,
      timezone: "UTC",
      cyclesToday: state?.day === Math.floor(now / 86400000) ? state.count : 0,
      dailyCycleBudget: PUSH_DAILY_CYCLES,
      activeSubscriptions: Object.entries(state?.devices || {}).filter(
        ([key, d]) => d.expires > now && state.owners?.[d.endpoint] === key,
      ).length,
      deliveries: [
        ...(await this.ctx.storage.list({ prefix: "delivery:" })),
      ].map(([key, value]) => ({ day: key.slice(9), ...value })),
      deliveryMeaning:
        "Прийнято Push-провайдером; це не підтвердження показу або прочитання на пристрої.",
    };
  }
  async owns(key) {
    const state = await this.ctx.storage.get("quota"),
      device = state?.devices[key];
    return !!(
      device &&
      device.expires > Date.now() &&
      state.owners?.[device.endpoint] === key
    );
  }
  async join(key, endpoint) {
    return this.reserve(key, true, endpoint);
  }
  async reserve(key, joinOnly = false, endpoint = null) {
    if (!/^[a-f0-9]{64}$/.test(key || ""))
      throw new Error("invalid-budget-key");
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now(),
        day = Math.floor(now / 86_400_000);
      const state = (await this.ctx.storage.get("quota")) || {
        day,
        count: 0,
        devices: {},
        owners: {},
      };
      state.owners ||= {};
      if (state.day !== day) {
        state.day = day;
        state.count = 0;
      }
      for (const [id, device] of Object.entries(state.devices))
        if (device.expires <= now) {
          if (state.owners[device.endpoint] === id)
            delete state.owners[device.endpoint];
          delete state.devices[id];
        }
      if (!state.devices[key] && Object.keys(state.devices).length >= 500)
        throw new Error("push-capacity");
      if (joinOnly) {
        if (!/^[a-f0-9]{64}$/.test(endpoint || ""))
          throw new Error("invalid-endpoint-key");
        const old = state.devices[key]?.endpoint;
        if (old && state.owners[old] === key) delete state.owners[old];
        state.devices[key] = { expires: now + 2 * 86_400_000, endpoint };
        state.owners[endpoint] = key;
      } else {
        const device = state.devices[key];
        if (!device || state.owners[device.endpoint] !== key)
          return { allowed: false, revoked: true };
        device.expires = now + 2 * 86_400_000;
      }
      const allowed = joinOnly || state.count < PUSH_DAILY_CYCLES;
      if (allowed && !joinOnly) state.count++;
      await this.ctx.storage.put("quota", state);
      await this.ctx.storage.setAlarm(now + 2 * 86_400_000);
      return {
        allowed,
        active: Object.keys(state.devices).length,
        retryAt: (day + 1) * 86_400_000 + 60_000,
      };
    });
  }
  async release(key) {
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.ctx.storage.get("quota");
      if (state?.devices[key]) {
        const endpoint = state.devices[key].endpoint;
        if (state.owners?.[endpoint] === key) delete state.owners[endpoint];
        delete state.devices[key];
        await this.ctx.storage.put("quota", state);
      }
    });
  }
  async alarm() {
    // Keep delivery aggregates across quiet days; subscriptions still expire.
    const state = await this.ctx.storage.get("quota"),
      now = Date.now();
    if (state) {
      for (const [key, d] of Object.entries(state.devices))
        if (d.expires <= now) {
          if (state.owners?.[d.endpoint] === key)
            delete state.owners[d.endpoint];
          delete state.devices[key];
        }
      await this.ctx.storage.put("quota", state);
    }
    const before = new Date(now - 31 * 86400000).toISOString().slice(0, 10);
    const deliveries = await this.ctx.storage.list({ prefix: "delivery:" });
    for (const key of deliveries.keys())
      if (key.slice(9) < before) await this.ctx.storage.delete(key);
    if (
      Object.keys(state?.devices || {}).length ||
      [...deliveries.keys()].some((key) => key.slice(9) >= before)
    )
      await this.ctx.storage.setAlarm(now + 86400000);
  }
}

// Contains only counters keyed by a server-side HMAC, never e-mail/password.
export class LoginGuard extends DurableObject {
  async reserve() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      let window = await this.ctx.storage.get("window");
      if (!window || window.expires <= now)
        window = { expires: now + 900_000, count: 0 };
      if (window.count >= 8) return { allowed: false };
      window.count++;
      await this.ctx.storage.put("window", window);
      await this.ctx.storage.setAlarm(window.expires);
      return { allowed: true };
    });
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== env.PUBLIC_ORIGIN) return denied(403);
    if (env.APP_MODE !== "public") {
      const auth = await verifyAccess(request, env);
      if (!auth.allowed) return denied(auth.status);
    }
    const started = Date.now();
    const response = await publicFetch(request, env);
    if (
      env.ADMIN_CONTROL &&
      (url.pathname.startsWith("/api/") || url.pathname === "/")
    ) {
      recordMetric(env, ctx, response.status, Date.now() - started);
    }
    const secured = new Response(response.body, response);
    secured.headers.set("Strict-Transport-Security", "max-age=31536000");
    return secured;
  },
};

// Bounded per-isolate batches, no IP/URL/user payloads. Isolate eviction may
// drop a partial batch; these are observed app metrics, never billing usage.
let metricBatch = {
    requests: 0,
    errors: 0,
    rejected: 0,
    duration_ms: 0,
    slow: 0,
  },
  metricAt = 0,
  metricDay = new Date().toISOString().slice(0, 10);
function recordMetric(env, ctx, status, duration) {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== metricDay && metricBatch.requests) flushMetric(env, ctx);
  metricDay = day;
  metricBatch.requests++;
  metricBatch.errors += status >= 500 ? 1 : 0;
  metricBatch.rejected += status >= 400 && status < 500 ? 1 : 0;
  metricBatch.duration_ms += duration;
  metricBatch.slow += duration >= 3000 ? 1 : 0;
  if (Date.now() - metricAt < 60000 && metricBatch.requests < 50) return;
  flushMetric(env, ctx);
}
function flushMetric(env, ctx) {
  const batch = { ...metricBatch, day: metricDay };
  metricBatch = {
    requests: 0,
    errors: 0,
    rejected: 0,
    duration_ms: 0,
    slow: 0,
  };
  metricAt = Date.now();
  const send = env.ADMIN_CONTROL.getByName("admin-v1")
    .telemetry(batch)
    .catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(send);
}
