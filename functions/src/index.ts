import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { createFirebasePaymentStore } from './firebasePaymentStore.js';
import {
  PaymentServiceError,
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
} from './payments.js';

const RAZORPAY_KEY_ID = defineSecret('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');
const RAZORPAY_WEBHOOK_SECRET = defineSecret('RAZORPAY_WEBHOOK_SECRET');

function mapPaymentErrorToHttpsError(err: unknown): HttpsError {
  if (err instanceof HttpsError) return err;
  if (err instanceof PaymentServiceError) {
    return new HttpsError(err.code, err.message);
  }
  return new HttpsError(
    'internal',
    err instanceof Error ? err.message : 'Payment operation failed.'
  );
}

const app = getApps().length > 0 ? getApp() : initializeApp();
const FIRESTORE_DB_ID =
  process.env.FIRESTORE_DATABASE_ID || 'ai-studio-a1113fc9-4aaf-4435-abb1-5d93f9b2f6a8';

const ALLOWED_PROOF_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const STORAGE_PROOF_URI_RE =
  /^storage:\/\/(deliveryProofs\/([a-zA-Z0-9_-]{1,128})\/([a-zA-Z0-9_.-]{1,128}))$/;

const AUTHORIZED_ADMIN_EMAILS = new Set(['manasbrahman7291@gmail.com']);

function hasAdminAccess(token: Record<string, unknown> | undefined): boolean {
  if (!token || token.email_verified !== true) return false;
  if (token.admin === true) return true;
  return (
    typeof token.email === 'string' &&
    AUTHORIZED_ADMIN_EMAILS.has(token.email.trim().toLowerCase())
  );
}

function assertVerifiedCaller(request: {
  auth?: { uid: string; token: Record<string, unknown> };
}) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  if (request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verified email address required.');
  }
  return request.auth;
}

function assertAdminCaller(request: {
  auth?: { uid: string; token: Record<string, unknown> };
}) {
  const caller = assertVerifiedCaller(request);
  if (!hasAdminAccess(request.auth?.token)) {
    throw new HttpsError('permission-denied', 'Administrator custom claim required.');
  }
  return caller;
}

