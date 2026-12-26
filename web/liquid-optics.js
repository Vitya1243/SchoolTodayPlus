// Trace a normally incident ray through a rounded glass rim. Red and green
// encode its movement. Blue is coverage of the optical surface.
export const displacement = 96;

function smoothstep(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function traceRay(distance, rim, depth) {
  if (distance >= rim) return 0;
  const t = 1 - Math.max(0, distance) / rim;
  const slope = t / Math.sqrt(Math.max(0.03, 1 - t * t));
  const incidence = Math.atan(slope);
  const transmission = Math.asin(Math.sin(incidence) / 1.46);
  return depth * Math.tan(incidence - transmission);
}

function surfaceRay(distance, rim, depth, reach, innerDepth) {
  // The bevel joins a much shallower curve. Both carry a displacement
  // through the same index of refraction and go smoothly to zero.
  return (
    (traceRay(distance, rim, depth) * smoothstep((rim - distance) / 6) +
      traceRay(distance, reach, innerDepth) *
        smoothstep((reach - distance) / 8)) *
    smoothstep((distance - 1) / 5)
  );
}

export function lensPixels(width, height, radius, rim, depth, profile) {
  const resolution = Math.min(1, 512 / Math.max(width, height)),
    columns = Math.max(1, Math.round(width * resolution)),
    rows = Math.max(1, Math.round(height * resolution));
  const pixels = new Uint8ClampedArray(columns * rows * 4);
  const spectrum =
    profile === "capsule"
      ? [-1, 1].map(() => new Uint8ClampedArray(pixels.length))
      : undefined;
  const halfX = width / 2,
    halfY = height / 2;
  const corners = (Array.isArray(radius) ? radius : Array(4).fill(radius)).map(
    (corner) => Math.min(corner, halfX, halfY),
  );
  // A modal's rim must finish before the two corner normals meet.
  // Keep the clear centre on the native backdrop, at full resolution.
  const editor = profile === "editor";
  if (editor) rim = Math.min(rim, ...corners);
  const surface = profile && !editor;
  const pill = profile === "pill";
  const diameter = Math.min(width, height);
  const reach =
    profile === "diary" || pill
      ? Math.max(rim, (pill ? diameter : height) * 0.61)
      : profile === "sheet"
        ? rim + 18
        : Math.max(rim, height * 0.84);
  const innerDepth = profile === "dock" ? 8 : 6;
  const ray = (d) => surfaceRay(d, rim, depth, reach, innerDepth);
  const axis = (count, span) =>
    Array.from({ length: count }, (_, i) => {
      const d = ((i + 0.5) * span) / count;
      return ray(d) - ray(span - d);
    });
  const axisX = surface && !pill && axis(columns, width);
  const axisY = surface && !pill && axis(rows, height);
  const units = 255 / displacement;

  // Between the rounded ends each scanline has identical side rays.
  // Reuse only when both vertical rays are exactly zero and neither arc
  // nor the coverage ramp can contribute. Keep the original sample grid.
  const flat = Math.max(surface ? reach : rim, ...corners, 2);
  // The default dialog uses a narrow rim only. Outside both corner arcs
  // the horizontal run has exactly the same normal and edge distance.
  const run = Math.ceil((flat * columns) / width);
  const words =
    !surface && 2 * run < columns ? new Uint32Array(pixels.buffer) : null;
  let straightRow;
  for (let y = 0; y < rows; y++) {
    const py = ((y + 0.5) * height) / rows - halfY;
    if (!spectrum && halfY - Math.abs(py) >= flat) {
      const stride = columns * 4;
      if (straightRow !== undefined) {
        pixels.copyWithin(y * stride, straightRow, straightRow + stride);
        continue;
      }
      straightRow = y * stride;
    }
    for (let x = 0; x < columns; x++) {
      const px = ((x + 0.5) * width) / columns - halfX;
      const corner = corners[py < 0 ? (px < 0 ? 0 : 1) : px < 0 ? 3 : 2];
      const qx = Math.abs(px) - halfX + corner,
        qy = Math.abs(py) - halfY + corner,
        ox = Math.max(qx, 0),
        oy = Math.max(qy, 0),
        length = ox && oy ? Math.hypot(ox, oy) : ox + oy,
        distance = corner - length - Math.min(Math.max(qx, qy), 0);
      let bendX = 0,
        bendY = 0,
        weight = 0;
      if (pill && distance > 0) {
        // Project along the normal to the capsule's centre segment. For a
        // circle this is purely radial. Opposing rays cancel at the axis.
        const shift = length
          ? ((ray(distance) - ray(diameter - distance)) * units) / length
          : 0;
        bendX = -Math.sign(px) * ox * shift;
        bendY = -Math.sign(py) * oy * shift;
        weight = smoothstep(distance / 2);
      } else if (surface && distance > 0) {
        // Superpose the two sides of each axis. Their rays meet continuously
        // at the centre and don't flip abruptly across equal-distance lines.
        const arc = smoothstep(ox / 8) * smoothstep(oy / 8);
        const radial = arc ? (arc * ray(distance)) / length : 0;
        bendX = (axisX[x] * (1 - arc) - radial * ox * Math.sign(px)) * units;
        bendY = (axisY[y] * (1 - arc) - radial * oy * Math.sign(py)) * units;
        // The lifted lens has a concave vertical meridian. Its opposing rays
        // draw the dock's top and bottom contours inward across the bevel.
        if (spectrum) {
          const edge = Math.max(0.01, halfY - Math.abs(py) - 0.6);
          // Leave room for spectral dispersion without sampling beyond the
          // visible scene at the very top and bottom of the lens.
          const limit = (edge * units) / 1.12;
          bendY = limit * Math.tanh((-0.52 * bendY) / limit);
        }
        // Clip only the silhouette. The ray field itself controls the taper,
        // so the centre has no second, unwarped image blended over the scene.
        weight = smoothstep(distance / 2);
      } else if (editor && distance > 0 && distance < rim) {
        // Taper the ray itself. Blending an unwarped copy with a strongly
        // displaced one produced two highlights around high-contrast text.
        const bend =
          traceRay(distance, rim, depth) *
          smoothstep(distance / 6) *
          smoothstep((rim - distance) / 7) *
          units;
        const factor = length ? bend / length : 0;
        bendX = -Math.sign(px) * ox * factor;
        bendY = -Math.sign(py) * oy * factor;
        weight = smoothstep(distance / 2) * smoothstep((rim - distance) / 3);
      } else if (distance > 1 && distance < rim) {
        const shift = (traceRay(distance, rim, depth) * 255) / displacement,
          nx = length ? ox / length : Number(qx > qy),
          ny = length ? oy / length : Number(qy >= qx);
        bendX = nx * shift * -Math.sign(px);
        bendY = ny * shift * -Math.sign(py);
        weight =
          smoothstep((distance - 1) / 5) * smoothstep((rim - distance) / 6);
      }
      const offset = (y * columns + x) * 4;
      pixels[offset] = 128 + bendX;
      pixels[offset + 1] = 128 + bendY;
      pixels[offset + 2] = 255 * weight;
      pixels[offset + 3] = 255;
      if (words && x === run) {
        const start = y * columns + run;
        words.fill(words[start], start + 1, (y + 1) * columns - run);
        x = columns - run - 1;
      }
      if (spectrum) {
        // Red and blue take slightly different paths through the curved bevel.
        const spread = 0.11 * smoothstep((18 - distance) / 11);
        const [red, blue] = spectrum;
        red[offset] = 128 + bendX * (1 - spread);
        red[offset + 1] = 128 + bendY * (1 - spread);
        blue[offset] = 128 + bendX * (1 + spread);
        blue[offset + 1] = 128 + bendY * (1 + spread);
        red[offset + 3] = blue[offset + 3] = 255;
      }
    }
  }
  return { columns, rows, pixels, spectrum };
}
