import { doc, serverTimestamp, setDoc, WriteBatch } from 'firebase/firestore';
import { db } from './firebase';
import { syncMessageToRtdb } from './rtdbSync';
import type { OrderRecord } from '../types/talbhi';

export function buildDeliveryMessageDoc(params: {
  order: OrderRecord;
  senderUid: string;
  senderRole: 'delivery_partner' | 'system';
  senderName: string;
  text: string;
  deliveryPartnerId?: string;
}) {
  const cleanText = params.text.trim().slice(0, 500);
  const cleanName = params.senderName.trim().slice(0, 80) || 'TALBHI Dispatch';
  const messageId = `msg_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  const customerId = params.order.customer_id || params.order.userId;
  const partnerId =
    params.deliveryPartnerId !== undefined
      ? params.deliveryPartnerId
      : params.order.delivery_partner_id || '';

  const payload = {
    messageId,
    orderId: params.order.orderId,
    userId: params.order.userId,
    customer_id: customerId,
    delivery_partner_id: partnerId,
    sender_id: params.senderUid,
    senderRole: params.senderRole,
    sender_role: params.senderRole,
    senderName: cleanName,
    body: cleanText,
    message: cleanText,
    createdAt: serverTimestamp(),
  };

  return {
    messageId,
    ref: doc(db, 'orders', params.order.orderId, 'messages', messageId),
    payload,
    rtdbPayload: {
      messageId,
      orderId: params.order.orderId,
      userId: params.order.userId,
      customerId,
      deliveryPartnerId: partnerId,
      senderId: params.senderUid,
      senderRole: params.senderRole,
      senderName: cleanName,
      body: cleanText,
    },
  };
}

export async function createDeliveryMessage(params: {
  order: OrderRecord;
  senderUid: string;
  senderRole: 'delivery_partner' | 'system';
  senderName: string;
  text: string;
  deliveryPartnerId?: string;
}) {
  const { ref, payload, rtdbPayload } = buildDeliveryMessageDoc(params);
  await setDoc(ref, payload);
  syncMessageToRtdb(rtdbPayload);
}

export function queueDeliveryMessageInBatch(
  batch: WriteBatch,
  params: {
    order: OrderRecord;
    senderUid: string;
    senderRole: 'delivery_partner' | 'system';
    senderName: string;
    text: string;
    deliveryPartnerId?: string;
  }
) {
  const { ref, payload, rtdbPayload } = buildDeliveryMessageDoc(params);
  batch.set(ref, payload);
  syncMessageToRtdb(rtdbPayload);
}
