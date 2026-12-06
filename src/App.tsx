import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Map from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import VectorImageLayer from 'ol/layer/VectorImage';
import Graticule from 'ol/layer/Graticule';
import XYZ from 'ol/source/XYZ';
import TileWMS from 'ol/source/TileWMS';
import VectorSource from 'ol/source/Vector';
import Feature from 'ol/Feature';
import GeoJSON from 'ol/format/GeoJSON';
import { ScaleLine, Attribution } from 'ol/control';
import { Draw, Modify, Snap } from 'ol/interaction';
import DragPan from 'ol/interaction/DragPan';
import { createBox } from 'ol/interaction/Draw';
import { altKeyOnly } from 'ol/events/condition';
import {
  Style,
  Stroke,
  Fill,
  Circle as CircleStyle,
  RegularShape,
  Text as OlText,
} from 'ol/style';
import Point from 'ol/geom/Point';
import PolygonGeom from 'ol/geom/Polygon';
import LineStringGeom from 'ol/geom/LineString';
import CircleGeom from 'ol/geom/Circle';
import { fromExtent } from 'ol/geom/Polygon';
import { transformExtent } from 'ol/proj';
import type ImageTile from 'ol/ImageTile';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import type {
  Feature as GJFeature,
  FeatureCollection,
  Geometry as GJGeometry,
  MultiPolygon as GJMultiPolygon,
  Polygon as GJPolygon,
} from 'geojson';
import { Check, Undo2, X } from 'lucide-react';

import type {
  AdangalRecord,
  AdminGrantRecord,
  AreaUnit,
  BasemapId,
  ControlPositionConfig,
  GISLayer,
  InspectedFeatureHit,
  LayerSymbology,
  LengthUnit,
  LiveLocationRecord,
  SavedSubdivision,
  SnapSettings,
  StoredLayerRecord,
  SubdivisionPartMeta,
  ThemeMode,
  ToastMessage,
  ToolId,
  TopologyIssue,
  TrailPointRecord,
  UndoEntry,
  UserProfileRecord,
  WmsServiceConfig,
} from './types/gis';
import {
  computeBearingFromUTM,
  formatArea,
  formatBearingDMS,
  formatLength,
  fromLonLat4326,
  ringAreaUTM,
  ringPerimeterUTM,
  SQM_PER_ACRE,
  toLonLat4326,
  toUTM,
} from './utils/projections';
import {
  BASEMAP_PROVIDERS,
  clearDirectoryHandle,
  deleteStoredLayer,
  deleteSubdivisionRecord,
  getCachedTileBlob,
  loadAdangalRecords,
  loadAllStoredLayers,
  loadDirectoryHandle,
  loadSubdivisionRecords,
  loadUIPreferences,
  putCachedTileBlob,
  saveAdangalRecords,
  saveDirectoryHandle,
  saveStoredLayer,
  saveSubdivisionRecord,
  saveUIPreferences,
  TRANSPARENT_TILE_DATA_URL,
} from './services/offlineDb';
import {
  checkLayerTopology,
  combineParcelsToSingleFeature,
  computeFeaturePlanarMetrics,
  evaluateFieldCalcExpression,
  extractOuterRingEdges,
  findNearestBoundaryLocation,
  mergeSelectedPolygons,
  punchHoleInPolygon,
  solveInteractiveSplitNodeDrag,
  splitPolygonByStraightLine,
  type SubdivisionPreviewResult,
} from './utils/geometryEngine';
import { findSnapCandidate3857 } from './utils/snapEngine';
import { normalizeRawGeoJSONTo4326, parseGISFile, type ParsedGISFile } from './utils/fileParsers';
import {
  CATEGORIZED_PALETTE,
  createLayerStyleFunction,
  DEFAULT_CADASTRAL_SYMBOLOGY,
} from './utils/olStyleFactory';

import { DEFAULT_CONTROLS, FloatingControls } from './components/FloatingControls';
import { ResponsiveToolPanel } from './components/ResponsiveToolPanel';
import { OfflineIndicator, PWAInstallFloatingChip } from './components/PWAInstallBanner';
import { LayerManagerPanel } from './components/LayerManagerPanel';
import { BasemapOfflinePanel } from './components/BasemapOfflinePanel';
import { SymbologyPanel } from './components/SymbologyPanel';
import { MeasurePanel, type MeasurementItem } from './components/MeasurePanel';
import { DigitizeCadPanel, type DigitizeDrawMode } from './components/DigitizeCadPanel';
import { GeoprocessingPanel } from './components/GeoprocessingPanel';
import {
  ParcelSubdivisionPanel,
  type SelectedParcelItem,
  type SubdivisionOverlaySync,
} from './components/ParcelSubdivisionPanel';
import { BhunakshaAdangalPanel } from './components/BhunakshaAdangalPanel';
import { AttributeTableDock } from './components/AttributeTableDock';
import { FmbPrintComposerModal } from './components/FmbPrintComposerModal';
import {
  AdvancedSearchPanel,
  ExportGISPanel,
  ImportGISPanel,
} from './components/SearchImportExportPanels';
import { CoordinateHudPanel, type PickedCoordRecord } from './components/CoordinateHudPanel';
import { FeaturePopupCard } from './components/FeaturePopupCard';
import {
  getComputedPresenceState,
  TeamGpsTrackerPanel,
  type MyLocalGpsFix,
} from './components/TeamGpsTrackerPanel';
import { auth, googleProvider } from './services/firebase';
import {
  appendTrailPoint,
  checkUserIsAdmin,
  clearUserTrail,
  fetchAdminGrants,
  fetchUserTrail,
  grantAdminAccess,
  publishLiveLocation,
  revokeAdminAccess,
  setUserSharingPreference,
  subscribeAllLiveLocations,
  subscribeOwnLiveLocation,
  syncUserProfileOnSignIn,
  updateLiveLocationStatus,
} from './services/gpsTrackerService';

const olGeoJSON = new GeoJSON();

type ActivePickMode =
  | null
  | 'subdivide-parcel-replace'
  | 'subdivide-parcel-append'
  | 'subdivide-edge'
  | 'subdivide-anchor'
  | 'subdivide-line'
  | 'fmb-parcel'
  | 'offline-bbox'
  | 'box-select'
  | 'pick-coord';

const DEFAULT_SNAP: SnapSettings = {
  enabled: true,
  snapVertices: true,
  snapMidpoints: true,
  snapEdges: true,
  snapAllVisibleLayers: true,
  pixelTolerance: 14,
};

const DEFAULT_WMS_CONFIG: WmsServiceConfig = {
  url: '',
  layers: '',
  format: 'image/png',
  transparent: true,
};

function setMapDragPanEnabled(map: Map | null, enabled: boolean) {
  if (!map) return;
  map.getInteractions().forEach((inter) => {
    if (inter instanceof DragPan) {
      inter.setActive(enabled);
    }
  });
}

