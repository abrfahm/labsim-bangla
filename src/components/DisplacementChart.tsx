import { useEffect, useRef } from 'react';
import type { WaveformSample } from '../engine/pendulumPhysics';
import { formatNum, type Lang } from '../i18n/translations';

interface DisplacementChartProps {
  samples: WaveformSample[];
  lang: Lang;
}

/**
 * 60fps HTML5 Canvas waveform chart showing horizontal displacement x(t)
 * around equilibrium (u = 0) with green markers at sub-frame crossings.
 */
export function DisplacementChart({ samples, lang }: DisplacementChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const padL = 42;
    const padR = 12;
    const padT = 14;
    const padB = 22;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const midY = padT + plotH / 2;

    ctx.clearRect(0, 0, w, h);

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    // Grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const gy = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(w - padR, gy);
      ctx.stroke();
    }

    // Zero equilibrium line
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(w - padR, midY);
    ctx.stroke();
    ctx.setLineDash([]);

    const maxAbs = Math.max(
      60,
      ...samples.map((s) => Math.abs(s.displacementPx) * 1.15),
    );

    // Y-axis labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`+${formatNum(maxAbs, 0, lang)}`, padL - 6, padT + 10);
    ctx.fillText(lang === 'bn' ? '০' : '0', padL - 6, midY + 4);
    ctx.fillText(`-${formatNum(maxAbs, 0, lang)}`, padL - 6, h - padB);

    if (samples.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillText(
        lang === 'bn' ? 'তথ্য সংগ্রহের জন্য অপেক্ষা করা হচ্ছে...' : 'Waiting for tracking data...',
        padL + plotW / 2,
        midY - 10,
      );
      return;
    }

    const tStart = samples[0].timeSec;
    const tEnd = samples[samples.length - 1].timeSec;
    const span = Math.max(2.5, tEnd - tStart);

    // Waveform path
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    samples.forEach((s, idx) => {
      const px = padL + ((s.timeSec - tStart) / span) * plotW;
      const py = midY - (s.displacementPx / maxAbs) * (plotH / 2);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Highlight equilibrium crossing dots
    ctx.fillStyle = '#22c55e';
    samples.forEach((s) => {
      if (!s.isCrossing) return;
      const px = padL + ((s.timeSec - tStart) / span) * plotW;
      const py = midY - (s.displacementPx / maxAbs) * (plotH / 2);
      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Time axis label
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'right';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText(
      lang === 'bn' ? `সময় (${formatNum(span, 1, lang)} সে.)` : `Time (${formatNum(span, 1, lang)}s)`,
      w - padR,
      h - 6,
    );
  }, [samples, lang]);

  return (
    <canvas
      ref={canvasRef}
      width={460}
      height={175}
      className="w-full rounded-xl border border-slate-800 bg-slate-900"
    />
  );
}
