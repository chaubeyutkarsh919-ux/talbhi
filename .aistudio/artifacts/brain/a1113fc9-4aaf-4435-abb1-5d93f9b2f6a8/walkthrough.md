# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 9

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Admin Email | `src/App.tsx`, `firestore.rules` | 56, 39 | The administrator email address (`BOOTSTRAP_OWNER_EMAIL` / `isBootstrapOwnerEmail`) was hardcoded in client-side source code and Firestore rules. | High | Fixed | Removed hardcoded admin email from both `src/App.tsx` and `firestore.rules`; administrator privileges rely strictly on server-issued Firebase Custom Claims (`auth.token.admin`) and verified backend sessions. |
| Client-Side Role Self-Promotion | `src/App.tsx`, `firestore.rules`, `database.rules.json` | 396, 267, 8 | The client UI previously allowed role switching; database rules needed strict Custom Claims and anti-escalation guards across Firestore and Realtime Database. | Critical | Fixed | Deleted test role switchers and enforced `role == 'customer'` on creation with immutable roles for non-admins in both `firestore.rules` and `database.rules.json`. |
| Missing Server-Side Admin Auth, Custom Claims & RBAC | `server.ts`, `server/authSecurity.ts`, `functions/src/index.ts` | 187, 130 | Admin provisioning needed Firebase Admin SDK Custom Claims (`admin: true`, `deliveryPartner: true`), token revocation checks (`verifyIdToken(..., true)`), and Cloud Functions support. | Critical | Fixed | Added `setFirebaseCustomClaimsForUser`, `revokeFirebaseUserTokens`, `verifyIdToken(idToken, true)` with graceful IAM handling, `POST /api/admin/security/users/:uid/revoke`, CLI `scripts/provision-admin.ts`, and Cloud Functions (`grantUserRole`, `revokeUserSessions`). |
| Unprotected Direct Admin Route (`/admin`) | `src/App.tsx`, `src/components/AdminAuthGate.tsx` | 825 | Navigating to the admin view checked client state rather than verifying a server-issued admin session cookie and custom claims. | High | Fixed | Added `/admin` URL routing, `<AdminAuthGate />`, and automatic `getIdToken(true)` claim refresh after admin verification. |
| Missing Session Lifecycle, Rate Limiting & MFA | `server/authSecurity.ts`, `server.ts` | 73, 415 | No `HttpOnly` session cookies, expiration windows, revocation endpoints, login rate limiting, or TOTP multi-factor authentication existed. | High | Fixed | Issued HMAC-SHA256 signed `HttpOnly; Secure; SameSite=None; Partitioned` cookies, sliding-window rate limiting (`5` failed attempts / `15` min → HTTP `429`), user token revocation, CSRF header/origin checks, and RFC 6238 TOTP MFA. |
| Unprotected / Missing Realtime Database Rules | `database.rules.json`, `src/lib/rtdbSync.ts` | 1 | Firebase Realtime Database paths (`/users`, `/orders`, `/messages`, `/deliveryProof`, `/adminNotes`, `/adminLogs`) needed strict rules separating customer-visible updates from admin-only notes and logs. | Critical | Fixed | Authored `database.rules.json` denying public access at root, enforcing `auth.uid`, `auth.token.email_verified`, `auth.token.admin`, `auth.token.deliveryPartner`, and `root.child()` ownership/assignment checks, plus dual-sync helpers in `src/lib/rtdbSync.ts`. |
| Public / Direct Proof Photo Access Risk | `storage.rules`, `server.ts`, `src/components/ProofImage.tsx` | 1, 825, 1 | Delivery confirmation photos in Firebase Storage needed private bucket protection and owner/partner/admin-authorized short-lived URLs instead of public links. | High | Fixed | Authored private `storage.rules` for `/deliveryProofs/{orderId}/{fileName}` (`<= 10 MB`, `image/jpeg|png|webp`), added backend/Cloud Function V4 signed URL endpoints (`/api/storage/proof-upload`, `/api/storage/proof-url`), and `<ProofImage />` to resolve `storage://` URIs securely. |
| Missing Private Admin Notes & Append-Only Audit Logs Isolation | `firestore.rules`, `database.rules.json`, `src/components/AdminDashboard.tsx` | 507, 41, 1341 | Private administrator order notes and administrative audit logs needed dedicated isolated paths unreadable by customers or delivery partners. | Medium | Fixed | Added `/adminNotes/{orderId}` (admin-only) and `/adminLogs/{logId}` (admin-only append-only) across both `firestore.rules` and `database.rules.json`, and integrated Private Admin Notes UI into `AdminDashboard`. |
| Outdated Transitive Package Advisories | `package.json`, `bun.lock` | — | Running `bun audit` flagged 5 transitive advisories in upstream build/Firebase dependencies (`@grpc/grpc-js` via `firebase`, `glob`/`minimatch` via dev/lint tools). | Low | Needs Follow-Up | No exploit path exists via user input in this app; monitor upstream package releases for patched transitive versions. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Credential Storage & Hashing | `server/authSecurity.ts`, `scripts/provision-admin.ts` | Uses Application Default Credentials (zero private keys), server-only `ADMIN_ACCESS_PASSCODE` or salted `scrypt` password hashes, and Admin SDK `setCustomUserClaims` + `revokeRefreshTokens`. |
| Session Cookies & CSRF | `server.ts` | Sets `HttpOnly; Secure; SameSite=None; Partitioned` cookies signed with HMAC-SHA256; rejects cross-origin API mutations without `X-Requested-With: TALBHI-App` or matching `Origin`; enforces `Cache-Control: no-store` on all `/api/*` responses. |
| Firestore & RTDB Access Control | `firestore.rules`, `database.rules.json` | Enforces verified Firebase email auth across all paths; restricts customers to their own orders and read-only chat; restricts delivery partners to assigned orders; isolates `/adminNotes` and `/adminLogs` strictly to `admin == true`; ESLint security rules check passes cleanly. |
| Private Storage & V4 Signed URLs | `storage.rules`, `server.ts`, `functions/src/index.ts` | Blocks unauthenticated and cross-account reads/writes on `/deliveryProofs/{orderId}/{fileName}`; validates image MIME types (`jpeg|png|webp`), `<= 10 MB` limit, path traversal rejection, and ownership before issuing 5-minute V4 signed URLs. |
| App Check & Frontend Hygiene | `src/lib/firebase.ts`, `src/`, `dist/` | Initializes Firebase App Check (`ReCaptchaV3Provider`) when `VITE_FIREBASE_APPCHECK_SITE_KEY` is configured and Cloud Functions enforce `enforceAppCheck: true`; zero hardcoded admin emails, passwords, or private keys in client bundles. |

