// Trace a normally incident ray through a rounded glass rim. Red and green
// encode its movement. Blue is coverage, used to preserve the original scene
// at the silhouette and in the flat centre of the lens.
export const displacement = 96;

function smoothstep(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export function lensPixels(width, height, radius, rim, depth) {
  const resolution = Math.min(1, 512 / Math.max(width, height)),
    columns = Math.max(1, Math.round(width * resolution)),
    rows = Math.max(1, Math.round(height * resolution));
  const pixels = new Uint8ClampedArray(columns * rows * 4);
  const halfX = width / 2,
    halfY = height / 2;
  const corners = (Array.isArray(radius) ? radius : Array(4).fill(radius)).map(
    (corner) => Math.min(corner, halfX, halfY),
  );

  for (let y = 0; y < rows; y++) {
    const py = ((y + 0.5) * height) / rows - halfY;
    for (let x = 0; x < columns; x++) {
      const px = ((x + 0.5) * width) / columns - halfX;
      const corner = corners[py < 0 ? (px < 0 ? 0 : 1) : px < 0 ? 3 : 2];
      const qx = Math.abs(px) - halfX + corner,
        qy = Math.abs(py) - halfY + corner,
        ox = Math.max(qx, 0),
        oy = Math.max(qy, 0),
        length = Math.hypot(ox, oy),
        distance = corner - length - Math.min(Math.max(qx, qy), 0);
      let bendX = 0,
        bendY = 0,
        weight = 0;
      if (distance > 1 && distance < rim) {
        const t = 1 - distance / rim,
          slope = t / Math.sqrt(Math.max(0.03, 1 - t * t)),
          incidence = Math.atan(slope),
          transmission = Math.asin(Math.sin(incidence) / 1.46),
          shift =
            (depth * Math.tan(incidence - transmission) * 255) / displacement,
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
    }
  }
  return { columns, rows, pixels };
}
