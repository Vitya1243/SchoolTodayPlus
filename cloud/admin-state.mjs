import { AppError } from "../src/errors.mjs";
import {
  deviceFields,
  deviceMetadata,
  deviceUpdate,
} from "./account-state.mjs";
import { opaque } from "./routing.mjs";

const DAY = 86400000;
export function accountEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 &&
    /^[^\s\x00-\x1f@]+@[^\s\x00-\x1f@]+\.[^\s\x00-\x1f@]+$/.test(email)
    ? email
    : null;
}
const safe = (value, max = 100) =>
  String(value || "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, max);
const id = (value) => /^[a-f\d]{64}$/.test(value || "");
export const statisticsDay = (now) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
export function statisticsSinceDay(now, days) {
  const day = new Date(statisticsDay(now) + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() - days + 1);
  return day.toISOString().slice(0, 10);
}
export function statisticsSinceTime(now, days) {
  const midnight = Date.parse(statisticsSinceDay(now, days) + "T00:00:00Z");
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  let guess = midnight;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(
      format.formatToParts(guess).map((part) => [part.type, part.value]),
    );
    const zoned = Date.UTC(
      +p.year,
      +p.month - 1,
      +p.day,
      +p.hour,
      +p.minute,
      +p.second,
    );
    guess = midnight - (zoned - guess);
  }
  return guess;
}
const period = (value) =>
  [1, 7, 30, 90, 365].includes(Number(value)) ? Number(value) : 30;

