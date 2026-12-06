import React from 'react';
import { Ruler, Pentagon, Trash2, Copy, Magnet, Undo2, CheckCircle2, XCircle } from 'lucide-react';
import type { AreaUnit, LengthUnit, SnapSettings } from '../types/gis';
import { formatArea, formatBearingDMS, formatLength } from '../utils/projections';

export interface MeasurementItem {
  id: string;
  mode: 'distance' | 'area';
  lengthM: number;
  areaSqm: number;
  bearingDeg?: number;
  segmentsM: number[];
  segmentBearingsDeg?: number[];
}

interface MeasurePanelProps {
  measureMode: 'none' | 'distance' | 'area';
  onChangeMeasureMode: (mode: 'none' | 'distance' | 'area') => void;
  lengthUnit: LengthUnit;
  onChangeLengthUnit: (u: LengthUnit) => void;
  areaUnit: AreaUnit;
  onChangeAreaUnit: (u: AreaUnit) => void;
  showSegmentLabels: boolean;
  onToggleSegmentLabels: (show: boolean) => void;
  liveMeasurement: MeasurementItem | null;
  measurements: MeasurementItem[];
  onUndoLastVertex: () => void;
  onFinishSketch: () => void;
  onClearMeasurements: () => void;
  snap: SnapSettings;
  onChangeSnap: (next: SnapSettings) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const MeasurePanel: React.FC<MeasurePanelProps> = ({
  measureMode,
  onChangeMeasureMode,
  lengthUnit,
  onChangeLengthUnit,
  areaUnit,
  onChangeAreaUnit,
  showSegmentLabels,
  onToggleSegmentLabels,
  liveMeasurement,
  measurements,
  onUndoLastVertex,
  onFinishSketch,
  onClearMeasurements,
  snap,
  onChangeSnap,
  onNotify,
}) => {
  const copyMeasurement = (m: MeasurementItem) => {
    const segSummary =
      m.segmentsM.length > 0
        ? ` | Segments: ${m.segmentsM.map((s) => formatLength(s, lengthUnit)).join(', ')}`
        : '';
    const txt =
      m.mode === 'area'
        ? `Area: ${formatArea(m.areaSqm, areaUnit)} (${m.areaSqm.toFixed(2)} m²) | Perimeter: ${formatLength(m.lengthM, lengthUnit)}${segSummary}`
        : `Distance: ${formatLength(m.lengthM, lengthUnit)}${
            m.bearingDeg !== undefined ? ` | Bearing: ${formatBearingDMS(m.bearingDeg)}` : ''
          }${segSummary}`;
    navigator.clipboard?.writeText(txt);
    onNotify('Measurement copied to clipboard', 'success');
  };

  return (
    <div className="space-y-4">
      {/* Mode Selector */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onChangeMeasureMode(measureMode === 'distance' ? 'none' : 'distance')}
          className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 px-3 text-xs font-semibold transition-colors cursor-pointer ${
            measureMode === 'distance'
              ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
              : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
          }`}
        >
          <Ruler className="w-4 h-4" />
          Distance & Bearing
        </button>

        <button
          type="button"
          onClick={() => onChangeMeasureMode(measureMode === 'area' ? 'none' : 'area')}
          className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 px-3 text-xs font-semibold transition-colors cursor-pointer ${
            measureMode === 'area'
              ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
              : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
          }`}
        >
          <Pentagon className="w-4 h-4" />
          Polygon Area
        </button>
      </div>

      {/* Touch-Friendly Active Sketch Controls (Parity with 1. Measure Tool.js) */}
      {measureMode !== 'none' && (
        <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] p-2.5 space-y-2">
          <div className="text-[11px] text-[var(--ui-text)]">
            Tap parcel corners or map points to measure exact planar UTM (EPSG:32643). Hold{' '}
            <strong>Alt</strong> to temporarily bypass snap.
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={onUndoLastVertex}
              className="flex items-center justify-center gap-1 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1.5 text-xs font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
              Undo Pt
            </button>
            <button
              type="button"
              onClick={onFinishSketch}
              className="flex items-center justify-center gap-1 rounded-md bg-[var(--ui-success)] py-1.5 text-xs font-semibold text-white hover:opacity-95 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Finish
            </button>
            <button
              type="button"
              onClick={() => onChangeMeasureMode('none')}
              className="flex items-center justify-center gap-1 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1.5 text-xs font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              Stop
            </button>
          </div>
        </div>
      )}

