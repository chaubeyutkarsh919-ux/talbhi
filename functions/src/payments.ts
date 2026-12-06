import crypto from 'node:crypto';

export type PaymentStatus =
  | 'CREATED'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export interface OrderItemInput {
  productId: string;
  quantity: number;
  // Client may omit or attempt to tamper with price; server never trusts it
  unitPrice?: unknown;
  price?: unknown;
}

export interface AuthoritativeProduct {
  id: string;
  name: string;
  price: number;
  isActive?: boolean;
  stockCount?: number;
}

export interface PaymentLineItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface PaymentRecord {
  paymentId: string;
  orderId: string;
  customerUid: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amount: number; // integer paise
  amountRupees: number;
  subtotal: number;
  exciseTax: number;
  deliveryFee: number;
  currency: 'INR';
  status: PaymentStatus;
  items: PaymentLineItem[];
  idempotencyKey: string;
  refundId?: string;
  failureReason?: string;
  createdAt: number;
  updatedAt: number;
  verifiedAt?: number;
  refundedAt?: number;
}

export interface IdempotencyRecord {
  idempotencyKey: string;
  customerUid: string;
  paymentId: string;
  orderId: string;
  razorpayOrderId: string;
  amount: number;
  createdAt: number;
}

export interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string;
}

export interface RazorpayRefundResponse {
  id: string;
  payment_id?: string;
  amount: number;
  status: string;
}

export interface RazorpayGatewayClient {
  createOrder(params: {
    amount: number;
    currency: 'INR';
    receipt: string;
    notes: Record<string, string>;
  }): Promise<RazorpayOrderResponse>;
  createRefund(params: {
    razorpayPaymentId: string;
    amount: number;
    notes: Record<string, string>;
    speed?: 'normal' | 'optimum';
  }): Promise<RazorpayRefundResponse>;
}

export interface PaymentStoreAdapter {
  getProduct(productId: string): Promise<AuthoritativeProduct | null>;
  getPayment(paymentId: string): Promise<PaymentRecord | null>;
  getPaymentByOrderId(orderId: string): Promise<PaymentRecord | null>;
  getPaymentByRazorpayOrderId(razorpayOrderId: string): Promise<PaymentRecord | null>;
  savePayment(record: PaymentRecord): Promise<void>;
  updatePayment(paymentId: string, patch: Partial<PaymentRecord>): Promise<PaymentRecord>;
  transitionPaymentStatus(
    paymentId: string,
    allowedFrom: PaymentStatus[],
    patch: Partial<PaymentRecord> & { status: PaymentStatus }
  ): Promise<{ updated: boolean; record: PaymentRecord | null }>;
  getIdempotencyRecord(customerUid: string, idempotencyKey: string): Promise<IdempotencyRecord | null>;
  saveIdempotencyRecord(record: IdempotencyRecord): Promise<void>;
  updateOrderPaymentMetadata(params: {
    orderId: string;
    customerUid: string;
    paymentId: string;
    razorpayOrderId: string;
    paymentStatus: PaymentStatus;
    total: number;
    items: PaymentLineItem[];
    orderMetadata?: {
      customerName?: string;
      receiverPhone?: string;
      deliveryAddress?: string;
      deliveryInstructions?: string;
    };
  }): Promise<void>;
  claimWebhookEvent(eventKey: string): Promise<boolean>;
  appendPaymentAuditLog(entry: {
    event: string;
    actorUid: string;
    outcome: 'SUCCESS' | 'DENIED';
    detail: string;
  }): Promise<void>;
}

export type PaymentErrorCode =
  | 'unauthenticated'
  | 'permission-denied'
  | 'invalid-argument'
  | 'not-found'
  | 'failed-precondition'
  | 'already-exists'
  | 'internal';

export class PaymentServiceError extends Error {
  readonly code: PaymentErrorCode;

  constructor(code: PaymentErrorCode, message: string) {
    super(message);
    this.name = 'PaymentServiceError';
    this.code = code;
  }
}

