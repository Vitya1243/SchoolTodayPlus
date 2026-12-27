import { pageScroller } from "./experience.js";
import { glassButtons, glassMotion, compactSelector } from "./liquid-motion.js";
import { displacement, lensPixels } from "./liquid-optics.js";
import {
  glassMirror,
  glassLayer,
  glassSources,
  updateDockVectors,
  updateGlassMirror,
  visiblePiece,
} from "./liquid-mirror.js";

const editorRim = 19;
const editorDepth = 16;
const namespace = "http://www.w3.org/2000/svg";
const modalSelector =
  "dialog[open]:not(#onboarding, .attachment-viewer, .lab-overlay:not(.lab-sheet))";
const primarySelector =
  "#navigation, .diary-top, .chat-input-field, " + compactSelector;
const capsuleSelector = ".nav-lens";
const opticalSelector = primarySelector + ", " + capsuleSelector;
// A single local layer also covers opaque cards. Compact optical controls
// continue to paint the light on their refracting pane.
const cardSelector =
  ".marks-home, .marks-preview, .marks-group, .marks-metrics > div, .mark-chart, " +
  ".account-logout, .profile-info-fields > div, .profile-contact-message, .profile-identity, " +
  ".course-stat, .course-info, .course-section-row, .subject-summary, .choice-option, .choice-trigger:not(.glass-control)";
const rowSelector =
  cardSelector +
  ", " +
  ".subject-row, .grade-entry, .menu-row, .setting-row, .other-conversation, .chat-person, " +
  ".personal-submit, .personal-add, .personal-pill, " +
  ".liquid-control, " +
  ".profile-contact, .report-row:not(.report-head), .admin-user-row, .lab-course-row, .lab-data-row, " +
  ".chat-contact-tabs button, .chat-menu-item, .other-check-list > label, .lab-picker-list button";
const lightSelector =
  primarySelector +
  ", " +
  modalSelector +
  ", .wall-reaction-picker, .chat-new-message, .chat-selection, .chat-reply-bar, " +
  ".homework-toggle, .profile-photo-tools, .other-month-day, .wall-reaction-chip, " +
  ".daybook-view .lesson-card, .subject-summary, .profile-identity, .wall-post, " +
  ".other-book, .other-record, .managed-session, .lab-material-body";
const contactSelector = rowSelector + ", " + lightSelector;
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

function lensFilter(id, lens, url, { refraction, blur }) {
  // Blink resolves displacement scale as a scalar. Normalizing R and G
  // independently in bounding-box units distorted wide, short panels.
  const { width, height } = lens;
  const region = { x: 0, y: 0, width, height };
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
      preserveAspectRatio: "none",
      href: url,
      result: "map",
    }),
    svg("feDisplacementMap", {
      ...region,
      in: "SourceGraphic",
      in2: "map",
      scale: refraction,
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
      in: "SourceGraphic",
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
      result: "sample",
    }),
    svg("feGaussianBlur", {
      ...region,
      in: "sample",
      stdDeviation: blur,
      edgeMode: "duplicate",
    }),
  );
}

function paneFilter(
  id,
  { width, height },
  url,
  { refraction, blur },
  red,
  blue,
) {
  const region = { x: 0, y: 0, width, height };
  const map = (href, result) =>
    svg("feImage", { ...region, href, preserveAspectRatio: "none", result });
  const bend = (field, result) =>
    svg("feDisplacementMap", {
      ...region,
      in: "SourceGraphic",
      in2: field,
      xChannelSelector: "R",
      yChannelSelector: "G",
      scale: refraction,
      result,
    });
  const channel = (input, result, index) =>
    svg("feColorMatrix", {
      ...region,
      in: input,
      type: "matrix",
      values: Array.from({ length: 20 }, (_, i) =>
        Number(i === index || i === 18),
      ).join(" "),
      result,
    });
  const combine = (first, second, result) =>
    svg("feComposite", {
      ...region,
      in: first,
      in2: second,
      operator: "arithmetic",
      k2: 1,
      k3: 1,
      result,
    });
  // The three rays sample the original scene independently. Combine before
  // blurring so the rim stays soft and each channel is resampled only once.
  return svg(
    "filter",
    {
      id,
      ...region,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      "color-interpolation-filters": "sRGB",
    },
    map(url, "rays"),
    bend("rays", "bent"),
    ...(red && blue
      ? [
          map(red, "red-rays"),
          map(blue, "blue-rays"),
          bend("red-rays", "bent-red"),
          bend("blue-rays", "bent-blue"),
          channel("bent-red", "red", 0),
          channel("bent", "green", 6),
          channel("bent-blue", "blue", 12),
          combine("red", "green", "red-green"),
          combine("red-green", "blue", "spectrum"),
        ]
      : []),
    svg("feGaussianBlur", {
      ...region,
      in: red && blue ? "spectrum" : "bent",
      stdDeviation: blur,
      edgeMode: "duplicate",
    }),
  );
}