      {/* Unit Selectors */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <span className="block text-[11px] font-medium text-[var(--ui-text-muted)] mb-1">
            Distance Unit
          </span>
          <select
            value={lengthUnit}
            onChange={(e) => onChangeLengthUnit(e.target.value as LengthUnit)}
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
          >
            <option value="m">Meters (m)</option>
            <option value="links">Metric Links (0.2m)</option>
            <option value="chains">Metric Chains (20m)</option>
            <option value="ft">Feet (ft)</option>
            <option value="km">Kilometers (km)</option>
          </select>
        </div>

        <div>
          <span className="block text-[11px] font-medium text-[var(--ui-text-muted)] mb-1">
            Extent / Area Unit
          </span>
          <select
            value={areaUnit}
            onChange={(e) => onChangeAreaUnit(e.target.value as AreaUnit)}
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
          >
            <option value="acres">Acres</option>
            <option value="cents">Cents</option>
            <option value="guntas">Guntas</option>
            <option value="hectares">Hectares</option>
            <option value="sqm">Sq. Meters (m²)</option>
            <option value="sqft">Sq. Feet</option>
          </select>
        </div>
      </div>

      {/* Map Segment Labels + Multi-Layer Snapping Controls */}
      <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5">
        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-xs font-medium text-[var(--ui-text)]">
            Show Per-Segment Lengths on Map
          </span>
          <input
            type="checkbox"
            checked={showSegmentLabels}
            onChange={(e) => onToggleSegmentLabels(e.target.checked)}
            className="w-4 h-4 accent-[var(--ui-accent)]"
          />
        </label>

        <div className="border-t border-[var(--ui-border)] pt-2 space-y-2">
          <label className="flex items-center justify-between cursor-pointer">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text)]">
              <Magnet className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
              Magnetic Vertex & Edge Snapping
            </span>
            <input
              type="checkbox"
              checked={snap.enabled}
              onChange={(e) => onChangeSnap({ ...snap, enabled: e.target.checked })}
              className="w-4 h-4 accent-[var(--ui-accent)]"
            />
          </label>

          {snap.enabled && (
            <>
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <label className="flex items-center gap-1 text-[var(--ui-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={snap.snapVertices}
                    onChange={(e) => onChangeSnap({ ...snap, snapVertices: e.target.checked })}
                    className="accent-[var(--ui-accent)]"
                  />
                  Vertices
                </label>
                <label className="flex items-center gap-1 text-[var(--ui-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={snap.snapMidpoints !== false}
                    onChange={(e) => onChangeSnap({ ...snap, snapMidpoints: e.target.checked })}
                    className="accent-[var(--ui-accent)]"
                  />
                  Midpoints
                </label>
                <label className="flex items-center gap-1 text-[var(--ui-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={snap.snapEdges}
                    onChange={(e) => onChangeSnap({ ...snap, snapEdges: e.target.checked })}
                    className="accent-[var(--ui-accent)]"
                  />
                  Edges
                </label>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[var(--ui-text-muted)]">Tolerance</span>
                <input
                  type="range"
                  min={6}
                  max={32}
                  value={snap.pixelTolerance}
                  onChange={(e) => onChangeSnap({ ...snap, pixelTolerance: Number(e.target.value) })}
                  className="flex-1 accent-[var(--ui-accent)]"
                />
                <span className="font-mono-tabular text-[11px] text-[var(--ui-text)]">
                  {snap.pixelTolerance}px
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Live Active Readout */}
      {liveMeasurement && (
        <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] p-3 space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--ui-accent)]">
            Live Survey Traverse
          </div>
          {liveMeasurement.mode === 'area' ? (
            <div className="font-mono-tabular text-sm font-bold text-[var(--ui-text)]">
              {formatArea(liveMeasurement.areaSqm, areaUnit)}{' '}
              <span className="text-xs font-normal text-[var(--ui-text-muted)]">
                ({liveMeasurement.areaSqm.toFixed(1)} m²) · Perim{' '}
                {formatLength(liveMeasurement.lengthM, lengthUnit)}
              </span>
            </div>
          ) : (
            <div className="font-mono-tabular text-sm font-bold text-[var(--ui-text)]">
              {formatLength(liveMeasurement.lengthM, lengthUnit)}
              {liveMeasurement.bearingDeg !== undefined && (
                <span className="text-xs font-normal text-[var(--ui-text-muted)]">
                  {' '}
                  · {formatBearingDMS(liveMeasurement.bearingDeg)}
                </span>
              )}
            </div>
          )}

          {liveMeasurement.segmentsM.length > 0 && (
            <div className="pt-1 border-t border-[var(--ui-border)] max-h-24 overflow-y-auto space-y-0.5 font-mono-tabular text-[11px] text-[var(--ui-text-muted)]">
              {liveMeasurement.segmentsM.map((seg, i) => (
                <div key={i} className="flex justify-between">
                  <span>Seg {i + 1}:</span>
                  <span className="text-[var(--ui-text)]">
                    {formatLength(seg, lengthUnit)}
                    {liveMeasurement.segmentBearingsDeg?.[i] !== undefined
                      ? ` · ${formatBearingDMS(liveMeasurement.segmentBearingsDeg[i])}`
                      : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recorded Measurements */}
      {measurements.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--ui-text)]">
              Completed Measurements ({measurements.length})
            </span>
            <button
              type="button"
              onClick={onClearMeasurements}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ui-danger)] hover:underline cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All
            </button>
          </div>
          <div className="divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
            {measurements.map((m, idx) => (
              <div key={m.id} className="p-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-mono-tabular text-xs text-[var(--ui-text)]">
                    <span className="text-[var(--ui-text-muted)] mr-1.5">#{idx + 1}</span>
                    {m.mode === 'area' ? (
                      <>
                        <strong>{formatArea(m.areaSqm, areaUnit)}</strong>
                        <span className="text-[var(--ui-text-muted)]">
                          {' '}
                          ({m.areaSqm.toFixed(1)} m²) · {formatLength(m.lengthM, lengthUnit)}
                        </span>
                      </>
                    ) : (
                      <>
                        <strong>{formatLength(m.lengthM, lengthUnit)}</strong>
                        {m.bearingDeg !== undefined && (
                          <span className="text-[var(--ui-text-muted)]">
                            {' '}
                            · {formatBearingDMS(m.bearingDeg)}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyMeasurement(m)}
                    title="Copy measurement"
                    className="p-1.5 rounded-md text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] cursor-pointer shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>

                {m.segmentsM.length > 1 && (
                  <div className="font-mono-tabular text-[10px] text-[var(--ui-text-muted)] truncate">
                    Sides: {m.segmentsM.map((s) => formatLength(s, lengthUnit)).join(' + ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
