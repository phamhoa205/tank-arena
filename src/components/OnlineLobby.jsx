import React, { useEffect, useState } from 'react';
import {
  Wifi,
  Copy,
  Check,
  Crown,
  LogOut,
  Play,
  Loader2,
  AlertCircle,
  Trophy,
  Keyboard,
  UserPlus,
  Radio,
  Mouse,
} from 'lucide-react';
import { TankIcon } from './TankIcon.jsx';
import { COLOR_SWATCHES, formatKeyCode, mouseButtonToCode } from '../engine/constants.js';
import { MAX_ONLINE_PLAYERS } from '../network/peerNetwork.js';

const KEY_ACTIONS = [
  { key: 'forward', label: 'Tiến' },
  { key: 'backward', label: 'Lùi' },
  { key: 'turnLeft', label: 'Xoay trái' },
  { key: 'turnRight', label: 'Xoay phải' },
  { key: 'shoot', label: 'Bắn' },
];

const TARGET_SCORES = [
  { value: 5, label: '5 điểm' },
  { value: 10, label: '10 điểm' },
  { value: 15, label: '15 điểm' },
  { value: 0, label: 'Vô hạn ∞' },
];

export function OnlineLobby({
  onlineProfile,
  setOnlineProfile,
  onlineMatchConfig,
  onUpdateMatchConfig,
  roomState, // { status: 'idle'|'creating'|'joining'|'connected', role: 'host'|'guest'|null, roomCode, players, localId, error }
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onStartOnlineGame,
}) {
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [listeningKey, setListeningKey] = useState(null);
  const [keyError, setKeyError] = useState(null);

  const isInRoom = roomState.status === 'connected';
  const isBusy = roomState.status === 'creating' || roomState.status === 'joining';
  const isHost = roomState.role === 'host';

  // Listen for personal keybinding (supports keyboard + mouse buttons)
  useEffect(() => {
    if (!listeningKey) return;

    const assignCode = (code) => {
      for (const [act, assigned] of Object.entries(onlineProfile.keys)) {
        if (act === listeningKey) continue;
        if (assigned === code) {
          const actLabel = KEY_ACTIONS.find((a) => a.key === act)?.label || act;
          setKeyError(`Nút "${formatKeyCode(code)}" đã dùng cho "${actLabel}".`);
          return;
        }
      }

      setOnlineProfile((prev) => ({
        ...prev,
        keys: { ...prev.keys, [listeningKey]: code },
      }));
      setListeningKey(null);
      setKeyError(null);
    };

    const handleKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape') {
        setListeningKey(null);
        setKeyError(null);
        return;
      }
      assignCode(e.code);
    };

    const handleMouseDown = (e) => {
      const mCode = mouseButtonToCode(e.button);
      if (!mCode) return;
      e.preventDefault();
      e.stopPropagation();
      assignCode(mCode);
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('contextmenu', handleContextMenu, { capture: true });
    const mouseTimer = setTimeout(() => {
      window.addEventListener('mousedown', handleMouseDown, { capture: true });
    }, 0);

    return () => {
      clearTimeout(mouseTimer);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('mousedown', handleMouseDown, { capture: true });
      window.removeEventListener('contextmenu', handleContextMenu, { capture: true });
    };
  }, [listeningKey, onlineProfile.keys, setOnlineProfile]);

  const handleCopyCode = async () => {
    if (!roomState.roomCode) return;
    try {
      await navigator.clipboard.writeText(roomState.roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = roomState.roomCode;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      {/* Errors */}
      {(roomState.error || keyError) && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{roomState.error || keyError}</span>
          </div>
          {keyError && (
            <button
              type="button"
              onClick={() => setKeyError(null)}
              className="text-xs font-bold underline"
            >
              Đóng
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Personal Profile & Controls (5 cols) */}
        <section className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
              <Keyboard className="h-4 w-4 text-slate-700" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                Hồ sơ & Phím cá nhân
              </h2>
            </div>

            {/* Name + Tank Preview */}
            <div className="mb-4 flex items-center gap-3.5">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                <TankIcon color={onlineProfile.color} size={38} />
              </div>
              <div className="flex-1">
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Tên hiển thị
                </label>
                <input
                  type="text"
                  maxLength={18}
                  value={onlineProfile.name}
                  onChange={(e) =>
                    setOnlineProfile((p) => ({ ...p, name: e.target.value }))
                  }
                  placeholder="Nhập tên của bạn..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
            </div>

            {/* Color Picker */}
            <div className="mb-5">
              <label className="mb-2 block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Màu xe tăng
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setOnlineProfile((p) => ({ ...p, color: swatch }))}
                    className={`h-6 w-6 rounded-full border transition ${
                      onlineProfile.color.toLowerCase() === swatch.toLowerCase()
                        ? 'scale-115 border-slate-900 ring-2 ring-slate-900/20'
                        : 'border-slate-300 hover:scale-110'
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
                <label className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-slate-300 text-xs font-bold text-slate-500 hover:border-slate-900">
                  +
                  <input
                    type="color"
                    value={onlineProfile.color}
                    onChange={(e) =>
                      setOnlineProfile((p) => ({ ...p, color: e.target.value }))
                    }
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            {/* Personal 5-key bindings */}
            <div>
              <label className="mb-2 block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Phím điều khiển (click để đổi)
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {KEY_ACTIONS.map(({ key, label }) => {
                  const isListening = listeningKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setKeyError(null);
                        setListeningKey(isListening ? null : key);
                      }}
                      className={`flex flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition ${
                        isListening
                          ? 'animate-pulse border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400 hover:bg-white'
                      }`}
                    >
                      <span
                        className={`text-[9px] font-bold uppercase ${
                          isListening ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {label}
                      </span>
                      <span className="mt-0.5 text-[11px] font-black leading-tight">
                        {isListening ? '...' : formatKeyCode(onlineProfile.keys[key])}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mouse Control Mode Toggle */}
            <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <Mouse className="h-4 w-4 shrink-0 text-slate-700" />
                <div>
                  <div className="text-xs font-extrabold text-slate-800">
                    Điều khiển bằng chuột
                  </div>
                  <div className="text-[10px] leading-snug text-slate-500">
                    Di chuột xoay nòng · Chuột trái: Bắn · Chuột phải / W: Tiến · S / Chuột giữa: Lùi
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setOnlineProfile((p) => ({ ...p, mouseControl: !p.mouseControl }))
                }
                className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                  onlineProfile.mouseControl ? 'bg-blue-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                    onlineProfile.mouseControl ? 'left-5.5' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Right: Host / Join or Active Room Panel (7 cols) */}
        <section className="lg:col-span-7">
          {!isInRoom ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Create Room (Host) */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div>
                  <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
                    <Radio className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-black text-slate-900">
                    Tạo phòng (Host)
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Tạo phòng P2P mới với mã 5 ký tự. Bạn làm chủ phòng, chỉnh luật chơi và mời tối đa 5 người bạn (tối đa 6 người/phòng).
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onCreateRoom}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-3 text-sm font-black text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {roomState.status === 'creating' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Đang tạo phòng...
                    </>
                  ) : (
                    <>
                      <Wifi className="h-4 w-4" />
                      Tạo phòng mới
                    </>
                  )}
                </button>
              </div>

              {/* Join Room (Guest) */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div>
                  <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
                    <UserPlus className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-black text-slate-900">
                    Vào phòng (Join)
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Nhập mã phòng 5 ký tự do chủ phòng chia sẻ để kết nối trực tiếp qua WebRTC P2P.
                  </p>

                  <div className="mt-4">
                    <input
                      type="text"
                      maxLength={5}
                      value={joinCode}
                      onChange={(e) =>
                        setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && joinCode.length >= 4 && !isBusy) {
                          onJoinRoom(joinCode);
                        }
                      }}
                      placeholder="VD: AB12X"
                      className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 px-4 py-2.5 text-center font-mono text-lg font-black tracking-[0.25em] text-slate-900 uppercase outline-none focus:border-blue-600 focus:bg-white"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isBusy || joinCode.trim().length < 4}
                  onClick={() => onJoinRoom(joinCode)}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-black text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-45"
                >
                  {roomState.status === 'joining' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Đang kết nối...
                    </>
                  ) : (
                    'Vào phòng'
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* Active Online Room Lobby */
            <div className="rounded-2xl border-2 border-slate-900 bg-white p-5 shadow-sm">
              {/* Room Code Header */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    {isHost ? 'Phòng của bạn (Chủ phòng)' : 'Đã kết nối tới phòng'}
                  </div>
                  <div className="mt-1 flex items-center gap-2.5">
                    <span className="rounded-lg bg-slate-900 px-3.5 py-1 font-mono text-2xl font-black tracking-[0.2em] text-white">
                      {roomState.roomCode}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 transition hover:border-slate-900"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Đã copy!
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy mã phòng
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-600 transition hover:bg-red-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Rời phòng
                </button>
              </div>

              {/* Connected Players List */}
              <div className="mb-5">
                <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
                  <span>
                    Người chơi trong phòng ({roomState.players.length}/{MAX_ONLINE_PLAYERS})
                  </span>
                  <span className="text-emerald-600">WebRTC P2P Ready</span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {roomState.players.map((p) => {
                    const isMe = p.id === roomState.localId;
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <TankIcon color={p.color} size={24} className="shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 text-xs font-extrabold text-slate-900">
                              <span className="truncate">{p.name}</span>
                              {p.isHost && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-700">
                                  <Crown className="h-2.5 w-2.5" />
                                  Host
                                </span>
                              )}
                              {isMe && (
                                <span className="shrink-0 rounded bg-slate-200 px-1 py-0.5 text-[9px] font-bold text-slate-700">
                                  Bạn
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span className="ml-2 inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-emerald-600">
                          <span className="h-2 w-2 rounded-full bg-emerald-500" />
                          Online
                        </span>
                      </div>
                    );
                  })}

                  {/* Empty waiting slots */}
                  {Array.from({
                    length: Math.max(0, MAX_ONLINE_PLAYERS - roomState.players.length),
                  }).map((_, i) => (
                    <div
                      key={`empty-${i}`}
                      className="flex items-center justify-between rounded-xl border border-dashed border-slate-300 px-3 py-2 text-[11px] font-medium text-slate-400"
                    >
                      <span className="truncate">Chờ người chơi ({roomState.roomCode})...</span>
                      <span className="shrink-0">Trống</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Match Settings (Editable by Host, Read-only for Guest) */}
              <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="mb-2.5 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-700">
                  <Trophy className="h-3.5 w-3.5" />
                  Cài đặt trận đấu {!isHost && <span className="font-normal text-slate-400">(Chủ phòng thiết lập)</span>}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    {TARGET_SCORES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={!isHost}
                        onClick={() =>
                          onUpdateMatchConfig({
                            ...onlineMatchConfig,
                            targetScore: opt.value,
                          })
                        }
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                          onlineMatchConfig.targetScore === opt.value
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                        } disabled:cursor-default`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={!isHost}
                    onClick={() =>
                      onUpdateMatchConfig({
                        ...onlineMatchConfig,
                        itemsEnabled: !onlineMatchConfig.itemsEnabled,
                      })
                    }
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                      onlineMatchConfig.itemsEnabled
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                        : 'border-slate-300 bg-white text-slate-500'
                    } disabled:cursor-default`}
                  >
                    Item: {onlineMatchConfig.itemsEnabled ? 'BẬT' : 'TẮT'}
                  </button>
                </div>
              </div>

              {/* Start Game (Host) or Waiting Indicator (Guest) */}
              {isHost ? (
                <button
                  type="button"
                  disabled={roomState.players.length < 2}
                  onClick={onStartOnlineGame}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-3.5 text-sm font-black uppercase tracking-wider text-white shadow-md transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {roomState.players.length < 2
                    ? 'Cần ít nhất 2 người để bắt đầu'
                    : `Bắt đầu trận đấu (${roomState.players.length} người)`}
                </button>
              ) : (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 py-3 text-xs font-bold text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
                  Đang chờ chủ phòng bấm Bắt đầu trận đấu...
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
