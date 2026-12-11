/**
 * Synthetic Demo Lab Renderer:
 * Integrates a nonlinear damped pendulum via RK4 and renders a realistic
 * 640x480 desk-camera scene (white backdrop, ruler strip, string, bright orange ball)
 * so the exact same HSV + Kalman + Zero-Crossing CV pipeline tracks it live.
 */
export class SyntheticPendulumScene {
  readonly width = 640;
  readonly height = 480;
  readonly pivotX = 320;
  readonly pivotY = 64;
  readonly stringPx = 290;

  private theta = 0.24; // ~13.7 degrees initial release
  private omega = 0;
  private gravity: number;
  private lengthMeters: number;
  private readonly damping = 0.012;

  constructor(lengthMeters = 0.6, gravity = 9.81) {
    this.lengthMeters = lengthMeters;
    this.gravity = gravity;
  }

  setParams(lengthMeters: number, gravity: number): void {
    this.lengthMeters = Math.max(0.2, Math.min(2.0, lengthMeters));
    this.gravity = Math.max(1.0, Math.min(25.0, gravity));
  }

  reset(): void {
    this.theta = 0.24;
    this.omega = 0;
  }

  private rk4Step(dt: number): void {
    const gOverL = this.gravity / this.lengthMeters;
    const b = this.damping;

    const deriv = (th: number, om: number): [number, number] => [
      om,
      -gOverL * Math.sin(th) - b * om,
    ];

    const [k1t, k1o] = deriv(this.theta, this.omega);
    const [k2t, k2o] = deriv(this.theta + 0.5 * dt * k1t, this.omega + 0.5 * dt * k1o);
    const [k3t, k3o] = deriv(this.theta + 0.5 * dt * k2t, this.omega + 0.5 * dt * k2o);
    const [k4t, k4o] = deriv(this.theta + dt * k3t, this.omega + dt * k3o);

    this.theta += (dt / 6) * (k1t + 2 * k2t + 2 * k3t + k4t);
    this.omega += (dt / 6) * (k1o + 2 * k2o + 2 * k3o + k4o);

    // Gently re-energize if amplitude decays too low during long demo
    if (Math.abs(this.theta) < 0.06 && Math.abs(this.omega) < 0.08) {
      this.theta = this.theta >= 0 ? 0.23 : -0.23;
    }
  }

  /**
   * Advances simulation by dt seconds and draws onto the target 2D context.
   * Returns current true ball pixel coordinates (used only for auto-setup click helper).
   */
  renderFrame(ctx: CanvasRenderingContext2D, dtRaw: number): { ballX: number; ballY: number } {
    const dt = Math.min(0.05, Math.max(0.004, dtRaw));
    const subSteps = 4;
    for (let i = 0; i < subSteps; i++) {
      this.rk4Step(dt / subSteps);
    }

    const pxPerMeter = this.stringPx / 0.6;
    const renderLen = Math.min(350, Math.max(120, this.lengthMeters * pxPerMeter));
    const ballX = this.pivotX + renderLen * Math.sin(this.theta);
    const ballY = this.pivotY + renderLen * Math.cos(this.theta);

    // 1. Plain wall backdrop (clean classroom paper board)
    const wallGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    wallGrad.addColorStop(0, '#f1f5f9');
    wallGrad.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle paper grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    for (let x = 40; x < this.width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
      ctx.stroke();
    }
    for (let y = 40; y < this.height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
      ctx.stroke();
    }

    // 2. Stand / Support bar at top
    ctx.fillStyle = '#334155';
    ctx.fillRect(this.pivotX - 95, this.pivotY - 18, 190, 14);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(this.pivotX, this.pivotY, 6, 0, Math.PI * 2);
    ctx.fill();

    // 3. Reference 30cm ruler graphic on the left
    const rulerX = 56;
    const rulerTop = 90;
    const rulerPx = 0.3 * pxPerMeter;
    ctx.fillStyle = '#fef3c7';
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.5;
    ctx.fillRect(rulerX, rulerTop, 26, rulerPx);
    ctx.strokeRect(rulerX, rulerTop, 26, rulerPx);
    ctx.fillStyle = '#78350f';
    ctx.font = '10px sans-serif';
    for (let cm = 0; cm <= 30; cm += 5) {
      const ty = rulerTop + (cm / 30) * rulerPx;
      ctx.beginPath();
      ctx.moveTo(rulerX + 16, ty);
      ctx.lineTo(rulerX + 26, ty);
      ctx.stroke();
      if (cm % 10 === 0) {
        ctx.fillText(`${cm}`, rulerX + 3, ty + 3);
      }
    }

    // 4. Desk surface at bottom
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, this.height - 32, this.width, 32);

    // 5. String
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(this.pivotX, this.pivotY);
    ctx.lineTo(ballX, ballY);
    ctx.stroke();

    // 6. Bright orange ping-pong ball (high saturation for reliable HSV tracking)
    const ballGrad = ctx.createRadialGradient(ballX - 5, ballY - 5, 3, ballX, ballY, 18);
    ballGrad.addColorStop(0, '#ffedd5');
    ballGrad.addColorStop(0.25, '#fb923c');
    ballGrad.addColorStop(1, '#ea580c');
    ctx.fillStyle = ballGrad;
    ctx.beginPath();
    ctx.arc(ballX, ballY, 18, 0, Math.PI * 2);
    ctx.fill();

    return { ballX, ballY };
  }
}
