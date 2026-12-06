import { openDB, type IDBPDatabase } from 'idb';
import type {
  AdangalRecord,
  BasemapId,
  BasemapProvider,
  ControlPositionConfig,
  OfflineTilePack,
  SavedSubdivision,
  SnapSettings,
  StoredLayerRecord,
  ThemeMode,
  WmsServiceConfig,
} from '../types/gis';

const DB_NAME = 'WebMapSurveyProDB';
const DB_VERSION = 1;

export interface UIPreferences {
  theme: ThemeMode;
  activeBasemap: BasemapId;
  customXyzUrl: string;
  wmsConfig?: WmsServiceConfig;
  showGraticule: boolean;
  strictOfflineLock: boolean;
  snap: SnapSettings;
  controls: ControlPositionConfig[];
}

let dbPromise: Promise<IDBPDatabase> | null = null;

export function getDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('layers')) {
          db.createObjectStore('layers', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('tiles')) {
          db.createObjectStore('tiles');
        }
        if (!db.objectStoreNames.contains('tile_packs')) {
          db.createObjectStore('tile_packs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('adangal')) {
          db.createObjectStore('adangal', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('subdivisions')) {
          db.createObjectStore('subdivisions', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('folder_handles')) {
          db.createObjectStore('folder_handles');
        }
        if (!db.objectStoreNames.contains('ui_prefs')) {
          db.createObjectStore('ui_prefs');
        }
      },
    });
  }
  return dbPromise;
}

export const BASEMAP_PROVIDERS: BasemapProvider[] = [
  {
    id: 'grid-only',
    name: 'Offline Survey Canvas',
    subtitle: 'Zero network · Pure UTM/Lat-Lon grid',
    urlTemplate: '',
    maxZoom: 22,
    attribution: 'Offline Survey Grid',
  },
  {
    id: 'osm',
    name: 'OpenStreetMap Standard',
    subtitle: 'Roads, villages & landmarks · Cacheable',
    urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors',
  },
  {
    id: 'satellite',
    name: 'Esri World Imagery',
    subtitle: 'High-res satellite orthophoto · Cacheable',
    urlTemplate:
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attribution: '© Esri, Maxar, Earthstar Geographics',
  },
  {
    id: 'google-hybrid',
    name: 'Google Satellite Hybrid',
    subtitle: 'High-res imagery + road/village labels · Cacheable',
    urlTemplate: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    maxZoom: 21,
    attribution: '© Google Maps',
  },
  {
    id: 'google-sat',
    name: 'Google Satellite Clean',
    subtitle: 'Unlabeled high-zoom field imagery · Cacheable',
    urlTemplate: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    maxZoom: 21,
    attribution: '© Google Maps',
  },
  {
    id: 'topo',
    name: 'OpenTopoMap Contours',
    subtitle: 'Elevation contours & terrain · Cacheable',
    urlTemplate: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
    maxZoom: 17,
    attribution: '© OpenTopoMap (CC-BY-SA)',
  },
  {
    id: 'hybrid',
    name: 'Carto Positron Light',
    subtitle: 'Clean neutral cartographic backdrop · Cacheable',
    urlTemplate: 'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
    maxZoom: 20,
    attribution: '© OpenStreetMap, © CARTO',
  },
  {
    id: 'custom',
    name: 'Custom XYZ / WMTS URL',
    subtitle: 'Local LAN or custom {z}/{x}/{y} tile server',
    urlTemplate: '',
    maxZoom: 21,
    attribution: 'Custom Tile Source',
  },
  {
    id: 'wms',
    name: 'External OGC WMS Service',
    subtitle: 'Connect Bhuvan / State GIS WMS endpoint',
    urlTemplate: '',
    maxZoom: 21,
    attribution: 'OGC WMS Service',
  },
];

// --- UI Preferences ---
export async function saveUIPreferences(prefs: Partial<UIPreferences>): Promise<void> {
  const db = await getDB();
  const existing =
    ((await db.get('ui_prefs', 'main')) as UIPreferences | undefined) || ({} as UIPreferences);
  await db.put('ui_prefs', { ...existing, ...prefs }, 'main');
}

