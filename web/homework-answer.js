import { el, icon, button, formNodes } from "./ui.js";

const textarea = (form) =>
  form.fields.find((f) => f.name === "HomeworkAnswer" && f.type === "textarea");
const savedFiles = (form) =>
  form.fields.find((f) => f.name === "RemovedFiles" && f.type === "select")
    ?.options || [];
const image = (file) => /^image\/(jpeg|png|webp|gif|avif)$/i.test(file.type);

function round(symbol, label, action) {
  const control = button("", action, "glass-control");
  control.setAttribute("aria-label", label);
  control.title = label;
  control.append(icon(symbol));
  delete control.dataset.read;
  return control;
}

function previewFile(file) {
  const dialog = el("dialog", undefined, "answer-preview");
  dialog.setAttribute("aria-label", file.name);
  const header = el("header");
  header.append(
    el("strong", file.name),
    round("close", "Закрити перегляд", () => dialog.close()),
  );
  dialog.append(header);
  const url = URL.createObjectURL(file);
  if (image(file) || /^(video|audio)\//.test(file.type)) {
    const media = el(image(file) ? "img" : file.type.split("/")[0]);
    media.alt = file.name;
    media.controls = true;
    media.src = url;
    dialog.append(media);
  } else if (file.type === "text/plain" || /\.txt$/i.test(file.name)) {
    const text = el("pre", "Завантаження…");
    dialog.append(text);
    file
      .slice(0, 64000)
      .text()
      .then(
        (value) => (text.textContent = value + (file.size > 64000 ? "…" : "")),
      )
      .catch(() => (text.textContent = "Перегляд недоступний"));
  }
  const save = el("a", "Завантажити файл");
  save.href = url;
  save.download = file.name;
  dialog.append(save);
  const close = () => dialog.close();
  dialog.addEventListener(
    "close",
    () => {
      window.removeEventListener("popstate", close);
      URL.revokeObjectURL(url);
      dialog.remove();
    },
    { once: true },
  );
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  window.addEventListener("popstate", close, { once: true });
  dialog.showModal();
}

// Prove a change against a fresh read. An accepted form alone is not a receipt.
export function answerMatches(before, model, values, uploads) {
  const forms = formNodes(model?.tree).filter(
    (f) => f.method === "POST" && textarea(f),
  );
  if (forms.length !== 1 || model.validationRejected) return false;
  const after = forms[0];
  const normal = (text) => String(text ?? "").replace(/\r\n?/g, "\n");
  if (normal(textarea(after).value) !== normal(values.HomeworkAnswer))
    return false;
  const removed = [values.RemovedFiles || []].flat();
  const existing = savedFiles(before);
  const current = savedFiles(after);
  const remaining = existing.filter((file) => !removed.includes(file.value));
  if (
    remaining.some((file) => !current.some((item) => item.value === file.value))
  )
    return false;
  const added = current.filter(
    (file) => !existing.some((item) => item.value === file.value),
  );
  const names = added.map((item) => item.label).sort();
  return (
    current.length === remaining.length + uploads.length &&
    added.length === uploads.length &&
    uploads
      .map((item) => item.file.name)
      .sort()
      .every((name, i) => name === names[i]) &&
    (normal(textarea(before)?.value) !== normal(values.HomeworkAnswer) ||
      !!removed.length ||
      !!uploads.length)
  );
}

