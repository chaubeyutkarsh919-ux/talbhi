import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import type { Product } from '../types/talbhi';

interface PosterItem {
  id: string;
  productId: string | null;
  title: string;
  subtitle: string;
  categoryHint: string;
  count: number;
  minPrice: number;
  maxPrice: number;
  accentTone: string;
  editionNumber: string;
}

interface BrandPosterCarouselProps {
  products: Product[];
  selectedEditionIds: string[];
  onSelectPoster: (productId: string | null) => void;
}

const FLAT_POLY: Array<[number, number]> = [
  [0, 0],
  [33, 0],
  [67, 0],
  [100, 0],
  [100, 25],
  [100, 50],
  [100, 75],
  [100, 100],
  [67, 100],
  [33, 100],
  [0, 100],
  [0, 75],
  [0, 50],
  [0, 25],
];

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function getCrinklePoly(seedIndex: number): Array<[number, number]> {
  return FLAT_POLY.map(([x, y], k) => {
    const r1 = pseudoRandom(seedIndex * 31 + k * 7) - 0.5;
    const r2 = pseudoRandom(seedIndex * 19 + k * 13) - 0.5;
    const nx = Math.min(100, Math.max(0, x + (x === 0 ? Math.abs(r1) * 7 : x === 100 ? -Math.abs(r1) * 7 : r1 * 8)));
    const ny = Math.min(100, Math.max(0, y + (y === 0 ? Math.abs(r2) * 6 : y === 100 ? -Math.abs(r2) * 6 : r2 * 7)));
    return [nx, ny];
  });
}

function getBallPoly(seedIndex: number): Array<[number, number]> {
  return FLAT_POLY.map((_, k) => {
    const baseAngle = -Math.PI * 0.75 + (k / FLAT_POLY.length) * Math.PI * 2;
    const angleJitter = (pseudoRandom(seedIndex * 23 + k * 11) - 0.5) * 0.2;
    const theta = baseAngle + angleJitter;
    const radius = 33 + pseudoRandom(seedIndex * 41 + k * 17) * 14;
    const x = 50 + Math.cos(theta) * radius;
    const y = 50 + Math.sin(theta) * radius;
    return [x, y];
  });
}

function interpolateClipPath(
  flat: Array<[number, number]>,
  crinkled: Array<[number, number]>,
  ball: Array<[number, number]>,
  crinkleAmt: number,
  ballAmt: number
): string {
  const pts: string[] = [];
  for (let k = 0; k < flat.length; k++) {
    const fx = flat[k][0];
    const fy = flat[k][1];
    const cx = crinkled[k][0];
    const cy = crinkled[k][1];
    const bx = ball[k][0];
    const by = ball[k][1];

    const midX = fx + (cx - fx) * crinkleAmt;
    const midY = fy + (cy - fy) * crinkleAmt;
    const px = midX + (bx - midX) * ballAmt;
    const py = midY + (by - midY) * ballAmt;

    pts.push(`${px.toFixed(1)}% ${py.toFixed(1)}%`);
  }
  return `polygon(${pts.join(', ')})`;
}

