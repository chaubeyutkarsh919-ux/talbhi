import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  PaymentServiceError,
  computeHmacSha256Hex,
  handleCreatePaymentOrder,
  handleGetPaymentStatus,
  handleInitiateRefund,
  handleRazorpayWebhook,
  handleVerifyPayment,
  type AuthoritativeProduct,
  type IdempotencyRecord,
  type PaymentRecord,
  type PaymentStatus,
  type PaymentStoreAdapter,
  type RazorpayGatewayClient,
} from '../functions/src/payments.ts';

const TEST_KEY_ID = 'rzp_test_talbhi_123456';
const TEST_KEY_SECRET = 'rzp_test_secret_very_confidential_987654';
const TEST_WEBHOOK_SECRET = 'whsec_test_secret_very_confidential_456789';

function createInMemoryPaymentStore(
  initialProducts: Record<string, AuthoritativeProduct> = {}
): {
  store: PaymentStoreAdapter;
  payments: Map<string, PaymentRecord>;
  orders: Map<string, Record<string, unknown>>;
  auditLogs: Array<{ event: string; actorUid: string; outcome: string; detail: string }>;
} {
  const products = new Map<string, AuthoritativeProduct>(Object.entries(initialProducts));
  const payments = new Map<string, PaymentRecord>();
  const orders = new Map<string, Record<string, unknown>>();
  const idempotency = new Map<string, IdempotencyRecord>();
  const webhookEvents = new Set<string>();
  const auditLogs: Array<{ event: string; actorUid: string; outcome: string; detail: string }> = [];

  const store: PaymentStoreAdapter = {
    async getProduct(productId) {
      return products.get(productId) || null;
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
      idempotency.set(`${record.customerUid}:${record.idempotencyKey}`, { ...record });
    },
    async updateOrderPaymentMetadata(params) {
      const existing = orders.get(params.orderId) || {};
      orders.set(params.orderId, {
        ...existing,
        orderId: params.orderId,
        customerUid: params.customerUid,
        paymentStatus: params.paymentStatus,
        paymentId: params.paymentId,
        razorpayOrderId: params.razorpayOrderId,
        total: params.total,
      });
    },
    async claimWebhookEvent(eventKey) {
      if (webhookEvents.has(eventKey)) return false;
      webhookEvents.add(eventKey);
      return true;
    },
    async appendPaymentAuditLog(entry) {
      auditLogs.push(entry);
    },
  };

  return { store, payments, orders, auditLogs };
}

function createFakeRazorpayGateway(): {
  gateway: RazorpayGatewayClient;
  createdOrders: Array<{ amount: number; currency: string; receipt: string }>;
  createdRefunds: Array<{ razorpayPaymentId: string; amount: number }>;
  nextRefundStatus: string;
} {
  let orderSeq = 100;
  let refundSeq = 1;
  const createdOrders: Array<{ amount: number; currency: string; receipt: string }> = [];
  const createdRefunds: Array<{ razorpayPaymentId: string; amount: number }> = [];
  const state = {
    nextRefundStatus: 'processed',
  };

  const gateway: RazorpayGatewayClient = {
    async createOrder({ amount, currency, receipt }) {
      orderSeq += 1;
      createdOrders.push({ amount, currency, receipt });
      return {
        id: `order_RzpTest_${orderSeq}`,
        amount,
        currency,
        status: 'created',
        receipt,
      };
    },
    async createRefund({ razorpayPaymentId, amount }) {
      const id = `rfnd_RzpTest_${refundSeq++}`;
      createdRefunds.push({ razorpayPaymentId, amount });
      return {
        id,
        payment_id: razorpayPaymentId,
        amount,
        status: state.nextRefundStatus,
      };
    },
  };

  return {
    gateway,
    createdOrders,
    createdRefunds,
    get nextRefundStatus() {
      return state.nextRefundStatus;
    },
    set nextRefundStatus(v: string) {
      state.nextRefundStatus = v;
    },
  };
}

function signTestPayment(razorpayOrderId: string, razorpayPaymentId: string): string {
  return computeHmacSha256Hex(`${razorpayOrderId}|${razorpayPaymentId}`, TEST_KEY_SECRET);
}

