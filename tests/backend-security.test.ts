import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createTalbhiApp } from '../server.ts';
import type { BackendRole, VerifiedFirebaseUser } from '../server/authSecurity.ts';

const FAKE_TOKENS: Record<string, VerifiedFirebaseUser> = {
  token_admin: {
    uid: 'uid_admin_1',
    email: 'admin@talbhi.app',
    emailVerified: true,
    name: 'Admin User',
    claims: { admin: true, deliveryPartner: false },
    revocationChecked: true,
  },
  token_cust_a: {
    uid: 'uid_cust_a',
    email: 'cust_a@example.com',
    emailVerified: true,
    name: 'Customer A',
    claims: { admin: false, deliveryPartner: false },
    revocationChecked: true,
  },
  token_cust_b: {
    uid: 'uid_cust_b',
    email: 'cust_b@example.com',
    emailVerified: true,
    name: 'Customer B',
    claims: { admin: false, deliveryPartner: false },
    revocationChecked: true,
  },
  token_partner_1: {
    uid: 'uid_partner_1',
    email: 'partner_1@talbhi.app',
    emailVerified: true,
    name: 'Partner One',
    claims: { admin: false, deliveryPartner: true },
    revocationChecked: true,
  },
  token_partner_2: {
    uid: 'uid_partner_2',
    email: 'partner_2@talbhi.app',
    emailVerified: true,
    name: 'Partner Two',
    claims: { admin: false, deliveryPartner: true },
    revocationChecked: true,
  },
  token_allowlisted_admin: {
    uid: 'uid_manas_admin',
    email: 'manasbrahman7291@gmail.com',
    emailVerified: true,
    name: 'Manas',
    claims: { admin: false, deliveryPartner: false },
    revocationChecked: true,
  },
  token_unverified_allowlisted_admin: {
    uid: 'uid_manas_unverified',
    email: 'manasbrahman7291@gmail.com',
    emailVerified: false,
    name: 'Manas Unverified',
    claims: { admin: false, deliveryPartner: false },
    revocationChecked: true,
  },
};

const claimsSyncedCalls: Array<{ uid: string; role: BackendRole }> = [];
const revokedUidCalls: string[] = [];

let server: http.Server;
let baseUrl = '';
let adminCookieHeader = '';
const authStorePath = path.resolve(process.cwd(), '.talbhi-server', 'auth-store.json');
let previousAuthStore: string | null = null;