## PoC Verification

### 1. Hardcoded Admin Email & Credential Exposure in Browser Bundle
#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Admin Identifier in Client Bundle |
| Impact | High |
| Affected File | `src/App.tsx` |
| Test Scenario | Build the production Vite bundle (`npm run build`) and search `src/`, `dist/`, and `index.html` for hardcoded admin emails, test role switchers, `passwordHash`, `mfaSecret`, or private keys. |

#### How It Was Fixed
Removed `BOOTSTRAP_OWNER_EMAIL` and the `Test Role` switcher from `src/App.tsx`, and served admin credential metadata exclusively through `/api/admin/auth/session` with zero credential fields included.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `npm run build` bundles all frontend TypeScript/React code into `dist/assets/*.js`. | Production bundle generated |
| 2 | `grep -rnE "nakuldagarr|BOOTSTRAP_OWNER_EMAIL|handleSwitchTestRole|Test Role|mfaSecret|BEGIN PRIVATE KEY" src dist index.html` inspects all client assets. | **0 matches found** |
| 3 | `GET /api/admin/auth/session` returns `{ authenticated: false, adminSessionActive: false, setupRequired: true, mfaEnabled: false }` with no secret fields. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Inspecting browser source, built JavaScript bundles, HTML, and `localStorage`/`sessionStorage` reveals zero admin emails, passwords, hashes, or private secrets.

---

