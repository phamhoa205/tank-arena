import React, { useState } from 'react';
import {
  Bot,
  Eye,
  Trophy,
  Sparkles,
  RotateCcw,
  Code2,
  Copy,
  Check,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { TankIcon } from './TankIcon.jsx';
import { COLOR_SWATCHES } from '../engine/constants.js';
import {
  CUSTOM_AI_PROMPT_TEMPLATE,
  CUSTOM_BOT_STARTER,
  compileCustomBot,
} from '../engine/botAI.js';

const BOT_PRESETS = [
  { name: 'Bot Đỏ', color: '#EF4444', difficulty: 'hard' },
  { name: 'Bot Xanh', color: '#3B82F6', difficulty: 'hard' },
  { name: 'Bot Lá', color: '#22C55E', difficulty: 'medium' },
  { name: 'Bot Vàng', color: '#F59E0B', difficulty: 'medium' },
  { name: 'Bot Tím', color: '#8B5CF6', difficulty: 'hard' },
  { name: 'Bot Hồng', color: '#EC4899', difficulty: 'easy' },
];

export const INITIAL_AI_BOTS = BOT_PRESETS.map((b, i) => ({
  id: `ai-${i + 1}`,
  name: b.name,
  color: b.color,
  difficulty: b.difficulty,
  customCode: CUSTOM_BOT_STARTER,
  enabled: i < 4, // Default 4 bots active
}));

const DIFFICULTIES = [
  { id: 'easy', label: 'Dễ', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { id: 'medium', label: 'Trung bình', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { id: 'hard', label: 'Khó', activeClass: 'bg-rose-600 text-white border-rose-600' },
  { id: 'custom', label: 'Custom AI', activeClass: 'bg-violet-600 text-white border-violet-600' },
];

const TARGET_SCORES = [
  { value: 5, label: '5 điểm' },
  { value: 10, label: '10 điểm' },
  { value: 15, label: '15 điểm' },
  { value: 0, label: 'Vô hạn ∞' },
];

export function AiSoloLobby({
  aiBots,
  setAiBots,
  aiMatchConfig,
  setAiMatchConfig,
  onStartAiSolo,
}) {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const activeCount = aiBots.filter((b) => b.enabled).length;

  const handleSetBotCount = (count) => {
    setAiBots((prev) =>
      prev.map((b, idx) => ({
        ...b,
        enabled: idx < count,
      }))
    );
  };

  const handleUpdateBot = (id, patch) => {
    setAiBots((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const handleSetAllDifficulty = (difficulty) => {
    setAiBots((prev) => prev.map((b) => ({ ...b, difficulty })));
  };

  const handleResetDefaults = () => {
    setAiBots(INITIAL_AI_BOTS);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(CUSTOM_AI_PROMPT_TEMPLATE);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2200);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = CUSTOM_AI_PROMPT_TEMPLATE;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2200);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Bot Roster (8 cols) */}
      <section className="space-y-4 lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
              Đội hình Bot AI ({activeCount} Bot)
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-700 transition hover:border-violet-600 hover:bg-violet-100"
              title="Copy prompt chuẩn mô tả cấu trúc state & getAction(state)"
            >
              {copiedPrompt ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Đã copy Prompt mẫu!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Prompt mẫu
                </>
              )}
            </button>

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-bold">
              <span className="px-2 text-[11px] text-slate-400">Số Bot:</span>
              {[2, 3, 4, 5, 6].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => handleSetBotCount(cnt)}
                  className={`rounded-md px-2.5 py-1 transition ${
                    activeCount === cnt
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900"
              title="Khôi phục đội hình mặc định"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Mặc định
            </button>
          </div>
        </div>

        {/* Quick set all difficulty */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
          <span className="font-bold text-slate-600">Đặt nhanh độ khó cho tất cả Bot:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {DIFFICULTIES.slice(0, 3).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => handleSetAllDifficulty(d.id)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-700 transition hover:border-slate-900 hover:bg-slate-900 hover:text-white"
              >
                Tất cả {d.label}
              </button>
            ))}
          </div>
        </div>

        {/* Bot Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {aiBots.map((bot, idx) => {
            if (!bot.enabled) return null;
            const isCustom = bot.difficulty === 'custom';
            const check = isCustom ? compileCustomBot(bot.customCode || '') : null;

            return (
              <div
                key={bot.id}
                className={`rounded-2xl border bg-white p-4 shadow-xs transition ${
                  isCustom
                    ? 'border-violet-300 ring-1 ring-violet-200 sm:col-span-2'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                      <TankIcon color={bot.color} size={28} />
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        AI #{idx + 1}
                      </div>
                      <input
                        type="text"
                        maxLength={18}
                        value={bot.name}
                        onChange={(e) => handleUpdateBot(bot.id, { name: e.target.value })}
                        className="w-32 border-b border-transparent bg-transparent text-sm font-extrabold text-slate-900 outline-none focus:border-slate-900"
                      />
                    </div>
                  </div>

                  {/* Color swatches */}
                  <div className="flex items-center gap-1">
                    {COLOR_SWATCHES.slice(0, 6).map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => handleUpdateBot(bot.id, { color: swatch })}
                        className={`h-4 w-4 rounded-full border transition ${
                          bot.color.toLowerCase() === swatch.toLowerCase()
                            ? 'scale-115 border-slate-900 ring-2 ring-slate-900/20'
                            : 'border-slate-300 hover:scale-110'
                        }`}
                        style={{ backgroundColor: swatch }}
                      />
                    ))}
                  </div>
                </div>

                {/* Difficulty selector (4 options including Custom AI) */}
                <div className="grid grid-cols-4 gap-1.5">
                  {DIFFICULTIES.map((d) => {
                    const active = bot.difficulty === d.id;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => handleUpdateBot(bot.id, { difficulty: d.id })}
                        className={`rounded-lg border py-1.5 text-[11px] font-extrabold transition ${
                          active
                            ? d.activeClass
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-400'
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>

                {/* Custom AI Code Editor */}
                {isCustom && (
                  <div className="mt-3 space-y-2 border-t border-violet-100 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                        <Code2 className="h-3.5 w-3.5 text-violet-600" />
                        Dán code JavaScript định nghĩa <code className="rounded bg-slate-100 px-1">getAction(state)</code>
                      </span>

                      {check?.error ? (
                        <span className="inline-flex items-center gap-1 font-bold text-red-600">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {check.error}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Code hợp lệ
                        </span>
                      )}
                    </div>

                    <textarea
                      value={bot.customCode ?? ''}
                      onChange={(e) => handleUpdateBot(bot.id, { customCode: e.target.value })}
                      spellCheck={false}
                      rows={8}
                      placeholder="function getAction(state) { ... }"
                      className="w-full rounded-xl border border-slate-300 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 outline-none focus:border-violet-600"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Right: Spectator Match Settings (4 cols) */}
      <aside className="space-y-4 lg:col-span-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
            <Trophy className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800">
              Cài đặt trận AI Solo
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
                    setAiMatchConfig((c) => ({ ...c, targetScore: opt.value }))
                  }
                  className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                    aiMatchConfig.targetScore === opt.value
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
                Bot tự tìm & tranh giành Railgun, Khiên, Bom...
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setAiMatchConfig((c) => ({ ...c, itemsEnabled: !c.itemsEnabled }))
              }
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                aiMatchConfig.itemsEnabled ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                  aiMatchConfig.itemsEnabled ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            onClick={onStartAiSolo}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-3.5 text-sm font-black uppercase tracking-wider text-white shadow-md transition hover:bg-slate-800 active:scale-[0.98]"
          >
            <Eye className="h-4 w-4" />
            Bắt đầu xem ({activeCount} Bot)
          </button>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          <div className="mb-1.5 flex items-center gap-1.5 font-extrabold uppercase tracking-wide text-slate-800">
            <Sparkles className="h-3.5 w-3.5 text-slate-700" />
            4 chế độ AI
          </div>
          <ul className="space-y-1.5 leading-relaxed">
            <li>• <strong className="text-emerald-700">Dễ</strong>: Phản xạ chậm hơn, ít né đạn, chỉ bắn thẳng.</li>
            <li>• <strong className="text-amber-600">Trung bình</strong>: Tìm đường BFS nhặt Item, né đạn mượt, bắn thẳng chuẩn.</li>
            <li>• <strong className="text-rose-600">Khó</strong>: Dự đoán quỹ đạo đạn nảy tường, né khóa hướng 240ms, bắn nảy tường 1 nhịp.</li>
            <li>• <strong className="text-violet-700">Custom AI</strong>: Dán code <code className="rounded bg-slate-100 px-1">getAction(state)</code> tự viết (chạy sandbox an toàn).</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
