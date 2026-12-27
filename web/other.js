import { choice } from "./choice.js";
import { renderMessenger } from "./messenger.js";
import { renderReports } from "./reports.js";
import {
  el,
  button,
  icon,
  todayISO,
  dateLabel,
  weekday,
  defaultValues,
  formNodes,
  initials,
} from "./ui.js";
import { render } from "./render.js";
import { downloadTable } from "./export.js";
import { bindWeekPager } from "./week-pager.js";
import { motion, pageOffset, restorePage } from "./experience.js";

const docText = (doc) => {
  const walk = (n) =>
    n.type === "text"
      ? n.value
      : n.label || (n.children || []).map(walk).join(" ");
  return (doc?.tree || []).map(walk).join(" ").replace(/\s+/g, " ").trim();
};
export function courseIdentity(doc) {
  const clean = (value) =>
    String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  const key = (value) => clean(value).toLocaleLowerCase("uk-UA");
  const collapse = (value) => {
    const words = clean(value).split(" ");
    while (
      words.length >= 4 &&
      words.length % 2 === 0 &&
      key(words.slice(0, words.length / 2).join(" ")) ===
        key(words.slice(words.length / 2).join(" "))
    )
      words.length /= 2;
    return words.join(" ");
  };
  const headings = [],
    links = [];
  const walk = (node) => {
    if (node.type === "link") {
      links.push(node);
      return node.label || "";
    }
    if (node.type === "text") return node.value || "";
    if (node.tag === "br") return "\n";
    const value = (node.children || []).map(walk).join(" ");
    if (/^h[1-6]$/.test(node.tag || "")) headings.push(clean(value));
    return /^(?:h[1-6]|p|div|li)$/.test(node.tag || "")
      ? "\n" + value + "\n"
      : value;
  };
  const lines = (doc?.tree || [])
    .map(walk)
    .join("\n")
    .split(/\n+/)
    .map(collapse)
    .filter(Boolean);
  const name = collapse(
    headings[0] ||
      links.find((n) => n.kind === "page")?.label ||
      lines[0] ||
      "Курс",
  );
  const seen = new Set([key(name)]),
    description = [];
  for (const line of lines)
    if (!seen.has(key(line))) {
      seen.add(key(line));
      description.push(line);
    }
  return { name, description, links };
}
export function numberCourseNames(rows) {
  const groups = new Map();
  rows.forEach((row, index) => {
    const name = row.identity.name,
      key = row.courseKey || "source-order:" + String(index).padStart(8, "0");
    if (!groups.has(name)) groups.set(name, new Set());
    groups.get(name).add(key);
  });
  return rows.map((row, index) => {
    const keys = [...groups.get(row.identity.name)].sort();
    const key =
      row.courseKey || "source-order:" + String(index).padStart(8, "0");
    return keys.length > 1
      ? row.identity.name + " (" + (keys.indexOf(key) + 1) + ")"
      : row.identity.name;
  });
}
const filled = (doc) =>
  !!docText(doc) || JSON.stringify(doc?.tree || []).includes('"type":"image"');
