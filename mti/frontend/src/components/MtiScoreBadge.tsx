/**
 * MTI – MtiScoreBadge Component
 *
 * Visual representation of an MTI score.
 * Tier colours:
 *   0–40   Bronze  – #CD7F32
 *   41–70  Silver  – #A8A9AD
 *   71–90  Gold    – #FFD700
 *   91–100 Platinum – #E5E4E2
 */

'use client';

import React from 'react';

interface MtiScoreBadgeProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
  showTier?: boolean;
  showLabel?: boolean;
}

const getTier = (score: number): { label: string; color: string; bg: string; maxCredits: number } => {
  if (score <= 40)  return { label: 'Bronze',   color: '#92400e', bg: '#fef3c7', maxCredits: 1  };
  if (score <= 70)  return { label: 'Silver',   color: '#374151', bg: '#f3f4f6', maxCredits: 3  };
  if (score <= 90)  return { label: 'Gold',     color: '#92400e', bg: '#fffbeb', maxCredits: 6  };
  return              { label: 'Platinum', color: '#1e3a5f', bg: '#eff6ff', maxCredits: 10 };
};

const sizeClasses = {
  sm: { outer: 'w-10 h-10 text-xs', inner: 'text-sm font-bold' },
  md: { outer: 'w-14 h-14 text-sm', inner: 'text-lg font-bold' },
  lg: { outer: 'w-20 h-20 text-base', inner: 'text-2xl font-bold' },
};

export const MtiScoreBadge: React.FC<MtiScoreBadgeProps> = ({
  score,
  size = 'md',
  showTier = true,
  showLabel = false,
}) => {
  const tier        = getTier(score);
  const { outer, inner } = sizeClasses[size];
  const show = showTier || showLabel;

  return (
    <div className="flex flex-col items-center gap-1">
      {/* Score circle */}
      <div
        className={`${outer} rounded-full flex items-center justify-center border-2`}
        style={{
          backgroundColor: tier.bg,
          borderColor:     tier.color,
        }}
      >
        <span className={inner} style={{ color: tier.color }}>
          {score}
        </span>
      </div>

      {/* Tier label */}
      {show && (
        <span
          className="text-xs font-medium px-2 py-0.5 rounded-full"
          style={{ backgroundColor: tier.bg, color: tier.color }}
        >
          {tier.label}
        </span>
      )}
    </div>
  );
};

export const MtiScoreBar: React.FC<{ score: number }> = ({ score }) => {
  const tier = getTier(score);
  const pct  = score; // 0–100 maps directly to 0–100%

  return (
    <div className="w-full">
      <div className="flex justify-between text-xs mb-1">
        <span style={{ color: tier.color }} className="font-medium">
          MTI Score: {score}
        </span>
        <span style={{ color: tier.color }}>{tier.label}</span>
      </div>
      <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width:           `${pct}%`,
            backgroundColor: tier.color,
          }}
        />
      </div>
      <div className="flex justify-between text-xs mt-1 text-gray-400">
        <span>0</span>
        <span>Max credits: {tier.maxCredits}</span>
        <span>100</span>
      </div>
    </div>
  );
};
