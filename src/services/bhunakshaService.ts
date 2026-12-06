import type { AdangalRecord } from '../types/gis';

export interface BhunakshaQueryParams {
  vsrno: string;
  gisCode: string;
  plotNo: string;
  state: string;
}

export interface BhunakshaFetchResult {
  record: AdangalRecord | null;
  rawPayload: unknown;
  source: 'server-proxy' | 'direct' | 'none';
  error?: string;
}

export function extractCleanVillageCode(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  return digits || '1306007';
}

export function deriveGisCode(rawBhucode: unknown, vsrnoDigits: string): string {
  const rawStr = String(rawBhucode ?? '').trim();
  if (/^[a-zA-Z0-9_-]{2,40}$/.test(rawStr) && /[a-zA-Z_]/.test(rawStr)) {
    return rawStr;
  }
  const cleanDigits = extractCleanVillageCode(vsrnoDigits);
  return `B${cleanDigits}_`;
}

function normalizeKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickField(row: Record<string, unknown>, candidateKeys: string[]): string {
  const entries = Object.entries(row);
  for (const target of candidateKeys) {
    const normTarget = normalizeKey(target);
    const match = entries.find(([k]) => normalizeKey(k) === normTarget);
    if (match && match[1] !== null && match[1] !== undefined) {
      const val = String(match[1]).trim();
      if (val !== '' && val !== '-' && val.toLowerCase() !== 'null' && val.toLowerCase() !== 'undefined') {
        return val;
      }
    }
  }
  return '';
}

function parseKeyValueTextOrHtml(rawText: string): Array<Record<string, unknown>> {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  // 1) Try HTML table `<tr><td>Key</td><td>Value</td></tr>` extraction safely without DOM injection
  const record: Record<string, string> = {};
  const tdRowRegex = /<tr[^>]*>\s*<t[dh][^>]*>([\s\S]*?)<\/t[dh]>\s*<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
  let match: RegExpExecArray | null;
  const stripTags = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  while ((match = tdRowRegex.exec(trimmed)) !== null) {
    const k = stripTags(match[1]).replace(/[:\-]+$/, '').trim();
    const v = stripTags(match[2]);
    if (k && v) {
      record[k] = v;
    }
  }
  if (Object.keys(record).length > 0) {
    return [record];
  }

  // 2) Try plain text line-by-line `Key : Value` or `Key = Value`
  const plain = stripTags(trimmed);
  const lines = plain.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const sepIdx = line.indexOf(':') >= 0 ? line.indexOf(':') : line.indexOf('=');
    if (sepIdx > 0) {
      const k = line.slice(0, sepIdx).trim();
      const v = line.slice(sepIdx + 1).trim();
      if (k && v) record[k] = v;
    }
  }

  return Object.keys(record).length > 0 ? [record] : [];
}

function unwrapPayloadRows(rawInput: unknown): {
  rows: Array<Record<string, unknown>>;
  rawObject: Record<string, unknown>;
} {
  let current: unknown = rawInput;

  // Unwrap proxy envelope `{ ok: true, format: 'json', data: ... }`
  if (
    current &&
    typeof current === 'object' &&
    !Array.isArray(current) &&
    'ok' in (current as Record<string, unknown>) &&
    'data' in (current as Record<string, unknown>)
  ) {
    current = (current as Record<string, unknown>).data;
  }

  // Unwrap double-encoded JSON strings
  for (let i = 0; i < 2 && typeof current === 'string'; i++) {
    const trimmed = current.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"')) {
      try {
        current = JSON.parse(trimmed);
      } catch {
        break;
      }
    } else {
      break;
    }
  }

  if (typeof current === 'string') {
    const parsedRows = parseKeyValueTextOrHtml(current);
    return {
      rows: parsedRows,
      rawObject: parsedRows.length > 0 ? { rows: parsedRows } : { text: current },
    };
  }

  if (!current || typeof current !== 'object') {
    return { rows: [], rawObject: {} };
  }

  if (Array.isArray(current)) {
    const rows = current.filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))
    );
    return { rows, rawObject: { data: rows } };
  }

  const root = current as Record<string, unknown>;
  const nestedArrayKeys = [
    'data',
    'weblandData',
    'weblandInfo',
    'weblandDetails',
    'records',
    'adangal',
    'result',
    'list',
    'content',
    'rows',
    'plotDetails',
  ];

  for (const key of nestedArrayKeys) {
    const candidate = root[key];
    if (Array.isArray(candidate)) {
      const rows = candidate.filter(
        (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item))
      );
      if (rows.length > 0) {
        return { rows, rawObject: root };
      }
    } else if (typeof candidate === 'string') {
      const inner = unwrapPayloadRows(candidate);
      if (inner.rows.length > 0) {
        return { rows: inner.rows, rawObject: root };
      }
    } else if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      return { rows: [candidate as Record<string, unknown>], rawObject: root };
    }
  }

  // If root has an `info` HTML/string payload, parse it
  if (typeof root.info === 'string') {
    const inner = unwrapPayloadRows(root.info);
    if (inner.rows.length > 0) {
      return { rows: inner.rows, rawObject: root };
    }
  }

  return { rows: [root], rawObject: root };
}

