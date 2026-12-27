import { defaultValues, formNodes } from "./ui.js";

// Only the source's authenticated GET selectors can open a recipient.
// A name in the inbox, profile or lesson is never a recipient ID.
function* offeredRecipients(model) {
  for (const doc of model.contactFilters || []) {
    for (const form of formNodes(doc.tree)) {
      if (form.method !== "GET") continue;
      const field = form.fields.find((f) => /^recipientid$/i.test(f.name));
      if (!field || field.disabled || field.multiple) continue;
      const category = doc.category || "general";
      for (const option of field.options || []) {
        if (option.disabled || !option.value || option.value === "0") continue;
        yield { form, field, option, category, sender: doc.sender };
      }
    }
  }
}

export function recipients(model) {
  const entries = new Map();
  for (const entry of offeredRecipients(model)) {
    const key = entry.category + ":" + entry.option.value;
    if (!entries.has(key)) entries.set(key, entry);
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

// Profile links are authoritative when present. The class roster often has
// no links, so require a one-to-one match in BOTH complete lists. Check raw
// offers before picker deduplication can conceal a conflicting ID or sender.
export function profileRecipient(model, person, category, roster) {
  const group = [...offeredRecipients(model)].filter(
    (e) => e.category === category,
  );
  const link = person.message;
  if (link)
    return group.find(
      (e) =>
        link.sender &&
        e.sender === link.sender &&
        e.option.value === link.recipient,
    );
  if (category !== "classmates" || !roster?.includes(person)) return;
  const key = fullName(person.name);
  if (!key || roster.filter((p) => fullName(p.name) === key).length !== 1)
    return;
  const matches = group.filter((e) => fullName(e.option.label) === key);
  if (matches.length !== 1) return;
  const [entry] = matches;
  const id = entry.option.value;
  if (
    !/^[1-9]\d*$/.test(entry.sender) ||
    !/^[1-9]\d*$/.test(id) ||
    id === entry.sender ||
    group.some(
      (e) =>
        e.sender !== entry.sender || (e !== entry && e.option.value === id),
    ) ||
    roster.some((p) => p.message?.recipient === id)
  )
    return;
  return entry;
}