export const grantUserRole = onCall({ enforceAppCheck: true }, async (request) => {
  const admin = assertAdminCaller(request);
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : '';
  const roleRaw =
    typeof request.data?.role === 'string' ? request.data.role.trim().toLowerCase() : '';

  if (!VALID_ID_RE.test(uid)) {
    throw new HttpsError('invalid-argument', 'Invalid target uid.');
  }
  if (roleRaw !== 'admin' && roleRaw !== 'delivery_partner' && roleRaw !== 'customer') {
    throw new HttpsError('invalid-argument', 'Role must be admin, delivery_partner, or customer.');
  }

  await getAuth(app).setCustomUserClaims(uid, {
    admin: roleRaw === 'admin',
    deliveryPartner: roleRaw === 'delivery_partner',
  });

  const db = getFirestore(app, FIRESTORE_DB_ID);
  await db
    .doc(`users/${uid}`)
    .set(
      {
        role: roleRaw,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

  try {
    await getDatabase(app).ref(`users/${uid}`).update({
      id: uid,
      role: roleRaw,
      updatedAt: Date.now(),
    });
  } catch {
    // Ignore if RTDB is not yet initialized in this environment
  }

  const logId = `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const logEntry = {
    id: logId,
    event: 'ROLE_UPDATED',
    actorUid: admin.uid,
    actorEmail: String(admin.token.email || ''),
    role: 'ADMIN',
    outcome: 'SUCCESS',
    detail: `Updated user ${uid} role to ${roleRaw} via Cloud Function`,
    timestamp: Date.now(),
  };

  await db.doc(`adminLogs/${logId}`).set(logEntry);
  try {
    await getDatabase(app).ref(`adminLogs/${logId}`).set(logEntry);
  } catch {
    // Non-fatal
  }

  return { ok: true, uid, role: roleRaw };
});

export const revokeUserSessions = onCall({ enforceAppCheck: true }, async (request) => {
  const admin = assertAdminCaller(request);
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : '';
  if (!VALID_ID_RE.test(uid)) {
    throw new HttpsError('invalid-argument', 'Invalid target uid.');
  }

  await getAuth(app).revokeRefreshTokens(uid);

  const db = getFirestore(app, FIRESTORE_DB_ID);
  const logId = `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const logEntry = {
    id: logId,
    event: 'USER_TOKENS_REVOKED',
    actorUid: admin.uid,
    actorEmail: String(admin.token.email || ''),
    role: 'ADMIN',
    outcome: 'SUCCESS',
    detail: `Revoked Firebase refresh tokens for ${uid}`,
    timestamp: Date.now(),
  };
  await db.doc(`adminLogs/${logId}`).set(logEntry);

  return { ok: true, uid, revokedAt: Date.now() };
});

export const uploadDeliveryProof = onCall({ enforceAppCheck: true }, async (request) => {
  const caller = assertVerifiedCaller(request);
  const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
  const contentType =
    typeof request.data?.contentType === 'string' ? request.data.contentType.trim() : '';
  const imageBase64 =
    typeof request.data?.imageBase64 === 'string' ? request.data.imageBase64.trim() : '';

  if (!VALID_ID_RE.test(orderId)) {
    throw new HttpsError('invalid-argument', 'Invalid orderId.');
  }
  if (!ALLOWED_PROOF_MIME_TYPES.has(contentType)) {
    throw new HttpsError('invalid-argument', 'Only JPEG, PNG, and WebP images are supported.');
  }

  const cleanB64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length <= 0 || buffer.length > 8 * 1024 * 1024) {
    throw new HttpsError('invalid-argument', 'Image must be between 1 byte and 8 MB.');
  }

  const db = getFirestore(app, FIRESTORE_DB_ID);
  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) {
    throw new HttpsError('not-found', 'Order does not exist.');
  }

  const orderData = orderSnap.data() as Record<string, unknown>;
  const isAdmin = hasAdminAccess(caller.token);
  const isAssignedPartner =
    caller.token.deliveryPartner === true && orderData.delivery_partner_id === caller.uid;

  if (!isAdmin && !isAssignedPartner) {
    throw new HttpsError(
      'permission-denied',
      'Only the assigned Delivery Partner may upload proof of delivery.'
    );
  }

  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
  const objectPath = `deliveryProofs/${orderId}/proof_${Date.now()}.${ext}`;
  const file = getStorage(app).bucket().file(objectPath);

  await file.save(buffer, {
    resumable: false,
    contentType,
    metadata: {
      cacheControl: 'private, max-age=0, no-store',
      metadata: {
        orderId,
        customerId: String(orderData.customer_id || orderData.userId || ''),
        deliveryPartnerId: caller.uid,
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
});

export const getSignedProofUrl = onCall({ enforceAppCheck: true }, async (request) => {
  const caller = assertVerifiedCaller(request);
  const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
  const storagePath =
    typeof request.data?.storagePath === 'string' ? request.data.storagePath.trim() : '';

  if (storagePath.includes('..')) {
    throw new HttpsError('invalid-argument', 'Invalid proof path.');
  }
  const match = STORAGE_PROOF_URI_RE.exec(storagePath);
  if (!match || !VALID_ID_RE.test(orderId) || match[2] !== orderId) {
    throw new HttpsError('invalid-argument', 'Malformed or mismatched proof URI.');
  }

  const db = getFirestore(app, FIRESTORE_DB_ID);
  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) {
    throw new HttpsError('not-found', 'Order not found.');
  }
  const orderData = orderSnap.data() as Record<string, unknown>;
  if (
    typeof orderData.proof_image_url === 'string' &&
    orderData.proof_image_url &&
    orderData.proof_image_url !== storagePath
  ) {
    throw new HttpsError('permission-denied', 'Requested proof URI does not match order proof.');
  }

  const isAdmin = hasAdminAccess(caller.token);
  if (!isAdmin) {
    const isOwner =
      orderData.userId === caller.uid || orderData.customer_id === caller.uid;
    const isAssignedPartner =
      caller.token.deliveryPartner === true && orderData.delivery_partner_id === caller.uid;

    if (!isOwner && !isAssignedPartner) {
      throw new HttpsError('permission-denied', 'Unauthorized proof access blocked.');
    }
  }

  const file = getStorage(app).bucket().file(match[1]);
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const [signedUrl] = await file.getSignedUrl({
    version: 'v4',
    action: 'read',
    expires: expiresAt,
  });

  return { signedUrl, expiresAt };
});

export const createPaymentOrder = onCall(
  { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] },
  async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
      const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
      const gateway = createHttpRazorpayClient({
        keyId: RAZORPAY_KEY_ID.value().trim(),
        keySecret: RAZORPAY_KEY_SECRET.value().trim(),
      });
      return await handleCreatePaymentOrder({
        caller: {
          uid: caller.uid,
          email: String(caller.token.email || ''),
          name: String(caller.token.name || ''),
          emailVerified: caller.token.email_verified === true,
        },
        input: (request.data || {}) as Record<string, unknown>,
        keyId: RAZORPAY_KEY_ID.value().trim(),
        store,
        gateway,
      });
    } catch (err) {
      throw mapPaymentErrorToHttpsError(err);
    }
  }
);