export const DEFAULT_AUTHORITATIVE_PRODUCTS: Record<string, AuthoritativeProduct> = {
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

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID_RE.test(value.trim());
}

export function sanitizeWebhookEventKey(rawKey: string): string {
  return rawKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function computeHmacSha256Hex(payload: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  const cleanA = aHex.trim().toLowerCase();
  const cleanB = bHex.trim().toLowerCase();
  if (!cleanA || !cleanB || cleanA.length !== cleanB.length) return false;
  if (!/^[0-9a-f]+$/.test(cleanA) || !/^[0-9a-f]+$/.test(cleanB)) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(cleanA, 'hex'), Buffer.from(cleanB, 'hex'));
  } catch {
    return false;
  }
}

export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  keySecret: string;
}): boolean {
  if (
    !params.razorpayOrderId ||
    !params.razorpayPaymentId ||
    !params.razorpaySignature ||
    !params.keySecret
  ) {
    return false;
  }
  const expected = computeHmacSha256Hex(
    `${params.razorpayOrderId}|${params.razorpayPaymentId}`,
    params.keySecret
  );
  return timingSafeHexEquals(expected, params.razorpaySignature);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string | Buffer;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!params.rawBody || !params.signature || !params.webhookSecret) {
    return false;
  }
  const expected = computeHmacSha256Hex(params.rawBody, params.webhookSecret);
  return timingSafeHexEquals(expected, params.signature);
}

export function createHttpRazorpayClient(params: {
  keyId: string;
  keySecret: string;
  baseUrl?: string;
}): RazorpayGatewayClient {
  const baseUrl = (params.baseUrl || 'https://api.razorpay.com/v1').replace(/\/+$/, '');
  const authToken = Buffer.from(`${params.keyId}:${params.keySecret}`).toString('base64');

  async function requestJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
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
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errDesc =
          (json.error as { description?: string } | undefined)?.description ||
          `Razorpay API request failed (HTTP ${res.status}).`;
        throw new PaymentServiceError('failed-precondition', errDesc);
      }
      return json as T;
    } catch (err) {
      if (err instanceof PaymentServiceError) throw err;
      throw new PaymentServiceError(
        'internal',
        err instanceof Error ? err.message : 'Unable to reach Razorpay payment gateway.'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    createOrder({ amount, currency, receipt, notes }) {
      return requestJson<RazorpayOrderResponse>('/orders', {
        amount,
        currency,
        receipt,
        notes,
      });
    },
    createRefund({ razorpayPaymentId, amount, notes, speed }) {
      return requestJson<RazorpayRefundResponse>(
        `/payments/${encodeURIComponent(razorpayPaymentId)}/refund`,
        {
          amount,
          speed: speed || 'normal',
          notes,
        }
      );
    },
  };
}

export interface AuthoritativeTotals {
  items: PaymentLineItem[];
  subtotal: number;
  exciseTax: number;
  deliveryFee: number;
  total: number;
  amountPaise: number;
}

