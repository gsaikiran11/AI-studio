import proj4 from 'proj4';
import { register } from 'ol/proj/proj4';
import { transform } from 'ol/proj';
import type { AreaUnit, CRSCode, LengthUnit } from '../types/gis';

// Register standard Indian Cadastral & Survey UTM Projections
proj4.defs('EPSG:32643', '+proj=utm +zone=43 +datum=WGS84 +units=m +no_defs +type=crs');
proj4.defs('EPSG:32644', '+proj=utm +zone=44 +datum=WGS84 +units=m +no_defs +type=crs');
proj4.defs('EPSG:32645', '+proj=utm +zone=45 +datum=WGS84 +units=m +no_defs +type=crs');
register(proj4);

export const SQM_PER_ACRE = 4046.8564224;
export const SQM_PER_CENT = 40.468564224;
export const SQM_PER_GUNTA = 101.17141056;
export const SQM_PER_HECTARE = 10000;
export const SQM_PER_SQFT = 0.09290304;

export const METERS_PER_FOOT = 0.3048;
export const METERS_PER_LINK = 0.2; // Standard Indian Revenue Metric Chain link (20m = 100 links)
export const METERS_PER_CHAIN = 20.0;

export function detectGeoJSONCRS(geojson: Record<string, unknown>): CRSCode {
  try {
    const crsObj = geojson.crs as { properties?: { name?: string } } | undefined;
    const crsName = crsObj?.properties?.name || '';
    if (crsName.includes('32643')) return 'EPSG:32643';
    if (crsName.includes('32644')) return 'EPSG:32644';
    if (crsName.includes('3857') || crsName.includes('900913')) return 'EPSG:3857';
    if (crsName.includes('4326') || crsName.includes('CRS84')) return 'EPSG:4326';

    const features = (geojson.features as Array<{ geometry?: { coordinates?: unknown } }>) || [];
    const findFirstPair = (coords: unknown): [number, number] | null => {
      if (!Array.isArray(coords) || coords.length === 0) return null;
      if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
        return [coords[0], coords[1]];
      }
      return findFirstPair(coords[0]);
    };

    for (const f of features) {
      const pair = findFirstPair(f.geometry?.coordinates);
      if (pair) {
        const [x, y] = pair;
        if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
          return 'EPSG:4326';
        }
        if (x >= 100000 && x <= 900000 && y >= 500000 && y <= 4500000) {
          return 'EPSG:32643';
        }
        if (Math.abs(x) > 1000000 || Math.abs(y) > 1000000) {
          return 'EPSG:3857';
        }
      }
    }
  } catch {
    // Fallback to WGS84
  }
  return 'EPSG:4326';
}

export function toLonLat4326(coord3857: number[]): [number, number] {
  const res = transform([coord3857[0], coord3857[1]], 'EPSG:3857', 'EPSG:4326');
  return [res[0], res[1]];
}

export function fromLonLat4326(lonLat: [number, number]): [number, number] {
  const res = transform(lonLat, 'EPSG:4326', 'EPSG:3857');
  return [res[0], res[1]];
}

export function toUTM(
  coord3857: number[],
  utmCrs: 'EPSG:32643' | 'EPSG:32644' = 'EPSG:32643'
): [number, number] {
  const res = transform([coord3857[0], coord3857[1]], 'EPSG:3857', utmCrs);
  return [res[0], res[1]];
}

export function fromUTM(
  coordUtm: [number, number],
  utmCrs: 'EPSG:32643' | 'EPSG:32644' = 'EPSG:32643'
): [number, number] {
  const res = transform(coordUtm, utmCrs, 'EPSG:3857');
  return [res[0], res[1]];
}

export function formatDMS(decimalDeg: number, isLat: boolean): string {
  const dir = isLat ? (decimalDeg >= 0 ? 'N' : 'S') : decimalDeg >= 0 ? 'E' : 'W';
  const abs = Math.abs(decimalDeg);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = (minFloat - min) * 60;
  return `${deg}° ${String(min).padStart(2, '0')}' ${sec.toFixed(2).padStart(5, '0')}" ${dir}`;
}

/**
 * Parses either DMS strings (e.g. `15° 43' 12.45" N`, `15 43 12.45`, `-15:43:12`) or decimal degrees into decimal degrees
 */
