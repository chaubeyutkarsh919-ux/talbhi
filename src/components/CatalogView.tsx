import React, { useCallback, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  Clock,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { HERO_BANNER_IMAGE } from '../data/catalog';
import { BrandPosterCarousel } from './BrandPosterCarousel';
import { PWAInstallButton } from './PWAInstallButton';
import type {
  CartItem,
  PackFilter,
  PriceBracket,
  Product,
  ProductCategory,
  SavedAddress,
  SiteMessagingConfig,
  SortOrder,
} from '../types/talbhi';

interface CatalogViewProps {
  products: Product[];
  cart: CartItem[];
  activeAddress: SavedAddress | null;
  isSignedIn: boolean;
  messagingConfig?: SiteMessagingConfig;
  onSelectProduct: (product: Product) => void;
  onAddToCart: (product: Product) => void;
  onOpenAddressModal: () => void;
  onGoToAddresses: () => void;
  onSignIn: () => Promise<void>;
}

const CATEGORIES: ProductCategory[] = [
  'All',
  'Full Bold',
  'Menthol & Burst',
  'Clove & Kretek',
  'Slims',
];

type StockFilter = 'all' | 'in_stock' | 'low_stock';

const PRICE_BRACKETS: Array<{ id: PriceBracket; label: string }> = [
  { id: 'all', label: 'All Prices' },
  { id: 'under_150', label: 'Under ₹150' },
  { id: '150_350', label: '₹150 – ₹350' },
  { id: 'over_350', label: '₹350+' },
];

const PACK_OPTIONS: Array<{ id: PackFilter; label: string }> = [
  { id: 'all', label: 'All Packs' },
  { id: '10_12', label: '10–12 Sticks' },
  { id: '20', label: '20 Sticks' },
];

const STOCK_OPTIONS: Array<{ id: StockFilter; label: string }> = [
  { id: 'all', label: 'All Stock' },
  { id: 'in_stock', label: 'In Stock' },
  { id: 'low_stock', label: 'Low Stock' },
];

export const CatalogView: React.FC<CatalogViewProps> = ({
  products,
  cart,
  activeAddress,
  isSignedIn,
  messagingConfig,
  onSelectProduct,
  onAddToCart,
  onOpenAddressModal,
  onGoToAddresses,
  onSignIn,
}) => {
  const [selectedEditionIds, setSelectedEditionIds] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<ProductCategory>('All');
  const [priceBracket, setPriceBracket] = useState<PriceBracket>('all');
  const [packFilter, setPackFilter] = useState<PackFilter>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [sortBy, setSortBy] = useState<SortOrder>('featured');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [addressExpanded, setAddressExpanded] = useState(false);

  const cartQtyMap = useMemo(() => {
    const map: Record<string, number> = {};
    cart.forEach((item) => {
      map[item.product.id] = item.quantity;
    });
    return map;
  }, [cart]);

  const stockCountsSummary = useMemo(() => {
    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    products.forEach((p) => {
      if (p.stockCount <= 0) outOfStock += 1;
      else if (p.stockCount <= 5) lowStock += 1;
      else inStock += 1;
    });
    return { inStock, lowStock, outOfStock, totalAvailable: inStock + lowStock };
  }, [products]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedEditionIds.length > 0) count += selectedEditionIds.length;
    if (selectedCategory !== 'All') count += 1;
    if (priceBracket !== 'all') count += 1;
    if (packFilter !== 'all') count += 1;
    if (stockFilter !== 'all') count += 1;
    if (sortBy !== 'featured') count += 1;
    return count;
  }, [
    selectedEditionIds.length,
    selectedCategory,
    priceBracket,
    packFilter,
    stockFilter,
    sortBy,
  ]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((item) => {
      const matchesEditionList =
        selectedEditionIds.length === 0 || selectedEditionIds.includes(item.id);
      const matchesCat = selectedCategory === 'All' || item.category === selectedCategory;

      const matchesPrice =
        priceBracket === 'all' ||
        (priceBracket === 'under_150' && item.price < 150) ||
        (priceBracket === '150_350' && item.price >= 150 && item.price <= 350) ||
        (priceBracket === 'over_350' && item.price > 350);

      const isSmallPack =
        item.packSize.startsWith('10') || item.packSize.startsWith('12');
      const matchesPack =
        packFilter === 'all' ||
        (packFilter === '10_12' && isSmallPack) ||
        (packFilter === '20' && !isSmallPack);

      const matchesStock =
        stockFilter === 'all' ||
        (stockFilter === 'in_stock' && item.stockCount > 0) ||
        (stockFilter === 'low_stock' && item.stockCount > 0 && item.stockCount <= 5);

      const matchesSearch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.brandName.toLowerCase().includes(q) ||
        item.brandLine.toLowerCase().includes(q) ||
        item.brandGroup.toLowerCase().includes(q) ||
        item.packSize.toLowerCase().includes(q) ||
        item.tastingNotes.toLowerCase().includes(q);

      return (
        matchesEditionList &&
        matchesCat &&
        matchesPrice &&
        matchesPack &&
        matchesStock &&
        matchesSearch
      );
    });

    if (sortBy === 'price_asc') {
      return [...list].sort((a, b) => a.price - b.price);
    }
    if (sortBy === 'price_desc') {
      return [...list].sort((a, b) => b.price - a.price);
    }
    return list;
  }, [
    products,
    selectedEditionIds,
    selectedCategory,
    priceBracket,
    packFilter,
    stockFilter,
    sortBy,
    searchQuery,
  ]);

  const handleToggleEdition = (productId: string) => {
    setSelectedEditionIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const handleSelectPoster = useCallback((productId: string | null) => {
    setSelectedEditionIds(productId ? [productId] : []);
  }, []);

  const handleQuickAdd = (e: React.MouseEvent, product: Product) => {
    e.stopPropagation();
    const inBag = cartQtyMap[product.id] || 0;
    if (product.stockCount <= 0 || inBag >= product.stockCount) return;
    onAddToCart(product);
    setJustAddedId(product.id);
    setTimeout(() => {
      setJustAddedId((curr) => (curr === product.id ? null : curr));
    }, 1100);
  };

  const resetAllFilters = () => {
    setSelectedEditionIds([]);
    setSelectedCategory('All');
    setPriceBracket('all');
    setPackFilter('all');
    setStockFilter('all');
    setSortBy('featured');
    setSearchQuery('');
  };

  const activeLabel = activeAddress
    ? activeAddress.label === 'Other' && activeAddress.customLabel
      ? activeAddress.customLabel
      : activeAddress.label
    : null;

  const fullAddressSummary = activeAddress
    ? [
        activeAddress.houseFlatNo,
        activeAddress.floor,
        activeAddress.apartmentRoadArea,
        activeAddress.formattedAddress,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <div className="space-y-5 sm:space-y-8 pb-6 sm:pb-10">
      {/* Compact Express Delivery Address Strip */}
      <section aria-label="Delivery address" className="max-w-7xl mx-auto px-4 sm:px-6 pt-3 sm:pt-4">
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 space-y-2">
          <div className="flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (activeAddress) {
                  setAddressExpanded((v) => !v);
                } else if (isSignedIn) {
                  onOpenAddressModal();
                } else {
                  void onSignIn();
                }
              }}
              aria-expanded={activeAddress ? addressExpanded : undefined}
              className="flex items-center gap-2.5 sm:gap-3 text-left min-w-0 flex-1 group rounded-xl"
            >
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-400 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-stone-600 dark:text-stone-400">
                  <span className="inline-flex items-center gap-1 font-semibold text-stone-900 dark:text-stone-100 whitespace-nowrap">
                    <Clock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                    18 mins
                  </span>
                  {activeLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-amber-800 dark:text-amber-400 truncate">
                        {activeLabel}
                      </span>
                    </>
                  )}
                </div>
                <p className="text-xs sm:text-sm font-medium text-stone-800 dark:text-stone-200 flex items-center gap-1 mt-0.5 min-w-0">
                  {activeAddress ? (
                    <>
                      <span className="truncate" title={fullAddressSummary}>
                        {activeAddress.houseFlatNo}
                        {activeAddress.floor ? `, ${activeAddress.floor}` : ''},{' '}
                        {activeAddress.apartmentRoadArea}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-stone-500 shrink-0 transition-transform ${
                          addressExpanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </>
                  ) : (
                    <>
                      <span className="truncate text-stone-600 dark:text-stone-300">
                        {isSignedIn
                          ? 'Set flat no., landmark & delivery location'
                          : 'Sign in to set delivery address'}
                      </span>
                      <ChevronDown className="w-4 h-4 text-stone-500 shrink-0" aria-hidden="true" />
                    </>
                  )}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={isSignedIn ? onGoToAddresses : () => void onSignIn()}
              className="min-h-[38px] sm:min-h-[40px] px-3 sm:px-3.5 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 text-xs font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
            >
              {activeAddress ? 'Change' : isSignedIn ? 'Add Address' : 'Sign In'}
            </button>
          </div>

          {activeAddress && addressExpanded && (
            <div className="pt-2 border-t border-stone-100 dark:border-stone-800 text-xs text-stone-600 dark:text-stone-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0 break-words">
                <p className="text-stone-800 dark:text-stone-100 font-medium">{fullAddressSummary}</p>
                {activeAddress.landmark && (
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Landmark: {activeAddress.landmark}
                  </p>
                )}
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  Receiver: {activeAddress.receiverName} · {activeAddress.receiverPhone}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenAddressModal}
                className="self-start sm:self-center min-h-[34px] px-3 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-stone-100 font-medium whitespace-nowrap shrink-0"
              >
                Add / Edit
              </button>
            </div>
          )}
        </div>
      </section>

      {messagingConfig?.broadcastEnabled && messagingConfig.broadcastBody.trim() && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 rounded-2xl px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-amber-900 dark:text-amber-300">
                {messagingConfig.broadcastSenderLabel}
                {messagingConfig.broadcastTitle.trim() ? ` · ${messagingConfig.broadcastTitle.trim()}` : ''}
              </p>
              <p className="text-stone-800 dark:text-stone-200 break-words">{messagingConfig.broadcastBody}</p>
            </div>
            <span className="text-[11px] text-amber-800/80 dark:text-amber-400/80 shrink-0">
              One-Way Notice
            </span>
          </div>
        </section>
      )}

      {/* Editorial Hero Split */}
      <section aria-label="Featured collection" className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid lg:grid-cols-12 gap-0 lg:gap-6 items-stretch bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl sm:rounded-3xl overflow-hidden">
          <div className="lg:col-span-5 p-5 sm:p-8 lg:p-9 flex flex-col justify-between gap-5 order-2 lg:order-1">
            <div className="space-y-2.5 sm:space-y-3.5">
              <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
                Mumbai Express Hub · Climate-Sealed Dispatch
              </p>
              <h1 className="text-[1.65rem] sm:text-4xl lg:text-[2.65rem] font-semibold text-stone-900 dark:text-stone-100 tracking-tight text-balance leading-[1.1]">
                Marlboro blends, delivered in minutes.
              </h1>
              <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed max-w-md">
                Sealed 10-stick pocket packs and 20-stick boxes with live hub stock counts and GPS rider tracking.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href="#catalog-grid"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors whitespace-nowrap"
              >
                <span>Shop Collection</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={isSignedIn ? onOpenAddressModal : () => void onSignIn()}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 text-sm font-medium hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap"
              >
                <MapPin className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>{activeAddress ? 'Edit Address' : 'Set Address'}</span>
              </button>

              <PWAInstallButton variant="subtle" />
            </div>
          </div>

          <div className="lg:col-span-7 relative aspect-[16/9] sm:aspect-[16/8] lg:aspect-auto lg:min-h-[320px] bg-stone-200 dark:bg-stone-900 order-1 lg:order-2">
            {!failedImages['hero'] ? (
              <img
                src={HERO_BANNER_IMAGE}
                alt="TALBHI curated cigarette packs on travertine stone"
                referrerPolicy="no-referrer"
                onError={() => setFailedImages((p) => ({ ...p, hero: true }))}
                className="w-full h-full object-cover lg:absolute lg:inset-0"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-stone-900 text-stone-100 p-8">
                <span className="font-display text-3xl sm:text-4xl tracking-tight">TALBHI</span>
              </div>
            )}
          </div>
        </div>

        {/* 4-column Service Strip */}
        <div className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-3 sm:p-4">
            <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400">Hub Inventory</p>
            <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 mt-0.5 tabular-nums">
              {stockCountsSummary.totalAvailable}/{products.length} Packs Ready
            </p>
          </div>
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-3 sm:p-4">
            <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400">Pack Formats</p>
            <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 mt-0.5">10-Stick &amp; 20-Stick</p>
          </div>
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-3 sm:p-4">
            <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400">Courier Dispatch</p>
            <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 mt-0.5 tabular-nums">18–25 Min Express</p>
          </div>
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-3 sm:p-4">
            <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400">Doorstep Handoff</p>
            <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 mt-0.5">4-Digit Delivery PIN</p>
          </div>
        </div>
      </section>

      {/* Catalog Grid */}
      <section id="catalog-grid" className="max-w-7xl mx-auto px-4 sm:px-6 space-y-4">
        {/* Heading + Search + Filters Toggle + Sort */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 sm:gap-4">
          <div>
            <h2 className="text-xl sm:text-3xl font-semibold text-stone-900 dark:text-stone-100">Reserve Collection</h2>
            <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mt-0.5 tabular-nums">
              Showing {filteredProducts.length} of {products.length} packs ·{' '}
              {stockCountsSummary.inStock} in stock · {stockCountsSummary.lowStock} low stock
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search brand, stick, blend..."
                aria-label="Search cigarette catalog"
                className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:border-amber-700"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((o) => !o)}
                className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filtersOpen || activeFilterCount > 0
                    ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950'
                    : 'border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{activeFilterCount > 0 ? `Filters (${activeFilterCount})` : 'Filters'}</span>
              </button>

              <div className="relative flex-1 sm:flex-initial min-w-[140px]">
                <ArrowUpDown className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <select
                  aria-label="Sort cigarettes by price"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOrder)}
                  className="w-full min-h-[44px] pl-8 pr-7 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-medium text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700 cursor-pointer"
                >
                  <option value="featured">Sort: Featured</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                </select>
              </div>

              {(activeFilterCount > 0 || searchQuery.trim().length > 0) && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-medium text-stone-700 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Crumpled-to-Flat Marlboro Poster Scroller */}
        <BrandPosterCarousel
          products={products}
          selectedEditionIds={selectedEditionIds}
          onSelectPoster={handleSelectPoster}
        />

        {/* Inline Quick Filter Bars */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div
            role="group"
            aria-label="Filter by blend category"
            className="flex items-center gap-1 p-1 bg-stone-200/75 dark:bg-stone-800/80 rounded-xl max-w-full overflow-x-auto no-scrollbar"
          >
            {CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                aria-pressed={selectedCategory === category}
                onClick={() => setSelectedCategory(category)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategory === category
                    ? 'bg-white text-stone-900 dark:bg-stone-950 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {category}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Filter by price range"
            className="flex items-center gap-1 p-1 bg-stone-200/75 dark:bg-stone-800/80 rounded-xl self-start max-w-full overflow-x-auto no-scrollbar shrink-0"
          >
            {PRICE_BRACKETS.map((bracket) => (
              <button
                key={bracket.id}
                type="button"
                aria-pressed={priceBracket === bracket.id}
                onClick={() => setPriceBracket(bracket.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  priceBracket === bracket.id
                    ? 'bg-white text-stone-900 dark:bg-stone-950 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {bracket.label}
              </button>
            ))}
          </div>
        </div>

        {/* Expandable Multi-Filter Panel (Prices, Pack Size, Stock & Specific Brands Multi-Select) */}
        {filtersOpen && (
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 sm:p-5 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
              {/* Price Bracket Controls */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">Price Range (INR)</p>
                <div className="grid grid-cols-2 gap-2">
                  {PRICE_BRACKETS.map((bracket) => {
                    const active = priceBracket === bracket.id;
                    return (
                      <button
                        key={bracket.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPriceBracket(bracket.id)}
                        className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                          active
                            ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950'
                            : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                        }`}
                      >
                        {bracket.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pack Size (10s vs 20s) */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">Cigarette Pack Size</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PACK_OPTIONS.map((opt) => {
                    const active = packFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPackFilter(opt.id)}
                        className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950'
                            : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Stock Availability */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">Stock Availability</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {STOCK_OPTIONS.map((opt) => {
                    const active = stockFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setStockFilter(opt.id)}
                        className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950'
                            : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Specific Marlboro Editions Multi-Select */}
            <div className="pt-4 border-t border-stone-200 dark:border-stone-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                  Marlboro Editions (Multi-Select)
                </p>
                {selectedEditionIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedEditionIds([])}
                    className="text-xs font-medium text-amber-800 dark:text-amber-400 hover:underline"
                  >
                    Clear Selection ({selectedEditionIds.length})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {products.map((item) => {
                  const selected = selectedEditionIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleToggleEdition(item.id)}
                      className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                        selected
                          ? 'border-amber-700 bg-amber-50 text-amber-950 dark:border-amber-500 dark:bg-amber-950/60 dark:text-amber-200'
                          : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800'
                      }`}
                    >
                      {selected && <Check className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />}
                      <span>{item.name}</span>
                      <span className="text-stone-500 dark:text-stone-400">· ₹{item.price}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {filteredProducts.length === 0 ? (
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 sm:p-10 text-center space-y-3">
            <p className="text-base font-medium text-stone-900 dark:text-stone-100">No cigarettes match your active filters</p>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Try clearing your price bracket, pack size, brand selection, or search query to view all {products.length} packs.
            </p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium transition-colors"
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {filteredProducts.map((product) => {
              const added = justAddedId === product.id;
              const inBag = cartQtyMap[product.id] || 0;
              const outOfStock = product.stockCount <= 0;
              const lowStock = product.stockCount > 0 && product.stockCount <= 5;
              const maxReached = !outOfStock && inBag >= product.stockCount;

              return (
                <article
                  key={product.id}
                  className={`group bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden transition-all flex flex-col ${
                    outOfStock ? 'opacity-85' : 'hover:-translate-y-0.5 hover:shadow-md dark:hover:border-stone-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectProduct(product)}
                    aria-label={`Inspect ${product.name} (${product.packSize}, ₹${product.price.toFixed(0)})`}
                    className="text-left flex-1 flex flex-col focus-visible:outline-none"
                  >
                    <div className="w-full aspect-[4/3] bg-stone-100 dark:bg-stone-900 overflow-hidden relative shrink-0">
                      {product.imageUrl && !failedImages[product.id] ? (
                        <img
                          src={product.imageUrl}
                          alt={product.name}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedImages((p) => ({ ...p, [product.id]: true }))}
                          className={`w-full h-full object-cover object-center transition-transform duration-300 ${
                            outOfStock ? 'grayscale opacity-60' : 'group-hover:scale-[1.02]'
                          }`}
                        />
                      ) : (
                        <div className="w-full h-full bg-stone-100 dark:bg-stone-900 flex items-center justify-center p-4 sm:p-5">
                          <div
                            className={`w-28 h-40 sm:w-32 sm:h-44 rounded-xl bg-white dark:bg-[#232220] border border-stone-200 dark:border-stone-700 shadow-sm flex flex-col justify-between overflow-hidden ${
                              outOfStock ? 'opacity-50 grayscale' : ''
                            }`}
                          >
                            <div className="h-3.5 w-full" style={{ backgroundColor: product.accentTone }} />
                            <div className="px-3 text-center space-y-1.5">
                              <p className="text-[9px] uppercase tracking-widest text-stone-500 dark:text-stone-400">
                                {product.brandLine}
                              </p>
                              <p className="font-display text-sm font-semibold text-stone-900 dark:text-stone-100 leading-tight">
                                {product.name}
                              </p>
                              <p className="text-[10px] text-stone-600 dark:text-stone-400">{product.strengthLabel}</p>
                            </div>
                            <div className="px-3 pb-2.5 text-center">
                              <span className="text-[10px] font-mono text-stone-600 dark:text-stone-400 tabular-nums">
                                {product.packSize}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-4 sm:p-5 pb-3 flex-1 flex flex-col justify-between gap-1.5 w-full">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-stone-600 dark:text-stone-400 truncate">
                          {product.brandLine} · {product.packSize}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 font-medium shrink-0 tabular-nums ${
                            outOfStock
                              ? 'text-red-700 dark:text-red-400'
                              : lowStock
                                ? 'text-amber-800 dark:text-amber-400'
                                : 'text-emerald-800 dark:text-emerald-400'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full ${
                              outOfStock
                                ? 'bg-red-600 dark:bg-red-400'
                                : lowStock
                                  ? 'bg-amber-600 dark:bg-amber-400'
                                  : 'bg-emerald-600 dark:bg-emerald-400'
                            }`}
                          />
                          {outOfStock
                            ? 'Out of stock'
                            : lowStock
                              ? `Only ${product.stockCount} left`
                              : `In stock (${product.stockCount})`}
                        </span>
                      </div>
                      <h3 className="text-lg font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                        {product.name}
                      </h3>
                      <p className="text-xs text-stone-600 dark:text-stone-400 line-clamp-2 leading-relaxed">
                        {product.tastingNotes}
                      </p>
                    </div>
                  </button>

                  <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-3 border-t border-stone-100 dark:border-stone-800 flex items-center justify-between gap-3">
                    <span className="text-base font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                      ₹{product.price.toFixed(0)}
                    </span>

                    <button
                      type="button"
                      disabled={outOfStock || maxReached}
                      onClick={(e) => handleQuickAdd(e, product)}
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        outOfStock
                          ? 'bg-stone-200 dark:bg-stone-800 text-stone-500 dark:text-stone-400 cursor-not-allowed'
                          : maxReached
                            ? 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 cursor-not-allowed'
                            : added
                              ? 'bg-emerald-700 text-white'
                              : 'bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white'
                      }`}
                    >
                      {!outOfStock && !maxReached && (
                        added ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {outOfStock
                          ? 'Out of Stock'
                          : maxReached
                            ? `Max ${product.stockCount} in Bag`
                            : added
                              ? 'Added'
                              : 'Add to Bag'}
                      </span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
