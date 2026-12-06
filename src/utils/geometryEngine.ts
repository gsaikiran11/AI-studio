import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
  LineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
import {
  computeBearingFromUTM,
  ringAreaUTM,
  ringPerimeterUTM,
  SQM_PER_ACRE,
  SQM_PER_CENT,
  SQM_PER_GUNTA,
  SQM_PER_HECTARE,
} from './projections';
import type { TopologyIssue } from '../types/gis';

// --- RFC-4180 CSV Parser (supports quoted commas, newlines & Telugu Unicode) ---

export function parseRFC4180CSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// --- Coordinate Transform Helpers for GeoJSON (WGS84 <-> UTM 43N) ---

function mapCoords(coords: unknown, fn: (pt: [number, number]) => [number, number]): unknown {
  if (!Array.isArray(coords) || coords.length === 0) return coords;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return fn([coords[0], coords[1]]);
  }
  return coords.map((c) => mapCoords(c, fn));
}

export function feature4326ToUTM(
  feat: Feature<Geometry>,
  utmCrs: string = 'EPSG:32643'
): Feature<Geometry> {
  const clone = JSON.parse(JSON.stringify(feat)) as Feature<Geometry>;
  if ('coordinates' in clone.geometry) {
    (clone.geometry as Polygon).coordinates = mapCoords(
      (clone.geometry as Polygon).coordinates,
      (pt) => proj4('EPSG:4326', utmCrs, pt) as [number, number]
    ) as Position[][];
  }
  return clone;
}

export function featureUTMTo4326(
  feat: Feature<Geometry>,
  utmCrs: string = 'EPSG:32643'
): Feature<Geometry> {
  const clone = JSON.parse(JSON.stringify(feat)) as Feature<Geometry>;
  if ('coordinates' in clone.geometry) {
    (clone.geometry as Polygon).coordinates = mapCoords(
      (clone.geometry as Polygon).coordinates,
      (pt) => proj4(utmCrs, 'EPSG:4326', pt) as [number, number]
    ) as Position[][];
  }
  return clone;
}

export function computeFeaturePlanarMetrics(feat4326: Feature<Geometry>): {
  areaSqm: number;
  perimeterM: number;
  centroidUTM: [number, number];
} {
  try {
    const utmFeat = feature4326ToUTM(feat4326, 'EPSG:32643');
    const geom = utmFeat.geometry;
    let areaSqm = 0;
    let perimeterM = 0;

    if (geom.type === 'Polygon') {
      geom.coordinates.forEach((ring, idx) => {
        const a = ringAreaUTM(ring);
        areaSqm += idx === 0 ? a : -a;
        if (idx === 0) perimeterM += ringPerimeterUTM(ring);
      });
    } else if (geom.type === 'MultiPolygon') {
      geom.coordinates.forEach((poly) => {
        poly.forEach((ring, idx) => {
          const a = ringAreaUTM(ring);
          areaSqm += idx === 0 ? a : -a;
          if (idx === 0) perimeterM += ringPerimeterUTM(ring);
        });
      });
    } else if (geom.type === 'LineString') {
      perimeterM = ringPerimeterUTM(geom.coordinates);
    }

    const c4326 = turf.centroid(feat4326).geometry.coordinates as [number, number];
    const centroidUTM = proj4('EPSG:4326', 'EPSG:32643', c4326) as [number, number];
    return { areaSqm: Math.max(0, areaSqm), perimeterM, centroidUTM };
  } catch {
    return { areaSqm: 0, perimeterM: 0, centroidUTM: [0, 0] };
  }
}

export interface EdgeDimension {
  index: number;
  fromLabel: string;
  toLabel: string;
  p1UTM: [number, number];
  p2UTM: [number, number];
  p1_4326: [number, number];
  p2_4326: [number, number];
  mid4326: [number, number];
  lengthM: number;
  bearingDeg: number;
}

export function extractOuterRingEdges(
  feat4326: Feature<Polygon | MultiPolygon>
): EdgeDimension[] {
  const utmFeat = feature4326ToUTM(feat4326, 'EPSG:32643') as Feature<Polygon | MultiPolygon>;

  // Pick largest outer ring if MultiPolygon
  let outerRing: number[][] = [];
  if (utmFeat.geometry.type === 'Polygon') {
    outerRing = utmFeat.geometry.coordinates[0] || [];
  } else {
    let bestArea = -1;
    for (const poly of utmFeat.geometry.coordinates) {
      const r = poly[0] || [];
      const a = ringAreaUTM(r);
      if (a > bestArea) {
        bestArea = a;
        outerRing = r;
      }
    }
  }

  if (!outerRing || outerRing.length < 3) return [];

  const rawEnd =
    Math.hypot(
      outerRing[0][0] - outerRing[outerRing.length - 1][0],
      outerRing[0][1] - outerRing[outerRing.length - 1][1]
    ) < 0.05
      ? outerRing.length - 1
      : outerRing.length;

  const pts: [number, number][] = [];
  for (let i = 0; i < rawEnd; i++) {
    const p = outerRing[i] as [number, number];
    if (
      pts.length === 0 ||
      Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.05
    ) {
      pts.push(p);
    }
  }
  if (pts.length < 3) return [];

  const labelForIdx = (i: number) => {
    if (i < 26) return String.fromCharCode(65 + i);
    return `${String.fromCharCode(65 + Math.floor(i / 26) - 1)}${String.fromCharCode(65 + (i % 26))}`;
  };

  const edges: EdgeDimension[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const lengthM = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const bearingDeg = computeBearingFromUTM(p1, p2);
    const midUTM: [number, number] = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5];
    const p1_4326 = proj4('EPSG:32643', 'EPSG:4326', p1) as [number, number];
    const p2_4326 = proj4('EPSG:32643', 'EPSG:4326', p2) as [number, number];
    const mid4326 = proj4('EPSG:32643', 'EPSG:4326', midUTM) as [number, number];
    edges.push({
      index: i,
      fromLabel: labelForIdx(i),
      toLabel: labelForIdx((i + 1) % pts.length),
      p1UTM: p1,
      p2UTM: p2,
      p1_4326,
      p2_4326,
      mid4326,
      lengthM,
      bearingDeg,
    });
  }
  return edges;
}

/**
 * Given a click/drag point in EPSG:4326 and a parcel's edges, locates the nearest boundary edge,
 * nearest corner vertex, and exact snapped point on the boundary in EPSG:4326.
 */