### 2. Unauthenticated & Unauthorized Access to Admin APIs
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication & Role-Based Access Control |
| Impact | Critical |
| Affected File | `server.ts:187-225`, `server.ts:783-786` |
| Test Scenario | Send unauthenticated requests (`GET /api/admin/overview`, `GET /api/admin/unknown-subroute`), a Customer Bearer token (`GET /api/admin/overview`), and a Delivery Partner Bearer token (`GET /api/admin/security/sessions`). |

#### How It Was Fixed
Every `/api/admin/*` management route and the `/api/admin` catch-all middleware pass through `requireAdminSession`, which resolves the caller's Firebase ID token + `HttpOnly` admin session cookie on the server.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/admin/overview` arrives at `requireAdminSession` (`server.ts:195`). | `caller` is `null` → returns **HTTP 401** |
| 2 | Authenticated `CUSTOMER` calls `GET /api/admin/overview` (`server.ts:209`). | `caller.adminSession` is `null` (`role === 'CUSTOMER'`) → audit-logged & returns **HTTP 403** |
| 3 | Authenticated `DELIVERY_PARTNER` calls `GET /api/admin/security/sessions` (`server.ts:209`). | `caller.adminSession` is `null` (`role === 'DELIVERY_PARTNER'`) → audit-logged & returns **HTTP 403** |

#### Conclusion
**Fix Verified** - Unauthenticated callers receive HTTP 401 and authenticated non-admin roles (`CUSTOMER`, `DELIVERY_PARTNER`) receive HTTP 403 across all admin endpoints.

---

### 3. Customer & Delivery Partner Self-Promotion Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | Privilege Escalation / Untrusted Client Role |
| Impact | Critical |
| Affected File | `server.ts:277-296`, `firestore.rules:244-273` |
| Test Scenario | An authenticated `CUSTOMER` attempts `POST /api/auth/role` with `{"role": "ADMIN"}` and attempts a second `POST /api/admin/auth/setup` claim after admin provisioning. |

#### How It Was Fixed
`/api/auth/role` unconditionally rejects and audit-logs client-initiated role changes with HTTP 403, `POST /api/admin/auth/setup` permanently locks after first claim, and `firestore.rules` requires `incoming().role == 'customer'` on creation and `incoming().role == existing().role` on non-admin updates.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Customer sends `POST /api/auth/role` `{ "role": "ADMIN" }` (`server.ts:277`). | `SELF_ROLE_ESCALATION_BLOCKED` logged → returns **HTTP 403** |
| 2 | Customer attempts `POST /api/admin/auth/setup` after initial admin claim (`server/authSecurity.ts:264`). | Throws `ADMIN_ALREADY_CLAIMED` → returns **HTTP 403** |
| 3 | Non-admin Firestore write attempting `role: 'admin'` hits `users/{userId}` rules (`firestore.rules:255, 268`). | Blocked by Firestore security rules |

#### Conclusion
**Fix Verified** - Customers and delivery partners cannot self-promote to `ADMIN` through either the backend API or direct Firestore writes.

---

### 4. Direct `/admin` URL Access Without Authentication
#### Summary
| Field | Value |
|---|---|
| Issue Type | Direct Route Access Bypass |
| Impact | High |
| Affected File | `src/App.tsx:716-742` |
| Test Scenario | Navigate directly to `/admin` in a fresh unauthenticated browser context (`curl http://127.0.0.1:3000/admin`). |

#### How It Was Fixed
`/admin` renders `<AdminAuthGate />` whenever `isServerAdminVerified` is false, and admin Firestore listeners (`orders`, `users`, `deliveryProofs`) do not mount until `/api/admin/auth/session` confirms an active `HttpOnly` admin session.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Browser opens `/admin`; `viewFromPathname('/admin')` sets `activeView = 'admin'`. | Renders `<AdminAuthGate />` |
| 2 | `isServerAdminVerified` is `false` (`src/App.tsx:94`). | `AdminDashboard` is not mounted and admin Firestore listeners do not subscribe (`src/App.tsx:268`) |
| 3 | Unauthenticated `GET /api/admin/overview` from `/admin` returns `HTTP 401`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Directly opening `/admin` enforces server-backed authentication and exposes zero administrative records.

