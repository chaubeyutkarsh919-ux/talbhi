import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Minus,
  Search,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import { saveCatalogProduct, updateProductStockOnly } from '../lib/siteConfig';
import type { Product } from '../types/talbhi';

interface AdminCatalogPricingPanelProps {
  products: Product[];
  onCatalogUpdated?: () => void;
  onOpenSiteStudio?: () => void;
}

export const AdminCatalogPricingPanel: React.FC<AdminCatalogPricingPanelProps> = ({
  products,
  onCatalogUpdated,
  onOpenSiteStudio,
}) => {
  const [search, setSearch] = useState('');
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setPriceDrafts((prev) => {
      const next = { ...prev };
      for (const p of products) {
        if (next[p.id] === undefined) {
          next[p.id] = String(p.price);
        }
      }
      return next;
    });
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [products, search]);

  const handleSavePrice = async (product: Product) => {
    const raw = priceDrafts[product.id] ?? String(product.price);
    const parsed = Math.round(Number(raw));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 50000) {
      setFeedback({ type: 'err', text: 'Price must be between ₹1 and ₹50,000.' });
      return;
    }

    setBusyId(product.id);
    setFeedback(null);
    try {
      await saveCatalogProduct({
        ...product,
        price: parsed,
      });
      setPriceDrafts((prev) => ({ ...prev, [product.id]: String(parsed) }));
      onCatalogUpdated?.();
      setFeedback({
        type: 'ok',
        text: `Updated "${product.name}" customer price to ₹${parsed}. Live storefront & checkout totals updated.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update product price.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleStockDelta = async (product: Product, delta: number) => {
    setBusyId(product.id);
    setFeedback(null);
    const nextStock = Math.max(0, Math.min(1000, product.stockCount + delta));
    try {
      await saveCatalogProduct({
        ...product,
        stockCount: nextStock,
      });
      await updateProductStockOnly(product.id, nextStock).catch(() => {});
      onCatalogUpdated?.();
      setFeedback({
        type: 'ok',
        text: `Updated "${product.name}" stock to ${nextStock} packs.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update stock.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleVisibility = async (product: Product) => {
    setBusyId(product.id);
    setFeedback(null);
    const nextActive = product.isActive === false;
    try {
      await saveCatalogProduct({
        ...product,
        isActive: nextActive,
      });
      onCatalogUpdated?.();
      setFeedback({
        type: 'ok',
        text: `"${product.name}" is now ${nextActive ? 'visible' : 'hidden'} on the customer dashboard.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to change visibility.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <Tag className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <span>Customer Catalog &amp; Live Pricing</span>
          </h2>
          <p className="text-xs text-stone-600 dark:text-stone-400 mt-0.5">
            Changes saved here immediately update product prices on the Customer Dashboard, Cart Bag, and Payment Gateway QR totals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU or blend..."
              className="min-h-[38px] pl-8 pr-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-xs text-stone-900 dark:text-stone-100"
            />
          </div>
          {onOpenSiteStudio && (
            <button
              type="button"
              onClick={onOpenSiteStudio}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-semibold text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Full Product Studio</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl border text-xs flex items-start gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/70 text-stone-500 dark:text-stone-400">
                <th className="py-3 px-4 font-semibold">Product</th>
                <th className="py-3 px-4 font-semibold">Customer Price (₹)</th>
                <th className="py-3 px-4 font-semibold">Stock</th>
                <th className="py-3 px-4 font-semibold">Visibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
              {filtered.map((product) => {
                const draft = priceDrafts[product.id] ?? String(product.price);
                const busy = busyId === product.id;
                const priceChanged = Math.round(Number(draft)) !== product.price;
                const hidden = product.isActive === false;

                return (
                  <tr key={product.id} className="hover:bg-stone-50/70 dark:hover:bg-stone-900/40">
                    <td className="py-3.5 px-4 align-middle min-w-[200px]">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-8 rounded-sm shrink-0"
                          style={{ backgroundColor: product.accentTone }}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {product.name}
                          </p>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                            {product.category} · {product.packSize} ·{' '}
                            <span className="font-mono">{product.id}</span>
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="text-stone-500 dark:text-stone-400 font-mono">₹</span>
                        <input
                          type="number"
                          min={1}
                          max={50000}
                          aria-label={`Price for ${product.name}`}
                          value={draft}
                          onChange={(e) =>
                            setPriceDrafts((prev) => ({ ...prev, [product.id]: e.target.value }))
                          }
                          className="w-24 min-h-[36px] px-2.5 rounded-lg bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 font-mono font-semibold text-stone-900 dark:text-stone-100"
                        />
                        <button
                          type="button"
                          disabled={busy || !priceChanged}
                          onClick={() => void handleSavePrice(product)}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-40 font-semibold inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || product.stockCount <= 0}
                          onClick={() => void handleStockDelta(product, -1)}
                          aria-label={`Decrease stock for ${product.name}`}
                          className="w-7 h-7 rounded-lg border border-stone-200 dark:border-stone-700 flex items-center justify-center hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-9 text-center font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
                          {product.stockCount}
                        </span>
                        <button
                          type="button"
                          disabled={busy || product.stockCount >= 1000}
                          onClick={() => void handleStockDelta(product, 5)}
                          className="px-2 h-7 rounded-lg border border-stone-200 dark:border-stone-700 text-[11px] font-mono font-medium hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
                        >
                          +5
                        </button>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleVisibility(product)}
                        className={`inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-lg border font-medium transition-colors ${
                          hidden
                            ? 'border-stone-200 dark:border-stone-700 text-stone-500 dark:text-stone-400 bg-stone-50 dark:bg-stone-900'
                            : 'border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30'
                        }`}
                      >
                        {hidden ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>Hidden</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>Visible</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