export function findNearestBoundaryLocation(
  lonLat4326: [number, number],
  edges: EdgeDimension[]
): {
  nearestEdgeIndex: number;
  edgeDistanceM: number;
  nearestVertexIndex: number;
  vertexDistanceM: number;
  snappedBoundary4326: [number, number];
} {
  if (edges.length === 0) {
    return {
      nearestEdgeIndex: 0,
      edgeDistanceM: Infinity,
      nearestVertexIndex: 0,
      vertexDistanceM: Infinity,
      snappedBoundary4326: lonLat4326,
    };
  }

  const ptUTM = proj4('EPSG:4326', 'EPSG:32643', lonLat4326) as [number, number];
  let nearestEdgeIndex = 0;
  let edgeDistanceM = Infinity;
  let nearestVertexIndex = 0;
  let vertexDistanceM = Infinity;
  let bestSnapUTM: [number, number] = edges[0].p1UTM;

  for (let i = 0; i < edges.length; i++) {
    const ed = edges[i];
    const vDist = Math.hypot(ptUTM[0] - ed.p1UTM[0], ptUTM[1] - ed.p1UTM[1]);
    if (vDist < vertexDistanceM) {
      vertexDistanceM = vDist;
      nearestVertexIndex = i;
    }

    const dx = ed.p2UTM[0] - ed.p1UTM[0];
    const dy = ed.p2UTM[1] - ed.p1UTM[1];
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq > 1e-9
        ? Math.max(0, Math.min(1, ((ptUTM[0] - ed.p1UTM[0]) * dx + (ptUTM[1] - ed.p1UTM[1]) * dy) / lenSq))
        : 0;
    const projX = ed.p1UTM[0] + t * dx;
    const projY = ed.p1UTM[1] + t * dy;
    const eDist = Math.hypot(ptUTM[0] - projX, ptUTM[1] - projY);
    if (eDist < edgeDistanceM) {
      edgeDistanceM = eDist;
      nearestEdgeIndex = i;
      bestSnapUTM = [projX, projY];
    }
  }

  // Snap tightly to corner vertex if within 1.5m of corner
  if (vertexDistanceM <= 1.5) {
    bestSnapUTM = edges[nearestVertexIndex].p1UTM;
  }

  return {
    nearestEdgeIndex,
    edgeDistanceM,
    nearestVertexIndex,
    vertexDistanceM,
    snappedBoundary4326: proj4('EPSG:32643', 'EPSG:4326', bestSnapUTM) as [number, number],
  };
}

// =========================================================================
// PURE PLANAR EPSG:32643 SUTHERLAND-HODGMAN HALF-PLANE SUBDIVISION ENGINE
// (Zero spherical drift · Supports concave Polygons, MultiPolygons & Multi-Parcel Blocks)
// =========================================================================

type UTMRing = [number, number][];
type UTMPolygonRings = UTMRing[]; // [outerRing, ...holeRings]

interface PlanarUTMParcelSet {
  polygons: UTMPolygonRings[];
  totalAreaSqm: number;
  centroidUTM: [number, number];
  diagUTM: number;
  baseProps: GeoJsonProperties;
  lpBase: string;
}

function normalizeUTMRingOpen(ring: number[][]): UTMRing {
  if (!ring || ring.length < 3) return [];
  const end =
    Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 1e-5
      ? ring.length - 1
      : ring.length;
  const pts: UTMRing = [];
  for (let i = 0; i < end; i++) {
    const p: [number, number] = [ring[i][0], ring[i][1]];
    if (
      pts.length === 0 ||
      Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 1e-5
    ) {
      pts.push(p);
    }
  }
  return pts.length >= 3 ? pts : [];
}

/**
 * Pure planar Sutherland-Hodgman half-plane ring clipper:
 * Keeps points P satisfying (Px - ox)*nx + (Py - oy)*ny >= 0
 */
function clipOpenRingHalfPlaneUTM(
  openRing: UTMRing,
  ox: number,
  oy: number,
  nx: number,
  ny: number
): UTMRing {
  const n = openRing.length;
  if (n < 3) return [];

  const out: UTMRing = [];
  const pushDedup = (pt: [number, number]) => {
    if (
      out.length === 0 ||
      Math.hypot(pt[0] - out[out.length - 1][0], pt[1] - out[out.length - 1][1]) > 1e-5
    ) {
      out.push(pt);
    }
  };

  let prev = openRing[n - 1];
  let prevDist = (prev[0] - ox) * nx + (prev[1] - oy) * ny;
  let prevInside = prevDist >= -1e-9;

  for (let i = 0; i < n; i++) {
    const curr = openRing[i];
    const currDist = (curr[0] - ox) * nx + (curr[1] - oy) * ny;
    const currInside = currDist >= -1e-9;

    if (prevInside && currInside) {
      pushDedup(curr);
    } else if (prevInside && !currInside) {
      const denom = prevDist - currDist;
      const t = Math.abs(denom) > 1e-14 ? prevDist / denom : 0;
      pushDedup([prev[0] + t * (curr[0] - prev[0]), prev[1] + t * (curr[1] - prev[1])]);
    } else if (!prevInside && currInside) {
      const denom = prevDist - currDist;
      const t = Math.abs(denom) > 1e-14 ? prevDist / denom : 0;
      pushDedup([prev[0] + t * (curr[0] - prev[0]), prev[1] + t * (curr[1] - prev[1])]);
      pushDedup(curr);
    }

    prev = curr;
    prevDist = currDist;
    prevInside = currInside;
  }

  if (
    out.length >= 2 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-5
  ) {
    out.pop();
  }

  return out.length >= 3 ? out : [];
}

function computeClippedAreaSqmUTM(
  ctx: PlanarUTMParcelSet,
  ox: number,
  oy: number,
  nx: number,
  ny: number
): number {
  let total = 0;
  for (const poly of ctx.polygons) {
    const outerClipped = clipOpenRingHalfPlaneUTM(poly[0], ox, oy, nx, ny);
    if (outerClipped.length < 3) continue;
    let polyArea = ringAreaUTM(outerClipped);
    for (let h = 1; h < poly.length; h++) {
      const holeClipped = clipOpenRingHalfPlaneUTM(poly[h], ox, oy, nx, ny);
      if (holeClipped.length >= 3) {
        polyArea -= ringAreaUTM(holeClipped);
      }
    }
    if (polyArea > 0) total += polyArea;
  }
  return total;
}

function buildClippedFeature4326(
  ctx: PlanarUTMParcelSet,
  ox: number,
  oy: number,
  nx: number,
  ny: number,
  props: GeoJsonProperties
): { feature: Feature<Polygon | MultiPolygon> | null; areaSqm: number } {
  const validPolys4326: Position[][][] = [];
  let areaSqm = 0;

  for (const poly of ctx.polygons) {
    const outerOpen = clipOpenRingHalfPlaneUTM(poly[0], ox, oy, nx, ny);
    if (outerOpen.length < 3) continue;
    const outerArea = ringAreaUTM(outerOpen);
    if (outerArea < 0.01) continue;

    const closedOuter4326: Position[] = [...outerOpen, outerOpen[0]].map(
      (pt) => proj4('EPSG:32643', 'EPSG:4326', pt) as [number, number]
    );

    const holes4326: Position[][] = [];
    let holesArea = 0;
    for (let h = 1; h < poly.length; h++) {
      const holeOpen = clipOpenRingHalfPlaneUTM(poly[h], ox, oy, nx, ny);
      if (holeOpen.length >= 3) {
        const ha = ringAreaUTM(holeOpen);
        if (ha > 0.01) {
          holesArea += ha;
          holes4326.push(
            [...holeOpen, holeOpen[0]].map(
              (pt) => proj4('EPSG:32643', 'EPSG:4326', pt) as [number, number]
            )
          );
        }
      }
    }

    const netArea = outerArea - holesArea;
    if (netArea < 0.01) continue;

    // If concave parcel produced a collinear bridge along the cut line, cleanly split lobes via unkinkPolygon
    if (holes4326.length === 0) {
      try {
        const candidatePoly = turf.polygon([closedOuter4326]);
        if (turf.kinks(candidatePoly).features.length > 0) {
          const unkinked = turf.unkinkPolygon(candidatePoly);
          for (const sub of unkinked.features) {
            const subArea = computeFeaturePlanarMetrics(sub).areaSqm;
            if (subArea > 0.01) {
              validPolys4326.push(sub.geometry.coordinates);
              areaSqm += subArea;
            }
          }
          continue;
        }
      } catch {
        // Keep direct planar ring below
      }
    }

    validPolys4326.push([closedOuter4326, ...holes4326]);
    areaSqm += netArea;
  }

  if (validPolys4326.length === 0) {
    return { feature: null, areaSqm: 0 };
  }

  const feature: Feature<Polygon | MultiPolygon> =
    validPolys4326.length === 1
      ? {
          type: 'Feature',
          properties: { ...props },
          geometry: { type: 'Polygon', coordinates: validPolys4326[0] },
        }
      : {
          type: 'Feature',
          properties: { ...props },
          geometry: { type: 'MultiPolygon', coordinates: validPolys4326 },
        };

  return { feature, areaSqm };
}

