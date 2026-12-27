// WebKit cannot displace a CSS backdrop with an SVG URL. Each lens paints
// the intersecting part of the app in its own isolated, inert shadow tree.
const ignored =
  "dialog, script, style, link, meta, template, source, .liquid-pane";
const media = "img, iframe, object, embed, video, audio";
const pixel = (value) => value + "px";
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

function cloneContext(inert, node, replica, root) {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const wrapper = inert.importNode(parent, false);
    wrapper.classList.add("optics-context");
    wrapper.append(replica);
    replica = wrapper;
    if (parent === root) break;
  }
  return replica;
}

function clippingParents(node, style, parents) {
  const x = clipOverflow.test(style.overflowX);
  const y = clipOverflow.test(style.overflowY);
  return x || y ? [...parents, { node, x, y }] : parents;
}

// Grid overlays keep every piece in the foreignObject's paint pass, including
// offset descendants that WebKit would otherwise composite above the SVG.
function placePiece(piece, content, { box, clip }, origin) {
  Object.assign(piece.style, {
    marginLeft: pixel(clip.left - origin.left),
    marginTop: pixel(clip.top - origin.top),
    width: pixel(clip.right - clip.left),
    height: pixel(clip.bottom - clip.top),
    overflow:
      clip.left > box.left ||
      clip.top > box.top ||
      clip.right < box.right ||
      clip.bottom < box.bottom
        ? "hidden"
        : "",
  });
  Object.assign(content.style, {
    marginLeft: pixel(box.left - clip.left),
    marginTop: pixel(box.top - clip.top),
    width: pixel(box.width),
    height: pixel(box.height),
  });
}

function mirror({ node, surface }, root, box) {
  const inert = document.createElement("template").content.ownerDocument;
  const position = document.createElement("div");
  position.className = "optics-position";
  const overlays = [];
  const bounds = new Map();

  function paintOverlay(child, copy, clips, style, outOfFlow) {
    const geometry = visiblePiece({ node: child, clips }, bounds);
    if (!geometry) {
      copy.remove();
      return;
    }
    const placeholder = inert.importNode(child, false);
    placeholder.style.setProperty("position", "static", "important");
    if (outOfFlow)
      placeholder.style.setProperty("display", "none", "important");
    else {
      for (const [property, value] of [
        ["visibility", "hidden"],
        ["box-sizing", "border-box"],
        ["width", pixel(child.offsetWidth)],
        ["height", pixel(child.offsetHeight)],
      ])
        placeholder.style.setProperty(property, value, "important");
    }
    copy.replaceWith(placeholder);

    const overlay = document.createElement("div");
    const content = document.createElement("div");
    overlay.className = "optics-overlay";
    placePiece(overlay, content, geometry, box);
    overlays.push(overlay);
    const painted = cloneContents(child, copy, clips, style);
    painted.classList.add("optics-copy");
    content.append(cloneContext(inert, child, painted, root));
    overlay.append(content);
  }

  function cloneContents(
    original,
    replica,
    clips,
    style = getComputedStyle(original),
  ) {
    if (original.matches("img")) return picture(original, replica);
    if (!(original instanceof HTMLElement)) return replica;
    const childClips = clippingParents(original, style, clips);
    const copies = [...replica.children];
    for (const [index, child] of [...original.children].entries()) {
      const copy = copies[index];
      if (
        child.matches(ignored) ||
        (child.matches(media) && !child.matches("img"))
      ) {
        copy.remove();
        continue;
      }
      if (!(child instanceof HTMLElement)) continue;
      const style = getComputedStyle(child);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const outOfFlow =
        style.position === "absolute" || style.position === "fixed";
      const hasOffset =
        style.position === "relative" &&
        ["top", "right", "bottom", "left"].some((side) =>
          parseFloat(style[side]),
        );
      const transformed = [
        style.transform,
        style.translate,
        style.scale,
        style.rotate,
      ].some((value) => value && value !== "none");
      // WebKit paints positioned descendants outside the SVG filter. Keep
      // ordinary relative boxes in flow and paint offset boxes as grid items.
      if (
        outOfFlow ||
        style.position === "sticky" ||
        hasOffset ||
        transformed
      ) {
        paintOverlay(child, copy, childClips, style, outOfFlow);
        continue;
      }
      if (style.position === "relative")
        copy.style.setProperty("position", "static", "important");
      const painted = cloneContents(child, copy, childClips, style);
      if (painted !== copy) copy.replaceWith(painted);
    }
    return replica;
  }

  let replica = inert.importNode(node, !surface);
  if (surface) {
    for (const child of node.childNodes)
      if (child.nodeType === Node.TEXT_NODE)
        replica.append(inert.importNode(child, true));
    // Flex/grid tracks of an empty wrapper must not reflow its own paint.
    replica.classList.add("optics-surface");
  } else replica = cloneContents(node, replica, []);
  replica.classList.add("optics-copy");
  const flow = document.createElement("div");
  flow.className = "optics-flow";
  flow.append(cloneContext(inert, node, replica, root));
  position.append(flow, ...overlays);
  const piece = document.createElement("div");
  piece.className = "optics-piece";
  piece.append(position);
  return { piece, position };
}

