import { inputMode } from "./input-mode.js";

// User HTML is projected into a scriptless, network-denying document. The original
// inert nodes remain separate: editing never serializes the sanitized preview.
const allowed = new Set(
  "div section article header footer main aside nav p span strong b em i u s strike small mark blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr td th hr br a img video audio source details summary sub sup font button label input select option textarea".split(
    " ",
  ),
);
const voids = new Set("br hr img input source col".split(" "));
const attributes = new Set(
  "class id title lang dir style colspan rowspan width height align valign face color size start reversed type value checked selected disabled open role aria-label aria-controls aria-selected aria-expanded data-bs-toggle data-toggle data-bs-target data-target".split(
    " ",
  ),
);
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const failure = () =>
  Object.assign(new Error("lesson-content-preservation-required"), {
    code: "lesson-content-preservation-required",
    status: 409,
  });

// Locate full-document body boundaries without evaluating code or creating a
// browsing document. Raw-text and quoted attributes cannot spoof the envelope.
function envelope(html) {
  let position = 0,
    body,
    end;
  const lower = html.toLowerCase();
  while (position < html.length) {
    const start = html.indexOf("<", position);
    if (start < 0) break;
    if (html.startsWith("<!--", start)) {
      const close = html.indexOf("-->", start + 4);
      position = close < 0 ? html.length : close + 3;
      continue;
    }
    let at = start + 1,
      quote = null;
    for (; at < html.length; at++) {
      const ch = html[at];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
    }
    if (at === html.length) break;
    const raw = html.slice(start, at + 1),
      match = raw.match(/^<\s*(\/?)\s*([a-z][\w:-]*)/i);
    position = at + 1;
    if (!match) continue;
    const tag = match[2].toLowerCase(),
      closing = !!match[1];
    if (tag === "body") {
      if (!closing && !body) body = { start, end: position, raw };
      else if (closing && body) {
        end = start;
        break;
      }
    }
    if (!closing && ["script", "style", "textarea", "title"].includes(tag)) {
      const close = lower.indexOf("</" + tag, position);
      if (close < 0) break;
      position = close;
    }
  }
  if (!body || end === undefined) return null;
  return {
    before: html.slice(0, body.end),
    body: html.slice(body.end, end),
    after: html.slice(end),
    opening: body.raw,
    head: html.slice(0, body.start),
  };
}

