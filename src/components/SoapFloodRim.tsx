import React from 'react';
import { motion } from 'motion/react';
import type { ResolvedTheme } from '../hooks/useThemePreference';

export interface SoapFloodState {
  active: boolean;
  mode: 'view-transition' | 'fallback';
  x: number;
  y: number;
  endRadius: number;
  targetTheme: ResolvedTheme;
}

interface SoapFloodRimProps {
  floodState: SoapFloodState;
}

export const SoapFloodRim: React.FC<SoapFloodRimProps> = ({ floodState }) => {
  if (!floodState.active) return null;

  if (floodState.mode === 'fallback') {
    const startScale = 18 / 120;
    const endScale = floodState.endRadius / 120;

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[9999] overflow-hidden"
      >
        <motion.div
          initial={{
            x: floodState.x - 120,
            y: floodState.y - 120,
            scale: startScale,
            opacity: 0.95,
          }}
          animate={{
            x: floodState.x - 120,
            y: floodState.y - 120,
            scale: endScale,
            opacity: [0.95, 0.85, 0],
          }}
          transition={{
            duration: 0.7,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="w-[240px] h-[240px] rounded-full soap-film-rim-wave"
          style={{
            boxShadow:
              floodState.targetTheme === 'dark'
                ? '0 0 32px rgba(125, 211, 252, 0.3), inset 0 0 24px rgba(196, 181, 253, 0.25)'
                : '0 0 32px rgba(251, 191, 36, 0.28), inset 0 0 24px rgba(125, 211, 252, 0.28)',
          }}
        />
      </div>
    );
  }

  return (
    <div
      id="soap-rim-layer"
      aria-hidden="true"
      className="pointer-events-none fixed left-1/2 top-1/2 -ml-[120px] -mt-[120px] w-[240px] h-[240px] rounded-full soap-film-rim-wave"
      style={{
        viewTransitionName: 'soap-rim',
        boxShadow:
          floodState.targetTheme === 'dark'
            ? '0 0 34px rgba(125, 211, 252, 0.35), inset 0 0 22px rgba(196, 181, 253, 0.32)'
            : '0 0 34px rgba(251, 191, 36, 0.3), inset 0 0 22px rgba(125, 211, 252, 0.32)',
      }}
    />
  );
};
