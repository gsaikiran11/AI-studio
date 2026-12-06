import type { FeatureCollection, Feature, Geometry } from 'geojson';

export type ThemeMode = 'light' | 'dark' | 'sunlight';

export type CRSCode = 'EPSG:32643' | 'EPSG:32644' | 'EPSG:4326' | 'EPSG:3857';

export type AreaUnit = 'acres' | 'cents' | 'guntas' | 'hectares' | 'sqm' | 'sqft';

export type LengthUnit = 'm' | 'km' | 'ft' | 'links' | 'chains';

export type SymbologyMode = 'single' | 'categorized' | 'graduated';

export interface CategoryStyleRule {
  value: string;
  fillColor: string;
  strokeColor: string;
  label?: string;
}

export interface GraduatedBreakRule {
  min: number;
  max: number;
  fillColor: string;
  label: string;
}

export interface LayerSymbology {
  mode: SymbologyMode;
  strokeColor: string;
  strokeWidth: number;
  lineDash: 'solid' | 'dashed' | 'dotted' | 'dashdot';
  fillColor: string;
  fillOpacity: number;
  attributeField?: string;
  categories?: CategoryStyleRule[];
  graduatedBreaks?: GraduatedBreakRule[];
  colorRamp?: 'blues' | 'greens' | 'viridis' | 'spectral' | 'warm';
  showLabels: boolean;
  labelField: string;
  labelSecondField?: string;
  labelMinZoom: number;
  labelSize: number;
  labelColor: string;
  showVertices: boolean;
}

export type LayerSourceType =
  | 'bundled'
  | 'imported'
  | 'local-folder'
  | 'created'
  | 'geoprocessed'
  | 'subdivision';

export interface GISLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  zIndex: number;
  nativeCRS: CRSCode;
  geometryType: 'Polygon' | 'LineString' | 'Point' | 'Mixed';
  featureCount: number;
  sourceType: LayerSourceType;
  symbology: LayerSymbology;
  updatedAt: number;
}

export interface StoredLayerRecord extends GISLayer {
  geojson: FeatureCollection;
}

export type BasemapId =
  | 'grid-only'
  | 'osm'
  | 'topo'
  | 'satellite'
  | 'google-sat'
  | 'google-hybrid'
  | 'hybrid'
  | 'custom'
  | 'wms';

export interface WmsServiceConfig {
  url: string;
  layers: string;
  format?: string;
  transparent?: boolean;
}

export interface BasemapProvider {
  id: BasemapId;
  name: string;
  subtitle: string;
  urlTemplate: string;
  maxZoom: number;
  attribution: string;
}

export interface OfflineTilePack {
  id: string;
  name: string;
  providerId: BasemapId;
  urlTemplate: string;
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  downloadedCount: number;
  byteSize: number;
  createdAt: number;
  status: 'downloading' | 'completed' | 'paused' | 'error';
}

export type ToolId =
  | 'layers'
  | 'basemaps'
  | 'measure'
  | 'geolocate'
  | 'team-gps'
  | 'style'
  | 'search'
  | 'table'
  | 'digitize'
  | 'geoprocess'
  | 'subdivide'
  | 'adangal'
  | 'fmb'
  | 'import'
  | 'export'
  | 'coords';

export interface ControlPositionConfig {
  id: ToolId | 'zoom' | 'north';
  name: string;
  anchor: 'left' | 'right' | 'bottom-left';
  x: number;
  y: number;
  useRight?: boolean;
  useBottom?: boolean;
  right?: number;
  bottom?: number;
  customDragged?: boolean;
  visible: boolean;
}

export interface AdangalRecord {
  id: string;
  villageName: string;
  villageCode: string;
  lpmNo: string;
  oldSurveyNo: string;
  khataNo: string;
  extentAcres: number;
  landNature: string;
  landClassification: string;
  pattadarName: string;
  fatherName: string;
  enjoyerName: string;
  howAcquired?: string;
  mobileNo?: string;
  rawPayload?: Record<string, unknown>;
  updatedAt: number;
}

export interface SubdivisionPartMeta {
  partIndex: number;
  customLpNo: string;
  pattadarName: string;
  description: string;
  areaSqm: number;
}

export interface SavedSubdivision {
  id: string;
  parentLayerId: string;
  parentFeatureId: string;
  parentFeatureIds?: string[];
  parentLpm: string;
  title: string;
  method: string;
  unit: AreaUnit;
  totalAreaSqm: number;
  partsGeoJSON: FeatureCollection;
  partsMeta?: SubdivisionPartMeta[];
  splitLinesUTM: number[][][];
  notes: string;
  createdAt: number;
}

export interface InspectedFeatureHit {
  layerId: string;
  layerName: string;
  featureId: string;
  feature: Feature<Geometry>;
}

export interface TopologyIssue {
  id: string;
  type: 'self-intersection' | 'overlap' | 'duplicate-vertex' | 'sliver';
  layerId: string;
  featureId: string;
  featureLabel: string;
  coord3857: [number, number];
  description: string;
}

export interface UndoEntry {
  id: string;
  label: string;
  layerId: string;
  beforeFeatures: Feature<Geometry>[];
  afterFeatures: Feature<Geometry>[];
  timestamp: number;
}

export interface SnapSettings {
  enabled: boolean;
  snapVertices: boolean;
  snapMidpoints?: boolean;
  snapEdges: boolean;
  snapAllVisibleLayers?: boolean;
  pixelTolerance: number;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export type LiveTrackingStatus = 'active' | 'paused' | 'offline';

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  role: 'surveyor' | 'supervisor';
  sharingEnabled: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AdminGrantRecord {
  uid: string;
  label: string;
  grantedBy: string;
  createdAtMs: number;
}

export interface LiveLocationRecord {
  uid: string;
  displayName: string;
  lat: number;
  lon: number;
  easting: number;
  northing: number;
  accuracyM: number;
  altitudeM?: number;
  headingDeg?: number;
  speedMps?: number;
  status: LiveTrackingStatus;
  currentLpm?: string;
  updatedAtMs: number;
}

export interface TrailPointRecord {
  id: string;
  uid: string;
  lat: number;
  lon: number;
  easting: number;
  northing: number;
  accuracyM: number;
  recordedAtMs: number;
}

