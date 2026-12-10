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

function overlap(a, b) {
  return (
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  );
}

function lensFilter(id, source, layers, native) {
  const { width, height } = source;
  const span = Math.min(width, height);
  const filter = svg("filter", {
    id,
    x: 0,
    y: 0,
    width: 1,
    height: 1,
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
  for (const [i, { lens, url }] of layers.entries()) {
    const offsetX = lens.left - source.left,
      offsetY = lens.top - source.top,
      x = Math.max(0, offsetX),
      y = Math.max(0, offsetY);
    const region = {
      x: x / width,
      y: y / height,
      width: (Math.min(width, offsetX + lens.width) - x) / width,
      height: (Math.min(height, offsetY + lens.height) - y) / height,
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
    // WebKit filters the live source. Preserve its pixels outside the lens,
    // and allow the same card to pass behind more than one glass panel.
    if (!native) {
      const mask = "mask" + i,
        outside = "outside" + i,
        composite = "scene" + i;
      filter.append(
        svg("feFlood", { ...region, result: mask }),
        svg("feComposite", {
          in: input,
          in2: mask,
          operator: "out",
          result: outside,
        }),
        svg(
          "feMerge",
          { result: composite },
          svg("feMergeNode", { in: outside }),
          svg("feMergeNode", { in: glass }),
        ),
      );
      input = composite;
    }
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
    visible = new Set();
  let targets = [],
    observed = [],
    frame = 0,
    stopped = false,
    dirty = true;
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
      strong ? { rim: 27, depth: 54 } : { rim: 23, depth: 46 },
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
      ...layers.flatMap(({ lens, url }) => [
        url,
        lens.width,
        lens.height,
        lens.left - source.left,
        lens.top - source.top,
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
    existing?.filter.remove();
  }

  function release(node, entry) {
    delete node.dataset.liquidFilter;
    node.style.removeProperty("--liquid-optical-filter");
    entry.filter.remove();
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
    frame = 0;
    if (dirty) {
      refreshTargets();
      dirty = false;
    }
    const wanted = new Map(),
      liveMaps = new Set();
    const boxes = native
      ? []
      : [...visible].map((node) => [node, roundedRect(node)]);
    for (const node of targets) {
      if (!node.isConnected) continue;
      const lens = native
        ? {
            left: 0,
            top: 0,
            width: node.offsetWidth,
            height: node.offsetHeight,
          }
        : roundedRect(node);
      if (lens.width < 24 || lens.height < 24) continue;
      const rawRadius = parseFloat(getComputedStyle(node).borderTopLeftRadius);
      const radius = Math.min(lens.height / 2, rawRadius || 8);
      const strong = node.id === "navigation";
      const asset = mapFor(lens, radius, strong);
      liveMaps.add(asset);
      if (!asset.url) continue;
      const layer = { lens, url: asset.url };
      if (native) {
        wanted.set(node, { source: lens, layers: [layer] });
        continue;
      }
      for (const [element, source] of boxes) {
        if (overlap(lens, source) <= 0) continue;
        const entry = wanted.get(element);
        if (entry) entry.layers.push(layer);
        else wanted.set(element, { source, layers: [layer] });
      }
    }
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

  function schedule() {
    if (!frame && !stopped) frame = requestAnimationFrame(paint);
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
  const dialogChanges = new MutationObserver(changed);
  dialogChanges.observe(document.body, {
    attributes: true,
    attributeFilter: ["open"],
    subtree: true,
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
    resize.disconnect();
    intersection?.disconnect();
    changes.disconnect();
    dialogChanges.disconnect();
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
