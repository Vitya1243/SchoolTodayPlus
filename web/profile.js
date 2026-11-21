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
