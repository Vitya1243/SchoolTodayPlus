import { tabIntent } from "./nav-gesture.js";

// Exact damped oscillator for a constant target over one frame. Keep the
// velocity when a contact reverses or grabs a spring that is still returning.
export function spring(axis, target, dt, frequency = 21, damping = 25) {
  const offset = axis.value - target;
  const decay = Math.exp(-damping * dt);
  const cosine = Math.cos(frequency * dt);
  const sine = Math.sin(frequency * dt) / frequency;
  const velocity = axis.velocity;
  axis.value =
    target + decay * (offset * cosine + (velocity + damping * offset) * sine);
  axis.velocity =
    decay *
    (velocity * cosine -
      (damping * velocity + (damping ** 2 + frequency ** 2) * offset) * sine);
  if (
    Math.abs(axis.value - target) < 0.0006 &&
    Math.abs(axis.velocity) < 0.025
  ) {
    axis.value = target;
    axis.velocity = 0;
  }
  return axis.value;
}

export const compactSelector =
  ".app-header:not([hidden]) :is(.section-title, .icon-button):not([hidden]), button.glass-control:not([hidden])";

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

// Distance to half stretch grows with the surface. The remaining range
// approaches zero gradually even on pulls several times the button width.
export function pullAmount(distance, mobility) {
  const travel = Math.max(0, distance - 2);
  return travel / (travel + 34 - 18 * mobility);
}

export function lensShape(horizontal, vertical, strength) {
  // At 100% match the old 200% stretch, with diminishing extra gain above
  // that point. The small lag behind the finger keeps its original gain.
  const extra = Math.max(0, strength - 1);
  const gain = Math.min(1, strength) + extra / (1 + 1.5 * extra);
  const strain = gain * Math.abs(horizontal);
  // Signed compression crosses zero on recovery. Let the glass rise back
  // slightly above centre while it recovers its full height.
  const compression = gain * vertical;
  return {
    tx: -1.3 * strength * horizontal,
    ty: 2.2 * compression,
    sx: 1 + 0.292 * strain,
    sy: 1 - 0.185 * compression,
  };
}

function surfaceShape(
  { width, height, mobility, dock, markRow },
  horizontal,
  vertical,
  strength,
) {
  // Anchor large surfaces. On the dock only the cubic part of the
  // displacement remains, so small pulls change its shape in place.
  const load = horizontal ** 2 + vertical ** 2;
  // Wide marks and subjects are individual rows, not full-size panels.
  const travel = 0.45 + 6.7 * mobility + 1.45 * load + (markRow ? 2.4 : 0);
  const reach = Math.min(0.144, (dock ? 7 : 5.6) / width);
  const rise = Math.min(0.144, 5.6 / height);
  const x = Math.abs(horizontal);
  const y = Math.abs(vertical);
  return {
    tx: horizontal * strength * (dock ? 2.1 * load : travel),
    ty: vertical * strength * (dock ? 3.6 * load : travel),
    sx: 1 + strength * reach * (x - 0.42 * y),
    sy: 1 + strength * rise * (y - 0.42 * x),
  };
}

// Same decay envelope, faster vertical mode for one small rebound.
export const verticalFrequency = 41;

// The first extremum is at π / frequency. Carry the same velocity through
// release, including taps shorter than a frame and re-grabs during rebound.
export function pressScale(press, dt) {
  return press.target
    ? spring(press, press.target, dt, 21, 15)
    : spring(press, 0, dt, 15.5, 6.2);
}