export const verifyPayment = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
      const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
      return await handleVerifyPayment({
        caller: {
          uid: caller.uid,
          emailVerified: caller.token.email_verified === true,
        },
        input: (request.data || {}) as Record<string, unknown>,
        keySecret: RAZORPAY_KEY_SECRET.value().trim(),
        store,
      });
    } catch (err) {
      throw mapPaymentErrorToHttpsError(err);
    }
  }
);

export const getPaymentStatus = onCall(async (request) => {
  const caller = assertVerifiedCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleGetPaymentStatus({
      caller: {
        uid: caller.uid,
        emailVerified: caller.token.email_verified === true,
        isAdmin: hasAdminAccess(caller.token),
      },
      input: (request.data || {}) as Record<string, unknown>,
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const initiateRefund = onCall(
  { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] },
  async (request) => {
    const caller = assertAdminCaller(request);
    try {
      const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
      const gateway = createHttpRazorpayClient({
        keyId: RAZORPAY_KEY_ID.value().trim(),
        keySecret: RAZORPAY_KEY_SECRET.value().trim(),
      });
      return await handleInitiateRefund({
        caller: {
          uid: caller.uid,
          email: String(caller.token.email || ''),
          emailVerified: caller.token.email_verified === true,
          isAdmin: hasAdminAccess(caller.token),
        },
        input: (request.data || {}) as Record<string, unknown>,
        store,
        gateway,
      });
    } catch (err) {
      throw mapPaymentErrorToHttpsError(err);
    }
  }
);

export const razorpayWebhook = onRequest(
  { secrets: [RAZORPAY_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      return;
    }

    const signature = String(req.headers['x-razorpay-signature'] || '');
    const eventIdHeader = String(req.headers['x-razorpay-event-id'] || '');
    const rawBody = req.rawBody;

    if (!rawBody) {
      res.status(400).json({ ok: false, error: 'Raw request body is required.' });
      return;
    }

    try {
      const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
      const result = await handleRazorpayWebhook({
        rawBody,
        signature,
        eventIdHeader,
        webhookSecret: RAZORPAY_WEBHOOK_SECRET.value().trim(),
        store,
      });
      res.status(result.statusCode).json(result.body);
    } catch {
      res.status(500).json({ ok: false, error: 'Webhook processing failed.' });
    }
  }
);

export const getPublicUpiConfig = onCall(async (request) => {
  const caller = assertVerifiedCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleGetPublicUpiConfig({
      caller: {
        uid: caller.uid,
        emailVerified: caller.token.email_verified === true,
      },
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const saveUpiPaymentConfig = onCall(async (request) => {
  const caller = assertAdminCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleSaveUpiPaymentConfig({
      caller: {
        uid: caller.uid,
        email: String(caller.token.email || ''),
        emailVerified: caller.token.email_verified === true,
        isAdmin: hasAdminAccess(caller.token),
      },
      input: (request.data || {}) as Record<string, unknown>,
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const createBankQrPaymentOrder = onCall(async (request) => {
  const caller = assertVerifiedCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleCreateBankQrPaymentOrder({
      caller: {
        uid: caller.uid,
        email: String(caller.token.email || ''),
        name: String(caller.token.name || ''),
        emailVerified: caller.token.email_verified === true,
      },
      input: (request.data || {}) as Record<string, unknown>,
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const submitUpiTransactionReference = onCall(async (request) => {
  const caller = assertVerifiedCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleSubmitUpiTransactionReference({
      caller: {
        uid: caller.uid,
        email: String(caller.token.email || ''),
        emailVerified: caller.token.email_verified === true,
      },
      input: (request.data || {}) as Record<string, unknown>,
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const adminVerifyBankQrPayment = onCall(async (request) => {
  const caller = assertAdminCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleAdminVerifyBankQrPayment({
      caller: {
        uid: caller.uid,
        email: String(caller.token.email || ''),
        emailVerified: caller.token.email_verified === true,
        isAdmin: hasAdminAccess(caller.token),
      },
      input: (request.data || {}) as Record<string, unknown>,
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const adminRefundBankQrPayment = onCall(async (request) => {
  const caller = assertAdminCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleAdminRefundBankQrPayment({
      caller: {
        uid: caller.uid,
        email: String(caller.token.email || ''),
        emailVerified: caller.token.email_verified === true,
        isAdmin: hasAdminAccess(caller.token),
      },
      input: (request.data || {}) as Record<string, unknown>,
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});

export const adminListPaymentsAndLogs = onCall(async (request) => {
  const caller = assertAdminCaller(request);
  try {
    const store = createFirebasePaymentStore(app, FIRESTORE_DB_ID);
    return await handleAdminListPaymentsAndLogs({
      caller: {
        uid: caller.uid,
        emailVerified: caller.token.email_verified === true,
        isAdmin: hasAdminAccess(caller.token),
      },
      store,
    });
  } catch (err) {
    throw mapPaymentErrorToHttpsError(err);
  }
});
