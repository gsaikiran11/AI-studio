/**
 * Phase 0: Security Test Suite Specification for Multi-User GPS Tracking Rules
 * Intended for verification with @firebase/rules-unit-testing against Firestore Emulator.
 */
export interface RuleTestCase {
  id: string;
  description: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_RULE_CASES: RuleTestCase[] = [
  {
    id: '1-unauth-write',
    description: 'Unauthenticated client attempts to publish a GPS location',
    operation: 'create',
    path: 'live_locations/user1',
    auth: null,
    payload: { uid: 'user1', displayName: 'Anon', lat: 15.7, lon: 77.8, status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '2-unverified-admin-spoof',
    description: 'User with admin email but email_verified=false tries to list all live locations',
    operation: 'list',
    path: 'live_locations',
    auth: { uid: 'attacker1', email: 'gsaikiran11@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '3-self-role-escalation-create',
    description: 'Regular user attempts to create profile with role="supervisor"',
    operation: 'create',
    path: 'users/user1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: {
      uid: 'user1',
      displayName: 'Field User',
      email: 'u1@example.com',
      role: 'supervisor',
      sharingEnabled: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '4-self-role-escalation-update',
    description: 'Regular user attempts to upgrade own role to supervisor on update',
    operation: 'update',
    path: 'users/user1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { role: 'supervisor' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '5-cross-user-location-spoof',
    description: 'User1 tries to overwrite User2 live GPS document',
    operation: 'update',
    path: 'live_locations/user2',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { uid: 'user2', lat: 15.7, lon: 77.8 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '6-unauthorized-admin-grant',
    description: 'Non-admin user tries to add themselves to /admins/{uid}',
    operation: 'create',
    path: 'admins/user1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { uid: 'user1', label: 'Fake Admin', grantedBy: 'user1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '7-shadow-ghost-field',
    description: 'User1 attempts to inject unlisted shadow field isAdmin=true into live_locations',
    operation: 'create',
    path: 'live_locations/user1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { uid: 'user1', displayName: 'U1', lat: 15.7, lon: 77.8, isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '8-coordinate-out-of-bounds',
    description: 'User1 attempts to inject invalid latitude > 90 or negative accuracy',
    operation: 'create',
    path: 'live_locations/user1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: {
      uid: 'user1',
      displayName: 'U1',
      lat: 145.2,
      lon: 77.8,
      easting: 0,
      northing: 0,
      accuracyM: -4,
      status: 'active',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '9-client-timestamp-forgery',
    description: 'User1 supplies a spoofed client timestamp instead of serverTimestamp()',
    operation: 'update',
    path: 'live_locations/user1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '10-id-poisoning',
    description: 'User1 tries to write a trail point with invalid characters in pointId',
    operation: 'create',
    path: 'live_locations/user1/trail/bad$id!',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { uid: 'user1', lat: 15.7, lon: 77.8, easting: 0, northing: 0, accuracyM: 5 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '11-pii-list-scrape',
    description: 'Non-admin user attempts unrestricted list on /users PII collection',
    operation: 'list',
    path: 'users',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '12-orphaned-trail-point',
    description: 'User1 writes trail point when parent /live_locations/user1 does not exist',
    operation: 'create',
    path: 'live_locations/user1/trail/pt-1',
    auth: { uid: 'user1', email: 'u1@example.com', email_verified: true },
    payload: { uid: 'user1', lat: 15.7, lon: 77.8, easting: 0, northing: 0, accuracyM: 4 },
    expected: 'PERMISSION_DENIED',
  },
];
