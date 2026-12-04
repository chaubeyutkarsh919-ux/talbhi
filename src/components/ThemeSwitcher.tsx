import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Monitor } from 'lucide-react';
import type {
  ResolvedTheme,
  ThemeOrigin,
  ThemePreference,
} from '../hooks/useThemePreference';

interface ThemeSwitcherProps {
  preference: ThemePreference;
  resolvedTheme?: ResolvedTheme;
  visualTheme?: ResolvedTheme;
  isTransitioning?: boolean;
  onChange: (next: ThemePreference, origin?: ThemeOrigin) => void;
  compact?: boolean;
}

const MICRO_DROPLETS = [
  { id: 'd1', x: -12, y: -14, size: 5, delay: 0.02 },
  { id: 'd2', x: 14, y: -12, size: 4, delay: 0.07 },
  { id: 'd3', x: 6, y: 15, size: 3.5, delay: 0.05 },
];

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({
  preference,
  resolvedTheme = 'light',
  visualTheme,
  isTransitioning = false,
  onChange,
  compact = false,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const maskId = useId();
  const bubbleRef = useRef<HTMLSpanElement | null>(null);
  const autoBtnRef = useRef<HTMLButtonElement | null>(null);
  const swellTimerRef = useRef<number | null>(null);
  const prevDarkRef = useRef<boolean | null>(null);

  const [isSwelling, setIsSwelling] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [isTransitionSource, setIsTransitionSource] = useState(false);

  const activeTheme: ResolvedTheme = visualTheme ?? resolvedTheme;
  const isDark = activeTheme === 'dark';

  const trackWidth = compact ? 68 : 78;
  const trackHeight = compact ? 34 : 38;
  const bubbleSize = compact ? 28 : 32;
  const padding = 3;
  const travelDistance = trackWidth - padding * 2 - bubbleSize;

  useEffect(() => {
    if (!isTransitioning) {
      setIsTransitionSource(false);
    }
  }, [isTransitioning]);

  useEffect(() => {
    if (prevDarkRef.current !== null && prevDarkRef.current !== isDark && !prefersReducedMotion) {
      triggerSwell();
    }
    prevDarkRef.current = isDark;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark, prefersReducedMotion]);

  useEffect(() => {
    return () => {
      if (swellTimerRef.current !== null) {
        window.clearTimeout(swellTimerRef.current);
      }
    };
  }, []);

  const triggerSwell = () => {
    if (prefersReducedMotion) return;
    if (swellTimerRef.current !== null) {
      window.clearTimeout(swellTimerRef.current);
    }
    setIsSwelling(true);
    setBurstKey((k) => k + 1);
    swellTimerRef.current = window.setTimeout(() => {
      setIsSwelling(false);
      swellTimerRef.current = null;
    }, 260);
  };

  const getOriginFromElement = (el: HTMLElement | null): ThemeOrigin | undefined => {
    if (!el) return undefined;
    const rect = el.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  };

  const handleToggleDark = () => {
    const next: ThemePreference = isDark ? 'light' : 'dark';
    const origin = getOriginFromElement(bubbleRef.current);
    setIsTransitionSource(true);
    triggerSwell();
    onChange(next, origin);
  };

  const handleSelectAuto = () => {
    const origin =
      getOriginFromElement(bubbleRef.current) ||
      getOriginFromElement(autoBtnRef.current);
    setIsTransitionSource(true);
    onChange('system', origin);
  };

  return (
    <div
      role="group"
      aria-label="Theme appearance"
      style={{
        viewTransitionName:
          isTransitionSource && isTransitioning ? 'soap-switch-control' : undefined,
      }}
      className="inline-flex items-center gap-2 p-1 rounded-full bg-stone-200/75 dark:bg-stone-800/90 border border-stone-200/90 dark:border-stone-700/80 shrink-0 backdrop-blur-sm"
    >
      {/* Soap-Bubble Light / Dark Toggle Switch */}
      <button
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDark ? 'Switch to Light mode' : 'Switch to Dark mode'}
        onClick={handleToggleDark}
        style={{
          width: `${trackWidth}px`,
          height: `${trackHeight}px`,
          padding: `${padding}px`,
        }}
        className="relative inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 dark:focus-visible:ring-amber-400 cursor-pointer shrink-0 select-none"
      >
        {/* Track Sky Layer */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full overflow-hidden border transition-colors duration-500 border-stone-300/85 dark:border-stone-700/90"
          style={{
            background: isDark
              ? 'linear-gradient(135deg, #101219 0%, #1C1F2B 100%)'
              : 'linear-gradient(135deg, #FBF8F2 0%, #EDE3D0 100%)',
          }}
        >
          {/* Ambient Daylight Warm Glow (visible in Light mode) */}
          <span
            className={`absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-amber-300/35 blur-[5px] transition-opacity duration-500 ${
              isDark ? 'opacity-0' : 'opacity-100'
            }`}
          />

          {/* Quiet Night Micro-Stars (visible in Dark mode) */}
          <span
            className={`absolute inset-0 transition-opacity duration-500 ${
              isDark ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <span className="absolute left-2.5 top-2 w-1 h-1 rounded-full bg-sky-100/80" />
            <span className="absolute left-5 bottom-2.5 w-0.5 h-0.5 rounded-full bg-amber-100/75" />
            <span className="absolute left-3.5 bottom-2 w-[3px] h-[3px] rounded-full bg-white/60" />
          </span>
        </span>

        {/* Sliding Track Carrier */}
        <motion.span
          aria-hidden="true"
          initial={false}
          animate={{ x: isDark ? travelDistance : 0 }}
          transition={
            prefersReducedMotion
              ? { duration: 0 }
              : { duration: 0.62, ease: [0.22, 1, 0.36, 1] }
          }
          style={{
            width: `${bubbleSize}px`,
            height: `${bubbleSize}px`,
          }}
          className="relative z-10 flex items-center justify-center"
        >
          {/* Satellite Micro-Droplets blown during bubble swell */}
          {burstKey > 0 && !prefersReducedMotion && (
            <span key={burstKey} className="pointer-events-none absolute inset-0">
              {MICRO_DROPLETS.map((drop) => (
                <motion.span
                  key={drop.id}
                  initial={{ x: 0, y: 0, scale: 0.2, opacity: 0 }}
                  animate={{
                    x: drop.x,
                    y: drop.y,
                    scale: [0.2, 1.15, 0.85],
                    opacity: [0, 0.9, 0],
                  }}
                  transition={{
                    duration: 0.65,
                    delay: drop.delay,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  style={{
                    width: `${drop.size}px`,
                    height: `${drop.size}px`,
                    left: '50%',
                    top: '50%',
                    marginLeft: `-${drop.size / 2}px`,
                    marginTop: `-${drop.size / 2}px`,
                  }}
                  className="absolute rounded-full soap-film-rim"
                />
              ))}
            </span>
          )}

          {/* Swelling Soap Bubble Sphere */}
          <motion.span
            ref={bubbleRef}
            initial={false}
            animate={
              prefersReducedMotion
                ? { scale: 1 }
                : isSwelling
                  ? { scale: 1.36, scaleX: 1.08, scaleY: 1.18 }
                  : { scale: 1, scaleX: 1, scaleY: 1 }
            }
            transition={{
              type: 'spring',
              stiffness: 340,
              damping: 17,
              mass: 0.72,
            }}
            style={{
              width: `${bubbleSize}px`,
              height: `${bubbleSize}px`,
              background: isDark
                ? 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.22) 0%, rgba(148,163,184,0.12) 48%, rgba(15,23,42,0.45) 100%)'
                : 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.92) 0%, rgba(255,251,240,0.68) 55%, rgba(253,230,138,0.24) 100%)',
              boxShadow: isSwelling
                ? '0 0 18px rgba(125, 211, 252, 0.55), 0 0 8px rgba(216, 180, 254, 0.45), inset 0 1px 4px rgba(255,255,255,0.85)'
                : isDark
                  ? '0 2px 10px rgba(0, 0, 0, 0.45), 0 0 10px rgba(125, 211, 252, 0.22), inset 0 1px 2px rgba(255,255,255,0.35)'
                  : '0 2px 8px rgba(120, 90, 40, 0.16), 0 0 8px rgba(251, 191, 36, 0.2), inset 0 1px 3px rgba(255,255,255,0.9)',
            }}
            className="relative rounded-full flex items-center justify-center backdrop-blur-[2px]"
          >
            {/* Thin-Film Iridescent Soap Rim */}
            <motion.span
              animate={
                prefersReducedMotion
                  ? { rotate: 0, opacity: 0.85 }
                  : {
                      rotate: isDark ? 195 : 15,
                      opacity: isSwelling ? 1 : 0.88,
                    }
              }
              transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 rounded-full soap-film-rim pointer-events-none"
            />

            {/* Specular Soap-Film Glints */}
            <span className="pointer-events-none absolute top-[3px] left-[4px] w-[9px] h-[5px] rounded-full border-t-[1.5px] border-l border-white/85 -rotate-25" />
            <span className="pointer-events-none absolute bottom-[4px] right-[5px] w-1 h-1 rounded-full bg-white/75" />

            {/* Sun -> Eclipse -> Crescent Moon SVG */}
            <svg
              viewBox="0 0 24 24"
              className="relative z-10 w-[18px] h-[18px] overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <mask id={maskId}>
                  <rect x="0" y="0" width="24" height="24" fill="white" />
                  <motion.circle
                    cx="12"
                    cy="12"
                    r="4.9"
                    fill="black"
                    initial={false}
                    animate={
                      isDark
                        ? { x: 3.6, y: -3.1, scale: 0.96 }
                        : { x: 11.5, y: -11.5, scale: 0.65 }
                    }
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { duration: 0.56, ease: [0.22, 1, 0.36, 1] }
                    }
                  />
                </mask>
              </defs>

              {/* Solar Rays (tuck inward as eclipse locks into Moon) */}
              <motion.g
                initial={false}
                animate={{
                  opacity: isDark ? 0 : 1,
                  scale: isDark ? 0.35 : 1,
                  rotate: isDark ? 45 : 0,
                }}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { duration: 0.42, ease: [0.22, 1, 0.36, 1] }
                }
                style={{ transformOrigin: '12px 12px' }}
                stroke="#D97706"
                strokeWidth="1.75"
                strokeLinecap="round"
              >
                <line x1="12" y1="2.2" x2="12" y2="4.1" />
                <line x1="12" y1="19.9" x2="12" y2="21.8" />
                <line x1="2.2" y1="12" x2="4.1" y2="12" />
                <line x1="19.9" y1="12" x2="21.8" y2="12" />
                <line x1="5.07" y1="5.07" x2="6.42" y2="6.42" />
                <line x1="17.58" y1="17.58" x2="18.93" y2="18.93" />
                <line x1="18.93" y1="5.07" x2="17.58" y2="6.42" />
                <line x1="6.42" y1="17.58" x2="5.07" y2="18.93" />
              </motion.g>

              {/* Eclipsed Celestial Disc */}
              <motion.circle
                cx="12"
                cy="12"
                r="5.2"
                mask={`url(#${maskId})`}
                initial={false}
                animate={{
                  fill: isDark ? '#F8FAFC' : '#F59E0B',
                  scale: isDark ? 1.08 : 0.94,
                }}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { duration: 0.48, ease: [0.22, 1, 0.36, 1] }
                }
                style={{ transformOrigin: '12px 12px' }}
              />
            </svg>
          </motion.span>
        </motion.span>
      </button>

      {/* Current Mode Readout + Auto (System) Option */}
      <span className="text-[11px] font-medium text-stone-700 dark:text-stone-300 px-1 whitespace-nowrap shrink-0 select-none">
        {isDark ? 'Dark' : 'Light'}
      </span>

      <button
        ref={autoBtnRef}
        type="button"
        aria-pressed={preference === 'system'}
        onClick={handleSelectAuto}
        title="Match device theme automatically"
        className={`inline-flex items-center justify-center gap-1 rounded-full text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[30px] px-2.5 py-1' : 'min-h-[34px] px-3 py-1'
        } ${
          preference === 'system'
            ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-950 dark:text-stone-100'
            : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
        }`}
      >
        <Monitor className="w-3 h-3 shrink-0" />
        <span>Auto</span>
      </button>
    </div>
  );
};
