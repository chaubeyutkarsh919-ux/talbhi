import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  callCreatePaymentOrder,
  callGetPaymentStatus,
  callVerifyPayment,
  clearPendingCheckoutSession,
  formatPaymentStatusLabel,
  getPaymentStatusTone,
  loadPendingCheckoutSession,
  loadRazorpayCheckoutScript,
  savePendingCheckoutSession,
  type PendingCheckoutSession,
} from '../lib/paymentClient';
import { syncOrderToRtdb } from '../lib/rtdbSync';
import { DISPATCH_HUB } from '../data/catalog';
import type {
  CartItem,
  OrderRecord,
  PaymentMethod,
  PaymentTransactionSummary,
  SavedAddress,
} from '../types/talbhi';

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  items: CartItem[];
  stockById: Record<string, number>;
  user: User | null;
  activeAddress: SavedAddress | null;
  addresses: SavedAddress[];
  onSelectAddress: (addressId: string) => void;
  onOpenNewAddress: () => void;
  onEditAddress: (address: SavedAddress) => void;
  onUpdateQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onSignIn: () => Promise<void>;
  onOrderCreated: (order: OrderRecord) => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  open,
  onClose,
  items,
  stockById,
  user,
  activeAddress,
  addresses,
  onSelectAddress,
  onOpenNewAddress,
  onEditAddress,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onSignIn,
  onOrderCreated,
}) => {
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi_instant');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [paymentPhase, setPaymentPhase] = useState<
    | 'idle'
    | 'creating_order'
    | 'checkout_open'
    | 'verifying'
    | 'success'
    | 'failed'
    | 'cancelled'
    | 'pending_recovery'
  >('idle');
  const [activeTransaction, setActiveTransaction] =
    useState<PaymentTransactionSummary | null>(null);
  const [completedOrder, setCompletedOrder] = useState<OrderRecord | null>(null);
  const [pendingSession, setPendingSession] = useState<PendingCheckoutSession | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  useEffect(() => {
    if (!open || !user?.uid) return;
    const saved = loadPendingCheckoutSession(user.uid);
    setPendingSession(saved);
  }, [open, user?.uid]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && paymentPhase !== 'verifying') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, paymentPhase]);

  if (!open) return null;

  const isOnlineRazorpay = paymentMethod !== 'cash_on_delivery';
  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const exciseTax = Number((subtotal * 0.12).toFixed(2));
  const deliveryFee = subtotal >= 500 || subtotal === 0 ? 0 : 35;
  const total = Number((subtotal + exciseTax + deliveryFee).toFixed(2));

  const hasStockConflict = items.some((item) => {
    const available = stockById[item.product.id] ?? item.product.stockCount;
    return item.quantity > available;
  });

  const buildOrderDocPayload = (orderId: string) => {
    if (!user || !activeAddress) return null;
    const deliveryPin = String(Math.floor(1000 + Math.random() * 9000));

    const addressLabel =
      activeAddress.label === 'Other' && activeAddress.customLabel
        ? activeAddress.customLabel
        : activeAddress.label;

    const fullAddressLine = [
      activeAddress.houseFlatNo,
      activeAddress.floor,
      activeAddress.apartmentRoadArea,
      activeAddress.formattedAddress,
    ]
      .filter(Boolean)
      .join(', ')
      .slice(0, 260);

    const itemsSummary = items
      .map((i) => `${i.quantity}x ${i.product.name}`)
      .join(', ')
      .slice(0, 300);

    const boundedItems = items.slice(0, 10).map((i) => ({
      productId: i.product.id,
      name: i.product.name,
      quantity: i.quantity,
      unitPrice: i.product.price,
    }));

    return {
      orderId,
      userId: user.uid,
      customer_id: user.uid,
      delivery_partner_id: '',
      customerName: activeAddress.receiverName.slice(0, 80),
      receiverPhone: activeAddress.receiverPhone.slice(0, 20),
      addressLabel: addressLabel.slice(0, 40),
      houseFlatNo: activeAddress.houseFlatNo.slice(0, 100),
      floor: (activeAddress.floor || '').slice(0, 40),
      landmark: (activeAddress.landmark || '').slice(0, 120),
      deliveryAddress: fullAddressLine,
      deliveryInstructions: (activeAddress.deliveryInstructions || '').slice(0, 200),
      destinationLat: activeAddress.lat,
      destinationLng: activeAddress.lng,
      originLat: DISPATCH_HUB.lat,
      originLng: DISPATCH_HUB.lng,
      courierLat: DISPATCH_HUB.lat,
      courierLng: DISPATCH_HUB.lng,
      courierName: 'Pending Assignment',
      courierVehicle: 'Awaiting Partner Dispatch',
      itemsSummary,
      items: boundedItems,
      subtotal: Number(subtotal.toFixed(2)),
      deliveryFee,
      exciseTax,
      total,
      total_amount: total,
      paymentMethod,
      deliveryPin,
      status: 'confirmed' as const,
      progressPct: 10,
      etaMinutes: 20,
      reached_location: false,
      proof_image_url: '',
      proof_uploaded_at: null,
      delivered_at: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  };

  const commitFirestoreOrder = async (
    orderDocPayload: NonNullable<ReturnType<typeof buildOrderDocPayload>>,
    syncRtdb: boolean
  ) => {
    if (!user) return;
    await runTransaction(db, async (tx) => {
      const existingOrderSnap = await tx.get(doc(db, 'orders', orderDocPayload.orderId));
      if (existingOrderSnap.exists()) {
        return; // Idempotent guard against duplicate Firestore order writes
      }

      const invRefs = items.map((item) => doc(db, 'inventory', item.product.id));
      const invSnaps = await Promise.all(invRefs.map((ref) => tx.get(ref)));

      const stockUpdates = items.map((item, idx) => {
        const snap = invSnaps[idx];
        const currentStock = snap.exists()
          ? Number(snap.data().stockCount ?? 0)
          : item.product.stockCount;
        if (currentStock < item.quantity) {
          throw new Error(`STOCK_SHORTAGE:${item.product.name}:${currentStock}`);
        }
        return {
          ref: invRefs[idx],
          exists: snap.exists(),
          productId: item.product.id,
          nextStock: currentStock - item.quantity,
        };
      });

      tx.set(doc(db, 'orders', orderDocPayload.orderId), orderDocPayload);

      orderDocPayload.items.forEach((lineItem, idx) => {
        const itemId = `item_${idx + 1}_${lineItem.productId}`.slice(0, 64);
        tx.set(doc(db, 'orders', orderDocPayload.orderId, 'orderItems', itemId), {
          id: itemId,
          order_id: orderDocPayload.orderId,
          customer_id: user.uid,
          product_id: lineItem.productId,
          product_name: lineItem.name.slice(0, 120),
          quantity: lineItem.quantity,
          unit_price: lineItem.unitPrice,
        });
      });

      for (const upd of stockUpdates) {
        if (upd.exists) {
          tx.update(upd.ref, {
            stockCount: upd.nextStock,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(upd.ref, {
            productId: upd.productId,
            stockCount: upd.nextStock,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    if (syncRtdb) {
      syncOrderToRtdb(orderDocPayload);
    }
  };

  const handleCheckPaymentStatus = async (target?: {
    paymentId?: string;
    orderId?: string;
  }) => {
    const pid = target?.paymentId || activeTransaction?.paymentId || pendingSession?.paymentId;
    const oid = target?.orderId || activeTransaction?.orderId || pendingSession?.orderId;
    if (!pid && !oid) return;

    setCheckingStatus(true);
    setCheckoutError(null);
    try {
      const latest = await callGetPaymentStatus({ paymentId: pid, orderId: oid });
      setActiveTransaction(latest);
      if (latest.status === 'PAID') {
        if (user) clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        const orderPayload = items.length > 0 ? buildOrderDocPayload(latest.orderId) : null;
        if (orderPayload) {
          await commitFirestoreOrder(orderPayload, false);
          onClearCart();
          setCompletedOrder(orderPayload);
        }
        setPaymentPhase('success');
      } else if (latest.status === 'FAILED') {
        setPaymentPhase('failed');
      } else if (latest.status === 'CANCELLED') {
        setPaymentPhase('cancelled');
      } else {
        setPaymentPhase('pending_recovery');
      }
    } catch (err) {
      setCheckoutError(
        err instanceof Error ? err.message : 'Unable to fetch current payment status.'
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleCheckout = async (retryOrderId?: string) => {
    if (!user || !activeAddress || items.length === 0 || hasStockConflict) return;
    setCheckoutError(null);
    setPlacingOrder(true);

    const orderId = retryOrderId || `TB-${Date.now().toString(36).toUpperCase()}`;
    const orderDocPayload = buildOrderDocPayload(orderId);
    if (!orderDocPayload) {
      setPlacingOrder(false);
      return;
    }

    // Cash on Delivery path (preserves existing immediate order flow)
    if (!isOnlineRazorpay) {
      try {
        await commitFirestoreOrder(orderDocPayload, true);
        onClearCart();
        onOrderCreated(orderDocPayload);
        onClose();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.startsWith('STOCK_SHORTAGE:')) {
          const [, prodName, left] = msg.split(':');
          setCheckoutError(
            `Only ${left} pack(s) of ${prodName} remain in stock. Please adjust your bag.`
          );
        } else {
          setCheckoutError(
            'Unable to place order. Please review your saved address and stock availability.'
          );
          handleFirestoreError(err, OperationType.CREATE, `orders/${orderId}`);
        }
      } finally {
        setPlacingOrder(false);
      }
      return;
    }

    // Online Payment path via Razorpay + Firebase Cloud Functions
    try {
      setPaymentPhase('creating_order');
      await loadRazorpayCheckoutScript();

      const idempotencyKey =
        pendingSession && pendingSession.orderId === orderId
          ? pendingSession.idempotencyKey
          : `pay_${orderId}_${Date.now().toString(36)}`;

      const paymentOrder = await callCreatePaymentOrder({
        orderId,
        idempotencyKey,
        items: items.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
        expectedAmountRupees: total,
        orderMetadata: {
          customerName: orderDocPayload.customerName,
          receiverPhone: orderDocPayload.receiverPhone,
          deliveryAddress: orderDocPayload.deliveryAddress,
          deliveryInstructions: orderDocPayload.deliveryInstructions,
        },
      });

      setActiveTransaction(paymentOrder);

      if (paymentOrder.status === 'PAID') {
        clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        await commitFirestoreOrder(orderDocPayload, false);
        onClearCart();
        setCompletedOrder(orderDocPayload);
        setPaymentPhase('success');
        setPlacingOrder(false);
        return;
      }

      const nextPending: PendingCheckoutSession = {
        orderId: paymentOrder.orderId,
        paymentId: paymentOrder.paymentId,
        razorpayOrderId: paymentOrder.razorpayOrderId,
        idempotencyKey,
        amountRupees: paymentOrder.amountRupees,
        createdAt: Date.now(),
      };
      savePendingCheckoutSession(user.uid, nextPending);
      setPendingSession(nextPending);

      if (!window.Razorpay) {
        throw new Error('Razorpay Checkout failed to initialize.');
      }

      setPaymentPhase('checkout_open');

      const rzp = new window.Razorpay({
        key: paymentOrder.keyId,
        amount: paymentOrder.amount,
        currency: paymentOrder.currency,
        name: 'TALBHI',
        description: `Order ${paymentOrder.orderId} · Express Delivery`,
        order_id: paymentOrder.razorpayOrderId,
        prefill: {
          name: paymentOrder.prefill?.name || orderDocPayload.customerName,
          email: paymentOrder.prefill?.email || user.email || '',
          contact: orderDocPayload.receiverPhone,
        },
        notes: {
          orderId: paymentOrder.orderId,
          paymentId: paymentOrder.paymentId,
        },
        theme: {
          color: '#141413',
        },
        modal: {
          escape: true,
          backdropclose: false,
          ondismiss: () => {
            setPaymentPhase('cancelled');
            setPlacingOrder(false);
            void callVerifyPayment({
              paymentId: paymentOrder.paymentId,
              orderId: paymentOrder.orderId,
              outcome: 'cancel',
            })
              .then((cancelledRes) => {
                setActiveTransaction(cancelledRes);
              })
              .catch(() => {
                // Non-fatal if user dismissed offline; status remains PENDING until retried
              });
          },
        },
        handler: async (rzpSuccess) => {
          setPaymentPhase('verifying');
          setCheckoutError(null);
          try {
            const verified = await callVerifyPayment({
              paymentId: paymentOrder.paymentId,
              orderId: paymentOrder.orderId,
              outcome: 'verify',
              razorpayOrderId: rzpSuccess.razorpay_order_id,
              razorpayPaymentId: rzpSuccess.razorpay_payment_id,
              razorpaySignature: rzpSuccess.razorpay_signature,
            });
            setActiveTransaction(verified);

            if (verified.status === 'PAID') {
              clearPendingCheckoutSession(user.uid);
              setPendingSession(null);
              await commitFirestoreOrder(orderDocPayload, false);
              onClearCart();
              setCompletedOrder(orderDocPayload);
              setPaymentPhase('success');
            } else {
              setPaymentPhase('pending_recovery');
            }
          } catch (verifyErr) {
            setCheckoutError(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'Payment verification interrupted. Check payment status to confirm.'
            );
            setPaymentPhase('pending_recovery');
          } finally {
            setPlacingOrder(false);
          }
        },
      });

      rzp.on('payment.failed', (failurePayload) => {
        const reason =
          failurePayload?.error?.description ||
          failurePayload?.error?.reason ||
          'Payment failed in Razorpay Checkout.';
        setCheckoutError(reason);
        setPaymentPhase('failed');
        setPlacingOrder(false);
        void callVerifyPayment({
          paymentId: paymentOrder.paymentId,
          orderId: paymentOrder.orderId,
          outcome: 'fail',
          failureReason: reason,
        })
          .then((failedRes) => setActiveTransaction(failedRes))
          .catch(() => {});
      });

      rzp.open();
    } catch (err) {
      setPlacingOrder(false);
      setPaymentPhase('failed');
      setCheckoutError(
        err instanceof Error
          ? err.message
          : 'Unable to initialize Razorpay payment. Please try again.'
      );
    }
  };

  const showPaymentOutcomeScreen =
    paymentPhase === 'success' ||
    paymentPhase === 'failed' ||
    paymentPhase === 'cancelled' ||
    paymentPhase === 'pending_recovery' ||
    paymentPhase === 'creating_order' ||
    paymentPhase === 'checkout_open' ||
    paymentPhase === 'verifying';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 dark:bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-drawer-title"
      onClick={() => {
        if (paymentPhase !== 'verifying') onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#1A1918] h-dvh max-h-dvh flex flex-col border-l border-stone-200 dark:border-stone-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-stone-900 dark:text-stone-100" aria-hidden="true" />
            <h2 id="cart-drawer-title" className="text-lg font-semibold text-stone-900 dark:text-stone-100">
              {paymentPhase === 'success' ? 'Payment Confirmed' : 'Your Bag'}
            </h2>
            {totalCount > 0 && paymentPhase !== 'success' && (
              <span className="text-xs font-mono text-stone-500 dark:text-stone-400 tabular-nums">
                ({totalCount})
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={paymentPhase === 'verifying'}
            onClick={onClose}
            aria-label="Close bag"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
          {showPaymentOutcomeScreen ? (
            <div className="py-4 space-y-5">
              {(paymentPhase === 'creating_order' ||
                paymentPhase === 'checkout_open' ||
                paymentPhase === 'verifying') && (
                <div className="p-6 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-center space-y-3">
                  <Loader2 className="w-9 h-9 text-amber-700 dark:text-amber-400 animate-spin mx-auto" />
                  <h3 className="text-lg font-semibold text-stone-900 dark:text-stone-100">
                    {paymentPhase === 'creating_order'
                      ? 'Preparing Secure Razorpay Checkout'
                      : paymentPhase === 'checkout_open'
                        ? 'Awaiting Razorpay Payment'
                        : 'Verifying Payment Signature'}
                  </h3>
                  <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                    {paymentPhase === 'creating_order'
                      ? 'Calculating authoritative order total on Firebase Cloud Functions...'
                      : paymentPhase === 'checkout_open'
                        ? 'Complete your payment in the Razorpay window. Do not close this tab.'
                        : 'Confirming cryptographic Razorpay signature on the server before placing your order.'}
                  </p>
                </div>
              )}

              {paymentPhase === 'success' && activeTransaction && (
                <div className="p-5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-7 h-7 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                          activeTransaction.status
                        )}`}
                      >
                        {formatPaymentStatusLabel(activeTransaction.status)}
                      </span>
                      <h3 className="text-xl font-semibold text-stone-900 dark:text-stone-100 mt-1.5">
                        Payment Verified &amp; Order Dispatched
                      </h3>
                      <p className="text-xs text-stone-600 dark:text-stone-300 mt-1">
                        Your payment was verified server-side and your express delivery is now confirmed.
                      </p>
                    </div>
                  </div>

                  <dl className="p-3.5 rounded-xl bg-white dark:bg-stone-950 border border-emerald-200/80 dark:border-emerald-900/50 space-y-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-stone-500 dark:text-stone-400">Order ID</dt>
                      <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                        {activeTransaction.orderId}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-stone-500 dark:text-stone-400">Transaction ID</dt>
                      <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                        {activeTransaction.paymentId}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-stone-500 dark:text-stone-400">Razorpay Payment ID</dt>
                      <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                        {activeTransaction.razorpayPaymentId || 'Recorded'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-stone-500 dark:text-stone-400">Amount Paid</dt>
                      <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                        ₹{activeTransaction.amountRupees.toFixed(2)} {activeTransaction.currency}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex flex-col sm:flex-row gap-2">
                    {completedOrder && (
                      <button
                        type="button"
                        onClick={() => {
                          onOrderCreated(completedOrder);
                          setPaymentPhase('idle');
                          setCompletedOrder(null);
                          setActiveTransaction(null);
                          onClose();
                        }}
                        className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
                      >
                        Track Live Order
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentPhase('idle');
                        setCompletedOrder(null);
                        setActiveTransaction(null);
                        onClose();
                      }}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 text-sm font-medium text-stone-800 dark:text-stone-200"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}

              {(paymentPhase === 'failed' ||
                paymentPhase === 'cancelled' ||
                paymentPhase === 'pending_recovery') && (
                <div className="p-5 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-4">
                  <div className="flex items-start gap-3">
                    {paymentPhase === 'pending_recovery' ? (
                      <RefreshCw className="w-6 h-6 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-6 h-6 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      {activeTransaction && (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                            activeTransaction.status
                          )}`}
                        >
                          {formatPaymentStatusLabel(activeTransaction.status)}
                        </span>
                      )}
                      <h3 className="text-lg font-semibold text-stone-900 dark:text-stone-100 mt-1.5">
                        {paymentPhase === 'cancelled'
                          ? 'Payment Cancelled'
                          : paymentPhase === 'pending_recovery'
                            ? 'Payment Confirmation Pending'
                            : 'Payment Failed'}
                      </h3>
                      <p className="text-xs text-stone-600 dark:text-stone-400 mt-1 break-words">
                        {checkoutError ||
                          activeTransaction?.failureReason ||
                          (paymentPhase === 'cancelled'
                            ? 'You closed the Razorpay checkout before completing payment. No charge was confirmed.'
                            : paymentPhase === 'pending_recovery'
                              ? 'If money was debited during a network interruption, check status below to sync webhook confirmation.'
                              : 'Your payment could not be completed. You can retry or switch to Cash on Delivery.')}
                      </p>
                    </div>
                  </div>

                  {activeTransaction && (
                    <dl className="p-3 rounded-xl bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 space-y-1.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500 dark:text-stone-400">Order Ref</dt>
                        <dd className="font-mono text-stone-900 dark:text-stone-100">
                          {activeTransaction.orderId}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500 dark:text-stone-400">Payment Ref</dt>
                        <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                          {activeTransaction.paymentId}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-stone-500 dark:text-stone-400">Amount</dt>
                        <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                          ₹{activeTransaction.amountRupees.toFixed(2)}
                        </dd>
                      </div>
                    </dl>
                  )}

                  <div className="flex flex-col gap-2">
                    {items.length > 0 && activeAddress && (
                      <button
                        type="button"
                        disabled={placingOrder}
                        onClick={() => void handleCheckout(activeTransaction?.orderId)}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
                      >
                        Retry Payment
                      </button>
                    )}

                    {activeTransaction && (
                      <button
                        type="button"
                        disabled={checkingStatus}
                        onClick={() => void handleCheckPaymentStatus()}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-medium text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                      >
                        {checkingStatus ? 'Checking Status...' : 'Check Payment Status'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentPhase('idle');
                        setCheckoutError(null);
                      }}
                      className="w-full min-h-[40px] px-4 py-2 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                    >
                      Back to Bag &amp; Payment Options
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : items.length === 0 ? (
            <div className="py-14 text-center space-y-3">
              <ShoppingBag className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" aria-hidden="true" />
              <p className="text-base font-medium text-stone-900 dark:text-stone-100">Your TALBHI bag is empty</p>
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Add any blend from the catalog for express doorstep delivery.
              </p>
            </div>
          ) : (
            <>
              {pendingSession && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-amber-900 dark:text-amber-300">
                      Unfinished Payment ({pendingSession.orderId})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (user) clearPendingCheckoutSession(user.uid);
                        setPendingSession(null);
                      }}
                      className="text-[11px] text-stone-500 hover:text-stone-800 dark:text-stone-400"
                    >
                      Dismiss
                    </button>
                  </div>
                  <p className="text-stone-700 dark:text-stone-300">
                    Check if your ₹{pendingSession.amountRupees.toFixed(2)} Razorpay payment was confirmed before starting another attempt.
                  </p>
                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() =>
                      void handleCheckPaymentStatus({
                        paymentId: pendingSession.paymentId,
                        orderId: pendingSession.orderId,
                      })
                    }
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 font-semibold"
                  >
                    {checkingStatus ? 'Checking...' : 'Check Previous Payment'}
                  </button>
                </div>
              )}

              <ul className="divide-y divide-stone-200 dark:divide-stone-800">
                {items.map(({ product, quantity }) => {
                  const available = stockById[product.id] ?? product.stockCount;
                  const maxAllowed = Math.min(10, available);
                  const overLimit = quantity > available;

                  return (
                    <li key={product.id} className="py-3.5 first:pt-0 flex items-center gap-3">
                      <div className="w-14 h-14 rounded-xl bg-stone-100 dark:bg-stone-900 overflow-hidden shrink-0 border border-stone-200 dark:border-stone-800">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover object-center"
                          />
                        ) : (
                          <div className="w-full h-full bg-stone-900 text-stone-100 flex items-center justify-center text-[10px] font-display">
                            TALBHI
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">{product.name}</p>
                        <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5 tabular-nums">
                          {product.packSize} · ₹{product.price.toFixed(0)} · {available} left
                        </p>
                        {overLimit && (
                          <p className="text-[11px] text-red-700 dark:text-red-400 font-medium mt-0.5">
                            Only {available} available — reduce quantity
                          </p>
                        )}

                        <div className="flex items-center gap-1.5 mt-2">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(product.id, -1)}
                            aria-label={`Decrease ${product.name} quantity`}
                            className="min-w-[38px] min-h-[38px] rounded-lg border border-stone-300 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-7 text-center text-xs font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            disabled={quantity >= maxAllowed}
                            onClick={() => onUpdateQty(product.id, 1)}
                            aria-label={`Increase ${product.name} quantity`}
                            className="min-w-[38px] min-h-[38px] rounded-lg border border-stone-300 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-40"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="text-right space-y-1.5 shrink-0">
                        <p className="text-sm font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                          ₹{(product.price * quantity).toFixed(0)}
                        </p>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(product.id)}
                          aria-label={`Remove ${product.name}`}
                          className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 dark:text-stone-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* Delivery Address Selector */}
              <div className="space-y-2 pt-3 border-t border-stone-200 dark:border-stone-800">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">Delivering To</p>
                  {user && (
                    <button
                      type="button"
                      onClick={onOpenNewAddress}
                      className="min-h-[32px] px-2 text-xs font-semibold text-amber-800 dark:text-amber-400 hover:underline"
                    >
                      + Add New
                    </button>
                  )}
                </div>

                {activeAddress ? (
                  <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100 min-w-0">
                        <MapPin className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {activeAddress.label === 'Other' && activeAddress.customLabel
                            ? activeAddress.customLabel
                            : activeAddress.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onEditAddress(activeAddress)}
                        className="min-h-[32px] px-2 text-[11px] font-semibold text-amber-800 dark:text-amber-400 hover:underline shrink-0"
                      >
                        Edit
                      </button>
                    </div>

                    <p className="text-xs font-medium text-stone-800 dark:text-stone-200 break-words">
                      {activeAddress.houseFlatNo}
                      {activeAddress.floor ? `, ${activeAddress.floor}` : ''} ·{' '}
                      {activeAddress.apartmentRoadArea}
                    </p>
                    {activeAddress.landmark && (
                      <p className="text-[11px] text-stone-600 dark:text-stone-400 break-words">
                        Landmark: {activeAddress.landmark}
                      </p>
                    )}
                    <p className="text-[11px] text-stone-600 dark:text-stone-400 flex items-center gap-1">
                      <Phone className="w-3 h-3 text-stone-400 shrink-0" aria-hidden="true" />
                      <span className="truncate">{activeAddress.receiverName} · {activeAddress.receiverPhone}</span>
                    </p>
                    {activeAddress.deliveryInstructions && (
                      <p className="text-[11px] text-amber-900 dark:text-amber-300 font-medium break-words">
                        {activeAddress.deliveryInstructions}
                      </p>
                    )}

                    {addresses.length > 1 && (
                      <div className="flex items-center gap-1.5 pt-1 overflow-x-auto no-scrollbar">
                        {addresses.map((addr) => {
                          const tag =
                            addr.label === 'Other' && addr.customLabel
                              ? addr.customLabel
                              : addr.label;
                          const selected = addr.addressId === activeAddress.addressId;
                          return (
                            <button
                              key={addr.addressId}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => onSelectAddress(addr.addressId)}
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border whitespace-nowrap shrink-0 ${
                                selected
                                  ? 'bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-950 dark:border-stone-100'
                                  : 'bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-700'
                              }`}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={user ? onOpenNewAddress : () => void onSignIn()}
                    className="w-full min-h-[44px] p-3 rounded-xl border border-dashed border-amber-400 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40 text-left text-xs text-amber-950 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors"
                  >
                    <p className="font-semibold flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-amber-800 dark:text-amber-400 shrink-0" aria-hidden="true" />
                      <span>
                        {user
                          ? 'Add Flat No., Floor, Landmark & Receiver Phone'
                          : 'Sign in to add your delivery address'}
                      </span>
                    </p>
                  </button>
                )}
              </div>

              <div className="space-y-2 pt-3 border-t border-stone-200 dark:border-stone-800">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">Payment Method</p>
                  {isOnlineRazorpay && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Razorpay Verified</span>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl">
                  {(
                    [
                      { id: 'upi_instant', label: 'UPI (Razorpay)' },
                      { id: 'card', label: 'Card (Razorpay)' },
                      { id: 'cash_on_delivery', label: 'Cash' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={paymentMethod === opt.id}
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`min-h-[40px] px-1.5 rounded-lg text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                        paymentMethod === opt.id
                          ? 'bg-white text-stone-900 dark:bg-stone-800 dark:text-stone-100 shadow-xs'
                          : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {checkoutError && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{checkoutError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {items.length > 0 && !showPaymentOutcomeScreen && (
          <div className="px-4 sm:px-6 pt-3.5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] border-t border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#141413] space-y-3 shrink-0">
            <div className="space-y-1 text-xs sm:text-sm">
              <div className="flex justify-between text-stone-600 dark:text-stone-400">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">₹{subtotal.toFixed(0)}</span>
              </div>
              <div className="flex justify-between text-stone-600 dark:text-stone-400">
                <span>Tobacco Excise &amp; Cess (12%)</span>
                <span className="font-mono tabular-nums">₹{exciseTax.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-stone-600 dark:text-stone-400">
                <span>Express Courier (Free over ₹500)</span>
                <span className="font-mono tabular-nums">
                  {deliveryFee === 0 ? 'Free' : `₹${deliveryFee.toFixed(0)}`}
                </span>
              </div>
              <div className="flex justify-between text-sm sm:text-base font-semibold text-stone-900 dark:text-stone-100 pt-2 border-t border-stone-200 dark:border-stone-800">
                <span>Total</span>
                <span className="font-mono tabular-nums">₹{total.toFixed(2)}</span>
              </div>
            </div>

            {!user ? (
              <button
                type="button"
                onClick={() => void onSignIn()}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Sign in with Google to Checkout</span>
              </button>
            ) : !activeAddress ? (
              <button
                type="button"
                onClick={onOpenNewAddress}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-amber-700 text-white text-sm font-medium hover:bg-amber-800 transition-colors flex items-center justify-center gap-2"
              >
                <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Add Delivery Address to Place Order</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={placingOrder || hasStockConflict}
                onClick={() => void handleCheckout()}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-50 text-sm font-medium transition-colors tabular-nums flex items-center justify-center gap-2"
              >
                {isOnlineRazorpay && <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />}
                <span>
                  {placingOrder
                    ? 'Starting Checkout...'
                    : hasStockConflict
                      ? 'Adjust Out-of-Stock Quantities'
                      : isOnlineRazorpay
                        ? `Pay Now · ₹${total.toFixed(2)}`
                        : `Place Express Order · ₹${total.toFixed(2)}`}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