const safeDate = (value) => {
  const iso = String(value || "").slice(0, 10),
    date = new Date(iso + "T12:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) &&
    Number.isFinite(+date) &&
    date.toISOString().slice(0, 10) === iso
    ? iso
    : null;
};
const shortDate = (value) => {
  const iso = safeDate(value);
  return iso
    ? dateLabel(iso) +
        (iso.slice(0, 4) === todayISO().slice(0, 4)
          ? ""
          : " " + iso.slice(0, 4))
    : String(value || "");
};
const schoolTime = (value) => {
  const wallClock = String(value || "").match(
    /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})(?::[\d.]+)?$/,
  );
  if (wallClock) return wallClock[1];
  const date = new Date(value);
  return Number.isFinite(+date)
    ? date.toLocaleTimeString("uk-UA", {
        timeZone: "Europe/Kiev",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
};
const preview = (doc, actions, options) => {
  const view = render(
    doc
      ? { ...doc, metadata: { ...doc.metadata, unsupportedControls: 0 } }
      : { kind: "document", tree: [] },
    actions,
    {
      tableExport: false,
      ...options,
    },
  );
  for (const notice of view.querySelectorAll(".unavailable"))
    notice.textContent = notice.textContent.replace(
      / — (?:маршрут ще не класифікований|потребує перевірки механізму)/,
      " — дія поки доступна лише у School Today.",
    );
  for (const submit of view.querySelectorAll(
    'form[data-operation="write"] > button',
  ))
    submit.textContent = submit.textContent.replace(/^Підготувати:\s*/, "");
  for (const info of view.querySelectorAll(".json-details")) {
    info.querySelector("summary").textContent = "Додаткові відомості";
    const pre = info.querySelector("pre");
    try {
      const value = JSON.parse(pre.textContent),
        rows = Array.isArray(value) ? value : [value],
        list = el("ul");
      for (const row of rows) {
        const label =
          row && typeof row === "object"
            ? Object.entries(row)
                .filter(
                  ([k, v]) =>
                    !/id$|token|secret|cookie/i.test(k) &&
                    ["string", "number"].includes(typeof v),
                )
                .map(([, v]) => String(v))
                .join(" · ")
            : String(row ?? "");
        if (label) list.append(el("li", label));
      }
      pre.replaceWith(
        list.children.length ? list : el("p", "Додаткових відомостей немає."),
      );
    } catch {
      pre.replaceWith(el("p", pre.textContent));
    }
  }
  return view;
};
function empty(title, copy = "") {
  const box = el("div", undefined, "other-empty");
  box.append(icon("file"), el("strong", title));
  if (copy) box.append(el("p", copy));
  return box;
}
function actionLink(item, actions, label) {
  const b = button(
    label || item.label || "Відкрити",
    () =>
      item.kind === "file"
        ? actions.download(item.id, item.label)
        : actions.resource(item.id),
    "other-link",
  );
  return b;
}
function disclosure(label, child, cls = "") {
  const node = el("details", undefined, "other-disclosure " + cls);
  node.append(el("summary", label), child);
  return node;
}

function filters(model, actions) {
  const forms = model.filters?.kind
    ? [model.filters]
    : (model.filters || []).map((f) => ({ kind: "document", tree: [f] }));
  if (!forms.length) return null;
  const body = el("div", undefined, "other-filter-fields");
  let labels = [];
  for (const form of forms) {
    body.append(preview(form, actions));
    for (const n of formNodes(form.tree)) {
      const values = defaultValues(n);
      labels.push(
        ...n.fields
          .filter((f) => f.options)
          .map((f) => f.options.find((o) => o.value === values[f.name])?.label)
          .filter(Boolean),
      );
    }
  }
  for (const form of body.querySelectorAll("form")) {
    const select = form.querySelector('[name="TimeTypeID"]');
    if (
      !select ||
      ![...select.options].some((o) => /дат|власн|custom/i.test(o.label))
    )
      continue;
    const updateDates = () => {
      const custom = /дат|власн|custom/i.test(
        select.selectedOptions[0]?.label || "",
      );
      for (const input of form.querySelectorAll(
        '[name="StartDate"],[name="EndDate"]',
      ))
        input.closest("label").hidden = !custom;
    };
    select.addEventListener("change", updateDates);
    updateDates();
  }
  const node = disclosure("Фільтри", body, "other-filters");
  const caption = el(
    "span",
    labels.slice(0, 3).join(" · "),
    "other-filter-caption",
  );
  node.firstElementChild.append(caption);
  return node;
}
function sourceLink(section, label = "Відкрити School Today") {
  const paths = {
    timesheet: "/PupilTimesheet",
    evaluation: "/PupilEvaluation",
    meals: "/MenuPupilOverview/PupilOverview",
    workshops: "/Workshops/WorkshopSelection",
    polls: "/SchoolPolls",
    courses: "/Course",
    tasks: "/PupilLessonTask",
    lessons: "/PupilLesson",
    news: "/SchoolNews",
    wall: "/ClassWall",
    messages: "/Messages",
    points: "/PupilPoints",
    library: "/Library",
    "my-library": "/LibraryResources/MyLibrary",
    ebooks: "/ElectronicLibrary",
  };
  if (!paths[section]) return null;
  const a = el("a", label, "other-link");
  a.href = "https://school-today.com" + paths[section];
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function sectionRoot(kind) {
  const root = el("div", undefined, "other-ui other-" + kind);
  root.dataset.otherSection = kind;
  return root;
}
function notes(root, model) {
  const copy = model.notice || "";
  if (!copy) return;
  const note = el("aside", undefined, "other-note");
  note.append(el("p", copy));
  const a = sourceLink(model.section);
  if (a) note.append(a);
  root.append(note);
}
function exportRows(model) {
  const table = el("table");
  for (const group of model.groups || []) {
    const tr = el("tr");
    for (const h of group.headers) tr.append(el("th", h));
    table.append(tr);
    for (const row of group.rows) {
      const r = el("tr");
      for (const cell of row.cells) r.append(el("td", docText(cell)));
      table.append(r);
    }
  }
  downloadTable(table, model.title);
}
function animateReaction(node, frames, duration) {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    return node.animate(frames, {
      duration,
      easing: "cubic-bezier(0.22, 0.78, 0.26, 1)",
    });
}

function wallReactions(footer, reactions, actions, onOpen, postKey) {
  if (!reactions.some(({ id, count }) => id || count)) return null;
  const state = reactions;
  const group = el("div", undefined, "wall-reactions");
  const chips = el("div", undefined, "wall-reaction-list");
  const picker = el("div", undefined, "wall-reaction-picker");
  const buttons = new Map();
  let resize;

  const trigger = button(
    "",
    () => {
      if (group.dataset.open === "true") return close();
      onOpen(group, close);
      group.dataset.open = "true";
      trigger.setAttribute("aria-expanded", "true");
      picker.inert = false;
      trigger.focus({ preventScroll: true });
      placePicker();
      if (typeof ResizeObserver === "function") {
        resize = new ResizeObserver(placePicker);
        resize.observe(footer);
      }
    },
    "wall-reaction-trigger",
  );
  trigger.append(icon("heart"));
  trigger.setAttribute("aria-label", "Додати реакцію");
  trigger.setAttribute("aria-expanded", "false");
  picker.inert = true;
  group.append(trigger, picker, chips);

  function placePicker() {
    if (!group.isConnected) return close();
    const foot = footer.getBoundingClientRect();
    const anchor = trigger.getBoundingClientRect();
    picker.style.setProperty(
      "--picker-left",
      anchor.right - foot.left + 6 + "px",
    );
    picker.style.setProperty("--picker-top", anchor.top - foot.top + "px");
    const panel = picker.getBoundingClientRect();
    const covers = (node) => {
      const rect = node.getBoundingClientRect();
      return (
        rect.left < panel.right + 4 &&
        rect.right > panel.left &&
        rect.top < panel.bottom &&
        rect.bottom > panel.top
      );
    };
    footer.toggleAttribute(
      "data-reaction-date-hidden",
      Array.from(footer.querySelectorAll("time")).some(covers),
    );
    for (const chip of buttons.values()) {
      const covered = covers(chip);
      chip.toggleAttribute("data-picker-covered", covered);
      chip.inert = covered;
    }
  }

  function close() {
    if (group.dataset.open !== "true") return;
    group.dataset.open = "false";
    trigger.setAttribute("aria-expanded", "false");
    picker.inert = true;
    resize?.disconnect();
    footer.removeAttribute("data-reaction-date-hidden");
    for (const chip of buttons.values()) {
      chip.removeAttribute("data-picker-covered");
      chip.inert = false;
    }
  }

  function applyChanges(changes) {
    if (!group.isConnected) return false;
    const updates = changes.map(({ slot, added }) => [
      state.find((reaction) => reaction.slot === slot),
      added,
    ]);
    // A stale or incomplete view cannot apply a server delta reliably. Let
    // the normal action flow refresh the view with a read in that case.
    if (
      updates.some(
        ([reaction, added]) =>
          !reaction ||
          reaction.pressed === added ||
          (!added && reaction.count < 1),
      )
    )
      return false;
    for (const [reaction, added] of updates) {
      reaction.pressed = added;
      reaction.count += added ? 1 : -1;
    }
    renderReactions(true);
    return true;
  }

  async function choose(reaction) {
    close();
    if (group.getAttribute("aria-busy") === "true") return;
    group.setAttribute("aria-busy", "true");
    try {
      const removing = reaction.pressed;
      const result = await actions.preview(
        reaction.id,
        {},
        [],
        {},
        {
          inline: removing,
          apply: async (result) => {
            if (
              result.wallReactionChanges &&
              applyChanges(result.wallReactionChanges)
            )
              return true;
            if (!removing || !group.isConnected || !actions.readWallReaction)
              return false;
            const latest = await actions.readWallReaction(postKey, reaction.id);
            if (!group.isConnected || !latest?.length) return false;
            const updates = state.map((item) =>
              latest.find(
                (entry) =>
                  entry.slot === item.slot && entry.emoji === item.emoji,
              ),
            );
            if (updates.some((entry) => !entry)) return false;
            for (const [i, item] of state.entries())
              Object.assign(item, updates[i]);
            renderReactions(true);
            return true;
          },
        },
      );
      if (removing && result?.outcome === "rejected")
        group.setAttribute("title", "School Today відхилив зняття реакції.");
    } finally {
      group.removeAttribute("aria-busy");
    }
  }

  function label(reaction) {
    return "Реакція " + reaction.emoji + ", " + reaction.count;
  }

  function addCount(chip, reaction, animate) {
    const counter = chip.querySelector(".wall-reaction-count");
    const previous = counter.lastElementChild;
    if (previous?.textContent === String(reaction.count)) return;
    const number = el("span", reaction.count);
    counter.replaceChildren(number);
    if (!animate || !previous) return;
    const direction = Number(previous.textContent) < reaction.count ? 1 : -1;
    counter.prepend(previous);
    const leaving = animateReaction(
      previous,
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: `translateY(${-direction * 72}%)` },
      ],
      230,
    );
    if (leaving) {
      leaving.finished.then(
        () => previous.remove(),
        () => previous.remove(),
      );
      animateReaction(
        number,
        [
          { opacity: 0, transform: `translateY(${direction * 72}%)` },
          { opacity: 1, transform: "none" },
        ],
        270,
      );
    } else previous.remove();
  }

  function renderReactions(animate) {
    const offered = state.filter(({ id, count }) => id && !count);
    picker.replaceChildren(
      ...offered.map((reaction, index) => {
        const choice = button(
          reaction.emoji,
          () => {
            trigger.focus({ preventScroll: true });
            choose(reaction);
          },
          "wall-reaction-choice",
        );
        choice.setAttribute("aria-label", label(reaction));
        choice.style.setProperty("--reaction-order", index);
        return choice;
      }),
    );
    trigger.disabled = !offered.length;

    for (const reaction of state) {
      let chip = buttons.get(reaction);
      if (reaction.count && !chip) {
        chip = reaction.id
          ? button(
              "",
              () => choose(reaction),
              "wall-reaction wall-reaction-chip",
            )
          : el("span", undefined, "wall-reaction wall-reaction-chip");
        chip.append(
          el("span", reaction.emoji),
          el("span", undefined, "wall-reaction-count"),
        );
        buttons.set(reaction, chip);
        chips.append(chip);
        if (animate)
          animateReaction(
            chip,
            [
              { opacity: 0, transform: "scale(0.78)" },
              { opacity: 1, transform: "scale(1.06)", offset: 0.64 },
              { opacity: 1, transform: "none" },
            ],
            290,
          );
      } else if (chip && !reaction.count) {
        if (document.activeElement === chip)
          trigger.focus({ preventScroll: true });
        buttons.delete(reaction);
        chip.inert = true;
        const removed = chip;
        const leaving = animateReaction(
          chip,
          [
            { opacity: 1, transform: "none" },
            { opacity: 0, transform: "scale(0.78)" },
          ],
          190,
        );
        const finish = () => removed.remove();
        if (leaving) leaving.finished.then(finish, finish);
        else finish();
        chip = undefined;
      }
      if (!chip) continue;
      chip.setAttribute("aria-label", label(reaction));
      if (reaction.id)
        chip.setAttribute("aria-pressed", String(!!reaction.pressed));
      chip.classList.toggle("selected", !!reaction.pressed);
      addCount(chip, reaction, animate);
    }
  }

  group.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && group.dataset.open === "true") {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
      close();
    }
  });
  group.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !group.contains(event.relatedTarget)) close();
  });
  renderReactions(false);
  return group;
}

