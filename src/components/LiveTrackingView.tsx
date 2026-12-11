import React, { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Camera,
  CheckCircle2,
  Clock,
  KeyRound,
  MapPin,
  Navigation,
  Package,
  PackageCheck,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isSafeImageUrl } from '../lib/imageUpload';
import {
  callGetPaymentStatus,
  formatPaymentStatusLabel,
  getPaymentStatusTone,
  subscribeOrderPaymentRecord,
} from '../lib/paymentClient';
import { syncOrderPatchToRtdb } from '../lib/rtdbSync';
import {
  CanonicalOrderStatus,
  formatDateTime,
  getStatusLabel,
  normalizeOrderStatus,
} from '../lib/orderStatus';
import { DeliveryChatPanel } from './DeliveryChatPanel';
import { DeliveryMapTracker } from './DeliveryMapTracker';
import { ProofImage } from './ProofImage';
import type {
  DeliveryProofRecord,
  OrderRecord,
  PaymentStatus,
  PaymentTransactionSummary,
  SiteMessagingConfig,
} from '../types/talbhi';

interface LiveTrackingViewProps {
  order: OrderRecord | null;
  currentUserUid: string | null;
  hasMapsApiKey: boolean;
  messagingConfig?: SiteMessagingConfig;
  onBrowseCatalog: () => void;
}

const TIMELINE_STEPS: Array<{
  status: Exclude<CanonicalOrderStatus, 'cancelled'>;
  label: string;
  detail: string;
}> = [
  { status: 'confirmed', label: 'Confirmed', detail: 'Order verified & queued at dispatch hub' },
  { status: 'processing', label: 'Processing', detail: 'Packed in sealed humidor pouch & assigned' },
  {
    status: 'out_for_delivery',
    label: 'Out for Delivery',
    detail: 'Delivery partner en route with doorstep PIN',
  },
  {
    status: 'delivered',
    label: 'Delivered',
    detail: 'Handoff completed with photo confirmation',
  },
];

function getStepIndex(status: OrderRecord['status']): number {
  const norm = normalizeOrderStatus(status);
  const idx = TIMELINE_STEPS.findIndex((s) => s.status === norm);
  return idx === -1 ? 0 : idx;
}

