/**
 * 4-state constant-velocity 2D Kalman Filter: state = [x, y, vx, vy].
 * Smooths noisy webcam pixel centroids without double-differentiation artifacts.
 */
export class Kalman2D {
  /** State vector [x, y, vx, vy] */
  private state: [number, number, number, number] = [0, 0, 0, 0];
  /** 4x4 error covariance matrix stored row-major */
  private p: number[] = [
    100, 0, 0, 0,
    0, 100, 0, 0,
    0, 0, 500, 0,
    0, 0, 0, 500,
  ];
  private initialized = false;

  private readonly processAccelVar: number;
  private readonly measVar: number;

  constructor(processAccelVar = 2200, measVar = 12) {
    this.processAccelVar = processAccelVar;
    this.measVar = measVar;
  }

  reset(): void {
    this.initialized = false;
    this.state = [0, 0, 0, 0];
    this.p = [
      100, 0, 0, 0,
      0, 100, 0, 0,
      0, 0, 500, 0,
      0, 0, 0, 500,
    ];
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  init(x: number, y: number): void {
    this.state = [x, y, 0, 0];
    this.p = [
      16, 0, 0, 0,
      0, 16, 0, 0,
      0, 0, 400, 0,
      0, 0, 0, 400,
    ];
    this.initialized = true;
  }

  predict(dtRaw: number): { x: number; y: number; vx: number; vy: number } {
    const dt = Math.min(0.15, Math.max(0.004, dtRaw));
    const [x, y, vx, vy] = this.state;

    // x_k|k-1 = F * x_k-1
    this.state = [x + vx * dt, y + vy * dt, vx, vy];

    // F * P * F^T + Q (decoupled x/vx and y/vy blocks)
    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    const dt4 = dt3 * dt;
    const q = this.processAccelVar;

    const p = this.p;
    // Update X-Vx block (indices 0,2, 8,10)
    const p00 = p[0] + dt * (p[2] + p[8]) + dt2 * p[10] + 0.25 * dt4 * q;
    const p02 = p[2] + dt * p[10] + 0.5 * dt3 * q;
    const p20 = p[8] + dt * p[10] + 0.5 * dt3 * q;
    const p22 = p[10] + dt2 * q;

    // Update Y-Vy block (indices 5,7, 13,15)
    const p11 = p[5] + dt * (p[7] + p[13]) + dt2 * p[15] + 0.25 * dt4 * q;
    const p13 = p[7] + dt * p[15] + 0.5 * dt3 * q;
    const p31 = p[13] + dt * p[15] + 0.5 * dt3 * q;
    const p33 = p[15] + dt2 * q;

    this.p[0] = p00;
    this.p[2] = p02;
    this.p[8] = p20;
    this.p[10] = p22;

    this.p[5] = p11;
    this.p[7] = p13;
    this.p[13] = p31;
    this.p[15] = p33;

    return this.getState();
  }

  update(mx: number, my: number): { x: number; y: number; vx: number; vy: number } {
    if (!this.initialized) {
      this.init(mx, my);
      return this.getState();
    }

    const r = this.measVar;

    // X axis scalar measurement update
    const sX = this.p[0] + r;
    const kX0 = this.p[0] / sX;
    const kX2 = this.p[8] / sX;
    const innovX = mx - this.state[0];
    this.state[0] += kX0 * innovX;
    this.state[2] += kX2 * innovX;

    const p00 = this.p[0];
    const p02 = this.p[2];
    const p20 = this.p[8];
    const p22 = this.p[10];
    this.p[0] = (1 - kX0) * p00;
    this.p[2] = (1 - kX0) * p02;
    this.p[8] = p20 - kX2 * p00;
    this.p[10] = p22 - kX2 * p02;

    // Y axis scalar measurement update
    const sY = this.p[5] + r;
    const kY1 = this.p[5] / sY;
    const kY3 = this.p[13] / sY;
    const innovY = my - this.state[1];
    this.state[1] += kY1 * innovY;
    this.state[3] += kY3 * innovY;

    const p11 = this.p[5];
    const p13 = this.p[7];
    const p31 = this.p[13];
    const p33 = this.p[15];
    this.p[5] = (1 - kY1) * p11;
    this.p[7] = (1 - kY1) * p13;
    this.p[13] = p31 - kY3 * p11;
    this.p[15] = p33 - kY3 * p13;

    return this.getState();
  }

  getState(): { x: number; y: number; vx: number; vy: number } {
    return {
      x: this.state[0],
      y: this.state[1],
      vx: this.state[2],
      vy: this.state[3],
    };
  }
}