/**
 * Extracts exact planar cut-line segment(s) inside the polygon(s) along the line (O, tangent T, normal N)
 */
function extractPlanarCutLineInfo(
  ctx: PlanarUTMParcelSet,
  ox: number,
  oy: number,
  nx: number,
  ny: number
): {
  lines4326: Feature<LineString>[];
  totalLengthM: number;
  bearingDeg: number;
  endpoints4326: [[number, number], [number, number]] | null;
} {
  // Tangent vector perpendicular to normal: (tx, ty) = (-ny, nx)
  const tx = -ny;
  const ty = nx;
  const crossingsT: number[] = [];

  for (const poly of ctx.polygons) {
    for (const ring of poly) {
      const m = ring.length;
      if (m < 3) continue;
      for (let i = 0; i < m; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % m];
        const da = (a[0] - ox) * nx + (a[1] - oy) * ny;
        const db = (b[0] - ox) * nx + (b[1] - oy) * ny;
        // Strict asymmetric sign test avoids double-counting when the cut line passes right through a vertex!
        if ((da < 0 && db >= 0) || (da >= 0 && db < 0)) {
          const u = da / (da - db);
          const ix = a[0] + u * (b[0] - a[0]);
          const iy = a[1] + u * (b[1] - a[1]);
          const tParam = (ix - ox) * tx + (iy - oy) * ty;
          crossingsT.push(tParam);
        }
      }
    }
  }

  if (crossingsT.length < 2) {
    return { lines4326: [], totalLengthM: 0, bearingDeg: 0, endpoints4326: null };
  }

  crossingsT.sort((a, b) => a - b);

  const lines4326: Feature<LineString>[] = [];
  let totalLengthM = 0;
  let firstUTM: [number, number] | null = null;
  let lastUTM: [number, number] | null = null;

  for (let i = 0; i + 1 < crossingsT.length; i += 2) {
    const tStart = crossingsT[i];
    const tEnd = crossingsT[i + 1];
    const segLen = tEnd - tStart;
    if (segLen < 0.02) continue;
    const sUTM: [number, number] = [ox + tStart * tx, oy + tStart * ty];
    const eUTM: [number, number] = [ox + tEnd * tx, oy + tEnd * ty];
    if (!firstUTM) firstUTM = sUTM;
    lastUTM = eUTM;
    totalLengthM += segLen;
    const s4326 = proj4('EPSG:32643', 'EPSG:4326', sUTM) as [number, number];
    const e4326 = proj4('EPSG:32643', 'EPSG:4326', eUTM) as [number, number];
    lines4326.push(turf.lineString([s4326, e4326]));
  }

  if (!firstUTM || !lastUTM) {
    return { lines4326: [], totalLengthM: 0, bearingDeg: 0, endpoints4326: null };
  }

  const bearingDeg = computeBearingFromUTM(firstUTM, lastUTM);
  const endpoints4326: [[number, number], [number, number]] = [
    proj4('EPSG:32643', 'EPSG:4326', firstUTM) as [number, number],
    proj4('EPSG:32643', 'EPSG:4326', lastUTM) as [number, number],
  ];

  return { lines4326, totalLengthM, bearingDeg, endpoints4326 };
}

export function combineParcelsToSingleFeature(
  parcels4326: Feature<Polygon | MultiPolygon>[]
): Feature<Polygon | MultiPolygon> | null {
  if (parcels4326.length === 0) return null;
  if (parcels4326.length === 1) return parcels4326[0];

  const lpLabels = parcels4326
    .map((f) => f.properties?.['LP_No.'] ?? f.properties?.LP_No ?? f.properties?.name)
    .filter(Boolean);
  const combinedLabel = lpLabels.length > 0 ? lpLabels.join('+') : 'Combined';

  try {
    const unioned = turf.union(turf.featureCollection(parcels4326));
    if (unioned) {
      unioned.properties = {
        ...(parcels4326[0].properties || {}),
        'LP_No.': combinedLabel,
      };
      return unioned;
    }
  } catch {
    // Fallback to MultiPolygon collection of all selected parcels
  }

  const allPolys: Position[][][] = [];
  for (const p of parcels4326) {
    if (p.geometry.type === 'Polygon') {
      allPolys.push(p.geometry.coordinates);
    } else if (p.geometry.type === 'MultiPolygon') {
      allPolys.push(...p.geometry.coordinates);
    }
  }
  return {
    type: 'Feature',
    properties: {
      ...(parcels4326[0].properties || {}),
      'LP_No.': combinedLabel,
    },
    geometry: {
      type: 'MultiPolygon',
      coordinates: allPolys,
    },
  };
}

function createUTMParcelSet(
  input: Feature<Polygon | MultiPolygon> | Feature<Polygon | MultiPolygon>[]
): PlanarUTMParcelSet | null {
  const combined = Array.isArray(input) ? combineParcelsToSingleFeature(input) : input;
  if (!combined) return null;

  const utmFeat = feature4326ToUTM(combined, 'EPSG:32643') as Feature<Polygon | MultiPolygon>;
  const rawPolys: number[][][][] =
    utmFeat.geometry.type === 'Polygon'
      ? [utmFeat.geometry.coordinates]
      : utmFeat.geometry.coordinates;

  const polygons: UTMPolygonRings[] = [];
  let totalAreaSqm = 0;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;

  for (const poly of rawPolys) {
    if (!poly || poly.length === 0) continue;
    const outer = normalizeUTMRingOpen(poly[0]);
    if (outer.length < 3) continue;
    const rings: UTMPolygonRings = [outer];
    let pArea = ringAreaUTM(outer);

    for (const [x, y] of outer) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    for (let h = 1; h < poly.length; h++) {
      const hole = normalizeUTMRingOpen(poly[h]);
      if (hole.length >= 3) {
        rings.push(hole);
        pArea -= ringAreaUTM(hole);
      }
    }
    if (pArea > 0.01) {
      polygons.push(rings);
      totalAreaSqm += pArea;
    }
  }

  if (polygons.length === 0 || totalAreaSqm <= 0.05) return null;

  const centroidUTM: [number, number] = [(minX + maxX) * 0.5, (minY + maxY) * 0.5];
  const diagUTM = Math.max(50, Math.hypot(maxX - minX, maxY - minY));
  const baseProps = combined.properties || {};
  const lpBase = String(baseProps['LP_No.'] ?? baseProps.LP_No ?? baseProps.name ?? 'Plot');

  return { polygons, totalAreaSqm, centroidUTM, diagUTM, baseProps, lpBase };
}

