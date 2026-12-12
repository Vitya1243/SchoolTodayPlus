const holdDelay = 155;
const dragThreshold = 8;

// Both the lens and the dock must commit to the same gesture direction.
export function tabIntent(dx, dy) {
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
    nav.style.setProperty("--nav-lens-x", offset + "px");
    const button = buttons[Math.round(offset / step)];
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
    contact.step = step;
    contact.origin = origin;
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
    const abort =
      cancelled || Math.abs(event.clientY - startY) > 64 || button.disabled;
    if (!lifted) {
      contact = null;
      if (!abort) activate(button.dataset.primary);
      return true;
    }
    if (!abort) place(contact.origin + event.clientX - contact.startX);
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
      const dx = Math.abs(event.clientX - contact.startX);
      const dy = Math.abs(event.clientY - contact.startY);
      const intent = tabIntent(dx, dy);
      if (intent === "slide") contact.sliding = true;
      // A vertical pull on a held, inactive tab must not activate it.
      const pullDock =
        !contact.sliding &&
        !reducedMotion.matches &&
        nav.ownerDocument.documentElement.hasAttribute("data-elastic");
      if ((!contact.lifted || pullDock) && intent === "pull") cancel();
      else if (contact.lifted)
        place(contact.origin + event.clientX - contact.startX);
      else if (intent === "slide") lift();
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