export function parseBhunakshaWeblandPayload(
  payload: unknown,
  villageCode: string,
  plotNo: string
): AdangalRecord | null {
  const { rows, rawObject } = unwrapPayloadRows(payload);
  if (rows.length === 0) return null;

  const uniqJoin = (vals: string[]) => Array.from(new Set(vals.filter(Boolean))).join(', ');

  const pattadars = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'pattadarName',
        'pattadar_name',
        'pattadar',
        'Pattadar N',
        'PattadarName',
        'nameOfPattadar',
        'Name of the Pattadar',
        'ownerName',
        'owner_name',
        'ryotName',
        'ryot_name',
        'pname',
        'name',
      ])
    )
  );

  const fathers = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'fatherName',
        'father_name',
        'father',
        'relationName',
        'relation_name',
        'relation',
        'fname',
        'relName',
        'fhName',
        'husbandName',
        'Father/Husband Name',
        'Father Name',
      ])
    )
  );

  const enjoyers = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'enjoyerName',
        'enjoyer_name',
        'enjoyer',
        'Enjoyeer N',
        'EnjoyerName',
        'Enjoyer Name',
        'occupantName',
        'occupant_name',
        'ename',
      ])
    )
  );

  const khatas = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'khataNo',
        'khata_no',
        'khataNumber',
        'Khata No',
        'KhataNo',
        'kathaNo',
        'katha_no',
        'kathaNumber',
        'khata',
      ])
    )
  );

  const syNos = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'oldSurveyNo',
        'old_survey_no',
        'Old Sy.No.',
        'oldSyNo',
        'surveyNo',
        'survey_no',
        'syno',
        'syNo',
        'surveyNumber',
        'p_syno',
      ])
    )
  );

  const natures = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'landNature',
        'land_nature',
        'Nature',
        'nature',
        'landNat',
        'lNature',
      ])
    )
  );

  const classifs = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'landClassification',
        'land_classification',
        'Classifica',
        'classification',
        'landClass',
        'soilClass',
        'landType',
      ])
    )
  );

  const acquired = uniqJoin(
    rows.map((r) =>
      pickField(r, [
        'howAcquired',
        'how_acquired',
        'How Acquir',
        'acquired',
        'enjoyerNature',
        'modeOfAcquisition',
        'anubhavam',
      ])
    )
  );

  const mobileNo = uniqJoin(
    rows.map((r) => pickField(r, ['mobileNo', 'mobile_no', 'mobile', 'phone']))
  );

  const villageName =
    pickField(rows[0], ['villageName', 'village_name', 'Village', 'villName', 'village']) ||
    'Village Cache';

  const extentStr = pickField(rows[0], [
    'extentAcres',
    'extent',
    'extentAc',
    'areaAcres',
    'LP Extent',
    'lpExtent',
    'totalExtent',
    'weblandExtent',
    'acExtent',
    'area',
  ]);
  const numericExtent = Number(extentStr.replace(/[^0-9.]/g, '')) || 0;

  if (
    !pattadars &&
    !enjoyers &&
    !fathers &&
    !khatas &&
    !syNos &&
    !natures &&
    !numericExtent
  ) {
    return null;
  }

  return {
    id: `${villageCode}-${plotNo}`,
    villageName,
    villageCode,
    lpmNo: plotNo,
    oldSurveyNo: syNos,
    khataNo: khatas,
    extentAcres: numericExtent,
    landNature: natures,
    landClassification: classifs,
    pattadarName: pattadars,
    fatherName: fathers,
    enjoyerName: enjoyers || fathers,
    howAcquired: acquired,
    ...(mobileNo ? { mobileNo } : {}),
    rawPayload: rawObject,
    updatedAt: Date.now(),
  };
}

