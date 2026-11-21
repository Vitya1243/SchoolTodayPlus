import { isolatedContent } from "./lesson-content.js";
import { el, button } from "./ui.js";
const tags = new Set(
  "P DIV SPAN BR STRONG B EM I U S STRIKE H1 H2 H3 H4 BLOCKQUOTE PRE CODE UL OL LI A HR".split(
    " ",
  ),
);
export function safeRichFragment(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  let supported = true;
  for (const node of [...template.content.querySelectorAll("*")]) {
    if (!tags.has(node.tagName)) {
      supported = false;
      node.remove();
      continue;
    }
    for (const attr of [...node.attributes]) {
      if (
        node.tagName === "A" &&
        attr.name === "href" &&
        /^https?:\/\//i.test(attr.value)
      )
        continue;
      // Native Safari/Chromium bold and alignment formatting; no URLs or layout CSS.
      if (
        attr.name === "style" &&
        /^(?:\s*(?:font-weight|font-style|text-decoration|text-align)\s*:\s*(?:bold|[1-9]00|italic|underline|line-through|left|right|center|justify)\s*;?\s*)+$/i.test(
          attr.value,
        )
      )
        continue;
      supported = false;
      node.removeAttribute(attr.name);
    }
    if (node.tagName === "A") {
      node.setAttribute("rel", "noopener noreferrer");
      node.setAttribute("target", "_blank");
    }
  }
  return { fragment: template.content, supported };
}
export function richEditor(
  initial,
  { label, onChange = () => {}, asset } = {},
) {
  const root = el("div", undefined, "lab-rich"),
    toolbar = el("div", undefined, "lab-rich-toolbar");
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Форматування: " + label);
  const source = el("textarea");
  source.setAttribute("aria-label", label + " (HTML)");
  source.rows = 10;
  source.spellcheck = false;
  source.value = initial;
  source.defaultValue = initial;
  const content = el("div", undefined, "lab-rich-content");
  content.contentEditable = "true";
  content.setAttribute("role", "textbox");
  content.setAttribute("aria-label", label);
  content.setAttribute("aria-multiline", "true");
  content.spellcheck = true;
  const visualHost = el("div", undefined, "lab-visual-host"),
    hint = el("p", undefined, "lab-hint");
  let mode = "rich",
    dirty = false,
    base = initial,
    plainDirty = false,
    visual,
    active;
  function change() {
    dirty = true;
    onChange();
  }
  function build(value) {
    visual?.dispose();
    base = value;
    plainDirty = false;
    active = null;
    const parsed = safeRichFragment(value);
    if (parsed.supported) {
      visual = undefined;
      visualHost.replaceChildren();
      content.replaceChildren(parsed.fragment);
    } else {
      visual = isolatedContent(value, {
        editable: true,
        label,
        asset,
        onChange: change,
        activate: (doc, container, notify) => {
          active = { doc, container, notify };
        },
      });
      visualHost.replaceChildren(visual.root);
    }
  }
  function value() {
    if (mode === "source") return source.value;
    if (visual) return visual.value;
    return plainDirty ? content.innerHTML : base;
  }
  const switcher = button(
    "HTML",
    () => {
      try {
        if (mode === "rich") {
          source.value = value();
          mode = "source";
        } else {
          build(source.value);
          mode = "rich";
        }
        refresh();
      } catch {
        hint.hidden = false;
        hint.textContent =
          "Не вдалося зберегти вбудований блок. Скасуйте останню зміну кнопкою «Скасувати». Решта чернетки залишається у редакторі.";
      }
    },
    "lab-text-button",
  );
  function refresh() {
    source.hidden = mode !== "source";
    content.hidden = mode !== "rich" || !!visual;
    visualHost.hidden = mode !== "rich" || !visual;
    toolbar.hidden = mode !== "rich";
    switcher.textContent = mode === "rich" ? "HTML" : "Текст";
    switcher.setAttribute(
      "aria-label",
      (mode === "rich" ? "Редагувати HTML: " : "Форматований текст: ") + label,
    );
    root.dataset.mode = mode;
    hint.hidden = true;
  }
  const commands = [
    ["B", "Жирний", "bold"],
    ["I", "Курсив", "italic"],
    ["U", "Підкреслення", "underline"],
    ["H2", "Підзаголовок", "formatBlock", "h2"],
    ["•", "Маркований список", "insertUnorderedList"],
    ["1.", "Нумерований список", "insertOrderedList"],
    ["≡", "Вирівняти ліворуч", "justifyLeft"],
    ["☰", "Вирівняти по центру", "justifyCenter"],
    ["↶", "Скасувати", "undo"],
    ["↷", "Повторити", "redo"],
  ];
  for (const [text, title, command, arg] of commands) {
    const b = button(
      text,
      () => {
        if (visual) {
          if (active) {
            active.container.focus();
            active.doc.execCommand?.(command, false, arg);
            active.notify();
          } else visual.command(command, arg);
        } else {
          content.focus();
          document.execCommand?.(command, false, arg);
          plainDirty = true;
          change();
        }
      },
      "lab-format-button",
    );
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("pointerdown", (e) => e.preventDefault());
    toolbar.append(b);
  }
  content.addEventListener("input", () => {
    plainDirty = true;
    change();
  });
  source.addEventListener("input", change);
  content.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") || "";
    content.focus();
    if (document.execCommand) document.execCommand("insertText", false, text);
    else content.append(document.createTextNode(text));
    plainDirty = true;
    change();
  });
  content.addEventListener("drop", (e) => e.preventDefault());
  content.addEventListener("click", (e) => {
    if (e.target.closest("a")) e.preventDefault();
  });
  const header = el("div", undefined, "lab-rich-header");
  header.append(toolbar, switcher);
  root.append(header, content, visualHost, source, hint);
  build(initial);
  refresh();
  return {
    root,
    get value() {
      return !dirty ? initial : value();
    },
    get dirty() {
      return dirty;
    },
    focus: () => {
      if (mode === "source") source.focus();
      else if (visual) visual.focus();
      else content.focus();
    },
  };
}