// School Today's editor permits a short reply when it contains two words,
// or when the answer includes a new or retained file.
export function meaningfulAnswer(value) {
  const words = String(value || "")
    .replace(/<[^>]*>/g, " ")
    .split(/\s+/)
    .map((word) => (word.match(/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9]/g) || []).length);
  return (
    words.reduce((a, b) => a + b, 0) >= 5 ||
    words.filter((n) => n >= 2).length >= 2
  );
}
function accepted(file, accept) {
  return (
    !accept ||
    accept
      .toLowerCase()
      .split(",")
      .some((part) => {
        const item = part.trim();
        if (!item) return false;
        if (item.startsWith(".")) return file.name.toLowerCase().endsWith(item);
        return item.endsWith("/*")
          ? file.type.startsWith(item.slice(0, -1))
          : file.type === item;
      })
  );
}
export function answerForm(definition, actions, field, formValues) {
  const form = el("form", undefined, "answer-editor");
  form.dataset.operation = "write";
  form.addEventListener("submit", (e) => e.preventDefault());
  const controls = el("fieldset");
  const editor = textarea(definition);
  const rules = definition.answerRules || {};
  const existing = !!editor?.value?.trim() || savedFiles(definition).length > 0;
  const legend = el("legend", existing ? "Моя відповідь" : "Твоя відповідь");
  const note = el("p", "", "answer-status-line");
  note.setAttribute("role", "status");
  const files = [];
  form.hasLocalDraft = () => files.length > 0;
  const list = el("div", undefined, "answer-files");
  const tools = el("div", undefined, "answer-tools");
  const show = (text, issue = false) => {
    note.textContent = text;
    note.classList.toggle("issue", issue);
  };
  function draw() {
    list.replaceChildren();
    for (const item of files) {
      const { file } = item;
      const row = el("div", undefined, "answer-file");
      const open = button("", () => previewFile(file), "answer-file-open");
      const copy = el("span");
      copy.append(
        el("strong", file.name),
        el("small", Math.ceil(file.size / 1000) + " КБ"),
      );
      open.append(icon(image(file) ? "photo" : "file"), copy);
      row.append(
        open,
        round("close", "Прибрати " + file.name, () => {
          files.splice(files.indexOf(item), 1);
          show("");
          draw();
        }),
      );
      list.append(row);
    }
  }
  controls.append(legend);
  for (const f of definition.fields) {
    if (f === editor) {
      const input = field(f).querySelector("textarea");
      input.setAttribute("aria-label", "Відповідь на завдання");
      input.placeholder = "Введи відповідь…";
      input.rows = 5;
      controls.append(input);
    } else if (f.type === "file") {
      const picker = field(f).querySelector("input");
      picker.hidden = true;
      if (f.accept) picker.accept = f.accept;
      picker.required = false;
      picker.setAttribute("aria-label", f.label || "Вибір файлів");
      const add = round("paperclip", "Додати вкладення", () => picker.click());
      picker.onchange = () => {
        const picked = Array.from(picker.files);
        picker.value = "";
        if (!picked.length) return;
        const combined = [...files.map((i) => i.file), ...picked];
        if (!f.multiple && files.some((i) => i.field === f.name))
          return show("Спочатку прибери вибраний файл.", true);
        if (picked.some((i) => !accepted(i, f.accept)))
          return show("School Today не підтримує цей формат файлу.", true);
        if (
          rules.maxMiB &&
          picked.some((i) => i.size > rules.maxMiB * 1024 * 1024)
        )
          return show(
            "Максимальний розмір файлу — " + rules.maxMiB + " МБ.",
            true,
          );
        if (combined.some((i) => !i.size))
          return show("Порожній файл неможливо надіслати.", true);
        if (
          combined.length > 5 ||
          combined.some((i) => i.size > 25_000_000) ||
          combined.reduce((sum, i) => sum + i.size, 0) > 29_000_000
        )
          return show(
            "До 5 файлів, до " +
              (rules.maxMiB || 25) +
              " МБ кожен і до 29 МБ разом.",
            true,
          );
        files.push(...picked.map((file) => ({ field: f.name, file })));
        show("");
        draw();
      };
      tools.append(picker, add);
    } else if (f.name === "RemovedFiles" && f.type === "select" && f.multiple) {
      const saved = el("div", undefined, "answer-saved");
      saved.append(el("strong", "Збережені вкладення"));
      for (const option of f.options) {
        const row = el("div", undefined, "answer-saved-item");
        const label = el("label");
        const input = el("input");
        input.type = "checkbox";
        input.name = f.name;
        input.value = option.value;
        input.disabled = !!option.disabled;
        input.defaultChecked = !!option.selected;
        input.setAttribute("aria-label", "Видалити «" + option.label + "»");
        row.append(el("span", option.label), label);
        label.append(input, el("span", "Видалити"));
        saved.append(row);
      }
      controls.append(saved);
    } else controls.append(field(f));
  }
  form.addEventListener("input", () => show(""));
  for (const choice of definition.buttons) {
    const submit = button(
      definition.buttons.length > 1
        ? choice.label
        : existing
          ? "Зберегти зміни"
          : "Надіслати відповідь",
      async () => {
        if (controls.disabled || !form.reportValidity()) return;
        const { values } = formValues(form);
        if (
          definition.fields.some(
            (f) =>
              f.type === "file" &&
              f.required &&
              !files.some((i) => i.field === f.name),
          )
        )
          return show("Додай обов’язковий файл.", true);
        if (
          !existing &&
          editor &&
          !values.HomeworkAnswer.trim() &&
          !files.length
        )
          return show("Введи відповідь або додай файл.", true);
        if (
          existing &&
          !files.length &&
          !values.RemovedFiles &&
          editor &&
          values.HomeworkAnswer ===
            String(editor.value ?? "").replace(/\r\n?/g, "\n") &&
          definition.fields.every(
            (f) =>
              f === editor || f.type === "file" || f.name === "RemovedFiles",
          )
        )
          return show("У відповіді немає змін.");
        if (
          rules.meaningfulText &&
          editor &&
          !files.length &&
          !savedFiles(definition).some(
            (file) => ![values.RemovedFiles || []].flat().includes(file.value),
          ) &&
          !meaningfulAnswer(values.HomeworkAnswer)
        )
          return show(
            "Введи 5 літер або цифр, два слова від 2 символів кожне чи додай файл.",
            true,
          );
        controls.disabled = true;
        form.setAttribute("aria-busy", "true");
        show(files.length ? "Завантажуємо вкладення…" : "Готуємо відповідь…");
        try {
          const result = await actions.preview(
            definition.id,
            values,
            files,
            choice,
            {
              inline: true,
              start: () => show("Надсилаємо відповідь…"),
            },
          );
          if (result?.outcome === "cancelled")
            return show("Надсилання скасовано.");
          if (result?.outcome === "rejected")
            return show(
              "School Today відхилив відповідь. Перевір текст і вкладення.",
              true,
            );
          if (!result || ["failed", "unavailable"].includes(result.outcome))
            return show(
              "Не вдалося надіслати відповідь. Перевір з’єднання і вкладення.",
              true,
            );
          show("Перевіряємо збереження…");
          if (
            form.isConnected &&
            (await actions.checkAnswer?.(
              (model) => answerMatches(definition, model, values, files),
              !!values.HomeworkAnswer?.trim() ||
                files.length > 0 ||
                savedFiles(definition).some(
                  (file) =>
                    ![values.RemovedFiles || []].flat().includes(file.value),
                ),
            ))
          )
            return;
          show(
            "Збереження не підтверджено. Перевір відповідь перед повторним надсиланням.",
            true,
          );
        } catch {
          show(
            "Не вдалося перевірити результат. Перевір відповідь перед повторним надсиланням.",
            true,
          );
        } finally {
          controls.disabled = false;
          form.removeAttribute("aria-busy");
        }
      },
      "answer-submit",
    );
    delete submit.dataset.read;
    submit.prepend(icon(existing ? "check" : "send"));
    tools.append(submit);
  }
  controls.append(list, tools);
  form.append(controls, note);
  return form;
}