export function parseDMSInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Direct decimal number
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) {
    const v = Number(trimmed);
    return Number.isFinite(v) ? v : null;
  }

  const upper = trimmed.toUpperCase();
  const isNeg = upper.includes('S') || upper.includes('W') || upper.startsWith('-');
  const parts = upper
    .replace(/[NSEW°'"′″:]+/g, ' ')
    .replace(/^[+-]/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(Number);

  if (parts.length === 0 || parts.some((n) => Number.isNaN(n))) return null;
  const deg = Math.abs(parts[0] || 0);
  const min = Math.abs(parts[1] || 0);
  const sec = Math.abs(parts[2] || 0);
  const dec = deg + min / 60 + sec / 3600;
  return isNeg ? -dec : dec;
}

export function convertFromSqm(sqm: number, unit: AreaUnit): number {
  switch (unit) {
    case 'acres':
      return sqm / SQM_PER_ACRE;
    case 'cents':
      return sqm / SQM_PER_CENT;
    case 'guntas':
      return sqm / SQM_PER_GUNTA;
    case 'hectares':
      return sqm / SQM_PER_HECTARE;
    case 'sqft':
      return sqm / SQM_PER_SQFT;
    case 'sqm':
    default:
      return sqm;
  }
}

export function convertToSqm(val: number, unit: AreaUnit): number {
  switch (unit) {
    case 'acres':
      return val * SQM_PER_ACRE;
    case 'cents':
      return val * SQM_PER_CENT;
    case 'guntas':
      return val * SQM_PER_GUNTA;
    case 'hectares':
      return val * SQM_PER_HECTARE;
    case 'sqft':
      return val * SQM_PER_SQFT;
    case 'sqm':
    default:
      return val;
  }
}

export function formatArea(sqm: number, unit: AreaUnit): string {
  const val = convertFromSqm(sqm, unit);
  switch (unit) {
    case 'acres':
      return `${val.toFixed(3)} Ac`;
    case 'cents':
      return `${val.toFixed(2)} Cents`;
    case 'guntas':
      return `${val.toFixed(2)} Guntas`;
    case 'hectares':
      return `${val.toFixed(4)} Ha`;
    case 'sqft':
      return `${val.toFixed(1)} sq.ft`;
    case 'sqm':
    default:
      return `${val.toFixed(2)} m²`;
  }
}

export function convertFromMeters(m: number, unit: LengthUnit): number {
  switch (unit) {
    case 'km':
      return m / 1000;
    case 'ft':
      return m / METERS_PER_FOOT;
    case 'links':
      return m / METERS_PER_LINK;
    case 'chains':
      return m / METERS_PER_CHAIN;
    case 'm':
    default:
      return m;
  }
}

export function convertToMeters(val: number, unit: LengthUnit): number {
  switch (unit) {
    case 'km':
      return val * 1000;
    case 'ft':
      return val * METERS_PER_FOOT;
    case 'links':
      return val * METERS_PER_LINK;
    case 'chains':
      return val * METERS_PER_CHAIN;
    case 'm':
    default:
      return val;
  }
}

export function formatLength(m: number, unit: LengthUnit): string {
  const val = convertFromMeters(m, unit);
  switch (unit) {
    case 'km':
      return `${val.toFixed(3)} km`;
    case 'ft':
      return `${val.toFixed(2)} ft`;
    case 'links':
      return `${val.toFixed(1)} lk`;
    case 'chains':
      return `${val.toFixed(2)} ch`;
    case 'm':
    default:
      return `${val.toFixed(2)} m`;
  }
}

/**
 * Computes Whole Circle Bearing (0° = North, clockwise 0..360) from UTM coordinates
 */
export function computeBearingFromUTM(p1: [number, number], p2: [number, number]): number {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  let deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

export function formatBearingDMS(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  let d = Math.floor(norm);
  const mf = (norm - d) * 60;
  let m = Math.floor(mf);
  let s = Math.round((mf - m) * 60);
  if (s === 60) {
    s = 0;
    m += 1;
  }
  if (m === 60) {
    m = 0;
    d = (d + 1) % 360;
  }
  return `${d}°${String(m).padStart(2, '0')}'${String(s).padStart(2, '0')}"`;
}

export function formatQuadrantBearing(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  if (norm <= 90) return `N ${formatBearingDMS(norm)} E`;
  if (norm <= 180) return `S ${formatBearingDMS(180 - norm)} E`;
  if (norm <= 270) return `S ${formatBearingDMS(norm - 180)} W`;
  return `N ${formatBearingDMS(360 - norm)} W`;
}

/**
 * Planar Shoelace Area in UTM meters (EPSG:32643) for a ring of [x, y] UTM coordinates
 */
export function ringAreaUTM(ring: number[][]): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

export function ringPerimeterUTM(ring: number[][]): number {
  if (ring.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    total += Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
  }
  return total;
}
