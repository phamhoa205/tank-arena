import React from 'react';
import {
  Crosshair,
  Bomb,
  Flame,
  Shield,
  Zap,
  Sparkles,
  Navigation,
  FastForward,
  Target,
} from 'lucide-react';
import { ITEMS_META } from '../engine/constants.js';

const ICON_MAP = {
  laser: Crosshair,
  bomb: Bomb,
  gatling: Flame,
  shield: Shield,
  blink: Zap,
  shotgun: Sparkles,
  missile: Navigation,
  speed: FastForward,
  railgun: Target,
};

export function ItemIcon({ type, size = 16, className = '' }) {
  const Icon = ICON_MAP[type] || Sparkles;
  const meta = ITEMS_META[type];
  return (
    <Icon
      size={size}
      className={className}
      style={{ color: meta?.color || '#0F172A' }}
    />
  );
}
