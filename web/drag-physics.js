// Analytic critically damped motion sampled for compositor-only WAAPI playback.
// Input velocity is px/ms; only dragged releases use this, never button closes.
export function dragSpring({
  x = 0,
  y = 0,
  vx = 0,
  vy = 0,
  height = 700,
  dismiss = false,
}) {
  vx = Math.max(-3.5, Math.min(3.5, vx)) * 1000;
  vy = Math.max(-3.5, Math.min(3.5, vy)) * 1000;
  const targetX = dismiss ? x + vx * 0.12 : 0,
    targetY = dismiss ? height + 64 : 0,
    omega = dismiss ? 14 + Math.min(5, Math.max(0, vy) / 700) : 23;
  const axis = (from, to, v, t) =>
    to + (from - to + (v + omega * (from - to)) * t) * Math.exp(-omega * t);
  const samples = [];
  let duration = 0;
  for (let ms = 0; ms <= 700; ms += 1000 / 120) {
    const t = ms / 1000,
      px = axis(x, targetX, vx, t),
      py = Math.max(0, axis(y, targetY, vy, t));
    samples.push({ x: px, y: py });
    duration = ms;
    if (
      ms > 100 &&
      (dismiss ? py >= height + 2 : Math.abs(px) < 0.4 && py < 0.4)
    )
      break;
  }
  if (!dismiss) samples.push({ x: 0, y: 0 });
  const frames = samples.map((p, i) => ({
    offset: i / (samples.length - 1),
    transform: `translate3d(${p.x}px,${p.y}px,0)`,
  }));
  return {
    frames,
    duration: Math.max(120, Math.round(duration)),
    easing: "linear",
    fill: "both",
  };
}
