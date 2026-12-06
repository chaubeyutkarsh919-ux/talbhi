import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

export type BackendRole = 'ADMIN' | 'CUSTOMER' | 'DELIVERY_PARTNER';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  claims: {
    admin: boolean;
    deliveryPartner: boolean;
  };
  revocationChecked: boolean;
}

export interface AdminCredentialRecord {
  adminUid: string;
  adminEmail: string;
  displayName: string;
  passwordHash: string;
  mfaEnabled: boolean;
  mfaSecret: string;
  createdAt: number;
  updatedAt: number;
}

export interface ServerSessionRecord {
  sessionId: string;
  uid: string;
  email: string;
  name: string;
  role: BackendRole;
  kind: 'user' | 'admin';
  mfaVerified: boolean;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  ipMasked: string;
  userAgent: string;
}

export interface SecurityAuditEntry {
  id: string;
  timestamp: number;
  event: string;
  actorUid: string;
  actorEmail: string;
  role: BackendRole | 'ANONYMOUS';
  outcome: 'SUCCESS' | 'DENIED' | 'RATE_LIMITED';
  ipMasked: string;
  detail: string;
}

interface PersistedAuthStore {
  adminCredential: AdminCredentialRecord | null;
  userRoles: Record<string, BackendRole>;
  sessions: Record<string, ServerSessionRecord>;
  auditLogs: SecurityAuditEntry[];
}

export interface MfaChallengeRecord {
  challengeId: string;
  uid: string;
  email: string;
  name: string;
  expiresAt: number;
  pendingSecret?: string;
}

const STORE_DIR = path.resolve(process.cwd(), '.talbhi-server');
const STORE_FILE = path.join(STORE_DIR, 'auth-store.json');

export const ADMIN_SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours max
export const ADMIN_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes idle timeout
export const USER_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours max

export const DEFAULT_AUTHORIZED_ADMIN_EMAILS = ['manasbrahman7291@gmail.com'] as const;

export function getAuthorizedAdminEmails(): Set<string> {
  const allowed = new Set<string>(
    DEFAULT_AUTHORIZED_ADMIN_EMAILS.map((email) => email.trim().toLowerCase())
  );
  const envList = (process.env.ADMIN_EMAILS || '').split(',');
  for (const item of envList) {
    const clean = item.trim().toLowerCase();
    if (clean) allowed.add(clean);
  }
  return allowed;
}

export function isAuthorizedAdminEmail(
  email: string | null | undefined,
  emailVerified = true
): boolean {
  if (!emailVerified || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return getAuthorizedAdminEmails().has(normalized);
}

const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 32
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

// Rate-limiting buckets: key -> timestamps of failed attempts
const failedAttemptBuckets = new Map<string, number[]>();
const MAX_FAILED_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

// In-memory short-lived MFA challenges
const mfaChallenges = new Map<string, MfaChallengeRecord>();

let firebaseAdminApp: App | null = null;

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('Firebase configuration file is missing.');
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not provisioned.');
  }
  return {
    projectId: parsed.projectId,
    firestoreDatabaseId: parsed.firestoreDatabaseId || '(default)',
    storageBucket: parsed.storageBucket || `${parsed.projectId}.firebasestorage.app`,
  };
}

function resolveDatabaseUrl(projectId: string): string {
  const envUrl = (process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL || '').trim();
  if (envUrl) return envUrl;
  return `https://${projectId}-default-rtdb.firebaseio.com`;
}

export function getFirebaseAdminApp(): App {
  if (firebaseAdminApp) return firebaseAdminApp;
  const cfg = loadFirebaseAppletConfig();
  firebaseAdminApp =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          projectId: cfg.projectId,
          storageBucket: cfg.storageBucket,
          databaseURL: resolveDatabaseUrl(cfg.projectId),
        });
  return firebaseAdminApp;
}

function isIamPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string; errorInfo?: { code?: string } })?.code ||
    (err as { errorInfo?: { code?: string } })?.errorInfo?.code ||
    '';
  return (
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('insufficient permission') ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('iam.serviceAccounts.signBlob') ||
    code === 'permission-denied' ||
    code === 'auth/insufficient-permission'
  );
}

export function toSchemaRole(role: BackendRole): 'admin' | 'delivery_partner' | 'customer' {
  if (role === 'ADMIN') return 'admin';
  if (role === 'DELIVERY_PARTNER') return 'delivery_partner';
  return 'customer';
}

