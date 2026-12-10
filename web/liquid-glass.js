import { displacement, lensPixels } from "./liquid-optics.js";

const namespace = "http://www.w3.org/2000/svg";
const modalSelector =
  "dialog[open]:not(.attachment-viewer, .lab-overlay:not(.lab-sheet))";
const primarySelector = "#navigation, .diary-top, .chat-input-line";
const sceneSelector =
  ".lesson-card, .subject-summary, .subject-row, .grade-entry, .menu-row, " +
  ".wall-post, .other-conversation, .other-record, .other-book, .chat-row, " +
  ".profile-identity, .setting-row, .lab-course-row, .lab-material-body";
const preferences = [
  "(prefers-reduced-transparency: reduce)",
  "(prefers-contrast: more)",
  "(forced-colors: active)",
];
let filterId = 0;

function svg(name, attrs = {}, ...children) {
  const node = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function intersect(a, b) {
  const left = Math.max(a.left, b.left),
    top = Math.max(a.top, b.top),
    right = Math.min(a.right, b.right),
    bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

function lensFilter(id, source, layers, native) {
  const { width, height } = source;
  const span = Math.min(width, height);
  // An ordinary filter on a DOM element must leave space for its own focus
  // ring and shadow, even where no glass is present.
  const padding = native ? 0 : 24;
  const filter = svg("filter", {
    id,
    x: -padding / width,
    y: -padding / height,
    width: 1 + (2 * padding) / width,
    height: 1 + (2 * padding) / height,
    filterUnits: "objectBoundingBox",
    primitiveUnits: "objectBoundingBox",
    "color-interpolation-filters": "sRGB",
  });
  const normalize = (channel, extent) => {
    const slope = span / extent;
    return svg("feFunc" + channel, {
      type: "linear",
      slope,
      intercept: (1 - slope) / 2,
    });
  };
  let input = "SourceGraphic";
  if (native) {
    input = "soft";
    filter.append(
      svg("feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: `${0.65 / width} ${0.65 / height}`,
        edgeMode: "duplicate",
        result: input,
      }),
    );
  }
  if (!native)
    filter.append(
      svg("feFlood", {
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        result: "source-bounds",
      }),
    );
  for (const [i, { lens, url, clip }] of layers.entries()) {
    const offsetX = lens.left - source.left,
      offsetY = lens.top - source.top,
      x = clip.left - source.left,
      y = clip.top - source.top;
    const region = {
      x: x / width,
      y: y / height,
      width: (clip.right - clip.left) / width,
      height: (clip.bottom - clip.top) / height,
    };
    const neutral = "neutral" + i,
      map = "map" + i,
      field = "field" + i,
      optics = "optics" + i,
      glass = "glass" + i;
    filter.append(
      svg("feFlood", { ...region, "flood-color": "#808080", result: neutral }),
      svg("feImage", {
        x: offsetX / width,
        y: offsetY / height,
        width: lens.width / width,
        height: lens.height / height,
        preserveAspectRatio: "none",
        href: url,
        result: map,
      }),
      svg(
        "feMerge",
        { ...region, result: field },
        svg("feMergeNode", { in: neutral }),
        svg("feMergeNode", { in: map }),
      ),
      svg(
        "feComponentTransfer",
        { ...region, in: field, result: optics },
        normalize("R", width),
        normalize("G", height),
      ),
      svg("feDisplacementMap", {
        ...region,
        in: input,
        in2: optics,
        scale: displacement / span,
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: glass,
      }),
    );
    // Recombine only where the map's blue channel covers the curved bevel.
    // The displaced bounds reject rays that would sample an adjacent card
    // or transparent pixels beyond the source's raster.
    const rim = "rim" + i,
      valid = "valid" + i,
      coverage = "coverage" + i;
    filter.append(
      svg("feColorMatrix", {
        ...region,
        in: map,
        type: "matrix",
        values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0",
        result: rim,
      }),
    );
    if (!native) {
      filter.append(
        svg("feDisplacementMap", {
          ...region,
          in: "source-bounds",
          in2: optics,
          scale: displacement / span,
          xChannelSelector: "R",
          yChannelSelector: "G",
          result: valid,
        }),
        svg("feComposite", {
          ...region,
          in: rim,
          in2: valid,
          operator: "in",
          result: coverage,
        }),
      );
    }
    const alpha = native ? rim : coverage;
    const refracted = "refracted" + i,
      outside = "outside" + i,
      scene = "scene" + i;
    filter.append(
      svg("feComposite", {
        ...region,
        in: glass,
        in2: alpha,
        operator: "in",
        result: refracted,
      }),
      svg("feComposite", {
        in: input,
        in2: alpha,
        operator: "out",
        result: outside,
      }),
      // Both inputs are premultiplied by complementary alpha. Add them to
      // avoid a translucent seam where the two versions are cross-faded.
      svg("feComposite", {
        in: outside,
        in2: refracted,
        operator: "arithmetic",
        k2: 1,
        k3: 1,
        result: scene,
      }),
    );
    input = scene;
  }
  return filter;
}

function imageFor(lens, radius, strength) {
  const image = lensPixels(
    lens.width,
    lens.height,
    radius,
    strength.rim,
    strength.depth,
  );
  const canvas = document.createElement("canvas");
  canvas.width = image.columns;
  canvas.height = image.rows;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.putImageData(
    new ImageData(image.pixels, image.columns, image.rows),
    0,
    0,
  );
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function roundedRect(node) {
  const rect = node.getBoundingClientRect();
  const snap = (value) =>
    Math.round(value * devicePixelRatio) / devicePixelRatio;
  const left = snap(rect.left),
    top = snap(rect.top);
  const right = snap(rect.right),
    bottom = snap(rect.bottom);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

export function installLiquidGlass() {
  const root = document.documentElement;
  const media = preferences.map((query) => matchMedia(query));
  const engine = navigator.userAgent;
  // CSS.supports accepts SVG URLs in WebKit, even when its backdrop compositor
  // omits displacement. Use an ordinary SVG filter on live content there.
  const native =
    /\b(?:HeadlessChrome|Chrome|Chromium)\//.test(engine) &&
    CSS.supports("backdrop-filter", "url(#liquid)");
  const scene =
    CSS.supports("filter", "url(#liquid)") &&
    typeof IntersectionObserver === "function" &&
    !native;
  let stop;

  function sync() {
    const enabled =
      root.dataset.glass === "on" && !media.some((q) => q.matches);
    root.toggleAttribute("data-liquid", enabled);
    if (!enabled) {
      stop?.();
      stop = null;
    } else if (!stop && (native || scene)) {
      stop = mount(native);
    }
  }

  for (const query of media) query.addEventListener("change", sync);
  window.addEventListener("vtoday-appearance-change", sync);
  sync();
}

function mount(native) {
  const defs = svg("defs"),
    bank = svg(
      "svg",
      {
        width: 0,
        height: 0,
        "aria-hidden": "true",
        class: "liquid-definitions",
      },
      defs,
    );
  document.body.append(bank);
  const assets = new Map(),
    filters = new Map(),
    visible = new Set(),
    retired = [];
  let targets = [],
    observed = [],
    chatClip = null,
    lastPageTop,
    lastChatTop,
    frame = 0,
    cleanupFrame = 0,
    stopped = false,
    dirty = true,
    needsPaint = true;
  const resize = new ResizeObserver(schedule);
  const intersection = native
    ? null
    : new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.target.isConnected) {
            visible.add(entry.target);
            resize.observe(entry.target);
          } else {
            visible.delete(entry.target);
            resize.unobserve(entry.target);
          }
        }
        schedule();
      });

  function mapFor(lens, radius, strong) {
    const signature = [lens.width, lens.height, radius, strong].join("/");
    const cached = assets.get(signature);
    if (cached) return cached;
    const entry = {};
    assets.set(signature, entry);
    // Maps depend on size and curvature. Moving a lens only moves its region.
    imageFor(
      lens,
      radius,
      strong ? { rim: 27, depth: 49 } : { rim: 23, depth: 41 },
    )
      .then(async (blob) => {
        if (!blob || stopped || assets.get(signature) !== entry) return;
        const url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        try {
          await image.decode();
          if (stopped || assets.get(signature) !== entry) return;
          entry.url = url;
        } finally {
          if (!entry.url) URL.revokeObjectURL(url);
        }
        schedule();
      })
      .catch(() => {});
    return entry;
  }

  function retain(node, source, layers) {
    const signature = [
      source.width,
      source.height,
      ...layers.flatMap(({ lens, url, clip }) => [
        url,
        lens.width,
        lens.height,
        lens.left - source.left,
        lens.top - source.top,
        clip.left - source.left,
        clip.top - source.top,
        clip.right - clip.left,
        clip.bottom - clip.top,
      ]),
    ].join("/");
    const existing = filters.get(node);
    if (existing?.signature === signature) return;
    // Re-register only changed geometry. WebKit retains an SVG filter's cached
    // output when a child primitive is modified under the same ID.
    const id = "st-liquid-" + ++filterId;
    const filter = lensFilter(id, source, layers, native);
    defs.append(filter);
    node.style.setProperty("--liquid-optical-filter", `url("#${id}")`);
    node.dataset.liquidFilter = native ? "backdrop" : "source";
    filters.set(node, { filter, signature });
    if (existing) retire(existing.filter);
  }

  function retire(filter) {
    if (native || stopped) return filter.remove();
    // Let the compositor present the new CSS reference before the old
    // definition disappears from the SVG tree.
    retired.push(filter);
    if (cleanupFrame) return;
    cleanupFrame = requestAnimationFrame(() => {
      cleanupFrame = 0;
      for (const previous of retired.splice(0)) previous.remove();
    });
  }

  function release(node, entry) {
    delete node.dataset.liquidFilter;
    node.style.removeProperty("--liquid-optical-filter");
    retire(entry.filter);
    filters.delete(node);
  }

  function refreshTargets() {
    const modals = [...document.querySelectorAll("dialog[open]")];
    const front = modals.at(-1);
    const previousTargets = targets;
    targets = front
      ? front.matches(modalSelector)
        ? [front]
        : []
      : [...document.querySelectorAll(primarySelector)];
    targets.sort(
      (a, b) => Number(b.id === "navigation") - Number(a.id === "navigation"),
    );
    if (!native) chatClip = document.querySelector(".chat-history");
    for (const target of previousTargets)
      if (!targets.includes(target)) resize.unobserve(target);
    for (const target of targets) {
      if (previousTargets.includes(target)) continue;
      resize.observe(target);
      if (!native)
        for (const animation of target.getAnimations())
          animation.finished.then(schedule, schedule);
    }
    if (intersection) {
      const next = [
        ...document.querySelectorAll("#view :is(" + sceneSelector + ")"),
      ];
      const existing = new Set(observed),
        keep = new Set(next);
      for (const node of observed) {
        if (keep.has(node)) continue;
        visible.delete(node);
        resize.unobserve(node);
        intersection.unobserve(node);
      }
      for (const node of next)
        if (!existing.has(node)) intersection.observe(node);
      observed = next;
    }
  }

  function paint() {
    if (dirty) {
      refreshTargets();
      dirty = false;
    }
    const wanted = new Map(),
      liveMaps = new Set();
    const chatBox = chatClip && roundedRect(chatClip);
    const boxes = native
      ? []
      : [...visible].map((node) => {
          const source = roundedRect(node);
          const clip =
            chatBox && chatClip.contains(node)
              ? intersect(source, chatBox)
              : source;
          return { node, source, clip };
        });
    let moving = false;
    for (const node of targets) {
      if (!node.isConnected) continue;
      if (
        !native &&
        node.matches("dialog") &&
        node
          .getAnimations()
          .some(
            (animation) =>
              animation.pending || animation.playState === "running",
          )
      )
        moving = true;
      const lens = native
        ? {
            left: 0,
            top: 0,
            width: node.offsetWidth,
            height: node.offsetHeight,
            right: node.offsetWidth,
            bottom: node.offsetHeight,
          }
        : roundedRect(node);
      if (lens.width < 24 || lens.height < 24) continue;
      const style = getComputedStyle(node);
      if (style.visibility !== "visible") continue;
      const radius = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(
        (corner) => parseFloat(style["border" + corner + "Radius"]) || 0,
      );
      const asset = mapFor(lens, radius, node.id === "navigation");
      liveMaps.add(asset);
      if (!asset.url) continue;
      if (native) {
        wanted.set(node, {
          source: lens,
          layers: [{ lens, url: asset.url, clip: lens }],
        });
        continue;
      }
      for (const { node: element, source, clip } of boxes) {
        const hit = clip && intersect(lens, clip);
        if (!hit) continue;
        const layer = { lens, url: asset.url, clip: hit };
        const entry = wanted.get(element);
        if (entry) entry.layers.push(layer);
        else wanted.set(element, { source, layers: [layer] });
      }
    }
    if (moving) schedule();
    for (const [node, { source, layers }] of wanted)
      retain(node, source, layers);
    for (const [node, entry] of filters)
      if (!wanted.has(node)) release(node, entry);
    // Keep a few recent sizes around for rotations and recurring menus. Idle
    // or superseded assets can't accumulate across navigation or a toggle.
    for (const [key, entry] of assets) {
      if (assets.size <= 8) break;
      if (liveMaps.has(entry)) continue;
      if (entry.url) URL.revokeObjectURL(entry.url);
      assets.delete(key);
    }
  }

  function tick() {
    frame = 0;
    // WebKit can paint a new scroll position before delivering its scroll
    // event. Sample the offsets in the same frame as the optical geometry.
    // A stationary frame never measures source rectangles or rewrites SVG.
    const pageTop = native ? 0 : window.scrollY;
    const chatTop = chatClip?.scrollTop ?? 0;
    if (needsPaint || pageTop !== lastPageTop || chatTop !== lastChatTop) {
      lastPageTop = pageTop;
      lastChatTop = chatTop;
      needsPaint = false;
      paint();
    }
    if (!native && targets.length && !frame)
      frame = requestAnimationFrame(tick);
  }

  function schedule() {
    needsPaint = true;
    if (!frame && !stopped) frame = requestAnimationFrame(tick);
  }
  function changed(records) {
    if (records.every((record) => bank.contains(record.target))) return;
    dirty = true;
    schedule();
  }
  function reflect(event) {
    const node = event.target.closest(primarySelector + ", " + modalSelector);
    if (!node) return;
    const box = node.getBoundingClientRect();
    if (box.width)
      node.style.setProperty(
        "--liquid-light-x",
        `${((event.clientX - box.left) / box.width) * 100}%`,
      );
  }

  const changes = new MutationObserver(changed);
  changes.observe(document.getElementById("workspace"), {
    childList: true,
    subtree: true,
  });
  changes.observe(document.body, {
    attributes: true,
    attributeFilter: ["open"],
    childList: true,
    subtree: false,
  });
  // The native top layer includes dynamic dialogs mounted both in the workspace
  // and directly under body.
  const dialogChanges = new MutationObserver((records) => {
    if (records.some((record) => record.attributeName === "open")) {
      changed(records);
    } else if (records.some((record) => targets.includes(record.target))) {
      schedule();
    }
  });
  dialogChanges.observe(document.body, {
    attributes: true,
    attributeFilter: ["open", "data-motion", "data-dragging"],
    subtree: true,
  });
  const dragChanges = new MutationObserver(schedule);
  const lessonSheet = document.getElementById("lesson-sheet");
  if (!native && lessonSheet)
    dragChanges.observe(lessonSheet, {
      attributes: true,
      attributeFilter: ["style"],
    });
  if (!native)
    document.addEventListener("scroll", schedule, {
      passive: true,
      capture: true,
    });
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener("pageshow", schedule);
  if (!native) window.visualViewport?.addEventListener("resize", schedule);
  document.addEventListener("pointerdown", reflect, { passive: true });
  schedule();
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(cleanupFrame);
    resize.disconnect();
    intersection?.disconnect();
    changes.disconnect();
    dialogChanges.disconnect();
    dragChanges.disconnect();
    document.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("pageshow", schedule);
    if (!native) window.visualViewport?.removeEventListener("resize", schedule);
    document.removeEventListener("pointerdown", reflect);
    for (const [node, entry] of filters) release(node, entry);
    for (const entry of assets.values())
      if (entry.url) URL.revokeObjectURL(entry.url);
    bank.remove();
  };
}
