import { el, button, icon, initials } from "./ui.js";
import { motion } from "./experience.js";

const normalized = (value) =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim();
export function profileFields(model, accountClass) {
  const identity = [model.name, model.className || accountClass, model.school]
    .map(normalized)
    .filter(Boolean);
  const seen = new Set(),
    fields = [];
  for (const field of [
    ...(model.fields || []),
    ...(model.role ? [{ label: "Роль", value: model.role }] : []),
  ]) {
    const label = normalized(field.label).replace(/:$/, ""),
      value = normalized(field.value);
    if (
      !label ||
      !value ||
      /^(?:не вказано|не задано|немає даних|undefined|null|\[email.?protected\]|[—–-])$/i.test(
        value,
      ) ||
      /token|password|secret|^id$|пароль/i.test(label)
    )
      continue;
    if (identity.includes(value)) continue;
    if (
      /паралель/i.test(label) &&
      value === (model.className || accountClass || "").match(/^\d+/)?.[0]
    )
      continue;
    if (
      /e-?mail|пошта/i.test(label) &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    )
      continue;
    const key = label.toLocaleLowerCase("uk-UA") + ":" + value;
    if (seen.has(key)) continue;
    seen.add(key);
    fields.push({ label, value });
  }
  return fields;
}

export function renderProfileContacts(model, actions, { title = true } = {}) {
  const root = el("div", undefined, "profile-contacts");
  if (title) root.append(el("h2", model.title));
  if (!model.people?.length) {
    root.append(
      el(
        "p",
        "У цьому розділі поки немає даних.",
        "muted profile-contact-empty",
      ),
    );
    return root;
  }
  const list = el("div", undefined, "profile-contact-list");
  list.setAttribute("role", "list");
  const group = model.teacherPhotos
    ? "teachers"
    : model.classmatePhotos
      ? "classmates"
      : null;
  const photos = new Map();
  const observer =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries)
              if (entry.isIntersecting) {
                observer.unobserve(entry.target);
                photos.get(entry.target)?.();
                photos.delete(entry.target);
              }
          },
          { rootMargin: "100px" },
        )
      : null;
  if (model.people.length >= 7) {
    const search = el("input", undefined, "directory-search");
    search.type = "search";
    search.placeholder = "Пошук за іменем або описом";
    search.setAttribute("aria-label", "Пошук контактів");
    const empty = el("p", "Нікого не знайдено", "muted profile-contact-empty");
    empty.setAttribute("role", "status");
    empty.hidden = true;
    const normal = (text) =>
      normalized(text).toLocaleLowerCase("uk-UA").replace(/[’ʼ]/g, "'");
    search.addEventListener("input", () => {
      const words = normal(search.value).split(" ");
      let found = 0;
      for (const row of list.children) {
        row.hidden = !words.every((word) =>
          normal(row.querySelector("div").textContent).includes(word),
        );
        if (!row.hidden) found++;
      }
      empty.hidden = !!found;
    });
    root.append(search, empty);
  }
  for (const person of model.people) {
    const row = el("div", undefined, "profile-contact"),
      copy = el("div");
    row.setAttribute("role", "listitem");
    copy.append(el("strong", person.name));
    if (person.description) copy.append(el("p", person.description, "muted"));
    const portrait = el("span", initials(person.name), "contact-monogram");
    portrait.setAttribute("aria-hidden", "true");
    row.append(portrait, copy);
    if (person.avatar?.id && actions.image) {
      const load = async () => {
        try {
          const src = await actions.image(person.avatar.id, person.avatar, {
            thumbnail: true,
          });
          if (!src) return;
          const img = el("img");
          img.alt = "";
          img.onload = () => portrait.replaceChildren(img);
          img.src = src;
        } catch {
          /* Initials remain visible for unavailable photos. */
        }
      };
      if (observer) {
        photos.set(portrait, load);
        observer.observe(portrait);
      } else load();
    }
    if (person.message?.id || (group && actions.contactConversation)) {
      const write = button(
        "",
        () =>
          group && actions.contactConversation
            ? actions.contactConversation(person, group, write, model.people)
            : actions.resource(person.message.id),
        "icon-button profile-contact-message",
      );
      write.setAttribute("aria-label", "Написати: " + person.name);
      write.append(icon("message"));
      row.append(write);
    }
    list.append(row);
  }
  root.append(list);
  return root;
}

