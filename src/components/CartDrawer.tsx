import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  AlertCircle,
  Lock,
  MapPin,
  Minus,
  Phone,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { syncOrderToRtdb } from '../lib/rtdbSync';
import { DISPATCH_HUB } from '../data/catalog';
import type { CartItem, OrderRecord, PaymentMethod, SavedAddress } from '../types/talbhi';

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

  if (!open) return null;

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const exciseTax = Number((subtotal * 0.12).toFixed(2));
  const deliveryFee = subtotal >= 500 || subtotal === 0 ? 0 : 35;
  const total = Number((subtotal + exciseTax + deliveryFee).toFixed(2));

  const hasStockConflict = items.some((item) => {
    const available = stockById[item.product.id] ?? item.product.stockCount;
    return item.quantity > available;
  });

  const handleCheckout = async () => {
    if (!user || !activeAddress || items.length === 0 || hasStockConflict) return;
    setCheckoutError(null);
    setPlacingOrder(true);

    const orderId = `TB-${Date.now().toString(36).toUpperCase()}`;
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

    const orderDocPayload = {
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

    try {
      await runTransaction(db, async (tx) => {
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

        tx.set(doc(db, 'orders', orderId), orderDocPayload);

        boundedItems.forEach((lineItem, idx) => {
          const itemId = `item_${idx + 1}_${lineItem.productId}`.slice(0, 64);
          tx.set(doc(db, 'orders', orderId, 'orderItems', itemId), {
            id: itemId,
            order_id: orderId,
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

      syncOrderToRtdb(orderDocPayload);
      onClearCart();
      onOrderCreated(orderDocPayload);
      onClose();
    } catch (err) {
      setPlacingOrder(false);
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('STOCK_SHORTAGE:')) {
        const [, prodName, left] = msg.split(':');
        setCheckoutError(`Only ${left} pack(s) of ${prodName} remain in stock. Please adjust your bag.`);
        return;
      }
      setCheckoutError('Unable to place order. Please review your saved address and stock availability.');
      handleFirestoreError(err, OperationType.CREATE, `orders/${orderId}`);
    }
    setPlacingOrder(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 dark:bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-drawer-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#1A1918] h-full flex flex-col border-l border-stone-200 dark:border-stone-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-stone-900 dark:text-stone-100" />
            <h2 id="cart-drawer-title" className="text-lg font-semibold text-stone-900 dark:text-stone-100">
              Your Bag
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bag"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <ShoppingBag className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
              <p className="text-base font-medium text-stone-900 dark:text-stone-100">Your TALBHI bag is empty</p>
              <p className="text-sm text-stone-500 dark:text-stone-400">
                Add any blend from the catalog for express doorstep delivery.
              </p>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-stone-200 dark:divide-stone-800">
                {items.map(({ product, quantity }) => {
                  const available = stockById[product.id] ?? product.stockCount;
                  const maxAllowed = Math.min(10, available);
                  const overLimit = quantity > available;

                  return (
                    <li key={product.id} className="py-4 flex items-center gap-4">
                      <div className="w-16 h-16 rounded-xl bg-stone-100 dark:bg-stone-900 overflow-hidden shrink-0 border border-stone-200 dark:border-stone-800">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-stone-900 text-stone-100 flex items-center justify-center text-[10px] font-display">
                            TALBHI
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">{product.name}</p>
                        <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
                          {product.packSize} · ₹{product.price.toFixed(0)} · {available} in stock
                        </p>
                        {overLimit && (
                          <p className="text-[11px] text-red-700 dark:text-red-400 font-medium mt-0.5">
                            Only {available} available — reduce quantity
                          </p>
                        )}

                        <div className="flex items-center gap-2 mt-2">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(product.id, -1)}
                            aria-label={`Decrease ${product.name} quantity`}
                            className="min-w-[36px] min-h-[36px] rounded-lg border border-stone-300 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-6 text-center text-xs font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            disabled={quantity >= maxAllowed}
                            onClick={() => onUpdateQty(product.id, 1)}
                            aria-label={`Increase ${product.name} quantity`}
                            className="min-w-[36px] min-h-[36px] rounded-lg border border-stone-300 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-40"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="text-right space-y-2">
                        <p className="text-sm font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                          ₹{(product.price * quantity).toFixed(0)}
                        </p>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(product.id)}
                          aria-label={`Remove ${product.name}`}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* Blinkit / Swiggy Delivery Address Selector */}
              <div className="space-y-2.5 pt-2 border-t border-stone-200 dark:border-stone-800">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-stone-700 dark:text-stone-300">Delivering To</p>
                  {user && (
                    <button
                      type="button"
                      onClick={onOpenNewAddress}
                      className="text-xs font-semibold text-amber-800 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300"
                    >
                      + Add New
                    </button>
                  )}
                </div>

                {activeAddress ? (
                  <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100">
                        <MapPin className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                        <span>
                          {activeAddress.label === 'Other' && activeAddress.customLabel
                            ? activeAddress.customLabel
                            : activeAddress.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onEditAddress(activeAddress)}
                        className="text-[11px] font-semibold text-amber-800 dark:text-amber-400 hover:underline shrink-0"
                      >
                        Edit Details
                      </button>
                    </div>

                    <p className="text-xs font-medium text-stone-800 dark:text-stone-200">
                      {activeAddress.houseFlatNo}
                      {activeAddress.floor ? `, ${activeAddress.floor}` : ''} ·{' '}
                      {activeAddress.apartmentRoadArea}
                    </p>
                    {activeAddress.landmark && (
                      <p className="text-[11px] text-stone-500 dark:text-stone-400">
                        Landmark: {activeAddress.landmark}
                      </p>
                    )}
                    <p className="text-[11px] text-stone-600 dark:text-stone-400 flex items-center gap-1">
                      <Phone className="w-3 h-3 text-stone-400" />
                      {activeAddress.receiverName} · {activeAddress.receiverPhone}
                    </p>
                    {activeAddress.deliveryInstructions && (
                      <p className="text-[11px] text-amber-900 dark:text-amber-300 font-medium">
                        {activeAddress.deliveryInstructions}
                      </p>
                    )}

                    {addresses.length > 1 && (
                      <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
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
                              onClick={() => onSelectAddress(addr.addressId)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border whitespace-nowrap ${
                                selected
                                  ? 'bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-950 dark:border-stone-100'
                                  : 'bg-white dark:bg-stone-800 text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-700'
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
                    className="w-full p-3.5 rounded-xl border border-dashed border-amber-400 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40 text-left text-xs text-amber-950 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors"
                  >
                    <p className="font-semibold flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-amber-800 dark:text-amber-400" />
                      <span>
                        {user
                          ? 'Add Flat No., Floor, Landmark & Receiver Phone'
                          : 'Sign in to add your delivery address'}
                      </span>
                    </p>
                  </button>
                )}
              </div>

              <div className="space-y-2.5 pt-2 border-t border-stone-200 dark:border-stone-800">
                <p className="text-xs font-medium text-stone-700 dark:text-stone-300">Payment Method</p>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl">
                  {(
                    [
                      { id: 'upi_instant', label: 'UPI' },
                      { id: 'card', label: 'Card' },
                      { id: 'cash_on_delivery', label: 'Cash' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentMethod(opt.id)}
                      className={`min-h-[40px] px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        paymentMethod === opt.id
                          ? 'bg-white text-stone-900 dark:bg-stone-800 dark:text-stone-100 shadow-xs'
                          : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {checkoutError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{checkoutError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {items.length > 0 && (
          <div className="p-6 border-t border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#141413] space-y-4">
            <div className="space-y-1.5 text-sm">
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
              <div className="flex justify-between text-base font-semibold text-stone-900 dark:text-stone-100 pt-2 border-t border-stone-200 dark:border-stone-800">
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
                <Lock className="w-4 h-4" />
                <span>Sign in with Google to Checkout</span>
              </button>
            ) : !activeAddress ? (
              <button
                type="button"
                onClick={onOpenNewAddress}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-amber-700 text-white text-sm font-medium hover:bg-amber-800 transition-colors flex items-center justify-center gap-2"
              >
                <MapPin className="w-4 h-4" />
                <span>Add Delivery Address to Place Order</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={placingOrder || hasStockConflict}
                onClick={() => void handleCheckout()}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-50 text-sm font-medium transition-colors tabular-nums"
              >
                {placingOrder
                  ? 'Dispatching Order...'
                  : hasStockConflict
                    ? 'Adjust Out-of-Stock Quantities'
                    : `Place Express Order · ₹${total.toFixed(2)}`}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
