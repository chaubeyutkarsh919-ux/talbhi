import { off, onValue, ref } from 'firebase/database';
import { httpsCallable } from 'firebase/functions';
import { auth, functions, rtdb } from './firebase';
import type {
  PaymentAuditLogEntry,
  PaymentStatus,
  PaymentTransactionSummary,
  PublicUpiPaymentConfig,
} from '../types/talbhi';

export interface RazorpayCheckoutSuccessPayload {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayCheckoutFailedPayload {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
    step?: string;
  };
}

export interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', handler: (response: RazorpayCheckoutFailedPayload) => void): void;
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
  };
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    backdropclose?: boolean;
  };
  handler: (response: RazorpayCheckoutSuccessPayload) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
  }
}

export interface CreatePaymentOrderResponse extends PaymentTransactionSummary {
  keyId: string;
  reused: boolean;
  prefill: {
    name: string;
    email: string;
  };
}

export interface VerifyPaymentResponse extends PaymentTransactionSummary {
  ok: boolean;
  alreadyProcessed: boolean;
}

export interface PendingCheckoutSession {
  orderId: string;
  paymentId: string;
  razorpayOrderId: string;
  idempotencyKey: string;
  amountRupees: number;
  createdAt: number;
  paymentMethod?: 'upi_qr' | 'razorpay';
}

export interface CreateBankQrPaymentResponse extends PaymentTransactionSummary {
  reused: boolean;
}

export interface SubmitUpiReferenceResponse extends PaymentTransactionSummary {
  alreadySubmitted: boolean;
  requiresManualReconciliation: boolean;
}

export interface AdminPaymentsOverviewResponse {
  config: PublicUpiPaymentConfig;
  payments: PaymentTransactionSummary[];
  auditLogs: PaymentAuditLogEntry[];
}

let razorpayScriptPromise: Promise<void> | null = null;

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout is only available in the browser.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }

  razorpayScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          razorpayScriptPromise = null;
          reject(new Error('Unable to load Razorpay Checkout script. Check your internet connection.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error('Unable to load Razorpay Checkout. Check your internet connection and retry.'));
    };
    document.head.appendChild(script);
  });

  return razorpayScriptPromise;
}

function getPendingKey(uid: string): string {
  return `talbhi_pending_payment_${uid}`;
}

export function loadPendingCheckoutSession(uid: string): PendingCheckoutSession | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(getPendingKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingCheckoutSession>;
    if (!parsed.orderId || !parsed.paymentId) return null;
    // Expire stale pending sessions older than 6 hours
    if (parsed.createdAt && Date.now() - parsed.createdAt > 6 * 60 * 60 * 1000) {
      window.localStorage.removeItem(getPendingKey(uid));
      return null;
    }
    return parsed as PendingCheckoutSession;
  } catch {
    return null;
  }
}

export function savePendingCheckoutSession(
  uid: string,
  session: PendingCheckoutSession
): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(getPendingKey(uid), JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPendingCheckoutSession(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(getPendingKey(uid));
  } catch {
    // Ignore
  }
}

function isCloudFunctionUnavailableError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  const message = String((err as { message?: string })?.message || '').toLowerCase();
  return (
    code === 'functions/not-found' ||
    code === 'functions/unavailable' ||
    code === 'functions/internal' ||
    code === 'functions/deadline-exceeded' ||
    message.includes('failed to fetch') ||
    message.includes('network') ||
    message.includes('cors') ||
    message.includes('not found') ||
    message.includes('internal')
  );
}

async function requestPaymentApiFallback<TResponse>(
  path: string,
  method: 'GET' | 'POST',
  payload?: unknown
): Promise<TResponse> {
  const token = await auth.currentUser?.getIdToken().catch(() => '');
  const headers: Record<string, string> = {
    'X-Requested-With': 'TALBHI-App',
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string } & TResponse;
  if (!res.ok) {
    throw new Error(json.error || `Payment request failed (HTTP ${res.status}).`);
  }
  return json as TResponse;
}

async function postPaymentApiFallback<TResponse>(
  path: string,
  payload: unknown
): Promise<TResponse> {
  return requestPaymentApiFallback<TResponse>(path, 'POST', payload);
}

