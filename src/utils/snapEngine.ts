import type Map from 'ol/Map';
import type VectorSource from 'ol/source/Vector';
import type { Geometry, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon } from 'ol/geom';
import type { SnapSettings } from '../types/gis';

export type SnapHitType = 'vertex' | 'midpoint' | 'edge';

export interface SnapCandidateResult {
  snapped: boolean;
  coord3857: [number, number];
  snapType: SnapHitType | null;
  layerId: string | null;
  pixelDistance: number;
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return [ax, ay];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return [ax + t * dx, ay + t * dy];
}

function extractRingsAndSegments3857(geom: Geometry): {
  vertices: number[][];
  segments: Array<[number[], number[]]>;
} {
  const vertices: number[][] = [];
  const segments: Array<[number[], number[]]> = [];

  const addLine = (coords: number[][]) => {
    for (let i = 0; i < coords.length; i++) {
      vertices.push(coords[i]);
      if (i + 1 < coords.length) {
        segments.push([coords[i], coords[i + 1]]);
      }
    }
  };

  const type = geom.getType();
  if (type === 'Point') {
    vertices.push((geom as Point).getCoordinates());
  } else if (type === 'MultiPoint') {
    (geom as MultiPoint).getCoordinates().forEach((c) => vertices.push(c));
  } else if (type === 'LineString') {
    addLine((geom as LineString).getCoordinates());
  } else if (type === 'MultiLineString') {
    (geom as MultiLineString).getCoordinates().forEach(addLine);
  } else if (type === 'Polygon') {
    (geom as Polygon).getCoordinates().forEach(addLine);
  } else if (type === 'MultiPolygon') {
    (geom as MultiPolygon).getCoordinates().forEach((poly) => poly.forEach(addLine));
  }

  return { vertices, segments };
}

/**
 * High-speed R-tree spatial snapping across all visible OpenLayers VectorSources.
 * Supports vertex, midpoint, and edge-segment snapping with Alt-key temporary bypass.
 */
export function findSnapCandidate3857(
  map: Map,
  coord3857: [number, number],
  sourcesMap: globalThis.Map<string, VectorSource>,
  targetLayerIds: string[],
  snap: SnapSettings,
  bypassSnap: boolean = false
): SnapCandidateResult {
  if (!snap.enabled || bypassSnap || targetLayerIds.length === 0) {
    return {
      snapped: false,
      coord3857,
      snapType: null,
      layerId: null,
      pixelDistance: Infinity,
    };
  }

  const res = map.getView().getResolution() || 1;
  const tolPx = Math.max(4, snap.pixelTolerance);
  const searchRadius3857 = tolPx * res * 1.35;
  const [cx, cy] = coord3857;
  const searchExtent: [number, number, number, number] = [
    cx - searchRadius3857,
    cy - searchRadius3857,
    cx + searchRadius3857,
    cy + searchRadius3857,
  ];

  let bestVertex: { coord: [number, number]; distPx: number; layerId: string } | null = null;
  let bestMidpoint: { coord: [number, number]; distPx: number; layerId: string } | null = null;
  let bestEdge: { coord: [number, number]; distPx: number; layerId: string } | null = null;

  for (const lid of targetLayerIds) {
    const src = sourcesMap.get(lid);
    if (!src) continue;

    src.forEachFeatureInExtent(searchExtent, (feat) => {
      const geom = feat.getGeometry();
      if (!geom) return;
      const { vertices, segments } = extractRingsAndSegments3857(geom);

      if (snap.snapVertices) {
        for (const v of vertices) {
          const dPx = Math.hypot(v[0] - cx, v[1] - cy) / res;
          if (dPx <= tolPx && (!bestVertex || dPx < bestVertex.distPx)) {
            bestVertex = { coord: [v[0], v[1]], distPx: dPx, layerId: lid };
          }
        }
      }

      if (snap.snapMidpoints !== false || snap.snapEdges) {
        for (const [a, b] of segments) {
          if (snap.snapMidpoints !== false) {
            const mx = (a[0] + b[0]) * 0.5;
            const my = (a[1] + b[1]) * 0.5;
            const mPx = Math.hypot(mx - cx, my - cy) / res;
            if (mPx <= tolPx * 0.85 && (!bestMidpoint || mPx < bestMidpoint.distPx)) {
              bestMidpoint = { coord: [mx, my], distPx: mPx, layerId: lid };
            }
          }

          if (snap.snapEdges) {
            const [ex, ey] = closestPointOnSegment(cx, cy, a[0], a[1], b[0], b[1]);
            const ePx = Math.hypot(ex - cx, ey - cy) / res;
            if (ePx <= tolPx && (!bestEdge || ePx < bestEdge.distPx)) {
              bestEdge = { coord: [ex, ey], distPx: ePx, layerId: lid };
            }
          }
        }
      }
    });
  }

  // Vertex priority > Midpoint priority > Edge priority
  if (bestVertex) {
    const hit = bestVertex as { coord: [number, number]; distPx: number; layerId: string };
    return {
      snapped: true,
      coord3857: hit.coord,
      snapType: 'vertex',
      layerId: hit.layerId,
      pixelDistance: hit.distPx,
    };
  }
  if (bestMidpoint) {
    const hit = bestMidpoint as { coord: [number, number]; distPx: number; layerId: string };
    return {
      snapped: true,
      coord3857: hit.coord,
      snapType: 'midpoint',
      layerId: hit.layerId,
      pixelDistance: hit.distPx,
    };
  }
  if (bestEdge) {
    const hit = bestEdge as { coord: [number, number]; distPx: number; layerId: string };
    return {
      snapped: true,
      coord3857: hit.coord,
      snapType: 'edge',
      layerId: hit.layerId,
      pixelDistance: hit.distPx,
    };
  }

  return {
    snapped: false,
    coord3857,
    snapType: null,
    layerId: null,
    pixelDistance: Infinity,
  };
}
