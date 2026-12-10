// Trace a normally incident ray through a rounded glass rim. The flat centre
// passes light straight through. A short feather keeps the silhouette clean.
export const displacement = 96;

export function lensPixels(width, height, radius, rim, depth) {
  const resolution = Math.min(1, 448 / Math.max(width, height)),
    columns = Math.max(1, Math.round(width * resolution)),
    rows = Math.max(1, Math.round(height * resolution));
  const pixels = new Uint8ClampedArray(columns * rows * 4);
  const halfX = width / 2,
    halfY = height / 2,
    corner = Math.min(radius, halfX, halfY);

  function write(column, row, bendX, bendY) {
    const offset = (row * columns + column) * 4;
    pixels[offset] = 128 + bendX;
    pixels[offset + 1] = 128 + bendY;
    pixels[offset + 2] = 128;
    pixels[offset + 3] = 255;
  }
  for (let y = 0; y < Math.ceil(rows / 2); y++) {
    for (let x = 0; x < Math.ceil(columns / 2); x++) {
      const dx = halfX - ((x + 0.5) * width) / columns,
        dy = halfY - ((y + 0.5) * height) / rows,
        qx = dx - halfX + corner,
        qy = dy - halfY + corner,
        ox = Math.max(qx, 0),
        oy = Math.max(qy, 0),
        length = Math.hypot(ox, oy),
        distance = corner - length - Math.min(Math.max(qx, qy), 0);
      let bendX = 0,
        bendY = 0;
      if (distance > 0 && distance < rim) {
        const t = 1 - distance / rim,
          slope = t / Math.sqrt(Math.max(0.03, 1 - t * t)),
          incidence = Math.atan(slope),
          transmission = Math.asin(Math.sin(incidence) / 1.46),
          edge = Math.min(1, distance / 2),
          shift = depth * Math.tan(incidence - transmission) * edge,
          nx = length ? ox / length : Number(qx > qy),
          ny = length ? oy / length : Number(qy >= qx);
        bendX = (nx * shift * 255) / displacement;
        bendY = (ny * shift * 255) / displacement;
      }
      write(x, y, bendX, bendY);
      write(columns - x - 1, y, -bendX, bendY);
      write(x, rows - y - 1, bendX, -bendY);
      write(columns - x - 1, rows - y - 1, -bendX, -bendY);
    }
  }
  return { columns, rows, pixels };
}
