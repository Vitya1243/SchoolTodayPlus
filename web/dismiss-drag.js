// Downward intent only. Horizontal scrolling, pinch and interactive controls
// retain their native handling; Touch Events let iOS arbitrate content-at-top.
export function bindDismissDrag(
  surface,
  {
    enabled = () => true,
    canStart = () => true,
    height = () => surface.clientHeight,
    onStart = () => {},
    onMove = () => {},
    onEnd = () => {},
    onCancel = () => {},
    diagonal = false,
  },
) {
  const win = surface.ownerDocument.defaultView;
  let state = null,
    frame = 0,
    suppressUntil = 0;
  const blocked = (target) =>
    target?.closest?.(
      'button,a,input,textarea,select,summary,audio,video,[contenteditable="true"],.table-scroll',
    );
  const now = () => win.performance.now();
  function reset(notify = true) {
    const old = state;
    state = null;
    if (frame) {
      win.cancelAnimationFrame(frame);
      frame = 0;
    }
    if (old?.claimed && notify) onCancel();
  }
  function start(event, point, kind, id) {
    suppressUntil = 0;
    reset();
    if (
      !enabled() ||
      blocked(event.target) ||
      !canStart(event) ||
      surface.ownerDocument.getSelection()?.isCollapsed === false
    )
      return;
    state = {
      kind,
      id,
      x: point.clientX,
      y: point.clientY,
      lastY: point.clientY,
      at: now(),
      lastAt: now(),
      velocity: 0,
      distance: 0,
      claimed: false,
      extent: Math.max(1, height()),
      samples: [{ x: point.clientX, y: point.clientY, t: now() }],
      dx: 0,
      vx: 0,
    };
  }
  function paint() {
    frame = 0;
    if (state?.claimed)
      onMove(state.distance, Math.min(1, state.distance / state.extent), {
        x: diagonal ? state.dx : 0,
      });
  }
  function move(event, point) {
    if (!state) return;
    if (!enabled()) {
      reset();
      return;
    }
    const dx = point.clientX - state.x,
      dy = point.clientY - state.y,
      time = now();
    if (!state.claimed) {
      // Reserve a downward movement before WebKit starts native rubber-band
      // scrolling. Controls and already-scrolled content never enter this path.
      if (
        dy > 0 &&
        dy > Math.abs(dx) * (diagonal ? 0.7 : 1) &&
        event.cancelable
      )
        event.preventDefault();
      if (
        dy < -8 ||
        (Math.abs(dx) > 8 &&
          Math.abs(dx) > Math.abs(dy) * (diagonal ? 1.5 : 1.2))
      ) {
        reset(false);
        return;
      }
      if (dy < 6 || dy < Math.abs(dx) * (diagonal ? 0.7 : 1.2)) return;
      if (!event.cancelable) {
        reset(false);
        return;
      }
      state.claimed = true;
      onStart();
      if (state.kind === "pointer")
        try {
          surface.setPointerCapture(state.id);
        } catch {}
    }
    event.preventDefault();
    state.samples.push({ x: point.clientX, y: point.clientY, t: time });
    while (state.samples.length > 2 && time - state.samples[0].t > 90)
      state.samples.shift();
    const first = state.samples[0],
      elapsed = time - first.t;
    if (elapsed >= 8) {
      state.velocity = (point.clientY - first.y) / elapsed;
      state.vx = (point.clientX - first.x) / elapsed;
    }
    state.dx = point.clientX - state.x;
    state.lastY = point.clientY;
    state.lastAt = time;
    state.distance = Math.max(0, Math.min(dy, state.extent * 1.2));
    if (!frame) frame = win.requestAnimationFrame(paint);
  }
  function end(cancelled = false) {
    const old = state;
    if (!old) return;
    if (!old.claimed) {
      reset(false);
      return;
    }
    if (frame) {
      win.cancelAnimationFrame(frame);
      frame = 0;
    }
    paint();
    const decay = Math.max(0, 1 - (now() - old.lastAt) / 100);
    const velocity = old.velocity * decay,
      velocityX = old.vx * decay;
    const dismiss =
      !cancelled &&
      (old.distance >= Math.min(180, old.extent * 0.24) * 1.6 ||
        (old.distance >= 24 &&
          old.distance + velocity * 140 >= Math.min(180, old.extent * 0.24)));
    state = null;
    suppressUntil = now() + 350;
    if (cancelled) onCancel();
    else
      onEnd({
        dismiss,
        distance: old.distance,
        velocity,
        velocityX,
        x: diagonal ? old.dx : 0,
      });
  }
  const touchStart = (e) => {
    if (e.touches.length !== 1) {
      reset();
      return;
    }
    const p = e.touches[0];
    start(e, p, "touch", p.identifier);
  };
  const touchMove = (e) => {
    if (state?.kind !== "touch") return;
    if (e.touches.length !== 1) {
      reset();
      return;
    }
    const p = [...e.touches].find((t) => t.identifier === state.id);
    if (p) move(e, p);
  };
  const touchEnd = (e) => {
    if (
      state?.kind === "touch" &&
      [...e.changedTouches].some((t) => t.identifier === state.id)
    )
      end();
  };
  const touchCancel = () => {
    if (state?.kind === "touch") end(true);
  };
  const pointerStart = (e) => {
    if (e.pointerType === "touch" || e.isPrimary === false || e.button !== 0)
      return;
    start(e, e, "pointer", e.pointerId);
  };
  const pointerMove = (e) => {
    if (state?.kind === "pointer" && e.pointerId === state.id) move(e, e);
  };
  const pointerEnd = (e) => {
    if (state?.kind === "pointer" && e.pointerId === state.id) end();
  };
  const pointerCancel = (e) => {
    if (state?.kind === "pointer" && e.pointerId === state.id) end(true);
  };
  const click = (e) => {
    if (e.detail !== 0 && now() < suppressUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  const events = [
    ["touchstart", touchStart, { passive: true }],
    ["touchmove", touchMove, { passive: false }],
    ["touchend", touchEnd, { passive: true }],
    ["touchcancel", touchCancel, { passive: true }],
    ["pointerdown", pointerStart, { passive: true }],
    ["pointermove", pointerMove, { passive: false }],
    ["pointerup", pointerEnd, { passive: true }],
    ["pointercancel", pointerCancel, { passive: true }],
    ["click", click, true],
  ];
  const interrupt = () => reset();
  win.addEventListener("resize", interrupt);
  win.addEventListener("blur", interrupt);
  for (const [type, fn, options] of events)
    surface.addEventListener(type, fn, options);
  return {
    cancel: () => reset(false),
    destroy: () => {
      reset(false);
      win.removeEventListener("resize", interrupt);
      win.removeEventListener("blur", interrupt);
      for (const [type, fn, options] of events)
        surface.removeEventListener(type, fn, options);
    },
  };
}