export async function loadUIPreferences(): Promise<Partial<UIPreferences>> {
  const db = await getDB();
  return ((await db.get('ui_prefs', 'main')) as Partial<UIPreferences> | undefined) || {};
}

// --- Layers Persistence ---
export async function saveStoredLayer(layer: StoredLayerRecord): Promise<void> {
  const db = await getDB();
  await db.put('layers', layer);
}

export async function loadAllStoredLayers(): Promise<StoredLayerRecord[]> {
  const db = await getDB();
  const all = (await db.getAll('layers')) as StoredLayerRecord[];
  return all.sort((a, b) => a.zIndex - b.zIndex);
}

export async function deleteStoredLayer(layerId: string): Promise<void> {
  const db = await getDB();
  await db.delete('layers', layerId);
}

// --- Local Folder Handle Persistence (File System Access API) ---
export async function saveDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await getDB();
  await db.put('folder_handles', handle, 'active_gis_folder');
}

export async function loadDirectoryHandle(): Promise<FileSystemDirectoryHandle | undefined> {
  const db = await getDB();
  return (await db.get('folder_handles', 'active_gis_folder')) as
    | FileSystemDirectoryHandle
    | undefined;
}

export async function clearDirectoryHandle(): Promise<void> {
  const db = await getDB();
  await db.delete('folder_handles', 'active_gis_folder');
}

// --- Adangal Records Persistence ---
export async function saveAdangalRecords(records: AdangalRecord[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('adangal', 'readwrite');
  for (const r of records) {
    tx.store.put(r);
  }
  await tx.done;
}

export async function putSingleAdangalRecord(record: AdangalRecord): Promise<void> {
  const db = await getDB();
  await db.put('adangal', record);
}

export async function loadAdangalRecords(): Promise<AdangalRecord[]> {
  const db = await getDB();
  return (await db.getAll('adangal')) as AdangalRecord[];
}

export async function clearAdangalRecords(): Promise<void> {
  const db = await getDB();
  await db.clear('adangal');
}

// --- Subdivisions Persistence ---
export async function saveSubdivisionRecord(rec: SavedSubdivision): Promise<void> {
  const db = await getDB();
  await db.put('subdivisions', rec);
}

export async function loadSubdivisionRecords(): Promise<SavedSubdivision[]> {
  const db = await getDB();
  const list = (await db.getAll('subdivisions')) as SavedSubdivision[];
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteSubdivisionRecord(id: string): Promise<void> {
  const db = await getDB();
  await db.delete('subdivisions', id);
}

// --- Offline Tile Caching & Math ---
export function lon2tile(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

export function lat2tile(lat: number, zoom: number): number {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  return Math.floor(
    ((1 -
      Math.log(
        Math.tan((clampedLat * Math.PI) / 180) + 1 / Math.cos((clampedLat * Math.PI) / 180)
      ) /
        Math.PI) /
      2) *
      Math.pow(2, zoom)
  );
}

export interface TileCoordXYZ {
  z: number;
  x: number;
  y: number;
}

export function enumerateRegionTiles(
  bbox: [number, number, number, number],
  minZoom: number,
  maxZoom: number
): TileCoordXYZ[] {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const coords: TileCoordXYZ[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const xMin = Math.max(0, lon2tile(minLon, z));
    const xMax = Math.min(Math.pow(2, z) - 1, lon2tile(maxLon, z));
    const yMin = Math.max(0, lat2tile(maxLat, z));
    const yMax = Math.min(Math.pow(2, z) - 1, lat2tile(minLat, z));
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        coords.push({ z, x, y });
        if (coords.length > 5000) return coords;
      }
    }
  }
  return coords;
}

export function countRegionTiles(
  bbox: [number, number, number, number],
  minZoom: number,
  maxZoom: number
): number {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  let total = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const xMin = Math.max(0, lon2tile(minLon, z));
    const xMax = Math.min(Math.pow(2, z) - 1, lon2tile(maxLon, z));
    const yMin = Math.max(0, lat2tile(maxLat, z));
    const yMax = Math.min(Math.pow(2, z) - 1, lat2tile(minLat, z));
    total += (xMax - xMin + 1) * (yMax - yMin + 1);
  }
  return total;
}

