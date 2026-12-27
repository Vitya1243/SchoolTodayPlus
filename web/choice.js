import { button, el, icon } from "./ui.js";

let dismiss,
  serial = 0;
export function closeChoice({ detachedOnly = false } = {}) {
  if (detachedOnly && dismiss?.trigger.isConnected) return;
  dismiss?.(false);
}

// The hidden select remains the form's source of truth, including disabled
// options and the exact values offered by School Today. Never submit labels.
export function choice(
  select,
  label = select.getAttribute("aria-label") || select.name,
) {
  const trigger = button("", () => open(), "choice-trigger");
  const caption = el("span");
  trigger.append(caption, icon("down"));
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  if (!select.dataset.read) delete trigger.dataset.read;
  select.hidden = true;
  // A label wrapping both controls must send taps to the visible button.
  trigger.id = "choice-trigger-" + ++serial;
  if (select.parentElement?.matches("label"))
    select.parentElement.htmlFor = trigger.id;
  select.syncChoice = () => {
    const selected = select.options[select.selectedIndex];
    const full = selected?.textContent || label;
    caption.textContent = selected?.dataset?.caption || full;
    trigger.setAttribute("aria-label", label + " · " + full);
    trigger.disabled = select.disabled;
  };
  select.syncChoice();
  select.addEventListener("change", select.syncChoice);
  trigger.addEventListener("keydown", (e) => {
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      open();
    }
  });
  function open() {
    if (select.disabled || trigger.disabled) return;
    if (trigger.getAttribute("aria-expanded") === "true") return dismiss?.();
    closeChoice();
    const options = Array.from(select.options);
    const enabled = options
      .map((o, i) => (o.disabled ? -1 : i))
      .filter((i) => i >= 0);
    if (!enabled.length) return;
    const menu = el("div", undefined, "choice-menu");
    menu.id = "choices-" + ++serial;
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", label);
    menu.tabIndex = -1;
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-controls", menu.id);
    let pos = Math.max(0, enabled.indexOf(select.selectedIndex));
    const events = new AbortController();
    const listen = (target, type, fn, capture = false) =>
      target?.addEventListener(type, fn, { capture, signal: events.signal });
    let pending,
      query = "",
      lastKey = 0;
    function close(restore = true) {
      if (events.signal.aborted) return;
      events.abort();
      cancelAnimationFrame(pending);
      dismiss = undefined;
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-controls");
      if (restore && trigger.isConnected)
        trigger.focus({ preventScroll: true });
      if (restore && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        menu.inert = true;
        menu.setAttribute("aria-hidden", "true");
        menu.style.pointerEvents = "none";
        menu
          .animate([{ opacity: 0, transform: "scale(.96)" }], {
            duration: 115,
            easing: "ease-out",
            fill: "forwards",
          })
          .finished.then(
            () => menu.remove(),
            () => menu.remove(),
          );
      } else menu.remove();
    }
    close.trigger = trigger;
    dismiss = close;
    function choose(index) {
      if (options[index].disabled || !trigger.isConnected || select.disabled)
        return;
      close();
      if (select.selectedIndex === index) return;
      select.selectedIndex = index;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const items = options.map((o, i) => {
      const item = el("div", undefined, "choice-option");
      item.id = menu.id + "-" + i;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(o.selected));
      if (o.disabled) item.setAttribute("aria-disabled", "true");
      item.append(el("span", o.textContent), icon("check"));
      item.addEventListener("click", () => choose(i));
      menu.append(item);
      return item;
    });
    function highlight(next, center = false) {
      items[enabled[pos]].classList.remove("choice-active");
      pos = (next + enabled.length) % enabled.length;
      const item = items[enabled[pos]];
      item.classList.add("choice-active");
      menu.setAttribute("aria-activedescendant", item.id);
      const top = item.offsetTop,
        bottom = top + item.offsetHeight;
      if (center) menu.scrollTop = (top + bottom - menu.clientHeight) / 2;
      else if (top < menu.scrollTop) menu.scrollTop = top;
      else if (bottom > menu.scrollTop + menu.clientHeight)
        menu.scrollTop = bottom - menu.clientHeight;
    }
    const vp = window.visualViewport;
    function position() {
      if (!trigger.isConnected || !trigger.getClientRects().length)
        return close(false);
      const r = trigger.getBoundingClientRect(),
        x = (vp?.offsetLeft || 0) + 10,
        y = (vp?.offsetTop || 0) + 10;
      const right = x + (vp?.width || innerWidth) - 20,
        bottom = y + (vp?.height || innerHeight) - 20;
      if (r.bottom < y || r.top > bottom) return close(false);
      const below = bottom - r.bottom - 6,
        above = r.top - y - 6,
        up = below < Math.min(280, menu.scrollHeight + 2) && above > below;
      const width = Math.min(right - x, Math.max(246, Math.min(r.width, 380)));
      Object.assign(menu.style, {
        width: width + "px",
        maxHeight: Math.min(410, Math.max(44, up ? above : below)) + "px",
        left:
          Math.max(
            x,
            Math.min(right - width, r.left + r.width / 2 - width / 2),
          ) + "px",
        top: (up ? r.top - 6 : r.bottom + 6) + "px",
        transformOrigin: up ? "bottom" : "top",
        translate: up ? "0 -100%" : "none",
      });
    }
    function schedule(e) {
      if (menu.contains(e.target instanceof Node ? e.target : null)) return;
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(position);
    }
    document.body.append(menu);
    position();
    menu.focus({ preventScroll: true });
    highlight(pos, true);
    const outside = (e) => {
      if (!menu.contains(e.target) && !trigger.contains(e.target)) close(false);
    };
    listen(document, "pointerdown", outside, true);
    listen(document, "click", outside, true);
    listen(document, "focusin", (e) => {
      if (!menu.contains(e.target) && e.target !== trigger) close(false);
    });
    listen(window, "resize", schedule);
    listen(window, "scroll", schedule, true);
    listen(vp, "resize", schedule);
    listen(vp, "scroll", schedule);
    listen(window, "popstate", () => close(false));
    listen(menu, "keydown", (e) => {
      if (e.key === "Tab") {
        close();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case "Escape":
          close();
          break;
        case "Enter":
        case " ":
          choose(enabled[pos]);
          break;
        case "ArrowDown":
          highlight(pos + 1);
          break;
        case "ArrowUp":
          highlight(pos - 1);
          break;
        case "Home":
          highlight(0);
          break;
        case "End":
          highlight(enabled.length - 1);
          break;
        default: {
          if (e.key.length !== 1) return;
          query =
            (e.timeStamp - lastKey < 650 ? query : "") +
            e.key.toLocaleLowerCase("uk");
          lastKey = e.timeStamp;
          const index = enabled.findIndex((i) =>
            options[i].textContent
              .trim()
              .toLocaleLowerCase("uk")
              .startsWith(query),
          );
          if (index >= 0) highlight(index);
        }
      }
      e.preventDefault();
      e.stopPropagation();
    });
  }
  return trigger;
}
