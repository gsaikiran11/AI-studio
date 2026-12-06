import GeoJSON from 'ol/format/GeoJSON';
import KML from 'ol/format/KML';
import GPX from 'ol/format/GPX';
import WKT from 'ol/format/WKT';
import JSZip from 'jszip';
import shp from 'shpjs';
import proj4 from 'proj4';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import {
  computeFeaturePlanarMetrics,
  feature4326ToUTM,
  parseRFC4180CSVLine,
} from './geometryEngine';
import { detectGeoJSONCRS, SQM_PER_ACRE } from './projections';
import type { CRSCode } from '../types/gis';

const olGeoJSON = new GeoJSON();
const olKML = new KML({ extractStyles: false });
const olGPX = new GPX();
const olWKT = new WKT();

export interface ParsedGISFile {
  name: string;
  geojson4326: FeatureCollection;
  detectedCRS: CRSCode;
  geometryType: 'Polygon' | 'LineString' | 'Point' | 'Mixed';
}

function summarizeGeometryType(
  fc: FeatureCollection
): 'Polygon' | 'LineString' | 'Point' | 'Mixed' {
  const types = new Set<string>();
  for (const f of fc.features) {
    if (!f.geometry) continue;
    if (f.geometry.type.includes('Polygon')) types.add('Polygon');
    else if (f.geometry.type.includes('Line')) types.add('LineString');
    else if (f.geometry.type.includes('Point')) types.add('Point');
  }
  if (types.size === 1) return Array.from(types)[0] as 'Polygon' | 'LineString' | 'Point';
  if (types.size === 0) return 'Polygon';
  return 'Mixed';
}

/**
 * Normalizes any GeoJSON object (in EPSG:32643, EPSG:32644, EPSG:3857, or EPSG:4326) into clean EPSG:4326 GeoJSON
 */
export function normalizeRawGeoJSONTo4326(
  raw: Record<string, unknown>,
  overrideCRS?: CRSCode
): { fc4326: FeatureCollection; detectedCRS: CRSCode } {
  const detectedCRS = overrideCRS || detectGeoJSONCRS(raw);
  const olFeatures = olGeoJSON.readFeatures(raw, {
    dataProjection: detectedCRS,
    featureProjection: 'EPSG:4326',
  });
  const fc4326 = olGeoJSON.writeFeaturesObject(olFeatures, {
    dataProjection: 'EPSG:4326',
    featureProjection: 'EPSG:4326',
  }) as FeatureCollection;

  fc4326.features.forEach((f, idx) => {
    if (!f.id) {
      f.id = `feat-${idx + 1}`;
    }
  });

  return { fc4326, detectedCRS };
}

