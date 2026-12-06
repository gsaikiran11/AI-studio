import React, { useEffect, useState } from 'react';
import { X, ChevronUp, ChevronDown, Minus, Maximize2 } from 'lucide-react';

interface ResponsiveToolPanelProps {
  title: string;
  subtitle?: string;
  side?: 'left' | 'right';
  isOpen: boolean;
  isHiddenForPick?: boolean;
  autoMinimizeTrigger?: number;
  onClose: () => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export const ResponsiveToolPanel: React.FC<ResponsiveToolPanelProps> = ({
  title,
  subtitle,
  side = 'left',
  isOpen,
  isHiddenForPick = false,
  autoMinimizeTrigger = 0,
  onClose,
  headerActions,
  children,
}) => {
  const [mobileState, setMobileState] = useState<'minimized' | 'normal' | 'expanded'>('normal');
  const [desktopMinimized, setDesktopMinimized] = useState(false);

  // Reset collapse state when switching to a different tool
  useEffect(() => {
    setMobileState('normal');
    setDesktopMinimized(false);
  }, [title]);

  // Allow map-drawing tools (Measure, Digitize, Interactive Node Drag) to gently collapse mobile sheet so map is clear
  useEffect(() => {
    if (autoMinimizeTrigger > 0) {
      setMobileState('minimized');
    }
  }, [autoMinimizeTrigger]);

  if (!isOpen || isHiddenForPick) return null;

  return (
    <>
      {/* Desktop Anchored Floating Card (>= 768px) */}
      <aside
        className={`hidden md:flex flex-col fixed top-3 ${
          side === 'right' ? 'right-[66px]' : 'left-[66px]'
        } z-[48000] w-[388px] ${
          desktopMinimized ? 'h-auto' : 'max-h-[calc(100vh-28px)]'
        } rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] shadow-[var(--ui-shadow)] overflow-hidden transition-all duration-150`}
      >
        <div
          onDoubleClick={() => setDesktopMinimized((m) => !m)}
          className={`flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--ui-bg-subtle)] shrink-0 ${
            desktopMinimized ? '' : 'border-b border-[var(--ui-border)]'
          }`}
        >
          <div
            onClick={() => desktopMinimized && setDesktopMinimized(false)}
            className={`min-w-0 flex-1 ${desktopMinimized ? 'cursor-pointer' : ''}`}
          >
            <h2 className="text-sm font-semibold text-[var(--ui-text)] truncate">{title}</h2>
            {!desktopMinimized && subtitle && (
              <p className="text-[11px] text-[var(--ui-text-muted)] truncate mt-0.5">{subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={() => setDesktopMinimized((m) => !m)}
              title={desktopMinimized ? 'Expand panel' : 'Minimize panel to view map'}
              aria-label={desktopMinimized ? 'Expand panel' : 'Minimize panel'}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] transition-colors cursor-pointer"
            >
              {desktopMinimized ? (
                <Maximize2 className="w-3.5 h-3.5" />
              ) : (
                <Minus className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        {!desktopMinimized && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">{children}</div>
        )}
      </aside>

      {/* Mobile Responsive Slide-Up Bottom Sheet (< 768px) */}
      <aside
        className={`md:hidden fixed inset-x-0 bottom-0 z-[52000] flex flex-col rounded-t-2xl bg-[var(--ui-bg)] border-t border-[var(--ui-border)] shadow-[var(--ui-shadow)] transition-all duration-200 ${
          mobileState === 'expanded'
            ? 'h-[85vh]'
            : mobileState === 'minimized'
              ? 'h-auto'
              : 'max-h-[54vh]'
        }`}
      >
        {/* Tactile Drag / Height Cycle Handle */}
        <button
          type="button"
          onClick={() =>
            setMobileState((prev) =>
              prev === 'minimized' ? 'normal' : prev === 'normal' ? 'expanded' : 'normal'
            )
          }
          aria-label="Cycle sheet height"
          className="w-full pt-2 pb-1 flex flex-col items-center justify-center shrink-0 cursor-pointer"
        >
          <span className="w-10 h-1.5 rounded-full bg-[var(--ui-border-strong)]" />
        </button>

        <div
          className={`flex items-center justify-between gap-2 px-4 py-2 shrink-0 ${
            mobileState === 'minimized' ? 'pb-3' : 'border-b border-[var(--ui-border)]'
          }`}
        >
          <div
            onClick={() => mobileState === 'minimized' && setMobileState('normal')}
            className="min-w-0 flex-1 cursor-pointer"
          >
            <h2 className="text-sm font-semibold text-[var(--ui-text)] truncate">{title}</h2>
            {mobileState !== 'minimized' && subtitle && (
              <p className="text-[11px] text-[var(--ui-text-muted)] truncate">{subtitle}</p>
            )}
            {mobileState === 'minimized' && (
              <p className="text-[10px] text-[var(--ui-accent)] font-medium">
                Minimized for map interaction · Tap to expand
              </p>
            )}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={() =>
                setMobileState((prev) => (prev === 'minimized' ? 'normal' : 'minimized'))
              }
              aria-label={mobileState === 'minimized' ? 'Restore panel' : 'Minimize panel'}
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)]"
            >
              {mobileState === 'minimized' ? (
                <Maximize2 className="w-4 h-4 text-[var(--ui-accent)]" />
              ) : (
                <Minus className="w-4 h-4" />
              )}
            </button>
            {mobileState !== 'minimized' && (
              <button
                type="button"
                onClick={() =>
                  setMobileState((prev) => (prev === 'expanded' ? 'normal' : 'expanded'))
                }
                aria-label="Toggle full sheet height"
                className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)]"
              >
                {mobileState === 'expanded' ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronUp className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mobileState !== 'minimized' && (
          <div className="flex-1 overflow-y-auto p-4 pb-6 space-y-4">{children}</div>
        )}
      </aside>
    </>
  );
};