const layerCss = `
  .optics-scene { display:grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    width:100%; height:100%; overflow:hidden; background:var(--bg) }
  .optics-piece, .optics-overlay, .optics-flow { grid-area:1 / 1; }
  .optics-piece, .optics-overlay { place-self:start; }
  .optics-position { display:grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
  .optics-overlay { display:flow-root; }
  .optics-context { display:contents !important }
  .optics-copy { box-sizing:border-box !important; content-visibility:visible !important;
    margin:0 !important; width:100% !important; height:100% !important;
    position:static !important; inset:auto !important; z-index:auto !important;
    transform:none !important; translate:none !important; scale:none !important; rotate:none !important }
  .optics-copy, .optics-copy *, .optics-copy::before, .optics-copy::after,
  .optics-copy *::before, .optics-copy *::after {
    animation:none !important; transition:none !important; will-change:auto !important }
  .optics-surface { display:block !important }
  #navigation.optics-surface { -webkit-backdrop-filter:none !important;
    backdrop-filter:none !important; border-color:transparent !important;
    box-shadow:none !important }
  /* Ancestors exist for selector matching only. A display:contents box
     can still generate positioned content in the lens coordinate system. */
  .optics-context::before, .optics-context::after {
    content:none !important }
  .optics-copy .pref-options label::before { content:none !important }
  .optics-copy .pref-choices:not([data-choice="diaryScale"]) .pref-options label { background:var(--surface); border-radius:16px }
  .bottom-nav.optics-context .optics-copy > .icon { visibility:hidden !important }
`;

export function glassLayer(target) {
  const layer = document.createElement("div");
  layer.className = "liquid-pane";
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  target.prepend(layer);
  return layer;
}

export function glassMirror(target, svg, dock, layer = glassLayer(target)) {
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
  // SVG within the HTML foreignObject can get its own WebKit paint layer.
  // The dock outline and glyph paths belong directly to the filtered group.
  let dockVectors;
  if (dock) {
    const group = svg("g", { class: "liquid-dock-vectors" });
    const edge = svg("rect", { class: "liquid-dock-edge" });
    const icons = [...dock.querySelectorAll(".bottom-nav button > svg")].map(
      (source) => {
        const node = source.cloneNode(true);
        node.setAttribute("class", "liquid-dock-glyph");
        return { source, node };
      },
    );
    group.append(edge, ...icons.map(({ node }) => node));
    sample.append(group);
    dockVectors = { edge, icons };
  }
  const image = svg("svg", { class: "liquid-pane-svg" }, defs, sample);
  layer.append(image);
  if (!layerStyles) {
    layerStyles = new CSSStyleSheet();
    layerStyles.replaceSync(layerCss);
  }
  shadow.adoptedStyleSheets = [getSceneStyles(), layerStyles];
  const scene = document.createElement("div");
  scene.className = "optics-scene";
  shadow.append(scene);
  return {
    layer,
    image,
    defs,
    sample,
    scene,
    pieces: new Map(),
    parked: new Map(),
    dockVectors,
  };
}

