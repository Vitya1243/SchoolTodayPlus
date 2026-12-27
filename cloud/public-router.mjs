import { LESSON_FRAME_HEADERS } from "../src/lesson-frame.mjs";
import {
  browserRouteInfo,
  createBrowserRoute,
  browserDevice,
  createBrowserDevice,
  opaque,
} from "./routing.mjs";
import { requestMetadata } from "./account-state.mjs";

const staticPaths = new Set([
  "/lesson-frame.html",
  "/lesson-content.js",
  "/laboratory-cache.js",
  "/shell-update.js",
  "/offline.html",
  "/app.js",
  "/start.js",
  "/start.bundle.js",
  "/session-bridge.js",
  "/install.js",
  "/week-pager.js",
  "/render.js",
  "/mobile.js",
  "/profile.js",
  "/other.js",
  "/messenger.js",
  "/reports.js",
  "/other-availability.js",
  "/experience.js",
  "/workspace.js",
  "/choice.js",
  "/grade-links.js",
  "/ui.js",
  "/export.js",
  "/offline.js",
  "/attachments.js",
  "/attachment-tasks.js",
  "/attachment-model.js",
  "/attachment-gallery.js",
  "/lesson-sheet.js",
  "/dismiss-drag.js",
  "/drag-physics.js",
  "/input-mode.js",
  "/push.js",
  "/personal.js",
  "/personal-model.js",
  "/settings.js",
  "/settings-controls.js",
  "/onboarding.js",
  "/settings-sync.js",
  "/diary-weeks.js",
  "/appearance.js",
  "/themes.css",
  "/style.css",
  "/glass.css",
  "/admin.js",
  "/laboratory.js",
  "/laboratory-editor.js",
  "/activity.js",
  "/admin.css",
  "/privacy.html",
  "/privacy.js",
  "/manifest.webmanifest",
  "/sw.js",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
  "/apple-touch-icon-167.png",
  "/apple-touch-icon-152.png",
  "/favicon-32.png",
  "/favicon-schooltodayplus-v2.png",
  "/favicon.ico",
  "/icon-maskable-512.png",
]);
const failure = (code, status, retry) =>
  Response.json(
    { code },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...(retry ? { "Retry-After": String(retry) } : {}),
      },
    },
  );
