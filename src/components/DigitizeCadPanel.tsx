import React from 'react';
import {
  Spline,
  Pentagon,
  Square,
  MapPin,
  Move,
  Scissors,
  Combine,
  CircleDotDashed,
  Trash2,
  Undo2,
  Redo2,
  ShieldAlert,
  Magnet,
  LocateFixed,
  CheckCircle2,
  SquareDashedMousePointer,
} from 'lucide-react';
import type { GISLayer, SnapSettings, TopologyIssue } from '../types/gis';

export type DigitizeDrawMode =
  | 'none'
  | 'Point'
  | 'LineString'
  | 'Polygon'
  | 'Box'
  | 'modify'
  | 'cut-polygon'
  | 'punch-hole';

interface DigitizeCadPanelProps {
  layers: GISLayer[];
  activeLayerId: string;
  onSelectLayer: (id: string) => void;
  drawMode: DigitizeDrawMode;
  onChangeDrawMode: (mode: DigitizeDrawMode) => void;
  onUndoLastSketchVertex: () => void;
  onFinishSketch: () => void;
  selectedFeatureCount: number;
  onStartBoxSelect: () => void;
  onClearSelection: () => void;
  onMergeSelected: () => void;
  onDeleteSelected: () => void;
  onDropGPSPoint: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  snap: SnapSettings;
  onChangeSnap: (next: SnapSettings) => void;
  topologyIssues: TopologyIssue[] | null;
  onRunTopologyCheck: () => void;
  onZoomToCoord3857: (coord: [number, number]) => void;
}