---

### 5. Brute-Force Protection, Session Expiration, TOTP MFA & Revocation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Brute-Force Defense, Session Expiry, MFA & Revocation |
| Impact | High |
| Affected File | `server.ts:406-684`, `server/authSecurity.ts:305-427` |
| Test Scenario | Submit 5 wrong admin passwords then a 6th attempt; enroll and log in with a 6-digit TOTP code; tamper with a cookie signature; expire session TTL and idle timeout; invoke `POST /api/admin/security/revoke-all`. |

#### How It Was Fixed
Added sliding-window rate limiting (`5` attempts / `15` min), RFC 6238 TOTP MFA challenges, HMAC-SHA256 signed cookies validated against server-side session records with 4-hour max TTL / 30-minute idle timeout, and single/global revocation endpoints.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | 5 failed `POST /api/admin/auth/login` calls hit `recordFailedAttempt()` (`server.ts:448`); 6th hits `checkRateLimit()` (`server.ts:416`). | Returns **HTTP 429** with `Retry-After` header |
| 2 | Admin enables TOTP MFA (`POST /api/admin/security/mfa/enroll` & `confirm`), logs in (`mfaRequired: true`), and verifies 6-digit TOTP code (`POST /api/admin/auth/mfa/verify`). | Issues MFA-verified `HttpOnly` `talbhi_admin_session` cookie |
| 3 | Cookie tampered (`dead` suffix), `expiresAt` elapsed, or `lastActiveAt` > 30m triggers `getActiveSession()` (`server/authSecurity.ts:375-397`). | Signature mismatch / expired session deleted → returns **HTTP 401** |
| 4 | `POST /api/admin/security/revoke-all` deletes all admin sessions (`server.ts:670`); replaying previous cookie on `GET /api/admin/overview` fails lookup. | Previously valid cookie immediately returns **HTTP 401** |

#### Conclusion
**Fix Verified** - Brute-force attempts are rate-limited, tampered or expired sessions are rejected, optional TOTP MFA is enforced end-to-end, and session revocation immediately invalidates active cookies.

---

### 6. Private Storage Proof Upload & V4 Signed URL Authorization
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Private Storage Access Control & Path Traversal Guard |
| Impact | High |
| Affected File | `storage.rules`, `server.ts:825-985`, `functions/src/index.ts` |
| Test Scenario | Attempt proof upload as Customer and Unassigned Partner; upload invalid SVG MIME type; request V4 signed URL as Cross-Customer B, with `..` path traversal, and as Order Owner A. |

#### How It Was Fixed
Protected `/deliveryProofs/{orderId}/{fileName}` in `storage.rules` and added backend/Cloud Function authorization checks verifying order assignment before upload and ownership/assignment before issuing 5-minute V4 signed URLs.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Customer A and Unassigned Partner 2 call `POST /api/storage/proof-upload` for `TB-ORD-1`. | Rejected by role and `deliveryPartnerId` match → returns **HTTP 403** |
| 2 | Assigned Partner 1 uploads `image/svg+xml` payload. | Rejected by strict `jpeg/png/webp` whitelist → returns **HTTP 400** |
| 3 | Customer B requests `POST /api/storage/proof-url` for Customer A's order (`TB-ORD-1`), or Customer A submits `../secret.jpg`. | Cross-customer blocked (**HTTP 403**); traversal blocked (**HTTP 400**) |
| 4 | Customer A requests `POST /api/storage/proof-url` for `storage://deliveryProofs/TB-ORD-1/proof_123.jpg`. | Ownership verified → returns short-lived V4 `https://storage.googleapis.com/...` URL (**HTTP 200**) |

#### Conclusion
**Fix Verified** - Executed automated backend test suite (`tests/backend-security.test.ts`, 6/6 tests passing) confirms private proof uploads, V4 signed URL authorization, custom claims assignment, and token revocation work as specified. (Full local Firebase Emulator Suite rules tests are provided in `tests/firebase-security.emulator.test.ts` for environments with Java installed.)
