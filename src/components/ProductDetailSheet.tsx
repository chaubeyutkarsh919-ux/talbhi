import React, { useEffect, useState } from 'react';
import { MapPin, Minus, Plus, X } from 'lucide-react';
import type { Product } from '../types/talbhi';

interface ProductDetailSheetProps {
  product: Product | null;
  inBagCount: number;
  onClose: () => void;
  onAddToCart: (product: Product, quantity: number) => void;
}

export const ProductDetailSheet: React.FC<ProductDetailSheetProps> = ({
  product,
  inBagCount,
  onClose,
  onAddToCart,
}) => {
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    setQuantity(1);
  }, [product?.id]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  if (!product) return null;

  const remainingAllowed = Math.max(0, Math.min(10, product.stockCount) - inBagCount);
  const outOfStock = product.stockCount <= 0;
  const maxAllowed = Math.max(1, remainingAllowed);
  const safeQty = Math.min(quantity, maxAllowed);

  const handleAdd = () => {
    if (outOfStock || remainingAllowed <= 0) return;
    onAddToCart(product, safeQty);
    setQuantity(1);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 dark:bg-black/70 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdp-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl bg-white dark:bg-[#1A1918] rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-stone-800 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 bg-stone-300 dark:bg-stone-700 rounded-full mx-auto my-2.5 shrink-0" />

        <div className="overflow-y-auto grid sm:grid-cols-2 gap-0 min-h-0">
          <div className="bg-stone-100 dark:bg-stone-900 aspect-[4/3] sm:aspect-auto sm:h-full relative overflow-hidden">
            {product.imageUrl ? (
              <img
                src={product.imageUrl}
                alt={product.name}
                referrerPolicy="no-referrer"
                className={`w-full h-full object-cover object-center ${outOfStock ? 'grayscale opacity-65' : ''}`}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-stone-100 dark:bg-stone-900">
                <div
                  className={`w-36 h-52 rounded-2xl bg-white dark:bg-[#232220] border border-stone-200 dark:border-stone-700 shadow-md flex flex-col justify-between overflow-hidden ${
                    outOfStock ? 'grayscale opacity-60' : ''
                  }`}
                >
                  <div className="h-4 w-full" style={{ backgroundColor: product.accentTone }} />
                  <div className="px-4 text-center space-y-1.5">
                    <span className="text-[10px] uppercase tracking-widest text-stone-400 block">
                      {product.brandLine}
                    </span>
                    <span className="font-display text-lg font-semibold text-stone-900 dark:text-stone-100 leading-tight block">
                      {product.name}
                    </span>
                  </div>
                  <div className="px-4 pb-3 text-center">
                    <span className="text-xs font-mono text-stone-500 dark:text-stone-400">{product.packSize}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="p-4 sm:p-6 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:pb-6 flex flex-col justify-between gap-4 sm:gap-5">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    {product.brandLine} · {product.category}
                  </p>
                  <h2 id="pdp-title" className="text-2xl font-semibold text-stone-900 dark:text-stone-100 mt-1">
                    {product.name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close product details"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800 shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-baseline justify-between gap-3">
                <p className="text-2xl font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  ₹{product.price.toFixed(0)}
                </p>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
                    outOfStock
                      ? 'text-red-700 dark:text-red-400'
                      : product.stockCount <= 5
                        ? 'text-amber-800 dark:text-amber-400'
                        : 'text-emerald-800 dark:text-emerald-400'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      outOfStock
                        ? 'bg-red-600 dark:bg-red-400'
                        : product.stockCount <= 5
                          ? 'bg-amber-600 dark:bg-amber-400'
                          : 'bg-emerald-600 dark:bg-emerald-400'
                    }`}
                  />
                  {outOfStock
                    ? 'Out of Stock'
                    : product.stockCount <= 5
                      ? `Low Stock · ${product.stockCount} packs left`
                      : `In Stock · ${product.stockCount} packs available`}
                </span>
              </div>

              <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">{product.description}</p>

              <div className="grid grid-cols-2 gap-3 py-3 border-y border-stone-200 dark:border-stone-800 text-xs">
                <div>
                  <span className="text-stone-500 dark:text-stone-400">Format</span>
                  <p className="font-medium text-stone-900 dark:text-stone-100 mt-0.5">{product.packSize}</p>
                </div>
                <div>
                  <span className="text-stone-500 dark:text-stone-400">Profile</span>
                  <p className="font-medium text-stone-900 dark:text-stone-100 mt-0.5">{product.strengthLabel}</p>
                </div>
                <div>
                  <span className="text-stone-500 dark:text-stone-400">Tar / Nicotine</span>
                  <p className="font-mono font-medium text-stone-900 dark:text-stone-100 mt-0.5 tabular-nums">
                    {product.tarMg} / {product.nicotineMg}
                  </p>
                </div>
                <div>
                  <span className="text-stone-500 dark:text-stone-400">Notes</span>
                  <p className="font-medium text-stone-900 dark:text-stone-100 mt-0.5">{product.tastingNotes}</p>
                </div>
              </div>

              <div className="flex items-start gap-2 p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-[11px] text-stone-600 dark:text-stone-400">
                <MapPin className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Dispatched sealed from our Mumbai hub in 18–25 mins with live GPS tracking and a 4-digit delivery PIN.
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <div className="flex items-center border border-stone-300 dark:border-stone-700 rounded-xl overflow-hidden shrink-0">
                <button
                  type="button"
                  disabled={outOfStock || remainingAllowed <= 0}
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Decrease quantity"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-9 text-center text-sm font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {outOfStock || remainingAllowed <= 0 ? 0 : safeQty}
                </span>
                <button
                  type="button"
                  disabled={outOfStock || safeQty >= maxAllowed || remainingAllowed <= 0}
                  onClick={() => setQuantity((q) => Math.min(maxAllowed, q + 1))}
                  aria-label="Increase quantity"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                disabled={outOfStock || remainingAllowed <= 0}
                onClick={handleAdd}
                className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:bg-stone-200 dark:disabled:bg-stone-800 disabled:text-stone-500 text-sm font-medium transition-colors tabular-nums whitespace-nowrap"
              >
                {outOfStock
                  ? 'Currently Out of Stock'
                  : remainingAllowed <= 0
                    ? `Max ${product.stockCount} in Bag`
                    : `Add to Bag · ₹${(product.price * safeQty).toFixed(0)}`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
