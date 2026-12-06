import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthoritativeProduct,
  IdempotencyRecord,
  PaymentRecord,
  PaymentStatus,
  PaymentStoreAdapter,
} from '../functions/src/payments.ts';

interface PersistedPaymentStoreData {
  payments: Record<string, PaymentRecord>;
  paymentByOrder: Record<string, string>;
  paymentByRazorpayOrder: Record<string, string>;
  idempotency: Record<string, IdempotencyRecord>;
  webhookEvents: Record<string, boolean>;
  auditLogs: Array<{
    event: string;
    actorUid: string;
    outcome: 'SUCCESS' | 'DENIED';
    detail: string;
    createdAt: number;
  }>;
}

const STORE_DIR = path.resolve(process.cwd(), '.talbhi-server');
const STORE_FILE = path.join(STORE_DIR, 'payments-store.json');

function loadLocalStore(): PersistedPaymentStoreData {
  try {
    if (!fs.existsSync(STORE_FILE)) {
      return {
        payments: {},
        paymentByOrder: {},
        paymentByRazorpayOrder: {},
        idempotency: {},
        webhookEvents: {},
        auditLogs: [],
      };
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedPaymentStoreData>;
    return {
      payments: parsed.payments || {},
      paymentByOrder: parsed.paymentByOrder || {},
      paymentByRazorpayOrder: parsed.paymentByRazorpayOrder || {},
      idempotency: parsed.idempotency || {},
      webhookEvents: parsed.webhookEvents || {},
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
  } catch {
    return {
      payments: {},
      paymentByOrder: {},
      paymentByRazorpayOrder: {},
      idempotency: {},
      webhookEvents: {},
      auditLogs: [],
    };
  }
}

function saveLocalStore(data: PersistedPaymentStoreData): void {
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function sanitizeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function createFileBackedPaymentStore(): PaymentStoreAdapter {
  return {
    async getProduct(_productId: string): Promise<AuthoritativeProduct | null> {
      // Returns null so calculateAuthoritativeOrderTotals uses server DEFAULT_AUTHORITATIVE_PRODUCTS
      return null;
    },

    async getPayment(paymentId: string): Promise<PaymentRecord | null> {
      const store = loadLocalStore();
      return store.payments[paymentId] || null;
    },

    async getPaymentByOrderId(orderId: string): Promise<PaymentRecord | null> {
      const store = loadLocalStore();
      const pid = store.paymentByOrder[orderId];
      if (pid && store.payments[pid]) return store.payments[pid];
      return Object.values(store.payments).find((p) => p.orderId === orderId) || null;
    },

    async getPaymentByRazorpayOrderId(razorpayOrderId: string): Promise<PaymentRecord | null> {
      const store = loadLocalStore();
      const pid = store.paymentByRazorpayOrder[razorpayOrderId];
      if (pid && store.payments[pid]) return store.payments[pid];
      return (
        Object.values(store.payments).find((p) => p.razorpayOrderId === razorpayOrderId) || null
      );
    },

    async savePayment(record: PaymentRecord): Promise<void> {
      const store = loadLocalStore();
      store.payments[record.paymentId] = { ...record };
      if (record.orderId) store.paymentByOrder[record.orderId] = record.paymentId;
      if (record.razorpayOrderId) {
        store.paymentByRazorpayOrder[record.razorpayOrderId] = record.paymentId;
      }
      saveLocalStore(store);
    },

    async updatePayment(paymentId: string, patch: Partial<PaymentRecord>): Promise<PaymentRecord> {
      const store = loadLocalStore();
      const existing = store.payments[paymentId];
      if (!existing) {
        throw new Error(`Payment record ${paymentId} not found.`);
      }
      const next: PaymentRecord = { ...existing };
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) {
          (next as unknown as Record<string, unknown>)[k] = v;
        }
      }
      store.payments[paymentId] = next;
      saveLocalStore(store);
      return { ...next };
    },

    async transitionPaymentStatus(
      paymentId: string,
      allowedFrom: PaymentStatus[],
      patch: Partial<PaymentRecord> & { status: PaymentStatus }
    ): Promise<{ updated: boolean; record: PaymentRecord | null }> {
      const store = loadLocalStore();
      const existing = store.payments[paymentId];
      if (!existing) return { updated: false, record: null };
      if (!allowedFrom.includes(existing.status)) {
        return { updated: false, record: { ...existing } };
      }
      const next: PaymentRecord = { ...existing };
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) {
          (next as unknown as Record<string, unknown>)[k] = v;
        }
      }
      store.payments[paymentId] = next;
      saveLocalStore(store);
      return { updated: true, record: { ...next } };
    },

    async getIdempotencyRecord(
      customerUid: string,
      idempotencyKey: string
    ): Promise<IdempotencyRecord | null> {
      const store = loadLocalStore();
      const key = `${sanitizeKey(customerUid)}__${sanitizeKey(idempotencyKey)}`;
      return store.idempotency[key] || null;
    },

    async saveIdempotencyRecord(record: IdempotencyRecord): Promise<void> {
      const store = loadLocalStore();
      const key = `${sanitizeKey(record.customerUid)}__${sanitizeKey(record.idempotencyKey)}`;
      if (!store.idempotency[key]) {
        store.idempotency[key] = { ...record };
        saveLocalStore(store);
      }
    },

    async updateOrderPaymentMetadata(): Promise<void> {
      // No-op locally when RTDB/Firestore Admin SDK credentials are absent; browser client writes order doc after verified PAID response
    },

    async claimWebhookEvent(eventKey: string): Promise<boolean> {
      const store = loadLocalStore();
      const clean = sanitizeKey(eventKey);
      if (store.webhookEvents[clean]) return false;
      store.webhookEvents[clean] = true;
      saveLocalStore(store);
      return true;
    },

    async appendPaymentAuditLog(entry): Promise<void> {
      const store = loadLocalStore();
      store.auditLogs.unshift({ ...entry, createdAt: Date.now() });
      store.auditLogs = store.auditLogs.slice(0, 200);
      saveLocalStore(store);
    },
  };
}
