export const STANDARD_GRAVITY = 9.81;

export interface OscillationRecord {
  index: number;
  periodSec: number;
  gMeasured: number;
  timestampSec: number;
}

export interface WaveformSample {
  timeSec: number;
  displacementPx: number;
  isCrossing?: boolean;
}

export interface PendulumStats {
  cycleCount: number;
  meanPeriodSec: number | null;
  stdDevPeriodSec: number | null;
  gMeasured: number | null;
  errorPercent: number | null;
  currentAmplitudePx: number;
  recentCycles: OscillationRecord[];
}

/**
 * Extracts pendulum period T and gravity g = 4π²L / T² using sub-frame
 * linear interpolation at equilibrium zero-crossings.
 *
 * Measuring consecutive same-direction crossings cancels out slight
 * horizontal offsets in where the user clicked the pivot point.
 */
export class PendulumAnalyzer {
  private prevTimeSec: number | null = null;
  private prevDisplacementPx: number | null = null;
  private lastHalfSwingPeakPx = 0;
  private lastCrossingTimeSec: number | null = null;
  private lastPositiveCrossingSec: number | null = null;

  private cycles: OscillationRecord[] = [];
  private samples: WaveformSample[] = [];
  private lengthMeters: number;

  private readonly minAmplitudePx: number;
  private readonly minHalfPeriodSec: number;
  private readonly averagingWindow: number;
  private readonly maxWaveformSamples: number;

  constructor(
    lengthMeters = 0.6,
    options?: {
      minAmplitudePx?: number;
      minHalfPeriodSec?: number;
      averagingWindow?: number;
      maxWaveformSamples?: number;
    },
  ) {
    this.lengthMeters = lengthMeters;
    this.minAmplitudePx = options?.minAmplitudePx ?? 10;
    this.minHalfPeriodSec = options?.minHalfPeriodSec ?? 0.22;
    this.averagingWindow = options?.averagingWindow ?? 5;
    this.maxWaveformSamples = options?.maxWaveformSamples ?? 240;
  }

  setLengthMeters(lengthMeters: number): void {
    if (lengthMeters > 0.05 && lengthMeters < 10) {
      this.lengthMeters = lengthMeters;
      // Recompute g for recorded cycles with updated length
      this.cycles = this.cycles.map((c) => ({
        ...c,
        gMeasured: (4 * Math.PI * Math.PI * this.lengthMeters) / (c.periodSec * c.periodSec),
      }));
    }
  }

  getLengthMeters(): number {
    return this.lengthMeters;
  }

  reset(): void {
    this.prevTimeSec = null;
    this.prevDisplacementPx = null;
    this.lastHalfSwingPeakPx = 0;
    this.lastCrossingTimeSec = null;
    this.lastPositiveCrossingSec = null;
    this.cycles = [];
    this.samples = [];
  }

  pushSample(timeSec: number, ballX: number, pivotX: number): { crossed: boolean } {
    const uCurr = ballX - pivotX;
    this.lastHalfSwingPeakPx = Math.max(this.lastHalfSwingPeakPx, Math.abs(uCurr));

    let crossed = false;

    if (this.prevTimeSec !== null && this.prevDisplacementPx !== null) {
      const uPrev = this.prevDisplacementPx;
      const dt = timeSec - this.prevTimeSec;

      if (dt > 0 && dt < 0.25) {
        const crossedPos = uPrev < 0 && uCurr >= 0;
        const crossedNeg = uPrev > 0 && uCurr <= 0;

        if ((crossedPos || crossedNeg) && this.lastHalfSwingPeakPx >= this.minAmplitudePx) {
          // Sub-frame linear interpolation of exact crossing instant
          const denom = uCurr - uPrev;
          const frac = Math.abs(denom) > 1e-6 ? -uPrev / denom : 0.5;
          const tCross = this.prevTimeSec + Math.min(1, Math.max(0, frac)) * dt;

          const sinceLastCross =
            this.lastCrossingTimeSec === null ? Infinity : tCross - this.lastCrossingTimeSec;

          if (sinceLastCross >= this.minHalfPeriodSec) {
            this.lastCrossingTimeSec = tCross;
            this.lastHalfSwingPeakPx = Math.abs(uCurr);

            if (crossedPos) {
              crossed = true;
              if (this.lastPositiveCrossingSec !== null) {
                const periodSec = tCross - this.lastPositiveCrossingSec;
                // Accept physically plausible periods (0.4s to 6.0s)
                if (periodSec >= 0.4 && periodSec <= 6.0) {
                  const gMeasured =
                    (4 * Math.PI * Math.PI * this.lengthMeters) / (periodSec * periodSec);
                  this.cycles.push({
                    index: this.cycles.length + 1,
                    periodSec,
                    gMeasured,
                    timestampSec: tCross,
                  });
                }
              }
              this.lastPositiveCrossingSec = tCross;
            }
          }
        }
      }
    }

    this.prevTimeSec = timeSec;
    this.prevDisplacementPx = uCurr;

    this.samples.push({
      timeSec,
      displacementPx: uCurr,
      isCrossing: crossed,
    });
    if (this.samples.length > this.maxWaveformSamples) {
      this.samples.shift();
    }

    return { crossed };
  }

  getWaveform(): WaveformSample[] {
    return this.samples;
  }

  getStats(): PendulumStats {
    const count = this.cycles.length;
    if (count === 0) {
      return {
        cycleCount: 0,
        meanPeriodSec: null,
        stdDevPeriodSec: null,
        gMeasured: null,
        errorPercent: null,
        currentAmplitudePx: this.lastHalfSwingPeakPx,
        recentCycles: [],
      };
    }

    const window = this.cycles.slice(-this.averagingWindow);
    const meanPeriodSec = window.reduce((acc, c) => acc + c.periodSec, 0) / window.length;
    const variance =
      window.reduce((acc, c) => acc + (c.periodSec - meanPeriodSec) ** 2, 0) / window.length;
    const stdDevPeriodSec = Math.sqrt(variance);

    const gMeasured =
      (4 * Math.PI * Math.PI * this.lengthMeters) / (meanPeriodSec * meanPeriodSec);
    const errorPercent = (Math.abs(gMeasured - STANDARD_GRAVITY) / STANDARD_GRAVITY) * 100;

    return {
      cycleCount: count,
      meanPeriodSec,
      stdDevPeriodSec,
      gMeasured,
      errorPercent,
      currentAmplitudePx: this.lastHalfSwingPeakPx,
      recentCycles: this.cycles.slice(-8).reverse(),
    };
  }

  getAllCycles(): OscillationRecord[] {
    return [...this.cycles];
  }
}
