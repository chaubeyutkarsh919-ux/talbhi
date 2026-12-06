import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowRight,
  Lock,
  MapPin,
  Minus,
  Phone,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearPendingCheckoutSession,
  loadPendingCheckoutSession,
  type PendingCheckoutSession,
} from '../lib/paymentClient';
import type { CartItem, SavedAddress } from '../types/talbhi';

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
  onSignIn: () => Promise<void>;
  onProceedToCheckout: () => void;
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
  onSignIn,
  onProceedToCheckout,
}) => {
  const [pendingSession, setPendingSession] = useState<PendingCheckoutSession | null>(null);

  useEffect(() => {
    if (!open || !user?.uid) {
      setPendingSession(null);
      return;
    }
    setPendingSession(loadPendingCheckoutSession(user.uid));
  }, [open, user?.uid]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const exciseTax = Number((subtotal * 0.12).toFixed(2));
  const deliveryFee = subtotal >= 500 || subtotal === 0 ? 0 : 35;
  const total = Number((subtotal + exciseTax + deliveryFee).toFixed(2));

  const hasStockConflict = items.some((item) => {
    const available = stockById[item.product.id] ?? item.product.stockCount;
    return item.quantity > available;
  });

  const handleCheckoutNavigation = () => {
    if (!user || !activeAddress || hasStockConflict) return;
    onClose();
    onProceedToCheckout();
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
        className="w-full max-w-md bg-white dark:bg-[#1A1918] h-dvh max-h-dvh flex flex-col border-l border-stone-200 dark:border-stone-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-stone-900 dark:text-stone-100" aria-hidden="true" />
            <h2 id="cart-drawer-title" className="text-lg font-semibold text-stone-900 dark:text-stone-100">
              Your Bag
            </h2>
            {totalCount > 0 && (
              <span className="text-xs font-mono text-stone-500 dark:text-stone-400 tabular-nums">
                ({totalCount})
              </span>
            )}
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

        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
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
                Resume the Payment Gateway to check your ₹{pendingSession.amountRupees.toFixed(2)} transaction status or retry.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onProceedToCheckout();
                }}
                className="min-h-[34px] px-3 py-1 rounded-lg bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 font-semibold"
              >
                Open Payment Gateway
              </button>
            </div>
          )}

          {items.length === 0 ? (
            <div className="py-14 text-center space-y-3">
              <ShoppingBag className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" aria-hidden="true" />
              <p className="text-base font-medium text-stone-900 dark:text-stone-100">Your TALBHI bag is empty</p>
              <p className="text-sm text-stone-600 dark:text-stone-400">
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

              {/* Delivery Address Preview */}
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

              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex items-center gap-2.5 text-xs text-stone-600 dark:text-stone-300">
                <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>
                  Next step: Complete your payment via UPI, Card, Netbanking, or Wallets in our secure Razorpay Payment Gateway.
                </span>
              </div>
            </>
          )}
        </div>

        {items.length > 0 && (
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
                <span>Add Delivery Address to Continue</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={hasStockConflict}
                onClick={handleCheckoutNavigation}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-50 text-sm font-medium transition-colors tabular-nums flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {hasStockConflict
                    ? 'Adjust Out-of-Stock Quantities'
                    : `Proceed to Payment Gateway · ₹${total.toFixed(2)}`}
                </span>
                {!hasStockConflict && <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
