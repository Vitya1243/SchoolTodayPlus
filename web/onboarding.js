import { button, el, icon } from "./ui.js";
import {
  accentPicker,
  glassToggle,
  lessonPreview,
  scaleChoices,
  themeChoices,
} from "./settings.js";
import { renderHomeworkToggle } from "./mobile.js";
import { revealPanel } from "./settings-controls.js";

const pages = [
  [
    "Вітаємо у",
    "Розклад, домашні завдання, оцінки й чати з учителями. Усе для навчання в одному місці.",
    "Налаштувати",
  ],
  [
    "Твій стиль",
    "Обери тему й колір. Торкнися зірки, щоб спробувати Liquid Glass.",
    "До щоденника",
  ],
  [
    "Твій щоденник",
    "Налаштуй розмір карток. Спробуй позначити завдання виконаним галочкою праворуч.",
    "До розкладу",
  ],
  [
    "Місце для своїх планів",
    "Додавай гуртки й тренування до шкільного розкладу. Їх бачитимеш лише ти.",
    "Готово",
  ],
];
function welcome(description) {
  const orbit = el("div", undefined, "intro-orbit");
  description.setAttribute("aria-live", "polite");
  const mark = el("img");
  mark.src = "/icon-192.png";
  mark.alt = "";
  orbit.append(mark);
  for (const [name, label, hint] of [
    [
      "daybook",
      "Щоденник",
      "Гортай дні в щоденнику, щоб побачити розклад, домашні завдання та вкладення.",
    ],
    [
      "check",
      "Домашні завдання",
      "Позначай виконані завдання галочкою. Її бачитимеш лише ти.",
    ],
    [
      "award",
      "Успішність",
      "Відкрий «Успішність», щоб переглянути оцінки з кожного предмета.",
    ],
    [
      "message",
      "Спілкування",
      "Маєш запитання про урок? Торкнися імені вчителя у картці, щоб відкрити чат.",
    ],
  ]) {
    const badge = button("", () => {
      const active = badge.getAttribute("aria-pressed") !== "true";
      for (const node of orbit.querySelectorAll("button"))
        node.setAttribute("aria-pressed", String(active && node === badge));
      description.textContent = active ? hint : pages[0][1];
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        description.animate(
          [
            { opacity: 0.35, transform: "translateY(5px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 235, easing: "ease-out" },
        );
    });
    badge.setAttribute("aria-label", label);
    badge.setAttribute("aria-pressed", "false");
    badge.append(icon(name));
    orbit.append(badge);
  }
  return orbit;
}
function appearance(root) {
  const { glassLabel, glassSwitch, glassStatus } = glassToggle();
  const scene = el("div", undefined, "intro-scene");
  const sky = el("div", undefined, "intro-sky");
  sky.setAttribute("aria-hidden", "true");

  const star = button(
    "",
    () => glassSwitch.click(),
    "intro-star glass-control",
  );
  star.setAttribute("aria-label", "Перемкнути Liquid Glass");
  star.append(icon("star"));
  scene.append(sky, star);
  const theme = themeChoices();
  root.append(scene, theme.field);
  accentPicker(root, true);
  root.append(glassLabel, glassStatus);
  const refresh = root.refreshAppearance;
  root.refreshAppearance = () => {
    refresh();
    theme.refresh();
    glassSwitch.checked = window.vTodayAppearance.liquidGlass();
    star.setAttribute("aria-pressed", String(glassSwitch.checked));
  };
  root.refreshAppearance();
}
function diary(root, demo) {
  const scale = scaleChoices();
  const example = lessonPreview();
  const task = example.querySelector(".lesson-homework");
  const status = el("p", "", "intro-hint");
  status.setAttribute("role", "status");
  const sync = () => {
    renderHomeworkToggle(toggle, { done: demo.done });
    status.textContent = demo.done
      ? "ДЗ виконано! Торкнися ще раз, щоб скасувати."
      : "Це приклад. Твої завдання не зміняться.";
  };
  const toggle = button(
    "",
    () => {
      demo.done = !demo.done;
      sync();
    },
    "homework-toggle",
  );
  toggle.append(icon("check"));
  task.append(toggle);
  sync();
  root.append(example, scale.field, status);
}
function timetable(root, demo) {
  const board = el("div", undefined, "intro-plan");
  const status = el("p", "", "intro-hint");
  status.setAttribute("role", "status");
  function entry(time, name, symbol) {
    const row = el("div", undefined, "intro-entry");
    row.append(el("time", time), icon(symbol), el("strong", name));
    return row;
  }
  const lesson = entry("16:00", "Англійська з репетитором", "star");
  const add = button(
    "",
    () => {
      demo.added = !demo.added;
      revealPanel(lesson, demo.added);
      reflect();
    },
    "intro-add",
  );
  function reflect() {
    add.replaceChildren(
      icon(demo.added ? "check" : "plus"),
      demo.added ? "Прибрати приклад" : "Додати урок",
    );
    status.textContent = demo.added
      ? "Ось так власний урок виглядає у розкладі. У щоденник нічого не додано."
      : "Спробуй додати заняття з англійської до цього прикладу.";
  }
  lesson.hidden = !demo.added;
  reflect();
  board.append(
    entry("12:15", "Географія", "books"),
    entry("13:10", "Мистецтво", "palette"),
    lesson,
    add,
  );
  root.append(board, status);
}

// The server offers the guide only in the first login response. Replay is
// always explicit. All example state dies with the dialog.
export function openOnboarding() {
  if (document.getElementById("onboarding")) return;
  const dialog = el("dialog");
  dialog.id = "onboarding";
  dialog.setAttribute("aria-labelledby", "intro-heading");
  const demo = { done: false, added: false };
  const top = el("div", undefined, "intro-top");
  const back = button("", () => go(index - 1), "intro-back");
  back.setAttribute("aria-label", "Назад");
  back.append(icon("back"));
  const skip = button("Пропустити", finish, "intro-skip");
  const progress = el("div", undefined, "intro-progress");
  progress.setAttribute("role", "progressbar");
  progress.setAttribute("aria-label", "Знайомство");
  progress.setAttribute("aria-valuemin", "1");
  progress.setAttribute("aria-valuemax", pages.length);
  progress.append(...pages.map(() => el("i")));
  top.append(back, progress, skip);
  const viewport = el("div", undefined, "intro-scroll");
  const next = button(
    "",
    () => (index === pages.length - 1 ? finish() : go(index + 1)),
    "intro-next",
  );
  const footer = el("div", undefined, "intro-bottom");
  footer.append(next);
  dialog.append(top, viewport, footer);
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let index = 0,
    closing = false;
  function finish() {
    if (closing) return;
    closing = true;
    if (reduced()) dialog.close();
    else
      dialog
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          fill: "forwards",
          duration: 165,
          easing: "ease-out",
        })
        .finished.then(
          () => dialog.close(),
          () => dialog.close(),
        );
  }
  function go(step) {
    if (closing || !pages[step]) return;
    const direction = step < index ? -1 : 1;
    index = step;
    dialog.dataset.step = step;
    const [title, copy, cta] = pages[step];
    back.style.visibility = step ? "visible" : "hidden";
    skip.style.visibility = step === pages.length - 1 ? "hidden" : "visible";
    progress.setAttribute("aria-valuenow", step + 1);
    for (const [i, dot] of [...progress.children].entries())
      dot.classList.toggle("selected", i === step);
    const page = el("section", undefined, "intro-page settings-view");
    const heading = el("h2", title);
    heading.id = "intro-heading";
    heading.tabIndex = -1;
    const description = el("p", copy, "intro-copy");
    if (!step) {
      page.append(welcome(description));
      heading.append(el("span", "SchoolToday+"));
    }
    page.append(heading, description);
    if (step === 1) appearance(page);
    if (step === 2) diary(page, demo);
    if (step === 3) timetable(page, demo);
    next.replaceChildren(
      cta,
      icon(step === pages.length - 1 ? "check" : "next"),
    );
    viewport.replaceChildren(page);
    viewport.scrollTop = 0;
    if (dialog.open) heading.focus({ preventScroll: true });
    if (!reduced())
      page.animate(
        [
          {
            opacity: 0,
            transform:
              "translate3d(" + direction * 34 + "px,6px,0) scale(.979)",
          },
          { opacity: 1, offset: 0.66 },
          { opacity: 1, transform: "none" },
        ],
        { duration: 370, easing: "cubic-bezier(.2,.76,.2,1)" },
      );
  }
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (index) go(index - 1);
    else finish();
  });
  dialog.addEventListener(
    "close",
    () => {
      dialog.remove();
      window.vTodayAppearance.syncChrome();
    },
    { once: true },
  );
  // The page's fixed edge is underneath the modal top layer on iOS.
  if (navigator.standalone) {
    const edge = document.querySelector("body > .system-edge");
    if (edge) dialog.append(edge.cloneNode(false));
  }
  document.body.append(dialog);
  go(0);
  dialog.showModal();
  window.vTodayAppearance.syncChrome();
  dialog.querySelector("h2").focus({ preventScroll: true });
}