describe('TALBHI Backend Auth, Custom Claims, Token Revocation & Private Storage Security', () => {
  before(async () => {
    previousAuthStore = fs.existsSync(authStorePath)
      ? fs.readFileSync(authStorePath, 'utf8')
      : null;
    process.env.ADMIN_ACCESS_PASSCODE = 'TestAdminPass#2026';

    const app = createTalbhiApp({
      verifyToken: async (token: string) => {
        const matched = FAKE_TOKENS[token];
        if (!matched) throw new Error('INVALID_TOKEN');
        return matched;
      },
      setCustomClaims: async (uid, role) => {
        claimsSyncedCalls.push({ uid, role });
        return { synced: true };
      },
      revokeRefreshTokens: async (uid) => {
        revokedUidCalls.push(uid);
        return { revoked: true };
      },
      mirrorUserRole: async () => {},
      getOrderParticipants: async (orderId) => {
        if (orderId === 'TB-ORD-1') {
          return {
            exists: true,
            customerId: 'uid_cust_a',
            deliveryPartnerId: 'uid_partner_1',
            proofImageUrl: 'storage://deliveryProofs/TB-ORD-1/proof_123.jpg',
          };
        }
        return { exists: false, customerId: '', deliveryPartnerId: '', proofImageUrl: '' };
      },
      getAdminDashboardData: async () => ({
        source: 'firestore',
        orders: [
          {
            orderId: 'TB-ORD-1',
            userId: 'uid_cust_a',
            customer_id: 'uid_cust_a',
            customerName: 'Customer A',
            receiverPhone: '+919999999999',
            deliveryAddress: '12B Residency Road',
            total: 392,
            status: 'confirmed',
            items: [{ productId: 'marlboro-red', name: 'Marlboro Red', quantity: 1, unitPrice: 350 }],
          },
        ],
        users: [
          {
            id: 'uid_cust_a',
            name: 'Customer A',
            email: 'cust_a@example.com',
            role: 'customer',
          },
        ],
        proofs: [],
      }),
      uploadPrivateProof: async ({ orderId }) => ({
        storagePath: `storage://deliveryProofs/${orderId}/proof_123.jpg`,
        signedUrl: `https://storage.googleapis.com/signed/${orderId}/proof_123.jpg?X-Goog-Signature=demo`,
        expiresAt: Date.now() + 300_000,
      }),
      createSignedProofUrl: async (storagePath) => ({
        signedUrl: `https://storage.googleapis.com/signed/${encodeURIComponent(storagePath)}?X-Goog-Signature=demo`,
        expiresAt: Date.now() + 300_000,
      }),
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previousAuthStore !== null) {
      fs.writeFileSync(authStorePath, previousAuthStore, { mode: 0o600 });
    } else if (fs.existsSync(authStorePath)) {
      fs.unlinkSync(authStorePath);
    }
  });

  async function apiFetch(
    pathname: string,
    opts: { method?: string; token?: string; cookie?: string; body?: unknown } = {}
  ) {
    const headers: Record<string, string> = {
      'X-Requested-With': 'TALBHI-App',
    };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.cookie) headers.Cookie = opts.cookie;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${baseUrl}${pathname}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, headers: res.headers, json };
  }

  it('1. Rejects unauthenticated requests with HTTP 401 on admin & storage APIs', async () => {
    const r1 = await apiFetch('/api/admin/overview');
    assert.equal(r1.status, 401);

    const r2 = await apiFetch('/api/storage/proof-url', {
      method: 'POST',
      body: { orderId: 'TB-ORD-1', storagePath: 'storage://deliveryProofs/TB-ORD-1/proof_123.jpg' },
    });
    assert.equal(r2.status, 401);
  });

  it('2. Blocks non-admin callers with HTTP 403 and prevents client role self-escalation', async () => {
    const rAdmin = await apiFetch('/api/admin/overview', { token: 'token_cust_a' });
    assert.equal(rAdmin.status, 403);

    const rEscalate = await apiFetch('/api/auth/role', {
      method: 'POST',
      token: 'token_cust_a',
      body: { role: 'ADMIN' },
    });
    assert.equal(rEscalate.status, 403);
  });

  it('3. Rejects non-admins on admin login/setup, resolves roles from custom claims, and rate-limits admin login', async () => {
    // Non-admin with the admin passcode must STILL receive HTTP 403 (cannot promote themselves)
    const nonAdminLogin = await apiFetch('/api/admin/auth/login', {
      method: 'POST',
      token: 'token_cust_b',
      body: { password: 'TestAdminPass#2026' },
    });
    assert.equal(nonAdminLogin.status, 403);

    const nonAdminSetup = await apiFetch('/api/admin/auth/setup', {
      method: 'POST',
      token: 'token_partner_1',
      body: { password: 'StrongAdminPass#2026' },
    });
    assert.equal(nonAdminSetup.status, 403);

    // /api/auth/session derives role strictly from Firebase Custom Claims
    const custSession = await apiFetch('/api/auth/session', {
      method: 'POST',
      token: 'token_cust_a',
    });
    assert.equal(custSession.status, 200);
    assert.equal(custSession.json.role, 'CUSTOMER');
    assert.equal(custSession.json.adminSessionActive, false);

    const partnerSession = await apiFetch('/api/auth/session', {
      method: 'POST',
      token: 'token_partner_1',
    });
    assert.equal(partnerSession.status, 200);
    assert.equal(partnerSession.json.role, 'DELIVERY_PARTNER');
    assert.equal(partnerSession.json.adminSessionActive, false);

    const adminAutoSession = await apiFetch('/api/auth/session', {
      method: 'POST',
      token: 'token_admin',
    });
    assert.equal(adminAutoSession.status, 200);
    assert.equal(adminAutoSession.json.role, 'ADMIN');
    assert.equal(adminAutoSession.json.adminSessionActive, true);

    // Brute-force rate-limit enforcement on /api/admin/auth/login for claim-verified admin
    for (let i = 0; i < 5; i += 1) {
      const failRes = await apiFetch('/api/admin/auth/login', {
        method: 'POST',
        token: 'token_admin',
        body: { password: 'wrong-password' },
      });
      assert.equal(failRes.status, 401);
    }

    const limitedRes = await apiFetch('/api/admin/auth/login', {
      method: 'POST',
      token: 'token_admin',
      body: { password: 'wrong-password' },
    });
    assert.equal(limitedRes.status, 429);

    // Fresh admin login via /api/auth/session still provides HttpOnly admin cookie for admin APIs
    const setCookie = adminAutoSession.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=None/i);
    const adminCookiePart = setCookie
      .split(',')
      .map((s) => s.trim().split(';')[0])
      .find((c) => c.startsWith('talbhi_admin_session='));
    assert.ok(adminCookiePart);
    adminCookieHeader = adminCookiePart;
  });

  it('4. Grants roles via Admin SDK custom claims & supports user token revocation', async () => {
    const grantRes = await apiFetch('/api/admin/roles/grant', {
      method: 'POST',
      token: 'token_admin',
      cookie: adminCookieHeader,
      body: { uid: 'uid_partner_1', role: 'DELIVERY_PARTNER' },
    });
    assert.equal(grantRes.status, 200);
    assert.equal(grantRes.json.claimsSynced, true);
    assert.ok(
      claimsSyncedCalls.some((c) => c.uid === 'uid_partner_1' && c.role === 'DELIVERY_PARTNER')
    );

    const revokeRes = await apiFetch('/api/admin/security/users/uid_cust_b/revoke', {
      method: 'POST',
      token: 'token_admin',
      cookie: adminCookieHeader,
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.json.firebaseTokensRevoked, true);
    assert.ok(revokedUidCalls.includes('uid_cust_b'));
  });

  it('5. Enforces strict RBAC on private Storage proof upload & V4 signed URL generation', async () => {
    const sampleB64 = Buffer.from('fake-jpeg-bytes').toString('base64');

    // Customer cannot upload proof
    const custUpload = await apiFetch('/api/storage/proof-upload', {
      method: 'POST',
      token: 'token_cust_a',
      body: { orderId: 'TB-ORD-1', contentType: 'image/jpeg', imageBase64: sampleB64 },
    });
    assert.equal(custUpload.status, 403);

    // Unassigned delivery partner cannot upload proof
    const partner2Upload = await apiFetch('/api/storage/proof-upload', {
      method: 'POST',
      token: 'token_partner_2',
      body: { orderId: 'TB-ORD-1', contentType: 'image/jpeg', imageBase64: sampleB64 },
    });
    assert.equal(partner2Upload.status, 403);

    // Invalid MIME type rejected
    const badMime = await apiFetch('/api/storage/proof-upload', {
      method: 'POST',
      token: 'token_partner_1',
      body: { orderId: 'TB-ORD-1', contentType: 'image/svg+xml', imageBase64: sampleB64 },
    });
    assert.equal(badMime.status, 400);

    // Assigned partner upload succeeds
    const partner1Upload = await apiFetch('/api/storage/proof-upload', {
      method: 'POST',
      token: 'token_partner_1',
      body: { orderId: 'TB-ORD-1', contentType: 'image/jpeg', imageBase64: sampleB64 },
    });
    assert.equal(partner1Upload.status, 201);
    assert.equal(
      partner1Upload.json.storagePath,
      'storage://deliveryProofs/TB-ORD-1/proof_123.jpg'
    );

    // Cross-customer IDOR signed URL blocked
    const idorRead = await apiFetch('/api/storage/proof-url', {
      method: 'POST',
      token: 'token_cust_b',
      body: {
        orderId: 'TB-ORD-1',
        storagePath: 'storage://deliveryProofs/TB-ORD-1/proof_123.jpg',
      },
    });
    assert.equal(idorRead.status, 403);

    // Path traversal blocked
    const traversalRead = await apiFetch('/api/storage/proof-url', {
      method: 'POST',
      token: 'token_cust_a',
      body: {
        orderId: 'TB-ORD-1',
        storagePath: 'storage://deliveryProofs/TB-ORD-1/../../secret.jpg',
      },
    });
    assert.equal(traversalRead.status, 400);

    // Order owner gets signed URL
    const ownerRead = await apiFetch('/api/storage/proof-url', {
      method: 'POST',
      token: 'token_cust_a',
      body: {
        orderId: 'TB-ORD-1',
        storagePath: 'storage://deliveryProofs/TB-ORD-1/proof_123.jpg',
      },
    });
    assert.equal(ownerRead.status, 200);
    assert.match(String(ownerRead.json.signedUrl), /^https:\/\/storage\.googleapis\.com\//);
  });

  it('6. Validates database.rules.json, storage.rules, and firestore.rules structure & zero-hardcoded-credential invariants', () => {
    const rtdbRaw = fs.readFileSync(path.resolve(process.cwd(), 'database.rules.json'), 'utf8');
    const rtdbJson = JSON.parse(rtdbRaw) as { rules: Record<string, unknown> };
    assert.equal(rtdbJson.rules['.read'], false);
    assert.equal(rtdbJson.rules['.write'], false);
    assert.ok(rtdbJson.rules.users);
    assert.ok(rtdbJson.rules.orders);
    assert.ok(rtdbJson.rules.messages);
    assert.ok(rtdbJson.rules.deliveryProof);
    assert.ok(rtdbJson.rules.adminNotes);
    assert.ok(rtdbJson.rules.adminLogs);
    assert.match(rtdbRaw, /auth\.token\.admin === true/);
    assert.match(rtdbRaw, /auth\.token\.deliveryPartner === true/);

    const storageRaw = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
    assert.match(storageRaw, /request\.auth != null/);
    assert.match(storageRaw, /request\.auth\.token\.email_verified == true/);
    assert.match(storageRaw, /request\.auth\.token\.admin == true/);
    assert.match(storageRaw, /request\.resource\.size <= 10 \* 1024 \* 1024/);
    assert.match(storageRaw, /allow delete: if false;/);

    const fsRaw = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(!fsRaw.includes('nakuldagarr@gmail.com'));
    assert.match(fsRaw, /match \/adminNotes\/\{orderId\}/);
    assert.match(fsRaw, /match \/adminLogs\/\{logId\}/);
    assert.match(fsRaw, /request\.auth\.token\.admin == true/);
  });

  it('7. Grants admin session & auto-syncs claims for verified manasbrahman7291@gmail.com and rejects unverified', async () => {
    const unverifiedSession = await apiFetch('/api/auth/session', {
      method: 'POST',
      token: 'token_unverified_allowlisted_admin',
    });
    assert.equal(unverifiedSession.status, 403);

    const unverifiedOverview = await apiFetch('/api/admin/overview', {
      token: 'token_unverified_allowlisted_admin',
    });
    assert.equal(unverifiedOverview.status, 401);

    const adminSession = await apiFetch('/api/auth/session', {
      method: 'POST',
      token: 'token_allowlisted_admin',
    });
    assert.equal(adminSession.status, 200);
    assert.equal(adminSession.json.role, 'ADMIN');
    assert.equal(adminSession.json.adminSessionActive, true);
    assert.equal(adminSession.json.claimsSynced, true);
    assert.ok(
      claimsSyncedCalls.some((c) => c.uid === 'uid_manas_admin' && c.role === 'ADMIN')
    );

    const overviewRes = await apiFetch('/api/admin/overview', {
      token: 'token_allowlisted_admin',
    });
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.json.verified, true);

    const loginRes = await apiFetch('/api/admin/auth/login', {
      method: 'POST',
      token: 'token_allowlisted_admin',
      body: { password: 'TestAdminPass#2026' },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.json.adminSessionActive, true);
  });

  it('8. Returns admin dashboard orders and customer profiles on /api/admin/dashboard-data only for verified admins', async () => {
    const unauthRes = await apiFetch('/api/admin/dashboard-data');
    assert.equal(unauthRes.status, 401);

    const custRes = await apiFetch('/api/admin/dashboard-data', {
      token: 'token_cust_a',
    });
    assert.equal(custRes.status, 403);

    const adminRes = await apiFetch('/api/admin/dashboard-data', {
      token: 'token_allowlisted_admin',
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.json.source, 'firestore');
    assert.equal(Array.isArray(adminRes.json.orders), true);
    assert.equal(Array.isArray(adminRes.json.users), true);
    assert.equal((adminRes.json.orders as Array<{ orderId: string }>)[0]?.orderId, 'TB-ORD-1');
    assert.equal(
      (adminRes.json.users as Array<{ email: string }>)[0]?.email,
      'cust_a@example.com'
    );
  });
});
