const rootStyle = getComputedStyle(document.documentElement);
const token = (name) => rootStyle.getPropertyValue(name).trim();

export const COLORS = {
  green: token('--color-display-ink'),
  greenBright: token('--color-display-ink-strong'),
  greenDim: token('--color-display-ink-dim'),
  greenFaint: token('--color-display-ink-faint'),
  red: token('--color-display-hostile'),
  redBright: token('--color-display-hostile-strong'),
  redFaint: token('--color-display-hostile-fill'),
  amber: token('--color-display-selected'),
  yellow: token('--color-display-selected'),
  black: token('--color-screen'),
  panel: token('--color-display-panel'),
};

export const FONT_STACK = token('--font-product');

export function font(size, weight = 'normal') {
  return `${weight} ${size}px ${FONT_STACK}`;
}

export function prepareCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  const targetWidth = Math.round(width * dpr);
  const targetHeight = Math.round(height * dpr);
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = COLORS.black;
  ctx.fillRect(0, 0, width, height);
  return {
    ctx,
    width,
    height,
    size: Math.min(width, height),
    unit: Math.min(width, height) / 600,
  };
}

export function text(ctx, value, x, y, options = {}) {
  const {
    size = 12,
    color = COLORS.green,
    align = 'left',
    baseline = 'middle',
    weight = 'normal',
    alpha = 1,
    maxWidth,
  } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = font(size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (maxWidth) {
    ctx.fillText(value, x, y, maxWidth);
  } else {
    ctx.fillText(value, x, y);
  }
  ctx.restore();
}

export function line(ctx, x1, y1, x2, y2, options = {}) {
  const { color = COLORS.greenDim, width = 1, alpha = 1, dash = null } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

export function circle(ctx, x, y, radius, options = {}) {
  const { stroke = COLORS.greenDim, fill = null, width = 1, alpha = 1, dash = null } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  if (dash) ctx.setLineDash(dash);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function diamond(ctx, x, y, radius, options = {}) {
  const { stroke = COLORS.red, fill = null, width = 1.5, alpha = 1 } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.lineTo(x + radius, y);
  ctx.lineTo(x, y + radius);
  ctx.lineTo(x - radius, y);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

export function star(ctx, x, y, outer, inner = outer * 0.44, options = {}) {
  const { fill = COLORS.amber, stroke = null, width = 1, points = 5 } = options;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.restore();
}

export function crosshair(ctx, x, y, size, options = {}) {
  const { color = COLORS.greenBright, width = 1.2, gap = size * 0.35, alpha = 1 } = options;
  line(ctx, x - size, y, x - gap, y, { color, width, alpha });
  line(ctx, x + gap, y, x + size, y, { color, width, alpha });
  line(ctx, x, y - size, x, y - gap, { color, width, alpha });
  line(ctx, x, y + gap, x, y + size, { color, width, alpha });
}

export function bracketBox(ctx, x, y, halfSize, options = {}) {
  const { color = COLORS.greenBright, width = 1.2, alpha = 1, corner = halfSize * 0.6 } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  const left = x - halfSize;
  const right = x + halfSize;
  const top = y - halfSize;
  const bottom = y + halfSize;
  ctx.beginPath();
  ctx.moveTo(left, top + corner);
  ctx.lineTo(left, top);
  ctx.lineTo(left + corner, top);
  ctx.moveTo(right - corner, top);
  ctx.lineTo(right, top);
  ctx.lineTo(right, top + corner);
  ctx.moveTo(right, bottom - corner);
  ctx.lineTo(right, bottom);
  ctx.lineTo(right - corner, bottom);
  ctx.moveTo(left + corner, bottom);
  ctx.lineTo(left, bottom);
  ctx.lineTo(left, bottom - corner);
  ctx.stroke();
  ctx.restore();
}

export function northArrow(ctx, x, y, angleRad, length, options = {}) {
  const { color = COLORS.greenDim, width = 1, label = true, labelSize = 9 } = options;
  const tipX = x + Math.sin(angleRad) * length;
  const tipY = y - Math.cos(angleRad) * length;
  line(ctx, x, y, tipX, tipY, { color, width });
  const backAngle = angleRad + Math.PI;
  const headLength = Math.max(3, length * 0.28);
  const leftX = tipX + Math.sin(backAngle - 0.45) * headLength;
  const leftY = tipY - Math.cos(backAngle - 0.45) * headLength;
  const rightX = tipX + Math.sin(backAngle + 0.45) * headLength;
  const rightY = tipY - Math.cos(backAngle + 0.45) * headLength;
  line(ctx, tipX, tipY, leftX, leftY, { color, width });
  line(ctx, tipX, tipY, rightX, rightY, { color, width });
  if (label) {
    text(ctx, 'N', tipX + Math.sin(angleRad) * 7, tipY - Math.cos(angleRad) * 7, {
      size: labelSize,
      color,
      align: 'center',
      baseline: 'middle',
    });
  }
}

export function vectorStem(ctx, x, y, angleRad, length, options = {}) {
  const { color = COLORS.red, width = 1.4, alpha = 0.9 } = options;
  const endX = x + Math.sin(angleRad) * length;
  const endY = y - Math.cos(angleRad) * length;
  line(ctx, x, y, endX, endY, { color, width, alpha });
}

export function drawHafu(ctx, x, y, options = {}) {
  const { size = 7, selected = false, hover = false, rank = null, unit = 1 } = options;
  diamond(ctx, x, y, size, {
    stroke: COLORS.red,
    fill: COLORS.redFaint,
    width: Math.max(1.2, 1.5 * unit),
  });
  if (hover) {
    circle(ctx, x, y, size * 1.9, {
      stroke: COLORS.greenDim,
      width: 1,
      dash: [3 * unit, 3 * unit],
    });
  }
  if (selected) {
    star(ctx, x, y, size * 0.84, size * 0.36, { fill: COLORS.amber });
  } else if (rank !== null) {
    text(ctx, String(rank), x, y + 0.5, {
      size: size * 1.22,
      color: COLORS.redBright,
      align: 'center',
      baseline: 'middle',
    });
  } else {
    circle(ctx, x, y, Math.max(1, 1.1 * unit), {
      stroke: COLORS.red,
      width: 1,
    });
  }
}

export function drawPanelBox(ctx, x, y, width, height) {
  ctx.save();
  ctx.fillStyle = COLORS.panel;
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = COLORS.greenFaint;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  ctx.restore();
}
