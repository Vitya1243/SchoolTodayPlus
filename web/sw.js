const ENTRY = "/start.00a600b6fff1a719.js";
const STYLES = [
  "/themes.221d1ebbe5f32f4a.css",
  "/style.329ffc5076b00431.css",
  "/glass.f885afe31e93fb25.css",
  "/admin.45560c405a5ca38b.css",
];
const CACHE = "vtoday-shell-v85-history-restore:" + ENTRY;
const ASSETS = [
  "/offline.html",
  "/app.js",
  "/profile.js",
  "/start.js",
  "/start.bundle.js",
  ENTRY,
  ...STYLES,
  "/session-bridge.js",
  "/install.js",
  "/week-pager.js",
  "/render.js",
  "/lesson-content.js",
  "/laboratory-cache.js",
  "/shell-update.js",
  "/lesson-frame.html",
  "/mobile.js",
  "/other.js",
  "/messenger.js",
  "/chat-interactions.js",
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
  "/activity.js",
  "/admin.css",
  "/privacy.html",
  "/privacy.js",
  "/manifest.webmanifest",
  "/favicon-32.png",
  "/favicon-schooltodayplus-v2.png",
  "/favicon.ico",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
  "/apple-touch-icon-167.png",
  "/apple-touch-icon-152.png",
  "/icon-maskable-512.png",
];
// Original module URLs remain valid for an already open, older tab. New
// installs cache the single production entry instead of downloading both trees.
const PRECACHE = ASSETS.filter(
  (path) =>
    (!path.endsWith(".js") &&
      (!path.endsWith(".css") || STYLES.includes(path))) ||
    [
      ENTRY,
      "/session-bridge.js",
      "/appearance.js",
      "/privacy.js",
      "/input-mode.js",
    ].includes(path),
);
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      // A new shell must not copy fresh-but-outdated HTTP cache entries.
      c.addAll(PRECACHE.map((path) => new Request(path, { cache: "reload" }))),
    ),
  );
  self.skipWaiting();
});