export interface SubdivisionPreviewResult {
  parts: Feature<Polygon | MultiPolygon>[];
  partAreasSqm: number[];
  partOuterEdges: EdgeDimension[][];
  splitLines4326: Feature<LineString>[];
  splitLineLengthsM: number[];
  splitLineBearingsDeg: number[];
  splitEndpoints4326: [[number, number], [number, number]] | null;
  candidateCount: number;
  totalAreaSqm: number;
}

function finalizeTwoPartSubdivision(
  ctx: PlanarUTMParcelSet,
  ox: number,
  oy: number,
  nx: number,
  ny: number,
  candidateCount: number = 1
): SubdivisionPreviewResult | null {
  // Part 1 keeps points where (P - O)·N >= 0; Part 2 keeps (P - O)·(-N) >= 0
  const p1 = buildClippedFeature4326(ctx, ox, oy, nx, ny, ctx.baseProps);
  const p2 = buildClippedFeature4326(ctx, ox, oy, -nx, -ny, ctx.baseProps);
  if (!p1.feature || !p2.feature) return null;

  p1.feature.properties = {
    ...ctx.baseProps,
    'LP_No.': `${ctx.lpBase}/1`,
    'LP Extent': Number((p1.areaSqm / SQM_PER_ACRE).toFixed(4)),
    Area_Sqm: Number(p1.areaSqm.toFixed(2)),
  };
  p2.feature.properties = {
    ...ctx.baseProps,
    'LP_No.': `${ctx.lpBase}/2`,
    'LP Extent': Number((p2.areaSqm / SQM_PER_ACRE).toFixed(4)),
    Area_Sqm: Number(p2.areaSqm.toFixed(2)),
  };

  const cutInfo = extractPlanarCutLineInfo(ctx, ox, oy, nx, ny);

  return {
    parts: [p1.feature, p2.feature],
    partAreasSqm: [p1.areaSqm, p2.areaSqm],
    partOuterEdges: [extractOuterRingEdges(p1.feature), extractOuterRingEdges(p2.feature)],
    splitLines4326: cutInfo.lines4326,
    splitLineLengthsM: cutInfo.totalLengthM > 0 ? [cutInfo.totalLengthM] : [],
    splitLineBearingsDeg: cutInfo.totalLengthM > 0 ? [cutInfo.bearingDeg] : [],
    splitEndpoints4326: cutInfo.endpoints4326,
    candidateCount,
    totalAreaSqm: p1.areaSqm + p2.areaSqm,
  };
}

/**
 * Exact 75-step planar UTM binary-search subdivision along a normal direction (Parallel to Edge OR Fixed Bearing)
 */
