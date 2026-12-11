// WebKit cannot displace a CSS backdrop with an SVG URL. Each lens paints
// the intersecting part of the app in its own isolated, inert shadow tree.
const ignored =
  "dialog, script, style, link, meta, template, source, .liquid-pane";
const media = "img, iframe, object, embed, video, audio";
const clipOverflow = /^(auto|scroll|hidden|clip)$/;
let sceneStyles;
let layerStyles;

function getSceneStyles() {
  if (sceneStyles) return sceneStyles;
  const sheets = [...document.styleSheets].filter((sheet) =>
    /\/(?:style|glass)(?:\.[a-f0-9]+)?\.css$/.test(sheet.href || ""),
  );
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    sheets
      .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
      .join("\n")
      .replace(/:root\b/g, ".optics-scene"),
  );
  return (sceneStyles = sheet);
}

function picture(original, copy) {
  copy.removeAttribute("srcset");
  copy.removeAttribute("src");
  if (!original.complete || !original.naturalWidth) return copy;
  if (original.currentSrc.startsWith("blob:")) {
    copy.loading = "eager";
    copy.src = original.currentSrc;
    return copy;
  }
  // Paint pixels already decoded by the app. No second attachment request.
  const box = original.getBoundingClientRect();
  if (!box.width || !box.height) return copy;
  const bitmap = document.createElement("canvas");
  const scale = Math.min(
    1,
    768 / Math.max(original.naturalWidth, original.naturalHeight),
  );
  bitmap.width = Math.max(1, Math.round(original.naturalWidth * scale));
  bitmap.height = Math.max(1, Math.round(original.naturalHeight * scale));
  const ctx = bitmap.getContext("2d");
  if (!ctx) return copy;
  ctx.drawImage(original, 0, 0, bitmap.width, bitmap.height);
  const style = getComputedStyle(original);
  bitmap.className = copy.className;
  Object.assign(bitmap.style, {
    display: style.display,
    width: box.width + "px",
    height: box.height + "px",
    verticalAlign: style.verticalAlign,
    objectFit: style.objectFit,
    objectPosition: style.objectPosition,
    borderRadius: style.borderRadius,
  });
  return bitmap;
}

function mirror({ node, surface }, root) {
  const inert = document.createElement("template").content.ownerDocument;
  let replica = inert.importNode(node, !surface);
  if (surface) {
    for (const child of node.childNodes)
      if (child.nodeType === Node.TEXT_NODE)
        replica.append(inert.importNode(child, true));
    // Flex/grid tracks of an empty wrapper must not reflow its own paint.
    replica.classList.add("optics-surface");
  } else if (node.matches("img")) {
    replica = picture(node, replica);
  } else {
    const originals = [...node.querySelectorAll(media)];
    for (const [i, item] of [...replica.querySelectorAll(media)].entries()) {
      if (item.matches("img")) item.replaceWith(picture(originals[i], item));
      else item.remove();
    }
    for (const item of replica.querySelectorAll(ignored)) item.remove();
  }
  replica.classList.add("optics-copy");
  let context = replica;
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const wrapper = inert.importNode(parent, false);
    wrapper.classList.add("optics-context");
    wrapper.append(context);
    context = wrapper;
    if (parent === root) break;
  }
  const piece = document.createElement("div");
  piece.className = "optics-piece";
  const position = document.createElement("div");
  position.className = "optics-position";
  position.append(context);
  piece.append(position);
  return { piece, position };
}

const layerCss = `
  .optics-scene { display:grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    width:100%; height:100%; overflow:hidden; background:var(--bg) }
  .optics-piece { grid-area:1 / 1; place-self:start; }
  .optics-context { display:contents !important }
  .optics-copy { box-sizing:border-box !important; content-visibility:visible !important;
    margin:0 !important; width:100% !important; height:100% !important;
    position:static !important; inset:auto !important; z-index:auto !important;
    transform:none !important; translate:none !important }
  .optics-copy, .optics-copy *, .optics-copy::before, .optics-copy::after,
  .optics-copy *::before, .optics-copy *::after {
    animation:none !important; transition:none !important }
  .optics-surface { display:block !important }
`;

export function glassMirror(target, svg) {
  const layer = document.createElement("div");
  layer.className = "liquid-pane";
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  const renderer = document.createElement("div");
  renderer.className = "liquid-pane-renderer";
  const shadow = renderer.attachShadow({ mode: "closed" });
  const defs = svg("defs", {});
  const sceneObject = svg("foreignObject", { width: "100%", height: "100%" });
  sceneObject.append(renderer);
  // Filtering the SVG group keeps displacement and blur on the same
  // surface in WebKit. CSS URL filters on the HTML host can lose its paint
  // when the browser composites that host as part of a sticky glass panel.
  const sample = svg("g", { class: "liquid-pane-sample" }, sceneObject);
  layer.append(svg("svg", { class: "liquid-pane-svg" }, defs, sample));
  if (!layerStyles) {
    layerStyles = new CSSStyleSheet();
    layerStyles.replaceSync(layerCss);
  }
  shadow.adoptedStyleSheets = [getSceneStyles(), layerStyles];
  const scene = document.createElement("div");
  scene.className = "optics-scene";
  shadow.append(scene);
  target.prepend(layer);
  return { layer, defs, sample, scene, pieces: new Map() };
}

