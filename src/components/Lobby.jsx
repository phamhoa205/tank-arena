import React, { useEffect, useState } from 'react';
import {
  Play,
  Users,
  Trophy,
  Sparkles,
  Keyboard,
  AlertCircle,
  RotateCcw,
  Monitor,
  Globe,
  Mouse,
  Bot,
} from 'lucide-react';
import { TankIcon } from './TankIcon.jsx';
import { ItemIcon } from './ItemIcon.jsx';
import { OnlineLobby } from './OnlineLobby.jsx';
import { AiSoloLobby } from './AiSoloLobby.jsx';
import {
  COLOR_SWATCHES,
  INITIAL_PLAYERS,
  ITEM_TYPES,
  ITEMS_META,
  formatKeyCode,
  mouseButtonToCode,
} from '../engine/constants.js';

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

export function Lobby({
  lobbyTab,
  setLobbyTab,
  // Local state
  players,
  setPlayers,
  matchConfig,
  setMatchConfig,
  onStartLocalGame,
  // Online state
  onlineProfile,
  setOnlineProfile,
  onlineMatchConfig,
  onUpdateOnlineMatchConfig,
  roomState,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onStartOnlineGame,
  // AI Solo state
  aiBots,
  setAiBots,
  aiMatchConfig,
  setAiMatchConfig,
  onStartAiSolo,
}) {
  const [listening, setListening] = useState(null);
  const [keyError, setKeyError] = useState(null);

  const activeCount = players.filter((p) => p.enabled).length;

  useEffect(() => {
    if (!listening || lobbyTab !== 'local') return;

    const assignCode = (code) => {
      for (const p of players) {
        for (const [act, assignedCode] of Object.entries(p.keys)) {
          if (p.id === listening.playerId && act === listening.actionKey) continue;
          if (assignedCode === code) {
            const actLabel = KEY_ACTIONS.find((a) => a.key === act)?.label || act;
            setKeyError(
              `Nút "${formatKeyCode(code)}" đã được gán cho ${p.name} (${actLabel}). Vui lòng chọn phím/nút khác!`
            );
            return;
          }
        }
      }

      setPlayers((prev) =>
        prev.map((p) =>
          p.id === listening.playerId
            ? { ...p, keys: { ...p.keys, [listening.actionKey]: code } }
            : p
        )
      );
      setListening(null);
      setKeyError(null);
    };

    const handleKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape') {
        setListening(null);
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
  }, [listening, lobbyTab, players, setPlayers]);

  const handleTogglePlayer = (id) => {
    setPlayers((prev) => {
      const target = prev.find((p) => p.id === id);
      if (!target) return prev;
      const enabledNow = prev.filter((p) => p.enabled).length;
      if (target.enabled && enabledNow <= 2) return prev;
      return prev.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p));
    });
  };

  const handleQuickPlayerCount = (count) => {
    setPlayers((prev) =>
      prev.map((p, idx) => ({
        ...p,
        enabled: idx < count,
      }))
    );
  };

  const handleUpdatePlayer = (id, patch) => {
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleResetDefaults = () => {
    setPlayers(INITIAL_PLAYERS);
    setListening(null);
    setKeyError(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white px-6 py-4 shadow-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white font-black text-base shadow-sm">
              TA
            </div>
            <div>
              <h1 className="text-xl font-black tracking-tight text-slate-900">
                TANK ARENA
              </h1>
              <p className="text-xs font-medium text-slate-500">
                Đấu xe tăng đối kháng · Local 2–3 người & Online 2–6 người · 8 Item đặc biệt
              </p>
            </div>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setListening(null);
                setLobbyTab('local');
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold transition ${
                lobbyTab === 'local'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Monitor className="h-4 w-4" />
              Chơi chung 1 máy (Local)
            </button>
            <button
              type="button"
              onClick={() => {
                setListening(null);
                setLobbyTab('online');
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold transition ${
                lobbyTab === 'online'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe className="h-4 w-4" />
              Chơi Online (Tạo / Vào phòng)
              {roomState.status === 'connected' && (
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setListening(null);
                setLobbyTab('ai-solo');
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold transition ${
                lobbyTab === 'ai-solo'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Bot className="h-4 w-4" />
              AI Solo (Xem Bot đấu)
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        {lobbyTab === 'ai-solo' ? (
          <AiSoloLobby
            aiBots={aiBots}
            setAiBots={setAiBots}
            aiMatchConfig={aiMatchConfig}
            setAiMatchConfig={setAiMatchConfig}
            onStartAiSolo={onStartAiSolo}
          />
        ) : lobbyTab === 'online' ? (
          <OnlineLobby
            onlineProfile={onlineProfile}
            setOnlineProfile={setOnlineProfile}
            onlineMatchConfig={onlineMatchConfig}
            onUpdateMatchConfig={onUpdateOnlineMatchConfig}
            roomState={roomState}
            onCreateRoom={onCreateRoom}
            onJoinRoom={onJoinRoom}
            onLeaveRoom={onLeaveRoom}
            onStartOnlineGame={onStartOnlineGame}
          />
        ) : (
          <>
            {keyError && (
              <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{keyError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setKeyError(null)}
                  className="text-xs font-bold underline"
                >
                  Đóng
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Players Config (8 cols) */}
              <section className="space-y-4 lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-slate-600" />
                    <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                      Người chơi & Phím điều khiển
                    </h2>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => handleQuickPlayerCount(2)}
                        className={`rounded-md px-3 py-1 transition ${
                          activeCount === 2
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        2 Người
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickPlayerCount(3)}
                        className={`rounded-md px-3 py-1 transition ${
                          activeCount === 3
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        3 Người
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleResetDefaults}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900"
                      title="Khôi phục phím và màu mặc định"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Mặc định
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {players.map((p, index) => {
                    const canDisable = !p.enabled || activeCount > 2;
                    return (
                      <div
                        key={p.id}
                        className={`rounded-2xl border bg-white p-4 transition ${
                          p.enabled
                            ? 'border-slate-200 shadow-xs'
                            : 'border-dashed border-slate-300 opacity-60'
                        }`}
                      >
                        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleTogglePlayer(p.id)}
                              disabled={!canDisable}
                              className={`relative h-6 w-11 rounded-full transition ${
                                p.enabled ? 'bg-slate-900' : 'bg-slate-300'
                              } disabled:cursor-not-allowed disabled:opacity-50`}
                              title={
                                !canDisable
                                  ? 'Cần tối thiểu 2 người chơi'
                                  : p.enabled
                                  ? 'Tắt người chơi này'
                                  : 'Bật người chơi này'
                              }
                            >
                              <span
                                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                                  p.enabled ? 'left-5.5' : 'left-0.5'
                                }`}
                              />
                            </button>

                            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                              <TankIcon color={p.color} size={32} dead={!p.enabled} />
                            </div>

                            <div>
                              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                                Slot {index + 1}
                              </div>
                              <input
                                type="text"
                                value={p.name}
                                maxLength={18}
                                onChange={(e) => handleUpdatePlayer(p.id, { name: e.target.value })}
                                className="w-40 border-b border-transparent bg-transparent text-sm font-extrabold text-slate-900 outline-none focus:border-slate-900"
                              />
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {COLOR_SWATCHES.map((swatch) => (
                              <button
                                key={swatch}
                                type="button"
                                onClick={() => handleUpdatePlayer(p.id, { color: swatch })}
                                className={`h-5 w-5 rounded-full border transition ${
                                  p.color.toLowerCase() === swatch.toLowerCase()
                                    ? 'scale-115 border-slate-900 ring-2 ring-slate-900/20'
                                    : 'border-slate-300 hover:scale-110'
                                }`}
                                style={{ backgroundColor: swatch }}
                                title="Chọn màu xe"
                              />
                            ))}
                            <label
                              className="ml-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-slate-300 text-[10px] font-bold text-slate-500 hover:border-slate-900"
                              title="Màu tùy chọn"
                            >
                              +
                              <input
                                type="color"
                                value={p.color}
                                onChange={(e) => handleUpdatePlayer(p.id, { color: e.target.value })}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                          {KEY_ACTIONS.map(({ key, label }) => {
                            const isListening =
                              listening?.playerId === p.id && listening?.actionKey === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                disabled={!p.enabled}
                                onClick={() => {
                                  setKeyError(null);
                                  setListening(isListening ? null : { playerId: p.id, actionKey: key });
                                }}
                                className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition ${
                                  isListening
                                    ? 'animate-pulse border-slate-900 bg-slate-900 text-white'
                                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400 hover:bg-white'
                                } disabled:pointer-events-none`}
                              >
                                <span
                                  className={`text-[10px] font-bold uppercase tracking-wide ${
                                    isListening ? 'text-slate-300' : 'text-slate-500'
                                  }`}
                                >
                                  {label}
                                </span>
                                <span className="mt-0.5 text-xs font-black">
                                  {isListening ? 'Nhấn phím/chuột...' : formatKeyCode(p.keys[key])}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Mouse Control Mode toggle for Player 1 */}
                        {index === 0 && (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex items-center gap-2">
                              <Mouse className="h-4 w-4 text-slate-700" />
                              <div>
                                <div className="text-xs font-extrabold text-slate-800">
                                  Điều khiển bằng chuột
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  Di chuột xoay nòng · Chuột trái: Bắn · Chuột phải / W: Tiến · S / Chuột giữa: Lùi
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={!p.enabled}
                              onClick={() =>
                                handleUpdatePlayer(p.id, { mouseControl: !p.mouseControl })
                              }
                              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                                p.mouseControl ? 'bg-blue-600' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                                  p.mouseControl ? 'left-5.5' : 'left-0.5'
                                }`}
                              />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <p className="flex items-center gap-1.5 text-xs text-slate-500">
                  <Keyboard className="h-3.5 w-3.5" />
                  Mẹo: Nhấn vào từng ô phím để đổi phím bất kỳ (nhấn <kbd className="rounded border border-slate-300 bg-white px-1 font-mono text-[10px]">Esc</kbd> để hủy). Hệ thống tự động chặn trùng phím giữa các người chơi.
                </p>
              </section>

              {/* Match Settings (4 cols) */}
              <aside className="space-y-4 lg:col-span-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
                    <Trophy className="h-4 w-4 text-slate-700" />
                    <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                      Cài đặt trận đấu
                    </h2>
                  </div>

                  <div className="mb-5">
                    <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-slate-500">
                      Điểm chiến thắng
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {TARGET_SCORES.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setMatchConfig((c) => ({ ...c, targetScore: opt.value }))
                          }
                          className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                            matchConfig.targetScore === opt.value
                              ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mb-6 flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                    <div>
                      <div className="text-xs font-extrabold text-slate-800">
                        Hệ thống Item trên map
                      </div>
                      <div className="text-[11px] text-slate-500">
                        8 loại vũ khí & bổ trợ xuất hiện ngẫu nhiên
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setMatchConfig((c) => ({ ...c, itemsEnabled: !c.itemsEnabled }))
                      }
                      className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                        matchConfig.itemsEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                          matchConfig.itemsEnabled ? 'left-5.5' : 'left-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onStartLocalGame}
                    disabled={activeCount < 2}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-3.5 text-sm font-black uppercase tracking-wider text-white shadow-md transition hover:bg-slate-800 active:scale-[0.98] disabled:opacity-40"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Bắt đầu chơi ({activeCount} người)
                  </button>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
                  <div className="mb-1.5 font-extrabold uppercase tracking-wide text-slate-800">
                    Luật chơi nhanh
                  </div>
                  <ul className="space-y-1 leading-relaxed">
                    <li>• Đạn nảy tường vật lý, trúng 1 viên là hạ gục (có tự sát).</li>
                    <li>• Giữ tối đa <strong>1 vũ khí đặc biệt</strong> (ăn mới thay cũ).</li>
                    <li>• <strong>Khiên</strong> & <strong>Tăng tốc</strong> là bổ trợ, không ghi đè vũ khí.</li>
                    <li>• Dùng xong vũ khí đặc biệt sẽ tự về đạn thường.</li>
                  </ul>
                </div>
              </aside>
            </div>
          </>
        )}

        {/* Shared 8-Item Guide */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-slate-700" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
                Hướng dẫn 8 loại Item trên bản đồ
              </h2>
            </div>
            <span className="text-xs text-slate-500">
              Xuất hiện mỗi 5–7 giây · Tối đa 4 item cùng lúc
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {ITEM_TYPES.map((type) => {
              const item = ITEMS_META[type];
              return (
                <div
                  key={type}
                  className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 transition hover:border-slate-300"
                  style={{ backgroundColor: item.bg }}
                >
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-white shadow-2xs"
                    style={{ borderColor: item.color }}
                  >
                    <ItemIcon type={type} size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-extrabold text-slate-900">
                        {item.name}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase text-white"
                        style={{ backgroundColor: item.color }}
                      >
                        {item.kind === 'buff' ? 'Bổ trợ' : 'Vũ khí'}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-slate-600">
                      {item.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
