import crypto from 'node:crypto';

export type PaymentStatus =
  | 'CREATED'
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export type PaymentMethodType = 'upi_qr' | 'card' | 'upi_instant';
export type PaymentVerificationMethod =
  | 'manual_admin_reconciliation'
  | 'bank_api'
  | 'razorpay_hmac_webhook';

export interface UpiPaymentConfigRecord {
  configId: 'upiBank';
  enabled: boolean;
  beneficiaryName: string;
  upiId: string;
  bankName: string;
  accountNumberMasked: string;
  ifscCode: string;
  customQrImageUrl: string;
  instructions: string;
  verificationMode: 'manual_admin_reconciliation' | 'bank_api';
  updatedAt: number;
  updatedByUid: string;
  updatedByEmail: string;
}

export interface UpiBeneficiaryInfo {
  beneficiaryName: string;
  upiId: string;
  bankName: string;
  accountNumberMasked: string;
  ifscCode: string;
  customQrImageUrl?: string;
  instructions?: string;
}

export interface PaymentAuditLogEntry {
  id: string;
  event: string;
  actorUid: string;
  actorEmail?: string;
  outcome: 'SUCCESS' | 'DENIED';
  detail: string;
  paymentId?: string;
  orderId?: string;
  createdAt: number;
}

export interface TxnRefClaimRecord {
  transactionReference: string;
  paymentId: string;
  orderId: string;
  customerUid: string;
  submittedAt: number;
}

export interface BankTransactionVerificationRequest {
  transactionReference: string;
  expectedAmountPaise: number;
  expectedBeneficiaryUpiId: string;
  orderId: string;
  createdAt: number;
}

export interface BankTransactionVerificationResult {
  mode: 'bank_api' | 'manual_reconciliation';
  verified: boolean;
  reason?: string;
  bankTxnTimestamp?: number;
  bankMatchedAmountPaise?: number;
  bankBeneficiaryUpiId?: string;
}

export interface BankVerificationAdapter {
  verifyTransaction(
    req: BankTransactionVerificationRequest
  ): Promise<BankTransactionVerificationResult>;
}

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
  paymentMethod?: PaymentMethodType;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  transactionReference?: string;
  upiIntentUri?: string;
  beneficiary?: UpiBeneficiaryInfo;
  verificationMethod?: PaymentVerificationMethod;
  supportingNote?: string;
  reconciliationNotes?: string;
  rejectedReason?: string;
  verifiedBy?: string;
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
  submittedAt?: number;
  verifiedAt?: number;
  rejectedAt?: number;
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
    actorEmail?: string;
    outcome: 'SUCCESS' | 'DENIED';
    detail: string;
    paymentId?: string;
    orderId?: string;
  }): Promise<void>;
}

export interface BankQrPaymentStoreAdapter extends PaymentStoreAdapter {
  getUpiPaymentConfig(): Promise<UpiPaymentConfigRecord | null>;
  saveUpiPaymentConfig(config: UpiPaymentConfigRecord): Promise<void>;
  getPaymentByTxnRef(normalizedTxnRef: string): Promise<PaymentRecord | null>;
  claimTransactionReference(record: TxnRefClaimRecord): Promise<{
    claimed: boolean;
    existing?: TxnRefClaimRecord | null;
  }>;
  listAllPayments(limit?: number): Promise<PaymentRecord[]>;
  listPaymentAuditLogs(limit?: number): Promise<PaymentAuditLogEntry[]>;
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

// ---------------------------------------------------------------------------
// Bank Account / UPI QR Payment System (Config, Customer Submit, Reconciliation)
// ---------------------------------------------------------------------------

const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,64}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const TXN_REF_RE = /^[A-Z0-9]{10,35}$/;

export function isValidUpiId(value: unknown): value is string {
  return typeof value === 'string' && UPI_ID_RE.test(value.trim());
}

export function isValidIfscCode(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim().toUpperCase();
  if (!trimmed) return true;
  return IFSC_RE.test(trimmed);
}

export function isSafeQrImageUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('https://') && trimmed.length <= 2048) return true;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed.length <= 700_000;
  }
  return false;
}

export function maskBankAccountNumber(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!digits) return '';
  if (digits.length <= 4) return `XXXX${digits}`;
  const tail = digits.slice(-4);
  return `${'X'.repeat(Math.min(12, digits.length - 4))}${tail}`;
}