export async function calculateAuthoritativeOrderTotals(
  store: Pick<PaymentStoreAdapter, 'getProduct'>,
  rawItems: unknown
): Promise<AuthoritativeTotals> {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 10) {
    throw new PaymentServiceError(
      'invalid-argument',
      'Order must contain between 1 and 10 valid items.'
    );
  }

  const mergedById = new Map<string, number>();
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') {
      throw new PaymentServiceError('invalid-argument', 'Malformed order item.');
    }
    const obj = entry as Record<string, unknown>;
    const productId = typeof obj.productId === 'string' ? obj.productId.trim() : '';
    const quantity = Number(obj.quantity);
    if (!isValidId(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new PaymentServiceError(
        'invalid-argument',
        'Each item requires a valid productId and integer quantity (1–10).'
      );
    }
    const prevQty = mergedById.get(productId) || 0;
    const nextQty = prevQty + quantity;
    if (nextQty > 10) {
      throw new PaymentServiceError(
        'invalid-argument',
        `Maximum 10 units allowed per item (${productId}).`
      );
    }
    mergedById.set(productId, nextQty);
  }

  const lineItems: PaymentLineItem[] = [];
  let rawSubtotal = 0;

  for (const [productId, quantity] of mergedById.entries()) {
    const dbProduct = await store.getProduct(productId);
    const baseProduct = DEFAULT_AUTHORITATIVE_PRODUCTS[productId];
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
      throw new PaymentServiceError(
        'invalid-argument',
        `Product "${productId}" is unavailable or inactive.`
      );
    }
    if (!Number.isFinite(resolved.price) || resolved.price <= 0) {
      throw new PaymentServiceError(
        'failed-precondition',
        `Authoritative price is missing for "${productId}".`
      );
    }
    if (typeof resolved.stockCount === 'number' && resolved.stockCount < quantity) {
      throw new PaymentServiceError(
        'failed-precondition',
        `Insufficient stock for ${resolved.name} (${resolved.stockCount} available).`
      );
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

export function sanitizePaymentSummary(record: PaymentRecord) {
  return {
    paymentId: record.paymentId,
    orderId: record.orderId,
    razorpayOrderId: record.razorpayOrderId,
    razorpayPaymentId: record.razorpayPaymentId || '',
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
    verifiedAt: record.verifiedAt || null,
    refundedAt: record.refundedAt || null,
  };
}

export async function handleCreatePaymentOrder(params: {
  caller: { uid: string; email: string; name?: string; emailVerified: boolean };
  input: {
    orderId?: unknown;
    items?: unknown;
    idempotencyKey?: unknown;
    expectedAmountRupees?: unknown;
    expectedAmountPaise?: unknown;
    amount?: unknown;
    total?: unknown;
    orderMetadata?: {
      customerName?: unknown;
      receiverPhone?: unknown;
      deliveryAddress?: unknown;
      deliveryInstructions?: unknown;
    };
  };
  keyId: string;
  store: PaymentStoreAdapter;
  gateway: RazorpayGatewayClient;
}) {
  if (!params.caller.uid) {
    throw new PaymentServiceError('unauthenticated', 'Authentication required.');
  }
  if (!params.caller.emailVerified) {
    throw new PaymentServiceError('permission-denied', 'Verified email address required.');
  }
  if (!params.keyId) {
    throw new PaymentServiceError(
      'failed-precondition',
      'Razorpay Key ID is not configured on the server.'
    );
  }

  const rawOrderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
  const orderId = rawOrderId || `TB-${Date.now().toString(36).toUpperCase()}`;
  if (!isValidId(orderId)) {
    throw new PaymentServiceError('invalid-argument', 'Invalid orderId.');
  }

  const rawIdemp =
    typeof params.input.idempotencyKey === 'string' ? params.input.idempotencyKey.trim() : '';
  const idempotencyKey = rawIdemp || `order_${orderId}`;
  if (!isValidId(idempotencyKey)) {
    throw new PaymentServiceError('invalid-argument', 'Invalid idempotencyKey.');
  }

  const totals = await calculateAuthoritativeOrderTotals(params.store, params.input.items);

  // Reject explicit frontend amount tampering if client sends mismatched total/amount
  const tamperedPaiseCandidates = [params.input.expectedAmountPaise, params.input.amount].filter(
    (v) => v !== undefined && v !== null && v !== ''
  );
  for (const cand of tamperedPaiseCandidates) {
    const num = Number(cand);
    if (!Number.isFinite(num) || Math.abs(num - totals.amountPaise) > 1) {
      await params.store.appendPaymentAuditLog({
        event: 'PAYMENT_AMOUNT_TAMPER_BLOCKED',
        actorUid: params.caller.uid,
        outcome: 'DENIED',
        detail: `Rejected tampered paise amount (${String(cand)} vs ${totals.amountPaise}) for order ${orderId}`,
      });
      throw new PaymentServiceError(
        'invalid-argument',
        'Order amount mismatch detected. Authoritative server pricing must match.'
      );
    }
  }

  const tamperedRupeeCandidates = [params.input.expectedAmountRupees, params.input.total].filter(
    (v) => v !== undefined && v !== null && v !== ''
  );
  for (const cand of tamperedRupeeCandidates) {
    const num = Number(cand);
    if (!Number.isFinite(num) || Math.abs(Math.round(num * 100) - totals.amountPaise) > 1) {
      await params.store.appendPaymentAuditLog({
        event: 'PAYMENT_AMOUNT_TAMPER_BLOCKED',
        actorUid: params.caller.uid,
        outcome: 'DENIED',
        detail: `Rejected tampered rupee total (${String(cand)} vs ${totals.total}) for order ${orderId}`,
      });
      throw new PaymentServiceError(
        'invalid-argument',
        'Order total mismatch detected. Authoritative server pricing must match.'
      );
    }
  }

  // Idempotency check: reuse active/completed payment for the same customer + idempotencyKey
  const existingIdemp = await params.store.getIdempotencyRecord(
    params.caller.uid,
    idempotencyKey
  );
  if (existingIdemp) {
    const existingPayment = await params.store.getPayment(existingIdemp.paymentId);
    if (
      existingPayment &&
      existingPayment.customerUid === params.caller.uid &&
      existingPayment.amount === totals.amountPaise &&
      (existingPayment.status === 'PENDING' ||
        existingPayment.status === 'CREATED' ||
        existingPayment.status === 'PAID')
    ) {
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
      throw new PaymentServiceError(
        'permission-denied',
        'This order belongs to another account.'
      );
    }
    if (
      existingByOrder.status === 'PAID' ||
      existingByOrder.status === 'REFUND_PENDING' ||
      existingByOrder.status === 'REFUNDED'
    ) {
      throw new PaymentServiceError(
        'already-exists',
        `Order ${orderId} is already ${existingByOrder.status}.`
      );
    }
    if (
      existingByOrder.status === 'PENDING' &&
      existingByOrder.amount === totals.amountPaise &&
      existingByOrder.razorpayOrderId
    ) {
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
  const paymentId = `PAY-${now.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const initialRecord: PaymentRecord = {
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

  let rzpOrder: RazorpayOrderResponse;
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
  } catch (err) {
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
  const orderMetadata =
    rawMeta && typeof rawMeta === 'object'
      ? {
          customerName:
            typeof rawMeta.customerName === 'string'
              ? rawMeta.customerName.trim().slice(0, 80)
              : undefined,
          receiverPhone:
            typeof rawMeta.receiverPhone === 'string'
              ? rawMeta.receiverPhone.trim().slice(0, 20)
              : undefined,
          deliveryAddress:
            typeof rawMeta.deliveryAddress === 'string'
              ? rawMeta.deliveryAddress.trim().slice(0, 260)
              : undefined,
          deliveryInstructions:
            typeof rawMeta.deliveryInstructions === 'string'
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

export async function handleVerifyPayment(params: {
  caller: { uid: string; emailVerified: boolean };
  input: {
    paymentId?: unknown;
    orderId?: unknown;
    outcome?: unknown;
    razorpayOrderId?: unknown;
    razorpayPaymentId?: unknown;
    razorpaySignature?: unknown;
    failureReason?: unknown;
  };
  keySecret: string;
  store: PaymentStoreAdapter;
}) {
  if (!params.caller.uid) {
    throw new PaymentServiceError('unauthenticated', 'Authentication required.');
  }
  if (!params.caller.emailVerified) {
    throw new PaymentServiceError('permission-denied', 'Verified email address required.');
  }

  const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
  const orderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
  const outcomeRaw =
    typeof params.input.outcome === 'string' ? params.input.outcome.trim().toLowerCase() : 'verify';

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
    throw new PaymentServiceError(
      'permission-denied',
      'You are not authorized to access this payment record.'
    );
  }

  // Handle explicit checkout cancellation or gateway failure report
  if (outcomeRaw === 'cancel' || outcomeRaw === 'fail') {
    const nextStatus: PaymentStatus = outcomeRaw === 'cancel' ? 'CANCELLED' : 'FAILED';
    const failureReason =
      typeof params.input.failureReason === 'string'
        ? params.input.failureReason.trim().slice(0, 240)
        : outcomeRaw === 'cancel'
          ? 'Checkout cancelled by customer.'
          : 'Payment failed during checkout.';

    const transition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['CREATED', 'PENDING'],
      {
        status: nextStatus,
        failureReason,
        updatedAt: Date.now(),
      }
    );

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

  const razorpayOrderId =
    typeof params.input.razorpayOrderId === 'string' ? params.input.razorpayOrderId.trim() : '';
  const razorpayPaymentId =
    typeof params.input.razorpayPaymentId === 'string'
      ? params.input.razorpayPaymentId.trim()
      : '';
  const razorpaySignature =
    typeof params.input.razorpaySignature === 'string'
      ? params.input.razorpaySignature.trim()
      : '';

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new PaymentServiceError(
      'invalid-argument',
      'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required.'
    );
  }

  if (razorpayOrderId !== payment.razorpayOrderId) {
    throw new PaymentServiceError(
      'permission-denied',
      'Razorpay order ID does not match this transaction.'
    );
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
    throw new PaymentServiceError(
      'permission-denied',
      'Invalid payment signature. Payment was not verified.'
    );
  }

  // Idempotent duplicate verification handling
  if (
    payment.status === 'PAID' ||
    payment.status === 'REFUND_PENDING' ||
    payment.status === 'REFUNDED'
  ) {
    if (payment.razorpayPaymentId && payment.razorpayPaymentId !== razorpayPaymentId) {
      throw new PaymentServiceError(
        'failed-precondition',
        'Order is already paid with a different Razorpay payment ID.'
      );
    }
    return {
      ok: true,
      alreadyProcessed: true,
      ...sanitizePaymentSummary(payment),
    };
  }

  const now = Date.now();
  const transition = await params.store.transitionPaymentStatus(
    payment.paymentId,
    ['CREATED', 'PENDING', 'FAILED', 'CANCELLED'],
    {
      status: 'PAID',
      razorpayPaymentId,
      failureReason: '',
      verifiedAt: now,
      updatedAt: now,
    }
  );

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

export async function handleRazorpayWebhook(params: {
  rawBody: string | Buffer;
  signature: string;
  eventIdHeader?: string;
  webhookSecret: string;
  store: PaymentStoreAdapter;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> {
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

  let parsed: Record<string, unknown>;
  try {
    const rawStr = Buffer.isBuffer(params.rawBody)
      ? params.rawBody.toString('utf8')
      : params.rawBody;
    parsed = JSON.parse(rawStr) as Record<string, unknown>;
  } catch {
    return { statusCode: 400, body: { ok: false, error: 'Malformed webhook JSON.' } };
  }

  const eventName = typeof parsed.event === 'string' ? parsed.event.trim() : '';
  const payload = (parsed.payload || {}) as Record<string, unknown>;
  const paymentEntity = ((payload.payment as Record<string, unknown> | undefined)?.entity ||
    {}) as Record<string, unknown>;
  const orderEntity = ((payload.order as Record<string, unknown> | undefined)?.entity ||
    {}) as Record<string, unknown>;
  const refundEntity = ((payload.refund as Record<string, unknown> | undefined)?.entity ||
    {}) as Record<string, unknown>;

  const rzpPaymentId =
    typeof paymentEntity.id === 'string'
      ? paymentEntity.id
      : typeof refundEntity.payment_id === 'string'
        ? refundEntity.payment_id
        : '';
  const rzpOrderId =
    typeof paymentEntity.order_id === 'string'
      ? paymentEntity.order_id
      : typeof orderEntity.id === 'string'
        ? orderEntity.id
        : '';
  const refundId = typeof refundEntity.id === 'string' ? refundEntity.id : '';

  const fallbackKey = `${eventName}_${rzpOrderId || rzpPaymentId || refundId}_${String(
    parsed.created_at || ''
  )}`;
  const eventKey = sanitizeWebhookEventKey(
    (params.eventIdHeader || '').trim() || fallbackKey
  );

  const claimed = await params.store.claimWebhookEvent(eventKey);
  if (!claimed) {
    return {
      statusCode: 200,
      body: { ok: true, duplicate: true, event: eventName },
    };
  }

  const notes = (paymentEntity.notes || orderEntity.notes || refundEntity.notes || {}) as Record<
    string,
    unknown
  >;
  const notePaymentId = typeof notes.paymentId === 'string' ? notes.paymentId.trim() : '';
  const noteOrderId = typeof notes.orderId === 'string' ? notes.orderId.trim() : '';

  let payment =
    (rzpOrderId ? await params.store.getPaymentByRazorpayOrderId(rzpOrderId) : null) ||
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
    const transition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['CREATED', 'PENDING', 'FAILED', 'CANCELLED'],
      {
        status: 'PAID',
        razorpayPaymentId: rzpPaymentId || payment.razorpayPaymentId,
        failureReason: '',
        verifiedAt: payment.verifiedAt || now,
        updatedAt: now,
      }
    );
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
    const reason =
      typeof paymentEntity.error_description === 'string'
        ? paymentEntity.error_description.slice(0, 240)
        : 'Payment failed at Razorpay.';
    const transition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['CREATED', 'PENDING'],
      {
        status: 'FAILED',
        razorpayPaymentId: rzpPaymentId || payment.razorpayPaymentId,
        failureReason: reason,
        updatedAt: now,
      }
    );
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
    const transition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['PAID', 'REFUND_PENDING'],
      {
        status: 'REFUNDED',
        refundId: refundId || payment.refundId,
        refundedAt: now,
        updatedAt: now,
      }
    );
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
    const transition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['REFUND_PENDING'],
      {
        status: 'PAID',
        failureReason: 'Refund failed at Razorpay.',
        updatedAt: now,
      }
    );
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

export async function handleGetPaymentStatus(params: {
  caller: { uid: string; emailVerified: boolean; isAdmin: boolean };
  input: { paymentId?: unknown; orderId?: unknown };
  store: PaymentStoreAdapter;
}) {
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
    throw new PaymentServiceError(
      'permission-denied',
      'You are not authorized to view this transaction.'
    );
  }

  return sanitizePaymentSummary(payment);
}

export async function handleInitiateRefund(params: {
  caller: { uid: string; email: string; emailVerified: boolean; isAdmin: boolean };
  input: { paymentId?: unknown; orderId?: unknown; reason?: unknown };
  store: PaymentStoreAdapter;
  gateway: RazorpayGatewayClient;
}) {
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
    throw new PaymentServiceError(
      'permission-denied',
      'Only authorized administrators may initiate refunds.'
    );
  }

  const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
  const orderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
  const reason =
    typeof params.input.reason === 'string' && params.input.reason.trim()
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
    throw new PaymentServiceError(
      'failed-precondition',
      `Refund requires a PAID Razorpay payment (current status: ${payment.status}).`
    );
  }

  const lockTransition = await params.store.transitionPaymentStatus(
    payment.paymentId,
    ['PAID'],
    {
      status: 'REFUND_PENDING',
      updatedAt: Date.now(),
    }
  );
  if (!lockTransition.updated) {
    throw new PaymentServiceError(
      'failed-precondition',
      'Refund is already in progress or completed for this payment.'
    );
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

  let refundRes: RazorpayRefundResponse;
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
  } catch (err) {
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
  const finalStatus: PaymentStatus = isProcessed ? 'REFUNDED' : 'REFUND_PENDING';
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
