// Presentation-only state. No credentials, persistence or upstream writes.
// During iOS viewport bounce even fixed layers report the document's
// overshoot. A native inner scrollport exposes the moving content and the
// stationary glass in a single coordinate system, including during inertia.
let pagePort, dateObserver;

export function installPageScroll() {
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!ios) return;
  pagePort = document.body;
  document.documentElement.classList.add("native-page");
}

export function pageScroller() {
  return pagePort || document.scrollingElement;
}

export function pageOffset() {
  if (!pagePort) return window.scrollY;
  // Save a real page position, never a transient elastic displacement.
  return Math.max(
    0,
    Math.min(pagePort.scrollTop, pagePort.scrollHeight - pagePort.clientHeight),
  );
}

export function restorePage(y) {
  (pagePort || window).scrollTo(0, y);
}

// Keep the date controls out of the bouncing layer. Reserve their natural
// height in the list, including after text zoom or an orientation change.
function setDateSize(target, value) {
  const bar = target.matches(".diary-top");
  const owner = bar ? target.closest(".app-shell") : target;
  const name = bar ? "--dates-height" : "--daybook-width";
  const pixels = value + "px";
  if (owner.style.getPropertyValue(name) !== pixels)
    owner.style.setProperty(name, pixels);
}

function resizeDates(entries) {
  for (const { target, borderBoxSize, contentRect } of entries) {
    if (!target.isConnected) continue;
    setDateSize(
      target,
      target.matches(".diary-top")
        ? (borderBoxSize?.[0]?.blockSize ?? target.offsetHeight)
        : contentRect.width,
    );
  }
}

export function pinDiaryDates(daybook) {
  if (!pagePort) return;
  dateObserver?.disconnect();
  if (!daybook) return;
  const bar = daybook.querySelector(".diary-top");
  // Size synchronously before restoring history. No work on scroll.
  setDateSize(daybook, daybook.getBoundingClientRect().width);
  setDateSize(bar, bar.offsetHeight);
  dateObserver ??= new ResizeObserver(resizeDates);
  dateObserver.observe(daybook);
  dateObserver.observe(bar, { box: "border-box" });
}

export function routeKey(route) {
  return [
    route.type,
    route.id,
    route.classId || "",
    route.date || "",
    route.subject || "",
    route.week || "",
    [route.context, route.contactCategory].filter(Boolean).join("/"),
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
      select.syncChoice?.();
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
const navigationMotion = {
  day: { duration: 425, x: 18, y: 3, opacity: 0.94 },
  week: { duration: 465, x: 27, y: 4, opacity: 0.91 },
  tab: { duration: 405, x: 11, y: 5, opacity: 0.95 },
  detail: { duration: 420, x: 15, y: 5, opacity: 0.93 },
  subject: { duration: 425, x: 13, y: 4, opacity: 0.94 },
  subjects: { duration: 405, x: 14, y: 3, opacity: 0.95 },
  marks: { duration: 380, x: 0, y: 5, opacity: 0.97 },
  rail: { duration: 365, x: 44, y: 0, opacity: 0.46 },
  workspace: { duration: 410, x: 76, y: 0, opacity: 0.54 },
  settle: { duration: 295, x: 0, y: 4, opacity: 0.94 },
};

const navigationEase = "cubic-bezier(.29,.10,.25,1)";

function dayRetargetFrames(node, direction) {
  const { opacity, transform } = getComputedStyle(node);
  const position = new DOMMatrixReadOnly(
    transform === "none" ? undefined : transform,
  );
  // Keep the painted position on interruption, then give the incoming day a
  // short directional cue before settling. The carry stays bounded on bursts.
  const nextX = position.m41 * 0.25 + Math.sign(direction) * 8;
  const nextY = position.m42 * 0.25 + (direction ? 0 : 2);
  return [
    {
      opacity,
      transform: `translate3d(${position.m41}px,${position.m42}px,0)`,
      easing: "cubic-bezier(.35,.10,.45,1)",
    },
    {
      offset: 0.29,
      opacity: Math.min(Number(opacity), 0.97),
      transform: `translate3d(${nextX}px,${nextY}px,0)`,
      easing: navigationEase,
    },
    { opacity: 1, transform: "translate3d(0,0,0)" },
  ];
}

export function motion(node, { direction = 0, sheet = false, kind } = {}) {
  if (!node?.animate) return;
  const previous = activeMotion.get(node);
  if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    previous?.animation.cancel();
    return;
  }

  const interrupted = previous?.animation.playState === "running";
  const retarget = kind === "day" && interrupted && previous.kind === kind;
  const frames = retarget ? dayRetargetFrames(node, direction) : null;
  previous?.animation.cancel();

  const style = navigationMotion[kind];
  const fade = style?.opacity ?? (sheet ? 0.45 : 0.68);
  const x = sheet
    ? 0
    : Math.sign(direction) * (style?.x ?? (interrupted ? 8.7 : 15));
  const y = x ? 0 : sheet ? 24 : (style?.y ?? 7);
  const duration =
    style?.duration ??
    (interrupted ? Math.round((sheet ? 230 : 215) * 0.82) : sheet ? 230 : 215);
  const animation = node.animate(
    frames ?? [
      {
        opacity: interrupted ? Math.max(0.9, fade) : fade,
        transform: `translate3d(${x}px,${y}px,0)`,
      },
      { opacity: 1, transform: "translate3d(0,0,0)" },
    ],
    {
      duration,
      easing: retarget
        ? "linear"
        : style
          ? navigationEase
          : "cubic-bezier(.19,.73,.25,1)",
      fill: "backwards",
    },
  );
  animation.finished.catch(() => {});
  activeMotion.set(node, { animation, kind });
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