function profileRow(label, glyph, handler, tone = "blue") {
  const row = button("", handler, "menu-row profile-row");
  const symbol = el("span", undefined, "account-symbol");
  symbol.dataset.tone = tone;
  symbol.append(icon(glyph));
  row.append(symbol, el("span", label), icon("next"));
  return row;
}

export function renderProfile(model, actions, { session, accountClass } = {}) {
  const root = el("div", undefined, "profile-view");
  const master = el("div", undefined, "account-index");
  const detail = el("section", undefined, "account-detail");
  const card = el("section", undefined, "profile-identity");
  const photo = profilePhotoControls(root, model, actions);
  const avatar = el("span", initials(model.name), "avatar avatar-letter");
  avatar.setAttribute("aria-hidden", "true");
  card.append(avatar);
  if (model.avatar && actions.image) {
    const image = el("img");
    image.alt = "";
    image.className = "avatar";
    image.onload = () => {
      const view = button(
        "",
        () => photo.view(view, image),
        "profile-avatar-button",
      );
      view.setAttribute("aria-label", "Переглянути фото профілю");
      view.append(image);
      avatar.replaceWith(view);
    };
    actions
      .image(model.avatar)
      .then((url) => {
        if (url) image.src = url;
      })
      .catch(() => {});
  }
  const copy = el("div");
  copy.append(el("h2", model.name || "Профіль"));
  const group = model.className || accountClass;
  if (group) copy.append(el("span", group, "class-label"));
  if (model.photo) {
    const edit = button("Змінити фото", photo.choose, "account-photo-edit");
    edit.prepend(icon("edit"));
    copy.append(edit);
  }
  card.append(copy);
  const directory = el("nav", undefined, "menu-list account-directory");
  directory.setAttribute("aria-label", "Мій профіль");
  const tools = el("div", undefined, "menu-list account-tools");
  tools.append(
    profileRow(
      "Налаштування SchoolToday+",
      "sliders",
      () => actions.settings("settings"),
      "violet",
    ),
  );
  if (["owner", "admin"].includes(session?.admin?.role))
    tools.append(profileRow("Адмінпанель", "shield", () => actions.admin()));
  if (session?.authenticated)
    tools.append(
      profileRow(
        "Лабораторія",
        "laboratory",
        () => actions.laboratory(),
        "mint",
      ),
    );
  const exit = button(
    "Вийти з SchoolToday+",
    () => actions.logout(),
    "account-logout danger-text",
  );
  exit.prepend(icon("signOut"));
  master.append(
    card,
    directory,
    el("h3", "Застосунок", "group-title"),
    tools,
    exit,
  );
  root.append(master, detail);
  const fields = profileFields(model, accountClass);
  if (model.school) fields.unshift({ label: "Школа", value: model.school });
  const modules = model.information || [];
  const pages = new Map();
  function info() {
    const pane = el("div");
    if (fields.length) {
      const list = el("dl", undefined, "profile-info-fields");
      for (const field of fields) {
        const row = el("div");
        row.append(el("dt", field.label), el("dd", field.value));
        list.append(row);
      }
      pane.append(list);
    }
    const account = el("div", undefined, "menu-list account-tools");
    const status = el("div", undefined, "setting-row");
    status.append(
      el("span", "Збереження сесії"),
      el(
        "span",
        session?.remember ? "Увімкнено" : "На цей вхід",
        "setting-value",
      ),
    );
    account.append(status);
    if (session?.authenticated)
      account.append(
        profileRow(
          "Активні сеанси",
          "devices",
          () => actions.settings("settings-sessions"),
          "mint",
        ),
      );
    pane.append(el("h3", "Вхід та пристрої", "group-title"), account);
    return pane;
  }
  function contacts(module) {
    const content = el("div", undefined, "profile-contact-content");
    const load = async (fresh = false) => {
      if (content.hasAttribute("aria-busy")) return;
      content.setAttribute("aria-busy", "true");
      const status = el("p", "Завантаження…", "muted");
      status.setAttribute("role", "status");
      content.replaceChildren(status);
      try {
        const value = await actions.readResource(module.id, { fresh });
        if (value?.kind !== "profile-contacts")
          throw Error("unexpected-profile-information");
        content.replaceChildren(
          renderProfileContacts(value, actions, { title: false }),
        );
        if (content.isConnected) motion(content, { kind: "settle" });
      } catch {
        const error = el("p", "Не вдалося отримати інформацію.", "muted");
        error.setAttribute("role", "alert");
        content.replaceChildren(
          error,
          button("Спробувати ще", () => load(true), "text-button"),
        );
      } finally {
        content.removeAttribute("aria-busy");
      }
    };
    load();
    return content;
  }
  for (const [index, module] of [null, ...modules].entries()) {
    const key = module?.id || "info",
      label = module?.label || "Особиста інформація";
    const [art, tone] = !module
      ? ["profile", "blue"]
      : /вчител/i.test(label)
        ? ["course", "violet"]
        : /батьк/i.test(label)
          ? ["heart", "rose"]
          : ["group", "mint"];
    const row = profileRow(
      label,
      art,
      () => {
        if (actions.localView) actions.localView(root, key);
        else root.restoreLocalView(key, true);
      },
      tone,
    );
    directory.append(row);
    pages.set(key, {
      row,
      label,
      build: module ? () => contacts(module) : info,
      index,
    });
  }
  let active;
  root.restoreLocalView = (view, animate = false) => {
    const page = pages.get(view) || pages.get("info");
    const previous = active;
    const nested = pages.has(view);
    const changed = root.classList.contains("account-open") !== nested;
    root.classList.toggle("account-open", nested);
    if (page !== active) {
      active?.row.removeAttribute("aria-current");
      active = page;
      page.row.setAttribute("aria-current", "page");
      page.content ??= page.build();
      detail.replaceChildren(el("h2", page.label), page.content);
      detail.scrollTop = 0;
    }
    const wide = document.documentElement.classList.contains("wide-workspace");
    if (animate && (page !== previous || changed)) {
      motion(wide || nested ? detail : master, {
        direction: wide
          ? Math.sign(page.index - (previous?.index || 0))
          : nested
            ? 1
            : -1,
      });
    }
  };
  root.restoreLocalView();
  return root;
}
function photoForms(nodes) {
  return (nodes || []).flatMap((node) =>
    node.type === "form" && node.method === "POST"
      ? [node]
      : photoForms(node.children),
  );
}

