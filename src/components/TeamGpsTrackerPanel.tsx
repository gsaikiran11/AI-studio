import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Crosshair,
  Eye,
  LogIn,
  LogOut,
  MapPin,
  Navigation,
  Radio,
  Route,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  WifiOff,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AdminGrantRecord,
  LiveLocationRecord,
  TrailPointRecord,
  UserProfileRecord,
} from '../types/gis';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../services/firebase';

export interface MyLocalGpsFix {
  lat: number;
  lon: number;
  easting: number;
  northing: number;
  accuracyM: number;
  altitudeM: number | null;
  headingDeg: number | null;
  speedMps: number | null;
  currentLpm: string;
  updatedAtMs: number;
}

interface TeamGpsTrackerPanelProps {
  authReady: boolean;
  currentUser: User | null;
  userProfile: UserProfileRecord | null;
  isAdmin: boolean;
  strictOfflineLock: boolean;
  sharingEnabled: boolean;
  trailRecordingEnabled: boolean;
  gpsActive: boolean;
  myLocalFix: MyLocalGpsFix | null;
  trackedUsers: LiveLocationRecord[];
  followedUserId: string | null;
  activeTrailUserId: string | null;
  activeTrailPoints: TrailPointRecord[];
  adminGrants: AdminGrantRecord[];
  onSignInGoogle: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onToggleSharing: (next: boolean) => void;
  onToggleTrailRecording: (next: boolean) => void;
  onToggleLocalGps: () => void;
  onZoomToUser: (rec: LiveLocationRecord) => void;
  onToggleFollowUser: (uid: string) => void;
  onToggleShowUserTrail: (uid: string) => void;
  onClearMyTrail: () => Promise<void>;
  onGrantAdmin: (uid: string, label: string) => Promise<void>;
  onRevokeAdmin: (uid: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function getComputedPresenceState(rec: LiveLocationRecord, nowMs: number): 'active' | 'idle' | 'offline' {
  if (rec.status === 'offline') return 'offline';
  const ageSec = (nowMs - rec.updatedAtMs) / 1000;
  if (ageSec <= 120 && rec.status === 'active') return 'active';
  if (ageSec <= 600) return 'idle';
  return 'offline';
}

function formatAge(ms: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (sec < 8) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ms).toLocaleDateString();
}

export const TeamGpsTrackerPanel: React.FC<TeamGpsTrackerPanelProps> = ({
  authReady,
  currentUser,
  userProfile,
  isAdmin,
  strictOfflineLock,
  sharingEnabled,
  trailRecordingEnabled,
  gpsActive,
  myLocalFix,
  trackedUsers,
  followedUserId,
  activeTrailUserId,
  activeTrailPoints,
  adminGrants,
  onSignInGoogle,
  onSignOut,
  onToggleSharing,
  onToggleTrailRecording,
  onToggleLocalGps,
  onZoomToUser,
  onToggleFollowUser,
  onToggleShowUserTrail,
  onClearMyTrail,
  onGrantAdmin,
  onRevokeAdmin,
  onNotify,
}) => {
  const [tab, setTab] = useState<'fleet' | 'broadcast' | 'access'>(
    isAdmin ? 'fleet' : 'broadcast'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'offline'>('all');
  const [signingIn, setSigningIn] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminLabel, setNewAdminLabel] = useState('');
  const [grantLoading, setGrantLoading] = useState(false);

  const nowMs = Date.now();

  const summary = useMemo(() => {
    let active = 0;
    let idle = 0;
    let offline = 0;
    for (const u of trackedUsers) {
      const state = getComputedPresenceState(u, nowMs);
      if (state === 'active') active++;
      else if (state === 'idle') idle++;
      else offline++;
    }
    return { active, idle, offline, total: trackedUsers.length };
  }, [trackedUsers, nowMs]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return trackedUsers.filter((u) => {
      const state = getComputedPresenceState(u, nowMs);
      if (statusFilter === 'active' && state === 'offline') return false;
      if (statusFilter === 'offline' && state !== 'offline') return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        (u.currentLpm || '').toLowerCase().includes(q)
      );
    });
  }, [trackedUsers, searchQuery, statusFilter, nowMs]);

  const handleCopyUid = () => {
    if (!currentUser) return;
    navigator.clipboard?.writeText(currentUser.uid);
    setCopiedUid(true);
    setTimeout(() => setCopiedUid(false), 1800);
    onNotify('User ID copied to clipboard', 'success');
  };

  const handleCopyCoords = (rec: LiveLocationRecord) => {
    const txt = `${rec.displayName} | ${rec.lat.toFixed(6)}, ${rec.lon.toFixed(6)} | UTM 43N ${rec.easting.toFixed(1)}E, ${rec.northing.toFixed(1)}N${rec.currentLpm ? ` | LPM ${rec.currentLpm}` : ''}`;
    navigator.clipboard?.writeText(txt);
    onNotify('Coordinates copied to clipboard', 'success');
  };

  const handleSignInClick = async () => {
    setSigningIn(true);
    try {
      await onSignInGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  const handleGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminUid.trim()) return;
    setGrantLoading(true);
    try {
      await onGrantAdmin(newAdminUid.trim(), newAdminLabel.trim() || 'Field Supervisor');
      setNewAdminUid('');
      setNewAdminLabel('');
    } finally {
      setGrantLoading(false);
    }
  };

  if (!authReady) {
    return (
      <div className="py-8 text-center text-xs text-[var(--ui-text-muted)]">
        Connecting to authentication service...
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Strict Offline Lock Notice */}
      {strictOfflineLock && (
        <div className="rounded-lg border border-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2.5 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
          <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div>
            <div className="font-semibold">Strict Offline Mode is Active</div>
            <div>
              Local GPS works offline, while live cloud broadcasting &amp; multi-user map sync resume once network access is enabled.
            </div>
          </div>
        </div>
      )}

      {/* Authentication Gate Card */}
      {!currentUser ? (
        <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-full bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold text-[var(--ui-text)]">
                Live Multi-User GPS Tracking
              </div>
              <p className="text-[11px] text-[var(--ui-text-muted)] mt-0.5 leading-relaxed">
                Sign in with Google to broadcast your exact field GNSS position in real time. Supervisors can monitor all active users, parcel LPM occupancy, and walk trails on the map.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={signingIn || strictOfflineLock}
            onClick={handleSignInClick}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-dark)] disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold cursor-pointer transition-colors"
          >
            <LogIn className="w-4 h-4" />
            {signingIn ? 'Opening Google Sign-In...' : 'Sign in with Google'}
          </button>

          <button
            type="button"
            onClick={onToggleLocalGps}
            className="w-full min-h-[40px] flex items-center justify-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] hover:bg-[var(--ui-bg-hover)] text-[var(--ui-text)] px-3 py-1.5 text-xs font-medium cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5 text-[var(--ui-accent)]" />
            {gpsActive ? 'Local Offline GPS: Active' : 'Use Local Offline GPS Only'}
          </button>
        </div>
      ) : (
        <>
          {/* Compact Authenticated User Strip */}
          <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-[var(--ui-text)] truncate">
                  {userProfile?.displayName || currentUser.displayName || 'Field User'}
                </span>
                {isAdmin && (
                  <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] shrink-0">
                    <ShieldCheck className="w-3 h-3" />
                    Supervisor
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-[var(--ui-text-muted)] mt-0.5">
                <span className="truncate">{currentUser.email}</span>
                <span>·</span>
                <button
                  type="button"
                  onClick={handleCopyUid}
                  className="inline-flex items-center gap-0.5 text-[var(--ui-accent)] hover:underline font-mono-tabular cursor-pointer shrink-0"
                  title="Copy your User ID"
                >
                  {copiedUid ? (
                    <>
                      <Check className="w-2.5 h-2.5" /> ID Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-2.5 h-2.5" /> Copy ID
                    </>
                  )}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onSignOut}
              title="Sign Out"
              className="w-9 h-9 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-danger)] flex items-center justify-center text-[var(--ui-text-muted)] cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          {/* Sub-Tabs */}
          <div className="grid grid-cols-2 sm:flex gap-1 rounded-lg bg-[var(--ui-bg-subtle)] p-1 border border-[var(--ui-border)]">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setTab('fleet')}
                className={`flex-1 rounded-md py-1.5 px-2 text-xs font-semibold cursor-pointer transition-colors ${
                  tab === 'fleet'
                    ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                    : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                All Users ({summary.total})
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('broadcast')}
              className={`flex-1 rounded-md py-1.5 px-2 text-xs font-semibold cursor-pointer transition-colors ${
                tab === 'broadcast'
                  ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                  : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
              }`}
            >
              My Live GPS
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setTab('access')}
                className={`col-span-2 sm:col-span-1 flex-1 rounded-md py-1.5 px-2 text-xs font-semibold cursor-pointer transition-colors ${
                  tab === 'access'
                    ? 'bg-[var(--ui-bg)] text-[var(--ui-accent)] shadow-xs'
                    : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                Access ({adminGrants.length + 1})
              </button>
            )}
          </div>

          {/* TAB 1: LIVE FLEET DIRECTORY (ADMIN / SUPERVISOR) */}
          {tab === 'fleet' && isAdmin && (
            <div className="space-y-2.5">
              {/* Presence KPI Strip */}
              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-1.5 px-2">
                  <div className="font-mono-tabular text-sm font-bold text-emerald-600">
                    {summary.active}
                  </div>
                  <div className="text-[10px] font-medium text-[var(--ui-text-muted)]">
                    Active Now
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-1.5 px-2">
                  <div className="font-mono-tabular text-sm font-bold text-amber-600">
                    {summary.idle}
                  </div>
                  <div className="text-[10px] font-medium text-[var(--ui-text-muted)]">
                    Idle (&lt;10m)
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-1.5 px-2">
                  <div className="font-mono-tabular text-sm font-bold text-[var(--ui-text-muted)]">
                    {summary.offline}
                  </div>
                  <div className="text-[10px] font-medium text-[var(--ui-text-muted)]">
                    Offline
                  </div>
                </div>
              </div>

              {/* Search + Status Filter */}
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[var(--ui-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by user or LPM..."
                    className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-accent)]"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'all' | 'active' | 'offline')
                  }
                  className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-2 py-1.5 text-xs text-[var(--ui-text)]"
                >
                  <option value="all">All</option>
                  <option value="active">Live</option>
                  <option value="offline">Offline</option>
                </select>
              </div>

              {/* Tracked Users List */}
              {filteredUsers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--ui-border)] p-5 text-center text-xs text-[var(--ui-text-muted)] space-y-1">
                  <div className="font-semibold text-[var(--ui-text)]">
                    No active user locations yet
                  </div>
                  <p className="text-[11px]">
                    Ask field users to sign in and enable &quot;Share My Live GPS&quot;, or turn on your own broadcast in &quot;My Live GPS&quot; to test live tracking.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
                  {filteredUsers.map((u) => {
                    const state = getComputedPresenceState(u, nowMs);
                    const isFollowed = followedUserId === u.uid;
                    const isTrailShown = activeTrailUserId === u.uid;
                    const speedKmh =
                      typeof u.speedMps === 'number' ? (u.speedMps * 3.6).toFixed(1) : null;

                    return (
                      <div
                        key={u.uid}
                        className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                          isFollowed
                            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
                            : 'border-[var(--ui-border)] bg-[var(--ui-bg)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                  state === 'active'
                                    ? 'bg-emerald-500 ring-2 ring-emerald-200'
                                    : state === 'idle'
                                      ? 'bg-amber-500'
                                      : 'bg-slate-400'
                                }`}
                              />
                              <span className="text-xs font-bold text-[var(--ui-text)] truncate">
                                {u.displayName}
                              </span>
                              {u.uid === currentUser.uid && (
                                <span className="text-[10px] font-semibold text-[var(--ui-accent)]">
                                  (You)
                                </span>
                              )}
                            </div>

                            <div className="font-mono-tabular text-[10.5px] text-[var(--ui-text-muted)] mt-0.5">
                              43N {u.easting.toFixed(1)}E, {u.northing.toFixed(1)}N · ±
                              {Math.round(u.accuracyM)}m
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--ui-text-muted)] mt-0.5">
                              <span>{formatAge(u.updatedAtMs, nowMs)}</span>
                              {u.currentLpm && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono-tabular font-semibold text-[var(--ui-accent)]">
                                    LPM {u.currentLpm}
                                  </span>
                                </>
                              )}
                              {speedKmh !== null && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono-tabular">{speedKmh} km/h</span>
                                </>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleCopyCoords(u)}
                            title="Copy exact coordinates"
                            className="p-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] hover:border-[var(--ui-accent)] text-[var(--ui-text-muted)] hover:text-[var(--ui-accent)] cursor-pointer shrink-0"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => onZoomToUser(u)}
                            className="min-h-[34px] flex items-center justify-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] hover:border-[var(--ui-accent)] text-[11px] font-semibold text-[var(--ui-text)] cursor-pointer"
                          >
                            <MapPin className="w-3 h-3 text-[var(--ui-accent)]" />
                            Locate
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleFollowUser(u.uid)}
                            className={`min-h-[34px] flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              isFollowed
                                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                                : 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] hover:border-[var(--ui-accent)] text-[var(--ui-text)]'
                            }`}
                          >
                            <Navigation className="w-3 h-3" />
                            {isFollowed ? 'Following' : 'Follow'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleShowUserTrail(u.uid)}
                            className={`min-h-[34px] flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              isTrailShown
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] hover:border-[var(--ui-accent)] text-[var(--ui-text)]'
                            }`}
                          >
                            <Route className="w-3 h-3" />
                            {isTrailShown
                              ? `Trail (${activeTrailPoints.length})`
                              : 'Trail'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: MY LIVE GPS BROADCAST */}
          {(tab === 'broadcast' || !isAdmin) && (
            <div className="space-y-3">
              {/* Broadcast Master Switch */}
              <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg)] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Radio
                      className={`w-4 h-4 ${
                        sharingEnabled && gpsActive
                          ? 'text-emerald-600 animate-pulse'
                          : 'text-[var(--ui-text-muted)]'
                      }`}
                    />
                    <div>
                      <div className="text-xs font-bold text-[var(--ui-text)]">
                        Share My Live GPS
                      </div>
                      <div className="text-[10.5px] text-[var(--ui-text-muted)]">
                        {sharingEnabled && gpsActive
                          ? 'Broadcasting high-accuracy GNSS live'
                          : 'Turn on to stream exact field position'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={strictOfflineLock}
                    onClick={() => onToggleSharing(!sharingEnabled)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      sharingEnabled
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-dark)] text-white'
                    } disabled:opacity-50`}
                  >
                    {sharingEnabled ? 'Live On' : 'Start Sharing'}
                  </button>
                </div>

                {/* Walk Breadcrumb Trail Recording Toggle */}
                <label className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ui-border-soft)] cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[var(--ui-text)]">
                      Record Walk Breadcrumb Trail
                    </div>
                    <div className="text-[10px] text-[var(--ui-text-muted)]">
                      Logs a path point every ≥15 m of movement
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={trailRecordingEnabled}
                    onChange={(e) => onToggleTrailRecording(e.target.checked)}
                    className="w-4 h-4 accent-[var(--ui-accent)] cursor-pointer"
                  />
                </label>
              </div>

              {/* Current Fix Readout */}
              {myLocalFix ? (
                <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--ui-text-muted)]">
                      Current Device GNSS Fix
                    </span>
                    <span className="font-mono-tabular text-[11px] font-semibold text-emerald-600">
                      ±{myLocalFix.accuracyM.toFixed(1)} m
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-[var(--ui-bg)] border border-[var(--ui-border-soft)] p-2">
                      <div className="text-[10px] text-[var(--ui-text-muted)]">WGS84 Lat / Lon</div>
                      <div className="font-mono-tabular font-semibold text-[var(--ui-text)] mt-0.5">
                        {myLocalFix.lat.toFixed(6)}°, {myLocalFix.lon.toFixed(6)}°
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--ui-bg)] border border-[var(--ui-border-soft)] p-2">
                      <div className="text-[10px] text-[var(--ui-text-muted)]">UTM Zone 43N</div>
                      <div className="font-mono-tabular font-semibold text-[var(--ui-text)] mt-0.5">
                        {myLocalFix.easting.toFixed(1)}E, {myLocalFix.northing.toFixed(1)}N
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ui-text-muted)]">
                    <span>
                      Parcel:{' '}
                      <strong className="font-mono-tabular text-[var(--ui-accent)]">
                        {myLocalFix.currentLpm ? `LPM ${myLocalFix.currentLpm}` : 'Outside parcels'}
                      </strong>
                    </span>
                    {myLocalFix.speedMps !== null && (
                      <span>
                        Speed:{' '}
                        <strong className="font-mono-tabular text-[var(--ui-text)]">
                          {(myLocalFix.speedMps * 3.6).toFixed(1)} km/h
                        </strong>
                      </span>
                    )}
                    {myLocalFix.headingDeg !== null && (
                      <span>
                        Heading:{' '}
                        <strong className="font-mono-tabular text-[var(--ui-text)]">
                          {Math.round(myLocalFix.headingDeg)}°
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--ui-border)] p-4 text-center text-xs text-[var(--ui-text-muted)]">
                  Waiting for GPS lock. Ensure browser location permission is allowed.
                </div>
              )}

              {/* Own Trail Preview & Clear Controls */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onToggleShowUserTrail(currentUser.uid)}
                  className={`flex-1 min-h-[38px] flex items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                    activeTrailUserId === currentUser.uid
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] hover:border-[var(--ui-accent)]'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  {activeTrailUserId === currentUser.uid ? 'Hide My Trail' : 'View My Trail'}
                </button>
                <button
                  type="button"
                  onClick={onClearMyTrail}
                  className="min-h-[38px] px-3 flex items-center justify-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] hover:border-[var(--ui-danger)] hover:text-[var(--ui-danger)] text-xs font-semibold text-[var(--ui-text-muted)] cursor-pointer"
                  title="Clear saved breadcrumb trail points"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: SUPERVISOR ACCESS CONTROL (ADMIN ONLY) */}
          {tab === 'access' && isAdmin && (
            <div className="space-y-3">
              <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-3 text-xs space-y-1">
                <div className="font-bold text-[var(--ui-text)]">Primary Owner Admin</div>
                <div className="font-mono-tabular text-[11px] text-[var(--ui-accent)]">
                  {BOOTSTRAPPED_ADMIN_EMAIL}
                </div>
                <p className="text-[10.5px] text-[var(--ui-text-muted)]">
                  To let another supervisor track all field users, ask them to tap &quot;Copy ID&quot; in their Live GPS panel and paste their User ID below.
                </p>
              </div>

              <form onSubmit={handleGrantSubmit} className="space-y-2">
                <input
                  type="text"
                  value={newAdminUid}
                  onChange={(e) => setNewAdminUid(e.target.value)}
                  placeholder="Paste User ID (UID)..."
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs font-mono-tabular text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-accent)]"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newAdminLabel}
                    onChange={(e) => setNewAdminLabel(e.target.value)}
                    placeholder="Supervisor name / label"
                    className="flex-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-accent)]"
                  />
                  <button
                    type="submit"
                    disabled={grantLoading || !newAdminUid.trim()}
                    className="flex items-center gap-1 rounded-lg bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-dark)] disabled:opacity-50 text-white px-3 py-2 text-xs font-semibold cursor-pointer shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Grant
                  </button>
                </div>
              </form>

              {adminGrants.length > 0 && (
                <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
                  {adminGrants.map((g) => (
                    <div
                      key={g.uid}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--ui-text)] truncate">
                          {g.label}
                        </div>
                        <div className="font-mono-tabular text-[10px] text-[var(--ui-text-muted)] truncate">
                          {g.uid}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRevokeAdmin(g.uid)}
                        className="p-1.5 rounded-lg text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] hover:bg-[var(--ui-bg-subtle)] cursor-pointer"
                        title="Revoke Supervisor access"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
