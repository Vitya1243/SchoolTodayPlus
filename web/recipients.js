import { defaultValues, formNodes } from "./ui.js";

// Only the source's authenticated GET selectors can open a recipient.
// A name in the inbox, profile or lesson is never a recipient ID.
export function recipients(model) {
  const entries = new Map();
  for (const doc of model.contactFilters || []) {
    for (const form of formNodes(doc.tree)) {
      if (form.method !== "GET") continue;
      const field = form.fields.find((f) => /^recipientid$/i.test(f.name));
      const category = doc.category || "general";
      for (const option of field?.options || []) {
        if (option.disabled || !option.value || option.value === "0") continue;
        const key = category + ":" + option.value;
        if (!entries.has(key))
          entries.set(key, {
            form,
            field,
            option,
            category,
            sender: doc.sender,
          });
      }
    }
  }
  return [...entries.values()];
}

export const recipientValues = ({ form, field, option }) => ({
  ...defaultValues(form),
  [field.name]: option.value,
});

function fullName(name) {
  const words = (name || "")
    .normalize("NFC")
    .toLocaleLowerCase("uk-UA")
    .replace(/[’ʼ]/g, "'")
    .trim()
    .split(/\s+/);
  if (
    words.length < 2 ||
    !words.every((word) => /^\p{L}[\p{L}'-]*\p{L}$/u.test(word))
  )
    return null;
  return words.sort().join(" ");
}

export function teacherRecipient(model, teacher) {
  const key = fullName(teacher);
  if (!key) return;
  const matches = recipients(model).filter(
    ({ category, option }) =>
      category === "teachers" &&
      /^[1-9]\d*$/.test(option.value) &&
      fullName(option.label) === key,
  );
  if (matches.length === 1) return matches[0];
}
