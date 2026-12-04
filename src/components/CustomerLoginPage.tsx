import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from 'lucide-react';
import { ThemeSwitcher } from './ThemeSwitcher';
import type {
  ResolvedTheme,
  ThemeOrigin,
  ThemePreference,
} from '../hooks/useThemePreference';

export type LoginPageMode = 'standard' | 'admin';

interface LoginSlide {
  id: string;
  giantWord: string;
  title: string;
  caption: string;
  frameColor: string;
  accentGlow: string;
}

const LOGIN_SLIDES: LoginSlide[] = [
  {
    id: 'reserve',
    giantWord: 'RESERVE',
    title: 'Curated Marlboro Blends',
    caption:
      'Marlboro Red, Advance, Double Burst, Clove Mix, Advance Compact, and Fine Touch in 10-stick and 20-stick boxes.',
    frameColor: '#181412',
    accentGlow: '#B45309',
  },
  {
    id: 'sealed',
    giantWord: 'SEALED',
    title: 'Climate-Sealed Humidor Freshness',
    caption:
      'Every pack ships factory-sealed straight from our dispatch hub with real-time stock counts updated on every order.',
    frameColor: '#291811',
    accentGlow: '#D97706',
  },
  {
    id: 'express',
    giantWord: 'EXPRESS',
    title: '18-Minute Doorstep Dispatch',
    caption:
      'Save Home, Work, and custom flat, floor, landmark, and rider instructions for rapid doorstep arrival.',
    frameColor: '#11221C',
    accentGlow: '#059669',
  },
  {
    id: 'tracked',
    giantWord: 'TRACKED',
    title: 'Live GPS Route & Handoff PIN',
    caption:
      'Follow your rider live on Google Maps from dispatch hub to your gate and confirm handoff with a 4-digit PIN.',
    frameColor: '#141720',
    accentGlow: '#0284C7',
  },
];

function getCircularOffset(index: number, activeIndex: number, total: number): number {
  let diff = index - activeIndex;
  if (diff > total / 2) diff -= total;
  if (diff < -total / 2) diff += total;
  return diff;
}

interface LetterSwapTitleProps {
  text: string;
  slideKey: string;
  reducedMotion: boolean;
}

const LetterSwapTitle: React.FC<LetterSwapTitleProps> = ({
  text,
  slideKey,
  reducedMotion,
}) => {
  const letters = Array.from(text);

  if (reducedMotion) {
    return (
      <h2 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
        {text}
      </h2>
    );
  }

  return (
    <AnimatePresence mode="wait">
      <motion.h2
        key={slideKey}
        initial="hidden"
        animate="visible"
        exit="exit"
        aria-label={text}
        className="text-xl sm:text-2xl font-semibold text-white tracking-tight flex flex-wrap"
      >
        {letters.map((char, idx) => (
          <motion.span
            key={`${slideKey}-${idx}`}
            variants={{
              hidden: { opacity: 0, y: 12, filter: 'blur(4px)' },
              visible: {
                opacity: 1,
                y: 0,
                filter: 'blur(0px)',
                transition: {
                  duration: 0.28,
                  delay: idx * 0.016,
                  ease: [0.16, 1, 0.3, 1],
                },
              },
              exit: {
                opacity: 0,
                y: -8,
                filter: 'blur(3px)',
                transition: {
                  duration: 0.14,
                  delay: (letters.length - idx) * 0.005,
                },
              },
            }}
            className="inline-block"
          >
            {char === ' ' ? '\u00A0' : char}
          </motion.span>
        ))}
      </motion.h2>
    </AnimatePresence>
  );
};

interface CustomerLoginPageProps {
  signingIn: boolean;
  authError: string | null;
  loginMode: LoginPageMode;
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  visualTheme: ResolvedTheme;
  isThemeTransitioning: boolean;
  onChangeLoginMode: (mode: LoginPageMode) => void;
  onChangeTheme: (next: ThemePreference, origin?: ThemeOrigin) => void;
  onSignIn: (intent?: LoginPageMode) => Promise<void>;
  onBrowseAsGuest: () => void;
}

