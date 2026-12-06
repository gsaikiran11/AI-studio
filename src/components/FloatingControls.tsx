import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Layers,
  Globe,
  Ruler,
  LocateFixed,
  Palette,
  Search,
  Table2,
  PenTool,
  Cpu,
  Scissors,
  BookOpen,
  FileSpreadsheet,
  FolderInput,
  Download,
  Compass,
  Plus,
  Minus,
  Settings2,
  Move,
  Eye,
  EyeOff,
  RotateCcw,
  Check,
  Crosshair,
  X,
  Users,
} from 'lucide-react';
import type { ControlPositionConfig, ToolId } from '../types/gis';
import { formatDMS, toLonLat4326, toUTM } from '../utils/projections';

export const DEFAULT_CONTROLS: ControlPositionConfig[] = [
  // Left column tools (matches gsaikiran11/GIS floating circular strip)
  { id: 'zoom', name: 'Zoom In/Out', anchor: 'left', x: 12, y: 12, visible: true },
  { id: 'measure', name: 'Measure Tool', anchor: 'left', x: 12, y: 108, visible: true },
  { id: 'geolocate', name: 'My GPS Location', anchor: 'left', x: 12, y: 160, visible: true },
  { id: 'team-gps', name: 'Live User GPS Tracker', anchor: 'left', x: 12, y: 212, visible: true },
  { id: 'style', name: 'Symbology & Labels', anchor: 'left', x: 12, y: 264, visible: true },
  { id: 'search', name: 'Search Parcels', anchor: 'left', x: 12, y: 316, visible: true },
  { id: 'subdivide', name: 'Parcel Subdivision', anchor: 'left', x: 12, y: 368, visible: true },
  { id: 'digitize', name: 'QGIS Digitize & CAD', anchor: 'left', x: 12, y: 420, visible: true },
  { id: 'geoprocess', name: 'Geoprocessing', anchor: 'left', x: 12, y: 472, visible: true },
  { id: 'import', name: 'Import GIS Data', anchor: 'left', x: 12, y: 524, visible: true },
  { id: 'export', name: 'Export Layers', anchor: 'left', x: 12, y: 576, visible: true },

  // Right column tools
  { id: 'north', name: 'North & Rotation', anchor: 'right', x: 12, y: 12, useRight: true, right: 12, visible: true },
  { id: 'layers', name: 'Layer Switcher', anchor: 'right', x: 12, y: 64, useRight: true, right: 12, visible: true },
  { id: 'basemaps', name: 'Offline Basemaps', anchor: 'right', x: 12, y: 116, useRight: true, right: 12, visible: true },
  { id: 'table', name: 'Attribute Table', anchor: 'right', x: 12, y: 168, useRight: true, right: 12, visible: true },
  { id: 'adangal', name: 'Bhunaksha / Adangal', anchor: 'right', x: 12, y: 220, useRight: true, right: 12, visible: true },
  { id: 'fmb', name: 'FMB Sketch & Print', anchor: 'right', x: 12, y: 272, useRight: true, right: 12, visible: true },

  // Bottom-left Coordinate HUD
  {
    id: 'coords',
    name: 'Coordinate HUD',
    anchor: 'bottom-left',
    x: 12,
    y: 12,
    useBottom: true,
    bottom: 12,
    visible: true,
  },
];

interface FloatingControlsProps {
  controls: ControlPositionConfig[];
  onChangeControls: (next: ControlPositionConfig[]) => void;
  activeTool: ToolId | null;
  onToggleTool: (tool: ToolId) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  rotationRad: number;
  onResetNorth: () => void;
  gpsActive: boolean;
  onToggleGPS: () => void;
  liveUsersCount?: number;
  liveSharingActive?: boolean;
  layerCount: number;
  cursor3857: [number, number];
  zoomLevel: number;
  attributeDockOpen: boolean;
  onToggleAttributeDock: () => void;
}

