import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { SoapFloodState } from '../components/SoapFloodRim';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type ThemeOrigin = { x: number; y: number };

const STORAGE_KEY = 'talbhi-theme-preference';

const IDLE_FLOOD: SoapFloodState = {
  active: false,
  mode: 'view-transition',
  x: 0,
  y: 0,
  endRadius: 0,
  targetTheme: 'light',
};

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
};

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
  } catch {
    // Ignore storage access failures
  }
  return 'light';
}

function prefersReducedMotionEnabled(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function applyResolvedTheme(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', resolved === 'dark' ? '#111110' : '#141413');
  }
}

export function useThemePreference() {
  const [preference, setPreferenceState] = useState<ThemePreference>(getStoredPreference);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);
  const [visualOverride, setVisualOverride] = useState<ResolvedTheme | null>(null);
  const [floodState, setFloodState] = useState<SoapFloodState>(IDLE_FLOOD);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const tokenRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const activeTransitionRef = useRef<ViewTransitionLike | null>(null);

  const resolvedTheme: ResolvedTheme =
    preference === 'system' ? systemTheme : preference;
  const visualTheme: ResolvedTheme = visualOverride ?? resolvedTheme;

  const clearPendingTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };
    setSystemTheme(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    if (!isTransitioning) {
      applyResolvedTheme(resolvedTheme);
    }
  }, [resolvedTheme, isTransitioning]);

  useEffect(() => {
    return () => {
      clearPendingTimers();
      document.documentElement.classList.remove('soap-theme-transitioning');
    };
  }, [clearPendingTimers]);

  const setPreference = useCallback(
    (next: ThemePreference, origin?: ThemeOrigin) => {
      const nextResolved: ResolvedTheme =
        next === 'system' ? getSystemTheme() : next;

      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage failures
      }

      const currentActual =
        document.documentElement.classList.contains('dark') ? 'dark' : 'light';
      const themeActuallyChanges = nextResolved !== currentActual;
      const shouldAnimate =
        themeActuallyChanges &&
        Boolean(origin) &&
        !prefersReducedMotionEnabled();

      // Cancel any in-flight transition cleanly
      tokenRef.current += 1;
      const myToken = tokenRef.current;
      clearPendingTimers();
      if (activeTransitionRef.current?.skipTransition) {
        try {
          activeTransitionRef.current.skipTransition();
        } catch {
          // Ignore skip errors
        }
        activeTransitionRef.current = null;
      }
      document.documentElement.classList.remove('soap-theme-transitioning');

      if (!shouldAnimate || !origin) {
        setVisualOverride(null);
        setFloodState(IDLE_FLOOD);
        setIsTransitioning(false);
        setPreferenceState(next);
        applyResolvedTheme(nextResolved);
        return;
      }

      // 1. Immediately start the soap-bubble switch swell & sun-to-moon travel
      setVisualOverride(nextResolved);
      setIsTransitioning(true);

      const x = origin.x;
      const y = origin.y;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const endRadius =
        Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y)) + 32;

      // 2. At swell peak (155ms), flood the entire page dark/light outward from the bubble
      timerRef.current = window.setTimeout(() => {
        if (tokenRef.current !== myToken) return;

        const doc = document as DocumentWithViewTransition;
        if (typeof doc.startViewTransition === 'function') {
          try {
            document.documentElement.classList.add('soap-theme-transitioning');

            const vt = doc.startViewTransition(() => {
              flushSync(() => {
                setPreferenceState(next);
                setVisualOverride(null);
                setFloodState({
                  active: true,
                  mode: 'view-transition',
                  x,
                  y,
                  endRadius,
                  targetTheme: nextResolved,
                });
                applyResolvedTheme(nextResolved);
              });
            });

            activeTransitionRef.current = vt;

            vt.ready
              .then(() => {
                if (tokenRef.current !== myToken) return;
                const duration = 700;
                const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

                document.documentElement.animate(
                  {
                    clipPath: [
                      `circle(18px at ${x}px ${y}px)`,
                      `circle(${endRadius}px at ${x}px ${y}px)`,
                    ],
                  },
                  {
                    duration,
                    easing,
                    fill: 'forwards',
                    pseudoElement: '::view-transition-new(root)',
                  }
                );

                const dx = x - window.innerWidth / 2;
                const dy = y - window.innerHeight / 2;
                const startScale = 18 / 120;
                const endScale = endRadius / 120;

                try {
                  document.documentElement.animate(
                    {
                      transform: [
                        `translate(${dx}px, ${dy}px) scale(${startScale})`,
                        `translate(${dx}px, ${dy}px) scale(${endScale})`,
                      ],
                      opacity: [0.95, 0.9, 0.5, 0],
                    },
                    {
                      duration,
                      easing,
                      fill: 'forwards',
                      pseudoElement: '::view-transition-new(soap-rim)',
                    }
                  );
                } catch {
                  // Ignore if soap-rim pseudo-element is unavailable
                }
              })
              .catch(() => {
                // View transition aborted or skipped
              });

            vt.finished
              .catch(() => {
                // Ignore abort
              })
              .finally(() => {
                if (tokenRef.current !== myToken) return;
                activeTransitionRef.current = null;
                document.documentElement.classList.remove('soap-theme-transitioning');
                setFloodState(IDLE_FLOOD);
                setIsTransitioning(false);
              });

            return;
          } catch {
            document.documentElement.classList.remove('soap-theme-transitioning');
          }
        }

        // Fallback if View Transitions API is unavailable
        setPreferenceState(next);
        setVisualOverride(null);
        applyResolvedTheme(nextResolved);
        setFloodState({
          active: true,
          mode: 'fallback',
          x,
          y,
          endRadius,
          targetTheme: nextResolved,
        });

        timerRef.current = window.setTimeout(() => {
          if (tokenRef.current !== myToken) return;
          setFloodState(IDLE_FLOOD);
          setIsTransitioning(false);
        }, 720);
      }, 155);
    },
    [clearPendingTimers]
  );

  return {
    preference,
    resolvedTheme,
    visualTheme,
    isTransitioning,
    floodState,
    setPreference,
  };
}
