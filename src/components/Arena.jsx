import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  ArrowLeft,
  Trophy,
  Shield,
  FastForward,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { TankGameEngine, extractHudFromState } from '../engine/gameEngine.js';
import { renderGame } from '../engine/renderer.js';
import { FIXED_DT, ITEMS_META } from '../engine/constants.js';
import { normalizeAngle } from '../engine/physics.js';
import { TankIcon } from './TankIcon.jsx';
import { ItemIcon } from './ItemIcon.jsx';

/**
 * Arena supports 3 modes using the same pure renderer & gameEngine:
 *  - 'local': 2-3 players on 1 keyboard
 *  - 'online-host': Host runs gameEngine at 60 FPS, reads own keys + Guest inputs, broadcasts maze/state
 *  - 'online-guest': Guest captures own keys -> sends to Host, receives maze/state -> renders smoothly
 */
export function Arena({
  mode = 'local', // 'local' | 'online-host' | 'online-guest'
  players,
  matchConfig,
  network = null,
  localPlayerId = null,
  localKeys = null,
  roomCode = null,
  onBackToLobby,
}) {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const pressedKeysRef = useRef(new Set());
  const justPressedKeysRef = useRef(new Set());

  // Online Host: latest guest inputs & last processed shootSeq per guest
  const guestInputsRef = useRef(new Map());
  const guestLastShootSeqRef = useRef(new Map());

  // Online Guest: latest maze + target state + smoothed display state
  const guestMazeRef = useRef(null);
  const guestTargetStateRef = useRef(null);
  const guestDisplayTanksRef = useRef(new Map());
  const guestShootSeqRef = useRef(0);

  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState(null);
  const [pingMs, setPingMs] = useState(0);
  const [hostDisconnected, setHostDisconnected] = useState(false);
  const [notice, setNotice] = useState(null);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onBackToLobbyRef = useRef(onBackToLobby);
  onBackToLobbyRef.current = onBackToLobby;

  const isOnline = mode !== 'local';
  const isHost = mode === 'online-host';
  const isGuest = mode === 'online-guest';

  const activePlayers = useMemo(() => {
    if (mode === 'local') return players.filter((p) => p.enabled);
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

  // Helper to show temporary toast notice (e.g. when a guest leaves mid-match)
  const showNotice = (msg) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  // Global keyboard listeners
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.code === 'Escape' && !isGuest) {
        e.preventDefault();
        setPaused((prev) => !prev);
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

    const handleBlur = () => {
      pressedKeysRef.current.clear();
      justPressedKeysRef.current.clear();
    };

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    window.addEventListener('keyup', handleKeyUp, { passive: false });
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [boundKeyCodes, isGuest, localKeys]);

  // --- LOCAL & ONLINE HOST LOOP ---
  useEffect(() => {
    if (isGuest) return;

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

    // Wire Host network callbacks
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
        accumulator += frameDt;
        let steps = 0;
        while (accumulator >= FIXED_DT && steps < 4) {
          const pressed = pressedKeysRef.current;
          const justPressed = justPressedKeysRef.current;
          const inputMap = new Map();

          if (mode === 'local') {
            for (const p of activePlayers) {
              inputMap.set(p.id, {
                forward: pressed.has(p.keys.forward),
                backward: pressed.has(p.keys.backward),
                turnLeft: pressed.has(p.keys.turnLeft),
                turnRight: pressed.has(p.keys.turnRight),
                shoot: pressed.has(p.keys.shoot),
                shootJustPressed: justPressed.has(p.keys.shoot),
              });
            }
          } else if (isHost) {
            // Host's own tank input
            if (localPlayerId && localKeys) {
              inputMap.set(localPlayerId, {
                forward: pressed.has(localKeys.forward),
                backward: pressed.has(localKeys.backward),
                turnLeft: pressed.has(localKeys.turnLeft),
                turnRight: pressed.has(localKeys.turnRight),
                shoot: pressed.has(localKeys.shoot),
                shootJustPressed: justPressed.has(localKeys.shoot),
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

          // Broadcast state to Guests at 30 Hz (every 2nd physics tick)
          tickCounter++;
          if (isHost && network && tickCounter % 2 === 0) {
            network.broadcastState(engine.getRenderState());
          }

          accumulator -= FIXED_DT;
          steps++;
        }
        if (steps >= 4) accumulator = 0;
      } else {
        justPressedKeysRef.current.clear();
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
  }, [mode, isGuest, isHost, activePlayers, matchConfig, network, localPlayerId, localKeys]);

  // --- ONLINE GUEST LOOP (Input Sender + Smoothed State Renderer) ---
  useEffect(() => {
    if (!isGuest || !network) return;

    // Hydrate immediately from any cached packets received before Arena mounted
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

    if (guestMazeRef.current) {
      applyCanvasSizeFromMaze(guestMazeRef.current);
    }
    if (guestTargetStateRef.current) {
      setHud(extractHudFromState(guestTargetStateRef.current));
    }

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

    // Request immediate full sync (maze + latest state) from Host on mount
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
      // 1. Send Guest keyboard input immediately on change or heartbeat every 50ms
      if (localKeys) {
        const pressed = pressedKeysRef.current;
        const input = {
          forward: pressed.has(localKeys.forward),
          backward: pressed.has(localKeys.backward),
          turnLeft: pressed.has(localKeys.turnLeft),
          turnRight: pressed.has(localKeys.turnRight),
          shoot: pressed.has(localKeys.shoot),
          shootSeq: guestShootSeqRef.current,
        };
        const sig = `${input.forward ? 1 : 0}${input.backward ? 1 : 0}${input.turnLeft ? 1 : 0}${input.turnRight ? 1 : 0}${input.shoot ? 1 : 0}:${input.shootSeq}`;
        if (sig !== lastSentInputKey || now - lastSendTime > 50) {
          network.sendInput(input);
          lastSentInputKey = sig;
          lastSendTime = now;
        }
      }

      // 2. Update HUD as soon as state is present, and render Canvas once maze + state are ready
      const targetState = guestTargetStateRef.current;
      const maze = guestMazeRef.current;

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
  }, [isGuest, network, localKeys]);

  const handleRestartMatch = () => {
    if (!engineRef.current || isGuest) return;
    engineRef.current.resetMatch();
    setPaused(false);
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
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-100 text-slate-900 select-none">
      {/* Compact Top HUD */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2 shadow-2xs">
        {/* Left: Title, Round & Online Room/Ping Badge */}
        <div className="flex items-center gap-2.5">
          <span className="text-base font-black tracking-tight text-slate-900">
            TANK ARENA
          </span>
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600">
            Vòng {hud?.roundNumber || 1}
          </span>
          {isOnline && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-bold ${
                isHost ? 'border-slate-200 bg-slate-50 text-slate-700' : pingColorClass
              }`}
              title={isHost ? `Chủ phòng (${roomCode})` : `Độ trễ tới chủ phòng`}
            >
              <Wifi className="h-3 w-3" />
              {isHost ? `HOST · ${roomCode}` : `${pingMs} ms`}
            </span>
          )}
        </div>

        {/* Center: Player Scorecards + Held Item */}
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {hud?.players.map((p) => {
            const weaponMeta = p.weapon ? ITEMS_META[p.weapon] : null;
            return (
              <div
                key={p.id}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-1.5 transition ${
                  p.alive
                    ? 'border-slate-200 bg-slate-50'
                    : 'border-slate-200 bg-slate-100/70 opacity-55'
                }`}
              >
                <TankIcon color={p.color} size={24} dead={!p.alive} />
                <div className="leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-xs font-extrabold ${
                        p.alive ? 'text-slate-900' : 'text-slate-400 line-through'
                      }`}
                    >
                      {p.name}
                    </span>

                    {p.shield && (
                      <span
                        className="inline-flex items-center rounded bg-sky-100 px-1 py-0.5 text-sky-600"
                        title="Đang có Khiên"
                      >
                        <Shield className="h-3 w-3" />
                      </span>
                    )}
                    {p.speedActive && (
                      <span
                        className="inline-flex items-center rounded bg-emerald-100 px-1 py-0.5 text-emerald-600"
                        title="Đang Tăng tốc"
                      >
                        <FastForward className="h-3 w-3" />
                      </span>
                    )}
                  </div>

                  <div className="mt-0.5 flex items-center gap-1 text-[10px] font-bold">
                    {p.hasFlyingBomb ? (
                      <span className="text-orange-600">BOM: Bấm bắn để nổ!</span>
                    ) : p.gatlingActive ? (
                      <span className="text-amber-600">ĐANG SẤY GATLING</span>
                    ) : weaponMeta ? (
                      <span
                        className="inline-flex items-center gap-1"
                        style={{ color: weaponMeta.color }}
                      >
                        <ItemIcon type={weaponMeta.id} size={11} />
                        {weaponMeta.name}
                      </span>
                    ) : (
                      <span className="text-slate-400">Đạn thường</span>
                    )}
                  </div>
                </div>

                <div
                  className="ml-1 flex h-8 min-w-8 items-center justify-center rounded-lg px-2 font-mono-num text-lg font-black text-white"
                  style={{ backgroundColor: p.color }}
                >
                  {p.score}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right: Controls */}
        <div className="flex items-center gap-1.5">
          {!isGuest && (
            <>
              <button
                type="button"
                onClick={() => setPaused((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 transition hover:border-slate-900"
                title="Tạm dừng (Esc)"
              >
                {paused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5" />}
                <span className="hidden md:inline">{paused ? 'Tiếp tục' : 'Tạm dừng'}</span>
              </button>

              <button
                type="button"
                onClick={handleRestartMatch}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 transition hover:border-slate-900"
                title="Chơi lại từ 0 điểm"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Chơi lại</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExitToLobby}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 transition hover:border-slate-900 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Lobby</span>
          </button>
        </div>
      </header>

      {/* Main Arena Canvas Container */}
      <main className="relative flex flex-1 items-center justify-center overflow-hidden p-3">
        <canvas
          ref={canvasRef}
          className="max-h-full max-w-full rounded-xl border border-slate-300 bg-[#F8FAFC] shadow-sm"
          style={{ objectFit: 'contain' }}
        />

        {/* Toast notice (e.g. Guest disconnected) */}
        {notice && (
          <div className="absolute bottom-5 left-1/2 z-20 -translate-x-1/2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 shadow-md">
            {notice}
          </div>
        )}

        {/* Pause Modal (Local & Online Host) */}
        {paused && !isGuest && hud?.phase !== 'matchFinished' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px]">
            <div className="w-80 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
              <h2 className="text-xl font-black text-slate-900">TẠM DỪNG</h2>
              <p className="mt-1 text-xs text-slate-500">
                Nhấn <kbd className="rounded border border-slate-300 px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> để tiếp tục
              </p>
              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setPaused(false)}
                  className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800"
                >
                  Tiếp tục chơi
                </button>
                <button
                  type="button"
                  onClick={handleRestartMatch}
                  className="w-full rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-700 transition hover:border-slate-900 hover:text-slate-900"
                >
                  Chơi lại trận mới
                </button>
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
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px]">
            <div className="w-96 rounded-2xl border-2 border-slate-900 bg-white p-7 text-center shadow-2xl">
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
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px]">
            <div className="w-96 rounded-2xl border-2 border-red-600 bg-white p-6 text-center shadow-2xl">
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
                onClick={onBackToLobby}
                className="mt-5 w-full rounded-xl bg-slate-900 py-3 text-sm font-black text-white transition hover:bg-slate-800"
              >
                Quay về Lobby
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