function teacherPhoto(people, name) {
  const split = (value) =>
    (value || "")
      .normalize("NFC")
      .toLocaleLowerCase("uk-UA")
      .match(/[\p{L}’'ʼ-]+/gu)
      ?.map((word) => word.replace(/[’ʼ]/g, "'")) || [];
  const author = split(name);
  if (author.length < 2) return;
  const matches = people.filter((person) => {
    const words = split(person.name);
    return author.every((word) => words.includes(word));
  });
  if (matches.length === 1) return matches[0].avatar;
}

function wallFeed(root, model, actions) {
  const feed = el("div", undefined, "wall-feed");
  const loaders = new Map();
  let teacherPhotos,
    warmed = false;
  const newest = [];
  let openPicker;
  root.addEventListener("pointerdown", (event) => {
    if (openPicker && !openPicker.group.contains(event.target))
      openPicker.close();
  });
  function openReactions(group, close) {
    if (openPicker?.group !== group) openPicker?.close();
    openPicker = { group, close };
  }

  const observer =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries) {
              if (!isIntersecting && target.isConnected) continue;
              observer.unobserve(target);
              if (isIntersecting && target.isConnected) loaders.get(target)?.();
              loaders.delete(target);
            }
          },
          { rootMargin: "160px" },
        )
      : null;
  function appendPosts(posts) {
    for (const doc of posts) {
      const post = el("article", undefined, "wall-post");
      const head = el("header", undefined, "wall-post-head");
      const avatar = el(
        "span",
        initials(doc.author),
        "avatar avatar-letter wall-avatar",
      );
      avatar.setAttribute("aria-hidden", "true");
      if (
        actions.image &&
        (doc.avatar || (doc.author && actions.wallTeachers))
      ) {
        loaders.set(avatar, async () => {
          try {
            let file = doc.avatar;
            if (!file) {
              teacherPhotos ??= actions.wallTeachers().catch(() => []);
              file = teacherPhoto(await teacherPhotos, doc.author);
            }
            if (!file || !avatar.isConnected) return;
            const src = await actions.image(file.id, file, { thumbnail: true });
            if (!src || !avatar.isConnected) return;
            const image = el("img");
            image.alt = "";
            image.onload = () => avatar.replaceChildren(image);
            image.src = src;
          } catch {}
        });
      }
      const identity = el("div", undefined, "wall-author");
      if (doc.author) identity.append(el("strong", doc.author));
      if (doc.subject || doc.date) {
        const meta = el("div", undefined, "wall-meta");
        if (doc.subject) meta.append(el("span", doc.subject));
        if (doc.date) meta.append(el("time", doc.date));
        identity.append(meta);
      }
      head.append(avatar, identity);
      if (doc.author || doc.subject || doc.date) post.append(head);
      if (doc.tree.length) post.append(el("div", undefined, "wall-body"));
      post
        .querySelector(".wall-body")
        ?.append(render(doc, actions, { tableExport: false }));
      if (doc.files?.length && actions.attachment) {
        const files = el("div", undefined, "attachment-grid wall-attachments");
        for (const file of doc.files) {
          const tile = actions.attachment(file, doc.files);
          files.append(tile);
          if (file.mediaType === "image") {
            loaders.set(tile, () => tile.prepareThumbnail?.(75, "image"));
            if (
              newest.length < 3 &&
              !newest.some((known) => known.id === file.id)
            )
              newest.push(file);
          }
        }
        post.append(files);
      }
      const footer = el("footer", undefined, "wall-post-footer");
      const controls = el("div", undefined, "wall-controls");
      const menu = wallReactions(
        footer,
        doc.reactions || [],
        actions,
        openReactions,
        doc.postKey,
      );
      if (menu) controls.append(menu);
      for (const comment of doc.comments || [])
        controls.append(actionLink(comment, actions));
      footer.append(controls);
      if (doc.published || doc.date)
        footer.append(el("time", doc.published || doc.date));
      if (controls.children.length || doc.date) post.append(footer);
      feed.append(post);
    }
  }
  root.append(feed);
  appendPosts(model.posts);
  if (!model.posts.length) {
    if (model.contentState === "unknown") {
      const note = empty("Стіна класу тимчасово недоступна");
      const link = sourceLink("wall");
      if (link) note.append(link);
      root.append(note);
    } else root.append(empty("Дописів поки немає"));
  }
  const pagination = el("div", undefined, "wall-pagination");
  root.append(pagination);
  // A feed survives cached remounts. Keep outstanding observations scoped to its nodes.
  root.mountOther = () => {
    if (!root.isConnected) return;
    if (!warmed && newest.length && actions.warmWallPhotos) {
      warmed = true;
      setTimeout(
        () =>
          actions.warmWallPhotos(
            newest,
            () => root.isConnected && document.visibilityState !== "hidden",
          ),
        150,
      );
    }
    for (const [target, run] of loaders) {
      if (!target.isConnected) continue;
      if (observer) observer.observe(target);
      else {
        run();
        loaders.delete(target);
      }
    }
  };
  function drawMore(links) {
    pagination.replaceChildren();
    for (const link of links || []) {
      const next = button(
        link.label || "Ще дописи",
        async () => {
          if (!actions.readResource) return actions.resource(link.id);
          next.disabled = true;
          try {
            const data = await actions.readResource(link.id, {
              fresh: navigator.onLine,
            });
            if (!next.isConnected) return;
            appendPosts(data.posts || []);
            root.mountOther();
            drawMore(data.more?.filter((item) => item.id !== link.id));
          } catch {
            next.textContent = "Повторити завантаження";
            next.disabled = false;
          }
        },
        "other-link",
      );
      pagination.append(next);
    }
  }
  drawMore(model.more);
}
function collection(model, actions) {
  const root = sectionRoot(model.section);
  if (model.posts) {
    wallFeed(root, model, actions);
    return root;
  }
  const filter = filters(model, actions);
  if (filter) root.append(filter);
  const toolbar = el("div", undefined, "other-toolbar"),
    search = el("input"),
    count = el("span", undefined, "muted other-count");
  search.type = "search";
  search.placeholder =
    {
      tasks: "Пошук домашнього завдання",
      lessons: "Пошук уроку",
      courses: "Пошук курсу",
      library: "Назва, автор або ISBN",
      "my-library": "Пошук у моїй бібліотеці",
      timesheet: "Пошук предмета",
      points: "Пошук учня",
      meals: "Пошук у меню",
      news: "Пошук новин",
      polls: "Пошук опитування",
    }[model.section] || "Пошук";
  search.setAttribute("aria-label", search.placeholder);
  const all = (model.groups || []).flatMap((group) =>
    group.rows.map((row) => ({
      ...row,
      headers: group.headers,
      group: group.title,
      searchText: row.cells.map(docText).join(" ").toLocaleLowerCase("uk-UA"),
    })),
  );
  const dateKey = (row) => {
    const t = docText(row.cells[model.section === "tasks" ? 3 : 0]);
    const m = t.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    return m ? m[3] + m[2] + m[1] : "";
  };
  if (["tasks", "lessons"].includes(model.section))
    all.sort((a, b) => dateKey(b).localeCompare(dateKey(a)));
  toolbar.append(count);
  if (all.length)
    toolbar.append(
      button("Експорт CSV", () => exportRows(model), "other-quiet"),
    );
  root.append(search, toolbar);
  const list = el("div", undefined, "other-records"),
    more = button(
      "Показати ще",
      () => {
        limit += 24;
        update();
      },
      "other-more",
    );
  root.append(list, more);
  let limit = 24;
  const prepared = new Map();
  const update = () => {
    const needle = search.value.trim().toLocaleLowerCase("uk-UA"),
      rows = all.filter((row) => row.searchText.includes(needle));
    count.textContent = rows.length + " із " + all.length;
    list.replaceChildren(
      ...rows.slice(0, limit).map((row) => {
        if (!prepared.has(row))
          prepared.set(row, recordCard(model.section, row, actions));
        return prepared.get(row);
      }),
    );
    if (!rows.length)
      list.append(
        empty(
          needle
            ? "Нічого не знайдено"
            : {
                "my-library": "Виданих книг поки немає",
                news: "Новин за цим фільтром немає",
                polls: "Доступних опитувань немає",
                tasks: "Завдань за цей період немає",
                lessons: "Уроків за цим фільтром немає",
                meals: "Даних про харчування немає",
              }[model.section] || "Записів за цим фільтром немає",
          needle
            ? "Спробуй змінити пошук."
            : "Можна змінити фільтри або оновити дані.",
        ),
      );
    more.hidden = rows.length <= limit;
  };
  search.addEventListener("input", () => {
    limit = 24;
    update();
  });
  update();
  if (model.section === "courses") {
    const unavailable = (model.groups || [])
      .filter((g) => !g.rows.length)
      .map((g) => g.title)
      .filter(Boolean);
    if (unavailable.length)
      root.append(
        disclosure(
          "Предмети без матеріалів · " + unavailable.length,
          el("p", unavailable.join(" · ")),
        ),
      );
  }
  notes(root, model);
  return root;
}
function recordCard(section, row, actions) {
  const card = el("article", undefined, "other-record"),
    cells = row.cells,
    headers = row.headers;
  const primary = section === "tasks" ? 4 : section === "lessons" ? 2 : 0;
  const isLibrary = ["library", "my-library"].includes(section),
    coverIndex = isLibrary ? headers.findIndex((h) => /обкладин/i.test(h)) : -1,
    authorIndex = isLibrary ? headers.findIndex((h) => /^автор$/i.test(h)) : -1;
  if (isLibrary) card.classList.add("other-library-book");
  if (coverIndex >= 0 && filled(cells[coverIndex])) {
    const cover = el("div", undefined, "other-book-cover");
    cover.append(preview(cells[coverIndex], actions));
    card.append(cover);
  }
  const title = el("div", undefined, "other-record-title");
  if (filled(cells[primary])) title.append(preview(cells[primary], actions));
  else title.append(el("strong", section === "lessons" ? "Урок" : "Запис"));
  card.append(title);
  if (authorIndex >= 0 && filled(cells[authorIndex]))
    card.append(
      el("p", docText(cells[authorIndex]), "muted other-book-author"),
    );
  if (row.group) card.append(el("small", row.group, "muted"));
  const body = el(
      "div",
      undefined,
      section === "points" ? "other-metrics" : "other-fields",
    ),
    details = el("div", undefined, "other-fields");
  for (let i = 0; i < cells.length; i++) {
    if (
      i === primary ||
      (!filled(cells[i]) && !(section === "meals" && headers[i]))
    )
      continue;
    if (section === "tasks" && i < 3) continue;
    if (i === coverIndex || i === authorIndex) continue;
    if (section === "courses" && i === 0) continue;
    const field = el("div", undefined, "other-field"),
      label = headers[i] || (section === "tasks" && i === 3 ? "Дата" : "");
    if (label) field.append(el("span", label, "other-field-label"));
    field.append(
      filled(cells[i])
        ? preview(cells[i], actions)
        : el("span", "Не вказано", "muted"),
    );
    if (section === "tasks" && i === 6) field.classList.add("other-task-text");
    const secondary =
      (["library", "my-library"].includes(section) && i > 4) ||
      (section === "courses" && i > 4);
    (secondary ? details : body).append(field);
  }
  card.append(body);
  if (details.children.length) card.append(disclosure("Докладніше", details));
  return card;
}
function courses(model, actions) {
  const root = sectionRoot("courses");
  root.classList.add("course-browser");
  const panel = el("div", undefined, "course-list-panel"),
    search = el("input"),
    list = el("div", undefined, "menu-list course-list"),
    count = el("span", undefined, "muted");
  search.type = "search";
  search.placeholder = "Пошук курсу";
  search.setAttribute("aria-label", search.placeholder);
  const all = (model.groups || []).flatMap((group) =>
    group.rows.map((row) => ({
      ...row,
      identity: courseIdentity(row.cells[0]),
      group: group.title,
      headers: group.headers,
      searchText: row.cells.map(docText).join(" ").toLocaleLowerCase("uk-UA"),
    })),
  );
  numberCourseNames(all).forEach((name, index) => {
    all[index].displayName = name;
    all[index].searchText += " " + name.toLocaleLowerCase("uk-UA");
  });
  let selected = null,
    limit = 24,
    listScroll = 0;
  const toolbar = el("div", undefined, "other-toolbar");
  toolbar.append(count);
  if (all.length)
    toolbar.append(
      button("Експорт CSV", () => exportRows(model), "other-quiet"),
    );
  const filter = filters(model, actions);
  if (filter) panel.append(filter);
  panel.append(search, toolbar, list);
  const more = button(
    "Показати ще",
    () => {
      limit += 24;
      draw();
    },
    "other-more",
  );
  panel.append(more);
  const unavailable = (model.groups || [])
    .filter((g) => !g.rows.length)
    .map((g) => g.title)
    .filter(Boolean);
  if (unavailable.length)
    panel.append(
      disclosure(
        "Предмети без матеріалів · " + unavailable.length,
        el("p", unavailable.join(" · ")),
      ),
    );
  const prepared = new Map(),
    loadedCourses = new Map();
  let warmTimer;
  const warm = (id, row) => {
    clearTimeout(warmTimer);
    if (!id || !actions.prefetchResource) return;
    warmTimer = setTimeout(() => {
      if (
        root.isConnected &&
        selected === row &&
        !navigator.connection?.saveData &&
        navigator.onLine !== false
      )
        actions.prefetchResource(id);
    }, 700);
  };
  root.mountOther = () => {
    if (!selected)
      warm(all[0]?.identity.links.find((l) => l.kind === "page")?.id, null);
  };
  const detail = el("div", undefined, "course-detail");
  const wide = () =>
    document.documentElement.classList.contains("wide-workspace");
  function highlight(row) {
    prepared.get(selected)?.removeAttribute("aria-current");
    prepared.get(row)?.setAttribute("aria-current", "page");
  }
  const showList = (animate = true) => {
    highlight(null);
    selected = null;
    root.classList.remove("course-selected");
    detail.replaceChildren();
    if (animate && root.isConnected && !wide())
      motion(panel, { direction: -1 });
    if (!actions.localView && root.isConnected) restorePage(listScroll);
  };
  let activeResource;
  root.restoreLocalView = (view, animate = false) => {
    const index =
      typeof view === "number" ? view : (view?.course ?? (wide() ? 0 : null));
    const row = all[index];
    if (row && (row !== selected || activeResource !== view?.resource))
      showCourse(row, animate, view?.resource);
    else if (!row && selected) showList(animate);
  };
  root.localBack = () => {
    if (selected && !wide()) showList();
    else (actions.backSection || actions.section)("other");
    return true;
  };
  function showCourse(row, animate = true, resource) {
    activeResource = resource;
    root.classList.add("course-selected");
    highlight(row);
    const navigate = {
      ...actions,
      resource: (id) => {
        if (!wide() || !actions.localView) return actions.resource(id);
        actions.localView(root, { course: all.indexOf(row), resource: id });
      },
    };
    listScroll = pageOffset();
    selected = row;
    const heading = el("header", undefined, "course-summary-heading"),
      card = el("article", undefined, "other-record course-info"),
      stats = el("div", undefined, "course-stats"),
      details = el("div", undefined, "other-fields"),
      used = new Set([0]);
    heading.append(el("h2", row.displayName, "other-thread-title"));
    if (
      row.group &&
      row.group.toLocaleLowerCase("uk-UA") !==
        row.identity.name.toLocaleLowerCase("uk-UA")
    )
      heading.append(el("p", row.group, "muted course-subject"));
    for (const [label, pattern] of [
      ["Розділи", /^(?:Розділ|Chapter)/i],
      ["Уроки", /^(?:Урок|Lesson)/i],
      ["Тести", /^(?:Тест|Test)/i],
    ]) {
      const index = row.headers.findIndex((h) => pattern.test(h));
      if (index < 0) continue;
      used.add(index);
      const metric = el("div", undefined, "course-stat"),
        value = filled(row.cells[index])
          ? preview(row.cells[index], actions)
          : el("span", "—");
      value.classList.add("course-stat-value");
      metric.append(value, el("span", label, "course-stat-label"));
      stats.append(metric);
    }
    if (stats.children.length) card.append(stats);
    const materials = row.identity.links.find((link) => link.kind === "page");
    if (materials) {
      const sourceId = resource || materials.id;
      const content = el("section", undefined, "course-materials");
      content.setAttribute("aria-label", "Розділи курсу");
      const load = async () => {
        if (selected !== row || !root.contains(content)) return;
        const paint = (course) => {
          if (selected !== row || !root.contains(content)) return;
          if (course.kind !== "course") {
            if (!resource) throw Error("unexpected-course");
            content.replaceChildren(
              button(
                "Відкрити матеріал",
                () => actions.resource(resource),
                "other-link",
              ),
            );
            return;
          }
          content.replaceChildren(
            !resource && course.chapters?.length
              ? courseLinks(course.chapters, navigate, "Розділи курсу")
              : courseContent(course, navigate),
          );
          warm(course.chapters?.[0]?.id, row);
        };
        const cached = loadedCourses.get(sourceId);
        if (cached?.value) {
          paint(cached.value);
          if (Date.now() - cached.at < 120000) return;
        }
        content.setAttribute("aria-busy", "true");
        const status = el("p", "Завантаження розділів…", "muted");
        status.setAttribute("role", "status");
        if (!cached?.value) content.replaceChildren(status);
        try {
          let pending = cached;
          if (pending?.value) pending = null;
          if (!pending) {
            pending = actions
              .readResource(sourceId, {
                onUpdate: (course) => {
                  pending.value = course;
                  pending.at = Date.now();
                  paint(course);
                },
              })
              .catch((error) => {
                loadedCourses.delete(sourceId);
                throw error;
              });
            loadedCourses.set(sourceId, pending);
          }
          const course = await pending;
          pending.value = course;
          pending.at = Date.now();
          paint(course);
        } catch {
          if (selected !== row || !root.contains(content)) return;
          content.replaceChildren(
            el("p", "Не вдалося завантажити розділи курсу.", "muted"),
            button("Спробувати ще", load, "other-quiet"),
          );
        } finally {
          content.removeAttribute("aria-busy");
        }
      };
      card.append(content);
      queueMicrotask(load);
    }
    for (const text of row.identity.description)
      details.append(el("p", text, "course-description"));
    const additionalLinks = row.identity.links.filter(
      (link) => link !== materials,
    );
    if (additionalLinks.length)
      details.append(
        preview({ kind: "document", tree: additionalLinks }, actions),
      );
    for (let i = 1; i < row.cells.length; i++) {
      if (used.has(i) || !filled(row.cells[i])) continue;
      const field = el("div", undefined, "other-field");
      if (row.headers[i])
        field.append(el("span", row.headers[i], "other-field-label"));
      field.append(preview(row.cells[i], actions));
      details.append(field);
    }
    if (details.children.length) card.append(disclosure("Докладніше", details));
    detail.replaceChildren(heading, card);
    detail.scrollTop = 0;
    if (root.isConnected && animate) {
      restorePage(0);
      motion(card, { direction: 1 });
    }
  }
  function draw() {
    const query = search.value.trim().toLocaleLowerCase("uk-UA"),
      rows = all.filter((row) => row.searchText.includes(query));
    list.replaceChildren();
    count.textContent = rows.length + " із " + all.length;
    for (const row of rows.slice(0, limit)) {
      if (!prepared.has(row)) {
        const b = button(
            "",
            () =>
              actions.localView
                ? actions.localView(root, all.indexOf(row))
                : showCourse(row),
            "menu-row course-row",
          ),
          copy = el("span");
        copy.append(el("strong", row.displayName));
        if (
          row.group &&
          row.group.toLocaleLowerCase("uk-UA") !==
            row.identity.name.toLocaleLowerCase("uk-UA")
        )
          copy.append(el("small", row.group, "muted"));
        b.append(icon("course"), copy, icon("next"));
        prepared.set(row, b);
      }
      list.append(prepared.get(row));
    }
    if (!rows.length)
      list.append(
        empty(query ? "Курсів не знайдено" : "Курсів з матеріалами поки немає"),
      );
    more.hidden = rows.length <= limit;
  }
  search.addEventListener("input", () => {
    limit = 24;
    draw();
  });
  draw();
  root.append(panel, detail);
  root.restoreLocalView();
  return root;
}
function courseLinks(items, actions, title) {
  const section = el("section", undefined, "course-sections");
  section.append(el("h3", title));
  const list = el("div", undefined, "menu-list course-sections-list");
  for (const item of items) {
    const control = actionLink(item, actions);
    control.className = "menu-row course-section-row";
    control.replaceChildren(
      icon("course"),
      el("span", item.label || "Матеріали"),
      icon("next"),
    );
    list.append(control);
  }
  section.append(list);
  return section;
}
function courseContent(model, actions) {
  const root = sectionRoot("course");
  if (model.chapterTitle || model.title)
    root.append(
      el("h2", model.chapterTitle || model.title, "other-thread-title"),
    );
  if (model.chapterTitle && model.title !== model.chapterTitle)
    root.append(el("p", model.title, "muted"));
  if (model.lessons?.length)
    root.append(courseLinks(model.lessons, actions, "Уроки та тести"));
  if (model.material) root.append(reader({ content: model.material }, actions));
  else if (model.materialId && model.materialRequested !== false) {
    root.append(
      empty(
        model.materialDenied
          ? "Немає доступу до матеріалів"
          : "Матеріали не вдалося завантажити",
        model.materialDenied
          ? "School Today не дозволив перегляд цих матеріалів твоєму акаунту."
          : "Спробуй відкрити їх ще раз.",
      ),
      actionLink({ id: model.materialId }, actions, "Спробувати ще"),
    );
  } else if (!model.lessons?.length)
    root.append(empty("У цьому розділі немає доступних матеріалів"));
  if (model.chapters?.length)
    root.append(
      disclosure(
        "Розділи курсу",
        courseLinks(model.chapters, actions, "Розділи"),
      ),
    );
  return root;
}
function reader(model, actions) {
  const root = sectionRoot(model.section || "reader"),
    filter = filters(model, actions);
  if (filter) root.append(filter);
  const article = el("article", undefined, "other-reader");
  article.append(preview(model.content, actions));
  // Details pages retain all safe content, while wide data tables remain usable.
  for (const table of article.querySelectorAll("table")) {
    const wrap = el("div", undefined, "other-table-scroll");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Таблиця: прокрутіть горизонтально");
    table.replaceWith(wrap);
    wrap.append(table);
  }
  root.append(article);
  for (const report of model.reports || [])
    root.append(actionLink(report, actions));
  notes(root, model);
  return root;
}
function calendar(model, actions) {
  const root = sectionRoot("calendar");
  if (model.classes?.length > 1) {
    const label = el("label", "Клас"),
      select = el("select");
    select.setAttribute("aria-label", "Клас календаря");
    for (const c of model.classes) {
      const o = el("option", c.name);
      o.value = c.id;
      o.selected = c.id === model.selectedClassId;
      select.append(o);
    }
    select.addEventListener("change", () =>
      actions.calendarClass(select.value),
    );
    label.append(select);
    label.append(choice(select));
    root.append(label);
  }
  const events = (model.events || [])
    .filter((e) => safeDate(e.start))
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
  let month = todayISO().slice(0, 7),
    chosen = todayISO();
  const toolbar = el("div", undefined, "other-month-toolbar"),
    prev = button("", () => move(-1), "icon-button"),
    next = button("", () => move(1), "icon-button"),
    title = el("strong");
  prev.append(icon("back"));
  prev.setAttribute("aria-label", "Попередній місяць");
  next.append(icon("next"));
  next.setAttribute("aria-label", "Наступний місяць");
  toolbar.append(prev, title, next);
  const viewport = el("div", undefined, "week-viewport other-month-viewport"),
    track = el("div", undefined, "week-track"),
    agenda = el("div", undefined, "other-agenda"),
    search = el("input");
  search.type = "search";
  search.placeholder = "Пошук події";
  search.setAttribute("aria-label", "Пошук події");
  viewport.append(track);
  root.append(toolbar, viewport, search, agenda);
  const bounds = new Map(
    events.map((event) => {
      const start = safeDate(event.start),
        end = safeDate(event.end) || start;
      let last = end;
      if (
        event.isFullDay &&
        end !== start &&
        (!String(event.end).includes("T") ||
          /T00:00(?::00)?$/.test(String(event.end)))
      ) {
        const d = new Date(end + "T12:00:00Z");
        d.setUTCDate(d.getUTCDate() - 1);
        last = d.toISOString().slice(0, 10);
      }
      return [event, { start, last }];
    }),
  );
  const covers = (event, date) => {
    const range = bounds.get(event);
    return range.start <= date && date <= range.last;
  };
  const drawAgenda = () => {
    agenda.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase("uk-UA");
    const items = events.filter((e) =>
      query
        ? String(e.subject || "")
            .toLocaleLowerCase("uk-UA")
            .includes(query)
        : covers(e, chosen),
    );
    agenda.append(
      el(
        "h2",
        query ? "Результати пошуку" : dateLabel(chosen),
        "other-date-heading",
      ),
    );
    for (const event of items) agenda.append(eventCard(event, actions));
    if (!items.length) {
      agenda.append(
        empty(
          !events.length && model.events?.length
            ? "Не вдалося прочитати дати подій. Онови календар."
            : query
              ? "Подій не знайдено"
              : "На цей день подій немає",
        ),
      );
      const nearest =
        events.find((e) => safeDate(e.start) > chosen) || events.at(-1);
      if (!query && nearest)
        agenda.append(
          button(
            (safeDate(nearest.start) > chosen
              ? "Найближча подія · "
              : "Остання подія · ") + shortDate(nearest.start),
            () => {
              chosen = safeDate(nearest.start);
              month = chosen.slice(0, 7);
              draw();
            },
            "other-more",
          ),
        );
    }
  };
  const monthAt = (key, delta) => {
    const d = new Date(key + "-01T12:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + delta);
    return d.toISOString().slice(0, 7);
  };
  const monthViews = new Map();
  const makeMonth = (page) => {
    const key = page.date.slice(0, 7);
    if (monthViews.has(key)) {
      const grid = monthViews.get(key);
      for (const b of grid.querySelectorAll(".other-month-day")) {
        b.classList.toggle("selected", b.dataset.day === chosen);
        b.classList.toggle("today", b.dataset.day === todayISO());
        b.setAttribute("aria-pressed", String(b.dataset.day === chosen));
      }
      return grid;
    }
    const grid = el("div", undefined, "other-month");
    for (const d of ["пн", "вт", "ср", "чт", "пт", "сб", "нд"])
      grid.append(el("span", d, "other-month-weekday"));
    const start = new Date(key + "-01T12:00:00Z"),
      offset = (start.getUTCDay() + 6) % 7,
      total = new Date(
        Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
      ).getUTCDate();
    for (let i = 0; i < offset; i++) grid.append(el("span"));
    for (let day = 1; day <= total; day++) {
      const iso = key + "-" + String(day).padStart(2, "0"),
        b = button(
          "",
          () => {
            chosen = iso;
            draw();
          },
          "date-button other-month-day",
        ),
        items = events.filter((e) => covers(e, iso));
      b.dataset.day = iso;
      b.append(el("span", String(day), "other-month-number"));
      b.classList.toggle("selected", chosen === iso);
      b.classList.toggle("today", todayISO() === iso);
      b.setAttribute("aria-pressed", String(chosen === iso));
      b.setAttribute(
        "aria-label",
        dateLabel(iso) +
          (items.length
            ? " · " + items.map((e) => e.subject || "Подія").join(" · ")
            : ""),
      );
      if (items.length) b.classList.add("has-events");
      if (items.length > 1) b.classList.add("has-multiple-events");
      if (items.some((e) => calendarEventTone(e) === "birthday"))
        b.classList.add("event-birthday");
      const range =
        items.find((e) => e.isHoliday === true) ||
        items.find(
          (e) => e.isFullDay && bounds.get(e).last > bounds.get(e).start,
        );
      if (range) {
        b.classList.add(
          "event-range",
          calendarEventTone(range) === "holiday"
            ? "range-holiday"
            : "range-event",
        );
        const previous = new Date(iso + "T12:00:00Z"),
          next = new Date(previous);
        previous.setUTCDate(previous.getUTCDate() - 1);
        next.setUTCDate(next.getUTCDate() + 1);
        if (
          (offset + day - 1) % 7 === 0 ||
          !covers(range, previous.toISOString().slice(0, 10))
        )
          b.classList.add("range-start");
        if (
          (offset + day - 1) % 7 === 6 ||
          !covers(range, next.toISOString().slice(0, 10))
        )
          b.classList.add("range-end");
      }
      grid.append(b);
    }
    for (let i = offset + total; i < 42; i++) grid.append(el("span"));
    monthViews.set(key, grid);
    while (monthViews.size > 18)
      monthViews.delete(monthViews.keys().next().value);
    return grid;
  };
  const pager = bindWeekPager(viewport, track, {
    render: makeMonth,
    commit: (page) => {
      month = page.date.slice(0, 7);
      chosen = month + "-01";
      draw();
    },
  });
  root.mountCalendar = ({ remounted = false } = {}) =>
    pager.layout({ remounted });
  const draw = () => {
    title.textContent = new Intl.DateTimeFormat("uk-UA", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(month + "-01T12:00:00Z"));
    pager.update({
      current: month + "-01",
      pages: Array.from({ length: 9 }, (_, i) => ({
        date: monthAt(month, i - 4) + "-01",
      })),
    });
    drawAgenda();
  };
  function move(delta) {
    const target = monthAt(month, delta) + "-01";
    if (
      pager.goTo?.(target, {
        behavior: root.ownerDocument.defaultView.matchMedia?.(
          "(prefers-reduced-motion: reduce)",
        ).matches
          ? "instant"
          : "smooth",
      })
    ) {
      return;
    }
    month = target.slice(0, 7);
    chosen = month + "-01";
    draw();
  }
  search.addEventListener("input", drawAgenda);
  draw();
  root.ownerDocument.defaultView.requestAnimationFrame(() =>
    root.mountCalendar(),
  );
  return root;
}
export function calendarEventTone(event) {
  if (event.isHoliday === true || /канікул/i.test(event.subject || ""))
    return "holiday";
  if (
    /^(?:д\.?\s*н\.?\s|день народження|birthday\b)/i.test(event.subject || "")
  )
    return "birthday";
  return "event";
}
function eventCard(item, actions) {
  const card = el(
    "article",
    undefined,
    "other-event calendar-tone-" + calendarEventTone(item),
  );
  card.append(el("h3", item.subject || "Подія"));
  let timing = shortDate(item.start);
  if (!item.isFullDay && schoolTime(item.start))
    timing += " · " + schoolTime(item.start);
  if (item.end && !item.isFullDay)
    timing += schoolTime(item.end) ? " — " + schoolTime(item.end) : "";
  if (
    item.isFullDay &&
    safeDate(item.end) &&
    safeDate(item.end) !== safeDate(item.start)
  ) {
    const end = new Date(safeDate(item.end) + "T12:00:00Z");
    if (
      !String(item.end).includes("T") ||
      /T00:00(?::00)?$/.test(String(item.end))
    )
      end.setUTCDate(end.getUTCDate() - 1);
    const last = end.toISOString().slice(0, 10);
    if (last !== safeDate(item.start)) timing += " — " + shortDate(last);
  }
  card.append(el("small", timing, "muted"));
  if (item.topic) card.append(el("p", item.topic));
  if (item.groupName) card.append(el("small", item.groupName, "muted"));
  if (item.place) card.append(el("p", item.place));
  if (item.noteDocument) card.append(preview(item.noteDocument, actions));
  if (item.isCanceled || item.isDeleted)
    card.append(
      el(
        "strong",
        item.isDeleted ? "Видалено у School Today" : "Скасовано",
        "other-state",
      ),
    );
  if (item.detailsResourceId)
    card.append(
      actionLink({ id: item.detailsResourceId }, actions, "Матеріали уроку"),
    );
  if (item.tasksResourceId)
    card.append(
      actionLink({ id: item.tasksResourceId }, actions, "Завдання події"),
    );
  if (item.videoConferenceLink) {
    try {
      const u = new URL(item.videoConferenceLink);
      if (["http:", "https:"].includes(u.protocol)) {
        const a = el("a", "Приєднатися до зустрічі", "other-link");
        a.href = u.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        card.append(a);
      }
    } catch {}
  }
  return card;
}
function timetable(model, actions) {
  const root = sectionRoot("timetable"),
    bar = el("div", undefined, "other-week-toolbar"),
    input = el("input");
  input.type = "date";
  input.value = safeDate(model.weekStart) || todayISO();
  input.setAttribute("aria-label", "Тиждень розкладу");
  const start = new Date(input.value + "T12:00:00Z");
  for (const [delta, name, ico] of [
    [-7, "Попередній тиждень", "back"],
    [7, "Наступний тиждень", "next"],
  ]) {
    const b = button(
      "",
      () => {
        const d = new Date(start);
        d.setUTCDate(d.getUTCDate() + delta);
        actions.week(d.toISOString().slice(0, 10));
      },
      "icon-button",
    );
    b.append(icon(ico));
    b.setAttribute("aria-label", name);
    bar.append(b);
  }
  bar.insertBefore(input, bar.lastChild);
  input.addEventListener(
    "change",
    () => input.value && actions.week(input.value),
  );
  root.append(bar);
  const grouped = new Map();
  for (const item of model.events || []) {
    const date = safeDate(item.start);
    if (!date) continue;
    if (!grouped.has(date)) grouped.set(date, []);
    grouped.get(date).push(item);
  }
  for (const [date, items] of [...grouped].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    root.append(
      el("h2", weekday(date) + " · " + dateLabel(date), "other-date-heading"),
    );
    const list = el("div", undefined, "other-agenda");
    for (const item of items.sort((a, b) =>
      String(a.start).localeCompare(String(b.start)),
    ))
      list.append(eventCard(item, actions));
    root.append(list);
  }
  if (!grouped.size)
    root.append(
      empty(
        model.events?.length
          ? "Не вдалося прочитати дати розкладу. Онови дані."
          : "На цей тиждень занять немає",
      ),
    );
  return root;
}
function messages(model, actions, options) {
  return renderMessenger(model, actions, options, {
    preview,
    empty,
    formNodes,
    disclosure,
  });
}

function ebooks(model, actions) {
  const root = sectionRoot("ebooks"),
    search = el("input"),
    selected = new Map(),
    catalog = el("div", undefined, "other-books"),
    count = el("span", undefined, "muted other-count");
  search.type = "search";
  search.placeholder = "Назва, автор або предмет";
  search.setAttribute("aria-label", "Пошук у каталозі");
  const groups = el("div", undefined, "other-book-filters");
  for (const group of model.filters || []) {
    const values = new Set();
    selected.set(group.name, values);
    const content = el("div", undefined, "other-check-list");
    for (const option of group.options) {
      const label = el("label"),
        input = el("input");
      input.type = "checkbox";
      input.addEventListener("change", () => {
        if (input.checked) values.add(option.value);
        else values.delete(option.value);
        draw();
      });
      label.append(input, el("span", option.label));
      content.append(label);
    }
    groups.append(disclosure(group.label, content));
  }
  root.append(search, disclosure("Фільтри каталогу", groups), count, catalog);
  let limit = 20;
  const prepared = new Map();
  const more = button(
    "Показати ще",
    () => {
      limit += 20;
      draw();
    },
    "other-more",
  );
  root.append(more);
  const draw = () => {
    const query = search.value.trim().toLocaleLowerCase("uk-UA"),
      items = model.items.filter(
        (item) =>
          item.text.toLocaleLowerCase("uk-UA").includes(query) &&
          ![...selected].some(
            ([name, values]) =>
              values.size && !item.categories[name]?.some((v) => values.has(v)),
          ),
      );
    count.textContent = items.length + " із " + model.items.length;
    catalog.replaceChildren();
    for (const item of items.slice(0, limit)) {
      if (!prepared.has(item)) {
        const card = el("article", undefined, "other-book");
        card.append(
          render(
            item.content,
            {
              ...actions,
              attachment: (file) => {
                const node = actions.attachment({
                  ...file,
                  openFeedback: true,
                });
                node.dataset.bookMedia = file.mediaType || "file";
                return node;
              },
            },
            {
              tableExport: false,
              fileAttachments: !!actions.attachment,
              imageEager: prepared.size < 2,
              imageThumbnail: true,
            },
          ),
        );
        for (const label of card.querySelectorAll(
          '[data-book-media="pdf"] .homework-file-label',
        ))
          label.textContent = "Відкрити";
        if (
          card.animate &&
          !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        )
          card.animate(
            [
              { opacity: 0, transform: "translateY(3px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            { duration: 160, easing: "ease-out" },
          );
        prepared.set(item, card);
      }
      catalog.append(prepared.get(item));
    }
    if (!items.length)
      catalog.append(
        empty("Матеріалів не знайдено", "Спробуй змінити пошук або фільтри."),
      );
    more.hidden = items.length <= limit;
  };
  search.addEventListener("input", () => {
    limit = 20;
    draw();
  });
  draw();
  for (const details of root.querySelectorAll("details")) {
    let desired = details.open,
      animation;
    details.querySelector("summary").addEventListener("click", (event) => {
      event.preventDefault();
      desired = !desired;
      if (
        !details.animate ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        details.open = desired;
        return;
      }
      const start = details.getBoundingClientRect().height;
      animation?.cancel();
      details.open = true;
      const end = desired
        ? details.scrollHeight
        : details.querySelector("summary").getBoundingClientRect().height;
      details.style.overflow = "hidden";
      animation = details.animate(
        [{ height: start + "px" }, { height: end + "px" }],
        { duration: 180, easing: "ease-out", fill: "forwards" },
      );
      const currentAnimation = animation;
      currentAnimation.onfinish = () => {
        if (animation !== currentAnimation) return;
        details.open = desired;
        currentAnimation.cancel();
        details.style.overflow = "";
      };
    });
  }
  return root;
}
function notifications(model, actions) {
  const root = sectionRoot("notifications"),
    toolbar = el("div", undefined, "other-toolbar");
  if (model.markAllReadActionId)
    toolbar.append(
      button(
        "Прочитати всі",
        () =>
          actions.preview(
            model.markAllReadActionId,
            {},
            [],
            {},
            {
              apply: (result) => {
                if (!result.completed || !root.isConnected) return false;
                for (const item of model.items || []) item.isNew = false;
                for (const card of root.querySelectorAll(
                  ".other-notification.unread",
                ))
                  card.classList.remove("unread");
                return true;
              },
            },
          ),
        "other-link",
      ),
    );
  if (model.historyResourceId)
    toolbar.append(
      actionLink({ id: model.historyResourceId }, actions, "Історія"),
    );
  root.append(toolbar);
  for (const item of model.items || []) {
    const card = el(
      "article",
      undefined,
      "other-notification" + (item.isNew ? " unread" : ""),
    );
    card.append(
      el("h3", item.header || "Сповіщення"),
      el("p", item.text || ""),
    );
    if (item.timestamp) {
      const date = new Date(item.timestamp);
      card.append(
        el(
          "small",
          Number.isNaN(+date)
            ? String(item.timestamp)
            : date.toLocaleString("uk-UA", { timeZone: "Europe/Kiev" }),
          "muted",
        ),
      );
    }
    if (item.resourceId)
      card.append(actionLink({ id: item.resourceId }, actions, "Відкрити"));
    root.append(card);
  }
  if (!model.items?.length) root.append(empty("Нових сповіщень немає"));
  if (model.moreResourceId)
    root.append(
      actionLink({ id: model.moreResourceId }, actions, "Попередні сповіщення"),
    );
  return root;
}
function workshops(model) {
  const root = sectionRoot("workshops"),
    days = [
      "Неділя",
      "Понеділок",
      "Вівторок",
      "Середа",
      "Четвер",
      "П’ятниця",
      "Субота",
    ];
  for (const slot of model.data?.workshopSelects || []) {
    root.append(
      el(
        "h2",
        (days[slot.dayOfWeek] || "День") +
          " · " +
          String(slot.startTime || "") +
          " — " +
          String(slot.endTime || ""),
        "other-date-heading",
      ),
    );
    for (const w of slot.workshops || []) {
      const card = el("article", undefined, "other-record");
      card.append(el("h3", w.workshopName || "Гурток"));
      if (w.isSelected) card.append(el("strong", "Обрано", "other-state"));
      if (w.maximumPlaces !== undefined)
        card.append(
          el("p", "Місця: " + (w.takenPlaces ?? "—") + " / " + w.maximumPlaces),
        );
      if (w.membershipPlans?.length) {
        const plans = el("div", undefined, "other-fields");
        for (const p of w.membershipPlans)
          plans.append(
            el(
              "p",
              typeof p === "string"
                ? p
                : Object.entries(p)
                    .filter(
                      ([k, v]) =>
                        /name|title|price|cost|currency/i.test(k) &&
                        ["string", "number"].includes(typeof v),
                    )
                    .map(([, v]) => String(v))
                    .join(" · "),
            ),
          );
        card.append(disclosure("Умови участі", plans));
      }
      root.append(card);
    }
  }
  if (!model.data?.workshopSelects?.length)
    root.append(empty("Доступних гуртків поки немає"));
  if (model.data?.isEditable) {
    root.append(
      el(
        "p",
        "Запис і скасування участі потребують підтвердження в School Today. Тут доступний перегляд розкладу та місць.",
        "other-note",
      ),
    );
    root.append(sourceLink("workshops"));
  }
  return root;
}
function records(model) {
  const root = sectionRoot("records");
  const labels = {
    title: "\u041d\u0430\u0437\u0432\u0430",
    name: "\u041d\u0430\u0437\u0432\u0430",
    description: "\u041e\u043f\u0438\u0441",
    date: "\u0414\u0430\u0442\u0430",
    status: "\u0421\u0442\u0430\u0442\u0443\u0441",
    text: "\u0422\u0435\u043a\u0441\u0442",
    isCompleted: "\u0412\u0438\u043a\u043e\u043d\u0430\u043d\u043e",
    tasks: "\u0417\u0430\u0432\u0434\u0430\u043d\u043d\u044f",
    items: "\u0417\u0430\u043f\u0438\u0441\u0438",
  };
  const valueView = (value, depth = 0) => {
    if (depth > 5)
      return el(
        "p",
        "\u0412\u043a\u043b\u0430\u0434\u0435\u043d\u0456 \u0434\u0430\u043d\u0456 \u043f\u043e\u0442\u0440\u0435\u0431\u0443\u044e\u0442\u044c \u043f\u0435\u0440\u0435\u0433\u043b\u044f\u0434\u0443 \u0432 School Today.",
      );
    if (Array.isArray(value)) {
      const list = el("div", undefined, "other-fields");
      for (const item of value.slice(0, 100))
        list.append(valueView(item, depth + 1));
      return list;
    }
    if (value && typeof value === "object") {
      const list = el("dl", undefined, "other-fields");
      for (const [key, item] of Object.entries(value)) {
        if (/id$|token|password|secret|cookie/i.test(key) || item == null)
          continue;
        const field = el("div", undefined, "other-field");
        field.append(
          el("dt", labels[key] || key, "other-field-label"),
          valueView(item, depth + 1),
        );
        list.append(field);
      }
      return list;
    }
    return el(
      "p",
      typeof value === "boolean"
        ? value
          ? "\u0422\u0430\u043a"
          : "\u041d\u0456"
        : String(value ?? "\u2014"),
    );
  };
  const items = Array.isArray(model.data)
    ? model.data
    : model.data == null
      ? []
      : [model.data];
  for (const item of items.slice(0, 100)) {
    const view = valueView(item);
    if (view.textContent) {
      const card = el("article", undefined, "other-record");
      card.append(view);
      root.append(card);
    }
  }
  if (!root.children.length)
    root.append(
      empty(
        items.length
          ? "\u0426\u0435\u0439 \u0444\u043e\u0440\u043c\u0430\u0442 \u0434\u0430\u043d\u0438\u0445 \u0449\u0435 \u043f\u043e\u0442\u0440\u0435\u0431\u0443\u0454 \u0430\u0434\u0430\u043f\u0442\u0430\u0446\u0456\u0457"
          : "\u0417\u0430\u043f\u0438\u0441\u0456\u0432 \u043d\u0435\u043c\u0430\u0454",
      ),
    );
  return root;
}
export function renderOtherSection(model, actions, options = {}) {
  if (model.kind === "report-progress") {
    const root = sectionRoot("report-progress"),
      status = el("p", model.status || "School Today готує документ…", "muted"),
      progress = el("progress");
    progress.setAttribute("aria-label", "Формування звіту");
    root.append(
      el("h2", model.title || "Звіт", "other-thread-title"),
      progress,
      status,
    );
    let running = false,
      value = model,
      tries = 0;
    root.mountReport = async () => {
      if (running || !root.isConnected || value.file) return;
      running = true;
      try {
        while (root.isConnected && value.nextId && tries++ < 40) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          if (!root.isConnected) break;
          value = await actions.readResource(value.nextId, { fresh: true });
          status.textContent = value.status || "School Today готує документ…";
          if (Number.isFinite(value.percentage)) {
            progress.max = 100;
            progress.value = value.percentage;
          }
          if (value.file) {
            root.replaceChildren(
              el("h2", "Документ готовий", "other-thread-title"),
              actions.attachment(value.file),
            );
            break;
          }
        }
        if (tries >= 40 && !value.file)
          status.textContent =
            "Формування займає більше часу. Спробуй оновити цей екран пізніше.";
      } catch {
        status.textContent =
          "Не вдалося отримати звіт. School Today міг відхилити формування або сеанс завершився. Спробуй оновити.";
      } finally {
        running = false;
      }
    };
    if (value.file) root.replaceChildren(actions.attachment(value.file));
    requestAnimationFrame(() => root.mountReport());
    return root;
  }
  if (model.kind === "course") {
    return courseContent(model, actions);
  }
  if (model.kind === "collection" && model.section === "timesheet")
    return renderReports(model, actions, options, { docText, empty });
  if (model.kind === "collection" && model.section === "courses")
    return courses(model, actions);
  if (model.kind === "collection") return collection(model, actions);
  if (model.kind === "other-document") return reader(model, actions);
  if (model.kind === "calendar") return calendar(model, actions);
  if (model.kind === "timetable") return timetable(model, actions);
  if (model.kind === "messages") return messages(model, actions, options);
  if (model.kind === "ebooks") return ebooks(model, actions);
  if (model.kind === "notifications") return notifications(model, actions);
  if (model.kind === "workshops") return workshops(model, actions);
  if (model.kind === "records") return records(model, actions);
  if (
    model.kind === "document" &&
    (options.primary === "other" ||
      options.type === "section" ||
      options.type === "resource")
  )
    return reader({ section: options.id, content: model }, actions);
  return null;
}