export default function App() {
  // --- UI & Theme State ---
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [controls, setControls] = useState<ControlPositionConfig[]>(DEFAULT_CONTROLS);
  const [activeTool, setActiveTool] = useState<ToolId | null>(null);
  const [attributeDockOpen, setAttributeDockOpen] = useState(false);
  const [fmbModalOpen, setFmbModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [autoMinimizeTrigger, setAutoMinimizeTrigger] = useState(0);

  // --- Map Viewport State ---
  const [center3857, setCenter3857] = useState<[number, number]>(() =>
    fromLonLat4326([77.826, 15.729])
  );
  const [cursor3857, setCursor3857] = useState<[number, number]>(() =>
    fromLonLat4326([77.826, 15.729])
  );
  const [zoom, setZoom] = useState<number>(15);
  const [rotationRad, setRotationRad] = useState<number>(0);
  const [viewBbox4326, setViewBbox4326] = useState<[number, number, number, number]>([
    77.8, 15.7, 77.86, 15.76,
  ]);

  // --- Basemap & Offline State ---
  const [activeBasemap, setActiveBasemap] = useState<BasemapId>('grid-only');
  const [customXyzUrl, setCustomXyzUrl] = useState<string>('');
  const [wmsConfig, setWmsConfig] = useState<WmsServiceConfig>(DEFAULT_WMS_CONFIG);
  const [showGraticule, setShowGraticule] = useState<boolean>(true);
  const [strictOfflineLock, setStrictOfflineLock] = useState<boolean>(false);
  const [pickedBbox4326, setPickedBbox4326] = useState<[number, number, number, number] | null>(
    null
  );

  // --- Layers & Selection State ---
  const [layers, setLayers] = useState<GISLayer[]>([]);
  const [activeLayerId, setActiveLayerId] = useState<string>('');
  const [selectedFeatureIds, setSelectedFeatureIds] = useState<Set<string>>(new Set());
  const [inspectedHits, setInspectedHits] = useState<InspectedFeatureHit[]>([]);
  const [inspectedIndex, setInspectedIndex] = useState<number>(0);
  const [layerDataVersion, setLayerDataVersion] = useState<number>(0);
  const [connectedFolderName, setConnectedFolderName] = useState<string | null>(null);
  const [directoryHandle, setDirectoryHandle] = useState<FileSystemDirectoryHandle | null>(null);

  // --- Measure & Coordinate Pick State ---
  const [measureMode, setMeasureMode] = useState<'none' | 'distance' | 'area'>('none');
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>('m');
  const [areaUnit, setAreaUnit] = useState<AreaUnit>('acres');
  const [showSegmentLabels, setShowSegmentLabels] = useState<boolean>(true);
  const [liveMeasurement, setLiveMeasurement] = useState<MeasurementItem | null>(null);
  const [measurements, setMeasurements] = useState<MeasurementItem[]>([]);
  const [pickedCoords, setPickedCoords] = useState<PickedCoordRecord[]>([]);

  // --- Digitize / CAD / Undo / Topology State ---
  const [drawMode, setDrawMode] = useState<DigitizeDrawMode>('none');
  const [snap, setSnap] = useState<SnapSettings>(DEFAULT_SNAP);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([]);
  const [topologyIssues, setTopologyIssues] = useState<TopologyIssue[] | null>(null);

  // --- Parcel Subdivision & FMB State ---
  const [pickMode, setPickMode] = useState<ActivePickMode>(null);
  const [selectedSubdivideParcels, setSelectedSubdivideParcels] = useState<SelectedParcelItem[]>(
    []
  );
  const [pickedSubdivideEdgeIndex, setPickedSubdivideEdgeIndex] = useState<number | null>(null);
  const [pickedSubdivideAnchor4326, setPickedSubdivideAnchor4326] = useState<
    [number, number] | null
  >(null);
  const [drawnSplitLine4326, setDrawnSplitLine4326] = useState<
    [[number, number], [number, number]] | null
  >(null);
  const [manualDragPreview, setManualDragPreview] = useState<SubdivisionPreviewResult | null>(null);
  const [subdivisionPreview, setSubdivisionPreview] = useState<SubdivisionPreviewResult | null>(
    null
  );
  const [subdivisionOverlayCfg, setSubdivisionOverlayCfg] =
    useState<SubdivisionOverlaySync | null>(null);
  const [savedSplits, setSavedSplits] = useState<SavedSubdivision[]>([]);
  const [fmbParcel, setFmbParcel] = useState<{
    layerId: string;
    featureId: string;
    feature: GJFeature<GJPolygon | GJMultiPolygon>;
  } | null>(null);

  // --- Bhunaksha / Adangal State ---
  const [cachedAdangal, setCachedAdangal] = useState<AdangalRecord[]>([]);

  // --- GPS & Multi-User Live Tracking State ---
  const [gpsActive, setGpsActive] = useState(false);
  const gpsWatchIdRef = useRef<number | null>(null);
  const lastGpsCoord3857Ref = useRef<[number, number] | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [sharingEnabled, setSharingEnabled] = useState(true);
  const [trailRecordingEnabled, setTrailRecordingEnabled] = useState(true);
  const [myLocalFix, setMyLocalFix] = useState<MyLocalGpsFix | null>(null);
  const [trackedUsers, setTrackedUsers] = useState<LiveLocationRecord[]>([]);
  const [followedUserId, setFollowedUserId] = useState<string | null>(null);
  const [activeTrailUserId, setActiveTrailUserId] = useState<string | null>(null);
  const [activeTrailPoints, setActiveTrailPoints] = useState<TrailPointRecord[]>([]);
  const [adminGrants, setAdminGrants] = useState<AdminGrantRecord[]>([]);
  const [presenceTick, setPresenceTick] = useState(0);
  const [firestoreFatalError, setFirestoreFatalError] = useState<Error | null>(null);

  // --- OpenLayers Imperative Refs ---
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const tileLayerRef = useRef<TileLayer<XYZ | TileWMS> | null>(null);
  const graticuleRef = useRef<Graticule | null>(null);
  const vectorSourcesRef = useRef<globalThis.Map<string, VectorSource>>(new globalThis.Map());
  const vectorLayersRef = useRef<globalThis.Map<string, VectorImageLayer<VectorSource>>>(
    new globalThis.Map()
  );
  const highlightSourceRef = useRef<VectorSource | null>(null);
  const measureSourceRef = useRef<VectorSource | null>(null);
  const measureLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const previewSourceRef = useRef<VectorSource | null>(null);
  const gpsSourceRef = useRef<VectorSource | null>(null);
  const teamTrailSourceRef = useRef<VectorSource | null>(null);
  const teamGpsSourceRef = useRef<VectorSource | null>(null);
  const pickedCoordSourceRef = useRef<VectorSource | null>(null);
  const snapSourceRef = useRef<VectorSource | null>(null);
  const activeDrawRef = useRef<Draw | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  // Latest state refs for OpenLayers imperative callbacks
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const activeLayerIdRef = useRef(activeLayerId);
  activeLayerIdRef.current = activeLayerId;
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const measureModeRef = useRef(measureMode);
  measureModeRef.current = measureMode;
  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const strictOfflineLockRef = useRef(strictOfflineLock);
  strictOfflineLockRef.current = strictOfflineLock;
  const measureUnitsRef = useRef({ lengthUnit, areaUnit, showSegmentLabels });
  measureUnitsRef.current = { lengthUnit, areaUnit, showSegmentLabels };
  const selectedSubdivideParcelsRef = useRef(selectedSubdivideParcels);
  selectedSubdivideParcelsRef.current = selectedSubdivideParcels;
  const subdivisionPreviewRef = useRef(subdivisionPreview);
  subdivisionPreviewRef.current = subdivisionPreview;
  const subdivisionOverlayCfgRef = useRef(subdivisionOverlayCfg);
  subdivisionOverlayCfgRef.current = subdivisionOverlayCfg;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const currentUserRef = useRef<User | null>(null);
  currentUserRef.current = currentUser;
  const userProfileRef = useRef<UserProfileRecord | null>(null);
  userProfileRef.current = userProfile;
  const sharingEnabledRef = useRef<boolean>(sharingEnabled);
  sharingEnabledRef.current = sharingEnabled;
  const trailRecordingEnabledRef = useRef<boolean>(trailRecordingEnabled);
  trailRecordingEnabledRef.current = trailRecordingEnabled;
  const followedUserIdRef = useRef<string | null>(followedUserId);
  followedUserIdRef.current = followedUserId;
  const lastPublishedGpsRef = useRef<{ coord3857: [number, number]; ts: number } | null>(null);
  const lastTrailUtmRef = useRef<[number, number] | null>(null);

  if (firestoreFatalError) {
    throw firestoreFatalError;
  }

  // --- Toast Helper ---
  const notify = useCallback(
    (text: string, tone: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  // --- Theme Sync & Live Layer Contrast Update ---
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    layersRef.current.forEach((l) => {
      const olLayer = vectorLayersRef.current.get(l.id);
      if (olLayer) {
        olLayer.setStyle(createLayerStyleFunction(l.symbology, theme));
        olLayer.changed();
      }
    });
  }, [theme]);

  // --- Revoke cached tile blob URLs on unmount ---
  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // --- Helper: Convert OpenLayers VectorSource to GeoJSON 4326 Feature Array ---
  const extractSourceFeatures4326 = useCallback(
    (layerId: string): Array<{ id: string; feature: GJFeature<GJGeometry> }> => {
      const src = vectorSourcesRef.current.get(layerId);
      if (!src) return [];
      return src.getFeatures().map((olFeat, idx) => {
        let fid = String(olFeat.getId() ?? olFeat.get('_fid') ?? '');
        if (!fid) {
          fid = `${layerId}-f-${idx}`;
          olFeat.setId(fid);
        }
        const gj = olGeoJSON.writeFeatureObject(olFeat, {
          dataProjection: 'EPSG:4326',
          featureProjection: 'EPSG:3857',
        }) as GJFeature<GJGeometry>;
        gj.id = fid;
        if (gj.properties) {
          delete gj.properties._fid;
        }
        return { id: fid, feature: gj };
      });
    },
    []
  );

  // --- Helper: Persist Layer Source back to IndexedDB ---
  const persistLayerToDB = useCallback(
    async (layerMeta: GISLayer) => {
      const rows = extractSourceFeatures4326(layerMeta.id);
      const fc: FeatureCollection = {
        type: 'FeatureCollection',
        features: rows.map((r) => r.feature),
      };
      const updatedMeta: GISLayer = {
        ...layerMeta,
        featureCount: rows.length,
        updatedAt: Date.now(),
      };
      await saveStoredLayer({
        ...updatedMeta,
        geojson: fc,
      });
    },
    [extractSourceFeatures4326]
  );

  // --- Mount & Register an OpenLayers VectorImageLayer ---
  const mountVectorLayerOnMap = useCallback(
    (record: StoredLayerRecord) => {
      const map = mapRef.current;
      if (!map) return;

      const existingLayer = vectorLayersRef.current.get(record.id);
      if (existingLayer) {
        map.removeLayer(existingLayer);
        vectorLayersRef.current.delete(record.id);
        vectorSourcesRef.current.delete(record.id);
      }

      const olFeatures = olGeoJSON.readFeatures(record.geojson, {
        dataProjection: 'EPSG:4326',
        featureProjection: 'EPSG:3857',
      });

      olFeatures.forEach((f, idx) => {
        const rawFeat = record.geojson.features[idx];
        const fid = String(rawFeat?.id ?? f.getId() ?? `${record.id}-${idx}`);
        f.setId(fid);
        f.set('_fid', fid, true);
      });

      const source = new VectorSource({
        features: olFeatures,
        wrapX: false,
      });

      const layer = new VectorImageLayer({
        source,
        visible: record.visible,
        opacity: record.opacity,
        zIndex: 10 + record.zIndex,
        declutter: true,
        imageRatio: 1.5,
        style: createLayerStyleFunction(record.symbology, themeRef.current),
      });
      layer.set('layerId', record.id);

      map.addLayer(layer);
      vectorSourcesRef.current.set(record.id, source);
      vectorLayersRef.current.set(record.id, layer);
    },
    []
  );

  // --- Replace Features of a Layer (Used by Undo/Redo, Table Edits, Subdivision In-Place) ---
  const replaceLayerFeatures = useCallback(
    async (layerId: string, nextFeatures4326: GJFeature<GJGeometry>[], recordUndoLabel?: string) => {
      const src = vectorSourcesRef.current.get(layerId);
      const layerMeta = layersRef.current.find((l) => l.id === layerId);
      if (!src || !layerMeta) return;

      if (recordUndoLabel) {
        const before = extractSourceFeatures4326(layerId).map((r) => r.feature);
        setUndoStack((prev) => [
          ...prev.slice(-24),
          {
            id: `undo-${Date.now()}`,
            label: recordUndoLabel,
            layerId,
            beforeFeatures: before,
            afterFeatures: nextFeatures4326,
            timestamp: Date.now(),
          },
        ]);
        setRedoStack([]);
      }

      const olFeats = olGeoJSON.readFeatures(
        { type: 'FeatureCollection', features: nextFeatures4326 },
        { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' }
      );
      olFeats.forEach((f, i) => {
        const fid = String(nextFeatures4326[i]?.id ?? `${layerId}-${Date.now()}-${i}`);
        f.setId(fid);
        f.set('_fid', fid, true);
      });

      src.clear(true);
      src.addFeatures(olFeats);
      src.changed();
      vectorLayersRef.current.get(layerId)?.changed();

      const updatedMeta: GISLayer = {
        ...layerMeta,
        featureCount: olFeats.length,
        updatedAt: Date.now(),
      };
      setLayers((prev) => prev.map((l) => (l.id === layerId ? updatedMeta : l)));
      setLayerDataVersion((v) => v + 1);
      await saveStoredLayer({
        ...updatedMeta,
        geojson: { type: 'FeatureCollection', features: nextFeatures4326 },
      });
    },
    [extractSourceFeatures4326]
  );

  // --- Build Offline-First XYZ Source ---
  const createOfflineAwareXYZSource = useCallback(
    (basemapId: BasemapId, customUrl: string) => {
      const provider =
        BASEMAP_PROVIDERS.find((p) => p.id === basemapId) || BASEMAP_PROVIDERS[0];
      const template = basemapId === 'custom' ? customUrl.trim() : provider.urlTemplate;

      if (basemapId === 'grid-only' || !template) {
        return null;
      }

      return new XYZ({
        url: template,
        maxZoom: provider.maxZoom,
        attributions: provider.attribution,
        crossOrigin: 'anonymous',
        tileLoadFunction: (tile, srcUrl) => {
          const imgTile = tile as ImageTile;
          const img = imgTile.getImage() as HTMLImageElement;
          const tc = imgTile.getTileCoord();
          if (!tc) {
            img.src = srcUrl;
            return;
          }
          const [z, x, y] = tc;

          getCachedTileBlob(basemapId, z, x, y)
            .then((cachedBlob) => {
              if (cachedBlob) {
                const objUrl = URL.createObjectURL(cachedBlob);
                objectUrlsRef.current.push(objUrl);
                img.src = objUrl;
                return;
              }
              if (strictOfflineLockRef.current || !navigator.onLine) {
                img.src = TRANSPARENT_TILE_DATA_URL;
                return;
              }
              fetch(srcUrl, { mode: 'cors' })
                .then((resp) => {
                  if (!resp.ok) throw new Error('Tile fetch error');
                  return resp.blob();
                })
                .then((blob) => {
                  putCachedTileBlob(basemapId, z, x, y, blob).catch(() => {});
                  const objUrl = URL.createObjectURL(blob);
                  objectUrlsRef.current.push(objUrl);
                  img.src = objUrl;
                })
                .catch(() => {
                  img.src = TRANSPARENT_TILE_DATA_URL;
                });
            })
            .catch(() => {
              img.src = strictOfflineLockRef.current ? TRANSPARENT_TILE_DATA_URL : srcUrl;
            });
        },
      });
    },
    []
  );

  // --- Initialize OpenLayers Map Once ---
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const tileLayer = new TileLayer<XYZ | TileWMS>({
      visible: false,
      zIndex: 0,
    });

    const graticule = new Graticule({
      strokeStyle: new Stroke({
        color: 'rgba(31, 111, 235, 0.22)',
        width: 1,
        lineDash: [4, 4],
      }),
      showLabels: true,
      visible: true,
      zIndex: 5,
      lonLabelStyle: new OlText({
        font: '600 10px "JetBrains Mono", monospace',
        fill: new Fill({ color: '#475569' }),
        stroke: new Stroke({ color: 'rgba(255,255,255,0.85)', width: 2.5 }),
        offsetY: -10,
      }),
      latLabelStyle: new OlText({
        font: '600 10px "JetBrains Mono", monospace',
        fill: new Fill({ color: '#475569' }),
        stroke: new Stroke({ color: 'rgba(255,255,255,0.85)', width: 2.5 }),
        textAlign: 'right',
        offsetX: -6,
      }),
    });

    // Selection & Search Highlight Overlay
    const highlightSource = new VectorSource({ wrapX: false });
    const highlightLayer = new VectorLayer({
      source: highlightSource,
      zIndex: 900,
      style: (feat) => {
        const isPrimary = feat.get('isPrimary') === true;
        return new Style({
          stroke: new Stroke({
            color: isPrimary ? '#ef4444' : '#f59e0b',
            width: isPrimary ? 3.4 : 2.6,
          }),
          fill: new Fill({
            color: isPrimary ? 'rgba(239, 68, 68, 0.16)' : 'rgba(245, 158, 11, 0.16)',
          }),
          image: new CircleStyle({
            radius: 7,
            fill: new Fill({ color: isPrimary ? '#ef4444' : '#f59e0b' }),
            stroke: new Stroke({ color: '#ffffff', width: 2 }),
          }),
        });
      },
    });

    // Subdivision Preview + Visual Corner/Edge/Handle Overlay
    const previewSource = new VectorSource({ wrapX: false });
    const previewLayer = new VectorLayer({
      source: previewSource,
      zIndex: 920,
      style: (feat) => {
        const kind = feat.get('kind');

        if (kind === 'parent-outline') {
          return new Style({
            stroke: new Stroke({
              color: '#0284c7',
              width: 2.5,
              lineDash: [6, 4],
            }),
            fill: new Fill({ color: 'rgba(2, 132, 199, 0.05)' }),
          });
        }

        if (kind === 'ref-edge') {
          return new Style({
            stroke: new Stroke({
              color: '#16a34a',
              width: 5,
            }),
            text: new OlText({
              text: String(feat.get('label') || 'Ref Side'),
              font: '700 10.5px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#15803d' }),
              stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
              placement: 'line',
              overflow: true,
              offsetY: -10,
            }),
          });
        }

        if (kind === 'anchor-pt') {
          return new Style({
            image: new CircleStyle({
              radius: 8,
              fill: new Fill({ color: '#16a34a' }),
              stroke: new Stroke({ color: '#ffffff', width: 2.5 }),
            }),
            text: new OlText({
              text: 'PIVOT',
              font: '700 9.5px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#15803d' }),
              stroke: new Stroke({ color: '#ffffff', width: 3 }),
              offsetY: -15,
            }),
          });
        }

        if (kind === 'corner-label') {
          return new Style({
            image: new CircleStyle({
              radius: 4,
              fill: new Fill({ color: '#0f172a' }),
              stroke: new Stroke({ color: '#ffffff', width: 1.5 }),
            }),
            text: new OlText({
              text: String(feat.get('label') || ''),
              font: '700 10.5px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#0f172a' }),
              stroke: new Stroke({ color: '#ffffff', width: 3 }),
              offsetY: -11,
            }),
          });
        }

        if (kind === 'side-dim') {
          return new Style({
            text: new OlText({
              text: String(feat.get('label') || ''),
              font: '600 9.5px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#334155' }),
              stroke: new Stroke({ color: '#ffffff', width: 3 }),
              overflow: true,
            }),
          });
        }

        if (kind === 'split-line') {
          return new Style({
            stroke: new Stroke({
              color: '#dc2626',
              width: 3,
              lineDash: [7, 5],
            }),
            text: new OlText({
              text: String(feat.get('label') || ''),
              font: '700 11px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#b91c1c' }),
              stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
              placement: 'line',
              overflow: true,
              offsetY: -9,
            }),
          });
        }

        if (kind === 'split-handle') {
          const isActiveHandle = feat.get('dragging') === true;
          return new Style({
            image: new CircleStyle({
              radius: isActiveHandle ? 10 : 8,
              fill: new Fill({ color: '#dc2626' }),
              stroke: new Stroke({ color: '#ffffff', width: 2.8 }),
            }),
            text: new OlText({
              text: String(feat.get('label') || 'N1'),
              font: '700 9.5px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#ffffff' }),
            }),
          });
        }

        const idx = Number(feat.get('partIdx') || 0);
        const palette = [
          'rgba(37, 99, 235, 0.25)',
          'rgba(22, 163, 74, 0.25)',
          'rgba(217, 119, 6, 0.25)',
          'rgba(147, 51, 234, 0.25)',
        ];
        return new Style({
          stroke: new Stroke({ color: '#1e3a8a', width: 2.2 }),
          fill: new Fill({ color: palette[idx % palette.length] }),
          text: new OlText({
            text: String(feat.get('label') || ''),
            font: '700 11.5px "JetBrains Mono", monospace',
            fill: new Fill({ color: '#0f172a' }),
            stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
            overflow: true,
          }),
        });
      },
    });

    // Measure Overlay with Live Per-Segment & Summary Labels
    const measureSource = new VectorSource({ wrapX: false });
    const measureLayer = new VectorLayer({
      source: measureSource,
      zIndex: 930,
      style: (feat, resolution) => {
        const styles: Style[] = [
          new Style({
            stroke: new Stroke({
              color: '#1f6feb',
              width: 2.8,
              lineDash: [6, 4],
            }),
            fill: new Fill({ color: 'rgba(31, 111, 235, 0.14)' }),
          }),
        ];

        const geom = feat.getGeometry();
        if (!geom) return styles;

        const { lengthUnit: lUnit, areaUnit: aUnit, showSegmentLabels: showSegs } =
          measureUnitsRef.current;

        const addSegmentLabels = (coords3857: number[][], isClosedPoly: boolean) => {
          const count = isClosedPoly ? coords3857.length - 1 : coords3857.length - 1;
          for (let i = 0; i < count; i++) {
            const p1 = coords3857[i];
            const p2 = coords3857[i + 1];
            if (!p1 || !p2) continue;

            // Vertex marker
            styles.push(
              new Style({
                geometry: new Point(p1),
                image: new CircleStyle({
                  radius: 4,
                  fill: new Fill({ color: '#1f6feb' }),
                  stroke: new Stroke({ color: '#ffffff', width: 1.5 }),
                }),
              })
            );

            if (!showSegs) continue;
            const pxDist = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / Math.max(resolution, 0.01);
            if (pxDist < 32) continue;

            const u1 = toUTM(p1, 'EPSG:32643');
            const u2 = toUTM(p2, 'EPSG:32643');
            const segM = Math.hypot(u2[0] - u1[0], u2[1] - u1[1]);
            if (segM < 0.05) continue;

            const mid: [number, number] = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5];
            styles.push(
              new Style({
                geometry: new Point(mid),
                text: new OlText({
                  text: formatLength(segM, lUnit),
                  font: '700 10px "JetBrains Mono", monospace',
                  fill: new Fill({ color: '#1e3a8a' }),
                  stroke: new Stroke({ color: '#ffffff', width: 3.2 }),
                  offsetY: -8,
                  overflow: true,
                }),
              })
            );
          }

          if (!isClosedPoly && coords3857.length > 0) {
            styles.push(
              new Style({
                geometry: new Point(coords3857[coords3857.length - 1]),
                image: new CircleStyle({
                  radius: 4.5,
                  fill: new Fill({ color: '#dc2626' }),
                  stroke: new Stroke({ color: '#ffffff', width: 1.5 }),
                }),
              })
            );
          }
        };

        if (geom instanceof LineStringGeom) {
          const coords = geom.getCoordinates();
          addSegmentLabels(coords, false);
          if (coords.length >= 2) {
            const utmPts = coords.map((c) => toUTM(c, 'EPSG:32643'));
            let totalM = 0;
            for (let i = 0; i < utmPts.length - 1; i++) {
              totalM += Math.hypot(
                utmPts[i + 1][0] - utmPts[i][0],
                utmPts[i + 1][1] - utmPts[i][1]
              );
            }
            const brg = computeBearingFromUTM(utmPts[0], utmPts[utmPts.length - 1]);
            styles.push(
              new Style({
                geometry: new Point(coords[coords.length - 1]),
                text: new OlText({
                  text: `${formatLength(totalM, lUnit)} · ${formatBearingDMS(brg)}`,
                  font: '700 11px "JetBrains Mono", monospace',
                  fill: new Fill({ color: '#0f172a' }),
                  stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
                  offsetY: -16,
                  overflow: true,
                }),
              })
            );
          }
        } else if (geom instanceof PolygonGeom) {
          const ring = geom.getCoordinates()[0] || [];
          addSegmentLabels(ring, true);
          if (ring.length >= 4) {
            const utmRing = ring.map((c) => toUTM(c, 'EPSG:32643'));
            const areaSqm = ringAreaUTM(utmRing);
            const perimM = ringPerimeterUTM(utmRing);
            styles.push(
              new Style({
                geometry: geom.getInteriorPoint(),
                text: new OlText({
                  text: `${formatArea(areaSqm, aUnit)}\nPerim: ${formatLength(perimM, lUnit)}`,
                  font: '700 11px "JetBrains Mono", monospace',
                  fill: new Fill({ color: '#0f172a' }),
                  stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
                  overflow: true,
                }),
              })
            );
          }
        }

        return styles;
      },
    });

    // Picked Coordinate Pins Overlay
    const pickedCoordSource = new VectorSource({ wrapX: false });
    const pickedCoordLayer = new VectorLayer({
      source: pickedCoordSource,
      zIndex: 935,
      style: (feat) =>
        new Style({
          image: new CircleStyle({
            radius: 6.5,
            fill: new Fill({ color: '#7c3aed' }),
            stroke: new Stroke({ color: '#ffffff', width: 2 }),
          }),
          text: new OlText({
            text: String(feat.get('label') || ''),
            font: '700 10px "JetBrains Mono", monospace',
            fill: new Fill({ color: '#5b21b6' }),
            stroke: new Stroke({ color: '#ffffff', width: 3 }),
            offsetY: -13,
          }),
        }),
    });

    // Team Walk Breadcrumb Trail Overlay
    const teamTrailSource = new VectorSource({ wrapX: false });
    const teamTrailLayer = new VectorLayer({
      source: teamTrailSource,
      zIndex: 945,
      style: (feat) => {
        if (feat.get('kind') === 'trail-line') {
          return new Style({
            stroke: new Stroke({
              color: '#059669',
              width: 3.2,
              lineDash: [8, 5],
            }),
          });
        }
        return new Style({
          image: new CircleStyle({
            radius: 3.8,
            fill: new Fill({ color: '#10b981' }),
            stroke: new Stroke({ color: '#ffffff', width: 1.5 }),
          }),
        });
      },
    });

    // GPS Accuracy & Position Overlay
    const gpsSource = new VectorSource({ wrapX: false });
    const gpsLayer = new VectorLayer({
      source: gpsSource,
      zIndex: 950,
      style: (feat) => {
        if (feat.get('kind') === 'accuracy') {
          return new Style({
            stroke: new Stroke({ color: 'rgba(37, 99, 235, 0.55)', width: 1.5 }),
            fill: new Fill({ color: 'rgba(37, 99, 235, 0.12)' }),
          });
        }
        return new Style({
          image: new CircleStyle({
            radius: 7,
            fill: new Fill({ color: '#2563eb' }),
            stroke: new Stroke({ color: '#ffffff', width: 2.5 }),
          }),
        });
      },
    });

    // Multi-User Live Team GPS Fleet Overlay
    const teamGpsSource = new VectorSource({ wrapX: false });
    const teamGpsLayer = new VectorLayer({
      source: teamGpsSource,
      zIndex: 955,
      style: (feat) => {
        const kind = feat.get('kind');
        const state = feat.get('presenceState') as 'active' | 'idle' | 'offline';
        const isSelf = feat.get('isSelf') === true;
        const isFollowed = feat.get('isFollowed') === true;

        const baseColor =
          state === 'active'
            ? '#16a34a'
            : state === 'idle'
              ? '#d97706'
              : '#64748b';

        const fillAlpha =
          state === 'active'
            ? 'rgba(22, 163, 74, 0.10)'
            : state === 'idle'
              ? 'rgba(217, 119, 6, 0.10)'
              : 'rgba(100, 116, 139, 0.08)';

        if (kind === 'team-accuracy') {
          return new Style({
            stroke: new Stroke({
              color: baseColor,
              width: isFollowed ? 2 : 1.2,
              lineDash: [4, 4],
            }),
            fill: new Fill({ color: fillAlpha }),
          });
        }

        const labelText = String(feat.get('label') || '');
        if (kind === 'team-label-only') {
          return new Style({
            text: new OlText({
              text: labelText,
              font: '700 11px "Inter", system-ui, sans-serif',
              fill: new Fill({ color: '#1d4ed8' }),
              stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
              offsetY: -18,
            }),
          });
        }

        const headingDeg = feat.get('headingDeg');
        const styles: Style[] = [
          new Style({
            image: new CircleStyle({
              radius: isFollowed ? 9.5 : 7.5,
              fill: new Fill({ color: isSelf ? '#2563eb' : baseColor }),
              stroke: new Stroke({
                color: isFollowed ? '#fde047' : '#ffffff',
                width: isFollowed ? 3 : 2.5,
              }),
            }),
            text: new OlText({
              text: labelText,
              font: '700 11px "Inter", system-ui, sans-serif',
              fill: new Fill({ color: state === 'offline' ? '#475569' : '#0f172a' }),
              stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
              offsetY: -17,
            }),
          }),
        ];

        if (typeof headingDeg === 'number' && Number.isFinite(headingDeg)) {
          styles.push(
            new Style({
              image: new RegularShape({
                points: 3,
                radius: 5,
                rotation: (headingDeg * Math.PI) / 180,
                displacement: [0, 12],
                fill: new Fill({ color: isSelf ? '#1d4ed8' : baseColor }),
                stroke: new Stroke({ color: '#ffffff', width: 1.5 }),
              }),
            })
          );
        }
        return styles;
      },
    });

    // QGIS Live Snap Indicator Overlay (Vertex Square / Midpoint Triangle / Edge Circle)
    const snapSource = new VectorSource({ wrapX: false });
    const snapLayer = new VectorLayer({
      source: snapSource,
      zIndex: 965,
      style: (feat) => {
        const snapType = feat.get('snapType');
        if (snapType === 'vertex') {
          return new Style({
            image: new RegularShape({
              points: 4,
              radius: 7.5,
              angle: Math.PI / 4,
              fill: new Fill({ color: 'rgba(217, 70, 239, 0.22)' }),
              stroke: new Stroke({ color: '#d946ef', width: 2.4 }),
            }),
            text: new OlText({
              text: 'VERTEX',
              font: '700 9px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#a21caf' }),
              stroke: new Stroke({ color: '#ffffff', width: 2.8 }),
              offsetY: -13,
            }),
          });
        }
        if (snapType === 'midpoint') {
          return new Style({
            image: new RegularShape({
              points: 3,
              radius: 8,
              angle: 0,
              fill: new Fill({ color: 'rgba(245, 158, 11, 0.22)' }),
              stroke: new Stroke({ color: '#f59e0b', width: 2.4 }),
            }),
            text: new OlText({
              text: 'MID',
              font: '700 9px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#b45309' }),
              stroke: new Stroke({ color: '#ffffff', width: 2.8 }),
              offsetY: -13,
            }),
          });
        }
        return new Style({
          image: new CircleStyle({
            radius: 6.5,
            fill: new Fill({ color: 'rgba(6, 182, 212, 0.22)' }),
            stroke: new Stroke({ color: '#0891b2', width: 2.4 }),
          }),
          text: new OlText({
            text: 'EDGE',
            font: '700 9px "JetBrains Mono", monospace',
            fill: new Fill({ color: '#0e7490' }),
            stroke: new Stroke({ color: '#ffffff', width: 2.8 }),
            offsetY: -13,
          }),
        });
      },
    });

    const view = new View({
      center: fromLonLat4326([77.826, 15.729]),
      zoom: 15,
      maxZoom: 23,
      minZoom: 4,
    });

    const map = new Map({
      target: mapContainerRef.current,
      layers: [
        tileLayer,
        graticule,
        highlightLayer,
        previewLayer,
        measureLayer,
        pickedCoordLayer,
        teamTrailLayer,
        gpsLayer,
        teamGpsLayer,
        snapLayer,
      ],
      view,
      controls: [
        new ScaleLine({ units: 'metric' }),
        new Attribution({ collapsible: true }),
      ],
    });

    tileLayerRef.current = tileLayer;
    graticuleRef.current = graticule;
    highlightSourceRef.current = highlightSource;
    previewSourceRef.current = previewSource;
    measureSourceRef.current = measureSource;
    measureLayerRef.current = measureLayer;
    pickedCoordSourceRef.current = pickedCoordSource;
    teamTrailSourceRef.current = teamTrailSource;
    gpsSourceRef.current = gpsSource;
    teamGpsSourceRef.current = teamGpsSource;
    snapSourceRef.current = snapSource;
    mapRef.current = map;

    const syncViewMetrics = () => {
      const c = view.getCenter();
      if (c) setCenter3857([c[0], c[1]]);
      setZoom(view.getZoom() ?? 15);
      setRotationRad(view.getRotation() ?? 0);
      const ext = view.calculateExtent(map.getSize());
      const ext4326 = transformExtent(ext, 'EPSG:3857', 'EPSG:4326');
      setViewBbox4326([ext4326[0], ext4326[1], ext4326[2], ext4326[3]]);
    };

    map.on('moveend', syncViewMetrics);
    view.on('change:rotation', () => setRotationRad(view.getRotation() ?? 0));

    // Live Cursor & Visual Snap Indicator on pointermove
    map.on('pointermove', (evt) => {
      if (evt.dragging) return;
      setCursor3857([evt.coordinate[0], evt.coordinate[1]]);
      const pm = pickModeRef.current;
      const mm = measureModeRef.current;
      const dm = drawModeRef.current;
      const at = activeToolRef.current;
      const snapCfg = snapRef.current;

      const shouldShowSnap =
        snapCfg.enabled &&
        (mm !== 'none' ||
          (at === 'digitize' && dm !== 'none') ||
          pm === 'pick-coord' ||
          pm === 'subdivide-anchor' ||
          pm === 'subdivide-line');

      if (!shouldShowSnap) {
        if (snapSource.getFeatures().length > 0) snapSource.clear();
        return;
      }

      const bypass = Boolean(evt.originalEvent && (evt.originalEvent as MouseEvent).altKey);
      const targetIds =
        snapCfg.snapAllVisibleLayers !== false
          ? layersRef.current.filter((l) => l.visible).map((l) => l.id)
          : activeLayerIdRef.current
            ? [activeLayerIdRef.current]
            : [];

      const cand = findSnapCandidate3857(
        map,
        evt.coordinate as [number, number],
        vectorSourcesRef.current,
        targetIds,
        snapCfg,
        bypass
      );

      snapSource.clear(true);
      if (cand.snapped && cand.snapType) {
        snapSource.addFeature(
          new Feature({
            geometry: new Point(cand.coord3857),
            snapType: cand.snapType,
          })
        );
      }
      snapSource.changed();
    });

    // Map Click Handler: Pick Modes & Overlapping Multi-Feature Inspector
    map.on('singleclick', (evt) => {
      const currentPick = pickModeRef.current;
      const currentMeasure = measureModeRef.current;
      const currentDraw = drawModeRef.current;
      const currentTool = activeToolRef.current;

      // Ignore clicks while actively drawing sketches or boxes
      if (
        currentMeasure !== 'none' ||
        currentPick === 'subdivide-line' ||
        currentPick === 'offline-bbox' ||
        currentPick === 'box-select' ||
        (currentTool === 'digitize' &&
          currentDraw !== 'none' &&
          currentDraw !== 'modify')
      ) {
        return;
      }

      const snapCfg = snapRef.current;
      const bypass = Boolean(evt.originalEvent && (evt.originalEvent as MouseEvent).altKey);
      const targetSnapLayerIds =
        snapCfg.snapAllVisibleLayers !== false
          ? layersRef.current.filter((l) => l.visible).map((l) => l.id)
          : activeLayerIdRef.current
            ? [activeLayerIdRef.current]
            : [];

      // 1. Coordinate Picker Mode
      if (currentPick === 'pick-coord') {
        const cand = findSnapCandidate3857(
          map,
          evt.coordinate as [number, number],
          vectorSourcesRef.current,
          targetSnapLayerIds,
          snapCfg,
          bypass
        );
        const final3857 = cand.snapped
          ? cand.coord3857
          : (evt.coordinate as [number, number]);
        const utm = toUTM(final3857, 'EPSG:32643');
        setPickedCoords((prev) => [
          {
            id: `pt-${Date.now()}-${prev.length + 1}`,
            coord3857: final3857,
            snappedLabel: cand.snapped && cand.snapType ? `Snapped (${cand.snapType})` : undefined,
          },
          ...prev,
        ]);
        notify(
          `Picked E ${utm[0].toFixed(2)}m, N ${utm[1].toFixed(2)}m${
            cand.snapped ? ` [${cand.snapType}]` : ''
          }`,
          'success'
        );
        return;
      }

      // 2. Subdivision Reference Side (Edge) Pick Mode
      if (currentPick === 'subdivide-edge') {
        const parcels = selectedSubdivideParcelsRef.current;
        const combined = combineParcelsToSingleFeature(parcels.map((p) => p.feature));
        if (combined) {
          const edges = extractOuterRingEdges(combined);
          const click4326 = toLonLat4326(evt.coordinate);
          const loc = findNearestBoundaryLocation(click4326, edges);
          setPickedSubdivideEdgeIndex(loc.nearestEdgeIndex);
          const chosen = edges[loc.nearestEdgeIndex];
          if (chosen) {
            notify(
              `Selected Side ${chosen.fromLabel}→${chosen.toLabel} (${chosen.lengthM.toFixed(2)} m)`,
              'success'
            );
          }
        }
        setPickMode(null);
        return;
      }

      // 3. Subdivision Fixed Anchor Point Pick Mode
      if (currentPick === 'subdivide-anchor') {
        const cand = findSnapCandidate3857(
          map,
          evt.coordinate as [number, number],
          vectorSourcesRef.current,
          targetSnapLayerIds,
          snapCfg,
          bypass
        );
        const base4326 = toLonLat4326(cand.snapped ? cand.coord3857 : evt.coordinate);
        const parcels = selectedSubdivideParcelsRef.current;
        const combined = combineParcelsToSingleFeature(parcels.map((p) => p.feature));
        let anchor4326 = base4326;
        if (combined) {
          const edges = extractOuterRingEdges(combined);
          const loc = findNearestBoundaryLocation(base4326, edges);
          if (loc.edgeDistanceM <= 4.0) {
            anchor4326 = loc.snappedBoundary4326;
          }
        }
        setPickedSubdivideAnchor4326(anchor4326);
        setPickMode(null);
        notify('Fixed pivot point captured on parcel', 'success');
        return;
      }

      // 4. Collect ALL overlapping features at clicked pixel across visible layers
      const rawHits: Array<{ olFeature: Feature; layerId: string }> = [];
      const seenKeys = new Set<string>();

      map.forEachFeatureAtPixel(
        evt.pixel,
        (feat, layer) => {
          if (!layer) return;
          const lid = layer.get('layerId') as string | undefined;
          if (!lid) return;
          const olF = feat as Feature;
          const fid = String(olF.getId() ?? olF.get('_fid') ?? '');
          const key = `${lid}::${fid}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            rawHits.push({ olFeature: olF, layerId: lid });
          }
        },
        { hitTolerance: 6 }
      );

      if (rawHits.length === 0) {
        if (!currentPick) {
          setInspectedHits([]);
          setInspectedIndex(0);
          highlightSource.clear();
        }
        return;
      }

      const hits4326: InspectedFeatureHit[] = rawHits.map(({ olFeature, layerId }) => {
        const fid = String(olFeature.getId() ?? olFeature.get('_fid') ?? '');
        const gj = olGeoJSON.writeFeatureObject(olFeature, {
          dataProjection: 'EPSG:4326',
          featureProjection: 'EPSG:3857',
        }) as GJFeature<GJGeometry>;
        gj.id = fid;
        if (gj.properties) delete gj.properties._fid;
        const layerMeta = layersRef.current.find((l) => l.id === layerId);
        return {
          layerId,
          layerName: layerMeta?.name || 'Layer',
          featureId: fid,
          feature: gj,
        };
      });

      const primaryHit = hits4326[0];

      // 5. Subdivision Parcel Pick (Single Replace or Multi-Polygon Append)
      if (
        currentPick === 'subdivide-parcel-replace' ||
        currentPick === 'subdivide-parcel-append'
      ) {
        const polyHit = hits4326.find(
          (h) => h.feature.geometry.type === 'Polygon' || h.feature.geometry.type === 'MultiPolygon'
        );
        if (!polyHit) {
          notify('Please tap a Polygon parcel feature for subdivision', 'warning');
          return;
        }
        const parcelItem: SelectedParcelItem = {
          layerId: polyHit.layerId,
          featureId: polyHit.featureId,
          feature: polyHit.feature as GJFeature<GJPolygon | GJMultiPolygon>,
        };

        if (currentPick === 'subdivide-parcel-replace') {
          setSelectedSubdivideParcels([parcelItem]);
          setPickedSubdivideEdgeIndex(null);
          setPickedSubdivideAnchor4326(null);
          setDrawnSplitLine4326(null);
          setManualDragPreview(null);
          notify(
            `Parcel LPM ${polyHit.feature.properties?.['LP_No.'] ?? polyHit.featureId} loaded`,
            'success'
          );
        } else {
          setSelectedSubdivideParcels((prev) => {
            const exists = prev.some(
              (p) => p.layerId === parcelItem.layerId && p.featureId === parcelItem.featureId
            );
            const next = exists
              ? prev.filter(
                  (p) => !(p.layerId === parcelItem.layerId && p.featureId === parcelItem.featureId)
                )
              : [...prev, parcelItem];
            notify(
              exists
                ? `Removed LPM ${polyHit.feature.properties?.['LP_No.'] ?? polyHit.featureId} (${next.length} selected)`
                : `Added LPM ${polyHit.feature.properties?.['LP_No.'] ?? polyHit.featureId} (${next.length} parcels combined)`,
              'success'
            );
            return next;
          });
          setPickedSubdivideEdgeIndex(null);
          setManualDragPreview(null);
        }

        setPickMode(null);
        setActiveTool('subdivide');
        return;
      }

      // 6. FMB Sketch Parcel Pick
      if (currentPick === 'fmb-parcel') {
        const polyHit = hits4326.find(
          (h) => h.feature.geometry.type === 'Polygon' || h.feature.geometry.type === 'MultiPolygon'
        );
        if (!polyHit) {
          notify('Please select a Polygon parcel for FMB Sketch', 'warning');
          return;
        }
        setFmbParcel({
          layerId: polyHit.layerId,
          featureId: polyHit.featureId,
          feature: polyHit.feature as GJFeature<GJPolygon | GJMultiPolygon>,
        });
        setPickMode(null);
        setFmbModalOpen(true);
        return;
      }

      // 7. Shift+Click or Digitize Multi-Select for Merge / Delete / Export
      const isShift = Boolean(evt.originalEvent && (evt.originalEvent as MouseEvent).shiftKey);
      if (isShift || (currentTool === 'digitize' && currentDraw === 'none')) {
        setActiveLayerId(primaryHit.layerId);
        setSelectedFeatureIds((prev) => {
          const next = new Set(prev);
          if (next.has(primaryHit.featureId)) next.delete(primaryHit.featureId);
          else next.add(primaryHit.featureId);
          return next;
        });
        return;
      }

      // 8. Standard Overlapping Multi-Feature Inspector Popup
      setInspectedHits(hits4326);
      setInspectedIndex(0);
    });

    return () => {
      map.setTarget(undefined);
      mapRef.current = null;
    };
  }, [notify]);

  // --- Interactive 60fps N1 / N2 Subdivision Split-Node Dragging (Mouse + Touch) ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const viewport = map.getViewport();
    if (!viewport) return;

    let draggingNode: 0 | 1 | null = null;
    let activePointerId: number | null = null;
    let rafId: number | null = null;
    let latestCoord3857: [number, number] | null = null;

    const findHitHandle = (evt: PointerEvent): 0 | 1 | null => {
      if (activeToolRef.current !== 'subdivide') return null;
      const cfg = subdivisionOverlayCfgRef.current;
      const prev = subdivisionPreviewRef.current;
      if (!cfg?.interactiveHandles || !prev?.splitEndpoints4326) return null;

      const px = map.getEventPixel(evt);
      const ep0 = fromLonLat4326(prev.splitEndpoints4326[0]);
      const ep1 = fromLonLat4326(prev.splitEndpoints4326[1]);
      const p0 = map.getPixelFromCoordinate(ep0);
      const p1 = map.getPixelFromCoordinate(ep1);

      const d0 = p0 ? Math.hypot(px[0] - p0[0], px[1] - p0[1]) : Infinity;
      const d1 = p1 ? Math.hypot(px[0] - p1[0], px[1] - p1[1]) : Infinity;
      const hitRadius = evt.pointerType === 'touch' ? 26 : 18;

      if (d0 <= hitRadius && d0 <= d1) return 0;
      if (d1 <= hitRadius) return 1;
      return null;
    };

    const onPointerDown = (evt: PointerEvent) => {
      const hit = findHitHandle(evt);
      if (hit === null) return;

      draggingNode = hit;
      activePointerId = evt.pointerId;
      evt.stopPropagation();
      evt.preventDefault();
      try {
        viewport.setPointerCapture(evt.pointerId);
      } catch {
        // Ignore if synthetic pointer event
      }
      setMapDragPanEnabled(map, false);
      viewport.style.cursor = 'grabbing';
    };

    const runDragSolve = () => {
      rafId = null;
      if (draggingNode === null || !latestCoord3857) return;
      const prev = subdivisionPreviewRef.current;
      const cfg = subdivisionOverlayCfgRef.current;
      const parcels = selectedSubdivideParcelsRef.current;
      if (!prev?.splitEndpoints4326 || !cfg || parcels.length === 0) return;

      const next4326 = toLonLat4326(latestCoord3857);
      const solved = solveInteractiveSplitNodeDrag(
        parcels.map((p) => p.feature),
        prev.splitEndpoints4326,
        draggingNode,
        next4326,
        cfg.lockTargetArea,
        cfg.targetAreaSqm,
        cfg.flipSide
      );
      if (solved) {
        setManualDragPreview(solved);
        setSubdivisionPreview(solved);
      }
    };

    const onPointerMove = (evt: PointerEvent) => {
      if (draggingNode !== null) {
        if (activePointerId !== null && evt.pointerId !== activePointerId) return;
        evt.stopPropagation();
        evt.preventDefault();
        latestCoord3857 = map.getEventCoordinate(evt) as [number, number];
        if (rafId === null) {
          rafId = window.requestAnimationFrame(runDragSolve);
        }
        return;
      }

      // Hover cursor cue on desktop when hovering over N1 or N2
      if (evt.pointerType === 'mouse' && activeToolRef.current === 'subdivide') {
        const hit = findHitHandle(evt);
        if (hit !== null) {
          viewport.style.cursor = 'grab';
        } else if (viewport.style.cursor === 'grab') {
          viewport.style.cursor = '';
        }
      }
    };

    const finishDrag = (evt: PointerEvent) => {
      if (draggingNode === null) return;
      if (activePointerId !== null && evt.pointerId !== activePointerId) return;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      try {
        viewport.releasePointerCapture(evt.pointerId);
      } catch {
        // Ignore
      }
      draggingNode = null;
      activePointerId = null;
      latestCoord3857 = null;
      viewport.style.cursor = '';
      setMapDragPanEnabled(map, true);
    };

    viewport.addEventListener('pointerdown', onPointerDown, { capture: true });
    viewport.addEventListener('pointermove', onPointerMove, { capture: true });
    viewport.addEventListener('pointerup', finishDrag, { capture: true });
    viewport.addEventListener('pointercancel', finishDrag, { capture: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      viewport.removeEventListener('pointerdown', onPointerDown, { capture: true });
      viewport.removeEventListener('pointermove', onPointerMove, { capture: true });
      viewport.removeEventListener('pointerup', finishDrag, { capture: true });
      viewport.removeEventListener('pointercancel', finishDrag, { capture: true });
    };
  }, []);

  // --- Refresh Measure Layer Immediately When Units or Segment Toggle Changes ---
  useEffect(() => {
    measureLayerRef.current?.changed();
  }, [lengthUnit, areaUnit, showSegmentLabels]);

  // --- Render Picked Coordinates on Map ---
  useEffect(() => {
    const src = pickedCoordSourceRef.current;
    if (!src) return;
    src.clear(true);
    pickedCoords.forEach((pt, i) => {
      const num = pickedCoords.length - i;
      src.addFeature(
        new Feature({
          geometry: new Point(pt.coord3857),
          label: `#${num}`,
        })
      );
    });
    src.changed();
  }, [pickedCoords]);

  // --- Bootstrap Saved State + Bundled Chanugondla Cadastral Dataset ---
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        const [prefs, storedLayers, adangalList, subList, savedDirHandle] = await Promise.all([
          loadUIPreferences(),
          loadAllStoredLayers(),
          loadAdangalRecords(),
          loadSubdivisionRecords(),
          loadDirectoryHandle(),
        ]);

        if (cancelled) return;

        if (prefs.theme) setTheme(prefs.theme);
        if (prefs.activeBasemap) setActiveBasemap(prefs.activeBasemap);
        if (prefs.customXyzUrl) setCustomXyzUrl(prefs.customXyzUrl);
        if (prefs.wmsConfig) setWmsConfig(prefs.wmsConfig);
        if (prefs.showGraticule !== undefined) setShowGraticule(prefs.showGraticule);
        if (prefs.strictOfflineLock !== undefined) setStrictOfflineLock(prefs.strictOfflineLock);
        if (prefs.snap) setSnap({ ...DEFAULT_SNAP, ...prefs.snap });
        if (prefs.controls && prefs.controls.length > 0) setControls(prefs.controls);

        setCachedAdangal(adangalList);
        setSavedSplits(subList);
        if (savedDirHandle) {
          setDirectoryHandle(savedDirHandle);
          setConnectedFolderName(`${savedDirHandle.name} (tap Sync to reconnect)`);
        }

        let initialLayers: StoredLayerRecord[] = storedLayers;

        // First-run: Load bundled Chanugondla.geojson (4,467 cadastral parcels in EPSG:32643)
        if (initialLayers.length === 0) {
          try {
            const resp = await fetch('/layers/Chanugondla.geojson');
            if (resp.ok) {
              const rawJson = (await resp.json()) as Record<string, unknown>;
              const parsed = normalizeRawGeoJSONTo4326(rawJson);
              const bundledRecord: StoredLayerRecord = {
                id: 'layer-chanugondla',
                name: 'Chanugondla Parcels (LPM)',
                visible: true,
                locked: false,
                opacity: 1,
                zIndex: 1,
                nativeCRS: parsed.detectedCRS,
                geometryType: 'Polygon',
                featureCount: parsed.fc4326.features.length,
                sourceType: 'bundled',
                symbology: {
                  ...DEFAULT_CADASTRAL_SYMBOLOGY,
                  labelField: 'LP_No.',
                },
                updatedAt: Date.now(),
                geojson: parsed.fc4326,
              };
              await saveStoredLayer(bundledRecord);
              initialLayers = [bundledRecord];
            }
          } catch {
            // Works cleanly even if no bundled file is present
          }
        }

        if (cancelled) return;

        for (const rec of initialLayers) {
          mountVectorLayerOnMap(rec);
        }

        const metaList: GISLayer[] = initialLayers.map(({ geojson: _g, ...meta }) => meta);
        setLayers(metaList);
        if (metaList.length > 0) {
          setActiveLayerId(metaList[0].id);
          const firstSrc = vectorSourcesRef.current.get(metaList[0].id);
          const map = mapRef.current;
          if (firstSrc && map && firstSrc.getFeatures().length > 0) {
            const ext = firstSrc.getExtent();
            if (ext && ext.every(Number.isFinite)) {
              map.getView().fit(ext, { padding: [48, 48, 48, 48], maxZoom: 17, duration: 350 });
            }
          }
        }
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, [mountVectorLayerOnMap]);

  // --- Persist UI Preferences ---
  useEffect(() => {
    if (bootstrapping) return;
    saveUIPreferences({
      theme,
      activeBasemap,
      customXyzUrl,
      wmsConfig,
      showGraticule,
      strictOfflineLock,
      snap,
      controls,
    }).catch(() => {});
  }, [
    bootstrapping,
    theme,
    activeBasemap,
    customXyzUrl,
    wmsConfig,
    showGraticule,
    strictOfflineLock,
    snap,
    controls,
  ]);

  // --- Sync Basemap (XYZ + OGC WMS) & Graticule Layers ---
  const refreshBasemapLayer = useCallback(() => {
    const tl = tileLayerRef.current;
    if (!tl) return;

    if (activeBasemap === 'grid-only') {
      tl.setVisible(false);
      return;
    }

    if (activeBasemap === 'wms') {
      if (strictOfflineLock || !wmsConfig.url.trim() || !wmsConfig.layers.trim()) {
        tl.setVisible(false);
        return;
      }
      const wmsSource = new TileWMS({
        url: wmsConfig.url.trim(),
        params: {
          LAYERS: wmsConfig.layers.trim(),
          FORMAT: wmsConfig.format || 'image/png',
          TRANSPARENT: wmsConfig.transparent !== false,
          TILED: true,
        },
        crossOrigin: 'anonymous',
      });
      tl.setSource(wmsSource);
      tl.setVisible(true);
      return;
    }

    const xyzSource = createOfflineAwareXYZSource(activeBasemap, customXyzUrl);
    if (!xyzSource) {
      tl.setVisible(false);
    } else {
      tl.setSource(xyzSource);
      tl.setVisible(true);
    }
  }, [activeBasemap, customXyzUrl, wmsConfig, strictOfflineLock, createOfflineAwareXYZSource]);

  useEffect(() => {
    refreshBasemapLayer();
  }, [refreshBasemapLayer]);

  useEffect(() => {
    if (graticuleRef.current) {
      graticuleRef.current.setVisible(showGraticule);
    }
  }, [showGraticule]);

  // --- Sync Highlight Overlay When Selection or Inspected Feature Changes ---
  useEffect(() => {
    const hSrc = highlightSourceRef.current;
    if (!hSrc) return;
    hSrc.clear(true);

    // Highlight active inspected feature
    const currentHit = inspectedHits[inspectedIndex];
    if (currentHit) {
      const lSrc = vectorSourcesRef.current.get(currentHit.layerId);
      const f = lSrc?.getFeatureById(currentHit.featureId);
      if (f) {
        const clone = f.clone();
        clone.set('isPrimary', true);
        hSrc.addFeature(clone);
      }
    }

    // Highlight multi-selected features in active layer
    if (activeLayerId && selectedFeatureIds.size > 0) {
      const lSrc = vectorSourcesRef.current.get(activeLayerId);
      if (lSrc) {
        selectedFeatureIds.forEach((fid) => {
          const f = lSrc.getFeatureById(fid);
          if (f) {
            const clone = f.clone();
            clone.set('isPrimary', false);
            hSrc.addFeature(clone);
          }
        });
      }
    }
    hSrc.changed();
  }, [inspectedHits, inspectedIndex, activeLayerId, selectedFeatureIds, layerDataVersion]);

  // --- Sync Subdivision Preview, Corner Labels, Reference Side, Anchor & N1/N2 Handles ---
  useEffect(() => {
    const pSrc = previewSourceRef.current;
    if (!pSrc) return;
    pSrc.clear(true);

    const showSubdivideVisuals = activeTool === 'subdivide' || Boolean(subdivisionPreview);
    if (!showSubdivideVisuals) {
      pSrc.changed();
      return;
    }

    // 1. Selected parent outlines (when preview not yet solved or multi-parcel context)
    if (!subdivisionPreview && selectedSubdivideParcels.length > 0) {
      selectedSubdivideParcels.forEach((p) => {
        const olFeat = olGeoJSON.readFeature(p.feature, {
          dataProjection: 'EPSG:4326',
          featureProjection: 'EPSG:3857',
        }) as Feature;
        olFeat.set('kind', 'parent-outline');
        pSrc.addFeature(olFeat);
      });
    }

    // 2. Subdivided sub-parcel polygons + optional side dimensions
    if (subdivisionPreview) {
      subdivisionPreview.parts.forEach((part, idx) => {
        const olFeat = olGeoJSON.readFeature(part, {
          dataProjection: 'EPSG:4326',
          featureProjection: 'EPSG:3857',
        }) as Feature;
        const acres = (subdivisionPreview.partAreasSqm[idx] / SQM_PER_ACRE).toFixed(3);
        const lpLabel = String(part.properties?.['LP_No.'] || `Part ${idx + 1}`);
        olFeat.set('kind', 'part');
        olFeat.set('partIdx', idx);
        olFeat.set('label', `${lpLabel}\n${acres} ac`);
        pSrc.addFeature(olFeat);
      });

      if (subdivisionOverlayCfg?.showSideDimensions && subdivisionPreview.partOuterEdges) {
        const seenMids = new Set<string>();
        subdivisionPreview.partOuterEdges.forEach((edgeList) => {
          edgeList.forEach((ed) => {
            if (ed.lengthM < 1.0) return;
            const key = `${ed.mid4326[0].toFixed(6)},${ed.mid4326[1].toFixed(6)}`;
            if (seenMids.has(key)) return;
            seenMids.add(key);
            pSrc.addFeature(
              new Feature({
                geometry: new Point(fromLonLat4326(ed.mid4326)),
                kind: 'side-dim',
                label: `${ed.lengthM.toFixed(1)}m`,
              })
            );
          });
        });
      }

      subdivisionPreview.splitLines4326.forEach((ln, idx) => {
        const olLine = olGeoJSON.readFeature(ln, {
          dataProjection: 'EPSG:4326',
          featureProjection: 'EPSG:3857',
        }) as Feature;
        olLine.set('kind', 'split-line');
        const lenM = subdivisionPreview.splitLineLengthsM[idx];
        const brg = subdivisionPreview.splitLineBearingsDeg[idx];
        olLine.set(
          'label',
          lenM
            ? `${lenM.toFixed(2)} m${brg !== undefined ? ` · ${formatBearingDMS(brg)}` : ''}`
            : ''
        );
        pSrc.addFeature(olLine);
      });
    }

    // 3. Corner labels (A, B, C...), Highlighted Reference Side & Fixed Anchor Pivot
    if (activeTool === 'subdivide' && subdivisionOverlayCfg) {
      subdivisionOverlayCfg.edges.slice(0, 26).forEach((ed) => {
        pSrc.addFeature(
          new Feature({
            geometry: new Point(fromLonLat4326(ed.p1_4326)),
            kind: 'corner-label',
            label: ed.fromLabel,
          })
        );
      });

      if (subdivisionOverlayCfg.activeEdge4326) {
        const [a, b] = subdivisionOverlayCfg.activeEdge4326;
        pSrc.addFeature(
          new Feature({
            geometry: new LineStringGeom([fromLonLat4326(a), fromLonLat4326(b)]),
            kind: 'ref-edge',
            label: 'Reference Side',
          })
        );
      }

      if (subdivisionOverlayCfg.anchorPoint4326) {
        pSrc.addFeature(
          new Feature({
            geometry: new Point(fromLonLat4326(subdivisionOverlayCfg.anchorPoint4326)),
            kind: 'anchor-pt',
          })
        );
      }

      // 4. Interactive N1 / N2 Split-Line Drag Handles
      if (subdivisionOverlayCfg.interactiveHandles && subdivisionPreview?.splitEndpoints4326) {
        const [ep0, ep1] = subdivisionPreview.splitEndpoints4326;
        pSrc.addFeature(
          new Feature({
            geometry: new Point(fromLonLat4326(ep0)),
            kind: 'split-handle',
            nodeIndex: 0,
            label: 'N1',
          })
        );
        pSrc.addFeature(
          new Feature({
            geometry: new Point(fromLonLat4326(ep1)),
            kind: 'split-handle',
            nodeIndex: 1,
            label: 'N2',
          })
        );
      }
    }

    pSrc.changed();
  }, [activeTool, subdivisionPreview, subdivisionOverlayCfg, selectedSubdivideParcels]);

  // --- Manage OpenLayers Draw / Modify / Snap / Box Interactions ---
  useEffect(() => {
    const map = mapRef.current;
    const mSrc = measureSourceRef.current;
    if (!map || !mSrc) return;

    const cleanupInteractions: Array<Draw | Modify | Snap> = [];
    activeDrawRef.current = null;

    // Disable DragPan during box-draw gestures so single-finger touch drags draw the box cleanly
    const needsBoxDragLock =
      pickMode === 'offline-bbox' ||
      pickMode === 'box-select' ||
      (activeTool === 'digitize' && drawMode === 'Box');
    setMapDragPanEnabled(map, !needsBoxDragLock);

    const attachSnapInteractions = () => {
      if (!snap.enabled) return;
      const targetIds =
        snap.snapAllVisibleLayers !== false
          ? layers.filter((l) => l.visible).map((l) => l.id)
          : activeLayerId
            ? [activeLayerId]
            : [];

      targetIds.forEach((lid) => {
        const src = vectorSourcesRef.current.get(lid);
        if (!src) return;
        const snapInter = new Snap({
          source: src,
          pixelTolerance: snap.pixelTolerance,
          vertex: snap.snapVertices,
          edge: snap.snapEdges || snap.snapMidpoints !== false,
        });
        map.addInteraction(snapInter);
        cleanupInteractions.push(snapInter);
      });
    };

    // 1. Offline Tile Region Bounding Box Draw
    if (pickMode === 'offline-bbox') {
      const tempSrc = new VectorSource();
      const boxDraw = new Draw({
        source: tempSrc,
        type: 'Circle',
        geometryFunction: createBox(),
      });
      activeDrawRef.current = boxDraw;
      boxDraw.on('drawend', (e) => {
        const ext3857 = e.feature.getGeometry()?.getExtent();
        if (ext3857) {
          const ext4326 = transformExtent(ext3857, 'EPSG:3857', 'EPSG:4326');
          setPickedBbox4326([ext4326[0], ext4326[1], ext4326[2], ext4326[3]]);
          notify('Offline download region captured', 'success');
        }
        setPickMode(null);
      });
      map.addInteraction(boxDraw);
      cleanupInteractions.push(boxDraw);
    }

    // 2. Spatial Box Feature Selection (Digitize & Export Panels)
    else if (pickMode === 'box-select') {
      const tempSrc = new VectorSource();
      const boxDraw = new Draw({
        source: tempSrc,
        type: 'Circle',
        geometryFunction: createBox(),
      });
      activeDrawRef.current = boxDraw;
      boxDraw.on('drawend', (e) => {
        const ext3857 = e.feature.getGeometry()?.getExtent();
        const targetId = activeLayerIdRef.current || layersRef.current[0]?.id;
        const src = targetId ? vectorSourcesRef.current.get(targetId) : undefined;
        if (ext3857 && src && targetId) {
          const matched = new Set<string>();
          src.forEachFeatureInExtent(ext3857, (feat) => {
            const fid = String(feat.getId() ?? feat.get('_fid') ?? '');
            if (fid) matched.add(fid);
          });
          setActiveLayerId(targetId);
          setSelectedFeatureIds(matched);
          notify(
            matched.size > 0
              ? `Selected ${matched.size.toLocaleString()} features in box`
              : 'No features inside drawn box',
            matched.size > 0 ? 'success' : 'warning'
          );
        }
        setPickMode(null);
      });
      map.addInteraction(boxDraw);
      cleanupInteractions.push(boxDraw);
    }

    // 3. Subdivision Custom 2-Point Split Line Draw
    else if (pickMode === 'subdivide-line') {
      const tempSrc = new VectorSource();
      const lineDraw = new Draw({
        source: tempSrc,
        type: 'LineString',
        maxPoints: 2,
      });
      activeDrawRef.current = lineDraw;
      lineDraw.on('drawend', (e) => {
        const geom = e.feature.getGeometry() as LineStringGeom;
        const coords = geom.getCoordinates();
        if (coords.length >= 2) {
          const p1 = toLonLat4326(coords[0]);
          const p2 = toLonLat4326(coords[coords.length - 1]);
          setDrawnSplitLine4326([p1, p2]);
          setManualDragPreview(null);
          notify('Split line captured across parcel', 'success');
        }
        setPickMode(null);
      });
      map.addInteraction(lineDraw);
      cleanupInteractions.push(lineDraw);
      attachSnapInteractions();
    }

    // 4. Survey Measure Tool (Distance / Area)
    else if (measureMode !== 'none') {
      const mDraw = new Draw({
        source: mSrc,
        type: measureMode === 'distance' ? 'LineString' : 'Polygon',
      });
      activeDrawRef.current = mDraw;

      const computeMeasureMetrics = (geom: PolygonGeom | LineStringGeom): MeasurementItem => {
        if (geom instanceof PolygonGeom) {
          const ring3857 = geom.getCoordinates()[0] || [];
          const ringUTM = ring3857.map((c) => toUTM(c, 'EPSG:32643'));
          const areaSqm = ringAreaUTM(ringUTM);
          const lengthM = ringPerimeterUTM(ringUTM);
          const segs: number[] = [];
          const bearings: number[] = [];
          for (let i = 0; i < ringUTM.length - 1; i++) {
            const d = Math.hypot(
              ringUTM[i + 1][0] - ringUTM[i][0],
              ringUTM[i + 1][1] - ringUTM[i][1]
            );
            if (d > 0.01) {
              segs.push(d);
              bearings.push(computeBearingFromUTM(ringUTM[i], ringUTM[i + 1]));
            }
          }
          return {
            id: `m-${Date.now()}`,
            mode: 'area',
            areaSqm,
            lengthM,
            segmentsM: segs,
            segmentBearingsDeg: bearings,
          };
        } else {
          const coords3857 = geom.getCoordinates();
          const ptsUTM = coords3857.map((c) => toUTM(c, 'EPSG:32643'));
          const segs: number[] = [];
          const bearings: number[] = [];
          let total = 0;
          for (let i = 0; i < ptsUTM.length - 1; i++) {
            const d = Math.hypot(
              ptsUTM[i + 1][0] - ptsUTM[i][0],
              ptsUTM[i + 1][1] - ptsUTM[i][1]
            );
            segs.push(d);
            bearings.push(computeBearingFromUTM(ptsUTM[i], ptsUTM[i + 1]));
            total += d;
          }
          const bearingDeg =
            ptsUTM.length >= 2
              ? computeBearingFromUTM(ptsUTM[0], ptsUTM[ptsUTM.length - 1])
              : undefined;
          return {
            id: `m-${Date.now()}`,
            mode: 'distance',
            areaSqm: 0,
            lengthM: total,
            bearingDeg,
            segmentsM: segs,
            segmentBearingsDeg: bearings,
          };
        }
      };

      mDraw.on('drawstart', (evt) => {
        evt.feature.getGeometry()?.on('change', (ge) => {
          const g = ge.target as PolygonGeom | LineStringGeom;
          setLiveMeasurement(computeMeasureMetrics(g));
        });
      });

      mDraw.on('drawend', (evt) => {
        const g = evt.feature.getGeometry() as PolygonGeom | LineStringGeom;
        const item = computeMeasureMetrics(g);
        setMeasurements((prev) => [item, ...prev]);
        setLiveMeasurement(null);
      });

      mDraw.on('drawabort', () => {
        setLiveMeasurement(null);
      });

      map.addInteraction(mDraw);
      cleanupInteractions.push(mDraw);
      attachSnapInteractions();
    }

    // 5. QGIS Digitize & CAD Editing Modes
    else if (activeTool === 'digitize' && drawMode !== 'none' && activeLayerId) {
      const targetLayerMeta = layers.find((l) => l.id === activeLayerId);
      const activeSrc = vectorSourcesRef.current.get(activeLayerId);

      if (activeSrc && targetLayerMeta && !targetLayerMeta.locked) {
        if (drawMode === 'modify') {
          let beforeSnapshot: GJFeature<GJGeometry>[] = [];
          const modify = new Modify({
            source: activeSrc,
            deleteCondition: altKeyOnly,
          });
          modify.on('modifystart', () => {
            beforeSnapshot = extractSourceFeatures4326(activeLayerId).map((r) => r.feature);
          });
          modify.on('modifyend', () => {
            // Recompute planar area/extent for modified polygons
            activeSrc.getFeatures().forEach((olF) => {
              const gj = olGeoJSON.writeFeatureObject(olF, {
                dataProjection: 'EPSG:4326',
                featureProjection: 'EPSG:3857',
              }) as GJFeature<GJGeometry>;
              if (gj.geometry.type === 'Polygon' || gj.geometry.type === 'MultiPolygon') {
                const m = computeFeaturePlanarMetrics(gj);
                olF.set('Area_Sqm', Number(m.areaSqm.toFixed(2)), true);
                olF.set('LP Extent', Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)), true);
              }
            });
            const after = extractSourceFeatures4326(activeLayerId).map((r) => r.feature);
            setUndoStack((prev) => [
              ...prev.slice(-24),
              {
                id: `undo-${Date.now()}`,
                label: 'Vertex Edit',
                layerId: activeLayerId,
                beforeFeatures: beforeSnapshot,
                afterFeatures: after,
                timestamp: Date.now(),
              },
            ]);
            setRedoStack([]);
            setLayerDataVersion((v) => v + 1);
            persistLayerToDB(targetLayerMeta);
          });
          map.addInteraction(modify);
          cleanupInteractions.push(modify);
        } else if (drawMode === 'cut-polygon') {
          const tempSrc = new VectorSource();
          const cutDraw = new Draw({ source: tempSrc, type: 'LineString', maxPoints: 2 });
          activeDrawRef.current = cutDraw;
          cutDraw.on('drawend', (e) => {
            const lineGeom = e.feature.getGeometry() as LineStringGeom;
            const coords = lineGeom.getCoordinates();
            if (coords.length < 2) return;
            const p1 = toLonLat4326(coords[0]);
            const p2 = toLonLat4326(coords[coords.length - 1]);

            const allRows = extractSourceFeatures4326(activeLayerId);
            const nextFeats: GJFeature<GJGeometry>[] = [];
            let splitCount = 0;

            for (const row of allRows) {
              if (
                row.feature.geometry.type === 'Polygon' ||
                row.feature.geometry.type === 'MultiPolygon'
              ) {
                const ext = activeSrc.getFeatureById(row.id)?.getGeometry()?.getExtent();
                if (ext && lineGeom.intersectsExtent(ext)) {
                  const res = splitPolygonByStraightLine(
                    row.feature as GJFeature<GJPolygon | GJMultiPolygon>,
                    p1,
                    p2
                  );
                  if (res && res.parts.length === 2) {
                    res.parts.forEach((pt, idx) => {
                      pt.id = `${row.id}-s${idx + 1}-${Date.now()}`;
                      nextFeats.push(pt);
                    });
                    splitCount++;
                    continue;
                  }
                }
              }
              nextFeats.push(row.feature);
            }

            if (splitCount > 0) {
              replaceLayerFeatures(activeLayerId, nextFeats, `Split ${splitCount} Polygon(s)`);
              notify(`Split ${splitCount} parcel(s) into ${splitCount * 2} parts`, 'success');
            } else {
              notify('Cut line must cross completely across a polygon boundary', 'warning');
            }
          });
          map.addInteraction(cutDraw);
          cleanupInteractions.push(cutDraw);
        } else if (drawMode === 'punch-hole') {
          const tempSrc = new VectorSource();
          const holeDraw = new Draw({ source: tempSrc, type: 'Polygon' });
          activeDrawRef.current = holeDraw;
          holeDraw.on('drawend', (e) => {
            const holeGJ = olGeoJSON.writeFeatureObject(e.feature, {
              dataProjection: 'EPSG:4326',
              featureProjection: 'EPSG:3857',
            }) as GJFeature<GJPolygon>;
            const holeExt = e.feature.getGeometry()?.getExtent();
            const allRows = extractSourceFeatures4326(activeLayerId);
            let punched = false;
            const nextFeats = allRows.map((row) => {
              if (
                !punched &&
                holeExt &&
                (row.feature.geometry.type === 'Polygon' ||
                  row.feature.geometry.type === 'MultiPolygon')
              ) {
                const fExt = activeSrc.getFeatureById(row.id)?.getGeometry()?.getExtent();
                if (fExt && e.feature.getGeometry()?.intersectsExtent(fExt)) {
                  const res = punchHoleInPolygon(
                    row.feature as GJFeature<GJPolygon | GJMultiPolygon>,
                    holeGJ
                  );
                  if (res) {
                    res.id = row.id;
                    punched = true;
                    return res;
                  }
                }
              }
              return row.feature;
            });
            if (punched) {
              replaceLayerFeatures(activeLayerId, nextFeats, 'Cut Ring Hole');
              notify('Interior hole cut and area updated', 'success');
            } else {
              notify('Draw the hole inside an existing polygon', 'warning');
            }
          });
          map.addInteraction(holeDraw);
          cleanupInteractions.push(holeDraw);
        } else {
          // Point / LineString / Polygon / Box creation
          const beforeSnapshot = extractSourceFeatures4326(activeLayerId).map((r) => r.feature);
          const olType = drawMode === 'Box' ? 'Circle' : drawMode;
          const createDraw = new Draw({
            source: activeSrc,
            type: olType,
            geometryFunction: drawMode === 'Box' ? createBox() : undefined,
          });
          activeDrawRef.current = createDraw;
          createDraw.on('drawend', (e) => {
            const fid = `${activeLayerId}-new-${Date.now()}`;
            e.feature.setId(fid);
            e.feature.set('_fid', fid, true);

            const gj = olGeoJSON.writeFeatureObject(e.feature, {
              dataProjection: 'EPSG:4326',
              featureProjection: 'EPSG:3857',
            }) as GJFeature<GJGeometry>;
            const metrics = computeFeaturePlanarMetrics(gj);
            e.feature.setProperties({
              'LP_No.': `NEW-${activeSrc.getFeatures().length}`,
              'LP Extent': Number((metrics.areaSqm / SQM_PER_ACRE).toFixed(4)),
              Area_Sqm: Number(metrics.areaSqm.toFixed(2)),
              Perimeter_m: Number(metrics.perimeterM.toFixed(2)),
            });

            window.setTimeout(() => {
              const after = extractSourceFeatures4326(activeLayerId).map((r) => r.feature);
              setUndoStack((prev) => [
                ...prev.slice(-24),
                {
                  id: `undo-${Date.now()}`,
                  label: `Add ${drawMode}`,
                  layerId: activeLayerId,
                  beforeFeatures: beforeSnapshot,
                  afterFeatures: after,
                  timestamp: Date.now(),
                },
              ]);
              setRedoStack([]);
              const updatedMeta: GISLayer = {
                ...targetLayerMeta,
                featureCount: activeSrc.getFeatures().length,
                updatedAt: Date.now(),
              };
              setLayers((prev) => prev.map((l) => (l.id === activeLayerId ? updatedMeta : l)));
              setLayerDataVersion((v) => v + 1);
              persistLayerToDB(updatedMeta);
            }, 20);
          });
          map.addInteraction(createDraw);
          cleanupInteractions.push(createDraw);
        }

        attachSnapInteractions();
      }
    }

    return () => {
      activeDrawRef.current = null;
      cleanupInteractions.forEach((i) => map.removeInteraction(i));
      setMapDragPanEnabled(map, true);
      snapSourceRef.current?.clear();
    };
  }, [
    pickMode,
    measureMode,
    activeTool,
    drawMode,
    activeLayerId,
    layers,
    snap,
    extractSourceFeatures4326,
    persistLayerToDB,
    replaceLayerFeatures,
    notify,
  ]);

  // --- Undo / Finish Active Sketch Helpers ---
  const handleUndoLastSketchVertex = useCallback(() => {
    if (activeDrawRef.current) {
      activeDrawRef.current.removeLastPoint();
    }
  }, []);

  const handleFinishSketch = useCallback(() => {
    if (activeDrawRef.current) {
      try {
        activeDrawRef.current.finishDrawing();
      } catch {
        // Ignore if fewer than minimum vertices placed
      }
    }
  }, []);

  // --- Undo / Redo Handlers ---
  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const top = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, top]);
    replaceLayerFeatures(top.layerId, top.beforeFeatures);
    notify(`Undid: ${top.label}`, 'info');
  }, [undoStack, replaceLayerFeatures, notify]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const top = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, top]);
    replaceLayerFeatures(top.layerId, top.afterFeatures);
    notify(`Redid: ${top.label}`, 'info');
  }, [redoStack, replaceLayerFeatures, notify]);

  // --- Keyboard Shortcuts (Escape, Ctrl+Z, Ctrl+Y, Delete) ---
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (pickMode) {
          setPickMode(null);
          return;
        }
        if (measureMode !== 'none') {
          setMeasureMode('none');
          setLiveMeasurement(null);
          return;
        }
        if (drawMode !== 'none') {
          setDrawMode('none');
          return;
        }
        if (inspectedHits.length > 0) {
          setInspectedHits([]);
          return;
        }
      }

      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (activeDrawRef.current) {
          activeDrawRef.current.removeLastPoint();
        } else {
          handleUndo();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickMode, measureMode, drawMode, inspectedHits.length, handleUndo, handleRedo]);

  // --- Tool Toggle Handler ---
  const handleToggleTool = (tool: ToolId) => {
    if (tool === 'geolocate') {
      toggleGpsTracking();
      return;
    }
    if (tool === 'table') {
      setAttributeDockOpen((v) => !v);
      return;
    }
    if (tool === 'fmb') {
      const currentHit = inspectedHits[inspectedIndex];
      if (
        !fmbParcel &&
        currentHit &&
        (currentHit.feature.geometry.type === 'Polygon' ||
          currentHit.feature.geometry.type === 'MultiPolygon')
      ) {
        setFmbParcel({
          layerId: currentHit.layerId,
          featureId: currentHit.featureId,
          feature: currentHit.feature as GJFeature<GJPolygon | GJMultiPolygon>,
        });
      }
      setFmbModalOpen(true);
      return;
    }

    setPickMode(null);
    if (activeTool === tool) {
      setActiveTool(null);
      if (tool === 'measure') setMeasureMode('none');
      if (tool === 'digitize') setDrawMode('none');
    } else {
      setActiveTool(tool);
      if (tool !== 'measure') setMeasureMode('none');
      if (tool !== 'digitize') setDrawMode('none');
    }
  };

  // --- Detect Cadastral Parcel LPM Under Coordinate ---
  const detectParcelLpmAt3857 = useCallback((coord3857: [number, number]): string => {
    for (const layer of layersRef.current) {
      if (!layer.visible) continue;
      const src = vectorSourcesRef.current.get(layer.id);
      if (!src) continue;
      const hits = src.getFeaturesAtCoordinate(coord3857);
      for (const f of hits) {
        const gType = f.getGeometry()?.getType();
        if (gType === 'Polygon' || gType === 'MultiPolygon') {
          const props = f.getProperties();
          const lpm =
            props['LP_No.'] ??
            props['LP_No'] ??
            props['LPM_NO'] ??
            props['lpm'] ??
            props['Survey_No'] ??
            props['name'];
          if (lpm !== undefined && lpm !== null && String(lpm).trim() !== '') {
            return String(lpm).trim().slice(0, 64);
          }
        }
      }
    }
    return '';
  }, []);

  // --- GPS Geolocation & Live Cloud Broadcast ---
  const stopGpsTracking = useCallback((silent = false) => {
    if (gpsWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
    gpsSourceRef.current?.clear();
    setGpsActive(false);
    if (!silent) {
      notify('GPS tracking stopped', 'info');
    }
  }, [notify]);

  const startGpsTracking = useCallback((silent = false) => {
    if (!navigator.geolocation) {
      if (!silent) {
        notify('Geolocation API is not available on this device', 'error');
      }
      return;
    }
    if (gpsWatchIdRef.current !== null) {
      setGpsActive(true);
      return;
    }

    setGpsActive(true);
    if (!silent) {
      notify('Acquiring device GNSS / GPS position...', 'info');
    }
    let centeredOnce = false;

    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const accuracyM = pos.coords.accuracy ?? 10;
        const altitudeM =
          typeof pos.coords.altitude === 'number' && Number.isFinite(pos.coords.altitude)
            ? pos.coords.altitude
            : null;
        const headingDeg =
          typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
            ? pos.coords.heading
            : null;
        const speedMps =
          typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed)
            ? pos.coords.speed
            : null;

        const coord3857 = fromLonLat4326([lon, lat]);
        lastGpsCoord3857Ref.current = coord3857;
        const utm = toUTM(coord3857, 'EPSG:32643');
        const currentLpm = detectParcelLpmAt3857(coord3857);
        const now = Date.now();

        setMyLocalFix({
          lat,
          lon,
          easting: utm[0],
          northing: utm[1],
          accuracyM,
          altitudeM,
          headingDeg,
          speedMps,
          currentLpm,
          updatedAtMs: now,
        });

        const gSrc = gpsSourceRef.current;
        if (gSrc) {
          gSrc.clear(true);
          const accRadius = Math.max(4, accuracyM);
          const accPoly = fromExtent([
            coord3857[0] - accRadius,
            coord3857[1] - accRadius,
            coord3857[0] + accRadius,
            coord3857[1] + accRadius,
          ]);
          const accFeat = new Feature(accPoly);
          accFeat.set('kind', 'accuracy');
          const ptFeat = new Feature(new Point(coord3857));
          ptFeat.set('kind', 'dot');
          gSrc.addFeatures([accFeat, ptFeat]);
          gSrc.changed();
        }

        if (!centeredOnce && !silent && !followedUserIdRef.current && mapRef.current) {
          centeredOnce = true;
          mapRef.current.getView().animate({ center: coord3857, zoom: 18, duration: 400 });
          notify(`GPS locked (±${Math.round(accuracyM)} m)`, 'success');
        } else {
          centeredOnce = true;
        }

        // Throttled live Firestore broadcast when signed in & sharing enabled
        const user = currentUserRef.current;
        if (user && sharingEnabledRef.current && !strictOfflineLockRef.current) {
          const prev = lastPublishedGpsRef.current;
          let shouldPublish = !prev;
          if (prev) {
            const elapsedMs = now - prev.ts;
            const prevUtm = toUTM(prev.coord3857, 'EPSG:32643');
            const movedM = Math.hypot(utm[0] - prevUtm[0], utm[1] - prevUtm[1]);
            if (elapsedMs >= 30000 || (movedM >= 2.5 && elapsedMs >= 3500)) {
              shouldPublish = true;
            }
          }

          if (shouldPublish) {
            lastPublishedGpsRef.current = { coord3857, ts: now };
            const displayName =
              userProfileRef.current?.displayName ||
              user.displayName ||
              user.email?.split('@')[0] ||
              'Field User';
            try {
              await publishLiveLocation(user.uid, {
                displayName,
                lat,
                lon,
                easting: utm[0],
                northing: utm[1],
                accuracyM,
                altitudeM,
                headingDeg,
                speedMps,
                status: 'active',
                currentLpm,
              });

              if (trailRecordingEnabledRef.current) {
                const prevTrail = lastTrailUtmRef.current;
                const trailDist = prevTrail
                  ? Math.hypot(utm[0] - prevTrail[0], utm[1] - prevTrail[1])
                  : Infinity;
                if (trailDist >= 15) {
                  lastTrailUtmRef.current = [utm[0], utm[1]];
                  await appendTrailPoint(user.uid, lat, lon, utm[0], utm[1], accuracyM);
                }
              }
            } catch (err) {
              // Silent resilience for flaky field cell connectivity
              console.warn('Live GPS sync warning:', err);
            }
          }
        }
      },
      (err) => {
        gpsWatchIdRef.current = null;
        setGpsActive(false);
        notify(`GPS warning: ${err.message}`, 'warning');
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
    );
  }, [detectParcelLpmAt3857, notify]);

  const toggleGpsTracking = useCallback(() => {
    if (gpsActive && gpsWatchIdRef.current !== null) {
      stopGpsTracking(false);
      if (currentUserRef.current && sharingEnabledRef.current && !strictOfflineLockRef.current) {
        updateLiveLocationStatus(currentUserRef.current.uid, 'paused').catch(() => {});
      }
      return;
    }
    startGpsTracking(false);
  }, [gpsActive, startGpsTracking, stopGpsTracking]);

  // --- Firebase Auth State Listener ---
  useEffect(() => {
    let cancelled = false;
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (cancelled) return;
      setCurrentUser(user);
      if (!user) {
        setUserProfile(null);
        setIsAdmin(false);
        setTrackedUsers([]);
        setAdminGrants([]);
        setFollowedUserId(null);
        setActiveTrailUserId(null);
        setActiveTrailPoints([]);
        lastPublishedGpsRef.current = null;
        setAuthReady(true);
        return;
      }

      try {
        const [profile, adminFlag] = await Promise.all([
          syncUserProfileOnSignIn(user),
          checkUserIsAdmin(user),
        ]);
        if (cancelled) return;
        setUserProfile(profile);
        const sharePref = profile?.sharingEnabled ?? true;
        setSharingEnabled(sharePref);
        setIsAdmin(adminFlag);
        setAuthReady(true);

        if (sharePref && !strictOfflineLockRef.current && navigator.geolocation) {
          startGpsTracking(true);
        }
      } catch (err) {
        if (cancelled) return;
        setAuthReady(true);
        if (err instanceof Error && err.message.startsWith('{')) {
          setFirestoreFatalError(err);
        } else {
          notify('Could not sync user profile cleanly', 'warning');
        }
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [notify, startGpsTracking]);

  // --- Firestore Live Location Fleet / Own Subscription ---
  useEffect(() => {
    if (!authReady || !currentUser || strictOfflineLock) {
      return;
    }

    let unsub: (() => void) | null = null;
    if (isAdmin) {
      unsub = subscribeAllLiveLocations(
        (records) => {
          setTrackedUsers(records);
        },
        (err) => {
          if (err.message.toLowerCase().includes('offline')) return;
          setFirestoreFatalError(err);
        }
      );
      fetchAdminGrants()
        .then(setAdminGrants)
        .catch((err) => {
          if (err instanceof Error && !err.message.toLowerCase().includes('offline')) {
            console.warn('Admin grant list warning:', err);
          }
        });
    } else {
      unsub = subscribeOwnLiveLocation(
        currentUser.uid,
        (rec) => {
          setTrackedUsers(rec ? [rec] : []);
        },
        (err) => {
          if (err.message.toLowerCase().includes('offline')) return;
          setFirestoreFatalError(err);
        }
      );
    }

    return () => {
      unsub?.();
    };
  }, [authReady, currentUser, isAdmin, strictOfflineLock]);

  // --- Periodic Presence Tick & Pagehide Offline Status Update ---
  useEffect(() => {
    if (trackedUsers.length === 0) return;
    const id = window.setInterval(() => setPresenceTick((t) => t + 1), 20000);
    return () => window.clearInterval(id);
  }, [trackedUsers.length]);

  useEffect(() => {
    const onPageHide = () => {
      const user = currentUserRef.current;
      if (user && !strictOfflineLockRef.current) {
        updateLiveLocationStatus(user.uid, 'offline').catch(() => {});
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  // --- Render Tracked Users on OpenLayers Team GPS Layer ---
  useEffect(() => {
    const src = teamGpsSourceRef.current;
    if (!src) return;
    src.clear(true);
    const now = Date.now();
    const myUid = currentUser?.uid;

    for (const u of trackedUsers) {
      if (!Number.isFinite(u.lat) || !Number.isFinite(u.lon)) continue;
      const coord3857 = fromLonLat4326([u.lon, u.lat]);
      const presenceState = getComputedPresenceState(u, now);
      const isSelf = Boolean(myUid && u.uid === myUid);
      const isFollowed = followedUserId === u.uid;
      const label = `${u.displayName}${u.currentLpm ? ` [LPM ${u.currentLpm}]` : ''}`;

      if (isSelf && gpsActive) {
        // Local blue GNSS pin & accuracy circle are rendered by gpsLayer; add clean identity label
        const lblFeat = new Feature(new Point(coord3857));
        lblFeat.set('kind', 'team-label-only');
        lblFeat.set('presenceState', presenceState);
        lblFeat.set('isSelf', true);
        lblFeat.set('isFollowed', isFollowed);
        lblFeat.set('label', `${u.displayName} (You)`);
        src.addFeature(lblFeat);
        continue;
      }

      const accFeat = new Feature(
        new CircleGeom(coord3857, Math.max(4, Math.min(250, u.accuracyM || 10)))
      );
      accFeat.set('kind', 'team-accuracy');
      accFeat.set('presenceState', presenceState);
      accFeat.set('isSelf', isSelf);
      accFeat.set('isFollowed', isFollowed);

      const pinFeat = new Feature(new Point(coord3857));
      pinFeat.set('kind', 'team-marker');
      pinFeat.set('presenceState', presenceState);
      pinFeat.set('isSelf', isSelf);
      pinFeat.set('isFollowed', isFollowed);
      pinFeat.set('label', label);
      if (typeof u.headingDeg === 'number') {
        pinFeat.set('headingDeg', u.headingDeg);
      }

      src.addFeatures([accFeat, pinFeat]);
    }
    src.changed();
  }, [trackedUsers, presenceTick, currentUser?.uid, followedUserId, gpsActive]);

  // --- Follow Selected User Camera Lock ---
  useEffect(() => {
    if (!followedUserId || !mapRef.current) return;
    const target = trackedUsers.find((u) => u.uid === followedUserId);
    if (!target) return;
    mapRef.current.getView().animate({
      center: fromLonLat4326([target.lon, target.lat]),
      duration: 380,
    });
  }, [followedUserId, trackedUsers]);

  // --- Render Selected User's Breadcrumb Trail on OpenLayers ---
  useEffect(() => {
    const src = teamTrailSourceRef.current;
    if (!src) return;
    src.clear(true);
    if (!activeTrailUserId || activeTrailPoints.length === 0) {
      src.changed();
      return;
    }

    const coords3857 = activeTrailPoints.map((pt) => fromLonLat4326([pt.lon, pt.lat]));
    if (coords3857.length >= 2) {
      const lineFeat = new Feature(new LineStringGeom(coords3857));
      lineFeat.set('kind', 'trail-line');
      src.addFeature(lineFeat);
    }
    coords3857.forEach((c) => {
      const ptFeat = new Feature(new Point(c));
      ptFeat.set('kind', 'trail-dot');
      src.addFeature(ptFeat);
    });
    src.changed();
  }, [activeTrailUserId, activeTrailPoints]);

  // --- Multi-User GPS Tracker Panel Callbacks ---
  const handleSignInGoogle = async () => {
    if (strictOfflineLock) {
      notify('Disable Strict Offline Lock to sign in with Google', 'warning');
      return;
    }
    try {
      await signInWithPopup(auth, googleProvider);
      notify('Signed in for live multi-user GPS tracking', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user') && !msg.includes('cancelled-popup-request')) {
        notify(`Sign-in warning: ${msg}`, 'error');
      }
    }
  };

  const handleSignOutGoogle = async () => {
    const uid = currentUser?.uid;
    try {
      if (uid && !strictOfflineLock) {
        await updateLiveLocationStatus(uid, 'offline').catch(() => {});
      }
      stopGpsTracking(true);
      await signOut(auth);
      notify('Signed out of live GPS tracking', 'info');
    } catch (err) {
      notify(`Sign-out warning: ${err instanceof Error ? err.message : String(err)}`, 'warning');
    }
  };

  const handleToggleSharing = async (next: boolean) => {
    setSharingEnabled(next);
    const user = currentUser;
    if (!user) return;
    try {
      await setUserSharingPreference(user.uid, next);
      if (!next) {
        lastPublishedGpsRef.current = null;
        await updateLiveLocationStatus(user.uid, 'paused');
        notify('Live GPS broadcasting paused', 'info');
      } else {
        startGpsTracking(false);
        if (myLocalFix && !strictOfflineLock) {
          await publishLiveLocation(user.uid, {
            displayName:
              userProfile?.displayName ||
              user.displayName ||
              user.email?.split('@')[0] ||
              'Field User',
            lat: myLocalFix.lat,
            lon: myLocalFix.lon,
            easting: myLocalFix.easting,
            northing: myLocalFix.northing,
            accuracyM: myLocalFix.accuracyM,
            altitudeM: myLocalFix.altitudeM,
            headingDeg: myLocalFix.headingDeg,
            speedMps: myLocalFix.speedMps,
            status: 'active',
            currentLpm: myLocalFix.currentLpm,
          });
        }
        notify('Live GPS broadcasting enabled', 'success');
      }
    } catch (err) {
      notify(`Failed to update sharing setting: ${err instanceof Error ? err.message : ''}`, 'error');
    }
  };

  const handleZoomToTrackedUser = (rec: LiveLocationRecord) => {
    if (!mapRef.current) return;
    mapRef.current.getView().animate({
      center: fromLonLat4326([rec.lon, rec.lat]),
      zoom: 19,
      duration: 380,
    });
    notify(`Located ${rec.displayName}`, 'info');
  };

  const handleToggleFollowUser = (uid: string) => {
    setFollowedUserId((prev) => {
      const next = prev === uid ? null : uid;
      notify(next ? 'Auto-following user on map' : 'Stopped following user', 'info');
      return next;
    });
  };

  const handleToggleShowUserTrail = async (uid: string) => {
    if (activeTrailUserId === uid) {
      setActiveTrailUserId(null);
      setActiveTrailPoints([]);
      return;
    }
    try {
      const pts = await fetchUserTrail(uid);
      setActiveTrailUserId(uid);
      setActiveTrailPoints(pts);
      if (pts.length === 0) {
        notify('No breadcrumb trail points recorded for this user yet', 'info');
      } else {
        notify(`Loaded ${pts.length} trail point(s)`, 'success');
        if (mapRef.current) {
          const coords = pts.map((p) => fromLonLat4326([p.lon, p.lat]));
          const temp = new VectorSource({ features: [new Feature(new LineStringGeom(coords))] });
          const ext = temp.getExtent();
          if (ext && ext.every(Number.isFinite)) {
            mapRef.current.getView().fit(ext, { padding: [60, 60, 60, 60], maxZoom: 19, duration: 350 });
          }
        }
      }
    } catch (err) {
      notify(`Could not load trail: ${err instanceof Error ? err.message : ''}`, 'warning');
    }
  };

  const handleClearMyTrail = async () => {
    if (!currentUser) return;
    try {
      const deleted = await clearUserTrail(currentUser.uid);
      lastTrailUtmRef.current = null;
      if (activeTrailUserId === currentUser.uid) {
        setActiveTrailPoints([]);
      }
      notify(`Cleared ${deleted} breadcrumb point(s)`, 'success');
    } catch (err) {
      notify(`Could not clear trail: ${err instanceof Error ? err.message : ''}`, 'error');
    }
  };

  const handleGrantAdmin = async (uid: string, label: string) => {
    if (!currentUser) return;
    try {
      await grantAdminAccess(uid, label, currentUser.uid);
      const updated = await fetchAdminGrants();
      setAdminGrants(updated);
      notify(`Granted Supervisor tracking to ${label}`, 'success');
    } catch (err) {
      notify(`Failed to grant Supervisor access: ${err instanceof Error ? err.message : ''}`, 'error');
    }
  };

  const handleRevokeAdmin = async (uid: string) => {
    try {
      await revokeAdminAccess(uid);
      const updated = await fetchAdminGrants();
      setAdminGrants(updated);
      notify('Revoked Supervisor access', 'info');
    } catch (err) {
      notify(`Failed to revoke access: ${err instanceof Error ? err.message : ''}`, 'error');
    }
  };

  // --- Add Imported or Created Layer ---
  const addNewLayerFromGeoJSON = useCallback(
    async (
      name: string,
      fc4326: FeatureCollection,
      nativeCRS: GISLayer['nativeCRS'],
      geometryType: GISLayer['geometryType'],
      sourceType: GISLayer['sourceType'],
      zoomTo: boolean = true
    ) => {
      const id = `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const colorIdx = layersRef.current.length % CATEGORIZED_PALETTE.length;
      const strokeColor =
        sourceType === 'subdivision' ? '#dc2626' : CATEGORIZED_PALETTE[colorIdx];

      const sampleProps = fc4326.features[0]?.properties || {};
      const preferredLabel =
        'LP_No.' in sampleProps
          ? 'LP_No.'
          : 'name' in sampleProps
            ? 'name'
            : Object.keys(sampleProps)[0] || 'LP_No.';

      const record: StoredLayerRecord = {
        id,
        name,
        visible: true,
        locked: false,
        opacity: 1,
        zIndex: layersRef.current.length + 1,
        nativeCRS,
        geometryType,
        featureCount: fc4326.features.length,
        sourceType,
        symbology: {
          ...DEFAULT_CADASTRAL_SYMBOLOGY,
          strokeColor,
          fillColor: strokeColor,
          fillOpacity: 0.14,
          labelField: preferredLabel,
        },
        updatedAt: Date.now(),
        geojson: fc4326,
      };

      await saveStoredLayer(record);
      mountVectorLayerOnMap(record);
      const { geojson: _g, ...meta } = record;
      setLayers((prev) => [...prev, meta]);
      setActiveLayerId(id);
      setLayerDataVersion((v) => v + 1);

      if (zoomTo && fc4326.features.length > 0 && mapRef.current) {
        const src = vectorSourcesRef.current.get(id);
        const ext = src?.getExtent();
        if (ext && ext.every(Number.isFinite)) {
          mapRef.current.getView().fit(ext, { padding: [54, 54, 54, 54], maxZoom: 18, duration: 350 });
        }
      }
    },
    [mountVectorLayerOnMap]
  );

  // --- Connect Local GIS Folder (File System Access API + Fallback) ---
  const scanDirectoryHandle = async (dirHandle: FileSystemDirectoryHandle) => {
    const imported: ParsedGISFile[] = [];
    const entries = (
      dirHandle as unknown as { values: () => AsyncIterable<FileSystemHandle> }
    ).values();
    for await (const entry of entries) {
      if (entry.kind === 'file') {
        const lower = entry.name.toLowerCase();
        if (
          lower.endsWith('.geojson') ||
          lower.endsWith('.json') ||
          lower.endsWith('.kml') ||
          lower.endsWith('.kmz') ||
          lower.endsWith('.gpx') ||
          lower.endsWith('.csv') ||
          lower.endsWith('.wkt') ||
          lower.endsWith('.zip')
        ) {
          const file = await (entry as FileSystemFileHandle).getFile();
          try {
            const parsedList = await parseGISFile(file);
            imported.push(...parsedList);
          } catch {
            // Skip unreadable non-GIS JSON files
          }
        }
      }
    }
    for (const item of imported) {
      await addNewLayerFromGeoJSON(
        item.name,
        item.geojson4326,
        item.detectedCRS,
        item.geometryType,
        'local-folder',
        imported.length === 1
      );
    }
    notify(`Loaded ${imported.length} GIS layer(s) from "${dirHandle.name}"`, 'success');
  };

  const handleConnectLocalFolder = async () => {
    const win = window as unknown as {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const handle = await win.showDirectoryPicker();
        await saveDirectoryHandle(handle);
        setDirectoryHandle(handle);
        setConnectedFolderName(handle.name);
        await scanDirectoryHandle(handle);
      } catch {
        // User cancelled directory picker
      }
    } else {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      (input as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true;
      input.onchange = async () => {
        if (!input.files) return;
        let count = 0;
        for (const f of Array.from(input.files)) {
          const lower = f.name.toLowerCase();
          if (
            lower.endsWith('.geojson') ||
            lower.endsWith('.kml') ||
            lower.endsWith('.kmz') ||
            lower.endsWith('.gpx') ||
            lower.endsWith('.csv') ||
            lower.endsWith('.zip')
          ) {
            try {
              const parsedList = await parseGISFile(f);
              for (const p of parsedList) {
                await addNewLayerFromGeoJSON(
                  p.name,
                  p.geojson4326,
                  p.detectedCRS,
                  p.geometryType,
                  'local-folder',
                  false
                );
                count++;
              }
            } catch {
              // skip
            }
          }
        }
        if (count > 0) notify(`Imported ${count} layer(s) from folder`, 'success');
      };
      input.click();
    }
  };

  const handleRescanLocalFolder = async () => {
    if (!directoryHandle) return;
    try {
      const dh = directoryHandle as unknown as {
        queryPermission?: (opts: { mode: string }) => Promise<string>;
        requestPermission?: (opts: { mode: string }) => Promise<string>;
      };
      if (dh.queryPermission && (await dh.queryPermission({ mode: 'read' })) !== 'granted') {
        if (dh.requestPermission) {
          await dh.requestPermission({ mode: 'read' });
        }
      }
      setConnectedFolderName(directoryHandle.name);
      await scanDirectoryHandle(directoryHandle);
    } catch {
      notify('Folder permission denied — please click Connect Local GIS Folder again', 'warning');
    }
  };

  // --- Layer Manager Handlers ---
  const handleToggleLayerVisible = async (id: string) => {
    const target = layers.find((l) => l.id === id);
    if (!target) return;
    const nextVis = !target.visible;
    vectorLayersRef.current.get(id)?.setVisible(nextVis);
    const updated = { ...target, visible: nextVis };
    setLayers((prev) => prev.map((l) => (l.id === id ? updated : l)));
    await persistLayerToDB(updated);
  };

  const handleToggleLayerLocked = async (id: string) => {
    const target = layers.find((l) => l.id === id);
    if (!target) return;
    const updated = { ...target, locked: !target.locked };
    setLayers((prev) => prev.map((l) => (l.id === id ? updated : l)));
    await persistLayerToDB(updated);
  };

  const handleChangeLayerOpacity = async (id: string, opacity: number) => {
    const target = layers.find((l) => l.id === id);
    if (!target) return;
    vectorLayersRef.current.get(id)?.setOpacity(opacity);
    const updated = { ...target, opacity };
    setLayers((prev) => prev.map((l) => (l.id === id ? updated : l)));
    await persistLayerToDB(updated);
  };

  const handleMoveLayer = async (id: string, dir: 'up' | 'down') => {
    const sorted = [...layers].sort((a, b) => b.zIndex - a.zIndex);
    const idx = sorted.findIndex((l) => l.id === id);
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return;

    const a = sorted[idx];
    const b = sorted[swapIdx];
    const nextA = { ...a, zIndex: b.zIndex };
    const nextB = { ...b, zIndex: a.zIndex };

    vectorLayersRef.current.get(nextA.id)?.setZIndex(10 + nextA.zIndex);
    vectorLayersRef.current.get(nextB.id)?.setZIndex(10 + nextB.zIndex);

    setLayers((prev) =>
      prev.map((l) => (l.id === nextA.id ? nextA : l.id === nextB.id ? nextB : l))
    );
    await Promise.all([persistLayerToDB(nextA), persistLayerToDB(nextB)]);
  };

  const handleZoomToLayer = (id: string) => {
    const src = vectorSourcesRef.current.get(id);
    if (!src || !mapRef.current || src.getFeatures().length === 0) return;
    const ext = src.getExtent();
    if (ext && ext.every(Number.isFinite)) {
      mapRef.current.getView().fit(ext, { padding: [48, 48, 48, 48], maxZoom: 19, duration: 350 });
    }
  };

  const handleZoomToFeature = (layerId: string, featureId: string) => {
    const src = vectorSourcesRef.current.get(layerId);
    const feat = src?.getFeatureById(featureId);
    const ext = feat?.getGeometry()?.getExtent();
    if (ext && mapRef.current) {
      mapRef.current.getView().fit(ext, { padding: [80, 80, 80, 80], maxZoom: 19.5, duration: 350 });
    }
  };

  const handleRenameLayer = async (id: string, name: string) => {
    const target = layers.find((l) => l.id === id);
    if (!target) return;
    const updated = { ...target, name };
    setLayers((prev) => prev.map((l) => (l.id === id ? updated : l)));
    await persistLayerToDB(updated);
  };

  const handleDeleteLayer = async (id: string) => {
    const olLayer = vectorLayersRef.current.get(id);
    if (olLayer && mapRef.current) {
      mapRef.current.removeLayer(olLayer);
    }
    vectorLayersRef.current.delete(id);
    vectorSourcesRef.current.delete(id);
    await deleteStoredLayer(id);
    setLayers((prev) => {
      const remaining = prev.filter((l) => l.id !== id);
      if (activeLayerId === id) {
        setActiveLayerId(remaining[0]?.id || '');
      }
      return remaining;
    });
    notify('Layer removed from workspace', 'info');
  };

  const handleUpdateSymbology = async (layerId: string, symbology: LayerSymbology) => {
    const target = layers.find((l) => l.id === layerId);
    if (!target) return;
    const olLayer = vectorLayersRef.current.get(layerId);
    if (olLayer) {
      olLayer.setStyle(createLayerStyleFunction(symbology, theme));
      olLayer.changed();
    }
    const updated = { ...target, symbology };
    setLayers((prev) => prev.map((l) => (l.id === layerId ? updated : l)));
    await persistLayerToDB(updated);
  };

  // --- Active Layer Features Memo for Panels & Dock ---
  const activeLayerFeatures = useMemo(() => {
    void layerDataVersion;
    if (!activeLayerId) return [];
    return extractSourceFeatures4326(activeLayerId);
  }, [activeLayerId, layerDataVersion, extractSourceFeatures4326]);

  const fmbContextFeatures = useMemo(() => {
    void layerDataVersion;
    const lid = fmbParcel?.layerId || activeLayerId;
    if (!lid) return [];
    return extractSourceFeatures4326(lid);
  }, [fmbParcel?.layerId, activeLayerId, layerDataVersion, extractSourceFeatures4326]);

  const getLayerFeaturesRaw = useCallback(
    (layerId: string, onlySelected?: boolean): GJFeature<GJGeometry>[] => {
      const rows = extractSourceFeatures4326(layerId);
      if (onlySelected && selectedFeatureIds.size > 0) {
        return rows.filter((r) => selectedFeatureIds.has(r.id)).map((r) => r.feature);
      }
      return rows.map((r) => r.feature);
    },
    [extractSourceFeatures4326, selectedFeatureIds]
  );

  // --- Digitize / CAD Operations ---
  const handleMergeSelected = () => {
    if (!activeLayerId || selectedFeatureIds.size < 2) return;
    const allRows = extractSourceFeatures4326(activeLayerId);
    const toMerge = allRows
      .filter(
        (r) =>
          selectedFeatureIds.has(r.id) &&
          (r.feature.geometry.type === 'Polygon' || r.feature.geometry.type === 'MultiPolygon')
      )
      .map((r) => r.feature as GJFeature<GJPolygon | GJMultiPolygon>);

    if (toMerge.length < 2) {
      notify('Select at least 2 polygon features to merge', 'warning');
      return;
    }
    const merged = mergeSelectedPolygons(toMerge);
    if (!merged) return;
    merged.id = `${activeLayerId}-merged-${Date.now()}`;

    const remaining = allRows
      .filter((r) => !selectedFeatureIds.has(r.id))
      .map((r) => r.feature);
    remaining.push(merged);

    replaceLayerFeatures(activeLayerId, remaining, `Merge ${toMerge.length} Parcels`);
    setSelectedFeatureIds(new Set([String(merged.id)]));
    notify(`Merged ${toMerge.length} parcels cleanly`, 'success');
  };

  const handleDeleteSelected = () => {
    if (!activeLayerId || selectedFeatureIds.size === 0) return;
    const allRows = extractSourceFeatures4326(activeLayerId);
    const remaining = allRows
      .filter((r) => !selectedFeatureIds.has(r.id))
      .map((r) => r.feature);
    const delCount = selectedFeatureIds.size;
    replaceLayerFeatures(activeLayerId, remaining, `Delete ${delCount} Feature(s)`);
    setSelectedFeatureIds(new Set());
    notify(`Deleted ${delCount} feature(s)`, 'info');
  };

  const handleDropGpsVertex = () => {
    if (!lastGpsCoord3857Ref.current) {
      toggleGpsTracking();
      return;
    }
    if (!activeLayerId) return;
    const lonLat = toLonLat4326(lastGpsCoord3857Ref.current);
    const utm = toUTM(lastGpsCoord3857Ref.current, 'EPSG:32643');
    const ptFeat: GJFeature<GJGeometry> = {
      type: 'Feature',
      id: `gps-${Date.now()}`,
      properties: {
        'LP_No.': `GPS-${new Date().toLocaleTimeString()}`,
        Easting_m: Number(utm[0].toFixed(2)),
        Northing_m: Number(utm[1].toFixed(2)),
      },
      geometry: { type: 'Point', coordinates: lonLat },
    };
    const existing = extractSourceFeatures4326(activeLayerId).map((r) => r.feature);
    replaceLayerFeatures(activeLayerId, [...existing, ptFeat], 'Drop GPS Waypoint');
    notify('GPS survey point recorded into layer', 'success');
  };

  // --- Commit Single or Multi-Parcel Subdivision ---
  const handleCommitSubdivision = async (
    result: SubdivisionPreviewResult,
    mode: 'new-layer' | 'in-place',
    notes: string,
    unit: AreaUnit,
    methodName: string,
    partsMeta: SubdivisionPartMeta[]
  ) => {
    if (selectedSubdivideParcels.length === 0) return;

    const primaryParcel = selectedSubdivideParcels[0];
    const lpSummary = selectedSubdivideParcels
      .map((p) => String(p.feature.properties?.['LP_No.'] ?? p.featureId))
      .join('+');

    // Enrich part GeoJSON properties with custom LP_No., Pattadar Name & Description
    const enrichedParts = result.parts.map((pt, i) => {
      const meta = partsMeta[i];
      const clone = JSON.parse(JSON.stringify(pt)) as GJFeature<GJPolygon | GJMultiPolygon>;
      clone.id = `${primaryParcel.featureId}-sub-${i + 1}-${Date.now()}`;
      clone.properties = {
        ...(clone.properties || {}),
        'LP_No.': meta?.customLpNo || clone.properties?.['LP_No.'] || `${lpSummary}/${i + 1}`,
        ...(meta?.pattadarName ? { Pattadar_Name: meta.pattadarName } : {}),
        ...(meta?.description ? { Subdiv_Remark: meta.description } : {}),
        ...(notes ? { Survey_Notes: notes } : {}),
      };
      return clone;
    });

    const partsFC: FeatureCollection = {
      type: 'FeatureCollection',
      features: enrichedParts,
    };

    const savedRec: SavedSubdivision = {
      id: `sub-${Date.now()}`,
      parentLayerId: primaryParcel.layerId,
      parentFeatureId: primaryParcel.featureId,
      parentFeatureIds: selectedSubdivideParcels.map((p) => p.featureId),
      parentLpm: lpSummary,
      title: `LPM ${lpSummary} (${result.parts.length} parts)`,
      method: methodName,
      unit,
      totalAreaSqm: result.totalAreaSqm,
      partsGeoJSON: partsFC,
      partsMeta,
      splitLinesUTM: [],
      notes,
      createdAt: Date.now(),
    };
    await saveSubdivisionRecord(savedRec);
    setSavedSplits((prev) => [savedRec, ...prev]);

    if (mode === 'new-layer') {
      await addNewLayerFromGeoJSON(
        `Subdivision LPM ${lpSummary}`,
        partsFC,
        'EPSG:32643',
        'Polygon',
        'subdivision',
        true
      );
      notify(`Created new layer "Subdivision LPM ${lpSummary}"`, 'success');
    } else {
      // Replace ALL selected parent parcels in-place inside their layer(s)
      const byLayer = new globalThis.Map<string, Set<string>>();
      selectedSubdivideParcels.forEach((p) => {
        const set = byLayer.get(p.layerId) || new Set<string>();
        set.add(p.featureId);
        byLayer.set(p.layerId, set);
      });

      let inserted = false;
      for (const [lid, removeSet] of byLayer.entries()) {
        const allRows = extractSourceFeatures4326(lid);
        const nextFeats: GJFeature<GJGeometry>[] = [];
        for (const r of allRows) {
          if (removeSet.has(r.id)) {
            if (!inserted) {
              enrichedParts.forEach((ep) => nextFeats.push(ep));
              inserted = true;
            }
          } else {
            nextFeats.push(r.feature);
          }
        }
        await replaceLayerFeatures(lid, nextFeats, `Subdivide LPM ${lpSummary}`);
      }

      setSelectedSubdivideParcels(
        enrichedParts.slice(0, 1).map((ep) => ({
          layerId: primaryParcel.layerId,
          featureId: String(ep.id),
          feature: ep,
        }))
      );
      setSubdivisionPreview(null);
      setManualDragPreview(null);
      notify(`Subdivided LPM ${lpSummary} in-place (Ctrl+Z to undo)`, 'success');
    }
  };

  // --- Update Single Feature Attributes or Run Field Calculator ---
  const handleUpdateFeatureProps = (
    layerId: string,
    featureId: string,
    nextProps: Record<string, unknown>
  ) => {
    const allRows = extractSourceFeatures4326(layerId);
    const nextFeats = allRows.map((r) => {
      if (r.id === featureId) {
        return { ...r.feature, properties: nextProps };
      }
      return r.feature;
    });
    replaceLayerFeatures(layerId, nextFeats, 'Edit Attributes');
    setInspectedHits((prev) =>
      prev.map((h) =>
        h.layerId === layerId && h.featureId === featureId
          ? { ...h, feature: { ...h.feature, properties: nextProps } }
          : h
      )
    );
  };

  const handleRunFieldCalculator = (
    layerId: string,
    targetField: string,
    expression: string,
    onlySelected: boolean
  ) => {
    if (!layerId) return;
    const allRows = extractSourceFeatures4326(layerId);
    let updatedCount = 0;
    const nextFeats = allRows.map((r, idx) => {
      if (onlySelected && !selectedFeatureIds.has(r.id)) return r.feature;
      const val = evaluateFieldCalcExpression(expression, r.feature, idx);
      updatedCount++;
      return {
        ...r.feature,
        properties: {
          ...(r.feature.properties || {}),
          [targetField]: val,
        },
      };
    });
    replaceLayerFeatures(layerId, nextFeats, `Field Calc [${targetField}]`);
    notify(`Calculated [${targetField}] on ${updatedCount.toLocaleString()} features`, 'success');
  };

  // --- Join Offline Adangal Records to Active Parcel Layer ---
  const handleImportJoinAdangal = async (
    records: AdangalRecord[],
    joinBy: 'lpmNo' | 'oldSurveyNo'
  ) => {
    await saveAdangalRecords(records);
    const mergedList = await loadAdangalRecords();
    setCachedAdangal(mergedList);

    if (!activeLayerId) {
      notify(`Cached ${records.length} Adangal records offline`, 'success');
      return;
    }

    const lookup = new globalThis.Map<string, AdangalRecord>();
    for (const r of records) {
      const key = String(joinBy === 'lpmNo' ? r.lpmNo : r.oldSurveyNo).trim();
      if (key) lookup.set(key, r);
    }

    const allRows = extractSourceFeatures4326(activeLayerId);
    let joinedCount = 0;
    const nextFeats = allRows.map((row) => {
      const p = row.feature.properties || {};
      const key = String(
        joinBy === 'lpmNo'
          ? p['LP_No.'] ?? p['LP_No'] ?? ''
          : p['Old Sy.No.'] ?? p['OLD_Sy.No.'] ?? p['Survey_No'] ?? ''
      ).trim();
      const match = lookup.get(key);
      if (!match) return row.feature;
      joinedCount++;
      return {
        ...row.feature,
        properties: {
          ...p,
          ...(match.oldSurveyNo ? { 'Old Sy.No.': match.oldSurveyNo } : {}),
          ...(match.pattadarName ? { 'Pattadar N': match.pattadarName } : {}),
          ...(match.fatherName ? { Relation_Name: match.fatherName } : {}),
          ...(match.enjoyerName ? { 'Enjoyeer N': match.enjoyerName } : {}),
          ...(match.khataNo ? { 'Khata No': match.khataNo } : {}),
          ...(match.landNature ? { Nature: match.landNature } : {}),
          ...(match.landClassification ? { Classifica: match.landClassification } : {}),
          ...(match.howAcquired ? { 'How Acquir': match.howAcquired } : {}),
          ...(match.extentAcres > 0 ? { 'LP Extent': match.extentAcres } : {}),
        },
      };
    });

    if (joinedCount > 0) {
      await replaceLayerFeatures(activeLayerId, nextFeats, 'Join Adangal Records');
    }
    notify(
      `Cached ${records.length} Adangal records · Joined ${joinedCount} parcels`,
      'success'
    );
  };

  // --- Determine Panel Title / Subtitle / Anchor Side ---
  const toolMeta: Record<ToolId, { title: string; subtitle: string; side: 'left' | 'right' }> = {
    layers: {
      title: 'Layer Manager & Local Folder',
      subtitle: `${layers.length} layer(s) · IndexedDB persistent`,
      side: 'right',
    },
    basemaps: {
      title: 'Offline Basemaps, WMS & Tile Packs',
      subtitle: strictOfflineLock ? 'Air-Gapped Offline Lock Active' : 'Cache tiles for offline field use',
      side: 'right',
    },
    measure: {
      title: 'Survey Measure & Bearings',
      subtitle: 'Exact UTM planar lengths, bearings & acreage',
      side: 'left',
    },
    geolocate: { title: 'GPS', subtitle: '', side: 'left' },
    'team-gps': {
      title: 'Live Multi-User GPS Tracker',
      subtitle: isAdmin
        ? `${trackedUsers.length} tracked user(s) · Supervisor Live View`
        : currentUser
          ? 'Stream your exact GNSS position live'
          : 'Sign in with Google for live team tracking',
      side: 'right',
    },
    style: {
      title: 'QGIS Symbology & Labels',
      subtitle: 'Single, Categorized & Graduated renderers',
      side: 'left',
    },
    search: {
      title: 'Advanced Multi-Condition Search',
      subtitle: 'Query LPM, Survey No., Khata or Telugu Pattadar',
      side: 'left',
    },
    table: { title: 'Attribute Table', subtitle: '', side: 'right' },
    digitize: {
      title: 'QGIS Digitizing, CAD & Topology',
      subtitle: 'Snap, vertex edit, split, merge & ring holes',
      side: 'left',
    },
    geoprocess: {
      title: 'QGIS Vector Geoprocessing',
      subtitle: 'Buffer, Clip, Intersect, Dissolve, Hull & Centroids',
      side: 'left',
    },
    subdivide: {
      title: 'Exact Parcel Subdivision',
      subtitle:
        selectedSubdivideParcels.length > 1
          ? `${selectedSubdivideParcels.length} parcels combined · Drag N1/N2 live`
          : 'Single & Multi-Polygon · Drag N1/N2 live',
      side: 'left',
    },
    adangal: {
      title: 'Bhunaksha / Adangal Land Records',
      subtitle: 'Village bulk cacher, lookup & attribute join',
      side: 'right',
    },
    fmb: { title: 'FMB Sketch', subtitle: '', side: 'right' },
    import: {
      title: 'Import GIS Files Offline',
      subtitle: 'GeoJSON, Shapefile ZIP, KML/KMZ, GPX, CSV, WKT',
      side: 'left',
    },
    export: {
      title: 'Export GIS & AutoCAD DXF',
      subtitle: 'GeoJSON (UTM/WGS84), KML, CSV, DXF with LPM labels',
      side: 'left',
    },
    coords: {
      title: 'Coordinate HUD, Picker & Units',
      subtitle: 'UTM 43N / 44N · WGS84 DMS · Survey Converter',
      side: 'left',
    },
  };

  const liveOnlineCount = useMemo(() => {
    const now = Date.now();
    return trackedUsers.filter((u) => getComputedPresenceState(u, now) !== 'offline').length;
  }, [trackedUsers, presenceTick]);

  const activeMeta = activeTool ? toolMeta[activeTool] : null;
  const activeLayerObj = layers.find((l) => l.id === activeLayerId);

  const isSketchingOnMap =
    measureMode !== 'none' ||
    (activeTool === 'digitize' &&
      ['Point', 'LineString', 'Polygon', 'Box', 'cut-polygon', 'punch-hole'].includes(drawMode));

  const pickBannerMessage: Record<Exclude<ActivePickMode, null>, string> = {
    'subdivide-parcel-replace': 'Tap a parcel polygon on the map to subdivide',
    'subdivide-parcel-append':
      'Tap another adjacent parcel polygon to combine into multi-parcel subdivision',
    'subdivide-edge': 'Tap near any boundary side of the selected parcel to set Reference Side',
    'subdivide-anchor': 'Tap any corner vertex or point on the parcel to set Fixed Pivot Point',
    'subdivide-line': 'Tap 2 points across the parcel to draw a custom split line',
    'fmb-parcel': 'Tap any parcel polygon on the map to generate its FMB Report',
    'offline-bbox': 'Drag a rectangle on the map to define the offline tile region',
    'box-select': 'Drag a rectangle on the map to select intersecting features',
    'pick-coord': 'Tap any corner or point on the map to record exact coordinates',
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden select-none bg-[var(--map-canvas-bg)]">
      {/* Full-Viewport OpenLayers Canvas */}
      <div
        ref={mapContainerRef}
        className={`w-full h-full ${
          pickMode || isSketchingOnMap ? 'cursor-crosshair' : ''
        }`}
      />

      {/* Offline / Strict Lock Status Chip */}
      <OfflineIndicator
        strictOfflineLock={strictOfflineLock}
        onOpenOfflinePanel={() => setActiveTool('basemaps')}
      />

      {/* Top Interactive Map Pick Instruction Banner */}
      {pickMode && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[60000] flex items-center gap-2.5 rounded-xl bg-[var(--ui-accent)] text-white px-4 py-2.5 shadow-lg text-xs font-semibold max-w-[94vw]">
          <span>{pickBannerMessage[pickMode]}</span>
          <button
            type="button"
            onClick={() => setPickMode(null)}
            className="rounded-lg bg-white/20 hover:bg-white/30 px-2 py-1 text-[11px] font-bold cursor-pointer flex items-center gap-1 shrink-0"
          >
            {pickMode === 'pick-coord' ? (
              <>
                <Check className="w-3.5 h-3.5" /> Done
              </>
            ) : (
              <>
                <X className="w-3.5 h-3.5" /> Cancel
              </>
            )}
          </button>
        </div>
      )}

      {/* Floating Active Sketch Bar (Great for Touch Undo / Finish when Mobile Sheet is Minimized) */}
      {!pickMode && isSketchingOnMap && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[58000] flex items-center gap-1.5 rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border-strong)] px-3 py-1.5 shadow-[var(--ui-shadow)] text-xs">
          <span className="font-semibold text-[var(--ui-text)] px-1 hidden sm:inline">
            {measureMode !== 'none'
              ? measureMode === 'distance'
                ? 'Measuring Distance'
                : 'Measuring Area'
              : `Drawing ${drawMode}`}
          </span>
          <button
            type="button"
            onClick={handleUndoLastSketchVertex}
            className="flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] hover:bg-[var(--ui-accent-soft)] px-2.5 py-1.5 font-semibold text-[var(--ui-text)] cursor-pointer"
            title="Remove last placed vertex (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" /> Undo Pt
          </button>
          <button
            type="button"
            onClick={handleFinishSketch}
            className="flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 font-semibold cursor-pointer"
            title="Finish current sketch"
          >
            <Check className="w-3.5 h-3.5" /> Finish
          </button>
          <button
            type="button"
            onClick={() => {
              if (measureMode !== 'none') {
                setMeasureMode('none');
                setLiveMeasurement(null);
              } else {
                setDrawMode('none');
              }
            }}
            className="flex items-center gap-1 rounded-lg border border-[var(--ui-border)] hover:text-red-600 px-2 py-1.5 font-semibold text-[var(--ui-text-muted)] cursor-pointer"
            title="Stop drawing (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Draggable Circular Floating Controls & Coordinate Pill */}
      <FloatingControls
        controls={controls}
        onChangeControls={setControls}
        activeTool={activeTool}
        onToggleTool={handleToggleTool}
        onZoomIn={() => {
          const v = mapRef.current?.getView();
          if (v) v.animate({ zoom: (v.getZoom() ?? 15) + 1, duration: 160 });
        }}
        onZoomOut={() => {
          const v = mapRef.current?.getView();
          if (v) v.animate({ zoom: (v.getZoom() ?? 15) - 1, duration: 160 });
        }}
        rotationRad={rotationRad}
        onResetNorth={() => {
          mapRef.current?.getView().animate({ rotation: 0, duration: 200 });
        }}
        gpsActive={gpsActive}
        onToggleGPS={toggleGpsTracking}
        liveUsersCount={liveOnlineCount}
        liveSharingActive={Boolean(currentUser && sharingEnabled && gpsActive && !strictOfflineLock)}
        layerCount={layers.length}
        cursor3857={cursor3857 || center3857}
        zoomLevel={zoom}
        attributeDockOpen={attributeDockOpen}
        onToggleAttributeDock={() => setAttributeDockOpen((v) => !v)}
      />

      {/* Responsive Desktop Floating Card / Mobile Collapsible Bottom Sheet */}
      {activeTool && activeMeta && activeMeta.subtitle !== '' && (
        <ResponsiveToolPanel
          title={activeMeta.title}
          subtitle={activeMeta.subtitle}
          side={activeMeta.side}
          isOpen={true}
          isHiddenForPick={pickMode !== null}
          autoMinimizeTrigger={autoMinimizeTrigger}
          onClose={() => {
            setActiveTool(null);
            setMeasureMode('none');
            setDrawMode('none');
          }}
        >
          {activeTool === 'layers' && (
            <LayerManagerPanel
              layers={layers}
              activeLayerId={activeLayerId}
              onSelectActiveLayer={setActiveLayerId}
              onToggleVisibility={handleToggleLayerVisible}
              onToggleLock={handleToggleLayerLocked}
              onChangeOpacity={handleChangeLayerOpacity}
              onMoveLayer={handleMoveLayer}
              onZoomToLayer={handleZoomToLayer}
              onDeleteLayer={handleDeleteLayer}
              onCreateScratchLayer={(name, geomType) =>
                addNewLayerFromGeoJSON(
                  name,
                  { type: 'FeatureCollection', features: [] },
                  'EPSG:32643',
                  geomType,
                  'created',
                  false
                )
              }
              connectedFolderName={connectedFolderName}
              onConnectLocalFolder={
                directoryHandle ? handleRescanLocalFolder : handleConnectLocalFolder
              }
              onDisconnectLocalFolder={async () => {
                await clearDirectoryHandle();
                setDirectoryHandle(null);
                setConnectedFolderName(null);
              }}
              theme={theme}
              onChangeTheme={setTheme}
            />
          )}

          {activeTool === 'basemaps' && (
            <BasemapOfflinePanel
              activeBasemap={activeBasemap}
              onSelectBasemap={setActiveBasemap}
              customXyzUrl={customXyzUrl}
              onChangeCustomXyzUrl={setCustomXyzUrl}
              wmsConfig={wmsConfig}
              onChangeWmsConfig={setWmsConfig}
              showGraticule={showGraticule}
              onToggleGraticule={setShowGraticule}
              strictOfflineLock={strictOfflineLock}
              onToggleStrictOfflineLock={setStrictOfflineLock}
              currentViewBbox4326={viewBbox4326}
              pickedBbox4326={pickedBbox4326}
              onStartPickBbox={() => setPickMode('offline-bbox')}
              onClearPickedBbox={() => setPickedBbox4326(null)}
              onZoomToBbox4326={(bbox) => {
                const ext3857 = transformExtent(bbox, 'EPSG:4326', 'EPSG:3857');
                mapRef.current
                  ?.getView()
                  .fit(ext3857, { padding: [40, 40, 40, 40], duration: 350 });
              }}
              onRefreshMapTiles={refreshBasemapLayer}
              onNotify={notify}
            />
          )}

          {activeTool === 'style' && (
            <SymbologyPanel
              layers={layers}
              activeLayerId={activeLayerId}
              onSelectLayer={setActiveLayerId}
              getLayerFeatures={(id) => getLayerFeaturesRaw(id, false)}
              onUpdateSymbology={handleUpdateSymbology}
            />
          )}

          {activeTool === 'measure' && (
            <MeasurePanel
              measureMode={measureMode}
              onChangeMeasureMode={(nextMode) => {
                setMeasureMode(nextMode);
                if (nextMode !== 'none' && window.innerWidth < 768) {
                  setAutoMinimizeTrigger((c) => c + 1);
                }
              }}
              lengthUnit={lengthUnit}
              onChangeLengthUnit={setLengthUnit}
              areaUnit={areaUnit}
              onChangeAreaUnit={setAreaUnit}
              showSegmentLabels={showSegmentLabels}
              onToggleSegmentLabels={setShowSegmentLabels}
              liveMeasurement={liveMeasurement}
              measurements={measurements}
              onUndoLastVertex={handleUndoLastSketchVertex}
              onFinishSketch={handleFinishSketch}
              onClearMeasurements={() => {
                measureSourceRef.current?.clear();
                setMeasurements([]);
                setLiveMeasurement(null);
              }}
              snap={snap}
              onChangeSnap={setSnap}
              onNotify={notify}
            />
          )}

          {activeTool === 'digitize' && (
            <DigitizeCadPanel
              layers={layers}
              activeLayerId={activeLayerId}
              onSelectLayer={setActiveLayerId}
              drawMode={drawMode}
              onChangeDrawMode={(nextMode) => {
                setDrawMode(nextMode);
                if (nextMode !== 'none' && window.innerWidth < 768) {
                  setAutoMinimizeTrigger((c) => c + 1);
                }
              }}
              onUndoLastSketchVertex={handleUndoLastSketchVertex}
              onFinishSketch={handleFinishSketch}
              selectedFeatureCount={selectedFeatureIds.size}
              onStartBoxSelect={() => setPickMode('box-select')}
              onClearSelection={() => setSelectedFeatureIds(new Set())}
              onMergeSelected={handleMergeSelected}
              onDeleteSelected={handleDeleteSelected}
              onDropGPSPoint={handleDropGpsVertex}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              snap={snap}
              onChangeSnap={setSnap}
              topologyIssues={topologyIssues}
              onRunTopologyCheck={() => {
                if (!activeLayerId) return;
                const issues = checkLayerTopology(activeLayerId, activeLayerFeatures);
                setTopologyIssues(issues);
                notify(
                  issues.length === 0
                    ? 'Topology clean: 0 geometry issues'
                    : `Detected ${issues.length} topology warning(s)`,
                  issues.length === 0 ? 'success' : 'warning'
                );
              }}
              onZoomToCoord3857={(coord) => {
                mapRef.current?.getView().animate({ center: coord, zoom: 20, duration: 300 });
              }}
            />
          )}

          {activeTool === 'geoprocess' && (
            <GeoprocessingPanel
              layers={layers}
              activeLayerId={activeLayerId}
              selectedFeatureIds={selectedFeatureIds}
              getLayerFeatures={getLayerFeaturesRaw}
              onAddProcessedLayer={(name, features) => {
                const firstType = features[0]?.geometry?.type || 'Polygon';
                const geomType: GISLayer['geometryType'] = firstType.includes('Polygon')
                  ? 'Polygon'
                  : firstType.includes('Line')
                    ? 'LineString'
                    : firstType.includes('Point')
                      ? 'Point'
                      : 'Mixed';
                addNewLayerFromGeoJSON(
                  name,
                  { type: 'FeatureCollection', features },
                  'EPSG:32643',
                  geomType,
                  'geoprocessed',
                  true
                );
              }}
              onNotify={notify}
            />
          )}

          {activeTool === 'subdivide' && (
            <ParcelSubdivisionPanel
              selectedParcels={selectedSubdivideParcels}
              onStartPickParcel={(append) =>
                setPickMode(append ? 'subdivide-parcel-append' : 'subdivide-parcel-replace')
              }
              onRemoveSelectedParcel={(fid) => {
                setSelectedSubdivideParcels((prev) =>
                  prev.filter((p) => p.featureId !== fid)
                );
                setPickedSubdivideEdgeIndex(null);
                setManualDragPreview(null);
              }}
              onClearSelectedParcels={() => {
                setSelectedSubdivideParcels([]);
                setPickedSubdivideEdgeIndex(null);
                setPickedSubdivideAnchor4326(null);
                setDrawnSplitLine4326(null);
                setManualDragPreview(null);
                setSubdivisionPreview(null);
              }}
              onStartPickEdge={() => setPickMode('subdivide-edge')}
              pickedEdgeIndex={pickedSubdivideEdgeIndex}
              onClearPickedEdge={() => setPickedSubdivideEdgeIndex(null)}
              onStartPickAnchor={() => setPickMode('subdivide-anchor')}
              pickedAnchor4326={pickedSubdivideAnchor4326}
              onClearPickedAnchor={() => setPickedSubdivideAnchor4326(null)}
              onStartDrawSplitLine={() => setPickMode('subdivide-line')}
              drawnSplitLine4326={drawnSplitLine4326}
              manualDragPreview={manualDragPreview}
              onClearManualDragPreview={() => setManualDragPreview(null)}
              preview={subdivisionPreview}
              onUpdatePreview={setSubdivisionPreview}
              onSyncOverlay={setSubdivisionOverlayCfg}
              onCommitSubdivision={handleCommitSubdivision}
              savedSplits={savedSplits}
              onZoomToSavedSplit={(rec) => {
                const olFeats = olGeoJSON.readFeatures(rec.partsGeoJSON, {
                  dataProjection: 'EPSG:4326',
                  featureProjection: 'EPSG:3857',
                });
                const temp = new VectorSource({ features: olFeats });
                const ext = temp.getExtent();
                if (ext && mapRef.current) {
                  mapRef.current
                    .getView()
                    .fit(ext, { padding: [60, 60, 60, 60], maxZoom: 19.5, duration: 350 });
                }
              }}
              onUpdateSavedSplit={async (updatedRec) => {
                await saveSubdivisionRecord(updatedRec);
                setSavedSplits((prev) =>
                  prev.map((s) => (s.id === updatedRec.id ? updatedRec : s))
                );
              }}
              onDeleteSavedSplit={async (id) => {
                await deleteSubdivisionRecord(id);
                setSavedSplits((prev) => prev.filter((s) => s.id !== id));
              }}
              onRequestMinimizeMobile={() => setAutoMinimizeTrigger((c) => c + 1)}
              onNotify={notify}
            />
          )}

          {activeTool === 'adangal' && (
            <BhunakshaAdangalPanel
              activeLayerId={activeLayerId}
              layerFeatures={activeLayerFeatures}
              cachedAdangal={cachedAdangal}
              strictOfflineLock={strictOfflineLock}
              onRefreshCachedAdangal={setCachedAdangal}
              onZoomToFeature={handleZoomToFeature}
              onUpdateFeatureProperties={handleUpdateFeatureProps}
              onImportJoinAdangal={handleImportJoinAdangal}
              onNotify={notify}
            />
          )}

          {activeTool === 'search' && (
            <AdvancedSearchPanel
              layers={layers}
              activeLayerId={activeLayerId}
              onSelectLayer={setActiveLayerId}
              layerFeatures={activeLayerFeatures}
              onZoomToFeature={handleZoomToFeature}
              onSelectMatches={(ids, zoomAll) => {
                setSelectedFeatureIds(ids);
                notify(`Selected ${ids.size.toLocaleString()} matching features`, 'success');
                if (zoomAll && activeLayerId && mapRef.current) {
                  const src = vectorSourcesRef.current.get(activeLayerId);
                  if (src) {
                    const matchedFeats = Array.from(ids)
                      .map((id) => src.getFeatureById(id))
                      .filter((f): f is Feature => Boolean(f));
                    if (matchedFeats.length > 0) {
                      const temp = new VectorSource({ features: matchedFeats });
                      const ext = temp.getExtent();
                      if (ext && ext.every(Number.isFinite)) {
                        mapRef.current.getView().fit(ext, {
                          padding: [64, 64, 64, 64],
                          maxZoom: 19,
                          duration: 350,
                        });
                      }
                    }
                  }
                }
              }}
            />
          )}

          {activeTool === 'import' && (
            <ImportGISPanel
              onImportParsedFiles={async (files) => {
                for (const f of files) {
                  await addNewLayerFromGeoJSON(
                    f.name,
                    f.geojson4326,
                    f.detectedCRS,
                    f.geometryType,
                    'imported',
                    files.length === 1
                  );
                }
              }}
              onNotify={notify}
            />
          )}

          {activeTool === 'export' && (
            <ExportGISPanel
              layers={layers}
              activeLayerId={activeLayerId}
              onSelectActiveLayer={setActiveLayerId}
              selectedFeatureIds={selectedFeatureIds}
              onStartBoxSelect={() => setPickMode('box-select')}
              onClearSelection={() => setSelectedFeatureIds(new Set())}
              getLayerFeatures={getLayerFeaturesRaw}
              onNotify={notify}
            />
          )}

          {activeTool === 'coords' && (
            <CoordinateHudPanel
              center3857={center3857}
              pickedCoords={pickedCoords}
              onStartPickCoord={() => setPickMode('pick-coord')}
              onClearPickedCoords={() => setPickedCoords([])}
              onJumpTo3857={(coord3857, label) => {
                mapRef.current?.getView().animate({ center: coord3857, zoom: 18.5, duration: 350 });
                notify(`Centered at ${label}`, 'info');
              }}
              onNotify={notify}
            />
          )}

          {activeTool === 'team-gps' && (
            <TeamGpsTrackerPanel
              authReady={authReady}
              currentUser={currentUser}
              userProfile={userProfile}
              isAdmin={isAdmin}
              strictOfflineLock={strictOfflineLock}
              sharingEnabled={sharingEnabled}
              trailRecordingEnabled={trailRecordingEnabled}
              gpsActive={gpsActive}
              myLocalFix={myLocalFix}
              trackedUsers={trackedUsers}
              followedUserId={followedUserId}
              activeTrailUserId={activeTrailUserId}
              activeTrailPoints={activeTrailPoints}
              adminGrants={adminGrants}
              onSignInGoogle={handleSignInGoogle}
              onSignOut={handleSignOutGoogle}
              onToggleSharing={handleToggleSharing}
              onToggleTrailRecording={setTrailRecordingEnabled}
              onToggleLocalGps={toggleGpsTracking}
              onZoomToUser={handleZoomToTrackedUser}
              onToggleFollowUser={handleToggleFollowUser}
              onToggleShowUserTrail={handleToggleShowUserTrail}
              onClearMyTrail={handleClearMyTrail}
              onGrantAdmin={handleGrantAdmin}
              onRevokeAdmin={handleRevokeAdmin}
              onNotify={notify}
            />
          )}
        </ResponsiveToolPanel>
      )}

      {/* Overlapping Multi-Feature Inspector Card */}
      {inspectedHits.length > 0 && !pickMode && (
        <FeaturePopupCard
          hits={inspectedHits}
          activeIndex={inspectedIndex}
          onChangeIndex={setInspectedIndex}
          onClose={() => setInspectedHits([])}
          onZoomTo={(hit) => handleZoomToFeature(hit.layerId, hit.featureId)}
          onOpenSubdivide={(hit) => {
            if (
              hit.feature.geometry.type === 'Polygon' ||
              hit.feature.geometry.type === 'MultiPolygon'
            ) {
              setSelectedSubdivideParcels([
                {
                  layerId: hit.layerId,
                  featureId: hit.featureId,
                  feature: hit.feature as GJFeature<GJPolygon | GJMultiPolygon>,
                },
              ]);
              setPickedSubdivideEdgeIndex(null);
              setPickedSubdivideAnchor4326(null);
              setDrawnSplitLine4326(null);
              setManualDragPreview(null);
              setInspectedHits([]);
              setActiveTool('subdivide');
            }
          }}
          onOpenFmbReport={(hit) => {
            if (
              hit.feature.geometry.type === 'Polygon' ||
              hit.feature.geometry.type === 'MultiPolygon'
            ) {
              setFmbParcel({
                layerId: hit.layerId,
                featureId: hit.featureId,
                feature: hit.feature as GJFeature<GJPolygon | GJMultiPolygon>,
              });
              setFmbModalOpen(true);
            }
          }}
          onOpenAdangal={(hit) => {
            setActiveLayerId(hit.layerId);
            setActiveTool('adangal');
          }}
          onOpenAttributeTable={(hit) => {
            setActiveLayerId(hit.layerId);
            setSelectedFeatureIds(new Set([hit.featureId]));
            setAttributeDockOpen(true);
          }}
        />
      )}

      {/* Virtualized QGIS Attribute Table Dock */}
      <AttributeTableDock
        isOpen={attributeDockOpen}
        onClose={() => setAttributeDockOpen(false)}
        layers={layers}
        activeLayerId={activeLayerId}
        onSelectLayer={setActiveLayerId}
        layerFeatures={activeLayerFeatures}
        selectedFeatureIds={selectedFeatureIds}
        onToggleSelectFeature={(fid) => {
          setSelectedFeatureIds((prev) => {
            const next = new Set(prev);
            if (next.has(fid)) next.delete(fid);
            else next.add(fid);
            return next;
          });
        }}
        onSetSelectedFeatureIds={setSelectedFeatureIds}
        onZoomToFeature={handleZoomToFeature}
        onZoomToSelected={() => {
          if (!activeLayerId || selectedFeatureIds.size === 0 || !mapRef.current) return;
          const src = vectorSourcesRef.current.get(activeLayerId);
          if (!src) return;
          const matchedFeats = Array.from(selectedFeatureIds)
            .map((id) => src.getFeatureById(id))
            .filter((f): f is Feature => Boolean(f));
          if (matchedFeats.length > 0) {
            const temp = new VectorSource({ features: matchedFeats });
            const ext = temp.getExtent();
            if (ext && ext.every(Number.isFinite)) {
              mapRef.current
                .getView()
                .fit(ext, { padding: [64, 64, 64, 64], maxZoom: 19, duration: 350 });
            }
          }
        }}
        onUpdateCell={(lid, fid, col, val) => {
          const src = vectorSourcesRef.current.get(lid);
          const olF = src?.getFeatureById(fid);
          if (!olF) return;
          const gj = olGeoJSON.writeFeatureObject(olF, {
            dataProjection: 'EPSG:4326',
            featureProjection: 'EPSG:3857',
          }) as GJFeature<GJGeometry>;
          const nextProps = { ...(gj.properties || {}), [col]: val };
          delete nextProps._fid;
          handleUpdateFeatureProps(lid, fid, nextProps);
        }}
        onBatchCalculateField={handleRunFieldCalculator}
        onNotify={notify}
      />

      {/* FMB / LPM Parcel Survey Print Composer Modal */}
      <FmbPrintComposerModal
        isOpen={fmbModalOpen}
        onClose={() => setFmbModalOpen(false)}
        selectedParcel={fmbParcel}
        layerFeatures={fmbContextFeatures}
        onStartPickParcel={() => {
          setFmbModalOpen(false);
          setPickMode('fmb-parcel');
        }}
      />

      {/* PWA Install Chip */}
      <PWAInstallFloatingChip />

      {/* Toast Feedback Stack */}
      <div className="fixed bottom-14 right-3 z-[65000] flex flex-col gap-1.5 pointer-events-none max-w-xs">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-lg px-3 py-2 text-xs font-medium shadow-md border backdrop-blur-md ${
              t.tone === 'success'
                ? 'bg-emerald-950/90 text-emerald-100 border-emerald-700'
                : t.tone === 'warning'
                  ? 'bg-amber-950/90 text-amber-100 border-amber-700'
                  : t.tone === 'error'
                    ? 'bg-red-950/90 text-red-100 border-red-700'
                    : 'bg-slate-900/90 text-white border-slate-700'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