export function createProjection(
  html,
  document,
  {
    editable = false,
    onChange = () => {},
    asset = () => null,
    imageAction,
    linkAction,
    nested,
    activate = () => {},
    applyStyles = true,
  } = {},
) {
  const parts = envelope(html);
  const template = document.createElement("template");
  template.innerHTML = parts ? parts.body : html;
  const head = document.createElement("template");
  if (parts) {
    head.innerHTML = parts.head + parts.after;
    for (const source of applyStyles
      ? head.content.querySelectorAll("style")
      : []) {
      const style = document.createElement("style");
      style.textContent = source.textContent;
      document.head.append(style);
    }
    const body = document.createElement("template");
    body.innerHTML = parts.opening.replace(/^<\s*body/i, "<div") + "</div>";
    for (const attr of body.content.firstElementChild?.attributes || [])
      if (applyStyles && attributes.has(attr.name))
        document.body.setAttribute(attr.name, attr.value);
  }
  const linkHandlers = new WeakMap();
  const originals = new WeakMap(),
    records = new Map(),
    protectedNodes = new Set();
  let sequence = 0;
  const prefix = Math.random().toString(36).slice(2) + "-";
  function bind(node, meta) {
    originals.set(node, meta);
    if (node.nodeType === 1) {
      const key = prefix + sequence++;
      node.setAttribute("data-lab-node", key);
      records.set(key, meta);
    }
  }
  function metadata(node) {
    return (
      originals.get(node) ||
      (node.nodeType === 1
        ? records.get(node.getAttribute("data-lab-node"))
        : null)
    );
  }
  let changed = false,
    unsupported = !!head.content.querySelector("script");
  const notify = () => {
    changed = true;
    onChange();
  };
  const container = document.createElement("div");
  if (editable) {
    container.contentEditable = "true";
    container.setAttribute("role", "textbox");
    container.setAttribute("aria-multiline", "true");
  }
  const protectedNode = (original, label, hidden = false) => {
    const n = document.createElement("div");
    n.contentEditable = "false";
    n.setAttribute("data-lab-protected", "");
    n.textContent = label;
    if (hidden) n.style.setProperty("display", "none", "important");
    bind(n, { original, opaque: true });
    protectedNodes.add(n);
    return n;
  };
  const project = (node) => {
    if (node.nodeType === 3) {
      const n = document.createTextNode(node.data);
      originals.set(n, { original: node });
      return n;
    }
    if (node.nodeType === 8) {
      const n = document.createComment("");
      originals.set(n, { original: node, opaque: true });
      protectedNodes.add(n);
      return n;
    }
    if (node.nodeType !== 1) return document.createTextNode("");
    const tag = node.tagName.toLowerCase();
    if (tag === "style") {
      const style = document.createElement("style");
      style.textContent = node.textContent;
      if (applyStyles) document.head.append(style);
      return protectedNode(node, "Оформлення збережено", true);
    }
    if (tag === "iframe" && node.hasAttribute("srcdoc") && nested) {
      const child = nested(node.getAttribute("srcdoc"), notify),
        n = child.root;
      bind(n, { original: node, child, opaque: true });
      protectedNodes.add(n);
      return n;
    }
    if (tag === "iframe" && node.getAttribute("src")) {
      try {
        const u = new URL(node.getAttribute("src"), "https://school-today.com");
        const label =
          [
            "www.youtube.com",
            "youtube.com",
            "www.youtube-nocookie.com",
          ].includes(u.hostname) && u.pathname.startsWith("/embed/")
            ? "Відкрити відео на YouTube"
            : u.hostname === "learningapps.org"
              ? "Відкрити вправу LearningApps"
              : null;
        if (label && u.protocol === "https:") {
          const n = protectedNode(node, "");
          const link = document.createElement("button");
          link.type = "button";
          link.textContent = label;
          link.addEventListener("click", () =>
            window.open(u.href, "_blank", "noopener,noreferrer"),
          );
          n.append(link);
          return n;
        }
      } catch {}
    }
    if (!allowed.has(tag)) {
      if (tag === "script") {
        unsupported = true;
        return protectedNode(
          node,
          "Інтерактивний код збережено. Він не виконується під час редагування.",
          !editable,
        );
      }
      if (["meta", "link"].includes(tag))
        return protectedNode(node, "Службові дані збережено", true);
      unsupported = true;
      return protectedNode(
        node,
        tag === "iframe"
          ? "Вбудований матеріал: оригінал збережено."
          : tag === "svg" || tag === "canvas"
            ? "Ілюстрація: оригінал збережено."
            : "Додатковий блок: оригінал збережено.",
      );
    }
    if (tag === "img") {
      const raw = node.getAttribute("src") || "";
      let u;
      try {
        u = new URL(raw, "https://school-today.com");
      } catch {}
      if (u?.protocol === "blob:")
        return protectedNode(
          node,
          "Зображення має тимчасове посилання School Today й тут недоступне. Оригінал збережено.",
        );
      if (u?.origin === "https://subject.com.ua")
        return protectedNode(
          node,
          "Джерело цього зображення змінилося й більше не надає надійного доступу. Оригінал збережено.",
        );
      if (
        u &&
        u.protocol === "https:" &&
        u.origin !== "https://school-today.com" &&
        u.origin !== "https://schoolappweb.blob.core.windows.net"
      ) {
        const n = protectedNode(
          node,
          "Зовнішнє зображення. Оригінал збережено. ",
        );
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "Відкрити зображення";
        b.addEventListener("click", () =>
          window.open(u.href, "_blank", "noopener,noreferrer"),
        );
        n.append(b);
        return n;
      }
    }
    if (tag === "a") {
      try {
        if (
          new URL(node.getAttribute("href") || "", "https://school-today.com")
            .origin === "https://subject.com.ua"
        )
          return protectedNode(
            node,
            "Старе зовнішнє посилання недоступне. Вихідний матеріал збережено.",
          );
      } catch {}
    }
    const n = document.createElement(tag);
    for (const a of node.attributes)
      if (
        attributes.has(a.name) &&
        (applyStyles || !["style", "class", "id"].includes(a.name))
      )
        n.setAttribute(a.name, a.value);
    if (tag === "a") {
      const href = node.getAttribute("href") || "";
      const action = linkAction?.(href);
      if (action) linkHandlers.set(n, action);
      if (/^#[^\s]+$/.test(href)) n.setAttribute("href", href);
      else {
        try {
          const u = new URL(href, "https://school-today.com");
          if (
            ["https:", "http:"].includes(u.protocol) &&
            u.origin !== "https://school-today.com"
          )
            n.setAttribute("data-lab-link", u.href);
          else if (href && !action) {
            unsupported = true;
            n.setAttribute("aria-disabled", "true");
            n.title = "Це посилання поки недоступне у застосунку";
          }
        } catch {}
      }
      if (
        !editable &&
        (action || n.hasAttribute("data-lab-link") || n.hasAttribute("href"))
      ) {
        n.tabIndex = 0;
        n.setAttribute("role", "link");
        n.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            n.click();
          }
        });
      }
    }
    if (["img", "video", "audio", "source"].includes(tag)) {
      if (["video", "audio"].includes(tag)) {
        n.controls = true;
        n.preload = "none";
      }
      const src = node.getAttribute("src");
      if (
        src &&
        /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(src)
      )
        n.setAttribute("src", src);
      else if (src)
        Promise.resolve(asset(src))
          .then((value) => {
            if (value && value.startsWith("blob:"))
              n.setAttribute("src", value);
          })
          .catch(() => {
            n.setAttribute("title", "Медіа недоступне");
          });
      if (tag === "img") {
        n.alt = node.getAttribute("alt") || "Ілюстрація";
        n.loading = "lazy";
        const open = imageAction?.(src);
        if (!editable && open) {
          n.tabIndex = 0;
          n.setAttribute("role", "button");
          n.setAttribute("aria-label", "Відкрити ілюстрацію");
          const show = (e) => {
            e.preventDefault();
            e.stopPropagation();
            open();
          };
          n.addEventListener("click", show);
          n.addEventListener("keydown", (e) => {
            if (["Enter", " "].includes(e.key)) show(e);
          });
        }
      }
    }
    if (["button", "input", "select", "textarea"].includes(tag)) {
      if (editable) n.contentEditable = "false";
      if (
        (tag === "button" || node.hasAttribute("onclick")) &&
        !["tab", "pill", "collapse"].includes(
          node.getAttribute("data-bs-toggle") ||
            node.getAttribute("data-toggle"),
        )
      ) {
        unsupported = true;
        n.disabled = true;
        n.setAttribute("title", "Ця дія потребує окремої адаптації");
      }
      if (tag === "button") n.type = "button";
    }
    for (const child of node.childNodes) n.append(project(child));
    bind(n, {
      original: node,
      baseline: n.cloneNode(false),
      text: n.textContent,
    });
    if (
      [
        "img",
        "video",
        "audio",
        "source",
        "button",
        "input",
        "select",
        "textarea",
      ].includes(tag) ||
      node.hasAttribute("data-bs-toggle") ||
      node.hasAttribute("data-toggle")
    )
      protectedNodes.add(n);
    return n;
  };
  for (const n of template.content.childNodes) container.append(project(n));
  const serialize = (n) => {
    const meta = metadata(n);
    if (meta?.opaque) {
      if (meta.child && meta.original.tagName === "IFRAME") {
        const value = meta.child.value;
        if (value !== meta.original.getAttribute("srcdoc")) {
          const copy = meta.original.cloneNode(false);
          copy.setAttribute("srcdoc", value);
          return copy.outerHTML;
        }
      }
      return meta.original.outerHTML ?? "<!--" + meta.original.data + "-->";
    }
    if (n.nodeType === 3) return escape(n.data);
    if (n.nodeType !== 1) return "";
    const tag = n.tagName.toLowerCase();
    if (!allowed.has(tag)) throw failure();
    const copy =
      meta && meta.original.tagName === n.tagName
        ? meta.original.cloneNode(false)
        : document.createElement(tag);
    if (meta && meta.original.tagName !== n.tagName)
      for (const a of meta.original.attributes)
        copy.setAttribute(a.name, a.value);
    if (meta) {
      for (const key of attributes) {
        // Runtime interactions/media and aria changes never change source values.
        if (!["style", "align", "color", "face", "size"].includes(key))
          continue;
        if (n.getAttribute(key) !== meta.baseline.getAttribute(key)) {
          if (key === "style" && !applyStyles) {
            for (const property of new Set([
              ...Array.from({ length: meta.baseline.style.length }, (_, i) =>
                meta.baseline.style.item(i),
              ),
              ...Array.from({ length: n.style.length }, (_, i) =>
                n.style.item(i),
              ),
            ])) {
              if (
                meta.baseline.style.getPropertyValue(property) ===
                  n.style.getPropertyValue(property) &&
                meta.baseline.style.getPropertyPriority(property) ===
                  n.style.getPropertyPriority(property)
              )
                continue;
              if (n.style.getPropertyValue(property))
                copy.style.setProperty(
                  property,
                  n.style.getPropertyValue(property),
                  n.style.getPropertyPriority(property),
                );
              else copy.style.removeProperty(property);
            }
          } else if (n.hasAttribute(key))
            copy.setAttribute(key, n.getAttribute(key));
          else copy.removeAttribute(key);
        }
      }
    } else
      for (const a of n.attributes)
        if (attributes.has(a.name)) copy.setAttribute(a.name, a.value);
    const start = voids.has(tag)
      ? copy.outerHTML
      : copy.outerHTML.slice(0, -(tag.length + 3));
    if (voids.has(tag)) return start;
    return start + [...n.childNodes].map(serialize).join("") + `</${tag}>`;
  };
  container.addEventListener("input", notify);
  container.addEventListener("focusin", () =>
    activate(document, container, notify),
  );
  container.addEventListener("pointerup", () =>
    activate(document, container, notify),
  );
  container.addEventListener("paste", (e) => {
    if (!editable) return;
    e.preventDefault();
    document.execCommand?.(
      "insertText",
      false,
      e.clipboardData?.getData("text/plain") || "",
    );
    notify();
  });
  container.addEventListener("drop", (e) => e.preventDefault());
  container.addEventListener("submit", (e) => e.preventDefault());
  container.addEventListener("click", (e) => {
    const target = e.target.closest?.("a,button,input,select,textarea");
    if (!target) return;
    const toggle =
      target.getAttribute("data-bs-toggle") ||
      target.getAttribute("data-toggle");
    const ref =
      target.getAttribute("data-bs-target") ||
      target.getAttribute("data-target") ||
      target.getAttribute("href");
    if (
      !editable &&
      ["tab", "pill", "collapse"].includes(toggle) &&
      /^#[A-Za-z][\w:-]*$/.test(ref || "")
    ) {
      e.preventDefault();
      const panel = container.querySelector(`[id="${ref.slice(1)}"]`);
      if (!panel) return;
      if (toggle === "collapse") {
        panel.classList.toggle("show");
        panel.hidden = !panel.classList.contains("show");
        if (!panel.hidden && panel.style.display === "none")
          panel.style.removeProperty("display");
        target.setAttribute("aria-expanded", String(!panel.hidden));
      } else {
        for (const other of container.querySelectorAll(".tab-pane")) {
          other.hidden = other !== panel;
          other.classList.toggle("active", other === panel);
          other.classList.toggle("show", other === panel);
        }
        for (const link of container.querySelectorAll(
          "[data-bs-toggle=tab],[data-toggle=tab],[data-bs-toggle=pill],[data-toggle=pill]",
        )) {
          link.classList.toggle("active", link === target);
          link.setAttribute("aria-selected", String(link === target));
        }
      }
      return;
    }
    if (target.tagName === "A") {
      e.preventDefault();
      if (!editable) {
        const action = linkHandlers.get(target);
        if (action) {
          action();
          return;
        }
        const href = target.getAttribute("data-lab-link");
        if (href) window.open(href, "_blank", "noopener,noreferrer");
        else if (ref?.startsWith("#"))
          [...container.querySelectorAll("[id]")]
            .find((n) => n.id === ref.slice(1))
            ?.scrollIntoView();
      }
    }
    if (
      !editable &&
      ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) &&
      !toggle
    )
      e.preventDefault();
  });
  return {
    container,
    get unsupported() {
      return unsupported;
    },
    get dirty() {
      return changed;
    },
    markChanged: notify,
    dispose() {
      for (const meta of records.values()) meta.child?.dispose?.();
    },
    get value() {
      if (!changed) return html;
      for (const n of protectedNodes) {
        const key = n.nodeType === 1 && n.getAttribute("data-lab-node");
        if (
          key
            ? container.querySelectorAll(`[data-lab-node="${key}"]`).length !==
              1
            : !container.contains(n)
        )
          throw failure();
      }
      const value = [...container.childNodes].map(serialize).join("");
      return parts ? parts.before + value + parts.after : value;
    },
  };
}

