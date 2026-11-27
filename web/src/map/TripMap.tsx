// Trip endpoints map. Default: an offline SVG plot with no basemap, so participant locations are never
// sent to a third-party tile server. Set VITE_MAP_STYLE to an approved style URL to use MapLibre.
import { useEffect, useRef, useState } from "react";

import type { Point } from "../api/types";

const STYLE = (import.meta.env.VITE_MAP_STYLE as string | undefined) || "";

function haversineKm(a: Point, b: Point): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function SvgMap({ start, end }: { start: Point | null; end: Point | null }) {
  const pts = [start, end].filter((p): p is Point => !!p);
  const W = 320;
  const H = 170;
  const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p.lon * k);
  const ys = pts.map((p) => p.lat);
  const spanDeg = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 0.01);
  const scale = (Math.min(W, H) - 50) / spanDeg; // px per degree
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const proj = (p: Point) => ({ x: W / 2 + (p.lon * k - cx) * scale, y: H / 2 - (p.lat - cy) * scale });
  const kmPerPx = 111.32 / scale;
  const bar = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find((km) => km / kmPerPx >= 50) ?? 100;
  const dist = start && end ? haversineKm(start, end) : null;
  return (
    <svg className="minimap" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Trip start and end">
      <defs><pattern id="g" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="var(--line)" strokeWidth="0.5" /></pattern></defs>
      <rect width={W} height={H} fill="url(#g)" />
      {start && end && (() => {
        const a = proj(start), b = proj(end);
        return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--fg-3)" strokeDasharray="3 4" />;
      })()}
      {start && (() => { const a = proj(start); return <g><circle cx={a.x} cy={a.y} r={7} fill="#3fb950" stroke="#fff" strokeWidth={2} /><text x={a.x + 10} y={a.y + 4} fontSize={11} fill="var(--fg-1)">start</text></g>; })()}
      {end && (() => { const b = proj(end); return <g><circle cx={b.x} cy={b.y} r={7} fill="#f85149" stroke="#fff" strokeWidth={2} /><text x={b.x + 10} y={b.y + 4} fontSize={11} fill="var(--fg-1)">end</text></g>; })()}
      <g transform={`translate(10 ${H - 12})`}>
        <line x1={0} y1={0} x2={bar / kmPerPx} y2={0} stroke="var(--fg-1)" strokeWidth={2} />
        <text x={0} y={-4} fontSize={10} fill="var(--fg-2)">{bar} km</text>
      </g>
      <text x={W - 8} y={14} fontSize={10} fill="var(--fg-3)" textAnchor="end">no basemap · straight-line {dist !== null ? `${dist.toFixed(1)} km` : ""}</text>
    </svg>
  );
}

function MapLibreMap({ start, end }: { start: Point | null; end: Point | null }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let map: { remove(): void } | null = null;
    let cancelled = false;
    void import("maplibre-gl").then(async (mod) => {
      await import("maplibre-gl/dist/maplibre-gl.css");
      if (cancelled || !host.current) return;
      const ml = mod.default;
      const pts = [start, end].filter((p): p is Point => !!p);
      const m = new ml.Map({ container: host.current, style: STYLE, attributionControl: { compact: true } });
      map = m;
      const bounds = new ml.LngLatBounds();
      pts.forEach((p, i) => {
        new ml.Marker({ color: i === 0 && start ? "#3fb950" : "#f85149" }).setLngLat([p.lon, p.lat]).addTo(m);
        bounds.extend([p.lon, p.lat]);
      });
      m.fitBounds(bounds, { padding: 40, maxZoom: 14, duration: 0 });
    }).catch(() => setFailed(true));
    return () => { cancelled = true; map?.remove(); };
  }, [start, end]);
  if (failed) return <SvgMap start={start} end={end} />;
  return <div ref={host} className="maplibre-host" />;
}

export function TripMap({ start, end, gpsStatus }: { start: Point | null; end: Point | null; gpsStatus: string }) {
  if (!start && !end) {
    const why = gpsStatus === "no_telemetry" ? "No telemetry matched this recording (video-only)." :
      gpsStatus === "not_found" ? "The trip has no start/end position." : `No position (${gpsStatus}).`;
    return <div className="notice small">{why}</div>;
  }
  return STYLE ? <MapLibreMap start={start} end={end} /> : <SvgMap start={start} end={end} />;
}
