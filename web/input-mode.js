// Shared across dynamically replaced buttons; compatibility mouse events must
// not turn a real touch into a keyboard-style gallery opening.
const documents = new WeakMap();
export function inputMode(doc) {
  if (documents.has(doc)) return documents.get(doc);
  let kind = doc.defaultView.matchMedia?.("(any-pointer: coarse)").matches
      ? "touch"
      : "keyboard",
    touchAt = -Infinity;
  const roots = new Set();
  const paint = (root) =>
    root.toggleAttribute("data-touch-focus", kind === "touch");
  const setKind = (next) => {
    if (next === kind) return;
    kind = next;
    roots.forEach(paint);
  };
  const now = () => doc.defaultView.performance.now();
  const touch = () => {
    setKind("touch");
    touchAt = now();
  };
  const pointer = (e) => {
    if (e.pointerType === "touch" || e.pointerType === "pen") touch();
    else if (now() - touchAt > 800) setKind("mouse");
  };
  const key = (e) => {
    if (e.isComposing) return;
    const target = e.target;
    // The iOS on-screen keyboard also dispatches key events while editing.
    const editing =
      target?.isContentEditable ||
      target?.matches?.(
        'textarea,input:is(:not([type]),[type="text"],[type="search"],[type="email"],[type="url"],[type="tel"],[type="password"],[type="number"])',
      );
    if (
      e.key === "Tab" ||
      e.key === "Escape" ||
      (!editing &&
        ![
          "Shift",
          "Control",
          "Alt",
          "Meta",
          "Unidentified",
          "Process",
        ].includes(e.key))
    )
      setKind("keyboard");
  };
  function track(target) {
    const root = target.documentElement;
    roots.add(root);
    paint(root);
    const options = { capture: true, passive: true };
    target.addEventListener("touchstart", touch, options);
    target.addEventListener("touchend", touch, options);
    target.addEventListener("pointerdown", pointer, options);
    target.addEventListener("keydown", key, true);
    return () => {
      roots.delete(root);
      target.removeEventListener("touchstart", touch, true);
      target.removeEventListener("touchend", touch, true);
      target.removeEventListener("pointerdown", pointer, true);
      target.removeEventListener("keydown", key, true);
    };
  }
  track(doc);
  const state = { touch: () => kind === "touch", track };
  documents.set(doc, state);
  return state;
}
