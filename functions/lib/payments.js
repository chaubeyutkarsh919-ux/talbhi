"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_AUTHORITATIVE_PRODUCTS = exports.PaymentServiceError = void 0;
exports.isValidId = isValidId;
exports.sanitizeWebhookEventKey = sanitizeWebhookEventKey;
exports.computeHmacSha256Hex = computeHmacSha256Hex;
exports.timingSafeHexEquals = timingSafeHexEquals;
exports.verifyRazorpayPaymentSignature = verifyRazorpayPaymentSignature;
exports.verifyRazorpayWebhookSignature = verifyRazorpayWebhookSignature;
exports.createHttpRazorpayClient = createHttpRazorpayClient;
exports.calculateAuthoritativeOrderTotals = calculateAuthoritativeOrderTotals;
exports.sanitizePaymentSummary = sanitizePaymentSummary;
exports.handleCreatePaymentOrder = handleCreatePaymentOrder;
exports.handleVerifyPayment = handleVerifyPayment;
exports.handleRazorpayWebhook = handleRazorpayWebhook;
exports.handleGetPaymentStatus = handleGetPaymentStatus;
exports.handleInitiateRefund = handleInitiateRefund;
exports.isValidUpiId = isValidUpiId;
exports.isValidIfscCode = isValidIfscCode;
exports.isSafeQrImageUrl = isSafeQrImageUrl;
exports.maskBankAccountNumber = maskBankAccountNumber;
exports.normalizeTransactionReference = normalizeTransactionReference;
exports.buildNpciUpiIntentUri = buildNpciUpiIntentUri;
exports.createDefaultBankVerificationAdapter = createDefaultBankVerificationAdapter;
exports.sanitizePublicUpiConfig = sanitizePublicUpiConfig;
exports.handleGetPublicUpiConfig = handleGetPublicUpiConfig;
exports.handleSaveUpiPaymentConfig = handleSaveUpiPaymentConfig;
exports.handleCreateBankQrPaymentOrder = handleCreateBankQrPaymentOrder;
exports.handleSubmitUpiTransactionReference = handleSubmitUpiTransactionReference;
exports.handleAdminVerifyBankQrPayment = handleAdminVerifyBankQrPayment;
exports.handleAdminRefundBankQrPayment = handleAdminRefundBankQrPayment;
exports.handleAdminListPaymentsAndLogs = handleAdminListPaymentsAndLogs;
const node_crypto_1 = __importDefault(require("node:crypto"));
class PaymentServiceError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'PaymentServiceError';
        this.code = code;
    }
}
exports.PaymentServiceError = PaymentServiceError;
exports.DEFAULT_AUTHORITATIVE_PRODUCTS = {
    'pmi-marlboro-red': {
        id: 'pmi-marlboro-red',
        name: 'Marlboro Red',
        price: 360,
        isActive: true,
    },
    'pmi-marlboro-advance': {
        id: 'pmi-marlboro-advance',
        name: 'Marlboro Advance',
        price: 360,
        isActive: true,
    },
    'pmi-marlboro-double-burst': {
        id: 'pmi-marlboro-double-burst',
        name: 'Marlboro Double Burst',
        price: 380,
        isActive: true,
    },
    'pmi-marlboro-clove-mix': {
        id: 'pmi-marlboro-clove-mix',
        name: 'Marlboro Clove Mix',
        price: 370,
        isActive: true,
    },
    'pmi-marlboro-advance-compact': {
        id: 'pmi-marlboro-advance-compact',
        name: 'Marlboro Advance Compact',
        price: 150,
        isActive: true,
    },
    'pmi-marlboro-fine-touch': {
        id: 'pmi-marlboro-fine-touch',
        name: 'Marlboro Fine Touch',
        price: 195,
        isActive: true,
    },
};
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
function isValidId(value) {
    return typeof value === 'string' && VALID_ID_RE.test(value.trim());
}
function sanitizeWebhookEventKey(rawKey) {
    return rawKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}
