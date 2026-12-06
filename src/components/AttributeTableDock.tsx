import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Filter,
  Calculator,
  Maximize2,
  Download,
  CheckSquare,
  Square,
  ArrowUpDown,
  Maximize,
  Minimize,
  Shuffle,
} from 'lucide-react';
import type { Feature, Geometry } from 'geojson';
import type { GISLayer } from '../types/gis';
import { evaluateFieldCalcExpression, evaluateSQLFilter } from '../utils/geometryEngine';
import { exportFeaturesOffline } from '../utils/fileParsers';

interface AttributeTableDockProps {
  isOpen: boolean;
  onClose: () => void;
  layers: GISLayer[];
  activeLayerId: string;
  onSelectLayer: (id: string) => void;
  layerFeatures: Array<{ id: string; feature: Feature<Geometry> }>;
  selectedFeatureIds: Set<string>;
  onToggleSelectFeature: (featureId: string) => void;
  onSetSelectedFeatureIds: (ids: Set<string>) => void;
  onZoomToFeature: (layerId: string, featureId: string) => void;
  onZoomToSelected: () => void;
  onUpdateCell: (layerId: string, featureId: string, col: string, val: string | number) => void;
  onBatchCalculateField: (
    layerId: string,
    fieldName: string,
    expression: string,
    onlySelected: boolean
  ) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const ROW_HEIGHT = 34;

export const AttributeTableDock: React.FC<AttributeTableDockProps> = ({
  isOpen,
  onClose,
  layers,
  activeLayerId,
  onSelectLayer,
  layerFeatures,
  selectedFeatureIds,
  onToggleSelectFeature,
  onSetSelectedFeatureIds,
  onZoomToFeature,
  onZoomToSelected,
  onUpdateCell,
  onBatchCalculateField,
  onNotify,
}) => {
  const [sqlFilter, setSqlFilter] = useState('');
  const [appliedSql, setAppliedSql] = useState('');
  const [showCalc, setShowCalc] = useState(false);
  const [calcField, setCalcField] = useState('Area_Cents');
  const [calcExpr, setCalcExpr] = useState('$area_cents');
  const [calcOnlySelected, setCalcOnlySelected] = useState(false);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [measuredHeight, setMeasuredHeight] = useState(260);
  const [tallDock, setTallDock] = useState(false);
  const [editingCell, setEditingCell] = useState<{ id: string; col: string; val: string } | null>(
    null
  );

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !isOpen) return;
    setMeasuredHeight(el.clientHeight || 260);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 40) {
          setMeasuredHeight(entry.contentRect.height);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen, tallDock, showCalc]);

  const columns = useMemo(() => {
    const sample = layerFeatures.slice(0, 160);
    return Array.from(new Set(sample.flatMap((r) => Object.keys(r.feature.properties || {}))));
  }, [layerFeatures]);

  const filteredAndSorted = useMemo(() => {
    let rows = appliedSql.trim()
      ? layerFeatures.filter((r) =>
          evaluateSQLFilter(appliedSql, (r.feature.properties || {}) as Record<string, unknown>)
        )
      : layerFeatures;

    if (sortCol) {
      const col = sortCol;
      rows = [...rows].sort((a, b) => {
        const va = a.feature.properties?.[col];
        const vb = b.feature.properties?.[col];
        const na = Number(va);
        const nb = Number(vb);
        if (!Number.isNaN(na) && !Number.isNaN(nb) && va !== '' && vb !== '') {
          return sortAsc ? na - nb : nb - na;
        }
        return sortAsc
          ? String(va ?? '').localeCompare(String(vb ?? ''))
          : String(vb ?? '').localeCompare(String(va ?? ''));
      });
    }
    return rows;
  }, [layerFeatures, appliedSql, sortCol, sortAsc]);

  if (!isOpen) return null;

  const totalHeight = filteredAndSorted.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 6);
  const endIdx = Math.min(
    filteredAndSorted.length,
    Math.ceil((scrollTop + measuredHeight) / ROW_HEIGHT) + 8
  );
  const visibleRows = filteredAndSorted.slice(startIdx, endIdx);

  const commitInlineEdit = () => {
    if (!editingCell) return;
    const num = Number(editingCell.val);
    const parsed =
      editingCell.val.trim() !== '' && !Number.isNaN(num) ? num : editingCell.val;
    onUpdateCell(activeLayerId, editingCell.id, editingCell.col, parsed);
    setEditingCell(null);
  };

  const handleRunCalc = () => {
    if (!calcField.trim() || !calcExpr.trim()) {
      onNotify('Provide target field name and calculator expression', 'warning');
      return;
    }
    if (layerFeatures[0]) {
      evaluateFieldCalcExpression(calcExpr, layerFeatures[0].feature, 0);
    }
    onBatchCalculateField(activeLayerId, calcField.trim(), calcExpr.trim(), calcOnlySelected);
  };

  const selectFilteredOnMap = () => {
    onSetSelectedFeatureIds(new Set(filteredAndSorted.map((r) => r.id)));
    onNotify(`Selected ${filteredAndSorted.length.toLocaleString()} matching features`, 'info');
  };

  const invertSelection = () => {
    const next = new Set<string>();
    for (const r of filteredAndSorted) {
      if (!selectedFeatureIds.has(r.id)) next.add(r.id);
    }
    onSetSelectedFeatureIds(next);
    onNotify(`Inverted selection (${next.size.toLocaleString()} selected)`, 'info');
  };

  return (
    <section
      className={`fixed inset-x-0 bottom-0 z-[50000] flex flex-col bg-[var(--ui-bg)] border-t border-[var(--ui-border)] shadow-[var(--ui-shadow)] transition-all ${
        tallDock ? 'h-[68vh]' : 'h-[310px] md:h-[295px]'
      }`}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <select
            value={activeLayerId}
            onChange={(e) => onSelectLayer(e.target.value)}
            className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--ui-text)] max-w-[180px]"
          >
            {layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <span className="font-mono-tabular text-[11px] text-[var(--ui-text-muted)] whitespace-nowrap">
            {filteredAndSorted.length.toLocaleString()} / {layerFeatures.length.toLocaleString()}{' '}
            rows · {selectedFeatureIds.size.toLocaleString()} selected
          </span>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setShowCalc((s) => !s)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer ${
              showCalc
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            Field Calculator
          </button>

          <button
            type="button"
            disabled={selectedFeatureIds.size === 0}
            onClick={onZoomToSelected}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            Zoom Selected
          </button>

          <button
            type="button"
            onClick={invertSelection}
            title="Invert selection across current view"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-xs text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] whitespace-nowrap cursor-pointer"
          >
            <Shuffle className="w-3 h-3 text-[var(--ui-accent)]" />
            Invert
          </button>

          <button
            type="button"
            onClick={() => onSetSelectedFeatureIds(new Set())}
            disabled={selectedFeatureIds.size === 0}
            className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            Clear
          </button>

          <button
            type="button"
            onClick={() => {
              const curLayer = layers.find((l) => l.id === activeLayerId);
              exportFeaturesOffline(
                curLayer?.name || 'Table',
                filteredAndSorted.map((r) => r.feature),
                'csv'
              );
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={() => setTallDock((t) => !t)}
            title="Toggle dock height"
            className="p-1.5 rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            {tallDock ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close attribute table"
            className="p-1.5 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* SQL Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-[var(--ui-border)] bg-[var(--ui-bg)] shrink-0">
        <Filter className="w-3.5 h-3.5 text-[var(--ui-accent)] shrink-0" />
        <input
          type="text"
          value={sqlFilter}
          onChange={(e) => setSqlFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setAppliedSql(sqlFilter);
          }}
          placeholder={`SQL WHERE filter, e.g. "LP Extent" > 2.5 AND "Classifica" = 'Dry'`}
          className="flex-1 min-w-[200px] rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1 font-mono-tabular text-xs text-[var(--ui-text)]"
        />
        <button
          type="button"
          onClick={() => setAppliedSql(sqlFilter)}
          className="rounded-md bg-[var(--ui-accent)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] whitespace-nowrap cursor-pointer"
        >
          Filter
        </button>
        {appliedSql && (
          <>
            <button
              type="button"
              onClick={selectFilteredOnMap}
              className="rounded-md border border-[var(--ui-accent)] px-2 py-1 text-xs font-medium text-[var(--ui-accent)] whitespace-nowrap cursor-pointer"
            >
              Select Matches
            </button>
            <button
              type="button"
              onClick={() => {
                setSqlFilter('');
                setAppliedSql('');
              }}
              className="text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] whitespace-nowrap cursor-pointer"
            >
              Reset
            </button>
          </>
        )}
      </div>

      {/* Collapsible QGIS Field Calculator Ribbon */}
      {showCalc && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[var(--ui-border)] bg-[var(--ui-accent-soft)] shrink-0">
          <span className="text-xs font-semibold text-[var(--ui-text)]">Field:</span>
          <input
            type="text"
            value={calcField}
            onChange={(e) => setCalcField(e.target.value)}
            placeholder="New or existing column"
            className="w-36 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 font-mono-tabular text-xs text-[var(--ui-text)]"
          />
          <span className="text-xs font-bold text-[var(--ui-text)]">=</span>
          <input
            type="text"
            value={calcExpr}
            onChange={(e) => setCalcExpr(e.target.value)}
            placeholder="$area_acres, $area_cents, $perimeter, $x, concat(...)"
            className="flex-1 min-w-[180px] rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1 font-mono-tabular text-xs text-[var(--ui-text)]"
          />
          <div className="flex items-center gap-1">
            {['$area_acres', '$area_cents', '$area_guntas', '$perimeter', '$x'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setCalcExpr(preset)}
                className="hidden lg:inline-block rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>
          {selectedFeatureIds.size > 0 && (
            <label className="flex items-center gap-1 text-xs text-[var(--ui-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={calcOnlySelected}
                onChange={(e) => setCalcOnlySelected(e.target.checked)}
                className="accent-[var(--ui-accent)]"
              />
              Selected only
            </label>
          )}
          <button
            type="button"
            onClick={handleRunCalc}
            className="rounded-md bg-[var(--ui-accent)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] whitespace-nowrap cursor-pointer"
          >
            Compute All
          </button>
        </div>
      )}

      {/* Virtualized Data Grid */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-auto relative"
      >
        <div className="min-w-max">
          {/* Sticky Header */}
          <div className="sticky top-0 z-10 flex items-center bg-[var(--ui-bg-subtle)] border-b border-[var(--ui-border)] text-[11px] font-semibold text-[var(--ui-text-muted)] h-[34px]">
            <div className="w-20 px-2 shrink-0 flex items-center gap-1">Sel / Go</div>
            {columns.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => {
                  if (sortCol === col) setSortAsc((a) => !a);
                  else {
                    setSortCol(col);
                    setSortAsc(true);
                  }
                }}
                className="w-36 px-2.5 h-full flex items-center justify-between gap-1 border-l border-[var(--ui-border)] text-left hover:bg-[var(--ui-bg-hover)] text-[var(--ui-text)] truncate cursor-pointer"
              >
                <span className="truncate">{col}</span>
                <ArrowUpDown className="w-3 h-3 opacity-50 shrink-0" />
              </button>
            ))}
          </div>

          {/* Virtualized Rows Container */}
          <div style={{ height: totalHeight, position: 'relative' }}>
            {visibleRows.map((row, localIdx) => {
              const globalIdx = startIdx + localIdx;
              const isSelected = selectedFeatureIds.has(row.id);
              const props = (row.feature.properties || {}) as Record<string, unknown>;

              return (
                <div
                  key={row.id}
                  style={{
                    position: 'absolute',
                    top: globalIdx * ROW_HEIGHT,
                    height: ROW_HEIGHT,
                    left: 0,
                    right: 0,
                  }}
                  className={`flex items-center border-b border-[var(--ui-border-soft)] text-xs ${
                    isSelected
                      ? 'bg-[var(--ui-accent-soft)]'
                      : globalIdx % 2 === 0
                        ? 'bg-[var(--ui-bg)]'
                        : 'bg-[var(--ui-bg-subtle)]/50'
                  } hover:bg-[var(--ui-bg-hover)]`}
                >
                  <div className="w-20 px-2 shrink-0 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleSelectFeature(row.id)}
                      className="text-[var(--ui-accent)] cursor-pointer"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3.5 h-3.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onZoomToFeature(activeLayerId, row.id)}
                      title="Zoom to parcel"
                      className="text-[10px] font-mono-tabular font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
                    >
                      Locate
                    </button>
                  </div>

                  {columns.map((col) => {
                    const val = props[col];
                    const isNum = typeof val === 'number';
                    const isEditing = editingCell?.id === row.id && editingCell.col === col;

                    return (
                      <div
                        key={col}
                        onDoubleClick={() =>
                          setEditingCell({ id: row.id, col, val: String(val ?? '') })
                        }
                        title="Double-click to edit value"
                        className={`w-36 px-2.5 h-full flex items-center border-l border-[var(--ui-border-soft)] truncate ${
                          isNum ? 'font-mono-tabular justify-end' : 'justify-start'
                        } text-[var(--ui-text)]`}
                      >
                        {isEditing ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingCell.val}
                            onChange={(e) =>
                              setEditingCell({ ...editingCell, val: e.target.value })
                            }
                            onBlur={commitInlineEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitInlineEdit();
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            className="w-full rounded border border-[var(--ui-accent)] bg-[var(--ui-bg)] px-1 py-0.5 text-xs text-[var(--ui-text)]"
                          />
                        ) : (
                          <span className="truncate">
                            {val !== undefined && val !== null ? String(val) : ''}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
