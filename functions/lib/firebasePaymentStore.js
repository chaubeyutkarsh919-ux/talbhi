"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createFirebasePaymentStore = createFirebasePaymentStore;
const database_1 = require("firebase-admin/database");
const firestore_1 = require("firebase-admin/firestore");
function createFirebasePaymentStore(app, firestoreDatabaseId) {
    const rtdb = (0, database_1.getDatabase)(app);
    const firestore = (0, firestore_1.getFirestore)(app, firestoreDatabaseId);
    return {
        async getProduct(productId) {
            try {
                const rtdbSnap = await rtdb.ref(`products/${productId}`).get();
                if (rtdbSnap.exists()) {
                    const data = rtdbSnap.val();
                    return {
                        id: String(data.id || productId),
                        name: String(data.name || ''),
                        price: Number(data.price),
                        isActive: data.isActive !== false,
                        stockCount: typeof data.stockCount === 'number' ? data.stockCount : undefined,
                    };
                }
            }
            catch {
                // Fall through to Firestore lookup
            }
            try {
                const fsSnap = await firestore.doc(`products/${productId}`).get();
                if (fsSnap.exists) {
                    const data = fsSnap.data();
                    const invSnap = await firestore.doc(`inventory/${productId}`).get();
                    const stockCount = invSnap.exists
                        ? Number(invSnap.data().stockCount)
                        : typeof data.stockCount === 'number'
                            ? data.stockCount
                            : undefined;
                    return {
                        id: String(data.id || productId),
                        name: String(data.name || ''),
                        price: Number(data.price),
                        isActive: data.isActive !== false,
                        stockCount: Number.isFinite(stockCount) ? stockCount : undefined,
                    };
                }
            }
            catch {
                // Fall through to default catalog
            }
            try {
                const invSnap = await firestore.doc(`inventory/${productId}`).get();
                if (invSnap.exists) {
                    const stockCount = Number(invSnap.data().stockCount);
                    if (Number.isFinite(stockCount)) {
                        return {
                            id: productId,
                            name: '',
                            price: NaN,
                            isActive: true,
                            stockCount,
                        };
                    }
                }
            }
            catch {
                // Ignore if inventory doc absent
            }
            return null;
        },
        async getPayment(paymentId) {
            const snap = await rtdb.ref(`payments/${paymentId}`).get();
            return snap.exists() ? snap.val() : null;
        },
        async getPaymentByOrderId(orderId) {
            const idxSnap = await rtdb.ref(`paymentByOrder/${orderId}`).get();
            if (idxSnap.exists()) {
                const pid = String(idxSnap.val() || '');
                if (pid) {
                    const rec = await this.getPayment(pid);
                    if (rec)
                        return rec;
                }
            }
            const querySnap = await rtdb
                .ref('payments')
                .orderByChild('orderId')
                .equalTo(orderId)
                .limitToFirst(1)
                .get();
            if (!querySnap.exists())
                return null;
            const val = querySnap.val();
            return Object.values(val)[0] || null;
        },
        async getPaymentByRazorpayOrderId(razorpayOrderId) {
            const idxSnap = await rtdb.ref(`paymentByRazorpayOrder/${razorpayOrderId}`).get();
            if (idxSnap.exists()) {
                const pid = String(idxSnap.val() || '');
                if (pid) {
                    const rec = await this.getPayment(pid);
                    if (rec)
                        return rec;
                }
            }
            const querySnap = await rtdb
                .ref('payments')
                .orderByChild('razorpayOrderId')
                .equalTo(razorpayOrderId)
                .limitToFirst(1)
                .get();
            if (!querySnap.exists())
                return null;
            const val = querySnap.val();
            return Object.values(val)[0] || null;
        },
        async savePayment(record) {
            await rtdb.ref(`payments/${record.paymentId}`).set(record);
            if (record.orderId) {
                await rtdb.ref(`paymentByOrder/${record.orderId}`).set(record.paymentId);
            }
            if (record.razorpayOrderId) {
                await rtdb.ref(`paymentByRazorpayOrder/${record.razorpayOrderId}`).set(record.paymentId);
            }
        },
        async updatePayment(paymentId, patch) {
            const cleanPatch = {};
            for (const [k, v] of Object.entries(patch)) {
                if (v !== undefined)
                    cleanPatch[k] = v;
            }
            await rtdb.ref(`payments/${paymentId}`).update(cleanPatch);
            const snap = await rtdb.ref(`payments/${paymentId}`).get();
            const updated = snap.val();
            if (updated?.razorpayOrderId) {
                await rtdb.ref(`paymentByRazorpayOrder/${updated.razorpayOrderId}`).set(paymentId);
            }
            if (updated?.orderId) {
                await rtdb.ref(`paymentByOrder/${updated.orderId}`).set(paymentId);
            }
            return updated;
        },
        async transitionPaymentStatus(paymentId, allowedFrom, patch) {
            let didUpdate = false;
            const result = await rtdb.ref(`payments/${paymentId}`).transaction((current) => {
                if (!current || typeof current !== 'object') {
                    return current;
                }
                const rec = current;
                if (!allowedFrom.includes(rec.status)) {
                    didUpdate = false;
                    return; // Abort transaction without modifying record
                }
                didUpdate = true;
                const cleanPatch = {};
                for (const [k, v] of Object.entries(patch)) {
                    if (v !== undefined)
                        cleanPatch[k] = v;
                }
                return {
                    ...rec,
                    ...cleanPatch,
                };
            });
            const finalRecord = result.snapshot.exists()
                ? result.snapshot.val()
                : null;
            return {
                updated: didUpdate && result.committed,
                record: finalRecord,
            };
        },
        async getIdempotencyRecord(customerUid, idempotencyKey) {
            const snap = await rtdb.ref(`paymentIdempotency/${customerUid}/${idempotencyKey}`).get();
            return snap.exists() ? snap.val() : null;
        },
        async saveIdempotencyRecord(record) {
            await rtdb
                .ref(`paymentIdempotency/${record.customerUid}/${record.idempotencyKey}`)
                .set(record);
        },
        async updateOrderPaymentMetadata(params) {
            const orderItemsMap = {};
            params.items.forEach((item, idx) => {
                const itemId = `item_${idx + 1}_${item.productId}`.slice(0, 64);
                orderItemsMap[itemId] = {
                    id: itemId,
                    order_id: params.orderId,
                    customer_id: params.customerUid,
                    product_id: item.productId,
                    product_name: item.name.slice(0, 120),
                    quantity: item.quantity,
                    unit_price: item.unitPrice,
                };
            });
            await rtdb.ref(`orders/${params.orderId}`).transaction((current) => {
                const existing = current && typeof current === 'object'
                    ? current
                    : {};
                const meta = params.orderMetadata || {};
                return {
                    ...existing,
                    orderId: params.orderId,
                    userId: existing.userId || params.customerUid,
                    customer_id: existing.customer_id || params.customerUid,
                    customerUid: existing.customerUid || params.customerUid,
                    customerName: existing.customerName || meta.customerName || 'TALBHI Customer',
                    receiverPhone: existing.receiverPhone || meta.receiverPhone || '',
                    deliveryAddress: existing.deliveryAddress || meta.deliveryAddress || '',
                    deliveryInstructions: existing.deliveryInstructions || meta.deliveryInstructions || '',
                    courierName: existing.courierName || 'Pending Assignment',
                    courierVehicle: existing.courierVehicle || 'Awaiting Partner Dispatch',
                    status: existing.status || 'confirmed',
                    total: existing.total || params.total,
                    orderItems: existing.orderItems || orderItemsMap,
                    paymentStatus: params.paymentStatus,
                    paymentId: params.paymentId,
                    razorpayOrderId: params.razorpayOrderId,
                    createdAt: existing.createdAt || Date.now(),
                    updatedAt: Date.now(),
                };
            });
            // Keep existing Firestore order doc paymentStatus/paymentId in sync if present
            try {
                const fsOrderRef = firestore.doc(`orders/${params.orderId}`);
                const fsOrderSnap = await fsOrderRef.get();
                if (fsOrderSnap.exists) {
                    await fsOrderRef.update({
                        paymentStatus: params.paymentStatus,
                        paymentId: params.paymentId,
                    });
                }
            }
            catch {
                // Non-fatal if order doc hasn't been created in Firestore yet
            }
        },
        async claimWebhookEvent(eventKey) {
            const result = await rtdb.ref(`webhookEvents/${eventKey}`).transaction((current) => {
                if (current !== null) {
                    return; // Already processed
                }
                return {
                    processedAt: Date.now(),
                };
            });
            return result.committed;
        },
        async getUpiPaymentConfig() {
            const snap = await rtdb.ref('paymentConfig/upiBank').get();
            return snap.exists() ? snap.val() : null;
        },
        async saveUpiPaymentConfig(config) {
            await rtdb.ref('paymentConfig/upiBank').set(config);
        },
        async getPaymentByTxnRef(normalizedTxnRef) {
            const key = normalizedTxnRef.replace(/[^A-Z0-9]/g, '').toUpperCase();
            if (!key)
                return null;
            const idxSnap = await rtdb.ref(`paymentByTxnRef/${key}`).get();
            if (idxSnap.exists()) {
                const claim = idxSnap.val();
                if (claim?.paymentId) {
                    const rec = await this.getPayment(claim.paymentId);
                    if (rec)
                        return rec;
                }
            }
            const querySnap = await rtdb
                .ref('payments')
                .orderByChild('transactionReference')
                .equalTo(key)
                .limitToFirst(1)
                .get();
            if (!querySnap.exists())
                return null;
            const val = querySnap.val();
            return Object.values(val)[0] || null;
        },
        async claimTransactionReference(record) {
            const key = record.transactionReference.replace(/[^A-Z0-9]/g, '').toUpperCase();
            let conflict = null;
            const res = await rtdb.ref(`paymentByTxnRef/${key}`).transaction((current) => {
                if (current !== null && typeof current === 'object') {
                    const existing = current;
                    if (existing.paymentId === record.paymentId) {
                        return existing;
                    }
                    conflict = existing;
                    return;
                }
                return record;
            });
            if (!res.committed) {
                if (!conflict) {
                    const fallback = await rtdb.ref(`paymentByTxnRef/${key}`).get();
                    conflict = fallback.exists() ? fallback.val() : null;
                }
                return { claimed: false, existing: conflict };
            }
            return {
                claimed: true,
                existing: res.snapshot.exists() ? res.snapshot.val() : record,
            };
        },
        async listAllPayments(limit = 200) {
            const snap = await rtdb.ref('payments').limitToLast(limit).get();
            if (!snap.exists())
                return [];
            const val = snap.val();
            return Object.values(val).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        },
        async listPaymentAuditLogs(limit = 200) {
            const snap = await rtdb.ref('paymentAuditLogs').limitToLast(limit).get();
            if (!snap.exists())
                return [];
            const val = snap.val();
            return Object.values(val).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
        },
        async appendPaymentAuditLog(entry) {
            const now = Date.now();
            const logId = `paylog_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
            const paymentAuditEntry = {
                id: logId,
                event: entry.event,
                actorUid: entry.actorUid,
                actorEmail: entry.actorEmail || '',
                outcome: entry.outcome,
                detail: entry.detail,
                paymentId: entry.paymentId || '',
                orderId: entry.orderId || '',
                createdAt: now,
            };
            const adminLogEntry = {
                id: logId,
                event: entry.event,
                actorUid: entry.actorUid,
                role: 'PAYMENT_SERVICE',
                outcome: entry.outcome,
                detail: entry.detail,
                timestamp: now,
            };
            try {
                await rtdb.ref(`paymentAuditLogs/${logId}`).set(paymentAuditEntry);
            }
            catch {
                // Non-fatal
            }
            try {
                await rtdb.ref(`adminLogs/${logId}`).set(adminLogEntry);
            }
            catch {
                // Non-fatal
            }
            try {
                await firestore.doc(`adminLogs/${logId}`).set(adminLogEntry);
            }
            catch {
                // Non-fatal
            }
        },
    };
}
//# sourceMappingURL=firebasePaymentStore.js.map