export function profilePhotoControls(root, model, actions) {
  const picker = el("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.hidden = true;
  const choose = () => picker.click();
  let viewer;
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (!file || !root.isConnected) return;
    viewer?.close();
    editProfilePhoto(root, model, actions, file);
  });
  if (model.photo) root.append(picker);
  return {
    choose,
    view(origin, image) {
      const file = {
        id: model.avatar,
        mediaType: "image",
        label: "Фото профілю",
      };
      const controls = [];
      if (model.photo) controls.push(button("Змінити", choose, "text-button"));
      viewer = actions.viewImage?.(file, [file], {
        origin,
        preview: image.src,
        label: "Фото профілю",
        controls,
      });
      const open = viewer;
      if (!open || !model.photo) return;
      actions
        .readResource(model.photo.id, { fresh: true })
        .then((data) => {
          if (!open.open || !root.isConnected) return;
          const deletion = photoForms(data.tree).find(
            (form) =>
              !form.fields.length &&
              form.buttons.some((b) => b.label === "Видалити фото профілю"),
          );
          if (!deletion) return;
          const remove = button(
            "Видалити",
            () => {
              open.close();
              actions.preview(deletion.id, {}, [], deletion.buttons[0]);
            },
            "text-button profile-photo-remove",
          );
          open
            .querySelector(".attachment-viewer-header button:last-child")
            ?.before(remove);
        })
        .catch(() => {});
    },
  };
}