export function subdivideByNormalDirection(
  input: Feature<Polygon | MultiPolygon> | Feature<Polygon | MultiPolygon>[],
  normalUnit: [number, number],
  targetAreaSqm: number,
  flipSide: boolean
): SubdivisionPreviewResult | null {
  const ctx = createUTMParcelSet(input);
  if (!ctx) return null;
  if (targetAreaSqm <= 0.05 || targetAreaSqm >= ctx.totalAreaSqm - 0.05) return null;

  const nLen = Math.hypot(normalUnit[0], normalUnit[1]);
  if (nLen < 1e-9) return null;
  const dir: [number, number] = flipSide
    ? [-normalUnit[0] / nLen, -normalUnit[1] / nLen]
    : [normalUnit[0] / nLen, normalUnit[1] / nLen];

  // Project all outer vertices onto `dir` to get exact [minProj, maxProj]
  let minProj = Infinity;
  let maxProj = -Infinity;
  for (const poly of ctx.polygons) {
    for (const [x, y] of poly[0]) {
      const p = x * dir[0] + y * dir[1];
      if (p < minProj) minProj = p;
      if (p > maxProj) maxProj = p;
    }
  }

  // Half-plane keeps points with (P - dir*offset)·(-dir) >= 0 <=> P·dir <= offset.
  // As offset moves from minProj -> maxProj, Part 1 area grows strictly monotonically from 0 -> totalAreaSqm!
  const nx = -dir[0];
  const ny = -dir[1];
  let lo = minProj;
  let hi = maxProj;
  let bestOffset = (lo + hi) * 0.5;

  for (let iter = 0; iter < 75; iter++) {
    const mid = (lo + hi) * 0.5;
    const ox = dir[0] * mid;
    const oy = dir[1] * mid;
    const area = computeClippedAreaSqmUTM(ctx, ox, oy, nx, ny);
    bestOffset = mid;
    if (Math.abs(area - targetAreaSqm) < 0.0005) break;
    if (area < targetAreaSqm) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return finalizeTwoPartSubdivision(
    ctx,
    dir[0] * bestOffset,
    dir[1] * bestOffset,
    nx,
    ny,
    2
  );
}

/**
 * Divides single or multiple parcels into N equal-area plots along a normal direction
 */
export function subdivideEqualNParts(
  input: Feature<Polygon | MultiPolygon> | Feature<Polygon | MultiPolygon>[],
  normalUnit: [number, number],
  numParts: number,
  flipSide: boolean
): SubdivisionPreviewResult | null {
  if (numParts < 2 || numParts > 25) return null;
  const combined = Array.isArray(input) ? combineParcelsToSingleFeature(input) : input;
  if (!combined) return null;

  const ctx = createUTMParcelSet(combined);
  if (!ctx) return null;
  const totalAreaSqm = ctx.totalAreaSqm;
  const partTarget = totalAreaSqm / numParts;

  const parts: Feature<Polygon | MultiPolygon>[] = [];
  const partAreasSqm: number[] = [];
  const partOuterEdges: EdgeDimension[][] = [];
  const splitLines4326: Feature<LineString>[] = [];
  const splitLineLengthsM: number[] = [];
  const splitLineBearingsDeg: number[] = [];

  let remainder: Feature<Polygon | MultiPolygon> = combined;
  for (let i = 0; i < numParts - 1; i++) {
    const res = subdivideByNormalDirection(remainder, normalUnit, partTarget, flipSide);
    if (!res) break;
    const p = res.parts[0];
    p.properties = {
      ...ctx.baseProps,
      'LP_No.': `${ctx.lpBase}/${i + 1}`,
      'LP Extent': Number((res.partAreasSqm[0] / SQM_PER_ACRE).toFixed(4)),
      Area_Sqm: Number(res.partAreasSqm[0].toFixed(2)),
    };
    parts.push(p);
    partAreasSqm.push(res.partAreasSqm[0]);
    partOuterEdges.push(extractOuterRingEdges(p));
    res.splitLines4326.forEach((ln) => splitLines4326.push(ln));
    if (res.splitLineLengthsM[0] !== undefined) {
      splitLineLengthsM.push(res.splitLineLengthsM[0]);
      splitLineBearingsDeg.push(res.splitLineBearingsDeg[0]);
    }
    remainder = res.parts[1];
  }

  const remArea = computeFeaturePlanarMetrics(remainder).areaSqm;
  remainder.properties = {
    ...ctx.baseProps,
    'LP_No.': `${ctx.lpBase}/${parts.length + 1}`,
    'LP Extent': Number((remArea / SQM_PER_ACRE).toFixed(4)),
    Area_Sqm: Number(remArea.toFixed(2)),
  };
  parts.push(remainder);
  partAreasSqm.push(remArea);
  partOuterEdges.push(extractOuterRingEdges(remainder));

  return {
    parts,
    partAreasSqm,
    partOuterEdges,
    splitLines4326,
    splitLineLengthsM,
    splitLineBearingsDeg,
    splitEndpoints4326: null,
    candidateCount: 1,
    totalAreaSqm,
  };
}

/**
 * Root-bracketed 360° angular sweep + 70-step bisection for exact ray subdivision through ANY fixed anchor point
 * (corner vertex, boundary edge point, or interior point). Returns exact candidate cuts sorted by shortest cut line!
 */
export function subdivideFromFixedPoint(
  input: Feature<Polygon | MultiPolygon> | Feature<Polygon | MultiPolygon>[],
  pivot4326: [number, number],
  targetAreaSqm: number,
  flipSide: boolean,
  solutionIndex: number = 0,
  preferredPartner4326?: [number, number]
): SubdivisionPreviewResult | null {
  const ctx = createUTMParcelSet(input);
  if (!ctx) return null;
  if (targetAreaSqm <= 0.05 || targetAreaSqm >= ctx.totalAreaSqm - 0.05) return null;

  const [px, py] = proj4('EPSG:4326', 'EPSG:32643', pivot4326) as [number, number];

  const evalTheta = (theta: number) => {
    const nx = flipSide ? Math.sin(theta) : -Math.sin(theta);
    const ny = flipSide ? -Math.cos(theta) : Math.cos(theta);
    return computeClippedAreaSqmUTM(ctx, px, py, nx, ny) - targetAreaSqm;
  };

  // Sweep [0, 2π] in 180 uniform steps (2° spacing) to bracket ALL exact zero crossings
  const STEPS = 180;
  const rawRoots: number[] = [];
  let prevTheta = 0;
  let prevDiff = evalTheta(0);

  for (let k = 1; k <= STEPS; k++) {
    const curTheta = (2 * Math.PI * k) / STEPS;
    const curDiff = evalTheta(curTheta);

    if (Math.abs(curDiff) < 1e-4) {
      rawRoots.push(curTheta % (2 * Math.PI));
    } else if ((prevDiff < 0 && curDiff > 0) || (prevDiff > 0 && curDiff < 0)) {
      let a = prevTheta;
      let b = curTheta;
      let fa = prevDiff;
      for (let iter = 0; iter < 70; iter++) {
        const mid = (a + b) * 0.5;
        const fm = evalTheta(mid);
        if (Math.abs(fm) < 0.0004) {
          a = mid;
          b = mid;
          break;
        }
        if ((fa < 0 && fm < 0) || (fa > 0 && fm > 0)) {
          a = mid;
          fa = fm;
        } else {
          b = mid;
        }
      }
      rawRoots.push(((a + b) * 0.5) % (2 * Math.PI));
    }

    prevTheta = curTheta;
    prevDiff = curDiff;
  }

  if (rawRoots.length === 0) return null;

  // Deduplicate roots within 0.6° of each other
  const uniqueCandidates: Array<{
    theta: number;
    nx: number;
    ny: number;
    cutLen: number;
    partnerDist: number;
  }> = [];

  const prefUTM = preferredPartner4326
    ? (proj4('EPSG:4326', 'EPSG:32643', preferredPartner4326) as [number, number])
    : null;

  for (const r of rawRoots) {
    const normR = ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const isDup = uniqueCandidates.some((c) => {
      const diff = Math.abs(c.theta - normR);
      return Math.min(diff, 2 * Math.PI - diff) < (0.6 * Math.PI) / 180;
    });
    if (isDup) continue;

    const nx = flipSide ? Math.sin(normR) : -Math.sin(normR);
    const ny = flipSide ? -Math.cos(normR) : Math.cos(normR);
    const cutInfo = extractPlanarCutLineInfo(ctx, px, py, nx, ny);
    const cutLen = cutInfo.totalLengthM || Infinity;

    let partnerDist = 0;
    if (prefUTM && cutInfo.endpoints4326) {
      const ep0 = proj4('EPSG:4326', 'EPSG:32643', cutInfo.endpoints4326[0]) as [number, number];
      const ep1 = proj4('EPSG:4326', 'EPSG:32643', cutInfo.endpoints4326[1]) as [number, number];
      // Partner is whichever endpoint is farther from pivot (px, py)
      const d0 = Math.hypot(ep0[0] - px, ep0[1] - py);
      const d1 = Math.hypot(ep1[0] - px, ep1[1] - py);
      const partnerUTM = d1 >= d0 ? ep1 : ep0;
      partnerDist = Math.hypot(partnerUTM[0] - prefUTM[0], partnerUTM[1] - prefUTM[1]);
    }

    uniqueCandidates.push({ theta: normR, nx, ny, cutLen, partnerDist });
  }

  if (uniqueCandidates.length === 0) return null;

  if (prefUTM) {
    uniqueCandidates.sort((a, b) => a.partnerDist - b.partnerDist);
  } else {
    uniqueCandidates.sort((a, b) => a.cutLen - b.cutLen);
  }

  const chosen = uniqueCandidates[Math.abs(solutionIndex) % uniqueCandidates.length];
  return finalizeTwoPartSubdivision(
    ctx,
    px,
    py,
    chosen.nx,
    chosen.ny,
    uniqueCandidates.length
  );
}

/**
 * Splits single or multiple polygons along a user-drawn straight 2-point line
 */
export function splitPolygonByStraightLine(
  input: Feature<Polygon | MultiPolygon> | Feature<Polygon | MultiPolygon>[],
  lineStart4326: [number, number],
  lineEnd4326: [number, number],
  flipSide: boolean = false
): SubdivisionPreviewResult | null {
  const ctx = createUTMParcelSet(input);
  if (!ctx) return null;

  const sUTM = proj4('EPSG:4326', 'EPSG:32643', lineStart4326) as [number, number];
  const eUTM = proj4('EPSG:4326', 'EPSG:32643', lineEnd4326) as [number, number];
  const dx = eUTM[0] - sUTM[0];
  const dy = eUTM[1] - sUTM[1];
  const len = Math.hypot(dx, dy);
  if (len < 0.05) return null;

  const tx = dx / len;
  const ty = dy / len;
  const nx = flipSide ? ty : -ty;
  const ny = flipSide ? -tx : tx;

  return finalizeTwoPartSubdivision(ctx, sUTM[0], sUTM[1], nx, ny, 1);
}

/**
 * Interactive 2-node split line solver (parity with `6. Multi-Polygon Sub Division Tool.js`):
 * When the user drags Node 0 or Node 1 on the map:
 * - If `lockTargetArea` is true, snaps the dragged node to the parcel boundary and automatically pivots
 *   the partner node on the opposite boundary so Part 1 remains locked at `targetAreaSqm`!
 * - If `lockTargetArea` is false, updates the free straight cut line between the two nodes.
 */
export function solveInteractiveSplitNodeDrag(
  input: Feature<Polygon | MultiPolygon> | Feature<Polygon | MultiPolygon>[],
  currentEndpoints4326: [[number, number], [number, number]],
  draggedNodeIndex: 0 | 1,
  newCoord4326: [number, number],
  lockTargetArea: boolean,
  targetAreaSqm: number,
  flipSide: boolean
): SubdivisionPreviewResult | null {
  const combined = Array.isArray(input) ? combineParcelsToSingleFeature(input) : input;
  if (!combined) return null;

  const edges = extractOuterRingEdges(combined);
  const boundaryLoc = findNearestBoundaryLocation(newCoord4326, edges);
  const snappedDrag4326 =
    boundaryLoc.edgeDistanceM < 25 ? boundaryLoc.snappedBoundary4326 : newCoord4326;

  if (lockTargetArea) {
    const partnerPrev4326 =
      draggedNodeIndex === 0 ? currentEndpoints4326[1] : currentEndpoints4326[0];
    return subdivideFromFixedPoint(
      combined,
      snappedDrag4326,
      targetAreaSqm,
      flipSide,
      0,
      partnerPrev4326
    );
  }

  const nextEndpoints: [[number, number], [number, number]] =
    draggedNodeIndex === 0
      ? [snappedDrag4326, currentEndpoints4326[1]]
      : [currentEndpoints4326[0], snappedDrag4326];

  return splitPolygonByStraightLine(combined, nextEndpoints[0], nextEndpoints[1], flipSide);
}

// =========================================================================
// QGIS CAD OPERATIONS (Merge, Cut Hole, Polyline Split)
// =========================================================================

export function mergeSelectedPolygons(
  features4326: Feature<Polygon | MultiPolygon>[]
): Feature<Polygon | MultiPolygon> | null {
  if (features4326.length < 2) return null;
  const merged = combineParcelsToSingleFeature(features4326);
  if (!merged) return null;

  const firstProps = { ...(features4326[0].properties || {}) };
  const lpList = features4326
    .map((f) => f.properties?.['LP_No.'] ?? f.properties?.name)
    .filter(Boolean);
  const metrics = computeFeaturePlanarMetrics(merged);

  merged.properties = {
    ...firstProps,
    'LP_No.': lpList.length > 0 ? lpList.join('+') : firstProps['LP_No.'],
    'LP Extent': Number((metrics.areaSqm / SQM_PER_ACRE).toFixed(4)),
    Area_Sqm: Number(metrics.areaSqm.toFixed(2)),
  };
  return merged;
}

export function punchHoleInPolygon(
  target4326: Feature<Polygon | MultiPolygon>,
  hole4326: Feature<Polygon>
): Feature<Polygon | MultiPolygon> | null {
  const diff = turf.difference(turf.featureCollection([target4326, hole4326]));
  if (!diff) return null;
  const metrics = computeFeaturePlanarMetrics(diff);
  diff.properties = {
    ...(target4326.properties || {}),
    'LP Extent': Number((metrics.areaSqm / SQM_PER_ACRE).toFixed(4)),
    Area_Sqm: Number(metrics.areaSqm.toFixed(2)),
  };
  return diff;
}

// =========================================================================
// QGIS GEOPROCESSING TOOLBOX
// =========================================================================

export type GeoprocessOp =
  | 'buffer'
  | 'clip'
  | 'intersect'
  | 'difference'
  | 'union'
  | 'dissolve'
  | 'centroids'
  | 'convex-hull'
  | 'voronoi'
  | 'simplify';

export interface GeoprocessParams {
  distanceMeters?: number;
  dissolveField?: string;
  simplifyToleranceMeters?: number;
}

export function executeGeoprocessing(
  op: GeoprocessOp,
  inputFeatures: Feature<Geometry>[],
  params: GeoprocessParams,
  overlayFeatures: Feature<Geometry>[] = []
): FeatureCollection {
  const out: Feature<Geometry>[] = [];

  if (op === 'buffer') {
    const distKm = (params.distanceMeters ?? 25) / 1000;
    for (const f of inputFeatures) {
      try {
        const b = turf.buffer(f, distKm, { units: 'kilometers', steps: 24 });
        if (b) {
          const m = computeFeaturePlanarMetrics(b);
          b.properties = {
            ...(f.properties || {}),
            Buffer_m: params.distanceMeters ?? 25,
            Area_Sqm: Number(m.areaSqm.toFixed(2)),
            Area_Acres: Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
          };
          out.push(b);
        }
      } catch {
        // skip invalid geom
      }
    }
    return turf.featureCollection(out);
  }

  if (op === 'centroids') {
    for (const f of inputFeatures) {
      try {
        const c = turf.centroid(f, { properties: { ...(f.properties || {}) } });
        out.push(c);
      } catch {
        // skip
      }
    }
    return turf.featureCollection(out);
  }

  if (op === 'convex-hull') {
    for (const f of inputFeatures) {
      try {
        const h = turf.convex(f);
        if (h) {
          h.properties = { ...(f.properties || {}) };
          out.push(h);
        }
      } catch {
        // skip
      }
    }
    return turf.featureCollection(out);
  }

  if (op === 'voronoi') {
    const pts: Feature<Point>[] = inputFeatures.map((f) =>
      f.geometry.type === 'Point'
        ? (f as Feature<Point>)
        : turf.centroid(f, { properties: { ...(f.properties || {}) } })
    );
    const fcPts = turf.featureCollection(pts);
    const bbox = turf.bbox(fcPts);
    const padX = Math.max(0.002, (bbox[2] - bbox[0]) * 0.1);
    const padY = Math.max(0.002, (bbox[3] - bbox[1]) * 0.1);
    const vor = turf.voronoi(fcPts, {
      bbox: [bbox[0] - padX, bbox[1] - padY, bbox[2] + padX, bbox[3] + padY],
    });
    if (vor && vor.features) {
      vor.features.forEach((vf, idx) => {
        if (vf) {
          vf.properties = { ...(pts[idx]?.properties || {}), Voronoi_ID: idx + 1 };
          out.push(vf);
        }
      });
    }
    return turf.featureCollection(out);
  }

  if (op === 'simplify') {
    const tolDeg = (params.simplifyToleranceMeters ?? 1.5) / 111320;
    for (const f of inputFeatures) {
      try {
        const s = turf.simplify(f, { tolerance: tolDeg, highQuality: true });
        out.push(s);
      } catch {
        out.push(f);
      }
    }
    return turf.featureCollection(out);
  }

  const polyInputs = inputFeatures.filter(
    (f): f is Feature<Polygon | MultiPolygon> =>
      f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'
  );
  const polyOverlays = overlayFeatures.filter(
    (f): f is Feature<Polygon | MultiPolygon> =>
      f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'
  );

  if (op === 'union') {
    const combined = [...polyInputs, ...polyOverlays];
    if (combined.length >= 2) {
      const u = combineParcelsToSingleFeature(combined);
      if (u) {
        const m = computeFeaturePlanarMetrics(u);
        u.properties = {
          Feature_Count: combined.length,
          Area_Sqm: Number(m.areaSqm.toFixed(2)),
          Area_Acres: Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
        };
        out.push(u);
      }
    } else if (combined.length === 1) {
      out.push(combined[0]);
    }
    return turf.featureCollection(out);
  }

  if (op === 'dissolve') {
    const field = params.dissolveField || '';
    const groups = new Map<string, Feature<Polygon | MultiPolygon>[]>();
    for (const f of polyInputs) {
      const key = field ? String(f.properties?.[field] ?? 'Unclassified') : 'All';
      const arr = groups.get(key) || [];
      arr.push(f);
      groups.set(key, arr);
    }
    for (const [key, group] of groups.entries()) {
      try {
        const dissolved =
          group.length === 1
            ? (JSON.parse(JSON.stringify(group[0])) as Feature<Polygon | MultiPolygon>)
            : combineParcelsToSingleFeature(group);
        if (dissolved) {
          const m = computeFeaturePlanarMetrics(dissolved);
          dissolved.properties = {
            [field || 'Group']: key,
            Merged_Parcels: group.length,
            Area_Sqm: Number(m.areaSqm.toFixed(2)),
            'LP Extent': Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
          };
          out.push(dissolved);
        }
      } catch {
        // skip
      }
    }
    return turf.featureCollection(out);
  }

  if (op === 'clip' || op === 'intersect') {
    if (polyOverlays.length === 0) return turf.featureCollection([]);
    const overlayBoxes = polyOverlays.map((o) => ({ feat: o, bbox: turf.bbox(o) }));

    for (const a of polyInputs) {
      const boxA = turf.bbox(a);
      for (const { feat: b, bbox: boxB } of overlayBoxes) {
        if (boxA[2] < boxB[0] || boxA[0] > boxB[2] || boxA[3] < boxB[1] || boxA[1] > boxB[3]) {
          continue;
        }
        try {
          const inter = turf.intersect(turf.featureCollection([a, b]));
          if (inter) {
            const m = computeFeaturePlanarMetrics(inter);
            if (m.areaSqm > 0.01) {
              inter.properties =
                op === 'clip'
                  ? {
                      ...(a.properties || {}),
                      Area_Sqm: Number(m.areaSqm.toFixed(2)),
                      'LP Extent': Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
                    }
                  : {
                      ...(b.properties || {}),
                      ...(a.properties || {}),
                      Area_Sqm: Number(m.areaSqm.toFixed(2)),
                      'LP Extent': Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
                    };
              out.push(inter);
            }
          }
        } catch {
          // skip
        }
      }
    }
    return turf.featureCollection(out);
  }

  if (op === 'difference') {
    if (polyOverlays.length === 0) return turf.featureCollection(polyInputs);
    const overlayUnion = combineParcelsToSingleFeature(polyOverlays);
    if (!overlayUnion) return turf.featureCollection(polyInputs);

    for (const a of polyInputs) {
      try {
        const diff = turf.difference(turf.featureCollection([a, overlayUnion]));
        if (diff) {
          const m = computeFeaturePlanarMetrics(diff);
          diff.properties = {
            ...(a.properties || {}),
            Area_Sqm: Number(m.areaSqm.toFixed(2)),
            'LP Extent': Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
          };
          out.push(diff);
        }
      } catch {
        out.push(a);
      }
    }
    return turf.featureCollection(out);
  }

  return turf.featureCollection(out);
}

// =========================================================================
// TOPOLOGY CHECKER (Self-Intersections, Slivers, Duplicate Vertices, Overlaps)
// =========================================================================

export function checkLayerTopology(
  layerId: string,
  features4326: Array<{ id: string; feature: Feature<Geometry> }>
): TopologyIssue[] {
  const issues: TopologyIssue[] = [];
  const maxSample = Math.min(features4326.length, 600);

  const polyItems: Array<{
    id: string;
    label: string;
    feat: Feature<Polygon | MultiPolygon>;
    bbox: [number, number, number, number];
  }> = [];

  for (let i = 0; i < maxSample; i++) {
    const { id, feature } = features4326[i];
    const label = String(
      feature.properties?.['LP_No.'] ??
        feature.properties?.['Old Sy.No.'] ??
        feature.properties?.name ??
        `#${i + 1}`
    );

    if (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon') {
      const poly = feature as Feature<Polygon | MultiPolygon>;
      try {
        const kinks = turf.kinks(poly);
        if (kinks.features.length > 0) {
          const pt4326 = kinks.features[0].geometry.coordinates as [number, number];
          const pt3857 = proj4('EPSG:4326', 'EPSG:3857', pt4326) as [number, number];
          issues.push({
            id: `kink-${id}`,
            type: 'self-intersection',
            layerId,
            featureId: id,
            featureLabel: label,
            coord3857: pt3857,
            description: `Parcel ${label} has ${kinks.features.length} self-intersecting ring edge(s)`,
          });
        }
      } catch {
        // ignore
      }

      const m = computeFeaturePlanarMetrics(poly);
      if (m.areaSqm < 1.0) {
        const c4326 = turf.centroid(poly).geometry.coordinates as [number, number];
        const c3857 = proj4('EPSG:4326', 'EPSG:3857', c4326) as [number, number];
        issues.push({
          id: `sliver-${id}`,
          type: 'sliver',
          layerId,
          featureId: id,
          featureLabel: label,
          coord3857: c3857,
          description: `Micro sliver polygon (${m.areaSqm.toFixed(3)} m²)`,
        });
      }

      const outer =
        poly.geometry.type === 'Polygon'
          ? poly.geometry.coordinates[0]
          : poly.geometry.coordinates[0]?.[0] || [];
      for (let v = 0; v < outer.length - 2; v++) {
        if (
          Math.abs(outer[v][0] - outer[v + 1][0]) < 1e-9 &&
          Math.abs(outer[v][1] - outer[v + 1][1]) < 1e-9
        ) {
          const pt3857 = proj4('EPSG:4326', 'EPSG:3857', outer[v] as [number, number]) as [
            number,
            number,
          ];
          issues.push({
            id: `dup-${id}-${v}`,
            type: 'duplicate-vertex',
            layerId,
            featureId: id,
            featureLabel: label,
            coord3857: pt3857,
            description: `Duplicate consecutive vertex at node ${v + 1}`,
          });
          break;
        }
      }

      polyItems.push({
        id,
        label,
        feat: poly,
        bbox: turf.bbox(poly) as [number, number, number, number],
      });
    }
  }

  const overlapLimit = Math.min(polyItems.length, 220);
  for (let i = 0; i < overlapLimit; i++) {
    const A = polyItems[i];
    for (let j = i + 1; j < overlapLimit; j++) {
      const B = polyItems[j];
      if (
        A.bbox[2] <= B.bbox[0] ||
        A.bbox[0] >= B.bbox[2] ||
        A.bbox[3] <= B.bbox[1] ||
        A.bbox[1] >= B.bbox[3]
      ) {
        continue;
      }
      try {
        const inter = turf.intersect(turf.featureCollection([A.feat, B.feat]));
        if (inter) {
          const ovArea = computeFeaturePlanarMetrics(inter).areaSqm;
          if (ovArea > 1.5) {
            const c4326 = turf.centroid(inter).geometry.coordinates as [number, number];
            const c3857 = proj4('EPSG:4326', 'EPSG:3857', c4326) as [number, number];
            issues.push({
              id: `ov-${A.id}-${B.id}`,
              type: 'overlap',
              layerId,
              featureId: A.id,
              featureLabel: `${A.label} ∩ ${B.label}`,
              coord3857: c3857,
              description: `Boundary overlap of ${ovArea.toFixed(2)} m² between ${A.label} & ${B.label}`,
            });
          }
        }
      } catch {
        // skip
      }
    }
  }

  return issues;
}

// =========================================================================
// SAFE SQL FILTER & QGIS FIELD CALCULATOR EVALUATOR
// =========================================================================

export function evaluateSQLFilter(
  expression: string,
  props: Record<string, unknown>
): boolean {
  const trimmed = expression.trim();
  if (!trimmed) return true;

  const orParts = trimmed.split(/\s+OR\s+/i);
  if (orParts.length > 1) {
    return orParts.some((part) => evaluateSQLFilter(part, props));
  }

  const andParts = trimmed.split(/\s+AND\s+/i);
  if (andParts.length > 1) {
    return andParts.every((part) => evaluateSQLFilter(part, props));
  }

  const match = trimmed.match(
    /^\(?["`[]?([^"`\]=!<>]+?)["`\]]?\s*(=|==|!=|<>|>=|<=|>|<|ILIKE|LIKE)\s*(.+?)\)?$/i
  );
  if (!match) {
    const needle = trimmed.toLowerCase();
    return Object.values(props).some((v) => String(v ?? '').toLowerCase().includes(needle));
  }

  const rawField = match[1].trim();
  const op = match[2].toUpperCase();
  let rawVal = match[3].trim();
  if (
    (rawVal.startsWith("'") && rawVal.endsWith("'")) ||
    (rawVal.startsWith('"') && rawVal.endsWith('"'))
  ) {
    rawVal = rawVal.slice(1, -1);
  }

  const actualKey =
    Object.keys(props).find((k) => k.toLowerCase() === rawField.toLowerCase()) || rawField;
  const propVal = props[actualKey];
  const strProp = String(propVal ?? '');
  const numProp = Number(propVal);
  const numTarget = Number(rawVal);
  const bothNumeric =
    propVal !== null &&
    propVal !== '' &&
    rawVal !== '' &&
    !Number.isNaN(numProp) &&
    !Number.isNaN(numTarget);

  switch (op) {
    case '=':
    case '==':
      return bothNumeric ? numProp === numTarget : strProp.toLowerCase() === rawVal.toLowerCase();
    case '!=':
    case '<>':
      return bothNumeric ? numProp !== numTarget : strProp.toLowerCase() !== rawVal.toLowerCase();
    case '>':
      return bothNumeric ? numProp > numTarget : strProp > rawVal;
    case '<':
      return bothNumeric ? numProp < numTarget : strProp < rawVal;
    case '>=':
      return bothNumeric ? numProp >= numTarget : strProp >= rawVal;
    case '<=':
      return bothNumeric ? numProp <= numTarget : strProp <= rawVal;
    case 'LIKE':
    case 'ILIKE': {
      const escaped = rawVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = '^' + escaped.replace(/%/g, '.*').replace(/_/g, '.') + '$';
      return new RegExp(pattern, 'i').test(strProp);
    }
    default:
      return true;
  }
}