// Integrate up to each input sample as well as each paint. A short flick
// between frames must impart momentum even if the next paint is late.
function advance(state, now) {
  const { x, y } = state;
  if (state.nav && now >= state.relaxAt) {
    const impulse = (state.relaxAt - state.time) / 1000;
    spring(x, x.target, impulse);
    spring(y, y.target, impulse, verticalFrequency);
    state.time = state.relaxAt;
    state.relaxAt = undefined;
    x.target = y.target = 0;
  }
  const dt = (now - state.time) / 1000;
  if (state.press && !state.press.target) {
    spring(x, 0, dt, 16, 10);
    spring(y, 0, dt, 16, 10);
  } else {
    spring(x, x.target, dt);
    spring(y, y.target, dt, state.nav ? verticalFrequency : undefined);
  }
  if (state.light) spring(state.light, state.light.target, dt);
  if (state.press) pressScale(state.press, dt);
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
      if (state.press) state.press.target = 0;
      if (!state.nav) state.x.target = state.y.target = state.light.target = 0;
    }
    contacts.clear();
    if (springs.size) wake();
  }
  function attach(node, event, nav = false) {
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const state = springs.get(node) || { node, x: axis(), y: axis() };
    const now = performance.now();
    if (springs.has(node)) advance(state, now);
    // A re-grab sees a transformed client rect. Keep the resting geometry.
    const { width, height, top } = state.press ? state : box;
    state.relaxAt = undefined;
    state.x.target = state.y.target = 0;
    if (!nav) {
      state.light ??= axis();
      state.light.target = 0;
    }
    if (node.matches(selectedTab)) state.strip = node.parentElement;
    Object.assign(state, {
      nav,
      dock: node.id === "navigation",
      intent: null,
      markRow: node.matches(".subject-row, .grade-entry"),
      mobility: 1 / (1 + (Math.max(width, height) / 130) ** 2),
      width,
      height,
      top,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastMove: event.timeStamp,
      time: now,
    });
    contacts.add(state);
    return state;
  }
  function start(event, surface) {
    if (
      !strength ||
      (!surface.matches(compactSelector) && event.target.closest(excluded))
    )
      return;
    const tab = event.target.closest(".bottom-nav button[data-primary]");
    if (tab) {
      attach(tab.parentElement, event, true);
      const dock = attach(surface, event);
      if (dock) {
        // Horizontal travel between tab centres belongs to the lens. The dock
        // takes the excess at either end, plus vertical and diagonal pulls.
        dock.intent = "pending";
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
      if (state && node.matches(compactSelector)) {
        state.press ??= axis();
        // Limit the growth of long titles to the same clearance as a
        // 44px button. Keep the text and avatars proportional.
        state.press.target =
          (Math.min(44, state.width, state.height) * 0.35) /
          Math.max(state.width, state.height);
        state.resting = false;
        springs.set(node, state);
        wake();
      }
    }
  }
  function sample(state, event, now) {
    advance(state, now);
    let dx = event.clientX - state.startX;
    let dy = event.clientY - state.startY;
    if (state.intent)
      state.intent = tabIntent(Math.abs(dx), Math.abs(dy), state.intent);
    if (state.intent === "pending") return false;
    if (state.intent === "slide") {
      dx -= Math.max(state.left, Math.min(state.right, dx));
      // Ignore incidental drift while sliding. A deliberate vertical tug
      // continues to stretch the dock without stealing the lens gesture.
      dy = Math.sign(dy) * Math.max(0, Math.abs(dy) - 10);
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
      state.y.target = Math.abs(state.x.target);
    } else {
      const distance = Math.hypot(dx, dy);
      if (distance <= 2 && !springs.has(state.node)) return false;
      // Contact illumination keeps its original, faster response.
      state.light.target = Math.tanh(Math.max(0, distance - 2) / 18);
      const resistance = pullAmount(distance, state.mobility) / (distance || 1);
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
      const { node, nav, light, press, x, y } = state;
      // Refresh can move back into the diary during a rebound.
      if (
        !node.isConnected ||
        (press && !node.matches(compactSelector)) ||
        node.closest("[data-dragging=true]")
      ) {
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
        !y.velocity &&
        (!press || (press.value === press.target && !press.velocity)) &&
        (!light || (light.value === light.target && !light.velocity));
      if (settled && !amount && !contacts.has(state)) {
        remove(state);
        continue;
      }
      state.resting = settled && (!nav || !amount);
      if (!state.resting) running = true;
      const shape = nav
        ? lensShape(horizontal, vertical, strength)
        : surfaceShape(state, horizontal, vertical, strength);
      if (press) {
        const growth = press.value * Math.min(1, strength);
        shape.sx *= 1 + growth;
        shape.sy *= 1 + growth;
        // A standalone viewport may have a safe area, a browser tab only
        // 4px. Leave space for the upper rim on a stationary press.
        shape.ty +=
          growth * Math.max(0, state.height / 2 - (state.top - 1) / 0.38);
      }
      const { tx, ty, sx, sy } = shape;
      const mode = nav ? "lens" : press && !amount ? "press" : "surface";
      if (node.dataset.liquidPull !== mode) node.dataset.liquidPull = mode;
      for (const target of state.strip ? [node, state.strip] : [node]) {
        const style = target.style;
        style.setProperty("--pull-x", tx.toFixed(3) + "px");
        style.setProperty("--pull-y", ty.toFixed(3) + "px");
        style.setProperty("--pull-sx", sx.toFixed(5));
        style.setProperty("--pull-sy", sy.toFixed(5));
      }
      node.style.setProperty(
        "--pull-light",
        (Math.abs(light?.value ?? amount) * 36).toFixed(2) + "%",
      );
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
