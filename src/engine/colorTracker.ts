export interface HsvColor {
  /** Hue in [0, 360) */
  h: number;
  /** Saturation in [0, 100] */
  s: number;
  /** Value in [0, 100] */
  v: number;
}

export interface ColorTarget {
  hsv: HsvColor;
  hueTolerance: number;
  minSaturation: number;
  minValue: number;
}

export interface BlobDetection {
  x: number;
  y: number;
  pixelCount: number;
  radiusPx: number;
  confidence: number;
}

/**
 * Converts RGB (0..255) into HSV (H: 0..360, S: 0..100, V: 0..100).
 */
export function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-6) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2);
    } else {
      h = 60 * ((rn - gn) / delta + 4);
    }
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : (delta / max) * 100;
  const v = max * 100;

  return { h, s, v };
}

/**
 * Computes shortest circular angular distance between two hues in degrees [0, 180].
 */
export function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Samples a small patch around (cx, cy) and computes a circular-mean HSV target.
 * Uses sin/cos averaging on hue so red colors near 0/360 wrap cleanly.
 */
export function sampleColorTarget(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  patchRadius = 4,
): ColorTarget {
  let sinSum = 0;
  let cosSum = 0;
  let sSum = 0;
  let vSum = 0;
  let count = 0;

  const x0 = Math.max(0, Math.floor(cx - patchRadius));
  const x1 = Math.min(width - 1, Math.ceil(cx + patchRadius));
  const y0 = Math.max(0, Math.floor(cy - patchRadius));
  const y1 = Math.min(height - 1, Math.ceil(cy + patchRadius));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = (y * width + x) * 4;
      const hsv = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
      const rad = (hsv.h * Math.PI) / 180;
      sinSum += Math.sin(rad);
      cosSum += Math.cos(rad);
      sSum += hsv.s;
      vSum += hsv.v;
      count++;
    }
  }

  if (count === 0) {
    return {
      hsv: { h: 25, s: 80, v: 80 },
      hueTolerance: 22,
      minSaturation: 35,
      minValue: 25,
    };
  }

  let meanHue = (Math.atan2(sinSum / count, cosSum / count) * 180) / Math.PI;
  if (meanHue < 0) meanHue += 360;
  const meanS = sSum / count;
  const meanV = vSum / count;

  return {
    hsv: { h: meanHue, s: meanS, v: meanV },
    hueTolerance: 22,
    minSaturation: Math.max(25, meanS * 0.45),
    minValue: Math.max(20, meanV * 0.4),
  };
}

/**
 * Finds the target-colored blob centroid inside an optional spatial search window.
 * Spatial gating prevents background objects of similar color from hijacking tracking.
 */
export function detectColorBlob(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  target: ColorTarget,
  gateCenter: { x: number; y: number } | null,
  gateRadiusPx = 90,
  stride = 2,
  minPixels = 10,
): BlobDetection | null {
  const xStart = gateCenter ? Math.max(0, Math.floor(gateCenter.x - gateRadiusPx)) : 0;
  const xEnd = gateCenter ? Math.min(width - 1, Math.ceil(gateCenter.x + gateRadiusPx)) : width - 1;
  const yStart = gateCenter ? Math.max(0, Math.floor(gateCenter.y - gateRadiusPx)) : 0;
  const yEnd = gateCenter ? Math.min(height - 1, Math.ceil(gateCenter.y + gateRadiusPx)) : height - 1;

  let weightSum = 0;
  let sumX = 0;
  let sumY = 0;
  let matched = 0;
  let minX = width;
  let maxX = 0;
  let minY = height;
  let maxY = 0;

  for (let y = yStart; y <= yEnd; y += stride) {
    const rowOffset = y * width;
    for (let x = xStart; x <= xEnd; x += stride) {
      const idx = (rowOffset + x) * 4;
      const hsv = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
      if (hsv.s < target.minSaturation || hsv.v < target.minValue) continue;

      const dH = hueDistance(hsv.h, target.hsv.h);
      if (dH > target.hueTolerance) continue;

      const weight = 1 - dH / (target.hueTolerance + 1);
      weightSum += weight;
      sumX += x * weight;
      sumY += y * weight;
      matched++;

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (matched < minPixels || weightSum <= 0) {
    return null;
  }

  const cx = sumX / weightSum;
  const cy = sumY / weightSum;
  const span = Math.max(maxX - minX, maxY - minY);
  const radiusPx = Math.max(6, span / 2);

  return {
    x: cx,
    y: cy,
    pixelCount: matched,
    radiusPx,
    confidence: Math.min(1, matched / 60),
  };
}
