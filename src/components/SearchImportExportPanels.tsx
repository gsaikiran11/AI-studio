import React, { useMemo, useState } from 'react';
import {
  Search,
  Upload,
  Download,
  MapPin,
  CheckSquare,
  Plus,
  X,
  Maximize2,
  SquareDashedMousePointer,
} from 'lucide-react';
import type { Feature, Geometry } from 'geojson';
import type { CRSCode, GISLayer } from '../types/gis';
import { evaluateSQLFilter } from '../utils/geometryEngine';
import {
  exportFeaturesOffline,
  parseGISFile,
  type ExportFormat,
  type ParsedGISFile,
} from '../utils/fileParsers';

// =========================================================================
// 1. ADVANCED PARCEL & MULTI-CONDITION ATTRIBUTE SEARCH PANEL (5. Advanced Search.js parity)
// =========================================================================

type SearchOperator = 'contains' | '=' | '!=' | '>' | '<' | '>=' | '<=';

interface SearchConditionRow {
  id: string;
  field: string;
  operator: SearchOperator;
  value: string;
}

interface AdvancedSearchPanelProps {
  layers: GISLayer[];
  activeLayerId: string;
  onSelectLayer: (id: string) => void;
  layerFeatures: Array<{ id: string; feature: Feature<Geometry> }>;
  onZoomToFeature: (layerId: string, featureId: string) => void;
  onSelectMatches: (ids: Set<string>, zoomAll?: boolean) => void;
}

