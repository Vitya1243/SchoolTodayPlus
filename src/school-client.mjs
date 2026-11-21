import { CookieJar } from "tough-cookie";
import {
  parseAuthForm,
  buildAuthBody,
  parseDiary,
} from "../server-prototype/adapter.mjs";
import { AppError } from "./errors.mjs";
import {
  SCHOOL_ORIGIN,
  readUrl,
  validateOwnPupil,
  mutationAllowed,
  safeRoute,
  readPostAllowed,
} from "./policy.mjs";

export class SchoolClient {
  constructor({
    jar,
    fetchImpl = fetch,
    onCookies = () => {},
    onResponse = () => {},
    readAttempts = 2,
    sessionRecovery = false,
  } = {}) {
    this.jar = jar ? CookieJar.deserializeSync(jar) : new CookieJar();
    this.fetchImpl = fetchImpl;
    this.onCookies = onCookies;
    this.onResponse = onResponse;
    this.readAttempts = readAttempts === 1 ? 1 : 2;
    this.sessionRecovery = sessionRecovery;
    this.sourceExpires = null;
    this.recoveryRetryAt = 0;
    this.authForm = null;
    this.ownPupil = null;
    this.allowedReads = new Set([
      "/Account/Login",
      "/Profile",
      "/",
      "/Diary/PupilDiary",
    ]);
    this.authPosts = new Set();
    this.tail = Promise.resolve();
    this.requestCount = 0;
  }
  registerRead(url) {
    const u = readUrl(url);
    this.allowedReads.add(u.pathname);
    return u.href;
  }
  serialize() {
    return {
      jar: this.jar.serializeSync(),
      ownPupil: this.ownPupil,
      ownSender: this.ownSender,
      allowedReads: [...this.allowedReads],
      sourceExpires: this.sourceExpires,
      recoveryRetryAt: this.recoveryRetryAt,
    };
  }
  restore(state) {
    this.ownPupil = state.ownPupil;
    this.ownSender = state.ownSender;
    this.sourceExpires = Number.isFinite(state.sourceExpires)
      ? state.sourceExpires
      : null;
    this.recoveryRetryAt = Number.isFinite(state.recoveryRetryAt)
      ? state.recoveryRetryAt
      : 0;
    for (const path of state.allowedReads || []) this.allowedReads.add(path);
  }
  authenticationExpiresAt() {
    if (this.sourceExpires !== null) return this.sourceExpires;
    const cookie = this.jar
      .serializeSync()
      .cookies.find((c) => c.key === ".AspNetCore.Identity.Application");
    const expires = Date.parse(cookie?.expires);
    return Number.isFinite(expires) ? expires : null;
  }
  async restoreAuthentication({ timeoutMs } = {}) {
    if (this.revoked) throw new AppError("local-session-revoked", 401);
    if (!this.ownPupil) return false;
    if (this.recoveryRetryAt > Date.now())
      throw new AppError("source-session-verification-unavailable", 503);
    // Follow only the service's normal GET redirect/cookie flow. No password,
    // fabricated refresh token, credential POST or shared cookie jar is used.
    const deadline = timeoutMs ? AbortSignal.timeout(timeoutMs) : null;
    const candidate = new SchoolClient({
      jar: this.jar.serializeSync(),
      fetchImpl: deadline
        ? (url, options) =>
            this.fetchImpl(url, {
              ...options,
              signal: AbortSignal.any([options.signal, deadline]),
            })
        : this.fetchImpl,
      readAttempts: 1,
      onResponse: (response) => {
        this.requestCount++;
        this.onResponse(response);
      },
    });
    candidate.ownPupil = this.ownPupil;
    try {
      const result = await candidate.request("/Diary/PupilDiary", {
        auth: true,
      });
      if (result.path.startsWith("/Account/")) return false;
      const identity = parseDiary(result.text);
      if (!identity.pupilId)
        throw new AppError("source-session-verification-unavailable", 503);
      if (identity.pupilId !== this.ownPupil)
        throw new AppError("source-account-changed", 401);
      if (this.revoked) throw new AppError("local-session-revoked", 401);
      this.jar = candidate.jar;
      this.sourceExpires = candidate.authenticationExpiresAt();
      this.recoveryRetryAt = 0;
      await this.onCookies();
      return true;
    } catch (error) {
      if (error.code === "session-expired") return false;
      if (
        ["source-account-changed", "local-session-revoked"].includes(error.code)
      )
        throw error;
      this.recoveryRetryAt = Date.now() + 30_000;
      throw new AppError("source-session-verification-unavailable", 503);
    }
  }
  async authenticationFailure(value, options) {
    if (options.identityVerified) throw new AppError("access-denied", 403);
    if (
      this.sessionRecovery &&
      this.ownPupil &&
      (await this.restoreAuthentication())
    ) {
      if (options.method === "GET" || options.readOnlyPost)
        return this.perform(value, { ...options, identityVerified: true });
      // A confirmed mutation must never be replayed automatically.
      throw new AppError("access-denied", 403);
    }
    throw new AppError("session-expired", 401);
  }
  async request(
    value,
    {
      method = "GET",
      body,
      contentType,
      auth = false,
      writeConfirmed = false,
      binary = false,
      readOnlyPost = false,
      redirect = true,
      courseEditor = false,
      pupilModelClass,
      courseChapter,
      courseDeleteId,
    } = {},
  ) {
    const task = () =>
      this.perform(value, {
        method,
        body,
        contentType,
        auth,
        writeConfirmed,
        binary,
        readOnlyPost,
        redirect,
        courseEditor,
        pupilModelClass,
        courseChapter,
        courseDeleteId,
      });
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => {});
    return result;
  }
  async perform(value, options) {
    let url = new URL(value, SCHOOL_ORIGIN);
    let method = options.method;
    let body = options.body;
    for (let hop = 0; hop < 6; hop++) {
      if (this.revoked) throw new AppError("local-session-revoked", 401);
      if (
        url.origin !== SCHOOL_ORIGIN ||
        url.protocol !== "https:" ||
        url.username ||
        url.password
      )
        throw new AppError("external-auth-handoff-required", 409);
      if (
        options.readOnlyPost &&
        url.pathname === "/Workshops/GetWorkshopSelectList"
      ) {
        const fields = new URLSearchParams(String(body || ""));
        const list = [...fields];
        if (
          list.length !== 1 ||
          !/^pupilid$/i.test(list[0][0]) ||
          list[0][1] !== this.ownPupil
        )
          throw new AppError("other-pupil-not-allowed", 403);
      }
      if (method === "GET") {
        if (options.courseChapter || options.courseDeleteId) {
          const valid = options.courseChapter
            ? /^[1-9]\d*$/.test(options.courseChapter) &&
              url.pathname === "/Course/LessonEditPartial" &&
              [...url.searchParams].length === 2 &&
              url.searchParams.get("id") === "0" &&
              url.searchParams.get("chapterID") === options.courseChapter
            : /^[1-9]\d*$/.test(options.courseDeleteId) &&
              url.pathname ===
                "/Course/LessonDelete/" + options.courseDeleteId &&
              !url.search;
          if (!valid) throw new AppError("invalid-course-editor", 403);
        } else if (options.pupilModelClass) {
          if (
            !/^[1-9]\d*$/.test(options.pupilModelClass) ||
            url.pathname !== "/api/TimetableApi/GetPupils" ||
            [...url.searchParams].length !== 1 ||
            url.searchParams.get("ClassId") !== options.pupilModelClass
          )
            throw new AppError("invalid-own-record-request", 403);
        } else if (options.courseEditor) {
          if (
            url.pathname !== "/Course/LessonEditPartial" ||
            [...url.searchParams].length !== 1 ||
            !/^[1-9]\d*$/.test(url.searchParams.get("id") || "")
          )
            throw new AppError("invalid-course-editor", 403);
        } else if (!options.auth) {
          readUrl(url);
          validateOwnPupil(url, this.ownPupil);
        }
        if (
          !options.courseChapter &&
          !options.courseDeleteId &&
          !options.courseEditor &&
          !options.pupilModelClass &&
          !this.allowedReads.has(url.pathname)
        )
          throw new AppError("unobserved-route-blocked", 403);
      } else if (
        !(options.auth && this.authPosts.has(url.pathname)) &&
        !(options.readOnlyPost && method === "POST" && readPostAllowed(url)) &&
        !(options.writeConfirmed && mutationAllowed(url.pathname))
      )
        throw new AppError("write-confirmation-required", 409);
      const headers = {
        Accept: options.binary ? "*/*" : "text/html, application/json",
        "Accept-Language": "uk-UA,uk;q=0.9",
        "User-Agent": "vToday-personal-client/0.1",
      };
      if (method !== "GET") {
        headers.Origin = SCHOOL_ORIGIN;
        headers.Referer = SCHOOL_ORIGIN + "/";
        if (options.contentType) headers["Content-Type"] = options.contentType;
      }
      if (
        !options.auth &&
        /^\/(?:Messages(?:\/|$)|api\/MessageApi\/)/.test(url.pathname)
      ) {
        for (const [key, value] of url.searchParams)
          if (
            /^senderid$/i.test(key) &&
            (!this.ownSender || value !== this.ownSender)
          )
            throw new AppError("other-message-sender-not-allowed", 403);
        if (method === "POST" && body) {
          const fields =
            body instanceof FormData
              ? [...body]
              : [...new URLSearchParams(String(body))];
          for (const [key, value] of fields)
            if (
              /^senderid$/i.test(key) &&
              (!this.ownSender || value !== this.ownSender)
            )
              throw new AppError("other-message-sender-not-allowed", 403);
        }
      }
      let r;
      for (
        let attempt = 0;
        attempt < (method === "GET" ? this.readAttempts : 1);
        attempt++
      ) {
        const cookies = await this.jar.getCookieString(url.href);
        if (cookies) headers.Cookie = cookies;
        else delete headers.Cookie;
        try {
          r = await this.fetchImpl(url, {
            method,
            headers,
            body,
            redirect: "manual",
            signal: AbortSignal.timeout(25_000),
          });
        } catch (error) {
          if (method === "GET" && attempt === 0 && this.readAttempts > 1) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            continue;
          }
          throw new AppError(
            error?.name === "TimeoutError"
              ? "upstream-request-timeout"
              : "upstream-network-unavailable",
            503,
          );
        }
        this.requestCount++;
        this.onResponse({
          path: safeRoute(url.pathname),
          method,
          status: r.status,
          contentType: r.headers.get("content-type") || "",
        });
        const changedCookies = r.headers.getSetCookie();
        for (const cookie of changedCookies) {
          try {
            const stored = await this.jar.setCookie(cookie, url.href);
            if (stored.key === ".AspNetCore.Identity.Application") {
              const expires =
                stored.maxAge !== null && stored.maxAge !== undefined
                  ? Date.now() + Math.max(0, Number(stored.maxAge)) * 1000
                  : Date.parse(stored.expires);
              this.sourceExpires = Number.isFinite(expires) ? expires : null;
            }
          } catch {
            await r.body?.cancel();
            throw new AppError("upstream-cookie-invalid", 502);
          }
        }
        // Most reads don't change cookies. Persisting the complete encrypted
        // view/resource cache here used to repeat the final commit needlessly.
        if (changedCookies.length) await this.onCookies();
        if (this.revoked) {
          await r.body?.cancel();
          throw new AppError("local-session-revoked", 401);
        }
        if (
          method === "GET" &&
          this.readAttempts > 1 &&
          attempt === 0 &&
          [502, 503, 504].includes(r.status)
        ) {
          await r.body?.cancel();
          await new Promise((resolve) => setTimeout(resolve, 700));
          continue;
        }
        break;
      }
      if (this.revoked) {
        await r.body?.cancel();
        throw new AppError("local-session-revoked", 401);
      }
      if (
        [301, 302, 303, 307, 308].includes(r.status) &&
        options.redirect !== false
      ) {
        const loc = r.headers.get("location");
        await r.body?.cancel();
        if (!loc) throw new AppError("upstream-redirect-invalid", 502);
        url = new URL(loc, url);
        if (
          url.origin !== SCHOOL_ORIGIN ||
          url.protocol !== "https:" ||
          url.username ||
          url.password
        )
          throw new AppError("external-auth-handoff-required", 409);
        if (!options.auth && url.pathname.startsWith("/Account/")) {
          if (
            /^\/Account\/(?:AccessDenied|Forbidden)(?:\/|$)/i.test(url.pathname)
          )
            throw new AppError("access-denied", 403);
          if (
            /^\/Account\/(?:Login|SignIn|Verify|TwoFactor|Authenticator)(?:\/|$)/i.test(
              url.pathname,
            )
          )
            return this.authenticationFailure(value, options);
          throw new AppError("source-authentication-response-unexpected", 502);
        }
        if (
          options.auth &&
          url.origin === SCHOOL_ORIGIN &&
          /^\/Account\/(?:Login|Verify|TwoFactor|Authenticator)/i.test(
            url.pathname,
          )
        )
          this.allowedReads.add(url.pathname);
        if ([301, 302, 303].includes(r.status) && method === "POST") {
          method = "GET";
          body = undefined;
        }
        if (
          !url.pathname.startsWith("/Account/") &&
          url.origin === SCHOOL_ORIGIN
        ) {
          readUrl(url);
          this.allowedReads.add(url.pathname);
        }
        continue;
      }
      if (r.status >= 400) await r.body?.cancel();
      if (r.status === 401) {
        if (!options.auth) return this.authenticationFailure(value, options);
        if (method === "GET") throw new AppError("session-expired", 401);
      }
      if (r.status === 403) throw new AppError("access-denied", 403);
      if (r.status === 404) throw new AppError("source-not-found", 404);
      if (r.status >= 400)
        throw new AppError(
          r.status === 429
            ? "upstream-rate-limited"
            : "upstream-request-failed",
          r.status === 429 ? 429 : 502,
        );
      const max = options.binary ? 40_000_000 : 8_000_000;
      const chunks = [];
      let size = 0;
      try {
        if (r.body) {
          const reader = r.body.getReader();
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            size += part.value.length;
            if (size > max) {
              await reader.cancel();
              throw new AppError("source-response-too-large", 413);
            }
            chunks.push(Buffer.from(part.value));
          }
        }
      } catch (e) {
        for (const c of chunks) c.fill(0);
        if (e instanceof AppError) throw e;
        throw new AppError("upstream-network-unavailable", 503);
      }
      const bytes = Buffer.concat(chunks);
      for (const c of chunks) c.fill(0);
      const result = {
        status: r.status,
        url: url.href,
        path: url.pathname,
        contentType: r.headers.get("content-type") || "",
        disposition: r.headers.get("content-disposition"),
        text: options.binary ? undefined : bytes.toString("utf8"),
        bytes: options.binary ? bytes : undefined,
      };
      if (!options.binary) bytes.fill(0);
      if (
        !options.auth &&
        !options.binary &&
        result.contentType.includes("html") &&
        /<form\b[^>]*action\s*=\s*["'][^"']*\/Account\/Login/i.test(
          result.text,
        ) &&
        /<input\b[^>]*type\s*=\s*["']password["']/i.test(result.text)
      )
        return this.authenticationFailure(value, options);
      return result;
    }
    throw new AppError("upstream-redirect-limit", 502);
  }
  async prepareLogin() {
    const r = await this.request(
      "/Account/Login?returnurl=%2FDiary%2FPupilDiary",
      { auth: true },
    );
    this.authForm = parseAuthForm(r.text, r.url);
    this.authPosts.add(new URL(this.authForm.action).pathname);
    return this.publicForm();
  }
  publicForm() {
    return this.authForm
      ? {
          fields: this.authForm.visible,
          captcha: this.authForm.captcha,
          rejected: this.authForm.hasError,
        }
      : null;
  }
  async login(values) {
    this.loginEmail = null;
    if (!this.authForm) throw new AppError("login-form-not-ready", 409);
    if (this.authForm.captcha)
      throw new AppError("captcha-manual-step-required", 409);
    const form = this.authForm;
    this.authForm = null;
    if (values.RememberMe === true) values.RememberMe = "true";
    const params = buildAuthBody(form, values);
    const loginEmail =
      params.getAll("Email").length === 1 ? params.get("Email") : null;
    let r;
    try {
      r = await this.request(form.action, {
        method: "POST",
        body: params.toString(),
        contentType: "application/x-www-form-urlencoded",
        auth: true,
      });
    } finally {
      for (const key of [...params.keys()]) params.delete(key);
      for (const key of Object.keys(values)) values[key] = "";
    }
    if (r.path.startsWith("/Account/")) {
      this.authForm = parseAuthForm(r.text, r.url);
      for (const f of this.authForm.fields)
        if (f.type !== "hidden" && f.type !== "checkbox") f.value = "";
      this.authPosts.add(new URL(this.authForm.action).pathname);
      return { authenticated: false, form: this.publicForm() };
    }
    this.loginEmail = loginEmail;
    return { authenticated: true };
  }
}
