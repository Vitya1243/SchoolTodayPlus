import { el, button, icon } from "./ui.js";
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
  for (const person of model.people) {
    const row = el("div", undefined, "profile-contact"),
      copy = el("div");
    row.setAttribute("role", "listitem");
    copy.append(el("strong", person.name));
    if (person.description) copy.append(el("p", person.description, "muted"));
    row.append(copy);
    if (person.message?.id) {
      const write = button(
        "",
        () => actions.resource(person.message.id),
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

export function profileInformation(model, actions, { accountClass } = {}) {
  const fields = profileFields(model, accountClass),
    modules = model.information || [];
  if (!fields.length && !modules.length) return null;
  const root = el("div", undefined, "profile-information");
  if (fields.length) {
    const list = el("dl", undefined, "profile-info-fields");
    for (const field of fields) {
      const row = el("div");
      row.append(el("dt", field.label), el("dd", field.value));
      list.append(row);
    }
    root.append(list);
  }
  for (const module of modules) {
    const group = el("details", undefined, "profile-contact-group"),
      summary = el("summary", module.label),
      content = el("div", undefined, "profile-contact-content");
    let loaded = false,
      pending = false;
    const load = async (fresh = false) => {
      if (pending) return;
      pending = true;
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
        loaded = true;
        if (group.open && group.isConnected) motion(content);
      } catch {
        const error = el(
          "p",
          "Не вдалося отримати інформацію. Спробуй ще раз, коли буде з’єднання.",
          "muted",
        );
        error.setAttribute("role", "alert");
        content.replaceChildren(
          error,
          button("Спробувати ще", () => load(true), "text-button"),
        );
      } finally {
        pending = false;
        content.removeAttribute("aria-busy");
      }
    };
    group.append(summary, content);
    group.addEventListener("toggle", () => {
      if (!group.open) return;
      if (!loaded) load();
      else motion(content);
    });
    root.append(group);
  }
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