function lightOnContact(motion) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const glows = new Map();
  let pressed;
  function release() {
    if (!pressed) return;
    motion.release();
    const { node } = pressed;
    node.removeAttribute("data-liquid-pressed");
    if (!glows.has(node) && !node.hasAttribute("data-liquid-pull"))
      node.removeAttribute("data-liquid-row");
    pressed = null;
  }
  function clear() {
    release();
    motion.clear();
    for (const [node, animation] of glows) {
      animation.cancel();
      node.removeAttribute("data-liquid-row");
    }
    glows.clear();
  }
  function start(event) {
    if (!event.isPrimary) {
      clear();
      return;
    }
    if (event.button !== 0) return;
    release();
    const node =
      event.target.closest?.(contactSelector) ||
      event.target.closest?.(glassButtons);
    if (
      event.target.closest?.(
        ".attachment-viewer,:disabled,[aria-disabled=true]",
      )
    )
      return;
    // Editable controls and the switch already paint focus/press feedback.
    // Never project a contact from one of them onto the entire dialog.
    if (
      !node ||
      node.id === "personal-editor" ||
      node.matches("#personal-editor .setting-row")
    )
      return;
    const { left, top, width, height } = node.getBoundingClientRect();
    if (!width || !height) return;
    const percent = (position, size) =>
      Math.min(100, Math.max(0, (position / size) * 100)) + "%";
    const row = node.matches(rowSelector);
    node.setAttribute("data-liquid-light", "");
    node.toggleAttribute("data-liquid-row", row);
    node.style.setProperty(
      "--liquid-light-x",
      percent(event.clientX - left, width),
    );
    node.style.setProperty(
      "--liquid-light-y",
      percent(event.clientY - top, height),
    );
    node.setAttribute("data-liquid-pressed", "");
    pressed = { node, id: event.pointerId, left, top, width, height };
    glows.get(node)?.cancel();
    glows.delete(node);
    if (reducedMotion.matches) return;
    motion.start(event, node);
    // One easing curve drives expansion all the way across the surface.
    // The colours peak early and fade independently of the radius.
    const animation = node.animate(
      [
        {
          offset: 0,
          "--liquid-spread": 0.42,
          "--liquid-core": "0%",
          "--liquid-halo": "0%",
          easing: "cubic-bezier(0.2, 0.62, 0.35, 1)",
        },
        {
          offset: 0.26,
          "--liquid-core": "45%",
          "--liquid-halo": "34%",
          easing: "ease-in-out",
        },
        {
          offset: 0.49,
          "--liquid-core": "23%",
          "--liquid-halo": "27%",
          easing: "ease-out",
        },
        {
          offset: 0.76,
          "--liquid-core": "0%",
          "--liquid-halo": "9%",
          easing: "ease-in-out",
        },
        {
          offset: 1,
          // Illuminate the far edge before the halo fades on long rows.
          "--liquid-spread": row ? 2.2 : 1.5,
          "--liquid-core": "0%",
          "--liquid-halo": "0%",
        },
      ],
      { duration: 450 },
    );
    animation.id = "liquid-touch";
    glows.set(node, animation);
    animation.onfinish = () => {
      if (glows.get(node) !== animation) return;
      glows.delete(node);
      if (!node.hasAttribute("data-liquid-pull"))
        node.removeAttribute("data-liquid-row");
    };
  }
  function move(event) {
    if (pressed?.id !== event.pointerId || reducedMotion.matches) return;
    if (!motion.move(event)) return;
    const { node, left, top, width, height } = pressed;
    const clamp = (value) => Math.min(1, Math.max(0, value)) * 100 + "%";
    node.style.setProperty(
      "--liquid-light-x",
      clamp((event.clientX - left) / width),
    );
    node.style.setProperty(
      "--liquid-light-y",
      clamp((event.clientY - top) / height),
    );
  }
  function end(event) {
    if (pressed?.id !== event.pointerId) return;
    const animation = glows.get(pressed.node);
    if (event.type === "pointercancel" && animation) {
      if (animation.currentTime < 35) {
        animation.cancel();
        glows.delete(pressed.node);
      } else animation.updatePlaybackRate(1.8);
    }
    release();
  }
  const passiveCapture = { passive: true, capture: true };
  document.addEventListener("pointerdown", start, passiveCapture);
  document.addEventListener("pointermove", move, passiveCapture);
  document.addEventListener("pointerup", end, passiveCapture);
  document.addEventListener("pointercancel", end, passiveCapture);
  document.addEventListener("lostpointercapture", end, passiveCapture);
  window.addEventListener("blur", clear);
  reducedMotion.addEventListener("change", clear);
  return () => {
    clear();
    document.removeEventListener("pointerdown", start, true);
    document.removeEventListener("pointermove", move, true);
    document.removeEventListener("pointerup", end, true);
    document.removeEventListener("pointercancel", end, true);
    document.removeEventListener("lostpointercapture", end, true);
    window.removeEventListener("blur", clear);
    reducedMotion.removeEventListener("change", clear);
  };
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
    profile === "dock" ? 27 : profile === "editor" ? editorRim : 23,
    profile === "dock" ? 49 : profile === "editor" ? editorDepth : 41,
    profile,
  );
  const rays = canvasImage(image);
  if (native) return Promise.all([rays]);
  // Apply the same optical coverage after displacement in WebKit.
  const pixels = new Uint8ClampedArray(image.pixels.length);
  pixels.fill(255);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = image.pixels[i - 1];
  const images = [rays, canvasImage({ ...image, pixels })];
  if (image.spectrum)
    images.push(
      ...image.spectrum.map((pixels) => canvasImage({ ...image, pixels })),
    );
  return Promise.all(images);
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
  let controls, stopLighting, springFrame;
  const motion = glassMotion(wake);
  function wake() {
    if (controls) controls.schedule();
    else if (!springFrame) springFrame = requestAnimationFrame(step);
  }
  function step() {
    springFrame = 0;
    if (motion.frame()) wake();
  }

  function sync() {
    const enabled =
      root.dataset.glass === "on" && !media.some((query) => query.matches);
    root.toggleAttribute("data-liquid", enabled);
    if (enabled) stopLighting ||= lightOnContact(motion);
    else {
      stopLighting?.();
      stopLighting = null;
    }
    const { refraction = 60, elasticity = 100 } =
      window.vTodayAppearance?.glassTuning?.() || {};
    const elastic = enabled && elasticity > 0;
    root.toggleAttribute("data-elastic", elastic);
    motion.setStrength(elastic ? elasticity / 100 : 0);
    if (!enabled || !refraction) {
      motion.clear();
      controls?.stop();
      controls = null;
    } else {
      const tuning = {
        refraction: (displacement * refraction) / 100,
        blur: parseFloat(root.style.getPropertyValue("--glass-blur") || "0.8"),
      };
      if (controls) controls.update(tuning);
      else if (native || mirror)
        controls = mount(native, mirror, tuning, motion);
    }
  }
  for (const query of media) query.addEventListener("change", sync);
  window.addEventListener("vtoday-appearance-change", sync);
  window.addEventListener("vtoday-glass-change", sync);
  sync();
}

