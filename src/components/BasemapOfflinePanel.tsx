import React, { useEffect, useRef, useState } from 'react';
import {
  DownloadCloud,
  Grid,
  HardDrive,
  Maximize2,
  SquareDashedMousePointer,
  StopCircle,
  Trash2,
  WifiOff,
} from 'lucide-react';
import type { BasemapId, OfflineTilePack, WmsServiceConfig } from '../types/gis';
import {
  BASEMAP_PROVIDERS,
  countRegionTiles,
  deleteTilePack,
  downloadTileRegion,
  getStorageQuotaEstimate,
  loadTilePacks,
} from '../services/offlineDb';
import { useOnlineStatus } from '../hooks/usePWAInstall';

interface BasemapOfflinePanelProps {
  activeBasemap: BasemapId;
  onSelectBasemap: (id: BasemapId) => void;
  customXyzUrl: string;
  onChangeCustomXyzUrl: (url: string) => void;
  wmsConfig: WmsServiceConfig;
  onChangeWmsConfig: (cfg: WmsServiceConfig) => void;
  showGraticule: boolean;
  onToggleGraticule: (next: boolean) => void;
  strictOfflineLock: boolean;
  onToggleStrictOfflineLock: (next: boolean) => void;
  currentViewBbox4326: [number, number, number, number];
  pickedBbox4326: [number, number, number, number] | null;
  onStartPickBbox: () => void;
  onClearPickedBbox: () => void;
  onZoomToBbox4326: (bbox: [number, number, number, number]) => void;
  onRefreshMapTiles: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const BasemapOfflinePanel: React.FC<BasemapOfflinePanelProps> = ({
  activeBasemap,
  onSelectBasemap,
  customXyzUrl,
  onChangeCustomXyzUrl,
  wmsConfig,
  onChangeWmsConfig,
  showGraticule,
  onToggleGraticule,
  strictOfflineLock,
  onToggleStrictOfflineLock,
  currentViewBbox4326,
  pickedBbox4326,
  onStartPickBbox,
  onClearPickedBbox,
  onZoomToBbox4326,
  onRefreshMapTiles,
  onNotify,
}) => {
  const isOnline = useOnlineStatus();
  const [packName, setPackName] = useState('Chanugondla Field Region');
  const [minZoom, setMinZoom] = useState(13);
  const [maxZoom, setMaxZoom] = useState(17);
  const [packs, setPacks] = useState<OfflineTilePack[]>([]);
  const [quota, setQuota] = useState({ usageMB: 0, quotaMB: 0 });
  const [downloading, setDownloading] = useState<{
    done: number;
    total: number;
    bytes: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const refreshPacks = async () => {
    const [loaded, est] = await Promise.all([loadTilePacks(), getStorageQuotaEstimate()]);
    setPacks(loaded);
    setQuota(est);
  };

  useEffect(() => {
    refreshPacks();
  }, []);

  const targetBbox = pickedBbox4326 || currentViewBbox4326;
  const activeProvider =
    BASEMAP_PROVIDERS.find((p) => p.id === activeBasemap) || BASEMAP_PROVIDERS[1];
  const resolvedUrl =
    activeBasemap === 'custom'
      ? customXyzUrl
      : activeBasemap === 'grid-only' || activeBasemap === 'wms'
        ? BASEMAP_PROVIDERS[1].urlTemplate
        : activeProvider.urlTemplate;

  const estimatedTiles = countRegionTiles(targetBbox, minZoom, Math.max(minZoom, maxZoom));
  const estimatedMB = (Math.min(estimatedTiles, 5000) * 22) / 1024;

  const handleDownloadRegion = async () => {
    if (!isOnline) {
      onNotify(
        'Connect to the internet first to download a new tile region for offline field use.',
        'warning'
      );
      return;
    }
    if (!resolvedUrl) {
      onNotify('Select a tile basemap or enter a valid XYZ URL template.', 'warning');
      return;
    }
    if (estimatedTiles > 5000) {
      onNotify(
        `Selected region has ${estimatedTiles.toLocaleString()} tiles. Zoom in or reduce Max Zoom (max 5,000 tiles per pack).`,
        'warning'
      );
      return;
    }

    const pack: OfflineTilePack = {
      id: `pack-${Date.now()}`,
      name: packName.trim() || `Field Pack ${new Date().toLocaleDateString()}`,
      providerId:
        activeBasemap === 'grid-only' || activeBasemap === 'wms' ? 'osm' : activeBasemap,
      urlTemplate: resolvedUrl,
      bbox: targetBbox,
      minZoom,
      maxZoom: Math.max(minZoom, maxZoom),
      tileCount: estimatedTiles,
      downloadedCount: 0,
      byteSize: 0,
      createdAt: Date.now(),
      status: 'downloading',
    };

    const controller = new AbortController();
    abortRef.current = controller;
    setDownloading({ done: 0, total: estimatedTiles, bytes: 0 });

    try {
      const finished = await downloadTileRegion(pack, controller.signal, (done, total, bytes) => {
        setDownloading({ done, total, bytes });
      });
      await refreshPacks();
      onRefreshMapTiles();
      onNotify(
        finished.status === 'completed'
          ? `Cached ${finished.downloadedCount.toLocaleString()} tiles (${(finished.byteSize / 1048576).toFixed(1)} MB) for offline use`
          : 'Tile download paused',
        'success'
      );
    } catch {
      onNotify('Tile region download interrupted', 'error');
    } finally {
      setDownloading(null);
      abortRef.current = null;
    }
  };

  const handleDeletePack = async (pack: OfflineTilePack) => {
    await deleteTilePack(pack);
    await refreshPacks();
    onRefreshMapTiles();
    onNotify(`Removed offline tile pack "${pack.name}"`, 'info');
  };

  return (
    <div className="space-y-4">
      {/* Offline Controls & Graticule Toggle */}
      <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-[var(--ui-accent)]" />
            <div>
              <div className="text-xs font-semibold text-[var(--ui-text)]">Strict Offline Lock</div>
              <div className="text-[11px] text-[var(--ui-text-muted)]">
                Block live web tile fetches; use IndexedDB cache only
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={strictOfflineLock}
            onChange={(e) => onToggleStrictOfflineLock(e.target.checked)}
            className="w-4 h-4 accent-[var(--ui-accent)] cursor-pointer"
          />
        </label>

        <div className="border-t border-[var(--ui-border)] pt-2.5">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div className="flex items-center gap-2">
              <Grid className="w-4 h-4 text-[var(--ui-accent)]" />
              <div>
                <div className="text-xs font-semibold text-[var(--ui-text)]">
                  Coordinate Graticule Grid
                </div>
                <div className="text-[11px] text-[var(--ui-text-muted)]">
                  Overlay reference coordinate lines offline
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={showGraticule}
              onChange={(e) => onToggleGraticule(e.target.checked)}
              className="w-4 h-4 accent-[var(--ui-accent)] cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* Basemap Layer Selection */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[var(--ui-text)]">Basemap Source</div>
        <div className="space-y-1.5">
          {BASEMAP_PROVIDERS.map((p) => {
            const active = activeBasemap === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectBasemap(p.id)}
                className={`w-full text-left rounded-lg border px-3 py-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
                    : 'border-[var(--ui-border)] bg-[var(--ui-bg)] hover:bg-[var(--ui-bg-subtle)]'
                }`}
              >
                <div className="text-xs font-semibold text-[var(--ui-text)]">{p.name}</div>
                <div className="text-[11px] text-[var(--ui-text-muted)]">{p.subtitle}</div>
              </button>
            );
          })}
        </div>

        {activeBasemap === 'custom' && (
          <input
            type="text"
            value={customXyzUrl}
            onChange={(e) => onChangeCustomXyzUrl(e.target.value)}
            placeholder="https://tiles.example.com/{z}/{x}/{y}.png"
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
          />
        )}

        {activeBasemap === 'wms' && (
          <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] p-2.5 space-y-2">
            <div>
              <span className="block text-[11px] font-medium text-[var(--ui-text)] mb-1">
                OGC WMS Endpoint URL
              </span>
              <input
                type="text"
                value={wmsConfig.url}
                onChange={(e) => onChangeWmsConfig({ ...wmsConfig, url: e.target.value })}
                placeholder="https://bhuvan-vec1.nrsc.gov.in/bhuvan/gwc/service/wms"
                className="w-full rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
              />
            </div>
            <div>
              <span className="block text-[11px] font-medium text-[var(--ui-text)] mb-1">
                WMS Layer Name(s) (LAYERS param)
              </span>
              <input
                type="text"
                value={wmsConfig.layers}
                onChange={(e) => onChangeWmsConfig({ ...wmsConfig, layers: e.target.value })}
                placeholder="lulc:AP_LULC50K_1516"
                className="w-full rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Offline Tile Region Downloader */}
      <div className="space-y-3 pt-3 border-t border-[var(--ui-border)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--ui-text)]">
            Download Region for Offline Field Use
          </span>
          <span className="font-mono-tabular text-[11px] text-[var(--ui-text-muted)]">
            {quota.usageMB.toFixed(1)} MB used
          </span>
        </div>

        <input
          type="text"
          value={packName}
          onChange={(e) => setPackName(e.target.value)}
          placeholder="Region pack name..."
          className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)]"
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onStartPickBbox}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-2 px-2.5 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            <SquareDashedMousePointer className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            {pickedBbox4326 ? 'Redraw Area Box' : 'Draw Area Box on Map'}
          </button>
          {pickedBbox4326 && (
            <button
              type="button"
              onClick={onClearPickedBbox}
              className="rounded-lg border border-[var(--ui-border)] px-2.5 py-2 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
            >
              Use Screen
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
              <span>Min Zoom</span>
              <span className="font-mono-tabular font-semibold text-[var(--ui-text)]">
                Z{minZoom}
              </span>
            </div>
            <input
              type="range"
              min={10}
              max={18}
              value={minZoom}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMinZoom(v);
                if (v > maxZoom) setMaxZoom(v);
              }}
              className="w-full mt-1 accent-[var(--ui-accent)]"
            />
          </div>
          <div>
            <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
              <span>Max Zoom</span>
              <span className="font-mono-tabular font-semibold text-[var(--ui-text)]">
                Z{maxZoom}
              </span>
            </div>
            <input
              type="range"
              min={minZoom}
              max={20}
              value={maxZoom}
              onChange={(e) => setMaxZoom(Number(e.target.value))}
              className="w-full mt-1 accent-[var(--ui-accent)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--ui-text-muted)] font-mono-tabular">
          <span>
            {pickedBbox4326 ? 'Custom Box' : 'Current View'} · {estimatedTiles.toLocaleString()}{' '}
            tiles
          </span>
          <span>~{estimatedMB.toFixed(1)} MB est.</span>
        </div>

        {downloading ? (
          <div className="rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono-tabular">
              <span className="font-semibold text-[var(--ui-text)]">
                Caching {downloading.done} / {downloading.total}
              </span>
              <span className="text-[var(--ui-text-muted)]">
                {(downloading.bytes / 1048576).toFixed(2)} MB
              </span>
            </div>
            <div className="h-2 rounded-full bg-[var(--ui-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--ui-accent)] transition-transform origin-left"
                style={{
                  transform: `scaleX(${Math.min(1, downloading.done / Math.max(1, downloading.total))})`,
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ui-danger)] py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              <StopCircle className="w-3.5 h-3.5" />
              Stop Download
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleDownloadRegion}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] transition-colors cursor-pointer"
          >
            <DownloadCloud className="w-4 h-4" />
            Cache Tiles to Offline Storage
          </button>
        )}

        {/* Saved Offline Packs */}
        {packs.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text)]">
              <HardDrive className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
              Saved Offline Regions ({packs.length})
            </div>
            <div className="divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
              {packs.map((pk) => (
                <div key={pk.id} className="p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--ui-text)] truncate">
                      {pk.name}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[var(--ui-text-muted)]">
                      {pk.providerId.toUpperCase()} · Z{pk.minZoom}–Z{pk.maxZoom} ·{' '}
                      {pk.downloadedCount.toLocaleString()} tiles ·{' '}
                      {(pk.byteSize / 1048576).toFixed(1)} MB
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onZoomToBbox4326(pk.bbox)}
                      title="Zoom to cached region"
                      className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePack(pk)}
                      title="Delete offline pack"
                      className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-danger)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
