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

function lensFilter(id, url, lens, source, blur) {
  const { width, height } = source;
  const span = Math.min(width, height);
  const x = Math.max(0, lens.left - source.left),
    y = Math.max(0, lens.top - source.top);
  const region = {
    x: x / width,
    y: y / height,
    width: (Math.min(width, lens.left + lens.width - source.left) - x) / width,
    height:
      (Math.min(height, lens.top + lens.height - source.top) - y) / height,
  };
  const light = svg("feFlood", {
    ...region,
    "flood-color": "#808080",
    result: "neutral",
  });
  const map = svg("feImage", {
    x: (lens.left - source.left) / width,
    y: (lens.top - source.top) / height,
    width: lens.width / width,
    height: lens.height / height,
    preserveAspectRatio: "none",
    href: url,
    result: "map",
  });
  const field = svg(
    "feMerge",
    { ...region, result: "field" },
    svg("feMergeNode", { in: "neutral" }),
    svg("feMergeNode", { in: "map" }),
  );
  const normalize = (channel, extent) => {
    const slope = span / extent;
    return svg("feFunc" + channel, {
      type: "linear",
      slope,
      intercept: (1 - slope) / 2,
    });
  };
  const filter = svg(
    "filter",
    {
      id,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      filterUnits: "objectBoundingBox",
      primitiveUnits: "objectBoundingBox",
      "color-interpolation-filters": "sRGB",
    },
    light,
    map,
    field,
    svg(
      "feComponentTransfer",
      { ...region, in: "field", result: "optics" },
      normalize("R", width),
      normalize("G", height),
    ),
  );
  if (blur)
    filter.append(
      svg("feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: `${1.5 / width} ${1.5 / height}`,
        edgeMode: "duplicate",
        result: "soft",
      }),
    );
  filter.append(
    svg("feDisplacementMap", {
      ...region,
      in: blur ? "soft" : "SourceGraphic",
      in2: "optics",
      scale: displacement / span,
      xChannelSelector: "R",
      yChannelSelector: "G",
      result: "glass",
    }),
  );
  // Keep the expensive sampling pass within the lens. Outside its bounds the
  // original surface is copied intact, including transparent text and edges.
  if (!blur)
    filter.append(
      svg("feFlood", { ...region, result: "lens-region" }),
      svg("feComposite", {
        in: "SourceGraphic",
        in2: "lens-region",
        operator: "out",
        result: "outside",
      }),
      svg(
        "feMerge",
        {},
        svg("feMergeNode", { in: "outside" }),
        svg("feMergeNode", { in: "glass" }),
      ),
    );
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
  const step = (value) => Math.round(value / 2) * 2;
  return {
    left: step(rect.left),
    top: step(rect.top),
    right: step(rect.right),
    bottom: step(rect.bottom),
    width: step(rect.width),
    height: step(rect.height),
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
    lastScroll = 0,
    slowFrames = 0,
    settleTimer,
    stopped = false,
    dirty = true;
  const root = document.documentElement;

  const resize = new ResizeObserver(schedule);
  const intersection = native
    ? null
    : new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.target.isConnected)
            visible.add(entry.target);
          else visible.delete(entry.target);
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
      strong ? { rim: 18, depth: 21 } : { rim: 13, depth: 14 },
    )
      .then((blob) => {
        if (!blob || stopped || assets.get(signature) !== entry) return;
        entry.url = URL.createObjectURL(blob);
        schedule();
      })
      .catch(() => {});
    return entry;
  }

  function retain(node, lens, source, url, wanted) {
    wanted.add(node);
    const signature = [
      url,
      lens.width,
      lens.height,
      source.width,
      source.height,
      lens.left - source.left,
      lens.top - source.top,
    ].join("/");
    const existing = filters.get(node);
    if (existing?.signature === signature) return;
    // Re-register only changed geometry. WebKit retains an SVG filter's cached
    // output when a child primitive is modified under the same ID.
    const id = "st-liquid-" + ++filterId;
    const filter = lensFilter(id, url, lens, source, native);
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
    if (settleTimer) {
      for (const [node, entry] of filters) release(node, entry);
      return;
    }
    const wanted = new Set(),
      liveMaps = new Set();
    const maxSceneArea = Math.min(148_000, 860_000 / devicePixelRatio ** 2);
    const maxScenes = devicePixelRatio > 1.5 ? 1 : 3;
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
      if (
        lens.width < 24 ||
        lens.height < 24 ||
        lens.height > 310 ||
        lens.width * lens.height > 145_000
      )
        continue;
      const rawRadius = parseFloat(getComputedStyle(node).borderTopLeftRadius);
      const radius = Math.min(lens.height / 2, rawRadius || 8);
      const strong = node.id === "navigation";
      const asset = mapFor(lens, radius, strong);
      liveMaps.add(asset);
      if (!asset.url) continue;
      if (native) {
        retain(node, lens, lens, asset.url, wanted);
      } else {
        const scenes = boxes
          .filter(
            ([element, box]) =>
              !wanted.has(element) &&
              box.width >= 18 &&
              box.height >= 14 &&
              box.width * box.height <= maxSceneArea,
          )
          .map(([element, box]) => [element, box, overlap(lens, box)])
          .filter(([, , area]) => area > 48)
          .sort((a, b) => b[2] - a[2]);
        for (const [element, box] of scenes.slice(
          0,
          Math.max(0, maxScenes - wanted.size),
        ))
          retain(element, lens, box, asset.url, wanted);
      }
    }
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
  function scroll() {
    const now = performance.now(),
      interval = now - lastScroll;
    slowFrames =
      lastScroll && interval > 42 && interval < 1100 ? slowFrames + 1 : 0;
    lastScroll = now;
    if (slowFrames >= 2 || settleTimer) {
      // A software or busy compositor can repay the optical pass at rest.
      // Protect the actual scroll gesture when it misses consecutive frames.
      root.toggleAttribute("data-liquid-settling", true);
      clearTimeout(settleTimer);
      // A fixed short debounce can expire before the next frame on a slow
      // compositor and reintroduce the very work we just deferred.
      settleTimer = setTimeout(
        () => {
          settleTimer = null;
          slowFrames = lastScroll = 0;
          root.removeAttribute("data-liquid-settling");
          schedule();
        },
        Math.max(230, Math.min(interval * 2.25, 1500)),
      );
    }
    schedule();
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
    document.addEventListener("scroll", scroll, {
      passive: true,
      capture: true,
    });
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener("pageshow", schedule);
  document.addEventListener("pointerdown", reflect, { passive: true });
  schedule();
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    intersection?.disconnect();
    changes.disconnect();
    dialogChanges.disconnect();
    document.removeEventListener("scroll", scroll, true);
    clearTimeout(settleTimer);
    root.removeAttribute("data-liquid-settling");
    window.removeEventListener("resize", schedule);
    window.removeEventListener("pageshow", schedule);
    document.removeEventListener("pointerdown", reflect);
    for (const [node, entry] of filters) release(node, entry);
    for (const entry of assets.values())
      if (entry.url) URL.revokeObjectURL(entry.url);
    bank.remove();
  };
}