export function normalizeTransactionReference(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new PaymentServiceError(
      'invalid-argument',
      'UPI transaction reference (UTR) is required.'
    );
  }
  const clean = raw.replace(/\s+/g, '').trim().toUpperCase();
  if (!TXN_REF_RE.test(clean)) {
    throw new PaymentServiceError(
      'invalid-argument',
      'Invalid UPI transaction reference (UTR). Enter 10–35 alphanumeric characters from your UPI app.'
    );
  }
  if (/^(.)\1+$/.test(clean) || clean === '1234567890' || clean === '123456789012') {
    throw new PaymentServiceError(
      'invalid-argument',
      'Submitted transaction reference is a placeholder and cannot be accepted.'
    );
  }
  if (/^TEST/.test(clean) || /^DUMMY/.test(clean) || /^FAKE/.test(clean)) {
    throw new PaymentServiceError(
      'invalid-argument',
      'Test or placeholder transaction references are rejected.'
    );
  }
  return clean;
}

export function buildNpciUpiIntentUri(params: {
  upiId: string;
  beneficiaryName: string;
  amountRupees: number;
  orderId: string;
}): string {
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

export function createDefaultBankVerificationAdapter(): BankVerificationAdapter {
  return {
    async verifyTransaction(): Promise<BankTransactionVerificationResult> {
      return {
        mode: 'manual_reconciliation',
        verified: false,
        reason:
          'No live bank verification API is connected. Manual administrator reconciliation against bank statements is required before marking VERIFIED.',
      };
    },
  };
}

export function sanitizePublicUpiConfig(
  cfg: UpiPaymentConfigRecord | null
): UpiPaymentConfigRecord {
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
      instructions:
        'UPI QR / Bank Transfer is not configured yet. Ask an administrator to configure beneficiary details.',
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

export async function handleGetPublicUpiConfig(params: {
  caller: { uid: string; emailVerified: boolean };
  store: Pick<BankQrPaymentStoreAdapter, 'getUpiPaymentConfig'>;
}): Promise<UpiPaymentConfigRecord> {
  if (!params.caller.uid) {
    throw new PaymentServiceError('unauthenticated', 'Authentication required.');
  }
  if (!params.caller.emailVerified) {
    throw new PaymentServiceError('permission-denied', 'Verified email address required.');
  }
  const existing = await params.store.getUpiPaymentConfig();
  return sanitizePublicUpiConfig(existing);
}

export async function handleSaveUpiPaymentConfig(params: {
  caller: { uid: string; email: string; emailVerified: boolean; isAdmin: boolean };
  input: {
    enabled?: unknown;
    beneficiaryName?: unknown;
    upiId?: unknown;
    bankName?: unknown;
    accountNumber?: unknown;
    accountNumberMasked?: unknown;
    ifscCode?: unknown;
    customQrImageUrl?: unknown;
    instructions?: unknown;
    verificationMode?: unknown;
  };
  store: Pick<
    BankQrPaymentStoreAdapter,
    'getUpiPaymentConfig' | 'saveUpiPaymentConfig' | 'appendPaymentAuditLog'
  >;
}): Promise<UpiPaymentConfigRecord> {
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
    throw new PaymentServiceError(
      'permission-denied',
      'Only authorized administrators may configure UPI / bank payment settings.'
    );
  }

  const enabled = params.input.enabled === true;
  const beneficiaryName =
    typeof params.input.beneficiaryName === 'string'
      ? params.input.beneficiaryName.trim().slice(0, 100)
      : '';
  const upiId =
    typeof params.input.upiId === 'string' ? params.input.upiId.trim().slice(0, 100) : '';
  const bankName =
    typeof params.input.bankName === 'string'
      ? params.input.bankName.trim().slice(0, 100)
      : '';
  const ifscCode =
    typeof params.input.ifscCode === 'string'
      ? params.input.ifscCode.trim().toUpperCase().slice(0, 11)
      : '';
  const customQrImageUrl =
    typeof params.input.customQrImageUrl === 'string'
      ? params.input.customQrImageUrl.trim()
      : '';
  const instructions =
    typeof params.input.instructions === 'string'
      ? params.input.instructions.trim().slice(0, 1000)
      : '';

  const rawMaskedOrFull =
    typeof params.input.accountNumber === 'string' && params.input.accountNumber.trim()
      ? params.input.accountNumber
      : params.input.accountNumberMasked;
  const accountNumberMasked = maskBankAccountNumber(rawMaskedOrFull);

  if (enabled) {
    if (beneficiaryName.length < 2) {
      throw new PaymentServiceError(
        'invalid-argument',
        'Beneficiary / Account Holder Name is required (at least 2 characters).'
      );
    }
    if (!isValidUpiId(upiId)) {
      throw new PaymentServiceError(
        'invalid-argument',
        'Valid UPI ID (e.g. merchant@bank) is required when Bank QR payments are enabled.'
      );
    }
    if (bankName.length < 2) {
      throw new PaymentServiceError('invalid-argument', 'Bank name is required.');
    }
  } else if (upiId && !isValidUpiId(upiId)) {
    throw new PaymentServiceError('invalid-argument', 'Provided UPI ID format is invalid.');
  }

  if (!isValidIfscCode(ifscCode)) {
    throw new PaymentServiceError(
      'invalid-argument',
      'IFSC code must be 11 characters (e.g. HDFC0001234).'
    );
  }
  if (!isSafeQrImageUrl(customQrImageUrl)) {
    throw new PaymentServiceError(
      'invalid-argument',
      'QR image must be an https:// URL or base64 PNG/JPEG/WEBP image under 500 KB.'
    );
  }

  const verificationMode =
    params.input.verificationMode === 'bank_api' ? 'bank_api' : 'manual_admin_reconciliation';

  const nextConfig: UpiPaymentConfigRecord = {
    configId: 'upiBank',
    enabled,
    beneficiaryName,
    upiId,
    bankName,
    accountNumberMasked,
    ifscCode,
    customQrImageUrl,
    instructions:
      instructions ||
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

export async function handleCreateBankQrPaymentOrder(params: {
  caller: { uid: string; email: string; name?: string; emailVerified: boolean };
  input: {
    orderId?: unknown;
    items?: unknown;
    idempotencyKey?: unknown;
    expectedAmountRupees?: unknown;
    total?: unknown;
    orderMetadata?: {
      customerName?: unknown;
      receiverPhone?: unknown;
      deliveryAddress?: unknown;
      deliveryInstructions?: unknown;
    };
  };
  store: BankQrPaymentStoreAdapter;
}) {
  if (!params.caller.uid) {
    throw new PaymentServiceError('unauthenticated', 'Authentication required.');
  }
  if (!params.caller.emailVerified) {
    throw new PaymentServiceError('permission-denied', 'Verified email address required.');
  }

  const cfg = await params.store.getUpiPaymentConfig();
  const sanitizedCfg = sanitizePublicUpiConfig(cfg);
  if (!sanitizedCfg.enabled || !isValidUpiId(sanitizedCfg.upiId)) {
    throw new PaymentServiceError(
      'failed-precondition',
      'Bank Account UPI QR payments are currently disabled or not yet configured by an administrator.'
    );
  }

  const rawOrderId = typeof params.input.orderId === 'string' ? params.input.orderId.trim() : '';
  const orderId = rawOrderId || `TB-${Date.now().toString(36).toUpperCase()}`;
  if (!isValidId(orderId)) {
    throw new PaymentServiceError('invalid-argument', 'Invalid orderId.');
  }

  const rawIdemp =
    typeof params.input.idempotencyKey === 'string' ? params.input.idempotencyKey.trim() : '';
  const idempotencyKey = rawIdemp || `upiqr_${orderId}`;
  if (!isValidId(idempotencyKey)) {
    throw new PaymentServiceError('invalid-argument', 'Invalid idempotencyKey.');
  }

  const totals = await calculateAuthoritativeOrderTotals(params.store, params.input.items);

  const tamperedRupeeCandidates = [params.input.expectedAmountRupees, params.input.total].filter(
    (v) => v !== undefined && v !== null && v !== ''
  );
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
      throw new PaymentServiceError(
        'invalid-argument',
        'Order amount mismatch detected. Authoritative backend pricing must match.'
      );
    }
  }

  // Idempotency replay check
  const existingIdemp = await params.store.getIdempotencyRecord(
    params.caller.uid,
    idempotencyKey
  );
  if (existingIdemp) {
    const existingPayment = await params.store.getPayment(existingIdemp.paymentId);
    if (
      existingPayment &&
      existingPayment.customerUid === params.caller.uid &&
      existingPayment.paymentMethod === 'upi_qr' &&
      existingPayment.amount === totals.amountPaise &&
      (existingPayment.status === 'CREATED' ||
        existingPayment.status === 'PENDING' ||
        existingPayment.status === 'UNDER_REVIEW' ||
        existingPayment.status === 'VERIFIED')
    ) {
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
    if (
      existingByOrder.status === 'VERIFIED' ||
      existingByOrder.status === 'PAID' ||
      existingByOrder.status === 'UNDER_REVIEW' ||
      existingByOrder.status === 'REFUND_PENDING' ||
      existingByOrder.status === 'REFUNDED'
    ) {
      throw new PaymentServiceError(
        'already-exists',
        `Order ${orderId} already has a ${existingByOrder.status} payment.`
      );
    }
    if (
      existingByOrder.paymentMethod === 'upi_qr' &&
      (existingByOrder.status === 'CREATED' || existingByOrder.status === 'PENDING') &&
      existingByOrder.amount === totals.amountPaise
    ) {
      return {
        ...sanitizePaymentSummary(existingByOrder),
        reused: true,
      };
    }
  }

  const now = Date.now();
  const paymentId = `PAYQR-${now.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const upiIntentUri = buildNpciUpiIntentUri({
    upiId: sanitizedCfg.upiId,
    beneficiaryName: sanitizedCfg.beneficiaryName,
    amountRupees: totals.total,
    orderId,
  });

  const beneficiary: UpiBeneficiaryInfo = {
    beneficiaryName: sanitizedCfg.beneficiaryName,
    upiId: sanitizedCfg.upiId,
    bankName: sanitizedCfg.bankName,
    accountNumberMasked: sanitizedCfg.accountNumberMasked,
    ifscCode: sanitizedCfg.ifscCode,
    customQrImageUrl: sanitizedCfg.customQrImageUrl,
    instructions: sanitizedCfg.instructions,
  };

  const initialRecord: PaymentRecord = {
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
      receiverPhone:
        typeof meta.receiverPhone === 'string' ? meta.receiverPhone.slice(0, 20) : undefined,
      deliveryAddress:
        typeof meta.deliveryAddress === 'string' ? meta.deliveryAddress.slice(0, 260) : undefined,
      deliveryInstructions:
        typeof meta.deliveryInstructions === 'string'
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

export async function handleSubmitUpiTransactionReference(params: {
  caller: { uid: string; email?: string; emailVerified: boolean };
  input: {
    paymentId?: unknown;
    orderId?: unknown;
    transactionReference?: unknown;
    supportingNote?: unknown;
  };
  store: BankQrPaymentStoreAdapter;
  bankVerificationAdapter?: BankVerificationAdapter;
}) {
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
  const supportingNote =
    typeof params.input.supportingNote === 'string'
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
    throw new PaymentServiceError(
      'permission-denied',
      'You are not authorized to submit references for this payment.'
    );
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
    throw new PaymentServiceError(
      'invalid-argument',
      'Payment record does not match the specified order.'
    );
  }

  if (payment.status === 'VERIFIED' || payment.status === 'PAID') {
    throw new PaymentServiceError(
      'failed-precondition',
      'This payment is already verified and cannot be modified.'
    );
  }
  if (
    payment.status === 'REJECTED' ||
    payment.status === 'REFUND_PENDING' ||
    payment.status === 'REFUNDED'
  ) {
    throw new PaymentServiceError(
      'failed-precondition',
      `Cannot submit transaction reference when payment status is ${payment.status}.`
    );
  }

  // Idempotent resubmission of same UTR on the same payment
  if (
    payment.status === 'UNDER_REVIEW' &&
    payment.transactionReference === normalizedRef
  ) {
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
    throw new PaymentServiceError(
      'already-exists',
      'This UPI transaction reference (UTR) has already been used for another order.'
    );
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
    throw new PaymentServiceError(
      'already-exists',
      'This UPI transaction reference (UTR) has already been submitted for another order.'
    );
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
    const beneficiaryMatches =
      String(bankCheck.bankBeneficiaryUpiId || '').trim().toLowerCase() ===
      String(payment.beneficiary?.upiId || '').trim().toLowerCase();
    const timestampMatches =
      typeof bankCheck.bankTxnTimestamp === 'number' &&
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

      const rejectedTransition = await params.store.transitionPaymentStatus(
        payment.paymentId,
        ['CREATED', 'PENDING', 'UNDER_REVIEW'],
        {
          status: 'REJECTED',
          transactionReference: normalizedRef,
          supportingNote: supportingNote || undefined,
          verificationMethod: 'bank_api',
          rejectedReason: `Bank API verification rejected: ${mismatchReasons}.`,
          submittedAt: payment.submittedAt || now,
          rejectedAt: now,
          updatedAt: now,
        }
      );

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

      throw new PaymentServiceError(
        'failed-precondition',
        `Bank verification failed due to transaction mismatch: ${mismatchReasons}.`
      );
    }

    const verifiedTransition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['CREATED', 'PENDING', 'UNDER_REVIEW'],
      {
        status: 'VERIFIED',
        transactionReference: normalizedRef,
        supportingNote: supportingNote || undefined,
        verificationMethod: 'bank_api',
        verifiedBy: 'bank_api',
        submittedAt: payment.submittedAt || now,
        verifiedAt: now,
        updatedAt: now,
      }
    );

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
  const reviewTransition = await params.store.transitionPaymentStatus(
    payment.paymentId,
    ['CREATED', 'PENDING', 'UNDER_REVIEW'],
    {
      status: 'UNDER_REVIEW',
      transactionReference: normalizedRef,
      supportingNote: supportingNote || undefined,
      verificationMethod: 'manual_admin_reconciliation',
      submittedAt: payment.submittedAt || now,
      updatedAt: now,
    }
  );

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

export async function handleAdminVerifyBankQrPayment(params: {
  caller: { uid: string; email: string; emailVerified: boolean; isAdmin: boolean };
  input: {
    paymentId?: unknown;
    decision?: unknown;
    transactionReference?: unknown;
    verifiedAmountRupees?: unknown;
    reconciliationNotes?: unknown;
    rejectionReason?: unknown;
  };
  store: BankQrPaymentStoreAdapter;
}) {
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
    throw new PaymentServiceError(
      'permission-denied',
      'Only authorized administrators may verify or reject bank payments.'
    );
  }

  const paymentId = typeof params.input.paymentId === 'string' ? params.input.paymentId.trim() : '';
  const decision = params.input.decision === 'reject' ? 'reject' : params.input.decision === 'approve' ? 'approve' : '';
  if (!isValidId(paymentId) || !decision) {
    throw new PaymentServiceError(
      'invalid-argument',
      'Valid paymentId and decision ("approve" or "reject") are required.'
    );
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
    throw new PaymentServiceError(
      'failed-precondition',
      'Already verified payments cannot be altered.'
    );
  }

  if (
    payment.status === 'REJECTED' ||
    payment.status === 'REFUND_PENDING' ||
    payment.status === 'REFUNDED'
  ) {
    throw new PaymentServiceError(
      'failed-precondition',
      `Payment ${payment.paymentId} is already in terminal/refund status (${payment.status}).`
    );
  }

  const notes =
    typeof params.input.reconciliationNotes === 'string'
      ? params.input.reconciliationNotes.trim().slice(0, 500)
      : '';
  const now = Date.now();

  if (decision === 'reject') {
    const rejectionReason =
      typeof params.input.rejectionReason === 'string'
        ? params.input.rejectionReason.trim().slice(0, 300)
        : '';
    if (rejectionReason.length < 3) {
      throw new PaymentServiceError(
        'invalid-argument',
        'A clear rejection reason (at least 3 characters) is required when rejecting a payment.'
      );
    }

    const rejectedTransition = await params.store.transitionPaymentStatus(
      payment.paymentId,
      ['CREATED', 'PENDING', 'UNDER_REVIEW'],
      {
        status: 'REJECTED',
        rejectedReason: rejectionReason,
        reconciliationNotes: notes || undefined,
        verificationMethod: 'manual_admin_reconciliation',
        verifiedBy: params.caller.email || params.caller.uid,
        rejectedAt: now,
        updatedAt: now,
      }
    );

    if (!rejectedTransition.updated || !rejectedTransition.record) {
      throw new PaymentServiceError(
        'failed-precondition',
        'Payment could not be rejected because its state changed concurrently.'
      );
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
  const providedRef =
    typeof params.input.transactionReference === 'string' && params.input.transactionReference.trim()
      ? normalizeTransactionReference(params.input.transactionReference)
      : payment.transactionReference || '';

  if (!providedRef) {
    throw new PaymentServiceError(
      'invalid-argument',
      'Cannot approve payment without a submitted or bank-matched UPI transaction reference (UTR).'
    );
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
      throw new PaymentServiceError(
        'already-exists',
        `UTR ${providedRef} is already linked to another payment (${claimRes.existing.orderId}).`
      );
    }
  }

  if (
    params.input.verifiedAmountRupees !== undefined &&
    params.input.verifiedAmountRupees !== null &&
    params.input.verifiedAmountRupees !== ''
  ) {
    const bankAmountNum = Number(params.input.verifiedAmountRupees);
    if (
      !Number.isFinite(bankAmountNum) ||
      Math.abs(Math.round(bankAmountNum * 100) - payment.amount) > 1
    ) {
      await params.store.appendPaymentAuditLog({
        event: 'ADMIN_AMOUNT_MISMATCH_BLOCKED',
        actorUid: params.caller.uid,
        actorEmail: params.caller.email,
        outcome: 'DENIED',
        paymentId: payment.paymentId,
        orderId: payment.orderId,
        detail: `Blocked approval of ${payment.paymentId}: bank amount ${String(params.input.verifiedAmountRupees)} != order ₹${payment.amountRupees}`,
      });
      throw new PaymentServiceError(
        'invalid-argument',
        `Bank statement amount (₹${String(params.input.verifiedAmountRupees)}) does not match expected order total (₹${payment.amountRupees.toFixed(2)}).`
      );
    }
  }

  const verifiedTransition = await params.store.transitionPaymentStatus(
    payment.paymentId,
    ['CREATED', 'PENDING', 'UNDER_REVIEW'],
    {
      status: 'VERIFIED',
      transactionReference: providedRef,
      reconciliationNotes: notes || undefined,
      verificationMethod: 'manual_admin_reconciliation',
      verifiedBy: params.caller.email || params.caller.uid,
      submittedAt: payment.submittedAt || now,
      verifiedAt: now,
      updatedAt: now,
    }
  );

  if (!verifiedTransition.updated || !verifiedTransition.record) {
    throw new PaymentServiceError(
      'failed-precondition',
      'Payment verification aborted because status changed concurrently.'
    );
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

export async function handleAdminRefundBankQrPayment(params: {
  caller: { uid: string; email: string; emailVerified: boolean; isAdmin: boolean };
  input: { paymentId?: unknown; action?: unknown; refundId?: unknown; reason?: unknown };
  store: BankQrPaymentStoreAdapter;
}) {
  if (!params.caller.uid) {
    throw new PaymentServiceError('unauthenticated', 'Authentication required.');
  }
  if (!params.caller.emailVerified || !params.caller.isAdmin) {
    throw new PaymentServiceError(
      'permission-denied',
      'Only authorized administrators may manage bank transfer refunds.'
    );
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
  const refundRef =
    typeof params.input.refundId === 'string' && params.input.refundId.trim()
      ? params.input.refundId.trim().slice(0, 64)
      : payment.refundId || `BANKREF-${now.toString(36).toUpperCase()}`;
  const notes =
    typeof params.input.reason === 'string' && params.input.reason.trim()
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
      throw new PaymentServiceError(
        'failed-precondition',
        `Refund initiation requires VERIFIED status (current: ${payment.status}).`
      );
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

  const completed = await params.store.transitionPaymentStatus(
    paymentId,
    ['VERIFIED', 'REFUND_PENDING'],
    {
      status: 'REFUNDED',
      refundId: refundRef,
      reconciliationNotes: notes,
      refundedAt: now,
      updatedAt: now,
    }
  );
  if (!completed.updated || !completed.record) {
    throw new PaymentServiceError(
      'failed-precondition',
      `Cannot complete refund from current status (${payment.status}).`
    );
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

export async function handleAdminListPaymentsAndLogs(params: {
  caller: { uid: string; emailVerified: boolean; isAdmin: boolean };
  store: BankQrPaymentStoreAdapter;
}) {
  if (!params.caller.uid) {
    throw new PaymentServiceError('unauthenticated', 'Authentication required.');
  }
  if (!params.caller.emailVerified || !params.caller.isAdmin) {
    throw new PaymentServiceError(
      'permission-denied',
      'Only authorized administrators may inspect payment reconciliation queues.'
    );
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
