import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  PaymentServiceError,
  buildNpciUpiIntentUri,
  handleAdminListPaymentsAndLogs,
  handleAdminRefundBankQrPayment,
  handleAdminVerifyBankQrPayment,
  handleCreateBankQrPaymentOrder,
  handleGetPaymentStatus,
  handleGetPublicUpiConfig,
  handleSaveUpiPaymentConfig,
  handleSubmitUpiTransactionReference,
  type AuthoritativeProduct,
  type BankQrPaymentStoreAdapter,
  type BankVerificationAdapter,
  type IdempotencyRecord,
  type PaymentAuditLogEntry,
  type PaymentRecord,
  type PaymentStatus,
  type TxnRefClaimRecord,
  type UpiPaymentConfigRecord,
} from '../functions/src/payments.ts';

function createInMemoryBankQrStore(
  initialProducts: Record<string, AuthoritativeProduct> = {}
): {
  store: BankQrPaymentStoreAdapter;
  payments: Map<string, PaymentRecord>;
  orders: Map<string, Record<string, unknown>>;
  auditLogs: PaymentAuditLogEntry[];
} {
  const products = new Map<string, AuthoritativeProduct>(Object.entries(initialProducts));
  const payments = new Map<string, PaymentRecord>();
  const orders = new Map<string, Record<string, unknown>>();
  const idempotency = new Map<string, IdempotencyRecord>();
  const txnClaims = new Map<string, TxnRefClaimRecord>();
  const webhookEvents = new Set<string>();
  const auditLogs: PaymentAuditLogEntry[] = [];
  let upiConfig: UpiPaymentConfigRecord | null = null;

  const store: BankQrPaymentStoreAdapter = {
    async getProduct(productId) {
      return products.get(productId) || null;
    },
    async getUpiPaymentConfig() {
      return upiConfig ? { ...upiConfig } : null;
    },
    async saveUpiPaymentConfig(cfg) {
      upiConfig = { ...cfg };
    },
    async getPayment(paymentId) {
      const rec = payments.get(paymentId);
      return rec ? { ...rec } : null;
    },
    async getPaymentByOrderId(orderId) {
      for (const rec of payments.values()) {
        if (rec.orderId === orderId) return { ...rec };
      }
      return null;
    },
    async getPaymentByRazorpayOrderId(razorpayOrderId) {
      for (const rec of payments.values()) {
        if (rec.razorpayOrderId === razorpayOrderId) return { ...rec };
      }
      return null;
    },
    async getPaymentByTxnRef(normalizedTxnRef) {
      const claim = txnClaims.get(normalizedTxnRef);
      if (claim && payments.has(claim.paymentId)) {
        return { ...payments.get(claim.paymentId)! };
      }
      for (const rec of payments.values()) {
        if (rec.transactionReference === normalizedTxnRef) return { ...rec };
      }
      return null;
    },
    async claimTransactionReference(record) {
      const key = record.transactionReference;
      const existing = txnClaims.get(key);
      if (existing) {
        if (existing.paymentId === record.paymentId) {
          return { claimed: true, existing: { ...existing } };
        }
        return { claimed: false, existing: { ...existing } };
      }
      txnClaims.set(key, { ...record });
      return { claimed: true, existing: { ...record } };
    },
    async savePayment(record) {
      payments.set(record.paymentId, { ...record });
    },
    async updatePayment(paymentId, patch) {
      const curr = payments.get(paymentId);
      if (!curr) throw new Error('NOT_FOUND');
      const next = { ...curr, ...patch };
      payments.set(paymentId, next);
      return { ...next };
    },
    async transitionPaymentStatus(paymentId, allowedFrom, patch) {
      const curr = payments.get(paymentId);
      if (!curr) return { updated: false, record: null };
      if (!allowedFrom.includes(curr.status)) {
        return { updated: false, record: { ...curr } };
      }
      const next: PaymentRecord = { ...curr, ...patch };
      payments.set(paymentId, next);
      return { updated: true, record: { ...next } };
    },
    async getIdempotencyRecord(customerUid, key) {
      return idempotency.get(`${customerUid}:${key}`) || null;
    },
    async saveIdempotencyRecord(record) {
      const mapKey = `${record.customerUid}:${record.idempotencyKey}`;
      if (!idempotency.has(mapKey)) {
        idempotency.set(mapKey, { ...record });
      }
    },
    async updateOrderPaymentMetadata(params) {
      const existing = orders.get(params.orderId) || {};
      orders.set(params.orderId, {
        ...existing,
        orderId: params.orderId,
        customerUid: params.customerUid,
        paymentId: params.paymentId,
        paymentStatus: params.paymentStatus,
        total: params.total,
      });
    },
    async claimWebhookEvent(eventKey) {
      if (webhookEvents.has(eventKey)) return false;
      webhookEvents.add(eventKey);
      return true;
    },
    async listAllPayments(limit = 200) {
      return Array.from(payments.values())
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit);
    },
    async listPaymentAuditLogs(limit = 200) {
      return auditLogs.slice(0, limit);
    },
    async appendPaymentAuditLog(entry) {
      auditLogs.unshift({
        id: `log_${auditLogs.length + 1}`,
        event: entry.event,
        actorUid: entry.actorUid,
        actorEmail: entry.actorEmail,
        outcome: entry.outcome,
        detail: entry.detail,
        paymentId: entry.paymentId,
        orderId: entry.orderId,
        createdAt: Date.now(),
      });
    },
  };

  return { store, payments, orders, auditLogs };
}

