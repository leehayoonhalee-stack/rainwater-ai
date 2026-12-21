// React Bits StarBorder (David Haz) — outline and path sampling adapted
// for native controls. See ReactBits-LICENSE.md and reactbits.dev/animations/star-border.
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (value, total) => ((value % total) + total) % total;

const outline = (width, height, radius) => {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const arc = (Math.PI * r) / 2;
  const across = Math.max(0, width - 2 * r);
  const down = Math.max(0, height - 2 * r);
  const segments = [
    { length: across, x: r, y: 0, dx: 1, dy: 0, angle: null },
    { length: arc, x: width - r, y: r, dx: 0, dy: 0, angle: -Math.PI / 2 },
    { length: down, x: width, y: r, dx: 0, dy: 1, angle: null },
    { length: arc, x: width - r, y: height - r, dx: 0, dy: 0, angle: 0 },
    { length: across, x: width - r, y: height, dx: -1, dy: 0, angle: null },
    { length: arc, x: r, y: height - r, dx: 0, dy: 0, angle: Math.PI / 2 },
    { length: down, x: 0, y: height - r, dx: 0, dy: -1, angle: null },
    { length: arc, x: r, y: r, dx: 0, dy: 0, angle: Math.PI }
  ];
  return {
    r,
    segments,
    total: Math.max(
      1,
      segments.reduce((sum, segment) => sum + segment.length, 0)
    )
  };
};

const pointAt = (shape, distance, point) => {
  let s = wrap(distance, shape.total);
  for (const segment of shape.segments) {
    if (segment.length > 0 && s <= segment.length) {
      if (segment.angle === null) {
        point.x = segment.x + segment.dx * s;
        point.y = segment.y + segment.dy * s;
        point.nx = segment.dy;
        point.ny = -segment.dx;
      } else {
        const angle = segment.angle + s / shape.r;
        point.nx = Math.cos(angle);
        point.ny = Math.sin(angle);
        point.x = segment.x + point.nx * shape.r;
        point.y = segment.y + point.ny * shape.r;
      }
      return point;
    }
    s -= segment.length;
  }
  return point;
};


// Reuse the existing link, file label or button so its keyboard and click
// handlers stay on the original node. Only paint while it is engaged.
function starBorder(control) {
  const canvas = document.createElement('canvas');
  canvas.className = 'border-light';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  control.classList.add('lit-control');
  control.append(canvas);
  let frame;
  function start() {
    if (frame || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const width = control.clientWidth;
    const height = control.clientHeight;
    const ratio = Math.min(2, devicePixelRatio);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.scale(ratio, ratio);
    ctx.translate(1, 1);
    const radius = parseFloat(getComputedStyle(control).borderRadius);
    const shape = outline(width - 2, height - 2, radius);
    const point = {};
    const begin = performance.now();
    function draw(now) {
      ctx.clearRect(-1, -1, width, height);
      if (!control.getClientRects().length || !control.matches(':hover, :focus-visible, :focus-within')) {
        frame = null;
        return;
      }
      const head = shape.total * (now - begin) / 1750;
      ctx.lineWidth = 2;
      ctx.strokeStyle = control.matches('.inspect, #btn-camera') ? '#9dfaff' : (control.matches('.launch .lc') ? '#f7f6f3' : '#2639f0');
      pointAt(shape, head, point);
      for (let step = 1; step <= 60; step++) {
        ctx.globalAlpha = (1 - step / 60) ** 2;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        pointAt(shape, head - step * shape.total / 180, point);
        ctx.lineTo(point.x, point.y);
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  }
  control.addEventListener('pointerenter', start);
  control.addEventListener('focusin', start);
}

document.querySelectorAll('.inspect, #home-tour, .launch .lc, #btn-camera, #btn-pick, #f-reset, .o-btn:is(summary)')
  .forEach(starBorder);
