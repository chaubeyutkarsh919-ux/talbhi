import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthoritativeProduct,
  BankQrPaymentStoreAdapter,
  IdempotencyRecord,
  PaymentAuditLogEntry,
  PaymentRecord,
  PaymentStatus,
  TxnRefClaimRecord,
  UpiPaymentConfigRecord,
} from '../functions/src/payments.ts';

interface PersistedPaymentStoreData {
  upiConfig: UpiPaymentConfigRecord | null;
  products: Record<string, Record<string, unknown>>;
  payments: Record<string, PaymentRecord>;
  paymentByOrder: Record<string, string>;
  paymentByRazorpayOrder: Record<string, string>;
  paymentByTxnRef: Record<string, TxnRefClaimRecord>;
  idempotency: Record<string, IdempotencyRecord>;
  webhookEvents: Record<string, boolean>;
  auditLogs: PaymentAuditLogEntry[];
}

const STORE_DIR = path.resolve(process.cwd(), '.talbhi-server');
const STORE_FILE = path.join(STORE_DIR, 'payments-store.json');

function loadLocalStore(): PersistedPaymentStoreData {
  try {
    if (!fs.existsSync(STORE_FILE)) {
      return {
        upiConfig: null,
        products: {},
        payments: {},
        paymentByOrder: {},
        paymentByRazorpayOrder: {},
        paymentByTxnRef: {},
        idempotency: {},
        webhookEvents: {},
        auditLogs: [],
      };
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedPaymentStoreData>;
    return {
      upiConfig: parsed.upiConfig || null,
      products: parsed.products || {},
      payments: parsed.payments || {},
      paymentByOrder: parsed.paymentByOrder || {},
      paymentByRazorpayOrder: parsed.paymentByRazorpayOrder || {},
      paymentByTxnRef: parsed.paymentByTxnRef || {},
      idempotency: parsed.idempotency || {},
      webhookEvents: parsed.webhookEvents || {},
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
  } catch {
    return {
      upiConfig: null,
      products: {},
      payments: {},
      paymentByOrder: {},
      paymentByRazorpayOrder: {},
      paymentByTxnRef: {},
      idempotency: {},
      webhookEvents: {},
      auditLogs: [],
    };
  }
}

export function listLocalProductOverrides(): Array<Record<string, unknown>> {
  const store = loadLocalStore();
  return Object.values(store.products);
}

export function saveLocalProductOverride(product: Record<string, unknown>): Record<string, unknown> {
  const id = String(product.id || '').trim();
  if (!id) throw new Error('Product id is required.');
  const store = loadLocalStore();
  const saved = {
    ...store.products[id],
    ...product,
    id,
    updatedAt: Date.now(),
  };
  store.products[id] = saved;
  saveLocalStore(store);
  return saved;
}

export function deleteLocalProductOverride(productId: string): void {
  const id = String(productId || '').trim();
  if (!id) return;
  const store = loadLocalStore();
  if (store.products[id]) {
    delete store.products[id];
    saveLocalStore(store);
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

export function createFileBackedPaymentStore(): BankQrPaymentStoreAdapter {
  return {
    async getProduct(productId: string): Promise<AuthoritativeProduct | null> {
      const store = loadLocalStore();
      const data = store.products[productId];
      if (!data) return null;
      return {
        id: String(data.id || productId),
        name: String(data.name || ''),
        price: Number(data.price),
        isActive: data.isActive !== false,
        stockCount: typeof data.stockCount === 'number' ? data.stockCount : undefined,
      };
    },

    async getUpiPaymentConfig(): Promise<UpiPaymentConfigRecord | null> {
      const store = loadLocalStore();
      return store.upiConfig ? { ...store.upiConfig } : null;
    },

    async saveUpiPaymentConfig(config: UpiPaymentConfigRecord): Promise<void> {
      const store = loadLocalStore();
      store.upiConfig = { ...config };
      saveLocalStore(store);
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

    async getPaymentByTxnRef(normalizedTxnRef: string): Promise<PaymentRecord | null> {
      const key = normalizedTxnRef.replace(/[^A-Z0-9]/g, '').toUpperCase();
      if (!key) return null;
      const store = loadLocalStore();
      const claim = store.paymentByTxnRef[key];
      if (claim && store.payments[claim.paymentId]) {
        return { ...store.payments[claim.paymentId] };
      }
      return (
        Object.values(store.payments).find((p) => p.transactionReference === key) || null
      );
    },

    async claimTransactionReference(record: TxnRefClaimRecord): Promise<{
      claimed: boolean;
      existing?: TxnRefClaimRecord | null;
    }> {
      const key = record.transactionReference.replace(/[^A-Z0-9]/g, '').toUpperCase();
      const store = loadLocalStore();
      const existing = store.paymentByTxnRef[key];
      if (existing) {
        if (existing.paymentId === record.paymentId) {
          return { claimed: true, existing: { ...existing } };
        }
        return { claimed: false, existing: { ...existing } };
      }
      store.paymentByTxnRef[key] = { ...record, transactionReference: key };
      saveLocalStore(store);
      return { claimed: true, existing: { ...record, transactionReference: key } };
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
      // Local Express fallback stores payment status inside payments-store.json; client UI syncs via getPaymentStatus/reconcile
    },

    async claimWebhookEvent(eventKey: string): Promise<boolean> {
      const store = loadLocalStore();
      const clean = sanitizeKey(eventKey);
      if (store.webhookEvents[clean]) return false;
      store.webhookEvents[clean] = true;
      saveLocalStore(store);
      return true;
    },

    async listAllPayments(limit = 200): Promise<PaymentRecord[]> {
      const store = loadLocalStore();
      return Object.values(store.payments)
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
        .slice(0, limit);
    },

    async listPaymentAuditLogs(limit = 200): Promise<PaymentAuditLogEntry[]> {
      const store = loadLocalStore();
      return [...store.auditLogs].slice(0, limit);
    },

    async appendPaymentAuditLog(entry): Promise<void> {
      const store = loadLocalStore();
      const now = Date.now();
      const logEntry: PaymentAuditLogEntry = {
        id: `paylog_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        event: entry.event,
        actorUid: entry.actorUid,
        actorEmail: entry.actorEmail || '',
        outcome: entry.outcome,
        detail: entry.detail,
        paymentId: entry.paymentId || '',
        orderId: entry.orderId || '',
        createdAt: now,
      };
      store.auditLogs.unshift(logEntry);
      store.auditLogs = store.auditLogs.slice(0, 300);
      saveLocalStore(store);
    },
  };
}
