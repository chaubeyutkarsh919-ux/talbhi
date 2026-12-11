import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Lock,
  Megaphone,
  MessageSquare,
  Minus,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { TALBHI_CATALOG } from '../data/catalog';
import { createDeliveryMessage } from '../lib/deliveryMessages';
import { getStatusLabel, isTerminalStatus } from '../lib/orderStatus';
import {
  DEFAULT_PREDEFINED_MESSAGES,
  DEFAULT_SITE_MESSAGING_CONFIG,
  deleteCatalogProduct,
  saveCatalogProduct,
  saveSiteMessagingConfig,
  updateProductStockOnly,
} from '../lib/siteConfig';
import { DeliveryChatPanel } from './DeliveryChatPanel';
import type {
  OrderRecord,
  Product,
  ProductCategory,
  SiteMessagingConfig,
  UserProfile,
} from '../types/talbhi';

interface SiteControlAdminDashboardProps {
  currentUser: UserProfile;
  products: Product[];
  allOrders: OrderRecord[];
  messagingConfig: SiteMessagingConfig;
  onCatalogUpdated?: () => void;
  onOpenOperationsConsole: () => void;
  onPreviewStorefront: () => void;
}

type StudioSection = 'products' | 'texting' | 'dispatch';

const CATEGORIES: Array<Exclude<ProductCategory, 'All'>> = [
  'Full Bold',
  'Menthol & Burst',
  'Clove & Kretek',
  'Slims',
];

const ACCENT_PRESETS = [
  { label: 'Crimson', hex: '#991B1B' },
  { label: 'Charcoal', hex: '#1F2937' },
  { label: 'Teal', hex: '#0D9488' },
  { label: 'Spice', hex: '#7C2D12' },
  { label: 'Slate', hex: '#374151' },
  { label: 'Cobalt', hex: '#1E40AF' },
  { label: 'Amber', hex: '#92400E' },
];

const IMAGE_PRESETS = [
  { label: 'Typographic Pack Card (No Photo)', url: '' },
  { label: 'Crimson Bold Pack Photo', url: '/src/assets/images/pack_obsidian_bold_1795953270303.jpg' },
  { label: 'Arctic Menthol Pack Photo', url: '/src/assets/images/pack_arctic_menthol_1795953269788.jpg' },
  { label: 'Clove Spice Pack Photo', url: '/src/assets/images/pack_clove_spice_1795953269751.jpg' },
  { label: 'Silver Slim Pack Photo', url: '/src/assets/images/pack_silver_slim_1795953270860.jpg' },
];

const BUILTIN_IDS = new Set(TALBHI_CATALOG.map((p) => p.id));

function createBlankProduct(): Product {
  return {
    id: `pmi-custom-${Date.now().toString(36)}`,
    name: '',
    brandName: 'Marlboro',
    brandLine: 'Godfrey Phillips · PMI',
    brandGroup: 'Marlboro',
    category: 'Full Bold',
    packSize: '20 Sticks',
    strengthLabel: 'Balanced Rich',
    nicotineMg: '0.7 mg',
    tarMg: '8 mg',
    price: 360,
    imageUrl: '',
    accentTone: '#991B1B',
    tag: 'New Arrival',
    description: '',
    tastingNotes: '',
    stockCount: 20,
    isActive: true,
  };
}

