import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { ref as rtdbRef, get as rtdbGet, set as rtdbSet, update as rtdbUpdate } from 'firebase/database';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getBytes } from 'firebase/storage';

const PROJECT_ID = 'sylvan-synapse-vdrm3';

let testEnv: RulesTestEnvironment;

function readRuleFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('TALBHI Firebase Security Rules (RTDB + Firestore + Storage)', () => {
  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readRuleFile('firestore.rules'),
      },
      database: {
        rules: readRuleFile('database.rules.json'),
      },
      storage: {
        rules: readRuleFile('storage.rules'),
      },
    });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const rtdb = ctx.database();
      await rtdbSet(rtdbRef(rtdb, 'orders/ord_1'), {
        orderId: 'ord_1',
        userId: 'cust_a',
        customer_id: 'cust_a',
        delivery_partner_id: 'partner_1',
        status: 'out_for_delivery',
        total: 350,
      });
      await rtdbSet(rtdbRef(rtdb, 'orders/ord_1/orderItems/item_1'), {
        id: 'item_1',
        order_id: 'ord_1',
        customer_id: 'cust_a',
        product_id: 'marlboro-red',
        product_name: 'Marlboro Red',
        quantity: 1,
        unit_price: 350,
      });
      await rtdbSet(rtdbRef(rtdb, 'adminNotes/ord_1'), {
        orderId: 'ord_1',
        note: 'VIP verification required',
        updatedByUid: 'admin_1',
        updatedAt: Date.now(),
      });

      const fsDb = ctx.firestore();
      await setDoc(doc(fsDb, 'orders/ord_1'), {
        orderId: 'ord_1',
        userId: 'cust_a',
        customer_id: 'cust_a',
        delivery_partner_id: 'partner_1',
        customerName: 'Alice',
        receiverPhone: '+919999999999',
        addressLabel: 'Home',
        houseFlatNo: '12B',
        floor: '2nd',
        landmark: 'Park',
        deliveryAddress: '12B Residency Road, Bengaluru',
        deliveryInstructions: '',
        destinationLat: 12.9716,
        destinationLng: 77.5946,
        originLat: 12.97,
        originLng: 77.59,
        courierLat: 12.971,
        courierLng: 77.592,
        courierName: 'Ravi',
        courierVehicle: 'EV Scooter',
        itemsSummary: '1x Marlboro Red',
        items: [{ productId: 'marlboro-red', name: 'Marlboro Red', quantity: 1, unitPrice: 350 }],
        subtotal: 350,
        deliveryFee: 0,
        exciseTax: 42,
        total: 392,
        total_amount: 392,
        paymentMethod: 'upi_instant',
        deliveryPin: '1234',
        status: 'out_for_delivery',
        progressPct: 60,
        etaMinutes: 8,
        reached_location: false,
        proof_image_url: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(fsDb, 'adminNotes/ord_1'), {
        orderId: 'ord_1',
        note: 'Internal note',
        updatedByUid: 'admin_1',
        updatedByEmail: 'admin@talbhi.app',
        updatedAt: serverTimestamp(),
      });
    });
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  it('1. Blocks all unauthenticated reads & writes across RTDB, Firestore, and Storage', async () => {
    const anon = testEnv.unauthenticatedContext();
    await assertFails(rtdbGet(rtdbRef(anon.database(), 'orders/ord_1')));
    await assertFails(getDoc(doc(anon.firestore(), 'orders/ord_1')));
    await assertFails(
      uploadBytes(
        storageRef(anon.storage(), 'deliveryProofs/ord_1/proof.jpg'),
        new Uint8Array([1, 2, 3]),
        { contentType: 'image/jpeg' }
      )
    );
  });

  it('2. Prevents customer privilege escalation in RTDB & Firestore', async () => {
    const custA = testEnv.authenticatedContext('cust_a', { email_verified: true });
    await assertFails(
      rtdbSet(rtdbRef(custA.database(), 'users/cust_a'), {
        id: 'cust_a',
        name: 'Alice',
        email: 'alice@example.com',
        role: 'admin',
      })
    );
    await assertFails(
      setDoc(doc(custA.firestore(), 'users/cust_a'), {
        id: 'cust_a',
        name: 'Alice',
        email: 'alice@example.com',
        role: 'admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('3. Enforces customer order isolation & blocks cross-customer access', async () => {
    const custA = testEnv.authenticatedContext('cust_a', { email_verified: true });
    const custB = testEnv.authenticatedContext('cust_b', { email_verified: true });
    await assertSucceeds(rtdbGet(rtdbRef(custA.database(), 'orders/ord_1')));
    await assertFails(rtdbGet(rtdbRef(custB.database(), 'orders/ord_1')));
    await assertSucceeds(getDoc(doc(custA.firestore(), 'orders/ord_1')));
    await assertFails(getDoc(doc(custB.firestore(), 'orders/ord_1')));
  });

  it('4. Enforces one-way chat: customers cannot send messages; assigned partner can', async () => {
    const custA = testEnv.authenticatedContext('cust_a', { email_verified: true });
    const partner1 = testEnv.authenticatedContext('partner_1', {
      email_verified: true,
      deliveryPartner: true,
    });
    const partner2 = testEnv.authenticatedContext('partner_2', {
      email_verified: true,
      deliveryPartner: true,
    });

    await assertFails(
      rtdbSet(rtdbRef(custA.database(), 'messages/ord_1/m_cust'), {
        messageId: 'm_cust',
        orderId: 'ord_1',
        sender_id: 'cust_a',
        senderRole: 'delivery_partner',
        body: 'Spoofed message',
        createdAt: Date.now(),
      })
    );
    await assertFails(
      rtdbSet(rtdbRef(partner2.database(), 'messages/ord_1/m_other'), {
        messageId: 'm_other',
        orderId: 'ord_1',
        sender_id: 'partner_2',
        senderRole: 'delivery_partner',
        body: 'Unassigned rider message',
        createdAt: Date.now(),
      })
    );
    await assertSucceeds(
      rtdbSet(rtdbRef(partner1.database(), 'messages/ord_1/m_ok'), {
        messageId: 'm_ok',
        orderId: 'ord_1',
        sender_id: 'partner_1',
        senderRole: 'delivery_partner',
        body: 'Arrived at main gate',
        createdAt: Date.now(),
      })
    );
  });

  it('5. Isolates private adminNotes & append-only adminLogs exclusively to admin custom claim', async () => {
    const custA = testEnv.authenticatedContext('cust_a', { email_verified: true });
    const partner1 = testEnv.authenticatedContext('partner_1', {
      email_verified: true,
      deliveryPartner: true,
    });
    const admin = testEnv.authenticatedContext('admin_1', {
      email_verified: true,
      admin: true,
    });

    await assertFails(rtdbGet(rtdbRef(custA.database(), 'adminNotes/ord_1')));
    await assertFails(rtdbGet(rtdbRef(partner1.database(), 'adminNotes/ord_1')));
    await assertFails(getDoc(doc(custA.firestore(), 'adminNotes/ord_1')));
    await assertFails(getDoc(doc(partner1.firestore(), 'adminNotes/ord_1')));

    await assertSucceeds(rtdbGet(rtdbRef(admin.database(), 'adminNotes/ord_1')));
    await assertSucceeds(getDoc(doc(admin.firestore(), 'adminNotes/ord_1')));

    await assertSucceeds(
      rtdbSet(rtdbRef(admin.database(), 'adminLogs/log_1'), {
        id: 'log_1',
        event: 'ADMIN_INSPECT',
        actorUid: 'admin_1',
        outcome: 'SUCCESS',
        timestamp: Date.now(),
      })
    );
    // Append-only: overwriting existing log entry must fail
    await assertFails(
      rtdbSet(rtdbRef(admin.database(), 'adminLogs/log_1'), {
        id: 'log_1',
        event: 'TAMPERED',
        actorUid: 'admin_1',
        outcome: 'SUCCESS',
        timestamp: Date.now(),
      })
    );
  });

  it('6. Blocks marking delivered without proof & enforces proof ownership', async () => {
    const partner1 = testEnv.authenticatedContext('partner_1', {
      email_verified: true,
      deliveryPartner: true,
    });
    await assertFails(
      rtdbUpdate(rtdbRef(partner1.database(), 'orders/ord_1'), {
        status: 'delivered',
        proof_image_url: '',
      })
    );
    await assertFails(
      updateDoc(doc(partner1.firestore(), 'orders/ord_1'), {
        status: 'delivered',
        proof_image_url: '',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('7. Enforces private Storage proof upload & read access rules', async () => {
    const custA = testEnv.authenticatedContext('cust_a', { email_verified: true });
    const custB = testEnv.authenticatedContext('cust_b', { email_verified: true });
    const partner1 = testEnv.authenticatedContext('partner_1', {
      email_verified: true,
      deliveryPartner: true,
    });

    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    await assertFails(
      uploadBytes(storageRef(custA.storage(), 'deliveryProofs/ord_1/cust.jpg'), bytes, {
        contentType: 'image/jpeg',
        customMetadata: { orderId: 'ord_1', customerId: 'cust_a', deliveryPartnerId: 'cust_a' },
      })
    );

    await assertSucceeds(
      uploadBytes(storageRef(partner1.storage(), 'deliveryProofs/ord_1/proof.jpg'), bytes, {
        contentType: 'image/jpeg',
        customMetadata: {
          orderId: 'ord_1',
          customerId: 'cust_a',
          deliveryPartnerId: 'partner_1',
        },
      })
    );

    await assertSucceeds(getBytes(storageRef(custA.storage(), 'deliveryProofs/ord_1/proof.jpg')));
    await assertFails(getBytes(storageRef(custB.storage(), 'deliveryProofs/ord_1/proof.jpg')));
  });
});

assert.ok(true);
