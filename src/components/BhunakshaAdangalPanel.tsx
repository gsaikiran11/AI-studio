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
  AlertCircle,
  Loader2,
  ExternalLink,
  ClipboardPaste,
  Copy,
  Check,
  Terminal,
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
import {
  buildBhunakshaDirectUrl,
  deriveGisCode,
  extractCleanVillageCode,
  fetchBhunakshaWeblandPlot,
  parseBhunakshaWeblandPayload,
} from '../services/bhunakshaService';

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

function expandCustomPlotInput(raw: string): string[] {
  const parts = raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 1000) {
        for (let n = start; n <= end; n++) {
          out.push(String(n));
        }
        continue;
      }
    }
    out.push(part);
  }
  return Array.from(new Set(out));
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

  // --- Auto-detect Bhunaksha AP Parameters (`vsrno`, `gisCode`, `state`) ---
  const detectedIdentifiers = useMemo(() => {
    for (const r of layerFeatures.slice(0, 30)) {
      const props = r.feature.properties || {};
      const raw = props.bhucode ?? props.gisCode ?? props.villageCode;
      if (raw) {
        const vsrno = extractCleanVillageCode(raw);
        const gisCode = deriveGisCode(raw, vsrno);
        return { vsrno, gisCode };
      }
    }
    return { vsrno: '1306007', gisCode: 'B1306007_' };
  }, [layerFeatures]);

  const [vsrnoInput, setVsrnoInput] = useState(detectedIdentifiers.vsrno);
  const [gisCodeInput, setGisCodeInput] = useState(detectedIdentifiers.gisCode);
  const [gisCodeEditedManually, setGisCodeEditedManually] = useState(false);
  const [stateCodeInput, setStateCodeInput] = useState('28');
  const [skipCached, setSkipCached] = useState(true);
  const [customPlotsInput, setCustomPlotsInput] = useState('');

  // --- Single Plot Test / Fetch State ---
  const [singlePlotNo, setSinglePlotNo] = useState('4519');
  const [singleFetching, setSingleFetching] = useState(false);
  const [singleFetchedRecord, setSingleFetchedRecord] = useState<AdangalRecord | null>(null);
  const [singleFetchError, setSingleFetchError] = useState<string | null>(null);
  const [fetchingRowPlot, setFetchingRowPlot] = useState<string | null>(null);
  const [pasteModeOpen, setPasteModeOpen] = useState(false);
  const [rawPasteText, setRawPasteText] = useState('');
  const [geoHelpOpen, setGeoHelpOpen] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  // --- Bulk Village Cache Progress State ---
  const [fetchStatus, setFetchStatus] = useState<'idle' | 'running' | 'paused'>('idle');
  const [progress, setProgress] = useState({
    done: 0,
    total: 0,
    matched: 0,
    failed: 0,
    lastError: '',
    startedAt: 0,
  });

  const pauseFlagRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setVsrnoInput(detectedIdentifiers.vsrno);
    if (!gisCodeEditedManually) {
      setGisCodeInput(detectedIdentifiers.gisCode);
    }
  }, [detectedIdentifiers.vsrno, detectedIdentifiers.gisCode, gisCodeEditedManually]);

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

  const targetPlotNumbers = useMemo(() => {
    if (customPlotsInput.trim().length > 0) {
      return expandCustomPlotInput(customPlotsInput);
    }
    return allLayerPlotNumbers;
  }, [customPlotsInput, allLayerPlotNumbers]);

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
                cached.khataNo.toLowerCase().includes(q) ||
                cached.oldSurveyNo.toLowerCase().includes(q)))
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

  const resolveRequestParams = (plotNo: string) => {
    const cleanVsrno = extractCleanVillageCode(vsrnoInput);
    const cleanGisCode = gisCodeInput.trim() || `B${cleanVsrno}_`;
    const cleanState = stateCodeInput.replace(/\D+/g, '') || '28';
    return {
      vsrno: cleanVsrno,
      gisCode: cleanGisCode,
      plotNo: plotNo.trim(),
      state: cleanState,
    };
  };

  // --- Single Plot Fetch (Standalone Backend Proxy + Fallback) ---
  const handleFetchSinglePlot = async (plotToFetch?: string) => {
    const targetPlot = (plotToFetch ?? singlePlotNo).trim();
    if (!targetPlot) {
      onNotify('Enter a plot / LPM number to fetch.', 'warning');
      return;
    }
    if (strictOfflineLock) {
      onNotify('Disable Strict Offline Lock in Basemaps to fetch live Bhunaksha records.', 'warning');
      return;
    }
    if (!navigator.onLine) {
      onNotify('Internet connection required to query live Bhunaksha records.', 'warning');
      return;
    }

    const params = resolveRequestParams(targetPlot);
    if (plotToFetch) {
      setFetchingRowPlot(targetPlot);
    } else {
      setSingleFetching(true);
      setSingleFetchError(null);
      setSingleFetchedRecord(null);
    }

    try {
      const result = await fetchBhunakshaWeblandPlot(params);
      if (result.record) {
        await putSingleAdangalRecord(result.record);
        const allStored = await loadAdangalRecords();
        onRefreshCachedAdangal(allStored);
        if (!plotToFetch) {
          setSingleFetchedRecord(result.record);
        }
        onNotify(`Cached Webland Adangal for LPM ${targetPlot} offline`, 'success');
      } else {
        const errMsg =
          result.error || `No Webland Adangal data returned for LPM ${targetPlot}.`;
        if (!plotToFetch) {
          setSingleFetchError(errMsg);
        }
        onNotify(errMsg, 'warning');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!plotToFetch) setSingleFetchError(msg);
      onNotify(`Fetch failed: ${msg}`, 'error');
    } finally {
      if (plotToFetch) {
        setFetchingRowPlot(null);
      } else {
        setSingleFetching(false);
      }
    }
  };

  // --- Bulk Bhunaksha / Adangal Village Downloader ---
  const handleStartVillageCache = async () => {
    if (strictOfflineLock) {
      onNotify('Disable Strict Offline Lock in Basemaps to fetch live Bhunaksha records.', 'warning');
      return;
    }
    if (!navigator.onLine) {
      onNotify(
        'Internet connection required to cache village Adangal records for offline field use.',
        'warning'
      );
      return;
    }
    const cleanCode = extractCleanVillageCode(vsrnoInput);
    if (!cleanCode) {
      onNotify('Enter a valid numeric Bhunaksha Village Code (e.g. 1306007)', 'warning');
      return;
    }

    const queue = skipCached
      ? targetPlotNumbers.filter((p) => !cachedByLpm.has(p.toLowerCase()))
      : targetPlotNumbers;

    if (queue.length === 0) {
      onNotify('All targeted LPM plots are already cached in IndexedDB!', 'info');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    pauseFlagRef.current = false;
    setFetchStatus('running');
    const startedAt = Date.now();
    setProgress({ done: 0, total: queue.length, matched: 0, failed: 0, lastError: '', startedAt });

    let idx = 0;
    let done = 0;
    let matched = 0;
    let failed = 0;
    let lastError = '';
    const concurrency = 3;

    const worker = async () => {
      while (idx < queue.length && !controller.signal.aborted) {
        while (pauseFlagRef.current && !controller.signal.aborted) {
          await new Promise((res) => setTimeout(res, 250));
        }
        if (controller.signal.aborted) break;

        const plotNo = queue[idx++];
        try {
          const params = resolveRequestParams(plotNo);
          const result = await fetchBhunakshaWeblandPlot(params, controller.signal);
          if (result.record) {
            await putSingleAdangalRecord(result.record);
            matched++;
          } else if (result.error && result.error !== 'Aborted') {
            failed++;
            lastError = result.error;
          }
        } catch (err) {
          failed++;
          lastError = err instanceof Error ? err.message : String(err);
        }
        done++;
        setProgress({ done, total: queue.length, matched, failed, lastError, startedAt });

        if (matched === 0 && failed >= 5 && !controller.signal.aborted) {
          controller.abort();
          break;
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const allStored = await loadAdangalRecords();
    onRefreshCachedAdangal(allStored);
    setFetchStatus('idle');
    abortRef.current = null;

    if (matched === 0 && failed > 0 && lastError) {
      onNotify(`Stopped: ${lastError}`, 'error');
    } else if (!controller.signal.aborted) {
      onNotify(
        `Village cache complete: ${matched.toLocaleString()} Adangal records stored offline`,
        matched > 0 ? 'success' : 'info'
      );
    } else {
      onNotify(`Stopped caching (${matched.toLocaleString()} new records saved)`, 'info');
    }
  };

  const handleParsePastedResponse = async () => {
    const trimmed = rawPasteText.trim();
    if (!trimmed) return;
    const params = resolveRequestParams(singlePlotNo || '0');
    let parsedInput: unknown = trimmed;
    try {
      parsedInput = JSON.parse(trimmed);
    } catch {
      // Keep raw text/HTML for parseBhunakshaWeblandPayload extractor
    }
    const rec = parseBhunakshaWeblandPayload(parsedInput, params.vsrno, params.plotNo);
    if (!rec) {
      onNotify('Could not recognize Pattadar, Khata, or Extent fields in pasted text.', 'warning');
      return;
    }
    await putSingleAdangalRecord(rec);
    const allStored = await loadAdangalRecords();
    onRefreshCachedAdangal(allStored);
    setSingleFetchedRecord(rec);
    setSingleFetchError(null);
    setRawPasteText('');
    setPasteModeOpen(false);
    onNotify(`Parsed & cached Adangal for LPM ${rec.lpmNo} offline`, 'success');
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
        const rawArr = (
          Array.isArray(parsedJson)
            ? parsedJson
            : parsedJson.records || parsedJson.data || []
        ) as Array<Record<string, unknown>>;

        records = rawArr
          .map((r, i) => {
            const plotKey = String(r.lpmNo ?? r.plotNo ?? r['LP_No.'] ?? r['LPM No.'] ?? '').trim();
            const villKey = String(r.villageCode ?? r.vsrno ?? r.bhucode ?? detectedIdentifiers.vsrno);

            // Support raw Webland dumps `{ lpmNo, villageCode, raw }` generated by Same-Origin Fetcher
            if (r.raw !== undefined && r.raw !== null) {
              const extracted = parseBhunakshaWeblandPayload(r.raw, villKey, plotKey || String(i + 1));
              if (extracted) return extracted;
            }

            // Try parsing direct Webland object if fields use NIC Webland keys instead of AdangalRecord
            if (!r.pattadarName && !r['Pattadar N'] && !r.khataNo && !r['Khata No']) {
              const extracted = parseBhunakshaWeblandPayload(r, villKey, plotKey || String(i + 1));
              if (extracted) return extracted;
            }

            return {
              id: String(r.id ?? `${villKey}-${plotKey || i}`),
              villageName: String(r.villageName ?? r.Village ?? 'Village Cache'),
              villageCode: villKey,
              lpmNo: plotKey,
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
            } satisfies AdangalRecord;
          })
          .filter((r) => Boolean(r.lpmNo || r.pattadarName || r.khataNo));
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
            id: `${detectedIdentifiers.vsrno}-${lpmVal || r}`,
            villageName: 'Village Cache',
            villageCode: detectedIdentifiers.vsrno,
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
      `Bhunaksha_Cache_${vsrnoInput}.json`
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
              const rawLpm = String(p['LP_No.'] ?? '').trim();
              const lpmKey = rawLpm.toLowerCase();
              const cachedRec = cachedByLpm.get(lpmKey);
              const isEditing = editingId === id;
              const isFetchingThis = fetchingRowPlot === rawLpm;

              return (
                <div
                  key={id}
                  className="p-3 space-y-1.5 bg-[var(--ui-bg)] hover:bg-[var(--ui-bg-subtle)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-mono-tabular text-xs font-bold text-[var(--ui-text)]">
                      LP {rawLpm || '—'} · Sy{' '}
                      {String(p['Old Sy.No.'] || cachedRec?.oldSurveyNo || '—')}
                    </div>
                    <div className="flex items-center gap-1">
                      {rawLpm && !strictOfflineLock && (
                        <button
                          type="button"
                          disabled={isFetchingThis}
                          onClick={() => handleFetchSinglePlot(rawLpm)}
                          title="Fetch live Webland Adangal for this plot"
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--ui-border)] px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-[var(--ui-bg-hover)] disabled:opacity-50 cursor-pointer"
                        >
                          {isFetchingThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <CloudDownload className="w-3 h-3" />
                          )}
                          Webland
                        </button>
                      )}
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
                        {String(cachedRec?.pattadarName || p['Pattadar N'] || '—')}
                      </div>
                      {Boolean(cachedRec?.enjoyerName || cachedRec?.fatherName || p['Enjoyeer N']) && (
                        <div className="text-[11px] text-[var(--ui-text-muted)] break-words">
                          Enjoyer / Rel:{' '}
                          {String(
                            cachedRec?.enjoyerName ||
                              cachedRec?.fatherName ||
                              p['Enjoyeer N'] ||
                              '—'
                          )}
                        </div>
                      )}
                      <div className="text-[11px] text-[var(--ui-text-muted)] font-mono-tabular">
                        Khata {String(cachedRec?.khataNo || p['Khata No'] || '—')} ·{' '}
                        {String(cachedRec?.extentAcres || p['LP Extent'] || '—')} Ac ·{' '}
                        {String(cachedRec?.landNature || p.Nature || '—')} ·{' '}
                        {String(cachedRec?.landClassification || p.Classifica || '—')}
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

      {/* TAB 2: STANDALONE BULK VILLAGE & SINGLE PLOT WEBLAND CACHER */}
      {tab === 'cache' && (
        <div className="space-y-3.5">
          {/* Bhunaksha Parameter Configuration */}
          <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ui-text)]">
              <CloudDownload className="w-4 h-4 text-[var(--ui-accent)]" />
              Standalone Bhunaksha Webland Downloader
            </div>
            <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
              Fetches live records directly through the built-in server proxy from AP Bhunaksha Webland and stores them offline in IndexedDB.
            </p>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <span className="block text-[10px] font-medium text-[var(--ui-text-muted)] mb-1">
                  Village (vsrno)
                </span>
                <input
                  type="text"
                  value={vsrnoInput}
                  onChange={(e) => {
                    const next = e.target.value;
                    setVsrnoInput(next);
                    if (!gisCodeEditedManually) {
                      const digits = extractCleanVillageCode(next);
                      setGisCodeInput(`B${digits}_`);
                    }
                  }}
                  placeholder="1306007"
                  disabled={fetchStatus !== 'idle'}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                />
              </div>

              <div>
                <span className="block text-[10px] font-medium text-[var(--ui-text-muted)] mb-1">
                  GIS Code
                </span>
                <input
                  type="text"
                  value={gisCodeInput}
                  onChange={(e) => {
                    setGisCodeEditedManually(true);
                    setGisCodeInput(e.target.value);
                  }}
                  placeholder="B1306007_"
                  disabled={fetchStatus !== 'idle'}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                />
              </div>

              <div>
                <span className="block text-[10px] font-medium text-[var(--ui-text-muted)] mb-1">
                  State Code
                </span>
                <input
                  type="text"
                  value={stateCodeInput}
                  onChange={(e) => setStateCodeInput(e.target.value)}
                  placeholder="28"
                  disabled={fetchStatus !== 'idle'}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                />
              </div>
            </div>

            {/* Single Plot Quick Fetch & Verify */}
            <div className="pt-1 border-t border-[var(--ui-border-soft)] space-y-2">
              <span className="block text-[10.5px] font-semibold text-[var(--ui-text)]">
                Quick Single Plot Lookup &amp; Cache
              </span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={singlePlotNo}
                  onChange={(e) => setSinglePlotNo(e.target.value)}
                  placeholder="Plot / LP No. (e.g. 4519)"
                  className="flex-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                />
                <button
                  type="button"
                  disabled={singleFetching || fetchStatus !== 'idle'}
                  onClick={() => handleFetchSinglePlot()}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-bg)] hover:bg-[var(--ui-accent-soft)] disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-[var(--ui-accent)] cursor-pointer shrink-0"
                >
                  {singleFetching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5" />
                  )}
                  Fetch Plot
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <a
                  href={buildBhunakshaDirectUrl(resolveRequestParams(singlePlotNo || '4519'))}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--ui-accent)] hover:underline font-medium"
                >
                  <ExternalLink className="w-3 h-3" />
                  Open Direct Bhunaksha Link
                </a>
                <span className="text-[var(--ui-text-muted)]">·</span>
                <button
                  type="button"
                  onClick={() => setPasteModeOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] font-medium cursor-pointer"
                >
                  <ClipboardPaste className="w-3 h-3" />
                  {pasteModeOpen ? 'Hide Paste Box' : 'Paste Response'}
                </button>
              </div>

              {pasteModeOpen && (
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] p-2 space-y-2">
                  <textarea
                    rows={3}
                    value={rawPasteText}
                    onChange={(e) => setRawPasteText(e.target.value)}
                    placeholder="Paste JSON or text copied from Bhunaksha link..."
                    className="w-full rounded border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-2 font-mono-tabular text-[11px] text-[var(--ui-text)]"
                  />
                  <button
                    type="button"
                    onClick={handleParsePastedResponse}
                    className="w-full rounded-lg bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-dark)] text-white py-1.5 text-xs font-semibold cursor-pointer"
                  >
                    Parse &amp; Save Plot {singlePlotNo || '—'} Offline
                  </button>
                </div>
              )}

              {singleFetchError && (
                <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-2 flex items-start gap-1.5 text-[11px] text-red-700 dark:text-red-300">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{singleFetchError}</span>
                </div>
              )}

              {singleFetchedRecord && (
                <div className="rounded-lg border border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5 text-[11px] space-y-1">
                  <div className="flex items-center justify-between font-bold text-emerald-800 dark:text-emerald-300">
                    <span>
                      LPM {singleFetchedRecord.lpmNo} · Sy {singleFetchedRecord.oldSurveyNo || '—'}
                    </span>
                    <span className="font-mono-tabular">
                      Khata {singleFetchedRecord.khataNo || '—'}
                    </span>
                  </div>
                  <div className="text-[var(--ui-text)] font-medium">
                    {singleFetchedRecord.pattadarName || '—'}
                  </div>
                  {singleFetchedRecord.enjoyerName && (
                    <div className="text-[var(--ui-text-muted)]">
                      Enjoyer: {singleFetchedRecord.enjoyerName}
                    </div>
                  )}
                  <div className="font-mono-tabular text-[10.5px] text-[var(--ui-text-muted)]">
                    Extent: {singleFetchedRecord.extentAcres || '—'} Ac ·{' '}
                    {singleFetchedRecord.landNature || '—'} ·{' '}
                    {singleFetchedRecord.landClassification || '—'}
                  </div>
                </div>
              )}
            </div>

            {/* Bulk Cache Controls */}
            <div className="pt-2 border-t border-[var(--ui-border-soft)] space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[var(--ui-text-muted)]">
                <span>Target Plots: {targetPlotNumbers.length.toLocaleString()}</span>
                <span>Cached Offline: {cachedAdangal.length.toLocaleString()}</span>
              </div>

              <div>
                <span className="block text-[10px] font-medium text-[var(--ui-text-muted)] mb-1">
                  Optional Custom Plot List / Range (leave blank to cache all layer plots)
                </span>
                <input
                  type="text"
                  value={customPlotsInput}
                  onChange={(e) => setCustomPlotsInput(e.target.value)}
                  placeholder="e.g. 4519, 4520 or 4500-4550"
                  disabled={fetchStatus !== 'idle'}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--ui-text)]"
                />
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
                      {progress.matched} saved
                      {progress.failed > 0 ? ` · ${progress.failed} err` : ''} · ETA {etaSec}s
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

                  {progress.lastError && (
                    <div className="text-[10.5px] text-amber-700 dark:text-amber-300 truncate">
                      Last warning: {progress.lastError}
                    </div>
                  )}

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

            {/* Same-Origin Indian Browser Fallback (No Worker / Bypasses Cloud Geo-Block) */}
            <div className="pt-2 border-t border-[var(--ui-border-soft)] space-y-2">
              <button
                type="button"
                onClick={() => setGeoHelpOpen((v) => !v)}
                className="w-full flex items-center justify-between text-left text-[11px] font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  Bypass IP Geo-Block (Run Bulk Fetch from Your Browser)
                </span>
                <span>{geoHelpOpen ? 'Hide' : 'Show'}</span>
              </button>

              {geoHelpOpen && (
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] p-2.5 space-y-2 text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
                  <div>
                    Because <strong>bhunaksha.ap.gov.in</strong> blocks servers outside India, run this standalone script directly inside an open Bhunaksha tab on your Indian connection (no worker needed):
                  </div>
                  <ol className="list-decimal pl-4 space-y-1 text-[var(--ui-text)]">
                    <li>
                      Open{' '}
                      <a
                        href="https://bhunaksha.ap.gov.in/bhunakshalpm/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--ui-accent)] font-semibold hover:underline inline-flex items-center gap-0.5"
                      >
                        bhunaksha.ap.gov.in/bhunakshalpm/ <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                    <li>Press F12 → Console, paste the copied script &amp; press Enter.</li>
                    <li>Import the auto-downloaded JSON file below to cache &amp; join offline.</li>
                  </ol>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const p = resolveRequestParams('');
                        const pendingPlots = skipCached
                          ? targetPlotNumbers.filter((pl) => !cachedByLpm.has(pl.toLowerCase()))
                          : targetPlotNumbers;
                        const scriptText = `(async()=>{const vsrno=${JSON.stringify(p.vsrno)},gisCode=${JSON.stringify(p.gisCode)},state=${JSON.stringify(p.state)},plots=${JSON.stringify(pendingPlots)};const out=[];let i=0;const w=async()=>{while(i<plots.length){const pl=plots[i++];try{const r=await fetch('/bhunakshalpm/rest/ManagementService/getweblanddata?'+new URLSearchParams({vsrno,gisCode,plotNo:pl,state}));const t=await r.text();let d=t;try{d=JSON.parse(t)}catch{}out.push({lpmNo:pl,villageCode:vsrno,raw:d});}catch{}if(out.length%25===0)console.log('Fetched',out.length,'/',plots.length);}};await Promise.all([w(),w(),w(),w()]);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({vsrno,gisCode,records:out})],{type:'application/json'}));a.download='Bhunaksha_Webland_'+vsrno+'.json';a.click();console.log('Done! Downloaded',out.length,'records');})();`;
                        navigator.clipboard?.writeText(scriptText);
                        setCopiedScript(true);
                        setTimeout(() => setCopiedScript(false), 2000);
                        onNotify(
                          `Copied browser fetcher for ${pendingPlots.length.toLocaleString()} plot(s)`,
                          'success'
                        );
                      }}
                      className="flex items-center justify-center gap-1 rounded-lg bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-dark)] text-white py-1.5 px-2 text-[11px] font-semibold cursor-pointer"
                    >
                      {copiedScript ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedScript ? 'Copied Script!' : 'Copy Fetch Script'}
                    </button>

                    <label className="flex items-center justify-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] hover:border-[var(--ui-accent)] text-[var(--ui-text)] py-1.5 px-2 text-[11px] font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
                      Import JSON
                      <input
                        type="file"
                        accept=".json"
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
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
              Import &amp; Spatial-Join Adangal CSV or JSON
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
