import React from 'react';

export function TankIcon({ color = '#8B5CF6', size = 28, dead = false, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ opacity: dead ? 0.35 : 1 }}
    >
      {/* Top & bottom treads */}
      <rect x="4" y="2" width="20" height="4" rx="1" fill="#18181B" />
      <rect x="4" y="22" width="20" height="4" rx="1" fill="#18181B" />
      {/* Hull */}
      <rect
        x="5"
        y="5"
        width="18"
        height="18"
        rx="2.5"
        fill={color}
        stroke="#111111"
        strokeWidth="1.6"
      />
      {/* Barrel */}
      <rect x="15" y="11.5" width="18" height="5" rx="1" fill="#18181B" />
      {/* Turret */}
      <circle
        cx="14"
        cy="14"
        r="5.5"
        fill={color}
        stroke="#111111"
        strokeWidth="1.5"
      />
    </svg>
  );
}
