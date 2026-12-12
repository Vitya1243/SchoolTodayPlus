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
  const contacts = new Set();
  let strength = 1;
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
    contacts.delete(state);
  }
  function release() {
    const now = performance.now();
    for (const state of contacts) {
      if (!springs.has(state.node)) continue;
      advance(state, now);
      state.resting = false;
      if (!state.nav) state.x.target = state.y.target = 0;
    }
    contacts.clear();
    if (springs.size) wake();
  }
  function attach(node, event, nav = false) {
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const state = springs.get(node) || { node, x: axis(), y: axis() };
    if (springs.has(node)) advance(state, performance.now());
    state.relaxAt = undefined;
    state.x.target = state.y.target = 0;
    if (node.matches(selectedTab)) state.strip = node.parentElement;
    Object.assign(state, {
      nav,
      dock: node.id === "navigation",
      width: box.width,
      height: box.height,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastMove: event.timeStamp,
      time: performance.now(),
    });
    contacts.add(state);
    return state;
  }
  function start(event, surface) {
    if (!strength || event.target.closest(excluded)) return;
    const tab = event.target.closest(".bottom-nav button[data-primary]");
    if (tab) {
      attach(tab.parentElement, event, true);
      const dock = attach(surface, event);
      if (dock) {
        // Horizontal travel between tab centres belongs to the lens. The dock
        // takes the excess at either end, plus vertical and diagonal pulls.
        const slots = [
          ...tab.parentElement.querySelectorAll("button[data-primary]"),
        ];
        const width = tab.getBoundingClientRect().width;
        const index = slots.indexOf(tab);
        dock.left = -index * width;
        dock.right = (slots.length - index - 1) * width;
      }
      return;
    }
    const node = event.target.closest(glassButtons) || surface;
    if (
      node &&
      !node.matches(
        ".liquid-control,.diary-scale-setting,.navigation-style-setting,.theme-mode-setting",
      )
    ) {
      const state = attach(node, event);
      if (state?.dock) state.left = state.right = 0;
    }
  }
  function sample(state, event, now) {
    advance(state, now);
    let dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (state.dock) {
      const along = Math.max(state.left, Math.min(state.right, dx));
      dx =
        dx - along + Math.sign(along) * Math.min(Math.abs(along), Math.abs(dy));
    }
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
    return true;
  }
  function move(event) {
    const now = performance.now();
    let changed = false;
    for (const state of contacts) {
      if (sample(state, event, now)) changed = true;
    }
    if (changed) wake();
    return changed;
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
        if (!contacts.has(state)) remove(state);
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
      if (settled && !amount && !contacts.has(state)) {
        remove(state);
        continue;
      }
      state.resting = settled && (!nav || !amount);
      if (!state.resting) running = true;
      // Scale the displacement, not time or damping. Limit travel on the
      // floating dock so the bottom safe area still contains the rim.
      const travel = state.dock
        ? Math.min(7, 5.8 * strength)
        : Math.min(
            14,
            Math.min(4.5, 1 + 235 / Math.max(width, height)) * 2 * strength,
          );
      const reach =
        strength *
        (nav ? 0.146 : Math.min(0.144, (state.dock ? 3 : 5.6) / width));
      const rise =
        strength *
        Math.min(0.144, 5.6 / height, (state.dock ? 18 : 12) / width);
      const sx = 1 + reach * (Math.abs(horizontal) - 0.42 * Math.abs(vertical));
      const sy = nav
        ? 1 - 0.08 * strength * amount
        : 1 + rise * (Math.abs(vertical) - 0.42 * Math.abs(horizontal));
      if (!node.hasAttribute("data-liquid-pull"))
        node.setAttribute("data-liquid-pull", nav ? "lens" : "surface");
      for (const target of state.strip ? [node, state.strip] : [node]) {
        const style = target.style;
        style.setProperty(
          "--pull-x",
          (horizontal * (nav ? -1.3 * strength : travel)).toFixed(3) + "px",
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
    contacts.clear();
    for (const state of springs.values()) remove(state);
  }
  function setStrength(value) {
    if (strength === value) return;
    strength = value;
    if (!strength) clear();
    else if (springs.size) {
      for (const state of springs.values()) state.resting = false;
      wake();
    }
  }
  return { start, move, release, clear, frame, setStrength };
}