export function evaluateFieldCalcExpression(
  expr: string,
  feat4326: Feature<Geometry>,
  rowIndex: number
): string | number {
  const m = computeFeaturePlanarMetrics(feat4326);
  const props = (feat4326.properties || {}) as Record<string, unknown>;

  const vars: Record<string, number | string> = {
    $area: Number(m.areaSqm.toFixed(3)),
    $area_acres: Number((m.areaSqm / SQM_PER_ACRE).toFixed(4)),
    $area_cents: Number((m.areaSqm / SQM_PER_CENT).toFixed(2)),
    $area_guntas: Number((m.areaSqm / SQM_PER_GUNTA).toFixed(2)),
    $area_ha: Number((m.areaSqm / SQM_PER_HECTARE).toFixed(4)),
    $perimeter: Number(m.perimeterM.toFixed(2)),
    $x: Number(m.centroidUTM[0].toFixed(3)),
    $y: Number(m.centroidUTM[1].toFixed(3)),
    $rownum: rowIndex + 1,
  };

  const trimmed = expr.trim();
  if (trimmed in vars) return vars[trimmed];

  const concatMatch = trimmed.match(/^concat\((.*)\)$/i);
  if (concatMatch) {
    const parts = parseRFC4180CSVLine(concatMatch[1]).map((token) => {
      const t = token.trim();
      if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
        const inner = t.slice(1, -1);
        if (t.startsWith('"') && inner in props) return String(props[inner] ?? '');
        return inner;
      }
      if (t in vars) return String(vars[t]);
      if (t in props) return String(props[t] ?? '');
      return t;
    });
    return parts.join('');
  }

  const strFnMatch = trimmed.match(/^(upper|lower)\((.*)\)$/i);
  if (strFnMatch) {
    const fnName = strFnMatch[1].toLowerCase();
    const col = strFnMatch[2].trim().replace(/^["']|["']$/g, '');
    const val = String(props[col] ?? vars[col] ?? col);
    return fnName === 'upper' ? val.toUpperCase() : val.toLowerCase();
  }

  let work = trimmed;
  work = work.replace(/"([^"]+)"/g, (_, colName: string) => {
    const v = props[colName];
    const num = Number(v);
    return !Number.isNaN(num) && v !== '' && v !== null ? String(num) : '0';
  });

  Object.keys(vars)
    .sort((a, b) => b.length - a.length)
    .forEach((k) => {
      work = work.split(k).join(String(vars[k]));
    });

  const roundMatch = work.match(/^round\((.+),\s*(\d+)\)$/i);
  let roundDigits: number | null = null;
  if (roundMatch) {
    work = roundMatch[1];
    roundDigits = Number(roundMatch[2]);
  }

  if (/^[0-9+\-*/().\s]+$/.test(work)) {
    try {
      const computed = Function(`"use strict"; return (${work});`)() as number;
      if (typeof computed === 'number' && Number.isFinite(computed)) {
        return roundDigits !== null
          ? Number(computed.toFixed(roundDigits))
          : Number(computed.toFixed(4));
      }
    } catch {
      return 0;
    }
  }

  const stripped = trimmed.replace(/^['"]|['"]$/g, '');
  if (stripped in props) return (props[stripped] as string | number) ?? '';
  return stripped;
}
