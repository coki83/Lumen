import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OverlayLook, PerfSample } from '../shared/types';
import './styles/overlay.css';

/**
 * The performance overlay's own page.
 *
 * It runs in its own window, which is transparent and passes clicks through, so everything here is
 * drawing only. Readings arrive from the main process once a second; nothing is measured here.
 */

const KEEP = 90; // readings held for the graphs: a minute and a half at the usual pace

/**
 * A rolling line, drawn as an SVG path so it stays crisp at any size.
 *
 * A share of something is drawn against its whole, so 30% looks like 30%. A frame rate or a
 * temperature has no natural floor, so those are drawn against their own range: a run between 95
 * and 120 frames would be a flat line at the top of a 0-based graph, and the dips are the thing
 * worth seeing.
 */
function Spark({ values, max, warm, zero }: { values: number[]; max: number; warm?: boolean; zero?: boolean }) {
  if (values.length < 2) return <svg className="spark" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden />;
  const top = Math.max(max, ...values) || 1;
  const lo = zero ? 0 : Math.max(0, Math.min(...values) - (top - Math.min(...values)) * 0.25);
  const span = Math.max(1, top - lo);
  const step = 100 / (KEEP - 1);
  const pts = values.map((v, i) => {
    const x = (i + (KEEP - values.length)) * step;
    const y = 25 - Math.max(0, Math.min(1, (v - lo) / span)) * 24;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M${pts.join(' L')}`;
  const area = `${line} L100,26 L${pts[0].split(',')[0]},26 Z`;
  return (
    <svg className={`spark ${warm ? 'warm' : ''}`} viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden>
      <path className="spark-fill" d={area} />
      <path className="spark-line" d={line} />
    </svg>
  );
}

function Row({ label, value, unit, bar, values, max, warm, level, zero }:
  { label: string; value: string; unit?: string; bar?: number; values: number[]; max: number; warm?: boolean; level: OverlayLook['level']; zero?: boolean }) {
  return (
    <div className={`ov-row ${warm ? 'warm' : ''}`}>
      <span className="ov-label">{label}</span>
      <span className="ov-value">{value}<i>{unit}</i></span>
      {level === 'graphs'
        ? <Spark values={values} max={max} warm={warm} zero={zero} />
        : bar !== undefined
          ? <span className="ov-bar"><i style={{ width: `${Math.max(2, Math.min(100, bar))}%` }} /></span>
          : <span className="ov-bar empty" />}
    </div>
  );
}

function Overlay() {
  const [look, setLook] = useState<OverlayLook>({ level: 'graphs', corner: 'tl', scale: 1, accent: '' });
  const [s, setS] = useState<PerfSample | null>(null);
  const hist = useRef<{ fps: number[]; cpu: number[]; ram: number[]; temp: number[] }>({ fps: [], cpu: [], ram: [], temp: [] });

  useEffect(() => window.lumen?.onPerfLook(setLook) ?? undefined, []);
  useEffect(() => window.lumen?.onPerfSample((next) => {
    const h = hist.current;
    const push = (arr: number[], v: number) => { arr.push(v); if (arr.length > KEEP) arr.shift(); };
    push(h.cpu, next.cpu);
    push(h.ram, (next.ramUsed / next.ramTotal) * 100);
    if (next.fps !== undefined) push(h.fps, next.fps);
    const t = next.gpuTemp ?? next.cpuTemp;
    if (t !== undefined) push(h.temp, t);
    setS(next);
  }) ?? undefined, []);

  useEffect(() => {
    const r = document.documentElement;
    r.style.setProperty('--ov-scale', String(look.scale));
    if (look.accent) r.style.setProperty('--ov-accent', look.accent);
  }, [look.scale, look.accent]);

  if (!s) return null;
  const h = hist.current;
  const ramGb = s.ramUsed / 1024 ** 3;
  const ramPct = (s.ramUsed / s.ramTotal) * 100;
  const temp = s.gpuTemp ?? s.cpuTemp;
  const tempLabel = s.gpuTemp !== undefined ? 'GPU' : 'CPU';

  // One line, for when you want to know the frame rate and nothing else.
  if (look.level === 'compact') {
    return (
      <div className={`ov ov-${look.corner} compact`}>
        {s.fps !== undefined && <b className="ov-fps">{Math.round(s.fps)}<i>fps</i></b>}
        <span>{Math.round(s.cpu)}<i>% cpu</i></span>
        <span>{ramGb.toFixed(1)}<i>GB</i></span>
        {temp !== undefined && <span className={temp >= 80 ? 'warm' : ''}>{Math.round(temp)}<i>°</i></span>}
      </div>
    );
  }

  return (
    <div className={`ov ov-${look.corner} ${look.level}`}>
      {s.fps !== undefined
        ? <Row label="FPS" value={String(Math.round(s.fps))} values={h.fps} max={60} level={look.level} />
        : <div className="ov-note">{
            s.fpsSource === 'no-app' ? 'RivaTuner is not watching a game yet'
              : s.fpsSource === 'off-windows' ? 'Frames need Windows'
                : s.fpsSource === 'error' ? 'Frames: see Settings, Check frames'
                  : 'Frames need RivaTuner Statistics Server'
          }</div>}
      <Row label="CPU" value={String(Math.round(s.cpu))} unit="%" bar={s.cpu} values={h.cpu} max={100} warm={s.cpu >= 90} level={look.level} zero />
      <Row label="RAM" value={ramGb.toFixed(1)} unit="GB" bar={ramPct} values={h.ram} max={100} warm={ramPct >= 90} level={look.level} zero />
      {temp !== undefined && (
        <Row label={tempLabel} value={String(Math.round(temp))} unit="°C" bar={temp} values={h.temp} max={100}
          warm={temp >= 80} level={look.level} />
      )}
      {s.fpsApp && look.level === 'graphs' && <div className="ov-app">{s.fpsApp}</div>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Overlay />);
