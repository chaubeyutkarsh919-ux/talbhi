import { ref, set, update } from 'firebase/database';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, rtdb } from './firebase';
import type { AdminNoteRecord, OrderRecord, UserProfile } from '../types/talbhi';

function safeRtdbWrite(op: () => Promise<void>): void {
  if (!rtdb) return;
  void op().catch(() => {
    // Non-fatal: RTDB instance or custom claims may still be initializing
  });
}

export function syncUserToRtdb(profile: Pick<UserProfile, 'id' | 'name' | 'email' | 'role' | 'vehicleLabel'>): void {
  if (!rtdb) return;
  safeRtdbWrite(() =>
    set(ref(rtdb!, `users/${profile.id}`), {
      id: profile.id,
      name: profile.name,
      email: profile.email,
      role: profile.role,
      vehicleLabel: profile.vehicleLabel || '',
      updatedAt: Date.now(),
    })
  );
}

export function syncOrderToRtdb(order: OrderRecord): void {
  if (!rtdb) return;
  const orderItemsMap: Record<string, unknown> = {};
  order.items.forEach((item, idx) => {
    const itemId = `item_${idx + 1}_${item.productId}`.slice(0, 64);
    orderItemsMap[itemId] = {
      id: itemId,
      order_id: order.orderId,
      customer_id: order.customer_id || order.userId,
      product_id: item.productId,
      product_name: item.name.slice(0, 120),
      quantity: item.quantity,
      unit_price: item.unitPrice,
    };
  });

  safeRtdbWrite(() =>
    set(ref(rtdb!, `orders/${order.orderId}`), {
      orderId: order.orderId,
      userId: order.userId,
      customer_id: order.customer_id || order.userId,
      delivery_partner_id: order.delivery_partner_id || '',
      customerName: order.customerName,
      receiverPhone: order.receiverPhone,
      deliveryAddress: order.deliveryAddress,
      deliveryInstructions: order.deliveryInstructions || '',
      courierName: order.courierName,
      courierVehicle: order.courierVehicle,
      total: order.total,
      status: order.status,
      progressPct: order.progressPct,
      etaMinutes: order.etaMinutes,
      reached_location: Boolean(order.reached_location),
      proof_image_url: order.proof_image_url || '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      orderItems: orderItemsMap,
    })
  );
}

export function syncOrderPatchToRtdb(
  orderId: string,
  patch: Record<string, unknown>
): void {
  if (!rtdb) return;
  safeRtdbWrite(() =>
    update(ref(rtdb!, `orders/${orderId}`), {
      ...patch,
      updatedAt: Date.now(),
    })
  );
}

export function syncMessageToRtdb(params: {
  messageId: string;
  orderId: string;
  userId: string;
  customerId: string;
  deliveryPartnerId: string;
  senderId: string;
  senderRole: 'delivery_partner' | 'system';
  senderName: string;
  body: string;
}): void {
  if (!rtdb) return;
  safeRtdbWrite(() =>
    set(ref(rtdb!, `messages/${params.orderId}/${params.messageId}`), {
      messageId: params.messageId,
      orderId: params.orderId,
      userId: params.userId,
      customer_id: params.customerId,
      delivery_partner_id: params.deliveryPartnerId,
      sender_id: params.senderId,
      senderRole: params.senderRole,
      senderName: params.senderName,
      body: params.body,
      createdAt: Date.now(),
    })
  );
}

export function syncDeliveryProofToRtdb(params: {
  orderId: string;
  customerId: string;
  deliveryPartnerId: string;
  imageUrl: string;
}): void {
  if (!rtdb) return;
  safeRtdbWrite(() =>
    set(ref(rtdb!, `deliveryProof/${params.orderId}`), {
      id: params.orderId,
      order_id: params.orderId,
      customer_id: params.customerId,
      delivery_partner_id: params.deliveryPartnerId,
      image_url: params.imageUrl,
      uploaded_at: Date.now(),
    })
  );
}

export function subscribeAdminNote(
  orderId: string,
  onData: (note: AdminNoteRecord | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'adminNotes', orderId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as AdminNoteRecord) : null);
    },
    () => {
      onData(null);
    }
  );
}

export async function saveAdminNote(params: {
  orderId: string;
  note: string;
  adminUid: string;
  adminEmail: string;
}): Promise<void> {
  const cleanNote = params.note.trim().slice(0, 2000);
  await setDoc(doc(db, 'adminNotes', params.orderId), {
    orderId: params.orderId,
    note: cleanNote,
    updatedByUid: params.adminUid,
    updatedByEmail: params.adminEmail.slice(0, 160),
    updatedAt: serverTimestamp(),
  });

  if (rtdb) {
    safeRtdbWrite(() =>
      set(ref(rtdb!, `adminNotes/${params.orderId}`), {
        orderId: params.orderId,
        note: cleanNote,
        updatedByUid: params.adminUid,
        updatedByEmail: params.adminEmail.slice(0, 160),
        updatedAt: Date.now(),
      })
    );
  }
}