export const SiteControlAdminDashboard: React.FC<SiteControlAdminDashboardProps> = ({
  currentUser,
  products,
  allOrders,
  messagingConfig,
  onCatalogUpdated,
  onOpenOperationsConsole,
  onPreviewStorefront,
}) => {
  const [section, setSection] = useState<StudioSection>('products');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Product Catalog State
  const [productSearch, setProductSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<ProductCategory>('All');
  const [showHidden, setShowHidden] = useState(true);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isNewProduct, setIsNewProduct] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  // One-Sided Texting Config State
  const [messagingEnabled, setMessagingEnabled] = useState(messagingConfig.messagingEnabled);
  const [allowPartnerCustomText, setAllowPartnerCustomText] = useState(
    messagingConfig.allowPartnerCustomText
  );
  const [panelTitle, setPanelTitle] = useState(messagingConfig.panelTitle);
  const [customerReadOnlyNotice, setCustomerReadOnlyNotice] = useState(
    messagingConfig.customerReadOnlyNotice
  );
  const [templates, setTemplates] = useState<string[]>(messagingConfig.predefinedMessages);
  const [newTemplateDraft, setNewTemplateDraft] = useState('');
  const [broadcastEnabled, setBroadcastEnabled] = useState(messagingConfig.broadcastEnabled);
  const [broadcastSenderLabel, setBroadcastSenderLabel] = useState(
    messagingConfig.broadcastSenderLabel
  );
  const [broadcastTitle, setBroadcastTitle] = useState(messagingConfig.broadcastTitle);
  const [broadcastBody, setBroadcastBody] = useState(messagingConfig.broadcastBody);
  const [savingConfig, setSavingConfig] = useState(false);

  // Direct One-Way Dispatch Messaging State
  const [dispatchOrderSearch, setDispatchOrderSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [dispatchSenderLabel, setDispatchSenderLabel] = useState('TALBHI Dispatch');
  const [dispatchMessageDraft, setDispatchMessageDraft] = useState('');
  const [sendingDispatchMsg, setSendingDispatchMsg] = useState(false);

  useEffect(() => {
    setMessagingEnabled(messagingConfig.messagingEnabled);
    setAllowPartnerCustomText(messagingConfig.allowPartnerCustomText);
    setPanelTitle(messagingConfig.panelTitle);
    setCustomerReadOnlyNotice(messagingConfig.customerReadOnlyNotice);
    setTemplates(
      messagingConfig.predefinedMessages.length > 0
        ? messagingConfig.predefinedMessages
        : [...DEFAULT_PREDEFINED_MESSAGES]
    );
    setBroadcastEnabled(messagingConfig.broadcastEnabled);
    setBroadcastSenderLabel(messagingConfig.broadcastSenderLabel);
    setBroadcastTitle(messagingConfig.broadcastTitle);
    setBroadcastBody(messagingConfig.broadcastBody);
  }, [messagingConfig]);

  const productMetrics = useMemo(() => {
    const total = products.length;
    const active = products.filter((p) => p.isActive !== false).length;
    const lowStock = products.filter((p) => p.stockCount > 0 && p.stockCount <= 5).length;
    const outOfStock = products.filter((p) => p.stockCount <= 0).length;
    return { total, active, lowStock, outOfStock };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (!showHidden && p.isActive === false) return false;
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.id.toLowerCase().includes(q) &&
        !p.brandLine.toLowerCase().includes(q) &&
        !p.packSize.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, productSearch, categoryFilter, showHidden]);

  const activeOrders = useMemo(() => {
    const q = dispatchOrderSearch.trim().toLowerCase();
    return allOrders.filter((o) => {
      if (isTerminalStatus(o.status)) return false;
      if (!q) return true;
      return (
        o.orderId.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.courierName.toLowerCase().includes(q)
      );
    });
  }, [allOrders, dispatchOrderSearch]);

  const selectedDispatchOrder = useMemo(() => {
    if (activeOrders.length === 0) return null;
    if (selectedOrderId) {
      const found = activeOrders.find((o) => o.orderId === selectedOrderId);
      if (found) return found;
    }
    return activeOrders[0];
  }, [activeOrders, selectedOrderId]);

  const handleQuickStockDelta = async (product: Product, delta: number) => {
    setFeedback(null);
    setBusyProductId(product.id);
    const nextStock = Math.max(0, Math.min(1000, product.stockCount + delta));
    try {
      await updateProductStockOnly(product.id, nextStock);
      setFeedback({
        type: 'ok',
        text: `Updated ${product.name} stock to ${nextStock} packs.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update stock count.',
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const handleToggleProductVisibility = async (product: Product) => {
    setFeedback(null);
    setBusyProductId(product.id);
    const nextActive = product.isActive === false;
    try {
      await saveCatalogProduct({
        ...product,
        isActive: nextActive,
      });
      onCatalogUpdated?.();
      setFeedback({
        type: 'ok',
        text: `${product.name} is now ${nextActive ? 'visible on storefront' : 'hidden from storefront'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to change product visibility.',
      });
    } finally {
      setBusyProductId(null);
    }
  };

  const handleSaveProductModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    setFeedback(null);
    setSavingProduct(true);
    try {
      await saveCatalogProduct(editingProduct);
      onCatalogUpdated?.();
      setFeedback({
        type: 'ok',
        text: `Saved "${editingProduct.name}" to live storefront catalog.`,
      });
      setEditingProduct(null);
      setIsNewProduct(false);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save product.',
      });
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDeleteOrResetProduct = async (product: Product) => {
    setFeedback(null);
    setSavingProduct(true);
    try {
      await deleteCatalogProduct(product.id);
      if (BUILTIN_IDS.has(product.id)) {
        const base = TALBHI_CATALOG.find((item) => item.id === product.id);
        if (base) {
          await updateProductStockOnly(base.id, base.stockCount).catch(() => {});
        }
        onCatalogUpdated?.();
        setFeedback({
          type: 'ok',
          text: `Restored "${product.name}" to default catalog specifications.`,
        });
      } else {
        onCatalogUpdated?.();
        setFeedback({
          type: 'ok',
          text: `Removed custom product "${product.name}" from catalog.`,
        });
      }
      setEditingProduct(null);
      setIsNewProduct(false);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to remove product override.',
      });
    } finally {
      setSavingProduct(false);
    }
  };

  const handleAddTemplate = () => {
    const clean = newTemplateDraft.trim().slice(0, 160);
    if (!clean) return;
    if (templates.length >= 12) {
      setFeedback({ type: 'err', text: 'Maximum of 12 predefined quick-text templates allowed.' });
      return;
    }
    setTemplates((prev) => [...prev, clean]);
    setNewTemplateDraft('');
  };

  const handleMoveTemplate = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= templates.length) return;
    setTemplates((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleSaveMessagingConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFeedback(null);
    setSavingConfig(true);
    try {
      await saveSiteMessagingConfig(
        {
          messagingEnabled,
          allowPartnerCustomText,
          panelTitle,
          customerReadOnlyNotice,
          predefinedMessages: templates,
          broadcastEnabled,
          broadcastTitle,
          broadcastBody,
          broadcastSenderLabel,
        },
        currentUser.id
      );
      setFeedback({
        type: 'ok',
        text: 'One-sided texting rules, quick templates, and customer banner synced live.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save texting configuration.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSendDirectDispatchMessage = async (textToSend: string) => {
    if (!selectedDispatchOrder) return;
    const clean = textToSend.trim().slice(0, 500);
    if (!clean) return;

    setFeedback(null);
    setSendingDispatchMsg(true);
    try {
      await createDeliveryMessage({
        order: selectedDispatchOrder,
        senderUid: currentUser.id,
        senderRole: 'system',
        senderName: dispatchSenderLabel.trim() || 'TALBHI Dispatch',
        text: clean,
      });
      if (textToSend === dispatchMessageDraft) {
        setDispatchMessageDraft('');
      }
      setFeedback({
        type: 'ok',
        text: `Sent one-sided update to ${selectedDispatchOrder.customerName} (${selectedDispatchOrder.orderId}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send one-sided dispatch message.',
      });
    } finally {
      setSendingDispatchMsg(false);
    }
  };

  const sectionTitle =
    section === 'products'
      ? 'Product Catalog & Live Stock'
      : section === 'texting'
        ? 'One-Sided Texting System'
        : 'Direct Order Broadcasts';

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Workspace Sidebar (240px–260px) */}
        <aside className="w-full lg:w-64 shrink-0 bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 space-y-5">
          <div className="space-y-1 pb-4 border-b border-stone-200 dark:border-stone-800">
            <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
              Single-Admin Site Control
            </p>
            <h2 className="text-lg font-semibold text-stone-900 dark:text-stone-100 leading-snug">
              Storefront &amp; Texting Studio
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
              {currentUser.email}
            </p>
          </div>

          <nav aria-label="Site studio sections" className="space-y-1">
            {(
              [
                { id: 'products', label: 'Products & Stock', icon: Package },
                { id: 'texting', label: 'One-Sided Texting', icon: MessageSquare },
                { id: 'dispatch', label: 'Order Broadcasts', icon: Megaphone },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-2.5 transition-colors text-left ${
                    active
                      ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950'
                      : 'text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-stone-200 dark:border-stone-800 space-y-2">
            <button
              type="button"
              onClick={onOpenOperationsConsole}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center gap-2 transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>Operations Console</span>
            </button>

            <button
              type="button"
              onClick={onPreviewStorefront}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 flex items-center gap-2 transition-colors"
            >
              <Store className="w-3.5 h-3.5 text-stone-500 shrink-0" />
              <span>View Live Storefront</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace Canvas */}
        <div className="flex-1 min-w-0 w-full space-y-6">
          {/* Top Breadcrumb + Primary Action Bar */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Admin <span aria-hidden="true">/</span> Site Studio <span aria-hidden="true">/</span>{' '}
                <span className="text-stone-900 dark:text-stone-100 font-medium">{sectionTitle}</span>
              </p>
              <h1 className="text-xl sm:text-2xl font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
                {sectionTitle}
              </h1>
            </div>

            {section === 'products' && (
              <button
                type="button"
                onClick={() => {
                  setIsNewProduct(true);
                  setEditingProduct(createBlankProduct());
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Product</span>
              </button>
            )}

            {section === 'texting' && (
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => void handleSaveMessagingConfig()}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Save className="w-4 h-4" />
                <span>{savingConfig ? 'Saving...' : 'Publish Texting Changes'}</span>
              </button>
            )}
          </div>

          {feedback && (
            <div
              role="status"
              className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                aria-label="Dismiss notification"
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* TAB 1: PRODUCTS & LIVE STOCK */}
          {section === 'products' && (
            <div className="space-y-5">
              {/* 4-Column Metric Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500 dark:text-stone-400">Total SKUs</p>
                  <p className="text-2xl font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums mt-1">
                    {productMetrics.total}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500 dark:text-stone-400">Visible on Site</p>
                  <p className="text-2xl font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
                    {productMetrics.active}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500 dark:text-stone-400">Low Stock (1–5)</p>
                  <p className="text-2xl font-mono font-semibold text-amber-800 dark:text-amber-400 tabular-nums mt-1">
                    {productMetrics.lowStock}
                  </p>
                </div>
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
                  <p className="text-xs text-stone-500 dark:text-stone-400">Out of Stock</p>
                  <p className="text-2xl font-mono font-semibold text-red-700 dark:text-red-400 tabular-nums mt-1">
                    {productMetrics.outOfStock}
                  </p>
                </div>
              </div>

              {/* Search & Category Filter Toolbar */}
              <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 flex-1">
                  <label className="relative flex-1 min-w-[200px] max-w-xs block">
                    <span className="sr-only">Search catalog products</span>
                    <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Search product name or SKU..."
                      className="w-full min-h-[40px] pl-9 pr-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
                    />
                  </label>

                  <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-900 rounded-xl overflow-x-auto">
                    {(['All', ...CATEGORIES] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          categoryFilter === cat
                            ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                            : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={showHidden}
                    onChange={(e) => setShowHidden(e.target.checked)}
                    className="rounded border-stone-300 accent-stone-900"
                  />
                  <span>Show hidden products</span>
                </label>
              </div>

              {/* High-Density Product Management Grid */}
              <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/70 text-stone-500 dark:text-stone-400">
                        <th className="py-3 px-4 font-semibold">Product</th>
                        <th className="py-3 px-4 font-semibold">Category · Format</th>
                        <th className="py-3 px-4 font-semibold text-right">Price</th>
                        <th className="py-3 px-4 font-semibold">Live Stock</th>
                        <th className="py-3 px-4 font-semibold">Storefront</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
                      {filteredProducts.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            className="py-10 text-center text-stone-500 dark:text-stone-400"
                          >
                            No products match your search or category filter.
                          </td>
                        </tr>
                      ) : (
                        filteredProducts.map((product) => {
                          const hidden = product.isActive === false;
                          const busy = busyProductId === product.id;
                          return (
                            <tr
                              key={product.id}
                              className="hover:bg-stone-50/70 dark:hover:bg-stone-900/40"
                            >
                              <td className="py-3.5 px-4 align-middle">
                                <div className="flex items-center gap-3 min-w-[200px]">
                                  <span
                                    aria-hidden="true"
                                    className="w-3 h-8 rounded-sm shrink-0"
                                    style={{ backgroundColor: product.accentTone }}
                                  />
                                  <div className="min-w-0">
                                    <p className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                                      {product.name}
                                    </p>
                                    <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                                      {product.brandLine} · <span className="font-mono">{product.id}</span>
                                    </p>
                                  </div>
                                </div>
                              </td>

                              <td className="py-3.5 px-4 align-middle text-stone-700 dark:text-stone-300 whitespace-nowrap">
                                <p className="font-medium">{product.category}</p>
                                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                                  {product.packSize} · {product.strengthLabel}
                                </p>
                              </td>

                              <td className="py-3.5 px-4 align-middle text-right font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums whitespace-nowrap">
                                ₹{product.price.toFixed(0)}
                              </td>

                              <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy || product.stockCount <= 0}
                                    onClick={() => void handleQuickStockDelta(product, -1)}
                                    aria-label={`Decrease stock for ${product.name}`}
                                    className="w-7 h-7 rounded-lg border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span
                                    className={`w-10 text-center font-mono font-semibold tabular-nums ${
                                      product.stockCount <= 0
                                        ? 'text-red-700 dark:text-red-400'
                                        : product.stockCount <= 5
                                          ? 'text-amber-800 dark:text-amber-400'
                                          : 'text-stone-900 dark:text-stone-100'
                                    }`}
                                  >
                                    {product.stockCount}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busy || product.stockCount >= 1000}
                                    onClick={() => void handleQuickStockDelta(product, 5)}
                                    aria-label={`Add 5 stock for ${product.name}`}
                                    className="px-2 h-7 rounded-lg border border-stone-200 dark:border-stone-700 text-[11px] font-mono font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40"
                                  >
                                    +5
                                  </button>
                                </div>
                              </td>

                              <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleToggleProductVisibility(product)}
                                  className={`inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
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

                              <td className="py-3.5 px-4 align-middle text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsNewProduct(false);
                                    setEditingProduct({ ...product });
                                  }}
                                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 font-medium transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: ONE-SIDED TEXTING SYSTEM */}
          {section === 'texting' && (
            <form onSubmit={(e) => void handleSaveMessagingConfig(e)} className="grid lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-5">
                {/* Channel Governance */}
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                  <div>
                    <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                      One-Sided Texting Rules
                    </h2>
                    <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                      Customers always remain read-only. Control how delivery partners and dispatch post updates site-wide.
                    </p>
                  </div>

                  <div className="space-y-3 pt-1">
                    <label className="flex items-start justify-between gap-4 p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 cursor-pointer">
                      <div>
                        <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                          Enable Partner Delivery Messaging
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                          Turn off to pause all delivery partner messages across active orders while keeping Admin broadcasts active.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={messagingEnabled}
                        onChange={(e) => setMessagingEnabled(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded accent-stone-900"
                      />
                    </label>

                    <label className="flex items-start justify-between gap-4 p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 cursor-pointer">
                      <div>
                        <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                          Allow Partner Custom Free-Text Replies
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                          When disabled, delivery partners can only send your approved one-tap templates below.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={allowPartnerCustomText}
                        onChange={(e) => setAllowPartnerCustomText(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded accent-stone-900"
                      />
                    </label>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label
                        htmlFor="studio-panel-title"
                        className="text-xs font-medium text-stone-700 dark:text-stone-300"
                      >
                        Feed Panel Title
                      </label>
                      <input
                        id="studio-panel-title"
                        type="text"
                        required
                        maxLength={80}
                        value={panelTitle}
                        onChange={(e) => setPanelTitle(e.target.value)}
                        className="w-full min-h-[40px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="studio-readonly-notice"
                        className="text-xs font-medium text-stone-700 dark:text-stone-300"
                      >
                        Customer Read-Only Footer Notice
                      </label>
                      <input
                        id="studio-readonly-notice"
                        type="text"
                        required
                        maxLength={240}
                        value={customerReadOnlyNotice}
                        onChange={(e) => setCustomerReadOnlyNotice(e.target.value)}
                        className="w-full min-h-[40px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Predefined One-Tap Quick-Text Templates */}
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                        Predefined Quick-Text Templates
                      </h2>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        Synced to both the Delivery Partner dashboard and Admin direct dispatch controls ({templates.length}/12).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTemplates([...DEFAULT_PREDEFINED_MESSAGES])}
                      className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Defaults</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {templates.map((tpl, idx) => (
                      <div key={`${idx}-${tpl.slice(0, 12)}`} className="flex items-center gap-2">
                        <span className="w-6 text-center text-[11px] font-mono text-stone-400 tabular-nums shrink-0">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          maxLength={160}
                          value={tpl}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTemplates((prev) => prev.map((item, i) => (i === idx ? val : item)));
                          }}
                          aria-label={`Quick-text template ${idx + 1}`}
                          className="flex-1 min-h-[38px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                        />
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveTemplate(idx, -1)}
                          aria-label="Move template up"
                          className="w-8 h-8 rounded-lg border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-35"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === templates.length - 1}
                          onClick={() => handleMoveTemplate(idx, 1)}
                          aria-label="Move template down"
                          className="w-8 h-8 rounded-lg border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-35"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={templates.length <= 1}
                          onClick={() =>
                            setTemplates((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove template"
                          className="w-8 h-8 rounded-lg border border-stone-200 dark:border-stone-700 flex items-center justify-center text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-35"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      maxLength={160}
                      value={newTemplateDraft}
                      onChange={(e) => setNewTemplateDraft(e.target.value)}
                      placeholder="Add new quick-tap message template..."
                      className="flex-1 min-h-[40px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                    />
                    <button
                      type="button"
                      disabled={!newTemplateDraft.trim() || templates.length >= 12}
                      onClick={handleAddTemplate}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-stone-300 dark:border-stone-700 text-xs font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-45 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Template</span>
                    </button>
                  </div>
                </div>

                {/* Site-Wide One-Way Announcement Banner */}
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                        Site-Wide Customer One-Way Notice
                      </h2>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        Display a read-only dispatch announcement on the customer Catalog and Live Tracking pages.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-stone-800 dark:text-stone-200 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={broadcastEnabled}
                        onChange={(e) => setBroadcastEnabled(e.target.checked)}
                        className="h-4 w-4 rounded accent-stone-900"
                      />
                      <span>Active</span>
                    </label>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="studio-broadcast-sender"
                        className="text-xs font-medium text-stone-700 dark:text-stone-300"
                      >
                        Sender Label
                      </label>
                      <input
                        id="studio-broadcast-sender"
                        type="text"
                        maxLength={60}
                        value={broadcastSenderLabel}
                        onChange={(e) => setBroadcastSenderLabel(e.target.value)}
                        className="w-full min-h-[40px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="studio-broadcast-title"
                        className="text-xs font-medium text-stone-700 dark:text-stone-300"
                      >
                        Notice Title
                      </label>
                      <input
                        id="studio-broadcast-title"
                        type="text"
                        maxLength={80}
                        value={broadcastTitle}
                        onChange={(e) => setBroadcastTitle(e.target.value)}
                        placeholder="e.g. Rain Surge Dispatch Notice"
                        className="w-full min-h-[40px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="studio-broadcast-body"
                      className="text-xs font-medium text-stone-700 dark:text-stone-300"
                    >
                      One-Way Notice Message
                    </label>
                    <textarea
                      id="studio-broadcast-body"
                      rows={2}
                      maxLength={320}
                      value={broadcastBody}
                      onChange={(e) => setBroadcastBody(e.target.value)}
                      placeholder="Write a concise storefront announcement for customers..."
                      className="w-full px-3 py-2 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                </div>
              </div>

              {/* Live Storefront & Feed Preview */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                      Live Site Preview
                    </h2>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400">
                      {messagingEnabled
                        ? allowPartnerCustomText
                          ? 'Templates + Custom Text'
                          : 'Templates Only'
                        : 'Partner Messaging Paused'}
                    </span>
                  </div>

                  {broadcastEnabled && broadcastBody.trim() ? (
                    <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 space-y-1 text-xs">
                      <p className="font-semibold text-amber-900 dark:text-amber-300">
                        {broadcastSenderLabel || 'TALBHI Dispatch'}
                        {broadcastTitle.trim() ? ` · ${broadcastTitle.trim()}` : ''}
                      </p>
                      <p className="text-stone-800 dark:text-stone-200">{broadcastBody}</p>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl border border-dashed border-stone-200 dark:border-stone-800 text-xs text-stone-400 text-center">
                      Site-wide customer banner is currently off
                    </div>
                  )}

                  <div className="border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {panelTitle || 'Delivery Updates Feed'}
                      </span>
                      <span className="text-[11px] text-stone-500 dark:text-stone-400 shrink-0">
                        Customer View
                      </span>
                    </div>
                    <div className="p-4 bg-[#FAF9F6] dark:bg-[#141312] space-y-2 text-xs">
                      <div className="p-2.5 rounded-lg bg-white dark:bg-[#23211E] border border-stone-200 dark:border-stone-700 text-stone-800 dark:text-stone-200">
                        {templates[0] || 'Order picked up and on the way'}
                      </div>
                    </div>
                    <div className="px-4 py-2.5 bg-stone-50 dark:bg-stone-900/80 border-t border-stone-200 dark:border-stone-800 text-[11px] text-stone-500 dark:text-stone-400 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {customerReadOnlyNotice || DEFAULT_SITE_MESSAGING_CONFIG.customerReadOnlyNotice}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* TAB 3: DIRECT ONE-WAY ORDER DISPATCH MESSAGING */}
          {section === 'dispatch' && (
            <div className="grid lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-stone-200 dark:border-stone-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                      Active Orders
                    </h2>
                    <span className="text-xs font-mono text-stone-500 tabular-nums">
                      {activeOrders.length} active
                    </span>
                  </div>
                  <label className="relative block">
                    <span className="sr-only">Filter active orders</span>
                    <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={dispatchOrderSearch}
                      onChange={(e) => setDispatchOrderSearch(e.target.value)}
                      placeholder="Search order ID or customer..."
                      className="w-full min-h-[38px] pl-9 pr-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </label>
                </div>

                <div className="divide-y divide-stone-200 dark:divide-stone-800 max-h-[520px] overflow-y-auto">
                  {activeOrders.length === 0 ? (
                    <div className="p-8 text-center text-xs text-stone-500 dark:text-stone-400">
                      No active in-progress orders require dispatch updates right now.
                    </div>
                  ) : (
                    activeOrders.map((order) => {
                      const selected = selectedDispatchOrder?.orderId === order.orderId;
                      return (
                        <button
                          key={order.orderId}
                          type="button"
                          onClick={() => setSelectedOrderId(order.orderId)}
                          className={`w-full p-4 text-left transition-colors ${
                            selected
                              ? 'bg-amber-50/70 dark:bg-amber-950/30'
                              : 'hover:bg-stone-50 dark:hover:bg-stone-900/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                              {order.orderId}
                            </span>
                            <span className="text-amber-800 dark:text-amber-400 font-medium">
                              {getStatusLabel(order.status)}
                            </span>
                          </div>
                          <p className="text-xs text-stone-700 dark:text-stone-300 mt-1 truncate">
                            {order.customerName} · {order.itemsSummary}
                          </p>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                            Partner: {order.delivery_partner_id ? order.courierName : 'Pending Assignment'}
                          </p>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 space-y-4">
                {selectedDispatchOrder ? (
                  <>
                    <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-mono text-stone-500 dark:text-stone-400">
                            {selectedDispatchOrder.orderId} · {selectedDispatchOrder.customerName}
                          </p>
                          <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
                            Send One-Sided Dispatch Update
                          </h2>
                        </div>
                        <div className="w-full sm:w-48">
                          <label htmlFor="dispatch-sender-label" className="sr-only">
                            Sender display name
                          </label>
                          <input
                            id="dispatch-sender-label"
                            type="text"
                            maxLength={60}
                            value={dispatchSenderLabel}
                            onChange={(e) => setDispatchSenderLabel(e.target.value)}
                            placeholder="Sender Name"
                            className="w-full min-h-[36px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                          One-Tap Templates (Customer receives read-only update immediately)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {templates.map((tpl) => (
                            <button
                              key={tpl}
                              type="button"
                              disabled={sendingDispatchMsg}
                              onClick={() => void handleSendDirectDispatchMessage(tpl)}
                              className="min-h-[34px] px-3 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-amber-50 hover:border-amber-300 dark:hover:bg-amber-950/50 dark:hover:border-amber-700 disabled:opacity-50 transition-colors text-left"
                            >
                              {tpl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSendDirectDispatchMessage(dispatchMessageDraft);
                        }}
                        className="flex items-center gap-2 pt-1"
                      >
                        <input
                          type="text"
                          maxLength={500}
                          disabled={sendingDispatchMsg}
                          value={dispatchMessageDraft}
                          onChange={(e) => setDispatchMessageDraft(e.target.value)}
                          placeholder={`Post one-way message to ${selectedDispatchOrder.customerName}...`}
                          className="flex-1 min-h-[42px] px-3.5 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                        />
                        <button
                          type="submit"
                          disabled={!dispatchMessageDraft.trim() || sendingDispatchMsg}
                          className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium disabled:opacity-45 whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{sendingDispatchMsg ? 'Sending...' : 'Send Update'}</span>
                        </button>
                      </form>
                    </div>

                    <DeliveryChatPanel
                      order={selectedDispatchOrder}
                      currentUserUid={currentUser.id}
                      viewerRole="admin"
                      messagingConfig={messagingConfig}
                    />
                  </>
                ) : (
                  <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-10 text-center space-y-2">
                    <MessageSquare className="w-8 h-8 text-stone-300 dark:text-stone-700 mx-auto" />
                    <p className="text-sm font-medium text-stone-800 dark:text-stone-200">
                      Select an active order to post a one-sided update
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Delivered and cancelled orders are locked in read-only archive mode.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Product Create / Edit Modal */}
      {editingProduct && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isNewProduct ? 'Add new catalog product' : `Edit ${editingProduct.name}`}
          onClick={() => {
            setEditingProduct(null);
            setIsNewProduct(false);
          }}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 px-6 py-4 bg-white/95 dark:bg-[#1A1918]/95 backdrop-blur-md border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-stone-500 dark:text-stone-400">
                  {isNewProduct ? 'New Storefront SKU' : `Editing SKU · ${editingProduct.id}`}
                </p>
                <h2 className="text-lg font-semibold text-stone-900 dark:text-stone-100">
                  {isNewProduct ? 'Add Catalog Product' : editingProduct.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingProduct(null);
                  setIsNewProduct(false);
                }}
                aria-label="Close product editor"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProductModal(e)} className="p-6 space-y-4 text-xs">
              <div className="grid sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label htmlFor="prod-name" className="font-medium text-stone-700 dark:text-stone-300">
                    Product Name
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={editingProduct.name}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, name: e.target.value } : p))
                    }
                    placeholder="e.g. Marlboro Gold Reserve"
                    className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-id" className="font-medium text-stone-700 dark:text-stone-300">
                    SKU ID
                  </label>
                  <input
                    id="prod-id"
                    type="text"
                    required
                    readOnly={!isNewProduct}
                    maxLength={64}
                    value={editingProduct.id}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, id: e.target.value } : p))
                    }
                    className={`w-full min-h-[40px] px-3 font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 ${
                      !isNewProduct ? 'opacity-70 cursor-not-allowed' : ''
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-category" className="font-medium text-stone-700 dark:text-stone-300">
                    Category
                  </label>
                  <select
                    id="prod-category"
                    value={editingProduct.category}
                    onChange={(e) =>
                      setEditingProduct((p) =>
                        p ? { ...p, category: e.target.value as Exclude<ProductCategory, 'All'> } : p
                      )
                    }
                    className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-brandline" className="font-medium text-stone-700 dark:text-stone-300">
                    Brand Line
                  </label>
                  <input
                    id="prod-brandline"
                    type="text"
                    required
                    maxLength={80}
                    value={editingProduct.brandLine}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, brandLine: e.target.value } : p))
                    }
                    className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-price" className="font-medium text-stone-700 dark:text-stone-300">
                    Price (₹)
                  </label>
                  <input
                    id="prod-price"
                    type="number"
                    required
                    min={1}
                    max={50000}
                    value={editingProduct.price}
                    onChange={(e) =>
                      setEditingProduct((p) =>
                        p ? { ...p, price: Number(e.target.value) || 0 } : p
                      )
                    }
                    className="w-full min-h-[40px] px-3 font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-stock" className="font-medium text-stone-700 dark:text-stone-300">
                    Live Stock Count
                  </label>
                  <input
                    id="prod-stock"
                    type="number"
                    required
                    min={0}
                    max={1000}
                    value={editingProduct.stockCount}
                    onChange={(e) =>
                      setEditingProduct((p) =>
                        p ? { ...p, stockCount: Number(e.target.value) || 0 } : p
                      )
                    }
                    className="w-full min-h-[40px] px-3 font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-pack" className="font-medium text-stone-700 dark:text-stone-300">
                    Pack Format
                  </label>
                  <input
                    id="prod-pack"
                    type="text"
                    required
                    maxLength={30}
                    value={editingProduct.packSize}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, packSize: e.target.value } : p))
                    }
                    placeholder="e.g. 20 Sticks or 10 Sticks"
                    className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-strength" className="font-medium text-stone-700 dark:text-stone-300">
                    Strength Label
                  </label>
                  <input
                    id="prod-strength"
                    type="text"
                    required
                    maxLength={40}
                    value={editingProduct.strengthLabel}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, strengthLabel: e.target.value } : p))
                    }
                    className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-tar" className="font-medium text-stone-700 dark:text-stone-300">
                    Tar Level
                  </label>
                  <input
                    id="prod-tar"
                    type="text"
                    required
                    maxLength={20}
                    value={editingProduct.tarMg}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, tarMg: e.target.value } : p))
                    }
                    className="w-full min-h-[40px] px-3 font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="prod-nicotine" className="font-medium text-stone-700 dark:text-stone-300">
                    Nicotine Level
                  </label>
                  <input
                    id="prod-nicotine"
                    type="text"
                    required
                    maxLength={20}
                    value={editingProduct.nicotineMg}
                    onChange={(e) =>
                      setEditingProduct((p) => (p ? { ...p, nicotineMg: e.target.value } : p))
                    }
                    className="w-full min-h-[40px] px-3 font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>
              </div>

              {/* Image & Accent */}
              <div className="grid sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label htmlFor="prod-image-preset" className="font-medium text-stone-700 dark:text-stone-300">
                    Pack Visual Asset
                  </label>
                  <select
                    id="prod-image-preset"
                    value={
                      IMAGE_PRESETS.some((p) => p.url === (editingProduct.imageUrl || ''))
                        ? editingProduct.imageUrl || ''
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        setEditingProduct((p) => (p ? { ...p, imageUrl: e.target.value } : p));
                      }
                    }}
                    className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  >
                    {IMAGE_PRESETS.map((preset) => (
                      <option key={preset.label} value={preset.url}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="__custom__">Custom HTTPS Image URL</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <span className="font-medium text-stone-700 dark:text-stone-300 block">
                    Accent Tone
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    {ACCENT_PRESETS.map((swatch) => {
                      const active =
                        editingProduct.accentTone.toUpperCase() === swatch.hex.toUpperCase();
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          onClick={() =>
                            setEditingProduct((p) => (p ? { ...p, accentTone: swatch.hex } : p))
                          }
                          aria-label={`Select ${swatch.label} accent`}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center border ${
                            active
                              ? 'border-stone-900 dark:border-white scale-110'
                              : 'border-transparent'
                          }`}
                          style={{ backgroundColor: swatch.hex }}
                        >
                          {active && <Check className="w-3.5 h-3.5 text-white" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="prod-image-url" className="font-medium text-stone-700 dark:text-stone-300">
                  Image Path or HTTPS URL (Optional)
                </label>
                <input
                  id="prod-image-url"
                  type="text"
                  maxLength={500}
                  value={editingProduct.imageUrl || ''}
                  onChange={(e) =>
                    setEditingProduct((p) => (p ? { ...p, imageUrl: e.target.value } : p))
                  }
                  placeholder="/src/assets/images/... or https://..."
                  className="w-full min-h-[40px] px-3 font-mono bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="prod-notes" className="font-medium text-stone-700 dark:text-stone-300">
                  Tasting Notes
                </label>
                <input
                  id="prod-notes"
                  type="text"
                  required
                  maxLength={160}
                  value={editingProduct.tastingNotes}
                  onChange={(e) =>
                    setEditingProduct((p) => (p ? { ...p, tastingNotes: e.target.value } : p))
                  }
                  placeholder="e.g. Roasted Virginia · Crisp finish"
                  className="w-full min-h-[40px] px-3 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="prod-desc" className="font-medium text-stone-700 dark:text-stone-300">
                  Storefront Description
                </label>
                <textarea
                  id="prod-desc"
                  rows={2}
                  required
                  minLength={4}
                  maxLength={400}
                  value={editingProduct.description}
                  onChange={(e) =>
                    setEditingProduct((p) => (p ? { ...p, description: e.target.value } : p))
                  }
                  className="w-full px-3 py-2 bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingProduct.isActive !== false}
                  onChange={(e) =>
                    setEditingProduct((p) => (p ? { ...p, isActive: e.target.checked } : p))
                  }
                  className="h-4 w-4 rounded accent-stone-900"
                />
                <span className="font-medium text-stone-800 dark:text-stone-200">
                  Visible in Customer Catalog
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-200 dark:border-stone-800">
                {!isNewProduct ? (
                  <button
                    type="button"
                    disabled={savingProduct}
                    onClick={() => void handleDeleteOrResetProduct(editingProduct)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium disabled:opacity-50"
                  >
                    {BUILTIN_IDS.has(editingProduct.id) ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset to Default</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Product</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProduct(null);
                      setIsNewProduct(false);
                    }}
                    className="min-h-[40px] px-4 rounded-xl border border-stone-200 dark:border-stone-700 font-medium text-stone-700 dark:text-stone-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProduct}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white font-medium disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingProduct ? 'Saving...' : 'Save Product'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
