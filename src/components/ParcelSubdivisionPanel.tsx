import React, { useEffect, useMemo, useState } from 'react';
import {
  MousePointerClick,
  ArrowLeftRight,
  CheckCircle2,
  Trash2,
  Eye,
  Compass,
  Scissors,
  History,
  Plus,
  X,
  Move,
  Lock,
  Unlock,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Check,
  Crosshair,
} from 'lucide-react';
import type { Feature, Geometry, MultiPolygon, Polygon } from 'geojson';
import type { AreaUnit, SavedSubdivision, SubdivisionPartMeta } from '../types/gis';
import {
  combineParcelsToSingleFeature,
  computeFeaturePlanarMetrics,
  extractOuterRingEdges,
  splitPolygonByStraightLine,
  subdivideByNormalDirection,
  subdivideEqualNParts,
  subdivideFromFixedPoint,
  type EdgeDimension,
  type SubdivisionPreviewResult,
} from '../utils/geometryEngine';
import {
  convertFromSqm,
  convertToSqm,
  formatArea,
  formatBearingDMS,
  formatLength,
} from '../utils/projections';
import { exportFeaturesOffline } from '../utils/fileParsers';

export type SubdivisionMethod =
  | 'parallel-edge'
  | 'fixed-vertex'
  | 'fixed-bearing'
  | 'draw-line'
  | 'equal-parts';

export interface SelectedParcelItem {
  layerId: string;
  featureId: string;
  feature: Feature<Polygon | MultiPolygon>;
}

export interface SubdivisionOverlaySync {
  edges: EdgeDimension[];
  activeEdge4326: [[number, number], [number, number]] | null;
  anchorPoint4326: [number, number] | null;
  showSideDimensions: boolean;
  interactiveHandles: boolean;
  lockTargetArea: boolean;
  targetAreaSqm: number;
  flipSide: boolean;
}

