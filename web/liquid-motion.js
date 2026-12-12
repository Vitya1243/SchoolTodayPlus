// Exact damped oscillator for a constant target over one frame. Keep the
// velocity when a contact reverses or grabs a spring that is still returning.
export function spring(axis, target, dt) {
  const offset = axis.value - target;
  const decay = Math.exp(-25 * dt);
  const cosine = Math.cos(21 * dt);
  const sine = Math.sin(21 * dt) / 21;
  const velocity = axis.velocity;
  axis.value =
    target + decay * (offset * cosine + (velocity + 25 * offset) * sine);
  axis.velocity =
    decay *
    (velocity * cosine - (25 * velocity + (25 ** 2 + 21 ** 2) * offset) * sine);
  if (
    Math.abs(axis.value - target) < 0.0006 &&
    Math.abs(axis.velocity) < 0.025
  ) {
    axis.value = target;
    axis.velocity = 0;
  }
  return axis.value;
}

const excluded =
  "input,textarea,select,label,[contenteditable],a[href],:disabled,[aria-disabled=true]," +
  ".chat-bubble,.sheet-grip,.sheet-header,.profile-photo-preview," +
  ".attachment-viewer,.wall-reaction-choice,.source-document,.lesson-homework";
export const glassButtons =
  ".icon-button,.date-button,.chat-send,.chat-input-line .chat-icon,.chat-contact-tabs button,.wall-reaction-chip," +
  ".wall-reaction-trigger,.accent-option,.other-month-day,.lab-icon-button";
const selectedTab =
  ".date-strip[data-selection] .date-button.selected, .chat-contact-tabs button[aria-pressed=true]";
const axis = () => ({ value: 0, velocity: 0, target: 0 });

// Integrate up to each input sample as well as each paint. A short flick
// between frames must impart momentum even if the next paint is late.
function advance(state, now) {
  const { x, y } = state;
  if (state.nav && now >= state.relaxAt) {
    spring(x, x.target, (state.relaxAt - state.time) / 1000);
    state.time = state.relaxAt;
    state.relaxAt = undefined;
    x.target = 0;
  }
  const dt = (now - state.time) / 1000;
  spring(x, x.target, dt);
  spring(y, y.target, dt);
  state.time = now;
}

export function glassMotion(wake) {
  const springs = new Map();
  let contact;
  function resetShape(node) {
    node.style.removeProperty("--pull-x");
    node.style.removeProperty("--pull-y");
    node.style.removeProperty("--pull-sx");
    node.style.removeProperty("--pull-sy");
    node.style.removeProperty("--pull-light");
  }
  function remove(state) {
    const { node } = state;
    node.removeAttribute("data-liquid-pull");
    if (
      !node.hasAttribute("data-liquid-pressed") &&
      !node.getAnimations().some((a) => a.id === "liquid-touch")
    )
      node.removeAttribute("data-liquid-row");
    resetShape(node);
    if (state.strip) resetShape(state.strip);
    springs.delete(node);
    if (contact === state) contact = null;
  }
  function release() {
    if (!contact) return;
    if (!springs.has(contact.node)) {
      contact = null;
      return;
    }
    advance(contact, performance.now());
    contact.resting = false;
    if (!contact.nav) contact.x.target = contact.y.target = 0;
    contact = null;
    wake();
  }
  function start(event, surface) {
    if (event.target.closest(excluded)) return;
    const tab = event.target.closest(".bottom-nav button[data-primary]");
    const node =
      tab?.parentElement || event.target.closest(glassButtons) || surface;
    if (
      !node ||
      node.matches(
        ".liquid-control,.diary-scale-setting,.navigation-style-setting,.theme-mode-setting",
      )
    )
      return;
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const state = springs.get(node) || { node, x: axis(), y: axis() };
    if (springs.has(node)) advance(state, performance.now());
    state.relaxAt = undefined;
    state.x.target = state.y.target = 0;
    if (node.matches(selectedTab)) state.strip = node.parentElement;
    Object.assign(state, {
      nav: Boolean(tab),
      width: box.width,
      height: box.height,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastMove: event.timeStamp,
      time: performance.now(),
    });
    contact = state;
  }
  function move(event) {
    if (!contact) return false;
    const state = contact;
    const now = performance.now();
    advance(state, now);
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (state.nav) {
      // The gesture controller owns the position. Only sample velocity here.
      const elapsed = Math.min(
        48,
        Math.max(4, event.timeStamp - state.lastMove),
      );
      const speed = (event.clientX - state.lastX) / elapsed;
      state.lastMove = event.timeStamp;
      state.relaxAt = now + 42;
      state.lastX = event.clientX;
      state.x.target = Math.tanh(speed / 1.05);
    } else {
      const distance = Math.hypot(dx, dy);
      if (distance <= 2 && !springs.has(state.node)) return false;
      const resistance =
        Math.tanh(Math.max(0, distance - 2) / 18) / (distance || 1);
      state.x.target = dx * resistance;
      state.y.target = dy * resistance;
    }
    state.resting = false;
    springs.set(state.node, state);
    wake();
    return true;
  }
  function frame() {
    const now = performance.now();
    let running = false;
    for (const state of springs.values()) {
      const { node, nav, width, height, x, y } = state;
      if (!node.isConnected || node.closest("[data-dragging=true]")) {
        remove(state);
        continue;
      }
      if (nav && !node.hasAttribute("data-nav-gesture")) {
        if (state !== contact) remove(state);
        continue;
      }
      if (state.strip && !node.matches(selectedTab)) {
        resetShape(state.strip);
        state.strip = null;
      }
      if (state.resting) continue;
      advance(state, now);
      const horizontal = x.value;
      const vertical = y.value;
      const amount = Math.hypot(horizontal, vertical);
      const settled =
        x.value === x.target &&
        y.value === y.target &&
        !x.velocity &&
        !y.velocity;
      if (settled && !amount && state !== contact) {
        remove(state);
        continue;
      }
      state.resting = settled && (!nav || !amount);
      if (!state.resting) running = true;
      // Conserve most of the apparent volume and bound travel in CSS pixels.
      const travel = Math.min(4.5, 1 + 235 / Math.max(width, height));
      const reach = nav ? 0.073 : Math.min(0.072, 2.8 / width);
      const rise = Math.min(0.072, 2.8 / height, 6 / width);
      const sx = 1 + reach * (Math.abs(horizontal) - 0.42 * Math.abs(vertical));
      const sy = nav
        ? 1 - 0.04 * amount
        : 1 + rise * (Math.abs(vertical) - 0.42 * Math.abs(horizontal));
      if (!node.hasAttribute("data-liquid-pull"))
        node.setAttribute("data-liquid-pull", nav ? "lens" : "surface");
      for (const target of state.strip ? [node, state.strip] : [node]) {
        const style = target.style;
        style.setProperty(
          "--pull-x",
          (horizontal * (nav ? -1.3 : travel)).toFixed(3) + "px",
        );
        style.setProperty("--pull-y", (vertical * travel).toFixed(3) + "px");
        style.setProperty("--pull-sx", sx.toFixed(5));
        style.setProperty("--pull-sy", sy.toFixed(5));
      }
      node.style.setProperty("--pull-light", (amount * 36).toFixed(2) + "%");
    }
    return running;
  }
  function clear() {
    contact = null;
    for (const state of springs.values()) remove(state);
  }
  return { start, move, release, clear, frame };
}
