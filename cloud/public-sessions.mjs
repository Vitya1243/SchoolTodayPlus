import { randomBytes } from "node:crypto";
import { CloudSessions } from "./sessions.mjs";
import { AppError } from "../src/errors.mjs";
import { opaque } from "./routing.mjs";
import { accountEmail } from "./admin-state.mjs";
import { sessionDeadline } from "../src/sessions.mjs";

export class PublicSessions extends CloudSessions {
  constructor(
    vault,
    {
      loginGuard,
      secret,
      accounts,
      admin,
      requireAccounts = false,
      ...options
    } = {},
  ) {
    super(vault, options);
    this.loginGuard = loginGuard;
    this.secret = secret;
    this.accounts = accounts;
    this.requireAccounts = requireAccounts;
    this.adminControl = admin;
  }
  managedId(s) {
    return opaque(this.secret, "managed-session-v1", s.id);
  }
  adminIdentity(s) {
    return {
      email: s.identityEmail,
      session: this.managedId(s),
      device: s.statsDevice,
      account: s.personalAccount,
      pupil: s.client.ownPupil,
      expires: this.backgroundRead ? s.expires : sessionDeadline(s),
      sourceExpires:
        s.client.authenticationExpiresAt?.() ??
        (this.backgroundRead ? s.expires : sessionDeadline(s)),
      background: !!this.backgroundRead,
      metadata: this.requestMetadata,
      deviceKey: this.requestMetadata?.browserKey,
    };
  }
  async adminCall(s, action, data) {
    if (!this.adminControl) throw new AppError("admin-unavailable", 503);
    if (!s.identityEmail)
      throw new AppError("admin-reauthentication-required", 403);
    const result = await this.adminControl
      .getByName("admin-v1")
      .call(action, this.adminIdentity(s), data);
    if (!result?.ok)
      throw new AppError(
        result?.code || "admin-storage-unavailable",
        result?.status || 503,
      );
    return result.value;
  }
  async admin(s, action, data) {
    return this.adminCall(s, action, data);
  }
  async activity(s, data) {
    if (!this.adminControl || !s.identityEmail)
      return { recorded: false, requiresReauthentication: true };
    return this.adminCall(s, "activity", data);
  }
  async laboratoryPreferences(s, change) {
    const result = await this.accountCall(s, "laboratory-preferences", {
      change,
    });
    if (!result.active) throw new AppError("local-session-revoked", 401);
    return result.preferences;
  }
  async laboratoryState(s, action = "list", record) {
    const result = await this.accountCall(s, "laboratory-" + action, {
      record,
    });
    if (!result.active) throw new AppError("local-session-revoked", 401);
    return result.records;
  }
  async accountCall(s, action, data = {}) {
    if (!this.accounts || !/^[a-f0-9]{64}$/.test(s.personalAccount || ""))
      throw new AppError("account-settings-relogin-required", 409);
    const result = await this.accounts
      .getByName(s.personalAccount)
      .account(action, { ...data, id: this.managedId(s) });
    if (!result?.ok)
      throw new AppError(
        result?.code || "cloud-state-unavailable",
        result?.status || 503,
      );
    return result.value;
  }
  async registerManaged(s, migrated = false) {
    await this.accountCall(s, "register", {
      metadata: this.requestMetadata,
      deviceKey: this.requestMetadata?.browserKey,
      expires: s.remember
        ? Date.now() + 30 * 86400_000
        : Date.now() + 12 * 3600_000,
      migrated,
    });
    s.managedSession = true;
  }
  async get(id, { allowBlockedLogout = false, verifySource = true } = {}) {
    const s = await super.get(id);
    if (s?.authenticated && this.requireAccounts && !this.accounts)
      throw new AppError("cloud-state-unavailable", 503);
    if (s?.authenticated && this.requireAccounts && !s.personalAccount) {
      // Old sessions without a verified account key cannot be safely managed
      // across devices. They must complete ordinary source login again.
      await this.logout(s);
      return null;
    }
    if (s?.authenticated && s.personalAccount && this.accounts) {
      if (!s.managedSession) {
        // Commit the migration marker first: an interrupted migration must
        // never re-register a session that another device has since revoked.
        s.managedSession = true;
        await this.persist(s);
        await this.registerManaged(s, true);
      }
    }
    // Both authorities are mandatory, but live in independent actors. Waiting
    // for them in sequence added a second network round-trip to every API hit.
    const [managed, authority] = await Promise.allSettled([
      s?.authenticated && s.personalAccount && this.accounts
        ? this.accountCall(s, "check", {
            background: !!this.backgroundRead,
            metadata: this.backgroundRead ? undefined : this.requestMetadata,
            expires: this.backgroundRead ? s.expires : sessionDeadline(s),
            deviceKey: this.requestMetadata?.browserKey,
          })
        : null,
      this.checkAccess(s, allowBlockedLogout),
    ]);
    if (managed.status === "rejected") throw managed.reason;
    if (managed.value && !managed.value.active) {
      await this.logout(s);
      return null;
    }
    if (authority.status === "rejected") {
      if (
        authority.reason?.code !== "local-session-required" ||
        !s?.authenticated
      )
        throw authority.reason;
      await this.logout(s);
      return null;
    }
    const sourceExpires = s?.client.authenticationExpiresAt?.();
    if (
      s?.authenticated &&
      !this.backgroundRead &&
      verifySource &&
      !allowBlockedLogout &&
      Number.isFinite(sourceExpires) &&
      sourceExpires <= Date.now()
    ) {
      try {
        if (!(await s.client.restoreAuthentication()))
          await this.expire(s, "source-expired");
      } catch (error) {
        if (error.code !== "source-account-changed") throw error;
        await this.expire(s, "source-account-changed");
      }
    }
    return s;
  }
  async checkAccess(s, allowBlockedLogout) {
    try {
      if (s?.authenticated && s.identityEmail && this.adminControl)
        s.adminAuthority = await this.adminCall(s, "check");
      else if (s?.authenticated && this.adminControl && s.personalAccount) {
        const result = await this.adminControl
          .getByName("admin-v1")
          .call("legacy", { account: s.personalAccount });
        if (!result?.ok)
          throw new AppError(
            result?.code || "admin-storage-unavailable",
            result?.status || 503,
          );
      }
    } catch (e) {
      // Only server-controlled logout/root recovery may retrieve this record
      // to destroy it. It never authorizes an ordinary read or admin request.
      if (!(allowBlockedLogout && e.code === "vtoday-access-blocked")) throw e;
    }
  }
  async settings(s, data) {
    if (data && !["preferences", "revoke"].includes(data.action))
      throw new AppError("invalid-account-action", 400);
    const state = await this.accountCall(
      s,
      data ? data.action : "view",
      data || {},
    );
    if (!state.active) throw new AppError("local-session-required", 401);
    if (data?.action === "revoke" && this.adminControl && s.identityEmail)
      await this.adminCall(s, "reconcile", {
        active: state.sessions.map((session) => session.id),
      });
    return {
      available: true,
      showWeekends: state.showWeekends,
      markHomework: state.markHomework,
      showNextHomework: state.showNextHomework,
      sessions: state.sessions,
    };
  }
  async beforeLogin(s, data) {
    if (
      Object.values(data).some((v) => !["string", "boolean"].includes(typeof v))
    )
      throw new AppError("invalid-login-input");
    const email = String(data.Email || "")
      .trim()
      .toLowerCase();
    if (email.length > 320) throw new AppError("invalid-login-input");
    if (!email) return;
    if (!this.loginGuard || !this.secret)
      throw new AppError("cloud-state-unavailable", 503);
    if (
      !(
        await this.loginGuard
          .getByName(opaque(this.secret, "login-account", email))
          .reserve()
      ).allowed
    )
      throw Object.assign(new AppError("cloud-rate-limited", 429), {
        retryAfter: 900,
      });
    // A submitted identifier becomes an account key only after verified source login.
    s.pendingPersonalLogin = opaque(this.secret, "personal-login-v1", email);
    if (this.adminControl) {
      // A fresh credentials exchange must prove this identifier. Never promote
      // an e-mail supplied alongside an already-authenticated upstream cookie.
      await s.client.jar.removeAllCookies();
      s.client.authForm = null;
      s.client.loginEmail = null;
    }
  }
  record(s) {
    return {
      ...super.record(s),
      managedSession: s.managedSession,
      personalAccount: s.authenticated ? s.personalAccount : undefined,
      pendingPersonalLogin: !s.authenticated
        ? s.pendingPersonalLogin
        : undefined,
      identityEmail: s.authenticated ? s.identityEmail : undefined,
      statsDevice: s.authenticated ? s.statsDevice : undefined,
      statsSourceExpires: s.authenticated ? s.statsSourceExpires : undefined,
      authMaintenanceAfter: s.authenticated
        ? s.authMaintenanceAfter
        : undefined,
    };
  }
  async persist(s) {
    await super.persist(s);
    const sourceExpires = s.client.authenticationExpiresAt?.();
    if (
      s.authenticated &&
      this.adminControl &&
      s.identityEmail &&
      Number.isFinite(sourceExpires) &&
      (!Number.isFinite(s.statsSourceExpires) ||
        Math.abs(s.statsSourceExpires - sourceExpires) >= 60000)
    ) {
      await this.adminCall(s, "source");
      s.statsSourceExpires = sourceExpires;
      await super.persist(s);
    }
  }
  async maintainAuthentication({ shouldYield = () => false } = {}) {
    let next = Infinity;
    for (const { id } of (await this.vault.get("cloud-sessions")) || []) {
      const record =
        this.sessions.get(id) || (await this.vault.get("session:" + id));
      if (
        !record?.authenticated ||
        !record.remember ||
        record.expires <= Date.now()
      )
        continue;
      const stored = record.client?.serialize
        ? record.client.serialize()
        : record.client;
      const cookie = stored?.jar?.cookies?.find(
        (c) => c.key === ".AspNetCore.Identity.Application",
      );
      const sourceExpires =
        stored?.sourceExpires ?? Date.parse(cookie?.expires);
      if (!Number.isFinite(sourceExpires)) continue;
      // One verified read near the end of the real cookie's life, not a poll.
      // Foreground activity alone renews the 30-day application idle window.
      const due = Math.max(
        sourceExpires - 2 * 86400_000,
        record.authMaintenanceAfter || 0,
      );
      if (due > Date.now()) {
        next = Math.min(next, due, record.expires);
        continue;
      }
      if (shouldYield()) {
        next = Math.min(next, Date.now() + 60_000);
        continue;
      }
      const s = await this.get(id); // Re-check revocation/blocking before source I/O.
      if (!s?.authenticated) continue;
      try {
        if (await s.client.restoreAuthentication({ timeoutMs: 6000 })) {
          s.authMaintenanceAfter = 0;
          next = Math.min(
            next,
            Math.max(
              Date.now() + 6 * 3600_000,
              s.client.authenticationExpiresAt() - 2 * 86400_000,
            ),
            s.expires,
          );
        } else await this.expire(s, "source-expired");
      } catch (error) {
        if (error.code === "source-account-changed")
          await this.expire(s, error.code);
        else {
          s.authMaintenanceAfter = Date.now() + 6 * 3600_000;
          next = Math.min(next, s.authMaintenanceAfter, s.expires);
        }
      }
      await this.persist(s);
    }
    return Number.isFinite(next) ? next : null;
  }
  async bindAccount(s, pupilId) {
    // Isolation is provided by the signed browser namespace, not by a global
    // owner record. Changing an authenticated identity requires logout first.
    if (s.authenticated && s.client.ownPupil !== pupilId)
      throw new AppError("different-account-not-configured", 403);
  }
  async beforeAuthenticated(s) {
    if (this.requireAccounts && !this.accounts)
      throw new AppError("cloud-state-unavailable", 503);
    s.personalAccount = s.pendingPersonalLogin
      ? opaque(
          this.secret,
          "personal-notebook-v1",
          s.pendingPersonalLogin + "|" + s.client.ownPupil,
        )
      : undefined;
    delete s.pendingPersonalLogin;
    const oldId = s.id;
    for (const { id } of (await this.vault.get("cloud-sessions")) || []) {
      if (id === oldId) continue;
      const sibling = await this.get(id, { verifySource: false });
      if (sibling) await this.logout(sibling);
    }
    await this.vault.delete("session:" + oldId);
    this.sessions.delete(oldId);
    s.id = randomBytes(32).toString("hex");
    s.csrf = randomBytes(32).toString("hex");
    s.receipts = [];
    s.client.requestCount = 0;
    this.sessions.set(s.id, s);
    await this.vault.set("cloud-sessions", [{ id: s.id }]);
    s.expires = Date.now() + (s.remember ? 30 * 86400000 : 12 * 3600000);
    if (s.personalAccount && this.accounts) await this.registerManaged(s);
    s.identityEmail = accountEmail(s.client.loginEmail);
    if (this.adminControl && s.identityEmail) {
      s.statsDevice = opaque(
        this.secret,
        "admin-device-v1",
        s.identityEmail + "|" + (this.requestMetadata?.browserKey || s.id),
      );
      const { firstLogin, ...authority } = await this.adminCall(s, "enroll");
      s.firstLogin = firstLogin;
      s.adminAuthority = authority;
    }
  }
  async expire(s, reason = "source-expired") {
    if (this.adminControl && s.identityEmail)
      await this.adminCall(s, "end", { reason });
    await this.push?.revoke(s);
    if (s.personalAccount && this.accounts) await this.accountCall(s, "remove");
    delete s.personalAccount;
    delete s.pendingPersonalLogin;
    delete s.identityEmail;
    delete s.statsDevice;
    delete s.adminAuthority;
    await s.client.jar.removeAllCookies();
    s.client.authForm = null;
    s.client.ownPupil = s.client.ownSender = null;
    s.client.authPosts.clear();
    s.client.allowedReads = new Set([
      "/Account/Login",
      "/Profile",
      "/",
      "/Diary/PupilDiary",
    ]);
    s.receipts = [];
    s.menu = [];
    s.capabilities = {};
    await super.expire(s);
  }
  async logout(s) {
    if (this.adminControl && s.identityEmail)
      await this.adminCall(s, "end", {
        reason: s.expires <= Date.now() ? "expired" : "logout",
      });
    await this.push?.revoke(s);
    if (s.personalAccount && this.accounts) await this.accountCall(s, "remove");
    await super.logout(s);
  }
  view(s) {
    const view = { ...super.view(s), clientToken: s.id };
    view.admin = s.authenticated
      ? s.adminAuthority || {
          available: false,
          requiresReauthentication: !!this.adminControl,
        }
      : { available: false };
    // These are the already verified field names. Obtain and validate the real
    // source form/antiforgery only when a user submits credentials, not on crawl.
    if (!s.authenticated && !view.form)
      view.form = {
        fields: [
          { name: "Email", type: "email", required: true },
          { name: "Password", type: "password", required: true },
        ],
        captcha: false,
        rejected: false,
      };
    return view;
  }
}
