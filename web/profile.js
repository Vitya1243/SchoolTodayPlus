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

export function openProfilePhoto(root, model, actions) {
  if (root.querySelector(".profile-photo-sheet")) return;
  const dialog = el("dialog", undefined, "profile-photo-sheet");
  const heading = el("h2", "Фото профілю");
  dialog.setAttribute("aria-label", heading.textContent);
  const status = el("p", "Завантаження…", "muted settings-note");
  status.setAttribute("role", "status");
  const picker = el("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.hidden = true;
  const canvas = el("canvas");
  canvas.width = canvas.height = 512;
  canvas.className = "profile-photo-preview";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Попередній перегляд фото");
  const context = canvas.getContext("2d");
  const crop = el("div", undefined, "profile-photo-crop");
  const sliders = [
    ["Масштаб", "1", "3", "1"],
    ["Горизонталь", "0", "1", "0.5"],
    ["Вертикаль", "0", "1", "0.5"],
  ].map(([title, min, max, value]) => {
    const label = el("label", title);
    const input = el("input");
    input.type = "range";
    Object.assign(input, { min, max, value, step: "0.01" });
    input.addEventListener("input", draw);
    label.append(input);
    crop.append(label);
    return input;
  });
  let image,
    imageUrl,
    selection = 0,
    forms = [];
  const revokeImage = () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
  };
  dialog.addEventListener(
    "close",
    () => {
      selection++;
      revokeImage();
      dialog.remove();
    },
    { once: true },
  );

  function draw() {
    if (!image) return;
    const [zoom, x, y] = sliders.map((input) => Number(input.value));
    const size = Math.min(image.naturalWidth, image.naturalHeight) / zoom;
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
  const choose = button("Вибрати фото", () => picker.click(), "primary-button");
  const submit = button(
    "Продовжити",
    () => {
      const upload = forms.find((form) =>
        form.fields.some(
          (field) => field.type === "file" && field.name === "croppedImage",
        ),
      );
      if (!upload || !image || !dialog.isConnected) return;
      submit.disabled = true;
      const selected = selection;
      canvas.toBlob(
        (blob) => {
          if (!dialog.isConnected || selected !== selection) return;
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
  const remove = button(
    "Видалити поточне фото",
    () => {
      const deletion = forms.find(
        (form) =>
          form.buttons.some((b) => b.label === "Видалити фото профілю") &&
          !form.fields.length,
      );
      if (!deletion) return;
      dialog.close();
      actions.preview(deletion.id, {}, [], deletion.buttons[0]);
    },
    "secondary-button profile-photo-remove",
  );
  const controls = el("div", undefined, "dialog-actions");
  controls.append(
    button("Закрити", () => dialog.close(), "secondary-button"),
    choose,
    submit,
    remove,
  );
  canvas.hidden = crop.hidden = submit.hidden = remove.hidden = true;
  choose.disabled = true;
  dialog.append(heading, status, picker, canvas, crop, controls);
  root.append(dialog);
  dialog.showModal();
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (!file) return;
    const selected = ++selection;
    image = null;
    canvas.hidden = crop.hidden = submit.hidden = true;
    revokeImage();
    if (!context || file.size > 25_000_000) {
      status.textContent = "Вибери зображення розміром до 25 МБ.";
      return;
    }
    const candidate = el("img");
    candidate.onload = () => {
      if (selected !== selection || !dialog.isConnected) return;
      image = candidate;
      revokeImage();
      sliders.forEach((input, i) => {
        input.value = i ? "0.5" : "1";
      });
      canvas.hidden = crop.hidden = submit.hidden = false;
      submit.disabled = false;
      status.textContent = "Перевір обрізання перед збереженням.";
      draw();
    };
    candidate.onerror = () => {
      if (selected !== selection || !dialog.isConnected) return;
      revokeImage();
      status.textContent =
        "Це зображення не вдалося прочитати. Спробуй JPEG або PNG.";
    };
    imageUrl = URL.createObjectURL(file);
    candidate.src = imageUrl;
  });
  const collect = (nodes) =>
    (nodes || []).flatMap((n) =>
      n.type === "form" && n.method === "POST" ? [n] : collect(n.children),
    );
  actions
    .readResource(model.photo.id, { fresh: true })
    .then((data) => {
      if (!dialog.isConnected || !dialog.open) return;
      forms = collect(data.tree);
      choose.disabled = !forms.some((form) =>
        form.fields.some(
          (field) => field.type === "file" && field.name === "croppedImage",
        ),
      );
      remove.hidden = !forms.some(
        (form) =>
          form.buttons.some((b) => b.label === "Видалити фото профілю") &&
          !form.fields.length,
      );
      status.textContent =
        choose.disabled && remove.hidden
          ? "School Today не надав доступної форми для фото."
          : "";
    })
    .catch(() => {
      if (dialog.isConnected)
        status.textContent = "Не вдалося завантажити форму School Today.";
    });
}