function editProfilePhoto(root, model, actions, file) {
  if (root.querySelector(".profile-photo-sheet")) return;
  const dialog = el("dialog", undefined, "profile-photo-sheet");
  dialog.setAttribute("aria-label", "Обрізати фото профілю");
  const status = el("p", "Завантаження…", "muted settings-note");
  status.setAttribute("role", "status");
  const canvas = el("canvas");
  canvas.width = canvas.height = 512;
  canvas.className = "profile-photo-preview";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Попередній перегляд фото");
  canvas.tabIndex = 0;
  const context = canvas.getContext("2d");
  const crop = el("label", "Масштаб", "profile-photo-crop");
  const zoom = el("input");
  Object.assign(zoom, {
    type: "range",
    min: "1",
    max: "3",
    value: "1",
    step: "0.01",
  });
  zoom.addEventListener("input", draw);
  crop.append(zoom);
  let image,
    upload,
    x = 0.5,
    y = 0.5,
    drag;
  const clamp = (value) => Math.min(1, Math.max(0, value));
  const adjust = (dx, dy) => {
    x = clamp(x + dx);
    y = clamp(y + dy);
    draw();
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (!image) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const side = canvas.clientWidth || 1;
    adjust((drag.x - event.clientX) / side, (drag.y - event.clientY) / side);
    drag = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener("lostpointercapture", () => {
    drag = undefined;
  });
  canvas.addEventListener("keydown", (event) => {
    const directions = {
      ArrowLeft: [-0.05, 0],
      ArrowRight: [0.05, 0],
      ArrowUp: [0, -0.05],
      ArrowDown: [0, 0.05],
    };
    if (!directions[event.key]) return;
    event.preventDefault();
    adjust(...directions[event.key]);
  });

  function draw() {
    if (!image) return;
    const size =
      Math.min(image.naturalWidth, image.naturalHeight) / Number(zoom.value);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 512, 512);
    context.drawImage(
      image,
      (image.naturalWidth - size) * x,
      (image.naturalHeight - size) * y,
      size,
      size,
      0,
      0,
      512,
      512,
    );
  }
  const submit = button(
    "Зберегти фото",
    () => {
      if (!upload || !image) return;
      submit.disabled = true;
      canvas.toBlob(
        (blob) => {
          if (!dialog.open || !root.isConnected) return;
          if (!blob) {
            status.textContent = "Не вдалося підготувати фото.";
            submit.disabled = false;
            return;
          }
          dialog.close();
          actions.preview(
            upload.id,
            {},
            [
              {
                field: "croppedImage",
                file: new File([blob], "profile.jpg", { type: "image/jpeg" }),
              },
            ],
            upload.buttons[0],
          );
        },
        "image/jpeg",
        0.9,
      );
    },
    "primary-button",
  );
  const buttons = el("div", undefined, "dialog-actions");
  buttons.append(
    button("Скасувати", () => dialog.close(), "secondary-button"),
    submit,
  );
  submit.disabled = true;
  canvas.hidden = crop.hidden = true;
  dialog.append(el("h2", "Обрізати фото"), status, canvas, crop, buttons);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  root.append(dialog);
  dialog.showModal();
  if (!context || file.size > 25_000_000) {
    status.textContent = "Вибери зображення розміром до 25 МБ.";
    return;
  }
  const candidate = el("img");
  const imageUrl = URL.createObjectURL(file);
  candidate.src = imageUrl;
  Promise.all([
    candidate.decode().finally(() => URL.revokeObjectURL(imageUrl)),
    actions.readResource(model.photo.id, { fresh: true }),
  ])
    .then(([, data]) => {
      if (!dialog.open || !root.isConnected) return;
      upload = photoForms(data.tree).find((form) =>
        form.fields.some(
          (field) => field.type === "file" && field.name === "croppedImage",
        ),
      );
      if (!upload) {
        status.textContent = "School Today не надав форми для зміни фото.";
        return;
      }
      image = candidate;
      canvas.hidden = crop.hidden = false;
      submit.disabled = false;
      status.textContent = "Перетягни фото, щоб підібрати кадр.";
      draw();
    })
    .catch(() => {
      if (dialog.open)
        status.textContent =
          "Не вдалося відкрити фото або форму. Спробуй ще раз.";
    });
}
