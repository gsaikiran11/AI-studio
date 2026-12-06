import React from 'react';
import type { Feature, Geometry } from 'geojson';
import type {
  CategoryStyleRule,
  GISLayer,
  GraduatedBreakRule,
  LayerSymbology,
  SymbologyMode,
} from '../types/gis';
import { CATEGORIZED_PALETTE, COLOR_RAMPS } from '../utils/olStyleFactory';

interface SymbologyPanelProps {
  layers: GISLayer[];
  activeLayerId: string;
  onSelectLayer: (id: string) => void;
  getLayerFeatures: (id: string) => Feature<Geometry>[];
  onUpdateSymbology: (layerId: string, symbology: LayerSymbology) => void;
}

export const SymbologyPanel: React.FC<SymbologyPanelProps> = ({
  layers,
  activeLayerId,
  onSelectLayer,
  getLayerFeatures,
  onUpdateSymbology,
}) => {
  const layer = layers.find((l) => l.id === activeLayerId) || layers[0];
  if (!layer) {
    return (
      <div className="text-xs text-[var(--ui-text-muted)]">
        No vector layers available to style.
      </div>
    );
  }

  const sym = layer.symbology;
  const sampleFeatures = getLayerFeatures(layer.id).slice(0, 500);
  const allFields = Array.from(
    new Set(sampleFeatures.flatMap((f) => Object.keys(f.properties || {})))
  );
  const numericFields = allFields.filter((field) =>
    sampleFeatures.some((f) => {
      const v = f.properties?.[field];
      return v !== null && v !== '' && !Number.isNaN(Number(v));
    })
  );

  const patch = (partial: Partial<LayerSymbology>) => {
    onUpdateSymbology(layer.id, { ...sym, ...partial });
  };

  const generateCategories = (field: string) => {
    const feats = getLayerFeatures(layer.id);
    const uniqueVals = Array.from(
      new Set(feats.map((f) => String(f.properties?.[field] ?? '')).filter(Boolean))
    ).slice(0, 20);
    const categories: CategoryStyleRule[] = uniqueVals.map((val, idx) => {
      const color = CATEGORIZED_PALETTE[idx % CATEGORIZED_PALETTE.length];
      return { value: val, fillColor: color, strokeColor: color, label: val };
    });
    patch({
      mode: 'categorized',
      attributeField: field,
      categories,
      fillOpacity: Math.max(0.35, sym.fillOpacity),
    });
  };

  const generateGraduatedBreaks = (
    field: string,
    rampName: NonNullable<LayerSymbology['colorRamp']> = sym.colorRamp || 'blues'
  ) => {
    const feats = getLayerFeatures(layer.id);
    const vals = feats
      .map((f) => Number(f.properties?.[field]))
      .filter((v) => !Number.isNaN(v))
      .sort((a, b) => a - b);

    if (vals.length === 0) return;
    const colors = COLOR_RAMPS[rampName];
    const classes = colors.length;
    const breaks: GraduatedBreakRule[] = [];

    for (let i = 0; i < classes; i++) {
      const minIdx = Math.floor((i / classes) * vals.length);
      const maxIdx = Math.min(vals.length - 1, Math.floor(((i + 1) / classes) * vals.length));
      const min = vals[minIdx];
      const max = i === classes - 1 ? vals[vals.length - 1] : vals[maxIdx];
      breaks.push({
        min,
        max,
        fillColor: colors[i],
        label: `${min.toFixed(2)} – ${max.toFixed(2)}`,
      });
    }
    patch({
      mode: 'graduated',
      attributeField: field,
      colorRamp: rampName,
      graduatedBreaks: breaks,
      fillOpacity: Math.max(0.45, sym.fillOpacity),
    });
  };

  const handleModeChange = (mode: SymbologyMode) => {
    if (mode === 'single') {
      patch({ mode: 'single' });
    } else if (mode === 'categorized') {
      const defaultField =
        allFields.find((f) => ['Nature', 'Classifica', 'Sub Nature'].includes(f)) ||
        allFields[0] ||
        '';
      if (defaultField) generateCategories(defaultField);
      else patch({ mode: 'categorized' });
    } else {
      const defaultNum =
        numericFields.find((f) => ['LP Extent', 'Area_Sqm'].includes(f)) || numericFields[0] || '';
      if (defaultNum) generateGraduatedBreaks(defaultNum);
      else patch({ mode: 'graduated' });
    }
  };

  return (
    <div className="space-y-4">
      {/* Target Layer Selector */}
      <div>
        <label className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
          Target Layer
        </label>
        <select
          value={layer.id}
          onChange={(e) => onSelectLayer(e.target.value)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs font-medium text-[var(--ui-text)]"
        >
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.featureCount.toLocaleString()})
            </option>
          ))}
        </select>
      </div>

      {/* QGIS Renderer Mode */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)]">
        {(['single', 'categorized', 'graduated'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => handleModeChange(m)}
            className={`py-1.5 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
              sym.mode === m
                ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      {/* Stroke & Fill Controls */}
      <div className="space-y-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">
              Boundary Stroke
            </span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={sym.strokeColor}
                onChange={(e) => patch({ strokeColor: e.target.value })}
                className="w-8 h-8 rounded border border-[var(--ui-border)] cursor-pointer bg-transparent"
              />
              <span className="font-mono-tabular text-xs text-[var(--ui-text)]">
                {sym.strokeColor}
              </span>
            </div>
          </div>

          {sym.mode === 'single' && (
            <div>
              <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">
                Polygon Fill
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={sym.fillColor}
                  onChange={(e) => patch({ fillColor: e.target.value })}
                  className="w-8 h-8 rounded border border-[var(--ui-border)] cursor-pointer bg-transparent"
                />
                <span className="font-mono-tabular text-xs text-[var(--ui-text)]">
                  {sym.fillColor}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
              <span>Stroke Width</span>
              <span className="font-mono-tabular text-[var(--ui-text)]">{sym.strokeWidth}px</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={5}
              step={0.25}
              value={sym.strokeWidth}
              onChange={(e) => patch({ strokeWidth: Number(e.target.value) })}
              className="w-full mt-1 accent-[var(--ui-accent)]"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
              <span>Fill Opacity</span>
              <span className="font-mono-tabular text-[var(--ui-text)]">
                {Math.round(sym.fillOpacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={0.9}
              step={0.05}
              value={sym.fillOpacity}
              onChange={(e) => patch({ fillOpacity: Number(e.target.value) })}
              className="w-full mt-1 accent-[var(--ui-accent)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 items-center">
          <div>
            <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">Dash Pattern</span>
            <select
              value={sym.lineDash}
              onChange={(e) => patch({ lineDash: e.target.value as LayerSymbology['lineDash'] })}
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
            >
              <option value="solid">Solid Line</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
              <option value="dashdot">Survey Centerline</option>
            </select>
          </div>

          <label className="flex items-center gap-2 pt-4 cursor-pointer">
            <input
              type="checkbox"
              checked={sym.showVertices}
              onChange={(e) => patch({ showVertices: e.target.checked })}
              className="w-4 h-4 accent-[var(--ui-accent)]"
            />
            <span className="text-xs font-medium text-[var(--ui-text)]">Show Corner Nodes</span>
          </label>
        </div>
      </div>

      {/* Categorized Classification Rules */}
      {sym.mode === 'categorized' && (
        <div className="space-y-2.5">
          <div>
            <span className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
              Classify by Attribute Column
            </span>
            <select
              value={sym.attributeField || ''}
              onChange={(e) => generateCategories(e.target.value)}
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
            >
              {allFields.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
            {(sym.categories || []).map((cat, idx) => (
              <div key={cat.value} className="flex items-center justify-between px-3 py-1.5 text-xs">
                <span className="truncate text-[var(--ui-text)]">{cat.value}</span>
                <input
                  type="color"
                  value={cat.fillColor}
                  onChange={(e) => {
                    const updated = [...(sym.categories || [])];
                    updated[idx] = {
                      ...cat,
                      fillColor: e.target.value,
                      strokeColor: e.target.value,
                    };
                    patch({ categories: updated });
                  }}
                  className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Graduated Choropleth Rules */}
      {sym.mode === 'graduated' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
                Numeric Field
              </span>
              <select
                value={sym.attributeField || ''}
                onChange={(e) => generateGraduatedBreaks(e.target.value, sym.colorRamp || 'blues')}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
              >
                {numericFields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
                Color Ramp
              </span>
              <select
                value={sym.colorRamp || 'blues'}
                onChange={(e) =>
                  sym.attributeField &&
                  generateGraduatedBreaks(
                    sym.attributeField,
                    e.target.value as NonNullable<LayerSymbology['colorRamp']>
                  )
                }
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
              >
                <option value="blues">Survey Blues</option>
                <option value="greens">Cadastral Greens</option>
                <option value="viridis">Viridis Scientific</option>
                <option value="warm">Thermal Amber-Red</option>
                <option value="spectral">Spectral Diverging</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
            {(sym.graduatedBreaks || []).map((b, i) => (
              <div
                key={i}
                className="flex items-center justify-between px-3 py-1.5 font-mono-tabular text-xs"
              >
                <span className="text-[var(--ui-text)]">{b.label}</span>
                <span
                  className="w-5 h-4 rounded border border-[var(--ui-border)]"
                  style={{ backgroundColor: b.fillColor }}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dynamic Labels Configuration */}
      <div className="space-y-2.5 pt-3 border-t border-[var(--ui-border)]">
        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-xs font-semibold text-[var(--ui-text)]">Dynamic Parcel Labels</span>
          <input
            type="checkbox"
            checked={sym.showLabels}
            onChange={(e) => patch({ showLabels: e.target.checked })}
            className="w-4 h-4 accent-[var(--ui-accent)]"
          />
        </label>

        {sym.showLabels && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">
                  Primary Field
                </span>
                <select
                  value={sym.labelField}
                  onChange={(e) => patch({ labelField: e.target.value })}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1.5 text-xs text-[var(--ui-text)]"
                >
                  {allFields.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">
                  2nd Line Field
                </span>
                <select
                  value={sym.labelSecondField || ''}
                  onChange={(e) => patch({ labelSecondField: e.target.value || undefined })}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1.5 text-xs text-[var(--ui-text)]"
                >
                  <option value="">None</option>
                  {allFields.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 items-end">
              <div>
                <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                  <span>Min Zoom</span>
                  <span className="font-mono-tabular text-[var(--ui-text)]">
                    Z{sym.labelMinZoom.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={19}
                  step={0.5}
                  value={sym.labelMinZoom}
                  onChange={(e) => patch({ labelMinZoom: Number(e.target.value) })}
                  className="w-full mt-1 accent-[var(--ui-accent)]"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                  <span>Size</span>
                  <span className="font-mono-tabular text-[var(--ui-text)]">{sym.labelSize}px</span>
                </div>
                <input
                  type="range"
                  min={9}
                  max={18}
                  step={1}
                  value={sym.labelSize}
                  onChange={(e) => patch({ labelSize: Number(e.target.value) })}
                  className="w-full mt-1 accent-[var(--ui-accent)]"
                />
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <span className="text-[11px] text-[var(--ui-text-muted)]">Color</span>
                <input
                  type="color"
                  value={sym.labelColor || '#0f172a'}
                  onChange={(e) => patch({ labelColor: e.target.value })}
                  className="w-7 h-7 rounded border border-[var(--ui-border)] cursor-pointer bg-transparent"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
