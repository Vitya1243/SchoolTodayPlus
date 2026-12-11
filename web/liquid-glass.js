import { displacement, lensPixels } from "./liquid-optics.js";
import {
  glassMirror,
  glassSources,
  updateGlassMirror,
  visiblePiece,
} from "./liquid-mirror.js";

const namespace = "http://www.w3.org/2000/svg";
// Keep the full ray-map precision and soften only the sampled displacement.
const renderedDisplacement = displacement * 0.75;
const modalSelector =
  "dialog[open]:not(.attachment-viewer, .lab-overlay:not(.lab-sheet))";
const primarySelector = "#navigation, .diary-top, .chat-input-line";
const preferences = [
  "(prefers-reduced-transparency: reduce)",
  "(prefers-contrast: more)",
  "(forced-colors: active)",
];
let filterId = 0;

function svg(name, attrs, ...children) {
  const node = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function lensFilter(id, lens, url) {
  const { width, height } = lens;
  const span = Math.min(width, height);
  const region = { x: 0, y: 0, width: 1, height: 1 };
  const normalize = (channel, extent) => {
    const slope = span / extent;
    return svg("feFunc" + channel, {
      type: "linear",
      slope,
      intercept: (1 - slope) / 2,
    });
  };
  return svg(
    "filter",
    {
      id,
      ...region,
      filterUnits: "objectBoundingBox",
      primitiveUnits: "objectBoundingBox",
      "color-interpolation-filters": "sRGB",
    },
    svg("feGaussianBlur", {
      in: "SourceGraphic",
      stdDeviation: `${0.65 / width} ${0.65 / height}`,
      edgeMode: "duplicate",
      result: "soft",
    }),
    svg("feFlood", {
      ...region,
      "flood-color": "#808080",
      result: "neutral",
    }),
    svg("feImage", {
      ...region,
      preserveAspectRatio: "none",
      href: url,
      result: "map",
    }),
    svg(
      "feMerge",
      { ...region, result: "field" },
      svg("feMergeNode", { in: "neutral" }),
      svg("feMergeNode", { in: "map" }),
    ),
    svg(
      "feComponentTransfer",
      { ...region, in: "field", result: "optics" },
      normalize("R", width),
      normalize("G", height),
    ),
    svg("feDisplacementMap", {
      ...region,
      in: "soft",
      in2: "optics",
      scale: renderedDisplacement / span,
      xChannelSelector: "R",
      yChannelSelector: "G",
      result: "bent",
    }),
    svg("feColorMatrix", {
      ...region,
      in: "map",
      type: "matrix",
      values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0",
      result: "rim",
    }),
    svg("feComposite", {
      ...region,
      in: "bent",
      in2: "rim",
      operator: "in",
      result: "refraction",
    }),
    svg("feComposite", {
      in: "soft",
      in2: "rim",
      operator: "out",
      result: "centre",
    }),
    svg("feComposite", {
      in: "centre",
      in2: "refraction",
      operator: "arithmetic",
      k2: 1,
      k3: 1,
    }),
  );
}

function paneFilter(id, { width, height }, url) {
  const region = { x: 0, y: 0, width, height };
  // Pixel units are important here. The SVG displacement must use the
  // physical distance encoded in the map, even for a wide, shallow lens.
  return svg(
    "filter",
    {
      id,
      ...region,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    },
    svg("feImage", {
      ...region,
      href: url,
      preserveAspectRatio: "none",
      result: "rays",
    }),
    svg("feDisplacementMap", {
      ...region,
      in: "SourceGraphic",
      in2: "rays",
      xChannelSelector: "R",
      yChannelSelector: "G",
      scale: renderedDisplacement,
    }),
  );
}

function canvasImage(image) {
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

function lensImages(lens, radius, profile, native) {
  const image = lensPixels(
    lens.width,
    lens.height,
    radius,
    profile === "dock" ? 27 : 23,
    profile === "dock" ? 49 : 41,
    profile,
  );
  const rays = canvasImage(image);
  if (native) return Promise.all([rays]);
  // Apply the same optical coverage after displacement in WebKit.
  const pixels = new Uint8ClampedArray(image.pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels.fill(255, i, i + 3);
    pixels[i + 3] = image.pixels[i + 2];
  }
  return Promise.all([rays, canvasImage({ ...image, pixels })]);
}

export function installLiquidGlass() {
  const root = document.documentElement;
  const media = preferences.map((query) => matchMedia(query));
  // WebKit accepts the declaration but its backdrop compositor omits
  // SVG displacement. A separate clipped lens supplies that path.
  const native =
    /\b(?:HeadlessChrome|Chrome|Chromium)\//.test(navigator.userAgent) &&
    CSS.supports("backdrop-filter", "url(#liquid)");
  const mirror =
    "replaceSync" in CSSStyleSheet.prototype &&
    "adoptedStyleSheets" in ShadowRoot.prototype &&
    typeof IntersectionObserver === "function" &&
    (CSS.supports("mask-image", "url(#liquid)") ||
      CSS.supports("-webkit-mask-image", "url(#liquid)"));
  let controls;

  function sync() {
    const enabled =
      root.dataset.glass === "on" && !media.some((query) => query.matches);
    root.toggleAttribute("data-liquid", enabled);
    if (!enabled) {
      controls?.stop();
      controls = null;
    } else if (controls) controls.schedule();
    else if (native || mirror) controls = mount(native);
  }
  for (const query of media) query.addEventListener("change", sync);
  window.addEventListener("vtoday-appearance-change", sync);
  sync();
}

function mount(native) {
  const view = document.getElementById("view");
  const shell = view.closest(".app-shell");
  const viewport = window.visualViewport;
  const defs = svg("defs", {});
  const bank = svg(
    "svg",
    { width: 0, height: 0, "aria-hidden": "true", class: "liquid-definitions" },
    defs,
  );
  document.body.append(bank);
  const assets = new Map(),
    panes = new Map(),
    nearby = new Set(),
    revisions = new WeakMap();
  let targets = [],
    sources = new Map(),
    chat = null,
    frame = 0,
    dirty = true,
    repaint = true,
    stopped = false,
    scrollPosition;
  const resize = new ResizeObserver(schedule);
  const intersect = native
    ? null
    : new IntersectionObserver(
        (entries) => {
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting && sources.has(target)) nearby.add(target);
            else nearby.delete(target);
          }
          schedule();
        },
        { rootMargin: "150px" },
      );

  function mapFor(lens, radius, profile) {
    const key = [lens.width, lens.height, radius, profile].join("/");
    if (assets.has(key)) return assets.get(key);
    const entry = {};
    assets.set(key, entry);
    lensImages(lens, radius, profile, native)
      .then(async (blobs) => {
        if (blobs.some((blob) => !blob) || stopped || assets.get(key) !== entry)
          return;
        const urls = blobs.map((blob) => URL.createObjectURL(blob));
        try {
          await Promise.all(
            urls.map((url) => {
              const image = new Image();
              image.src = url;
              return image.decode();
            }),
          );
          if (stopped || assets.get(key) !== entry) return;
          entry.urls = urls;
        } finally {
          if (!entry.urls) urls.forEach((url) => URL.revokeObjectURL(url));
        }
        schedule();
      })
      .catch(() => {});
    return entry;
  }

  function release(node, pane) {
    pane.layer?.remove();
    pane.filter?.remove();
    delete node.dataset.liquidFilter;
    node.style.removeProperty("--liquid-optical-filter");
    panes.delete(node);
  }

  function refresh() {
    const front = [...document.querySelectorAll("dialog[open]")].at(-1);
    const next = front
      ? front.matches(modalSelector)
        ? [front]
        : []
      : [...document.querySelectorAll(primarySelector)];
    for (const target of targets)
      if (!next.includes(target)) resize.unobserve(target);
    for (const target of next)
      if (!targets.includes(target)) resize.observe(target);
    targets = next;
    if (!intersect) return;
    chat = view.querySelector(".chat-history");
    const fresh = glassSources(
      shell,
      shell.querySelectorAll(primarySelector + ", dialog"),
    );
    for (const node of sources.keys()) {
      if (fresh.has(node)) continue;
      intersect.unobserve(node);
      nearby.delete(node);
    }
    for (const node of fresh.keys())
      if (!sources.has(node)) intersect.observe(node);
    sources = fresh;
  }

  function paint() {
    if (dirty) {
      refresh();
      dirty = false;
    }
    const active = new Set(),
      liveAssets = new Set();
    const bounds = new Map();
    const pieces = native
      ? []
      : [...nearby]
          .map((node) => sources.get(node))
          .filter((source) => source?.node.isConnected)
          .sort((a, b) => a.z - b.z || a.order - b.order)
          .map((source) => visiblePiece(source, bounds))
          .filter(Boolean);
    // Read all geometry first. Writes on panes cannot affect the source layout.
    const lenses = targets
      .map((node) => {
        const style = getComputedStyle(node);
        const width = native ? node.offsetWidth : node.clientWidth;
        const height = native ? node.offsetHeight : node.clientHeight;
        if (width < 24 || height < 24 || style.visibility !== "visible")
          return null;
        const radius = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(
          (corner) => parseFloat(style["border" + corner + "Radius"]) || 0,
        );
        const bounds = !native && node.getBoundingClientRect();
        return {
          node,
          size: { width, height },
          box: bounds && {
            left: bounds.left + node.clientLeft,
            top: bounds.top + node.clientTop,
            right: bounds.left + node.clientLeft + width,
            bottom: bounds.top + node.clientTop + height,
          },
          tint: style.backgroundColor,
          radius,
        };
      })
      .filter(Boolean);
    for (const { node, size, box, tint, radius } of lenses) {
      const profile =
        node.id === "navigation"
          ? "dock"
          : node.matches(".diary-top")
            ? "diary"
            : node.matches(".chat-input-line")
              ? "composer"
              : undefined;
      const asset = mapFor(size, radius, profile);
      liveAssets.add(asset);
      if (!asset.urls) continue;
      let pane = panes.get(node);
      if (!pane) {
        pane = native ? {} : glassMirror(node);
        panes.set(node, pane);
      }
      if (asset !== pane.asset) {
        const [rays, mask] = asset.urls;
        const id = "st-liquid-" + ++filterId;
        const filter = native
          ? lensFilter(id, size, rays)
          : paneFilter(id, size, rays);
        defs.append(filter);
        (pane.layer || node).style.setProperty(
          "--liquid-optical-filter",
          `url("#${id}")`,
        );
        if (pane.layer)
          pane.layer.style.setProperty(
            "--liquid-optical-mask",
            `url("${mask}")`,
          );
        pane.filter?.remove();
        pane.filter = filter;
        node.dataset.liquidFilter = native ? "backdrop" : "pane";
        pane.asset = asset;
      }
      if (pane.layer) {
        if (pane.tint !== tint) {
          pane.layer.style.setProperty("--liquid-pane-tint", tint);
          pane.tint = tint;
        }
        updateGlassMirror(pane, shell, pieces, box, revisions);
      }
      active.add(node);
    }
    for (const [node, pane] of panes)
      if (!active.has(node)) release(node, pane);
    for (const [key, entry] of assets) {
      if (assets.size <= 8) break;
      if (liveAssets.has(entry)) continue;
      entry.urls?.forEach((url) => URL.revokeObjectURL(url));
      assets.delete(key);
    }
  }

  function moving(node, subtree = false) {
    return node
      .getAnimations({ subtree })
      .some(
        (animation) =>
          animation.playState === "running" &&
          animation.effect?.getTiming().iterations !== Infinity,
      );
  }

  function tick() {
    frame = 0;
    if (!native) {
      const position = [
        window.scrollY,
        chat?.scrollTop,
        viewport?.offsetTop,
      ].join("/");
      if (position !== scrollPosition) repaint = true;
      scrollPosition = position;
    }
    if (repaint) {
      repaint = false;
      paint();
      if (
        !native &&
        (targets.some((node) => moving(node)) || moving(view, true))
      )
        repaint = true;
    }
    if (!native && panes.size) frame = requestAnimationFrame(tick);
  }

  function schedule() {
    repaint = true;
    if (!stopped && !frame) frame = requestAnimationFrame(tick);
  }

  function reset() {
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

  function invalidate(target) {
    for (const node of nearby) {
      if (node.contains(target) || target.contains(node))
        revisions.set(node, {});
    }
  }
  const changes = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target.closest?.(".liquid-pane")) continue;
      if (
        record.type === "childList" &&
        [...record.addedNodes, ...record.removedNodes].every((node) =>
          node.matches?.(".liquid-pane"),
        )
      )
        continue;
      if (!native) invalidate(record.target);
      if (record.type === "childList" || record.attributeName === "hidden")
        dirty = true;
      schedule();
    }
  });
  changes.observe(
    native ? view : shell,
    native
      ? { childList: true, subtree: true }
      : {
          childList: true,
          characterData: true,
          subtree: true,
          attributes: true,
          attributeFilter: [
            "class",
            "style",
            "src",
            "hidden",
            "checked",
            "disabled",
            "aria-checked",
            "aria-pressed",
            "aria-selected",
          ],
        },
  );
  const dialogs = new MutationObserver(reset);
  dialogs.observe(document.body, {
    attributes: true,
    attributeFilter: ["open", "data-motion"],
    subtree: true,
  });
  const sheet = document.getElementById("lesson-sheet");
  const drag = new MutationObserver(schedule);
  if (!native && sheet)
    drag.observe(sheet, { attributes: true, attributeFilter: ["style"] });
  const mediaLoaded = (event) => {
    invalidate(event.target);
    schedule();
  };
  if (!native) {
    shell.addEventListener("load", mediaLoaded, true);
    shell.addEventListener("input", mediaLoaded, true);
    shell.addEventListener("change", mediaLoaded, true);
    document.addEventListener("scroll", schedule, {
      passive: true,
      capture: true,
    });
  }
  viewport?.addEventListener("resize", schedule);
  if (!native) viewport?.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", reset);
  document.addEventListener("pointerdown", reflect, { passive: true });
  schedule();
  return {
    schedule,
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersect?.disconnect();
      changes.disconnect();
      dialogs.disconnect();
      drag.disconnect();
      shell.removeEventListener("load", mediaLoaded, true);
      shell.removeEventListener("input", mediaLoaded, true);
      shell.removeEventListener("change", mediaLoaded, true);
      document.removeEventListener("scroll", schedule, true);
      viewport?.removeEventListener("resize", schedule);
      if (!native) viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pageshow", reset);
      document.removeEventListener("pointerdown", reflect);
      for (const [node, pane] of panes) release(node, pane);
      for (const entry of assets.values())
        entry.urls?.forEach((url) => URL.revokeObjectURL(url));
      bank.remove();
    },
  };
}
