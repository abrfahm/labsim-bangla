# LabSim-Bangla (v1)

Offline computer-vision simple pendulum laboratory for measuring acceleration due to gravity ($g$) — aligned with the **NCTB Class 9–12 / HSC Physics Practical** for **WORTEC 2027**.

## Features
- **3 Input Modes:**
  - **Demo Lab:** Built-in RK4 physics pendulum rendered to canvas and tracked live by the same HSV + Kalman CV pipeline (no setup required to test).
  - **Live Camera:** Real-time webcam tracking (`640×480 @ 30fps`) with click-to-lock HSV color sampling and spatial gating.
  - **Video File:** Load a pre-recorded `.mp4`/`.webm` pendulum video as a zero-risk presentation fallback.
- **Zero-Jitter Period Extraction:** Uses a 4-state 2D Kalman filter for smooth velocity arrows and **sub-frame linear-interpolated zero-crossings** across same-direction equilibrium passes to calculate $T$ and $g = \frac{4\pi^2 L}{T^2}$.
- **Bilingual UI (বাংলা / English):** Instant toggle with Bengali numerals and NCTB terminology, plus 1-click CSV export.

## Run Locally
```bash
cd labsim-bangla
npm install
npm run dev
```

## Run Tests & Production Build
```bash
npm test
npm run build
```

## Tips for Best Live Camera Accuracy (< 1–2% Error)
1. Hang a bright orange/red/green ball against a plain white wall or poster board.
2. Measure string length $L$ (pivot to ball center, e.g., `60 cm`) with a ruler and enter it in the **Effective Length L (cm)** box (or use **Calibrate Ruler**).
3. Click **Set Pivot Point** → click the top knot of the string.
4. Click directly on the colored ball to lock tracking, then swing gently ($\sim 10^\circ\text{–}15^\circ$).
