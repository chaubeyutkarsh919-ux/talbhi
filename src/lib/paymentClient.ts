import { off, onValue, ref } from 'firebase/database';
import { httpsCallable } from 'firebase/functions';
import { auth, functions, rtdb } from './firebase';
import type { PaymentStatus, PaymentTransactionSummary } from '../types/talbhi';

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
    if (!parsed.orderId || !parsed.paymentId || !parsed.razorpayOrderId) return null;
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

async function postPaymentApiFallback<TResponse>(
  path: string,
  payload: unknown
): Promise<TResponse> {
  const token = await auth.currentUser?.getIdToken().catch(() => '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'TALBHI-App',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string } & TResponse;
  if (!res.ok) {
    throw new Error(json.error || `Payment request failed (HTTP ${res.status}).`);
  }
  return json as TResponse;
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

export function formatPaymentStatusLabel(status?: PaymentStatus | string | null): string {
  switch (status) {
    case 'CREATED':
      return 'Payment Created';
    case 'PENDING':
      return 'Awaiting Payment';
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
      return 'Cash / Standard';
  }
}

export function getPaymentStatusTone(status?: PaymentStatus | string | null): string {
  switch (status) {
    case 'PAID':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60';
    case 'FAILED':
    case 'CANCELLED':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60';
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
