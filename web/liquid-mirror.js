// The WebKit compositor cannot displace a CSS backdrop with an SVG URL. Paint
// a few inert, clipped copies into each lens instead. The live scene keeps its
// original paint, stacking contexts, scrolling and hit testing.
const sceneSelector =
  ".lesson-card, .subject-summary, .subject-row, .grade-entry, .menu-row, " +
  ".wall-post, .other-conversation, .other-record, .other-book, .chat-row, " +
  ".profile-identity, .setting-row, .lab-course-row, .lab-material-body";
const mediaSelector =
  "img, picture source, iframe, script, style, link, object, embed, video, audio";
let sceneStyles;

function getSceneStyles() {
  if (sceneStyles) return sceneStyles;
  const base = [...document.styleSheets].find((sheet) =>
    /\/style(?:\.[a-f0-9]+)?\.css$/.test(sheet.href || ""),
  );
  const sheet = new CSSStyleSheet();
  sheet.replaceSync([...base.cssRules].map((rule) => rule.cssText).join("\n"));
  return (sceneStyles = sheet);
}

function putImage(original, copy) {
  copy.removeAttribute("srcset");
  copy.removeAttribute("src");
  if (!original.complete || !original.naturalWidth) return;
  if (original.currentSrc.startsWith("blob:")) {
    copy.src = original.currentSrc;
    return;
  }
  // Reuse already decoded pixels. Mirroring never fetches media or starts a
  // second video/audio player, including for private attachments.
  const bitmap = document.createElement("canvas");
  const box = original.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const scale = Math.min(
    1,
    768 / Math.max(original.naturalWidth, original.naturalHeight),
  );
  bitmap.width = Math.max(1, Math.round(original.naturalWidth * scale));
  bitmap.height = Math.max(1, Math.round(original.naturalHeight * scale));
  const ctx = bitmap.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(original, 0, 0, bitmap.width, bitmap.height);
  const style = getComputedStyle(original);
  Object.assign(bitmap.style, {
    display: style.display,
    width: box.width + "px",
    height: box.height + "px",
    verticalAlign: style.verticalAlign,
    objectFit: style.objectFit,
    objectPosition: style.objectPosition,
    borderRadius: style.borderRadius,
  });
  copy.replaceWith(bitmap);
}

function mirror(node, view) {
  const replica = document
    .createElement("template")
    .content.ownerDocument.importNode(node, true);
  const originals = [...node.querySelectorAll(mediaSelector)];
  for (const [i, item] of [
    ...replica.querySelectorAll(mediaSelector),
  ].entries()) {
    if (item.matches("img")) putImage(originals[i], item);
    else item.remove();
  }
  for (const child of replica.querySelectorAll("[id]"))
    child.removeAttribute("id");
  replica.removeAttribute("id");
  replica.classList.add("optics-copy");
  // Preserve the descendant selectors that give cards and message bubbles
  // their appearance, without introducing a second routed UI into the page.
  let context = replica;
  for (
    let parent = node.parentElement;
    parent && parent !== view;
    parent = parent.parentElement
  ) {
    const wrapper = document.createElement("div");
    wrapper.className = parent.className;
    wrapper.classList.add("optics-context");
    wrapper.append(context);
    context = wrapper;
  }
  const piece = document.createElement("div");
  piece.className = "optics-piece";
  piece.append(context);
  return piece;
}

const layerCss = `
  .optics-scene { position:absolute; inset:0; overflow:hidden; background:var(--bg);
    transform:translateZ(0) scale(var(--liquid-scale-x), var(--liquid-scale-y)) }
  .optics-tint { position:absolute; inset:0;
    background-color:var(--liquid-pane-tint); background-image:var(--liquid-lighting) }
  .optics-piece { position:absolute; top:0; left:0; contain:layout style }
  .optics-context { display:contents !important }
  .optics-copy { margin:0 !important; width:100% !important; height:100% !important;
    position:relative !important; inset:auto !important; z-index:auto !important;
    transform:none !important; translate:none !important; animation:none !important }
`;
let layerStyles;

export function glassMirror(target) {
  const layer = document.createElement("div");
  layer.className = "liquid-pane";
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  const renderer = document.createElement("div");
  renderer.className = "liquid-pane-renderer";
  const shadow = renderer.attachShadow({ mode: "closed" });
  layer.append(renderer);
  if (!layerStyles) {
    layerStyles = new CSSStyleSheet();
    layerStyles.replaceSync(layerCss);
  }
  shadow.adoptedStyleSheets = [getSceneStyles(), layerStyles];
  const scene = document.createElement("div");
  scene.className = "optics-scene";
  const tint = document.createElement("div");
  tint.className = "optics-tint";
  shadow.append(scene, tint);
  target.prepend(layer);
  return { layer, scene, pieces: new Map() };
}

export function glassSources(view) {
  return [...view.querySelectorAll(sceneSelector)].filter(
    (node) => !node.parentElement.closest(sceneSelector),
  );
}

export function updateGlassMirror(state, view, pieces, lens, revisions) {
  const visible = new Set();
  for (const { node, box, clip } of pieces) {
    if (
      clip.right <= lens.left ||
      clip.left >= lens.right ||
      clip.bottom <= lens.top ||
      clip.top >= lens.bottom
    )
      continue;
    visible.add(node);
    const revision = revisions.get(node);
    let record = state.pieces.get(node);
    if (!record || record.revision !== revision) {
      const element = mirror(node, view);
      if (record) record.element.replaceWith(element);
      else state.scene.append(element);
      record = { element, revision };
      state.pieces.set(node, record);
    }
    const placement = `${box.left - lens.left}/${box.top - lens.top}/${box.width}/${box.height}/${clip.left}/${clip.top}/${clip.right}/${clip.bottom}`;
    if (placement === record.placement) continue;
    record.placement = placement;
    const pixel = (value) => value + "px";
    Object.assign(record.element.style, {
      transform: `translate3d(${pixel(box.left - lens.left)}, ${pixel(box.top - lens.top)}, 0)`,
      width: pixel(box.width),
      height: pixel(box.height),
      clipPath: `inset(${pixel(clip.top - box.top)} ${pixel(box.right - clip.right)} ${pixel(box.bottom - clip.bottom)} ${pixel(clip.left - box.left)})`,
    });
  }
  for (const [node, record] of state.pieces) {
    if (visible.has(node)) continue;
    record.element.remove();
    state.pieces.delete(node);
  }
  state.layer.hidden = !state.pieces.size;
}
