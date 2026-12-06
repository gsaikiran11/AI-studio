import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Upload,
  MapPin,
  Save,
  Download,
  CloudDownload,
  Play,
  Pause,
  Square,
  Link2,
  Trash2,
} from 'lucide-react';
import type { Feature, Geometry } from 'geojson';
import type { AdangalRecord } from '../types/gis';
import { parseRFC4180CSVLine } from '../utils/geometryEngine';
import { triggerBlobDownload } from '../utils/fileParsers';
import {
  clearAdangalRecords,
  loadAdangalRecords,
  putSingleAdangalRecord,
} from '../services/offlineDb';

interface BhunakshaAdangalPanelProps {
  activeLayerId: string;
  layerFeatures: Array<{ id: string; feature: Feature<Geometry> }>;
  cachedAdangal: AdangalRecord[];
  strictOfflineLock: boolean;
  onRefreshCachedAdangal: (records: AdangalRecord[]) => void;
  onZoomToFeature: (layerId: string, featureId: string) => void;
  onUpdateFeatureProperties: (
    layerId: string,
    featureId: string,
    nextProps: Record<string, unknown>
  ) => void;
  onImportJoinAdangal: (records: AdangalRecord[], joinBy: 'lpmNo' | 'oldSurveyNo') => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const BHUNAKSHA_PROXY_URL = 'https://bhunaksha-ap-proxy.gsaikiran11.workers.dev/';

function extractCleanVillageCode(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  return digits || '1306007';
}

function parseBhunakshaProxyPayload(
  payload: unknown,
  villageCode: string,
  plotNo: string
): AdangalRecord | null {
  if (!payload || typeof payload !== 'object') return null;

  // Handle wrapped `{ data: [...] }` or direct array or single object
  const root = payload as Record<string, unknown>;
  const rows: Array<Record<string, unknown>> = Array.isArray(payload)
    ? (payload as Array<Record<string, unknown>>)
    : Array.isArray(root.data)
      ? (root.data as Array<Record<string, unknown>>)
      : Array.isArray(root.records)
        ? (root.records as Array<Record<string, unknown>>)
        : Array.isArray(root.adangal)
          ? (root.adangal as Array<Record<string, unknown>>)
          : [root];

  if (rows.length === 0) return null;

  const pick = (r: Record<string, unknown>, keys: string[]): string => {
    for (const k of keys) {
      const foundKey = Object.keys(r).find((rk) => rk.toLowerCase() === k.toLowerCase());
      if (foundKey && r[foundKey] !== null && r[foundKey] !== undefined && String(r[foundKey]).trim() !== '') {
        return String(r[foundKey]).trim();
      }
    }
    return '';
  };

  const uniqJoin = (vals: string[]) => Array.from(new Set(vals.filter(Boolean))).join(', ');

  const pattadars = uniqJoin(
    rows.map((r) =>
      pick(r, [
        'pattadarName',
        'Pattadar N',
        'pattadar_name',
        'name',
        'ownerName',
        'Name of the Pattadar',
        'pname',
      ])
    )
  );
  const fathers = uniqJoin(
    rows.map((r) =>
      pick(r, [
        'fatherName',
        'father_name',
        'relationName',
        'fname',
        'Father/Husband Name',
      ])
    )
  );
  const enjoyers = uniqJoin(
    rows.map((r) =>
      pick(r, ['enjoyerName', 'Enjoyeer N', 'enjoyer_name', 'ename', 'Enjoyer Name'])
    )
  );
  const khatas = uniqJoin(
    rows.map((r) => pick(r, ['khataNo', 'Khata No', 'kathaNo', 'khata_no', 'khata']))
  );
  const syNos = uniqJoin(
    rows.map((r) => pick(r, ['oldSurveyNo', 'Old Sy.No.', 'surveyNo', 'syno', 'survey_no']))
  );
  const natures = uniqJoin(
    rows.map((r) => pick(r, ['landNature', 'Nature', 'land_nature', 'nature']))
  );
  const classifs = uniqJoin(
    rows.map((r) =>
      pick(r, ['landClassification', 'Classifica', 'classification', 'land_class'])
    )
  );
  const acquired = uniqJoin(
    rows.map((r) => pick(r, ['howAcquired', 'How Acquir', 'acquired', 'anubhavam']))
  );
  const villageName =
    pick(rows[0], ['villageName', 'village_name', 'Village']) || 'Village Cache';

  const extentStr = pick(rows[0], ['extentAcres', 'LP Extent', 'extent', 'totalExtent', 'area']);
  const extentNum = Number(extentStr) || 0;

  if (!pattadars && !enjoyers && !khatas && !extentNum) {
    return null;
  }

  return {
    id: `${villageCode}-${plotNo}`,
    villageName,
    villageCode,
    lpmNo: plotNo,
    oldSurveyNo: syNos,
    khataNo: khatas,
    extentAcres: extentNum,
    landNature: natures,
    landClassification: classifs,
    pattadarName: pattadars,
    fatherName: fathers,
    enjoyerName: enjoyers || fathers,
    howAcquired: acquired,
    rawPayload: root,
    updatedAt: Date.now(),
  };
}

export const BhunakshaAdangalPanel: React.FC<BhunakshaAdangalPanelProps> = ({
  activeLayerId,
  layerFeatures,
  cachedAdangal,
  strictOfflineLock,
  onRefreshCachedAdangal,
  onZoomToFeature,
  onUpdateFeatureProperties,
  onImportJoinAdangal,
  onNotify,
}) => {
  const [tab, setTab] = useState<'lookup' | 'cache' | 'join'>('lookup');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [joinKey, setJoinKey] = useState<'lpmNo' | 'oldSurveyNo'>('lpmNo');
  const [confirmClearCache, setConfirmClearCache] = useState(false);

  // --- Bulk Village Cache State (13. bhunaksha-Adangal.js parity) ---
  const detectedCode = useMemo(() => {
    for (const r of layerFeatures.slice(0, 25)) {
      const raw = r.feature.properties?.bhucode ?? r.feature.properties?.villageCode;
      if (raw) return extractCleanVillageCode(raw);
    }
    return '1306007';
  }, [layerFeatures]);

  const [villageCodeInput, setVillageCodeInput] = useState(detectedCode);
  const [skipCached, setSkipCached] = useState(true);
  const [fetchStatus, setFetchStatus] = useState<'idle' | 'running' | 'paused'>('idle');
  const [progress, setProgress] = useState({
    done: 0,
    total: 0,
    matched: 0,
    startedAt: 0,
  });

  const pauseFlagRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setVillageCodeInput(detectedCode);
  }, [detectedCode]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const cachedByLpm = useMemo(() => {
    const m = new globalThis.Map<string, AdangalRecord>();
    for (const r of cachedAdangal) {
      if (r.lpmNo) m.set(r.lpmNo.trim().toLowerCase(), r);
    }
    return m;
  }, [cachedAdangal]);

