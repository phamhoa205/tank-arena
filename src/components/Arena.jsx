import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  Trophy,
  Shield,
  FastForward,
  Wifi,
  WifiOff,
  Maximize2,
  Minimize2,
  Menu,
  Gamepad2,
  Gauge,
} from 'lucide-react';
import { TankGameEngine, extractHudFromState } from '../engine/gameEngine.js';
import {
  clearBotAICache,
  compileCustomBot,
  getBotInput,
  runCustomBotSafe,
} from '../engine/botAI.js';
import { renderGame } from '../engine/renderer.js';
import { FIXED_DT, ITEMS_META, mouseButtonToCode } from '../engine/constants.js';
import { normalizeAngle } from '../engine/physics.js';
import { TankIcon } from './TankIcon.jsx';
import { ItemIcon } from './ItemIcon.jsx';
import { TouchControls } from './TouchControls.jsx';

const KILL_WEAPON_BADGE = {
  normal: '💥',
  shotgun: '💥 Shotgun',
  laser: '🔴 Laser',
  bomb: '💣 Bom',
  missile: '🚀 Tên lửa',
  railgun: '⚡ Railgun',
};

function detectTouchDevice() {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.('(pointer: coarse)').matches
  );
}

/**
 * Converts Virtual Joystick + FIRE/REV button state into the exact 5 standard boolean inputs
 * relative to the player's current tank angle.
 */
function computeTouchInput(touchState, tankAngle, fireJustPressed) {
  const out = {
    forward: false,
    backward: Boolean(touchState.reverse),
    turnLeft: false,
    turnRight: false,
    shoot: Boolean(touchState.fire),
    shootJustPressed: Boolean(fireJustPressed),
  };

  const joy = touchState.joystick;
  if (joy.active && joy.magnitude >= 0.2) {
    if (typeof tankAngle === 'number') {
      const diff = normalizeAngle(joy.angle - tankAngle);
      if (diff > 0.12) out.turnRight = true;
      else if (diff < -0.12) out.turnLeft = true;
    }
    // Strong pull (> 50% radius) also drives forward unless REV is held
    if (joy.magnitude > 0.5 && !out.backward) {
      out.forward = true;
    }
  }

  return out;
}

/**
 * Converts Mouse Control Mode (cursor position + MouseLeft/Right/Middle + W/S)
 * into the exact 5 standard boolean inputs so it is 100% compatible with PeerJS.
 */
function computeMouseControlInput(mousePos, pressed, justPressed, tank) {
  const out = {
    forward: false,
    backward: pressed.has('KeyS') || pressed.has('MouseMiddle'),
    turnLeft: false,
    turnRight: false,
    shoot: pressed.has('MouseLeft'),
    shootJustPressed: justPressed.has('MouseLeft'),
  };

  if (mousePos.active && tank && tank.alive) {
    const dx = mousePos.x - tank.x;
    const dy = mousePos.y - tank.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 6) {
      const targetAngle = Math.atan2(dy, dx);
      const diff = normalizeAngle(targetAngle - tank.angle);
      if (diff > 0.08) out.turnRight = true;
      else if (diff < -0.08) out.turnLeft = true;
    }

    // Hold Right-Click or W to move forward; stop automatically when within 22px of cursor
    if ((pressed.has('MouseRight') || pressed.has('KeyW')) && !out.backward && dist >= 22) {
      out.forward = true;
    }
  } else if ((pressed.has('MouseRight') || pressed.has('KeyW')) && !out.backward) {
    out.forward = true;
  }

  return out;
}

