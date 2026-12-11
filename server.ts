import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  createHttpRazorpayClient,
  handleAdminListPaymentsAndLogs,
  handleAdminRefundBankQrPayment,
  handleAdminVerifyBankQrPayment,
  handleCreateBankQrPaymentOrder,
  handleCreatePaymentOrder,
  handleGetPaymentStatus,
  handleGetPublicUpiConfig,
  handleInitiateRefund,
  handleRazorpayWebhook,
  handleSaveUpiPaymentConfig,
  handleSubmitUpiTransactionReference,
  handleVerifyPayment,
  PaymentServiceError,
  type BankQrPaymentStoreAdapter,
  type RazorpayGatewayClient,
} from './functions/src/payments.ts';
import { createFirebasePaymentStore } from './functions/src/firebasePaymentStore.ts';
import {
  createFileBackedPaymentStore,
  deleteLocalProductOverride,
  listLocalProductOverrides,
  saveLocalProductOverride,
} from './server/paymentFallbackStore.ts';
import {
  ADMIN_SESSION_TTL_MS,
  USER_SESSION_TTL_MS,
  appendAuditLog,
  buildOtpAuthUri,
  checkRateLimit,
  claimInitialAdminCredential,
  clearRateLimit,
  consumeMfaChallenge,
  createMfaChallenge,
  createServerSession,
  createSignedProofReadUrlFromStorage,
  deleteMfaChallenge,
  disableAdminMfa,
  enableAdminMfa,
  generateBase32Secret,
  getActiveSession,
  getAdminCredentialMetadata,
  getAdminDashboardDataFromFirebase,
  getAdminMfaSecret,
  getAllUserRolesMap,
  getAuditLogs,
  getEnvAdminPasscode,
  getFirebaseAdminApp,
  getOrderParticipantsFromFirebase,
  getServerRoleForUser,
  isAuthorizedAdminEmail,
  listActiveAdminSessions,
  maskIp,
  mirrorUserRoleToFirebaseDatabases,
  parseStorageProofUri,
  recordFailedAttempt,
  revokeAllAdminSessions,
  revokeAllSessionsForUser,
  revokeFirebaseUserTokens,
  revokeSessionById,
  setFirebaseCustomClaimsForUser,
  setServerRoleForUser,
  uploadPrivateProofPhotoToStorage,
  verifyAdminPasscodeOrHash,
  verifyFirebaseBearerToken,
  verifyTotpCode,
  type AdminDashboardDataPayload,
  type BackendRole,
  type OrderParticipantLookup,
  type ServerSessionRecord,
  type VerifiedFirebaseUser,
} from './server/authSecurity.ts';

const ADMIN_COOKIE_NAME = 'talbhi_admin_session';
const USER_COOKIE_NAME = 'talbhi_user_session';