async function limited(binding, key) {
  if (!binding) throw new Error("public-rate-limit-unconfigured");
  return !(await binding.limit({ key })).success;
}
export async function publicFetch(request, env) {
  try {
    const url = new URL(request.url),
      path = url.pathname;
    const secret = env.VTODAY_CLOUD_KEY;
    if (Buffer.from(secret || "", "base64").length !== 32)
      return failure("cloud-state-unavailable", 503);
    if (
      (staticPaths.has(path) ||
        /^\/(?:start\.[a-f0-9]{16}\.js|(?:themes|style|glass|admin)\.[a-f0-9]{16}\.css)$/.test(
          path,
        )) &&
      ["GET", "HEAD"].includes(request.method)
    ) {
      const asset = await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      response.headers.set("X-Content-Type-Options", "nosniff");
      response.headers.set("Referrer-Policy", "no-referrer");
      if (path === "/lesson-frame.html")
        for (const [key, value] of Object.entries(LESSON_FRAME_HEADERS))
          response.headers.set(key, value);
      response.headers.set(
        "Cache-Control",
        path === "/sw.js" || path === "/offline.html"
          ? "no-cache"
          : "public, max-age=300",
      );
      return response;
    }
    if (path === "/api/shell-version" && request.method === "GET") {
      const asset = await env.ASSETS.fetch(
        new Request(new URL("/shell-version.json", request.url)),
      );
      return new Response(asset.body, {
        status: asset.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (path === "/health" && request.method === "GET")
      return Response.json({ ready: true, mode: env.APP_MODE });
    if (path === "/api/privacy" && request.method === "GET") {
      if (
        await limited(
          env.NEW_BROWSERS,
          opaque(
            secret,
            "privacy-network",
            request.headers.get("CF-Connecting-IP") || "unknown",
          ),
        )
      )
        return failure("cloud-rate-limited", 429, 60);
      const info = env.ADMIN_CONTROL
        ? await env.ADMIN_CONTROL.getByName("admin-v1").privacy()
        : { contact: null };
      return Response.json(info, {
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (!["GET", "POST"].includes(request.method))
      return failure("method-not-allowed", 405);
    if (
      request.method === "POST" &&
      request.headers.get("Origin") !== env.PUBLIC_ORIGIN
    )
      return failure("csrf-validation-failed", 403);
    if (
      request.method === "POST" &&
      Number(request.headers.get("Content-Length") || 0) > 31_000_000
    )
      return failure("request-too-large", 413);
    const root =
      request.method === "GET" && ["/", "/index.html"].includes(path);
    if (
      path.startsWith("/api/push/") &&
      request.method === "POST" &&
      Number(request.headers.get("Content-Length") || 0) > 16_000
    )
      return failure("request-too-large", 413);
    if (!root && !path.startsWith("/api/"))
      return failure("route-not-found", 404);
    const route = browserRouteInfo(request, secret);
    let id = route?.id,
      newCookie;
    const ipKey = opaque(
      secret,
      "network",
      request.headers.get("CF-Connecting-IP") || "unknown",
    );
    if (!id) {
      if (!root) return failure("local-session-required", 401);
      // A legacy Strict cookie can be withheld only on the external navigation.
      // Do not overwrite it with a guest namespace: a same-origin fetch
      // can present it. This bridge contains no session, identity or secrets.
      if (
        ["cross-site", "same-site"].includes(
          request.headers.get("Sec-Fetch-Site"),
        )
      )
        return new Response(
          '<!doctype html><html lang="uk"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>SchoolToday+</title><script src="/session-bridge.js" defer></script></head><body></body></html>',
          {
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              "Content-Security-Policy":
                "default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
              "Referrer-Policy": "no-referrer",
              "X-Content-Type-Options": "nosniff",
              "X-Frame-Options": "DENY",
            },
          },
        );
      if (await limited(env.NEW_BROWSERS, ipKey))
        return failure("cloud-rate-limited", 429, 60);
      const fresh = createBrowserRoute(secret);
      id = fresh.id;
      newCookie = fresh.cookie;
    } else if (root || route.expires - Date.now() / 1000 < 7 * 86400) {
      newCookie = createBrowserRoute(secret, id).cookie;
    }
    const device = browserDevice(request, secret);
    // On migration, preserve the existing browser key and device statistics.
    // This cookie is identification only: it can never restore authorization.
    const deviceId = device?.id || id;
    const deviceCookie =
      !device || root || device.expires - Date.now() / 1000 < 30 * 86400
        ? createBrowserDevice(secret, deviceId).cookie
        : null;
    if (await limited(env.PUBLIC_REQUESTS, id))
      return failure("cloud-rate-limited", 429, 60);
    if (
      request.method === "POST" &&
      /^\/api\/auth\/(login|prepare)$/.test(path)
    ) {
      if (
        (await limited(env.AUTH_NETWORK, ipKey)) ||
        (await limited(env.AUTH_ATTEMPTS, "browser:" + id))
      )
        return failure("cloud-rate-limited", 429, 60);
      if (path.endsWith("/login")) {
        if (Number(request.headers.get("Content-Length") || 0) > 32_000)
          return failure("request-too-large", 413);
        if (
          !request.headers.get("Content-Type")?.startsWith("application/json")
        )
          return failure("unsupported-request-type", 415);
      }
    }
    const actor = env.USER_APPS.getByName(
      opaque(secret, "browser-namespace", id),
    );
    const headers = new Headers(request.headers);
    headers.set(
      "X-vToday-Metadata",
      encodeURIComponent(
        JSON.stringify({
          ...requestMetadata(request),
          browserKey: opaque(secret, "admin-browser-v1", deviceId),
        }),
      ),
    );
    const upstream = await actor.fetch(new Request(request, { headers }));
    const response = new Response(upstream.body, upstream);
    if (newCookie) response.headers.append("Set-Cookie", newCookie);
    if (deviceCookie) response.headers.append("Set-Cookie", deviceCookie);
    response.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    return failure("cloud-state-unavailable", 503);
  }
}
