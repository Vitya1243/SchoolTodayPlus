import { el, button, icon } from "./ui.js";

export function installEnvironment(nav, matchMedia) {
  const standalone =
    !!nav.standalone ||
    ["standalone", "fullscreen", "minimal-ui"].some(
      (mode) => matchMedia?.(`(display-mode: ${mode})`).matches,
    );
  const appleMobile =
    /iPhone|iPad|iPod/.test(nav.userAgent || "") ||
    (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  const safari =
    /Version\/[\d.]+.*Safari\//.test(nav.userAgent || "") &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\//i.test(
      nav.userAgent || "",
    );
  return { standalone, safariMobile: appleMobile && safari };
}

const CHOICE = "vtoday-browser-continue";
export async function offerInstall() {
  const env = () =>
    installEnvironment(navigator, globalThis.matchMedia?.bind(globalThis));
  if (env().standalone || !env().safariMobile) return;
  try {
    if (sessionStorage.getItem(CHOICE) === "yes") return;
  } catch {}
  const root = el("main", undefined, "install-welcome");
  root.id = "install-welcome";
  const mark = el("img", undefined, "install-icon");
  mark.src = "/apple-touch-icon.png?v=20261022-final-icon";
  mark.alt = "";
  mark.width = mark.height = 88;
  const name = el("p", "SchoolToday+", "install-name");
  const title = el("h1", "Твій щоденник. Завжди під рукою.");
  title.id = "install-title";
  root.setAttribute("aria-labelledby", title.id);
  root.append(
    mark,
    name,
    title,
    el(
      "p",
      "Розклад, оцінки й домашні завдання School Today — в одному зручному застосунку.",
      "install-intro",
    ),
  );
  const guide = el("section", undefined, "install-guide");
  guide.append(el("h2", "Додай SchoolToday+ на початковий екран"));
  const steps = el("ol");
  const share = el("li");
  share.append(
    el("span", "У Safari відкрий меню "),
    icon("share"),
    el("strong", "«Поділитися»"),
  );
  const add = el("li");
  add.append(el("span", "Обери "), el("strong", "«На початковий екран»"));
  const confirm = el("li");
  confirm.append(
    el("span", "Натисни "),
    el("strong", "«Додати»"),
    el("span", " й відкрий іконку SchoolToday+"),
  );
  steps.append(share, add, confirm);
  guide.append(
    steps,
    el(
      "p",
      "Якщо бачиш «Відкривати як вебзастосунок», залиш цей параметр увімкненим.",
      "install-hint",
    ),
  );
  root.append(guide);
  document.documentElement.classList.add("install-screen");
  document.body.prepend(root);
  await new Promise((resolve) => {
    let done = false;
    const media = globalThis.matchMedia?.("(display-mode: standalone)");
    const finish = (remember = false) => {
      if (done) return;
      done = true;
      if (remember) {
        try {
          sessionStorage.setItem(CHOICE, "yes");
        } catch {}
      }
      media?.removeEventListener("change", modeChange);
      window.removeEventListener("pageshow", modeChange);
      window.removeEventListener("appinstalled", modeChange);
      document.documentElement.classList.remove("install-screen");
      root.remove();
      resolve();
    };
    const modeChange = () => {
      if (env().standalone) finish();
    };
    root.append(
      button("Продовжити у браузері", () => finish(true), "install-continue"),
    );
    media?.addEventListener("change", modeChange);
    window.addEventListener("pageshow", modeChange);
    window.addEventListener("appinstalled", modeChange);
  });
}
