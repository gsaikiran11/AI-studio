# Security Specification — Multi-User Live GPS Tracking (`Web Map Survey Pro`)

## 1. Data Invariants & Access Model
1. **Master Source of Truth & PII Isolation (`/users/{userId}`)**:
   - Email addresses (`email`) and user profile PII live strictly in `/users/{userId}`.
   - Only the owning user (`request.auth.uid == userId`) or a verified Supervisor/Admin (`isAdmin()`) may `get` or `list` `/users/{userId}`.
   - A user cannot self-assign `role: "supervisor"` on creation (`role` must equal `'surveyor'`), nor modify `uid`, `role`, `email`, or `createdAt` during profile updates (`affectedKeys().hasOnly(['displayName', 'photoURL', 'sharingEnabled', 'updatedAt'])` unless `isAdmin()`).
2. **Admin/Supervisor Privilege Separation (`/admins/{adminId}`)**:
   - Bootstrapped Owner Admin is verified strictly via `request.auth.token.email == 'gsaikiran11@gmail.com' && request.auth.token.email_verified == true`.
   - Additional Supervisors are authorized via explicit `/admins/{adminId}` documents readable by the target user or admins, and created/deleted ONLY by an existing verified Admin (`isAdmin()`).
3. **Operational GPS Presence (`/live_locations/{userId}`)**:
   - Strictly excludes PII (`email`, phone numbers). Stores only operational coordinates (`lat` in `[-90, 90]`, `lon` in `[-180, 180]`, `easting`, `northing`, `accuracyM >= 0`, `status` in `['active', 'paused', 'offline']`, optional `altitudeM`, `headingDeg`, `speedMps`, `currentLpm`, and server-enforced `updatedAt == request.time`).
   - Only the verified owner (`request.auth.uid == userId && isEmailVerified()`) may `create` or `update` their own location document.
   - `get`: restricted to `isOwner(userId) || isAdmin()`.
   - `list`: restricted to `isAdmin() || (isSignedIn() && resource.data.uid == request.auth.uid)` so non-admin users cannot scrape other field surveyors' coordinates even if bypassing the client UI.
4. **GPS Breadcrumb Trail (`/live_locations/{userId}/trail/{pointId}`)**:
   - Enforces the Master Gate (`exists(/databases/$(database)/documents/live_locations/$(userId))`) and `isValidId(pointId)`.
   - Only the verified owner may `create` trail points (`recordedAt == request.time`, valid coordinate ranges). Only owner or Admin may `read` or `delete`.

## 2. The "Dirty Dozen" Adversarial Payloads
Every payload below MUST fail with `PERMISSION_DENIED`:
1. **Unauthenticated Write**: `setDoc('/live_locations/u1', ...)` with `request.auth == null`.
2. **Unverified Email Spoofing Admin**: `get('/live_locations/u2')` where `token.email == 'gsaikiran11@gmail.com'` and `token.email_verified == false`.
3. **Privilege Escalation on Profile Create**: User `u1` creates `/users/u1` with `role: 'supervisor'`.
4. **Self-Modification of Role on Profile Update**: User `u1` updates `/users/u1` modifying `role: 'supervisor'`.
5. **Cross-User Location Spoofing**: User `u1` writes `/live_locations/u2` with `uid: 'u1'` or `uid: 'u2'`.
6. **Unauthorized Admin Grant**: Non-admin user `u1` attempts to create `/admins/u1`.
7. **Shadow / Ghost Field Injection**: User `u1` creates `/live_locations/u1` with an extra unlisted key `isAdmin: true`.
8. **Out-of-Bounds Coordinate Poisoning**: User `u1` writes `/live_locations/u1` with `lat: 145` or `lon: -250` or `accuracyM: -5`.
9. **Client Timestamp Forgery**: User `u1` writes `/live_locations/u1` with `updatedAt` set to a client Date instead of `request.time`.
10. **ID Poisoning**: User `u1` creates `/live_locations/bad$id/trail/pt!1` or a >128-character string ID.
11. **PII Leak via Collection List**: Non-admin user `u1` runs `list('/users')` or `list('/live_locations')` without `where('uid', '==', 'u1')`.
12. **Orphaned Trail Write**: User `u1` attempts to write `/live_locations/u1/trail/t1` before `/live_locations/u1` exists (Master Gate failure).
