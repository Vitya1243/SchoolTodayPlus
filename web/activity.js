// A launch is a new authenticated document (including reload), not a tab tap.
// Foreground-only heartbeat; no background School Today polling or fingerprint.
let scope, launch, timer, send;
async function ping() {
  if (!scope || document.visibilityState === "hidden" || !navigator.onLine)
    return;
  try {
    await send("/api/activity", {
      method: "POST",
      data: { launch },
      background: true,
    });
  } catch {}
}
function schedule() {
  clearInterval(timer);
  if (scope && document.visibilityState !== "hidden") {
    ping();
    timer = setInterval(ping, 60000);
  }
}
document.addEventListener("visibilitychange", schedule);
export function activitySession(api, value) {
  if (scope === value) return;
  scope = value;
  send = api;
  if (scope) launch = crypto.randomUUID();
  schedule();
}