export const AdvancedSearchPanel: React.FC<AdvancedSearchPanelProps> = ({
  layers,
  activeLayerId,
  onSelectLayer,
  layerFeatures,
  onZoomToFeature,
  onSelectMatches,
}) => {
  const [logicMode, setLogicMode] = useState<'AND' | 'OR'>('AND');
  const [conditions, setConditions] = useState<SearchConditionRow[]>([
    { id: 'c-1', field: 'ALL', operator: 'contains', value: '' },
  ]);

  const fields = useMemo(() => {
    const sample = layerFeatures.slice(0, 120);
    return Array.from(new Set(sample.flatMap((r) => Object.keys(r.feature.properties || {}))));
  }, [layerFeatures]);

  // Precompute autocomplete value suggestions per field (up to 60 distinct values)
  const fieldSuggestions = useMemo(() => {
    const map = new globalThis.Map<string, string[]>();
    const sample = layerFeatures.slice(0, 800);
    for (const f of fields) {
      const vals = Array.from(
        new Set(
          sample
            .map((r) => String(r.feature.properties?.[f] ?? '').trim())
            .filter((s) => s !== '' && s !== '-')
        )
      ).slice(0, 60);
      map.set(f, vals);
    }
    return map;
  }, [layerFeatures, fields]);

  const activeConditions = useMemo(
    () => conditions.filter((c) => c.value.trim() !== ''),
    [conditions]
  );

  const results = useMemo(() => {
    if (activeConditions.length === 0) return [];

    const matchesSingle = (props: Record<string, unknown>, cond: SearchConditionRow): boolean => {
      const q = cond.value.trim();
      if (!q) return true;
      if (cond.field === 'ALL') {
        const low = q.toLowerCase();
        return Object.values(props).some((v) => String(v ?? '').toLowerCase().includes(low));
      }
      if (cond.operator === 'contains') {
        const low = q.toLowerCase();
        return String(props[cond.field] ?? '').toLowerCase().includes(low);
      }
      const expr = `"${cond.field}" ${cond.operator} '${q}'`;
      return evaluateSQLFilter(expr, props);
    };

    return layerFeatures.filter((r) => {
      const props = (r.feature.properties || {}) as Record<string, unknown>;
      return logicMode === 'AND'
        ? activeConditions.every((c) => matchesSingle(props, c))
        : activeConditions.some((c) => matchesSingle(props, c));
    });
  }, [layerFeatures, activeConditions, logicMode]);

  const updateCond = (id: string, patch: Partial<SearchConditionRow>) => {
    setConditions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addCondition = () => {
    const defaultField = fields.includes('LP_No.') ? 'LP_No.' : fields[0] || 'ALL';
    setConditions((prev) => [
      ...prev,
      { id: `c-${Date.now()}`, field: defaultField, operator: 'contains', value: '' },
    ]);
  };

  const removeCondition = (id: string) => {
    setConditions((prev) => (prev.length > 1 ? prev.filter((c) => c.id !== id) : prev));
  };

  return (
    <div className="space-y-3.5">
      <div>
        <span className="block text-xs font-semibold text-[var(--ui-text)] mb-1">Search Layer</span>
        <select
          value={activeLayerId}
          onChange={(e) => onSelectLayer(e.target.value)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
        >
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.featureCount.toLocaleString()})
            </option>
          ))}
        </select>
      </div>

      {/* Multi-Condition Query Builder */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--ui-text)]">Query Conditions</span>
          <div className="flex items-center gap-1.5">
            {conditions.length > 1 && (
              <div className="inline-flex rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-0.5 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setLogicMode('AND')}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    logicMode === 'AND'
                      ? 'bg-[var(--ui-accent)] text-white'
                      : 'text-[var(--ui-text-muted)]'
                  }`}
                >
                  AND
                </button>
                <button
                  type="button"
                  onClick={() => setLogicMode('OR')}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    logicMode === 'OR'
                      ? 'bg-[var(--ui-accent)] text-white'
                      : 'text-[var(--ui-text-muted)]'
                  }`}
                >
                  OR
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={addCondition}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ui-accent)] cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Filter
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {conditions.map((cond, idx) => {
            const listId = `search-suggest-${cond.id}`;
            const suggestions = cond.field !== 'ALL' ? fieldSuggestions.get(cond.field) || [] : [];
            return (
              <div
                key={cond.id}
                className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-2 space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <select
                    value={cond.field}
                    onChange={(e) => updateCond(cond.id, { field: e.target.value })}
                    className="flex-1 min-w-0 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-xs text-[var(--ui-text)]"
                  >
                    <option value="ALL">All Fields (Quick Search)</option>
                    {fields.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>

                  <select
                    value={cond.operator}
                    onChange={(e) =>
                      updateCond(cond.id, { operator: e.target.value as SearchOperator })
                    }
                    disabled={cond.field === 'ALL'}
                    className="w-24 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-1.5 py-1 font-mono-tabular text-xs text-[var(--ui-text)] disabled:opacity-40"
                  >
                    <option value="contains">Contains</option>
                    <option value="=">=</option>
                    <option value="!=">!=</option>
                    <option value=">">&gt;</option>
                    <option value="<">&lt;</option>
                    <option value=">=">&gt;=</option>
                    <option value="<=">&lt;=</option>
                  </select>

                  {conditions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeCondition(cond.id)}
                      title="Remove condition"
                      className="p-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--ui-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    list={suggestions.length > 0 ? listId : undefined}
                    value={cond.value}
                    onChange={(e) => updateCond(cond.id, { value: e.target.value })}
                    placeholder={
                      idx === 0
                        ? 'Enter LP No (e.g. 2737), Sy.No, Pattadar...'
                        : 'Filter value...'
                    }
                    className="w-full rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--ui-text)]"
                  />
                  {suggestions.length > 0 && (
                    <datalist id={listId}>
                      {suggestions.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {activeConditions.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono-tabular font-semibold text-[var(--ui-text)]">
              {results.length.toLocaleString()} matches
            </span>
            {results.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectMatches(new Set(results.map((r) => r.id)), false)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Select
                </button>
                <button
                  type="button"
                  onClick={() => onSelectMatches(new Set(results.map((r) => r.id)), true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Zoom All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportFeaturesOffline(
                      'Search_Results',
                      results.map((r) => r.feature),
                      'csv'
                    )
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  CSV
                </button>
              </div>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
            {results.slice(0, 100).map(({ id, feature }) => {
              const p = feature.properties || {};
              const title = String(p['LP_No.'] ?? p.name ?? id);
              const sub = [
                p['Old Sy.No.'] ? `Sy ${p['Old Sy.No.']}` : null,
                p['LP Extent'] ? `${p['LP Extent']} Ac` : null,
                p['Pattadar N'],
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onZoomToFeature(activeLayerId, id)}
                  className="w-full text-left p-2.5 flex items-center justify-between gap-2 hover:bg-[var(--ui-bg-subtle)] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-mono-tabular text-xs font-semibold text-[var(--ui-text)] truncate">
                      LP {title}
                    </div>
                    {sub && (
                      <div className="text-[11px] text-[var(--ui-text-muted)] truncate">{sub}</div>
                    )}
                  </div>
                  <MapPin className="w-4 h-4 text-[var(--ui-accent)] shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// 2. MULTI-FORMAT OFFLINE GIS IMPORTER PANEL
// =========================================================================

interface ImportGISPanelProps {
  onImportParsedFiles: (files: ParsedGISFile[]) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const ImportGISPanel: React.FC<ImportGISPanelProps> = ({
  onImportParsedFiles,
  onNotify,
}) => {
  const [defaultCRS, setDefaultCRS] = useState<CRSCode>('EPSG:32643');
  const [busy, setBusy] = useState(false);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      const allParsed: ParsedGISFile[] = [];
      for (const file of Array.from(fileList)) {
        const res = await parseGISFile(file, defaultCRS);
        allParsed.push(...res);
      }
      onImportParsedFiles(allParsed);
      onNotify(
        `Imported ${allParsed.length} spatial layer(s) into offline IndexedDB workspace`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to parse GIS file', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-[var(--ui-text-muted)] leading-relaxed">
        Import local spatial files completely offline. All layers are automatically projected, indexed, and persisted in IndexedDB.
      </p>

      <div>
        <span className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
          Fallback CRS (for CSV / WKT without header CRS)
        </span>
        <select
          value={defaultCRS}
          onChange={(e) => setDefaultCRS(e.target.value as CRSCode)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
        >
          <option value="EPSG:32643">EPSG:32643 — WGS84 / UTM Zone 43N (Meters)</option>
          <option value="EPSG:32644">EPSG:32644 — WGS84 / UTM Zone 44N (Meters)</option>
          <option value="EPSG:4326">EPSG:4326 — WGS84 Latitude / Longitude</option>
          <option value="EPSG:3857">EPSG:3857 — Web Mercator</option>
        </select>
      </div>

      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
        className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-bg-subtle)] p-6 text-center hover:border-[var(--ui-accent)] transition-colors cursor-pointer"
      >
        <Upload className="w-6 h-6 text-[var(--ui-accent)]" />
        <div className="text-xs font-semibold text-[var(--ui-text)]">
          {busy ? 'Parsing Spatial Geometry...' : 'Tap or Drop GIS Files Here'}
        </div>
        <div className="text-[11px] text-[var(--ui-text-muted)]">
          GeoJSON (.geojson/.json) · Shapefile (.zip) · KML / KMZ · GPX · CSV · WKT
        </div>
        <input
          type="file"
          multiple
          accept=".geojson,.json,.zip,.kml,.kmz,.gpx,.csv,.wkt"
          onChange={(e) => handleFiles(e.target.files)}
          className="hidden"
        />
      </label>
    </div>
  );
};

// =========================================================================
// 3. ADVANCED OFFLINE EXPORT PANEL (7. Export.js parity with Map Box Select)
// =========================================================================

interface ExportGISPanelProps {
  layers: GISLayer[];
  activeLayerId: string;
  onSelectActiveLayer: (id: string) => void;
  selectedFeatureIds: Set<string>;
  onStartBoxSelect: () => void;
  onClearSelection: () => void;
  getLayerFeatures: (layerId: string, onlySelected?: boolean) => Feature<Geometry>[];
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const ExportGISPanel: React.FC<ExportGISPanelProps> = ({
  layers,
  activeLayerId,
  onSelectActiveLayer,
  selectedFeatureIds,
  onStartBoxSelect,
  onClearSelection,
  getLayerFeatures,
  onNotify,
}) => {
  const [format, setFormat] = useState<ExportFormat>('geojson-32643');
  const [onlySelected, setOnlySelected] = useState(selectedFeatureIds.size > 0);
  const [labelField, setLabelField] = useState('LP_No.');

  const targetLayerId = activeLayerId || layers[0]?.id || '';
  const sampleFeats = getLayerFeatures(targetLayerId, false).slice(0, 60);
  const fields = Array.from(new Set(sampleFeats.flatMap((f) => Object.keys(f.properties || {}))));

  const handleExport = async () => {
    const layer = layers.find((l) => l.id === targetLayerId);
    if (!layer) return;
    const useSel = onlySelected && selectedFeatureIds.size > 0;
    const feats = getLayerFeatures(targetLayerId, useSel);
    if (feats.length === 0) {
      onNotify('No features in target selection to export', 'warning');
      return;
    }
    await exportFeaturesOffline(layer.name, feats, format, labelField);
    onNotify(
      `Exported ${feats.length.toLocaleString()} features (${format.toUpperCase()})`,
      'success'
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <span className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
          Layer to Export
        </span>
        <select
          value={targetLayerId}
          onChange={(e) => onSelectActiveLayer(e.target.value)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
        >
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.featureCount.toLocaleString()})
            </option>
          ))}
        </select>
      </div>

      {/* Interactive Map Box Selection for Partial Export */}
      <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--ui-text)]">Spatial Subset Selection</span>
          <span className="font-mono-tabular text-[var(--ui-accent)] font-semibold">
            {selectedFeatureIds.size.toLocaleString()} selected
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setOnlySelected(true);
              onStartBoxSelect();
            }}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-bg)] py-1.5 px-2.5 text-xs font-semibold text-[var(--ui-accent)] hover:bg-[var(--ui-accent-soft)] cursor-pointer"
          >
            <SquareDashedMousePointer className="w-3.5 h-3.5" />
            Select by Box on Map
          </button>
          {selectedFeatureIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                onClearSelection();
                setOnlySelected(false);
              }}
              className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {selectedFeatureIds.size > 0 && (
          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={onlySelected}
              onChange={(e) => setOnlySelected(e.target.checked)}
              className="w-4 h-4 accent-[var(--ui-accent)]"
            />
            <span className="text-xs font-medium text-[var(--ui-text)]">
              Export only selected features ({selectedFeatureIds.size.toLocaleString()})
            </span>
          </label>
        )}
      </div>

      <div>
        <span className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
          Export File Format & Projection
        </span>
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value as ExportFormat)}
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs font-medium text-[var(--ui-text)]"
        >
          <option value="geojson-32643">GeoJSON — UTM Zone 43N (EPSG:32643 Survey)</option>
          <option value="geojson-4326">GeoJSON — WGS84 Lat/Lon (EPSG:4326)</option>
          <option value="dxf">AutoCAD DXF — Survey Polylines, LPM & Acres (UTM Meters)</option>
          <option value="kml">Google Earth KML (.kml)</option>
          <option value="kmz">Compressed Google Earth KMZ (.kmz)</option>
          <option value="csv">Spreadsheet CSV + Planar Area & UTM Centroids</option>
          <option value="wkt">Well-Known Text Geometry (.wkt)</option>
        </select>
      </div>

      {(format === 'dxf' || format === 'wkt') && fields.length > 0 && (
        <div>
          <span className="block text-xs font-semibold text-[var(--ui-text)] mb-1">
            CAD Text Annotation Field
          </span>
          <select
            value={labelField}
            onChange={(e) => setLabelField(e.target.value)}
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
          >
            {fields.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
      )}

      <button
        type="button"
        onClick={handleExport}
        className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] transition-colors cursor-pointer"
      >
        <Download className="w-4 h-4" />
        Download Offline Export
      </button>
    </div>
  );
};
