import { laboratoryPreferences } from "./laboratory-preferences.mjs";
import { randomBytes, createHash } from "node:crypto";
import { SchoolClient } from "./school-client.mjs";
import { Cache } from "./cache.mjs";
import { Resources, discoverMenu } from "./document.mjs";
import { SECTIONS } from "./policy.mjs";
import { parseDiary } from "../server-prototype/adapter.mjs";
import { AppError } from "./errors.mjs";
import { ADAPTER_VERSION } from "./version.mjs";
export const sessionDeadline = (s, now = Date.now()) =>
  now + (s.remember ? 30 * 86400_000 : 12 * 3600_000);

export class Sessions {
  constructor(vault, { fetchImpl } = {}) {
    this.vault = vault;
    this.sessions = new Map();
    this.fetchImpl = fetchImpl;
  }
  async create() {
    const id = randomBytes(32).toString("hex");
    const record = {
      id,
      csrf: randomBytes(32).toString("hex"),
      authenticated: false,
      remember: false,
      expires: Date.now() + 30 * 86400_000,
    };
    const s = this.make(record);
    this.sessions.set(id, s);
    await this.vault.set("session:" + id, record);
    return s;
  }
  make(record) {
    const s = {
      ...record,
      cache: new Cache(),
      receipts: record.receipts || [],
      capabilities:
        record.adapterVersion === ADAPTER_VERSION
          ? record.capabilities || {}
          : {},
      pending: new Map(),
      busy: false,
    };
    s.client = new SchoolClient({
      jar: record.client?.jar,
      fetchImpl: this.fetchImpl,
      sessionRecovery: !!record.authenticated,
      onCookies: () => this.persist(s),
      onResponse: (r) => {
        s.receipts.push({ ...r, at: new Date().toISOString() });
        if (s.receipts.length > 100) s.receipts.shift();
      },
    });
    if (record.client) s.client.restore(record.client);
    if (record.adapterVersion === ADAPTER_VERSION)
      s.cache.restore(record.cache);
    s.resources = new Resources(s.client, record.resources);
    return s;
  }
  async get(id) {
    if (!/^[a-f0-9]{64}$/.test(id || "")) return null;
    let s = this.sessions.get(id);
    if (!s) {
      const record = await this.vault.get("session:" + id);
      if (record) {
        s = this.make(record);
        this.sessions.set(id, s);
      }
    }
    if (s?.revoked) return null;
    if (s && s.expires < Date.now()) {
      await this.logout(s);
      return null;
    }
    return s || null;
  }
  record(s) {
    return {
      adapterVersion: ADAPTER_VERSION,
      id: s.id,
      csrf: s.csrf,
      cacheGeneration: s.cacheGeneration,
      authenticated: s.authenticated,
      remember: s.remember,
      expires: s.expires,
      cookieRefreshedAt: s.cookieRefreshedAt,
      menu: s.menu,
      capabilities: s.capabilities,
      receipts: s.receipts,
      client: s.client.serialize(),
      resources: s.resources.serialize(),
      cache: s.cache.serialize(),
    };
  }
  async persist(s) {
    if (s.authenticated && !s.revoked && !this.backgroundRead)
      s.expires = sessionDeadline(s);
    if (s.remember && !s.revoked) {
      await this.vault.set("session:" + s.id, this.record(s));
      if (s.authenticated && !s.revoked)
        await this.vault.set("active-session", { id: s.id });
    }
  }
  async identify(s) {
    const diary = await s.client.request("/Diary/PupilDiary");
    const parsed = parseDiary(diary.text);
    if (!parsed.pupilId)
      throw new AppError("own-pupil-selection-unresolved", 409);
    await this.bindAccount(s, parsed.pupilId);
    this.clearPending(s);
    s.cache.clear();
    s.resources.records.clear();
    s.resources.byUrl.clear();
    s.capabilities = {};
    s.client.ownPupil = parsed.pupilId;
    s.client.ownSender = null;
    const profile = await s.client.request("/Profile");
    s.menu = discoverMenu(profile.text);
    for (const link of s.menu) s.client.registerRead(link.url);
    if (s.revoked) throw new AppError("local-session-revoked", 401);
    await this.beforeAuthenticated?.(s);
    s.authenticated = true;
    s.client.sessionRecovery = true;
    s.cacheGeneration = randomBytes(16).toString("hex");
    s.expires = sessionDeadline(s);
    await this.persist(s);
  }
  async laboratoryPreferences(s, change) {
    if (!s.authenticated || !s.client.ownPupil)
      throw new AppError("admin-forbidden", 403);
    const key =
      "laboratory-preferences-v1:" +
      createHash("sha256").update(s.client.ownPupil).digest("hex");
    const result = laboratoryPreferences(await this.vault.get(key), change);
    if (change) await this.vault.set(key, result);
    return result;
  }
  async laboratoryState(s, action = "list", record) {
    if (!s.authenticated || !s.client.ownPupil)
      throw new AppError("admin-forbidden", 403);
    const key =
      "laboratory-created-v1:" +
      createHash("sha256").update(s.client.ownPupil).digest("hex");
    const records = (await this.vault.get(key)) || [];
    if (action === "list") return records;
    if (action !== "put" || !record?.id)
      throw new AppError("invalid-laboratory-record");
    if (
      record.expectedStatus &&
      records.find((r) => r.id === record.id)?.status !== record.expectedStatus
    )
      throw new AppError("laboratory-operation-in-progress", 409);
    const { expectedStatus, ...stored } = record;
    const next = records.filter((r) => r.id !== record.id);
    if (next.length >= 500) throw new AppError("laboratory-record-limit", 429);
    next.push(stored);
    await this.vault.set(key, next);
    return next;
  }
  async bindAccount(s, pupilId) {
    const binding = await this.vault.get("account-binding");
    if (binding && binding.pupil !== pupilId) {
      await s.client.jar.removeAllCookies();
      s.authenticated = false;
      throw new AppError("different-account-not-configured", 403);
    }
    s.firstLogin = !binding;
    if (!binding) await this.vault.set("account-binding", { pupil: pupilId });
  }
  view(s) {
    return {
      authenticated: s.authenticated,
      csrf: s.csrf,
      cacheScope: createHash("sha256")
        .update(
          s.id + "|" + (s.cacheGeneration || "guest") + "|" + ADAPTER_VERSION,
        )
        .digest("hex")
        .slice(0, 24),
      form: s.client.publicForm(),
      remember: s.remember,
      sections: SECTIONS.map((section) => ({
        ...section,
        available:
          section.id === "profile" ||
          section.id === "notifications" ||
          section.id === "timetable" ||
          section.id === "diary" ||
          (s.menu || []).some((x) => x.path === section.path),
        evidence: s.capabilities[section.id] || null,
      })).map(({ path, ...rest }) => rest),
      requiresReauthentication: !s.authenticated,
    };
  }
  clearPending(s) {
    for (const action of s.pending.values()) {
      for (const f of action.files || []) f.bytes.fill(0);
      for (const key of Object.keys(action.values || {}))
        action.values[key] = "";
    }
    s.pending.clear();
  }
  async expire(s) {
    s.authenticated = false;
    s.client.sessionRecovery = false;
    s.client.sourceExpires = null;
    s.client.recoveryRetryAt = 0;
    await s.client.jar.removeAllCookies();
    s.client.authForm = null;
    s.cache.clear();
    s.resources.records.clear();
    s.resources.byUrl.clear();
    this.clearPending(s);
    await this.persist(s);
  }
  async logout(s) {
    s.revoked = true;
    s.client.revoked = true;
    s.authenticated = false;
    s.cache.clear();
    s.resources.records.clear();
    s.resources.byUrl.clear();
    this.clearPending(s);
    await this.vault.delete("session:" + s.id);
    const active = await this.vault.get("active-session");
    if (active?.id === s.id) await this.vault.delete("active-session");
    this.sessions.delete(s.id);
  }
}
