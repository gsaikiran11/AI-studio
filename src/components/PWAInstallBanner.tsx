import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, ShieldCheck, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ui-success)] whitespace-nowrap shrink-0">
        <ShieldCheck className="w-3.5 h-3.5" />
        Installed Offline App
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ui-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        Install Offline App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Smartphone className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
          Install on iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] p-5 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--ui-text)]">
                  Install on iPhone or iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-[var(--ui-text-muted)]">
                1. Tap the <strong>Share</strong> icon in your Safari toolbar.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong> for full offline field access.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg bg-[var(--ui-accent)] py-2 text-xs font-semibold text-white hover:bg-[var(--ui-accent-dark)]"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

interface OfflineIndicatorProps {
  strictOfflineLock: boolean;
  onOpenOfflinePanel: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  strictOfflineLock,
  onOpenOfflinePanel,
}) => {
  const isOnline = useOnlineStatus();

  if (isOnline && !strictOfflineLock) return null;

  return (
    <button
      type="button"
      onClick={onOpenOfflinePanel}
      title="View offline tile packs and storage status"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[45000] flex items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ui-text)] shadow-[var(--ui-shadow-sm)] hover:border-[var(--ui-accent)] transition-colors whitespace-nowrap cursor-pointer"
    >
      <WifiOff className="w-3.5 h-3.5 text-[var(--ui-warning)] shrink-0" />
      <span>
        {!isOnline
          ? 'Offline Field Mode · Using Local IndexedDB Cache'
          : 'Strict Offline Mode Active'}
      </span>
    </button>
  );
};

export const PWAInstallFloatingChip: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || isInstalled || (!isInstallable && !isIOS)) return null;

  return (
    <div className="fixed bottom-3 right-3 z-[44000] hidden sm:flex items-center gap-1.5 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg)] pl-2.5 pr-1.5 py-1.5 shadow-[var(--ui-shadow-sm)]">
      {isInstallable ? (
        <button
          type="button"
          onClick={install}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          Install Offline App
        </button>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text)] whitespace-nowrap">
          <Smartphone className="w-3.5 h-3.5 text-[var(--ui-accent)] shrink-0" />
          Safari: Share → Add to Home Screen
        </span>
      )}
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss install prompt"
        className="p-1 rounded-md text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

