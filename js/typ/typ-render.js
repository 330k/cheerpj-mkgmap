// Canvas previews of TYP elements.

function parseColor(v) {
  if (!v || /^none$/i.test(v)) return null;
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const a = m[2] ? parseInt(m[2], 16) / 255 : 1;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a.toFixed(3)})`;
}

/** Convert XPM rows to a 2D array of CSS colours (null = transparent). */
export function xpmPixels(xpm) {
  if (!xpm || !xpm.width || !xpm.rows.length) return null;
  const map = new Map(xpm.colors.map((c) => [c.key, parseColor(c.value)]));
  const cpp = Math.max(1, xpm.cpp);
  return xpm.rows.map((row) => {
    const out = [];
    for (let x = 0; x < xpm.width; x++) out.push(map.get(row.substr(x * cpp, cpp)) ?? null);
    return out;
  });
}

function drawPixels(ctx, px, ox, oy, scale) {
  px.forEach((row, y) =>
    row.forEach((c, x) => {
      if (!c) return;
      ctx.fillStyle = c;
      ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
    }),
  );
}

function checker(ctx, w, h) {
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--checker-a') || '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--checker-b') || '#eee';
  for (let y = 0; y < h; y += 8) for (let x = (y / 8) % 2 ? 8 : 0; x < w; x += 16) ctx.fillRect(x, y, 8, 8);
}

/**
 * Draw an element preview into a canvas.
 * Day colours only (the first half of a day/night colour table).
 */
export function renderElement(el, canvas, { big = false } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cssW, cssH);
  checker(ctx, cssW, cssH);
  const x = el.xpm;
  if (!x) {
    ctx.fillStyle = '#888';
    ctx.font = '11px sans-serif';
    ctx.fillText('既定', 4, cssH / 2 + 4);
    return;
  }
  const colors = x.colors.map((c) => parseColor(c.value));

  if (el.kind === 'polygon') {
    if (x.width === 0) {
      ctx.fillStyle = colors[0] || 'transparent';
      ctx.fillRect(0, 0, cssW, cssH);
    } else {
      const px = xpmPixels(x);
      const s = big ? 2 : 1;
      for (let oy = 0; oy < cssH; oy += x.height * s) for (let ox = 0; ox < cssW; ox += x.width * s) drawPixels(ctx, px, ox, oy, s);
    }
    return;
  }

  if (el.kind === 'line') {
    const scale = big ? 3 : 1;
    if (x.width === 0) {
      const lw = Math.max(1, el.lineWidth) * scale;
      const bw = el.borderWidth * scale;
      const total = lw + 2 * bw;
      const y0 = (cssH - total) / 2;
      if (bw > 0 && colors[1]) {
        ctx.fillStyle = colors[1];
        ctx.fillRect(0, y0, cssW, total);
      }
      ctx.fillStyle = colors[0] || 'transparent';
      ctx.fillRect(0, y0 + bw, cssW, lw);
    } else {
      const px = xpmPixels(x);
      const y0 = (cssH - x.height * scale) / 2;
      for (let ox = 0; ox < cssW; ox += x.width * scale) drawPixels(ctx, px, ox, y0, scale);
    }
    return;
  }

  // point
  if (x.width > 0) {
    const px = xpmPixels(x);
    const s = Math.max(1, Math.floor(Math.min(cssW / x.width, cssH / x.height) * (big ? 0.8 : 1)));
    drawPixels(ctx, px, Math.floor((cssW - x.width * s) / 2), Math.floor((cssH - x.height * s) / 2), s);
  }
}