function buildCreaseFacets(seedIndex: number) {
  const cx = 46 + (pseudoRandom(seedIndex * 7 + 1) - 0.5) * 12;
  const cy = 48 + (pseudoRandom(seedIndex * 11 + 2) - 0.5) * 12;
  const pA = [22 + pseudoRandom(seedIndex + 3) * 18, 18 + pseudoRandom(seedIndex + 4) * 16];
  const pB = [66 + pseudoRandom(seedIndex + 5) * 18, 16 + pseudoRandom(seedIndex + 6) * 18];
  const pC = [76 + pseudoRandom(seedIndex + 7) * 14, 58 + pseudoRandom(seedIndex + 8) * 18];
  const pD = [32 + pseudoRandom(seedIndex + 9) * 20, 74 + pseudoRandom(seedIndex + 10) * 14];
  const pE = [14 + pseudoRandom(seedIndex + 11) * 16, 52 + pseudoRandom(seedIndex + 12) * 18];

  return [
    { points: `0,0 ${pA[0]},${pA[1]} ${cx},${cy} 0,48`, fill: 'rgba(255,255,255,0.28)' },
    { points: `0,0 52,0 ${pB[0]},${pB[1]} ${pA[0]},${pA[1]}`, fill: 'rgba(0,0,0,0.16)' },
    { points: `52,0 100,0 100,44 ${pB[0]},${pB[1]}`, fill: 'rgba(255,255,255,0.22)' },
    { points: `${pA[0]},${pA[1]} ${pB[0]},${pB[1]} ${cx},${cy}`, fill: 'rgba(0,0,0,0.22)' },
    { points: `${pB[0]},${pB[1]} 100,44 100,100 ${pC[0]},${pC[1]} ${cx},${cy}`, fill: 'rgba(0,0,0,0.12)' },
    { points: `${cx},${cy} ${pC[0]},${pC[1]} 58,100 ${pD[0]},${pD[1]}`, fill: 'rgba(255,255,255,0.26)' },
    { points: `0,48 ${cx},${cy} ${pD[0]},${pD[1]} ${pE[0]},${pE[1]}`, fill: 'rgba(0,0,0,0.20)' },
    { points: `0,48 ${pE[0]},${pE[1]} ${pD[0]},${pD[1]} 0,100`, fill: 'rgba(255,255,255,0.18)' },
    { points: `${pD[0]},${pD[1]} 58,100 100,100 ${pC[0]},${pC[1]}`, fill: 'rgba(0,0,0,0.26)' },
  ];
}

