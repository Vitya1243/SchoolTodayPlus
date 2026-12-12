import { offerInstall } from "./install.js";
import { inputMode } from "./input-mode.js";
import { installLiquidGlass } from "./liquid-glass.js";
import { installPageScroll } from "./experience.js";

installPageScroll();
inputMode(document);
installLiquidGlass();

// Cache the shell even while a new iOS visitor is reading installation steps.
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .catch(() => {});
try {
  await offerInstall();
} catch {
  // Storage/browser detection must never block access to the application.
  document.documentElement.classList.remove("install-screen");
  document.getElementById("install-welcome")?.remove();
}
const app = await import("./app.js");
const { installShellUpdates } = await import("./shell-update.js");
installShellUpdates({
  currentEntry: new URL(import.meta.url).pathname,
  canReload: app.canReloadShell,
  notify: app.shellUpdateNotice,
});