function mount(native, mirror, tuning, motion) {
  const view = document.getElementById("view");
  const shell = view.closest(".app-shell");
  const viewport = window.visualViewport;
  const page = pageScroller();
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
    sceneRoot = shell,
    dock,
    dockButtons = [],
    sources = new Map(),
    transparentWrappers = new WeakSet(),
    ordered,
    chat = null,
    chatContent = null,
    frame = 0,
    dirty = true,
    repaint = true,
    stopped = false,
    scrollPosition,
    touchingPage = false,
    motionUntil = 0,
    motionGeometry,
    capsuleActive = false;
  const resize = new ResizeObserver(schedule);
  const intersect = mirror
    ? new IntersectionObserver(
        (entries) => {
          ordered = null;
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting && sources.has(target)) nearby.add(target);
            else nearby.delete(target);
          }
          schedule();
        },
        { rootMargin: "150px" },
      )
    : null;

  // Decode the second date lens while the centred diary is idle. Read the
  // resolved CSS gap and actual bevel instead of assuming an iPad model.
  // A different measured size always gets its own map via the normal path.
  let preparedWidth;
  function prepareDiary(node, size, radius, backdrop) {
    if (
      preparedWidth === window.innerWidth ||
      !document.documentElement.matches(".wide-workspace:not(.diary-split)")
    )
      return;
    preparedWidth = window.innerWidth;
    const prepare = () => {
      if (
        stopped ||
        !node.isConnected ||
        !document.documentElement.matches(".wide-workspace:not(.diary-split)")
      )
        return;
      const day = node.closest(".daybook-view");
      if (!day) return;
      const gap = parseFloat(getComputedStyle(day).columnGap);
      const width = Math.round(
        (view.getBoundingClientRect().width - gap) / 2 +
          size.width -
          day.getBoundingClientRect().width,
      );
      if (width > 0 && width !== size.width)
        mapFor({ ...size, width }, radius, "diary", backdrop);
    };
    if (window.requestIdleCallback) window.requestIdleCallback(prepare);
    else setTimeout(prepare, 400);
  }

  function mapFor(lens, radius, profile, backdrop) {
    const key = [lens.width, lens.height, radius, profile, backdrop].join("/");
    if (assets.has(key)) return assets.get(key);
    const entry = {};
    assets.set(key, entry);
    lensImages(lens, radius, profile, backdrop)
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

  // Only the rounded rim displaces the editor backdrop. Keep the native
  // centre and limit WebKit's offscreen SVG work to four small viewports.
  function editorMirror(node, size, asset) {
    const { width, height } = size;
    const [map, mask] = asset.urls;
    const edge = editorRim + 2;
    // Include the complete source footprint across each cut. At grazing
    // incidence a ray cannot shift more than the depth of this bevel.
    const guard = Math.ceil(
      tuning.blur * 4 + (editorDepth * tuning.refraction) / displacement + 2,
    );
    const parts = [
      [0, 0, width, edge],
      [0, height - edge, width, edge],
      [0, edge, edge, height - 2 * edge],
      [width - edge, edge, edge, height - 2 * edge],
    ];
    const layer = glassLayer(node);
    layer.classList.add("editor-optics");
    const layers = parts.map(([x, y, w, h]) => {
      const band = document.createElement("div");
      band.className = "editor-band";
      band.style.clipPath =
        "inset(" + [y, width - x - w, height - y - h, x].join("px ") + "px)";
      layer.append(band);
      const part = glassMirror(node, svg, null, band);
      const left = Math.max(0, x - guard),
        top = Math.max(0, y - guard);
      const right = Math.min(width, x + w + guard),
        bottom = Math.min(height, y + h + guard);
      const region = { width: right - left, height: bottom - top };
      const id = "st-liquid-" + ++filterId;
      const filter = paneFilter(id, region, map, tuning);
      const rays = filter.firstElementChild;
      for (const [name, value] of Object.entries({
        x: -left,
        y: -top,
        width,
        height,
      }))
        rays.setAttribute(name, value);
      part.defs.append(filter);
      part.sample.setAttribute("filter", 'url("#' + id + '")');
      Object.assign(part.image.style, {
        left: left + "px",
        top: top + "px",
        width: region.width + "px",
        height: region.height + "px",
      });
      return { part, left, top, right, bottom };
    });
    layer.style.setProperty("--liquid-optical-mask", 'url("' + mask + '")');
    node.dataset.liquidFilter = "pane";
    return { layer, asset, tuning, layers };
  }

  function refresh() {
    const front = [
      ...document.querySelectorAll("dialog[open]:not([data-docked])"),
    ].at(-1);
    // The full-screen guide replaces the scene behind its small sample.
    // Never mirror the authenticated workspace into the preview.
    const guide = front?.id === "onboarding";
    const preview = guide && front.querySelector(".intro-scene");
    sceneRoot = preview || shell;
    const editor = front?.id === "personal-editor";
    const next = guide
      ? [...front.querySelectorAll(compactSelector)]
      : front && !editor
        ? front.matches(modalSelector)
          ? [front, ...front.querySelectorAll(compactSelector)]
          : []
        : [
            ...document.querySelectorAll(
              mirror ? opticalSelector : primarySelector,
            ),
          ];
    // The diary stays visible under this editor. Keep its existing panes
    // registered instead of tearing down and rebuilding them on every close.
    if (editor) next.push(front);
    const detail = document.querySelector("#lesson-sheet[open][data-docked]");
    if (!front && detail) next.push(detail);
    for (const target of targets)
      if (!next.includes(target)) resize.unobserve(target);
    for (const target of next)
      if (!targets.includes(target)) resize.observe(target);
    targets = next;
    dock = next.find((node) => node.id === "navigation");
    dockButtons = capsuleActive
      ? [...(dock?.querySelectorAll(".bottom-nav button") ?? [])]
      : [];
    if (!intersect) return;
    chat = view.querySelector(".chat-history");
    chatContent = chat?.querySelector(".chat-stream");
    transparentWrappers = new WeakSet();
    const fresh = guide
      ? preview && !native
        ? glassSources(preview, next, transparentWrappers)
        : new Map()
      : !native || capsuleActive
        ? glassSources(
            shell,
            shell.querySelectorAll(opticalSelector + ", .app-header, dialog"),
            transparentWrappers,
          )
        : new Map();
    for (const node of sources.keys()) {
      if (fresh.has(node)) continue;
      intersect.unobserve(node);
      nearby.delete(node);
    }
    for (const node of fresh.keys())
      if (!sources.has(node)) intersect.observe(node);
    sources = fresh;
    ordered = null;
  }

  function paint() {
    if (dirty) {
      refresh();
      dirty = false;
    }
    const active = new Set(),
      liveAssets = new Set();
    const bounds = new Map();
    ordered ??= [...nearby]
      .map((node) => sources.get(node))
      .filter(Boolean)
      .sort((a, b) => a.z - b.z || a.order - b.order);
    const pieces = [];
    for (const source of ordered) {
      if (!source.node.isConnected) continue;
      const piece = visiblePiece(source, bounds);
      if (piece) pieces.push(piece);
    }
    // Only the raised lens sees the dock. Keep the original lenses' scene
    // free of their own foreground, including the capsule and its mirror.
    const navPhase = dockButtons[0]?.parentElement.dataset.navGesture;
    const dockPieces = dockButtons.length
      ? [dock, ...dockButtons]
          .map((node) =>
            visiblePiece(
              {
                node,
                clips: [],
                surface: node === dock,
                revision: [
                  node.className,
                  node.disabled,
                  node.dataset.style,
                  navPhase,
                ].join("/"),
              },
              bounds,
            ),
          )
          .filter(Boolean)
      : [];
    // Read all geometry first. Writes on panes cannot affect the source layout.
    // A modal transition is a rigid compositor translation. Register the
    // optical samples in its resting coordinates, including the close lens.
    // The underlying diary is locked; input and viewport changes still paint.
    const editor = !native && document.getElementById("personal-editor");
    const translation = editor && getComputedStyle(editor).transform;
    const travel =
      translation && translation !== "none"
        ? new DOMMatrixReadOnly(translation).m42
        : 0;
    const lenses = targets
      .map((node) => {
        const capsule = node.matches(capsuleSelector);
        const backdrop = native && !capsule;
        const style = getComputedStyle(node);
        const width = backdrop ? node.offsetWidth : node.clientWidth;
        const height = backdrop ? node.offsetHeight : node.clientHeight;
        if (
          width < 24 ||
          height < 24 ||
          (!capsule && style.visibility !== "visible")
        )
          return null;
        const radius = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(
          (corner) => parseFloat(style["border" + corner + "Radius"]) || 0,
        );
        const visible = style.visibility === "visible";
        const bounds = !backdrop && visible && node.getBoundingClientRect();
        // Compact lenses sample their full transformed footprint. Other
        // mirrors keep their fixed sample centred during a stretch.
        const pulling = bounds && node.hasAttribute("data-liquid-pull");
        const expanded = pulling && node.matches(compactSelector);
        const centred = bounds && !expanded && (capsule || pulling);
        const left =
          bounds &&
          bounds.left +
            node.clientLeft +
            (centred ? (bounds.width - node.offsetWidth) / 2 : 0);
        const top =
          bounds &&
          (travel && editor.contains(node)
            ? Math.round((bounds.top - travel) * 64) / 64
            : bounds.top) +
            node.clientTop +
            (centred ? (bounds.height - node.offsetHeight) / 2 : 0);
        return {
          node,
          backdrop,
          visible,
          lift: capsule ? Number(style.opacity) : null,
          size: { width, height },
          box: bounds && {
            left,
            top,
            right: left + (expanded ? bounds.width : width),
            bottom: top + (expanded ? bounds.height : height),
            expanded,
          },
          radius,
        };
      })
      .filter(Boolean);
    for (const { node, size, box, radius, backdrop, visible, lift } of lenses) {
      const profile =
        node.id === "personal-editor"
          ? "editor"
          : node.id === "navigation"
            ? "dock"
            : node.matches(compactSelector) || node.matches(".chat-input-field")
              ? "pill"
              : node.matches(".diary-top")
                ? "diary"
                : node.id === "lesson-sheet"
                  ? "sheet"
                  : node.matches(capsuleSelector)
                    ? "capsule"
                    : undefined;
      // In split view both columns travel together. A lens over just the
      // uniform canvas has no scene to displace. Keep its native material
      // and resume sampling immediately if any content crosses the gap.
      if (
        box &&
        profile === "sheet" &&
        node.hasAttribute("data-docked") &&
        !pieces.some(
          ({ clip }) =>
            clip.right > box.left &&
            clip.left < box.right &&
            clip.top < box.bottom &&
            clip.bottom > box.top,
        )
      )
        continue;
      const asset = mapFor(size, radius, profile, backdrop);
      if (profile === "diary" && asset.urls)
        prepareDiary(node, size, radius, backdrop);
      liveAssets.add(asset);
      if (!visible) continue;
      let pane = panes.get(node);
      if (!asset.urls) {
        // A keyboard resize can precede PNG decoding. Do not stretch an
        // obsolete map over a differently sized editor.
        if (profile === "editor" && pane) release(node, pane);
        continue;
      }
      if (
        !backdrop &&
        profile === "editor" &&
        size.height > 2 * (editorRim + 2)
      ) {
        if (
          !pane?.layers ||
          pane.asset !== asset ||
          pane.tuning.refraction !== tuning.refraction ||
          pane.tuning.blur !== tuning.blur
        ) {
          if (pane) release(node, pane);
          pane = editorMirror(node, size, asset);
          panes.set(node, pane);
        }
        for (const { part, left, top, right, bottom } of pane.layers) {
          updateGlassMirror(
            part,
            sceneRoot,
            pieces,
            {
              left: box.left + left,
              top: box.top + top,
              right: box.left + right,
              bottom: box.top + bottom,
            },
            revisions,
          );
        }
        active.add(node);
        continue;
      }
      if (pane?.layers) {
        release(node, pane);
        pane = null;
      }
      if (!pane) {
        pane = backdrop
          ? {}
          : glassMirror(node, svg, profile === "capsule" ? dock : null);
        panes.set(node, pane);
      }
      if (
        asset !== pane.asset ||
        tuning.refraction !== pane.tuning?.refraction ||
        tuning.blur !== pane.tuning?.blur
      ) {
        const [rays, mask, red, blue] = asset.urls;
        const id = "st-liquid-" + ++filterId;
        const filter = backdrop
          ? lensFilter(id, size, rays, tuning)
          : paneFilter(
              id,
              size,
              rays,
              profile === "capsule"
                ? { ...tuning, blur: tuning.blur * 0.72 }
                : tuning,
              red,
              blue,
            );
        const filterUrl = `url("#${id}")`;
        (pane.defs || defs).append(filter);
        (pane.layer || node).style.setProperty(
          "--liquid-optical-filter",
          filterUrl,
        );
        if (pane.layer) {
          pane.sample.setAttribute("filter", filterUrl);
          pane.layer.style.setProperty(
            "--liquid-optical-mask",
            `url("${mask}")`,
          );
        }
        pane.filter?.remove();
        pane.filter = filter;
        pane.rayPower = undefined;
        node.dataset.liquidFilter = backdrop ? "backdrop" : "pane";
        pane.asset = asset;
        pane.tuning = tuning;
      }
      if (profile === "sheet" && pane.layer) {
        // The displacement image always covers the full sheet. Bound only
        // the offscreen work, preserving the complete blur and ray footprint.
        const edge = Math.max(
          innerHeight,
          (viewport?.offsetTop || 0) + (viewport?.height || 0),
        );
        const guard = Math.ceil(tuning.refraction / 2 + 4 * tuning.blur + 2);
        const height = Math.min(
          size.height,
          Math.max(guard, Math.ceil(edge - box.top) + guard),
        );
        if (pane.filter.getAttribute("height") !== String(height))
          pane.filter.setAttribute("height", height);
      }
      if (lift !== null) {
        // Flatten the lens as it seats so the live and optical glyphs line up
        // before the optical image disappears.
        const power = tuning.refraction * lift * lift;
        if (power !== pane.rayPower) {
          for (const ray of pane.filter.querySelectorAll("feDisplacementMap"))
            ray.setAttribute("scale", power);
          pane.rayPower = power;
        }
      }
      if (pane.layer) {
        if (profile === "pill") {
          // Transform the SVG input, not HTML inside the foreignObject.
          // A composited HTML layer can escape WebKit's displacement pass.
          const source = pane.sample.firstElementChild;
          if (box.expanded) {
            const width = box.right - box.left;
            const height = box.bottom - box.top;
            const transform = `scale(${size.width / width} ${size.height / height})`;
            if (source.getAttribute("transform") !== transform) {
              source.setAttribute("width", width);
              source.setAttribute("height", height);
              source.setAttribute("transform", transform);
            }
          } else if (source.hasAttribute("transform")) {
            source.setAttribute("width", "100%");
            source.setAttribute("height", "100%");
            source.removeAttribute("transform");
          }
        }
        updateGlassMirror(
          pane,
          sceneRoot,
          profile === "capsule" ? [...pieces, ...dockPieces] : pieces,
          box,
          revisions,
        );
      }
      if (pane.dockVectors) updateDockVectors(pane, dock, box);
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
          animation.id !== "liquid-touch" &&
          animation.effect?.getTiming().iterations !== Infinity,
      );
  }

  function watchMotion(now) {
    motionUntil = now + 750;
  }

  function touchMotion(event) {
    if (!frame) schedule();
    touchingPage =
      event.type === "touchstart" ||
      event.type === "touchmove" ||
      Boolean(event.touches?.length);
    watchMotion(performance.now());
  }

  function endTouchMotion() {
    touchingPage = false;
  }

  function motionFrame(now) {
    if (!touchingPage && now >= motionUntil) {
      motionGeometry = undefined;
      return;
    }
    // WebKit can update the visual viewport or layer geometry while the
    // document's scroll position is still at its limit. Read the positions
    // the browser exposes in the same coordinate space as the mirror.
    const positions = [
      viewport?.pageLeft,
      viewport?.pageTop,
      viewport?.offsetLeft,
    ];
    for (const node of [view, chatContent, ...targets]) {
      if (!node || (node === sheet && node.dataset.dragging)) continue;
      const { left, top } = node.getBoundingClientRect();
      positions.push(left, top);
    }
    const geometry = positions.join("/");
    if (geometry === motionGeometry) return;
    motionGeometry = geometry;
    repaint = true;
    watchMotion(now);
  }

  function tick(now) {
    frame = 0;
    const springActive = motion.frame();
    if (springActive) repaint = true;
    const trackingScene = !native || capsuleActive;
    if (trackingScene) {
      const position = [
        window.scrollX,
        page.scrollTop,
        chat?.scrollLeft,
        chat?.scrollTop,
        viewport?.offsetTop,
      ].join("/");
      if (position !== scrollPosition) {
        repaint = true;
        scrollPosition = position;
        motionGeometry = undefined;
        watchMotion(now);
      } else motionFrame(now);
    }
    if (repaint) {
      repaint = false;
      paint();
      if (
        trackingScene &&
        (targets.some(
          (node) => node.id !== "personal-editor" && moving(node),
        ) ||
          (capsuleActive && dock && moving(dock, true)) ||
          moving(view, true))
      )
        repaint = true;
    }
    if (springActive) repaint = true;
    if (
      springActive ||
      (trackingScene &&
        panes.size &&
        (repaint || touchingPage || now < motionUntil))
    )
      frame = requestAnimationFrame(tick);
  }

  function schedule() {
    repaint = true;
    if (!stopped && !frame) frame = requestAnimationFrame(tick);
  }

  function scrollMotion() {
    watchMotion(performance.now());
    schedule();
  }

  function reset() {
    dirty = true;
    schedule();
  }

  function invalidate(target) {
    for (const node of nearby) {
      if (node.contains(target) || target.contains(node))
        revisions.set(node, {});
    }
  }
  const changes = new MutationObserver((records) => {
    const changed = new Set();
    for (const record of records) {
      if (record.target.closest?.(".liquid-pane")) continue;
      if (
        record.type === "childList" &&
        [...record.addedNodes, ...record.removedNodes].every((node) =>
          node.matches?.(".liquid-pane"),
        )
      )
        continue;
      if (!native || capsuleActive) changed.add(record.target);
      // A split container with only glass children may initially have
      // no paint of its own. Invalidate the source index when it gains a
      // background. Geometry-only spring updates don't need a rescan.
      if (
        record.type === "childList" ||
        record.attributeName === "hidden" ||
        (!dirty &&
          transparentWrappers.has(record.target) &&
          (record.attributeName === "class" ||
            (record.attributeName === "style" &&
              (record.target.style.backgroundImage ||
                record.target.style.backgroundColor))))
      )
        dirty = true;
      schedule();
    }
    for (const target of changed) invalidate(target);
  });
  changes.observe(
    native ? view : shell,
    native
      ? {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["hidden"],
        }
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
            "data-liquid-pressed",
          ],
        },
  );
  // The native renderer normally observes only the view. The header lives
  // outside it and can change its buttons without changing the page.
  if (native)
    changes.observe(document.getElementById("app-header"), {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
  const sheet = document.getElementById("lesson-sheet");
  if (sheet)
    changes.observe(sheet, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
  const dialogs = new MutationObserver(reset);
  dialogs.observe(document.body, {
    attributes: true,
    attributeFilter: ["open", "data-motion", "data-step"],
    subtree: true,
  });
  // The drag callback already runs in rAF. Sampling its transform from a
  // later observer/rAF pair would trail the finger by a whole frame.
  const syncDrag = () => {
    if (targets.includes(sheet)) paint();
  };
  if (!native) sheet?.addEventListener("vtoday-sheet-move", syncDrag);
  const mediaLoaded = (event) => {
    invalidate(event.target);
    schedule();
  };
  // Overlays are measured once when a piece is cloned. A moving settings
  // indicator may have been sampled mid-transition, including in a parked piece.
  const settled = (event) => {
    if (
      event.propertyName === "transform" &&
      event.target.matches(".accent-marker, .pref-marker, .accent-swatch")
    )
      mediaLoaded(event);
  };
  const capsuleChanged = (event) => {
    const active = mirror && event.target.hasAttribute("data-nav-gesture");
    if (capsuleActive !== active) {
      capsuleActive = active;
      reset();
    } else schedule();
  };
  shell.addEventListener("vtoday-nav-lens-change", capsuleChanged);
  const motionEvents = { capture: true, passive: true };
  const touchEvents = ["touchstart", "touchmove", "touchend", "touchcancel"];
  if (!native) {
    shell.addEventListener("load", mediaLoaded, true);
    shell.addEventListener("transitionend", settled, true);
    shell.addEventListener("input", mediaLoaded, true);
    shell.addEventListener("change", mediaLoaded, true);
    document.addEventListener("scroll", scrollMotion, motionEvents);
    for (const type of touchEvents)
      document.addEventListener(type, touchMotion, motionEvents);
    window.addEventListener("blur", endTouchMotion);
  }
  viewport?.addEventListener("resize", schedule);
  if (!native) viewport?.addEventListener("scroll", scrollMotion, motionEvents);
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", reset);
  schedule();
  return {
    schedule,
    update(next) {
      if (next.refraction !== tuning.refraction || next.blur !== tuning.blur)
        tuning = next;
      schedule();
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersect?.disconnect();
      changes.disconnect();
      dialogs.disconnect();
      sheet?.removeEventListener("vtoday-sheet-move", syncDrag);
      shell.removeEventListener("vtoday-nav-lens-change", capsuleChanged);
      shell.removeEventListener("load", mediaLoaded, true);
      shell.removeEventListener("transitionend", settled, true);
      shell.removeEventListener("input", mediaLoaded, true);
      shell.removeEventListener("change", mediaLoaded, true);
      viewport?.removeEventListener("resize", schedule);
      if (!native) {
        document.removeEventListener("scroll", scrollMotion, true);
        viewport?.removeEventListener("scroll", scrollMotion, true);
        for (const type of touchEvents)
          document.removeEventListener(type, touchMotion, true);
        window.removeEventListener("blur", endTouchMotion);
      }
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pageshow", reset);
      for (const [node, pane] of panes) release(node, pane);
      for (const entry of assets.values())
        entry.urls?.forEach((url) => URL.revokeObjectURL(url));
      bank.remove();
    },
  };
}
