import React, { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  Bike,
  Camera,
  CheckCircle2,
  MapPin,
  Navigation,
  Package,
  Phone,
  ShieldAlert,
  Truck,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { queueDeliveryMessageInBatch } from '../lib/deliveryMessages';
import { isSafeImageUrl, uploadDeliveryProofImage } from '../lib/imageUpload';
import { syncDeliveryProofToRtdb, syncOrderPatchToRtdb } from '../lib/rtdbSync';
import {
  formatDateTime,
  getStatusLabel,
  isTerminalStatus,
  normalizeOrderStatus,
} from '../lib/orderStatus';
import { DeliveryChatPanel } from './DeliveryChatPanel';
import { ProofImage } from './ProofImage';
import type { DeliveryProofRecord, OrderRecord, SiteMessagingConfig, UserProfile } from '../types/talbhi';

interface DeliveryPartnerDashboardProps {
  currentUser: UserProfile;
  assignedOrders: OrderRecord[];
  messagingConfig?: SiteMessagingConfig;
}

export const DeliveryPartnerDashboard: React.FC<DeliveryPartnerDashboardProps> = ({
  currentUser,
  assignedOrders,
  messagingConfig,
}) => {
  const [tab, setTab] = useState<'active' | 'completed'>('active');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [proofDoc, setProofDoc] = useState<DeliveryProofRecord | null>(null);

  const activeOrders = useMemo(
    () => assignedOrders.filter((o) => !isTerminalStatus(o.status)),
    [assignedOrders]
  );

  const completedOrders = useMemo(
    () => assignedOrders.filter((o) => isTerminalStatus(o.status)),
    [assignedOrders]
  );

  const visibleList = tab === 'active' ? activeOrders : completedOrders;

  const selectedOrder = useMemo(() => {
    if (visibleList.length === 0) return null;
    if (selectedOrderId) {
      const found = visibleList.find((o) => o.orderId === selectedOrderId);
      if (found) return found;
    }
    return visibleList[0];
  }, [visibleList, selectedOrderId]);

  useEffect(() => {
    if (!selectedOrder?.orderId) {
      setProofDoc(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'deliveryProofs', selectedOrder.orderId),
      (snap) => {
        setProofDoc(snap.exists() ? (snap.data() as DeliveryProofRecord) : null);
      },
      () => setProofDoc(null)
    );
    return () => unsub();
  }, [selectedOrder?.orderId]);

  const safeProofUrl = useMemo(() => {
    const raw = proofDoc?.image_url || selectedOrder?.proof_image_url || '';
    return isSafeImageUrl(raw) ? raw : '';
  }, [proofDoc?.image_url, selectedOrder?.proof_image_url]);

  const handleMarkProcessing = async (order: OrderRecord) => {
    setActionError(null);
    setBusyAction('processing');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.orderId), {
        status: 'processing',
        progressPct: 35,
        etaMinutes: 16,
        updatedAt: serverTimestamp(),
      });
      queueDeliveryMessageInBatch(batch, {
        order,
        senderUid: currentUser.id,
        senderRole: 'system',
        senderName: currentUser.name,
        deliveryPartnerId: currentUser.id,
        text: `${currentUser.name} is packing & verifying your order at the hub.`,
      });
      await batch.commit();
      syncOrderPatchToRtdb(order.orderId, {
        status: 'processing',
        progressPct: 35,
        etaMinutes: 16,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update status.');
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartDelivery = async (order: OrderRecord) => {
    setActionError(null);
    setBusyAction('start_delivery');
    const midLat = (order.originLat + order.destinationLat) / 2;
    const midLng = (order.originLng + order.destinationLng) / 2;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.orderId), {
        status: 'out_for_delivery',
        progressPct: 60,
        etaMinutes: 10,
        courierLat: midLat,
        courierLng: midLng,
        updatedAt: serverTimestamp(),
      });
      queueDeliveryMessageInBatch(batch, {
        order,
        senderUid: currentUser.id,
        senderRole: 'system',
        senderName: currentUser.name,
        deliveryPartnerId: currentUser.id,
        text: `${currentUser.name} started delivery and is on the way to your address.`,
      });
      await batch.commit();
      syncOrderPatchToRtdb(order.orderId, {
        status: 'out_for_delivery',
        progressPct: 60,
        etaMinutes: 10,
        courierLat: midLat,
        courierLng: midLng,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start delivery.');
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleReachedLocation = async (order: OrderRecord) => {
    setActionError(null);
    setBusyAction('reached');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.orderId), {
        status: 'out_for_delivery',
        reached_location: true,
        progressPct: 92,
        etaMinutes: 2,
        courierLat: order.destinationLat,
        courierLng: order.destinationLng,
        updatedAt: serverTimestamp(),
      });
      queueDeliveryMessageInBatch(batch, {
        order,
        senderUid: currentUser.id,
        senderRole: 'system',
        senderName: currentUser.name,
        deliveryPartnerId: currentUser.id,
        text: `${currentUser.name} has reached your delivery location.`,
      });
      await batch.commit();
      syncOrderPatchToRtdb(order.orderId, {
        status: 'out_for_delivery',
        reached_location: true,
        progressPct: 92,
        etaMinutes: 2,
        courierLat: order.destinationLat,
        courierLng: order.destinationLng,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to mark arrival.');
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleProofFileChange = async (
    order: OrderRecord,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setActionError(null);
    setUploadingProof(true);
    try {
      const customerId = order.customer_id || order.userId;
      const { imageUrl } = await uploadDeliveryProofImage(order.orderId, file, {
        customerId,
        deliveryPartnerId: currentUser.id,
      });
      const batch = writeBatch(db);
      batch.set(doc(db, 'deliveryProofs', order.orderId), {
        id: order.orderId,
        order_id: order.orderId,
        customer_id: customerId,
        delivery_partner_id: currentUser.id,
        image_url: imageUrl,
        uploaded_at: serverTimestamp(),
      });
      batch.update(doc(db, 'orders', order.orderId), {
        proof_image_url: imageUrl,
        proof_uploaded_at: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      syncDeliveryProofToRtdb({
        orderId: order.orderId,
        customerId,
        deliveryPartnerId: currentUser.id,
        imageUrl,
      });
      syncOrderPatchToRtdb(order.orderId, {
        proof_image_url: imageUrl,
        proof_uploaded_at: Date.now(),
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to validate and upload proof image.'
      );
      if (!(err instanceof Error && err.message.includes('limit'))) {
        handleFirestoreError(err, OperationType.WRITE, `deliveryProofs/${order.orderId}`);
      }
    } finally {
      setUploadingProof(false);
    }
  };

  const handleCompleteDelivery = async (order: OrderRecord) => {
    if (!safeProofUrl) {
      setActionError('Upload a proof-of-delivery photograph before marking this order delivered.');
      return;
    }

    setActionError(null);
    setBusyAction('delivered');
    try {
      const batch = writeBatch(db);
      queueDeliveryMessageInBatch(batch, {
        order,
        senderUid: currentUser.id,
        senderRole: 'system',
        senderName: currentUser.name,
        deliveryPartnerId: currentUser.id,
        text: `Delivery completed by ${currentUser.name} with photo confirmation.`,
      });
      batch.update(doc(db, 'orders', order.orderId), {
        status: 'delivered',
        progressPct: 100,
        etaMinutes: 0,
        reached_location: true,
        courierLat: order.destinationLat,
        courierLng: order.destinationLng,
        proof_image_url: safeProofUrl,
        delivered_at: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      syncOrderPatchToRtdb(order.orderId, {
        status: 'delivered',
        progressPct: 100,
        etaMinutes: 0,
        reached_location: true,
        courierLat: order.destinationLat,
        courierLng: order.destinationLng,
        proof_image_url: safeProofUrl,
        delivered_at: Date.now(),
      });
      setTab('completed');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to complete delivery.');
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
            Delivery Partner Dispatch
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
            Assigned Deliveries
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
            Signed in as {currentUser.name} · {currentUser.vehicleLabel || 'TALBHI Rider'}
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
              tab === 'active'
                ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            Active ({activeOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('completed')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
              tab === 'completed'
                ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                : 'text-stone-600 dark:text-stone-400'
            }`}
          >
            Completed ({completedOrders.length})
          </button>
        </div>
      </div>

      {visibleList.length === 0 ? (
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center space-y-3">
          <Bike className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
          <h2 className="text-xl font-semibold text-stone-900 dark:text-stone-100">
            {tab === 'active' ? 'No Active Assigned Orders' : 'No Completed Deliveries Yet'}
          </h2>
          <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
            {tab === 'active'
              ? 'Orders assigned to you by an administrator will appear here automatically with customer instructions and route controls.'
              : 'Completed orders with uploaded proof photos will be archived here.'}
          </p>
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Mobile-First Assigned Order Selector Cards */}
          <div className="lg:col-span-4 space-y-3">
            {visibleList.map((order) => {
              const isSelected = selectedOrder?.orderId === order.orderId;
              const norm = normalizeOrderStatus(order.status);
              return (
                <button
                  key={order.orderId}
                  type="button"
                  onClick={() => setSelectedOrderId(order.orderId)}
                  className={`w-full text-left p-4 rounded-2xl border transition-all space-y-2 ${
                    isSelected
                      ? 'bg-stone-900 text-white border-stone-900 dark:bg-[#23211E] dark:border-amber-600/60 shadow-sm'
                      : 'bg-white dark:bg-[#1A1918] text-stone-900 dark:text-stone-100 border-stone-200 dark:border-stone-800 hover:border-stone-300 dark:hover:border-stone-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold">{order.orderId}</span>
                    <span
                      className={`font-semibold ${
                        isSelected
                          ? 'text-amber-300'
                          : norm === 'delivered'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-800 dark:text-amber-400'
                      }`}
                    >
                      {getStatusLabel(order.status)}
                    </span>
                  </div>
                  <p className="text-sm font-semibold truncate">{order.customerName}</p>
                  <p
                    className={`text-xs truncate ${
                      isSelected ? 'text-stone-300' : 'text-stone-500 dark:text-stone-400'
                    }`}
                  >
                    {order.houseFlatNo} · {order.deliveryAddress}
                  </p>
                  <p
                    className={`text-xs font-mono tabular-nums ${
                      isSelected ? 'text-stone-300' : 'text-stone-600 dark:text-stone-300'
                    }`}
                  >
                    {order.items.reduce((sum, i) => sum + i.quantity, 0)} pack(s) · ₹
                    {order.total.toFixed(2)}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Assignment Control Workspace */}
          {selectedOrder && (
            <div className="lg:col-span-8 space-y-5">
              {/* Customer, Instructions & Items Card */}
              <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-stone-200 dark:border-stone-800">
                  <div>
                    <p className="text-xs font-mono text-stone-500 dark:text-stone-400">
                      {selectedOrder.orderId} · Placed {formatDateTime(selectedOrder.createdAt)}
                    </p>
                    <h2 className="text-xl font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
                      {selectedOrder.customerName}
                    </h2>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-xs text-stone-500 dark:text-stone-400">Doorstep PIN</p>
                    <p className="text-xl font-mono font-bold tracking-widest text-amber-800 dark:text-amber-400 tabular-nums">
                      {selectedOrder.deliveryPin}
                    </p>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-stone-500 dark:text-stone-400 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                      <span>Delivery Address ({selectedOrder.addressLabel})</span>
                    </p>
                    <p className="font-medium text-stone-900 dark:text-stone-100">
                      {selectedOrder.houseFlatNo}
                      {selectedOrder.floor ? `, ${selectedOrder.floor}` : ''}
                    </p>
                    <p className="text-xs text-stone-600 dark:text-stone-400">
                      {selectedOrder.deliveryAddress}
                    </p>
                    {selectedOrder.landmark && (
                      <p className="text-xs text-stone-500 dark:text-stone-400">
                        Landmark: {selectedOrder.landmark}
                      </p>
                    )}
                    <p className="text-xs text-stone-700 dark:text-stone-300 flex items-center gap-1 pt-1">
                      <Phone className="w-3.5 h-3.5 text-stone-400" />
                      <span className="font-mono">{selectedOrder.receiverPhone}</span>
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
                      Delivery Instructions
                    </p>
                    <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/50 text-xs text-amber-950 dark:text-amber-200">
                      {selectedOrder.deliveryInstructions ||
                        'No special instructions provided. Verify 4-digit doorstep PIN on handoff.'}
                    </div>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Payment:{' '}
                      <span className="font-medium text-stone-800 dark:text-stone-200 uppercase">
                        {selectedOrder.paymentMethod.replace(/_/g, ' ')}
                      </span>{' '}
                      · Total ₹{selectedOrder.total.toFixed(2)}
                    </p>
                  </div>
                </div>

                {/* Ordered Products & Quantities */}
                <div className="pt-4 border-t border-stone-200 dark:border-stone-800 space-y-2.5">
                  <p className="text-xs font-medium text-stone-500 dark:text-stone-400 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5" />
                    <span>Ordered Items</span>
                  </p>
                  <ul className="grid sm:grid-cols-2 gap-2">
                    {selectedOrder.items.map((item) => (
                      <li
                        key={item.productId}
                        className="px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-medium text-stone-900 dark:text-stone-100 truncate">
                          {item.name}
                        </span>
                        <span className="font-mono font-semibold text-amber-800 dark:text-amber-400 shrink-0 tabular-nums">
                          ×{item.quantity}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Status Progression & Proof-of-Delivery Upload */}
                {!isTerminalStatus(selectedOrder.status) ? (
                  <div className="pt-4 border-t border-stone-200 dark:border-stone-800 space-y-5">
                    {actionError && (
                      <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{actionError}</span>
                      </div>
                    )}

                    {/* Step 1-3 Quick Status Actions */}
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-stone-700 dark:text-stone-300">
                        1. Update Delivery Progress
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {normalizeOrderStatus(selectedOrder.status) === 'confirmed' && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleMarkProcessing(selectedOrder)}
                            className="min-h-[44px] px-4 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50 transition-colors"
                          >
                            {busyAction === 'processing' ? 'Updating...' : 'Mark Processing'}
                          </button>
                        )}

                        {['confirmed', 'processing'].includes(
                          normalizeOrderStatus(selectedOrder.status)
                        ) && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleStartDelivery(selectedOrder)}
                            className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5"
                          >
                            <Truck className="w-4 h-4" />
                            <span>
                              {busyAction === 'start_delivery'
                                ? 'Starting...'
                                : 'Start Delivery'}
                            </span>
                          </button>
                        )}

                        {normalizeOrderStatus(selectedOrder.status) === 'out_for_delivery' &&
                          !selectedOrder.reached_location && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleReachedLocation(selectedOrder)}
                              className="min-h-[44px] px-4 py-2 rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5"
                            >
                              <Navigation className="w-4 h-4" />
                              <span>
                                {busyAction === 'reached'
                                  ? 'Notifying...'
                                  : 'Reached Location'}
                              </span>
                            </button>
                          )}
                      </div>
                    </div>

                    {/* Step 4: Mandatory Proof-of-Delivery Photo Upload */}
                    <div className="space-y-3 p-4 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                            <Camera className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                            <span>2. Proof of Delivery Photo (Required Before Completion)</span>
                          </p>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                            Capture or upload a clear photo of the delivered package or doorstep location (JPEG, PNG, WebP).
                          </p>
                        </div>

                        <label className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-stone-700 cursor-pointer whitespace-nowrap shrink-0">
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {uploadingProof
                              ? 'Uploading Photo...'
                              : safeProofUrl
                                ? 'Replace Photo'
                                : 'Upload Delivery Photo'}
                          </span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            capture="environment"
                            disabled={uploadingProof}
                            onChange={(e) => void handleProofFileChange(selectedOrder, e)}
                            className="sr-only"
                          />
                        </label>
                      </div>

                      {safeProofUrl && (
                        <div className="flex items-center gap-4 pt-2">
                          <ProofImage
                            src={safeProofUrl}
                            orderId={selectedOrder.orderId}
                            alt={`Uploaded proof for ${selectedOrder.orderId}`}
                            className="w-28 h-20 rounded-lg object-cover border border-stone-300 dark:border-stone-700 shrink-0"
                          />
                          <div className="text-xs space-y-0.5">
                            <p className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Proof photo saved &amp; linked to {selectedOrder.orderId}</span>
                            </p>
                            <p className="text-stone-500 dark:text-stone-400">
                              Ready to complete delivery.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Step 5: Complete Delivery Button */}
                    <button
                      type="button"
                      disabled={!safeProofUrl || busyAction !== null || uploadingProof}
                      onClick={() => void handleCompleteDelivery(selectedOrder)}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-500 disabled:cursor-not-allowed text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {busyAction === 'delivered'
                          ? 'Completing Delivery...'
                          : safeProofUrl
                            ? 'Mark Order as Delivered'
                            : 'Upload Proof Photo First to Mark Delivered'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="pt-4 border-t border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {getStatusLabel(selectedOrder.status)} ·{' '}
                          {formatDateTime(selectedOrder.delivered_at || selectedOrder.updatedAt)}
                        </span>
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        Proof of delivery and chat history are locked.
                      </p>
                    </div>
                    {safeProofUrl && (
                      <ProofImage
                        src={safeProofUrl}
                        orderId={selectedOrder.orderId}
                        alt={`Proof for ${selectedOrder.orderId}`}
                        className="w-24 h-16 rounded-lg object-cover border border-stone-200 dark:border-stone-700 shrink-0"
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Partner One-Way Chat Sender */}
              <DeliveryChatPanel
                order={selectedOrder}
                currentUserUid={currentUser.id}
                viewerRole="delivery_partner"
                partnerDisplayName={currentUser.name}
                messagingConfig={messagingConfig}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
};