// No school content or credentials. Parameterized SQLite, one existing-platform
// coordination actor, bounded pages, indexed timestamps and aggregated days.
export class AdminState {
  constructor(
    sql,
    { secret, ownerEmail, privacyContact, now = () => Date.now() },
  ) {
    this.sql = sql;
    this.secret = secret;
    this.owner = accountEmail(ownerEmail);
    this.now = now;
    for (const statement of [
      "CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, pupil TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, blocked INTEGER NOT NULL DEFAULT 0)",
      "CREATE INDEX IF NOT EXISTS users_recent ON users(last_seen)",
      "CREATE TABLE IF NOT EXISTS admins (email TEXT PRIMARY KEY, can_block INTEGER NOT NULL DEFAULT 0)",
      "CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device TEXT, os TEXT, browser TEXT, city TEXT, country TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)",
      "CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id)",
      "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL, account TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires INTEGER NOT NULL, ended INTEGER)",
      "CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id, expires)",
      "CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account)",
      "CREATE TABLE IF NOT EXISTS activity (user_id TEXT NOT NULL, day TEXT NOT NULL, launches INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, day))",
      "CREATE INDEX IF NOT EXISTS activity_day ON activity(day)",
      "CREATE TABLE IF NOT EXISTS device_days (device_id TEXT NOT NULL, user_id TEXT NOT NULL, day TEXT NOT NULL, launches INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(device_id, day))",
      "CREATE INDEX IF NOT EXISTS device_days_day ON device_days(day)",
      "CREATE TABLE IF NOT EXISTS day_totals (day TEXT PRIMARY KEY,launches INTEGER NOT NULL DEFAULT 0,users INTEGER NOT NULL DEFAULT 0,devices INTEGER NOT NULL DEFAULT 0)",
      "CREATE TABLE IF NOT EXISTS launches (id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
      "CREATE INDEX IF NOT EXISTS launches_at ON launches(at)",
      "CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS audit_at ON audit(at)",
      "CREATE TABLE IF NOT EXISTS metrics (day TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0, slow INTEGER NOT NULL DEFAULT 0)",
    ])
      sql.exec(statement);
    const fields = this.q("PRAGMA table_info(devices)");
    for (const key of deviceFields)
      if (!fields.some((column) => column.name === key))
        this.q(`ALTER TABLE devices ADD COLUMN ${key} TEXT`);
    const columns = this.q("PRAGMA table_info(sessions)");
    for (const [name, type] of [
      ["source_expires", "INTEGER"],
      ["end_reason", "TEXT"],
    ])
      if (!columns.some((column) => column.name === name))
        this.q(`ALTER TABLE sessions ADD COLUMN ${name} ${type}`);
    this.q("INSERT OR IGNORE INTO config VALUES ('started', ?)", String(now()));
    this.q(
      "INSERT OR IGNORE INTO config VALUES ('privacyContact', ?)",
      accountEmail(privacyContact) || "",
    );
  }
  q(sql, ...args) {
    return [...this.sql.exec(sql, ...args)];
  }
  one(sql, ...args) {
    return this.q(sql, ...args)[0];
  }
  key(email) {
    return opaque(this.secret, "admin-user-v1", email);
  }
  role(email) {
    if (this.owner && email === this.owner)
      return { role: "owner", canBlock: true, canManage: true };
    const admin = this.one(
      "SELECT can_block FROM admins WHERE email = ?",
      email,
    );
    return admin
      ? { role: "admin", canBlock: !!admin.can_block, canManage: false }
      : { role: "user", canBlock: false, canManage: false };
  }
  identity(value) {
    const email = accountEmail(value?.email);
    if (!email || !id(value?.session))
      throw new AppError("admin-identity-required", 403);
    return { email, session: value.session, user: this.key(email) };
  }
  authority(value) {
    const who = this.identity(value),
      now = this.now();
    const user = this.one("SELECT * FROM users WHERE id = ?", who.user);
    const session = this.one(
      "SELECT * FROM sessions WHERE id = ? AND user_id = ? AND ended IS NULL AND expires > ?",
      who.session,
      who.user,
      now,
    );
    if (!user || !session) throw new AppError("local-session-required", 401);
    if (user.blocked) throw new AppError("vtoday-access-blocked", 403);
    return { ...who, ...this.role(who.email), record: session };
  }
  enroll(value) {
    const who = this.identity(value),
      now = this.now();
    if (
      !id(value.device) ||
      !id(value.account) ||
      !Number.isFinite(value.expires) ||
      value.expires <= now ||
      value.expires > now + 31 * DAY
    )
      throw new AppError("invalid-admin-enrollment");
    const existing = this.one(
      "SELECT blocked FROM users WHERE id = ?",
      who.user,
    );
    if (existing?.blocked) throw new AppError("vtoday-access-blocked", 403);
    this.q(
      "INSERT INTO users(id,email,pupil,first_seen,last_seen) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pupil=excluded.pupil,last_seen=excluded.last_seen",
      who.user,
      who.email,
      safe(value.pupil),
      now,
      now,
    );
    const m = value.metadata || {};
    this.q(
      `INSERT INTO devices (id,user_id,${deviceFields.join(",")},city,country,first_seen,last_seen)
       VALUES(?,?,${deviceFields.map(() => "?").join(",")},?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,city=excluded.city,country=excluded.country
       WHERE devices.user_id=excluded.user_id`,
      value.device,
      who.user,
      ...Object.values(deviceMetadata(m)),
      safe(m.city),
      safe(m.country, 2),
      now,
      now,
    );
    // Never re-open an ended session; login rotates to a fresh server ID.
    this.q(
      "UPDATE sessions SET ended=?,end_reason='replaced' WHERE user_id=? AND device_id=? AND id<>? AND ended IS NULL",
      now,
      who.user,
      value.device,
      who.session,
    );
    this.q(
      "INSERT OR IGNORE INTO sessions(id,user_id,device_id,account,created,last_seen,expires,source_expires) VALUES(?,?,?,?,?,?,?,?)",
      who.session,
      who.user,
      value.device,
      value.account,
      now,
      now,
      value.expires,
      Number.isFinite(value.sourceExpires)
        ? value.sourceExpires
        : value.expires,
    );
    return { ...this.check(value), firstLogin: !existing };
  }
  check(value) {
    const who = this.authority(value),
      now = this.now();
    // Refresh only the verified session's device. Old clients and background
    // calls carry no launch hint. Neither creates an activity event.
    const update = deviceUpdate(value.metadata, value.background);
    if (update) {
      const fields = deviceFields.join(",");
      const params = deviceFields.map(() => "?").join(",");
      const values = Object.values(update);
      this.q(
        `UPDATE devices SET (${fields})=(${params})
        WHERE id=? AND user_id=? AND (${fields}) IS NOT (${params})`,
        ...values,
        who.record.device_id,
        who.user,
        ...values,
      );
    }
    // Old rows are unverified history until that installation contacts us.
    // Background Push must not turn a dormant legacy device into user activity.
    if (
      !value.background &&
      Number.isFinite(value.sourceExpires) &&
      (who.record.source_expires === null ||
        Math.abs(value.sourceExpires - who.record.source_expires) >= 60000)
    )
      this.q(
        "UPDATE sessions SET source_expires=? WHERE id=?",
        value.sourceExpires,
        who.session,
      );
    if (
      !value.background &&
      (now - who.record.last_seen >= 60000 ||
        (who.record.expires - now <= 60000 &&
          value.expires > who.record.expires))
    ) {
      this.q(
        "UPDATE sessions SET last_seen=?,expires=? WHERE id=?",
        now,
        Math.min(Number(value.expires) || who.record.expires, now + 31 * DAY),
        who.session,
      );
      this.q("UPDATE users SET last_seen=? WHERE id=?", now, who.user);
      this.q(
        "UPDATE devices SET last_seen=? WHERE id=?",
        now,
        who.record.device_id,
      );
    }
    return { available: true, ...this.role(who.email) };
  }
  source(value) {
    const who = this.authority(value);
    if (!Number.isFinite(value.sourceExpires))
      throw new AppError("invalid-source-expiry");
    if (!value.background || who.record.source_expires !== null)
      this.q(
        "UPDATE sessions SET source_expires=? WHERE id=?",
        value.sourceExpires,
        who.session,
      );
    return { ok: true };
  }
  end(value, data = {}) {
    const who = this.identity(value);
    const reason = [
      "source-expired",
      "source-account-changed",
      "session-expired",
      "expired",
      "logout",
      "replaced",
      "revoked",
    ].includes(data?.reason)
      ? data.reason
      : "logout";
    this.q(
      "UPDATE sessions SET ended=?,end_reason=? WHERE id=? AND user_id=? AND ended IS NULL",
      this.now(),
      reason,
      who.session,
      who.user,
    );
    return { ok: true };
  }
  legacy(value) {
    if (!id(value?.account)) throw new AppError("admin-identity-required", 403);
    const user = this.one(
      "SELECT MAX(u.blocked) AS blocked FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.account=?",
      value.account,
    );
    if (user?.blocked) throw new AppError("vtoday-access-blocked", 403);
    return { available: false, requiresReauthentication: true };
  }
  reconcile(value, data) {
    const who = this.authority(value);
    if (
      !id(value.account) ||
      !Array.isArray(data?.active) ||
      data.active.length > 50 ||
      data.active.some((s) => !id(s))
    )
      throw new AppError("invalid-admin-action");
    const marks = data.active.map(() => "?").join(",");
    this.q(
      "UPDATE sessions SET ended=?,end_reason='revoked' WHERE user_id=? AND account=? AND ended IS NULL" +
        (marks ? ` AND id NOT IN (${marks})` : ""),
      this.now(),
      who.user,
      value.account,
      ...data.active,
    );
    return { ok: true };
  }
  activity(value, data) {
    const who = this.authority(value),
      now = this.now(),
      day = statisticsDay(now);
    if (
      !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/.test(
        data?.launch || "",
      )
    )
      throw new AppError("invalid-activity");
    const key = opaque(
      this.secret,
      "launch-v1",
      who.session + "|" + data.launch,
    );
    const known = this.one("SELECT id FROM launches WHERE id=?", key);
    const today = this.one(
      "SELECT launches FROM device_days WHERE device_id=? AND day=?",
      who.record.device_id,
      day,
    );
    const fresh = !known && (today?.launches || 0) < 200;
    if (fresh) this.q("INSERT INTO launches VALUES(?,?)", key, now);
    if (fresh || !today) {
      const activeUser = this.one(
        "SELECT user_id FROM activity WHERE user_id=? AND day=?",
        who.user,
        day,
      );
      this.q(
        "INSERT INTO activity VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET launches=launches+excluded.launches",
        who.user,
        day,
        fresh ? 1 : 0,
      );
      this.q(
        "INSERT INTO device_days VALUES(?,?,?,?) ON CONFLICT(device_id,day) DO UPDATE SET launches=launches+excluded.launches",
        who.record.device_id,
        who.user,
        day,
        fresh ? 1 : 0,
      );
      this.q(
        "INSERT INTO day_totals VALUES(?,?,?,?) ON CONFLICT(day) DO UPDATE SET launches=launches+excluded.launches,users=users+excluded.users,devices=devices+excluded.devices",
        day,
        fresh ? 1 : 0,
        activeUser ? 0 : 1,
        today ? 0 : 1,
      );
    }
    if (now - who.record.last_seen >= 30000) {
      this.q("UPDATE sessions SET last_seen=? WHERE id=?", now, who.session);
      this.q("UPDATE users SET last_seen=? WHERE id=?", now, who.user);
      this.q(
        "UPDATE devices SET last_seen=? WHERE id=?",
        now,
        who.record.device_id,
      );
    }
    return { recorded: true };
  }
  telemetry(batch) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(batch?.day || "")
      ? batch.day
      : new Date(this.now()).toISOString().slice(0, 10);
    const values = [
      "requests",
      "errors",
      "rejected",
      "duration_ms",
      "slow",
    ].map((k) =>
      Math.max(0, Math.min(100000000, Math.floor(Number(batch?.[k]) || 0))),
    );
    this.q(
      "INSERT INTO metrics VALUES(?,?,?,?,?,?) ON CONFLICT(day) DO UPDATE SET requests=requests+excluded.requests,errors=errors+excluded.errors,rejected=rejected+excluded.rejected,duration_ms=duration_ms+excluded.duration_ms,slow=slow+excluded.slow",
      day,
      ...values,
    );
  }
  publicInfo() {
    return {
      contact:
        this.one("SELECT value FROM config WHERE key='privacyContact'")
          ?.value || null,
      updatedAt:
        this.one("SELECT value FROM config WHERE key='privacyUpdated'")
          ?.value || null,
    };
  }
  series(days, user) {
    const since = statisticsSinceDay(this.now(), days);
    if (!user)
      return this.q(
        "SELECT day,launches,users,devices FROM day_totals WHERE day>=? ORDER BY day",
        since,
      );
    return this.q(
      "SELECT day, SUM(launches) AS launches, COUNT(*) AS users FROM activity WHERE day>=?" +
        (user ? " AND user_id=?" : "") +
        " GROUP BY day ORDER BY day",
      ...[since, ...(user ? [user] : [])],
    );
  }
  listUser(user) {
    const now = this.now();
    const activeSessions = user.blocked
      ? 0
      : this.one(
          "SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND ended IS NULL AND expires>? AND source_expires>?",
          user.id,
          now,
          now,
        ).n;
    return {
      ...user,
      blocked: !!user.blocked,
      ...this.role(user.email),
      online: activeSessions > 0 && user.last_seen >= now - 150000,
      devices: this.one(
        "SELECT COUNT(*) AS n FROM devices WHERE user_id=?",
        user.id,
      ).n,
      activeSessions,
      connectedDevices: user.blocked
        ? 0
        : this.one(
            "SELECT COUNT(DISTINCT device_id) AS n FROM sessions WHERE user_id=? AND ended IS NULL AND expires>? AND source_expires>?",
            user.id,
            now,
            now,
          ).n,
      unverifiedSessions: this.one(
        "SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND ended IS NULL AND expires>? AND (source_expires IS NULL OR source_expires<=?)",
        user.id,
        now,
        now,
      ).n,
    };
  }
  admin(value, action, data = {}) {
    const who = this.authority(value),
      now = this.now();
    if (!["owner", "admin"].includes(who.role))
      throw new AppError("admin-forbidden", 403);
    if (action === "overview") {
      const days = period(data.days),
        since = statisticsSinceTime(now, days);
      return {
        started: Number(
          this.one("SELECT value FROM config WHERE key='started'").value,
        ),
        days,
        timezone: "Europe/Kyiv",
        users: this.one("SELECT COUNT(*) AS n FROM users").n,
        devices: this.one("SELECT COUNT(*) AS n FROM devices").n,
        connectedDevices: this.one(
          "SELECT COUNT(DISTINCT s.device_id) AS n FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.blocked=0 AND s.ended IS NULL AND s.expires>? AND s.source_expires>?",
          now,
          now,
        ).n,
        activeSessions: this.one(
          "SELECT COUNT(*) AS n FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.blocked=0 AND s.ended IS NULL AND s.expires>? AND s.source_expires>?",
          now,
          now,
        ).n,
        online: this.one(
          "SELECT COUNT(*) AS n FROM users u WHERE blocked=0 AND last_seen>=? AND EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.ended IS NULL AND s.expires>? AND s.source_expires>?)",
          now - 150000,
          now,
          now,
        ).n,
        newUsers: this.one(
          "SELECT COUNT(*) AS n FROM users WHERE first_seen>=?",
          since,
        ).n,
        newDevices: this.one(
          "SELECT COUNT(*) AS n FROM devices WHERE first_seen>=?",
          since,
        ).n,
        series: this.series(days),
        launches: [1, 7, 30].map((n) => ({
          days: n,
          value: this.series(n).reduce((sum, r) => sum + r.launches, 0),
        })),
      };
    }
    if (action === "users") {
      const search = safe(data.search, 100).replace(/[\\%_]/g, "\\$&"),
        page = Math.max(0, Math.min(10000, Math.floor(Number(data.page) || 0)));
      const args = ["%" + search + "%", "%" + search + "%"];
      return {
        page,
        total: this.one(
          "SELECT COUNT(*) AS n FROM users WHERE email LIKE ? ESCAPE '\\' OR pupil LIKE ? ESCAPE '\\'",
          ...args,
        ).n,
        users: this.q(
          "SELECT * FROM users WHERE email LIKE ? ESCAPE '\\' OR pupil LIKE ? ESCAPE '\\' ORDER BY last_seen DESC,id LIMIT 25 OFFSET ?",
          ...args,
          page * 25,
        ).map((u) => this.listUser(u)),
      };
    }
    if (action === "user") {
      if (!id(data.id)) throw new AppError("invalid-user-id");
      const user = this.one("SELECT * FROM users WHERE id=?", data.id);
      if (!user) throw new AppError("admin-user-not-found", 404);
      return {
        user: this.listUser(user),
        days: period(data.days),
        series: this.series(period(data.days), user.id),
        devices: this.q(
          "SELECT d.*, (SELECT COUNT(*) FROM sessions s WHERE s.device_id=d.id AND s.user_id=d.user_id AND s.ended IS NULL AND s.expires>? AND s.source_expires>?) AS active_sessions FROM devices d WHERE d.user_id=? ORDER BY d.last_seen DESC LIMIT 100",
          now,
          now,
          user.id,
        ),
        sessions: this.q(
          "SELECT s.*, d.device, d.os, d.browser, d.city,d.country FROM sessions s LEFT JOIN devices d ON s.device_id=d.id AND s.user_id=d.user_id WHERE s.user_id=? ORDER BY s.created DESC LIMIT 100",
          user.id,
        ).map((s) => ({
          ...s,
          active:
            !user.blocked &&
            !s.ended &&
            s.expires > now &&
            s.source_expires > now,
          paused: !!user.blocked && !s.ended && s.expires > now,
          requiresSourceCheck:
            !s.ended &&
            s.expires > now &&
            (s.source_expires === null || s.source_expires <= now),
        })),
      };
    }
    if (action === "system")
      return {
        now,
        metrics: this.q("SELECT * FROM metrics ORDER BY day DESC LIMIT 30"),
        officialCloudflareUsage: null,
        officialUsageReason:
          "Потрібен окремий Cloudflare Analytics Read API token; власні лічильники не є білінговими квотами.",
        limits: {
          workerRequestsDaily: 100000,
          doRequestsDaily: 100000,
          sqlRowsReadDaily: 5000000,
          sqlRowsWrittenDaily: 100000,
          doStorageBytes: 5e9,
        },
      };
    if (action === "management")
      return {
        ...this.publicInfo(),
        admins: [
          ...(this.owner
            ? [{ email: this.owner, role: "owner", canBlock: true }]
            : []),
          ...this.q(
            "SELECT * FROM admins WHERE email<>? ORDER BY email",
            this.owner || "",
          ).map((a) => ({
            email: a.email,
            role: "admin",
            canBlock: !!a.can_block,
          })),
        ],
        audit: this.q("SELECT * FROM audit ORDER BY seq DESC LIMIT 100"),
        canManage: who.canManage,
      };
    if (data.confirm !== true)
      throw new AppError("explicit-confirmation-required", 409);
    if (action === "block") {
      if (!who.canBlock) throw new AppError("admin-forbidden", 403);
      if (!id(data.id) || typeof data.blocked !== "boolean")
        throw new AppError("invalid-admin-action");
      const target = this.one("SELECT * FROM users WHERE id=?", data.id);
      if (!target) throw new AppError("admin-user-not-found", 404);
      const role = this.role(target.email);
      if (role.role === "owner" || (!who.canManage && role.role !== "user"))
        throw new AppError("admin-protected-account", 403);
      this.q(
        "UPDATE users SET blocked=? WHERE id=?",
        data.blocked ? 1 : 0,
        target.id,
      );
      this.audit(who.email, data.blocked ? "block" : "unblock", target.email);
      return { changed: true };
    }
    if (!who.canManage) throw new AppError("admin-owner-required", 403);
    if (["grant", "revoke"].includes(action)) {
      const target = accountEmail(data.email);
      if (!target || target === this.owner)
        throw new AppError("admin-protected-account", 403);
      if (action === "grant") {
        if (typeof data.canBlock !== "boolean")
          throw new AppError("invalid-admin-action");
        this.q(
          "INSERT INTO admins VALUES(?,?) ON CONFLICT(email) DO UPDATE SET can_block=excluded.can_block",
          target,
          data.canBlock ? 1 : 0,
        );
      } else this.q("DELETE FROM admins WHERE email=?", target);
      this.audit(
        who.email,
        action === "grant"
          ? data.canBlock
            ? "grant-moderator"
            : "grant-reader"
          : "revoke-admin",
        target,
      );
      return { changed: true };
    }
    if (action === "contact") {
      const email = accountEmail(data.email);
      if (!email) throw new AppError("invalid-contact-email");
      this.q(
        "INSERT INTO config VALUES('privacyContact',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        email,
      );
      this.q(
        "INSERT INTO config VALUES('privacyUpdated',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        String(now),
      );
      this.audit(who.email, "privacy-contact", email);
      return { changed: true };
    }
    throw new AppError("invalid-admin-action");
  }
  audit(actor, action, target) {
    this.q(
      "INSERT INTO audit(at,actor,action,target) VALUES(?,?,?,?)",
      this.now(),
      actor,
      action,
      target,
    );
  }
  prune() {
    const now = this.now(),
      since = statisticsDay(now - 366 * DAY);
    this.q("DELETE FROM launches WHERE at<?", now - 31 * DAY);
    this.q("DELETE FROM audit WHERE at<?", now - 180 * DAY);
    this.q(
      "DELETE FROM sessions WHERE COALESCE(ended,expires)<?",
      now - 90 * DAY,
    );
    this.q("DELETE FROM activity WHERE day<?", since);
    this.q("DELETE FROM device_days WHERE day<?", since);
    this.q("DELETE FROM day_totals WHERE day<?", since);
    this.q(
      "DELETE FROM metrics WHERE day<?",
      new Date(now - 366 * DAY).toISOString().slice(0, 10),
    );
    const old = this.q(
      "SELECT id FROM users WHERE last_seen<? AND blocked=0 AND email<>? AND email NOT IN (SELECT email FROM admins) LIMIT 100",
      now - 366 * DAY,
      this.owner || "",
    );
    for (const u of old) {
      for (const t of ["sessions", "devices", "activity", "device_days"])
        this.q(`DELETE FROM ${t} WHERE user_id=?`, u.id);
      this.q("DELETE FROM users WHERE id=?", u.id);
    }
  }
}