function paintedWrapper(node, style) {
  return (
    style.backgroundImage !== "none" ||
    !["transparent", "rgba(0, 0, 0, 0)"].includes(style.backgroundColor) ||
    style.boxShadow !== "none" ||
    ["Top", "Right", "Bottom", "Left"].some(
      (side) => parseFloat(style["border" + side + "Width"]) > 0,
    ) ||
    [...node.childNodes].some(
      (child) => child.nodeType === Node.TEXT_NODE && child.data.trim(),
    )
  );
}

export function glassSources(root, hosts) {
  const foreground = new Set(hosts);
  const containsGlass = new Set();
  for (const host of foreground)
    for (
      let node = host.parentElement;
      node && node !== root;
      node = node.parentElement
    )
      containsGlass.add(node);

  const sources = new Map();
  function visit(node, clips) {
    if (node.matches(ignored) || foreground.has(node)) return;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility !== "visible") return;
    const { width, height } = node.getBoundingClientRect();
    const box = width > 0 && height > 0;
    const scrolling =
      /^(auto|scroll)$/.test(style.overflowX) ||
      /^(auto|scroll)$/.test(style.overflowY);
    // Keep compact subtrees intact so their own layout still paints normally.
    // Index the children of long or scrolling containers individually.
    const split =
      containsGlass.has(node) ||
      (node.childElementCount && (!box || height > 260 || scrolling));
    if (box && (!split || paintedWrapper(node, style))) {
      if (!node.matches(media) || node.matches("img"))
        sources.set(node, {
          node,
          clips,
          surface: Boolean(split),
          order: sources.size,
          z: Number(style.zIndex) || 0,
        });
    }
    if (!split) return;
    const x = clipOverflow.test(style.overflowX),
      y = clipOverflow.test(style.overflowY);
    const childClips = box && (x || y) ? [...clips, { node, x, y }] : clips;
    for (const child of node.children) visit(child, childClips);
  }
  for (const child of root.children) visit(child, []);
  return sources;
}

export function visiblePiece(source, bounds) {
  const box = source.node.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  let { left, right, top, bottom } = box;
  for (const { node, x, y } of source.clips) {
    let clip = bounds.get(node);
    if (!clip) {
      const border = node.getBoundingClientRect();
      const left = border.left + node.clientLeft;
      const top = border.top + node.clientTop;
      clip = {
        left,
        top,
        right: left + node.clientWidth,
        bottom: top + node.clientHeight,
      };
      bounds.set(node, clip);
    }
    if (x) {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    if (y) {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
  }
  return left < right && top < bottom
    ? { source, box, clip: { left, right, top, bottom } }
    : null;
}

export function updateGlassMirror(state, root, pieces, lens, revisions) {
  const html = document.documentElement;
  const theme = html.dataset.theme;
  if (state.scene.dataset.theme !== theme) state.scene.dataset.theme = theme;
  if (!state.scene.hasAttribute("data-liquid"))
    state.scene.setAttribute("data-liquid", "");
  const classes = "optics-scene " + html.className;
  if (state.scene.className !== classes) state.scene.className = classes;
  const visible = new Set();
  let previous = null;
  for (const { source, box, clip } of pieces) {
    if (
      clip.right <= lens.left ||
      clip.left >= lens.right ||
      clip.bottom <= lens.top ||
      clip.top >= lens.bottom
    )
      continue;
    const { node } = source;
    visible.add(node);
    const revision = revisions.get(node);
    let record = state.pieces.get(node);
    if (
      !record ||
      record.revision !== revision ||
      record.surface !== source.surface
    ) {
      record?.piece.remove();
      record = { ...mirror(source, root), revision, surface: source.surface };
      state.pieces.set(node, record);
    }
    const next = previous ? previous.nextSibling : state.scene.firstChild;
    if (next !== record.piece) state.scene.insertBefore(record.piece, next);
    previous = record.piece;
    const placement = [
      box.left - clip.left,
      box.top - clip.top,
      box.width,
      box.height,
      clip.left - lens.left,
      clip.top - lens.top,
      clip.right - clip.left,
      clip.bottom - clip.top,
    ].join("/");
    if (placement === record.placement) continue;
    record.placement = placement;
    const px = (value) => value + "px";
    // Grid overlays keep this scene in the foreignObject's paint pass.
    // Out-of-flow positioning can bypass the SVG filter in WebKit.
    Object.assign(record.piece.style, {
      marginLeft: px(clip.left - lens.left),
      marginTop: px(clip.top - lens.top),
      width: px(clip.right - clip.left),
      height: px(clip.bottom - clip.top),
      overflow:
        clip.left > box.left ||
        clip.top > box.top ||
        clip.right < box.right ||
        clip.bottom < box.bottom
          ? "hidden"
          : "",
    });
    Object.assign(record.position.style, {
      marginLeft: px(box.left - clip.left),
      marginTop: px(box.top - clip.top),
      width: px(box.width),
      height: px(box.height),
    });
  }
  for (const [node, record] of state.pieces) {
    if (visible.has(node)) continue;
    record.piece.remove();
    state.pieces.delete(node);
  }
  const hidden = !visible.size;
  if (state.layer.hidden !== hidden) state.layer.hidden = hidden;
}
