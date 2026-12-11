import React, { useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Lock,
  MapPin,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { DISPATCH_HUB } from '../data/catalog';
import { db } from '../lib/firebase';
import {
  callCreateBankQrPaymentOrder,
  callCreatePaymentOrder,
  callGetPaymentStatus,
  callGetPublicUpiConfig,
  callSubmitUpiTransactionReference,
  callVerifyPayment,
  clearPendingCheckoutSession,
  formatPaymentStatusLabel,
  getPaymentStatusTone,
  isPaymentSettled,
  loadPendingCheckoutSession,
  loadRazorpayCheckoutScript,
  savePendingCheckoutSession,
  type PendingCheckoutSession,
} from '../lib/paymentClient';
import { UpiQrCodeCard } from './UpiQrCodeCard';
import type {
  CartItem,
  OrderRecord,
  PaymentMethod,
  PaymentStatus,
  PaymentTransactionSummary,
  PublicUpiPaymentConfig,
  SavedAddress,
} from '../types/talbhi';

interface PaymentGatewayViewProps {
  items: CartItem[];
  stockById: Record<string, number>;
  user: User | null;
  activeAddress: SavedAddress | null;
  addresses: SavedAddress[];
  onSelectAddress: (addressId: string) => void;
  onOpenNewAddress: () => void;
  onEditAddress: (address: SavedAddress) => void;
  onClearCart: () => void;
  onSignIn: () => Promise<void>;
  onOrderCreated: (order: OrderRecord) => void;
  onBackToCart: () => void;
  onBackToCatalog: () => void;
  onViewOrders: () => void;
}

type GatewayPhase =
  | 'review'
  | 'creating_order'
  | 'qr_payment'
  | 'under_review'
  | 'checkout_open'
  | 'verifying'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'pending_recovery';

export const PaymentGatewayView: React.FC<PaymentGatewayViewProps> = ({
  items,
  stockById,
  user,
  activeAddress,
  addresses,
  onSelectAddress,
  onOpenNewAddress,
  onEditAddress,
  onClearCart,
  onSignIn,
  onOrderCreated,
  onBackToCart,
  onBackToCatalog,
  onViewOrders,
}) => {
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi_qr');
  const [phase, setPhase] = useState<GatewayPhase>('review');
  const [processing, setProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeTransaction, setActiveTransaction] =
    useState<PaymentTransactionSummary | null>(null);
  const [completedOrder, setCompletedOrder] = useState<OrderRecord | null>(null);
  const [pendingSession, setPendingSession] = useState<PendingCheckoutSession | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [upiConfig, setUpiConfig] = useState<PublicUpiPaymentConfig | null>(null);
  const [loadingUpiConfig, setLoadingUpiConfig] = useState(false);
  const [txnRefInput, setTxnRefInput] = useState('');
  const [supportingNoteInput, setSupportingNoteInput] = useState('');
  const [submittingRef, setSubmittingRef] = useState(false);
  const autoQrInitKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user?.uid) {
      setPendingSession(null);
      setUpiConfig(null);
      return;
    }
    setPendingSession(loadPendingCheckoutSession(user.uid));
    let cancelled = false;
    setLoadingUpiConfig(true);
    callGetPublicUpiConfig()
      .then((cfg) => {
        if (cancelled) return;
        setUpiConfig(cfg);
        if (!cfg.enabled) {
          setPaymentMethod((prev) => (prev === 'upi_qr' ? 'upi_instant' : prev));
        }
      })
      .catch(() => {
        if (!cancelled) setUpiConfig(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingUpiConfig(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const exciseTax = Number((subtotal * 0.12).toFixed(2));
  const deliveryFee = subtotal >= 500 || subtotal === 0 ? 0 : 35;
  const total = Number((subtotal + exciseTax + deliveryFee).toFixed(2));

  const hasStockConflict = items.some((item) => {
    const available = stockById[item.product.id] ?? item.product.stockCount;
    return item.quantity > available;
  });

  // Automatically generate & show the verified Bank UPI QR when customer arrives at Payment Gateway
  useEffect(() => {
    if (
      phase !== 'review' ||
      paymentMethod !== 'upi_qr' ||
      !upiConfig?.enabled ||
      loadingUpiConfig ||
      processing ||
      !user ||
      !activeAddress ||
      items.length === 0 ||
      hasStockConflict
    ) {
      return;
    }
    const cartSig = `${user.uid}:${total}:${items.map((i) => `${i.product.id}x${i.quantity}`).join(',')}`;
    if (autoQrInitKeyRef.current === cartSig) return;
    autoQrInitKeyRef.current = cartSig;

    const matchingPendingOrderId =
      pendingSession?.paymentMethod === 'upi_qr' && pendingSession.amountRupees === total
        ? pendingSession.orderId
        : undefined;
    void handleStartPayment(matchingPendingOrderId);
  }, [
    phase,
    paymentMethod,
    upiConfig?.enabled,
    loadingUpiConfig,
    processing,
    user?.uid,
    activeAddress?.addressId,
    items.length,
    total,
    hasStockConflict,
  ]);

  const buildOrderDocPayload = (
    orderId: string,
    paymentMeta?: { paymentStatus?: PaymentStatus; paymentId?: string }
  ) => {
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
      ...(paymentMeta?.paymentStatus ? { paymentStatus: paymentMeta.paymentStatus } : {}),
      ...(paymentMeta?.paymentId ? { paymentId: paymentMeta.paymentId } : {}),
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
    orderDocPayload: NonNullable<ReturnType<typeof buildOrderDocPayload>>
  ) => {
    if (!user) return;
    await runTransaction(db, async (tx) => {
      const existingOrderSnap = await tx.get(doc(db, 'orders', orderDocPayload.orderId));
      if (existingOrderSnap.exists()) {
        return;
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
  };

  const handleCheckPaymentStatus = async (target?: {
    paymentId?: string;
    orderId?: string;
  }) => {
    const pid = target?.paymentId || activeTransaction?.paymentId || pendingSession?.paymentId;
    const oid = target?.orderId || activeTransaction?.orderId || pendingSession?.orderId;
    if (!pid && !oid) return;

    setCheckingStatus(true);
    setErrorMessage(null);
    try {
      const latest = await callGetPaymentStatus({ paymentId: pid, orderId: oid });
      setActiveTransaction(latest);
      if (isPaymentSettled(latest.status)) {
        if (user) clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        const orderPayload =
          items.length > 0
            ? buildOrderDocPayload(latest.orderId, {
                paymentStatus: latest.status,
                paymentId: latest.paymentId,
              })
            : null;
        if (orderPayload) {
          await commitFirestoreOrder(orderPayload);
          onClearCart();
          setCompletedOrder(orderPayload);
        }
        setPhase('success');
      } else if (latest.status === 'UNDER_REVIEW') {
        if (user) clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        setPhase('under_review');
      } else if (latest.status === 'REJECTED') {
        if (user) clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        setErrorMessage(
          latest.rejectedReason ||
            'Payment submission was rejected during bank verification.'
        );
        setPhase('failed');
      } else if (
        latest.paymentMethod === 'upi_qr' &&
        (latest.status === 'CREATED' || latest.status === 'PENDING')
      ) {
        setPhase('qr_payment');
      } else if (latest.status === 'FAILED') {
        setPhase('failed');
      } else if (latest.status === 'CANCELLED') {
        setPhase('cancelled');
      } else {
        setPhase('pending_recovery');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to fetch current payment status.'
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleSubmitUpiReference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeTransaction) return;
    setErrorMessage(null);
    setSubmittingRef(true);
    try {
      const res = await callSubmitUpiTransactionReference({
        paymentId: activeTransaction.paymentId,
        orderId: activeTransaction.orderId,
        transactionReference: txnRefInput,
        supportingNote: supportingNoteInput,
      });
      setActiveTransaction(res);

      const orderPayload =
        items.length > 0
          ? buildOrderDocPayload(res.orderId, {
              paymentStatus: res.status,
              paymentId: res.paymentId,
            })
          : null;

      if (res.status === 'VERIFIED') {
        clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        if (orderPayload) {
          await commitFirestoreOrder(orderPayload);
          onClearCart();
          setCompletedOrder(orderPayload);
        }
        setPhase('success');
      } else {
        clearPendingCheckoutSession(user.uid);
        setPendingSession(null);
        if (orderPayload) {
          await commitFirestoreOrder(orderPayload);
          onClearCart();
          setCompletedOrder(orderPayload);
        }
        setPhase('under_review');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to submit transaction reference.'
      );
    } finally {
      setSubmittingRef(false);
    }
  };

  const handleStartPayment = async (retryOrderId?: string) => {
    if (!user || !activeAddress || items.length === 0 || hasStockConflict) return;
    setErrorMessage(null);
    setProcessing(true);

    const orderId = retryOrderId || `TB-${Date.now().toString(36).toUpperCase()}`;
    const orderDocPayload = buildOrderDocPayload(orderId);
    if (!orderDocPayload) {
      setProcessing(false);
      return;
    }

    if (paymentMethod === 'upi_qr') {
      try {
        setPhase('creating_order');
        const idempotencyKey =
          pendingSession && pendingSession.orderId === orderId
            ? pendingSession.idempotencyKey
            : `upiqr_${orderId}_${Date.now().toString(36)}`;

        const qrOrder = await callCreateBankQrPaymentOrder({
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

        setActiveTransaction(qrOrder);
        if (isPaymentSettled(qrOrder.status)) {
          clearPendingCheckoutSession(user.uid);
          setPendingSession(null);
          await commitFirestoreOrder(
            buildOrderDocPayload(qrOrder.orderId, {
              paymentStatus: qrOrder.status,
              paymentId: qrOrder.paymentId,
            })!
          );
          onClearCart();
          setCompletedOrder(orderDocPayload);
          setPhase('success');
        } else if (qrOrder.status === 'UNDER_REVIEW') {
          clearPendingCheckoutSession(user.uid);
          setPendingSession(null);
          setPhase('under_review');
        } else {
          const nextPending: PendingCheckoutSession = {
            orderId: qrOrder.orderId,
            paymentId: qrOrder.paymentId,
            razorpayOrderId: '',
            idempotencyKey,
            amountRupees: qrOrder.amountRupees,
            createdAt: Date.now(),
            paymentMethod: 'upi_qr',
          };
          savePendingCheckoutSession(user.uid, nextPending);
          setPendingSession(nextPending);
          setPhase('qr_payment');
        }
      } catch (err) {
        setPhase('review');
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to initialize Bank Account UPI QR payment.'
        );
      } finally {
        setProcessing(false);
      }
      return;
    }

    try {
      setPhase('creating_order');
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
        await commitFirestoreOrder(orderDocPayload);
        onClearCart();
        setCompletedOrder(orderDocPayload);
        setPhase('success');
        setProcessing(false);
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
        throw new Error('Razorpay Checkout failed to initialize in this browser.');
      }

      setPhase('checkout_open');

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
            setPhase('cancelled');
            setProcessing(false);
            void callVerifyPayment({
              paymentId: paymentOrder.paymentId,
              orderId: paymentOrder.orderId,
              outcome: 'cancel',
            })
              .then((cancelledRes) => {
                setActiveTransaction(cancelledRes);
              })
              .catch(() => {
                // Non-fatal if user dismissed offline; backend keeps transaction PENDING
              });
          },
        },
        handler: async (rzpSuccess) => {
          setPhase('verifying');
          setErrorMessage(null);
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
              await commitFirestoreOrder(orderDocPayload);
              onClearCart();
              setCompletedOrder(orderDocPayload);
              setPhase('success');
            } else {
              setPhase('pending_recovery');
            }
          } catch (verifyErr) {
            setErrorMessage(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'Payment verification interrupted. Check payment status to confirm.'
            );
            setPhase('pending_recovery');
          } finally {
            setProcessing(false);
          }
        },
      });

      rzp.on('payment.failed', (failurePayload) => {
        const reason =
          failurePayload?.error?.description ||
          failurePayload?.error?.reason ||
          'Payment failed in Razorpay Checkout.';
        setErrorMessage(reason);
        setPhase('failed');
        setProcessing(false);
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
      setProcessing(false);
      setPhase('failed');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to initialize Razorpay Payment Gateway. Please try again.'
      );
    }
  };

  // Empty cart & no active transaction guard
  if (items.length === 0 && phase === 'review' && !pendingSession && !completedOrder) {
    return (
      <section className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <div className="bg-white dark:bg-[#1A1918] rounded-2xl border border-stone-200 dark:border-stone-800 p-6 sm:p-10 text-center space-y-4">
          <ShoppingBag className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100">
              Your checkout bag is empty
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Add items to your bag before proceeding to the Payment Gateway.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onBackToCatalog}
              className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
            >
              Browse Catalog
            </button>
            <button
              type="button"
              onClick={onViewOrders}
              className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              View Past Orders
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="payment-gateway-heading"
      className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-5 sm:space-y-6"
    >
      {/* Top Gateway Breadcrumb & Step Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={phase === 'verifying'}
            onClick={onBackToCart}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1A1918] text-xs sm:text-sm font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Bag</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {paymentMethod === 'upi_qr' ? 'Verified Bank UPI QR' : 'Razorpay Secured Gateway'}
            </span>
          </span>
        </div>

        <ol className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
          <li className="text-stone-700 dark:text-stone-300 font-medium">1. Bag</li>
          <li aria-hidden="true">→</li>
          <li className="font-semibold text-amber-800 dark:text-amber-400">2. Payment Gateway</li>
          <li aria-hidden="true">→</li>
          <li className={phase === 'success' ? 'font-semibold text-emerald-700 dark:text-emerald-400' : ''}>
            3. Live Order
          </li>
        </ol>
      </div>

      <div>
        <h1
          id="payment-gateway-heading"
          className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-stone-900 dark:text-stone-100"
        >
          {phase === 'success'
            ? 'Payment Verified'
            : phase === 'under_review'
              ? 'Payment Submitted — Under Review'
              : 'TALBHI Payment Gateway'}
        </h1>
        <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mt-1">
          Amounts are verified server-side. UPI QR payments remain UNDER REVIEW until independently verified; no UPI PINs or bank passwords are ever stored.
        </p>
      </div>

      {/* Pending Recovery Banner if returning from interrupted session */}
      {pendingSession && phase === 'review' && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 text-xs">
            <p className="font-semibold text-amber-900 dark:text-amber-300">
              Unfinished Payment Session ({pendingSession.orderId})
            </p>
            <p className="text-stone-700 dark:text-stone-300">
              A payment attempt for ₹{pendingSession.amountRupees.toFixed(2)} is still pending confirmation. Check status before creating a new order.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={checkingStatus}
              onClick={() =>
                void handleCheckPaymentStatus({
                  paymentId: pendingSession.paymentId,
                  orderId: pendingSession.orderId,
                })
              }
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 text-xs font-semibold hover:bg-stone-800 dark:hover:bg-white transition-colors"
            >
              {checkingStatus ? 'Checking...' : 'Check Status'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (user) clearPendingCheckoutSession(user.uid);
                setPendingSession(null);
              }}
              className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Left Main Payment Column */}
        <div className="lg:col-span-7 space-y-4">
          {(phase === 'creating_order' || phase === 'checkout_open' || phase === 'verifying') && (
            <div className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 text-center space-y-3">
              <Loader2 className="w-10 h-10 text-amber-700 dark:text-amber-400 animate-spin mx-auto" />
              <h2 className="font-display text-xl font-semibold text-stone-900 dark:text-stone-100">
                {phase === 'creating_order'
                  ? paymentMethod === 'upi_qr'
                    ? 'Generating Verified Bank UPI QR'
                    : 'Creating Secure Razorpay Order'
                  : phase === 'checkout_open'
                    ? 'Complete Payment in Razorpay Window'
                    : 'Verifying Payment Signature'}
              </h2>
              <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto leading-relaxed">
                {phase === 'creating_order'
                  ? paymentMethod === 'upi_qr'
                    ? 'Calculating authoritative order total on the backend and preparing your scannable UPI QR...'
                    : 'Validating authoritative prices on the backend and generating your Razorpay order ID...'
                  : phase === 'checkout_open'
                    ? 'Please finish authorizing the transaction in the Razorpay popup. Do not close this browser tab.'
                    : 'Confirming HMAC-SHA256 Razorpay payment signature on our backend before dispatching your order.'}
              </p>
            </div>
          )}

          {phase === 'qr_payment' && activeTransaction && activeTransaction.beneficiary && (
            <div className="space-y-4">
              <UpiQrCodeCard
                orderId={activeTransaction.orderId}
                paymentId={activeTransaction.paymentId}
                amountRupees={activeTransaction.amountRupees}
                status={activeTransaction.status}
                upiIntentUri={activeTransaction.upiIntentUri || ''}
                beneficiary={activeTransaction.beneficiary}
              />

              <form
                onSubmit={(e) => void handleSubmitUpiReference(e)}
                className="bg-white dark:bg-[#1A1918] rounded-2xl border border-stone-200 dark:border-stone-800 p-4 sm:p-6 space-y-4"
              >
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold text-stone-900 dark:text-stone-100">
                    Submit UPI Transaction Reference (UTR)
                  </h2>
                  <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                    After completing the transfer in Google Pay, PhonePe, Paytm, or your banking app, enter the 12-digit UTR / UPI reference ID below.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="upi-utr-input"
                    className="block text-xs font-semibold text-stone-800 dark:text-stone-200"
                  >
                    UPI Transaction Reference / UTR Number *
                  </label>
                  <input
                    id="upi-utr-input"
                    type="text"
                    required
                    minLength={10}
                    maxLength={35}
                    value={txnRefInput}
                    onChange={(e) => setTxnRefInput(e.target.value.toUpperCase())}
                    placeholder="e.g. 432198765432 or HDFCUPI998811"
                    className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-300 dark:border-stone-700 text-sm font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="upi-supporting-note"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-400"
                  >
                    Optional Payer Note / UPI App Name (Supporting info only — not verification proof)
                  </label>
                  <input
                    id="upi-supporting-note"
                    type="text"
                    maxLength={300}
                    value={supportingNoteInput}
                    onChange={(e) => setSupportingNoteInput(e.target.value)}
                    placeholder="e.g. Paid via Google Pay at 3:25 PM"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
                  />
                </div>

                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                  <strong>Verification Policy:</strong> Submitting a reference sets payment status to{' '}
                  <span className="font-semibold">UNDER REVIEW</span>. It does not mark your order as paid until verified against bank records.
                </div>

                {errorMessage && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="submit"
                    disabled={submittingRef}
                    className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-50 text-sm font-semibold transition-colors"
                  >
                    {submittingRef
                      ? 'Recording Reference...'
                      : 'Submit Payment Reference for Verification'}
                  </button>
                  <button
                    type="button"
                    disabled={submittingRef}
                    onClick={() => {
                      setPaymentMethod('upi_instant');
                      setPhase('review');
                      setErrorMessage(null);
                    }}
                    className="min-h-[48px] px-4 py-3 rounded-xl border border-stone-300 dark:border-stone-700 text-xs sm:text-sm font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                  >
                    Use Razorpay Instead
                  </button>
                </div>
              </form>
            </div>
          )}

          {phase === 'under_review' && activeTransaction && (
            <div className="p-5 sm:p-6 rounded-2xl bg-amber-50/75 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/70 space-y-4">
              <div className="flex items-start gap-3">
                <Clock className="w-8 h-8 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                      activeTransaction.status
                    )}`}
                  >
                    {formatPaymentStatusLabel(activeTransaction.status)}
                  </span>
                  <h2 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100 mt-1.5">
                    Payment Reference Recorded · Verification Pending
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-700 dark:text-stone-300 mt-1 leading-relaxed">
                    Your UPI transaction reference has been logged and your order is queued for administrator bank reconciliation. Only <strong className="font-semibold">VERIFIED</strong> payments proceed to dispatch.
                  </p>
                </div>
              </div>

              <dl className="p-4 rounded-xl bg-white dark:bg-[#141413] border border-amber-200/80 dark:border-amber-900/50 space-y-2 text-xs sm:text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Order ID</dt>
                  <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                    {activeTransaction.orderId}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Payment ID</dt>
                  <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                    {activeTransaction.paymentId}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Submitted UTR / Ref</dt>
                  <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                    {activeTransaction.transactionReference}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Amount Payable</dt>
                  <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                    ₹{activeTransaction.amountRupees.toFixed(2)} {activeTransaction.currency}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  disabled={checkingStatus}
                  onClick={() => void handleCheckPaymentStatus()}
                  className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
                >
                  {checkingStatus ? 'Checking Status...' : 'Refresh Verification Status'}
                </button>
                {completedOrder && (
                  <button
                    type="button"
                    onClick={() => onOrderCreated(completedOrder)}
                    className="min-h-[48px] px-5 py-3 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#1A1918] text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                  >
                    Open Live Order Status
                  </button>
                )}
              </div>
            </div>
          )}

          {phase === 'success' && activeTransaction && (
            <div className="p-5 sm:p-6 rounded-2xl bg-emerald-50/75 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-8 h-8 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                      activeTransaction.status
                    )}`}
                  >
                    {formatPaymentStatusLabel(activeTransaction.status)}
                  </span>
                  <h2 className="font-display text-2xl font-bold text-stone-900 dark:text-stone-100 mt-1.5">
                    Payment Verified &amp; Order Confirmed
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-300 mt-1">
                    Your payment passed backend verification and your express order is active.
                  </p>
                </div>
              </div>

              <dl className="p-4 rounded-xl bg-white dark:bg-[#141413] border border-emerald-200/80 dark:border-emerald-900/50 space-y-2 text-xs sm:text-sm">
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
                {(activeTransaction.transactionReference || activeTransaction.razorpayPaymentId) && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-stone-500 dark:text-stone-400">
                      {activeTransaction.transactionReference ? 'Verified UTR / Ref' : 'Razorpay Payment ID'}
                    </dt>
                    <dd className="font-mono text-stone-800 dark:text-stone-200 truncate">
                      {activeTransaction.transactionReference || activeTransaction.razorpayPaymentId}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-stone-500 dark:text-stone-400">Amount Paid</dt>
                  <dd className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                    ₹{activeTransaction.amountRupees.toFixed(2)} {activeTransaction.currency}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {completedOrder && (
                  <button
                    type="button"
                    onClick={() => onOrderCreated(completedOrder)}
                    className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
                  >
                    Track Live Order
                  </button>
                )}
                <button
                  type="button"
                  onClick={onViewOrders}
                  className="min-h-[48px] px-5 py-3 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#1A1918] text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                >
                  View Orders
                </button>
              </div>
            </div>
          )}

          {(phase === 'failed' || phase === 'cancelled' || phase === 'pending_recovery') && (
            <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 space-y-4">
              <div className="flex items-start gap-3">
                {phase === 'pending_recovery' ? (
                  <RefreshCw className="w-7 h-7 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-7 h-7 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  {activeTransaction && (
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                        activeTransaction.status
                      )}`}
                    >
                      {formatPaymentStatusLabel(activeTransaction.status)}
                    </span>
                  )}
                  <h2 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100 mt-1.5">
                    {phase === 'cancelled'
                      ? 'Checkout Cancelled'
                      : phase === 'pending_recovery'
                        ? 'Payment Confirmation Pending'
                        : 'Payment Failed'}
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mt-1 break-words leading-relaxed">
                    {errorMessage ||
                      activeTransaction?.failureReason ||
                      (phase === 'cancelled'
                        ? 'You closed the Razorpay window before finishing payment. No payment was confirmed.'
                        : phase === 'pending_recovery'
                          ? 'If money was debited during a network interruption, check payment status below to fetch backend confirmation.'
                          : 'Your payment could not be completed. You can retry with Razorpay or check your payment status below.')}
                  </p>
                </div>
              </div>

              {activeTransaction && (
                <dl className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1.5 text-xs">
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

              <div className="flex flex-col sm:flex-row gap-2.5">
                {items.length > 0 && activeAddress && (
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => void handleStartPayment(activeTransaction?.orderId)}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
                  >
                    Retry Razorpay Payment
                  </button>
                )}

                {(activeTransaction || pendingSession) && (
                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() => void handleCheckPaymentStatus()}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#141413] text-sm font-medium text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                  >
                    {checkingStatus ? 'Checking...' : 'Check Payment Status'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setPhase('review');
                    setErrorMessage(null);
                  }}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                >
                  Switch Payment Method
                </button>
              </div>
            </div>
          )}

          {phase === 'review' && (
            <>
              {/* Delivery Address Card */}
              <div className="bg-white dark:bg-[#1A1918] rounded-2xl border border-stone-200 dark:border-stone-800 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                    <span>Delivery Destination</span>
                  </h2>
                  {user && (
                    <button
                      type="button"
                      onClick={onOpenNewAddress}
                      className="min-h-[36px] px-2.5 text-xs font-semibold text-amber-800 dark:text-amber-400 hover:underline"
                    >
                      + Add New
                    </button>
                  )}
                </div>

                {activeAddress ? (
                  <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                        {activeAddress.label === 'Other' && activeAddress.customLabel
                          ? activeAddress.customLabel
                          : activeAddress.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => onEditAddress(activeAddress)}
                        className="text-xs font-semibold text-amber-800 dark:text-amber-400 hover:underline"
                      >
                        Edit Address
                      </button>
                    </div>
                    <p className="text-xs sm:text-sm text-stone-800 dark:text-stone-200 break-words">
                      {activeAddress.houseFlatNo}
                      {activeAddress.floor ? `, ${activeAddress.floor}` : ''} ·{' '}
                      {activeAddress.apartmentRoadArea}
                    </p>
                    <p className="text-xs text-stone-600 dark:text-stone-400 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-stone-400 shrink-0" aria-hidden="true" />
                      <span>
                        {activeAddress.receiverName} · {activeAddress.receiverPhone}
                      </span>
                    </p>

                    {addresses.length > 1 && (
                      <div className="flex items-center gap-1.5 pt-1.5 overflow-x-auto no-scrollbar">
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
                              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 ${
                                selected
                                  ? 'bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-950 dark:border-stone-100'
                                  : 'bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-700'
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
                    className="w-full min-h-[48px] p-3.5 rounded-xl border border-dashed border-amber-400 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40 text-left text-xs sm:text-sm font-medium text-amber-950 dark:text-amber-200"
                  >
                    {user
                      ? 'Add your delivery address to continue to payment'
                      : 'Sign in with Google to unlock saved delivery addresses'}
                  </button>
                )}
              </div>

              {/* Payment Gateway Options */}
              <div className="bg-white dark:bg-[#1A1918] rounded-2xl border border-stone-200 dark:border-stone-800 p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                    Choose Payment Option
                  </h2>
                  <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    INR (₹)
                  </span>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    aria-pressed={paymentMethod === 'upi_qr'}
                    onClick={() => setPaymentMethod('upi_qr')}
                    className={`w-full p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 ${
                      paymentMethod === 'upi_qr'
                        ? 'border-stone-900 dark:border-stone-100 bg-stone-50 dark:bg-stone-900'
                        : 'border-stone-200 dark:border-stone-800 hover:bg-stone-50/70 dark:hover:bg-stone-900/50'
                    }`}
                  >
                    <QrCode className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          Bank Account UPI QR Transfer
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                            loadingUpiConfig
                              ? 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-700'
                              : upiConfig?.enabled
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {loadingUpiConfig
                            ? 'Checking...'
                            : upiConfig?.enabled
                              ? 'Direct Bank UPI'
                              : 'Setup Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">
                        {upiConfig?.enabled
                          ? `Scan scannable QR & pay ${upiConfig.beneficiaryName} (${upiConfig.upiId}), then submit your UTR reference.`
                          : 'Administrator must configure merchant UPI ID & bank details before accepting Bank QR transfers.'}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={paymentMethod === 'upi_instant'}
                    onClick={() => setPaymentMethod('upi_instant')}
                    className={`w-full p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 ${
                      paymentMethod === 'upi_instant'
                        ? 'border-stone-900 dark:border-stone-100 bg-stone-50 dark:bg-stone-900'
                        : 'border-stone-200 dark:border-stone-800 hover:bg-stone-50/70 dark:hover:bg-stone-900/50'
                    }`}
                  >
                    <Smartphone className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                        UPI Instant · Razorpay
                      </span>
                      <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">
                        Pay via Google Pay, PhonePe, Paytm, or any UPI app inside Razorpay Checkout.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={paymentMethod === 'card'}
                    onClick={() => setPaymentMethod('card')}
                    className={`w-full p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 ${
                      paymentMethod === 'card'
                        ? 'border-stone-900 dark:border-stone-100 bg-stone-50 dark:bg-stone-900'
                        : 'border-stone-200 dark:border-stone-800 hover:bg-stone-50/70 dark:hover:bg-stone-900/50'
                    }`}
                  >
                    <CreditCard className="w-5 h-5 text-stone-700 dark:text-stone-300 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                        Cards, Netbanking &amp; Wallets · Razorpay
                      </span>
                      <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">
                        Visa, Mastercard, RuPay credit/debit cards and netbanking via Razorpay.
                      </p>
                    </div>
                  </button>
                </div>

                {errorMessage && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errorMessage}</span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Right Sticky Order Summary & Pay Action */}
        <aside className="lg:col-span-5 bg-white dark:bg-[#1A1918] rounded-2xl border border-stone-200 dark:border-stone-800 p-4 sm:p-5 space-y-4 lg:sticky lg:top-24">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-stone-200 dark:border-stone-800">
            <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
              Order Summary ({totalCount} {totalCount === 1 ? 'item' : 'items'})
            </h2>
            {phase === 'review' && (
              <button
                type="button"
                onClick={onBackToCart}
                className="text-xs font-semibold text-amber-800 dark:text-amber-400 hover:underline"
              >
                Edit Bag
              </button>
            )}
          </div>

          <ul className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
            {items.map(({ product, quantity }) => (
              <li key={product.id} className="flex items-center justify-between gap-3 text-xs sm:text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-stone-900 dark:text-stone-100 truncate">
                    {quantity}× {product.name}
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    {product.packSize} · ₹{product.price.toFixed(0)} each
                  </p>
                </div>
                <span className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums shrink-0">
                  ₹{(product.price * quantity).toFixed(0)}
                </span>
              </li>
            ))}
          </ul>

          <div className="pt-3 border-t border-stone-200 dark:border-stone-800 space-y-1.5 text-xs sm:text-sm">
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
            <div className="flex justify-between text-base font-bold text-stone-900 dark:text-stone-100 pt-2.5 border-t border-stone-200 dark:border-stone-800">
              <span>Amount Payable</span>
              <span className="font-mono tabular-nums">₹{total.toFixed(2)}</span>
            </div>
          </div>

          {phase === 'review' && (
            <>
              {!user ? (
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Sign in with Google to Pay</span>
                </button>
              ) : !activeAddress ? (
                <button
                  type="button"
                  onClick={onOpenNewAddress}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-amber-700 text-white text-sm font-medium hover:bg-amber-800 transition-colors flex items-center justify-center gap-2"
                >
                  <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Add Delivery Address to Pay</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    processing ||
                    hasStockConflict ||
                    items.length === 0 ||
                    (paymentMethod === 'upi_qr' && !upiConfig?.enabled)
                  }
                  onClick={() => void handleStartPayment()}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-50 text-sm font-semibold transition-colors tabular-nums flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {processing
                      ? 'Preparing Gateway...'
                      : hasStockConflict
                        ? 'Adjust Out-of-Stock Quantities in Bag'
                        : paymentMethod === 'upi_qr'
                          ? upiConfig?.enabled
                            ? `Show UPI QR & Pay · ₹${total.toFixed(2)}`
                            : 'Bank UPI QR Not Configured Yet'
                          : `Pay Now · ₹${total.toFixed(2)}`}
                  </span>
                </button>
              )}
              <p className="text-[11px] text-center text-stone-500 dark:text-stone-400">
                18+ age verification enforced at doorstep. All online payments verified server-side.
              </p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
};
