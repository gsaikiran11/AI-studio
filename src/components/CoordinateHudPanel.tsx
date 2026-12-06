import React, { useState } from 'react';
import { Copy, Navigation, ArrowRightLeft, MousePointerClick, Trash2, MapPin } from 'lucide-react';
import proj4 from 'proj4';
import type { AreaUnit, LengthUnit } from '../types/gis';
import {
  convertFromMeters,
  convertFromSqm,
  convertToMeters,
  convertToSqm,
  formatDMS,
  fromLonLat4326,
  parseDMSInput,
  toLonLat4326,
  toUTM,
} from '../utils/projections';

export interface PickedCoordRecord {
  id: string;
  coord3857: [number, number];
  snappedLabel?: string;
}

interface CoordinateHudPanelProps {
  center3857: [number, number];
  pickedCoords: PickedCoordRecord[];
  onStartPickCoord: () => void;
  onClearPickedCoords: () => void;
  onJumpTo3857: (coord3857: [number, number], label: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const CoordinateHudPanel: React.FC<CoordinateHudPanelProps> = ({
  center3857,
  pickedCoords,
  onStartPickCoord,
  onClearPickedCoords,
  onJumpTo3857,
  onNotify,
}) => {
  const [tab, setTab] = useState<'goto' | 'pick' | 'units'>('goto');
  const [crsInputMode, setCrsInputMode] = useState<'utm43' | 'utm44' | 'wgs84'>('utm43');

  const initLonLat = toLonLat4326(center3857);
  const initUtm43 = toUTM(center3857, 'EPSG:32643');
  const initUtm44 = toUTM(center3857, 'EPSG:32644');

  const [latInput, setLatInput] = useState(initLonLat[1].toFixed(6));
  const [lonInput, setLonInput] = useState(initLonLat[0].toFixed(6));
  const [eastingInput, setEastingInput] = useState(initUtm43[0].toFixed(2));
  const [northingInput, setNorthingInput] = useState(initUtm43[1].toFixed(2));

  // Area & Length Unit Converter state
  const [areaVal, setAreaVal] = useState('1.00');
  const [areaUnit, setAreaUnit] = useState<AreaUnit>('acres');
  const [lenVal, setLenVal] = useState('20.00');
  const [lenUnit, setLenUnit] = useState<LengthUnit>('m');

  const handleGoTo = () => {
    try {
      if (crsInputMode === 'wgs84') {
        const lat = parseDMSInput(latInput);
        const lon = parseDMSInput(lonInput);
        if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
          onNotify(
            'Enter valid Latitude (-90..90) & Longitude (-180..180) in Decimal or DMS (e.g. 15° 43\' 12" N)',
            'warning'
          );
          return;
        }
        onJumpTo3857(fromLonLat4326([lon, lat]), `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`);
      } else {
        const e = Number(eastingInput);
        const n = Number(northingInput);
        if (Number.isNaN(e) || Number.isNaN(n)) {
          onNotify('Enter valid numeric Easting and Northing in meters', 'warning');
          return;
        }
        const epsg = crsInputMode === 'utm43' ? 'EPSG:32643' : 'EPSG:32644';
        const lonLat = proj4(epsg, 'EPSG:4326', [e, n]) as [number, number];
        onJumpTo3857(fromLonLat4326(lonLat), `${epsg} ${e.toFixed(1)}E, ${n.toFixed(1)}N`);
      }
    } catch {
      onNotify('Invalid coordinate projection input', 'error');
    }
  };

  const copyCoord3857 = (coord: [number, number], label?: string) => {
    const ll = toLonLat4326(coord);
    const u43 = toUTM(coord, 'EPSG:32643');
    const u44 = toUTM(coord, 'EPSG:32644');
    const text = `${label ? `${label} | ` : ''}UTM 43N: ${u43[0].toFixed(2)}E, ${u43[1].toFixed(2)}N | UTM 44N: ${u44[0].toFixed(2)}E, ${u44[1].toFixed(2)}N | WGS84: ${ll[1].toFixed(6)}, ${ll[0].toFixed(6)} | DMS: ${formatDMS(ll[1], true)} ${formatDMS(ll[0], false)}`;
    navigator.clipboard?.writeText(text);
    onNotify('Coordinates copied to clipboard', 'success');
  };

  const baseSqm = convertToSqm(Number(areaVal) || 0, areaUnit);
  const baseMeters = convertToMeters(Number(lenVal) || 0, lenUnit);

  return (
    <div className="space-y-4">
      {/* 3-Tab Segmented Control */}
      <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)]">
        <button
          type="button"
          onClick={() => setTab('goto')}
          className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            tab === 'goto'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
          }`}
        >
          Go-To & CRS
        </button>
        <button
          type="button"
          onClick={() => setTab('pick')}
          className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            tab === 'pick'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
          }`}
        >
          Pick on Map ({pickedCoords.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('units')}
          className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            tab === 'units'
              ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
              : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
          }`}
        >
          Survey Units
        </button>
      </div>

      {/* TAB 1: GO-TO & PROJECTION CONVERTER */}
      {tab === 'goto' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--ui-text-muted)]">
                Map Center Projections (Tap row to copy)
              </span>
              <button
                type="button"
                onClick={() => copyCoord3857(center3857, 'Map Center')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ui-accent)] hover:underline cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                Copy All
              </button>
            </div>
            <div className="font-mono-tabular text-xs space-y-1 text-[var(--ui-text)]">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `${initUtm43[0].toFixed(2)}, ${initUtm43[1].toFixed(2)}`
                  );
                  onNotify('Copied UTM 43N Easting, Northing', 'success');
                }}
                className="w-full flex justify-between hover:text-[var(--ui-accent)] cursor-pointer"
              >
                <span className="text-[var(--ui-text-muted)]">UTM 43N:</span>
                <span>
                  {initUtm43[0].toFixed(2)} E, {initUtm43[1].toFixed(2)} N
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `${initUtm44[0].toFixed(2)}, ${initUtm44[1].toFixed(2)}`
                  );
                  onNotify('Copied UTM 44N Easting, Northing', 'success');
                }}
                className="w-full flex justify-between hover:text-[var(--ui-accent)] cursor-pointer"
              >
                <span className="text-[var(--ui-text-muted)]">UTM 44N:</span>
                <span>
                  {initUtm44[0].toFixed(2)} E, {initUtm44[1].toFixed(2)} N
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `${initLonLat[1].toFixed(6)}, ${initLonLat[0].toFixed(6)}`
                  );
                  onNotify('Copied WGS84 Lat, Lon', 'success');
                }}
                className="w-full flex justify-between hover:text-[var(--ui-accent)] cursor-pointer"
              >
                <span className="text-[var(--ui-text-muted)]">WGS84 DD:</span>
                <span>
                  {initLonLat[1].toFixed(6)}°, {initLonLat[0].toFixed(6)}°
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `${formatDMS(initLonLat[1], true)} ${formatDMS(initLonLat[0], false)}`
                  );
                  onNotify('Copied DMS Coordinates', 'success');
                }}
                className="w-full flex justify-between hover:text-[var(--ui-accent)] cursor-pointer"
              >
                <span className="text-[var(--ui-text-muted)]">DMS:</span>
                <span>
                  {formatDMS(initLonLat[1], true)} · {formatDMS(initLonLat[0], false)}
                </span>
              </button>
            </div>
          </div>

          {/* Go-To Input */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-[var(--ui-text)]">
              Jump to Survey Coordinate
            </label>
            <div className="flex gap-1.5">
              {(['utm43', 'utm44', 'wgs84'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCrsInputMode(m)}
                  className={`flex-1 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    crsInputMode === m
                      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
                      : 'border-[var(--ui-border)] text-[var(--ui-text-muted)]'
                  }`}
                >
                  {m === 'utm43' ? 'EPSG:32643' : m === 'utm44' ? 'EPSG:32644' : 'Lat/Lon / DMS'}
                </button>
              ))}
            </div>

            {crsInputMode === 'wgs84' ? (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[11px] text-[var(--ui-text-muted)]">
                    Latitude (DD or DMS)
                  </span>
                  <input
                    type="text"
                    value={latInput}
                    onChange={(e) => setLatInput(e.target.value)}
                    placeholder="15.7204 or 15°43'13&quot;N"
                    className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
                  />
                </div>
                <div>
                  <span className="text-[11px] text-[var(--ui-text-muted)]">
                    Longitude (DD or DMS)
                  </span>
                  <input
                    type="text"
                    value={lonInput}
                    onChange={(e) => setLonInput(e.target.value)}
                    placeholder="77.9612 or 77°57'40&quot;E"
                    className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[11px] text-[var(--ui-text-muted)]">Easting X (m)</span>
                  <input
                    type="text"
                    value={eastingInput}
                    onChange={(e) => setEastingInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
                  />
                </div>
                <div>
                  <span className="text-[11px] text-[var(--ui-text-muted)]">Northing Y (m)</span>
                  <input
                    type="text"
                    value={northingInput}
                    onChange={(e) => setNorthingInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoTo}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer"
            >
              <Navigation className="w-3.5 h-3.5" />
              Locate & Drop Survey Pin
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: PICK COORDINATES ON MAP (8. Co-ordinates.js parity with snapping) */}
      {tab === 'pick' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onStartPickCoord}
              className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] py-2.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer"
            >
              <MousePointerClick className="w-4 h-4" />
              Pick Point / Corner on Map
            </button>
            {pickedCoords.length > 0 && (
              <button
                type="button"
                onClick={onClearPickedCoords}
                title="Clear picked pins"
                className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-2.5 text-[var(--ui-danger)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          <p className="text-[11px] text-[var(--ui-text-muted)]">
            Automatically snaps to parcel corner vertices and boundary edges when Snap is active.
          </p>

          {pickedCoords.length === 0 ? (
            <div className="rounded-lg border border-[var(--ui-border)] p-6 text-center text-xs text-[var(--ui-text-muted)]">
              No points picked yet. Tap <strong>Pick Point / Corner on Map</strong> to inspect exact UTM & WGS84 coordinates.
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
              {pickedCoords.map((item, idx) => {
                const ll = toLonLat4326(item.coord3857);
                const u43 = toUTM(item.coord3857, 'EPSG:32643');
                return (
                  <div key={item.id} className="p-2.5 space-y-1 font-mono-tabular text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[var(--ui-text)]">
                        #{pickedCoords.length - idx}{' '}
                        {item.snappedLabel && (
                          <span className="text-[10px] font-semibold text-[var(--ui-accent)]">
                            · {item.snappedLabel}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onJumpTo3857(
                              item.coord3857,
                              `43N ${u43[0].toFixed(1)}E, ${u43[1].toFixed(1)}N`
                            )
                          }
                          className="p-1 text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] rounded cursor-pointer"
                          title="Zoom to point"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyCoord3857(item.coord3857, `Point #${pickedCoords.length - idx}`)
                          }
                          className="p-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] rounded cursor-pointer"
                          title="Copy coordinates"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] text-[var(--ui-text)]">
                      43N: {u43[0].toFixed(2)} E, {u43[1].toFixed(2)} N
                    </div>
                    <div className="text-[11px] text-[var(--ui-text-muted)]">
                      DD: {ll[1].toFixed(6)}°, {ll[0].toFixed(6)}°
                    </div>
                    <div className="text-[10px] text-[var(--ui-text-muted)]">
                      DMS: {formatDMS(ll[1], true)} · {formatDMS(ll[0], false)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SURVEY AREA & CHAIN CONVERTER */}
      {tab === 'units' && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text)]">
              <ArrowRightLeft className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
              Land Extent / Area Converter
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                step="any"
                value={areaVal}
                onChange={(e) => setAreaVal(e.target.value)}
                className="flex-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
              />
              <select
                value={areaUnit}
                onChange={(e) => setAreaUnit(e.target.value as AreaUnit)}
                className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--ui-text)]"
              >
                <option value="acres">Acres</option>
                <option value="cents">Cents</option>
                <option value="guntas">Guntas</option>
                <option value="hectares">Hectares</option>
                <option value="sqm">Sq. Meters</option>
                <option value="sqft">Sq. Feet</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-2.5 font-mono-tabular text-xs">
              <div>
                <span className="text-[var(--ui-text-muted)]">Acres: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromSqm(baseSqm, 'acres').toFixed(4)}
                </strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Cents: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromSqm(baseSqm, 'cents').toFixed(2)}
                </strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Guntas: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromSqm(baseSqm, 'guntas').toFixed(2)}
                </strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Hectares: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromSqm(baseSqm, 'hectares').toFixed(4)}
                </strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Sq.m: </span>
                <strong className="text-[var(--ui-text)]">{baseSqm.toFixed(2)}</strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Sq.ft: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromSqm(baseSqm, 'sqft').toFixed(1)}
                </strong>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--ui-border)]">
            <div className="text-xs font-semibold text-[var(--ui-text)]">
              FMB Chain & Distance Converter
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                step="any"
                value={lenVal}
                onChange={(e) => setLenVal(e.target.value)}
                className="flex-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 font-mono-tabular text-xs text-[var(--ui-text)]"
              />
              <select
                value={lenUnit}
                onChange={(e) => setLenUnit(e.target.value as LengthUnit)}
                className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--ui-text)]"
              >
                <option value="m">Meters</option>
                <option value="links">Metric Links (0.2m)</option>
                <option value="chains">Metric Chains (20m)</option>
                <option value="ft">Feet</option>
                <option value="km">Kilometers</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-2.5 font-mono-tabular text-xs">
              <div>
                <span className="text-[var(--ui-text-muted)]">Meters: </span>
                <strong className="text-[var(--ui-text)]">{baseMeters.toFixed(2)}</strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Links: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromMeters(baseMeters, 'links').toFixed(1)}
                </strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Chains: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromMeters(baseMeters, 'chains').toFixed(3)}
                </strong>
              </div>
              <div>
                <span className="text-[var(--ui-text-muted)]">Feet: </span>
                <strong className="text-[var(--ui-text)]">
                  {convertFromMeters(baseMeters, 'ft').toFixed(2)}
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
