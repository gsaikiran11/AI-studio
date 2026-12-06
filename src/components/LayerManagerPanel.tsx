import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Unlock,
  ArrowUp,
  ArrowDown,
  Maximize2,
  Trash2,
  FolderSync,
  Plus,
  Sun,
  Moon,
  SunMedium,
  FolderX,
} from 'lucide-react';
import type { GISLayer, ThemeMode } from '../types/gis';
import { PWAInstallButton } from './PWAInstallBanner';

interface LayerManagerPanelProps {
  layers: GISLayer[];
  activeLayerId: string;
  onSelectActiveLayer: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onToggleLock: (id: string) => void;
  onChangeOpacity: (id: string, opacity: number) => void;
  onMoveLayer: (id: string, dir: 'up' | 'down') => void;
  onZoomToLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onCreateScratchLayer: (name: string, geomType: 'Polygon' | 'LineString' | 'Point') => void;
  connectedFolderName: string | null;
  onConnectLocalFolder: () => void;
  onDisconnectLocalFolder: () => void;
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
}

export const LayerManagerPanel: React.FC<LayerManagerPanelProps> = ({
  layers,
  activeLayerId,
  onSelectActiveLayer,
  onToggleVisibility,
  onToggleLock,
  onChangeOpacity,
  onMoveLayer,
  onZoomToLayer,
  onDeleteLayer,
  onCreateScratchLayer,
  connectedFolderName,
  onConnectLocalFolder,
  onDisconnectLocalFolder,
  theme,
  onChangeTheme,
}) => {
  const [showNewForm, setShowNewForm] = useState(false);
  const [newLayerName, setNewLayerName] = useState('Field Survey Parcels');
  const [newGeomType, setNewGeomType] = useState<'Polygon' | 'LineString' | 'Point'>('Polygon');

  // Display top-most zIndex first (like QGIS Layer Tree)
  const orderedLayers = [...layers].sort((a, b) => b.zIndex - a.zIndex);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLayerName.trim()) return;
    onCreateScratchLayer(newLayerName.trim(), newGeomType);
    setShowNewForm(false);
    setNewLayerName('Field Survey Layer');
  };

  return (
    <div className="space-y-4">
      {/* Workspace Theme & Offline App Install Bar */}
      <div className="space-y-2.5 pb-3 border-b border-[var(--ui-border)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ui-text)]">Display Theme</span>
          <PWAInstallButton />
        </div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)]">
          <button
            type="button"
            onClick={() => onChangeTheme('light')}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              theme === 'light'
                ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
            }`}
          >
            <SunMedium className="w-3.5 h-3.5" />
            Survey Light
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme('dark')}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              theme === 'dark'
                ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            QGIS Dark
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme('sunlight')}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              theme === 'sunlight'
                ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Sunlight
          </button>
        </div>
      </div>

      {/* Action Buttons: New Scratch Layer + Local Folder Access */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowNewForm((s) => !s)}
          className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ui-accent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          New Vector Layer
        </button>

        {connectedFolderName ? (
          <button
            type="button"
            onClick={onDisconnectLocalFolder}
            title={`Disconnect ${connectedFolderName}`}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--ui-danger)] hover:bg-[var(--ui-bg-hover)] whitespace-nowrap cursor-pointer"
          >
            <FolderX className="w-3.5 h-3.5" />
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={onConnectLocalFolder}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] whitespace-nowrap cursor-pointer"
          >
            <FolderSync className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            Local Folder
          </button>
        )}
      </div>

      {connectedFolderName && (
        <div className="text-[11px] text-[var(--ui-text-muted)]">
          Synced local directory: <strong className="text-[var(--ui-text)]">{connectedFolderName}</strong>
        </div>
      )}

      {/* New Scratch Layer Inline Form */}
      {showNewForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2.5"
        >
          <div className="text-xs font-semibold text-[var(--ui-text)]">
            Create Empty Offline Vector Layer
          </div>
          <input
            type="text"
            value={newLayerName}
            onChange={(e) => setNewLayerName(e.target.value)}
            placeholder="Layer name..."
            className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2.5 py-1.5 text-xs text-[var(--ui-text)]"
          />
          <div className="grid grid-cols-3 gap-1.5">
            {(['Polygon', 'LineString', 'Point'] as const).map((gt) => (
              <button
                key={gt}
                type="button"
                onClick={() => setNewGeomType(gt)}
                className={`py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                  newGeomType === gt
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
                    : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text-muted)]'
                }`}
              >
                {gt}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-3 py-1.5 text-xs font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[var(--ui-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] cursor-pointer"
            >
              Create Layer
            </button>
          </div>
        </form>
      )}

      {/* QGIS-Style Layer Stack */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-[var(--ui-text-muted)]">
          <span>Vector & Cadastral Layers ({orderedLayers.length})</span>
          <span>Click row to set active</span>
        </div>

        {orderedLayers.length === 0 ? (
          <div className="rounded-lg border border-[var(--ui-border)] p-6 text-center text-xs text-[var(--ui-text-muted)]">
            No vector layers loaded. Create a new layer or import a GeoJSON / Shapefile.
          </div>
        ) : (
          <div className="divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)] overflow-hidden">
            {orderedLayers.map((layer, idx) => {
              const isSelected = layer.id === activeLayerId;
              return (
                <div
                  key={layer.id}
                  onClick={() => onSelectActiveLayer(layer.id)}
                  className={`p-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-[var(--ui-accent-soft)]' : 'bg-[var(--ui-bg)] hover:bg-[var(--ui-bg-subtle)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-xs shrink-0 border"
                        style={{
                          backgroundColor: layer.symbology.fillColor,
                          borderColor: layer.symbology.strokeColor,
                        }}
                      />
                      <span className="text-xs font-semibold text-[var(--ui-text)] truncate">
                        {layer.name}
                      </span>
                    </div>

                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onToggleVisibility(layer.id)}
                        title={layer.visible ? 'Hide layer' : 'Show layer'}
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                      >
                        {layer.visible ? (
                          <Eye className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleLock(layer.id)}
                        title={layer.locked ? 'Unlock editing' : 'Lock layer'}
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                      >
                        {layer.locked ? (
                          <Lock className="w-3.5 h-3.5 text-[var(--ui-warning)]" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onZoomToLayer(layer.id)}
                        title="Zoom to layer extent"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onMoveLayer(layer.id, 'up')}
                        title="Move layer up"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={idx === orderedLayers.length - 1}
                        onClick={() => onMoveLayer(layer.id, 'down')}
                        title="Move layer down"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>

                      {layer.sourceType !== 'bundled' && (
                        <button
                          type="button"
                          onClick={() => onDeleteLayer(layer.id)}
                          title="Remove layer"
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ui-danger)] hover:bg-[var(--ui-bg-hover)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Clean Zero-Pill Metadata Line */}
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--ui-text-muted)] font-mono-tabular">
                    <span>{layer.nativeCRS}</span>
                    <span aria-hidden="true">·</span>
                    <span>{layer.featureCount.toLocaleString()} features</span>
                    <span aria-hidden="true">·</span>
                    <span>{layer.geometryType}</span>
                  </div>

                  {/* Opacity Slider */}
                  <div
                    className="mt-2 flex items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[10px] text-[var(--ui-text-muted)] w-12">Opacity</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={layer.opacity}
                      onChange={(e) => onChangeOpacity(layer.id, Number(e.target.value))}
                      className="flex-1 h-1.5 accent-[var(--ui-accent)] cursor-pointer"
                    />
                    <span className="font-mono-tabular text-[10px] text-[var(--ui-text)] w-8 text-right">
                      {Math.round(layer.opacity * 100)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