export const BrandPosterCarousel: React.FC<BrandPosterCarouselProps> = ({
  products,
  selectedEditionIds,
  onSelectPoster,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const creaseRefs = useRef<Array<HTMLDivElement | null>>([]);
  const ballOverlayRefs = useRef<Array<HTMLDivElement | null>>([]);
  const contentRefs = useRef<Array<HTMLDivElement | null>>([]);
  const shadowRefs = useRef<Array<HTMLDivElement | null>>([]);

  const rafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const suppressAutoFilterRef = useRef(false);
  const dragStateRef = useRef({
    active: false,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  });

  const [containerWidth, setContainerWidth] = useState(960);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const posters = useMemo<PosterItem[]>(() => {
    const editionPosters: PosterItem[] = products.map((product, idx) => ({
      id: product.id,
      productId: product.id,
      title: product.name,
      subtitle: product.brandLine,
      categoryHint: `${product.strengthLabel} · ${product.packSize}`,
      count: 1,
      minPrice: product.price,
      maxPrice: product.price,
      accentTone: product.accentTone,
      editionNumber: String(idx + 1).padStart(2, '0'),
    }));

    const half = Math.floor(editionPosters.length / 2);
    const leftItems = editionPosters.slice(0, half);
    const rightItems = editionPosters.slice(half);

    const minAll = products.reduce((m, p) => Math.min(m, p.price), Infinity);
    const maxAll = products.reduce((m, p) => Math.max(m, p.price), 0);

    const allPoster: PosterItem = {
      id: 'marlboro-all',
      productId: null,
      title: 'All Marlboro',
      subtitle: 'Godfrey Phillips · PMI',
      categoryHint: 'Complete Marlboro Lineup',
      count: products.length,
      minPrice: Number.isFinite(minAll) ? minAll : 120,
      maxPrice: maxAll || 380,
      accentTone: '#991B1B',
      editionNumber: '00',
    };

    return [...leftItems, allPoster, ...rightItems];
  }, [products]);

  const allMarlboroIndex = useMemo(
    () => Math.max(0, posters.findIndex((p) => p.productId === null)),
    [posters]
  );

  const [focusedIndex, setFocusedIndex] = useState(allMarlboroIndex);
  const focusedIndexRef = useRef(allMarlboroIndex);

  const geometries = useMemo(
    () =>
      posters.map((_, i) => ({
        crinkled: getCrinklePoly(i + 1),
        ball: getBallPoly(i + 1),
        facets: buildCreaseFacets(i + 1),
      })),
    [posters]
  );

  const isMobile = containerWidth < 640;
  const slotWidth = isMobile ? 156 : 200;
  const slotHeight = isMobile ? 192 : 246;
  const slotStride = isMobile ? 132 : 168;
  const sidePadding = Math.max(20, containerWidth / 2 - slotWidth / 2);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateSize = () => setContainerWidth(el.clientWidth || 960);
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const updateVisuals = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    const scrollLeft = el.scrollLeft;
    const viewCenter = scrollLeft + el.clientWidth / 2;

    let closestIdx = 0;
    let closestAbsD = Infinity;

    for (let i = 0; i < posters.length; i++) {
      const card = cardRefs.current[i];
      if (!card) continue;

      const itemCenter = sidePadding + i * slotStride + slotWidth / 2;
      const d = (itemCenter - viewCenter) / slotStride;
      const absD = Math.abs(d);

      if (absD < closestAbsD) {
        closestAbsD = absD;
        closestIdx = i;
      }

      if (prefersReducedMotion) {
        const isFocus = absD < 0.45;
        card.style.transform = `scale(${isFocus ? 1 : 0.88})`;
        card.style.clipPath = 'none';
        card.style.opacity = isFocus ? '1' : '0.68';
        card.style.zIndex = String(100 - Math.round(absD * 10));
        if (creaseRefs.current[i]) creaseRefs.current[i]!.style.opacity = '0';
        if (ballOverlayRefs.current[i]) ballOverlayRefs.current[i]!.style.opacity = '0';
        if (contentRefs.current[i]) contentRefs.current[i]!.style.opacity = '1';
        continue;
      }

      const crinkleRaw = Math.min(1, Math.max(0, absD));
      const crinkleAmt = crinkleRaw * crinkleRaw * (3 - 2 * crinkleRaw);

      const ballRaw = Math.min(1, Math.max(0, (absD - 0.82) / 1.15));
      const ballAmt = ballRaw * ballRaw * (3 - 2 * ballRaw);

      const scale = 1 - crinkleAmt * 0.13 - ballAmt * 0.43;
      const sign = d < 0 ? -1 : 1;
      const seedTilt = ((i % 5) - 2) * 13;
      const rotateZ = sign * crinkleAmt * 3.8 + seedTilt * ballAmt;
      const rotateY = Math.max(-28, Math.min(28, -d * 13));
      const rotateX = crinkleAmt * 7 - ballAmt * 14;
      const translateY = ballAmt * (12 + ((i % 3) - 1) * 9);
      const translateX = -sign * ballAmt * Math.min(26, (absD - 1) * 14);

      card.style.transform = `perspective(900px) translate3d(${translateX.toFixed(1)}px, ${translateY.toFixed(1)}px, 0) rotateY(${rotateY.toFixed(1)}deg) rotateX(${rotateX.toFixed(1)}deg) rotateZ(${rotateZ.toFixed(1)}deg) scale(${scale.toFixed(3)})`;

      const geom = geometries[i];
      if (geom) {
        if (absD < 0.04) {
          card.style.clipPath =
            'polygon(0% 0%, 33% 0%, 67% 0%, 100% 0%, 100% 25%, 100% 50%, 100% 75%, 100% 100%, 67% 100%, 33% 100%, 0% 100%, 0% 75%, 0% 50%, 0% 25%)';
        } else {
          card.style.clipPath = interpolateClipPath(
            FLAT_POLY,
            geom.crinkled,
            geom.ball,
            crinkleAmt,
            ballAmt
          );
        }
      }

      const farFade = absD > 3.8 ? Math.max(0.28, 1 - (absD - 3.8) * 0.25) : 1;
      card.style.opacity = farFade.toFixed(2);
      card.style.zIndex = String(100 - Math.round(absD * 12));

      const creaseEl = creaseRefs.current[i];
      if (creaseEl) {
        creaseEl.style.opacity = (crinkleAmt * 0.85).toFixed(2);
      }

      const ballEl = ballOverlayRefs.current[i];
      if (ballEl) {
        ballEl.style.opacity = Math.min(1, crinkleAmt * 0.34 + ballAmt * 0.78).toFixed(2);
      }

      const contentEl = contentRefs.current[i];
      if (contentEl) {
        contentEl.style.opacity = Math.max(0.18, 1 - ballAmt * 0.82).toFixed(2);
      }

      const shadowEl = shadowRefs.current[i];
      if (shadowEl) {
        shadowEl.style.opacity = (0.14 + crinkleAmt * 0.16 + ballAmt * 0.36).toFixed(2);
        shadowEl.style.transform = `scale(${(0.88 - ballAmt * 0.38).toFixed(2)}, ${(0.6 + ballAmt * 0.4).toFixed(2)})`;
      }
    }

    if (closestIdx !== focusedIndexRef.current) {
      focusedIndexRef.current = closestIdx;
      setFocusedIndex(closestIdx);
    }
  }, [geometries, posters.length, prefersReducedMotion, sidePadding, slotStride, slotWidth]);

  const initializedRef = useRef(false);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!initializedRef.current) {
      el.scrollLeft = allMarlboroIndex * slotStride;
      focusedIndexRef.current = allMarlboroIndex;
      setFocusedIndex(allMarlboroIndex);
      initializedRef.current = true;
    }
    updateVisuals();
  }, [allMarlboroIndex, slotStride, updateVisuals]);

  useEffect(() => {
    updateVisuals();
  }, [updateVisuals]);

  const scrollToIndex = useCallback(
    (index: number, triggerFilter = true) => {
      const el = scrollRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(posters.length - 1, index));
      if (!triggerFilter) {
        suppressAutoFilterRef.current = true;
      }
      el.scrollTo({
        left: clamped * slotStride,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
      if (triggerFilter) {
        const target = posters[clamped];
        if (target) {
          onSelectPoster(target.productId);
        }
      }
    },
    [onSelectPoster, posters, prefersReducedMotion, slotStride]
  );

  useEffect(() => {
    if (selectedEditionIds.length === 0 && focusedIndexRef.current !== allMarlboroIndex) {
      const targetPoster = posters[focusedIndexRef.current];
      if (targetPoster && targetPoster.productId !== null) {
        scrollToIndex(allMarlboroIndex, false);
      }
    } else if (selectedEditionIds.length === 1) {
      const matchedIdx = posters.findIndex((p) => p.productId === selectedEditionIds[0]);
      if (matchedIdx !== -1 && matchedIdx !== focusedIndexRef.current) {
        scrollToIndex(matchedIdx, false);
      }
    }
  }, [allMarlboroIndex, posters, scrollToIndex, selectedEditionIds]);

  const handleScroll = () => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        updateVisuals();
      });
    }

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      if (suppressAutoFilterRef.current) {
        suppressAutoFilterRef.current = false;
        return;
      }
      const centered = posters[focusedIndexRef.current];
      if (centered) {
        onSelectPoster(centered.productId);
      }
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
    el.style.scrollSnapType = 'none';
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || !dragStateRef.current.active) return;
    const dx = e.clientX - dragStateRef.current.startX;
    if (Math.abs(dx) > 5) {
      dragStateRef.current.moved = true;
    }
    el.scrollLeft = dragStateRef.current.startScrollLeft - dx;
  };

  const endDrag = () => {
    const el = scrollRef.current;
    if (!el || !dragStateRef.current.active) return;
    dragStateRef.current.active = false;
    el.style.scrollSnapType = 'x mandatory';
    if (dragStateRef.current.moved) {
      const targetIdx = Math.round(el.scrollLeft / slotStride);
      scrollToIndex(targetIdx, true);
    }
    window.setTimeout(() => {
      dragStateRef.current.moved = false;
    }, 60);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      scrollToIndex(focusedIndexRef.current + 1, true);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      scrollToIndex(focusedIndexRef.current - 1, true);
    }
  };

  const focusedPoster = posters[focusedIndex] || posters[allMarlboroIndex];

  return (
    <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 space-y-3 sm:space-y-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
            Marlboro Lineup · Scroll or Tap Any Poster
          </p>
          <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
            <h3 className="text-lg sm:text-xl font-semibold text-stone-900 dark:text-stone-100">
              {focusedPoster?.title}
            </h3>
            <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              {focusedPoster?.subtitle} · {focusedPoster?.count}{' '}
              {focusedPoster?.count === 1 ? 'pack' : 'packs'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {focusedPoster?.productId !== null && (
            <button
              type="button"
              onClick={() => scrollToIndex(allMarlboroIndex, true)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-xs font-medium text-stone-700 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>All Marlboro</span>
            </button>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => scrollToIndex(focusedIndex - 1, true)}
              disabled={focusedIndex <= 0}
              aria-label="Previous Marlboro poster"
              className="min-w-[38px] min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollToIndex(focusedIndex + 1, true)}
              disabled={focusedIndex >= posters.length - 1}
              aria-label="Next Marlboro poster"
              className="min-w-[38px] min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div
        role="region"
        aria-label="Marlboro edition poster carousel"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="relative rounded-2xl bg-[#F3F0E9] dark:bg-[#131211] border border-stone-200/80 dark:border-stone-800/90 py-4 sm:py-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-700/40"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-10 sm:w-20 z-30 bg-gradient-to-r from-[#F3F0E9] dark:from-[#131211] to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-10 sm:w-20 z-30 bg-gradient-to-l from-[#F3F0E9] dark:from-[#131211] to-transparent"
        />

        <div
          ref={scrollRef}
          onScroll={handleScroll}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
          onPointerCancel={endDrag}
          style={{ scrollSnapType: 'x mandatory' }}
          className="flex items-center overflow-x-auto no-scrollbar cursor-grab active:cursor-grabbing select-none"
        >
          <div
            aria-hidden="true"
            style={{ width: `${sidePadding}px` }}
            className="shrink-0 h-1"
          />

          {posters.map((poster, index) => {
            const isCenter = index === focusedIndex;
            const geom = geometries[index];
            const marginOverlap = slotWidth - slotStride;

            return (
              <div
                key={poster.id}
                style={{
                  width: `${slotWidth}px`,
                  height: `${slotHeight + 24}px`,
                  marginRight: index === posters.length - 1 ? 0 : `-${marginOverlap}px`,
                  scrollSnapAlign: 'center',
                }}
                className="relative shrink-0 flex flex-col items-center justify-center"
              >
                <div
                  ref={(el) => {
                    shadowRefs.current[index] = el;
                  }}
                  aria-hidden="true"
                  style={{ width: `${slotWidth * 0.78}px` }}
                  className="pointer-events-none absolute bottom-1 h-4 rounded-full bg-stone-900/30 dark:bg-black/65 blur-md transition-opacity duration-150"
                />

                <button
                  ref={(el) => {
                    cardRefs.current[index] = el;
                  }}
                  type="button"
                  onClick={() => {
                    if (dragStateRef.current.moved) return;
                    scrollToIndex(index, true);
                  }}
                  aria-pressed={isCenter}
                  aria-label={`${poster.title} (${poster.count} ${poster.count === 1 ? 'pack' : 'packs'})`}
                  style={{
                    width: `${slotWidth}px`,
                    height: `${slotHeight}px`,
                    transformOrigin: 'center center',
                    willChange: 'transform, clip-path',
                  }}
                  className={`relative text-left rounded-sm overflow-hidden bg-[#FAF8F2] dark:bg-[#23211E] border transition-colors ${
                    isCenter
                      ? 'border-stone-400/90 dark:border-stone-600 shadow-lg'
                      : 'border-stone-300/80 dark:border-stone-700/70'
                  } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700`}
                >
                  <div
                    ref={(el) => {
                      contentRefs.current[index] = el;
                    }}
                    className="relative z-10 h-full w-full p-4 sm:p-5 flex flex-col justify-between"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono tracking-widest text-stone-500 dark:text-stone-400 tabular-nums">
                          NO. {poster.editionNumber}
                        </span>
                        <span
                          className="h-1.5 w-10 rounded-full"
                          style={{ backgroundColor: poster.accentTone }}
                        />
                      </div>

                      <p className="text-[10px] uppercase tracking-[0.16em] text-stone-500 dark:text-stone-400 truncate">
                        {poster.subtitle}
                      </p>
                    </div>

                    <div className="my-auto py-3 border-y border-stone-200/90 dark:border-stone-700/80 space-y-2">
                      <div
                        className="w-7 h-7 rounded-md flex items-center justify-center text-white font-display text-sm font-bold shadow-xs"
                        style={{ backgroundColor: poster.accentTone }}
                      >
                        M
                      </div>
                      <h4 className="font-display text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-100 leading-[1.08] tracking-tight">
                        {poster.title}
                      </h4>
                      <p className="text-[11px] text-stone-600 dark:text-stone-400 truncate">
                        {poster.categoryHint}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-stone-700 dark:text-stone-300 tabular-nums">
                      <span>
                        {poster.minPrice === poster.maxPrice
                          ? `₹${poster.minPrice}`
                          : `₹${poster.minPrice}–₹${poster.maxPrice}`}
                      </span>
                      <span className="text-stone-500 dark:text-stone-400">
                        {poster.count} {poster.count === 1 ? 'SKU' : 'SKUs'}
                      </span>
                    </div>
                  </div>

                  <div
                    ref={(el) => {
                      creaseRefs.current[index] = el;
                    }}
                    aria-hidden="true"
                    style={{
                      opacity: 0,
                      backgroundImage: `
                        linear-gradient(124deg, transparent 18%, rgba(0,0,0,0.16) 22%, rgba(255,255,255,0.42) 25%, transparent 32%),
                        linear-gradient(46deg, transparent 42%, rgba(0,0,0,0.14) 47%, rgba(255,255,255,0.36) 51%, transparent 57%),
                        linear-gradient(155deg, transparent 66%, rgba(0,0,0,0.18) 71%, rgba(255,255,255,0.32) 75%, transparent 82%)
                      `,
                    }}
                    className="pointer-events-none absolute inset-0 z-20 mix-blend-multiply dark:mix-blend-normal"
                  />

                  <div
                    ref={(el) => {
                      ballOverlayRefs.current[index] = el;
                    }}
                    aria-hidden="true"
                    style={{ opacity: 0 }}
                    className="pointer-events-none absolute inset-0 z-30 bg-[#EBE6DC]/75 dark:bg-[#C9C2B6]/65"
                  >
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="w-full h-full"
                    >
                      {geom.facets.map((facet, fIdx) => (
                        <polygon
                          key={fIdx}
                          points={facet.points}
                          fill={facet.fill}
                          stroke="rgba(41, 37, 36, 0.22)"
                          strokeWidth="0.6"
                        />
                      ))}
                    </svg>
                  </div>
                </button>
              </div>
            );
          })}

          <div
            aria-hidden="true"
            style={{ width: `${sidePadding}px` }}
            className="shrink-0 h-1"
          />
        </div>
      </div>
    </div>
  );
};