export function updateDockVectors(state, dock, lens) {
  const { edge, icons } = state.dockVectors;
  const box = dock.getBoundingClientRect();
  const layout = [
    {
      node: edge,
      values: {
        x: box.left - lens.left + 0.55,
        y: box.top - lens.top + 0.55,
        width: Math.max(0, box.width - 1.1),
        height: Math.max(0, box.height - 1.1),
        rx: Math.min(
          parseFloat(getComputedStyle(dock).borderTopLeftRadius) || 0,
          box.height / 2 - 0.55,
        ),
      },
    },
    ...icons.map(({ source, node }) => {
      const { left, top, width, height } = source.getBoundingClientRect();
      const style = getComputedStyle(source);
      return {
        node,
        values: {
          x: left - lens.left,
          y: top - lens.top,
          width,
          height,
          color: style.color,
          "stroke-width": style.strokeWidth,
        },
      };
    }),
  ];
  for (const { node, values } of layout) {
    for (const [name, value] of Object.entries(values)) {
      if (node.getAttribute(name) !== String(value))
        node.setAttribute(name, value);
    }
  }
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

export function glassSources(root, hosts, transparentWrappers) {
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
    if (box && split && !paintedWrapper(node, style)) {
      transparentWrappers?.add(node);
    } else if (box) {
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
    const childClips = box ? clippingParents(node, style, clips) : clips;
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
  // A drag repeatedly crosses the same few cards. Retain detached copies
  // only while the source remains in the measured neighborhood. A new
  // source index or revision must never restore an obsolete replica.
  const visible = new Set();
  const candidates = new Set();
  let previous = null;
  for (const { source, box, clip } of pieces) {
    candidates.add(source);
    if (
      clip.right <= lens.left ||
      clip.left >= lens.right ||
      clip.bottom <= lens.top ||
      clip.top >= lens.bottom
    )
      continue;
    const { node } = source;
    visible.add(node);
    const revision = source.revision ?? revisions.get(node);
    const size = Math.round(box.width) + "/" + Math.round(box.height);
    let record = state.pieces.get(node);
    if (!record && state.parked.has(source)) {
      record = state.parked.get(source);
      state.parked.delete(source);
      state.pieces.set(node, record);
    }
    if (
      !record ||
      record.revision !== revision ||
      record.size !== size ||
      record.surface !== source.surface
    ) {
      record?.piece.remove();
      record = {
        ...mirror(source, root, box),
        source,
        revision,
        size,
        surface: source.surface,
      };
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
    ];
    const old = record.placement;
    record.placement = placement;
    if (old && placement.every((v, i) => i === 4 || i === 5 || v === old[i])) {
      if (placement[4] !== old[4])
        record.piece.style.marginLeft = pixel(placement[4]);
      if (placement[5] !== old[5])
        record.piece.style.marginTop = pixel(placement[5]);
    } else placePiece(record.piece, record.position, { box, clip }, lens);
  }
  for (const source of state.parked.keys())
    if (!candidates.has(source)) state.parked.delete(source);
  for (const [node, record] of state.pieces) {
    if (visible.has(node)) continue;
    record.piece.remove();
    state.pieces.delete(node);
    if (
      !record.source.revision &&
      candidates.has(record.source) &&
      state.parked.size < 8
    )
      state.parked.set(record.source, record);
  }
  const hidden = !visible.size;
  if (state.layer.hidden !== hidden) state.layer.hidden = hidden;
}