export function isolatedContent(
  html,
  {
    editable = false,
    label = "Матеріал уроку",
    onChange = () => {},
    asset = () => null,
    imageAction,
    linkAction,
    depth = 0,
    activate = () => {},
    onFailure,
    canvasTimeoutMs = 3000,
  } = {},
) {
  const root = document.createElement("div");
  root.className = "lab-isolated-content";
  const frame = document.createElement("iframe");
  frame.className = "lab-content-frame";
  frame.title = label;
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.src = "/lesson-frame.html";
  root.append(frame);
  const loading = document.createElement("span");
  loading.className = "lab-hint";
  loading.textContent = "Підготовка матеріалу…";
  root.append(loading);
  let projection,
    disconnected = false,
    resize,
    stopTrackingInput;
  let deadline;
  const failed = () => {
    if (disconnected || projection) return;
    window.clearTimeout(deadline);
    if (onFailure && onFailure() !== false) return;
    // A failed canvas still provides visual, source-preserving editing. Authored
    // CSS/IDs/classes are never inserted into the application document.
    projection = createProjection(html, document, {
      editable,
      onChange,
      asset,
      imageAction,
      linkAction,
      activate,
      applyStyles: false,
    });
    projection.container.className = editable
      ? "lab-rich-content"
      : "source-document";
    projection.container.setAttribute("aria-label", label);
    frame.remove();
    root.append(projection.container);
    loading.textContent =
      "Показано спрощене оформлення. Вихідний матеріал збережено.";
    loading.className = "lab-hint";
  };
  deadline = window.setTimeout(failed, canvasTimeoutMs);
  frame.addEventListener("error", failed);
  frame.addEventListener("load", () => {
    if (disconnected || projection) return;
    const doc = frame.contentDocument;
    if (
      !doc?.querySelector('meta[name="vtoday-material-canvas"][content="1"]')
    ) {
      failed();
      return;
    }
    window.clearTimeout(deadline);
    stopTrackingInput = inputMode(document).track(doc);
    projection = createProjection(html, doc, {
      editable,
      onChange,
      asset,
      imageAction,
      linkAction,
      activate,
      nested:
        depth < 3
          ? (value, change) =>
              isolatedContent(value, {
                editable,
                label: "Вбудований матеріал",
                onChange: change,
                asset,
                imageAction,
                linkAction,
                depth: depth + 1,
                activate,
              })
          : undefined,
    });
    projection.container.setAttribute("aria-label", label);
    doc.body.replaceChildren(projection.container);
    loading.remove();
    if (projection.unsupported && !editable) {
      const note = document.createElement("p");
      note.className = "lab-content-notice";
      note.textContent =
        "Частина інтерактивних дій недоступна тут. Текст і оформлення показано без запуску вбудованого коду.";
      root.append(note);
    }
    const measure = () => {
      frame.style.height =
        Math.min(
          editable ? 620 : 12000,
          Math.max(editable ? 260 : 100, doc.body.scrollHeight),
        ) + "px";
    };
    measure();
    const Observer = frame.contentWindow?.ResizeObserver;
    if (Observer) {
      resize = new Observer(measure);
      resize.observe(doc.body);
    }
  });
  let connected = false;
  const observer = new window.MutationObserver(() => {
    if (root.isConnected) connected = true;
    else if (connected) {
      dispose();
    }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  function dispose() {
    disconnected = true;
    window.clearTimeout(deadline);
    resize?.disconnect();
    stopTrackingInput?.();
    projection?.dispose();
    observer.disconnect();
    frame.remove();
  }
  return {
    root,
    frame,
    dispose,
    get value() {
      return projection?.value ?? html;
    },
    get dirty() {
      return projection?.dirty ?? false;
    },
    command(command, value) {
      const doc = frame.contentDocument;
      if (!doc || !projection) return;
      projection.container.focus();
      doc.execCommand?.(command, false, value);
      projection.markChanged();
    },
    focus() {
      projection?.container.focus();
    },
  };
}