function computeHmacSha256Hex(payload, secret) {
    return node_crypto_1.default.createHmac('sha256', secret).update(payload).digest('hex');
}
function timingSafeHexEquals(aHex, bHex) {
    const cleanA = aHex.trim().toLowerCase();
    const cleanB = bHex.trim().toLowerCase();
    if (!cleanA || !cleanB || cleanA.length !== cleanB.length)
        return false;
    if (!/^[0-9a-f]+$/.test(cleanA) || !/^[0-9a-f]+$/.test(cleanB))
        return false;
    try {
        return node_crypto_1.default.timingSafeEqual(Buffer.from(cleanA, 'hex'), Buffer.from(cleanB, 'hex'));
    }
    catch {
        return false;
    }
}
function verifyRazorpayPaymentSignature(params) {
    if (!params.razorpayOrderId ||
        !params.razorpayPaymentId ||
        !params.razorpaySignature ||
        !params.keySecret) {
        return false;
    }
    const expected = computeHmacSha256Hex(`${params.razorpayOrderId}|${params.razorpayPaymentId}`, params.keySecret);
    return timingSafeHexEquals(expected, params.razorpaySignature);
}
function verifyRazorpayWebhookSignature(params) {
    if (!params.rawBody || !params.signature || !params.webhookSecret) {
        return false;
    }
    const expected = computeHmacSha256Hex(params.rawBody, params.webhookSecret);
    return timingSafeHexEquals(expected, params.signature);
}
function createHttpRazorpayClient(params) {
    const baseUrl = (params.baseUrl || 'https://api.razorpay.com/v1').replace(/\/+$/, '');
    const authToken = Buffer.from(`${params.keyId}:${params.keySecret}`).toString('base64');
    async function requestJson(path, body) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        try {
            const res = await fetch(`${baseUrl}${path}`, {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${authToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
                signal: controller.signal,
            });
            const json = (await res.json().catch(() => ({})));
            if (!res.ok) {
                const errDesc = json.error?.description ||
                    `Razorpay API request failed (HTTP ${res.status}).`;
                throw new PaymentServiceError('failed-precondition', errDesc);
            }
            return json;
        }
        catch (err) {
            if (err instanceof PaymentServiceError)
                throw err;
            throw new PaymentServiceError('internal', err instanceof Error ? err.message : 'Unable to reach Razorpay payment gateway.');
        }
        finally {
            clearTimeout(timer);
        }
    }
    return {
        createOrder({ amount, currency, receipt, notes }) {
            return requestJson('/orders', {
                amount,
                currency,
                receipt,
                notes,
            });
        },
        createRefund({ razorpayPaymentId, amount, notes, speed }) {
            return requestJson(`/payments/${encodeURIComponent(razorpayPaymentId)}/refund`, {
                amount,
                speed: speed || 'normal',
                notes,
            });
        },
    };
}
async function calculateAuthoritativeOrderTotals(store, rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 10) {
        throw new PaymentServiceError('invalid-argument', 'Order must contain between 1 and 10 valid items.');
    }
    const mergedById = new Map();
    for (const entry of rawItems) {
        if (!entry || typeof entry !== 'object') {
            throw new PaymentServiceError('invalid-argument', 'Malformed order item.');
        }
        const obj = entry;
        const productId = typeof obj.productId === 'string' ? obj.productId.trim() : '';
        const quantity = Number(obj.quantity);
        if (!isValidId(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
            throw new PaymentServiceError('invalid-argument', 'Each item requires a valid productId and integer quantity (1–10).');
        }
        const prevQty = mergedById.get(productId) || 0;
        const nextQty = prevQty + quantity;
        if (nextQty > 10) {
            throw new PaymentServiceError('invalid-argument', `Maximum 10 units allowed per item (${productId}).`);
        }
        mergedById.set(productId, nextQty);
    }
    const lineItems = [];
    let rawSubtotal = 0;
    for (const [productId, quantity] of mergedById.entries()) {
        const dbProduct = await store.getProduct(productId);
        const baseProduct = exports.DEFAULT_AUTHORITATIVE_PRODUCTS[productId];
        const resolved = dbProduct
            ? {
                id: dbProduct.id || productId,
                name: dbProduct.name || baseProduct?.name || productId,
                price: Number(dbProduct.price),
                isActive: dbProduct.isActive !== false,
                stockCount: dbProduct.stockCount,
            }
            : baseProduct;
        if (!resolved || !resolved.isActive) {
            throw new PaymentServiceError('invalid-argument', `Product "${productId}" is unavailable or inactive.`);
        }
        if (!Number.isFinite(resolved.price) || resolved.price <= 0) {
            throw new PaymentServiceError('failed-precondition', `Authoritative price is missing for "${productId}".`);
        }
        if (typeof resolved.stockCount === 'number' && resolved.stockCount < quantity) {
            throw new PaymentServiceError('failed-precondition', `Insufficient stock for ${resolved.name} (${resolved.stockCount} available).`);
        }
        const unitPrice = Number(resolved.price.toFixed(2));
        rawSubtotal += unitPrice * quantity;
        lineItems.push({
            productId,
            name: resolved.name.slice(0, 120),
            quantity,
            unitPrice,
        });
    }
    const subtotal = Number(rawSubtotal.toFixed(2));
    const exciseTax = Number((subtotal * 0.12).toFixed(2));
    const deliveryFee = subtotal >= 500 || subtotal === 0 ? 0 : 35;
    const total = Number((subtotal + exciseTax + deliveryFee).toFixed(2));
    const amountPaise = Math.round(total * 100);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
        throw new PaymentServiceError('invalid-argument', 'Calculated order amount must be positive.');
    }
    return {
        items: lineItems,
        subtotal,
        exciseTax,
        deliveryFee,
        total,
        amountPaise,
    };
}
function sanitizePaymentSummary(record) {
    return {
        paymentId: record.paymentId,
        orderId: record.orderId,
        customerUid: record.customerUid,
        paymentMethod: record.paymentMethod || 'upi_instant',
        razorpayOrderId: record.razorpayOrderId,
        razorpayPaymentId: record.razorpayPaymentId || '',
        transactionReference: record.transactionReference || '',
        upiIntentUri: record.upiIntentUri || '',
        beneficiary: record.beneficiary || null,
        verificationMethod: record.verificationMethod || 'razorpay_hmac_webhook',
        supportingNote: record.supportingNote || null,
        reconciliationNotes: record.reconciliationNotes || null,
        rejectedReason: record.rejectedReason || null,
        verifiedBy: record.verifiedBy || null,
        amount: record.amount,
        amountRupees: record.amountRupees,
        subtotal: record.subtotal,
        exciseTax: record.exciseTax,
        deliveryFee: record.deliveryFee,
        currency: record.currency,
        status: record.status,
        refundId: record.refundId || null,
        failureReason: record.failureReason || null,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        submittedAt: record.submittedAt || null,
        verifiedAt: record.verifiedAt || null,
        rejectedAt: record.rejectedAt || null,
        refundedAt: record.refundedAt || null,
    };
}
async function handleCreatePaymentOrder(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified) {
        throw new PaymentServiceError('permission-denied', 'Verified email address required.');
    }
    if (!params.keyId) {
        throw new PaymentServiceError('failed-precondition', 'Razorpay Key ID is not configured on the server.');
    }
    const rawOrderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
    const orderId = rawOrderId || `TB-${Date.now().toString(36).toUpperCase()}`;
    if (!isValidId(orderId)) {
        throw new PaymentServiceError('invalid-argument', 'Invalid orderId.');
    }
    const rawIdemp = typeof params.input.idempotencyKey === 'string' ? params.input.idempotencyKey.trim() : '';
    const idempotencyKey = rawIdemp || `order_${orderId}`;
    if (!isValidId(idempotencyKey)) {
        throw new PaymentServiceError('invalid-argument', 'Invalid idempotencyKey.');
    }
    const totals = await calculateAuthoritativeOrderTotals(params.store, params.input.items);
    // Reject explicit frontend amount tampering if client sends mismatched total/amount
    const tamperedPaiseCandidates = [params.input.expectedAmountPaise, params.input.amount].filter((v) => v !== undefined && v !== null && v !== '');
    for (const cand of tamperedPaiseCandidates) {
        const num = Number(cand);
        if (!Number.isFinite(num) || Math.abs(num - totals.amountPaise) > 1) {
            await params.store.appendPaymentAuditLog({
                event: 'PAYMENT_AMOUNT_TAMPER_BLOCKED',
                actorUid: params.caller.uid,
                outcome: 'DENIED',
                detail: `Rejected tampered paise amount (${String(cand)} vs ${totals.amountPaise}) for order ${orderId}`,
            });
            throw new PaymentServiceError('invalid-argument', 'Order amount mismatch detected. Authoritative server pricing must match.');
        }
    }
    const tamperedRupeeCandidates = [params.input.expectedAmountRupees, params.input.total].filter((v) => v !== undefined && v !== null && v !== '');
    for (const cand of tamperedRupeeCandidates) {
        const num = Number(cand);
        if (!Number.isFinite(num) || Math.abs(Math.round(num * 100) - totals.amountPaise) > 1) {
            await params.store.appendPaymentAuditLog({
                event: 'PAYMENT_AMOUNT_TAMPER_BLOCKED',
                actorUid: params.caller.uid,
                outcome: 'DENIED',
                detail: `Rejected tampered rupee total (${String(cand)} vs ${totals.total}) for order ${orderId}`,
            });
            throw new PaymentServiceError('invalid-argument', 'Order total mismatch detected. Authoritative server pricing must match.');
        }
    }
    // Idempotency check: reuse active/completed payment for the same customer + idempotencyKey
    const existingIdemp = await params.store.getIdempotencyRecord(params.caller.uid, idempotencyKey);
    if (existingIdemp) {
        const existingPayment = await params.store.getPayment(existingIdemp.paymentId);
        if (existingPayment &&
            existingPayment.customerUid === params.caller.uid &&
            existingPayment.amount === totals.amountPaise &&
            (existingPayment.status === 'PENDING' ||
                existingPayment.status === 'CREATED' ||
                existingPayment.status === 'PAID')) {
            return {
                ...sanitizePaymentSummary(existingPayment),
                keyId: params.keyId,
                reused: true,
                prefill: {
                    name: params.caller.name || '',
                    email: params.caller.email || '',
                },
            };
        }
    }
    // Prevent duplicate payment for an order that is already paid or pending
    const existingByOrder = await params.store.getPaymentByOrderId(orderId);
    if (existingByOrder) {
        if (existingByOrder.customerUid !== params.caller.uid) {
            throw new PaymentServiceError('permission-denied', 'This order belongs to another account.');
        }
        if (existingByOrder.status === 'PAID' ||
            existingByOrder.status === 'REFUND_PENDING' ||
            existingByOrder.status === 'REFUNDED') {
            throw new PaymentServiceError('already-exists', `Order ${orderId} is already ${existingByOrder.status}.`);
        }
        if (existingByOrder.status === 'PENDING' &&
            existingByOrder.amount === totals.amountPaise &&
            existingByOrder.razorpayOrderId) {
            return {
                ...sanitizePaymentSummary(existingByOrder),
                keyId: params.keyId,
                reused: true,
                prefill: {
                    name: params.caller.name || '',
                    email: params.caller.email || '',
                },
            };
        }
    }
    const now = Date.now();
    const paymentId = `PAY-${now.toString(36).toUpperCase()}-${node_crypto_1.default.randomBytes(3).toString('hex').toUpperCase()}`;
    const initialRecord = {
        paymentId,
        orderId,
        customerUid: params.caller.uid,
        razorpayOrderId: '',
        razorpayPaymentId: '',
        amount: totals.amountPaise,
        amountRupees: totals.total,
        subtotal: totals.subtotal,
        exciseTax: totals.exciseTax,
        deliveryFee: totals.deliveryFee,
        currency: 'INR',
        status: 'CREATED',
        items: totals.items,
        idempotencyKey,
        createdAt: now,
        updatedAt: now,
    };
    await params.store.savePayment(initialRecord);
    let rzpOrder;
    try {
        rzpOrder = await params.gateway.createOrder({
            amount: totals.amountPaise,
            currency: 'INR',
            receipt: paymentId.slice(0, 40),
            notes: {
                paymentId,
                orderId,
                customerUid: params.caller.uid,
            },
        });
    }
    catch (err) {
        await params.store.updatePayment(paymentId, {
            status: 'FAILED',
            failureReason: 'Unable to initialize Razorpay order.',
            updatedAt: Date.now(),
        });
        throw err;
    }
    const pendingRecord = await params.store.updatePayment(paymentId, {
        razorpayOrderId: rzpOrder.id,
        status: 'PENDING',
        updatedAt: Date.now(),
    });
    await params.store.saveIdempotencyRecord({
        idempotencyKey,
        customerUid: params.caller.uid,
        paymentId,
        orderId,
        razorpayOrderId: rzpOrder.id,
        amount: totals.amountPaise,
        createdAt: now,
    });
    const rawMeta = params.input.orderMetadata;
    const orderMetadata = rawMeta && typeof rawMeta === 'object'
        ? {
            customerName: typeof rawMeta.customerName === 'string'
                ? rawMeta.customerName.trim().slice(0, 80)
                : undefined,
            receiverPhone: typeof rawMeta.receiverPhone === 'string'
                ? rawMeta.receiverPhone.trim().slice(0, 20)
                : undefined,
            deliveryAddress: typeof rawMeta.deliveryAddress === 'string'
                ? rawMeta.deliveryAddress.trim().slice(0, 260)
                : undefined,
            deliveryInstructions: typeof rawMeta.deliveryInstructions === 'string'
                ? rawMeta.deliveryInstructions.trim().slice(0, 200)
                : undefined,
        }
        : undefined;
    await params.store.updateOrderPaymentMetadata({
        orderId,
        customerUid: params.caller.uid,
        paymentId,
        razorpayOrderId: rzpOrder.id,
        paymentStatus: 'PENDING',
        total: totals.total,
        items: totals.items,
        orderMetadata,
    });
    return {
        ...sanitizePaymentSummary(pendingRecord),
        keyId: params.keyId,
        reused: false,
        prefill: {
            name: params.caller.name || '',
            email: params.caller.email || '',
        },
    };
}
async function handleVerifyPayment(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified) {
        throw new PaymentServiceError('permission-denied', 'Verified email address required.');
    }
    const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
    const orderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
    const outcomeRaw = typeof params.input.outcome === 'string' ? params.input.outcome.trim().toLowerCase() : 'verify';
    if (!paymentId && !orderId) {
        throw new PaymentServiceError('invalid-argument', 'paymentId or orderId is required.');
    }
    const payment = paymentId
        ? await params.store.getPayment(paymentId)
        : await params.store.getPaymentByOrderId(orderId);
    if (!payment) {
        throw new PaymentServiceError('not-found', 'Payment record not found.');
    }
    if (payment.customerUid !== params.caller.uid) {
        await params.store.appendPaymentAuditLog({
            event: 'PAYMENT_VERIFY_IDOR_BLOCKED',
            actorUid: params.caller.uid,
            outcome: 'DENIED',
            detail: `Blocked cross-account payment verification for ${payment.paymentId}`,
        });
        throw new PaymentServiceError('permission-denied', 'You are not authorized to access this payment record.');
    }
    // Handle explicit checkout cancellation or gateway failure report
    if (outcomeRaw === 'cancel' || outcomeRaw === 'fail') {
        const nextStatus = outcomeRaw === 'cancel' ? 'CANCELLED' : 'FAILED';
        const failureReason = typeof params.input.failureReason === 'string'
            ? params.input.failureReason.trim().slice(0, 240)
            : outcomeRaw === 'cancel'
                ? 'Checkout cancelled by customer.'
                : 'Payment failed during checkout.';
        const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING'], {
            status: nextStatus,
            failureReason,
            updatedAt: Date.now(),
        });
        const current = transition.record || payment;
        if (transition.updated) {
            await params.store.updateOrderPaymentMetadata({
                orderId: current.orderId,
                customerUid: current.customerUid,
                paymentId: current.paymentId,
                razorpayOrderId: current.razorpayOrderId,
                paymentStatus: nextStatus,
                total: current.amountRupees,
                items: current.items,
            });
        }
        return {
            ok: true,
            alreadyProcessed: !transition.updated,
            ...sanitizePaymentSummary(current),
        };
    }
    if (outcomeRaw !== 'verify') {
        throw new PaymentServiceError('invalid-argument', 'Unsupported payment outcome.');
    }
    const razorpayOrderId = typeof params.input.razorpayOrderId === 'string' ? params.input.razorpayOrderId.trim() : '';
    const razorpayPaymentId = typeof params.input.razorpayPaymentId === 'string'
        ? params.input.razorpayPaymentId.trim()
        : '';
    const razorpaySignature = typeof params.input.razorpaySignature === 'string'
        ? params.input.razorpaySignature.trim()
        : '';
    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        throw new PaymentServiceError('invalid-argument', 'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required.');
    }
    if (razorpayOrderId !== payment.razorpayOrderId) {
        throw new PaymentServiceError('permission-denied', 'Razorpay order ID does not match this transaction.');
    }
    const validSig = verifyRazorpayPaymentSignature({
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        keySecret: params.keySecret,
    });
    if (!validSig) {
        await params.store.appendPaymentAuditLog({
            event: 'PAYMENT_INVALID_SIGNATURE',
            actorUid: params.caller.uid,
            outcome: 'DENIED',
            detail: `Rejected invalid Razorpay signature on ${payment.paymentId}`,
        });
        throw new PaymentServiceError('permission-denied', 'Invalid payment signature. Payment was not verified.');
    }
    // Idempotent duplicate verification handling
    if (payment.status === 'PAID' ||
        payment.status === 'REFUND_PENDING' ||
        payment.status === 'REFUNDED') {
        if (payment.razorpayPaymentId && payment.razorpayPaymentId !== razorpayPaymentId) {
            throw new PaymentServiceError('failed-precondition', 'Order is already paid with a different Razorpay payment ID.');
        }
        return {
            ok: true,
            alreadyProcessed: true,
            ...sanitizePaymentSummary(payment),
        };
    }
    const now = Date.now();
    const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'FAILED', 'CANCELLED'], {
        status: 'PAID',
        razorpayPaymentId,
        failureReason: '',
        verifiedAt: now,
        updatedAt: now,
    });
    const updated = transition.record || (await params.store.getPayment(payment.paymentId)) || payment;
    await params.store.updateOrderPaymentMetadata({
        orderId: updated.orderId,
        customerUid: updated.customerUid,
        paymentId: updated.paymentId,
        razorpayOrderId: updated.razorpayOrderId,
        paymentStatus: 'PAID',
        total: updated.amountRupees,
        items: updated.items,
    });
    await params.store.appendPaymentAuditLog({
        event: 'PAYMENT_VERIFIED',
        actorUid: params.caller.uid,
        outcome: 'SUCCESS',
        detail: `Verified Razorpay payment ${razorpayPaymentId} for order ${updated.orderId}`,
    });
    return {
        ok: true,
        alreadyProcessed: !transition.updated,
        ...sanitizePaymentSummary(updated),
    };
}
async function handleRazorpayWebhook(params) {
    const isValid = verifyRazorpayWebhookSignature({
        rawBody: params.rawBody,
        signature: params.signature,
        webhookSecret: params.webhookSecret,
    });
    if (!isValid) {
        await params.store.appendPaymentAuditLog({
            event: 'WEBHOOK_INVALID_SIGNATURE',
            actorUid: 'razorpay_webhook',
            outcome: 'DENIED',
            detail: 'Rejected webhook with missing or invalid x-razorpay-signature.',
        });
        return { statusCode: 401, body: { ok: false, error: 'Invalid webhook signature.' } };
    }
    let parsed;
    try {
        const rawStr = Buffer.isBuffer(params.rawBody)
            ? params.rawBody.toString('utf8')
            : params.rawBody;
        parsed = JSON.parse(rawStr);
    }
    catch {
        return { statusCode: 400, body: { ok: false, error: 'Malformed webhook JSON.' } };
    }
    const eventName = typeof parsed.event === 'string' ? parsed.event.trim() : '';
    const payload = (parsed.payload || {});
    const paymentEntity = (payload.payment?.entity ||
        {});
    const orderEntity = (payload.order?.entity ||
        {});
    const refundEntity = (payload.refund?.entity ||
        {});
    const rzpPaymentId = typeof paymentEntity.id === 'string'
        ? paymentEntity.id
        : typeof refundEntity.payment_id === 'string'
            ? refundEntity.payment_id
            : '';
    const rzpOrderId = typeof paymentEntity.order_id === 'string'
        ? paymentEntity.order_id
        : typeof orderEntity.id === 'string'
            ? orderEntity.id
            : '';
    const refundId = typeof refundEntity.id === 'string' ? refundEntity.id : '';
    const fallbackKey = `${eventName}_${rzpOrderId || rzpPaymentId || refundId}_${String(parsed.created_at || '')}`;
    const eventKey = sanitizeWebhookEventKey((params.eventIdHeader || '').trim() || fallbackKey);
    const claimed = await params.store.claimWebhookEvent(eventKey);
    if (!claimed) {
        return {
            statusCode: 200,
            body: { ok: true, duplicate: true, event: eventName },
        };
    }
    const notes = (paymentEntity.notes || orderEntity.notes || refundEntity.notes || {});
    const notePaymentId = typeof notes.paymentId === 'string' ? notes.paymentId.trim() : '';
    const noteOrderId = typeof notes.orderId === 'string' ? notes.orderId.trim() : '';
    let payment = (rzpOrderId ? await params.store.getPaymentByRazorpayOrderId(rzpOrderId) : null) ||
        (notePaymentId ? await params.store.getPayment(notePaymentId) : null) ||
        (noteOrderId ? await params.store.getPaymentByOrderId(noteOrderId) : null);
    if (!payment) {
        return {
            statusCode: 200,
            body: { ok: true, ignored: true, reason: 'Payment record not found for webhook event.' },
        };
    }
    const now = Date.now();
    if (eventName === 'payment.captured' || eventName === 'order.paid') {
        const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'FAILED', 'CANCELLED'], {
            status: 'PAID',
            razorpayPaymentId: rzpPaymentId || payment.razorpayPaymentId,
            failureReason: '',
            verifiedAt: payment.verifiedAt || now,
            updatedAt: now,
        });
        const updated = transition.record || payment;
        if (transition.updated) {
            await params.store.updateOrderPaymentMetadata({
                orderId: updated.orderId,
                customerUid: updated.customerUid,
                paymentId: updated.paymentId,
                razorpayOrderId: updated.razorpayOrderId,
                paymentStatus: 'PAID',
                total: updated.amountRupees,
                items: updated.items,
            });
        }
        return { statusCode: 200, body: { ok: true, event: eventName, status: updated.status } };
    }
    if (eventName === 'payment.failed') {
        const reason = typeof paymentEntity.error_description === 'string'
            ? paymentEntity.error_description.slice(0, 240)
            : 'Payment failed at Razorpay.';
        const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING'], {
            status: 'FAILED',
            razorpayPaymentId: rzpPaymentId || payment.razorpayPaymentId,
            failureReason: reason,
            updatedAt: now,
        });
        const updated = transition.record || payment;
        if (transition.updated) {
            await params.store.updateOrderPaymentMetadata({
                orderId: updated.orderId,
                customerUid: updated.customerUid,
                paymentId: updated.paymentId,
                razorpayOrderId: updated.razorpayOrderId,
                paymentStatus: 'FAILED',
                total: updated.amountRupees,
                items: updated.items,
            });
        }
        return { statusCode: 200, body: { ok: true, event: eventName, status: updated.status } };
    }
    if (eventName === 'refund.created') {
        const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['PAID'], {
            status: 'REFUND_PENDING',
            refundId: refundId || payment.refundId,
            updatedAt: now,
        });
        const updated = transition.record || payment;
        if (transition.updated) {
            await params.store.updateOrderPaymentMetadata({
                orderId: updated.orderId,
                customerUid: updated.customerUid,
                paymentId: updated.paymentId,
                razorpayOrderId: updated.razorpayOrderId,
                paymentStatus: 'REFUND_PENDING',
                total: updated.amountRupees,
                items: updated.items,
            });
        }
        return { statusCode: 200, body: { ok: true, event: eventName, status: updated.status } };
    }
    if (eventName === 'refund.processed') {
        const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['PAID', 'REFUND_PENDING'], {
            status: 'REFUNDED',
            refundId: refundId || payment.refundId,
            refundedAt: now,
            updatedAt: now,
        });
        const updated = transition.record || payment;
        if (transition.updated) {
            await params.store.updateOrderPaymentMetadata({
                orderId: updated.orderId,
                customerUid: updated.customerUid,
                paymentId: updated.paymentId,
                razorpayOrderId: updated.razorpayOrderId,
                paymentStatus: 'REFUNDED',
                total: updated.amountRupees,
                items: updated.items,
            });
        }
        return { statusCode: 200, body: { ok: true, event: eventName, status: updated.status } };
    }
    if (eventName === 'refund.failed') {
        const transition = await params.store.transitionPaymentStatus(payment.paymentId, ['REFUND_PENDING'], {
            status: 'PAID',
            failureReason: 'Refund failed at Razorpay.',
            updatedAt: now,
        });
        const updated = transition.record || payment;
        if (transition.updated) {
            await params.store.updateOrderPaymentMetadata({
                orderId: updated.orderId,
                customerUid: updated.customerUid,
                paymentId: updated.paymentId,
                razorpayOrderId: updated.razorpayOrderId,
                paymentStatus: 'PAID',
                total: updated.amountRupees,
                items: updated.items,
            });
        }
        return { statusCode: 200, body: { ok: true, event: eventName, status: updated.status } };
    }
    return { statusCode: 200, body: { ok: true, event: eventName, ignored: true } };
}
async function handleGetPaymentStatus(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified) {
        throw new PaymentServiceError('permission-denied', 'Verified email address required.');
    }
    const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
    const orderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
    if (!paymentId && !orderId) {
        throw new PaymentServiceError('invalid-argument', 'paymentId or orderId is required.');
    }
    const payment = paymentId
        ? await params.store.getPayment(paymentId)
        : await params.store.getPaymentByOrderId(orderId);
    if (!payment) {
        throw new PaymentServiceError('not-found', 'Payment record not found.');
    }
    if (!params.caller.isAdmin && payment.customerUid !== params.caller.uid) {
        await params.store.appendPaymentAuditLog({
            event: 'PAYMENT_STATUS_IDOR_BLOCKED',
            actorUid: params.caller.uid,
            outcome: 'DENIED',
            detail: `Blocked cross-account read on payment ${payment.paymentId}`,
        });
        throw new PaymentServiceError('permission-denied', 'You are not authorized to view this transaction.');
    }
    return sanitizePaymentSummary(payment);
}
async function handleInitiateRefund(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified || !params.caller.isAdmin) {
        await params.store.appendPaymentAuditLog({
            event: 'REFUND_UNAUTHORIZED_ATTEMPT',
            actorUid: params.caller.uid,
            outcome: 'DENIED',
            detail: 'Blocked non-admin attempt to initiate refund.',
        });
        throw new PaymentServiceError('permission-denied', 'Only authorized administrators may initiate refunds.');
    }
    const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
    const orderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
    const reason = typeof params.input.reason === 'string' && params.input.reason.trim()
        ? params.input.reason.trim().slice(0, 160)
        : 'Administrator refund';
    if (!paymentId && !orderId) {
        throw new PaymentServiceError('invalid-argument', 'paymentId or orderId is required.');
    }
    const payment = paymentId
        ? await params.store.getPayment(paymentId)
        : await params.store.getPaymentByOrderId(orderId);
    if (!payment) {
        throw new PaymentServiceError('not-found', 'Payment record not found.');
    }
    if (payment.status !== 'PAID' || !payment.razorpayPaymentId) {
        throw new PaymentServiceError('failed-precondition', `Refund requires a PAID Razorpay payment (current status: ${payment.status}).`);
    }
    const lockTransition = await params.store.transitionPaymentStatus(payment.paymentId, ['PAID'], {
        status: 'REFUND_PENDING',
        updatedAt: Date.now(),
    });
    if (!lockTransition.updated) {
        throw new PaymentServiceError('failed-precondition', 'Refund is already in progress or completed for this payment.');
    }
    await params.store.updateOrderPaymentMetadata({
        orderId: payment.orderId,
        customerUid: payment.customerUid,
        paymentId: payment.paymentId,
        razorpayOrderId: payment.razorpayOrderId,
        paymentStatus: 'REFUND_PENDING',
        total: payment.amountRupees,
        items: payment.items,
    });
    let refundRes;
    try {
        refundRes = await params.gateway.createRefund({
            razorpayPaymentId: payment.razorpayPaymentId,
            amount: payment.amount,
            notes: {
                paymentId: payment.paymentId,
                orderId: payment.orderId,
                initiatedByUid: params.caller.uid,
                reason,
            },
        });
    }
    catch (err) {
        await params.store.updatePayment(payment.paymentId, {
            status: 'PAID',
            failureReason: err instanceof Error ? err.message.slice(0, 240) : 'Refund API error.',
            updatedAt: Date.now(),
        });
        await params.store.updateOrderPaymentMetadata({
            orderId: payment.orderId,
            customerUid: payment.customerUid,
            paymentId: payment.paymentId,
            razorpayOrderId: payment.razorpayOrderId,
            paymentStatus: 'PAID',
            total: payment.amountRupees,
            items: payment.items,
        });
        throw err;
    }
    const isProcessed = String(refundRes.status || '').toLowerCase() === 'processed';
    const finalStatus = isProcessed ? 'REFUNDED' : 'REFUND_PENDING';
    const now = Date.now();
    const updated = await params.store.updatePayment(payment.paymentId, {
        status: finalStatus,
        refundId: refundRes.id,
        refundedAt: isProcessed ? now : undefined,
        updatedAt: now,
    });
    await params.store.updateOrderPaymentMetadata({
        orderId: updated.orderId,
        customerUid: updated.customerUid,
        paymentId: updated.paymentId,
        razorpayOrderId: updated.razorpayOrderId,
        paymentStatus: finalStatus,
        total: updated.amountRupees,
        items: updated.items,
    });
    await params.store.appendPaymentAuditLog({
        event: 'PAYMENT_REFUND_INITIATED',
        actorUid: params.caller.uid,
        outcome: 'SUCCESS',
        detail: `Initiated Razorpay refund ${refundRes.id} (${finalStatus}) for ${updated.paymentId}`,
    });
    return sanitizePaymentSummary(updated);
}
// ---------------------------------------------------------------------------
// Bank Account / UPI QR Payment System (Config, Customer Submit, Reconciliation)
// ---------------------------------------------------------------------------
const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,64}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const TXN_REF_RE = /^[A-Z0-9]{10,35}$/;
function isValidUpiId(value) {
    return typeof value === 'string' && UPI_ID_RE.test(value.trim());
}
function isValidIfscCode(value) {
    if (typeof value !== 'string')
        return false;
    const trimmed = value.trim().toUpperCase();
    if (!trimmed)
        return true;
    return IFSC_RE.test(trimmed);
}
function isSafeQrImageUrl(value) {
    if (typeof value !== 'string')
        return false;
    const trimmed = value.trim();
    if (!trimmed)
        return true;
    if (trimmed.startsWith('https://') && trimmed.length <= 2048)
        return true;
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
        return trimmed.length <= 700_000;
    }
    return false;
}
function maskBankAccountNumber(raw) {
    if (typeof raw !== 'string')
        return '';
    const digits = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (!digits)
        return '';
    if (digits.length <= 4)
        return `XXXX${digits}`;
    const tail = digits.slice(-4);
    return `${'X'.repeat(Math.min(12, digits.length - 4))}${tail}`;
}
function normalizeTransactionReference(raw) {
    if (typeof raw !== 'string') {
        throw new PaymentServiceError('invalid-argument', 'UPI transaction reference (UTR) is required.');
    }
    const clean = raw.replace(/\s+/g, '').trim().toUpperCase();
    if (!TXN_REF_RE.test(clean)) {
        throw new PaymentServiceError('invalid-argument', 'Invalid UPI transaction reference (UTR). Enter 10–35 alphanumeric characters from your UPI app.');
    }
    if (/^(.)\1+$/.test(clean) || clean === '1234567890' || clean === '123456789012') {
        throw new PaymentServiceError('invalid-argument', 'Submitted transaction reference is a placeholder and cannot be accepted.');
    }
    if (/^TEST/.test(clean) || /^DUMMY/.test(clean) || /^FAKE/.test(clean)) {
        throw new PaymentServiceError('invalid-argument', 'Test or placeholder transaction references are rejected.');
    }
    return clean;
}
function buildNpciUpiIntentUri(params) {
    const query = new URLSearchParams({
        pa: params.upiId.trim(),
        pn: params.beneficiaryName.trim().slice(0, 60),
        am: params.amountRupees.toFixed(2),
        cu: 'INR',
        tr: params.orderId,
        tn: `TALBHI ${params.orderId}`,
    });
    return `upi://pay?${query.toString()}`;
}
function createDefaultBankVerificationAdapter() {
    return {
        async verifyTransaction() {
            return {
                mode: 'manual_reconciliation',
                verified: false,
                reason: 'No live bank verification API is connected. Manual administrator reconciliation against bank statements is required before marking VERIFIED.',
            };
        },
    };
}
function sanitizePublicUpiConfig(cfg) {
    if (!cfg) {
        return {
            configId: 'upiBank',
            enabled: false,
            beneficiaryName: '',
            upiId: '',
            bankName: '',
            accountNumberMasked: '',
            ifscCode: '',
            customQrImageUrl: '',
            instructions: 'UPI QR / Bank Transfer is not configured yet. Ask an administrator to configure beneficiary details.',
            verificationMode: 'manual_admin_reconciliation',
            updatedAt: 0,
            updatedByUid: '',
            updatedByEmail: '',
        };
    }
    return {
        configId: 'upiBank',
        enabled: Boolean(cfg.enabled && isValidUpiId(cfg.upiId)),
        beneficiaryName: cfg.beneficiaryName,
        upiId: cfg.upiId,
        bankName: cfg.bankName,
        accountNumberMasked: cfg.accountNumberMasked || '',
        ifscCode: cfg.ifscCode || '',
        customQrImageUrl: cfg.customQrImageUrl || '',
        instructions: cfg.instructions || '',
        verificationMode: cfg.verificationMode || 'manual_admin_reconciliation',
        updatedAt: cfg.updatedAt,
        updatedByUid: cfg.updatedByUid,
        updatedByEmail: cfg.updatedByEmail,
    };
}
async function handleGetPublicUpiConfig(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified) {
        throw new PaymentServiceError('permission-denied', 'Verified email address required.');
    }
    const existing = await params.store.getUpiPaymentConfig();
    return sanitizePublicUpiConfig(existing);
}
async function handleSaveUpiPaymentConfig(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified || !params.caller.isAdmin) {
        await params.store.appendPaymentAuditLog({
            event: 'UPI_CONFIG_UNAUTHORIZED_ATTEMPT',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            detail: 'Blocked non-admin attempt to update Bank Account QR payment configuration.',
        });
        throw new PaymentServiceError('permission-denied', 'Only authorized administrators may configure UPI / bank payment settings.');
    }
    const enabled = params.input.enabled === true;
    const beneficiaryName = typeof params.input.beneficiaryName === 'string'
        ? params.input.beneficiaryName.trim().slice(0, 100)
        : '';
    const upiId = typeof params.input.upiId === 'string' ? params.input.upiId.trim().slice(0, 100) : '';
    const bankName = typeof params.input.bankName === 'string'
        ? params.input.bankName.trim().slice(0, 100)
        : '';
    const ifscCode = typeof params.input.ifscCode === 'string'
        ? params.input.ifscCode.trim().toUpperCase().slice(0, 11)
        : '';
    const customQrImageUrl = typeof params.input.customQrImageUrl === 'string'
        ? params.input.customQrImageUrl.trim()
        : '';
    const instructions = typeof params.input.instructions === 'string'
        ? params.input.instructions.trim().slice(0, 1000)
        : '';
    const rawMaskedOrFull = typeof params.input.accountNumber === 'string' && params.input.accountNumber.trim()
        ? params.input.accountNumber
        : params.input.accountNumberMasked;
    const accountNumberMasked = maskBankAccountNumber(rawMaskedOrFull);
    if (enabled) {
        if (beneficiaryName.length < 2) {
            throw new PaymentServiceError('invalid-argument', 'Beneficiary / Account Holder Name is required (at least 2 characters).');
        }
        if (!isValidUpiId(upiId)) {
            throw new PaymentServiceError('invalid-argument', 'Valid UPI ID (e.g. merchant@bank) is required when Bank QR payments are enabled.');
        }
        if (bankName.length < 2) {
            throw new PaymentServiceError('invalid-argument', 'Bank name is required.');
        }
    }
    else if (upiId && !isValidUpiId(upiId)) {
        throw new PaymentServiceError('invalid-argument', 'Provided UPI ID format is invalid.');
    }
    if (!isValidIfscCode(ifscCode)) {
        throw new PaymentServiceError('invalid-argument', 'IFSC code must be 11 characters (e.g. HDFC0001234).');
    }
    if (!isSafeQrImageUrl(customQrImageUrl)) {
        throw new PaymentServiceError('invalid-argument', 'QR image must be an https:// URL or base64 PNG/JPEG/WEBP image under 500 KB.');
    }
    const verificationMode = params.input.verificationMode === 'bank_api' ? 'bank_api' : 'manual_admin_reconciliation';
    const nextConfig = {
        configId: 'upiBank',
        enabled,
        beneficiaryName,
        upiId,
        bankName,
        accountNumberMasked,
        ifscCode,
        customQrImageUrl,
        instructions: instructions ||
            'Scan the UPI QR code or pay to the configured UPI ID with the exact payable amount, then submit your 12-digit UPI Transaction Reference (UTR). Orders remain UNDER REVIEW until verified.',
        verificationMode,
        updatedAt: Date.now(),
        updatedByUid: params.caller.uid,
        updatedByEmail: params.caller.email,
    };
    await params.store.saveUpiPaymentConfig(nextConfig);
    await params.store.appendPaymentAuditLog({
        event: 'UPI_CONFIG_UPDATED',
        actorUid: params.caller.uid,
        actorEmail: params.caller.email,
        outcome: 'SUCCESS',
        detail: `Updated Bank QR config (enabled=${enabled}, upiId=${upiId || 'unset'}, bank=${bankName || 'unset'})`,
    });
    return sanitizePublicUpiConfig(nextConfig);
}
async function handleCreateBankQrPaymentOrder(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified) {
        throw new PaymentServiceError('permission-denied', 'Verified email address required.');
    }
    const cfg = await params.store.getUpiPaymentConfig();
    const sanitizedCfg = sanitizePublicUpiConfig(cfg);
    if (!sanitizedCfg.enabled || !isValidUpiId(sanitizedCfg.upiId)) {
        throw new PaymentServiceError('failed-precondition', 'Bank Account UPI QR payments are currently disabled or not yet configured by an administrator.');
    }
    const rawOrderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
    const orderId = rawOrderId || `TB-${Date.now().toString(36).toUpperCase()}`;
    if (!isValidId(orderId)) {
        throw new PaymentServiceError('invalid-argument', 'Invalid orderId.');
    }
    const rawIdemp = typeof params.input.idempotencyKey === 'string' ? params.input.idempotencyKey.trim() : '';
    const idempotencyKey = rawIdemp || `upiqr_${orderId}`;
    if (!isValidId(idempotencyKey)) {
        throw new PaymentServiceError('invalid-argument', 'Invalid idempotencyKey.');
    }
    const totals = await calculateAuthoritativeOrderTotals(params.store, params.input.items);
    const tamperedRupeeCandidates = [params.input.expectedAmountRupees, params.input.total].filter((v) => v !== undefined && v !== null && v !== '');
    for (const cand of tamperedRupeeCandidates) {
        const num = Number(cand);
        if (!Number.isFinite(num) || Math.abs(Math.round(num * 100) - totals.amountPaise) > 1) {
            await params.store.appendPaymentAuditLog({
                event: 'UPI_QR_AMOUNT_TAMPER_BLOCKED',
                actorUid: params.caller.uid,
                actorEmail: params.caller.email,
                outcome: 'DENIED',
                orderId,
                detail: `Rejected mismatched amount (${String(cand)} vs ₹${totals.total}) for order ${orderId}`,
            });
            throw new PaymentServiceError('invalid-argument', 'Order amount mismatch detected. Authoritative backend pricing must match.');
        }
    }
    // Idempotency replay check
    const existingIdemp = await params.store.getIdempotencyRecord(params.caller.uid, idempotencyKey);
    if (existingIdemp) {
        const existingPayment = await params.store.getPayment(existingIdemp.paymentId);
        if (existingPayment &&
            existingPayment.customerUid === params.caller.uid &&
            existingPayment.paymentMethod === 'upi_qr' &&
            existingPayment.amount === totals.amountPaise &&
            (existingPayment.status === 'CREATED' ||
                existingPayment.status === 'PENDING' ||
                existingPayment.status === 'UNDER_REVIEW' ||
                existingPayment.status === 'VERIFIED')) {
            return {
                ...sanitizePaymentSummary(existingPayment),
                reused: true,
            };
        }
    }
    // Duplicate order-payment check
    const existingByOrder = await params.store.getPaymentByOrderId(orderId);
    if (existingByOrder) {
        if (existingByOrder.customerUid !== params.caller.uid) {
            throw new PaymentServiceError('permission-denied', 'This order belongs to another account.');
        }
        if (existingByOrder.status === 'VERIFIED' ||
            existingByOrder.status === 'PAID' ||
            existingByOrder.status === 'UNDER_REVIEW' ||
            existingByOrder.status === 'REFUND_PENDING' ||
            existingByOrder.status === 'REFUNDED') {
            throw new PaymentServiceError('already-exists', `Order ${orderId} already has a ${existingByOrder.status} payment.`);
        }
        if (existingByOrder.paymentMethod === 'upi_qr' &&
            (existingByOrder.status === 'CREATED' || existingByOrder.status === 'PENDING') &&
            existingByOrder.amount === totals.amountPaise) {
            return {
                ...sanitizePaymentSummary(existingByOrder),
                reused: true,
            };
        }
    }
    const now = Date.now();
    const paymentId = `PAYQR-${now.toString(36).toUpperCase()}-${node_crypto_1.default.randomBytes(3).toString('hex').toUpperCase()}`;
    const upiIntentUri = buildNpciUpiIntentUri({
        upiId: sanitizedCfg.upiId,
        beneficiaryName: sanitizedCfg.beneficiaryName,
        amountRupees: totals.total,
        orderId,
    });
    const beneficiary = {
        beneficiaryName: sanitizedCfg.beneficiaryName,
        upiId: sanitizedCfg.upiId,
        bankName: sanitizedCfg.bankName,
        accountNumberMasked: sanitizedCfg.accountNumberMasked,
        ifscCode: sanitizedCfg.ifscCode,
        customQrImageUrl: sanitizedCfg.customQrImageUrl,
        instructions: sanitizedCfg.instructions,
    };
    const initialRecord = {
        paymentId,
        orderId,
        customerUid: params.caller.uid,
        paymentMethod: 'upi_qr',
        razorpayOrderId: '',
        razorpayPaymentId: '',
        transactionReference: '',
        upiIntentUri,
        beneficiary,
        verificationMethod: 'manual_admin_reconciliation',
        amount: totals.amountPaise,
        amountRupees: totals.total,
        subtotal: totals.subtotal,
        exciseTax: totals.exciseTax,
        deliveryFee: totals.deliveryFee,
        currency: 'INR',
        status: 'CREATED',
        items: totals.items,
        idempotencyKey,
        createdAt: now,
        updatedAt: now,
    };
    await params.store.savePayment(initialRecord);
    await params.store.saveIdempotencyRecord({
        idempotencyKey,
        customerUid: params.caller.uid,
        paymentId,
        orderId,
        razorpayOrderId: '',
        amount: totals.amountPaise,
        createdAt: now,
    });
    const pendingRecord = await params.store.updatePayment(paymentId, {
        status: 'PENDING',
        updatedAt: Date.now(),
    });
    const meta = params.input.orderMetadata || {};
    await params.store.updateOrderPaymentMetadata({
        orderId,
        customerUid: params.caller.uid,
        paymentId,
        razorpayOrderId: '',
        paymentStatus: 'PENDING',
        total: totals.total,
        items: totals.items,
        orderMetadata: {
            customerName: typeof meta.customerName === 'string' ? meta.customerName.slice(0, 80) : undefined,
            receiverPhone: typeof meta.receiverPhone === 'string' ? meta.receiverPhone.slice(0, 20) : undefined,
            deliveryAddress: typeof meta.deliveryAddress === 'string' ? meta.deliveryAddress.slice(0, 260) : undefined,
            deliveryInstructions: typeof meta.deliveryInstructions === 'string'
                ? meta.deliveryInstructions.slice(0, 200)
                : undefined,
        },
    });
    await params.store.appendPaymentAuditLog({
        event: 'UPI_QR_PAYMENT_CREATED',
        actorUid: params.caller.uid,
        actorEmail: params.caller.email,
        outcome: 'SUCCESS',
        paymentId,
        orderId,
        detail: `Created Bank QR payment ${paymentId} (₹${totals.total}) to ${sanitizedCfg.upiId}`,
    });
    return {
        ...sanitizePaymentSummary(pendingRecord),
        reused: false,
    };
}
async function handleSubmitUpiTransactionReference(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified) {
        throw new PaymentServiceError('permission-denied', 'Verified email address required.');
    }
    const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
    const orderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
    if (!isValidId(paymentId) || !isValidId(orderId)) {
        throw new PaymentServiceError('invalid-argument', 'Valid paymentId and orderId are required.');
    }
    const normalizedRef = normalizeTransactionReference(params.input.transactionReference);
    const supportingNote = typeof params.input.supportingNote === 'string'
        ? params.input.supportingNote.trim().slice(0, 300)
        : '';
    const payment = await params.store.getPayment(paymentId);
    if (!payment) {
        throw new PaymentServiceError('not-found', 'Payment record not found.');
    }
    if (payment.customerUid !== params.caller.uid) {
        await params.store.appendPaymentAuditLog({
            event: 'UPI_REF_SUBMIT_IDOR_BLOCKED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            paymentId,
            orderId,
            detail: `Blocked cross-account reference submission on payment ${paymentId}`,
        });
        throw new PaymentServiceError('permission-denied', 'You are not authorized to submit references for this payment.');
    }
    if (payment.orderId !== orderId) {
        await params.store.appendPaymentAuditLog({
            event: 'UPI_REF_ORDER_MISMATCH_BLOCKED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            paymentId,
            orderId,
            detail: `Rejected reference submission: payment ${paymentId} belongs to ${payment.orderId}, not ${orderId}`,
        });
        throw new PaymentServiceError('invalid-argument', 'Payment record does not match the specified order.');
    }
    if (payment.status === 'VERIFIED' || payment.status === 'PAID') {
        throw new PaymentServiceError('failed-precondition', 'This payment is already verified and cannot be modified.');
    }
    if (payment.status === 'REJECTED' ||
        payment.status === 'REFUND_PENDING' ||
        payment.status === 'REFUNDED') {
        throw new PaymentServiceError('failed-precondition', `Cannot submit transaction reference when payment status is ${payment.status}.`);
    }
    // Idempotent resubmission of same UTR on the same payment
    if (payment.status === 'UNDER_REVIEW' &&
        payment.transactionReference === normalizedRef) {
        return {
            ...sanitizePaymentSummary(payment),
            alreadySubmitted: true,
            requiresManualReconciliation: true,
        };
    }
    // Enforce global uniqueness across all orders/payments for this UTR
    const existingByRef = await params.store.getPaymentByTxnRef(normalizedRef);
    if (existingByRef && existingByRef.paymentId !== payment.paymentId) {
        await params.store.appendPaymentAuditLog({
            event: 'UPI_DUPLICATE_TXN_REF_BLOCKED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            paymentId,
            orderId,
            detail: `Blocked duplicate transaction reference ${normalizedRef} already linked to order ${existingByRef.orderId}`,
        });
        throw new PaymentServiceError('already-exists', 'This UPI transaction reference (UTR) has already been used for another order.');
    }
    const now = Date.now();
    const claimRes = await params.store.claimTransactionReference({
        transactionReference: normalizedRef,
        paymentId: payment.paymentId,
        orderId: payment.orderId,
        customerUid: params.caller.uid,
        submittedAt: now,
    });
    if (!claimRes.claimed && claimRes.existing && claimRes.existing.paymentId !== payment.paymentId) {
        await params.store.appendPaymentAuditLog({
            event: 'UPI_DUPLICATE_TXN_REF_RACE_BLOCKED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            paymentId,
            orderId,
            detail: `Blocked concurrent duplicate UTR ${normalizedRef} already claimed by ${claimRes.existing.orderId}`,
        });
        throw new PaymentServiceError('already-exists', 'This UPI transaction reference (UTR) has already been submitted for another order.');
    }
    // Check if an authoritative bank API integration is configured; by default returns manual reconciliation
    const bankAdapter = params.bankVerificationAdapter || createDefaultBankVerificationAdapter();
    const bankCheck = await bankAdapter.verifyTransaction({
        transactionReference: normalizedRef,
        expectedAmountPaise: payment.amount,
        expectedBeneficiaryUpiId: payment.beneficiary?.upiId || '',
        orderId: payment.orderId,
        createdAt: payment.createdAt,
    });
    // If a real bank API verified EVERY field (status + exact amount + beneficiary + timestamp >= createdAt)
    if (bankCheck.mode === 'bank_api' && bankCheck.verified) {
        const amountMatches = bankCheck.bankMatchedAmountPaise === payment.amount;
        const beneficiaryMatches = String(bankCheck.bankBeneficiaryUpiId || '').trim().toLowerCase() ===
            String(payment.beneficiary?.upiId || '').trim().toLowerCase();
        const timestampMatches = typeof bankCheck.bankTxnTimestamp === 'number' &&
            bankCheck.bankTxnTimestamp >= payment.createdAt - 5 * 60 * 1000;
        if (!amountMatches || !beneficiaryMatches || !timestampMatches) {
            const mismatchReasons = [
                !amountMatches
                    ? `amount mismatch (expected ${payment.amount} paise, got ${String(bankCheck.bankMatchedAmountPaise)})`
                    : null,
                !beneficiaryMatches ? 'beneficiary UPI mismatch' : null,
                !timestampMatches ? 'transaction timestamp predates order' : null,
            ]
                .filter(Boolean)
                .join('; ');
            const rejectedTransition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'UNDER_REVIEW'], {
                status: 'REJECTED',
                transactionReference: normalizedRef,
                supportingNote: supportingNote || undefined,
                verificationMethod: 'bank_api',
                rejectedReason: `Bank API verification rejected: ${mismatchReasons}.`,
                submittedAt: payment.submittedAt || now,
                rejectedAt: now,
                updatedAt: now,
            });
            const updated = rejectedTransition.record || payment;
            await params.store.updateOrderPaymentMetadata({
                orderId: updated.orderId,
                customerUid: updated.customerUid,
                paymentId: updated.paymentId,
                razorpayOrderId: '',
                paymentStatus: 'REJECTED',
                total: updated.amountRupees,
                items: updated.items,
            });
            await params.store.appendPaymentAuditLog({
                event: 'UPI_BANK_API_MISMATCH_REJECTED',
                actorUid: params.caller.uid,
                actorEmail: params.caller.email,
                outcome: 'DENIED',
                paymentId: updated.paymentId,
                orderId: updated.orderId,
                detail: `Bank API rejected ${normalizedRef}: ${mismatchReasons}`,
            });
            throw new PaymentServiceError('failed-precondition', `Bank verification failed due to transaction mismatch: ${mismatchReasons}.`);
        }
        const verifiedTransition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'UNDER_REVIEW'], {
            status: 'VERIFIED',
            transactionReference: normalizedRef,
            supportingNote: supportingNote || undefined,
            verificationMethod: 'bank_api',
            verifiedBy: 'bank_api',
            submittedAt: payment.submittedAt || now,
            verifiedAt: now,
            updatedAt: now,
        });
        const updated = verifiedTransition.record || payment;
        await params.store.updateOrderPaymentMetadata({
            orderId: updated.orderId,
            customerUid: updated.customerUid,
            paymentId: updated.paymentId,
            razorpayOrderId: '',
            paymentStatus: 'VERIFIED',
            total: updated.amountRupees,
            items: updated.items,
        });
        await params.store.appendPaymentAuditLog({
            event: 'UPI_BANK_API_VERIFIED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'SUCCESS',
            paymentId: updated.paymentId,
            orderId: updated.orderId,
            detail: `Bank API verified UTR ${normalizedRef} for ₹${updated.amountRupees}`,
        });
        return {
            ...sanitizePaymentSummary(updated),
            alreadySubmitted: false,
            requiresManualReconciliation: false,
        };
    }
    // Standard path: remains UNDER_REVIEW until independently verified by administrator reconciliation
    const reviewTransition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'UNDER_REVIEW'], {
        status: 'UNDER_REVIEW',
        transactionReference: normalizedRef,
        supportingNote: supportingNote || undefined,
        verificationMethod: 'manual_admin_reconciliation',
        submittedAt: payment.submittedAt || now,
        updatedAt: now,
    });
    const updated = reviewTransition.record || payment;
    await params.store.updateOrderPaymentMetadata({
        orderId: updated.orderId,
        customerUid: updated.customerUid,
        paymentId: updated.paymentId,
        razorpayOrderId: '',
        paymentStatus: 'UNDER_REVIEW',
        total: updated.amountRupees,
        items: updated.items,
    });
    await params.store.appendPaymentAuditLog({
        event: 'UPI_TXN_REFERENCE_SUBMITTED',
        actorUid: params.caller.uid,
        actorEmail: params.caller.email,
        outcome: 'SUCCESS',
        paymentId: updated.paymentId,
        orderId: updated.orderId,
        detail: `Customer submitted UTR ${normalizedRef} for order ${updated.orderId} (status=UNDER_REVIEW)`,
    });
    return {
        ...sanitizePaymentSummary(updated),
        alreadySubmitted: false,
        requiresManualReconciliation: true,
    };
}
async function handleAdminVerifyBankQrPayment(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified || !params.caller.isAdmin) {
        await params.store.appendPaymentAuditLog({
            event: 'ADMIN_VERIFY_UNAUTHORIZED_ATTEMPT',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            detail: 'Blocked non-admin attempt to verify or reject a Bank QR payment.',
        });
        throw new PaymentServiceError('permission-denied', 'Only authorized administrators may verify or reject bank payments.');
    }
    const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
    const decision = params.input.decision === 'reject' ? 'reject' : params.input.decision === 'approve' ? 'approve' : '';
    if (!isValidId(paymentId) || !decision) {
        throw new PaymentServiceError('invalid-argument', 'Valid paymentId and decision ("approve" or "reject") are required.');
    }
    const payment = await params.store.getPayment(paymentId);
    if (!payment) {
        throw new PaymentServiceError('not-found', 'Payment record not found.');
    }
    if (payment.status === 'VERIFIED' || payment.status === 'PAID') {
        await params.store.appendPaymentAuditLog({
            event: 'ADMIN_MODIFY_VERIFIED_BLOCKED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'DENIED',
            paymentId: payment.paymentId,
            orderId: payment.orderId,
            detail: `Blocked attempt to alter already ${payment.status} payment ${payment.paymentId}`,
        });
        throw new PaymentServiceError('failed-precondition', 'Already verified payments cannot be altered.');
    }
    if (payment.status === 'REJECTED' ||
        payment.status === 'REFUND_PENDING' ||
        payment.status === 'REFUNDED') {
        throw new PaymentServiceError('failed-precondition', `Payment ${payment.paymentId} is already in terminal/refund status (${payment.status}).`);
    }
    const notes = typeof params.input.reconciliationNotes === 'string'
        ? params.input.reconciliationNotes.trim().slice(0, 500)
        : '';
    const now = Date.now();
    if (decision === 'reject') {
        const rejectionReason = typeof params.input.rejectionReason === 'string'
            ? params.input.rejectionReason.trim().slice(0, 300)
            : '';
        if (rejectionReason.length < 3) {
            throw new PaymentServiceError('invalid-argument', 'A clear rejection reason (at least 3 characters) is required when rejecting a payment.');
        }
        const rejectedTransition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'UNDER_REVIEW'], {
            status: 'REJECTED',
            rejectedReason: rejectionReason,
            reconciliationNotes: notes || undefined,
            verificationMethod: 'manual_admin_reconciliation',
            verifiedBy: params.caller.email || params.caller.uid,
            rejectedAt: now,
            updatedAt: now,
        });
        if (!rejectedTransition.updated || !rejectedTransition.record) {
            throw new PaymentServiceError('failed-precondition', 'Payment could not be rejected because its state changed concurrently.');
        }
        await params.store.updateOrderPaymentMetadata({
            orderId: rejectedTransition.record.orderId,
            customerUid: rejectedTransition.record.customerUid,
            paymentId: rejectedTransition.record.paymentId,
            razorpayOrderId: rejectedTransition.record.razorpayOrderId || '',
            paymentStatus: 'REJECTED',
            total: rejectedTransition.record.amountRupees,
            items: rejectedTransition.record.items,
        });
        await params.store.appendPaymentAuditLog({
            event: 'ADMIN_PAYMENT_REJECTED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'SUCCESS',
            paymentId: rejectedTransition.record.paymentId,
            orderId: rejectedTransition.record.orderId,
            detail: `Admin rejected payment ${rejectedTransition.record.paymentId} (reason: ${rejectionReason})`,
        });
        return sanitizePaymentSummary(rejectedTransition.record);
    }
    // Approve decision: require verified transaction reference and exact amount reconciliation
    const providedRef = typeof params.input.transactionReference === 'string' && params.input.transactionReference.trim()
        ? normalizeTransactionReference(params.input.transactionReference)
        : payment.transactionReference || '';
    if (!providedRef) {
        throw new PaymentServiceError('invalid-argument', 'Cannot approve payment without a submitted or bank-matched UPI transaction reference (UTR).');
    }
    if (!payment.transactionReference) {
        const claimRes = await params.store.claimTransactionReference({
            transactionReference: providedRef,
            paymentId: payment.paymentId,
            orderId: payment.orderId,
            customerUid: payment.customerUid,
            submittedAt: now,
        });
        if (!claimRes.claimed && claimRes.existing && claimRes.existing.paymentId !== payment.paymentId) {
            throw new PaymentServiceError('already-exists', `UTR ${providedRef} is already linked to another payment (${claimRes.existing.orderId}).`);
        }
    }
    if (params.input.verifiedAmountRupees !== undefined &&
        params.input.verifiedAmountRupees !== null &&
        params.input.verifiedAmountRupees !== '') {
        const bankAmountNum = Number(params.input.verifiedAmountRupees);
        if (!Number.isFinite(bankAmountNum) ||
            Math.abs(Math.round(bankAmountNum * 100) - payment.amount) > 1) {
            await params.store.appendPaymentAuditLog({
                event: 'ADMIN_AMOUNT_MISMATCH_BLOCKED',
                actorUid: params.caller.uid,
                actorEmail: params.caller.email,
                outcome: 'DENIED',
                paymentId: payment.paymentId,
                orderId: payment.orderId,
                detail: `Blocked approval of ${payment.paymentId}: bank amount ${String(params.input.verifiedAmountRupees)} != order ₹${payment.amountRupees}`,
            });
            throw new PaymentServiceError('invalid-argument', `Bank statement amount (₹${String(params.input.verifiedAmountRupees)}) does not match expected order total (₹${payment.amountRupees.toFixed(2)}).`);
        }
    }
    const verifiedTransition = await params.store.transitionPaymentStatus(payment.paymentId, ['CREATED', 'PENDING', 'UNDER_REVIEW'], {
        status: 'VERIFIED',
        transactionReference: providedRef,
        reconciliationNotes: notes || undefined,
        verificationMethod: 'manual_admin_reconciliation',
        verifiedBy: params.caller.email || params.caller.uid,
        submittedAt: payment.submittedAt || now,
        verifiedAt: now,
        updatedAt: now,
    });
    if (!verifiedTransition.updated || !verifiedTransition.record) {
        throw new PaymentServiceError('failed-precondition', 'Payment verification aborted because status changed concurrently.');
    }
    await params.store.updateOrderPaymentMetadata({
        orderId: verifiedTransition.record.orderId,
        customerUid: verifiedTransition.record.customerUid,
        paymentId: verifiedTransition.record.paymentId,
        razorpayOrderId: verifiedTransition.record.razorpayOrderId || '',
        paymentStatus: 'VERIFIED',
        total: verifiedTransition.record.amountRupees,
        items: verifiedTransition.record.items,
    });
    await params.store.appendPaymentAuditLog({
        event: 'ADMIN_PAYMENT_VERIFIED',
        actorUid: params.caller.uid,
        actorEmail: params.caller.email,
        outcome: 'SUCCESS',
        paymentId: verifiedTransition.record.paymentId,
        orderId: verifiedTransition.record.orderId,
        detail: `Admin verified payment ${verifiedTransition.record.paymentId} (UTR ${providedRef}, ₹${verifiedTransition.record.amountRupees.toFixed(2)})`,
    });
    return sanitizePaymentSummary(verifiedTransition.record);
}
async function handleAdminRefundBankQrPayment(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified || !params.caller.isAdmin) {
        throw new PaymentServiceError('permission-denied', 'Only authorized administrators may manage bank transfer refunds.');
    }
    const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
    const action = params.input.action === 'complete' ? 'complete' : 'initiate';
    if (!isValidId(paymentId)) {
        throw new PaymentServiceError('invalid-argument', 'Valid paymentId is required.');
    }
    const payment = await params.store.getPayment(paymentId);
    if (!payment) {
        throw new PaymentServiceError('not-found', 'Payment record not found.');
    }
    const now = Date.now();
    const refundRef = typeof params.input.refundId === 'string' && params.input.refundId.trim()
        ? params.input.refundId.trim().slice(0, 64)
        : payment.refundId || `BANKREF-${now.toString(36).toUpperCase()}`;
    const notes = typeof params.input.reason === 'string' && params.input.reason.trim()
        ? params.input.reason.trim().slice(0, 300)
        : payment.reconciliationNotes || 'Administrator bank refund';
    if (action === 'initiate') {
        const res = await params.store.transitionPaymentStatus(paymentId, ['VERIFIED'], {
            status: 'REFUND_PENDING',
            refundId: refundRef,
            reconciliationNotes: notes,
            updatedAt: now,
        });
        if (!res.updated || !res.record) {
            throw new PaymentServiceError('failed-precondition', `Refund initiation requires VERIFIED status (current: ${payment.status}).`);
        }
        await params.store.updateOrderPaymentMetadata({
            orderId: res.record.orderId,
            customerUid: res.record.customerUid,
            paymentId: res.record.paymentId,
            razorpayOrderId: res.record.razorpayOrderId || '',
            paymentStatus: 'REFUND_PENDING',
            total: res.record.amountRupees,
            items: res.record.items,
        });
        await params.store.appendPaymentAuditLog({
            event: 'ADMIN_BANK_REFUND_INITIATED',
            actorUid: params.caller.uid,
            actorEmail: params.caller.email,
            outcome: 'SUCCESS',
            paymentId: res.record.paymentId,
            orderId: res.record.orderId,
            detail: `Marked ${res.record.paymentId} REFUND_PENDING (ref ${refundRef})`,
        });
        return sanitizePaymentSummary(res.record);
    }
    const completed = await params.store.transitionPaymentStatus(paymentId, ['VERIFIED', 'REFUND_PENDING'], {
        status: 'REFUNDED',
        refundId: refundRef,
        reconciliationNotes: notes,
        refundedAt: now,
        updatedAt: now,
    });
    if (!completed.updated || !completed.record) {
        throw new PaymentServiceError('failed-precondition', `Cannot complete refund from current status (${payment.status}).`);
    }
    await params.store.updateOrderPaymentMetadata({
        orderId: completed.record.orderId,
        customerUid: completed.record.customerUid,
        paymentId: completed.record.paymentId,
        razorpayOrderId: completed.record.razorpayOrderId || '',
        paymentStatus: 'REFUNDED',
        total: completed.record.amountRupees,
        items: completed.record.items,
    });
    await params.store.appendPaymentAuditLog({
        event: 'ADMIN_BANK_REFUND_COMPLETED',
        actorUid: params.caller.uid,
        actorEmail: params.caller.email,
        outcome: 'SUCCESS',
        paymentId: completed.record.paymentId,
        orderId: completed.record.orderId,
        detail: `Marked ${completed.record.paymentId} REFUNDED (ref ${refundRef})`,
    });
    return sanitizePaymentSummary(completed.record);
}
async function handleAdminListPaymentsAndLogs(params) {
    if (!params.caller.uid) {
        throw new PaymentServiceError('unauthenticated', 'Authentication required.');
    }
    if (!params.caller.emailVerified || !params.caller.isAdmin) {
        throw new PaymentServiceError('permission-denied', 'Only authorized administrators may inspect payment reconciliation queues.');
    }
    const [config, payments, auditLogs] = await Promise.all([
        params.store.getUpiPaymentConfig(),
        params.store.listAllPayments(200),
        params.store.listPaymentAuditLogs(200),
    ]);
    return {
        config: sanitizePublicUpiConfig(config),
        payments: payments.map(sanitizePaymentSummary),
        auditLogs,
    };
}
//# sourceMappingURL=payments.js.map