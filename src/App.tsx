import { useCallback, useEffect, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import {
  Camera,
  Crosshair,
  Download,
  Film,
  FlaskConical,
  Languages,
  Pipette,
  RotateCcw,
  Ruler,
  Sparkles,
} from 'lucide-react';
import { DisplacementChart } from './components/DisplacementChart';
import {
  detectColorBlob,
  sampleColorTarget,
  type ColorTarget,
} from './engine/colorTracker';
import { Kalman2D } from './engine/kalman2d';
import {
  PendulumAnalyzer,
  STANDARD_GRAVITY,
  type PendulumStats,
  type WaveformSample,
} from './engine/pendulumPhysics';
import { SyntheticPendulumScene } from './engine/syntheticLab';
import { formatInt, formatNum, TEXT, type Lang } from './i18n/translations';

type InputSource = 'demo' | 'live' | 'video';
type InteractionMode = 'idle' | 'pick-color' | 'set-pivot' | 'ruler-1' | 'ruler-2';

interface Point {
  x: number;
  y: number;
}

const CANVAS_W = 640;
const CANVAS_H = 480;

export default function App() {
  const [lang, setLang] = useState<Lang>('bn');
  const [source, setSource] = useState<InputSource>('demo');
  const [mode, setMode] = useState<InteractionMode>('idle');

  const [lengthCm, setLengthCm] = useState<number>(60);
  const [rulerRefCm, setRulerRefCm] = useState<number>(30);
  const [demoGravity, setDemoGravity] = useState<number>(9.81);
  const [showVelocity, setShowVelocity] = useState<boolean>(true);
  const [showTrail, setShowTrail] = useState<boolean>(true);

  const [pivot, setPivot] = useState<Point>({ x: 320, y: 64 });
  const [rulerPoints, setRulerPoints] = useState<Point[]>([]);
  const [targetColor, setTargetColor] = useState<ColorTarget | null>(null);

  const [trackingState, setTrackingState] = useState<'need-color' | 'locked' | 'lost'>('need-color');
  const [fps, setFps] = useState<number>(30);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const [stats, setStats] = useState<PendulumStats>({
    cycleCount: 0,
    meanPeriodSec: null,
    stdDevPeriodSec: null,
    gMeasured: null,
    errorPercent: null,
    currentAmplitudePx: 0,
    recentCycles: [],
  });
  const [waveform, setWaveform] = useState<WaveformSample[]>([]);

  const t = TEXT[lang];

  // Mutable engine refs for 60fps requestAnimationFrame loop
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const kalmanRef = useRef(new Kalman2D());
  const analyzerRef = useRef(new PendulumAnalyzer(0.6));
  const synthRef = useRef(new SyntheticPendulumScene(0.6, 9.81));
  const trailRef = useRef<Point[]>([]);
  const lostFramesRef = useRef<number>(0);

  const pivotRef = useRef(pivot);
  const rulerPointsRef = useRef(rulerPoints);
  const targetColorRef = useRef(targetColor);
  const sourceRef = useRef(source);
  const showVelocityRef = useRef(showVelocity);
  const showTrailRef = useRef(showTrail);

  useEffect(() => {
    pivotRef.current = pivot;
  }, [pivot]);

  useEffect(() => {
    rulerPointsRef.current = rulerPoints;
  }, [rulerPoints]);

  useEffect(() => {
    targetColorRef.current = targetColor;
  }, [targetColor]);

  useEffect(() => {
    sourceRef.current = source;
  }, [source]);

  useEffect(() => {
    showVelocityRef.current = showVelocity;
  }, [showVelocity]);

  useEffect(() => {
    showTrailRef.current = showTrail;
  }, [showTrail]);

  useEffect(() => {
    const lengthM = lengthCm / 100;
    analyzerRef.current.setLengthMeters(lengthM);
    synthRef.current.setParams(lengthM, demoGravity);
  }, [lengthCm, demoGravity]);

  // Helper: auto-lock color in Demo Lab mode so users see live tracking immediately
  const autoLockDemo = useCallback(() => {
    const offscreen = offscreenCanvasRef.current;
    if (!offscreen) return;
    const octx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!octx) return;

    const { ballX, ballY } = synthRef.current.renderFrame(octx, 0.016);
    const frame = octx.getImageData(0, 0, CANVAS_W, CANVAS_H);
    const sampled = sampleColorTarget(frame.data, CANVAS_W, CANVAS_H, ballX, ballY, 5);

    setPivot({ x: synthRef.current.pivotX, y: synthRef.current.pivotY });
    setTargetColor(sampled);
    kalmanRef.current.init(ballX, ballY);
    analyzerRef.current.reset();
    trailRef.current = [];
    lostFramesRef.current = 0;
    setMode('idle');
    setTrackingState('locked');
  }, []);

  // Stop active webcam stream safely
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  // Manage source transitions (demo vs live camera vs video file)
  useEffect(() => {
    setCameraError(null);
    kalmanRef.current.reset();
    analyzerRef.current.reset();
    trailRef.current = [];
    lostFramesRef.current = 0;
    setStats(analyzerRef.current.getStats());
    setWaveform([]);

    if (source === 'demo') {
      stopCamera();
      synthRef.current.reset();
      const id = window.setTimeout(() => autoLockDemo(), 40);
      return () => window.clearTimeout(id);
    }

    if (source === 'live') {
      setTargetColor(null);
      setTrackingState('need-color');
      let cancelled = false;

      navigator.mediaDevices
        ?.getUserMedia({
          video: {
            facingMode: 'environment',
            width: { ideal: CANVAS_W },
            height: { ideal: CANVAS_H },
            frameRate: { ideal: 30 },
          },
          audio: false,
        })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((tr) => tr.stop());
            return;
          }
          streamRef.current = stream;
          const vid = videoRef.current;
          if (vid) {
            vid.srcObject = stream;
            vid.play().catch(() => {});
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCameraError(TEXT[lang].cameraError);
          }
        });

      return () => {
        cancelled = true;
        stopCamera();
      };
    }

    // source === 'video'
    stopCamera();
    setTargetColor(null);
    setTrackingState('need-color');
    const vid = videoRef.current;
    if (vid && videoUrl) {
      vid.srcObject = null;
      vid.src = videoUrl;
      vid.loop = true;
      vid.play().catch(() => {});
    }
    return undefined;
  }, [source, videoUrl, stopCamera, autoLockDemo]);

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      stopCamera();
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [stopCamera, videoUrl]);

  // Main real-time CV + Physics + AR Overlay animation loop
  useEffect(() => {
    if (!offscreenCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = CANVAS_W;
      c.height = CANVAS_H;
      offscreenCanvasRef.current = c;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let uiTick = 0;
    let fpsAccumulator = 0;
    let fpsFrames = 0;

    const step = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      fpsAccumulator += dtSec;
      fpsFrames += 1;
      if (fpsAccumulator >= 0.6) {
        setFps(Math.round(fpsFrames / fpsAccumulator));
        fpsAccumulator = 0;
        fpsFrames = 0;
      }

      const displayCanvas = displayCanvasRef.current;
      const offscreen = offscreenCanvasRef.current;
      if (!displayCanvas || !offscreen) {
        rafId = requestAnimationFrame(step);
        return;
      }

      const dctx = displayCanvas.getContext('2d');
      const octx = offscreen.getContext('2d', { willReadFrequently: true });
      if (!dctx || !octx) {
        rafId = requestAnimationFrame(step);
        return;
      }

      // 1. Acquire frame onto offscreen canvas
      const activeSource = sourceRef.current;
      let hasFrame = false;
      if (activeSource === 'demo') {
        synthRef.current.renderFrame(octx, dtSec);
        hasFrame = true;
      } else {
        const vid = videoRef.current;
        if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
          octx.drawImage(vid, 0, 0, CANVAS_W, CANVAS_H);
          hasFrame = true;
        }
      }

      if (!hasFrame) {
        dctx.fillStyle = '#0f172a';
        dctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
        rafId = requestAnimationFrame(step);
        return;
      }

      // 2. Copy raw camera/demo frame to visible canvas
      dctx.drawImage(offscreen, 0, 0);

      // 3. Run HSV blob tracker + 2D Kalman Filter if target color is locked
      const target = targetColorRef.current;
      const pv = pivotRef.current;
      let trackedState: { x: number; y: number; vx: number; vy: number } | null = null;
      let blobRadius = 18;

      if (target) {
        const frame = octx.getImageData(0, 0, CANVAS_W, CANVAS_H);
        const kalman = kalmanRef.current;
        const pred = kalman.isInitialized() ? kalman.predict(dtSec) : null;

        // Use spatial gate unless tracker has been lost for >10 frames
        const gateCenter =
          pred && lostFramesRef.current < 10 ? { x: pred.x, y: pred.y } : null;
        const blob = detectColorBlob(
          frame.data,
          CANVAS_W,
          CANVAS_H,
          target,
          gateCenter,
          95,
          2,
          8,
        );

        if (blob) {
          lostFramesRef.current = 0;
          trackedState = kalman.update(blob.x, blob.y);
          blobRadius = blob.radiusPx;

          analyzerRef.current.pushSample(now / 1000, trackedState.x, pv.x);
          trailRef.current.push({ x: trackedState.x, y: trackedState.y });
          if (trailRef.current.length > 36) trailRef.current.shift();
        } else {
          lostFramesRef.current += 1;
          if (pred && lostFramesRef.current < 10) {
            trackedState = pred;
          }
        }
      }

      // 4. Draw AR overlays on display canvas
      // Equilibrium vertical line
      dctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      dctx.lineWidth = 1.5;
      dctx.setLineDash([6, 6]);
      dctx.beginPath();
      dctx.moveTo(pv.x, pv.y);
      dctx.lineTo(pv.x, CANVAS_H - 20);
      dctx.stroke();
      dctx.setLineDash([]);

      // Pivot marker
      dctx.fillStyle = '#38bdf8';
      dctx.beginPath();
      dctx.arc(pv.x, pv.y, 6, 0, Math.PI * 2);
      dctx.fill();
      dctx.strokeStyle = '#0f172a';
      dctx.lineWidth = 2;
      dctx.stroke();

      // Ruler calibration markers if present
      const currentRulerPts = rulerPointsRef.current;
      if (currentRulerPts.length > 0) {
        dctx.fillStyle = '#f59e0b';
        currentRulerPts.forEach((pt) => {
          dctx.beginPath();
          dctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
          dctx.fill();
        });
        if (currentRulerPts.length === 2) {
          dctx.strokeStyle = '#f59e0b';
          dctx.lineWidth = 2;
          dctx.beginPath();
          dctx.moveTo(currentRulerPts[0].x, currentRulerPts[0].y);
          dctx.lineTo(currentRulerPts[1].x, currentRulerPts[1].y);
          dctx.stroke();
        }
      }

      // Trail + Tracked ring + Velocity vector
      if (showTrailRef.current && trailRef.current.length > 1) {
        for (let i = 1; i < trailRef.current.length; i++) {
          const alpha = (i / trailRef.current.length) * 0.7;
          dctx.strokeStyle = `rgba(34, 211, 238, ${alpha})`;
          dctx.lineWidth = 2.5;
          dctx.beginPath();
          dctx.moveTo(trailRef.current[i - 1].x, trailRef.current[i - 1].y);
          dctx.lineTo(trailRef.current[i].x, trailRef.current[i].y);
          dctx.stroke();
        }
      }

      if (trackedState) {
        // Virtual string overlay
        dctx.strokeStyle = 'rgba(16, 185, 129, 0.75)';
        dctx.lineWidth = 2;
        dctx.beginPath();
        dctx.moveTo(pv.x, pv.y);
        dctx.lineTo(trackedState.x, trackedState.y);
        dctx.stroke();

        // Tracking reticle
        dctx.strokeStyle = '#10b981';
        dctx.lineWidth = 3;
        dctx.beginPath();
        dctx.arc(trackedState.x, trackedState.y, Math.max(18, blobRadius + 4), 0, Math.PI * 2);
        dctx.stroke();

        // Smooth velocity arrow (scaled pixels/sec -> arrow length)
        if (showVelocityRef.current) {
          const scaleV = 0.16;
          const ax = trackedState.x + trackedState.vx * scaleV;
          const ay = trackedState.y + trackedState.vy * scaleV;
          const mag = Math.hypot(ax - trackedState.x, ay - trackedState.y);
          if (mag > 6) {
            dctx.strokeStyle = '#facc15';
            dctx.fillStyle = '#facc15';
            dctx.lineWidth = 3;
            dctx.beginPath();
            dctx.moveTo(trackedState.x, trackedState.y);
            dctx.lineTo(ax, ay);
            dctx.stroke();

            const angle = Math.atan2(ay - trackedState.y, ax - trackedState.x);
            dctx.beginPath();
            dctx.moveTo(ax, ay);
            dctx.lineTo(ax - 10 * Math.cos(angle - 0.45), ay - 10 * Math.sin(angle - 0.45));
            dctx.lineTo(ax - 10 * Math.cos(angle + 0.45), ay - 10 * Math.sin(angle + 0.45));
            dctx.closePath();
            dctx.fill();
          }
        }
      }

      // 5. Throttle React UI state updates (~12 Hz for smooth chart + crisp CPU usage)
      uiTick += 1;
      if (uiTick % 3 === 0) {
        setStats(analyzerRef.current.getStats());
        setWaveform([...analyzerRef.current.getWaveform()]);
        if (!target) {
          setTrackingState('need-color');
        } else if (lostFramesRef.current >= 10) {
          setTrackingState('lost');
        } else {
          setTrackingState('locked');
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleCanvasClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current;
    const offscreen = offscreenCanvasRef.current;
    if (!canvas || !offscreen) return;

    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const y = ((e.clientY - rect.top) / rect.height) * CANVAS_H;

    if (mode === 'set-pivot') {
      setPivot({ x, y });
      analyzerRef.current.reset();
      trailRef.current = [];
      setMode('idle');
      return;
    }

    if (mode === 'ruler-1') {
      setRulerPoints([{ x, y }]);
      setMode('ruler-2');
      return;
    }

    if (mode === 'ruler-2') {
      const p1 = rulerPoints[0];
      const p2 = { x, y };
      setRulerPoints([p1, p2]);
      const rulerPx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const currentPos = kalmanRef.current.isInitialized()
        ? kalmanRef.current.getState()
        : null;

      if (rulerPx > 15 && currentPos) {
        const stringPx = Math.hypot(currentPos.x - pivot.x, currentPos.y - pivot.y);
        const estimatedCm = Math.round((stringPx / rulerPx) * rulerRefCm * 10) / 10;
        if (estimatedCm >= 10 && estimatedCm <= 300) {
          setLengthCm(estimatedCm);
        }
      }
      setMode('idle');
      return;
    }

    // Default or 'pick-color': clicking the ball locks onto its HSV profile
    const octx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!octx) return;
    const frame = octx.getImageData(0, 0, CANVAS_W, CANVAS_H);
    const sampled = sampleColorTarget(frame.data, CANVAS_W, CANVAS_H, x, y, 5);
    setTargetColor(sampled);
    kalmanRef.current.init(x, y);
    analyzerRef.current.reset();
    trailRef.current = [];
    lostFramesRef.current = 0;
    setTrackingState('locked');
    setMode('idle');
  };

  const handleReset = () => {
    analyzerRef.current.reset();
    trailRef.current = [];
    setStats(analyzerRef.current.getStats());
    setWaveform([]);
    if (source === 'demo') {
      synthRef.current.reset();
      autoLockDemo();
    }
  };

  const handleVideoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setSource('video');
  };

  const handleExportCsv = () => {
    const rows = analyzerRef.current.getAllCycles();
    const header = 'cycle,length_m,period_s,g_measured_m_s2,error_percent\n';
    const body = rows
      .map((r) => {
        const err = (Math.abs(r.gMeasured - STANDARD_GRAVITY) / STANDARD_GRAVITY) * 100;
        return `${r.index},${(lengthCm / 100).toFixed(3)},${r.periodSec.toFixed(4)},${r.gMeasured.toFixed(4)},${err.toFixed(2)}`;
      })
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `labsim-bangla-pendulum-${lengthCm}cm.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const statusBadge = {
    locked: {
      text: t.statusTracking,
      cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    },
    lost: {
      text: t.statusLost,
      cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    },
    'need-color': {
      text: t.statusNeedColor,
      cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    },
  }[trackingState];

  const activeHint =
    mode === 'set-pivot'
      ? t.clickPivotHint
      : mode === 'pick-color'
        ? t.pickColorHint
        : mode === 'ruler-1' || mode === 'ruler-2'
          ? t.clickRulerHint
          : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Hidden video element backing Live Camera & Video File modes */}
      <video ref={videoRef} playsInline muted className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        onChange={handleVideoUpload}
        className="hidden"
      />

      {/* Top Navigation Bar */}
      <header className="border-b border-slate-800/90 bg-slate-900/75 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-slate-950 shadow-lg shadow-emerald-500/20">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">{t.appName}</h1>
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  {t.badgeOffline}
                </span>
                <span className="hidden rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300 sm:inline-block">
                  {t.nctbBadge}
                </span>
              </div>
              <p className="text-xs text-slate-400">{t.appSubtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Source Switcher */}
            <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => setSource('demo')}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  source === 'demo'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {t.sourceDemo}
              </button>
              <button
                type="button"
                onClick={() => setSource('live')}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  source === 'live'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                {t.sourceLive}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  source === 'video'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                {t.sourceUpload}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'bn' ? 'en' : 'bn'))}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"
            >
              <Languages className="h-3.5 w-3.5 text-sky-400" />
              {t.langToggle}
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t.resetAll}
            </button>
          </div>
        </div>
      </header>

      {/* Main 2-Column Workspace */}
      <main className="mx-auto grid max-w-7xl gap-5 p-4 lg:grid-cols-12">
        {/* LEFT COLUMN (7/12): Live Camera/Demo Feed + AR Overlays + Calibration */}
        <section className="space-y-4 lg:col-span-7">
          {cameraError && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              {cameraError}
            </div>
          )}

          <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
            {/* Top HUD inside camera frame */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadge.cls}`}>
                  {statusBadge.text}
                </span>
                <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
                  {formatInt(fps, lang)} {t.fpsLabel}
                </span>
                {targetColor && (
                  <span
                    className="inline-block h-4 w-4 rounded-full border border-white/50"
                    style={{
                      backgroundColor: `hsl(${Math.round(targetColor.hsv.h)} 85% 55%)`,
                    }}
                    title="Locked target color"
                  />
                )}
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-300">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={showVelocity}
                    onChange={(e) => setShowVelocity(e.target.checked)}
                    className="accent-amber-400"
                  />
                  {t.velocityOverlay}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={showTrail}
                    onChange={(e) => setShowTrail(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  {t.trailOverlay}
                </label>
              </div>
            </div>

            {activeHint && (
              <div className="bg-sky-500/20 px-4 py-2 text-center text-xs font-semibold text-sky-200">
                {activeHint}
              </div>
            )}

            <canvas
              ref={displayCanvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              onClick={handleCanvasClick}
              className={`aspect-[4/3] w-full bg-slate-950 ${
                mode !== 'idle' ? 'cursor-crosshair' : 'cursor-pointer'
              }`}
            />

            {/* Calibration & Setup Toolbar */}
            <div className="grid gap-3 border-t border-slate-800 bg-slate-900/95 p-4 sm:grid-cols-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setMode(mode === 'set-pivot' ? 'idle' : 'set-pivot')}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    mode === 'set-pivot'
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Crosshair className="h-3.5 w-3.5 text-sky-400" />
                  {t.clickPivotBtn}
                </button>

                <button
                  type="button"
                  onClick={() => setMode(mode === 'pick-color' ? 'idle' : 'pick-color')}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    mode === 'pick-color'
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Pipette className="h-3.5 w-3.5 text-emerald-400" />
                  {t.pickColorBtn}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setRulerPoints([]);
                    setMode(mode === 'ruler-1' || mode === 'ruler-2' ? 'idle' : 'ruler-1');
                  }}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    mode === 'ruler-1' || mode === 'ruler-2'
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Ruler className="h-3.5 w-3.5 text-amber-400" />
                  {t.clickRulerBtn}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span>{t.lengthLabel}:</span>
                  <input
                    type="number"
                    min={10}
                    max={300}
                    step={0.5}
                    value={lengthCm}
                    onChange={(e) => setLengthCm(Math.max(10, Number(e.target.value) || 60))}
                    className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-right font-mono text-sm font-semibold text-white focus:border-emerald-400 focus:outline-none"
                  />
                </label>

                {source !== 'demo' && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-400">
                    <span>{t.rulerLengthLabel}:</span>
                    <input
                      type="number"
                      min={5}
                      max={200}
                      value={rulerRefCm}
                      onChange={(e) => setRulerRefCm(Math.max(5, Number(e.target.value) || 30))}
                      className="w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-slate-200"
                    />
                  </label>
                )}

                {source === 'demo' && (
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    <span>{t.demoGravityLabel}:</span>
                    <input
                      type="number"
                      min={1}
                      max={25}
                      step={0.01}
                      value={demoGravity}
                      onChange={(e) => setDemoGravity(Math.max(1, Number(e.target.value) || 9.81))}
                      className="w-18 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-slate-200"
                    />
                  </label>
                )}
              </div>
            </div>
          </div>

          {/* 3-Step Quick Guide */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              {t.setupStepsTitle}
            </h2>
            <div className="mt-2 grid gap-2 text-xs text-slate-300 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">{t.step1}</div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">{t.step2}</div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">{t.step3}</div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN (5/12): Hero Bangla/English Result + Waveform + NCTB Table */}
        <section className="space-y-4 lg:col-span-5">
          {/* Hero Measurement Card */}
          <div className="rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-emerald-950/65 via-slate-900 to-slate-900 p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold tracking-wider text-emerald-400 uppercase">
                {t.measurementTitle}
              </span>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
                {t.cyclesLabel}: {formatInt(stats.cycleCount, lang)}
              </span>
            </div>

            {stats.gMeasured !== null && stats.meanPeriodSec !== null && stats.errorPercent !== null ? (
              <div className="mt-3">
                <div className="flex items-baseline gap-2">
                  <span className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                    g = {formatNum(stats.gMeasured, 2, lang)}
                  </span>
                  <span className="text-lg font-semibold text-emerald-300">m/s²</span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="text-[11px] text-slate-400">{t.errorLabel}</div>
                    <div
                      className={`mt-0.5 text-base font-bold ${
                        stats.errorPercent <= 2.5 ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {formatNum(stats.errorPercent, 1, lang)}%
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="text-[11px] text-slate-400">{t.periodLabel}</div>
                    <div className="mt-0.5 text-base font-bold text-sky-300">
                      {formatNum(stats.meanPeriodSec, 3, lang)} {t.secondsUnit}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                    <div className="text-[11px] text-slate-400">{t.amplitudePx}</div>
                    <div className="mt-0.5 text-base font-bold text-slate-200">
                      {formatInt(stats.currentAmplitudePx, lang)} px
                    </div>
                  </div>
                </div>
                <p className="mt-2.5 text-xs text-slate-400">{t.standardValueNote}</p>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-slate-700 bg-slate-950/50 p-4 text-sm text-slate-400">
                {t.waitingCycles}
              </div>
            )}
          </div>

          {/* Live x(t) Displacement Waveform */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <div className="mb-2">
              <h2 className="text-sm font-bold text-white">{t.chartTitle}</h2>
              <p className="text-[11px] text-slate-400">{t.chartSubtitle}</p>
            </div>
            <DisplacementChart samples={waveform} lang={lang} />
          </div>

          {/* NCTB Formula + Recent Oscillations + Export */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-white">{t.formulaTitle}</h2>
                <p className="mt-0.5 text-[11px] text-slate-400">{t.formulaDesc}</p>
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={stats.cycleCount === 0}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                {t.exportCsv}
              </button>
            </div>

            {stats.recentCycles.length > 0 && (
              <div className="mt-3 overflow-hidden rounded-xl border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">{t.cycleCol}</th>
                      <th className="px-3 py-2">{t.periodCol}</th>
                      <th className="px-3 py-2">{t.gCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 bg-slate-900/50">
                    {stats.recentCycles.slice(0, 5).map((c) => (
                      <tr key={c.index}>
                        <td className="px-3 py-1.5 font-mono text-slate-300">
                          #{formatInt(c.index, lang)}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-sky-300">
                          {formatNum(c.periodSec, 3, lang)}
                        </td>
                        <td className="px-3 py-1.5 font-mono font-semibold text-emerald-300">
                          {formatNum(c.gMeasured, 2, lang)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="mt-2.5 text-[11px] text-slate-500">{t.knownLengthNote}</p>
          </div>
        </section>
      </main>
    </div>
  );
}
