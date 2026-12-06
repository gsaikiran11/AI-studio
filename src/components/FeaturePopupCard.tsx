import React, { useState } from 'react';
import {
  X,
  Scissors,
  FileSpreadsheet,
  Maximize2,
  Table2,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Check,
  Copy,
} from 'lucide-react';
import type { InspectedFeatureHit } from '../types/gis';
import { computeFeaturePlanarMetrics } from '../utils/geometryEngine';
import { convertFromMeters, convertFromSqm } from '../utils/projections';

interface FeaturePopupCardProps {
  hits: InspectedFeatureHit[];
  activeIndex: number;
  onChangeIndex: (nextIdx: number) => void;
  onClose: () => void;
  onZoomTo: (hit: InspectedFeatureHit) => void;
  onOpenSubdivide: (hit: InspectedFeatureHit) => void;
  onOpenFmbReport: (hit: InspectedFeatureHit) => void;
  onOpenAdangal: (hit: InspectedFeatureHit) => void;
  onOpenAttributeTable: (hit: InspectedFeatureHit) => void;
}

export const FeaturePopupCard: React.FC<FeaturePopupCardProps> = ({
  hits,
  activeIndex,
  onChangeIndex,
  onClose,
  onZoomTo,
  onOpenSubdivide,
  onOpenFmbReport,
  onOpenAdangal,
  onOpenAttributeTable,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (hits.length === 0) return null;
  const safeIdx = Math.max(0, Math.min(hits.length - 1, activeIndex));
  const inspected = hits[safeIdx];
  if (!inspected) return null;

  const props = (inspected.feature.properties || {}) as Record<string, unknown>;
  const metrics = computeFeaturePlanarMetrics(inspected.feature);
  const isPolygon =
    inspected.feature.geometry.type === 'Polygon' ||
    inspected.feature.geometry.type === 'MultiPolygon';

  const title = String(
    props['LP_No.']
      ? `LPM Parcel ${props['LP_No.']}`
      : props.name ?? props.Name ?? `${inspected.layerName} Feature`
  );

  const entries = Object.entries(props).filter(
    ([k, v]) => v !== null && v !== undefined && v !== '' && v !== '-' && k !== 'Search'
  );

  const handleCopyRow = (k: string, valStr: string) => {
    navigator.clipboard?.writeText(`${k}: ${valStr}`);
    setCopiedKey(k);
    setTimeout(() => setCopiedKey((prev) => (prev === k ? null : prev)), 1400);
  };

  const handleCopyAll = () => {
    const lines = [
      `${title} (${inspected.layerName})`,
      isPolygon
        ? `UTM Area: ${convertFromSqm(metrics.areaSqm, 'acres').toFixed(4)} Ac (${metrics.areaSqm.toFixed(2)} m²)`
        : '',
      ...entries.map(([k, v]) => `${k}: ${String(v)}`),
    ].filter(Boolean);
    navigator.clipboard?.writeText(lines.join('\n'));
    setCopiedKey('__ALL__');
    setTimeout(() => setCopiedKey(null), 1400);
  };

  return (
    <div className="fixed bottom-16 left-3 right-3 md:left-auto md:right-[68px] md:bottom-14 md:w-[376px] z-[47000] rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow-[var(--ui-shadow)] overflow-hidden">
      {/* Header + Multi-Feature Stepper (11. Popup.js parity) */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[var(--ui-bg-subtle)] border-b border-[var(--ui-border)]">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-[var(--ui-text)] truncate">{title}</div>
          <div className="text-[11px] text-[var(--ui-text-muted)] truncate">
            {inspected.layerName} · {inspected.feature.geometry.type}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hits.length > 1 && (
            <div className="flex items-center gap-0.5 mr-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-1 py-0.5">
              <button
                type="button"
                onClick={() => onChangeIndex((safeIdx - 1 + hits.length) % hits.length)}
                title="Previous overlapping feature"
                className="p-0.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono-tabular text-[10px] font-semibold text-[var(--ui-text)] px-1">
                {safeIdx + 1}/{hits.length}
              </span>
              <button
                type="button"
                onClick={() => onChangeIndex((safeIdx + 1) % hits.length)}
                title="Next overlapping feature"
                className="p-0.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCopyAll}
            title="Copy all attributes"
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            {copiedKey === '__ALL__' ? (
              <Check className="w-3.5 h-3.5 text-[var(--ui-success)]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Computed Survey Telemetry Bar */}
      {isPolygon && metrics.areaSqm > 0 && (
        <div className="px-3.5 py-2 border-b border-[var(--ui-border)] bg-[var(--ui-accent-soft)] space-y-0.5 font-mono-tabular text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-[var(--ui-text-muted)]">UTM Area:</span>
            <strong className="text-[var(--ui-accent)]">
              {convertFromSqm(metrics.areaSqm, 'acres').toFixed(3)} Ac ·{' '}
              {convertFromSqm(metrics.areaSqm, 'cents').toFixed(1)} Cts ({metrics.areaSqm.toFixed(1)} m²)
            </strong>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[var(--ui-text-muted)]">
            <span>
              Perim: {metrics.perimeterM.toFixed(1)}m ({convertFromMeters(metrics.perimeterM, 'links').toFixed(0)} lk)
            </span>
            <span>
              43N {metrics.centroidUTM[0].toFixed(0)}E, {metrics.centroidUTM[1].toFixed(0)}N
            </span>
          </div>
        </div>
      )}

      {/* Attribute Key-Values (Click any row to copy · Long Telugu strings stack cleanly) */}
      <div className="max-h-48 overflow-y-auto divide-y divide-[var(--ui-border-soft)] px-3.5 py-1">
        {entries.map(([k, v]) => {
          const valStr = String(v);
          const isLong = valStr.length > 34;
          const isCopied = copiedKey === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => handleCopyRow(k, valStr)}
              title="Tap to copy attribute"
              className={`w-full py-1.5 text-left hover:bg-[var(--ui-bg-subtle)] transition-colors rounded px-1 -mx-1 cursor-pointer ${
                isLong
                  ? 'flex flex-col gap-0.5'
                  : 'flex items-baseline justify-between gap-3'
              } text-xs`}
            >
              <span className="text-[var(--ui-text-muted)] shrink-0 flex items-center gap-1">
                {k}
                {isCopied && (
                  <span className="text-[10px] font-semibold text-[var(--ui-success)]">
                    ✓ Copied
                  </span>
                )}
              </span>
              <span
                className={`font-medium text-[var(--ui-text)] break-words ${
                  isLong ? 'text-left leading-snug' : 'text-right'
                }`}
              >
                {valStr}
              </span>
            </button>
          );
        })}
      </div>

      {/* Quick Survey Actions */}
      <div
        className={`grid ${
          isPolygon ? 'grid-cols-5' : 'grid-cols-3'
        } gap-1 p-2 border-t border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]`}
      >
        <button
          type="button"
          onClick={() => onZoomTo(inspected)}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
          Zoom
        </button>
        {isPolygon && (
          <button
            type="button"
            onClick={() => onOpenSubdivide(inspected)}
            className="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            <Scissors className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            Subdivide
          </button>
        )}
        {isPolygon && (
          <button
            type="button"
            onClick={() => onOpenFmbReport(inspected)}
            className="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            FMB
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenAdangal(inspected)}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
          Adangal
        </button>
        <button
          type="button"
          onClick={() => onOpenAttributeTable(inspected)}
          className="flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
        >
          <Table2 className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
          Table
        </button>
      </div>
    </div>
  );
};