export function Arena({
  mode = 'local', // 'local' | 'online-host' | 'online-guest'
  players,
  matchConfig,
  network = null,
  localPlayerId = null,
  localKeys = null,
  localMouseControl = false,
  roomCode = null,
  onBackToLobby,
}) {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const pressedKeysRef = useRef(new Set());
  const justPressedKeysRef = useRef(new Set());

  // Multi-touch virtual controls state
  const touchStateRef = useRef({
    joystick: { active: false, angle: 0, magnitude: 0 },
    fire: false,
    reverse: false,
  });
  const touchFireJustPressedRef = useRef(false);

  // Mouse cursor world position (scaled to maze coords 0..1040 x 0..720)
  const mousePosRef = useRef({ x: 0, y: 0, active: false });

  // Online Host: latest guest inputs & last processed shootSeq per guest
  const guestInputsRef = useRef(new Map());
  const guestLastShootSeqRef = useRef(new Map());

  // Online Guest: latest maze + target state + smoothed display state
  const guestMazeRef = useRef(null);
  const guestTargetStateRef = useRef(null);
  const guestDisplayTanksRef = useRef(new Map());
  const guestShootSeqRef = useRef(0);

  // Custom AI compiled functions & runtime error map (compiled once at match start)
  const compiledCustomBotsRef = useRef(new Map());
  const customBotErrorsRef = useRef(new Map());
  const [customBotErrors, setCustomBotErrors] = useState({});

  const [menuOpen, setMenuOpen] = useState(false);
  const [hud, setHud] = useState(null);
  const [pingMs, setPingMs] = useState(0);
  const [hostDisconnected, setHostDisconnected] = useState(false);
  const [notice, setNotice] = useState(null);
  const [showTouchControls, setShowTouchControls] = useState(() => detectTouchDevice());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [aiSpeed, setAiSpeed] = useState(1); // 1 | 1.5 | 2 (AI Solo spectator speed)
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const isOnline = mode === 'online-host' || mode === 'online-guest';
  const isHost = mode === 'online-host';
  const isGuest = mode === 'online-guest';
  const isAiSolo = mode === 'ai-solo';

  const aiSpeedRef = useRef(aiSpeed);
  aiSpeedRef.current = aiSpeed;

  // Pause physics only for Local, AI Solo & Online Host when menu is open
  const pausedRef = useRef(false);
  pausedRef.current = menuOpen && !isGuest;

  const onBackToLobbyRef = useRef(onBackToLobby);
  onBackToLobbyRef.current = onBackToLobby;

  const isPortraitMobile = viewport.h > viewport.w && viewport.w < 1024;
  const isCompactLandscape = viewport.h < 540;

  const activePlayers = useMemo(() => {
    if (mode === 'local' || mode === 'ai-solo') return players.filter((p) => p.enabled);
    return players.map((p) => ({ ...p, enabled: true }));
  }, [mode, players]);

  // All key codes that should preventDefault while playing
  const boundKeyCodes = useMemo(() => {
    const s = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
    if (mode === 'local') {
      for (const p of activePlayers) {
        if (p.keys) Object.values(p.keys).forEach((k) => s.add(k));
      }
    } else if (localKeys) {
      Object.values(localKeys).forEach((k) => s.add(k));
    }
    return s;
  }, [mode, activePlayers, localKeys]);

  const showNotice = useCallback((msg, durationMs = 3800) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, durationMs);
  }, []);

  // Track viewport size & fullscreen changes
  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Fullscreen toggle with iOS Safari helpful toast fallback
  const handleToggleFullscreen = async () => {
    const doc = document;
    const el = document.documentElement;
    const isCurrentlyFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

    if (isCurrentlyFs) {
      try {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
      } catch {
        // ignore
      }
      return;
    }

    const requestFs = el.requestFullscreen || el.webkitRequestFullscreen;
    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (!requestFs || isIOS) {
      showNotice(
        'Trên iPhone: bấm nút Chia sẻ → Thêm vào MH chính để chơi full màn hình',
        4800
      );
      return;
    }

    try {
      await requestFs.call(el);
    } catch {
      showNotice(
        'Trên iPhone: bấm nút Chia sẻ → Thêm vào MH chính để chơi full màn hình',
        4800
      );
    }
  };

  // Callback when FIRE touch button is freshly pressed
  const handleTouchFirePress = useCallback(() => {
    touchFireJustPressedRef.current = true;
    if (isGuest) {
      guestShootSeqRef.current += 1;
    }
  }, [isGuest]);

  // Global keyboard & mouse listeners (Esc toggles Menu in all modes)
  useEffect(() => {
    const updateMouseWorldPos = (e) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      // Subtract 10px renderer padding to match exact maze coordinates
      mousePosRef.current = {
        x: (e.clientX - rect.left) * scaleX - 10,
        y: (e.clientY - rect.top) * scaleY - 10,
        active: true,
      };
    };

    const handleKeyDown = (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        setMenuOpen((prev) => !prev);
        return;
      }

      if (boundKeyCodes.has(e.code)) {
        e.preventDefault();
      }

      if (!e.repeat && !pressedKeysRef.current.has(e.code)) {
        justPressedKeysRef.current.add(e.code);
        if (isGuest && localKeys && e.code === localKeys.shoot) {
          guestShootSeqRef.current += 1;
        }
      }
      pressedKeysRef.current.add(e.code);
    };

    const handleKeyUp = (e) => {
      if (boundKeyCodes.has(e.code)) {
        e.preventDefault();
      }
      pressedKeysRef.current.delete(e.code);
    };

    const handleMouseDown = (e) => {
      // Ignore clicks on UI buttons / modals
      if (e.target?.closest?.('button, input, a')) return;
      const mCode = mouseButtonToCode(e.button);
      if (!mCode) return;

      updateMouseWorldPos(e);
      if (mCode === 'MouseRight' || mCode === 'MouseMiddle') {
        e.preventDefault();
      }

      if (!pressedKeysRef.current.has(mCode)) {
        justPressedKeysRef.current.add(mCode);
        const guestMouseFire =
          isGuest &&
          ((localMouseControl && mCode === 'MouseLeft') ||
            (localKeys && localKeys.shoot === mCode));
        if (guestMouseFire) {
          guestShootSeqRef.current += 1;
        }
      }
      pressedKeysRef.current.add(mCode);
    };

    const handleMouseUp = (e) => {
      const mCode = mouseButtonToCode(e.button);
      if (!mCode) return;
      pressedKeysRef.current.delete(mCode);
    };

    const handleMouseMove = (e) => {
      updateMouseWorldPos(e);
    };

    const handleBlur = () => {
      pressedKeysRef.current.clear();
      justPressedKeysRef.current.clear();
      touchStateRef.current = {
        joystick: { active: false, angle: 0, magnitude: 0 },
        fire: false,
        reverse: false,
      };
    };

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    window.addEventListener('keyup', handleKeyUp, { passive: false });
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('blur', handleBlur);
    };
  }, [boundKeyCodes, isGuest, localKeys, localMouseControl]);

  // --- LOCAL, AI SOLO & ONLINE HOST LOOP ---
  useEffect(() => {
    if (isGuest) return;

    if (isAiSolo) {
      clearBotAICache();
      compiledCustomBotsRef.current.clear();
      customBotErrorsRef.current.clear();
      const initialErrors = {};
      for (const bot of activePlayers) {
        if (bot.difficulty === 'custom') {
          const { fn, error } = compileCustomBot(bot.customCode || '');
          compiledCustomBotsRef.current.set(bot.id, fn);
          if (error) {
            customBotErrorsRef.current.set(bot.id, error);
            initialErrors[bot.id] = error;
          }
        }
      }
      setCustomBotErrors(initialErrors);
    }
    const engine = new TankGameEngine(activePlayers, matchConfig);
    engineRef.current = engine;
    guestInputsRef.current.clear();
    guestLastShootSeqRef.current.clear();

    let lastSentRound = 0;
    const syncMazeIfNeeded = () => {
      if (isHost && network && engine.roundNumber !== lastSentRound) {
        lastSentRound = engine.roundNumber;
        network.broadcastMaze(engine.getMazeSnapshot());
      }
    };

    if (isHost && network) {
      network.setHandlers({
        onGuestInput: (peerId, input) => {
          guestInputsRef.current.set(peerId, input);
        },
        onGuestLeft: (guest) => {
          engine.removePlayer(guest.id);
          guestInputsRef.current.delete(guest.id);
          guestLastShootSeqRef.current.delete(guest.id);
          showNotice(`${guest.name} đã rời phòng. Trận đấu vẫn tiếp tục!`);
        },
        onSyncRequest: (peerId) => {
          network.sendMazeTo(peerId, engine.getMazeSnapshot());
          network.sendStateTo(peerId, engine.getRenderState());
        },
      });
      syncMazeIfNeeded();
      network.broadcastState(engine.getRenderState());
    }

    setHud(engine.getHudSnapshot());

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let lastHudSync = 0;
    let tickCounter = 0;

    const loop = (now) => {
      const frameDt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!pausedRef.current) {
        const speedMult = isAiSolo ? aiSpeedRef.current : 1;
        accumulator += frameDt * speedMult;
        let steps = 0;
        const maxSteps = Math.ceil(4 * speedMult);
        while (accumulator >= FIXED_DT && steps < maxSteps) {
          const pressed = pressedKeysRef.current;
          const justPressed = justPressedKeysRef.current;
          const touchJustFired = touchFireJustPressedRef.current;
          touchFireJustPressedRef.current = false;

          const inputMap = new Map();

          if (isAiSolo) {
            for (let idx = 0; idx < activePlayers.length; idx++) {
              const bot = activePlayers[idx];
              if (bot.difficulty === 'custom') {
                const fn = compiledCustomBotsRef.current.get(bot.id);
                const { action, error } = runCustomBotSafe(fn, engine, bot.id);
                if (error && !customBotErrorsRef.current.has(bot.id)) {
                  customBotErrorsRef.current.set(bot.id, error);
                  setCustomBotErrors((prev) => ({ ...prev, [bot.id]: error }));
                }
                inputMap.set(bot.id, action);
              } else {
                inputMap.set(bot.id, getBotInput(engine, bot.id, bot.difficulty || 'medium'));
              }
            }
          } else if (mode === 'local') {
            for (let idx = 0; idx < activePlayers.length; idx++) {
              const p = activePlayers[idx];
              const kb = {
                forward: pressed.has(p.keys.forward),
                backward: pressed.has(p.keys.backward),
                turnLeft: pressed.has(p.keys.turnLeft),
                turnRight: pressed.has(p.keys.turnRight),
                shoot: pressed.has(p.keys.shoot),
                shootJustPressed: justPressed.has(p.keys.shoot),
              };
              // Allow touch controls & optional Mouse Control Mode to drive Player 1 in Local mode
              if (idx === 0) {
                const tank = engine.tanks.find((t) => t.id === p.id);
                const tc = computeTouchInput(touchStateRef.current, tank?.angle, touchJustFired);
                const mc = p.mouseControl
                  ? computeMouseControlInput(mousePosRef.current, pressed, justPressed, tank)
                  : { forward: false, backward: false, turnLeft: false, turnRight: false, shoot: false, shootJustPressed: false };
                inputMap.set(p.id, {
                  forward: (p.mouseControl ? mc.forward : kb.forward) || tc.forward,
                  backward: (p.mouseControl ? mc.backward : kb.backward) || tc.backward,
                  turnLeft: (p.mouseControl ? mc.turnLeft : kb.turnLeft) || tc.turnLeft,
                  turnRight: (p.mouseControl ? mc.turnRight : kb.turnRight) || tc.turnRight,
                  shoot: (p.mouseControl ? mc.shoot : kb.shoot) || tc.shoot,
                  shootJustPressed: (p.mouseControl ? mc.shootJustPressed : kb.shootJustPressed) || tc.shootJustPressed,
                });
              } else {
                inputMap.set(p.id, kb);
              }
            }
          } else if (isHost) {
            // Host's own tank input (keyboard / mouse control + touch merged)
            if (localPlayerId) {
              const tank = engine.tanks.find((t) => t.id === localPlayerId);
              const tc = computeTouchInput(touchStateRef.current, tank?.angle, touchJustFired);
              const mc = localMouseControl
                ? computeMouseControlInput(mousePosRef.current, pressed, justPressed, tank)
                : null;
              const kb = localKeys
                ? {
                    forward: pressed.has(localKeys.forward),
                    backward: pressed.has(localKeys.backward),
                    turnLeft: pressed.has(localKeys.turnLeft),
                    turnRight: pressed.has(localKeys.turnRight),
                    shoot: pressed.has(localKeys.shoot),
                    shootJustPressed: justPressed.has(localKeys.shoot),
                  }
                : { forward: false, backward: false, turnLeft: false, turnRight: false, shoot: false, shootJustPressed: false };

              const base = mc || kb;
              inputMap.set(localPlayerId, {
                forward: base.forward || tc.forward,
                backward: base.backward || tc.backward,
                turnLeft: base.turnLeft || tc.turnLeft,
                turnRight: base.turnRight || tc.turnRight,
                shoot: base.shoot || tc.shoot,
                shootJustPressed: base.shootJustPressed || tc.shootJustPressed,
              });
            }

            // Guests' latest received inputs
            for (const [peerId, gInput] of guestInputsRef.current.entries()) {
              const prevSeq = guestLastShootSeqRef.current.get(peerId) || 0;
              const curSeq = gInput.shootSeq || 0;
              const shootJustPressed = curSeq > prevSeq;
              if (shootJustPressed) {
                guestLastShootSeqRef.current.set(peerId, curSeq);
              }
              inputMap.set(peerId, {
                forward: Boolean(gInput.forward),
                backward: Boolean(gInput.backward),
                turnLeft: Boolean(gInput.turnLeft),
                turnRight: Boolean(gInput.turnRight),
                shoot: Boolean(gInput.shoot),
                shootJustPressed,
              });
            }
          }

          justPressed.clear();
          engine.step(FIXED_DT, inputMap);
          syncMazeIfNeeded();

          tickCounter++;
          if (isHost && network && tickCounter % 2 === 0) {
            network.broadcastState(engine.getRenderState());
          }

          accumulator -= FIXED_DT;
          steps++;
        }
        if (steps >= maxSteps) accumulator = 0;
      } else {
        justPressedKeysRef.current.clear();
        touchFireJustPressedRef.current = false;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) renderGame(ctx, engine.getRenderState(), engine.getMazeSnapshot());
      }

      if (now - lastHudSync > 70) {
        setHud(engine.getHudSnapshot());
        lastHudSync = now;
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [mode, isGuest, isHost, isAiSolo, activePlayers, matchConfig, network, localPlayerId, localKeys, localMouseControl, showNotice]);

  // --- ONLINE GUEST LOOP (Keyboard + Touch Input Sender + Smoothed State Renderer) ---
  useEffect(() => {
    if (!isGuest || !network) return;

    guestMazeRef.current = network.latestMaze || null;
    guestTargetStateRef.current = network.latestState || null;
    guestDisplayTanksRef.current.clear();
    setHostDisconnected(false);
    setPingMs(network.pingMs || 0);

    const applyCanvasSizeFromMaze = (maze) => {
      if (!maze || !canvasRef.current) return;
      const targetW = maze.width + 20;
      const targetH = maze.height + 20;
      if (canvasRef.current.width !== targetW || canvasRef.current.height !== targetH) {
        canvasRef.current.width = targetW;
        canvasRef.current.height = targetH;
      }
    };

    if (guestMazeRef.current) applyCanvasSizeFromMaze(guestMazeRef.current);
    if (guestTargetStateRef.current) setHud(extractHudFromState(guestTargetStateRef.current));

    let syncRetryTimer = null;
    const stopSyncRetryIfReady = () => {
      if (guestMazeRef.current && guestTargetStateRef.current && syncRetryTimer) {
        clearInterval(syncRetryTimer);
        syncRetryTimer = null;
      }
    };

    network.setHandlers({
      onMaze: (maze) => {
        guestMazeRef.current = maze;
        guestDisplayTanksRef.current.clear();
        applyCanvasSizeFromMaze(maze);
        stopSyncRetryIfReady();
      },
      onState: (state) => {
        guestTargetStateRef.current = state;
        setHud(extractHudFromState(state));
        stopSyncRetryIfReady();
      },
      onPingUpdate: (rtt) => {
        setPingMs(rtt);
      },
      onHostDisconnected: () => {
        setHostDisconnected(true);
      },
      onReturnToLobby: () => {
        onBackToLobbyRef.current?.();
      },
    });

    network.requestSync();
    if (!guestMazeRef.current || !guestTargetStateRef.current) {
      syncRetryTimer = setInterval(() => {
        if (!guestMazeRef.current || !guestTargetStateRef.current) {
          network.requestSync();
        } else {
          stopSyncRetryIfReady();
        }
      }, 300);
    }

    let rafId = 0;
    let lastHudSync = 0;
    let lastSentInputKey = '';
    let lastSendTime = 0;

    const loop = (now) => {
      const targetState = guestTargetStateRef.current;
      const maze = guestMazeRef.current;

      // 1. Merge Guest keyboard / mouse control + Virtual Joystick -> send standard 5-boolean input
      const pressed = pressedKeysRef.current;
      const myTank = targetState?.tanks?.find((t) => t.id === localPlayerId);
      const tc = computeTouchInput(touchStateRef.current, myTank?.angle, false);
      const mc = localMouseControl
        ? computeMouseControlInput(mousePosRef.current, pressed, justPressedKeysRef.current, myTank)
        : null;
      const kb = localKeys
        ? {
            forward: pressed.has(localKeys.forward),
            backward: pressed.has(localKeys.backward),
            turnLeft: pressed.has(localKeys.turnLeft),
            turnRight: pressed.has(localKeys.turnRight),
            shoot: pressed.has(localKeys.shoot),
          }
        : { forward: false, backward: false, turnLeft: false, turnRight: false, shoot: false };

      const base = mc || kb;
      const input = {
        forward: base.forward || tc.forward,
        backward: base.backward || tc.backward,
        turnLeft: base.turnLeft || tc.turnLeft,
        turnRight: base.turnRight || tc.turnRight,
        shoot: base.shoot || tc.shoot,
        shootSeq: guestShootSeqRef.current,
      };
      const sig = `${input.forward ? 1 : 0}${input.backward ? 1 : 0}${input.turnLeft ? 1 : 0}${input.turnRight ? 1 : 0}${input.shoot ? 1 : 0}:${input.shootSeq}`;
      if (sig !== lastSentInputKey || now - lastSendTime > 50) {
        network.sendInput(input);
        lastSentInputKey = sig;
        lastSendTime = now;
      }

      // 2. Update HUD & smooth Canvas render
      if (targetState && now - lastHudSync > 70) {
        setHud(extractHudFromState(targetState));
        lastHudSync = now;
      }

      if (targetState && maze) {
        applyCanvasSizeFromMaze(maze);
        const displayMap = guestDisplayTanksRef.current;
        const smoothedTanks = targetState.tanks.map((t) => {
          const prev = displayMap.get(t.id);
          if (!prev || !t.alive || Math.hypot(t.x - prev.x, t.y - prev.y) > 95) {
            displayMap.set(t.id, { x: t.x, y: t.y, angle: t.angle });
            return t;
          }
          const nx = prev.x + (t.x - prev.x) * 0.45;
          const ny = prev.y + (t.y - prev.y) * 0.45;
          const diffAng = normalizeAngle(t.angle - prev.angle);
          const na = normalizeAngle(prev.angle + diffAng * 0.45);
          displayMap.set(t.id, { x: nx, y: ny, angle: na });
          return { ...t, x: nx, y: ny, angle: na };
        });

        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            renderGame(ctx, { ...targetState, tanks: smoothedTanks }, maze);
          }
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      if (syncRetryTimer) clearInterval(syncRetryTimer);
    };
  }, [isGuest, network, localKeys, localPlayerId, localMouseControl]);

  const handleRestartMatch = () => {
    if (!engineRef.current || isGuest) return;
    engineRef.current.resetMatch();
    setMenuOpen(false);
    if (isHost && network) {
      network.broadcastMaze(engineRef.current.getMazeSnapshot());
      network.broadcastState(engineRef.current.getRenderState());
    }
    setHud(engineRef.current.getHudSnapshot());
  };

  const handleExitToLobby = () => {
    if (isHost && network) {
      network.returnAllToLobby();
    }
    onBackToLobby();
  };

  const pingColorClass =
    pingMs < 60
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : pingMs < 140
      ? 'text-amber-700 bg-amber-50 border-amber-200'
      : 'text-red-700 bg-red-50 border-red-200';

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="arena-touch-lock flex h-dvh w-screen flex-col overflow-hidden bg-slate-100 text-slate-900"
    >
      {/* Adaptive Top HUD (Ultra-slim on landscape mobile to maximize maze height) */}
      <header
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 backdrop-blur-xs ${
          isCompactLandscape
            ? 'px-3 py-1 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]'
            : 'px-3 py-1.5 sm:px-4 sm:py-2'
        }`}
      >
        {/* Left: Title, Round & Ping */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          {!isCompactLandscape && (
            <span className="hidden text-sm font-black tracking-tight text-slate-900 md:inline">
              TANK ARENA
            </span>
          )}
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-extrabold text-slate-700">
            V{hud?.roundNumber || 1}
          </span>
          {isOnline && (
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono-num text-[10px] font-bold ${
                isHost ? 'border-slate-200 bg-slate-50 text-slate-700' : pingColorClass
              }`}
            >
              <Wifi className="h-3 w-3" />
              {isHost ? roomCode : `${pingMs}ms`}
            </span>
          )}
        </div>

        {/* Center: Player Scorecards (auto-compact pills on mobile or when 4-6 players) */}
        <div className="flex flex-1 flex-wrap items-center justify-center gap-1.5 sm:gap-2 overflow-hidden">
          {hud?.players.map((p) => {
            const weaponMeta = p.weapon ? ITEMS_META[p.weapon] : null;
            const useCompactPill =
              isCompactLandscape || isPortraitMobile || (hud?.players?.length || 0) >= 4;
            if (useCompactPill) {
              return (
                <div
                  key={p.id}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-0.5 transition ${
                    p.alive
                      ? 'border-slate-200 bg-slate-50'
                      : 'border-slate-200 bg-slate-100/70 opacity-50'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-slate-900/30"
                    style={{ backgroundColor: p.color }}
                  />
                  <span
                    className={`max-w-18 truncate text-[11px] font-extrabold ${
                      p.alive ? 'text-slate-900' : 'text-slate-400 line-through'
                    }`}
                  >
                    {p.name}
                  </span>
                  {p.shield && <Shield className="h-3 w-3 text-sky-600" />}
                  {p.speedActive && <FastForward className="h-3 w-3 text-emerald-600" />}
                  {weaponMeta && <ItemIcon type={weaponMeta.id} size={11} />}
                  {customBotErrors[p.id] && (
                    <span
                      className="rounded bg-red-100 px-1 text-[9px] font-extrabold text-red-600"
                      title={customBotErrors[p.id]}
                    >
                      ERR
                    </span>
                  )}
                  <span
                    className="rounded px-1.5 py-0.2 font-mono-num text-xs font-black text-white"
                    style={{ backgroundColor: p.color }}
                  >
                    {p.score}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={p.id}
                className={`flex items-center gap-2 rounded-xl border px-2.5 py-1 transition ${
                  p.alive
                    ? 'border-slate-200 bg-slate-50'
                    : 'border-slate-200 bg-slate-100/70 opacity-55'
                }`}
              >
                <TankIcon color={p.color} size={22} dead={!p.alive} />
                <div className="leading-tight">
                  <div className="flex items-center gap-1">
                    <span
                      className={`text-xs font-extrabold ${
                        p.alive ? 'text-slate-900' : 'text-slate-400 line-through'
                      }`}
                    >
                      {p.name}
                    </span>
                    {p.shield && (
                      <span className="inline-flex rounded bg-sky-100 px-1 py-0.5 text-sky-600">
                        <Shield className="h-3 w-3" />
                      </span>
                    )}
                    {p.speedActive && (
                      <span className="inline-flex rounded bg-emerald-100 px-1 py-0.5 text-emerald-600">
                        <FastForward className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[10px] font-bold">
                    {customBotErrors[p.id] ? (
                      <span className="max-w-28 truncate text-red-600" title={customBotErrors[p.id]}>
                        Lỗi code AI
                      </span>
                    ) : p.hasFlyingBomb ? (
                      <span className="text-orange-600">BOM: Bấm bắn để nổ!</span>
                    ) : weaponMeta ? (
                      <span className="inline-flex items-center gap-1" style={{ color: weaponMeta.color }}>
                        <ItemIcon type={weaponMeta.id} size={11} />
                        {weaponMeta.name}
                      </span>
                    ) : (
                      <span className="text-slate-400">Đạn thường</span>
                    )}
                  </div>
                </div>
                <div
                  className="ml-0.5 flex h-7 min-w-7 items-center justify-center rounded-lg px-1.5 font-mono-num text-base font-black text-white"
                  style={{ backgroundColor: p.color }}
                >
                  {p.score}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right: Semi-transparent compact utility buttons (AI Speed, Touch toggle, Fullscreen, Esc/Menu) */}
        <div className="flex shrink-0 items-center gap-1">
          {isAiSolo && (
            <button
              type="button"
              onClick={() =>
                setAiSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1))
              }
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-900 bg-slate-900 px-2.5 font-mono-num text-[11px] font-black text-white transition hover:bg-slate-800"
              title="Thay đổi tốc độ trận đấu AI (1x / 1.5x / 2x)"
            >
              <Gauge className="h-3.5 w-3.5" />
              <span>{aiSpeed}x</span>
            </button>
          )}

          {!isAiSolo && (
            <button
              type="button"
              onClick={() => setShowTouchControls((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition ${
                showTouchControls
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-300 bg-white/80 text-slate-700 hover:border-slate-900'
              }`}
              title="Bật/tắt nút điều khiển cảm ứng"
            >
              <Gamepad2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Nút cảm ứng</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white/80 text-slate-800 backdrop-blur-xs transition hover:border-slate-900"
            title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white/80 px-2 text-xs font-bold text-slate-800 backdrop-blur-xs transition hover:border-slate-900"
            title="Menu / Tạm dừng (Esc)"
          >
            <Menu className="h-4 w-4" />
            <span className="hidden sm:inline">Menu</span>
          </button>
        </div>
      </header>

      {/* Main Arena Canvas Area */}
      <main
        className={`relative flex flex-1 items-center justify-center overflow-hidden ${
          isCompactLandscape ? 'p-1' : 'p-2 sm:p-3'
        }`}
      >
        <canvas
          ref={canvasRef}
          className="max-h-full max-w-full rounded-lg border border-slate-300 bg-[#F8FAFC] shadow-sm"
          style={{ objectFit: 'contain' }}
        />

        {/* Kill Feed (top-right inside Arena below HUD, non-blocking pointer-events-none) */}
        {hud?.killFeed?.length > 0 && (
          <div className="pointer-events-none absolute top-2 right-2 z-20 flex flex-col items-end gap-1 sm:top-3 sm:right-3">
            {hud.killFeed.map((kf) => {
              const fadeOpacity = kf.life < 0.5 ? Math.max(0, kf.life / 0.5) : 1;
              const badge = KILL_WEAPON_BADGE[kf.weapon] || '💥';
              return (
                <div
                  key={kf.id}
                  style={{ opacity: fadeOpacity }}
                  className={`animate-killfeed-in flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/88 shadow-sm backdrop-blur-xs transition-opacity duration-150 ${
                    isCompactLandscape || isPortraitMobile
                      ? 'px-2 py-0.5 text-[10px]'
                      : 'px-2.5 py-1 text-xs'
                  }`}
                >
                  {kf.isSelfKill ? (
                    <>
                      <span
                        className="max-w-24 truncate font-extrabold"
                        style={{ color: kf.victimColor }}
                      >
                        {kf.victimName}
                      </span>
                      <span className="font-bold text-slate-600">💀 tự hủy</span>
                    </>
                  ) : (
                    <>
                      <span
                        className="max-w-22 truncate font-extrabold"
                        style={{ color: kf.killerColor }}
                      >
                        {kf.killerName}
                      </span>
                      <span className="rounded bg-slate-100 px-1 py-0.2 text-[9px] font-bold text-slate-600 sm:text-[10px]">
                        {badge}
                      </span>
                      <span
                        className="max-w-22 truncate font-extrabold"
                        style={{ color: kf.victimColor }}
                      >
                        {kf.victimName}
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Toast notice (Guest left / iPhone fullscreen tip) */}
        {notice && (
          <div className="pointer-events-none absolute top-3 left-1/2 z-30 max-w-[90vw] -translate-x-1/2 rounded-xl border border-slate-800 bg-slate-900/90 px-4 py-2 text-center text-xs font-bold text-white shadow-lg backdrop-blur-xs">
            {notice}
          </div>
        )}

        {/* Menu / Pause Modal (Triggered by Esc or Menu button) */}
        {menuOpen && hud?.phase !== 'matchFinished' && !hostDisconnected && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]">
            <div className="w-80 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
              <h2 className="text-xl font-black text-slate-900">
                {isGuest ? 'MENU' : 'TẠM DỪNG'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {isGuest
                  ? 'Trận đấu vẫn tiếp tục trên máy chủ phòng'
                  : 'Nhấn Esc hoặc nút Tiếp tục để quay lại trận'}
              </p>
              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800"
                >
                  Tiếp tục chơi
                </button>
                {!isGuest && (
                  <button
                    type="button"
                    onClick={handleRestartMatch}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-700 transition hover:border-slate-900 hover:text-slate-900"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Chơi lại trận mới
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExitToLobby}
                  className="w-full rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-500 transition hover:border-slate-400 hover:text-slate-900"
                >
                  Quay về Lobby
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Match Champion Modal */}
        {hud?.phase === 'matchFinished' && hud.matchWinner && !hostDisconnected && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
            <div className="w-96 max-w-full rounded-2xl border-2 border-slate-900 bg-white p-6 text-center shadow-2xl">
              <div
                className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-md"
                style={{ backgroundColor: hud.matchWinner.color }}
              >
                <Trophy className="h-7 w-7" />
              </div>
              <div className="text-xs font-extrabold uppercase tracking-widest text-slate-400">
                Nhà vô địch
              </div>
              <h2
                className="mt-1 text-2xl font-black"
                style={{ color: hud.matchWinner.color }}
              >
                {hud.matchWinner.name}
              </h2>
              <p className="mt-1 text-sm font-semibold text-slate-600">
                Chiến thắng với {hud.matchWinner.score} điểm sau {hud.roundNumber} vòng!
              </p>

              <div className="mt-6 flex gap-2.5">
                {!isGuest ? (
                  <button
                    type="button"
                    onClick={handleRestartMatch}
                    className="flex-1 rounded-xl bg-slate-900 py-3 text-sm font-black text-white transition hover:bg-slate-800"
                  >
                    Chơi lại
                  </button>
                ) : (
                  <div className="flex-1 rounded-xl border border-slate-200 bg-slate-50 py-3 text-xs font-bold text-slate-500">
                    Đang chờ chủ phòng...
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleExitToLobby}
                  className="flex-1 rounded-xl border border-slate-300 py-3 text-sm font-bold text-slate-700 transition hover:border-slate-900 hover:text-slate-900"
                >
                  Về Lobby
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Host Disconnected Modal (Guest only) */}
        {hostDisconnected && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[2px]">
            <div className="w-96 max-w-full rounded-2xl border-2 border-red-600 bg-white p-6 text-center shadow-2xl">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-red-100 text-red-600">
                <WifiOff className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-black text-slate-900">
                Chủ phòng đã thoát / Mất kết nối
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                Kết nối P2P tới máy chủ phòng đã bị gián đoạn. Vui lòng quay về Lobby để tạo hoặc tham gia phòng mới.
              </p>
              <button
                type="button"
                onClick={handleExitToLobby}
                className="mt-5 w-full rounded-xl bg-slate-900 py-3 text-sm font-black text-white transition hover:bg-slate-800"
              >
                Quay về Lobby
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Virtual Joystick + Action Buttons (Hidden automatically in AI Solo spectator mode) */}
      {!isAiSolo && showTouchControls && !menuOpen && !hostDisconnected && hud?.phase !== 'matchFinished' && (
        <TouchControls
          touchStateRef={touchStateRef}
          onFirePress={handleTouchFirePress}
          layout={isPortraitMobile ? 'dock' : 'overlay'}
        />
      )}
    </div>
  );
}
