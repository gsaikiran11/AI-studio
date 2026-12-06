import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type {
  AdminGrantRecord,
  LiveLocationRecord,
  LiveTrackingStatus,
  TrailPointRecord,
  UserProfileRecord,
} from '../types/gis';

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

function sanitizeId(raw: string): string {
  const cleaned = raw.trim().slice(0, 128);
  if (!cleaned || !ID_PATTERN.test(cleaned)) {
    throw new Error('Invalid identifier format.');
  }
  return cleaned;
}

function clampDisplayName(raw: string | null | undefined, email?: string | null): string {
  const fallback = email ? email.split('@')[0] : 'Field User';
  const trimmed = (raw || fallback).trim();
  return (trimmed || 'Field User').slice(0, 80);
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  return Date.now();
}

function clampLat(lat: number): number {
  return Math.max(-90, Math.min(90, Number.isFinite(lat) ? lat : 0));
}

function clampLon(lon: number): number {
  return Math.max(-180, Math.min(180, Number.isFinite(lon) ? lon : 0));
}

function clampAccuracy(acc: number): number {
  return Math.max(0, Math.min(100000, Number.isFinite(acc) ? acc : 0));
}

/**
 * Syncs the authenticated user's profile in `/users/{uid}` and returns the record.
 */
export async function syncUserProfileOnSignIn(user: User): Promise<UserProfileRecord | null> {
  const uid = sanitizeId(user.uid);
  const path = `users/${uid}`;
  const docRef = doc(db, 'users', uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const cleanName = clampDisplayName(user.displayName, user.email);
  const cleanEmail = (user.email || '').trim().slice(0, 160);
  const cleanPhoto =
    typeof user.photoURL === 'string' && user.photoURL.trim().length > 0
      ? user.photoURL.trim().slice(0, 512)
      : undefined;

  if (!existingSnap.exists()) {
    const createPayload: Record<string, unknown> = {
      uid,
      displayName: cleanName,
      email: cleanEmail,
      role: 'surveyor',
      sharingEnabled: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanPhoto) {
      createPayload.photoURL = cleanPhoto;
    }

    try {
      await setDoc(docRef, createPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }

    const now = Date.now();
    return {
      uid,
      displayName: cleanName,
      email: cleanEmail,
      photoURL: cleanPhoto,
      role: 'surveyor',
      sharingEnabled: true,
      createdAtMs: now,
      updatedAtMs: now,
    };
  }

  const data = existingSnap.data();
  const needsIdentitySync =
    data.displayName !== cleanName || (cleanPhoto && data.photoURL !== cleanPhoto);

  if (needsIdentitySync) {
    const updatePayload: Record<string, unknown> = {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    };
    if (cleanPhoto) {
      updatePayload.photoURL = cleanPhoto;
    }
    try {
      await updateDoc(docRef, updatePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return {
    uid,
    displayName: cleanName,
    email: String(data.email || cleanEmail),
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : cleanPhoto,
    role: data.role === 'supervisor' ? 'supervisor' : 'surveyor',
    sharingEnabled: data.sharingEnabled !== false,
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: Date.now(),
  };
}

export async function setUserSharingPreference(
  uidRaw: string,
  sharingEnabled: boolean
): Promise<void> {
  const uid = sanitizeId(uidRaw);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      sharingEnabled: Boolean(sharingEnabled),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function checkUserIsAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (user.email === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified) {
    return true;
  }
  const uid = sanitizeId(user.uid);
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch (error) {
    // Permission error or offline should not crash boot; report via structured handler only on unexpected rule denials
    if (error instanceof Error && error.message.toLowerCase().includes('offline')) {
      return false;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface PublishLocationInput {
  displayName: string;
  lat: number;
  lon: number;
  easting: number;
  northing: number;
  accuracyM: number;
  altitudeM?: number | null;
  headingDeg?: number | null;
  speedMps?: number | null;
  status: LiveTrackingStatus;
  currentLpm?: string | null;
}

/**
 * Publishes or updates the signed-in user's exact GPS telemetry in `/live_locations/{uid}`.
 * Strictly validates all schema bounds and uses serverTimestamp().
 */
export async function publishLiveLocation(
  uidRaw: string,
  input: PublishLocationInput
): Promise<void> {
  const uid = sanitizeId(uidRaw);
  const path = `live_locations/${uid}`;

  const payload: Record<string, unknown> = {
    uid,
    displayName: clampDisplayName(input.displayName),
    lat: Number(clampLat(input.lat).toFixed(7)),
    lon: Number(clampLon(input.lon).toFixed(7)),
    easting: Number((Number.isFinite(input.easting) ? input.easting : 0).toFixed(2)),
    northing: Number((Number.isFinite(input.northing) ? input.northing : 0).toFixed(2)),
    accuracyM: Number(clampAccuracy(input.accuracyM).toFixed(1)),
    status: input.status,
    currentLpm: (input.currentLpm || '').trim().slice(0, 64),
    updatedAt: serverTimestamp(),
  };

  if (
    typeof input.altitudeM === 'number' &&
    Number.isFinite(input.altitudeM) &&
    input.altitudeM >= -500 &&
    input.altitudeM <= 20000
  ) {
    payload.altitudeM = Number(input.altitudeM.toFixed(1));
  }

  if (
    typeof input.headingDeg === 'number' &&
    Number.isFinite(input.headingDeg) &&
    input.headingDeg >= 0 &&
    input.headingDeg <= 360
  ) {
    payload.headingDeg = Number(input.headingDeg.toFixed(1));
  }

  if (
    typeof input.speedMps === 'number' &&
    Number.isFinite(input.speedMps) &&
    input.speedMps >= 0 &&
    input.speedMps <= 1000
  ) {
    payload.speedMps = Number(input.speedMps.toFixed(2));
  }

  try {
    await setDoc(doc(db, 'live_locations', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateLiveLocationStatus(
  uidRaw: string,
  status: LiveTrackingStatus
): Promise<void> {
  const uid = sanitizeId(uidRaw);
  const path = `live_locations/${uid}`;
  try {
    const docRef = doc(db, 'live_locations', uid);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;
    await updateDoc(docRef, {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function appendTrailPoint(
  uidRaw: string,
  lat: number,
  lon: number,
  easting: number,
  northing: number,
  accuracyM: number
): Promise<void> {
  const uid = sanitizeId(uidRaw);
  const pointId = `pt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `live_locations/${uid}/trail/${pointId}`;

  try {
    await setDoc(doc(db, 'live_locations', uid, 'trail', pointId), {
      uid,
      lat: Number(clampLat(lat).toFixed(7)),
      lon: Number(clampLon(lon).toFixed(7)),
      easting: Number((Number.isFinite(easting) ? easting : 0).toFixed(2)),
      northing: Number((Number.isFinite(northing) ? northing : 0).toFixed(2)),
      accuracyM: Number(clampAccuracy(accuracyM).toFixed(1)),
      recordedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchUserTrail(uidRaw: string): Promise<TrailPointRecord[]> {
  const uid = sanitizeId(uidRaw);
  const path = `live_locations/${uid}/trail`;
  try {
    const parentSnap = await getDoc(doc(db, 'live_locations', uid));
    if (!parentSnap.exists()) return [];
    const q = query(
      collection(db, 'live_locations', uid, 'trail'),
      orderBy('recordedAt', 'desc'),
      limit(150)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: String(data.uid || uid),
          lat: Number(data.lat || 0),
          lon: Number(data.lon || 0),
          easting: Number(data.easting || 0),
          northing: Number(data.northing || 0),
          accuracyM: Number(data.accuracyM || 0),
          recordedAtMs: toMillis(data.recordedAt),
        } satisfies TrailPointRecord;
      })
      .reverse();
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function clearUserTrail(uidRaw: string): Promise<number> {
  const uid = sanitizeId(uidRaw);
  const path = `live_locations/${uid}/trail`;
  try {
    const parentSnap = await getDoc(doc(db, 'live_locations', uid));
    if (!parentSnap.exists()) return 0;
    const q = query(collection(db, 'live_locations', uid, 'trail'), limit(200));
    const snap = await getDocs(q);
    if (snap.empty) return 0;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    return snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function mapDocToLiveLocation(docId: string, data: Record<string, unknown>): LiveLocationRecord {
  const rawStatus = data.status;
  const status: LiveTrackingStatus =
    rawStatus === 'active' || rawStatus === 'paused' || rawStatus === 'offline'
      ? rawStatus
      : 'offline';

  return {
    uid: String(data.uid || docId),
    displayName: String(data.displayName || 'Field User'),
    lat: Number(data.lat || 0),
    lon: Number(data.lon || 0),
    easting: Number(data.easting || 0),
    northing: Number(data.northing || 0),
    accuracyM: Number(data.accuracyM || 0),
    altitudeM: typeof data.altitudeM === 'number' ? data.altitudeM : undefined,
    headingDeg: typeof data.headingDeg === 'number' ? data.headingDeg : undefined,
    speedMps: typeof data.speedMps === 'number' ? data.speedMps : undefined,
    status,
    currentLpm: typeof data.currentLpm === 'string' ? data.currentLpm : undefined,
    updatedAtMs: toMillis(data.updatedAt),
  };
}

/**
 * Admin-only real-time subscription to all active & recent user locations (bounded by limit(100)).
 */
export function subscribeAllLiveLocations(
  onUpdate: (records: LiveLocationRecord[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'live_locations';
  const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => mapDocToLiveLocation(d.id, d.data()));
      onUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * Standard user real-time subscription to their own location document (`live_locations/{uid}`).
 */
export function subscribeOwnLiveLocation(
  uidRaw: string,
  onUpdate: (record: LiveLocationRecord | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const uid = sanitizeId(uidRaw);
  const path = `live_locations/${uid}`;
  return onSnapshot(
    doc(db, 'live_locations', uid),
    (snapshot) => {
      if (!snapshot.exists()) {
        onUpdate(null);
      } else {
        onUpdate(mapDocToLiveLocation(snapshot.id, snapshot.data()));
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * Admin-only list of granted Supervisors in `/admins`.
 */
export async function fetchAdminGrants(): Promise<AdminGrantRecord[]> {
  const path = 'admins';
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid || d.id),
        label: String(data.label || 'Supervisor'),
        grantedBy: String(data.grantedBy || ''),
        createdAtMs: toMillis(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function grantAdminAccess(
  targetUidRaw: string,
  labelRaw: string,
  grantedByUidRaw: string
): Promise<void> {
  const uid = sanitizeId(targetUidRaw);
  const grantedBy = sanitizeId(grantedByUidRaw);
  const label = (labelRaw.trim() || 'Supervisor').slice(0, 80);
  const path = `admins/${uid}`;
  try {
    await setDoc(doc(db, 'admins', uid), {
      uid,
      label,
      grantedBy,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeAdminAccess(targetUidRaw: string): Promise<void> {
  const uid = sanitizeId(targetUidRaw);
  const path = `admins/${uid}`;
  try {
    await deleteDoc(doc(db, 'admins', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