export const LiveTrackingView: React.FC<LiveTrackingViewProps> = ({
  order,
  currentUserUid,
  hasMapsApiKey,
  messagingConfig,
  onBrowseCatalog,
}) => {
  const [routeDistanceMeters, setRouteDistanceMeters] = useState<number | null>(null);
  const [updating, setUpdating] = useState(false);
  const [proofRecord, setProofRecord] = useState<DeliveryProofRecord | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [orderPaymentInfo, setOrderPaymentInfo] = useState<{
    paymentStatus: PaymentStatus | null;
    paymentId: string | null;
    transaction: PaymentTransactionSummary | null;
  }>({ paymentStatus: null, paymentId: null, transaction: null });

  useEffect(() => {
    if (!order?.orderId || !currentUserUid) {
      setOrderPaymentInfo({ paymentStatus: null, paymentId: null, transaction: null });
      return;
    }
    const unsub = subscribeOrderPaymentRecord(order.orderId, (data) => {
      if (data.paymentStatus || data.transaction) {
        setOrderPaymentInfo(data);
      }
    });
    let cancelled = false;
    callGetPaymentStatus({ orderId: order.orderId, paymentId: order.paymentId })
      .then((tx) => {
        if (cancelled) return;
        setOrderPaymentInfo({
          paymentStatus: tx.status,
          paymentId: tx.paymentId,
          transaction: tx,
        });
      })
      .catch(() => {
        // Fallback to RTDB subscription / Firestore order paymentStatus
      });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [order?.orderId, order?.paymentId, currentUserUid]);

  useEffect(() => {
    if (!order?.orderId || !currentUserUid) {
      setProofRecord(null);
      return;
    }

    const proofRef = doc(db, 'deliveryProofs', order.orderId);
    const unsub = onSnapshot(
      proofRef,
      (snap) => {
        if (snap.exists()) {
          setProofRecord(snap.data() as DeliveryProofRecord);
        } else {
          setProofRecord(null);
        }
      },
      () => {
        setProofRecord(null);
      }
    );
    return () => unsub();
  }, [order?.orderId, currentUserUid]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  const canonicalStatus = useMemo(
    () => (order ? normalizeOrderStatus(order.status) : 'confirmed'),
    [order?.status]
  );

  const activeIdx = useMemo(
    () => (order ? getStepIndex(order.status) : 0),
    [order?.status]
  );

  const rawProofUrl = proofRecord?.image_url || order?.proof_image_url || '';
  const safeProofUrl = isSafeImageUrl(rawProofUrl) ? rawProofUrl : '';

  const handleCancelOrder = async () => {
    if (!order || !['confirmed', 'packing'].includes(order.status)) return;
    setUpdating(true);
    try {
      await updateDoc(doc(db, 'orders', order.orderId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      syncOrderPatchToRtdb(order.orderId, { status: 'cancelled' });
    } catch (err) {
      setUpdating(false);
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
    }
    setUpdating(false);
  };

  if (!order) {
    return (
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center space-y-4">
          <Navigation className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
          <h2 className="text-2xl font-semibold text-stone-900 dark:text-stone-100">
            No Active Delivery Yet
          </h2>
          <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
            Place an order from the TALBHI catalog to track order stages, delivery partner updates, and photo confirmation here.
          </p>
          <button
            type="button"
            onClick={onBrowseCatalog}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
          >
            Browse Catalog
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <p className="text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums truncate">
            Order {order.orderId} · Placed {formatDateTime(order.createdAt)}
          </p>
          <h2 className="text-xl sm:text-3xl font-semibold text-stone-900 dark:text-stone-100 mt-1">
            {canonicalStatus === 'delivered'
              ? 'Delivered & Confirmed'
              : canonicalStatus === 'cancelled'
                ? 'Order Cancelled'
                : order.reached_location
                  ? 'Partner at Your Location'
                  : `${getStatusLabel(order.status)} · ${order.etaMinutes} min ETA`}
          </h2>
        </div>

        <div className="text-left sm:text-right">
          <p className="text-xs text-stone-500 dark:text-stone-400">Current Status</p>
          <p className="text-base font-semibold text-amber-800 dark:text-amber-400">
            {getStatusLabel(order.status)}
          </p>
        </div>
      </div>

      {messagingConfig?.broadcastEnabled && messagingConfig.broadcastBody.trim() && (
        <div className="bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 rounded-2xl px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-0.5">
            <p className="font-semibold text-amber-900 dark:text-amber-300">
              {messagingConfig.broadcastSenderLabel}
              {messagingConfig.broadcastTitle.trim() ? ` · ${messagingConfig.broadcastTitle.trim()}` : ''}
            </p>
            <p className="text-stone-800 dark:text-stone-200">{messagingConfig.broadcastBody}</p>
          </div>
          <span className="text-[11px] text-amber-800/80 dark:text-amber-400/80 shrink-0">
            One-Way Notice
          </span>
        </div>
      )}

      {/* Prominent Delivery Confirmation Banner when Delivered */}
      {canonicalStatus === 'delivered' && (
        <div className="bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/70 rounded-2xl p-5 sm:p-6">
          <div className="grid md:grid-cols-12 gap-6 items-center">
            <div className="md:col-span-7 space-y-4">
              <div className="flex items-center gap-2.5 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-6 h-6 shrink-0" />
                <div>
                  <h3 className="text-lg sm:text-xl font-semibold text-stone-900 dark:text-stone-100">
                    Delivery Confirmation
                  </h3>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Verified photo proof uploaded by {order.courierName}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2 border-t border-emerald-200/80 dark:border-emerald-800/50 text-xs">
                <div>
                  <dt className="text-stone-500 dark:text-stone-400">Order ID</dt>
                  <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
                    {order.orderId}
                  </dd>
                </div>
                <div>
                  <dt className="text-stone-500 dark:text-stone-400">Delivery Status</dt>
                  <dd className="font-semibold text-emerald-800 dark:text-emerald-300 mt-0.5">
                    Delivered
                  </dd>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-stone-500 dark:text-stone-400">Delivered At</dt>
                  <dd className="font-medium text-stone-900 dark:text-stone-100 mt-0.5 tabular-nums">
                    {formatDateTime(order.delivered_at || order.updatedAt)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="md:col-span-5">
              {safeProofUrl ? (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  className="group relative w-full h-48 sm:h-52 rounded-xl overflow-hidden border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-stone-900 block text-left"
                >
                  <ProofImage
                    src={safeProofUrl}
                    orderId={order.orderId}
                    alt={`Delivery confirmation proof for order ${order.orderId}`}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                  />
                  <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-black/60 text-white text-xs flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Camera className="w-3.5 h-3.5" />
                      <span>Delivery Proof Photo</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-stone-200">
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>Expand</span>
                    </span>
                  </div>
                </button>
              ) : (
                <div className="h-44 rounded-xl border border-dashed border-emerald-300 dark:border-emerald-800 flex flex-col items-center justify-center text-xs text-stone-500 dark:text-stone-400 gap-1.5">
                  <Camera className="w-6 h-6 text-emerald-600/60" />
                  <span>Proof photograph recorded</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-5">
          <DeliveryMapTracker
            order={order}
            hasMapsApiKey={hasMapsApiKey}
            onRoutePathReady={(_pts, dist) => {
              setRouteDistanceMeters(dist);
            }}
          />

          <div className="grid grid-cols-3 gap-3 bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400">ETA</p>
              <p className="text-lg font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums mt-0.5">
                {canonicalStatus === 'delivered' ? 'Arrived' : `${order.etaMinutes} min`}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400">Route Distance</p>
              <p className="text-lg font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums mt-0.5">
                {routeDistanceMeters ? `${(routeDistanceMeters / 1000).toFixed(1)} km` : '3.4 km'}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400">Progress</p>
              <p className="text-lg font-mono font-semibold text-amber-800 dark:text-amber-400 tabular-nums mt-0.5">
                {order.progressPct}%
              </p>
            </div>
          </div>

          <DeliveryChatPanel
            order={order}
            currentUserUid={currentUserUid}
            viewerRole="customer"
            messagingConfig={messagingConfig}
          />
        </div>

        <div className="lg:col-span-5 space-y-5">
          {/* Doorstep PIN + Delivery Partner + Address */}
          <div className="bg-stone-900 dark:bg-[#1E1D1B] border border-transparent dark:border-stone-800 text-stone-50 rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-stone-400">Delivery Partner</p>
                <p className="text-lg font-semibold mt-0.5">
                  {order.delivery_partner_id ? order.courierName : 'Pending Assignment'}
                </p>
                <p className="text-xs text-stone-300 mt-0.5">
                  {order.delivery_partner_id
                    ? order.courierVehicle
                    : 'An administrator will assign your rider shortly'}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-amber-400 flex items-center justify-end gap-1">
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Doorstep PIN</span>
                </p>
                <p className="text-2xl font-mono font-bold tracking-widest text-white tabular-nums mt-0.5">
                  {order.deliveryPin}
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-stone-800 text-xs text-stone-300 space-y-1.5">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0 break-words">
                  <p className="text-white font-semibold">
                    {order.addressLabel || 'Delivery Address'} · {order.houseFlatNo}
                    {order.floor ? `, ${order.floor}` : ''}
                  </p>
                  <p>{order.deliveryAddress}</p>
                  {order.landmark && (
                    <p className="text-stone-400">Landmark: {order.landmark}</p>
                  )}
                  <p className="text-stone-400">
                    Receiver: {order.customerName} · {order.receiverPhone}
                  </p>
                  {order.deliveryInstructions && (
                    <p className="text-amber-300">
                      Instructions: {order.deliveryInstructions}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 4-Stage Delivery Timeline */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Delivery Progress
              </h3>
              <span className="text-xs font-mono text-stone-500 dark:text-stone-400 tabular-nums">
                ₹{order.total.toFixed(2)}
              </span>
            </div>

            {canonicalStatus === 'cancelled' ? (
              <div className="flex items-center gap-3 p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-sm text-red-800 dark:text-red-300">
                <XCircle className="w-5 h-5 shrink-0" />
                <span>This order was cancelled prior to courier dispatch.</span>
              </div>
            ) : (
              <ol className="space-y-4">
                {TIMELINE_STEPS.map((step, index) => {
                  const completed = index <= activeIdx;
                  const isCurrent =
                    index === activeIdx && canonicalStatus !== 'delivered';
                  return (
                    <li key={step.status} className="flex items-start gap-3.5">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                          completed
                            ? isCurrent
                              ? 'bg-amber-700 text-white'
                              : 'bg-emerald-700 text-white'
                            : 'bg-stone-100 dark:bg-stone-900 text-stone-400 border border-stone-200 dark:border-stone-700'
                        }`}
                      >
                        {completed ? (
                          isCurrent ? (
                            <Clock className="w-3.5 h-3.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )
                        ) : (
                          <PackageCheck className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 pb-3 border-b border-stone-100 dark:border-stone-800 last:border-b-0 last:pb-0">
                        <p
                          className={`text-sm font-medium ${
                            completed
                              ? 'text-stone-900 dark:text-stone-100'
                              : 'text-stone-400 dark:text-stone-500'
                          }`}
                        >
                          {step.label}
                        </p>
                        <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                          {step.detail}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            {['confirmed', 'packing'].includes(order.status) && (
              <button
                type="button"
                disabled={updating}
                onClick={() => void handleCancelOrder()}
                className="w-full min-h-[44px] rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-300 hover:border-red-200 dark:hover:border-red-800 transition-colors"
              >
                Cancel Order Before Dispatch
              </button>
            )}
          </div>

          {/* Ordered Items & Totals */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Items in This Order
              </h3>
            </div>

            <ul className="divide-y divide-stone-100 dark:divide-stone-800">
              {order.items.map((item) => (
                <li
                  key={item.productId}
                  className="py-2.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-stone-900 dark:text-stone-100 truncate">
                      {item.name}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      Qty {item.quantity} × ₹{item.unitPrice.toFixed(0)}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums shrink-0">
                    ₹{(item.quantity * item.unitPrice).toFixed(0)}
                  </span>
                </li>
              ))}
            </ul>

            <div className="pt-3 border-t border-stone-200 dark:border-stone-800 space-y-1 text-xs text-stone-600 dark:text-stone-400">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">₹{order.subtotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>Excise &amp; Cess</span>
                <span className="font-mono tabular-nums">₹{order.exciseTax.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery Fee</span>
                <span className="font-mono tabular-nums">
                  {order.deliveryFee === 0 ? 'Free' : `₹${order.deliveryFee.toFixed(2)}`}
                </span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-stone-900 dark:text-stone-100 pt-1.5">
                <span>Total ({order.paymentMethod.replace(/_/g, ' ')})</span>
                <span className="font-mono tabular-nums">₹{order.total.toFixed(2)}</span>
              </div>
            </div>

            {(orderPaymentInfo.paymentStatus || order.paymentStatus || orderPaymentInfo.transaction) && (
              <div className="pt-3 border-t border-stone-200 dark:border-stone-800 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-stone-800 dark:text-stone-200">
                    Payment Status
                  </span>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                      orderPaymentInfo.paymentStatus || order.paymentStatus
                    )}`}
                  >
                    {formatPaymentStatusLabel(orderPaymentInfo.paymentStatus || order.paymentStatus)}
                  </span>
                </div>

                {(orderPaymentInfo.paymentStatus || order.paymentStatus) === 'UNDER_REVIEW' && (
                  <p className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/50 text-amber-950 dark:text-amber-200 leading-relaxed">
                    Your UPI transaction reference is under administrator reconciliation. Dispatch begins once payment is marked <strong>VERIFIED</strong>.
                  </p>
                )}

                {(orderPaymentInfo.paymentStatus || order.paymentStatus) === 'REJECTED' && (
                  <p className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 leading-relaxed">
                    {orderPaymentInfo.transaction?.rejectedReason ||
                      'Payment could not be verified against bank records.'}
                  </p>
                )}

                {orderPaymentInfo.transaction && (
                  <dl className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1">
                    <div className="flex justify-between gap-2">
                      <dt className="text-stone-500 dark:text-stone-400">Payment ID</dt>
                      <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                        {orderPaymentInfo.transaction.paymentId}
                      </dd>
                    </div>
                    {orderPaymentInfo.transaction.transactionReference && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500 dark:text-stone-400">UPI / UTR Ref</dt>
                        <dd className="font-mono font-semibold text-stone-800 dark:text-stone-200 truncate">
                          {orderPaymentInfo.transaction.transactionReference}
                        </dd>
                      </div>
                    )}
                    {orderPaymentInfo.transaction.razorpayPaymentId && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500 dark:text-stone-400">Razorpay Ref</dt>
                        <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                          {orderPaymentInfo.transaction.razorpayPaymentId}
                        </dd>
                      </div>
                    )}
                    {orderPaymentInfo.transaction.refundId && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500 dark:text-stone-400">Refund ID</dt>
                        <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                          {orderPaymentInfo.transaction.refundId}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Proof Lightbox Modal */}
      {lightboxOpen && safeProofUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delivery proof photograph"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-w-2xl w-full bg-white dark:bg-[#1A1918] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Delivery Confirmation · {order.orderId}
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Delivered {formatDateTime(order.delivered_at || order.updatedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close photo preview"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ProofImage
              src={safeProofUrl}
              orderId={order.orderId}
              alt={`Proof of delivery for ${order.orderId}`}
              className="w-full max-h-[75vh] object-contain bg-stone-950"
            />
          </div>
        </div>
      )}
    </section>
  );
};
