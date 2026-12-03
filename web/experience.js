// Presentation-only state. No credentials, persistence or upstream writes.
export function routeKey(route) {
  return [
    route.type,
    route.id,
    route.classId || "",
    route.date || "",
    route.subject || "",
    route.week || "",
    route.context || "",
  ].join(":");
}
export function dataKey(route) {
  return routeKey({ ...route, subject: null });
}
export function hasDraft(node) {
  if (
    [...node.querySelectorAll('form[data-operation="write"]')].some((form) =>
      form.hasLocalDraft?.(),
    )
  )
    return true;
  return [
    ...node.querySelectorAll(
      'form[data-operation="write"] input,form[data-operation="write"] textarea,form[data-operation="write"] select',
    ),
  ].some((f) => {
    if (f.type === "file") return f.files?.length > 0;
    if (["checkbox", "radio"].includes(f.type))
      return f.checked !== f.defaultChecked;
    if (f.tagName === "SELECT")
      return [...f.options].some((o) => o.selected !== o.defaultSelected);
    return f.value !== f.defaultValue;
  });
}
export function resetReadFilters(node) {
  for (const f of node.querySelectorAll(
    'form[data-operation="filter"],.read-filters,.week-picker',
  ))
    for (const select of f.querySelectorAll("select")) {
      const offered =
        [...select.options].find((o) => o.defaultSelected) ||
        [...select.options].find((o) => !o.disabled);
      if (offered) select.value = offered.value;
    }
}
export class ViewMemory {
  constructor({ ttl = 120_000, limit = 24, now = () => Date.now() } = {}) {
    this.ttl = ttl;
    this.limit = limit;
    this.now = now;
    this.data = new Map();
    this.views = new Map();
    this.tabs = new Map();
  }
  get(route) {
    const entry = this.data.get(dataKey(route));
    return entry && this.now() - entry.saved < this.ttl ? entry : null;
  }
  peek(route) {
    return this.data.get(dataKey(route)) || null;
  }
  put(route, result, offline = false, { fresh = true } = {}) {
    const key = dataKey(route);
    this.data.delete(key);
    this.data.set(key, {
      result,
      offline,
      saved: fresh ? this.now() : -Infinity,
    });
    while (this.data.size > this.limit)
      this.data.delete(this.data.keys().next().value);
  }
  remember(route, node, result, scroll = 0) {
    const key = routeKey(route);
    this.views.delete(key);
    this.views.set(key, { node, result, scroll, day: route.day });
    while (this.views.size > 8)
      this.views.delete(this.views.keys().next().value);
  }
  clear() {
    this.data.clear();
    this.views.clear();
    this.tabs.clear();
  }
}
export function assessmentTone(type) {
  const s = String(type || "")
    .toLocaleLowerCase("uk-UA")
    .replace(/[’'ʼ]/g, "");
  const name = s.trim().replace(/\s+/g, " ");
  if (!name || /^(?:поточна|оцінка|звичайна оцінка|без типу)$/.test(name))
    return "assessment-regular";
  if (/^домашнє завдання$/.test(name)) return "assessment-homework";
  if (/^самостійна(?: робота)?$/.test(name)) return "assessment-independent";
  if (/^контрольна(?: робота)?$/.test(name)) return "assessment-control";
  if (/^диктант$/.test(name)) return "assessment-dictation";
  if (/^тематична атестація$/.test(name)) return "assessment-thematic";
  return "assessment-neutral";
}
export function subjectsWithMarksFirst(subjects) {
  return [
    ...subjects.filter((s) => s.entries?.length),
    ...subjects.filter((s) => !s.entries?.length),
  ];
}
const activeMotion = new WeakMap();
// Sample the damped response once. The browser interpolates transforms and
// opacity during playback, so fast inputs do not start a frame loop in JS.
const springs = {
  day: {
    duration: 390,
    x: 54,
    y: 8,
    squash: 0.028,
    opacity: 0.76,
    damping: 0.45,
    cycles: 1.12,
  },
  week: {
    duration: 440,
    x: 74,
    y: 12,
    squash: 0.03,
    opacity: 0.66,
    damping: 0.54,
    cycles: 1.12,
  },
  tab: {
    duration: 370,
    x: 36,
    y: 21,
    squash: 0.032,
    opacity: 0.7,
    damping: 0.63,
    cycles: 1.15,
  },
  detail: {
    duration: 390,
    x: 37,
    y: 10,
    squash: 0.016,
    opacity: 0.74,
    damping: 0.62,
    cycles: 1.1,
  },
  subject: {
    duration: 385,
    x: 34,
    y: 10,
    squash: 0.018,
    opacity: 0.73,
    damping: 0.58,
    cycles: 1.12,
  },
  marks: {
    duration: 387,
    x: 0,
    y: 19,
    squash: 0.012,
    opacity: 0.86,
    damping: 0.5,
    cycles: 1.09,
  },
  cards: {
    duration: 355,
    x: 10,
    y: 8,
    squash: 0,
    opacity: 0.94,
    damping: 0.52,
    cycles: 1.09,
  },
  subjects: {
    duration: 360,
    x: 38,
    y: 6,
    squash: 0.022,
    opacity: 0.78,
    damping: 0.61,
    cycles: 1.1,
  },
};

function springFrames(style, direction, interrupted) {
  const { damping, cycles } = style;
  const omega = 2 * Math.PI * cycles;
  const damped = Math.sqrt(1 - damping ** 2);
  const impulse = interrupted ? 0.73 : 1;
  const opacity = interrupted ? Math.max(0.84, style.opacity) : style.opacity;
  return Array.from({ length: 25 }, (_, index) => {
    const offset = index / 24;
    const phase = omega * damped * offset;
    const decay =
      index === 24
        ? 0
        : Math.exp(-damping * omega * offset) *
          (Math.cos(phase) + (damping / damped) * Math.sin(phase)) *
          (1 - Math.max(0, (offset - 0.76) / 0.24) ** 2);
    // Move along the navigation axis first. The smaller perpendicular
    // movement gives the landing a little weight without rocking the text.
    const x = direction * style.x * decay * impulse;
    const y = style.y * decay * (direction && style.x ? 0.48 : 1) * impulse;
    const deformation = style.squash * decay * impulse;
    const scaleX = 1 - deformation;
    const scaleY = 1 - deformation * 0.55;
    return {
      offset,
      opacity: index === 24 ? 1 : 1 - (1 - opacity) * (1 - offset) ** 4,
      transform: `translate3d(${x}px,${y}px,0) scale(${scaleX},${scaleY})`,
    };
  });
}

const springKeyframes = new Map();
function framesFor(kind, direction, interrupted) {
  const index = `${kind}:${direction}:${interrupted}`;
  if (!springKeyframes.has(index))
    springKeyframes.set(
      index,
      springFrames(springs[kind], direction, interrupted),
    );
  return springKeyframes.get(index);
}

export function motion(
  node,
  { direction = 0, sheet = false, kind, delay = 0 } = {},
) {
  if (!node?.animate) return;
  const previous = activeMotion.get(node);
  const interrupted = previous?.playState === "running";
  previous?.cancel();
  if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
    return;

  const spring = springs[kind];
  const duration =
    spring?.duration || (sheet ? 230 : kind === "settle" ? 185 : 215);
  const fade = sheet ? 0.45 : kind === "settle" ? 0.86 : 0.68;
  const frames = spring
    ? framesFor(kind, Math.sign(direction), interrupted)
    : [
        {
          opacity: interrupted ? Math.max(0.9, fade) : fade,
          transform: sheet
            ? "translate3d(0,24px,0)"
            : direction
              ? `translate3d(${direction * (interrupted ? 8.7 : 15)}px,0,0)`
              : `translate3d(0,${kind === "settle" ? 5 : 7}px,0)`,
        },
        { opacity: 1, transform: "translate3d(0,0,0)" },
      ];
  const animation = node.animate(frames, {
    duration: interrupted
      ? Math.round(duration * (spring ? 0.79 : 0.82))
      : duration,
    delay: interrupted ? 0 : delay,
    easing: spring ? "linear" : "cubic-bezier(.19,.73,.25,1)",
    fill: "backwards",
  });
  animation.finished.catch(() => {});
  activeMotion.set(node, animation);
}

// Only horizontal intent in the content area is handled. Vertical pan and pinch stay native.
const gestureDocuments = new WeakMap();
export function gestureClickGuard(node) {
  const doc = node.ownerDocument;
  if (!gestureDocuments.has(doc)) {
    const state = { until: 0 };
    gestureDocuments.set(doc, state);
    doc.addEventListener(
      "click",
      (e) => {
        if (e.target.closest?.(".bottom-nav")) return;
        if (performance.now() < state.until) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    const reset = () => {
      state.until = 0;
    };
    doc.addEventListener("keydown", reset, true);
    doc.addEventListener("pointerdown", reset, true);
  }
  return gestureDocuments.get(doc);
}
export function swipeIntent({ dx, dy, elapsed }) {
  return elapsed <= 850 &&
    Math.abs(dx) >= 55 &&
    Math.abs(dx) > Math.abs(dy) * 1.7
    ? dx < 0
      ? 1
      : -1
    : 0;
}
export function bindSwipe(
  node,
  onSwipe,
  { edge = 28, downward = false, allowDateButtons = false } = {},
) {
  const gesture = gestureClickGuard(node);
  let start;
  let suppressUntil = 0;
  node.addEventListener(
    "pointerdown",
    (e) => {
      start = null;
      suppressUntil = 0;
      gesture.until = 0;
      if (!e.isPrimary || e.pointerType === "mouse" || e.button !== 0) {
        start = null;
        return;
      }
      const interactive = e.target.closest(
        "button,a,input,select,textarea,summary,video,audio,.table-scroll",
      );
      if (
        interactive &&
        !(allowDateButtons && interactive.matches(".date-button"))
      )
        return;
      if (!downward && (e.clientX < edge || e.clientX > innerWidth - edge))
        return;
      start = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        at: performance.now(),
      };
    },
    { passive: true },
  );
  node.addEventListener(
    "pointercancel",
    () => {
      start = null;
    },
    { passive: true },
  );
  node.addEventListener(
    "pointerup",
    (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x,
        dy = e.clientY - start.y;
      const elapsed = performance.now() - start.at;
      const direction = downward
        ? dy > 65 && dy > Math.abs(dx) * 1.7 && elapsed < 850
          ? 1
          : 0
        : swipeIntent({ dx, dy, elapsed });
      start = null;
      if (direction) {
        suppressUntil = performance.now() + 400;
        gesture.until = suppressUntil;
        onSwipe(direction);
      }
    },
    { passive: true },
  );
  node.addEventListener(
    "click",
    (e) => {
      if (performance.now() < suppressUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
}
function loginViewportMotion() {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let node, target, displayed, frame, lastTime;
  const vars = ["height", "top", "compression", "scroll"];
  function paint() {
    for (const name of vars)
      node.style.setProperty(
        "--login-motion-" + name,
        displayed[name].toFixed(2) + "px",
      );
  }
  function tick(now) {
    frame = undefined;
    const dt = Math.min(32, Math.max(1, now - lastTime));
    const blend = reduced.matches ? 1 : 1 - Math.exp(-dt / 55);
    lastTime = now;
    let unsettled = false;
    for (const name of vars) {
      const difference = target[name] - displayed[name];
      if (Math.abs(difference) < 0.65) displayed[name] = target[name];
      else {
        displayed[name] += difference * blend;
        unsettled = true;
      }
    }
    paint();
    if (unsettled && !reduced.matches) frame = requestAnimationFrame(tick);
  }
  return (login, next, snap) => {
    if (
      !login ||
      next.width !== target?.width ||
      reduced.matches ||
      snap ||
      login !== node
    ) {
      cancelAnimationFrame(frame);
      frame = undefined;
      node = login;
      target = next;
      if (login) {
        displayed = { ...next };
        paint();
      }
      return;
    }
    target = next;
    if (next.manualScroll) {
      displayed.scroll = next.scroll;
      node.style.setProperty("--login-motion-scroll", next.scroll + "px");
    }
    if (
      frame === undefined &&
      vars.some((name) => displayed[name] !== next[name])
    ) {
      lastTime = performance.now();
      frame = requestAnimationFrame(tick);
    }
  };
}

export function keyboardViewport(root = document.documentElement) {
  const viewport = window.visualViewport;
  let frame = 0;
  let referenceWidth = window.innerWidth;
  let referenceHeight = Math.max(window.innerHeight, viewport?.height || 0);
  let loginKeyboard = false;
  const updateLoginMotion = loginViewportMotion();
  const loginScrollport = root.querySelector("#login")?.parentElement;
  let manualScrollUntil = 0;
  const preserveManualScroll = () => {
    manualScrollUntil = performance.now() + 500;
  };
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const focused = document.activeElement;
      const editing = focused?.matches(
        "textarea,input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=submit]),[contenteditable=true]",
      );
      const login = root.querySelector("#login:not([hidden])");
      const widthChanged = Math.abs(window.innerWidth - referenceWidth) > 40;
      if (widthChanged || !login) loginKeyboard = false;
      // iOS can blur the field before visualViewport restores its height.
      if ((!editing && !loginKeyboard) || widthChanged) {
        referenceHeight = Math.max(window.innerHeight, viewport?.height || 0);
        referenceWidth = window.innerWidth;
      }
      const shrunk =
        viewport &&
        viewport.scale === 1 &&
        referenceHeight - viewport.height > 120;
      const overlap =
        viewport?.scale === 1 ? referenceHeight - viewport.height : 0;
      loginKeyboard =
        !!login && (loginKeyboard ? overlap > 65 : !!editing && !!shrunk);
      const keyboardOpen = login ? loginKeyboard : !!editing && !!shrunk;
      root.classList.toggle("keyboard-open", keyboardOpen);
      root.classList.toggle(
        "keyboard-portrait",
        keyboardOpen && referenceHeight >= referenceWidth,
      );
      const height =
        viewport?.scale === 1 ? viewport.height : window.innerHeight;
      const top = Math.round(viewport?.scale === 1 ? viewport.offsetTop : 0);
      const visible = Math.round(height);
      const scroll = login?.parentElement.scrollTop || 0;
      root.style.setProperty("--visible-height", `${visible}px`);
      root.style.setProperty("--visible-top", `${top}px`);
      if (login) {
        login.style.setProperty(
          "--login-design-height",
          referenceHeight + "px",
        );
        login.style.setProperty("--login-scroll-raw", scroll + "px");
      }
      updateLoginMotion(
        login,
        {
          width: referenceWidth,
          height: visible,
          top,
          compression: keyboardOpen ? visible : Math.max(visible, 640),
          scroll,
          manualScroll: performance.now() < manualScrollUntil,
        },
        viewport?.scale !== 1,
      );
      root.style.setProperty(
        "--chat-keyboard-overlap",
        `${Math.max(0, referenceHeight - height)}px`,
      );
    });
  };
  loginScrollport?.addEventListener("touchmove", preserveManualScroll, {
    passive: true,
  });
  loginScrollport?.addEventListener("wheel", preserveManualScroll, {
    passive: true,
  });
  loginScrollport?.addEventListener(
    "scroll",
    () => {
      const login = loginScrollport.querySelector("#login:not([hidden])");
      if (!login) return;
      const offset = loginScrollport.scrollTop + "px";
      login.style.setProperty("--login-scroll-raw", offset);
      if (performance.now() < manualScrollUntil) {
        preserveManualScroll();
        login.style.setProperty("--login-motion-scroll", offset);
      }
      update();
    },
    { passive: true },
  );
  viewport?.addEventListener("resize", update, { passive: true });
  viewport?.addEventListener("scroll", update, { passive: true });
  document.addEventListener("focusin", update);
  document.addEventListener("focusout", update);
  window.addEventListener("resize", update, { passive: true });
  update();
}