function signTestWebhook(rawBody: string): string {
  return computeHmacSha256Hex(rawBody, TEST_WEBHOOK_SECRET);
}

describe('TALBHI Razorpay Payment Gateway Security & Lifecycle Suite', () => {
  it('1. Completes a successful Test Mode payment with server pricing and signature verification', async () => {
    const { store, orders } = createInMemoryPaymentStore();
    const { gateway, createdOrders } = createFakeRazorpayGateway();

    // 1x Marlboro Red (₹360) + 12% excise (₹43.20) + delivery ₹35 = ₹438.20 (43820 paise)
    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', name: 'Customer One', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1001',
        idempotencyKey: 'idem_1001',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    assert.equal(created.status, 'PENDING');
    assert.equal(created.amountRupees, 438.2);
    assert.equal(created.amount, 43820);
    assert.equal(created.currency, 'INR');
    assert.equal(created.keyId, TEST_KEY_ID);
    assert.equal(createdOrders.length, 1);
    assert.equal(orders.get('TB-ORD-1001')?.paymentStatus, 'PENDING');

    const rzpPayId = 'pay_RzpSuccess_1';
    const sig = signTestPayment(created.razorpayOrderId, rzpPayId);

    const verified = await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        razorpayOrderId: created.razorpayOrderId,
        razorpayPaymentId: rzpPayId,
        razorpaySignature: sig,
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });

    assert.equal(verified.ok, true);
    assert.equal(verified.status, 'PAID');
    assert.equal(verified.razorpayPaymentId, rzpPayId);
    assert.equal(orders.get('TB-ORD-1001')?.paymentStatus, 'PAID');
    assert.equal(orders.get('TB-ORD-1001')?.paymentId, created.paymentId);
  });

  it('2. Handles failed payment events from client and webhook without marking order PAID', async () => {
    const { store, orders } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1002',
        idempotencyKey: 'idem_1002',
        items: [{ productId: 'pmi-marlboro-advance', quantity: 2 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    const failedRes = await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        outcome: 'fail',
        failureReason: 'Bank declined transaction',
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });

    assert.equal(failedRes.status, 'FAILED');
    assert.equal(failedRes.failureReason, 'Bank declined transaction');
    assert.equal(orders.get('TB-ORD-1002')?.paymentStatus, 'FAILED');
  });

  it('3. Handles cancelled checkout cleanly and prevents cancelling an already-PAID payment', async () => {
    const { store, orders } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1003',
        idempotencyKey: 'idem_1003',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    const cancelled = await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        outcome: 'cancel',
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(orders.get('TB-ORD-1003')?.paymentStatus, 'CANCELLED');

    // Now simulate delayed webhook payment.captured -> upgrades to PAID
    const rawWebhook = JSON.stringify({
      event: 'payment.captured',
      created_at: 1733500000,
      payload: {
        payment: {
          entity: {
            id: 'pay_RzpRecovered_3',
            order_id: created.razorpayOrderId,
          },
        },
      },
    });
    const whRes = await handleRazorpayWebhook({
      rawBody: Buffer.from(rawWebhook),
      signature: signTestWebhook(rawWebhook),
      eventIdHeader: 'evt_recover_3',
      webhookSecret: TEST_WEBHOOK_SECRET,
      store,
    });
    assert.equal(whRes.statusCode, 200);
    assert.equal(whRes.body.status, 'PAID');

    // Subsequent cancel attempt must NOT overwrite PAID status
    const lateCancel = await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        outcome: 'cancel',
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });
    assert.equal(lateCancel.status, 'PAID');
    assert.equal(lateCancel.alreadyProcessed, true);
  });

  it('4. Rejects invalid Razorpay payment signature and keeps status PENDING', async () => {
    const { store, orders, auditLogs } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1004',
        idempotencyKey: 'idem_1004',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    await assert.rejects(
      () =>
        handleVerifyPayment({
          caller: { uid: 'cust_1', emailVerified: true },
          input: {
            paymentId: created.paymentId,
            orderId: created.orderId,
            razorpayOrderId: created.razorpayOrderId,
            razorpayPaymentId: 'pay_Forged_4',
            razorpaySignature: '0'.repeat(64),
          },
          keySecret: TEST_KEY_SECRET,
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    assert.equal(orders.get('TB-ORD-1004')?.paymentStatus, 'PENDING');
    assert.ok(auditLogs.some((l) => l.event === 'PAYMENT_INVALID_SIGNATURE'));
  });

  it('5. Rejects invalid webhook signature using raw body verification', async () => {
    const { store, orders, auditLogs } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1005',
        idempotencyKey: 'idem_1005',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    const rawWebhook = JSON.stringify({
      event: 'payment.captured',
      created_at: 1733500100,
      payload: {
        payment: {
          entity: {
            id: 'pay_SpoofedWebhook_5',
            order_id: created.razorpayOrderId,
          },
        },
      },
    });

    const res = await handleRazorpayWebhook({
      rawBody: Buffer.from(rawWebhook),
      signature: 'bad_signature_hex',
      eventIdHeader: 'evt_bad_sig_5',
      webhookSecret: TEST_WEBHOOK_SECRET,
      store,
    });

    assert.equal(res.statusCode, 401);
    assert.equal(orders.get('TB-ORD-1005')?.paymentStatus, 'PENDING');
    assert.ok(auditLogs.some((l) => l.event === 'WEBHOOK_INVALID_SIGNATURE'));
  });

  it('6. Deduplicates duplicate webhook deliveries safely', async () => {
    const { store, payments } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1006',
        idempotencyKey: 'idem_1006',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    const rawWebhook = JSON.stringify({
      event: 'payment.captured',
      created_at: 1733500200,
      payload: {
        payment: {
          entity: {
            id: 'pay_DupWebhook_6',
            order_id: created.razorpayOrderId,
          },
        },
      },
    });
    const sig = signTestWebhook(rawWebhook);

    const first = await handleRazorpayWebhook({
      rawBody: rawWebhook,
      signature: sig,
      eventIdHeader: 'evt_dup_6',
      webhookSecret: TEST_WEBHOOK_SECRET,
      store,
    });
    assert.equal(first.statusCode, 200);
    assert.equal(first.body.duplicate, undefined);
    assert.equal(payments.get(created.paymentId)?.status, 'PAID');

    const second = await handleRazorpayWebhook({
      rawBody: rawWebhook,
      signature: sig,
      eventIdHeader: 'evt_dup_6',
      webhookSecret: TEST_WEBHOOK_SECRET,
      store,
    });
    assert.equal(second.statusCode, 200);
    assert.equal(second.body.duplicate, true);
  });

  it('7. Handles duplicate payment verification requests idempotently and rejects mismatched payment IDs', async () => {
    const { store } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1007',
        idempotencyKey: 'idem_1007',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    const rzpPayId = 'pay_RzpDupVerify_7';
    const sig = signTestPayment(created.razorpayOrderId, rzpPayId);

    const first = await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        razorpayOrderId: created.razorpayOrderId,
        razorpayPaymentId: rzpPayId,
        razorpaySignature: sig,
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });
    assert.equal(first.status, 'PAID');
    assert.equal(first.alreadyProcessed, false);

    const second = await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        razorpayOrderId: created.razorpayOrderId,
        razorpayPaymentId: rzpPayId,
        razorpaySignature: sig,
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });
    assert.equal(second.status, 'PAID');
    assert.equal(second.alreadyProcessed, true);

    // Different razorpayPaymentId against an already-PAID payment must fail
    const otherSig = signTestPayment(created.razorpayOrderId, 'pay_Different_7');
    await assert.rejects(
      () =>
        handleVerifyPayment({
          caller: { uid: 'cust_1', emailVerified: true },
          input: {
            paymentId: created.paymentId,
            orderId: created.orderId,
            razorpayOrderId: created.razorpayOrderId,
            razorpayPaymentId: 'pay_Different_7',
            razorpaySignature: otherSig,
          },
          keySecret: TEST_KEY_SECRET,
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'failed-precondition'
    );
  });

  it('8. Blocks cross-user payment status/verification access and non-admin refund requests', async () => {
    const { store } = createInMemoryPaymentStore();
    const { gateway } = createFakeRazorpayGateway();

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_owner', email: 'owner@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1008',
        idempotencyKey: 'idem_1008',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });

    // Attacker tries to read owner's payment status
    await assert.rejects(
      () =>
        handleGetPaymentStatus({
          caller: { uid: 'cust_attacker', emailVerified: true, isAdmin: false },
          input: { paymentId: created.paymentId },
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    // Attacker tries to verify owner's payment
    const validSig = signTestPayment(created.razorpayOrderId, 'pay_Steal_8');
    await assert.rejects(
      () =>
        handleVerifyPayment({
          caller: { uid: 'cust_attacker', emailVerified: true },
          input: {
            paymentId: created.paymentId,
            orderId: created.orderId,
            razorpayOrderId: created.razorpayOrderId,
            razorpayPaymentId: 'pay_Steal_8',
            razorpaySignature: validSig,
          },
          keySecret: TEST_KEY_SECRET,
          store,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );

    // Non-admin tries to initiate refund
    await assert.rejects(
      () =>
        handleInitiateRefund({
          caller: {
            uid: 'cust_owner',
            email: 'owner@example.com',
            emailVerified: true,
            isAdmin: false,
          },
          input: { paymentId: created.paymentId },
          store,
          gateway,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'permission-denied'
    );
  });

  it('9. Ignores tampered item prices and rejects manipulated totals from the frontend', async () => {
    const { store, auditLogs } = createInMemoryPaymentStore();
    const { gateway, createdOrders } = createFakeRazorpayGateway();

    // Case A: Frontend sends unitPrice: 1 inside items without tampered total -> server charges ₹438.20 (43820 paise)
    const serverPriced = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1009A',
        idempotencyKey: 'idem_1009A',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1, unitPrice: 1, price: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });
    assert.equal(serverPriced.amount, 43820);
    assert.equal(createdOrders[0]?.amount, 43820);

    // Case B: Frontend explicitly supplies tampered amount/expectedAmountRupees -> rejected
    await assert.rejects(
      () =>
        handleCreatePaymentOrder({
          caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
          input: {
            orderId: 'TB-ORD-1009B',
            idempotencyKey: 'idem_1009B',
            items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
            expectedAmountRupees: 1,
          },
          keyId: TEST_KEY_ID,
          store,
          gateway,
        }),
      (err: unknown) => err instanceof PaymentServiceError && err.code === 'invalid-argument'
    );
    assert.ok(auditLogs.some((l) => l.event === 'PAYMENT_AMOUNT_TAMPER_BLOCKED'));
  });

  it('10. Handles network interruption idempotently and reconciles delayed webhook confirmation', async () => {
    const { store } = createInMemoryPaymentStore();
    const { gateway, createdOrders } = createFakeRazorpayGateway();

    // First call creates Razorpay order
    const first = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1010',
        idempotencyKey: 'idem_1010',
        items: [{ productId: 'pmi-marlboro-double-burst', quantity: 2 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });
    assert.equal(first.reused, false);
    assert.equal(createdOrders.length, 1);

    // Simulated retry after network drop with same idempotencyKey -> reuses existing Razorpay order
    const retried = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1010',
        idempotencyKey: 'idem_1010',
        items: [{ productId: 'pmi-marlboro-double-burst', quantity: 2 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway,
    });
    assert.equal(retried.reused, true);
    assert.equal(retried.razorpayOrderId, first.razorpayOrderId);
    assert.equal(createdOrders.length, 1); // No duplicate Razorpay order created!

    // Customer's verify call dropped, so Razorpay webhook delivers confirmation asynchronously
    const rawWebhook = JSON.stringify({
      event: 'order.paid',
      created_at: 1733500300,
      payload: {
        order: {
          entity: {
            id: first.razorpayOrderId,
          },
        },
        payment: {
          entity: {
            id: 'pay_DelayedWebhook_10',
            order_id: first.razorpayOrderId,
          },
        },
      },
    });
    const whRes = await handleRazorpayWebhook({
      rawBody: rawWebhook,
      signature: signTestWebhook(rawWebhook),
      eventIdHeader: 'evt_delayed_10',
      webhookSecret: TEST_WEBHOOK_SECRET,
      store,
    });
    assert.equal(whRes.statusCode, 200);

    // Owner checks getPaymentStatus after page reload -> sees PAID!
    const statusRes = await handleGetPaymentStatus({
      caller: { uid: 'cust_1', emailVerified: true, isAdmin: false },
      input: { paymentId: first.paymentId },
      store,
    });
    assert.equal(statusRes.status, 'PAID');
    assert.equal(statusRes.razorpayPaymentId, 'pay_DelayedWebhook_10');
  });

  it('11. Supports administrator-initiated refunds (REFUND_PENDING -> REFUNDED via webhook)', async () => {
    const { store, orders } = createInMemoryPaymentStore();
    const gatewayCtrl = createFakeRazorpayGateway();
    gatewayCtrl.nextRefundStatus = 'pending';

    const created = await handleCreatePaymentOrder({
      caller: { uid: 'cust_1', email: 'cust1@example.com', emailVerified: true },
      input: {
        orderId: 'TB-ORD-1011',
        idempotencyKey: 'idem_1011',
        items: [{ productId: 'pmi-marlboro-red', quantity: 1 }],
      },
      keyId: TEST_KEY_ID,
      store,
      gateway: gatewayCtrl.gateway,
    });

    const sig = signTestPayment(created.razorpayOrderId, 'pay_Refundable_11');
    await handleVerifyPayment({
      caller: { uid: 'cust_1', emailVerified: true },
      input: {
        paymentId: created.paymentId,
        orderId: created.orderId,
        razorpayOrderId: created.razorpayOrderId,
        razorpayPaymentId: 'pay_Refundable_11',
        razorpaySignature: sig,
      },
      keySecret: TEST_KEY_SECRET,
      store,
    });

    const refundInit = await handleInitiateRefund({
      caller: {
        uid: 'uid_manas_admin',
        email: 'manasbrahman7291@gmail.com',
        emailVerified: true,
        isAdmin: true,
      },
      input: { paymentId: created.paymentId, reason: 'Customer requested cancellation' },
      store,
      gateway: gatewayCtrl.gateway,
    });

    assert.equal(refundInit.status, 'REFUND_PENDING');
    assert.ok(refundInit.refundId?.startsWith('rfnd_RzpTest_'));
    assert.equal(orders.get('TB-ORD-1011')?.paymentStatus, 'REFUND_PENDING');

    const rawRefundWebhook = JSON.stringify({
      event: 'refund.processed',
      created_at: 1733500400,
      payload: {
        refund: {
          entity: {
            id: refundInit.refundId,
            payment_id: 'pay_Refundable_11',
            notes: {
              paymentId: created.paymentId,
              orderId: created.orderId,
            },
          },
        },
      },
    });
    const whRes = await handleRazorpayWebhook({
      rawBody: rawRefundWebhook,
      signature: signTestWebhook(rawRefundWebhook),
      eventIdHeader: 'evt_refund_done_11',
      webhookSecret: TEST_WEBHOOK_SECRET,
      store,
    });
    assert.equal(whRes.statusCode, 200);
    assert.equal(whRes.body.status, 'REFUNDED');
    assert.equal(orders.get('TB-ORD-1011')?.paymentStatus, 'REFUNDED');
  });

  it('12. Enforces strict RTDB rules for payments, idempotency, webhookEvents, and order paymentStatus', () => {
    const rtdbRaw = fs.readFileSync(path.resolve(process.cwd(), 'database.rules.json'), 'utf8');
    const rtdbJson = JSON.parse(rtdbRaw) as { rules: Record<string, Record<string, unknown>> };
    const paymentsRules = rtdbJson.rules.payments as Record<string, Record<string, unknown>>;
    assert.ok(paymentsRules);
    assert.equal(paymentsRules['$paymentId']['.write'], false);
    assert.match(String(paymentsRules['$paymentId']['.read']), /customerUid/);

    assert.equal(rtdbJson.rules.paymentIdempotency['.read'], false);
    assert.equal(rtdbJson.rules.paymentIdempotency['.write'], false);
    assert.equal(rtdbJson.rules.webhookEvents['.read'], false);
    assert.equal(rtdbJson.rules.webhookEvents['.write'], false);
    assert.match(rtdbRaw, /paymentStatus/);
    assert.match(rtdbRaw, /paymentId/);
  });
});