export async function callCreatePaymentOrder(params: {
  orderId: string;
  idempotencyKey: string;
  items: Array<{ productId: string; quantity: number }>;
  expectedAmountRupees: number;
  orderMetadata: {
    customerName: string;
    receiverPhone: string;
    deliveryAddress: string;
    deliveryInstructions: string;
  };
}): Promise<CreatePaymentOrderResponse> {
  try {
    const fn = httpsCallable<typeof params, CreatePaymentOrderResponse>(
      functions,
      'createPaymentOrder'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<CreatePaymentOrderResponse>('/api/payments/create-order', params);
  }
}

export async function callVerifyPayment(params: {
  paymentId: string;
  orderId: string;
  outcome?: 'verify' | 'cancel' | 'fail';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  failureReason?: string;
}): Promise<VerifyPaymentResponse> {
  try {
    const fn = httpsCallable<typeof params, VerifyPaymentResponse>(functions, 'verifyPayment');
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<VerifyPaymentResponse>('/api/payments/verify', params);
  }
}

export async function callGetPaymentStatus(params: {
  paymentId?: string;
  orderId?: string;
}): Promise<PaymentTransactionSummary> {
  try {
    const fn = httpsCallable<typeof params, PaymentTransactionSummary>(
      functions,
      'getPaymentStatus'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<PaymentTransactionSummary>('/api/payments/status', params);
  }
}

export async function callInitiateRefund(params: {
  paymentId?: string;
  orderId?: string;
  reason?: string;
}): Promise<PaymentTransactionSummary> {
  try {
    const fn = httpsCallable<typeof params, PaymentTransactionSummary>(functions, 'initiateRefund');
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<PaymentTransactionSummary>('/api/payments/refund', params);
  }
}

export async function callGetPublicUpiConfig(): Promise<PublicUpiPaymentConfig> {
  try {
    const fn = httpsCallable<Record<string, never>, PublicUpiPaymentConfig>(
      functions,
      'getPublicUpiConfig'
    );
    const res = await fn({});
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return requestPaymentApiFallback<PublicUpiPaymentConfig>('/api/payments/upi-config', 'GET');
  }
}

export async function callSaveUpiPaymentConfig(params: {
  enabled: boolean;
  beneficiaryName: string;
  upiId: string;
  bankName: string;
  accountNumber?: string;
  accountNumberMasked?: string;
  ifscCode?: string;
  customQrImageUrl?: string;
  instructions?: string;
  verificationMode?: 'manual_admin_reconciliation' | 'bank_api';
}): Promise<PublicUpiPaymentConfig> {
  try {
    const fn = httpsCallable<typeof params, PublicUpiPaymentConfig>(
      functions,
      'saveUpiPaymentConfig'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<PublicUpiPaymentConfig>('/api/payments/upi-config', params);
  }
}

export async function callCreateBankQrPaymentOrder(params: {
  orderId: string;
  idempotencyKey: string;
  items: Array<{ productId: string; quantity: number }>;
  expectedAmountRupees: number;
  orderMetadata: {
    customerName: string;
    receiverPhone: string;
    deliveryAddress: string;
    deliveryInstructions: string;
  };
}): Promise<CreateBankQrPaymentResponse> {
  try {
    const fn = httpsCallable<typeof params, CreateBankQrPaymentResponse>(
      functions,
      'createBankQrPaymentOrder'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<CreateBankQrPaymentResponse>('/api/payments/upi-qr/create', params);
  }
}

export async function callSubmitUpiTransactionReference(params: {
  paymentId: string;
  orderId: string;
  transactionReference: string;
  supportingNote?: string;
}): Promise<SubmitUpiReferenceResponse> {
  try {
    const fn = httpsCallable<typeof params, SubmitUpiReferenceResponse>(
      functions,
      'submitUpiTransactionReference'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<SubmitUpiReferenceResponse>(
      '/api/payments/upi-qr/submit-reference',
      params
    );
  }
}

export async function callAdminVerifyBankQrPayment(params: {
  paymentId: string;
  decision: 'approve' | 'reject';
  transactionReference?: string;
  verifiedAmountRupees?: number;
  reconciliationNotes?: string;
  rejectionReason?: string;
}): Promise<PaymentTransactionSummary> {
  try {
    const fn = httpsCallable<typeof params, PaymentTransactionSummary>(
      functions,
      'adminVerifyBankQrPayment'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<PaymentTransactionSummary>(
      '/api/payments/upi-qr/admin-verify',
      params
    );
  }
}

export async function callAdminRefundBankQrPayment(params: {
  paymentId: string;
  action: 'initiate' | 'complete';
  refundId?: string;
  reason?: string;
}): Promise<PaymentTransactionSummary> {
  try {
    const fn = httpsCallable<typeof params, PaymentTransactionSummary>(
      functions,
      'adminRefundBankQrPayment'
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return postPaymentApiFallback<PaymentTransactionSummary>(
      '/api/payments/upi-qr/admin-refund',
      params
    );
  }
}

export async function callAdminListPaymentsAndLogs(): Promise<AdminPaymentsOverviewResponse> {
  try {
    const fn = httpsCallable<Record<string, never>, AdminPaymentsOverviewResponse>(
      functions,
      'adminListPaymentsAndLogs'
    );
    const res = await fn({});
    return res.data;
  } catch (err) {
    if (!isCloudFunctionUnavailableError(err)) throw err;
    return requestPaymentApiFallback<AdminPaymentsOverviewResponse>(
      '/api/payments/upi-qr/admin-list',
      'GET'
    );
  }
}

export function isPaymentSettled(status?: PaymentStatus | string | null): boolean {
  return status === 'VERIFIED' || status === 'PAID';
}

export function formatPaymentStatusLabel(status?: PaymentStatus | string | null): string {
  switch (status) {
    case 'CREATED':
      return 'Payment Created';
    case 'PENDING':
      return 'Awaiting UPI Payment';
    case 'UNDER_REVIEW':
      return 'Under Review';
    case 'VERIFIED':
      return 'Verified & Paid';
    case 'REJECTED':
      return 'Payment Rejected';
    case 'PAID':
      return 'Paid (Verified)';
    case 'FAILED':
      return 'Payment Failed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REFUND_PENDING':
      return 'Refund Pending';
    case 'REFUNDED':
      return 'Refunded';
    default:
      return 'Payment Pending';
  }
}

export function getPaymentStatusTone(status?: PaymentStatus | string | null): string {
  switch (status) {
    case 'VERIFIED':
    case 'PAID':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60';
    case 'REJECTED':
    case 'FAILED':
    case 'CANCELLED':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60';
    case 'UNDER_REVIEW':
    case 'REFUND_PENDING':
    case 'PENDING':
    case 'CREATED':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60';
    case 'REFUNDED':
      return 'bg-stone-100 text-stone-800 border-stone-300 dark:bg-stone-800 dark:text-stone-200 dark:border-stone-700';
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-900 dark:text-stone-300 dark:border-stone-700';
  }
}

export function subscribeOrderPaymentRecord(
  orderId: string,
  onUpdate: (data: {
    paymentStatus: PaymentStatus | null;
    paymentId: string | null;
    transaction: PaymentTransactionSummary | null;
  }) => void
): () => void {
  if (!rtdb || !orderId) {
    return () => {};
  }

  let activePaymentUnsub: (() => void) | null = null;
  let currentPaymentId: string | null = null;

  const orderRef = ref(rtdb, `orders/${orderId}`);
  const orderListener = onValue(
    orderRef,
    (snap) => {
      const val = (snap.val() || {}) as Record<string, unknown>;
      const paymentStatus =
        typeof val.paymentStatus === 'string' ? (val.paymentStatus as PaymentStatus) : null;
      const paymentId = typeof val.paymentId === 'string' && val.paymentId ? val.paymentId : null;

      if (!paymentId) {
        if (activePaymentUnsub) {
          activePaymentUnsub();
          activePaymentUnsub = null;
        }
        currentPaymentId = null;
        onUpdate({ paymentStatus, paymentId: null, transaction: null });
        return;
      }

      if (paymentId !== currentPaymentId) {
        if (activePaymentUnsub) {
          activePaymentUnsub();
        }
        currentPaymentId = paymentId;
        const payRef = ref(rtdb!, `payments/${paymentId}`);
        const payCb = onValue(
          payRef,
          (paySnap) => {
            const tx = paySnap.exists() ? (paySnap.val() as PaymentTransactionSummary) : null;
            onUpdate({
              paymentStatus: tx?.status || paymentStatus,
              paymentId,
              transaction: tx,
            });
          },
          () => {
            onUpdate({ paymentStatus, paymentId, transaction: null });
          }
        );
        activePaymentUnsub = () => off(payRef, 'value', payCb);
      } else {
        onUpdate({ paymentStatus, paymentId, transaction: null });
      }
    },
    () => {
      onUpdate({ paymentStatus: null, paymentId: null, transaction: null });
    }
  );

  return () => {
    off(orderRef, 'value', orderListener);
    if (activePaymentUnsub) {
      activePaymentUnsub();
    }
  };
}
