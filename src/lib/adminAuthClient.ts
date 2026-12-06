import type { DeliveryProofRecord, OrderRecord, UserProfile } from '../types/talbhi';
import { auth } from './firebase';

export type ServerRole = 'ADMIN' | 'CUSTOMER' | 'DELIVERY_PARTNER';

export interface AdminSessionStatus {
  authenticated: boolean;
  adminSessionActive: boolean;
  role: ServerRole | null;
  setupRequired: boolean;
  mfaEnabled: boolean;
  sessionExpiresAt: number | null;
  user: {
    uid: string;
    email: string;
    name: string;
  } | null;
}

export interface ActiveAdminSessionItem {
  publicId: string;
  sessionId: string;
  isCurrent: boolean;
  email: string;
  name: string;
  mfaVerified: boolean;
  ipMasked: string;
  userAgent: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
}

export interface SecurityAuditLogItem {
  id: string;
  timestamp: number;
  event: string;
  actorUid: string;
  actorEmail: string;
  role: ServerRole | 'ANONYMOUS';
  outcome: 'SUCCESS' | 'DENIED' | 'RATE_LIMITED';
  ipMasked: string;
  detail: string;
}

export interface AdminOverviewData {
  verified: boolean;
  envPasscodeConfigured: boolean;
  mfaEnabled: boolean;
  activeAdminSessionCount: number;
  currentSession: {
    publicId: string;
    email: string;
    mfaVerified: boolean;
    expiresAt: number;
  };
  serverRoleCount: number;
}

async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'TALBHI-App');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const currentUser = auth.currentUser;
  if (currentUser && !headers.has('Authorization')) {
    try {
      const idToken = await currentUser.getIdToken();
      if (idToken) {
        headers.set('Authorization', `Bearer ${idToken}`);
      }
    } catch {
      // Ignore if token fetch fails; server will return 401 cleanly
    }
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof payload.error === 'string'
        ? payload.error
        : `Request failed (HTTP ${res.status})`;
    const err = new Error(msg) as Error & { status?: number; retryAfterSec?: number };
    err.status = res.status;
    if (typeof payload.retryAfterSec === 'number') {
      err.retryAfterSec = payload.retryAfterSec;
    }
    throw err;
  }

  return payload as T;
}

export async function syncBackendUserSession(): Promise<{
  authenticated: boolean;
  uid: string;
  email: string;
  name: string;
  role: ServerRole;
  adminSessionActive?: boolean;
  claimsSynced?: boolean;
  expiresAt: number;
}> {
  return apiRequest('/api/auth/session', { method: 'POST' });
}

export async function logoutBackendSessions(): Promise<void> {
  await apiRequest('/api/auth/logout', { method: 'POST' });
}

export async function fetchAdminSessionStatus(): Promise<AdminSessionStatus> {
  return apiRequest<AdminSessionStatus>('/api/admin/auth/session', {
    method: 'GET',
  });
}

export async function setupInitialAdminPassword(password: string): Promise<{
  adminSessionActive: boolean;
  sessionExpiresAt: number;
  mfaEnabled: boolean;
}> {
  return apiRequest('/api/admin/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function loginAdminSession(password: string): Promise<{
  mfaRequired: boolean;
  challengeId?: string;
  adminSessionActive: boolean;
  sessionExpiresAt?: number;
  mfaEnabled?: boolean;
}> {
  return apiRequest('/api/admin/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function verifyAdminMfaLogin(
  challengeId: string,
  code: string
): Promise<{
  adminSessionActive: boolean;
  sessionExpiresAt: number;
  mfaEnabled: boolean;
}> {
  return apiRequest('/api/admin/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  });
}

export async function logoutAdminSession(): Promise<void> {
  await apiRequest('/api/admin/auth/logout', { method: 'POST' });
}

export async function fetchAdminOverview(): Promise<AdminOverviewData> {
  return apiRequest('/api/admin/overview', { method: 'GET' });
}

export async function fetchAdminDashboardData(): Promise<{
  source: 'firestore' | 'rtdb';
  orders: OrderRecord[];
  users: UserProfile[];
  proofs: DeliveryProofRecord[];
}> {
  return apiRequest('/api/admin/dashboard-data', { method: 'GET' });
}

export async function fetchAdminSecurityAudit(): Promise<{
  sessions: ActiveAdminSessionItem[];
  auditLogs: SecurityAuditLogItem[];
}> {
  return apiRequest('/api/admin/security/sessions', { method: 'GET' });
}

export async function revokeSingleAdminSession(sessionId: string): Promise<{
  revoked: boolean;
  selfRevoked: boolean;
}> {
  return apiRequest(`/api/admin/security/sessions/${encodeURIComponent(sessionId)}/revoke`, {
    method: 'POST',
  });
}

export async function revokeAllAdminSessionsApi(): Promise<{
  revokedCount: number;
  loggedOut: boolean;
}> {
  return apiRequest('/api/admin/security/revoke-all', { method: 'POST' });
}

export async function enrollAdminMfa(): Promise<{
  challengeId: string;
  secret: string;
  otpauthUri: string;
}> {
  return apiRequest('/api/admin/security/mfa/enroll', { method: 'POST' });
}

export async function confirmAdminMfa(
  challengeId: string,
  code: string
): Promise<{ mfaEnabled: boolean }> {
  return apiRequest('/api/admin/security/mfa/confirm', {
    method: 'POST',
    body: JSON.stringify({ challengeId, code }),
  });
}

export async function disableAdminMfaApi(): Promise<{ mfaEnabled: boolean }> {
  return apiRequest('/api/admin/security/mfa/disable', { method: 'POST' });
}

export async function grantServerUserRole(
  uid: string,
  role: ServerRole
): Promise<{ ok: boolean; uid: string; role: ServerRole; claimsSynced?: boolean; iamWarning?: string }> {
  return apiRequest('/api/admin/roles/grant', {
    method: 'POST',
    body: JSON.stringify({ uid, role }),
  });
}

export async function refreshFirebaseIdTokenClaims(): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await auth.currentUser.getIdToken(true);
  } catch {
    // Non-fatal if token refresh fails transiently
  }
}

export async function revokeFirebaseUserSessionApi(uid: string): Promise<{
  ok: boolean;
  uid: string;
  localSessionsRevoked: number;
  firebaseTokensRevoked: boolean;
  iamWarning?: string;
  selfRevoked: boolean;
}> {
  return apiRequest(`/api/admin/security/users/${encodeURIComponent(uid)}/revoke`, {
    method: 'POST',
  });
}

export async function uploadPrivateProofViaBackend(params: {
  orderId: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  imageBase64: string;
}): Promise<{ storagePath: string; signedUrl: string; expiresAt: number }> {
  return apiRequest('/api/storage/proof-upload', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function requestSignedProofUrl(
  orderId: string,
  storagePath: string
): Promise<{ signedUrl: string; expiresAt: number }> {
  return apiRequest('/api/storage/proof-url', {
    method: 'POST',
    body: JSON.stringify({ orderId, storagePath }),
  });
}
