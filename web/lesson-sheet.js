import { dragSpring } from "./drag-physics.js";
import { bindDismissDrag } from "./dismiss-drag.js"; // Lesson-only motion. Other sheets, navigation and calendar gestures are untouched.
export function createLessonSheet(
  dialog,
  onClosed,
  { onDismiss = () => {} } = {},
) {
  const doc = dialog.ownerDocument,
    win = doc.defaultView;
  let animation = null,
    pending = null,
    resolveClose = null,
    version = 0,
    modality = "keyboard",
    returnFocus = null,
    dragBase = 0,
    dragOpacity = 1;
  const pointer = (e) => {
    modality =
      e.pointerType === "touch" || e.pointerType === "pen" ? "touch" : "mouse";
  };
  const touch = () => {
    modality = "touch";
  };
  const keyboard = () => {
    modality = "keyboard";
  };
  doc.addEventListener("pointerdown", pointer, {
    capture: true,
    passive: true,
  });
  doc.addEventListener("touchstart", touch, { capture: true, passive: true });
  doc.addEventListener("keydown", keyboard, true);
  const reduced = () =>
    win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  function stop() {
    animation?.cancel();
    animation = null;
    delete dialog.dataset.motion;
  }
  function resetDrag() {
    dialog.style.transform = "";
    dialog.style.removeProperty("--dismiss-opacity");
    dialog.style.removeProperty("--dismiss-duration");
    delete dialog.dataset.dragging;
  }
  function returnPanel(gesture = {}) {
    const from = win.getComputedStyle(dialog).transform,
      token = ++version;
    stop();
    delete dialog.dataset.dragging;
    if (reduced() || !dialog.animate) {
      resetDrag();
      return;
    }
    dialog.dataset.motion = "returning";
    const matrix = from === "none" ? null : new win.DOMMatrixReadOnly(from);
    const { frames, ...timing } = dragSpring({
      y: matrix?.m42 || 0,
      vy: gesture.velocity || 0,
      height: dialog.getBoundingClientRect().height,
    });
    dialog.style.setProperty("--dismiss-duration", `${timing.duration}ms`);
    animation = dialog.animate(frames, timing);
    animation.finished
      .then(() => {
        if (token === version) {
          resetDrag();
          stop();
        }
      })
      .catch(() => {});
  }
  const drag = bindDismissDrag(dialog, {
    enabled: () => dialog.open && !pending,
    height: () => dialog.getBoundingClientRect().height,
    canStart: (event) =>
      !!event.target.closest(".sheet-grip,.sheet-header") ||
      (!!event.target.closest("#lesson-content") &&
        dialog.querySelector("#lesson-content").scrollTop <= 0),
    onStart: () => {
      const matrix = win.getComputedStyle(dialog).transform;
      dragBase = matrix === "none" ? 0 : new win.DOMMatrixReadOnly(matrix).m42;
      const opacity = Number(
        win.getComputedStyle(dialog, "::backdrop").opacity,
      );
      dragOpacity = Number.isFinite(opacity) ? opacity : 1;
      version++;
      stop();
      dialog.dataset.dragging = "true";
    },
    onMove: (distance, progress) => {
      dialog.style.transform = `translateY(${dragBase + distance}px)`;
      dialog.style.setProperty(
        "--dismiss-opacity",
        String(dragOpacity * (1 - progress)),
      );
    },
    onEnd: (gesture) =>
      gesture.dismiss ? onDismiss(gesture) : returnPanel(gesture),
    onCancel: () => returnPanel(),
  });
  function finish(token) {
    if (token !== version) return;
    drag.cancel();
    stop();
    resetDrag();
    if (dialog.open) dialog.close();
    const touchFocus = modality === "touch",
      trigger = returnFocus;
    onClosed();
    const clearTouchFocus = () => {
      if (
        version !== token ||
        dialog.open ||
        !touchFocus ||
        modality === "keyboard"
      )
        return;
      const node = doc.activeElement;
      if (node === trigger || node?.closest?.(".lesson-tap")) node?.blur?.();
    };
    clearTouchFocus();
    win.requestAnimationFrame(clearTouchFocus);
    const done = resolveClose;
    pending = null;
    resolveClose = null;
    done?.();
  }
  return {
    get closing() {
      return !!pending;
    },
    open() {
      const from = dialog.open
        ? win.getComputedStyle(dialog).transform
        : "translateY(100%)";
      version++;
      drag.cancel();
      stop();
      resetDrag();
      resolveClose?.();
      resolveClose = null;
      pending = null;
      if (!dialog.open) {
        returnFocus = doc.activeElement;
        dialog.showModal();
      }
      if (reduced() || !dialog.animate) return;
      const token = version;
      dialog.dataset.motion = "opening";
      animation = dialog.animate(
        [{ transform: from }, { transform: "translateY(0)" }],
        { duration: 280, easing: "cubic-bezier(.22,.8,.3,1)", fill: "both" },
      );
      animation.finished
        .then(() => {
          if (token === version && !pending) stop();
        })
        .catch(() => {});
    },
    close({ animate = false, gesture } = {}) {
      if (!dialog.open) return Promise.resolve();
      if (pending && animate) return pending;
      const from = win.getComputedStyle(dialog).transform;
      const opacity = Number(
        win.getComputedStyle(dialog, "::backdrop").opacity,
      );
      if (Number.isFinite(opacity))
        dialog.style.setProperty("--dismiss-opacity", String(opacity));
      if (!gesture) dialog.style.removeProperty("--dismiss-duration");
      drag.cancel();
      delete dialog.dataset.dragging;
      version++;
      const token = version;
      stop();
      if (!animate || reduced() || !dialog.animate) {
        finish(token);
        return Promise.resolve();
      }
      pending = new Promise((resolve) => {
        resolveClose = resolve;
      });
      dialog.dataset.motion = "closing";
      if (gesture) {
        const matrix = from === "none" ? null : new win.DOMMatrixReadOnly(from);
        const { frames, ...timing } = dragSpring({
          y: matrix?.m42 || 0,
          vy: gesture.velocity || 0,
          height: dialog.getBoundingClientRect().height,
          dismiss: true,
        });
        dialog.style.setProperty("--dismiss-duration", `${timing.duration}ms`);
        animation = dialog.animate(frames, timing);
      } else
        animation = dialog.animate(
          [{ transform: from }, { transform: "translateY(100%)" }],
          { duration: 280, easing: "cubic-bezier(.4,0,.7,.2)", fill: "both" },
        );
      animation.finished.then(() => finish(token)).catch(() => {});
      return pending;
    },
    destroy() {
      version++;
      drag.destroy();
      stop();
      resetDrag();
      resolveClose?.();
      doc.removeEventListener("pointerdown", pointer, true);
      doc.removeEventListener("touchstart", touch, true);
      doc.removeEventListener("keydown", keyboard, true);
    },
  };
}
