const holdDelay = 155;
const dragThreshold = 8;

// A vertical tug can turn into a slide. Require deliberate horizontal
// movement in that case so pulling an inactive tab never selects it by accident.
export function tabIntent(dx, dy, previous) {
  if (previous === "slide") return "slide";
  if (previous === "pull") return dx >= 26 ? "slide" : "pull";
  if (dx >= dragThreshold && dx >= dy) return "slide";
  if (dy > dragThreshold && dy > dx) return "pull";
  return "pending";
}

export function capsuleGesture(nav, lens, activate) {
  const window = nav.ownerDocument.defaultView;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const buttons = [...nav.querySelectorAll("button[data-primary]")];
  let contact, preview, settling;

  const syncLens = () =>
    nav.dispatchEvent(
      new window.Event("vtoday-nav-lens-change", { bubbles: true }),
    );
  const highlight = (button) => {
    if (preview === button) return;
    preview?.classList.remove("nav-drag-target");
    preview = button;
    preview?.classList.add("nav-drag-target");
  };
  function rest() {
    settling = null;
    if (!nav.hasAttribute("data-nav-gesture")) return;
    delete nav.dataset.navGesture;
    nav.style.removeProperty("--nav-lens-x");
    highlight(null);
    syncLens();
  }
  function place(x) {
    const { step } = contact;
    const offset = Math.max(0, Math.min(step * (buttons.length - 1), x));
    // The destination follows the pointer immediately. Blend the visible
    // position from the live pill through the existing lift, without a
    // transition on every pointer sample. The lens and pill share this value.
    const { pickup } = contact;
    nav.style.setProperty(
      "--nav-lens-x",
      pickup
        ? `calc(${offset}px + ${(pickup.x - offset) / pickup.remaining ** 2}px * (1 - var(--nav-lens-lift)) * (1 - var(--nav-lens-lift)))`
        : offset + "px",
    );
    // While re-grabbing, the animated pill can still be a whole slot
    // away from the active button. Keep its live visual origin, but pick
    // the destination relative to the slot where the finger landed.
    const target = x - contact.origin + contact.slot;
    const index = Math.max(
      0,
      Math.min(buttons.length - 1, Math.round(target / step)),
    );
    const button = buttons[index];
    contact.destination = button.disabled ? contact.active : button;
    highlight(contact.destination);
    syncLens();
  }
  function lift() {
    if (!contact || contact.button.disabled || !nav.isConnected) return;
    const box = nav.getBoundingClientRect();
    const style = window.getComputedStyle(nav);
    const inset = parseFloat(style.getPropertyValue("--nav-pill-side"));
    // Read slot positions in layout pixels, even when re-grabbing a dock
    // whose glass is still returning to its resting width.
    const width = parseFloat(style.width);
    const step = (width - inset * 2) / buttons.length;
    if (!(step > 0)) return;
    settling = null;
    const start = buttons.indexOf(contact.button) * step;
    const continuing =
      nav.dataset.navGesture === "settling" &&
      contact.button === contact.active;
    const lifted = continuing && lens.getBoundingClientRect();
    const origin = continuing
      ? ((lifted.left + lifted.width / 2 - box.left) * width) / box.width -
        inset -
        step / 2
      : start;
    if (
      contact.button !== contact.active &&
      !reducedMotion.matches &&
      nav.ownerDocument.documentElement.hasAttribute("data-liquid")
    ) {
      const remaining = 1 - Number(style.getPropertyValue("--nav-lens-lift"));
      if (remaining > 0.05) {
        const pill = window.getComputedStyle(nav, "::before");
        contact.pickup = {
          x:
            pill.transform === "none"
              ? buttons.indexOf(contact.active) * step
              : new window.DOMMatrix(pill.transform).m41,
          remaining,
        };
      }
    }
    contact.step = step;
    contact.origin = origin;
    contact.slot = start;
    contact.lifted = true;
    nav.dataset.navGesture = "dragging";
    place(origin + contact.x - contact.startX);
    // Resolve the lifted pose even when the gesture starts and ends in one frame.
    lens.getBoundingClientRect();
  }
  function finish(event, cancelled = false) {
    if (!contact || (event && event.pointerId !== contact.id)) return false;
    const { active, button, lifted, startY, step, timer, cleanup } = contact;
    clearTimeout(timer);
    cleanup.abort();
    // Some iPad touch sequences report (0, 0) only on pointerup.
    // Keep the last measured position, including any real vertical pull.
    const missingEnd =
      event?.pointerType === "touch" &&
      event.clientX === 0 &&
      event.clientY === 0;
    const abort =
      cancelled ||
      contact.intent === "pull" ||
      Math.abs((missingEnd ? contact.y : event.clientY) - startY) > 64 ||
      button.disabled;
    if (!lifted) {
      contact = null;
      if (!abort) activate(button.dataset.primary);
      return true;
    }
    if (!abort)
      place(
        contact.origin +
          (missingEnd ? contact.x : event.clientX) -
          contact.startX,
      );
    const current = nav.querySelector("button.active") || active;
    const destination =
      abort || contact.destination.disabled ? current : contact.destination;
    contact = null;
    highlight(null);
    nav.dataset.navGesture = "settling";
    nav.style.setProperty(
      "--nav-lens-x",
      buttons.indexOf(destination) * step + "px",
    );
    const transitions = reducedMotion.matches
      ? []
      : [...nav.getAnimations(), ...lens.getAnimations()].filter(
          ({ transitionProperty }) =>
            transitionProperty === "--nav-lens-lift" ||
            transitionProperty === "translate",
        );
    if (transitions.length) {
      settling = transitions;
      const complete = () => {
        if (settling === transitions) rest();
      };
      Promise.allSettled(transitions.map(({ finished }) => finished)).then(
        complete,
      );
      syncLens();
    } else rest();
    if (destination !== current) activate(destination.dataset.primary);
    return true;
  }
  const cancel = () => finish(null, true);
  nav.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId !== contact?.id) return;
      contact.x = event.clientX;
      contact.y = event.clientY;
      const dx = Math.abs(event.clientX - contact.startX);
      const dy = Math.abs(event.clientY - contact.startY);
      const elastic =
        !reducedMotion.matches &&
        nav.ownerDocument.documentElement.hasAttribute("data-elastic");
      const intent = tabIntent(dx, dy, contact.intent);
      if (elastic) contact.intent = intent;
      if (intent === "pull" && elastic) {
        // Keep capture: the same contact may start moving across tabs later.
        clearTimeout(contact.timer);
        if (!contact.lifted) return;
      }
      if (!contact.lifted && intent === "pull") cancel();
      else if (contact.lifted)
        place(contact.origin + event.clientX - contact.startX);
      else if (intent === "slide") {
        clearTimeout(contact.timer);
        lift();
      }
    },
    { passive: true },
  );
  nav.addEventListener("lostpointercapture", (event) => finish(event, true));
  nav.addEventListener("contextmenu", (event) => {
    if (event.target.closest?.("button[data-primary]:not(:disabled)"))
      event.preventDefault();
  });
  return {
    begin(event, button) {
      cancel();
      const cleanup = new window.AbortController();
      contact = {
        active: nav.querySelector("button.active") || button,
        id: event.pointerId,
        button,
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        timer: setTimeout(lift, holdDelay),
        cleanup,
      };
      if (event.isTrusted && button.setPointerCapture)
        button.setPointerCapture(event.pointerId);
      const interrupt = () => {
        cancel();
        rest();
      };
      for (const type of ["blur", "resize"]) {
        window.addEventListener(type, interrupt, { signal: cleanup.signal });
      }
    },
    finish,
    cancel,
  };
}
