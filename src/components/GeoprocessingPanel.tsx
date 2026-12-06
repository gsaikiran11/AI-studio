import React, { useState } from 'react';
import { Play } from 'lucide-react';
import type { Feature, Geometry } from 'geojson';
import type { GISLayer } from '../types/gis';
import { executeGeoprocessing, type GeoprocessOp } from '../utils/geometryEngine';

interface GeoprocessingPanelProps {
  layers: GISLayer[];
  activeLayerId: string;
  selectedFeatureIds: Set<string>;
  getLayerFeatures: (layerId: string, onlySelected?: boolean) => Feature<Geometry>[];
  onAddProcessedLayer: (name: string, features: Feature<Geometry>[]) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const OPERATIONS: Array<{ id: GeoprocessOp; label: string; needsOverlay: boolean; desc: string }> = [
  { id: 'buffer', label: 'Buffer Zone', needsOverlay: false, desc: 'Expand or contract features by exact meter radius' },
  { id: 'dissolve', label: 'Dissolve by Attribute', needsOverlay: false, desc: 'Merge adjacent parcels sharing a field value' },
  { id: 'clip', label: 'Clip Vector Layer', needsOverlay: true, desc: 'Cut input features inside overlay boundary' },
  { id: 'intersect', label: 'Spatial Intersection', needsOverlay: true, desc: 'Compute overlapping areas & combine attributes' },
  { id: 'difference', label: 'Difference (Erase)', needsOverlay: true, desc: 'Subtract overlay polygons from input layer' },
  { id: 'union', label: 'Polygon Union', needsOverlay: false, desc: 'Combine input features into unified geometry' },
  { id: 'centroids', label: 'Parcel Centroids', needsOverlay: false, desc: 'Generate center points preserving attributes' },
  { id: 'voronoi', label: 'Voronoi Polygons', needsOverlay: false, desc: 'Build Thiessen proximity polygons around features' },
  { id: 'convex-hull', label: 'Convex Hulls', needsOverlay: false, desc: 'Minimum bounding convex envelope per feature' },
  { id: 'simplify', label: 'Simplify Vertices', needsOverlay: false, desc: 'Reduce dense vertices using Douglas-Peucker' },
];

export const GeoprocessingPanel: React.FC<GeoprocessingPanelProps> = ({
  layers,
  activeLayerId,
  selectedFeatureIds,
  getLayerFeatures,
  onAddProcessedLayer,
  onNotify,
}) => {
  const [op, setOp] = useState<GeoprocessOp>('buffer');
  const [inputLayerId, setInputLayerId] = useState(activeLayerId || layers[0]?.id || '');
  const [overlayLayerId, setOverlayLayerId] = useState(layers[1]?.id || layers[0]?.id || '');
  const [onlySelected, setOnlySelected] = useState(false);
  const [distanceMeters, setDistanceMeters] = useState('15');
  const [simplifyMeters, setSimplifyMeters] = useState('1.5');
  const [dissolveField, setDissolveField] = useState('Nature');
  const [outputName, setOutputName] = useState('');

  const currentOpMeta = OPERATIONS.find((o) => o.id === op) || OPERATIONS[0];
  const sampleFeats = getLayerFeatures(inputLayerId, false).slice(0, 150);
  const fields = Array.from(new Set(sampleFeats.flatMap((f) => Object.keys(f.properties || {}))));

  const handleRun = () => {
    const inFeats = getLayerFeatures(inputLayerId, onlySelected);
    if (inFeats.length === 0) {
      onNotify('Input layer has no features to process', 'warning');
      return;
    }
    const ovFeats = currentOpMeta.needsOverlay ? getLayerFeatures(overlayLayerId, false) : [];
    if (currentOpMeta.needsOverlay && ovFeats.length === 0) {
      onNotify('Select a valid overlay layer with polygon features', 'warning');
      return;
    }

    const fc = executeGeoprocessing(
      op,
      inFeats,
      {
        distanceMeters: Number(distanceMeters) || 15,
        dissolveField,
        simplifyToleranceMeters: Number(simplifyMeters) || 1.5,
      },
      ovFeats
    );

    if (fc.features.length === 0) {
      onNotify('Geoprocessing produced 0 output features (no spatial overlap)', 'warning');
      return;
    }

    const srcLayer = layers.find((l) => l.id === inputLayerId);
    const finalName =
      outputName.trim() || `${srcLayer?.name || 'Layer'} — ${currentOpMeta.label}`;
    onAddProcessedLayer(finalName, fc.features);
    onNotify(`Created "${finalName}" with ${fc.features.length} features`, 'success');
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
          QGIS Processing Algorithm
        </label>
        <select
          value={op}
          onChange={(e) => setOp(e.target.value as GeoprocessOp)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs font-semibold text-[var(--ui-text)]"
        >
          {OPERATIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11px] text-[var(--ui-text-muted)]">{currentOpMeta.desc}</p>
      </div>

      <div className="space-y-2.5">
        <div>
          <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
            Input Vector Layer
          </span>
          <select
            value={inputLayerId}
            onChange={(e) => setInputLayerId(e.target.value)}
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
          >
            {layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.featureCount.toLocaleString()})
              </option>
            ))}
          </select>
        </div>

        {inputLayerId === activeLayerId && selectedFeatureIds.size > 0 && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={onlySelected}
              onChange={(e) => setOnlySelected(e.target.checked)}
              className="w-4 h-4 accent-[var(--ui-accent)]"
            />
            <span className="text-xs text-[var(--ui-text)]">
              Use only selected features ({selectedFeatureIds.size})
            </span>
          </label>
        )}

        {currentOpMeta.needsOverlay && (
          <div>
            <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
              Overlay / Clip Layer
            </span>
            <select
              value={overlayLayerId}
              onChange={(e) => setOverlayLayerId(e.target.value)}
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
            >
              {layers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.featureCount.toLocaleString()})
                </option>
              ))}
            </select>
          </div>
        )}

        {op === 'buffer' && (
          <div>
            <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
              Buffer Distance (Meters, negative for inward setback)
            </span>
            <input
              type="number"
              step="any"
              value={distanceMeters}
              onChange={(e) => setDistanceMeters(e.target.value)}
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
            />
          </div>
        )}

        {op === 'dissolve' && (
          <div>
            <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
              Group & Dissolve By Attribute Field
            </span>
            <select
              value={dissolveField}
              onChange={(e) => setDissolveField(e.target.value)}
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
            >
              <option value="">-- Dissolve All Features Together --</option>
              {fields.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
        )}

        {op === 'simplify' && (
          <div>
            <span className="block text-[11px] font-semibold text-[var(--ui-text)] mb-1">
              Tolerance (Meters)
            </span>
            <input
              type="number"
              step="0.5"
              min={0.1}
              value={simplifyMeters}
              onChange={(e) => setSimplifyMeters(e.target.value)}
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
            />
          </div>
        )}

        <div>
          <span className="block text-[11px] text-[var(--ui-text-muted)] mb-1">
            Output Layer Name (optional)
          </span>
          <input
            type="text"
            value={outputName}
            onChange={(e) => setOutputName(e.target.value)}
            placeholder="Auto-named output layer..."
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
          />
        </div>
      </div>

      <button
        type="button"
        onClick={handleRun}
        className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] transition-colors cursor-pointer"
      >
        <Play className="w-3.5 h-3.5" />
        Run Algorithm Offline
      </button>
    </div>
  );
};
