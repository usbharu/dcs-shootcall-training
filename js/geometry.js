export const DEG = Math.PI / 180;

export const COMPASS_NAMES = [
  'NORTH',
  'NORTHEAST',
  'EAST',
  'SOUTHEAST',
  'SOUTH',
  'SOUTHWEST',
  'WEST',
  'NORTHWEST',
];

export function normalizeDeg(value) {
  const d = Number(value) % 360;
  return d < 0 ? d + 360 : d;
}

/** Signed smallest difference a - b, in (-180, 180]. */
export function angleDelta(a, b) {
  let d = normalizeDeg(a - b);
  if (d > 180) d -= 360;
  return d;
}

export function polarToCartesian(bearing, range) {
  const rad = normalizeDeg(bearing) * DEG;
  return { x: range * Math.sin(rad), y: range * Math.cos(rad) };
}

export function cartesianToPolar(x, y) {
  const range = Math.hypot(x, y);
  const bearing = range < 1e-9 ? 0 : normalizeDeg(Math.atan2(x, y) / DEG);
  return { bearing, range };
}

export function bearingBetween(from, to) {
  return cartesianToPolar(to.x - from.x, to.y - from.y).bearing;
}

export function rangeBetween(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

export function addVec(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function subtractVec(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scaleVec(v, scale) {
  return { x: v.x * scale, y: v.y * scale };
}

export function dotVec(a, b) {
  return a.x * b.x + a.y * b.y;
}

export function unitFromPolar(bearing) {
  const rad = normalizeDeg(bearing) * DEG;
  return { x: Math.sin(rad), y: Math.cos(rad) };
}

export function compass8(bearing) {
  const index = Math.round(normalizeDeg(bearing) / 45) % 8;
  return COMPASS_NAMES[index];
}

export function compass8FromVector(x, y) {
  return compass8(cartesianToPolar(x, y).bearing);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function roundTo(value, step) {
  return Math.round(value / step) * step;
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomFloat(rng, min, max) {
  return min + (max - min) * rng();
}

export function randomInt(rng, min, max) {
  return Math.floor(randomFloat(rng, min, max + 1));
}

export function pick(rng, values) {
  return values[Math.floor(rng() * values.length)];
}

export function weightedPick(rng, items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let roll = rng() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

export function shuffled(rng, values) {
  const copy = values.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function uniqueId(prefix, index) {
  return `${prefix}${index + 1}`;
}