async function seedAdminUpiConfig(store: BankQrPaymentStoreAdapter) {
  return handleSaveUpiPaymentConfig({
    caller: {
      uid: 'admin_1',
      email: 'manasbrahman7291@gmail.com',
      emailVerified: true,
      isAdmin: true,
    },
    input: {
      enabled: true,
      beneficiaryName: 'TALBHI Courier Enterprises',
      upiId: 'talbhi.merchant@hdfcbank',
      bankName: 'HDFC Bank',
      accountNumber: '50200012349876',
      ifscCode: 'HDFC0000123',
      instructions: 'Pay exact order total and enter your 12-digit UTR reference.',
    },
    store,
  });
}

describe('TALBHI Bank Account QR / UPI Payment System', () => {
  it('1. Configures UPI beneficiary, masks account number, creates Bank QR order, and holds submitted UTR in UNDER_REVIEW (never auto-VERIFIED)', async () => {
    const { store, orders } = createInMemoryBankQrStore();
    const savedCfg = await seedAdminUpiConfig(store);

    assert.equal(savedCfg.enabled, true);
    assert.equal(savedCfg.upiId, 'talbhi.merchant@hdfcbank');
    assert.equal(savedCfg.accountNumberMasked, 'XXXXXXXXXX9876');
    assert.ok(!JSON.stringify(savedCfg).includes('50200012349876'));

    const publicCfg = await handleGetPublicUpiConfig({
      caller: { uid: 'cust_1', emailVerified: true },
      store,
    });
    assert.equal(publicCfg.beneficiaryName, 'TALBHI Courier Enterprises');

    // 1x Marlboro Red (360) + 12% excise (43.20) + delivery (35) = 438.20
    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-1',
        idempotencyKey: 'key_qr_1',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
        expectedAmountRupees: 438.2,
      },
      store,
    });

    assert.equal(created.status, 'PENDING');
    assert.equal(created.paymentMethod, 'upi_qr');
    assert.equal(created.amountRupees, 438.2);
    assert.equal(
      created.upiIntentUri,
      buildNpciUpiIntentUri({
        upiId: 'talbhi.merchant@hdfcbank',
        beneficiaryName: 'TALBHI Courier Enterprises',
        amountRupees: 438.2,
        orderId: 'TB-QR-1',
      })
    );

    const submitted = await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: 'TB-QR-1',
        transactionReference: '432198765432',
        supportingNote: 'Paid via Google Pay screenshot saved',
      },
      store,
    });

    assert.equal(submitted.status, 'UNDER_REVIEW');
    assert.equal(submitted.requiresManualReconciliation, true);
    assert.equal(submitted.transactionReference, '432198765432');
    assert.equal(orders.get('TB-QR-1')?.paymentStatus, 'UNDER_REVIEW');
  });

  it('2. Rejects invalid or placeholder UPI transaction references', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-2',
        idempotencyKey: 'key_qr_2',
        items: [{ productId: 'pmi-marlboro-red', quantity: 2 }],
      },
      store,
    });

    for (const badRef of ['123', 'ABC@12345678', '000000000000', '123456789012', 'TEST99998888']) {
      await assert.rejects(
        () =>
          handleSubmitUpiTransactionReference({
            caller: { uid: 'cust_1', emailVerified: true },
            input: {
              paymentId: created.paymentId,
              orderId: 'TB-QR-2',
              transactionReference: badRef,
            },
            store,
          }),
        (err: unknown) => err instanceof PaymentServiceError && err.code === 'invalid-argument'
      );
    }
  });

  it('3. Blocks duplicate transaction reference reuse across different orders', async () => {
    const { store, auditLogs } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const p1 = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-3A',
        idempotencyKey: 'key_qr_3a',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });
    const p2 = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_2', email: 'c2@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-3B',
        idempotencyKey: 'key_qr_3b',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });

    await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: p1.paymentId,
        orderId: 'TB-QR-3A',
        transactionReference: 'UTR998877665544',
      },
      store,
    });

    await assert.rejects(
      () =>
        handleSubmitUpiTransactionReference({
          caller: { uid: 'cust_2', emailVerified: true },
          input: {
            paymentId: p2.paymentId,
            orderId: 'TB-QR-3B',
            transactionReference: 'UTR998877665544',
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'already-exists'
    );

    assert.ok(auditLogs.some((l) => l.event === 'UPI_DUPLICATE_TXN_REF_BLOCKED'));
  });

  it('4. Rejects incorrect/tampered payment amounts at creation, bank API check, and admin verification', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    await assert.rejects(
      () =>
        handleCreateBankQrPaymentOrder({
          caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
          input: {
            orderId: 'TB-QR-4',
            idempotencyKey: 'key_qr_4',
            items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
            expectedAmountRupees: 10,
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'invalid-argument'
    );

    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-4B',
        idempotencyKey: 'key_qr_4b',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });

    await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: 'TB-QR-4B',
        transactionReference: 'UTR445566778899',
      },
      store,
    });

    await assert.rejects(
      () =>
        handleAdminVerifyBankQrPayment({
          caller: {
            uid: 'admin_1',
            email: 'manasbrahman7291@gmail.com',
            emailVerified: true,
            isAdmin: true,
          },
          input: {
            paymentId: created.paymentId,
            decision: 'approve',
            verifiedAmountRupees: 100,
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'invalid-argument'
    );

    // Also test mismatched bank API integration response
    const pMismatch = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-4C',
        idempotencyKey: 'key_qr_4c',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });
    const mismatchApi: BankVerificationAdapter = {
      async verifyTransaction(req) {
        return {
          mode: 'bank_api',
          verified: true,
          bankMatchedAmountPaise: req.expectedAmountPaise - 500,
          bankBeneficiaryUpiId: 'talbhi.merchant@hdfcbank',
          bankTxnTimestamp: Date.now(),
        };
      },
    };
    await assert.rejects(
      () =>
        handleSubmitUpiTransactionReference({
          caller: { uid: 'cust_1', emailVerified: true },
          input: {
            paymentId: pMismatch.paymentId,
            orderId: 'TB-QR-4C',
            transactionReference: 'UTR112233445599',
          },
          store,
          bankVerificationAdapter: mismatchApi,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'failed-precondition'
    );
  });

  it('5. Rejects incorrect order association on UTR submission', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-5',
        idempotencyKey: 'key_qr_5',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });

    await assert.rejects(
      () =>
        handleSubmitUpiTransactionReference({
          caller: { uid: 'cust_1', emailVerified: true },
          input: {
            paymentId: created.paymentId,
            orderId: 'TB-QR-OTHER-ORDER',
            transactionReference: 'UTR777766665555',
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'invalid-argument'
    );
  });

  it('6. Rejects unauthenticated or unverified-email payment submissions and config writes', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    await assert.rejects(
      () =>
        handleCreateBankQrPaymentOrder({
          caller: { uid: '', email: '', emailVerified: false },
          input: {
            orderId: 'TB-QR-6',
            items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'unauthenticated'
    );

    await assert.rejects(
      () =>
        handleSubmitUpiTransactionReference({
          caller: { uid: 'cust_1', emailVerified: false },
          input: {
            paymentId: 'PAYQR-FAKE',
            orderId: 'TB-QR-6',
            transactionReference: 'UTR12345678901',
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );
  });

  it('7. Blocks customer accessing or submitting references on another customer payment', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_A', email: 'a@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-7',
        idempotencyKey: 'key_qr_7',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });

    await assert.rejects(
      () =>
        handleGetPaymentStatus({
          caller: { uid: 'cust_B', emailVerified: true, isAdmin: false },
          input: { paymentId: created.paymentId },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    await assert.rejects(
      () =>
        handleSubmitUpiTransactionReference({
          caller: { uid: 'cust_B', emailVerified: true },
          input: {
            paymentId: created.paymentId,
            orderId: 'TB-QR-7',
            transactionReference: 'UTR665544332211',
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );
  });

  it('8. Blocks customer attempts to approve payments, configure UPI details, or list admin queues; validates DB security rules', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    await assert.rejects(
      () =>
        handleSaveUpiPaymentConfig({
          caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true, isAdmin: false },
          input: { enabled: true, beneficiaryName: 'Attacker', upiId: 'evil@upi', bankName: 'X' },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    await assert.rejects(
      () =>
        handleAdminVerifyBankQrPayment({
          caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true, isAdmin: false },
          input: { paymentId: 'PAYQR-1', decision: 'approve' },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    await assert.rejects(
      () =>
        handleAdminListPaymentsAndLogs({
          caller: { uid: 'cust_1', emailVerified: true, isAdmin: false },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    const rtdbRules = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'database.rules.json'), 'utf8')
    );
    assert.equal(rtdbRules.rules.payments['$paymentId']['.write'], false);
    assert.equal(rtdbRules.rules.paymentByTxnRef['.read'], false);
    assert.equal(rtdbRules.rules.paymentByTxnRef['.write'], false);
    assert.equal(rtdbRules.rules.paymentAuditLogs['$logId']['.write'], false);
    assert.ok(String(rtdbRules.rules.paymentConfig['$configId']['.write']).includes('admin === true'));

    const fsRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(fsRules.includes("'upi_qr'"));
    assert.ok(fsRules.includes("'UNDER_REVIEW'"));
  });

  it('9. Completes administrator verification (UNDER_REVIEW -> VERIFIED), updates order status, and logs audit entry', async () => {
    const { store, orders, auditLogs } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-9',
        idempotencyKey: 'key_qr_9',
        items: [{ productId: 'pmi-marlboro-red', quantity: 2 }], // 720 + 86.40 = 806.40 (free delivery)
      },
      store,
    });

    await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: 'TB-QR-9',
        transactionReference: 'UTR202612119988',
      },
      store,
    });

    const verified = await handleAdminVerifyBankQrPayment({
      caller: {
        uid: 'admin_1',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: {
        paymentId: created.paymentId,
        decision: 'approve',
        verifiedAmountRupees: 806.4,
        reconciliationNotes: 'Confirmed in HDFC current account statement',
      },
      store,
    });

    assert.equal(verified.status, 'VERIFIED');
    assert.equal(verified.verifiedBy, 'manasbrahman7291@gmail.com');
    assert.ok(verified.verifiedAt);
    assert.equal(orders.get('TB-QR-9')?.paymentStatus, 'VERIFIED');
    assert.ok(auditLogs.some((l) => l.event === 'ADMIN_PAYMENT_VERIFIED'));
  });

  it('10. Supports administrator rejection (UNDER_REVIEW -> REJECTED) and bank refund lifecycle (VERIFIED -> REFUND_PENDING -> REFUNDED)', async () => {
    const { store, orders } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const pReject = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-10R',
        idempotencyKey: 'key_qr_10r',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });
    await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: pReject.paymentId,
        orderId: 'TB-QR-10R',
        transactionReference: 'UTR101010101099',
      },
      store,
    });

    const rejected = await handleAdminVerifyBankQrPayment({
      caller: {
        uid: 'admin_1',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: {
        paymentId: pReject.paymentId,
        decision: 'reject',
        rejectionReason: 'Credit did not appear in bank statement after 24h check',
      },
      store,
    });
    assert.equal(rejected.status, 'REJECTED');
    assert.equal(orders.get('TB-QR-10R')?.paymentStatus, 'REJECTED');

    // Also test refund flow on verified Bank QR order
    const pRefund = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-10F',
        idempotencyKey: 'key_qr_10f',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });
    await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: pRefund.paymentId,
        orderId: 'TB-QR-10F',
        transactionReference: 'UTR101010102200',
      },
      store,
    });
    await handleAdminVerifyBankQrPayment({
      caller: {
        uid: 'admin_1',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: { paymentId: pRefund.paymentId, decision: 'approve' },
      store,
    });

    const refundPending = await handleAdminRefundBankQrPayment({
      caller: {
        uid: 'admin_1',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: { paymentId: pRefund.paymentId, action: 'initiate', reason: 'Customer cancelled' },
      store,
    });
    assert.equal(refundPending.status, 'REFUND_PENDING');

    const refunded = await handleAdminRefundBankQrPayment({
      caller: {
        uid: 'admin_1',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: { paymentId: pRefund.paymentId, action: 'complete', refundId: 'NEFT998877' },
      store,
    });
    assert.equal(refunded.status, 'REFUNDED');
    assert.equal(orders.get('TB-QR-10F')?.paymentStatus, 'REFUNDED');
  });

  it('11. Handles network interruptions idempotently on create and reference resubmission', async () => {
    const { store } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const first = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-11',
        idempotencyKey: 'retry_key_11',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });
    const retryCreate = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-11',
        idempotencyKey: 'retry_key_11',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });

    assert.equal(retryCreate.paymentId, first.paymentId);
    assert.equal(retryCreate.reused, true);

    const sub1 = await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: first.paymentId,
        orderId: 'TB-QR-11',
        transactionReference: 'UTR111122223333',
      },
      store,
    });
    const sub2 = await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: first.paymentId,
        orderId: 'TB-QR-11',
        transactionReference: 'UTR111122223333',
      },
      store,
    });

    assert.equal(sub1.alreadySubmitted, false);
    assert.equal(sub2.alreadySubmitted, true);
    assert.equal(sub2.status, 'UNDER_REVIEW');
  });

  it('12. Prevents duplicate verification requests or modifying an already VERIFIED transaction', async () => {
    const { store, auditLogs } = createInMemoryBankQrStore();
    await seedAdminUpiConfig(store);

    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-12',
        idempotencyKey: 'key_qr_12',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      store,
    });
    await handleSubmitUpiTransactionReference({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: 'TB-QR-12',
        transactionReference: 'UTR121212121212',
      },
      store,
    });

    await handleAdminVerifyBankQrPayment({
      caller: {
        uid: 'admin_1',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: { paymentId: created.paymentId, decision: 'approve' },
      store,
    });

    await assert.rejects(
      () =>
        handleAdminVerifyBankQrPayment({
          caller: {
            uid: 'admin_1',
            email: 'manasbrahman7291@gmail.com',
            emailVerified: true,
            isAdmin: true,
          },
          input: {
            paymentId: created.paymentId,
            decision: 'reject',
            rejectionReason: 'Attempt to mutate verified transaction',
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'failed-precondition'
    );

    assert.ok(auditLogs.some((l) => l.event === 'ADMIN_MODIFY_VERIFIED_BLOCKED'));
  });

  it('13. Applies admin-updated product price overrides to authoritative Bank QR total and upi://pay URI while rejecting stale prices', async () => {
    const { store } = createInMemoryBankQrStore({
      'pmi-marlboro-red': {
        id: 'pmi-marlboro-red',
        name: 'Marlboro Red',
        price: 500, // Admin increased price from default 360 -> 500
        isActive: true,
        stockCount: 25,
      },
    });
    await seedAdminUpiConfig(store);

    // Old stale frontend price (1x360 + 12% + 35 delivery = 438.20) must be rejected
    await assert.rejects(
      () =>
        handleCreateBankQrPaymentOrder({
          caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
          input: {
            orderId: 'TB-QR-13-STALE',
            idempotencyKey: 'key_qr_13_stale',
            items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
            expectedAmountRupees: 438.2,
          },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'invalid-argument'
    );

    // Updated authoritative total: 1x500 + 60 excise + 0 free delivery (>= 500) = 560.00
    const created = await handleCreateBankQrPaymentOrder({
      caller: { uid: 'cust_1', email: 'c1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-QR-13',
        idempotencyKey: 'key_qr_13',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
        expectedAmountRupees: 560,
      },
      store,
    });

    assert.equal(created.amountRupees, 560);
    assert.ok(created.upiIntentUri?.includes('am=560.00'));
  });
});