interface ParcelSubdivisionPanelProps {
  selectedParcels: SelectedParcelItem[];
  onStartPickParcel: (append: boolean) => void;
  onRemoveSelectedParcel: (featureId: string) => void;
  onClearSelectedParcels: () => void;
  onStartPickEdge: () => void;
  pickedEdgeIndex: number | null;
  onClearPickedEdge: () => void;
  onStartPickAnchor: () => void;
  pickedAnchor4326: [number, number] | null;
  onClearPickedAnchor: () => void;
  onStartDrawSplitLine: () => void;
  drawnSplitLine4326: [[number, number], [number, number]] | null;
  manualDragPreview: SubdivisionPreviewResult | null;
  onClearManualDragPreview: () => void;
  preview: SubdivisionPreviewResult | null;
  onUpdatePreview: (next: SubdivisionPreviewResult | null) => void;
  onSyncOverlay: (cfg: SubdivisionOverlaySync | null) => void;
  onCommitSubdivision: (
    result: SubdivisionPreviewResult,
    mode: 'new-layer' | 'in-place',
    notes: string,
    unit: AreaUnit,
    methodName: string,
    partsMeta: SubdivisionPartMeta[]
  ) => void;
  savedSplits: SavedSubdivision[];
  onZoomToSavedSplit: (rec: SavedSubdivision) => void;
  onUpdateSavedSplit: (rec: SavedSubdivision) => void;
  onDeleteSavedSplit: (id: string) => void;
  onRequestMinimizeMobile?: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const ParcelSubdivisionPanel: React.FC<ParcelSubdivisionPanelProps> = ({
  selectedParcels,
  onStartPickParcel,
  onRemoveSelectedParcel,
  onClearSelectedParcels,
  onStartPickEdge,
  pickedEdgeIndex,
  onClearPickedEdge,
  onStartPickAnchor,
  pickedAnchor4326,
  onClearPickedAnchor,
  onStartDrawSplitLine,
  drawnSplitLine4326,
  manualDragPreview,
  onClearManualDragPreview,
  preview,
  onUpdatePreview,
  onSyncOverlay,
  onCommitSubdivision,
  savedSplits,
  onZoomToSavedSplit,
  onUpdateSavedSplit,
  onDeleteSavedSplit,
  onRequestMinimizeMobile,
  onNotify,
}) => {
  const [tab, setTab] = useState<'split' | 'saved'>('split');
  const [method, setMethod] = useState<SubdivisionMethod>('parallel-edge');
  const [edgeIndex, setEdgeIndex] = useState(0);
  const [vertexIndex, setVertexIndex] = useState(0);
  const [solutionIndex, setSolutionIndex] = useState(0);
  const [bearingDeg, setBearingDeg] = useState('90');
  const [unit, setUnit] = useState<AreaUnit>('acres');
  const [targetVal, setTargetVal] = useState('1.00');
  const [numEqualParts, setNumEqualParts] = useState(2);
  const [flipSide, setFlipSide] = useState(false);
  const [interactiveHandles, setInteractiveHandles] = useState(true);
  const [lockTargetArea, setLockTargetArea] = useState(true);
  const [showSideDimensions, setShowSideDimensions] = useState(false);
  const [suffixStyle, setSuffixStyle] = useState<'slash' | 'alpha' | 'hyphen'>('slash');
  const [partCustomLabels, setPartCustomLabels] = useState<Record<number, string>>({});
  const [partCustomRemarks, setPartCustomRemarks] = useState<Record<number, string>>({});
  const [commitMode, setCommitMode] = useState<'new-layer' | 'in-place'>('new-layer');
  const [notes, setNotes] = useState('');

  // Saved splits search & inline edit state
  const [savedQuery, setSavedQuery] = useState('');
  const [editingSplitId, setEditingSplitId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const combinedFeature = useMemo(() => {
    if (selectedParcels.length === 0) return null;
    return combineParcelsToSingleFeature(selectedParcels.map((p) => p.feature));
  }, [selectedParcels]);

  const parcelMetrics = useMemo(() => {
    if (!combinedFeature) return null;
    return computeFeaturePlanarMetrics(combinedFeature);
  }, [combinedFeature]);

  const edges = useMemo(() => {
    if (!combinedFeature) return [];
    return extractOuterRingEdges(combinedFeature);
  }, [combinedFeature]);

  const selectionKey = selectedParcels.map((p) => p.featureId).join('|');

  // Reset defaults to 50% area when parcel selection changes
  useEffect(() => {
    if (parcelMetrics && parcelMetrics.areaSqm > 0) {
      const half = convertFromSqm(parcelMetrics.areaSqm * 0.5, unit);
      setTargetVal(half.toFixed(unit === 'acres' || unit === 'hectares' ? 3 : 2));
      setEdgeIndex(0);
      setVertexIndex(0);
      setSolutionIndex(0);
      setPartCustomLabels({});
      setPartCustomRemarks({});
      onClearManualDragPreview();
    }
  }, [selectionKey]);

  // Sync map-picked boundary side
  useEffect(() => {
    if (pickedEdgeIndex !== null && pickedEdgeIndex >= 0 && pickedEdgeIndex < edges.length) {
      setEdgeIndex(pickedEdgeIndex);
      onClearManualDragPreview();
    }
  }, [pickedEdgeIndex, edges.length]);

  const targetSqm = useMemo(() => convertToSqm(Number(targetVal) || 0, unit), [targetVal, unit]);

  // Recompute exact planar UTM preview when formula inputs change (unless overridden by live manual N1/N2 handle drag)
  useEffect(() => {
    if (!combinedFeature || !parcelMetrics) {
      onUpdatePreview(null);
      return;
    }

    if (manualDragPreview) {
      onUpdatePreview(manualDragPreview);
      return;
    }

    const inputGeoms = selectedParcels.map((p) => p.feature);

    if (method === 'draw-line') {
      if (!drawnSplitLine4326) {
        onUpdatePreview(null);
        return;
      }
      const res = splitPolygonByStraightLine(
        inputGeoms,
        drawnSplitLine4326[0],
        drawnSplitLine4326[1],
        flipSide
      );
      onUpdatePreview(res);
      return;
    }

    let normalUnit: [number, number] = [0, 1];
    if (method === 'parallel-edge' || method === 'equal-parts') {
      const ed = edges[edgeIndex] || edges[0];
      if (ed) {
        const dx = ed.p2UTM[0] - ed.p1UTM[0];
        const dy = ed.p2UTM[1] - ed.p1UTM[1];
        const len = Math.max(1e-6, Math.hypot(dx, dy));
        normalUnit = [-dy / len, dx / len];
      }
    } else if (method === 'fixed-bearing') {
      const rad = ((Number(bearingDeg) || 0) * Math.PI) / 180;
      const tx = Math.sin(rad);
      const ty = Math.cos(rad);
      normalUnit = [-ty, tx];
    }

    if (method === 'equal-parts') {
      const res = subdivideEqualNParts(
        inputGeoms,
        normalUnit,
        Math.max(2, Math.min(25, numEqualParts)),
        flipSide
      );
      onUpdatePreview(res);
      return;
    }

    if (targetSqm <= 0.05 || targetSqm >= parcelMetrics.areaSqm - 0.05) {
      onUpdatePreview(null);
      return;
    }

    if (method === 'fixed-vertex') {
      const pivot4326 =
        pickedAnchor4326 || edges[vertexIndex]?.p1_4326 || edges[0]?.p1_4326;
      if (!pivot4326) {
        onUpdatePreview(null);
        return;
      }
      const res = subdivideFromFixedPoint(
        inputGeoms,
        pivot4326,
        targetSqm,
        flipSide,
        solutionIndex
      );
      onUpdatePreview(res);
      return;
    }

    const res = subdivideByNormalDirection(inputGeoms, normalUnit, targetSqm, flipSide);
    onUpdatePreview(res);
  }, [
    combinedFeature,
    parcelMetrics,
    selectedParcels,
    method,
    edgeIndex,
    vertexIndex,
    pickedAnchor4326,
    solutionIndex,
    bearingDeg,
    targetSqm,
    numEqualParts,
    flipSide,
    drawnSplitLine4326,
    manualDragPreview,
    edges,
  ]);

  // Synchronize visual map helpers (green reference side, corner stones, anchor pin, N1/N2 drag handles)
  useEffect(() => {
    if (!combinedFeature || edges.length === 0) {
      onSyncOverlay(null);
      return;
    }
    const activeEd =
      method === 'parallel-edge' || method === 'equal-parts'
        ? edges[edgeIndex] || edges[0]
        : null;
    const anchorPt =
      method === 'fixed-vertex'
        ? pickedAnchor4326 || edges[vertexIndex]?.p1_4326 || null
        : null;

    onSyncOverlay({
      edges,
      activeEdge4326: activeEd ? [activeEd.p1_4326, activeEd.p2_4326] : null,
      anchorPoint4326: anchorPt,
      showSideDimensions,
      interactiveHandles: interactiveHandles && method !== 'equal-parts',
      lockTargetArea,
      targetAreaSqm:
        manualDragPreview && lockTargetArea
          ? manualDragPreview.partAreasSqm[0] || targetSqm
          : targetSqm,
      flipSide,
    });
  }, [
    combinedFeature,
    edges,
    method,
    edgeIndex,
    vertexIndex,
    pickedAnchor4326,
    showSideDimensions,
    interactiveHandles,
    lockTargetArea,
    targetSqm,
    flipSide,
    manualDragPreview,
  ]);

  const lpBase = useMemo(() => {
    if (selectedParcels.length === 0) return 'Plot';
    const labels = selectedParcels.map((p) =>
      String(
        p.feature.properties?.['LP_No.'] ??
          p.feature.properties?.['Old Sy.No.'] ??
          p.feature.properties?.name ??
          'Plot'
      )
    );
    return labels.join('+');
  }, [selectedParcels]);

  const getDefaultPartLabel = (idx: number) => {
    if (suffixStyle === 'alpha') {
      return `${lpBase}${String.fromCharCode(65 + (idx % 26))}`;
    }
    if (suffixStyle === 'hyphen') {
      return `${lpBase}-${idx + 1}`;
    }
    return `${lpBase}/${idx + 1}`;
  };

  const handleCommit = () => {
    if (!preview) return;
    const partsMeta: SubdivisionPartMeta[] = preview.parts.map((_, idx) => ({
      partIndex: idx,
      customLpNo: (partCustomLabels[idx] ?? getDefaultPartLabel(idx)).trim(),
      pattadarName: String(
        selectedParcels[0]?.feature.properties?.['Pattadar N'] ?? ''
      ),
      description: (partCustomRemarks[idx] ?? '').trim(),
      areaSqm: preview.partAreasSqm[idx] || 0,
    }));

    const stampedParts = preview.parts.map((p, idx) => ({
      ...p,
      properties: {
        ...(p.properties || {}),
        'LP_No.': partsMeta[idx].customLpNo,
        ...(partsMeta[idx].description ? { Sub_Note: partsMeta[idx].description } : {}),
      },
    }));

    const finalResult: SubdivisionPreviewResult = {
      ...preview,
      parts: stampedParts,
    };

    const effectiveMode = selectedParcels.length > 1 ? commitMode : commitMode;
    onCommitSubdivision(finalResult, effectiveMode, notes, unit, method, partsMeta);
    onNotify(
      `Subdivided LP ${lpBase} into ${finalResult.parts.length} exact survey plots`,
      'success'
    );
  };

  const filteredSavedSplits = useMemo(() => {
    const q = savedQuery.trim().toLowerCase();
    if (!q) return savedSplits;
    return savedSplits.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.parentLpm.toLowerCase().includes(q) ||
        (s.notes || '').toLowerCase().includes(q)
    );
  }, [savedSplits, savedQuery]);

  return (
    <div className="space-y-4">
      {/* Mode Switcher */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)]">
        <button
          type="button"
          onClick={() => setTab('split')}
          className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            tab === 'split'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)]'
          }`}
        >
          <Scissors className="w-3.5 h-3.5" />
          Exact Area Split
        </button>
        <button
          type="button"
          onClick={() => setTab('saved')}
          className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            tab === 'saved'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)]'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Saved Splits ({savedSplits.length})
        </button>
      </div>

      {tab === 'saved' ? (
        <div className="space-y-3">
          {savedSplits.length > 0 && (
            <input
              type="text"
              value={savedQuery}
              onChange={(e) => setSavedQuery(e.target.value)}
              placeholder="Filter saved splits by LP No, title, or notes..."
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-xs text-[var(--ui-text)]"
            />
          )}

          {filteredSavedSplits.length === 0 ? (
            <div className="rounded-lg border border-[var(--ui-border)] p-6 text-center text-xs text-[var(--ui-text-muted)]">
              No saved parcel subdivisions match. Split a parcel and apply to store it offline.
            </div>
          ) : (
            <div className="divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
              {filteredSavedSplits.map((s) => {
                const isEditing = editingSplitId === s.id;
                return (
                  <div key={s.id} className="p-3 space-y-1.5">
                    {isEditing ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="w-full rounded border border-[var(--ui-accent)] bg-[var(--ui-bg)] px-2 py-1 text-xs font-semibold text-[var(--ui-text)]"
                        />
                        <input
                          type="text"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Surveyor remarks..."
                          className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-xs text-[var(--ui-text)]"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingSplitId(null)}
                            className="px-2 py-1 text-xs text-[var(--ui-text-muted)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateSavedSplit({
                                ...s,
                                title: editTitle.trim() || s.title,
                                notes: editNotes,
                              });
                              setEditingSplitId(null);
                            }}
                            className="inline-flex items-center gap-1 rounded bg-[var(--ui-accent)] px-2.5 py-1 text-xs font-semibold text-white cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--ui-text)] truncate">
                            {s.title}
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onZoomToSavedSplit(s)}
                              className="p-1.5 text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] rounded cursor-pointer"
                              title="Zoom to subdivision"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSplitId(s.id);
                                setEditTitle(s.title);
                                setEditNotes(s.notes || '');
                              }}
                              className="p-1.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] rounded cursor-pointer"
                              title="Edit title & notes"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportFeaturesOffline(
                                  `Subdivision_LP_${s.parentLpm}`,
                                  s.partsGeoJSON.features as Feature<Geometry>[],
                                  'geojson-32643'
                                )
                              }
                              className="p-1.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] rounded cursor-pointer"
                              title="Export UTM GeoJSON"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteSavedSplit(s.id)}
                              className="p-1.5 text-[var(--ui-danger)] hover:bg-[var(--ui-bg-hover)] rounded cursor-pointer"
                              title="Delete record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="font-mono-tabular text-[11px] text-[var(--ui-text-muted)]">
                          LP {s.parentLpm} · {s.partsGeoJSON.features.length} parts ·{' '}
                          {formatArea(s.totalAreaSqm, s.unit)} ·{' '}
                          <button
                            type="button"
                            onClick={() =>
                              exportFeaturesOffline(
                                `Subdivision_LP_${s.parentLpm}`,
                                s.partsGeoJSON.features as Feature<Geometry>[],
                                'dxf'
                              )
                            }
                            className="text-[var(--ui-accent)] hover:underline cursor-pointer"
                          >
                            Export DXF
                          </button>
                        </div>
                        {s.notes && (
                          <p className="text-[11px] text-[var(--ui-text-muted)]">{s.notes}</p>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Step 1: Select Single or Multiple Parcels */}
          <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ui-text)]">
                1. Target Parcel(s) ({selectedParcels.length})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onStartPickParcel(false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--ui-accent)] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer"
                >
                  <MousePointerClick className="w-3.5 h-3.5" />
                  {selectedParcels.length > 0 ? 'Pick New' : 'Pick Parcel'}
                </button>
                {selectedParcels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onStartPickParcel(true)}
                    title="Add adjacent parcel for multi-polygon combined subdivision"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-bg)] px-2 py-1.5 text-xs font-semibold text-[var(--ui-accent)] hover:bg-[var(--ui-accent-soft)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                )}
              </div>
            </div>

            {selectedParcels.length > 0 && parcelMetrics ? (
              <div className="pt-2 border-t border-[var(--ui-border)] space-y-2">
                {/* Multi-parcel list */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedParcels.map((sp) => {
                    const idTxt = String(
                      sp.feature.properties?.['LP_No.'] ??
                        sp.feature.properties?.['Old Sy.No.'] ??
                        sp.featureId
                    );
                    return (
                      <span
                        key={sp.featureId}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-[var(--ui-text)]"
                      >
                        LP {idTxt}
                        {selectedParcels.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onRemoveSelectedParcel(sp.featureId)}
                            className="text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    );
                  })}
                  {selectedParcels.length > 1 && (
                    <button
                      type="button"
                      onClick={onClearSelectedParcels}
                      className="text-[11px] text-[var(--ui-danger)] hover:underline ml-1 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="space-y-1 font-mono-tabular text-xs">
                  <div className="flex justify-between">
                    <span className="text-[var(--ui-text-muted)]">Combined UTM Area:</span>
                    <strong className="text-[var(--ui-accent)]">
                      {formatArea(parcelMetrics.areaSqm, 'acres')} ({parcelMetrics.areaSqm.toFixed(1)} m²)
                    </strong>
                  </div>
                  <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                    <span>{formatArea(parcelMetrics.areaSqm, 'cents')}</span>
                    <span>·</span>
                    <span>{formatArea(parcelMetrics.areaSqm, 'guntas')}</span>
                    <span>·</span>
                    <span>{edges.length} outer sides</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-[var(--ui-text-muted)]">
                Tap <strong>Pick Parcel</strong> (and <strong>+ Add</strong> for multi-polygon blocks) to begin exact EPSG:32643 planar subdivision.
              </div>
            )}
          </div>

          {selectedParcels.length > 0 && parcelMetrics && (
            <>
              {/* Step 2: Subdivision Method */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[var(--ui-text)]">
                  2. Split Geometry Method
                </span>
                <select
                  value={method}
                  onChange={(e) => {
                    setMethod(e.target.value as SubdivisionMethod);
                    onClearManualDragPreview();
                  }}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs font-medium text-[var(--ui-text)]"
                >
                  <option value="parallel-edge">Parallel to Selected Boundary Side</option>
                  <option value="fixed-vertex">Ray Through Corner / Picked Anchor Point</option>
                  <option value="fixed-bearing">Fixed Survey Azimuth / Bearing (°)</option>
                  <option value="equal-parts">Equal Multi-Part Division (N Plots)</option>
                  <option value="draw-line">Draw Straight 2-Node Split Line on Map</option>
                </select>

                {(method === 'parallel-edge' || method === 'equal-parts') && edges.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--ui-text-muted)]">
                        Reference Boundary Side (Green on Map)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClearPickedEdge();
                          onStartPickEdge();
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
                      >
                        <MousePointerClick className="w-3 h-3" />
                        Pick Side on Map
                      </button>
                    </div>
                    <select
                      value={edgeIndex}
                      onChange={(e) => {
                        setEdgeIndex(Number(e.target.value));
                        onClearManualDragPreview();
                      }}
                      className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                    >
                      {edges.map((ed) => (
                        <option key={ed.index} value={ed.index}>
                          Side {ed.fromLabel}→{ed.toLabel} · {ed.lengthM.toFixed(2)}m ·{' '}
                          {formatBearingDMS(ed.bearingDeg)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {method === 'fixed-vertex' && edges.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--ui-text-muted)]">
                        Fixed Ray Anchor Point
                      </span>
                      <div className="flex items-center gap-2">
                        {pickedAnchor4326 && (
                          <button
                            type="button"
                            onClick={() => {
                              onClearPickedAnchor();
                              onClearManualDragPreview();
                            }}
                            className="text-[11px] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                          >
                            Use Corner
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onStartPickAnchor}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
                        >
                          <Crosshair className="w-3 h-3" />
                          Pick Point on Map
                        </button>
                      </div>
                    </div>

                    {pickedAnchor4326 ? (
                      <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2.5 py-1.5 font-mono-tabular text-[11px] text-[var(--ui-text)] flex items-center justify-between">
                        <span>
                          Custom Anchor: {pickedAnchor4326[1].toFixed(6)}°N,{' '}
                          {pickedAnchor4326[0].toFixed(6)}°E
                        </span>
                      </div>
                    ) : (
                      <select
                        value={vertexIndex}
                        onChange={(e) => {
                          setVertexIndex(Number(e.target.value));
                          setSolutionIndex(0);
                          onClearManualDragPreview();
                        }}
                        className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                      >
                        {edges.map((ed) => (
                          <option key={ed.index} value={ed.index}>
                            Corner {ed.fromLabel} ({ed.p1UTM[0].toFixed(1)}E, {ed.p1UTM[1].toFixed(1)}N)
                          </option>
                        ))}
                      </select>
                    )}

                    {preview && preview.candidateCount > 1 && !manualDragPreview && (
                      <div className="flex items-center justify-between rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1 text-xs">
                        <span className="text-[var(--ui-text-muted)]">
                          Valid Ray Solutions ({preview.candidateCount}):
                        </span>
                        <div className="flex items-center gap-1 font-mono-tabular">
                          <button
                            type="button"
                            onClick={() =>
                              setSolutionIndex(
                                (s) => (s - 1 + preview.candidateCount) % preview.candidateCount
                              )
                            }
                            className="p-0.5 hover:text-[var(--ui-accent)] cursor-pointer"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-semibold text-[var(--ui-text)]">
                            {(solutionIndex % preview.candidateCount) + 1}/{preview.candidateCount}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSolutionIndex((s) => (s + 1) % preview.candidateCount)
                            }
                            className="p-0.5 hover:text-[var(--ui-accent)] cursor-pointer"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {method === 'fixed-bearing' && (
                  <div>
                    <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">
                      Split Line Whole-Circle Bearing (0° = N, 90° = E)
                    </span>
                    <div className="flex items-center gap-2">
                      <Compass className="w-4 h-4 text-[var(--ui-accent)]" />
                      <input
                        type="number"
                        min={0}
                        max={360}
                        step="0.5"
                        value={bearingDeg}
                        onChange={(e) => {
                          setBearingDeg(e.target.value);
                          onClearManualDragPreview();
                        }}
                        className="flex-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                      />
                    </div>
                  </div>
                )}

                {method === 'draw-line' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearManualDragPreview();
                      onStartDrawSplitLine();
                    }}
                    className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] py-2 text-xs font-semibold text-[var(--ui-accent)] cursor-pointer"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    {drawnSplitLine4326
                      ? 'Redraw Cut Line Across Parcel'
                      : 'Draw Cut Line Across Parcel'}
                  </button>
                )}
              </div>

              {/* Step 3: Target Extent or Number of Parts */}
              {method === 'equal-parts' ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-[var(--ui-text)]">
                      3. Number of Equal Sub-Divisions
                    </span>
                    <span className="font-mono-tabular font-bold text-[var(--ui-accent)]">
                      {numEqualParts} Plots
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={15}
                    value={numEqualParts}
                    onChange={(e) => {
                      setNumEqualParts(Number(e.target.value));
                      onClearManualDragPreview();
                    }}
                    className="w-full accent-[var(--ui-accent)]"
                  />
                </div>
              ) : (
                method !== 'draw-line' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--ui-text)]">
                        3. Exact Part-1 Target Area
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setFlipSide((f) => !f);
                          onClearManualDragPreview();
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ui-accent)] hover:underline cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        Flip Side
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="any"
                        min={0.001}
                        value={targetVal}
                        onChange={(e) => {
                          setTargetVal(e.target.value);
                          onClearManualDragPreview();
                        }}
                        className="flex-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
                      />
                      <select
                        value={unit}
                        onChange={(e) => {
                          const nextU = e.target.value as AreaUnit;
                          const curSqm = convertToSqm(Number(targetVal) || 0, unit);
                          setUnit(nextU);
                          setTargetVal(
                            convertFromSqm(curSqm, nextU).toFixed(
                              nextU === 'acres' || nextU === 'hectares' ? 3 : 2
                            )
                          );
                        }}
                        className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--ui-text)]"
                      >
                        <option value="acres">Acres</option>
                        <option value="cents">Cents</option>
                        <option value="guntas">Guntas</option>
                        <option value="hectares">Hectares</option>
                        <option value="sqm">Sq.m</option>
                        <option value="sqft">Sq.ft</option>
                      </select>
                    </div>

                    {/* Quick Fractional Presets */}
                    <div className="grid grid-cols-4 gap-1.5">
                      {[0.25, 1 / 3, 0.5, 0.75].map((ratio) => (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => {
                            const v = convertFromSqm(parcelMetrics.areaSqm * ratio, unit);
                            setTargetVal(
                              v.toFixed(unit === 'acres' || unit === 'hectares' ? 3 : 2)
                            );
                            onClearManualDragPreview();
                          }}
                          className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-1 font-mono-tabular text-[11px] font-medium text-[var(--ui-text)] hover:border-[var(--ui-accent)] cursor-pointer"
                        >
                          {ratio === 1 / 3 ? '1/3' : `${Math.round(ratio * 100)}%`}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}

              {/* Interactive Map Split-Line Dragging & Dimension Toggles */}
              {method !== 'equal-parts' && preview && (
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={interactiveHandles}
                        onChange={(e) => setInteractiveHandles(e.target.checked)}
                        className="w-4 h-4 accent-[var(--ui-accent)]"
                      />
                      <Move className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
                      Drag Split Nodes (N1/N2) on Map
                    </label>

                    {interactiveHandles && (
                      <button
                        type="button"
                        onClick={() => setLockTargetArea((l) => !l)}
                        title={
                          lockTargetArea
                            ? 'Target area stays locked while dragging N1/N2'
                            : 'Free straight line cut when dragging N1/N2'
                        }
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border cursor-pointer ${
                          lockTargetArea
                            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
                            : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text-muted)]'
                        }`}
                      >
                        {lockTargetArea ? (
                          <>
                            <Lock className="w-3 h-3" /> Area Locked
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3 h-3" /> Free Cut
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[11px]">
                    <label className="flex items-center gap-1.5 text-[var(--ui-text-muted)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showSideDimensions}
                        onChange={(e) => setShowSideDimensions(e.target.checked)}
                        className="accent-[var(--ui-accent)]"
                      />
                      Show Sub-Plot Side Lengths on Map
                    </label>

                    {manualDragPreview ? (
                      <button
                        type="button"
                        onClick={onClearManualDragPreview}
                        className="text-[var(--ui-accent)] font-medium hover:underline cursor-pointer"
                      >
                        Reset Dragged Line
                      </button>
                    ) : (
                      onRequestMinimizeMobile && (
                        <button
                          type="button"
                          onClick={onRequestMinimizeMobile}
                          className="md:hidden text-[var(--ui-accent)] font-medium hover:underline cursor-pointer"
                        >
                          Minimize Sheet to Drag
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}

              {/* Live Preview Summary + Editable Part IDs */}
              {preview && (
                <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--ui-text)]">
                      Live UTM Subdivision Preview
                    </span>
                    <select
                      value={suffixStyle}
                      onChange={(e) => {
                        setSuffixStyle(e.target.value as 'slash' | 'alpha' | 'hyphen');
                        setPartCustomLabels({});
                      }}
                      title="Sub-division numbering format"
                      className="rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-1.5 py-0.5 text-[10px] font-mono-tabular text-[var(--ui-text)]"
                    >
                      <option value="slash">/1, /2</option>
                      <option value="alpha">A, B</option>
                      <option value="hyphen">-1, -2</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    {preview.partAreasSqm.map((a, idx) => {
                      const lbl = partCustomLabels[idx] ?? getDefaultPartLabel(idx);
                      return (
                        <div
                          key={idx}
                          className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] p-2 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={lbl}
                              onChange={(e) =>
                                setPartCustomLabels((prev) => ({
                                  ...prev,
                                  [idx]: e.target.value,
                                }))
                              }
                              className="w-28 rounded border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 font-mono-tabular text-xs font-bold text-[var(--ui-text)]"
                            />
                            <strong className="font-mono-tabular text-xs text-[var(--ui-accent)]">
                              {formatArea(a, unit)} ({a.toFixed(1)} m²)
                            </strong>
                          </div>
                          <input
                            type="text"
                            value={partCustomRemarks[idx] ?? ''}
                            onChange={(e) =>
                              setPartCustomRemarks((prev) => ({
                                ...prev,
                                [idx]: e.target.value,
                              }))
                            }
                            placeholder={`Part ${idx + 1} Pattadar / buyer note (optional)...`}
                            className="w-full rounded border border-[var(--ui-border-soft)] bg-transparent px-1.5 py-0.5 text-[11px] text-[var(--ui-text)]"
                          />
                        </div>
                      );
                    })}

                    {preview.splitLineLengthsM[0] !== undefined && (
                      <div className="pt-1 flex justify-between font-mono-tabular text-[11px] text-[var(--ui-text-muted)]">
                        <span>
                          Cut: {formatLength(preview.splitLineLengthsM[0], 'm')} (
                          {formatLength(preview.splitLineLengthsM[0], 'links')})
                        </span>
                        <span>Brg: {formatBearingDMS(preview.splitLineBearingsDeg[0] || 0)}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setCommitMode('new-layer')}
                      className={`py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                        commitMode === 'new-layer'
                          ? 'border-[var(--ui-accent)] bg-[var(--ui-bg)] text-[var(--ui-accent)]'
                          : 'border-[var(--ui-border)] text-[var(--ui-text-muted)]'
                      }`}
                    >
                      Save to Result Layer
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommitMode('in-place')}
                      className={`py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                        commitMode === 'in-place'
                          ? 'border-[var(--ui-accent)] bg-[var(--ui-bg)] text-[var(--ui-accent)]'
                          : 'border-[var(--ui-border)] text-[var(--ui-text-muted)]'
                      }`}
                    >
                      Split Parcel(s) In-Place
                    </button>
                  </div>

                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Overall subdivision remarks..."
                    className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
                  />

                  <button
                    type="button"
                    onClick={handleCommit}
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-success)] py-2 text-xs font-semibold text-white hover:opacity-95 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Apply & Save Subdivision
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
