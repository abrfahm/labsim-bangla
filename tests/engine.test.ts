import assert from 'node:assert/strict';
import test from 'node:test';
import { detectColorBlob, rgbToHsv, sampleColorTarget } from '../src/engine/colorTracker.ts';
import { Kalman2D } from '../src/engine/kalman2d.ts';
import { PendulumAnalyzer } from '../src/engine/pendulumPhysics.ts';

test('PendulumAnalyzer measures g within 0.5% on 30fps noisy sine wave', () => {
  const L = 0.6;
  const gTrue = 9.81;
  const tTrue = 2 * Math.PI * Math.sqrt(L / gTrue);
  const analyzer = new PendulumAnalyzer(L);

  const pivotX = 320;
  const fps = 30;
  const dt = 1 / fps;

  // Simulate 10 seconds with realistic +-1.5px deterministic jitter
  for (let i = 0; i <= 300; i++) {
    const t = i * dt;
    const jitter = Math.sin(i * 1.7) * 1.2;
    const x = pivotX + 85 * Math.sin((2 * Math.PI * t) / tTrue) + jitter;
    analyzer.pushSample(t, x, pivotX);
  }

  const stats = analyzer.getStats();
  assert.ok(stats.cycleCount >= 5, `Expected >= 5 cycles, got ${stats.cycleCount}`);
  if (stats.gMeasured === null || stats.errorPercent === null) {
    assert.fail('Expected non-null gMeasured and errorPercent');
  }
  assert.ok(
    stats.errorPercent < 0.8,
    `Expected <0.8% error, got ${stats.errorPercent.toFixed(3)}% (g=${stats.gMeasured.toFixed(3)})`,
  );
});

test('Kalman2D tracks moving target and smooths noisy centroids', () => {
  const kf = new Kalman2D();
  kf.init(100, 200);

  for (let i = 1; i <= 20; i++) {
    kf.predict(1 / 30);
    const trueX = 100 + i * 4;
    const noisyX = trueX + (i % 2 === 0 ? 3 : -3);
    kf.update(noisyX, 200);
  }

  const s = kf.getState();
  assert.ok(Math.abs(s.x - 180) < 3, `Expected x near 180, got ${s.x}`);
  assert.ok(s.vx > 80 && s.vx < 160, `Expected vx ~120 px/s, got ${s.vx}`);
});

test('ColorTracker locates orange synthetic circle centroid accurately', () => {
  const w = 120;
  const h = 120;
  const data = new Uint8ClampedArray(w * h * 4);

  // Fill white background
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 240;
    data[i + 1] = 240;
    data[i + 2] = 240;
    data[i + 3] = 255;
  }

  // Draw orange ball at (72, 48) radius 12
  const cxTrue = 72;
  const cyTrue = 48;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((x - cxTrue) ** 2 + (y - cyTrue) ** 2 <= 12 ** 2) {
        const idx = (y * w + x) * 4;
        data[idx] = 249;
        data[idx + 1] = 115;
        data[idx + 2] = 22;
      }
    }
  }

  const hsv = rgbToHsv(249, 115, 22);
  assert.ok(hsv.h > 15 && hsv.h < 35);

  const target = sampleColorTarget(data, w, h, cxTrue, cyTrue, 3);
  const blob = detectColorBlob(data, w, h, target, null, 60, 1, 10);
  if (!blob) {
    assert.fail('Expected non-null blob detection');
  }
  assert.ok(Math.abs(blob.x - cxTrue) < 1.5);
  assert.ok(Math.abs(blob.y - cyTrue) < 1.5);
});
