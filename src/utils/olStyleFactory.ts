import { Style, Stroke, Fill, Text, Circle as CircleStyle } from 'ol/style';
import MultiPoint from 'ol/geom/MultiPoint';
import type { FeatureLike } from 'ol/Feature';
import type { Polygon, MultiPolygon } from 'ol/geom';
import type { LayerSymbology, ThemeMode } from '../types/gis';

export function hexToRgba(hex: string, opacity: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(31, 111, 235, ${opacity})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

export function getLineDashPattern(dash: LayerSymbology['lineDash']): number[] | undefined {
  switch (dash) {
    case 'dashed':
      return [8, 5];
    case 'dotted':
      return [2, 5];
    case 'dashdot':
      return [10, 4, 2, 4];
    case 'solid':
    default:
      return undefined;
  }
}

export const CATEGORIZED_PALETTE = [
  '#1f6feb',
  '#16a34a',
  '#d97706',
  '#9333ea',
  '#0891b2',
  '#e11d48',
  '#4f46e5',
  '#65a30d',
  '#ea580c',
  '#0d9488',
];

export const COLOR_RAMPS: Record<NonNullable<LayerSymbology['colorRamp']>, string[]> = {
  blues: ['#dbeafe', '#93c5fd', '#60a5fa', '#2563eb', '#1e40af'],
  greens: ['#dcfce7', '#86efac', '#4ade80', '#16a34a', '#166534'],
  viridis: ['#fde725', '#5ec962', '#21918c', '#3b528b', '#440154'],
  spectral: ['#2b83ba', '#abdda4', '#ffffbf', '#fdae61', '#d7191c'],
  warm: ['#fef3c7', '#fcd34d', '#f59e0b', '#ea580c', '#b91c1c'],
};

/**
 * Creates a fast, immutable-label OpenLayers style function capable of 60fps rendering across 4,500+ cadastral parcels.
 * IMPORTANT: Geometry styles and Text styles are cached in separate immutable maps so OpenLayers 10 `declutter: true`
 * replay buffers never read a mutated `ol/style/Text` instance across distinct parcels.
 */
export function createLayerStyleFunction(
  symbology: LayerSymbology,
  theme: ThemeMode
): (feature: FeatureLike, resolution: number) => Style | Style[] {
  const strokeBoost = theme === 'sunlight' ? 1.35 : 1.0;
  const dash = getLineDashPattern(symbology.lineDash);

  const geomCache = new Map<string, Style>();
  const labelCache = new Map<string, Style>();

  const textFillColor = theme === 'dark' ? '#f8fafc' : symbology.labelColor || '#0f172a';
  const textHaloColor =
    theme === 'dark' ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.94)';
  const textHaloWidth = theme === 'sunlight' ? 4 : 3.2;
  const textFont = `600 ${symbology.labelSize}px "JetBrains Mono", "Noto Sans Telugu", sans-serif`;

  const getGeomStyle = (fillHex: string, strokeHex: string): Style => {
    const key = `${fillHex}|${strokeHex}`;
    let st = geomCache.get(key);
    if (!st) {
      st = new Style({
        stroke: new Stroke({
          color: strokeHex,
          width: symbology.strokeWidth * strokeBoost,
          lineDash: dash,
        }),
        fill: new Fill({
          color: hexToRgba(fillHex, symbology.fillOpacity),
        }),
        image: new CircleStyle({
          radius: Math.max(4, symbology.strokeWidth * 2.5),
          fill: new Fill({ color: hexToRgba(fillHex, Math.max(0.65, symbology.fillOpacity)) }),
          stroke: new Stroke({ color: strokeHex, width: 1.5 }),
        }),
      });
      geomCache.set(key, st);
    }
    return st;
  };

  const getLabelStyle = (labelStr: string): Style => {
    let lst = labelCache.get(labelStr);
    if (!lst) {
      if (labelCache.size > 6000) {
        labelCache.clear();
      }
      lst = new Style({
        text: new Text({
          text: labelStr,
          font: textFont,
          fill: new Fill({ color: textFillColor }),
          stroke: new Stroke({ color: textHaloColor, width: textHaloWidth }),
          overflow: false,
        }),
      });
      labelCache.set(labelStr, lst);
    }
    return lst;
  };

  const vertexStyle = symbology.showVertices
    ? new Style({
        image: new CircleStyle({
          radius: 3.5,
          fill: new Fill({ color: '#ffffff' }),
          stroke: new Stroke({ color: symbology.strokeColor, width: 1.5 }),
        }),
        geometry: (feature) => {
          const geom = feature.getGeometry();
          if (!geom) return undefined;
          const type = geom.getType();
          if (type === 'Polygon') {
            const coords = (geom as Polygon).getCoordinates()[0];
            return new MultiPoint(coords);
          }
          if (type === 'MultiPolygon') {
            const coords = (geom as MultiPolygon).getCoordinates().flatMap((p) => p[0]);
            return new MultiPoint(coords);
          }
          return undefined;
        },
      })
    : null;

  // At zoom Z, Web Mercator resolution = 156543.03392 / 2^Z
  const maxResolutionForLabel = 156543.03392 / Math.pow(2, symbology.labelMinZoom);

  return (feature: FeatureLike, resolution: number) => {
    let fillHex = symbology.fillColor;
    let strokeHex = symbology.strokeColor;

    if (symbology.mode === 'categorized' && symbology.attributeField && symbology.categories) {
      const rawVal = String(feature.get(symbology.attributeField) ?? '');
      const matched = symbology.categories.find((c) => c.value === rawVal);
      if (matched) {
        fillHex = matched.fillColor;
        strokeHex = matched.strokeColor;
      }
    } else if (
      symbology.mode === 'graduated' &&
      symbology.attributeField &&
      symbology.graduatedBreaks
    ) {
      const numVal = Number(feature.get(symbology.attributeField));
      if (!Number.isNaN(numVal)) {
        const brk = symbology.graduatedBreaks.find((b) => numVal >= b.min && numVal <= b.max);
        if (brk) fillHex = brk.fillColor;
      }
    }

    const geomStyle = getGeomStyle(fillHex, strokeHex);
    const shouldShowLabel =
      symbology.showLabels && !!symbology.labelField && resolution <= maxResolutionForLabel;

    let labelStyle: Style | null = null;
    if (shouldShowLabel) {
      const rawPrimary = feature.get(symbology.labelField);
      const pStr =
        rawPrimary !== undefined && rawPrimary !== null && rawPrimary !== ''
          ? String(rawPrimary)
          : '';
      let fullLabel = pStr;
      if (symbology.labelSecondField) {
        const rawSec = feature.get(symbology.labelSecondField);
        if (rawSec !== undefined && rawSec !== null && rawSec !== '' && rawSec !== '-') {
          fullLabel = pStr ? `${pStr}\n(${rawSec})` : String(rawSec);
        }
      }
      if (fullLabel) {
        labelStyle = getLabelStyle(fullLabel);
      }
    }

    const showVerts = Boolean(vertexStyle && resolution <= 4.5);
    if (!labelStyle && !showVerts) {
      return geomStyle;
    }
    const styles: Style[] = [geomStyle];
    if (labelStyle) styles.push(labelStyle);
    if (showVerts && vertexStyle) styles.push(vertexStyle);
    return styles;
  };
}

export const DEFAULT_CADASTRAL_SYMBOLOGY: LayerSymbology = {
  mode: 'single',
  strokeColor: '#1f6feb',
  strokeWidth: 1.4,
  lineDash: 'solid',
  fillColor: '#3b82f6',
  fillOpacity: 0.12,
  showLabels: true,
  labelField: 'LP_No.',
  labelSecondField: '',
  labelMinZoom: 15.2,
  labelSize: 11,
  labelColor: '#1d2430',
  showVertices: false,
};
