import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Printer, Download, MousePointerClick, Compass, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';
import {
  computeFeaturePlanarMetrics,
  extractOuterRingEdges,
} from '../utils/geometryEngine';
import {
  convertFromMeters,
  convertFromSqm,
  formatBearingDMS,
} from '../utils/projections';
import { triggerBlobDownload } from '../utils/fileParsers';

interface FmbPrintComposerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedParcel: {
    layerId: string;
    featureId: string;
    feature: Feature<Polygon | MultiPolygon>;
  } | null;
  layerFeatures?: Array<{ id: string; feature: Feature<Geometry> }>;
  onStartPickParcel: () => void;
}

export const FmbPrintComposerModal: React.FC<FmbPrintComposerModalProps> = ({
  isOpen,
  onClose,
  selectedParcel,
  layerFeatures = [],
  onStartPickParcel,
}) => {
  const [villageTitle, setVillageTitle] = useState('CHANUGONDLA VILLAGE — FMB / LPM SKETCH');
  const [mandalSub, setMandalSub] = useState(
    'Cadastral Land Survey Record · UTM Zone 43N (EPSG:32643)'
  );
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [showLadders, setShowLadders] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [showNeighbors, setShowNeighbors] = useState(true);
  const [showQrCode, setShowQrCode] = useState(true);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const svgRef = useRef<SVGSVGElement | null>(null);

  const props = (selectedParcel?.feature.properties || {}) as Record<string, unknown>;
  const lpNo = String(props['LP_No.'] ?? '—');
  const oldSy = String(props['Old Sy.No.'] ?? '—');
  const khata = String(props['Khata No'] ?? '—');
  const pattadar = String(props['Pattadar N'] ?? '—');
  const enjoyer = String(props['Enjoyeer N'] ?? '—');
  const nature = String(props.Nature ?? '—');
  const classifica = String(props.Classifica ?? '—');
  const recExtent = String(props['LP Extent'] ?? '—');

  const sketchData = useMemo(() => {
    if (!selectedParcel) return null;
    const metrics = computeFeaturePlanarMetrics(selectedParcel.feature);
    const edges = extractOuterRingEdges(selectedParcel.feature);
    if (edges.length < 3) return null;

    const pts = edges.map((e) => e.p1UTM);
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    pts.forEach(([x, y]) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    });

    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const viewW = 720;
    const viewH = 460;
    const pad = 74;
    const scalePxPerMeter = Math.min((viewW - pad * 2) / spanX, (viewH - pad * 2) / spanY);

    const toSvg = ([x, y]: [number, number]): [number, number] => {
      const sx = (viewW - spanX * scalePxPerMeter) * 0.5 + (x - minX) * scalePxPerMeter;
      const sy = viewH - ((viewH - spanY * scalePxPerMeter) * 0.5 + (y - minY) * scalePxPerMeter);
      return [sx, sy];
    };

    const svgPts = pts.map(toSvg);

    // Compute signed area in SVG space to determine outward exterior normal for clean non-overlapping edge labels
    let signedSvgArea = 0;
    for (let i = 0; i < svgPts.length; i++) {
      const a = svgPts[i];
      const b = svgPts[(i + 1) % svgPts.length];
      signedSvgArea += a[0] * b[1] - b[0] * a[1];
    }
    const windingSign = signedSvgArea >= 0 ? 1 : -1;

    // Non-overlapping rotated edge label placement
    const placedBoxes: Array<[number, number, number, number]> = [];
    const edgeLabels = edges.map((ed, idx) => {
      const p1 = svgPts[idx];
      const p2 = svgPts[(idx + 1) % svgPts.length];
      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const pxLen = Math.hypot(dx, dy);

      // Outward unit normal in SVG coordinates
      const nx = (windingSign * dy) / Math.max(1e-6, pxLen);
      const ny = (-windingSign * dx) / Math.max(1e-6, pxLen);

      const lx = (p1[0] + p2[0]) * 0.5 + nx * 12;
      const ly = (p1[1] + p2[1]) * 0.5 + ny * 12;

      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;

      const linksTxt = showLinks
        ? ` (${convertFromMeters(ed.lengthM, 'links').toFixed(0)} lk)`
        : '';
      const text = `${ed.lengthM.toFixed(1)}m${linksTxt}`;

      // Skip inline label on very tiny kinks (< 34px) or if colliding tightly with an already placed label
      let showInline = pxLen >= 34;
      const halfW = Math.min(pxLen * 0.48, text.length * 3.1);
      const box: [number, number, number, number] = [lx - halfW, ly - 8, lx + halfW, ly + 8];
      if (showInline) {
        const collides = placedBoxes.some(
          (b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3])
        );
        if (collides) showInline = false;
        else placedBoxes.push(box);
      }

      return { ed, lx, ly, deg, text, showInline };
    });

    // Internal FMB diagonal triangulation ("G-lines" / ladder diagonals from vertex A)
    const diagonals: Array<{
      fromLabel: string;
      toLabel: string;
      s1: [number, number];
      s2: [number, number];
      lengthM: number;
    }> = [];
    if (pts.length >= 4) {
      for (let i = 2; i < pts.length - 1; i++) {
        diagonals.push({
          fromLabel: edges[0].fromLabel,
          toLabel: edges[i].fromLabel,
          s1: svgPts[0],
          s2: svgPts[i],
          lengthM: Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]),
        });
      }
    }

    // Neighboring LPM Parcel Callouts (12. Parcel report tool.js parity)
    const neighborCallouts: Array<{ label: string; sx: number; sy: number }> = [];
    if (layerFeatures.length > 1) {
      const targetBbox = turf.bbox(selectedParcel.feature);
      const padDeg = 0.00055; // ~60m search halo
      for (const item of layerFeatures) {
        if (item.id === selectedParcel.featureId) continue;
        if (
          item.feature.geometry.type !== 'Polygon' &&
          item.feature.geometry.type !== 'MultiPolygon'
        ) {
          continue;
        }
        const nb = turf.bbox(item.feature);
        if (
          nb[2] < targetBbox[0] - padDeg ||
          nb[0] > targetBbox[2] + padDeg ||
          nb[3] < targetBbox[1] - padDeg ||
          nb[1] > targetBbox[3] + padDeg
        ) {
          continue;
        }
        const nLp = String(item.feature.properties?.['LP_No.'] ?? '').trim();
        if (!nLp) continue;
        const c4326 = turf.centroid(item.feature).geometry.coordinates as [number, number];
        const cUTM = proj4('EPSG:4326', 'EPSG:32643', c4326) as [number, number];
        const [rawSx, rawSy] = toSvg(cUTM);
        const sx = Math.max(46, Math.min(viewW - 46, rawSx));
        const sy = Math.max(42, Math.min(viewH - 42, rawSy));
        if (
          neighborCallouts.length < 8 &&
          !neighborCallouts.some(( ex) => Math.hypot(ex.sx - sx, ex.sy - sy) < 48)
        ) {
          neighborCallouts.push({ label: `LP ${nLp}`, sx, sy });
        }
      }
    }

    // Graphical scale bar length in meters
    const rawBarMeters = 120 / scalePxPerMeter;
    const niceSteps = [5, 10, 20, 25, 50, 100, 200, 500];
    const barMeters = niceSteps.find((s) => s >= rawBarMeters) || Math.round(rawBarMeters);
    const barPx = barMeters * scalePxPerMeter;

    const centroid4326 = proj4('EPSG:32643', 'EPSG:4326', metrics.centroidUTM) as [
      number,
      number,
    ];

    return {
      metrics,
      centroid4326,
      edges,
      edgeLabels,
      pts,
      svgPts,
      diagonals,
      neighborCallouts,
      minX,
      maxX,
      minY,
      maxY,
      viewW,
      viewH,
      barMeters,
      barPx,
    };
  }, [selectedParcel, layerFeatures, showLinks]);

  // Generate 100% offline UTF-8 Telugu-compatible QR Code (12. Parcel report tool.js parity)
  useEffect(() => {
    if (!sketchData || !showQrCode) {
      setQrDataUrl('');
      return;
    }
    const qrPayload = [
      `LPM: ${lpNo}`,
      `Old Sy: ${oldSy}`,
      `Khata: ${khata}`,
      `Pattadar: ${pattadar}`,
      `Area: ${convertFromSqm(sketchData.metrics.areaSqm, 'acres').toFixed(3)} Ac (${sketchData.metrics.areaSqm.toFixed(1)} sqm)`,
      `GPS: ${sketchData.centroid4326[1].toFixed(6)},${sketchData.centroid4326[0].toFixed(6)}`,
    ].join('\n');

    QRCode.toDataURL(qrPayload, {
      margin: 1,
      width: 168,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [sketchData, showQrCode, lpNo, oldSy, khata, pattadar]);

  if (!isOpen) return null;

  const handleDownloadSVG = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const str = serializer.serializeToString(svgRef.current);
    triggerBlobDownload(
      new Blob([str], { type: 'image/svg+xml;charset=utf-8' }),
      `FMB_LP_${lpNo}.svg`
    );
  };

  const handleDownloadPNG = () => {
    if (!svgRef.current || !sketchData) return;
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svgRef.current);
    const img = new Image();
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 2160;
      canvas.height = 1620;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Title Block on 300-DPI PNG
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 34px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(villageTitle, 60, 68);
        ctx.fillStyle = '#475569';
        ctx.font = '22px "JetBrains Mono", monospace';
        ctx.fillText(
          `LPM: ${lpNo}  |  Old Sy.No: ${oldSy}  |  Khata: ${khata}  |  Area: ${convertFromSqm(
            sketchData.metrics.areaSqm,
            'acres'
          ).toFixed(3)} Ac (${sketchData.metrics.areaSqm.toFixed(1)} m²)`,
          60,
          106
        );
        ctx.fillStyle = '#1e293b';
        ctx.font = '22px "Plus Jakarta Sans", "Noto Sans Telugu", sans-serif';
        ctx.fillText(`Pattadar: ${pattadar}   |   Nature: ${nature} (${classifica})`, 60, 142);

        // Draw SVG Sketch
        ctx.drawImage(img, 50, 168, 2060, 1315);

        // Draw QR code in top-right if ready
        const finishExport = () => {
          canvas.toBlob((pngBlob) => {
            if (pngBlob) triggerBlobDownload(pngBlob, `FMB_Report_LP_${lpNo}.png`);
          }, 'image/png');
        };

        if (qrDataUrl && showQrCode) {
          const qrImg = new Image();
          qrImg.onload = () => {
            ctx.drawImage(qrImg, canvas.width - 196, 24, 136, 136);
            finishExport();
          };
          qrImg.onerror = finishExport;
          qrImg.src = qrDataUrl;
        } else {
          finishExport();
        }
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <div className="fixed inset-0 z-[60000] flex flex-col bg-black/65 overflow-hidden">
      {/* Top Composer Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--ui-bg)] border-b border-[var(--ui-border)] shrink-0">
        <div className="flex items-center gap-3">
          <Compass className="w-5 h-5 text-[var(--ui-accent)]" />
          <div>
            <h2 className="text-sm font-bold text-[var(--ui-text)]">
              FMB Survey Sketch & Print Layout Composer
            </h2>
            <p className="text-[11px] text-[var(--ui-text-muted)]">
              Non-overlapping UTM dimensions, metric links, neighbor callouts & offline QR code
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onStartPickParcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ui-text)] hover:border-[var(--ui-accent)] cursor-pointer"
          >
            <MousePointerClick className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            Pick Parcel
          </button>

          <button
            type="button"
            onClick={() => setOrientation((o) => (o === 'portrait' ? 'landscape' : 'portrait'))}
            className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--ui-text)] cursor-pointer"
          >
            {orientation === 'portrait' ? 'A4 Portrait' : 'A4 Landscape'}
          </button>

          <label className="inline-flex items-center gap-1 text-xs text-[var(--ui-text)] px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showLadders}
              onChange={(e) => setShowLadders(e.target.checked)}
              className="accent-[var(--ui-accent)]"
            />
            Diagonals
          </label>

          <label className="inline-flex items-center gap-1 text-xs text-[var(--ui-text)] px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showLinks}
              onChange={(e) => setShowLinks(e.target.checked)}
              className="accent-[var(--ui-accent)]"
            />
            Links
          </label>

          <label className="inline-flex items-center gap-1 text-xs text-[var(--ui-text)] px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showNeighbors}
              onChange={(e) => setShowNeighbors(e.target.checked)}
              className="accent-[var(--ui-accent)]"
            />
            Neighbors
          </label>

          <label className="inline-flex items-center gap-1 text-xs text-[var(--ui-text)] px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showQrCode}
              onChange={(e) => setShowQrCode(e.target.checked)}
              className="accent-[var(--ui-accent)]"
            />
            <QrCode className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            QR
          </label>

          {sketchData && (
            <>
              <button
                type="button"
                onClick={handleDownloadPNG}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
                300-DPI PNG
              </button>
              <button
                type="button"
                onClick={handleDownloadSVG}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
              >
                SVG
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ui-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print / PDF
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Sheet Preview Area */}
      <div className="flex-1 overflow-auto p-4 md:p-8 flex justify-center items-start">
        {!sketchData ? (
          <div className="my-auto max-w-md rounded-2xl bg-[var(--ui-bg)] border border-[var(--ui-border)] p-8 text-center space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-[var(--ui-text)]">
              No Parcel Selected for FMB Report
            </h3>
            <p className="text-xs text-[var(--ui-text-muted)] leading-relaxed">
              Select any cadastral polygon on the map to automatically compute corner coordinates, boundary bearings, FMB diagonal tie-lines, neighbor LPMs, and offline QR verification.
            </p>
            <button
              type="button"
              onClick={onStartPickParcel}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--ui-accent)] px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
            >
              <MousePointerClick className="w-4 h-4" />
              Select Parcel on Map
            </button>
          </div>
        ) : (
          <div
            id="fmb-print-sheet"
            className={`bg-white text-slate-900 rounded-md shadow-2xl border border-slate-300 p-6 md:p-8 space-y-5 ${
              orientation === 'landscape' ? 'w-[1060px]' : 'w-[840px]'
            } max-w-full`}
          >
            {/* Editable Report Header + Offline QR Code */}
            <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <input
                  type="text"
                  value={villageTitle}
                  onChange={(e) => setVillageTitle(e.target.value)}
                  className="w-full text-base md:text-lg font-bold tracking-tight text-slate-900 bg-transparent border-0 focus:outline-none"
                />
                <input
                  type="text"
                  value={mandalSub}
                  onChange={(e) => setMandalSub(e.target.value)}
                  className="w-full text-xs text-slate-600 bg-transparent border-0 focus:outline-none mt-0.5"
                />
                <div className="mt-1.5 font-mono-tabular text-[11px] text-slate-600">
                  Centroid: {sketchData.centroid4326[1].toFixed(6)}°N,{' '}
                  {sketchData.centroid4326[0].toFixed(6)}°E · UTM 43N{' '}
                  {sketchData.metrics.centroidUTM[0].toFixed(1)}E,{' '}
                  {sketchData.metrics.centroidUTM[1].toFixed(1)}N
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right font-mono-tabular text-xs text-slate-700">
                  <div className="font-bold text-sm text-slate-900">LPM NO: {lpNo}</div>
                  <div>Old Sy.No: {oldSy}</div>
                  <div>Khata No: {khata}</div>
                  <div>Date: {new Date().toLocaleDateString()}</div>
                </div>
                {showQrCode && qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt={`QR verification for LP ${lpNo}`}
                    className="w-16 h-16 border border-slate-300 rounded p-0.5 bg-white"
                  />
                )}
              </div>
            </div>

            {/* Vector FMB Scaled Diagram */}
            <div className="border border-slate-800 rounded bg-slate-50/40 overflow-hidden">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${sketchData.viewW} ${sketchData.viewH}`}
                className="w-full h-auto block bg-white"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Outer Survey Frame */}
                <rect
                  x={10}
                  y={10}
                  width={sketchData.viewW - 20}
                  height={sketchData.viewH - 20}
                  fill="#ffffff"
                  stroke="#0f172a"
                  strokeWidth={1.5}
                />

                {/* North Arrow in Top-Right of Sketch */}
                <g transform={`translate(${sketchData.viewW - 48}, 46)`}>
                  <polygon points="0,-22 -8,8 0,3 8,8" fill="#0f172a" />
                  <text
                    x={0}
                    y={-26}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#0f172a"
                  >
                    N
                  </text>
                </g>

                {/* UTM Bounding Coordinate Ticks */}
                <text
                  x={22}
                  y={28}
                  fontSize={9}
                  fontFamily="JetBrains Mono, monospace"
                  fill="#475569"
                >
                  NW: {sketchData.minX.toFixed(1)}E, {sketchData.maxY.toFixed(1)}N
                </text>
                <text
                  x={sketchData.viewW - 22}
                  y={sketchData.viewH - 18}
                  textAnchor="end"
                  fontSize={9}
                  fontFamily="JetBrains Mono, monospace"
                  fill="#475569"
                >
                  SE: {sketchData.maxX.toFixed(1)}E, {sketchData.minY.toFixed(1)}N
                </text>

                {/* Adjacent Neighbor Parcel Labels */}
                {showNeighbors &&
                  sketchData.neighborCallouts.map((nb, idx) => (
                    <text
                      key={idx}
                      x={nb.sx}
                      y={nb.sy}
                      textAnchor="middle"
                      fontSize={9.5}
                      fontStyle="italic"
                      fontFamily="JetBrains Mono, monospace"
                      fill="#64748b"
                    >
                      Adj. {nb.label}
                    </text>
                  ))}

                {/* Parcel Polygon Fill & Stroke */}
                <polygon
                  points={sketchData.svgPts
                    .map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`)
                    .join(' ')}
                  fill="rgba(31, 111, 235, 0.08)"
                  stroke="#0f172a"
                  strokeWidth={2.2}
                />

                {/* FMB Internal Triangulation / Ladder Diagonals */}
                {showLadders &&
                  sketchData.diagonals.map((d, idx) => {
                    const mx = (d.s1[0] + d.s2[0]) * 0.5;
                    const my = (d.s1[1] + d.s2[1]) * 0.5;
                    return (
                      <g key={idx}>
                        <line
                          x1={d.s1[0]}
                          y1={d.s1[1]}
                          x2={d.s2[0]}
                          y2={d.s2[1]}
                          stroke="#0284c7"
                          strokeWidth={1.1}
                          strokeDasharray="5,4"
                        />
                        <text
                          x={mx}
                          y={my - 4}
                          textAnchor="middle"
                          fontSize={9}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#0369a1"
                        >
                          {d.lengthM.toFixed(1)}m
                        </text>
                      </g>
                    );
                  })}

                {/* Rotated Outward-Offset Boundary Side Dimensions (Zero Overlap) */}
                {sketchData.edgeLabels.map(
                  ({ ed, lx, ly, deg, text, showInline }) =>
                    showInline && (
                      <g
                        key={ed.index}
                        transform={`translate(${lx.toFixed(1)}, ${ly.toFixed(1)}) rotate(${deg.toFixed(1)})`}
                      >
                        <text
                          x={0}
                          y={3}
                          textAnchor="middle"
                          fontSize={9.5}
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                          fill="#0f172a"
                          stroke="#ffffff"
                          strokeWidth={3}
                          paintOrder="stroke"
                        >
                          {text}
                        </text>
                      </g>
                    )
                )}

                {/* Survey Corner Stones (A, B, C...) */}
                {sketchData.svgPts.map((pt, idx) => {
                  const lbl = sketchData.edges[idx]?.fromLabel || String(idx + 1);
                  return (
                    <g key={idx}>
                      <circle
                        cx={pt[0]}
                        cy={pt[1]}
                        r={4}
                        fill="#ffffff"
                        stroke="#dc2626"
                        strokeWidth={2}
                      />
                      <text
                        x={pt[0] + 7}
                        y={pt[1] - 6}
                        fontSize={10.5}
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                        fill="#b91c1c"
                        stroke="#ffffff"
                        strokeWidth={2.5}
                        paintOrder="stroke"
                      >
                        {lbl}
                      </text>
                    </g>
                  );
                })}

                {/* Center LPM Stamp */}
                <text
                  x={sketchData.viewW * 0.5}
                  y={sketchData.viewH * 0.5}
                  textAnchor="middle"
                  fontSize={13.5}
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                  fill="#1e3a8a"
                  stroke="#ffffff"
                  strokeWidth={3.5}
                  paintOrder="stroke"
                >
                  LP {lpNo} ({convertFromSqm(sketchData.metrics.areaSqm, 'acres').toFixed(2)} Ac)
                </text>

                {/* Graphical Scale Bar (Bottom-Left) */}
                <g transform={`translate(26, ${sketchData.viewH - 28})`}>
                  <line
                    x1={0}
                    y1={0}
                    x2={sketchData.barPx}
                    y2={0}
                    stroke="#0f172a"
                    strokeWidth={3}
                  />
                  <line x1={0} y1={-4} x2={0} y2={4} stroke="#0f172a" strokeWidth={1.5} />
                  <line
                    x1={sketchData.barPx}
                    y1={-4}
                    x2={sketchData.barPx}
                    y2={4}
                    stroke="#0f172a"
                    strokeWidth={1.5}
                  />
                  <text
                    x={sketchData.barPx * 0.5}
                    y={-6}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                    fill="#0f172a"
                  >
                    {sketchData.barMeters} Meters
                  </text>
                </g>
              </svg>
            </div>

            {/* Pattadar & Extent Summary Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border border-slate-300 rounded p-3 text-xs">
              <div>
                <div className="text-[10px] text-slate-500">Pattadar Name</div>
                <div className="font-semibold text-slate-900 mt-0.5 break-words">{pattadar}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Enjoyer Name</div>
                <div className="font-semibold text-slate-900 mt-0.5 break-words">{enjoyer}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Khata / Nature / Class</div>
                <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {khata} · {nature} ({classifica})
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">
                  Computed UTM Area (Rec: {recExtent} Ac)
                </div>
                <div className="font-mono-tabular font-bold text-blue-700 mt-0.5">
                  {convertFromSqm(sketchData.metrics.areaSqm, 'acres').toFixed(3)} Ac ·{' '}
                  {convertFromSqm(sketchData.metrics.areaSqm, 'cents').toFixed(1)} Cents (
                  {sketchData.metrics.areaSqm.toFixed(1)} m²)
                </div>
              </div>
            </div>

            {/* Boundary Traverse & Bearing Schedule Table */}
            <div>
              <div className="text-xs font-bold text-slate-900 mb-1.5">
                Boundary Traverse, Metric Chain Links & Bearing Schedule (EPSG:32643)
              </div>
              <table className="w-full border-collapse border border-slate-300 font-mono-tabular text-[11px]">
                <thead>
                  <tr className="bg-slate-100 text-slate-700">
                    <th className="border border-slate-300 px-2 py-1 text-left">Line</th>
                    <th className="border border-slate-300 px-2 py-1 text-right">
                      From Easting (m)
                    </th>
                    <th className="border border-slate-300 px-2 py-1 text-right">
                      From Northing (m)
                    </th>
                    <th className="border border-slate-300 px-2 py-1 text-right">Distance (m)</th>
                    <th className="border border-slate-300 px-2 py-1 text-right">Links (0.2m)</th>
                    <th className="border border-slate-300 px-2 py-1 text-right">W.C. Bearing</th>
                  </tr>
                </thead>
                <tbody>
                  {sketchData.edges.map((ed) => (
                    <tr key={ed.index} className="even:bg-slate-50">
                      <td className="border border-slate-300 px-2 py-1 font-semibold">
                        {ed.fromLabel} → {ed.toLabel}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right">
                        {ed.p1UTM[0].toFixed(2)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right">
                        {ed.p1UTM[1].toFixed(2)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right font-semibold">
                        {ed.lengthM.toFixed(2)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right">
                        {convertFromMeters(ed.lengthM, 'links').toFixed(1)}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-right">
                        {formatBearingDMS(ed.bearingDeg)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* FMB Internal Diagonal Tie-Lines Schedule (when >= 4 corners) */}
            {showLadders && sketchData.diagonals.length > 0 && (
              <div>
                <div className="text-xs font-bold text-slate-900 mb-1.5">
                  Internal FMB Triangulation Diagonal Tie-Lines
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular text-[11px]">
                  {sketchData.diagonals.map((d, idx) => (
                    <div
                      key={idx}
                      className="border border-slate-300 rounded px-2.5 py-1.5 flex items-center justify-between bg-slate-50"
                    >
                      <span className="font-semibold text-slate-700">
                        {d.fromLabel} ⇢ {d.toLabel}
                      </span>
                      <span className="text-blue-800 font-bold">
                        {d.lengthM.toFixed(2)}m ({convertFromMeters(d.lengthM, 'links').toFixed(0)}{' '}
                        lk)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