// This small database contains random binding/event IDs only, never school data.
function pushDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("vtoday-push", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function pushStore(work) {
  const db = await pushDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("state", "readwrite");
      const store = tx.objectStore("state");
      let value;
      work(store, (v) => (value = v));
      tx.oncomplete = () => resolve(value);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
self.addEventListener("message", (event) => {
  if (event.data?.type === "shell-version") {
    event.ports[0]?.postMessage({ entry: ENTRY });
    return;
  }
  if (event.data?.type !== "push-binding") return;
  // Only same-origin controlled windows can change the local account marker.
  event.waitUntil(
    (async () => {
      const client =
        event.source?.id && (await self.clients.get(event.source.id));
      if (!client || new URL(client.url).origin !== self.location.origin)
        return;
      const binding = /^[a-f0-9]{32}$/.test(event.data.binding || "")
        ? event.data.binding
        : null;
      await pushStore((store) => {
        store.put(binding, "binding");
      });
      for (const notification of await self.registration.getNotifications())
        if (!binding || notification.data?.binding !== binding)
          notification.close();
      event.ports[0]?.postMessage({ ok: true });
    })(),
  );
});
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let data;
      try {
        data = event.data.json() || {};
      } catch {
        data = {};
      }
      if (!/^[a-f0-9]{32}$/.test(data.id || "")) {
        await self.registration.showNotification("Оновлення", {
          body: "Відкрийте застосунок, щоб переглянути оновлення.",
          icon: "/icon-192.png?v=20261022-final-icon",
          tag: "vtoday-update",
        });
        return;
      }
      let binding,
        seen = false;
      try {
        await pushStore((store, done) => {
          const b = store.get("binding"),
            ids = store.get("seen");
          ids.onsuccess = () =>
            done({
              binding: b.result,
              seen: (ids.result || []).includes(data.id),
            });
        }).then((value) => {
          binding = value.binding;
          seen = value.seen;
        });
      } catch {}
      if (seen) return;
      const current = binding && binding === data.binding;
      // A push queued before logout cannot reveal the former account or navigate into it.
      await self.registration.showNotification(
        current ? data.title : "Оновлення",
        {
          body: current
            ? data.body
            : "Відкрийте застосунок і перевірте поточний вхід.",
          icon: "/icon-192.png?v=20261022-final-icon",
          badge: "/icon-192.png?v=20261022-final-icon",
          tag: "vtoday-" + data.id,
          renotify: false,
          data: {
            id: current ? data.id : null,
            binding: current ? binding : null,
          },
        },
      );
      await pushStore((store) => {
        const request = store.get("seen");
        request.onsuccess = () =>
          store.put([...(request.result || []), data.id].slice(-256), "seen");
      }).catch(() => {});
    })(),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const id = event.notification.data?.id;
      const valid = /^[a-f0-9]{32}$/.test(id || "");
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const client = windows.find(
        (c) => new URL(c.url).origin === self.location.origin,
      );
      if (client) {
        await client.focus();
        if (valid) client.postMessage({ type: "push-open", id });
      } else await self.clients.openWindow(valid ? "/?push=" + id : "/");
    })(),
  );
});
// Safari/Chromium may replace a subscription while no window is open. No session
// token is kept in the SW: ask for an explicit reconnection on the next profile visit.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.registration.showNotification("Поновіть сповіщення", {
      body: "Відкрийте налаштування Push у профілі.",
      icon: "/icon-192.png?v=20261022-final-icon",
      tag: "vtoday-resubscribe",
    }),
  );
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      let previous;
      for (const key of keys)
        if (
          key !== CACHE &&
          key.startsWith("vtoday-shell-") &&
          (await (await caches.open(key)).match("/__active_shell"))
        )
          previous = key;
      await Promise.all(
        keys
          .filter((key) => key !== CACHE && key !== previous)
          .map((key) => caches.delete(key)),
      );
      await (
        await caches.open(CACHE)
      ).put("/__active_shell", new Response("active"));
      await self.clients.claim();
      for (const client of await self.clients.matchAll({ type: "window" }))
        client.postMessage({ type: "shell-ready", entry: ENTRY });
    })(),
  );
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (
    u.origin !== self.location.origin ||
    e.request.method !== "GET" ||
    u.pathname.startsWith("/api/")
  )
    return;
  if (
    /^\/(?:start\.[a-f0-9]{16}\.js|(?:style|themes|glass|admin)\.[a-f0-9]{16}\.css)$/.test(
      u.pathname,
    )
  ) {
    e.respondWith(
      (async () => {
        const saved = await caches.match(u.pathname);
        if (saved) return saved;
        return fetch(e.request);
      })(),
    );
    return;
  }
  if (u.pathname === "/lesson-frame.html") {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const saved = await cache.match(u.pathname);
        if (saved) return saved;
        const response = await fetch(
          new Request(e.request, { cache: "reload" }),
        );
        if (response.ok)
          e.waitUntil(cache.put(u.pathname, response.clone()).catch(() => {}));
        return response;
      }),
    );
    return;
  }
  if (e.request.mode === "navigate") {
    const network = fetch(e.request).then(
      (response) => ({ response }),
      () => ({}),
    );
    e.waitUntil(network);
    e.respondWith(
      (async () => {
        const shell = await caches
          .open(CACHE)
          .then((cache) => cache.match("/offline.html"));
        if (!shell) return (await network).response || Response.error();
        let timer;
        const answer = await Promise.race([
          network,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve({}), 1200);
          }),
        ]);
        clearTimeout(timer);
        // This shell contains no identity or private data. The app still verifies
        // the session; cached views are read-only until that verification ends.
        return answer.response && answer.response.status < 500
          ? answer.response
          : shell;
      })(),
    );
    return;
  }
  // Versioned shell modules/styles are installed atomically into this cache.
  // Rechecking every import over the network defeats a warm PWA launch.
  if (ASSETS.includes(u.pathname) && /\.(js|css)$/.test(u.pathname)) {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const saved = await cache.match(u.pathname);
        if (saved) return saved;
        const response = await fetch(
          new Request(e.request, { cache: "reload" }),
        );
        if (response.ok) {
          const copy = response.clone();
          e.waitUntil(cache.put(u.pathname, copy).catch(() => {}));
        }
        return response;
      }),
    );
    return;
  }
  if (ASSETS.includes(u.pathname))
    e.respondWith(
      // Revalidate identity artwork even for legacy URLs in a previously open
      // page; offline fallback still uses the current shell's pathname entry.
      fetch(
        u.pathname === "/manifest.webmanifest" ||
          /\.(png|svg|ico)$/.test(u.pathname)
          ? new Request(e.request, { cache: "reload" })
          : e.request,
      )
        .then((r) => {
          if (r.ok) {
            const copy = r.clone();
            e.waitUntil(
              caches
                .open(CACHE)
                .then((c) => c.put(u.pathname, copy))
                .catch(() => {}),
            );
          }
          return r;
        })
        .catch(() =>
          caches.open(CACHE).then((cache) => cache.match(u.pathname)),
        ),
    );
});
