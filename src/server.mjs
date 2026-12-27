import { LESSON_FRAME_HEADERS } from "./lesson-frame.mjs";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { timingSafeEqual } from "node:crypto";
import Busboy from "busboy";
import { Vault } from "./vault.mjs";
import { Sessions } from "./sessions.mjs";
import { Laboratory } from "./laboratory.mjs";
import { LaboratoryWorkspace } from "./laboratory-workspace.mjs";
import { Features } from "./features.mjs";
import { AppError, publicError } from "./errors.mjs";
import { inspectHtml, redactScript } from "./inspector.mjs";
import { SECTIONS } from "./policy.mjs";
import { inlineAttachmentType, readAttachment } from "./files.mjs";

export async function createApplication({
  vault = new Vault(),
  fetchImpl,
  port = 0,
  host = "127.0.0.1",
  publicOrigin = null,
  sessionsFactory = (vault, options) => new Sessions(vault, options),
  readStatic = (file) => readFile(new URL("../web/" + file, import.meta.url)),
  backgroundCleanup = true,
  pushFactory,
  personal,
} = {}) {
  let publicUrl;
  if (publicOrigin) {
    try {
      publicUrl = new URL(publicOrigin);
    } catch {
      throw new AppError("public-origin-invalid", 500);
    }
    if (
      !["http:", "https:"].includes(publicUrl.protocol) ||
      publicUrl.username ||
      publicUrl.password ||
      publicUrl.pathname !== "/" ||
      publicUrl.search ||
      publicUrl.hash
    )
      throw new AppError("public-origin-invalid", 500);
  }
  if (!["127.0.0.1", "::1", "localhost"].includes(host) && !publicUrl)
    throw new AppError("public-origin-required-for-network-binding", 500);
  await vault.init();
  const sessions = sessionsFactory(vault, { fetchImpl });
  const features = new Features(sessions);
  const laboratory = new Laboratory(sessions, features);
  const workspace = new LaboratoryWorkspace(sessions, features, laboratory);
  const push = pushFactory?.({ vault, sessions, features });
  if (push) sessions.push = push;
  let origin;
  const counts = { requests: 0, errors: 0 };
  const staticFiles = new Map([
    ["/", "index.html"],
    ["/index.html", "index.html"],
    ["/offline.html", "offline.html"],
    ["/app.js", "app.js"],
    ["/start.js", "start.js"],
    ["/start.bundle.js", "start.bundle.js"],
    ["/session-bridge.js", "session-bridge.js"],
    ["/install.js", "install.js"],
    ["/week-pager.js", "week-pager.js"],
    ["/render.js", "render.js"],
    ["/lesson-content.js", "lesson-content.js"],
    ["/laboratory-cache.js", "laboratory-cache.js"],
    ["/shell-update.js", "shell-update.js"],
    ["/lesson-frame.html", "lesson-frame.html"],
    ["/mobile.js", "mobile.js"],
    ["/profile.js", "profile.js"],
    ["/other.js", "other.js"],
    ["/messenger.js", "messenger.js"],
    ["/reports.js", "reports.js"],
    ["/other-availability.js", "other-availability.js"],
    ["/experience.js", "experience.js"],
    ["/workspace.js", "workspace.js"],
    ["/choice.js", "choice.js"],
    ["/grade-links.js", "grade-links.js"],
    ["/ui.js", "ui.js"],
    ["/export.js", "export.js"],
    ["/offline.js", "offline.js"],
    ["/attachments.js", "attachments.js"],
    ["/attachment-tasks.js", "attachment-tasks.js"],
    ["/attachment-model.js", "attachment-model.js"],
    ["/attachment-gallery.js", "attachment-gallery.js"],
    ["/lesson-sheet.js", "lesson-sheet.js"],
    ["/dismiss-drag.js", "dismiss-drag.js"],
    ["/drag-physics.js", "drag-physics.js"],
    ["/input-mode.js", "input-mode.js"],
    ["/push.js", "push.js"],
    ["/personal.js", "personal.js"],
    ["/personal-model.js", "personal-model.js"],
    ["/settings.js", "settings.js"],
    ["/settings-controls.js", "settings-controls.js"],
    ["/onboarding.js", "onboarding.js"],
    ["/settings-sync.js", "settings-sync.js"],
    ["/diary-weeks.js", "diary-weeks.js"],
    ["/appearance.js", "appearance.js"],
    ["/themes.css", "themes.css"],
    ["/style.css", "style.css"],
    ["/glass.css", "glass.css"],
    ["/admin.js", "admin.js"],
    ["/nav-gesture.js", "nav-gesture.js"],
    ["/confirmation-preference.js", "confirmation-preference.js"],
    ["/laboratory.js", "laboratory.js"],
    ["/laboratory-editor.js", "laboratory-editor.js"],
    ["/activity.js", "activity.js"],
    ["/admin.css", "admin.css"],
    ["/privacy.html", "privacy.html"],
    ["/privacy.js", "privacy.js"],
    ["/manifest.webmanifest", "manifest.webmanifest"],
    ["/sw.js", "sw.js"],
    ["/icon.svg", "icon.svg"],
    ["/icon-192.png", "icon-192.png"],
    ["/icon-512.png", "icon-512.png"],
    ["/apple-touch-icon.png", "apple-touch-icon.png"],
    ["/apple-touch-icon-167.png", "apple-touch-icon-167.png"],
    ["/apple-touch-icon-152.png", "apple-touch-icon-152.png"],
    ["/favicon-32.png", "favicon-32.png"],
    ["/favicon-schooltodayplus-v2.png", "favicon-schooltodayplus-v2.png"],
    ["/favicon.ico", "favicon.ico"],
    ["/icon-maskable-512.png", "icon-maskable-512.png"],
  ]);
  const mime = {
    html: "text/html; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    css: "text/css; charset=utf-8",
    webmanifest: "application/manifest+json",
    svg: "image/svg+xml",
    png: "image/png",
    ico: "image/x-icon",
  };
  const same = (a, b) => {
    const x = Buffer.from(String(a || "")),
      y = Buffer.from(String(b || ""));
    return x.length === y.length && timingSafeEqual(x, y);
  };
  const cookieId = (req) =>
    (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("vtodaySession="))
      ?.split("=")[1];
  function head(
    res,
    status,
    type = "application/json; charset=utf-8",
    extra = {},
  ) {
    res.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      ...extra,
    });
  }
  function json(res, status, value, extra = {}) {
    head(res, status, "application/json; charset=utf-8", extra);
    res.end(JSON.stringify(value));
  }
  const sessionCookie = (s) =>
    "vtodaySession=" +
    s.id +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000" +
    (publicUrl?.protocol === "https:" ? "; Secure" : "");
  async function body(req, maxSize = 1_000_000) {
    const type = String(req.headers["content-type"] || "");
    if (type.startsWith("multipart/form-data"))
      return new Promise((resolve, reject) => {
        let total = 0;
        const values = Object.create(null);
        const files = [];
        const buffers = new Set();
        let failed = false;
        const wipe = () => {
          for (const b of buffers) b.fill(0);
          for (const f of files) f.bytes.fill(0);
        };
        const fail = () => {
          if (!failed) {
            failed = true;
            wipe();
            reject(new AppError("upload-too-large-or-invalid", 413));
          }
        };
        let parser;
        try {
          parser = Busboy({
            headers: req.headers,
            // Browser FormData encodes ordinary filename parameters in UTF-8.
            defParamCharset: "utf8",
            limits: {
              // Busboy emits "limit" at equality; allow exactly 25 MB.
              fileSize: 25_000_001,
              files: 5,
              fields: 100,
              fieldSize: 1_000_000,
            },
          });
        } catch {
          return reject(new AppError("invalid-multipart-request"));
        }
        parser.on("field", (name, value, info) => {
          if (failed) return;
          if (info.valueTruncated) fail();
          values[name] = value;
        });
        parser.on("filesLimit", fail);
        parser.on("fieldsLimit", fail);
        parser.on("partsLimit", fail);
        parser.on("file", (field, stream, info) => {
          const chunks = [];
          stream.on("data", (c) => {
            total += c.length;
            if (failed || total > 30_000_000) {
              c.fill(0);
              fail();
            } else {
              chunks.push(c);
              buffers.add(c);
            }
          });
          stream.on("limit", fail);
          stream.on("end", () => {
            if (!failed)
              files.push({
                field,
                name: info.filename.replace(/[\r\n\x00]/g, "").slice(0, 200),
                mime: info.mimeType,
                bytes: Buffer.concat(chunks),
              });
            for (const c of chunks) {
              c.fill(0);
              buffers.delete(c);
            }
          });
        });
        parser.on("error", () => {
          failed = true;
          wipe();
          reject(new AppError("invalid-multipart-request"));
        });
        parser.on("close", () => {
          if (!failed) {
            try {
              const data = JSON.parse(values.meta || "{}");
              if (!data || typeof data !== "object" || Array.isArray(data))
                throw new Error();
              resolve({ data, files });
            } catch {
              wipe();
              reject(new AppError("invalid-json-request"));
            }
          }
        });
        let received = 0;
        req.on("data", (chunk) => {
          received += chunk.length;
          // Includes fields, multipart framing and files; do not permit a
          // collection of individually valid fields to exhaust Worker RAM.
          if (received > 31_000_000) fail();
        });
        req.pipe(parser);
      });
    if (
      !type.startsWith("application/json") &&
      !type.startsWith("application/x-www-form-urlencoded")
    )
      throw new AppError("unsupported-request-type", 415);
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > maxSize) throw new AppError("request-too-large", 413);
      chunks.push(c);
    }
    const bytes = Buffer.concat(chunks);
    try {
      const data = type.startsWith("application/json")
        ? JSON.parse(bytes.toString())
        : Object.fromEntries(new URLSearchParams(bytes.toString()));
      if (!data || typeof data !== "object" || Array.isArray(data))
        throw new Error();
      return { data, files: [] };
    } catch {
      throw new AppError("invalid-json-request");
    } finally {
      bytes.fill(0);
      for (const c of chunks) c.fill(0);
    }
  }
  const server = http.createServer(async (req, res) => {
    counts.requests++;
    let s;
    try {
      if (
        !origin ||
        ![new URL(origin).host, publicUrl?.host]
          .filter(Boolean)
          .includes(String(req.headers.host || "").toLowerCase())
      )
        throw new AppError("local-host-not-allowed", 403);
      const url = new URL(req.url, origin);
      const path = url.pathname;
      if (req.method === "GET" && path === "/health")
        return json(res, 200, { ready: true, version: "0.1.0", ...counts });
      if (req.method === "GET" && path === "/api/shell-version") {
        const value = JSON.parse(
          (await readStatic("shell-version.json")).toString(),
        );
        return json(res, 200, value);
      }
      const hashedEntry =
        /^\/(?:start\.[a-f0-9]{16}\.js|(?:themes|style|glass|admin)\.[a-f0-9]{16}\.css)$/.test(
          path,
        );
      if (req.method === "GET" && (staticFiles.has(path) || hashedEntry)) {
        const file = hashedEntry ? path.slice(1) : staticFiles.get(path);
        let content = await readStatic(file);
        const extra =
          file === "lesson-frame.html" ? { ...LESSON_FRAME_HEADERS } : {};
        if (file === "index.html") {
          try {
            s = await sessions.get(cookieId(req));
          } catch (e) {
            if (e.code !== "vtoday-access-blocked") throw e;
            const blocked = await sessions.get(cookieId(req), {
              allowBlockedLogout: true,
            });
            if (blocked) await sessions.logout(blocked);
          }
          if (!s) s = await sessions.create();
          extra["Set-Cookie"] = sessionCookie(s);
          content = Buffer.from(
            content.toString().replace(
              "__BOOTSTRAP__",
              JSON.stringify({
                clientToken: s.id,
                csrf: s.csrf,
                // sessions.get above already checks revocation and admin
                // authority. Do not immediately repeat it via /api/session.
                session: sessions.view(s),
              }).replace(/</g, "\\u003c"),
            ),
          );
        }
        head(
          res,
          200,
          mime[file.split(".").at(-1)] || "application/octet-stream",
          extra,
        );
        res.end(content);
        return;
      }
      s = await sessions.get(req.headers["x-vtoday-session"] || cookieId(req), {
        allowBlockedLogout:
          req.method === "POST" && path === "/api/auth/logout",
      });
      if (!s) throw new AppError("local-session-required", 401);
      if (
        s.authenticated &&
        Date.now() - (s.cookieRefreshedAt || 0) >= 86400_000
      ) {
        s.cookieRefreshedAt = Date.now();
        res.setHeader("Set-Cookie", sessionCookie(s));
      }
      if (req.method === "GET" && path === "/api/session")
        return json(res, 200, sessions.view(s));
      if (req.method !== "GET" && !same(req.headers["x-csrf-token"], s.csrf))
        throw new AppError("csrf-validation-failed", 403);
      if (req.method === "POST" && path === "/api/auth/prepare") {
        const { files } = await body(req);
        for (const f of files) f.bytes.fill(0);
        if (s.authenticated) return json(res, 200, sessions.view(s));
        await s.client.prepareLogin();
        return json(res, 200, sessions.view(s));
      }
      if (req.method === "POST" && path === "/api/auth/login") {
        if (s.busy) throw new AppError("authentication-in-progress", 409);
        s.busy = true;
        let data;
        try {
          ({ data } = await body(req, 32_000));
          if (s.authenticated) throw new AppError("already-authenticated", 409);
          await sessions.beforeLogin?.(s, data);
          s.remember = data.RememberMe === true || data.RememberMe === "true";
          if (!s.client.authForm) {
            await s.client.prepareLogin();
            if (
              s.client
                .publicForm()
                ?.fields.some((f) => !String(data[f.name] || "").trim())
            )
              return json(res, 200, sessions.view(s));
          }
          const result = await s.client.login(data);
          if (result.authenticated) await sessions.identify(s);
          const view = sessions.view(s);
          // Only the original successful login may offer the introduction.
          if (result.authenticated && s.firstLogin) view.firstLogin = true;
          delete s.firstLogin;
          return json(res, 200, view, {
            "Set-Cookie": sessionCookie(s),
          });
        } finally {
          s.busy = false;
          if (data) for (const key of Object.keys(data)) data[key] = "";
        }
      }
      if (req.method === "POST" && path === "/api/auth/logout") {
        const { files } = await body(req);
        for (const f of files) f.bytes.fill(0);
        await sessions.logout(s);
        head(res, 200, "application/json", {
          "Set-Cookie":
            "vtodaySession=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
        });
        res.end('{"loggedOut":true}');
        return;
      }
      if (!s.authenticated) throw new AppError("school-session-required", 401);
      if (path === "/api/activity") {
        if (req.method !== "POST")
          throw new AppError("method-not-allowed", 405);
        const { data } = await body(req, 2000);
        return json(
          res,
          200,
          sessions.activity
            ? await sessions.activity(s, data)
            : { recorded: false },
        );
      }
      if (path.startsWith("/api/laboratory")) {
        await laboratory.authorize(s);
        if (req.method === "GET") {
          const id = url.searchParams.get("resourceId");
          if (path === "/api/laboratory/catalog")
            return json(res, 200, await workspace.catalog(s));
          if (path === "/api/laboratory/outline")
            return json(
              res,
              200,
              await workspace.outlineView(s, id, {
                fresh: url.searchParams.get("fresh") === "1",
              }),
            );
          if (path === "/api/laboratory/material")
            return json(
              res,
              200,
              await workspace.material(s, id, {
                visual: url.searchParams.get("view") === "visual",
                fresh: url.searchParams.get("fresh") === "1",
              }),
            );
          if (path === "/api/laboratory/new")
            return json(res, 200, await workspace.newView(s, id));
          if (path === "/api/laboratory/agenda")
            return json(res, 200, await workspace.agenda(s));
          if (path === "/api/laboratory/recover")
            return json(res, 200, await workspace.recover(s));
        }
        if (path === "/api/laboratory/own-record" && req.method === "GET") {
          if (url.search) throw new AppError("invalid-own-record-request");
          return json(res, 200, await laboratory.ownRecord(s));
        }
        if (path === "/api/laboratory" && req.method === "GET")
          return json(
            res,
            200,
            await laboratory.browse(s, url.searchParams.get("resourceId")),
          );
        if (path === "/api/laboratory/lesson" && req.method === "GET")
          return json(
            res,
            200,
            await laboratory.open(s, url.searchParams.get("resourceId")),
          );
        if (req.method !== "POST")
          throw new AppError("method-not-allowed", 405);
        const { data, files } = await body(req);
        try {
          if (path === "/api/laboratory/course-state") {
            if (files.length)
              throw new AppError("unsupported-request-type", 415);
            return json(res, 200, await workspace.courseState(s, data));
          }
          if (path === "/api/laboratory/create-preview") {
            if (files.length)
              throw new AppError("laboratory-upload-unsupported", 415);
            return json(res, 200, await workspace.createPreview(s, data));
          }
          if (path === "/api/laboratory/delete-preview")
            return json(res, 200, await workspace.deletePreview(s, data));
          if (
            path === "/api/laboratory/confirm" &&
            s.pending.get(data.confirmationId)?.operation
          )
            return json(res, 200, await workspace.confirm(s, data));
          if (path === "/api/laboratory/preview")
            return json(res, 200, await laboratory.preview(s, data, files));
          if (path === "/api/laboratory/confirm")
            return json(res, 200, await laboratory.confirm(s, data));
          if (path === "/api/laboratory/cancel")
            return json(res, 200, features.cancel(s, data.confirmationId));
          throw new AppError("route-not-found", 404);
        } finally {
          for (const f of files) f.bytes.fill(0);
        }
      }
      if (path.startsWith("/api/admin/")) {
        if (!sessions.admin) throw new AppError("admin-unavailable", 503);
        const action = path.slice("/api/admin/".length);
        if (
          ["overview", "users", "user", "system", "management"].includes(action)
        ) {
          if (req.method !== "GET")
            throw new AppError("method-not-allowed", 405);
          const value = await sessions.admin(
            s,
            action,
            Object.fromEntries(url.searchParams),
          );
          if (action === "system" && push?.adminStats) {
            try {
              value.push = await push.adminStats();
            } catch {
              value.push = null;
            }
          }
          return json(res, 200, value);
        }
        if (!["block", "grant", "revoke", "contact"].includes(action))
          throw new AppError("route-not-found", 404);
        if (req.method !== "POST")
          throw new AppError("method-not-allowed", 405);
        if (
          !String(req.headers["content-type"] || "").startsWith(
            "application/json",
          )
        )
          throw new AppError("unsupported-request-type", 415);
        const { data } = await body(req, 4000);
        return json(res, 200, await sessions.admin(s, action, data));
      }
      if (path === "/api/settings") {
        if (!sessions.settings) return json(res, 200, { available: false });
        if (req.method === "GET")
          return json(res, 200, await sessions.settings(s));
        if (req.method !== "POST")
          throw new AppError("method-not-allowed", 405);
        if (
          !String(req.headers["content-type"] || "").startsWith(
            "application/json",
          )
        ) {
          req.resume();
          throw new AppError("unsupported-request-type", 415);
        }
        const { data } = await body(req, 8000);
        if (!["preferences", "revoke"].includes(data.action))
          throw new AppError("invalid-account-action");
        return json(res, 200, await sessions.settings(s, data));
      }
      if (path === "/api/personal") {
        if (req.method === "GET")
          return json(
            res,
            200,
            personal ? await personal.api(s) : { available: false },
          );
        if (req.method !== "POST")
          throw new AppError("method-not-allowed", 405);
        if (
          !String(req.headers["content-type"] || "").startsWith(
            "application/json",
          )
        ) {
          req.resume();
          throw new AppError("unsupported-request-type", 415);
        }
        const { data } = await body(req, 64_000);
        if (!personal) throw new AppError("personal-unavailable", 503);
        return json(res, 200, await personal.api(s, data));
      }
      if (path.startsWith("/api/push/")) {
        const action = path.slice("/api/push/".length);
        if (req.method === "GET" && action === "status")
          return json(
            res,
            200,
            push
              ? await push.api(s, action)
              : { available: false, enabled: false },
          );
        if (req.method !== "POST")
          throw new AppError("method-not-allowed", 405);
        if (
          !String(req.headers["content-type"] || "").startsWith(
            "application/json",
          )
        ) {
          req.resume();
          throw new AppError("unsupported-request-type", 415);
        }
        const { data, files } = await body(req, 16_000);
        for (const f of files) f.bytes.fill(0);
        if (!push) throw new AppError("push-not-configured", 503);
        return json(res, 200, await push.api(s, action, data));
      }
      if (req.method === "GET" && path.startsWith("/api/sections/"))
        return json(
          res,
          200,
          await features.section(s, path.slice("/api/sections/".length), {
            force: url.searchParams.get("refresh") === "1",
            date: url.searchParams.get("date") || undefined,
            classId: url.searchParams.get("classId") || undefined,
          }),
        );
      if (req.method === "GET" && path.startsWith("/api/resources/"))
        return json(
          res,
          200,
          await features.resource(s, path.slice("/api/resources/".length), {
            force: url.searchParams.get("refresh") === "1",
          }),
        );
      if (req.method === "GET" && path.startsWith("/api/homework-attachments/"))
        return json(
          res,
          200,
          await features.homeworkAttachments(
            s,
            path.slice("/api/homework-attachments/".length),
            { force: url.searchParams.get("refresh") === "1" },
          ),
        );
      if (req.method === "GET" && path.startsWith("/api/files/")) {
        const resource = s.resources.get(path.slice("/api/files/".length));
        if (resource.kind !== "file") throw new AppError("not-a-file");
        const file = await readAttachment(s.client, resource);
        const contentType = inlineAttachmentType(file.bytes, file.contentType);
        const inline =
          /^(?:image\/(?:png|jpeg|gif|webp|avif)|application\/pdf)(?:;|$)/i.test(
            contentType,
          ) && url.searchParams.get("inline") === "1";
        const filename = (resource.title || "attachment")
          .replace(/["\r\n\x00\\/]/g, "_")
          .slice(0, 150);
        head(res, 200, contentType, {
          "Content-Disposition":
            (inline ? "inline" : "attachment") +
            "; filename*=UTF-8''" +
            encodeURIComponent(filename),
          "Content-Length": file.bytes.length,
        });
        res.end(file.bytes);
        return;
      }
      if (req.method === "POST" && path === "/api/filters") {
        const { data } = await body(req);
        return json(
          res,
          200,
          await features.filter(s, data.resourceId, data.values || {}, {
            force: data.refresh === true,
            contextFilter: data.contextFilter,
          }),
        );
      }
      if (req.method === "POST" && path === "/api/actions/preview") {
        const { data, files } = await body(req);
        try {
          return json(
            res,
            200,
            await features.preview(
              s,
              data.resourceId,
              data.values || {},
              files,
              data.button || {},
            ),
          );
        } catch (e) {
          for (const f of files) f.bytes.fill(0);
          throw e;
        }
      }
      if (req.method === "POST" && path === "/api/actions/confirm") {
        const { data } = await body(req);
        if (data.confirm !== true)
          throw new AppError("explicit-confirmation-required", 409);
        return json(res, 200, await features.confirm(s, data.confirmationId));
      }
      if (req.method === "POST" && path === "/api/actions/cancel") {
        const { data } = await body(req);
        return json(res, 200, features.cancel(s, data.confirmationId));
      }
      if (req.method === "GET" && path === "/api/research/source") {
        let sourceUrl;
        if (url.searchParams.has("asset")) {
          const resource = s.resources.get(url.searchParams.get("asset"));
          if (resource.kind !== "asset")
            throw new AppError("not-a-source-asset");
          sourceUrl = resource.url;
        } else if (url.searchParams.has("resource")) {
          const resource = s.resources.get(url.searchParams.get("resource"));
          if (resource.method !== "GET" || resource.kind === "file")
            throw new AppError("not-a-read-document");
          sourceUrl = resource.url;
        } else {
          const section = SECTIONS.find(
            (x) => x.id === url.searchParams.get("section"),
          );
          if (!section) throw new AppError("section-not-found", 404);
          if (
            !["profile", "timetable", "diary", "notifications"].includes(
              section.id,
            ) &&
            !s.menu.some((x) => x.path === section.path)
          )
            throw new AppError("section-not-in-account-menu", 403);
          sourceUrl = section.path;
        }
        const result = await s.cache.load(
          "inspection:v8:" + sourceUrl,
          async () => {
            s.client.registerRead(sourceUrl);
            const source = await s.client.request(sourceUrl);
            return url.searchParams.has("asset")
              ? { script: redactScript(source.text) }
              : inspectHtml(source.text, {
                  path: source.path,
                  resources: s.resources,
                });
          },
        );
        await sessions.persist(s);
        const match = url.searchParams.get("match");
        const value =
          match && result.value.scripts
            ? {
                ...result.value,
                scripts: result.value.scripts.filter((x) => x.includes(match)),
              }
            : result.value;
        return json(res, 200, value);
      }
      if (req.method === "GET" && path === "/api/diagnostics")
        return json(res, 200, {
          authenticated: s.authenticated,
          requestCount: s.client.requestCount,
          receipts: s.receipts,
          capabilities: s.capabilities,
          storage: await vault.metadata(),
          pendingWriteActions: s.pending.size,
        });
      throw new AppError("route-not-found", 404);
    } catch (e) {
      // Rejected POST bodies (for example CSRF) must not poison the HTTP bridge
      // connection used by the following independent request.
      if (!req.readableEnded) req.resume();
      counts.errors++;
      if (s && ["session-expired", "source-account-changed"].includes(e.code))
        await sessions.expire(s, e.code).catch(() => {});
      if (!res.headersSent)
        json(
          res,
          e.status || (/session/.test(e.code || "") ? 401 : 500),
          publicError(e),
          e.retryAfter ? { "Retry-After": String(e.retryAfter) } : {},
        );
      else res.end();
    }
  });
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      origin =
        "http://" +
        (host === "::1" ? "[::1]" : host) +
        ":" +
        server.address().port;
      done();
    });
  });
  const cleanup =
    backgroundCleanup &&
    setInterval(() => {
      for (const s of sessions.sessions.values())
        for (const [key, pending] of s.pending)
          if (pending.expires < Date.now()) features.cancel(s, key);
    }, 30_000);
  cleanup?.unref?.();
  async function close() {
    clearInterval(cleanup);
    await new Promise((resolve) => server.close(resolve));
    for (const s of sessions.sessions.values())
      await sessions.persist(s).catch(() => {});
  }
  return {
    server,
    sessions,
    features,
    push,
    origin,
    publicOrigin: publicUrl?.origin || origin,
    close,
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const app = await createApplication({
    port: Number(process.env.PORT || 4317),
    host: process.env.VTODAY_HOST || "127.0.0.1",
    publicOrigin: process.env.VTODAY_PUBLIC_ORIGIN || null,
  });
  console.info(app.publicOrigin + "/");
  const shutdown = () => app.close().finally(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