export async function verifyFirebaseBearerToken(
  idToken: string,
  checkRevoked = true
): Promise<VerifiedFirebaseUser> {
  const app = getFirebaseAdminApp();
  const adminAuth = getAuth(app);
  let decoded;
  let revocationChecked = checkRevoked;

  try {
    decoded = await adminAuth.verifyIdToken(idToken, checkRevoked);
  } catch (err) {
    if (checkRevoked && isIamPermissionError(err)) {
      decoded = await adminAuth.verifyIdToken(idToken, false);
      revocationChecked = false;
    } else {
      throw err;
    }
  }

  return {
    uid: decoded.uid,
    email: typeof decoded.email === 'string' ? decoded.email : '',
    emailVerified: decoded.email_verified === true,
    name:
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim()
        : typeof decoded.email === 'string'
          ? decoded.email.split('@')[0]
          : 'TALBHI User',
    claims: {
      admin: decoded.admin === true,
      deliveryPartner: decoded.deliveryPartner === true,
    },
    revocationChecked,
  };
}

export async function setFirebaseCustomClaimsForUser(
  uid: string,
  role: BackendRole
): Promise<{ synced: boolean; iamWarning?: string }> {
  try {
    const app = getFirebaseAdminApp();
    await getAuth(app).setCustomUserClaims(uid, {
      admin: role === 'ADMIN',
      deliveryPartner: role === 'DELIVERY_PARTNER',
    });
    return { synced: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unable to update Firebase custom claims.';
    return { synced: false, iamWarning: reason };
  }
}

export async function revokeFirebaseUserTokens(
  uid: string
): Promise<{ revoked: boolean; iamWarning?: string }> {
  try {
    const app = getFirebaseAdminApp();
    await getAuth(app).revokeRefreshTokens(uid);
    return { revoked: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unable to revoke Firebase refresh tokens.';
    return { revoked: false, iamWarning: reason };
  }
}

export async function mirrorUserRoleToFirebaseDatabases(
  uid: string,
  role: BackendRole
): Promise<void> {
  const schemaRole = toSchemaRole(role);
  try {
    const cfg = loadFirebaseAppletConfig();
    const app = getFirebaseAdminApp();
    const adminDb = getFirestore(app, cfg.firestoreDatabaseId);
    await adminDb
      .doc(`users/${uid}`)
      .set(
        {
          role: schemaRole,
          ...(schemaRole === 'delivery_partner' ? { vehicleLabel: 'EV Courier · KA-01' } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  } catch {
    // Non-fatal in preview if ADC IAM lacks Firestore write permission
  }

  try {
    const app = getFirebaseAdminApp();
    const rtdb = getDatabase(app);
    await rtdb.ref(`users/${uid}`).update({
      id: uid,
      role: schemaRole,
      updatedAt: Date.now(),
    });
  } catch {
    // Non-fatal if RTDB instance is not yet enabled or IAM pending
  }
}

export async function mirrorLogToFirebase(entry: SecurityAuditEntry): Promise<void> {
  const payload = {
    id: entry.id,
    event: entry.event,
    actorUid: entry.actorUid,
    actorEmail: entry.actorEmail,
    role: entry.role,
    outcome: entry.outcome,
    detail: entry.detail,
    timestamp: entry.timestamp,
  };

  try {
    const cfg = loadFirebaseAppletConfig();
    const app = getFirebaseAdminApp();
    const adminDb = getFirestore(app, cfg.firestoreDatabaseId);
    await adminDb.doc(`adminLogs/${entry.id}`).set(payload);
  } catch {
    // Local audit store remains authoritative if ADC IAM is pending
  }

  try {
    const app = getFirebaseAdminApp();
    const rtdb = getDatabase(app);
    await rtdb.ref(`adminLogs/${entry.id}`).set(payload);
  } catch {
    // Non-fatal if RTDB is not yet provisioned
  }
}

export interface OrderParticipantLookup {
  exists: boolean;
  customerId: string;
  deliveryPartnerId: string;
  proofImageUrl: string;
}

export interface AdminDashboardDataPayload {
  source: 'firestore' | 'rtdb';
  orders: Array<Record<string, unknown>>;
  users: Array<Record<string, unknown>>;
  proofs: Array<Record<string, unknown>>;
}

function serializeFirestoreValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (Array.isArray(val)) {
    return val.map(serializeFirestoreValue);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

export async function getAdminDashboardDataFromFirebase(): Promise<AdminDashboardDataPayload | null> {
  try {
    const cfg = loadFirebaseAppletConfig();
    const app = getFirebaseAdminApp();
    const adminDb = getFirestore(app, cfg.firestoreDatabaseId);
    const [ordersSnap, usersSnap, proofsSnap] = await Promise.all([
      adminDb.collection('orders').get(),
      adminDb.collection('users').get(),
      adminDb.collection('deliveryProofs').get(),
    ]);
    return {
      source: 'firestore',
      orders: ordersSnap.docs.map((d) => serializeFirestoreValue(d.data()) as Record<string, unknown>),
      users: usersSnap.docs.map((d) => serializeFirestoreValue(d.data()) as Record<string, unknown>),
      proofs: proofsSnap.docs.map((d) => serializeFirestoreValue(d.data()) as Record<string, unknown>),
    };
  } catch {
    // Fallback to RTDB if Firestore Admin IAM is unavailable
  }

  try {
    const app = getFirebaseAdminApp();
    const rtdb = getDatabase(app);
    const [ordersSnap, usersSnap, proofsSnap] = await Promise.all([
      rtdb.ref('orders').get(),
      rtdb.ref('users').get(),
      rtdb.ref('deliveryProof').get(),
    ]);
    const ordersVal = (ordersSnap.val() || {}) as Record<string, Record<string, unknown>>;
    const usersVal = (usersSnap.val() || {}) as Record<string, Record<string, unknown>>;
    const proofsVal = (proofsSnap.val() || {}) as Record<string, Record<string, unknown>>;
    return {
      source: 'rtdb',
      orders: Object.values(ordersVal),
      users: Object.values(usersVal),
      proofs: Object.values(proofsVal),
    };
  } catch {
    return null;
  }
}

export async function getOrderParticipantsFromFirebase(
  orderId: string
): Promise<OrderParticipantLookup | null> {
  try {
    const cfg = loadFirebaseAppletConfig();
    const app = getFirebaseAdminApp();
    const adminDb = getFirestore(app, cfg.firestoreDatabaseId);
    const snap = await adminDb.doc(`orders/${orderId}`).get();
    if (snap.exists) {
      const data = snap.data() as Record<string, unknown>;
      return {
        exists: true,
        customerId: String(data.customer_id || data.userId || ''),
        deliveryPartnerId: String(data.delivery_partner_id || ''),
        proofImageUrl: String(data.proof_image_url || ''),
      };
    }
  } catch {
    // Try RTDB fallback below, or return null if IAM is unavailable
  }

  try {
    const app = getFirebaseAdminApp();
    const rtdb = getDatabase(app);
    const snap = await rtdb.ref(`orders/${orderId}`).get();
    if (snap.exists()) {
      const data = snap.val() as Record<string, unknown>;
      return {
        exists: true,
        customerId: String(data.customer_id || data.userId || ''),
        deliveryPartnerId: String(data.delivery_partner_id || ''),
        proofImageUrl: String(data.proof_image_url || ''),
      };
    }
    return { exists: false, customerId: '', deliveryPartnerId: '', proofImageUrl: '' };
  } catch {
    return null;
  }
}

const STORAGE_PROOF_URI_RE =
  /^storage:\/\/(deliveryProofs\/([a-zA-Z0-9_-]{1,128})\/([a-zA-Z0-9_.-]{1,128}))$/;

export function parseStorageProofUri(storageUri: string): {
  objectPath: string;
  orderId: string;
  fileName: string;
} | null {
  if (!storageUri || typeof storageUri !== 'string') return null;
  const trimmed = storageUri.trim();
  if (trimmed.includes('..')) return null;
  const match = STORAGE_PROOF_URI_RE.exec(trimmed);
  if (!match) return null;
  return {
    objectPath: match[1],
    orderId: match[2],
    fileName: match[3],
  };
}

export async function uploadPrivateProofPhotoToStorage(params: {
  orderId: string;
  partnerUid: string;
  customerId: string;
  buffer: Buffer;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<{ storagePath: string; signedUrl: string; expiresAt: number }> {
  const ext =
    params.contentType === 'image/png'
      ? 'png'
      : params.contentType === 'image/webp'
        ? 'webp'
        : 'jpg';
  const objectPath = `deliveryProofs/${params.orderId}/proof_${Date.now()}.${ext}`;
  const app = getFirebaseAdminApp();
  const bucket = getStorage(app).bucket();
  const file = bucket.file(objectPath);

  await file.save(params.buffer, {
    resumable: false,
    contentType: params.contentType,
    metadata: {
      cacheControl: 'private, max-age=0, no-store',
      metadata: {
        orderId: params.orderId,
        customerId: params.customerId,
        deliveryPartnerId: params.partnerUid,
      },
    },
  });

  const expiresAt = Date.now() + 5 * 60 * 1000;
  const [signedUrl] = await file.getSignedUrl({
    version: 'v4',
    action: 'read',
    expires: expiresAt,
  });

  return {
    storagePath: `storage://${objectPath}`,
    signedUrl,
    expiresAt,
  };
}

export async function createSignedProofReadUrlFromStorage(
  storageUri: string
): Promise<{ signedUrl: string; expiresAt: number }> {
  const parsed = parseStorageProofUri(storageUri);
  if (!parsed) {
    throw new Error('INVALID_STORAGE_PROOF_URI');
  }
  const app = getFirebaseAdminApp();
  const file = getStorage(app).bucket().file(parsed.objectPath);
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const [signedUrl] = await file.getSignedUrl({
    version: 'v4',
    action: 'read',
    expires: expiresAt,
  });
  return { signedUrl, expiresAt };
}

function ensureStore(): PersistedAuthStore {
  if (!fs.existsSync(STORE_DIR)) {
    fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(STORE_FILE)) {
    const initial: PersistedAuthStore = {
      adminCredential: null,
      userRoles: {},
      sessions: {},
      auditLogs: [],
    };
    fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), { mode: 0o600 });
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedAuthStore>;
    return {
      adminCredential: parsed.adminCredential ?? null,
      userRoles: parsed.userRoles ?? {},
      sessions: parsed.sessions ?? {},
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
  } catch {
    return {
      adminCredential: null,
      userRoles: {},
      sessions: {},
      auditLogs: [],
    };
  }
}

function saveStore(store: PersistedAuthStore): void {
  if (!fs.existsSync(STORE_DIR)) {
    fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, STORE_FILE);
}

export function maskIp(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const clean = ip.replace(/^::ffff:/, '');
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
    }
  }
  return clean.slice(0, 12) + '…';
}

export function appendAuditLog(entry: Omit<SecurityAuditEntry, 'id' | 'timestamp'>): void {
  const store = ensureStore();
  const fullEntry: SecurityAuditEntry = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    ...entry,
  };
  store.auditLogs = [fullEntry, ...store.auditLogs].slice(0, 120);
  saveStore(store);
}

export function getAuditLogs(): SecurityAuditEntry[] {
  return ensureStore().auditLogs;
}

// Scrypt password hashing with random 16-byte per-credential salt
export function hashPasswordScrypt(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plainPassword, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyEnvPasscodeTimingSafe(candidate: string, configured: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

export function getEnvAdminPasscode(): string {
  return (process.env.ADMIN_ACCESS_PASSCODE || '').trim();
}

export function getAdminCredentialMetadata() {
  const store = ensureStore();
  const envConfigured = getEnvAdminPasscode().length > 0;
  const cred = store.adminCredential;
  return {
    envPasscodeConfigured: envConfigured,
    setupRequired: !envConfigured && !cred,
    mfaEnabled: Boolean(cred?.mfaEnabled && cred?.mfaSecret),
    adminConfigured: envConfigured || Boolean(cred),
    adminDisplayName: cred?.displayName || null,
  };
}

export function verifyAdminPasscodeOrHash(candidatePasscode: string): boolean {
  const envPasscode = getEnvAdminPasscode();
  if (envPasscode.length > 0) {
    return verifyEnvPasscodeTimingSafe(candidatePasscode, envPasscode);
  }
  const store = ensureStore();
  if (!store.adminCredential) return false;
  return verifyPasswordScrypt(candidatePasscode, store.adminCredential.passwordHash);
}

export function claimInitialAdminCredential(params: {
  uid: string;
  email: string;
  displayName: string;
  password: string;
}): void {
  const store = ensureStore();
  if (getEnvAdminPasscode().length > 0) {
    throw new Error('ENV_PASSCODE_OVERRIDES_SETUP');
  }
  if (store.adminCredential) {
    throw new Error('ADMIN_ALREADY_CLAIMED');
  }
  const now = Date.now();
  store.adminCredential = {
    adminUid: params.uid,
    adminEmail: params.email,
    displayName: params.displayName.slice(0, 80),
    passwordHash: hashPasswordScrypt(params.password),
    mfaEnabled: false,
    mfaSecret: '',
    createdAt: now,
    updatedAt: now,
  };
  store.userRoles[params.uid] = 'ADMIN';
  saveStore(store);
}

export function getServerRoleForUser(uid: string): BackendRole {
  const store = ensureStore();
  const role = store.userRoles[uid];
  if (role === 'ADMIN' || role === 'DELIVERY_PARTNER' || role === 'CUSTOMER') {
    return role;
  }
  if (store.adminCredential?.adminUid === uid) {
    return 'ADMIN';
  }
  return 'CUSTOMER';
}

export function setServerRoleForUser(uid: string, role: BackendRole): void {
  const store = ensureStore();
  store.userRoles[uid] = role;
  saveStore(store);
}

export function getAllUserRolesMap(): Record<string, BackendRole> {
  return { ...ensureStore().userRoles };
}

// HMAC-SHA256 Signed Cookie Helpers
export function signSessionToken(sessionId: string): string {
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(sessionId)
    .digest('hex');
  return `${sessionId}.${sig}`;
}

export function verifySignedSessionToken(cookieVal: string | undefined): string | null {
  if (!cookieVal || typeof cookieVal !== 'string') return null;
  const dotIdx = cookieVal.indexOf('.');
  if (dotIdx <= 0) return null;
  const sessionId = cookieVal.slice(0, dotIdx);
  const sigHex = cookieVal.slice(dotIdx + 1);
  if (!sessionId || !sigHex || sigHex.length !== 64) return null;

  const expectedHex = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(sessionId)
    .digest('hex');
  try {
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length) return null;
    return crypto.timingSafeEqual(a, b) ? sessionId : null;
  } catch {
    return null;
  }
}

export function createServerSession(params: {
  uid: string;
  email: string;
  name: string;
  role: BackendRole;
  kind: 'user' | 'admin';
  mfaVerified: boolean;
  ipMasked: string;
  userAgent: string;
}): { session: ServerSessionRecord; signedToken: string } {
  const store = ensureStore();
  const now = Date.now();
  const ttl = params.kind === 'admin' ? ADMIN_SESSION_TTL_MS : USER_SESSION_TTL_MS;
  const sessionId = crypto.randomUUID();
  const session: ServerSessionRecord = {
    sessionId,
    uid: params.uid,
    email: params.email,
    name: params.name,
    role: params.role,
    kind: params.kind,
    mfaVerified: params.mfaVerified,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: now + ttl,
    ipMasked: params.ipMasked,
    userAgent: params.userAgent.slice(0, 120),
  };

  // Prune expired sessions on write
  for (const [id, existing] of Object.entries(store.sessions)) {
    if (existing.expiresAt <= now) {
      delete store.sessions[id];
    }
  }
  store.sessions[sessionId] = session;
  saveStore(store);
  return { session, signedToken: signSessionToken(sessionId) };
}

export function getActiveSession(
  signedCookie: string | undefined,
  expectedKind?: 'user' | 'admin'
): ServerSessionRecord | null {
  const sessionId = verifySignedSessionToken(signedCookie);
  if (!sessionId) return null;

  const store = ensureStore();
  const session = store.sessions[sessionId];
  if (!session) return null;

  const now = Date.now();
  if (session.expiresAt <= now) {
    delete store.sessions[sessionId];
    saveStore(store);
    return null;
  }

  if (session.kind === 'admin' && now - session.lastActiveAt > ADMIN_IDLE_TTL_MS) {
    delete store.sessions[sessionId];
    saveStore(store);
    return null;
  }

  if (expectedKind && session.kind !== expectedKind) {
    return null;
  }

  session.lastActiveAt = now;
  saveStore(store);
  return session;
}

export function revokeSessionById(sessionId: string): boolean {
  const store = ensureStore();
  if (!store.sessions[sessionId]) return false;
  delete store.sessions[sessionId];
  saveStore(store);
  return true;
}

export function revokeAllAdminSessions(): number {
  const store = ensureStore();
  let count = 0;
  for (const [id, sess] of Object.entries(store.sessions)) {
    if (sess.kind === 'admin') {
      delete store.sessions[id];
      count += 1;
    }
  }
  saveStore(store);
  return count;
}

export function revokeAllSessionsForUser(uid: string): number {
  const store = ensureStore();
  let count = 0;
  for (const [id, sess] of Object.entries(store.sessions)) {
    if (sess.uid === uid) {
      delete store.sessions[id];
      count += 1;
    }
  }
  saveStore(store);
  return count;
}

export function listActiveAdminSessions(currentSessionId?: string) {
  const store = ensureStore();
  const now = Date.now();
  return Object.values(store.sessions)
    .filter(
      (s) =>
        s.kind === 'admin' &&
        s.expiresAt > now &&
        now - s.lastActiveAt <= ADMIN_IDLE_TTL_MS
    )
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
    .map((s) => ({
      publicId: s.sessionId.slice(0, 8),
      sessionId: s.sessionId,
      isCurrent: s.sessionId === currentSessionId,
      email: s.email,
      name: s.name,
      mfaVerified: s.mfaVerified,
      ipMasked: s.ipMasked,
      userAgent: s.userAgent,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
      expiresAt: s.expiresAt,
    }));
}

// Brute-Force Rate Limiting
export function checkRateLimit(bucketKey: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const timestamps = (failedAttemptBuckets.get(bucketKey) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  failedAttemptBuckets.set(bucketKey, timestamps);
  if (timestamps.length >= MAX_FAILED_ATTEMPTS) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedAttempt(bucketKey: string): void {
  const now = Date.now();
  const timestamps = (failedAttemptBuckets.get(bucketKey) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );
  timestamps.push(now);
  failedAttemptBuckets.set(bucketKey, timestamps);
}

export function clearRateLimit(bucketKey: string): void {
  failedAttemptBuckets.delete(bucketKey);
}

// RFC 6238 TOTP Multi-Factor Authentication (HMAC-SHA1, 30s period, 6 digits)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLen = 20): string {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpAtCounter(secret: string, counter: number): string {
  const key = decodeBase32(secret);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode) || !secret) return false;
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const candidateBuf = Buffer.from(cleanCode, 'utf8');
  for (let delta = -1; delta <= 1; delta++) {
    const expected = generateTotpAtCounter(secret, currentStep + delta);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(accountEmail: string, secret: string): string {
  const issuer = encodeURIComponent('TALBHI Admin');
  const label = encodeURIComponent(`TALBHI Admin:${accountEmail}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export function createMfaChallenge(params: {
  uid: string;
  email: string;
  name: string;
  pendingSecret?: string;
}): MfaChallengeRecord {
  const challenge: MfaChallengeRecord = {
    challengeId: crypto.randomUUID(),
    uid: params.uid,
    email: params.email,
    name: params.name,
    expiresAt: Date.now() + 5 * 60 * 1000,
    pendingSecret: params.pendingSecret,
  };
  mfaChallenges.set(challenge.challengeId, challenge);
  return challenge;
}

export function consumeMfaChallenge(challengeId: string): MfaChallengeRecord | null {
  const rec = mfaChallenges.get(challengeId);
  if (!rec) return null;
  if (rec.expiresAt <= Date.now()) {
    mfaChallenges.delete(challengeId);
    return null;
  }
  return rec;
}

export function deleteMfaChallenge(challengeId: string): void {
  mfaChallenges.delete(challengeId);
}

export function enableAdminMfa(params: {
  uid: string;
  email: string;
  name: string;
  secret: string;
}): void {
  const store = ensureStore();
  const now = Date.now();
  if (!store.adminCredential) {
    store.adminCredential = {
      adminUid: params.uid,
      adminEmail: params.email,
      displayName: params.name,
      passwordHash: '',
      mfaEnabled: true,
      mfaSecret: params.secret,
      createdAt: now,
      updatedAt: now,
    };
  } else {
    store.adminCredential.mfaEnabled = true;
    store.adminCredential.mfaSecret = params.secret;
    store.adminCredential.updatedAt = now;
  }
  saveStore(store);
}

export function disableAdminMfa(): void {
  const store = ensureStore();
  if (store.adminCredential) {
    store.adminCredential.mfaEnabled = false;
    store.adminCredential.mfaSecret = '';
    store.adminCredential.updatedAt = Date.now();
    saveStore(store);
  }
}

export function getAdminMfaSecret(): string {
  const store = ensureStore();
  return store.adminCredential?.mfaEnabled ? store.adminCredential.mfaSecret : '';
}