export interface AuthSecurityDeps {
  verifyToken?: (idToken: string, checkRevoked?: boolean) => Promise<VerifiedFirebaseUser>;
  setCustomClaims?: (
    uid: string,
    role: BackendRole
  ) => Promise<{ synced: boolean; iamWarning?: string }>;
  revokeRefreshTokens?: (
    uid: string
  ) => Promise<{ revoked: boolean; iamWarning?: string }>;
  mirrorUserRole?: (uid: string, role: BackendRole) => Promise<void>;
  getOrderParticipants?: (orderId: string) => Promise<OrderParticipantLookup | null>;
  getAdminDashboardData?: () => Promise<AdminDashboardDataPayload | null>;
  uploadPrivateProof?: (params: {
    orderId: string;
    partnerUid: string;
    customerId: string;
    buffer: Buffer;
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  }) => Promise<{ storagePath: string; signedUrl: string; expiresAt: number }>;
  createSignedProofUrl?: (
    storageUri: string
  ) => Promise<{ signedUrl: string; expiresAt: number }>;
  paymentStore?: BankQrPaymentStoreAdapter;
  razorpayGateway?: RazorpayGatewayClient;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function setSecureCookie(res: Response, name: string, value: string, maxAgeMs: number): void {
  const maxAgeSec = Math.max(0, Math.floor(maxAgeMs / 1000));
  res.append(
    'Set-Cookie',
    `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSecureCookie(res: Response, name: string): void {
  res.append(
    'Set-Cookie',
    `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'TALBHI-App') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

export function createTalbhiApp(deps: AuthSecurityDeps = {}) {
  const verifyToken = deps.verifyToken || verifyFirebaseBearerToken;
  const setCustomClaims = deps.setCustomClaims || setFirebaseCustomClaimsForUser;
  const revokeRefreshTokens = deps.revokeRefreshTokens || revokeFirebaseUserTokens;
  const mirrorUserRole = deps.mirrorUserRole || mirrorUserRoleToFirebaseDatabases;
  const getOrderParticipants = deps.getOrderParticipants || getOrderParticipantsFromFirebase;
  const getAdminDashboardData = deps.getAdminDashboardData || getAdminDashboardDataFromFirebase;
  const uploadPrivateProof = deps.uploadPrivateProof || uploadPrivateProofPhotoToStorage;
  const createSignedProofUrl = deps.createSignedProofUrl || createSignedProofReadUrlFromStorage;

  const app = express();
  app.set('trust proxy', 1);

  const standardJsonParser = express.json({ limit: '64kb' });
  const upiConfigJsonParser = express.json({ limit: '1mb' });
  const proofUploadJsonParser = express.json({ limit: '12mb' });
  const webhookRawParser = express.raw({ type: 'application/json', limit: '256kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/payments/webhook') {
      webhookRawParser(req, res, next);
      return;
    }
    if (req.path === '/api/payments/upi-config') {
      upiConfigJsonParser(req, res, next);
      return;
    }
    if (req.path === '/api/storage/proof-upload') {
      proofUploadJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });

  // Defensive headers across all responses (never set X-Frame-Options for AI Studio iframe)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // CSRF / Origin check for state-changing API mutations (webhooks use HMAC signature verification instead)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/payments/webhook') {
      next();
      return;
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (!isSameOriginOrCustomHeader(req)) {
        res.status(403).json({ error: 'Cross-site request rejected.' });
        return;
      }
    }
    next();
  });

  async function resolveCallerIdentity(
    req: Request
  ): Promise<{
    uid: string;
    email: string;
    name: string;
    role: BackendRole;
    claims: { admin: boolean; deliveryPartner: boolean };
    userSession: ServerSessionRecord | null;
    adminSession: ServerSessionRecord | null;
  } | null> {
    const cookies = parseCookies(req.headers.cookie);
    const adminSession = getActiveSession(cookies[ADMIN_COOKIE_NAME], 'admin');
    const userSession = getActiveSession(cookies[USER_COOKIE_NAME], 'user');

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        try {
          const verified = await verifyToken(token, true);
          if (!verified.emailVerified) {
            return null;
          }
          const rawClaims = verified.claims || { admin: false, deliveryPartner: false };
          const allowlistedAdmin = isAuthorizedAdminEmail(verified.email, verified.emailVerified);
          const claims = {
            admin: Boolean(rawClaims.admin) || allowlistedAdmin,
            deliveryPartner: !rawClaims.admin && !allowlistedAdmin && Boolean(rawClaims.deliveryPartner),
          };
          const resolvedRole: BackendRole = claims.admin
            ? 'ADMIN'
            : claims.deliveryPartner
              ? 'DELIVERY_PARTNER'
              : 'CUSTOMER';
          const matchedAdminSession =
            claims.admin && adminSession?.uid === verified.uid ? adminSession : null;
          const matchedUserSession =
            userSession?.uid === verified.uid ? userSession : null;
          return {
            uid: verified.uid,
            email: verified.email,
            name: verified.name,
            role: resolvedRole,
            claims,
            userSession: matchedUserSession,
            adminSession: matchedAdminSession,
          };
        } catch {
          return null;
        }
      }
    }

    if (adminSession && adminSession.role === 'ADMIN') {
      return {
        uid: adminSession.uid,
        email: adminSession.email,
        name: adminSession.name,
        role: 'ADMIN',
        claims: { admin: true, deliveryPartner: false },
        userSession,
        adminSession,
      };
    }

    if (userSession) {
      const resolvedRole = getServerRoleForUser(userSession.uid);
      return {
        uid: userSession.uid,
        email: userSession.email,
        name: userSession.name,
        role: resolvedRole,
        claims: {
          admin: resolvedRole === 'ADMIN',
          deliveryPartner: resolvedRole === 'DELIVERY_PARTNER',
        },
        userSession,
        adminSession: null,
      };
    }

    return null;
  }

  // Middleware: Require valid verified ADMIN custom claim (+ MFA session when MFA enabled) on /api/admin/*
  async function requireAdminSession(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);

    if (!caller) {
      appendAuditLog({
        event: 'ADMIN_ROUTE_ACCESS',
        actorUid: 'anonymous',
        actorEmail: 'anonymous',
        role: 'ANONYMOUS',
        outcome: 'DENIED',
        ipMasked,
        detail: `Unauthenticated request blocked on ${req.method} ${req.path}`,
      });
      res.status(401).json({ error: 'Authentication required (HTTP 401).' });
      return;
    }

    const meta = getAdminCredentialMetadata();
    if (!caller.claims.admin || caller.role !== 'ADMIN') {
      appendAuditLog({
        event: 'ADMIN_ROUTE_ACCESS',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: `Non-admin role (${caller.role}) blocked on ${req.method} ${req.path}`,
      });
      res.status(403).json({ error: 'Administrator privileges required (HTTP 403).' });
      return;
    }

    if (meta.mfaEnabled && (!caller.adminSession || !caller.adminSession.mfaVerified)) {
      appendAuditLog({
        event: 'ADMIN_MFA_REQUIRED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: `MFA verification required for ${req.method} ${req.path}`,
      });
      res.status(403).json({ error: 'Administrator multi-factor verification required (HTTP 403).' });
      return;
    }

    const sessionInfo: ServerSessionRecord = caller.adminSession || {
      sessionId: `claim_${caller.uid.slice(0, 8)}`,
      uid: caller.uid,
      email: caller.email,
      name: caller.name,
      role: 'ADMIN',
      kind: 'admin',
      mfaVerified: false,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
      ipMasked,
      userAgent: String(req.headers['user-agent'] || 'browser').slice(0, 120),
    };

    (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller = sessionInfo;
    next();
  }

  // Healthcheck
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'talbhi-auth-api' });
  });

  // Establish HttpOnly user session from verified Firebase ID token Custom Claims (never trusts client-supplied role)
  app.post('/api/auth/session', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const ipMasked = maskIp(req.ip);

    if (!token) {
      res.status(401).json({ error: 'Missing Firebase ID token.' });
      return;
    }

    try {
      const verified = await verifyToken(token, true);
      if (!verified.emailVerified) {
        res.status(403).json({ error: 'Verified email address required.' });
        return;
      }

      const allowlistedAdmin = isAuthorizedAdminEmail(verified.email, verified.emailVerified);
      const isAdmin = Boolean(verified.claims?.admin) || allowlistedAdmin;
      const effectiveClaims = {
        admin: isAdmin,
        deliveryPartner: !isAdmin && Boolean(verified.claims?.deliveryPartner),
      };
      const role: BackendRole = isAdmin
        ? 'ADMIN'
        : effectiveClaims.deliveryPartner
          ? 'DELIVERY_PARTNER'
          : 'CUSTOMER';

      let claimsSynced = Boolean(verified.claims?.admin);
      if (allowlistedAdmin && !verified.claims?.admin) {
        const syncRes = await setCustomClaims(verified.uid, 'ADMIN');
        claimsSynced = syncRes.synced;
        await mirrorUserRole(verified.uid, 'ADMIN');
      }

      if (getServerRoleForUser(verified.uid) !== role) {
        setServerRoleForUser(verified.uid, role);
      }

      const { signedToken, session } = createServerSession({
        uid: verified.uid,
        email: verified.email,
        name: verified.name,
        role,
        kind: 'user',
        mfaVerified: false,
        ipMasked,
        userAgent: String(req.headers['user-agent'] || 'browser'),
      });

      setSecureCookie(res, USER_COOKIE_NAME, signedToken, USER_SESSION_TTL_MS);

      const meta = getAdminCredentialMetadata();
      let adminSessionActive = false;
      if (role === 'ADMIN' && !meta.mfaEnabled) {
        const { signedToken: adminSignedToken } = createServerSession({
          uid: verified.uid,
          email: verified.email,
          name: verified.name,
          role: 'ADMIN',
          kind: 'admin',
          mfaVerified: false,
          ipMasked,
          userAgent: String(req.headers['user-agent'] || 'browser'),
        });
        setSecureCookie(res, ADMIN_COOKIE_NAME, adminSignedToken, ADMIN_SESSION_TTL_MS);
        adminSessionActive = true;
      } else if (role !== 'ADMIN') {
        clearSecureCookie(res, ADMIN_COOKIE_NAME);
      }

      res.json({
        authenticated: true,
        uid: session.uid,
        email: session.email,
        name: session.name,
        role,
        adminSessionActive,
        claimsSynced,
        customClaims: effectiveClaims,
        revocationChecked: verified.revocationChecked ?? true,
        expiresAt: session.expiresAt,
      });
    } catch {
      res.status(401).json({ error: 'Invalid, revoked, or expired Firebase ID token.' });
    }
  });

  // Explicitly block any self-promotion attempt by Customers or Delivery Partners
  app.post('/api/auth/role', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    appendAuditLog({
      event: 'SELF_ROLE_ESCALATION_BLOCKED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      role: caller.role,
      outcome: 'DENIED',
      ipMasked,
      detail: `Rejected client role mutation request for ${String(req.body?.role || 'unknown')}`,
    });
    res.status(403).json({
      error: 'Role changes require an authenticated Administrator session.',
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const userSession = getActiveSession(cookies[USER_COOKIE_NAME], 'user');
    const adminSession = getActiveSession(cookies[ADMIN_COOKIE_NAME], 'admin');
    if (userSession) revokeSessionById(userSession.sessionId);
    if (adminSession) revokeSessionById(adminSession.sessionId);
    clearSecureCookie(res, USER_COOKIE_NAME);
    clearSecureCookie(res, ADMIN_COOKIE_NAME);
    res.json({ ok: true });
  });

  // Check Admin Auth Gate state (safe metadata only — NEVER returns passwords, hashes, or secrets)
  app.get('/api/admin/auth/session', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const meta = getAdminCredentialMetadata();
    const isAdminClaim = Boolean(caller?.claims.admin && caller?.role === 'ADMIN');
    const adminActive = Boolean(
      isAdminClaim &&
        (!meta.mfaEnabled || (caller?.adminSession && caller.adminSession.mfaVerified))
    );

    res.json({
      authenticated: Boolean(caller),
      adminSessionActive: adminActive,
      role: caller?.role || null,
      setupRequired: false,
      mfaEnabled: meta.mfaEnabled,
      sessionExpiresAt: caller?.adminSession?.expiresAt || null,
      user: caller
        ? {
            uid: caller.uid,
            email: caller.email,
            name: caller.name,
          }
        : null,
    });
  });

  // Setup endpoint restricted strictly to callers who already hold the Firebase admin=true custom claim
  app.post('/api/admin/auth/setup', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required (HTTP 401).' });
      return;
    }
    if (!caller.claims.admin || caller.role !== 'ADMIN') {
      appendAuditLog({
        event: 'ADMIN_INITIAL_SETUP',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: 'Blocked non-admin attempt to invoke /api/admin/auth/setup.',
      });
      res.status(403).json({
        error: 'Administrator custom claim (admin=true) is required. Provision admins via Admin SDK.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 10 || password.length > 128) {
      res.status(400).json({ error: 'Admin password must be between 10 and 128 characters.' });
      return;
    }

    try {
      claimInitialAdminCredential({
        uid: caller.uid,
        email: caller.email,
        displayName: caller.name,
        password,
      });

      const { session, signedToken } = createServerSession({
        uid: caller.uid,
        email: caller.email,
        name: caller.name,
        role: 'ADMIN',
        kind: 'admin',
        mfaVerified: false,
        ipMasked,
        userAgent: String(req.headers['user-agent'] || 'browser'),
      });

      setSecureCookie(res, ADMIN_COOKIE_NAME, signedToken, ADMIN_SESSION_TTL_MS);
      appendAuditLog({
        event: 'ADMIN_INITIAL_SETUP',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: 'ADMIN',
        outcome: 'SUCCESS',
        ipMasked,
        detail: 'Administrator step-up credential configured by claim-verified admin.',
      });

      res.status(201).json({
        adminSessionActive: true,
        sessionExpiresAt: session.expiresAt,
        mfaEnabled: false,
        claimsSynced: true,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      appendAuditLog({
        event: 'ADMIN_INITIAL_SETUP',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: `Setup blocked: ${code || 'already configured'}`,
      });
      if (code === 'ENV_PASSCODE_OVERRIDES_SETUP') {
        res.status(409).json({
          error: 'Server ADMIN_ACCESS_PASSCODE is already configured.',
        });
        return;
      }
      res.status(403).json({ error: 'Administrator step-up credential is already configured.' });
    }
  });

  // Rate-limited Admin step-up verification (requires existing Firebase admin=true custom claim — never promotes)
  app.post('/api/admin/auth/login', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);
    if (!caller) {
      res.status(401).json({ error: 'Sign in with your account first (HTTP 401).' });
      return;
    }

    if (!caller.claims.admin || caller.role !== 'ADMIN') {
      appendAuditLog({
        event: 'ADMIN_LOGIN',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: `Non-admin account (${caller.role}) blocked from admin login endpoint.`,
      });
      res.status(403).json({ error: 'Administrator custom claim required (HTTP 403).' });
      return;
    }

    const bucketKey = `admin_login:${req.ip || 'unknown'}:${caller.uid}`;
    const rateCheck = checkRateLimit(bucketKey);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      appendAuditLog({
        event: 'ADMIN_LOGIN_RATE_LIMIT',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'RATE_LIMITED',
        ipMasked,
        detail: `Blocked login for ${rateCheck.retryAfterSec}s after repeated failed attempts.`,
      });
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        retryAfterSec: rateCheck.retryAfterSec,
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Administrator password is required.' });
      return;
    }

    const meta = getAdminCredentialMetadata();
    if (!meta.adminConfigured) {
      // Allow claim-verified admin with MFA enabled (without passcode) to proceed straight to TOTP challenge
      if (meta.mfaEnabled) {
        const challenge = createMfaChallenge({
          uid: caller.uid,
          email: caller.email,
          name: caller.name,
        });
        res.json({
          mfaRequired: true,
          challengeId: challenge.challengeId,
          adminSessionActive: false,
        });
        return;
      }
      res.status(409).json({ error: 'Administrator step-up passcode is not configured on server.' });
      return;
    }

    const validPassword = verifyAdminPasscodeOrHash(password);
    if (!validPassword) {
      recordFailedAttempt(bucketKey);
      appendAuditLog({
        event: 'ADMIN_LOGIN',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: 'Invalid administrator step-up credentials supplied.',
      });
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    clearRateLimit(bucketKey);

    if (meta.mfaEnabled) {
      const challenge = createMfaChallenge({
        uid: caller.uid,
        email: caller.email,
        name: caller.name,
      });
      appendAuditLog({
        event: 'ADMIN_LOGIN_MFA_CHALLENGE',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'SUCCESS',
        ipMasked,
        detail: 'Primary credential verified; awaiting TOTP MFA code.',
      });
      res.json({
        mfaRequired: true,
        challengeId: challenge.challengeId,
        adminSessionActive: false,
      });
      return;
    }

    const { session, signedToken } = createServerSession({
      uid: caller.uid,
      email: caller.email,
      name: caller.name,
      role: 'ADMIN',
      kind: 'admin',
      mfaVerified: false,
      ipMasked,
      userAgent: String(req.headers['user-agent'] || 'browser'),
    });

    setSecureCookie(res, ADMIN_COOKIE_NAME, signedToken, ADMIN_SESSION_TTL_MS);
    appendAuditLog({
      event: 'ADMIN_LOGIN',
      actorUid: caller.uid,
      actorEmail: caller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked,
      detail: 'Administrator session issued for claim-verified admin.',
    });

    res.json({
      mfaRequired: false,
      adminSessionActive: true,
      sessionExpiresAt: session.expiresAt,
      mfaEnabled: false,
      claimsSynced: true,
    });
  });

  // Rate-limited Step-Up TOTP MFA verification (requires existing Firebase admin=true custom claim)
  app.post('/api/admin/auth/mfa/verify', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!caller.claims.admin || caller.role !== 'ADMIN') {
      res.status(403).json({ error: 'Administrator custom claim required (HTTP 403).' });
      return;
    }

    const bucketKey = `admin_mfa:${req.ip || 'unknown'}:${caller.uid}`;
    const rateCheck = checkRateLimit(bucketKey);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: `Too many MFA attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        retryAfterSec: rateCheck.retryAfterSec,
      });
      return;
    }

    const challengeId =
      typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const challenge = consumeMfaChallenge(challengeId);
    if (!challenge || challenge.uid !== caller.uid) {
      recordFailedAttempt(bucketKey);
      res.status(401).json({ error: 'MFA challenge expired or invalid. Sign in again.' });
      return;
    }

    const secret = getAdminMfaSecret();
    if (!verifyTotpCode(secret, code)) {
      recordFailedAttempt(bucketKey);
      appendAuditLog({
        event: 'ADMIN_MFA_VERIFY',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: 'Invalid 6-digit TOTP authenticator code.',
      });
      res.status(401).json({ error: 'Invalid 6-digit authenticator code.' });
      return;
    }

    clearRateLimit(bucketKey);
    deleteMfaChallenge(challengeId);

    const { session, signedToken } = createServerSession({
      uid: caller.uid,
      email: caller.email,
      name: caller.name,
      role: 'ADMIN',
      kind: 'admin',
      mfaVerified: true,
      ipMasked,
      userAgent: String(req.headers['user-agent'] || 'browser'),
    });

    setSecureCookie(res, ADMIN_COOKIE_NAME, signedToken, ADMIN_SESSION_TTL_MS);
    appendAuditLog({
      event: 'ADMIN_MFA_VERIFY',
      actorUid: caller.uid,
      actorEmail: caller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked,
      detail: 'TOTP MFA verified and administrator session issued.',
    });

    res.json({
      adminSessionActive: true,
      sessionExpiresAt: session.expiresAt,
      mfaEnabled: true,
      claimsSynced: true,
    });
  });

  app.post('/api/admin/auth/logout', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const adminSession = getActiveSession(cookies[ADMIN_COOKIE_NAME], 'admin');
    if (adminSession) {
      revokeSessionById(adminSession.sessionId);
      appendAuditLog({
        event: 'ADMIN_LOGOUT',
        actorUid: adminSession.uid,
        actorEmail: adminSession.email,
        role: 'ADMIN',
        outcome: 'SUCCESS',
        ipMasked: maskIp(req.ip),
        detail: 'Administrator logged out and session revoked.',
      });
    }
    clearSecureCookie(res, ADMIN_COOKIE_NAME);
    res.json({ ok: true });
  });

  // =========================================================================
  // PROTECTED ADMIN APIs (requireAdminSession -> 401 unauth, 403 non-admin)
  // =========================================================================

  app.get('/api/admin/overview', requireAdminSession, (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    const meta = getAdminCredentialMetadata();
    const sessions = listActiveAdminSessions(adminCaller.sessionId);
    res.json({
      verified: true,
      envPasscodeConfigured: meta.envPasscodeConfigured,
      mfaEnabled: meta.mfaEnabled,
      activeAdminSessionCount: sessions.length,
      currentSession: {
        publicId: adminCaller.sessionId.slice(0, 8),
        email: adminCaller.email,
        mfaVerified: adminCaller.mfaVerified,
        expiresAt: adminCaller.expiresAt,
      },
      serverRoleCount: Object.keys(getAllUserRolesMap()).length,
    });
  });

  app.get('/api/admin/dashboard-data', requireAdminSession, async (_req: Request, res: Response) => {
    const data = await getAdminDashboardData();
    if (!data) {
      res.status(503).json({
        error: 'Firebase Admin Firestore/RTDB read unavailable until GCP IAM credentials are configured.',
      });
      return;
    }
    res.json(data);
  });

  app.get('/api/admin/security/sessions', requireAdminSession, (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    res.json({
      sessions: listActiveAdminSessions(adminCaller.sessionId),
      auditLogs: getAuditLogs(),
    });
  });

  app.post(
    '/api/admin/security/sessions/:sessionId/revoke',
    requireAdminSession,
    (req: Request, res: Response) => {
      const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
      const targetId = String(req.params.sessionId || '');
      const revoked = revokeSessionById(targetId);
      if (targetId === adminCaller.sessionId) {
        clearSecureCookie(res, ADMIN_COOKIE_NAME);
      }
      appendAuditLog({
        event: 'SESSION_REVOKED',
        actorUid: adminCaller.uid,
        actorEmail: adminCaller.email,
        role: 'ADMIN',
        outcome: 'SUCCESS',
        ipMasked: maskIp(req.ip),
        detail: `Revoked admin session ${targetId.slice(0, 8)}`,
      });
      res.json({ revoked, selfRevoked: targetId === adminCaller.sessionId });
    }
  );

  app.post('/api/admin/security/revoke-all', requireAdminSession, (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    const revokedCount = revokeAllAdminSessions();
    clearSecureCookie(res, ADMIN_COOKIE_NAME);
    appendAuditLog({
      event: 'ALL_ADMIN_SESSIONS_REVOKED',
      actorUid: adminCaller.uid,
      actorEmail: adminCaller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked: maskIp(req.ip),
      detail: `Revoked ${revokedCount} active administrator session(s).`,
    });
    res.json({ revokedCount, loggedOut: true });
  });

  app.post('/api/admin/security/mfa/enroll', requireAdminSession, (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    const secret = generateBase32Secret(20);
    const challenge = createMfaChallenge({
      uid: adminCaller.uid,
      email: adminCaller.email,
      name: adminCaller.name,
      pendingSecret: secret,
    });
    res.json({
      challengeId: challenge.challengeId,
      secret,
      otpauthUri: buildOtpAuthUri(adminCaller.email, secret),
    });
  });

  app.post('/api/admin/security/mfa/confirm', requireAdminSession, (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    const challengeId =
      typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    const challenge = consumeMfaChallenge(challengeId);
    if (!challenge || challenge.uid !== adminCaller.uid || !challenge.pendingSecret) {
      res.status(400).json({ error: 'MFA setup session expired. Start enrollment again.' });
      return;
    }

    if (!verifyTotpCode(challenge.pendingSecret, code)) {
      res.status(400).json({ error: 'Code does not match. Check your authenticator app.' });
      return;
    }

    enableAdminMfa({
      uid: adminCaller.uid,
      email: adminCaller.email,
      name: adminCaller.name,
      secret: challenge.pendingSecret,
    });
    deleteMfaChallenge(challengeId);
    appendAuditLog({
      event: 'ADMIN_MFA_ENABLED',
      actorUid: adminCaller.uid,
      actorEmail: adminCaller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked: maskIp(req.ip),
      detail: 'TOTP multi-factor authentication enabled for administrator.',
    });
    res.json({ mfaEnabled: true });
  });

  app.post('/api/admin/security/mfa/disable', requireAdminSession, (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    disableAdminMfa();
    appendAuditLog({
      event: 'ADMIN_MFA_DISABLED',
      actorUid: adminCaller.uid,
      actorEmail: adminCaller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked: maskIp(req.ip),
      detail: 'TOTP multi-factor authentication disabled by administrator.',
    });
    res.json({ mfaEnabled: false });
  });

  app.post('/api/admin/roles/grant', requireAdminSession, async (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
    const targetUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    const nextRoleRaw = typeof req.body?.role === 'string' ? req.body.role.trim().toUpperCase() : '';
    if (!targetUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Invalid target user ID.' });
      return;
    }
    if (
      nextRoleRaw !== 'ADMIN' &&
      nextRoleRaw !== 'CUSTOMER' &&
      nextRoleRaw !== 'DELIVERY_PARTNER'
    ) {
      res.status(400).json({ error: 'Role must be ADMIN, CUSTOMER, or DELIVERY_PARTNER.' });
      return;
    }

    const nextRole = nextRoleRaw as BackendRole;
    setServerRoleForUser(targetUid, nextRole);
    const claimsResult = await setCustomClaims(targetUid, nextRole);
    await mirrorUserRole(targetUid, nextRole);

    appendAuditLog({
      event: 'ROLE_UPDATED',
      actorUid: adminCaller.uid,
      actorEmail: adminCaller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked: maskIp(req.ip),
      detail: `Assigned role ${nextRole} to user ${targetUid.slice(0, 10)}… (claimsSynced=${claimsResult.synced})`,
    });
    res.json({
      ok: true,
      uid: targetUid,
      role: nextRole,
      claimsSynced: claimsResult.synced,
      iamWarning: claimsResult.iamWarning,
    });
  });

  app.post(
    '/api/admin/security/users/:uid/revoke',
    requireAdminSession,
    async (req: Request, res: Response) => {
      const adminCaller = (req as Request & { adminCaller: ServerSessionRecord }).adminCaller;
      const targetUid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
      if (!targetUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
        res.status(400).json({ error: 'Invalid target user ID.' });
        return;
      }

      const localSessionsRevoked = revokeAllSessionsForUser(targetUid);
      const tokenRes = await revokeRefreshTokens(targetUid);

      if (targetUid === adminCaller.uid) {
        clearSecureCookie(res, ADMIN_COOKIE_NAME);
        clearSecureCookie(res, USER_COOKIE_NAME);
      }

      appendAuditLog({
        event: 'USER_TOKENS_REVOKED',
        actorUid: adminCaller.uid,
        actorEmail: adminCaller.email,
        role: 'ADMIN',
        outcome: 'SUCCESS',
        ipMasked: maskIp(req.ip),
        detail: `Revoked ${localSessionsRevoked} server session(s) and Firebase refresh tokens (firebaseRevoked=${tokenRes.revoked}) for ${targetUid.slice(0, 10)}…`,
      });

      res.json({
        ok: true,
        uid: targetUid,
        localSessionsRevoked,
        firebaseTokensRevoked: tokenRes.revoked,
        iamWarning: tokenRes.iamWarning,
        selfRevoked: targetUid === adminCaller.uid,
      });
    }
  );

  // =========================================================================
  // PRIVATE STORAGE UPLOAD & AUTHORIZED V4 SIGNED URL ENDPOINTS
  // =========================================================================

  app.post('/api/storage/proof-upload', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);
    if (!caller) {
      res.status(401).json({ error: 'Verified authentication required (HTTP 401).' });
      return;
    }

    const bucketKey = `storage_upload:${req.ip || 'unknown'}:${caller.uid}`;
    const rateCheck = checkRateLimit(bucketKey);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: `Upload rate limit exceeded. Try again in ${rateCheck.retryAfterSec} seconds.`,
        retryAfterSec: rateCheck.retryAfterSec,
      });
      return;
    }

    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const contentTypeRaw =
      typeof req.body?.contentType === 'string' ? req.body.contentType.trim() : '';
    const imageBase64Raw =
      typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';

    if (!orderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
      res.status(400).json({ error: 'Invalid orderId.' });
      return;
    }

    if (
      contentTypeRaw !== 'image/jpeg' &&
      contentTypeRaw !== 'image/png' &&
      contentTypeRaw !== 'image/webp'
    ) {
      res.status(400).json({ error: 'Only image/jpeg, image/png, and image/webp are allowed.' });
      return;
    }

    if (!imageBase64Raw) {
      res.status(400).json({ error: 'Image payload is required.' });
      return;
    }

    const base64Clean = imageBase64Raw.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
      res.status(400).json({ error: 'Malformed base64 image payload.' });
      return;
    }

    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.length <= 0 || buffer.length > 8 * 1024 * 1024) {
      res.status(400).json({ error: 'Proof image must be between 1 byte and 8 MB.' });
      return;
    }

    if (caller.role !== 'DELIVERY_PARTNER' && caller.role !== 'ADMIN') {
      recordFailedAttempt(bucketKey);
      appendAuditLog({
        event: 'PROOF_UPLOAD_FORBIDDEN',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: `Role ${caller.role} denied proof upload on order ${orderId}`,
      });
      res.status(403).json({ error: 'Only assigned Delivery Partners can upload delivery proofs.' });
      return;
    }

    const orderInfo = await getOrderParticipants(orderId);
    if (!orderInfo) {
      res.status(503).json({
        error: 'Firebase Admin Storage/Firestore lookup unavailable until GCP IAM roles are granted.',
      });
      return;
    }
    if (!orderInfo.exists) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (caller.role !== 'ADMIN' && orderInfo.deliveryPartnerId !== caller.uid) {
      recordFailedAttempt(bucketKey);
      appendAuditLog({
        event: 'PROOF_UPLOAD_UNASSIGNED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        role: caller.role,
        outcome: 'DENIED',
        ipMasked,
        detail: `Unassigned partner blocked from uploading proof to order ${orderId}`,
      });
      res.status(403).json({ error: 'You are not assigned to this delivery order (HTTP 403).' });
      return;
    }

    try {
      const uploaded = await uploadPrivateProof({
        orderId,
        partnerUid: caller.uid,
        customerId: orderInfo.customerId,
        buffer,
        contentType: contentTypeRaw,
      });
      clearRateLimit(bucketKey);
      res.status(201).json(uploaded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Private Storage upload failed.';
      res.status(503).json({ error: msg });
    }
  });

  app.post('/api/storage/proof-url', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    const ipMasked = maskIp(req.ip);
    if (!caller) {
      res.status(401).json({ error: 'Verified authentication required (HTTP 401).' });
      return;
    }

    const bucketKey = `storage_url:${req.ip || 'unknown'}:${caller.uid}`;
    const rateCheck = checkRateLimit(bucketKey);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: `Signed URL rate limit exceeded. Try again in ${rateCheck.retryAfterSec} seconds.`,
        retryAfterSec: rateCheck.retryAfterSec,
      });
      return;
    }

    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const storagePath =
      typeof req.body?.storagePath === 'string' ? req.body.storagePath.trim() : '';

    const parsed = parseStorageProofUri(storagePath);
    if (!parsed || !orderId || parsed.orderId !== orderId) {
      recordFailedAttempt(bucketKey);
      res.status(400).json({ error: 'Invalid or mismatched storage proof URI.' });
      return;
    }

    const orderInfo = await getOrderParticipants(orderId);
    if (!orderInfo) {
      res.status(503).json({
        error: 'Order ownership verification unavailable until Firebase Admin IAM is granted.',
      });
      return;
    }
    if (!orderInfo.exists) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (orderInfo.proofImageUrl && orderInfo.proofImageUrl !== storagePath) {
      res.status(403).json({ error: 'Requested proof path does not match order proof.' });
      return;
    }

    if (caller.role !== 'ADMIN') {
      const isOwner = orderInfo.customerId === caller.uid;
      const isAssignedPartner =
        caller.claims.deliveryPartner && orderInfo.deliveryPartnerId === caller.uid;
      if (!isOwner && !isAssignedPartner) {
        recordFailedAttempt(bucketKey);
        appendAuditLog({
          event: 'PROOF_SIGNED_URL_DENIED',
          actorUid: caller.uid,
          actorEmail: caller.email,
          role: caller.role,
          outcome: 'DENIED',
          ipMasked,
          detail: `Cross-account signed URL access blocked for order ${orderId}`,
        });
        res.status(403).json({ error: 'Access denied for this delivery photograph (HTTP 403).' });
        return;
      }
    }

    try {
      const signed = await createSignedProofUrl(storagePath);
      clearRateLimit(bucketKey);
      res.json(signed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate signed URL.';
      res.status(503).json({ error: msg });
    }
  });

  function resolveServerPaymentStore(): BankQrPaymentStoreAdapter {
    if (deps.paymentStore) return deps.paymentStore;
    const hasAdminCreds = Boolean(
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
        process.env.K_SERVICE ||
        process.env.FUNCTION_TARGET
    );
    if (hasAdminCreds) {
      try {
        const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
        const cfg = fs.existsSync(cfgPath)
          ? (JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { firestoreDatabaseId?: string })
          : {};
        return createFirebasePaymentStore(
          getFirebaseAdminApp(),
          cfg.firestoreDatabaseId || '(default)'
        );
      } catch {
        return createFileBackedPaymentStore();
      }
    }
    return createFileBackedPaymentStore();
  }

  function resolveRazorpayServerCredentials(): {
    keyId: string;
    keySecret: string;
    webhookSecret: string;
  } {
    return {
      keyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
      keySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
      webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    };
  }

  function mapPaymentServiceHttpStatus(err: unknown): { status: number; message: string } {
    if (err instanceof PaymentServiceError) {
      switch (err.code) {
        case 'unauthenticated':
          return { status: 401, message: err.message };
        case 'permission-denied':
          return { status: 403, message: err.message };
        case 'invalid-argument':
          return { status: 400, message: err.message };
        case 'not-found':
          return { status: 404, message: err.message };
        case 'already-exists':
          return { status: 409, message: err.message };
        case 'failed-precondition':
          return { status: 400, message: err.message };
        default:
          return { status: 500, message: err.message };
      }
    }
    return {
      status: 500,
      message: err instanceof Error ? err.message : 'Payment gateway error.',
    };
  }

  app.post('/api/payments/create-order', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication with verified email is required.' });
      return;
    }
    const { keyId, keySecret } = resolveRazorpayServerCredentials();
    if (!deps.razorpayGateway && (!keyId || !keySecret)) {
      res.status(503).json({
        error:
          'Razorpay server credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured. Set them in .env or deploy Firebase Cloud Functions with Razorpay secrets.',
      });
      return;
    }

    try {
      const store = resolveServerPaymentStore();
      const gateway = deps.razorpayGateway || createHttpRazorpayClient({ keyId, keySecret });
      const result = await handleCreatePaymentOrder({
        caller: {
          uid: caller.uid,
          email: caller.email,
          name: caller.name,
          emailVerified: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        keyId: keyId || 'rzp_test_configured',
        store,
        gateway,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/verify', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication with verified email is required.' });
      return;
    }
    const { keySecret } = resolveRazorpayServerCredentials();
    if (!keySecret) {
      res.status(503).json({
        error: 'Razorpay key secret (RAZORPAY_KEY_SECRET) is not configured on the server.',
      });
      return;
    }

    try {
      const store = resolveServerPaymentStore();
      const result = await handleVerifyPayment({
        caller: {
          uid: caller.uid,
          emailVerified: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        keySecret,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/status', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication with verified email is required.' });
      return;
    }

    try {
      const store = resolveServerPaymentStore();
      const result = await handleGetPaymentStatus({
        caller: {
          uid: caller.uid,
          emailVerified: true,
          isAdmin: caller.role === 'ADMIN',
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/refund', requireAdminSession, async (req: Request, res: Response) => {
    const caller = (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!;
    const { keyId, keySecret } = resolveRazorpayServerCredentials();
    if (!deps.razorpayGateway && (!keyId || !keySecret)) {
      res.status(503).json({
        error: 'Razorpay server credentials are not configured for refund execution.',
      });
      return;
    }

    try {
      const store = resolveServerPaymentStore();
      const gateway = deps.razorpayGateway || createHttpRazorpayClient({ keyId, keySecret });
      const result = await handleInitiateRefund({
        caller: {
          uid: caller.uid,
          email: caller.email,
          emailVerified: true,
          isAdmin: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
        gateway,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.get('/api/payments/upi-config', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication with verified email is required.' });
      return;
    }
    try {
      const store = resolveServerPaymentStore();
      const result = await handleGetPublicUpiConfig({
        caller: {
          uid: caller.uid,
          emailVerified: true,
        },
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/upi-config', requireAdminSession, async (req: Request, res: Response) => {
    const caller = (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!;
    try {
      const store = resolveServerPaymentStore();
      const result = await handleSaveUpiPaymentConfig({
        caller: {
          uid: caller.uid,
          email: caller.email,
          emailVerified: true,
          isAdmin: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/upi-qr/create', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication with verified email is required.' });
      return;
    }
    try {
      const store = resolveServerPaymentStore();
      const result = await handleCreateBankQrPaymentOrder({
        caller: {
          uid: caller.uid,
          email: caller.email,
          name: caller.name,
          emailVerified: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/upi-qr/submit-reference', async (req: Request, res: Response) => {
    const caller = await resolveCallerIdentity(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication with verified email is required.' });
      return;
    }
    try {
      const store = resolveServerPaymentStore();
      const result = await handleSubmitUpiTransactionReference({
        caller: {
          uid: caller.uid,
          email: caller.email,
          emailVerified: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/upi-qr/admin-verify', requireAdminSession, async (req: Request, res: Response) => {
    const caller = (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!;
    try {
      const store = resolveServerPaymentStore();
      const result = await handleAdminVerifyBankQrPayment({
        caller: {
          uid: caller.uid,
          email: caller.email,
          emailVerified: true,
          isAdmin: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/upi-qr/admin-refund', requireAdminSession, async (req: Request, res: Response) => {
    const caller = (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!;
    try {
      const store = resolveServerPaymentStore();
      const result = await handleAdminRefundBankQrPayment({
        caller: {
          uid: caller.uid,
          email: caller.email,
          emailVerified: true,
          isAdmin: true,
        },
        input: (req.body || {}) as Record<string, unknown>,
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.get('/api/payments/upi-qr/admin-list', requireAdminSession, async (req: Request, res: Response) => {
    try {
      const store = resolveServerPaymentStore();
      const result = await handleAdminListPaymentsAndLogs({
        caller: {
          uid: (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!.uid,
          emailVerified: true,
          isAdmin: true,
        },
        store,
      });
      res.json(result);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/payments/webhook', async (req: Request, res: Response) => {
    const { webhookSecret } = resolveRazorpayServerCredentials();
    if (!webhookSecret) {
      res.status(503).json({ error: 'Razorpay webhook secret is not configured.' });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), 'utf8');
    const signatureHeader = String(req.headers['x-razorpay-signature'] || '');
    const eventIdHeader = String(req.headers['x-razorpay-event-id'] || '');

    try {
      const store = resolveServerPaymentStore();
      const outcome = await handleRazorpayWebhook({
        rawBody,
        signature: signatureHeader,
        eventIdHeader,
        webhookSecret,
        store,
      });
      res.status(outcome.statusCode).json(outcome.body);
    } catch (err) {
      const mapped = mapPaymentServiceHttpStatus(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.get('/api/catalog/products', (_req: Request, res: Response) => {
    res.json({ products: listLocalProductOverrides() });
  });

  app.post('/api/admin/products', requireAdminSession, async (req: Request, res: Response) => {
    const adminCaller = (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!;
    const body = (req.body || {}) as Record<string, unknown>;
    const rawId = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
    const cleanId = rawId
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);

    if (!cleanId) {
      res.status(400).json({ error: 'Valid product ID is required.' });
      return;
    }

    const price = Number(body.price);
    const stockCount = Number(body.stockCount);
    if (!Number.isFinite(price) || price < 1 || price > 50000) {
      res.status(400).json({ error: 'Product price must be between ₹1 and ₹50,000.' });
      return;
    }

    const normalized = {
      id: cleanId,
      name: String(body.name || 'Untitled Pack').trim().slice(0, 80) || 'Untitled Pack',
      brandName: String(body.brandName || 'Marlboro').trim().slice(0, 40) || 'Marlboro',
      brandLine:
        String(body.brandLine || 'Godfrey Phillips · PMI').trim().slice(0, 80) ||
        'Godfrey Phillips · PMI',
      brandGroup: 'Marlboro',
      category: String(body.category || 'Full Bold').trim().slice(0, 40),
      packSize: String(body.packSize || '20 Sticks').trim().slice(0, 30) || '20 Sticks',
      strengthLabel: String(body.strengthLabel || 'Balanced').trim().slice(0, 40) || 'Balanced',
      nicotineMg: String(body.nicotineMg || '0.7 mg').trim().slice(0, 20) || '0.7 mg',
      tarMg: String(body.tarMg || '8 mg').trim().slice(0, 20) || '8 mg',
      price: Math.round(price),
      accentTone: /^#[0-9a-fA-F]{6}$/.test(String(body.accentTone || '').trim())
        ? String(body.accentTone).trim().toUpperCase()
        : '#1F2937',
      description:
        String(body.description || 'Climate-sealed pack dispatched from the TALBHI hub.')
          .trim()
          .slice(0, 400) || 'Climate-sealed pack dispatched from the TALBHI hub.',
      tastingNotes:
        String(body.tastingNotes || 'Smooth Virginia · Clean finish').trim().slice(0, 160) ||
        'Smooth Virginia · Clean finish',
      stockCount: Number.isFinite(stockCount)
        ? Math.max(0, Math.min(1000, Math.round(stockCount)))
        : 20,
      isActive: body.isActive !== false,
      ...(typeof body.imageUrl === 'string' && body.imageUrl.trim()
        ? { imageUrl: body.imageUrl.trim().slice(0, 500) }
        : {}),
      ...(typeof body.tag === 'string' && body.tag.trim()
        ? { tag: body.tag.trim().slice(0, 40) }
        : {}),
    };

    const saved = saveLocalProductOverride(normalized);
    appendAuditLog({
      event: 'ADMIN_CATALOG_PRODUCT_UPDATED',
      actorUid: adminCaller.uid,
      actorEmail: adminCaller.email,
      role: 'ADMIN',
      outcome: 'SUCCESS',
      ipMasked: maskIp(req.ip),
      detail: `Updated catalog product ${cleanId} (price=₹${normalized.price}, stock=${normalized.stockCount}, active=${String(normalized.isActive)})`,
    });

    res.json({ ok: true, product: saved });
  });

  app.delete(
    '/api/admin/products/:productId',
    requireAdminSession,
    async (req: Request, res: Response) => {
      const adminCaller = (req as Request & { adminCaller?: ServerSessionRecord }).adminCaller!;
      const cleanId = String(req.params.productId || '').trim();
      deleteLocalProductOverride(cleanId);
      appendAuditLog({
        event: 'ADMIN_CATALOG_PRODUCT_DELETED',
        actorUid: adminCaller.uid,
        actorEmail: adminCaller.email,
        role: 'ADMIN',
        outcome: 'SUCCESS',
        ipMasked: maskIp(req.ip),
        detail: `Deleted custom product override ${cleanId}`,
      });
      res.json({ ok: true });
    }
  );

  // Ensure any unknown /api/admin/* route strictly enforces 401/403 rather than falling through to SPA HTML
  app.use('/api/admin', requireAdminSession, (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Admin endpoint not found.' });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

async function startServer() {
  const app = createTalbhiApp();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        watch: hmrDisabled ? null : {},
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result?.code) {
            next();
            return;
          }
          const patched = result.code.replace(
            /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
            'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
          );
          res.type('application/javascript').send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    const envConfigured = getEnvAdminPasscode().length > 0;
    console.log(
      `[TALBHI] Server listening on http://localhost:${port} (bound 0.0.0.0:${port}, adminPasscodeEnv=${envConfigured ? 'configured' : 'first-run-setup'})`
    );
  });
}

// Start HTTP server only when executed as entrypoint
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  void startServer();
}