const TOOL_ICONS: Record<string, React.ReactNode> = {
  zoom: <Plus className="w-4 h-4" />,
  north: <Compass className="w-4 h-4" />,
  coords: <Crosshair className="w-4 h-4" />,
  layers: <Layers className="w-5 h-5" />,
  basemaps: <Globe className="w-5 h-5" />,
  measure: <Ruler className="w-5 h-5" />,
  geolocate: <LocateFixed className="w-5 h-5" />,
  'team-gps': <Users className="w-5 h-5" />,
  style: <Palette className="w-5 h-5" />,
  search: <Search className="w-5 h-5" />,
  table: <Table2 className="w-5 h-5" />,
  digitize: <PenTool className="w-5 h-5" />,
  geoprocess: <Cpu className="w-5 h-5" />,
  subdivide: <Scissors className="w-5 h-5" />,
  adangal: <BookOpen className="w-5 h-5" />,
  fmb: <FileSpreadsheet className="w-5 h-5" />,
  import: <FolderInput className="w-5 h-5" />,
  export: <Download className="w-5 h-5" />,
};

export const FloatingControls: React.FC<FloatingControlsProps> = ({
  controls,
  onChangeControls,
  activeTool,
  onToggleTool,
  onZoomIn,
  onZoomOut,
  rotationRad,
  onResetNorth,
  gpsActive,
  onToggleGPS,
  liveUsersCount = 0,
  liveSharingActive = false,
  layerCount,
  cursor3857,
  zoomLevel,
  attributeDockOpen,
  onToggleAttributeDock,
}) => {
  const [managerOpen, setManagerOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [coordDisplayMode, setCoordDisplayMode] = useState<'utm43' | 'wgs84' | 'dms'>('utm43');
  const [viewport, setViewport] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const dragRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    origLeft: number;
    origTop: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Merge any newly introduced DEFAULT_CONTROLS so upgraded workspaces never miss buttons
  const normalizedControls = useMemo(() => {
    const byId = new globalThis.Map(controls.map((c) => [c.id, c]));
    const merged: ControlPositionConfig[] = [];
    for (const def of DEFAULT_CONTROLS) {
      merged.push(byId.get(def.id) || { ...def });
    }
    return merged;
  }, [controls]);

  // Deterministically compute non-overlapping coordinates across ANY screen height (mobile portrait, landscape, desktop)
  const resolvedLayout = useMemo(() => {
    const map = new globalThis.Map<string, { left: number; top: number }>();
    const btnSize = 44;
    const gap = 8;
    const bottomReserve = 62; // Space reserved for Coordinate HUD & ScaleLine at bottom
    const maxColY = Math.max(140, viewport.h - bottomReserve);

    let leftCol = 0;
    let leftCursorY = 12;

    let rightCol = 0;
    let rightCursorY = 12;

    for (const c of normalizedControls) {
      if (!c.visible && !editMode) continue;

      const itemH = c.id === 'zoom' ? 88 : c.id === 'coords' ? 38 : btnSize;

      // Custom-dragged controls stay at their user-chosen coordinate (clamped safely on-screen)
      if (c.customDragged) {
        const rawLeft = c.useRight ? viewport.w - (c.right ?? 12) - btnSize : c.x;
        const rawTop = c.useBottom ? viewport.h - (c.bottom ?? 12) - itemH : c.y;
        const maxLeft = Math.max(8, viewport.w - (c.id === 'coords' ? 230 : btnSize + 8));
        const maxTop = Math.max(8, viewport.h - itemH - 8);
        map.set(c.id, {
          left: Math.max(8, Math.min(maxLeft, rawLeft)),
          top: Math.max(8, Math.min(maxTop, rawTop)),
        });
        continue;
      }

      // Bottom-left Coordinate HUD
      if (c.anchor === 'bottom-left' || c.useBottom) {
        map.set(c.id, {
          left: 12,
          top: Math.max(8, viewport.h - (c.bottom ?? 12) - itemH),
        });
        continue;
      }

      // Auto-flowing Left Column(s) — zero overlap even on short mobile viewports!
      if (c.anchor === 'left' && !c.useRight) {
        if (leftCursorY + itemH > maxColY && leftCursorY > 12) {
          leftCol += 1;
          leftCursorY = 12;
        }
        map.set(c.id, {
          left: 12 + leftCol * (btnSize + gap),
          top: leftCursorY,
        });
        leftCursorY += itemH + gap;
        continue;
      }

      // Auto-flowing Right Column(s)
      if (rightCursorY + itemH > maxColY && rightCursorY > 12) {
        rightCol += 1;
        rightCursorY = 12;
      }
      map.set(c.id, {
        left: Math.max(8, viewport.w - 12 - btnSize - rightCol * (btnSize + gap)),
        top: rightCursorY,
      });
      rightCursorY += itemH + gap;
    }

    return map;
  }, [normalizedControls, editMode, viewport.w, viewport.h]);

  const handlePointerDown = (
    e: React.PointerEvent,
    ctrl: ControlPositionConfig,
    resolvedLeft: number,
    resolvedTop: number
  ) => {
    if (!editMode) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      id: ctrl.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origLeft: resolvedLeft,
      origTop: resolvedTop,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!editMode || !dragRef.current) return;
    const dx = e.clientX - dragRef.current.startClientX;
    const dy = e.clientY - dragRef.current.startClientY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      dragRef.current.moved = true;
    }
    const newLeft = Math.max(8, Math.min(viewport.w - 52, dragRef.current.origLeft + dx));
    const newTop = Math.max(8, Math.min(viewport.h - 52, dragRef.current.origTop + dy));
    const targetId = dragRef.current.id;

    onChangeControls(
      normalizedControls.map((c) =>
        c.id === targetId
          ? {
              ...c,
              x: newLeft,
              y: newTop,
              useRight: false,
              useBottom: false,
              customDragged: true,
            }
          : c
      )
    );
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const toggleVisibility = (id: string) => {
    onChangeControls(
      normalizedControls.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c))
    );
  };

  const showAllControls = () => {
    onChangeControls(normalizedControls.map((c) => ({ ...c, visible: true })));
  };

  const resetDefaults = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    setConfirmReset(false);
    onChangeControls(DEFAULT_CONTROLS.map((d) => ({ ...d, customDragged: false })));
  };

  // Format live coordinate readout
  const [lon, lat] = toLonLat4326(cursor3857);
  const [utmE, utmN] = toUTM(cursor3857, 'EPSG:32643');
  const approxScale = Math.max(
    100,
    Math.round((156543.03 * Math.cos((lat * Math.PI) / 180) * 96 * 39.37) / Math.pow(2, zoomLevel))
  );

  return (
    <>
      {/* ⚙️ Tool Manager & Position Customizer Trigger (Matches DRAGGABLE CONTROL POSITION MANAGER.js) */}
      <button
        type="button"
        onClick={() => setManagerOpen((prev) => !prev)}
        title="Tool Manager — Show/Hide & Reposition Floating Buttons"
        aria-label="Open Tool Manager"
        className={`fixed bottom-[48px] right-[12px] z-[46500] w-[44px] h-[44px] rounded-full flex items-center justify-center border transition-transform active:scale-95 cursor-pointer ${
          managerOpen || editMode
            ? 'bg-[var(--ui-accent)] text-white border-[var(--ui-accent)] shadow-lg'
            : 'bg-[var(--ui-bg)] text-[var(--ui-text)] border-[var(--ui-border)] shadow-[var(--ui-shadow-sm)] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)]'
        }`}
      >
        <Settings2 className="w-5 h-5" />
      </button>

      {/* ⚙️ Tool Manager Popover Panel */}
      {managerOpen && (
        <div className="fixed bottom-[100px] right-[12px] z-[56500] w-[286px] max-w-[calc(100vw-24px)] rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow-[var(--ui-shadow)] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-[var(--ui-bg-subtle)] border-b border-[var(--ui-border)]">
            <div>
              <div className="text-xs font-bold text-[var(--ui-text)]">Tool Manager</div>
              <div className="text-[10px] text-[var(--ui-text-muted)]">
                Toggle tools or drag to reposition
              </div>
            </div>
            <button
              type="button"
              onClick={() => setManagerOpen(false)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Drag Mode Switch */}
          <div className="p-2.5 border-b border-[var(--ui-border)] bg-[var(--ui-bg)]">
            <button
              type="button"
              onClick={() => {
                setEditMode((m) => !m);
                if (!editMode) setManagerOpen(false);
              }}
              className={`w-full flex items-center justify-center gap-2 rounded-lg py-2 px-3 text-xs font-semibold transition-colors cursor-pointer ${
                editMode
                  ? 'bg-[var(--ui-accent)] text-white'
                  : 'border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] hover:bg-[var(--ui-accent)] hover:text-white'
              }`}
            >
              <Move className="w-3.5 h-3.5" />
              {editMode ? 'Finish Dragging Positions' : 'Edit Button Positions (Drag)'}
            </button>
          </div>

          {/* Per-Tool Visibility Checklist */}
          <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--ui-border-soft)] px-2 py-1">
            {normalizedControls.map((ctrl) => (
              <label
                key={ctrl.id}
                className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--ui-bg-subtle)] cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[var(--ui-accent)] shrink-0">
                    {TOOL_ICONS[ctrl.id] || <Layers className="w-4 h-4" />}
                  </span>
                  <span className="text-xs font-medium text-[var(--ui-text)] truncate">
                    {ctrl.name}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={ctrl.visible}
                  onChange={() => toggleVisibility(ctrl.id)}
                  className="w-4 h-4 accent-[var(--ui-accent)] cursor-pointer shrink-0"
                />
              </label>
            ))}
          </div>

          {/* Footer Actions */}
          <div className="grid grid-cols-2 gap-1.5 p-2.5 border-t border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]">
            <button
              type="button"
              onClick={showAllControls}
              className="flex items-center justify-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] py-1.5 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
              Show All
            </button>
            <button
              type="button"
              onClick={resetDefaults}
              className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-semibold cursor-pointer ${
                confirmReset
                  ? 'border-[var(--ui-danger)] bg-[var(--ui-danger)] text-white'
                  : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {confirmReset ? 'Confirm Reset' : 'Reset Layout'}
            </button>
          </div>
        </div>
      )}

      {/* Edit Mode Floating Banner */}
      {editMode && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[56000] flex items-center gap-2 rounded-xl bg-[var(--ui-bg)] border-2 border-[var(--ui-accent)] px-3.5 py-2 shadow-[var(--ui-shadow)]">
          <span className="text-xs font-semibold text-[var(--ui-text)] whitespace-nowrap">
            Drag buttons anywhere · Tap eye to hide
          </span>
          <button
            type="button"
            onClick={resetDefaults}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer ${
              confirmReset
                ? 'border-[var(--ui-danger)] bg-[var(--ui-danger)] text-white'
                : 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {confirmReset ? 'Tap to Confirm' : 'Reset'}
          </button>
          <button
            type="button"
            onClick={() => setEditMode(false)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--ui-accent)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] whitespace-nowrap cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            Done
          </button>
        </div>
      )}

      {/* Render All Registered Floating Controls */}
      {normalizedControls.map((ctrl) => {
        if (!ctrl.visible && !editMode) return null;
        const pos = resolvedLayout.get(ctrl.id);
        if (!pos) return null;
        const ghostClass = !ctrl.visible && editMode ? 'opacity-35 grayscale' : '';

        // 1. Zoom Pair Control
        if (ctrl.id === 'zoom') {
          return (
            <div
              key={ctrl.id}
              style={{ left: pos.left, top: pos.top }}
              onPointerDown={(e) => handlePointerDown(e, ctrl, pos.left, pos.top)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`fixed z-[44000] flex flex-col rounded-2xl bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow-[var(--ui-shadow-sm)] overflow-visible select-none touch-none ${ghostClass} ${
                editMode
                  ? 'ring-2 ring-dashed ring-[var(--ui-accent)] cursor-grab active:cursor-grabbing'
                  : ''
              }`}
            >
              <button
                type="button"
                onClick={() => !editMode && onZoomIn()}
                title="Zoom In"
                aria-label="Zoom In"
                className="w-[44px] h-[44px] flex items-center justify-center text-[var(--ui-text)] hover:text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] rounded-t-2xl border-b border-[var(--ui-border)] cursor-pointer"
              >
                <Plus className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => !editMode && onZoomOut()}
                title="Zoom Out"
                aria-label="Zoom Out"
                className="w-[44px] h-[44px] flex items-center justify-center text-[var(--ui-text)] hover:text-[var(--ui-accent)] hover:bg-[var(--ui-bg-hover)] rounded-b-2xl cursor-pointer"
              >
                <Minus className="w-5 h-5" />
              </button>
              {editMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleVisibility(ctrl.id);
                  }}
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow flex items-center justify-center text-[var(--ui-text)]"
                >
                  {ctrl.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                </button>
              )}
            </div>
          );
        }

        // 2. North Arrow Control
        if (ctrl.id === 'north') {
          const deg = (rotationRad * 180) / Math.PI;
          return (
            <div
              key={ctrl.id}
              style={{ left: pos.left, top: pos.top }}
              onPointerDown={(e) => handlePointerDown(e, ctrl, pos.left, pos.top)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`fixed z-[44000] select-none touch-none ${ghostClass}`}
            >
              <button
                type="button"
                onClick={() => !editMode && onResetNorth()}
                title={`True North (${Math.round(deg)}°) — Click to snap North`}
                aria-label="Reset Map Rotation to North"
                className={`w-[44px] h-[44px] rounded-full bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow-[var(--ui-shadow-sm)] flex items-center justify-center text-[var(--ui-text)] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] transition-transform cursor-pointer ${
                  editMode ? 'ring-2 ring-dashed ring-[var(--ui-accent)] cursor-grab' : ''
                }`}
              >
                <Compass
                  className="w-5 h-5 transition-transform duration-150"
                  style={{ transform: `rotate(${deg}deg)` }}
                />
              </button>
              {editMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleVisibility(ctrl.id);
                  }}
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow flex items-center justify-center text-[var(--ui-text)]"
                >
                  {ctrl.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                </button>
              )}
            </div>
          );
        }

        // 3. Coordinate HUD Bar (Bottom-Left)
        if (ctrl.id === 'coords') {
          return (
            <div
              key={ctrl.id}
              style={{ left: pos.left, top: pos.top }}
              onPointerDown={(e) => handlePointerDown(e, ctrl, pos.left, pos.top)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`fixed z-[44000] flex items-center gap-1.5 rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] px-2.5 py-1.5 shadow-[var(--ui-shadow-sm)] select-none touch-none ${ghostClass} ${
                editMode ? 'ring-2 ring-dashed ring-[var(--ui-accent)] cursor-grab' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => !editMode && onToggleTool('coords')}
                title="Open Coordinate Picker & Survey Unit Converter"
                className="flex items-center gap-1.5 text-left cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5 text-[var(--ui-accent)] shrink-0" />
                <span className="font-mono-tabular text-[11px] font-medium text-[var(--ui-text)] whitespace-nowrap">
                  {coordDisplayMode === 'utm43' &&
                    `43N ${utmE.toFixed(1)}E, ${utmN.toFixed(1)}N`}
                  {coordDisplayMode === 'wgs84' && `${lat.toFixed(6)}°, ${lon.toFixed(6)}°`}
                  {coordDisplayMode === 'dms' && `${formatDMS(lat, true)} ${formatDMS(lon, false)}`}
                </span>
              </button>
              <span className="text-[var(--ui-border-strong)] text-xs" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={() =>
                  !editMode &&
                  setCoordDisplayMode((m) =>
                    m === 'utm43' ? 'wgs84' : m === 'wgs84' ? 'dms' : 'utm43'
                  )
                }
                title="Cycle UTM 43N / Lat-Lon / DMS"
                className="font-mono-tabular text-[10px] font-semibold text-[var(--ui-accent)] hover:underline whitespace-nowrap cursor-pointer"
              >
                {coordDisplayMode === 'utm43' ? 'UTM' : coordDisplayMode === 'wgs84' ? 'DD' : 'DMS'}
              </button>
              <span className="hidden sm:inline text-[var(--ui-border-strong)] text-xs" aria-hidden="true">
                ·
              </span>
              <span className="hidden sm:inline font-mono-tabular text-[10px] text-[var(--ui-text-muted)] whitespace-nowrap">
                Z{zoomLevel.toFixed(1)} · 1:{approxScale.toLocaleString()}
              </span>

              {editMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleVisibility(ctrl.id);
                  }}
                  className="ml-1 w-5 h-5 rounded-full bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)] flex items-center justify-center text-[var(--ui-text)]"
                >
                  {ctrl.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                </button>
              )}
            </div>
          );
        }

        // 4. Standard Circular 44x44 Tool Launchers (Matches solid white circular buttons in gsaikiran11/GIS)
        const toolId = ctrl.id as ToolId;
        const isActive =
          toolId === 'geolocate'
            ? gpsActive
            : toolId === 'table'
              ? attributeDockOpen
              : activeTool === toolId;

        return (
          <div
            key={ctrl.id}
            style={{ left: pos.left, top: pos.top }}
            onPointerDown={(e) => handlePointerDown(e, ctrl, pos.left, pos.top)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={`fixed z-[44000] select-none touch-none ${ghostClass}`}
          >
            <button
              type="button"
              onClick={() => {
                if (editMode) return;
                if (toolId === 'geolocate') {
                  onToggleGPS();
                } else if (toolId === 'table') {
                  onToggleAttributeDock();
                } else {
                  onToggleTool(toolId);
                }
              }}
              title={ctrl.name}
              aria-label={ctrl.name}
              className={`relative w-[44px] h-[44px] rounded-full flex items-center justify-center border transition-all duration-150 cursor-pointer ${
                isActive
                  ? 'bg-[var(--ui-accent)] border-[var(--ui-accent)] text-white ring-2 ring-[var(--ui-accent-soft)] scale-[1.04]'
                  : 'bg-[var(--ui-bg)] border-[var(--ui-border)] text-[var(--ui-text)] hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)] hover:scale-[1.05]'
              } shadow-[var(--ui-shadow-sm)] ${
                editMode ? 'ring-2 ring-dashed ring-[var(--ui-accent)] cursor-grab' : ''
              }`}
            >
              {TOOL_ICONS[toolId]}

              {toolId === 'layers' && layerCount > 0 && (
                <span
                  className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full font-mono-tabular text-[10px] font-bold flex items-center justify-center shadow ${
                    isActive
                      ? 'bg-white text-[var(--ui-accent)]'
                      : 'bg-[var(--ui-accent)] text-white'
                  }`}
                >
                  {layerCount}
                </span>
              )}

              {toolId === 'team-gps' && (liveUsersCount > 0 || liveSharingActive) && (
                <span
                  className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full font-mono-tabular text-[10px] font-bold flex items-center justify-center shadow ${
                    liveSharingActive
                      ? 'bg-emerald-600 text-white'
                      : isActive
                        ? 'bg-white text-[var(--ui-accent)]'
                        : 'bg-[var(--ui-accent)] text-white'
                  }`}
                >
                  {liveUsersCount > 0 ? liveUsersCount : '●'}
                </span>
              )}
            </button>

            {editMode && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleVisibility(ctrl.id);
                }}
                className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow flex items-center justify-center text-[var(--ui-text)]"
              >
                {ctrl.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
};
