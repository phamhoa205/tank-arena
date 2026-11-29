import React, { useRef, useState } from 'react';
import { Crosshair, RotateCcw } from 'lucide-react';

const MAX_JOYSTICK_RADIUS = 48;

/**
 * Multi-touch Virtual Joystick (left) + FIRE & REV buttons (right).
 * Uses Pointer Events with pointer capture so left & right thumbs work simultaneously
 * on phones/tablets and can also be tested with a mouse on desktop.
 *
 * Writes directly into `touchStateRef.current`:
 *   { joystick: { active, angle, magnitude }, fire: boolean, reverse: boolean }
 * and invokes `onFirePress()` on fresh press for instant special-weapon / bomb triggers.
 */
export function TouchControls({
  touchStateRef,
  onFirePress,
  layout = 'overlay', // 'overlay' (landscape / desktop) | 'dock' (portrait below map)
}) {
  const baseRef = useRef(null);
  const joyPointerIdRef = useRef(null);
  const firePointerIdRef = useRef(null);
  const revPointerIdRef = useRef(null);

  const [knob, setKnob] = useState({ x: 0, y: 0, active: false });
  const [fireActive, setFireActive] = useState(false);
  const [revActive, setRevActive] = useState(false);

  const updateJoystickFromEvent = (e) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, MAX_JOYSTICK_RADIUS);
    const angle = Math.atan2(dy, dx);
    const magnitude = clampedDist / MAX_JOYSTICK_RADIUS;

    const kx = Math.cos(angle) * clampedDist;
    const ky = Math.sin(angle) * clampedDist;

    setKnob({ x: kx, y: ky, active: true });
    touchStateRef.current.joystick = {
      active: true,
      angle,
      magnitude,
    };
  };

  const resetJoystick = () => {
    joyPointerIdRef.current = null;
    setKnob({ x: 0, y: 0, active: false });
    touchStateRef.current.joystick = { active: false, angle: 0, magnitude: 0 };
  };

  const handleJoyDown = (e) => {
    e.preventDefault();
    if (joyPointerIdRef.current !== null) return;
    joyPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    updateJoystickFromEvent(e);
  };

  const handleJoyMove = (e) => {
    if (e.pointerId !== joyPointerIdRef.current) return;
    e.preventDefault();
    updateJoystickFromEvent(e);
  };

  const handleJoyUp = (e) => {
    if (e.pointerId !== joyPointerIdRef.current) return;
    e.preventDefault();
    resetJoystick();
  };

  const handleFireDown = (e) => {
    e.preventDefault();
    if (firePointerIdRef.current !== null) return;
    firePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setFireActive(true);
    touchStateRef.current.fire = true;
    onFirePress?.();
  };

  const handleFireUp = (e) => {
    if (e.pointerId !== firePointerIdRef.current) return;
    e.preventDefault();
    firePointerIdRef.current = null;
    setFireActive(false);
    touchStateRef.current.fire = false;
  };

  const handleRevDown = (e) => {
    e.preventDefault();
    if (revPointerIdRef.current !== null) return;
    revPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setRevActive(true);
    touchStateRef.current.reverse = true;
  };

  const handleRevUp = (e) => {
    if (e.pointerId !== revPointerIdRef.current) return;
    e.preventDefault();
    revPointerIdRef.current = null;
    setRevActive(false);
    touchStateRef.current.reverse = false;
  };

  const isDock = layout === 'dock';

  return (
    <div
      className={
        isDock
          ? 'arena-touch-lock flex w-full shrink-0 items-center justify-between border-t border-slate-200 bg-white/95 px-6 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]'
          : 'arena-touch-lock pointer-events-none fixed inset-x-0 bottom-0 z-10 flex items-end justify-between px-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))]'
      }
    >
      {/* Left: Virtual Joystick */}
      <div
        ref={baseRef}
        onPointerDown={handleJoyDown}
        onPointerMove={handleJoyMove}
        onPointerUp={handleJoyUp}
        onPointerCancel={handleJoyUp}
        className={`pointer-events-auto relative flex h-32 w-32 items-center justify-center rounded-full border-2 transition ${
          isDock
            ? 'border-slate-300 bg-slate-100/90'
            : 'border-slate-900/25 bg-slate-900/10 backdrop-blur-[2px]'
        }`}
      >
        {/* Aiming zone ring (50% threshold) */}
        <div className="pointer-events-none h-16 w-16 rounded-full border border-dashed border-slate-900/20" />

        {/* Subtle directional ticks */}
        <span className="pointer-events-none absolute top-2 text-[9px] font-black text-slate-500/60">▲</span>
        <span className="pointer-events-none absolute bottom-2 text-[9px] font-black text-slate-500/60">▼</span>
        <span className="pointer-events-none absolute left-2.5 text-[9px] font-black text-slate-500/60">◀</span>
        <span className="pointer-events-none absolute right-2.5 text-[9px] font-black text-slate-500/60">▶</span>

        {/* Draggable Thumb Knob */}
        <div
          className={`pointer-events-none absolute h-12 w-12 rounded-full border-2 shadow-md transition-colors ${
            knob.active
              ? 'border-slate-900 bg-slate-900/85'
              : 'border-slate-700/60 bg-white/85'
          }`}
          style={{
            transform: `translate3d(${knob.x}px, ${knob.y}px, 0)`,
          }}
        />
      </div>

      {/* Right: Action Buttons (Vertical stack in Landscape overlay so they stay in right margin; row in Portrait dock) */}
      <div
        className={`pointer-events-auto flex ${
          isDock
            ? 'flex-row items-end gap-3.5'
            : 'flex-col-reverse items-center gap-3.5 pb-2 pr-1'
        }`}
      >
        {/* Reverse Button (bottom in Landscape, left of FIRE in Portrait) */}
        <button
          type="button"
          onPointerDown={handleRevDown}
          onPointerUp={handleRevUp}
          onPointerCancel={handleRevUp}
          className={`flex h-15 w-15 flex-col items-center justify-center rounded-full border-2 font-black shadow-md transition active:scale-95 ${
            revActive
              ? 'border-amber-700 bg-amber-500 text-white'
              : isDock
              ? 'border-slate-300 bg-slate-100 text-slate-700'
              : 'border-slate-900/25 bg-white/80 text-slate-800 backdrop-blur-[2px]'
          }`}
        >
          <RotateCcw className="h-4 w-4" />
          <span className="mt-0.5 text-[10px] tracking-wider">LÙI</span>
        </button>

        {/* Big Fire Button (top in Landscape ~105-115px from bottom, right in Portrait) */}
        <button
          type="button"
          onPointerDown={handleFireDown}
          onPointerUp={handleFireUp}
          onPointerCancel={handleFireUp}
          className={`flex h-21 w-21 flex-col items-center justify-center rounded-full border-2 font-black shadow-lg transition active:scale-95 ${
            fireActive
              ? 'border-red-900 bg-red-600 text-white scale-95'
              : isDock
              ? 'border-red-600 bg-red-500 text-white'
              : 'border-red-600/85 bg-red-500/85 text-white backdrop-blur-[2px]'
          }`}
        >
          <Crosshair className="h-6 w-6" />
          <span className="mt-0.5 text-xs tracking-wider">BẮN</span>
        </button>
      </div>
    </div>
  );
}