export async function parseGISFile(
  file: File,
  csvCRS: CRSCode = 'EPSG:4326'
): Promise<ParsedGISFile[]> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const baseName = file.name.replace(/\.[^/.]+$/, '');

  // 1. GeoJSON / JSON
  if (ext === 'geojson' || ext === 'json') {
    const text = await file.text();
    const raw = JSON.parse(text) as Record<string, unknown>;
    const { fc4326, detectedCRS } = normalizeRawGeoJSONTo4326(raw);
    return [
      {
        name: baseName,
        geojson4326: fc4326,
        detectedCRS,
        geometryType: summarizeGeometryType(fc4326),
      },
    ];
  }

  // 2. Shapefile (.zip)
  if (ext === 'zip') {
    const buf = await file.arrayBuffer();
    const parsed = await shp(buf);
    const collections = Array.isArray(parsed) ? parsed : [parsed];
    return collections.map((col, idx) => {
      const layerName =
        (col as { fileName?: string }).fileName ||
        (collections.length > 1 ? `${baseName}_${idx + 1}` : baseName);
      const { fc4326, detectedCRS } = normalizeRawGeoJSONTo4326(
        col as unknown as Record<string, unknown>
      );
      return {
        name: layerName,
        geojson4326: fc4326,
        detectedCRS,
        geometryType: summarizeGeometryType(fc4326),
      };
    });
  }

  // 3. KML / KMZ
  if (ext === 'kml' || ext === 'kmz') {
    let kmlText = '';
    if (ext === 'kmz') {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const kmlEntry = Object.values(zip.files).find((z) => z.name.toLowerCase().endsWith('.kml'));
      if (!kmlEntry) throw new Error('No .kml file found inside KMZ archive');
      kmlText = await kmlEntry.async('string');
    } else {
      kmlText = await file.text();
    }
    const olFeats = olKML.readFeatures(kmlText, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326',
    });
    const fc4326 = olGeoJSON.writeFeaturesObject(olFeats, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326',
    }) as FeatureCollection;
    return [
      {
        name: baseName,
        geojson4326: fc4326,
        detectedCRS: 'EPSG:4326',
        geometryType: summarizeGeometryType(fc4326),
      },
    ];
  }

  // 4. GPX
  if (ext === 'gpx') {
    const text = await file.text();
    const olFeats = olGPX.readFeatures(text, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326',
    });
    const fc4326 = olGeoJSON.writeFeaturesObject(olFeats, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326',
    }) as FeatureCollection;
    return [
      {
        name: baseName,
        geojson4326: fc4326,
        detectedCRS: 'EPSG:4326',
        geometryType: summarizeGeometryType(fc4326),
      },
    ];
  }

  // 5. WKT
  if (ext === 'wkt') {
    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const features: Feature<Geometry>[] = [];
    lines.forEach((line, i) => {
      try {
        const rawF = olWKT.readFeature(line, {
          dataProjection: csvCRS,
          featureProjection: 'EPSG:4326',
        });
        const f = Array.isArray(rawF) ? rawF[0] : rawF;
        if (!f) return;
        const gj = olGeoJSON.writeFeatureObject(f) as Feature<Geometry>;
        gj.properties = { ID: i + 1 };
        features.push(gj);
      } catch {
        // skip non-wkt header lines
      }
    });
    const fc4326: FeatureCollection = { type: 'FeatureCollection', features };
    return [
      {
        name: baseName,
        geojson4326: fc4326,
        detectedCRS: csvCRS,
        geometryType: summarizeGeometryType(fc4326),
      },
    ];
  }

  // 6. CSV (supports WKT column OR X/Y / Lon/Lat / Easting/Northing columns)
  if (ext === 'csv') {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error('CSV file must have a header row and data rows');
    const headers = parseRFC4180CSVLine(lines[0].replace(/^\uFEFF/, ''));
    const lower = headers.map((h) => h.toLowerCase());

    const wktIdx = lower.findIndex((h) => h === 'wkt' || h === 'geometry' || h === 'geom');
    const xIdx = lower.findIndex((h) =>
      ['lon', 'lng', 'longitude', 'x', 'easting', 'utm_e', 'centroid_utm_e'].includes(h)
    );
    const yIdx = lower.findIndex((h) =>
      ['lat', 'latitude', 'y', 'northing', 'utm_n', 'centroid_utm_n'].includes(h)
    );

    const features: Feature<Geometry>[] = [];
    for (let r = 1; r < lines.length; r++) {
      const cols = parseRFC4180CSVLine(lines[r]);
      const props: Record<string, string | number> = {};
      headers.forEach((h, ci) => {
        const rawV = cols[ci] ?? '';
        const numV = Number(rawV);
        props[h] = rawV !== '' && !Number.isNaN(numV) ? numV : rawV;
      });

      if (wktIdx >= 0 && cols[wktIdx]) {
        try {
          const rawF = olWKT.readFeature(cols[wktIdx], {
            dataProjection: csvCRS,
            featureProjection: 'EPSG:4326',
          });
          const f = Array.isArray(rawF) ? rawF[0] : rawF;
          if (f) {
            const gj = olGeoJSON.writeFeatureObject(f) as Feature<Geometry>;
            gj.properties = props;
            features.push(gj);
          }
        } catch {
          // skip
        }
      } else if (xIdx >= 0 && yIdx >= 0) {
        const x = Number(cols[xIdx]);
        const y = Number(cols[yIdx]);
        if (!Number.isNaN(x) && !Number.isNaN(y)) {
          const detected: CRSCode =
            Math.abs(x) <= 180 && Math.abs(y) <= 90
              ? 'EPSG:4326'
              : csvCRS === 'EPSG:4326'
                ? 'EPSG:32643'
                : csvCRS;
          const lonLat =
            detected === 'EPSG:4326'
              ? ([x, y] as [number, number])
              : (proj4(detected, 'EPSG:4326', [x, y]) as [number, number]);
          features.push({
            type: 'Feature',
            id: `csv-${r}`,
            properties: props,
            geometry: { type: 'Point', coordinates: lonLat },
          });
        }
      }
    }
    const fc4326: FeatureCollection = { type: 'FeatureCollection', features };
    return [
      {
        name: baseName,
        geojson4326: fc4326,
        detectedCRS: csvCRS,
        geometryType: summarizeGeometryType(fc4326),
      },
    ];
  }

  throw new Error(`Unsupported GIS file format: .${ext}`);
}

