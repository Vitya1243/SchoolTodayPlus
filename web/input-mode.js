// Shared across dynamically replaced buttons; compatibility mouse events must
// not turn a real touch into a keyboard-style gallery opening.
const documents = new WeakMap();
export function inputMode(doc) {
  if (documents.has(doc)) return documents.get(doc);
  let kind = doc.defaultView.matchMedia?.("(any-pointer: coarse)").matches
      ? "touch"
      : "keyboard",
    touchAt = -Infinity;
  const now = () => doc.defaultView.performance.now();
  const touch = () => {
    kind = "touch";
    touchAt = now();
  };
  doc.addEventListener("touchstart", touch, { capture: true, passive: true });
  doc.addEventListener("touchend", touch, { capture: true, passive: true });
  doc.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch" || e.pointerType === "pen") touch();
      else if (now() - touchAt > 800) kind = "mouse";
    },
    { capture: true, passive: true },
  );
  doc.addEventListener(
    "keydown",
    (e) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key))
        kind = "keyboard";
    },
    true,
  );
  const state = { touch: () => kind === "touch" };
  documents.set(doc, state);
  return state;
}