export function buildTileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
    .replace('{-y}', String(Math.pow(2, z) - 1 - y));
}

export async function getCachedTileBlob(
  providerId: string,
  z: number,
  x: number,
  y: number
): Promise<Blob | undefined> {
  const db = await getDB();
  const key = `${providerId}/${z}/${x}/${y}`;
  const entry = (await db.get('tiles', key)) as
    | { blob: Blob; packIds?: string[] }
    | Blob
    | undefined;
  if (!entry) return undefined;
  if (entry instanceof Blob) return entry;
  return entry.blob;
}

export async function putCachedTileBlob(
  providerId: string,
  z: number,
  x: number,
  y: number,
  blob: Blob,
  packId?: string
): Promise<void> {
  const db = await getDB();
  const key = `${providerId}/${z}/${x}/${y}`;
  await db.put('tiles', { blob, packId, ts: Date.now() }, key);
}

export async function loadTilePacks(): Promise<OfflineTilePack[]> {
  const db = await getDB();
  const list = (await db.getAll('tile_packs')) as OfflineTilePack[];
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveTilePack(pack: OfflineTilePack): Promise<void> {
  const db = await getDB();
  await db.put('tile_packs', pack);
}

export async function deleteTilePack(pack: OfflineTilePack): Promise<void> {
  const db = await getDB();
  const coords = enumerateRegionTiles(pack.bbox, pack.minZoom, pack.maxZoom);
  const tx = db.transaction(['tiles', 'tile_packs'], 'readwrite');
  const tileStore = tx.objectStore('tiles');
  for (const c of coords) {
    tileStore.delete(`${pack.providerId}/${c.z}/${c.x}/${c.y}`);
  }
  tx.objectStore('tile_packs').delete(pack.id);
  await tx.done;
}

export async function downloadTileRegion(
  pack: OfflineTilePack,
  signal: AbortSignal,
  onProgress: (downloaded: number, total: number, bytes: number) => void
): Promise<OfflineTilePack> {
  const coords = enumerateRegionTiles(pack.bbox, pack.minZoom, pack.maxZoom);
  let downloaded = 0;
  let totalBytes = 0;
  const concurrency = 4;
  let idx = 0;

  await saveTilePack({ ...pack, tileCount: coords.length, status: 'downloading' });

  const worker = async () => {
    while (idx < coords.length && !signal.aborted) {
      const current = coords[idx++];
      try {
        const existing = await getCachedTileBlob(pack.providerId, current.z, current.x, current.y);
        if (existing) {
          downloaded++;
          totalBytes += existing.size;
          onProgress(downloaded, coords.length, totalBytes);
          continue;
        }
        const url = buildTileUrl(pack.urlTemplate, current.z, current.x, current.y);
        const resp = await fetch(url, { signal, mode: 'cors' });
        if (resp.ok) {
          const blob = await resp.blob();
          await putCachedTileBlob(pack.providerId, current.z, current.x, current.y, blob, pack.id);
          totalBytes += blob.size;
        }
      } catch {
        // Individual tile fetch failures or aborts are gracefully skipped
      }
      downloaded++;
      onProgress(downloaded, coords.length, totalBytes);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const finalPack: OfflineTilePack = {
    ...pack,
    tileCount: coords.length,
    downloadedCount: downloaded,
    byteSize: totalBytes,
    status: signal.aborted ? 'paused' : 'completed',
  };
  await saveTilePack(finalPack);
  return finalPack;
}

export const TRANSPARENT_TILE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export async function getStorageQuotaEstimate(): Promise<{ usageMB: number; quotaMB: number }> {
  if (navigator.storage && navigator.storage.estimate) {
    const est = await navigator.storage.estimate();
    return {
      usageMB: (est.usage || 0) / (1024 * 1024),
      quotaMB: (est.quota || 0) / (1024 * 1024),
    };
  }
  return { usageMB: 0, quotaMB: 0 };
}