// =========================================================================
// MULTI-FORMAT OFFLINE EXPORTERS (GeoJSON, KML, KMZ, CSV, WKT, AutoCAD DXF)
// =========================================================================

export type ExportFormat =
  | 'geojson-4326'
  | 'geojson-32643'
  | 'kml'
  | 'kmz'
  | 'csv'
  | 'wkt'
  | 'dxf';

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportFeaturesOffline(
  layerName: string,
  features4326: Feature<Geometry>[],
  format: ExportFormat,
  labelField: string = 'LP_No.'
): Promise<void> {
  const safeName = layerName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'survey_export';
  const fc4326: FeatureCollection = { type: 'FeatureCollection', features: features4326 };

  if (format === 'geojson-4326') {
    const blob = new Blob([JSON.stringify(fc4326, null, 2)], { type: 'application/geo+json' });
    triggerBlobDownload(blob, `${safeName}_WGS84.geojson`);
    return;
  }

  if (format === 'geojson-32643') {
    const utmFeatures = features4326.map((f) => feature4326ToUTM(f, 'EPSG:32643'));
    const utmFC = {
      type: 'FeatureCollection',
      name: safeName,
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::32643' } },
      features: utmFeatures,
    };
    const blob = new Blob([JSON.stringify(utmFC, null, 2)], { type: 'application/geo+json' });
    triggerBlobDownload(blob, `${safeName}_UTM43N.geojson`);
    return;
  }

  if (format === 'kml' || format === 'kmz') {
    const olFeats = olGeoJSON.readFeatures(fc4326, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326',
    });
    const kmlStr = olKML.writeFeatures(olFeats, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326',
    });
    if (format === 'kml') {
      triggerBlobDownload(
        new Blob([kmlStr], { type: 'application/vnd.google-earth.kml+xml' }),
        `${safeName}.kml`
      );
    } else {
      const zip = new JSZip();
      zip.file('doc.kml', kmlStr);
      const kmzBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      triggerBlobDownload(kmzBlob, `${safeName}.kmz`);
    }
    return;
  }

  if (format === 'wkt') {
    const rows = ['ID\tLabel\tArea_Acres\tWKT_UTM43N'];
    features4326.forEach((f, idx) => {
      const utmF = feature4326ToUTM(f, 'EPSG:32643');
      const rawOlF = olGeoJSON.readFeature(utmF);
      const olF = Array.isArray(rawOlF) ? rawOlF[0] : rawOlF;
      if (!olF) return;
      const wkt = olWKT.writeFeature(olF);
      const m = computeFeaturePlanarMetrics(f);
      const lbl = String(f.properties?.[labelField] ?? idx + 1);
      rows.push(`${idx + 1}\t${lbl}\t${(m.areaSqm / SQM_PER_ACRE).toFixed(4)}\t${wkt}`);
    });
    triggerBlobDownload(
      new Blob([rows.join('\n')], { type: 'text/plain;charset=utf-8' }),
      `${safeName}.wkt`
    );
    return;
  }

  if (format === 'csv') {
    const allKeys = Array.from(
      new Set(features4326.flatMap((f) => Object.keys(f.properties || {})))
    );
    const headers = [
      ...allKeys,
      'Computed_Area_Sqm',
      'Computed_Area_Acres',
      'Perimeter_m',
      'Centroid_UTM_E',
      'Centroid_UTM_N',
    ];
    const escapeCSV = (val: unknown) => {
      const s = String(val ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const lines = [headers.map(escapeCSV).join(',')];
    for (const f of features4326) {
      const m = computeFeaturePlanarMetrics(f);
      const row = [
        ...allKeys.map((k) => escapeCSV(f.properties?.[k])),
        m.areaSqm.toFixed(2),
        (m.areaSqm / SQM_PER_ACRE).toFixed(4),
        m.perimeterM.toFixed(2),
        m.centroidUTM[0].toFixed(3),
        m.centroidUTM[1].toFixed(3),
      ];
      lines.push(row.join(','));
    }
    const bom = '\uFEFF';
    triggerBlobDownload(
      new Blob([bom + lines.join('\n')], { type: 'text/csv;charset=utf-8' }),
      `${safeName}.csv`
    );
    return;
  }

  if (format === 'dxf') {
    const dxf = buildSurveyDXF(features4326, safeName, labelField);
    triggerBlobDownload(new Blob([dxf], { type: 'application/dxf' }), `${safeName}_UTM43N.dxf`);
  }
}

/**
 * Generates AutoCAD R12/2000 ASCII DXF in exact UTM Zone 43N meters with parcel boundary polylines,
 * LPM numbers, and extent annotations.
 */
function buildSurveyDXF(
  features4326: Feature<Geometry>[],
  layerName: string,
  labelField: string
): string {
  const out: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '6', // 6 = Meters
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  const writeRing = (ring: number[][], closed: boolean) => {
    if (ring.length < 2) return;
    out.push('0', 'POLYLINE', '8', layerName, '66', '1', '70', closed ? '1' : '0');
    for (const pt of ring) {
      out.push(
        '0',
        'VERTEX',
        '8',
        layerName,
        '10',
        pt[0].toFixed(4),
        '20',
        pt[1].toFixed(4),
        '30',
        '0.0'
      );
    }
    out.push('0', 'SEQEND');
  };

  features4326.forEach((f, idx) => {
    const utmF = feature4326ToUTM(f, 'EPSG:32643');
    const geom = utmF.geometry;
    if (geom.type === 'Polygon') {
      geom.coordinates.forEach((r) => writeRing(r, true));
    } else if (geom.type === 'MultiPolygon') {
      geom.coordinates.forEach((p) => p.forEach((r) => writeRing(r, true)));
    } else if (geom.type === 'LineString') {
      writeRing(geom.coordinates, false);
    } else if (geom.type === 'Point') {
      out.push(
        '0',
        'POINT',
        '8',
        layerName,
        '10',
        geom.coordinates[0].toFixed(4),
        '20',
        geom.coordinates[1].toFixed(4),
        '30',
        '0.0'
      );
    }

    const m = computeFeaturePlanarMetrics(f);
    const lbl = String(f.properties?.[labelField] ?? f.properties?.['LP_No.'] ?? idx + 1);
    if (lbl && m.centroidUTM[0] !== 0) {
      const cleanLbl = lbl.replace(/[^\x20-\x7E]/g, '') || `P_${idx + 1}`;
      const acresStr = m.areaSqm > 0 ? `${(m.areaSqm / SQM_PER_ACRE).toFixed(2)}Ac` : '';
      out.push(
        '0',
        'TEXT',
        '8',
        `${layerName}_LABELS`,
        '10',
        m.centroidUTM[0].toFixed(3),
        '20',
        (m.centroidUTM[1] + 1.8).toFixed(3),
        '30',
        '0.0',
        '40',
        '3.2',
        '1',
        cleanLbl
      );
      if (acresStr) {
        out.push(
          '0',
          'TEXT',
          '8',
          `${layerName}_EXTENT`,
          '10',
          m.centroidUTM[0].toFixed(3),
          '20',
          (m.centroidUTM[1] - 2.2).toFixed(3),
          '30',
          '0.0',
          '40',
          '2.4',
          '1',
          acresStr
        );
      }
    }
  });

  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\r\n');
}