export function buildBhunakshaDirectUrl(params: BhunakshaQueryParams): string {
  const qs = new URLSearchParams({
    vsrno: params.vsrno,
    gisCode: params.gisCode,
    plotNo: params.plotNo,
    state: params.state || '28',
  });
  return `https://bhunaksha.ap.gov.in/bhunakshalpm/rest/ManagementService/getweblanddata?${qs.toString()}`;
}

/**
 * Fetches a single plot's Webland Adangal record standalone via the built-in Express proxy
 * (`/api/bhunaksha/webland`), with an automatic direct browser fallback if needed.
 */
export async function fetchBhunakshaWeblandPlot(
  params: BhunakshaQueryParams,
  signal?: AbortSignal
): Promise<BhunakshaFetchResult> {
  const qs = new URLSearchParams({
    vsrno: params.vsrno,
    gisCode: params.gisCode,
    plotNo: params.plotNo,
    state: params.state || '28',
  });

  // 1. Primary path: Built-in standalone Express proxy route
  let proxyError = '';
  try {
    const proxyResp = await fetch(`/api/bhunaksha/webland?${qs.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    const contentType = (proxyResp.headers.get('content-type') || '').toLowerCase();
    const rawBodyText = await proxyResp.text();

    if (contentType.includes('text/html') || rawBodyText.trim().startsWith('<')) {
      proxyError = 'API proxy unavailable in static host or gateway returned HTML.';
    } else {
      let body: { ok?: boolean; data?: unknown; error?: string; errorCode?: string } | null = null;
      try {
        body = JSON.parse(rawBodyText);
      } catch {
        body = null;
      }

      if (proxyResp.ok && body && body.ok === true) {
        const payload = body.data !== undefined ? body.data : body;
        const record = parseBhunakshaWeblandPayload(payload, params.vsrno, params.plotNo);
        return {
          record,
          rawPayload: payload,
          source: 'server-proxy',
        };
      }
      proxyError = body?.error || `Proxy error (HTTP ${proxyResp.status})`;
    }
  } catch (err) {
    if (signal?.aborted) {
      return { record: null, rawPayload: null, source: 'none', error: 'Aborted' };
    }
    proxyError = err instanceof Error ? err.message : String(err);
  }

  // 2. Fallback: Direct browser fetch from user's local network (succeeds if NIC allows CORS on user's network)
  try {
    const directUrl = buildBhunakshaDirectUrl(params);
    const directResp = await fetch(directUrl, {
      method: 'GET',
      signal,
    });
    if (directResp.ok) {
      const text = await directResp.text();
      let payload: unknown = text;
      try {
        payload = JSON.parse(text);
      } catch {
        // Keep text
      }
      const record = parseBhunakshaWeblandPayload(payload, params.vsrno, params.plotNo);
      return {
        record,
        rawPayload: payload,
        source: 'direct',
      };
    }
  } catch {
    // Direct browser fetch blocked by CORS or network offline
  }

  return {
    record: null,
    rawPayload: null,
    source: 'none',
    error: proxyError || 'Unable to reach bhunaksha.ap.gov.in (server geo-filter & browser CORS).',
  };
}