export const CustomerLoginPage: React.FC<CustomerLoginPageProps> = ({
  signingIn,
  authError,
  loginMode,
  themePreference,
  resolvedTheme,
  visualTheme,
  isThemeTransitioning,
  onChangeLoginMode,
  onChangeTheme,
  onSignIn,
  onBrowseAsGuest,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || prefersReducedMotion) return;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % LOGIN_SLIDES.length);
    }, 3600);
    return () => clearInterval(timer);
  }, [paused, prefersReducedMotion]);

  const activeSlide = LOGIN_SLIDES[activeIndex];
  const isAdminMode = loginMode === 'admin';

  const handleStep = (delta: number) => {
    setActiveIndex(
      (prev) => (prev + delta + LOGIN_SLIDES.length) % LOGIN_SLIDES.length
    );
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#F8F7F4] dark:bg-[#111110] text-[#141413] dark:text-stone-100 transition-colors">
      {/* Left / Top Stage: Vertical Giant-Word Slider with Color Wash & Blurred Neighbors */}
      <motion.section
        aria-label="TALBHI Highlights"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        animate={{ backgroundColor: activeSlide.frameColor }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.75, ease: [0.16, 1, 0.3, 1] }}
        className="lg:col-span-7 relative overflow-hidden flex flex-col justify-between p-6 sm:p-10 lg:p-14 min-h-[470px] lg:min-h-screen text-white select-none"
      >
        {/* Ambient Accent Color Wash */}
        <motion.div
          aria-hidden="true"
          animate={{ backgroundColor: activeSlide.accentGlow }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.85, ease: 'easeOut' }}
          className="pointer-events-none absolute -top-32 -right-24 w-[420px] h-[420px] rounded-full opacity-20 blur-3xl"
        />
        <motion.div
          aria-hidden="true"
          animate={{ backgroundColor: activeSlide.accentGlow }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.85, ease: 'easeOut' }}
          className="pointer-events-none absolute -bottom-36 -left-24 w-[360px] h-[360px] rounded-full opacity-15 blur-3xl"
        />

        {/* Top Stage Bar */}
        <div className="relative z-10 flex items-center justify-between gap-4">
          <span className="font-display text-2xl font-bold tracking-tight text-white">
            TALBHI
          </span>

          <div className="flex items-center gap-3 text-xs font-mono text-white/75 tabular-nums">
            <span>
              0{activeIndex + 1} / 0{LOGIN_SLIDES.length}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleStep(-1)}
                aria-label="Previous slide"
                className="min-w-[36px] min-h-[36px] rounded-lg border border-white/15 flex items-center justify-center text-white/80 hover:bg-white/10 transition-colors"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleStep(1)}
                aria-label="Next slide"
                className="min-w-[36px] min-h-[36px] rounded-lg border border-white/15 flex items-center justify-center text-white/80 hover:bg-white/10 transition-colors"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Center Rolling Vertical Word Stack */}
        <div className="relative z-10 my-6 lg:my-0 h-[250px] sm:h-[320px] lg:h-[380px] flex items-center justify-start overflow-hidden">
          {LOGIN_SLIDES.map((slide, index) => {
            const offset = getCircularOffset(index, activeIndex, LOGIN_SLIDES.length);
            const isActive = offset === 0;
            const isNeighbor = Math.abs(offset) === 1;

            const targetY = offset * 116;
            const targetScale = isActive ? 1 : isNeighbor ? 0.78 : 0.62;
            const targetOpacity = isActive ? 1 : isNeighbor ? 0.3 : 0;
            const targetBlur = isActive ? 'blur(0px)' : isNeighbor ? 'blur(7px)' : 'blur(14px)';

            return (
              <motion.button
                key={slide.id}
                type="button"
                onClick={() => setActiveIndex(index)}
                aria-label={`Select ${slide.giantWord}`}
                initial={false}
                animate={{
                  y: targetY,
                  scale: targetScale,
                  opacity: targetOpacity,
                  filter: prefersReducedMotion ? 'blur(0px)' : targetBlur,
                }}
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.65,
                  ease: [0.16, 1, 0.3, 1],
                }}
                style={{ transformOrigin: 'left center' }}
                className={`absolute left-0 text-left focus:outline-none ${
                  isActive ? 'z-20 cursor-default' : 'z-10 cursor-pointer hover:opacity-55'
                }`}
              >
                <span
                  className="font-display font-bold tracking-tight leading-none block text-white whitespace-nowrap"
                  style={{ fontSize: 'clamp(3.15rem, 8.2vw, 6.75rem)' }}
                >
                  {slide.giantWord}
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* Bottom Letter-by-Letter Title Swap & Slide Selector */}
        <div className="relative z-10 space-y-4 max-w-xl">
          <div className="min-h-[32px]">
            <LetterSwapTitle
              text={activeSlide.title}
              slideKey={activeSlide.id}
              reducedMotion={prefersReducedMotion}
            />
          </div>

          <AnimatePresence mode="wait">
            <motion.p
              key={`${activeSlide.id}-caption`}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.25 }}
              className="text-sm text-white/75 leading-relaxed"
            >
              {activeSlide.caption}
            </motion.p>
          </AnimatePresence>

          <div className="flex items-center gap-2 pt-1">
            {LOGIN_SLIDES.map((slide, index) => {
              const active = index === activeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setActiveIndex(index)}
                  aria-label={`Go to slide ${index + 1}: ${slide.giantWord}`}
                  className={`h-1.5 rounded-full transition-all ${
                    active ? 'w-10 bg-white' : 'w-4 bg-white/30 hover:bg-white/50'
                  }`}
                />
              );
            })}
          </div>
        </div>
      </motion.section>

      {/* Right / Bottom Unified Sign-In Card */}
      <section className="lg:col-span-5 flex flex-col justify-center px-6 py-10 sm:px-10 lg:px-14 bg-[#F8F7F4] dark:bg-[#111110] transition-colors">
        <div className="w-full max-w-md mx-auto flex justify-end mb-4">
          <ThemeSwitcher
            preference={themePreference}
            resolvedTheme={resolvedTheme}
            visualTheme={visualTheme}
            isTransitioning={isThemeTransitioning}
            onChange={onChangeTheme}
            compact
          />
        </div>

        <div className="w-full max-w-md mx-auto bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-3xl p-7 sm:p-9 space-y-6">
          {/* Interactive Account Mode Switch */}
          <div
            role="tablist"
            aria-label="Sign-in mode"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isAdminMode}
              disabled={signingIn}
              onClick={() => onChangeLoginMode('standard')}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                !isAdminMode
                  ? 'bg-white dark:bg-[#1A1918] text-stone-900 dark:text-stone-100 shadow-sm'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              Account Sign-In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isAdminMode}
              disabled={signingIn}
              onClick={() => onChangeLoginMode('admin')}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-all inline-flex items-center justify-center gap-1.5 ${
                isAdminMode
                  ? 'bg-white dark:bg-[#1A1918] text-stone-900 dark:text-stone-100 shadow-sm'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-800 dark:text-amber-400 shrink-0" />
              <span>Admin Login</span>
            </button>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
              {isAdminMode
                ? 'Administrator Access · Role Verified'
                : 'Unified Account Login · Express Delivery'}
            </p>
            <h1 className="text-3xl font-semibold text-stone-900 dark:text-stone-100 tracking-tight text-balance">
              {isAdminMode ? 'Admin Sign-In' : 'Sign in to TALBHI'}
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              {isAdminMode
                ? 'Sign in with your authorized Administrator Google account to open the Operations Dashboard.'
                : 'Continue with your Google account to access your customer storefront, delivery partner dispatch, or administrator console.'}
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          {isAdminMode ? (
            <div className="space-y-3">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void onSignIn('admin')}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-60 text-sm font-medium transition-colors flex items-center justify-center gap-2.5 whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {signingIn ? 'Verifying Admin Access...' : 'Sign In as Administrator'}
                </span>
              </button>

              <button
                type="button"
                disabled={signingIn}
                onClick={() => onChangeLoginMode('standard')}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 text-sm font-medium hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-60 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <span>Back to Account Sign-In</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void onSignIn('standard')}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-60 text-sm font-medium transition-colors flex items-center justify-center gap-3 whitespace-nowrap"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.8 9.1-9.2 0-.6-.1-1.1-.2-1.6H12z"
                  />
                  <path
                    fill="#34A853"
                    d="M3.6 7.5l3.2 2.3C7.7 7.6 9.7 6 12 6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5c-3.7 0-6.9 2.1-8.4 5z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M12 21.5c2.6 0 4.8-.9 6.4-2.4l-3-2.4c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5c1.5 3.2 4.8 5.4 8.8 5.4z"
                  />
                  <path
                    fill="#4285F4"
                    d="M21.1 12.3c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.2-1 2.2-2 2.8l3 2.4c1.7-1.6 2.7-4 2.7-7.5z"
                  />
                </svg>
                <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
              </button>

              <button
                type="button"
                onClick={onBrowseAsGuest}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 text-sm font-medium hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <span>Browse Catalog as Guest</span>
                <ArrowRight className="w-4 h-4 text-stone-500 dark:text-stone-400" />
              </button>
            </div>
          )}

          {isAdminMode ? (
            <div className="pt-5 border-t border-stone-200 dark:border-stone-800 space-y-2.5 text-xs text-stone-600 dark:text-stone-400">
              <div className="flex items-center justify-between gap-3">
                <span>Role verification</span>
                <span className="font-medium text-stone-900 dark:text-stone-200">
                  Firebase Admin Claim
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>Destination</span>
                <span className="font-medium text-stone-900 dark:text-stone-200">
                  Operations Dashboard
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>Secondary check</span>
                <span className="font-medium text-stone-900 dark:text-stone-200">
                  Passcode &amp; MFA (if enabled)
                </span>
              </div>
            </div>
          ) : (
            <div className="pt-5 border-t border-stone-200 dark:border-stone-800 space-y-2.5 text-xs text-stone-600 dark:text-stone-400">
              <div className="flex items-center justify-between">
                <span>Saved delivery addresses</span>
                <span className="font-medium text-stone-900 dark:text-stone-200">Home, Work &amp; Custom</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Live stock availability</span>
                <span className="font-medium text-stone-900 dark:text-stone-200 tabular-nums">6 Marlboro SKUs</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Order handoff security</span>
                <span className="font-medium text-stone-900 dark:text-stone-200">4-Digit Delivery PIN</span>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
