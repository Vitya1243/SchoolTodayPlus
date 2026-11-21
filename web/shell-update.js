// Public shell metadata only; no account data or automatic replay of requests.
export function installShellUpdates({
  currentEntry,
  canReload = () => true,
  notify = () => {},
  reload = () => location.reload(),
  win = window,
  nav = navigator,
  request = fetch,
  now = () => Date.now(),
}) {
  let pending,
    readyEntry,
    lastCheck = -Infinity,
    checking = false,
    stopped = false,
    announced = false,
    reloading = false,
    timer;
  const valid = (value) =>
    typeof value === "string" && /^\/start\.[a-f0-9]{16}\.js$/.test(value);
  const apply = () => {
    if (stopped || !pending || reloading || win.document.hidden) return;
    if (nav.serviceWorker?.controller && readyEntry !== pending) return;
    if (canReload()) {
      reloading = true;
      win.clearInterval(timer);
      reload();
    } else if (!announced) {
      announced = true;
      notify(
        "Доступне оновлення. Воно завантажиться після завершення роботи з чернеткою.",
      );
    }
  };
  const consider = (entry) => {
    if (valid(entry) && entry !== currentEntry) {
      pending = entry;
      if (!timer) timer = win.setInterval(apply, 1000);
      apply();
    }
  };
  const check = async () => {
    if (
      stopped ||
      checking ||
      win.document.hidden ||
      now() - lastCheck < 60_000
    )
      return;
    lastCheck = now();
    checking = true;
    try {
      const r = await request("/api/shell-version", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (r.ok) consider((await r.json()).entry);
      const controller = nav.serviceWorker?.controller;
      if (controller?.postMessage && win.MessageChannel) {
        const channel = new win.MessageChannel();
        channel.port1.onmessage = (e) => {
          readyEntry = e.data?.entry;
          channel.port1.close();
          apply();
        };
        controller.postMessage({ type: "shell-version" }, [channel.port2]);
        win.setTimeout(() => channel.port1.close(), 1000);
      }
      const registration = await nav.serviceWorker?.getRegistration();
      await registration?.update();
    } catch {
      /* Offline keeps the installed shell and the current draft. */
    } finally {
      checking = false;
    }
  };
  const foreground = () => {
    apply();
    check();
  };
  const message = (e) => {
    if (
      e.source === nav.serviceWorker?.controller &&
      e.data?.type === "shell-ready"
    ) {
      readyEntry = e.data.entry;
      consider(e.data.entry);
      apply();
    }
  };
  const controller = () => {
    lastCheck = -Infinity;
    check();
  };
  nav.serviceWorker?.addEventListener("message", message);
  nav.serviceWorker?.addEventListener("controllerchange", controller);
  win.document.addEventListener("visibilitychange", foreground);
  check();
  return {
    check,
    consider,
    apply,
    dispose() {
      stopped = true;
      win.clearInterval(timer);
      nav.serviceWorker?.removeEventListener("message", message);
      nav.serviceWorker?.removeEventListener("controllerchange", controller);
      win.document.removeEventListener("visibilitychange", foreground);
    },
  };
}
