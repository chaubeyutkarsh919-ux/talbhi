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
        async appendPaymentAuditLog(entry) {
            const logId = `paylog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
            const logEntry = {
                id: logId,
                event: entry.event,
                actorUid: entry.actorUid,
                role: 'PAYMENT_SERVICE',
                outcome: entry.outcome,
                detail: entry.detail,
                timestamp: Date.now(),
            };
            try {
                await rtdb.ref(`adminLogs/${logId}`).set(logEntry);
            }
            catch {
                // Non-fatal
            }
            try {
                await firestore.doc(`adminLogs/${logId}`).set(logEntry);
            }
            catch {
                // Non-fatal
            }
        },
    };
}
//# sourceMappingURL=firebasePaymentStore.js.map