  const allLayerPlotNumbers = useMemo(() => {
    const plots = layerFeatures
      .map((r) => String(r.feature.properties?.['LP_No.'] ?? '').trim())
      .filter((s) => s !== '' && s !== '-');
    return Array.from(new Set(plots));
  }, [layerFeatures]);

  const filteredParcels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? layerFeatures.filter(({ feature }) => {
          const p = feature.properties || {};
          const lpm = String(p['LP_No.'] ?? '').trim().toLowerCase();
          const cached = cachedByLpm.get(lpm);
          return (
            lpm.includes(q) ||
            String(p['Old Sy.No.'] ?? '').toLowerCase().includes(q) ||
            String(p['Khata No'] ?? '').toLowerCase().includes(q) ||
            String(p['Pattadar N'] ?? '').toLowerCase().includes(q) ||
            String(p['Enjoyeer N'] ?? '').toLowerCase().includes(q) ||
            String(p.Nature ?? '').toLowerCase().includes(q) ||
            (cached &&
              (cached.pattadarName.toLowerCase().includes(q) ||
                cached.fatherName.toLowerCase().includes(q) ||
                cached.khataNo.toLowerCase().includes(q)))
          );
        })
      : layerFeatures;
    return list.slice(0, 75);
  }, [layerFeatures, query, cachedByLpm]);

  const startEdit = (id: string, props: Record<string, unknown>) => {
    setEditingId(id);
    setEditDraft({
      'LP_No.': String(props['LP_No.'] ?? ''),
      'Old Sy.No.': String(props['Old Sy.No.'] ?? ''),
      'Khata No': String(props['Khata No'] ?? ''),
      'LP Extent': String(props['LP Extent'] ?? ''),
      Nature: String(props.Nature ?? ''),
      Classifica: String(props.Classifica ?? ''),
      'Pattadar N': String(props['Pattadar N'] ?? ''),
      'Enjoyeer N': String(props['Enjoyeer N'] ?? ''),
    });
  };

  const saveEdit = (featureId: string, origProps: Record<string, unknown>) => {
    const next: Record<string, unknown> = {
      ...origProps,
      ...editDraft,
      'LP Extent': Number(editDraft['LP Extent']) || editDraft['LP Extent'],
    };
    onUpdateFeatureProperties(activeLayerId, featureId, next);
    setEditingId(null);
    onNotify('Updated Adangal / LPM land record offline', 'success');
  };

  // --- Bulk Bhunaksha / Adangal Village Downloader ---
  const handleStartVillageCache = async () => {
    if (strictOfflineLock) {
      onNotify('Disable Strict Offline Lock in Basemaps to fetch live Bhunaksha records.', 'warning');
      return;
    }
    if (!navigator.onLine) {
      onNotify('Internet connection required to cache village Adangal records for offline field use.', 'warning');
      return;
    }
    const cleanCode = extractCleanVillageCode(villageCodeInput);
    if (!cleanCode) {
      onNotify('Enter a valid numeric Bhunaksha Village Code (e.g. 1306007)', 'warning');
      return;
    }

    const queue = skipCached
      ? allLayerPlotNumbers.filter((p) => !cachedByLpm.has(p.toLowerCase()))
      : allLayerPlotNumbers;

    if (queue.length === 0) {
      onNotify('All LPM plots in this layer are already cached in IndexedDB!', 'info');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    pauseFlagRef.current = false;
    setFetchStatus('running');
    const startedAt = Date.now();
    setProgress({ done: 0, total: queue.length, matched: 0, startedAt });

    let idx = 0;
    let done = 0;
    let matched = 0;
    const concurrency = 3;

    const worker = async () => {
      while (idx < queue.length && !controller.signal.aborted) {
        while (pauseFlagRef.current && !controller.signal.aborted) {
          await new Promise((res) => setTimeout(res, 250));
        }
        if (controller.signal.aborted) break;

        const plotNo = queue[idx++];
        try {
          const url = `${BHUNAKSHA_PROXY_URL}?village=${encodeURIComponent(cleanCode)}&plot=${encodeURIComponent(plotNo)}`;
          const resp = await fetch(url, { signal: controller.signal });
          if (resp.ok) {
            const json = await resp.json();
            const parsed = parseBhunakshaProxyPayload(json, cleanCode, plotNo);
            if (parsed) {
              await putSingleAdangalRecord(parsed);
              matched++;
            }
          }
        } catch {
          // Graceful skip on single plot timeout or abort
        }
        done++;
        setProgress({ done, total: queue.length, matched, startedAt });
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const allStored = await loadAdangalRecords();
    onRefreshCachedAdangal(allStored);
    setFetchStatus('idle');
    abortRef.current = null;

    if (!controller.signal.aborted) {
      onNotify(
        `Village cache complete: ${matched.toLocaleString()} Adangal records stored offline`,
        'success'
      );
    } else {
      onNotify(`Stopped caching (${matched.toLocaleString()} new records saved)`, 'info');
    }
  };

  const handleTogglePause = () => {
    if (fetchStatus === 'running') {
      pauseFlagRef.current = true;
      setFetchStatus('paused');
    } else if (fetchStatus === 'paused') {
      pauseFlagRef.current = false;
      setFetchStatus('running');
    }
  };

  const handleStopFetch = () => {
    pauseFlagRef.current = false;
    abortRef.current?.abort();
  };

  // --- RFC-4180 CSV & JSON Import ---
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const text = rawText.replace(/^\uFEFF/, '');
      let records: AdangalRecord[] = [];

      if (file.name.toLowerCase().endsWith('.json')) {
        const parsedJson = JSON.parse(text);
        const rawArr = (Array.isArray(parsedJson) ? parsedJson : parsedJson.records || []) as Array<
          Record<string, unknown>
        >;
        records = rawArr.map((r, i) => ({
          id: String(r.id ?? `adg-${Date.now()}-${i}`),
          villageName: String(r.villageName ?? r.Village ?? 'Chanugondla'),
          villageCode: String(r.villageCode ?? r.bhucode ?? detectedCode),
          lpmNo: String(r.lpmNo ?? r['LP_No.'] ?? r['LPM No.'] ?? ''),
          oldSurveyNo: String(r.oldSurveyNo ?? r['Old Sy.No.'] ?? ''),
          khataNo: String(r.khataNo ?? r['Khata No'] ?? r.kathaNo ?? ''),
          extentAcres: Number(r.extentAcres ?? r['LP Extent'] ?? r.Extent ?? 0),
          landNature: String(r.landNature ?? r.Nature ?? ''),
          landClassification: String(r.landClassification ?? r.Classifica ?? ''),
          pattadarName: String(r.pattadarName ?? r['Pattadar N'] ?? ''),
          fatherName: String(r.fatherName ?? ''),
          enjoyerName: String(r.enjoyerName ?? r['Enjoyeer N'] ?? ''),
          howAcquired: String(r.howAcquired ?? r['How Acquir'] ?? ''),
          updatedAt: Date.now(),
        }));
      } else {
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) throw new Error('Empty CSV');
        const headers = parseRFC4180CSVLine(lines[0]);
        const findCol = (aliases: string[]) =>
          headers.findIndex((h) => aliases.some((a) => a.toLowerCase() === h.toLowerCase()));

        const iLpm = findCol(['LP_No.', 'LPM No.', 'lpmNo', 'LP No', 'LPM']);
        const iSy = findCol(['Old Sy.No.', 'Old Survey No.', 'oldSurveyNo', 'Survey No']);
        const iKhata = findCol(['Khata No', 'Khata No.', 'Katha No.', 'khataNo']);
        const iExt = findCol(['LP Extent', 'Extent', 'Area', 'extentAcres']);
        const iNat = findCol(['Nature', 'Land Nature', 'landNature']);
        const iCls = findCol(['Classifica', 'Land Classification', 'landClassification']);
        const iPat = findCol(['Pattadar N', 'Name of the Pattadar', 'Pattadar Name', 'pattadarName']);
        const iFat = findCol(['Father Name', 'Father/Husband Name', 'fatherName']);
        const iEnj = findCol(['Enjoyeer N', 'Enjoyer Name', 'enjoyerName']);

        for (let r = 1; r < lines.length; r++) {
          const cols = parseRFC4180CSVLine(lines[r]);
          const lpmVal = iLpm >= 0 ? cols[iLpm] || '' : '';
          records.push({
            id: `${detectedCode}-${lpmVal || r}`,
            villageName: 'Village Cache',
            villageCode: detectedCode,
            lpmNo: lpmVal,
            oldSurveyNo: iSy >= 0 ? cols[iSy] || '' : '',
            khataNo: iKhata >= 0 ? cols[iKhata] || '' : '',
            extentAcres: iExt >= 0 ? Number(cols[iExt]) || 0 : 0,
            landNature: iNat >= 0 ? cols[iNat] || '' : '',
            landClassification: iCls >= 0 ? cols[iCls] || '' : '',
            pattadarName: iPat >= 0 ? cols[iPat] || '' : '',
            fatherName: iFat >= 0 ? cols[iFat] || '' : '',
            enjoyerName: iEnj >= 0 ? cols[iEnj] || '' : '',
            updatedAt: Date.now(),
          });
        }
      }

      onImportJoinAdangal(records, joinKey);
    } catch {
      onNotify('Failed to parse Adangal CSV/JSON file', 'error');
    }
    e.target.value = '';
  };

  const handleExportAdangalCSV = () => {
    const headers = [
      'LP_No.',
      'Old Sy.No.',
      'Khata No',
      'LP Extent',
      'Nature',
      'Classifica',
      'Pattadar N',
      'Enjoyeer N',
    ];
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const rows = [headers.join(',')];
    layerFeatures.forEach(({ feature }) => {
      const p = feature.properties || {};
      rows.push(headers.map((h) => esc(p[h])).join(','));
    });
    triggerBlobDownload(
      new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }),
      'Village_Adangal_Records.csv'
    );
    onNotify('Exported Village Adangal CSV (UTF-8 Telugu compatible)', 'success');
  };

  const handleExportCachedJSON = () => {
    triggerBlobDownload(
      new Blob([JSON.stringify(cachedAdangal, null, 2)], {
        type: 'application/json;charset=utf-8',
      }),
      `Bhunaksha_Cache_${villageCodeInput}.json`
    );
    onNotify(`Exported ${cachedAdangal.length.toLocaleString()} cached Adangal records`, 'success');
  };

  // Speed & ETA telemetry during village fetch
  const elapsedSec = Math.max(1, (Date.now() - progress.startedAt) / 1000);
  const ratePerSec = progress.done / elapsedSec;
  const etaSec =
    ratePerSec > 0 ? Math.max(0, Math.round((progress.total - progress.done) / ratePerSec)) : 0;

  return (
    <div className="space-y-4">
      {/* 3-Way Tab Bar */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)]">
        <button
          type="button"
          onClick={() => setTab('lookup')}
          className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            tab === 'lookup'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)]'
          }`}
        >
          Lookup ({layerFeatures.length.toLocaleString()})
        </button>
        <button
          type="button"
          onClick={() => setTab('cache')}
          className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            tab === 'cache'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)]'
          }`}
        >
          Cache Village
        </button>
        <button
          type="button"
          onClick={() => setTab('join')}
          className={`py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
            tab === 'join'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)]'
          }`}
        >
          Import / CSV
        </button>
      </div>

      {/* TAB 1: LOOKUP & INLINE EDIT */}
      {tab === 'lookup' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--ui-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search LP No, Old Sy.No, Khata, Pattadar (Telugu/Eng)..."
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] pl-9 pr-3 py-2 text-xs text-[var(--ui-text)]"
            />
          </div>

          <div className="max-h-[50vh] overflow-y-auto divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
            {filteredParcels.map(({ id, feature }) => {
              const p = (feature.properties || {}) as Record<string, unknown>;
              const lpmKey = String(p['LP_No.'] ?? '').trim().toLowerCase();
              const cachedRec = cachedByLpm.get(lpmKey);
              const isEditing = editingId === id;

              return (
                <div
                  key={id}
                  className="p-3 space-y-1.5 bg-[var(--ui-bg)] hover:bg-[var(--ui-bg-subtle)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-mono-tabular text-xs font-bold text-[var(--ui-text)]">
                      LP {String(p['LP_No.'] ?? '—')} · Sy{' '}
                      {String(p['Old Sy.No.'] ?? cachedRec?.oldSurveyNo ?? '—')}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onZoomToFeature(activeLayerId, id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--ui-border)] px-2 py-1 text-[11px] font-medium text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                      >
                        <MapPin className="w-3 h-3" />
                        Locate
                      </button>
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startEdit(id, p))}
                        className="rounded-md border border-[var(--ui-border)] px-2 py-1 text-[11px] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                      >
                        {isEditing ? 'Cancel' : 'Edit'}
                      </button>
                    </div>
                  </div>

                  {!isEditing ? (
                    <div className="text-xs space-y-0.5">
                      <div className="text-[var(--ui-text)] font-medium break-words">
                        {String(p['Pattadar N'] || cachedRec?.pattadarName || '—')}
                      </div>
                      {(p['Enjoyeer N'] || cachedRec?.fatherName) && (
                        <div className="text-[11px] text-[var(--ui-text-muted)] break-words">
                          Enjoyer / Rel:{' '}
                          {String(p['Enjoyeer N'] || cachedRec?.fatherName || '—')}
                        </div>
                      )}
                      <div className="text-[11px] text-[var(--ui-text-muted)] font-mono-tabular">
                        Khata {String(p['Khata No'] || cachedRec?.khataNo || '—')} ·{' '}
                        {String(p['LP Extent'] || cachedRec?.extentAcres || '—')} Ac ·{' '}
                        {String(p.Nature || cachedRec?.landNature || '—')} ·{' '}
                        {String(p.Classifica || cachedRec?.landClassification || '—')}
                      </div>
                    </div>
                  ) : (
                    <div className="pt-2 space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        {Object.keys(editDraft).map((field) => (
                          <div
                            key={field}
                            className={
                              field.includes('Pattadar') || field.includes('Enjoyeer')
                                ? 'col-span-2'
                                : ''
                            }
                          >
                            <span className="block text-[10px] text-[var(--ui-text-muted)]">
                              {field}
                            </span>
                            <input
                              type="text"
                              value={editDraft[field]}
                              onChange={(e) =>
                                setEditDraft((d) => ({ ...d, [field]: e.target.value }))
                              }
                              className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1 text-xs text-[var(--ui-text)]"
                            />
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => saveEdit(id, p)}
                        className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ui-accent)] py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save Land Record
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: BULK VILLAGE ADANGAL CACHE (13. bhunaksha-Adangal.js parity) */}
      {tab === 'cache' && (
        <div className="space-y-3.5">
          <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ui-text)]">
              <CloudDownload className="w-4 h-4 text-[var(--ui-accent)]" />
              Cache Bhunaksha / Adangal for Offline Fieldwork
            </div>
            <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
              Downloads revenue Adangal records for all LPM plots in this village while online and stores them permanently in IndexedDB for 100% offline lookup.
            </p>

            <div>
              <span className="block text-[11px] font-medium text-[var(--ui-text)] mb-1">
                7-Digit Bhunaksha Village Code (auto-detected from bhucode)
              </span>
              <input
                type="text"
                value={villageCodeInput}
                onChange={(e) => setVillageCodeInput(e.target.value)}
                placeholder="e.g. 1306007"
                disabled={fetchStatus !== 'idle'}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--ui-text-muted)]">
              <span>Layer Plots: {allLayerPlotNumbers.length.toLocaleString()}</span>
              <span>Cached Offline: {cachedAdangal.length.toLocaleString()}</span>
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--ui-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={skipCached}
                onChange={(e) => setSkipCached(e.target.checked)}
                disabled={fetchStatus !== 'idle'}
                className="accent-[var(--ui-accent)]"
              />
              Skip plots already cached in IndexedDB
            </label>

            {fetchStatus === 'idle' ? (
              <button
                type="button"
                onClick={handleStartVillageCache}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Start Caching Village Records
              </button>
            ) : (
              <div className="space-y-2 pt-1">
                <div className="flex justify-between font-mono-tabular text-xs">
                  <span className="font-semibold text-[var(--ui-text)]">
                    {fetchStatus === 'paused' ? 'Paused' : 'Fetching'} {progress.done} /{' '}
                    {progress.total}
                  </span>
                  <span className="text-[var(--ui-accent)] font-semibold">
                    {progress.matched} saved · ETA {etaSec}s
                  </span>
                </div>

                <div className="h-2 rounded-full bg-[var(--ui-border)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--ui-accent)] transition-all"
                    style={{
                      width: `${Math.min(100, (progress.done / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1.5 text-xs font-semibold text-[var(--ui-text)] cursor-pointer"
                  >
                    {fetchStatus === 'paused' ? (
                      <>
                        <Play className="w-3.5 h-3.5 text-[var(--ui-accent)]" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5 text-[var(--ui-warning)]" /> Pause
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleStopFetch}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ui-danger)] py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" /> Stop
                  </button>
                </div>
              </div>
            )}
          </div>

          {cachedAdangal.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => onImportJoinAdangal(cachedAdangal, 'lpmNo')}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] py-2 text-xs font-semibold text-[var(--ui-accent)] cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                Join Cached Records ({cachedAdangal.length.toLocaleString()}) to Map Polygons
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleExportCachedJSON}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-2 text-xs font-medium text-[var(--ui-text)] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
                  Backup JSON
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!confirmClearCache) {
                      setConfirmClearCache(true);
                      setTimeout(() => setConfirmClearCache(false), 3000);
                      return;
                    }
                    setConfirmClearCache(false);
                    await clearAdangalRecords();
                    onRefreshCachedAdangal([]);
                    onNotify('Cleared cached Adangal database', 'info');
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium cursor-pointer ${
                    confirmClearCache
                      ? 'border-[var(--ui-danger)] bg-[var(--ui-danger)] text-white'
                      : 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-danger)]'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {confirmClearCache ? 'Confirm Clear' : 'Clear Cache'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: IMPORT / EXPORT CSV & JSON */}
      {tab === 'join' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5">
            <div className="text-xs font-semibold text-[var(--ui-text)]">
              Import & Spatial-Join Adangal CSV or JSON
            </div>
            <p className="text-[11px] text-[var(--ui-text-muted)]">
              RFC-4180 compliant parser safely handles quoted commas and Unicode Telugu Pattadar names, linking attributes directly onto map parcels.
            </p>

            <div>
              <span className="block text-[11px] font-medium text-[var(--ui-text)] mb-1">
                Match Polygons By Survey Field
              </span>
              <select
                value={joinKey}
                onChange={(e) => setJoinKey(e.target.value as 'lpmNo' | 'oldSurveyNo')}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
              >
                <option value="lpmNo">LPM / LP Number (LP_No.)</option>
                <option value="oldSurveyNo">Old Survey Number (Old Sy.No.)</option>
              </select>
            </div>

            <label className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer">
              <Upload className="w-4 h-4" />
              Select Adangal CSV / JSON File
              <input
                type="file"
                accept=".csv,.json"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={handleExportAdangalCSV}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-2.5 text-xs font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
          >
            <Download className="w-4 h-4 text-[var(--ui-accent)]" />
            Export Current Layer Adangal CSV
          </button>
        </div>
      )}
    </div>
  );
};
