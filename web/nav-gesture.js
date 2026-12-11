const holdDelay = 155;
const dragThreshold = 8;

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
    lens.style.removeProperty("--nav-lens-x");
    highlight(null);
    syncLens();
  }
  function place(x) {
    const { step } = contact;
    const offset = Math.max(0, Math.min(step * (buttons.length - 1), x));
    lens.style.setProperty("--nav-lens-x", offset + "px");
    const button = buttons[Math.round(offset / step)];
    contact.destination = button.disabled ? contact.button : button;
    highlight(contact.destination);
    syncLens();
  }
  function lift() {
    if (!contact?.button.matches(".active:not(:disabled)") || !nav.isConnected)
      return;
    const capsule = window.getComputedStyle(nav, "::before");
    const step = parseFloat(capsule.width);
    if (!(step > 0)) return;
    settling = null;
    const start = buttons.indexOf(contact.button) * step;
    const continuing = nav.dataset.navGesture === "settling";
    const first =
      nav.getBoundingClientRect().left + parseFloat(capsule.left) + step / 2;
    const origin = continuing
      ? lens.getBoundingClientRect().left + lens.offsetWidth / 2 - first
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
    const { button, lifted, startY, step, timer, cleanup } = contact;
    clearTimeout(timer);
    cleanup.abort();
    const abort =
      cancelled ||
      Math.abs(event.clientY - startY) > 64 ||
      !button.matches(".active:not(:disabled)");
    if (!lifted) {
      contact = null;
      if (!abort) activate(button.dataset.primary);
      return true;
    }
    if (!abort) place(contact.origin + event.clientX - contact.startX);
    const destination = abort ? button : contact.destination;
    contact = null;
    highlight(null);
    nav.dataset.navGesture = "settling";
    lens.style.setProperty(
      "--nav-lens-x",
      buttons.indexOf(destination) * step + "px",
    );
    const fade =
      !reducedMotion.matches &&
      lens
        .getAnimations()
        .find((animation) => animation.transitionProperty === "opacity");
    if (fade) {
      settling = fade;
      const complete = () => {
        if (settling === fade) rest();
      };
      fade.finished.then(complete, complete);
      syncLens();
    } else rest();
    if (destination !== button) activate(destination.dataset.primary);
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
      if (!contact.lifted && dy > dragThreshold && dy > dx) cancel();
      else if (contact.lifted)
        place(contact.origin + event.clientX - contact.startX);
      else if (dx >= dragThreshold) lift();
    },
    { passive: true },
  );
  nav.addEventListener("lostpointercapture", (event) => finish(event, true));
  nav.addEventListener("contextmenu", (event) => {
    if (event.target.closest?.("button.active")) event.preventDefault();
  });
  return {
    begin(event, button) {
      cancel();
      if (!button.classList.contains("active")) {
        rest();
        return false;
      }
      const cleanup = new window.AbortController();
      contact = {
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
      return true;
    },
    finish,
    cancel,
  };
}