export const DigitizeCadPanel: React.FC<DigitizeCadPanelProps> = ({
  layers,
  activeLayerId,
  onSelectLayer,
  drawMode,
  onChangeDrawMode,
  onUndoLastSketchVertex,
  onFinishSketch,
  selectedFeatureCount,
  onStartBoxSelect,
  onClearSelection,
  onMergeSelected,
  onDeleteSelected,
  onDropGPSPoint,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  snap,
  onChangeSnap,
  topologyIssues,
  onRunTopologyCheck,
  onZoomToCoord3857,
}) => {
  const editableLayers = layers.filter((l) => !l.locked);
  const currentLayer = layers.find((l) => l.id === activeLayerId);

  const toggleMode = (m: DigitizeDrawMode) => {
    onChangeDrawMode(drawMode === m ? 'none' : m);
  };

  const isMultiVertexDraw =
    drawMode === 'Polygon' || drawMode === 'LineString' || drawMode === 'punch-hole';

  return (
    <div className="space-y-4">
      {/* Editable Layer Selector + Undo/Redo */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--ui-text)]">Editable Target Layer</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo last edit"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--ui-text)] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="Redo edit"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--ui-text)] disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
              Redo
            </button>
          </div>
        </div>

        <select
          value={activeLayerId}
          onChange={(e) => onSelectLayer(e.target.value)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs font-medium text-[var(--ui-text)]"
        >
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} {l.locked ? '(Locked)' : ''}
            </option>
          ))}
        </select>

        {currentLayer?.locked && (
          <div className="text-[11px] text-[var(--ui-warning)]">
            This layer is currently locked. Unlock it in Layer Switcher to digitize or edit vertices.
          </div>
        )}
      </div>

      {/* Active Sketch Controls for Touch & Desktop */}
      {isMultiVertexDraw && (
        <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] p-2.5 space-y-2">
          <div className="text-[11px] font-medium text-[var(--ui-text)]">
            Active Sketch ({drawMode}): Tap map to place vertices. Hold <strong>Alt</strong> to bypass snap.
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onUndoLastSketchVertex}
              className="flex items-center justify-center gap-1 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1.5 text-xs font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
              Undo Last Point
            </button>
            <button
              type="button"
              onClick={onFinishSketch}
              className="flex items-center justify-center gap-1 rounded-md bg-[var(--ui-success)] py-1.5 text-xs font-semibold text-white hover:opacity-95 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Finish Sketch
            </button>
          </div>
        </div>
      )}

      {/* Create Features Toolbar */}
      <div className="space-y-2">
        <span className="block text-xs font-semibold text-[var(--ui-text)]">
          Digitize New Geometry
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!!currentLayer?.locked || editableLayers.length === 0}
            onClick={() => toggleMode('Polygon')}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'Polygon'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <Pentagon className="w-3.5 h-3.5" />
            Draw Polygon
          </button>

          <button
            type="button"
            disabled={!!currentLayer?.locked || editableLayers.length === 0}
            onClick={() => toggleMode('Box')}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'Box'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            Draw Rectangle
          </button>

          <button
            type="button"
            disabled={!!currentLayer?.locked || editableLayers.length === 0}
            onClick={() => toggleMode('LineString')}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'LineString'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <Spline className="w-3.5 h-3.5" />
            Draw Polyline
          </button>

          <button
            type="button"
            disabled={!!currentLayer?.locked || editableLayers.length === 0}
            onClick={() => toggleMode('Point')}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'Point'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            Place Survey Point
          </button>
        </div>

        <button
          type="button"
          disabled={!!currentLayer?.locked}
          onClick={onDropGPSPoint}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-2 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40 cursor-pointer"
        >
          <LocateFixed className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
          Record Point at Current Device GPS
        </button>
      </div>

      {/* Vertex & CAD Reshape Operations */}
      <div className="space-y-2 pt-2 border-t border-[var(--ui-border)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--ui-text)]">
            QGIS Vertex & CAD Tools
          </span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono-tabular text-[11px] text-[var(--ui-text-muted)]">
              {selectedFeatureCount} sel
            </span>
            <button
              type="button"
              onClick={onStartBoxSelect}
              title="Drag a box on the map to select multiple parcels"
              className="inline-flex items-center gap-1 rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ui-accent)] cursor-pointer"
            >
              <SquareDashedMousePointer className="w-3 h-3" />
              Box Select
            </button>
            {selectedFeatureCount > 0 && (
              <button
                type="button"
                onClick={onClearSelection}
                className="text-[10px] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!!currentLayer?.locked}
            onClick={() => toggleMode('modify')}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'modify'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <Move className="w-3.5 h-3.5" />
            Edit Vertices
          </button>

          <button
            type="button"
            disabled={!!currentLayer?.locked}
            onClick={() => toggleMode('cut-polygon')}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'cut-polygon'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            Split by Line
          </button>

          <button
            type="button"
            disabled={!!currentLayer?.locked}
            onClick={() => toggleMode('punch-hole')}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
              drawMode === 'punch-hole'
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)]'
            }`}
          >
            <CircleDotDashed className="w-3.5 h-3.5" />
            Cut Interior Ring
          </button>

          <button
            type="button"
            disabled={!!currentLayer?.locked || selectedFeatureCount < 2}
            onClick={onMergeSelected}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-2 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)] disabled:opacity-40 cursor-pointer"
          >
            <Combine className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            Merge ({selectedFeatureCount})
          </button>
        </div>

        {drawMode === 'modify' && (
          <div className="text-[11px] text-[var(--ui-text-muted)]">
            Drag any corner vertex or edge midpoint to reshape. Hold <strong>Alt + Click</strong> a vertex to delete it.
          </div>
        )}

        <button
          type="button"
          disabled={!!currentLayer?.locked || selectedFeatureCount === 0}
          onClick={onDeleteSelected}
          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-border)] py-1.5 text-xs font-medium text-[var(--ui-danger)] hover:bg-[var(--ui-bg-subtle)] disabled:opacity-40 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Delete Selected Feature(s) ({selectedFeatureCount})
        </button>
      </div>

      {/* Multi-Layer Snapping Settings */}
      <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2">
        <label className="flex items-center justify-between cursor-pointer">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text)]">
            <Magnet className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            Magnetic Multi-Layer Snapping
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
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={snap.snapVertices}
                  onChange={(e) => onChangeSnap({ ...snap, snapVertices: e.target.checked })}
                  className="accent-[var(--ui-accent)]"
                />
                Vertices
              </label>
              <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={snap.snapMidpoints !== false}
                  onChange={(e) => onChangeSnap({ ...snap, snapMidpoints: e.target.checked })}
                  className="accent-[var(--ui-accent)]"
                />
                Midpoints
              </label>
              <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={snap.snapEdges}
                  onChange={(e) => onChangeSnap({ ...snap, snapEdges: e.target.checked })}
                  className="accent-[var(--ui-accent)]"
                />
                Segments
              </label>
              <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={snap.snapAllVisibleLayers !== false}
                  onChange={(e) =>
                    onChangeSnap({ ...snap, snapAllVisibleLayers: e.target.checked })
                  }
                  className="accent-[var(--ui-accent)]"
                />
                All Layers
              </label>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[var(--ui-text-muted)]">Snap Radius</span>
              <input
                type="range"
                min={5}
                max={35}
                value={snap.pixelTolerance}
                onChange={(e) =>
                  onChangeSnap({ ...snap, pixelTolerance: Number(e.target.value) })
                }
                className="flex-1 accent-[var(--ui-accent)]"
              />
              <span className="font-mono-tabular text-[11px] text-[var(--ui-text)]">
                {snap.pixelTolerance}px
              </span>
            </div>
          </>
        )}
      </div>

      {/* QGIS Topology Checker */}
      <div className="space-y-2 pt-2 border-t border-[var(--ui-border)]">
        <button
          type="button"
          onClick={onRunTopologyCheck}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-2 text-xs font-semibold text-[var(--ui-text)] hover:border-[var(--ui-accent)] cursor-pointer"
        >
          <ShieldAlert className="w-4 h-4 text-[var(--ui-warning)]" />
          Validate Layer Topology (Overlaps & Kinks)
        </button>

        {topologyIssues !== null && (
          <div className="rounded-lg border border-[var(--ui-border)] overflow-hidden">
            {topologyIssues.length === 0 ? (
              <div className="p-3 text-xs text-[var(--ui-success)] font-medium">
                Clean topology — 0 self-intersections, slivers, or boundary overlaps found.
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-[var(--ui-border)]">
                {topologyIssues.map((iss) => (
                  <button
                    key={iss.id}
                    type="button"
                    onClick={() => onZoomToCoord3857(iss.coord3857)}
                    className="w-full text-left p-2.5 hover:bg-[var(--ui-bg-subtle)] transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[var(--ui-danger)]">
                      {iss.featureLabel} · {iss.type}
                    </div>
                    <div className="text-[11px] text-[var(--ui-text-muted)]">{iss.description}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
