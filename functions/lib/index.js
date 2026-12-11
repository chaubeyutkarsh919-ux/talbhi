"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.adminListPaymentsAndLogs = exports.adminRefundBankQrPayment = exports.adminVerifyBankQrPayment = exports.submitUpiTransactionReference = exports.createBankQrPaymentOrder = exports.saveUpiPaymentConfig = exports.getPublicUpiConfig = exports.razorpayWebhook = exports.initiateRefund = exports.getPaymentStatus = exports.verifyPayment = exports.createPaymentOrder = exports.getSignedProofUrl = exports.uploadDeliveryProof = exports.revokeUserSessions = exports.grantUserRole = void 0;
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const database_1 = require("firebase-admin/database");
const firestore_1 = require("firebase-admin/firestore");
const storage_1 = require("firebase-admin/storage");
const https_1 = require("firebase-functions/v2/https");
const params_1 = require("firebase-functions/params");
const firebasePaymentStore_js_1 = require("./firebasePaymentStore.js");
const payments_js_1 = require("./payments.js");
const RAZORPAY_KEY_ID = (0, params_1.defineSecret)('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET = (0, params_1.defineSecret)('RAZORPAY_KEY_SECRET');
const RAZORPAY_WEBHOOK_SECRET = (0, params_1.defineSecret)('RAZORPAY_WEBHOOK_SECRET');
function mapPaymentErrorToHttpsError(err) {
    if (err instanceof https_1.HttpsError)
        return err;
    if (err instanceof payments_js_1.PaymentServiceError) {
        return new https_1.HttpsError(err.code, err.message);
    }
    return new https_1.HttpsError('internal', err instanceof Error ? err.message : 'Payment operation failed.');
}
const app = (0, app_1.getApps)().length > 0 ? (0, app_1.getApp)() : (0, app_1.initializeApp)();
const FIRESTORE_DB_ID = process.env.FIRESTORE_DATABASE_ID || 'ai-studio-a1113fc9-4aaf-4435-abb1-5d93f9b2f6a8';
const ALLOWED_PROOF_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const STORAGE_PROOF_URI_RE = /^storage:\/\/(deliveryProofs\/([a-zA-Z0-9_-]{1,128})\/([a-zA-Z0-9_.-]{1,128}))$/;
const AUTHORIZED_ADMIN_EMAILS = new Set(['manasbrahman7291@gmail.com']);
function hasAdminAccess(token) {
    if (!token || token.email_verified !== true)
        return false;
    if (token.admin === true)
        return true;
    return (typeof token.email === 'string' &&
        AUTHORIZED_ADMIN_EMAILS.has(token.email.trim().toLowerCase()));
}
function assertVerifiedCaller(request) {
    if (!request.auth || !request.auth.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication required.');
    }
    if (request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('permission-denied', 'Verified email address required.');
    }
    return request.auth;
}
function assertAdminCaller(request) {
    const caller = assertVerifiedCaller(request);
    if (!hasAdminAccess(request.auth?.token)) {
        throw new https_1.HttpsError('permission-denied', 'Administrator custom claim required.');
    }
    return caller;
}
exports.grantUserRole = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const admin = assertAdminCaller(request);
    const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : '';
    const roleRaw = typeof request.data?.role === 'string' ? request.data.role.trim().toLowerCase() : '';
    if (!VALID_ID_RE.test(uid)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid target uid.');
    }
    if (roleRaw !== 'admin' && roleRaw !== 'delivery_partner' && roleRaw !== 'customer') {
        throw new https_1.HttpsError('invalid-argument', 'Role must be admin, delivery_partner, or customer.');
    }
    await (0, auth_1.getAuth)(app).setCustomUserClaims(uid, {
        admin: roleRaw === 'admin',
        deliveryPartner: roleRaw === 'delivery_partner',
    });
    const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DB_ID);
    await db
        .doc(`users/${uid}`)
        .set({
        role: roleRaw,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
    try {
        await (0, database_1.getDatabase)(app).ref(`users/${uid}`).update({
            id: uid,
            role: roleRaw,
            updatedAt: Date.now(),
        });
    }
    catch {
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
        await (0, database_1.getDatabase)(app).ref(`adminLogs/${logId}`).set(logEntry);
    }
    catch {
        // Non-fatal
    }
    return { ok: true, uid, role: roleRaw };
});
exports.revokeUserSessions = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const admin = assertAdminCaller(request);
    const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : '';
    if (!VALID_ID_RE.test(uid)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid target uid.');
    }
    await (0, auth_1.getAuth)(app).revokeRefreshTokens(uid);
    const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DB_ID);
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
exports.uploadDeliveryProof = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const caller = assertVerifiedCaller(request);
    const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
    const contentType = typeof request.data?.contentType === 'string' ? request.data.contentType.trim() : '';
    const imageBase64 = typeof request.data?.imageBase64 === 'string' ? request.data.imageBase64.trim() : '';
    if (!VALID_ID_RE.test(orderId)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid orderId.');
    }
    if (!ALLOWED_PROOF_MIME_TYPES.has(contentType)) {
        throw new https_1.HttpsError('invalid-argument', 'Only JPEG, PNG, and WebP images are supported.');
    }
    const cleanB64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length <= 0 || buffer.length > 8 * 1024 * 1024) {
        throw new https_1.HttpsError('invalid-argument', 'Image must be between 1 byte and 8 MB.');
    }
    const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DB_ID);
    const orderSnap = await db.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Order does not exist.');
    }
    const orderData = orderSnap.data();
    const isAdmin = hasAdminAccess(caller.token);
    const isAssignedPartner = caller.token.deliveryPartner === true && orderData.delivery_partner_id === caller.uid;
    if (!isAdmin && !isAssignedPartner) {
        throw new https_1.HttpsError('permission-denied', 'Only the assigned Delivery Partner may upload proof of delivery.');
    }
    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
    const objectPath = `deliveryProofs/${orderId}/proof_${Date.now()}.${ext}`;
    const file = (0, storage_1.getStorage)(app).bucket().file(objectPath);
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
exports.getSignedProofUrl = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const caller = assertVerifiedCaller(request);
    const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
    const storagePath = typeof request.data?.storagePath === 'string' ? request.data.storagePath.trim() : '';
    if (storagePath.includes('..')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid proof path.');
    }
    const match = STORAGE_PROOF_URI_RE.exec(storagePath);
    if (!match || !VALID_ID_RE.test(orderId) || match[2] !== orderId) {
        throw new https_1.HttpsError('invalid-argument', 'Malformed or mismatched proof URI.');
    }
    const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DB_ID);
    const orderSnap = await db.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Order not found.');
    }
    const orderData = orderSnap.data();
    if (typeof orderData.proof_image_url === 'string' &&
        orderData.proof_image_url &&
        orderData.proof_image_url !== storagePath) {
        throw new https_1.HttpsError('permission-denied', 'Requested proof URI does not match order proof.');
    }
    const isAdmin = hasAdminAccess(caller.token);
    if (!isAdmin) {
        const isOwner = orderData.userId === caller.uid || orderData.customer_id === caller.uid;
        const isAssignedPartner = caller.token.deliveryPartner === true && orderData.delivery_partner_id === caller.uid;
        if (!isOwner && !isAssignedPartner) {
            throw new https_1.HttpsError('permission-denied', 'Unauthorized proof access blocked.');
        }
    }
    const file = (0, storage_1.getStorage)(app).bucket().file(match[1]);
    const expiresAt = Date.now() + 5 * 60 * 1000;
    const [signedUrl] = await file.getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: expiresAt,
    });
    return { signedUrl, expiresAt };
});
exports.createPaymentOrder = (0, https_1.onCall)({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        const gateway = (0, payments_js_1.createHttpRazorpayClient)({
            keyId: RAZORPAY_KEY_ID.value().trim(),
            keySecret: RAZORPAY_KEY_SECRET.value().trim(),
        });
        return await (0, payments_js_1.handleCreatePaymentOrder)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                name: String(caller.token.name || ''),
                emailVerified: caller.token.email_verified === true,
            },
            input: (request.data || {}),
            keyId: RAZORPAY_KEY_ID.value().trim(),
            store,
            gateway,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.verifyPayment = (0, https_1.onCall)({ secrets: [RAZORPAY_KEY_SECRET] }, async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleVerifyPayment)({
            caller: {
                uid: caller.uid,
                emailVerified: caller.token.email_verified === true,
            },
            input: (request.data || {}),
            keySecret: RAZORPAY_KEY_SECRET.value().trim(),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.getPaymentStatus = (0, https_1.onCall)(async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleGetPaymentStatus)({
            caller: {
                uid: caller.uid,
                emailVerified: caller.token.email_verified === true,
                isAdmin: hasAdminAccess(caller.token),
            },
            input: (request.data || {}),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.initiateRefund = (0, https_1.onCall)({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
    const caller = assertAdminCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        const gateway = (0, payments_js_1.createHttpRazorpayClient)({
            keyId: RAZORPAY_KEY_ID.value().trim(),
            keySecret: RAZORPAY_KEY_SECRET.value().trim(),
        });
        return await (0, payments_js_1.handleInitiateRefund)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                emailVerified: caller.token.email_verified === true,
                isAdmin: hasAdminAccess(caller.token),
            },
            input: (request.data || {}),
            store,
            gateway,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.razorpayWebhook = (0, https_1.onRequest)({ secrets: [RAZORPAY_WEBHOOK_SECRET] }, async (req, res) => {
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
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        const result = await (0, payments_js_1.handleRazorpayWebhook)({
            rawBody,
            signature,
            eventIdHeader,
            webhookSecret: RAZORPAY_WEBHOOK_SECRET.value().trim(),
            store,
        });
        res.status(result.statusCode).json(result.body);
    }
    catch {
        res.status(500).json({ ok: false, error: 'Webhook processing failed.' });
    }
});
exports.getPublicUpiConfig = (0, https_1.onCall)(async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleGetPublicUpiConfig)({
            caller: {
                uid: caller.uid,
                emailVerified: caller.token.email_verified === true,
            },
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.saveUpiPaymentConfig = (0, https_1.onCall)(async (request) => {
    const caller = assertAdminCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleSaveUpiPaymentConfig)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                emailVerified: caller.token.email_verified === true,
                isAdmin: hasAdminAccess(caller.token),
            },
            input: (request.data || {}),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.createBankQrPaymentOrder = (0, https_1.onCall)(async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleCreateBankQrPaymentOrder)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                name: String(caller.token.name || ''),
                emailVerified: caller.token.email_verified === true,
            },
            input: (request.data || {}),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.submitUpiTransactionReference = (0, https_1.onCall)(async (request) => {
    const caller = assertVerifiedCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleSubmitUpiTransactionReference)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                emailVerified: caller.token.email_verified === true,
            },
            input: (request.data || {}),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.adminVerifyBankQrPayment = (0, https_1.onCall)(async (request) => {
    const caller = assertAdminCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleAdminVerifyBankQrPayment)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                emailVerified: caller.token.email_verified === true,
                isAdmin: hasAdminAccess(caller.token),
            },
            input: (request.data || {}),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.adminRefundBankQrPayment = (0, https_1.onCall)(async (request) => {
    const caller = assertAdminCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleAdminRefundBankQrPayment)({
            caller: {
                uid: caller.uid,
                email: String(caller.token.email || ''),
                emailVerified: caller.token.email_verified === true,
                isAdmin: hasAdminAccess(caller.token),
            },
            input: (request.data || {}),
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
exports.adminListPaymentsAndLogs = (0, https_1.onCall)(async (request) => {
    const caller = assertAdminCaller(request);
    try {
        const store = (0, firebasePaymentStore_js_1.createFirebasePaymentStore)(app, FIRESTORE_DB_ID);
        return await (0, payments_js_1.handleAdminListPaymentsAndLogs)({
            caller: {
                uid: caller.uid,
                emailVerified: caller.token.email_verified === true,
                isAdmin: hasAdminAccess(caller.token),
            },
            store,
        });
    }
    catch (err) {
        throw mapPaymentErrorToHttpsError(err);
    }
});
//# sourceMappingURL=index.js.map