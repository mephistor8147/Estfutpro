import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Flame,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CompetitionFlag } from './CompetitionFlag.tsx';
import { TeamCrest } from './TeamCrest.tsx';
import {
  buildSuperCombinedWhatsappText,
  generateSuperCombinedTipPng,
  type SuperCombinedImagePayload,
} from '../lib/shareMultipleImage.ts';
import { buildSuperMultiComboCards } from '../lib/superComboBuilder.ts';
import type {
  SuperCombinedLeg,
  SuperCombinedTip,
  SuperMultiComboCard,
  SuperSameGameCombo,
} from '../types/football.ts';

export type SuperTipViewMode = 'multi' | 'same-game' | 'same-game-multi';

export interface SaveSuperCombinedPayload {
  mode: SuperTipViewMode;
  signature: string;
  title: string;
  leagueSlug: string;
  legs: SuperCombinedLeg[];
  combinedProbabilityPct: number;
  fairOddEstimate: number;
  isTodaySlate: boolean;
}

interface SuperCombinedTipCardProps {
  tip: SuperCombinedTip | null;
  isLoading: boolean;
  error: string | null;
  savedSignatures: Set<string>;
  isCalibratingAi?: boolean;
  aiError?: string | null;
  canUseHistory?: boolean;
  onCalibrateAi?: () => void;
  onRefresh: () => void;
  onOpenTipsMenu: () => void;
  onOpenHistory: () => void;
  onSelectLeg: (leg: SuperCombinedLeg) => void;
  onSaveToHistory: (payload: SaveSuperCombinedPayload) => void;
}

function formatCardMeta(competition?: string, rawDateLabel?: string): {
  competition: string;
  dateLabel: string;
  isLive: boolean;
} {
  const cleanComp = (competition || '').replace(/\s*·\s*/g, ' - ').trim();
  const cleanDate = (rawDateLabel || '').trim();
  const isLive = cleanDate.toLowerCase().startsWith('ao vivo');
  const formattedDate = cleanDate.replace(/\s*·\s*/g, ', ');
  return {
    competition: cleanComp,
    dateLabel: formattedDate || 'Agendado',
    isLive,
  };
}

export const SuperCombinedTipCard: React.FC<SuperCombinedTipCardProps> = ({
  tip,
  isLoading,
  error,
  savedSignatures,
  isCalibratingAi = false,
  aiError = null,
  canUseHistory = false,
  onCalibrateAi,
  onRefresh,
  onOpenTipsMenu,
  onOpenHistory,
  onSelectLeg,
  onSaveToHistory,
}) => {
  const [viewMode, setViewMode] = useState<SuperTipViewMode>('multi');
  const [selectedMatchIdx, setSelectedMatchIdx] = useState(0);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [generatedPreview, setGeneratedPreview] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [expandedComboIds, setExpandedComboIds] = useState<Set<string>>(
    () => new Set()
  );

  const safeMatchIdx = useMemo(() => {
    if (!tip || tip.sameGameCombos.length === 0) return 0;
    return Math.min(selectedMatchIdx, tip.sameGameCombos.length - 1);
  }, [tip, selectedMatchIdx]);

  const activeSameGame: SuperSameGameCombo | null =
    tip?.sameGameCombos?.[safeMatchIdx] ?? null;

  useEffect(() => {
    setGeneratedPreview(null);
    setShareFeedback(null);
    setCopiedText(false);
  }, [tip, viewMode, safeMatchIdx]);

  useEffect(() => {
    setExpandedComboIds(new Set());
  }, [tip]);

  const comboCards = useMemo<SuperMultiComboCard[]>(() => {
    if (!tip) return [];
    if (tip.multiComboCards && tip.multiComboCards.length >= 5) {
      return tip.multiComboCards;
    }
    const generated = buildSuperMultiComboCards(
      tip.multiMatchLegs,
      tip.sameGameCombos
    );
    if (tip.multiComboCards && tip.multiComboCards.length > generated.length) {
      return tip.multiComboCards;
    }
    return generated;
  }, [tip]);

  const toggleComboExpanded = (comboId: string) => {
    setExpandedComboIds((prev) => {
      const next = new Set(prev);
      if (next.has(comboId)) {
        next.delete(comboId);
      } else {
        next.add(comboId);
      }
      return next;
    });
  };

  const buildComboSignature = (card: SuperMultiComboCard) =>
    `super-multi::${card.legs
      .map((l) => `${l.homeTeam}|${l.awayTeam}|${l.marketLabel}`)
      .join('||')}`;

  const updatedTime = tip?.updatedAt
    ? new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(tip.updatedAt))
    : null;

  const hasSameGame = Boolean(tip && tip.sameGameCombos.length > 0);
  const hasSameGameMulti = Boolean(tip && tip.sameGameCombos.length >= 2);
  const hasMulti = Boolean(tip && tip.multiMatchLegs.length > 0);
  const effectiveMode: SuperTipViewMode = useMemo(() => {
    if (viewMode === 'same-game-multi') {
      if (hasSameGameMulti) return 'same-game-multi';
      if (hasSameGame) return 'same-game';
      return 'multi';
    }
    if (viewMode === 'same-game' && !hasSameGame && hasMulti) {
      return 'multi';
    }
    return viewMode;
  }, [viewMode, hasSameGame, hasSameGameMulti, hasMulti]);

  const sameGameMultiMetrics = useMemo(() => {
    if (!tip || tip.sameGameCombos.length === 0) return null;
    const combos = tip.sameGameCombos;
    const allPicks = combos.flatMap((c) => c.picks);
    const combinedProduct = combos.reduce(
      (acc, c) => acc * (c.combinedProbabilityPct / 100),
      1
    );
    const rawCombinedPct = combinedProduct * 100;
    const combinedPct =
      rawCombinedPct >= 1
        ? Math.round(rawCombinedPct)
        : Math.max(0.1, Number(rawCombinedPct.toFixed(1)));
    const avgPct =
      allPicks.length > 0
        ? Math.round(
            allPicks.reduce((acc, p) => acc + p.probabilityPct, 0) / allPicks.length
          )
        : 0;
    const fairOdd = Number((1 / Math.max(0.0001, combinedProduct)).toFixed(2));
    return {
      combos,
      allPicks,
      combinedPct,
      avgPct,
      fairOdd,
    };
  }, [tip]);

  const activePayload = useMemo<SaveSuperCombinedPayload | null>(() => {
    if (!tip) return null;
    if (effectiveMode === 'same-game-multi' && sameGameMultiMetrics && sameGameMultiMetrics.combos.length >= 2) {
      const { combos, allPicks, combinedPct, fairOdd } = sameGameMultiMetrics;
      const signature = `super-sg-multi::${combos
        .map((c) => `${c.homeTeam}|${c.awayTeam}|${c.picks.map((p) => p.marketLabel).join('|')}`)
        .join('||')}`;
      return {
        mode: 'same-game-multi',
        signature,
        title: `Múltipla Mesmo Jogo (${combos.length} jogos · ${allPicks.length} mercados)`,
        leagueSlug: 'world',
        legs: allPicks,
        combinedProbabilityPct: combinedPct,
        fairOddEstimate: fairOdd,
        isTodaySlate: tip.isTodaySlate,
      };
    }

    if (effectiveMode === 'same-game' && activeSameGame) {
      const signature = `super-sg::${activeSameGame.homeTeam}|${activeSameGame.awayTeam}|${activeSameGame.picks
        .map((p) => p.marketLabel)
        .join('|')}`;
      return {
        mode: 'same-game',
        signature,
        title: `Super Combinada · ${activeSameGame.homeTeam} × ${activeSameGame.awayTeam}`,
        leagueSlug: activeSameGame.leagueSlug,
        legs: activeSameGame.picks,
        combinedProbabilityPct: activeSameGame.combinedProbabilityPct,
        fairOddEstimate: activeSameGame.fairOddEstimate,
        isTodaySlate: tip.isTodaySlate,
      };
    }

    if (tip.multiMatchLegs.length === 0) return null;
    const signature = `super-multi::${tip.multiMatchLegs
      .map((l) => `${l.homeTeam}|${l.awayTeam}|${l.marketLabel}`)
      .join('||')}`;
    return {
      mode: 'multi',
      signature,
      title: `Super Dica Combinada (${tip.multiMatchLegs.length} mercados)`,
      leagueSlug: 'world',
      legs: tip.multiMatchLegs,
      combinedProbabilityPct: tip.multiMatchCombinedPct,
      fairOddEstimate: tip.multiMatchFairOdd,
      isTodaySlate: tip.isTodaySlate,
    };
  }, [tip, effectiveMode, activeSameGame, sameGameMultiMetrics]);

  const isCurrentSaved = activePayload
    ? savedSignatures.has(activePayload.signature)
    : false;

  const summaryStats = useMemo(() => {
    if (!tip) return null;
    if (effectiveMode === 'same-game-multi' && sameGameMultiMetrics && sameGameMultiMetrics.combos.length >= 2) {
      return {
        combinedPct: sameGameMultiMetrics.combinedPct,
        avgPct: sameGameMultiMetrics.avgPct,
        fairOdd: sameGameMultiMetrics.fairOdd,
        count: sameGameMultiMetrics.allPicks.length,
        marketsLabel: `${sameGameMultiMetrics.combos.length} jogos · ${sameGameMultiMetrics.allPicks.length} mercados`,
      };
    }
    if (effectiveMode === 'same-game' && activeSameGame) {
      return {
        combinedPct: activeSameGame.combinedProbabilityPct,
        avgPct: activeSameGame.avgLegProbabilityPct,
        fairOdd: activeSameGame.fairOddEstimate,
        count: activeSameGame.picks.length,
        marketsLabel: `${activeSameGame.picks.length} mercados no jogo`,
      };
    }
    return {
      combinedPct: tip.multiMatchCombinedPct,
      avgPct: tip.multiMatchAvgPct,
      fairOdd: tip.multiMatchFairOdd,
      count: tip.multiMatchLegs.length,
      marketsLabel: `${tip.multiMatchLegs.length} mercados combinados`,
    };
  }, [tip, effectiveMode, activeSameGame, sameGameMultiMetrics]);

  const shareImagePayload = useMemo<SuperCombinedImagePayload | null>(() => {
    if (!tip) return null;
    if (effectiveMode === 'same-game-multi' && sameGameMultiMetrics && sameGameMultiMetrics.combos.length >= 2) {
      return {
        mode: 'same-game-multi',
        scopeLabel: tip.scopeLabel,
        updatedAt: tip.updatedAt,
        legs: sameGameMultiMetrics.allPicks,
        sameGame: null,
        sameGameCombos: sameGameMultiMetrics.combos,
        combinedProbabilityPct: sameGameMultiMetrics.combinedPct,
        avgProbabilityPct: sameGameMultiMetrics.avgPct,
        fairOddEstimate: sameGameMultiMetrics.fairOdd,
      };
    }
    if (effectiveMode === 'same-game' && activeSameGame) {
      return {
        mode: 'same-game',
        scopeLabel: tip.scopeLabel,
        updatedAt: tip.updatedAt,
        legs: activeSameGame.picks,
        sameGame: activeSameGame,
        combinedProbabilityPct: activeSameGame.combinedProbabilityPct,
        avgProbabilityPct: activeSameGame.avgLegProbabilityPct,
        fairOddEstimate: activeSameGame.fairOddEstimate,
      };
    }
    if (tip.multiMatchLegs.length === 0) return null;
    return {
      mode: 'multi',
      scopeLabel: tip.scopeLabel,
      updatedAt: tip.updatedAt,
      legs: tip.multiMatchLegs,
      sameGame: null,
      combinedProbabilityPct: tip.multiMatchCombinedPct,
      avgProbabilityPct: tip.multiMatchAvgPct,
      fairOddEstimate: tip.multiMatchFairOdd,
    };
  }, [tip, effectiveMode, activeSameGame, sameGameMultiMetrics]);

  const whatsappHref = useMemo(() => {
    if (!shareImagePayload) return '#';
    const text = buildSuperCombinedWhatsappText(shareImagePayload);
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }, [shareImagePayload]);

  const triggerPngDownload = (dataUrl: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleShareWhatsapp = async () => {
    if (!shareImagePayload) return;
    setIsGeneratingImage(true);
    setShareFeedback(null);
    try {
      const { blob, dataUrl, fileName } = await generateSuperCombinedTipPng(
        shareImagePayload
      );
      setGeneratedPreview({ dataUrl, fileName });

      const summaryText = buildSuperCombinedWhatsappText(shareImagePayload);
      const imageFile = new File([blob], fileName, { type: 'image/png' });

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [imageFile] })
      ) {
        try {
          await navigator.share({
            title: 'Super Dica Combinada · CampoStats',
            text: summaryText,
            files: [imageFile],
          });
          setShareFeedback('Imagem pronta e compartilhada no WhatsApp.');
          return;
        } catch (shareErr: any) {
          if (shareErr?.name === 'AbortError') {
            return;
          }
          // Fall through to PNG download + WhatsApp link fallback
        }
      }

      triggerPngDownload(dataUrl, fileName);
      setShareFeedback(
        'Imagem PNG baixada! Anexe a imagem no WhatsApp ou abra o envio com o resumo abaixo.'
      );
    } catch {
      setShareFeedback('Não foi possível gerar a imagem para compartilhamento agora.');
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleCopyWhatsappText = async () => {
    if (!shareImagePayload || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(
        buildSuperCombinedWhatsappText(shareImagePayload)
      );
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section
      aria-label="Super dica combinada"
      className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs mb-5 overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-8 h-8 sm:w-9 sm:h-9 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <h2 className="font-display text-[40px] sm:text-[48px] font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.06] text-balance break-words">
              Super dica combinada
            </h2>
          </div>

          {updatedTime && (
            <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
              Atualizado {updatedTime}
            </p>
          )}
        </div>

        {/* Interactive Mode Select Menu & Icon-Only Actions */}
        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
          {(hasSameGame || hasSameGameMulti) && hasMulti && (
            <div className="relative flex-1 sm:flex-initial min-w-0">
              <select
                aria-label="Formato da super dica combinada"
                value={effectiveMode}
                onChange={(e) => setViewMode(e.target.value as SuperTipViewMode)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[42px] pl-3.5 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 text-sm font-semibold text-slate-800 dark:text-slate-100 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-600/40"
              >
                <option value="multi">Multi-jogos</option>
                <option value="same-game">Mesmo jogo</option>
                {hasSameGameMulti && (
                  <option value="same-game-multi">Multi + Vários</option>
                )}
              </select>
              <ChevronDown
                className="w-4 h-4 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {onCalibrateAi && tip && (hasMulti || hasSameGame) && (
              <button
                type="button"
                onClick={onCalibrateAi}
                disabled={isLoading || isCalibratingAi}
                aria-label={
                  isCalibratingAi
                    ? 'Calibrando com IA'
                    : tip.aiEnhanced
                      ? 'Recalibrar com IA'
                      : 'Calibrar com IA'
                }
                title={
                  isCalibratingAi
                    ? 'Calibrando com IA...'
                    : tip.aiEnhanced
                      ? 'Recalibrar com IA'
                      : 'Calibrar com IA'
                }
                className={`min-h-[44px] min-w-[44px] sm:min-h-[42px] sm:min-w-[42px] p-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-60 ${
                  tip.aiEnhanced
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/70'
                    : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                }`}
              >
                {isCalibratingAi ? (
                  <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                ) : (
                  <Cpu className="w-5 h-5 shrink-0" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading || isCalibratingAi}
              aria-label="Atualizar dados da Super Dica Combinada"
              title="Atualizar dados da Super Dica Combinada"
              className="min-h-[44px] min-w-[44px] sm:min-h-[42px] sm:min-w-[42px] p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-60"
            >
              <RefreshCw
                className={`w-5 h-5 shrink-0 ${isLoading ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Loading State */}
      {isLoading && !tip ? (
        <div className="px-4 sm:px-5 pb-5 space-y-3">
          <div className="py-3 grid grid-cols-2 sm:grid-cols-4 gap-3 animate-pulse">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="space-y-1.5">
                <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-6 w-16 rounded bg-slate-200 dark:bg-slate-700" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 animate-pulse">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3"
              >
                <div className="h-3 w-36 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-52 rounded bg-slate-200 dark:bg-slate-700" />
                <div className="flex items-center justify-between gap-3 pt-2">
                  <div className="h-4 w-36 rounded bg-emerald-200/60 dark:bg-emerald-900/40" />
                  <div className="h-4 w-24 rounded bg-slate-200 dark:bg-slate-700" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : error || !tip || (!hasMulti && !hasSameGame) ? (
        <div className="px-4 sm:px-5 pb-5">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {error ||
                'Nenhum confronto futuro qualificado disponível na base esportiva neste momento.'}
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onRefresh}
                className="w-full sm:w-auto min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <RefreshCw className="w-4 h-4 shrink-0" />
                <span>Tentar novamente</span>
              </button>
              <button
                type="button"
                onClick={onOpenTipsMenu}
                className="w-full sm:w-auto min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Flame className="w-4 h-4 shrink-0" />
                <span>Abrir Dicas quentes</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Compact Hairline KPI Summary Strip (Single Elevation, Zero Pills) */}
          {summaryStats && (
            <div className="px-4 sm:px-5 py-3 sm:py-3.5 bg-slate-50/70 dark:bg-slate-950/40 border-y border-slate-100 dark:border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              <div className="min-w-0 flex flex-col gap-0.5">
                <div className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400">
                  Margem combinada
                </div>
                <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 leading-tight">
                  {summaryStats.combinedPct}%
                </div>
              </div>

              <div className="min-w-0 flex flex-col gap-0.5">
                <div className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400">
                  Média de acerto
                </div>
                <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 leading-tight">
                  {summaryStats.avgPct}%
                </div>
              </div>

              <div className="min-w-0 flex flex-col gap-0.5">
                <div className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400">
                  Odd justa
                </div>
                <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 leading-tight">
                  {summaryStats.fairOdd.toFixed(2)}x
                </div>
              </div>

              <div className="min-w-0 flex flex-col gap-0.5">
                <div className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400">
                  Composição
                </div>
                <div className="text-[15px] sm:text-base font-semibold text-slate-800 dark:text-slate-200 leading-tight tabular-nums break-words">
                  {effectiveMode === 'multi' && comboCards.length > 0
                    ? `${comboCards.length} dicas · 4 jogos`
                    : summaryStats.marketsLabel}
                </div>
              </div>
            </div>
          )}

          {/* AI Championship Context Calibration Strip */}
          {(isCalibratingAi || aiError || tip.aiEnhanced) && (
            <div className="px-3.5 sm:px-5 pt-4">
              <div
                className={`rounded-xl border px-4 py-3.5 text-sm ${
                  aiError
                    ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                    : 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/30 text-slate-700 dark:text-slate-200'
                }`}
              >
                {isCalibratingAi ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Loader2 className="w-5 h-5 animate-spin text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span className="font-medium leading-snug">
                      IA consultando tabela atual, desfalques e contexto dos campeonatos para reduzir riscos...
                    </span>
                  </div>
                ) : aiError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <span className="min-w-0 break-words leading-snug">{aiError}</span>
                    {onCalibrateAi && (
                      <button
                        type="button"
                        onClick={onCalibrateAi}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-sm font-semibold text-amber-900 dark:text-amber-100 hover:bg-amber-100/60 dark:hover:bg-amber-950/60 whitespace-nowrap shrink-0"
                      >
                        Tentar calibrar com IA
                      </button>
                    )}
                  </div>
                ) : tip.aiEnhanced ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
                      <Cpu className="w-4 h-4 shrink-0" />
                      <span>Calibração IA · Situação atual dos campeonatos</span>
                    </div>
                    {tip.aiSummary && (
                      <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                        {tip.aiSummary}
                      </p>
                    )}
                    {tip.aiSources && tip.aiSources.length > 0 && (
                      <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium">Fontes consultadas:</span>
                        {tip.aiSources.slice(0, 4).map((src, sIdx) => (
                          <a
                            key={`${src.uri}-${sIdx}`}
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline truncate max-w-[240px]"
                          >
                            <span className="truncate">{src.title}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* MODE 1: MULTI-MATCH SUPER COMBINADAS (>4 dicas de 4 composições em cards ocultos/colapsáveis) */}
          {effectiveMode === 'multi' && (
            <div className="p-2.5 sm:p-4 bg-slate-100/70 dark:bg-slate-950/60 space-y-2.5">
              {comboCards.map((card, cardIdx) => {
                const isExpanded = expandedComboIds.has(card.id);
                const sig = buildComboSignature(card);
                const isCardSaved = savedSignatures.has(sig);
                const oddFormula = card.legs
                  .map((l) => l.fairOdd.toFixed(2))
                  .join(' × ');
                const uniqueComps = Array.from(
                  new Map(
                    card.legs.map((l) => [
                      l.leagueSlug || l.competition,
                      { leagueSlug: l.leagueSlug, competition: l.competition },
                    ])
                  ).values()
                );

                return (
                  <div
                    key={card.id}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden transition-colors"
                  >
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleComboExpanded(card.id)}
                      className="w-full text-left px-3.5 sm:px-4 py-3.5 sm:py-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600/40"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1 space-y-2.5">
                          {/* Title + inline unboxed metadata */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:text-[15px]">
                            <span className="font-bold text-base sm:text-[17px] text-slate-900 dark:text-slate-100 leading-snug">
                              {cardIdx + 1}. {card.title}
                            </span>
                            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                              {card.legs.length} {card.legs.length === 1 ? 'jogo' : 'jogos'}
                            </span>
                            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {card.combinedProbabilityPct}% acerto
                            </span>
                            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                              ·
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>Início {card.firstKickoffLabel}</span>
                            </span>
                          </div>

                          {/* Team Crests + Competition Flags + Odds Calculation */}
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
                            <div className="flex flex-wrap items-center gap-3 min-w-0">
                              {/* Grouped match team crests */}
                              <div className="flex items-center gap-2 flex-wrap">
                                {card.legs.map((leg, lIdx) => (
                                  <div
                                    key={`${card.id}-crest-${leg.eventId || lIdx}-${lIdx}`}
                                    title={`${leg.homeTeam} vs ${leg.awayTeam} (${leg.competition})`}
                                    className="flex items-center shrink-0"
                                  >
                                    <div className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center p-1 overflow-hidden shadow-2xs">
                                      <TeamCrest
                                        name={leg.homeTeam}
                                        shortCode={leg.homeShortCode}
                                        primaryColor={leg.homeColor || '#0F766E'}
                                        secondaryColor="#FFFFFF"
                                        logoUrl={leg.homeLogoUrl}
                                        size="fill"
                                      />
                                    </div>
                                    <div className="-ml-2.5 w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 flex items-center justify-center p-1 overflow-hidden shadow-2xs">
                                      <TeamCrest
                                        name={leg.awayTeam}
                                        shortCode={leg.awayShortCode}
                                        primaryColor={leg.awayColor || '#1D4ED8'}
                                        secondaryColor="#FFFFFF"
                                        logoUrl={leg.awayLogoUrl}
                                        size="fill"
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {/* Competition flags */}
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {uniqueComps.slice(0, 4).map((comp) => (
                                  <span
                                    key={comp.leagueSlug || comp.competition}
                                    title={comp.competition}
                                    className="inline-flex items-center shrink-0"
                                  >
                                    <CompetitionFlag
                                      leagueSlug={comp.leagueSlug}
                                      competition={comp.competition}
                                      size="lg"
                                    />
                                  </span>
                                ))}
                                <span className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 truncate max-w-full sm:max-w-[260px]">
                                  {uniqueComps.length === 1
                                    ? uniqueComps[0].competition
                                    : `${uniqueComps.length} competições`}
                                </span>
                              </div>
                            </div>

                            {/* Odds multiplication formula */}
                            <div className="font-mono tabular-nums text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-snug break-words sm:text-right shrink-0">
                              <span className="text-slate-500 dark:text-slate-400">
                                {oddFormula}
                              </span>
                              <span className="mx-1.5 text-slate-400 dark:text-slate-500">=</span>
                              <span className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                                {card.fairOdd.toFixed(2)}x
                              </span>
                            </div>
                          </div>
                        </div>

                        <ChevronDown
                          className={`w-5 h-5 text-slate-400 dark:text-slate-500 shrink-0 mt-1 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/55 dark:bg-slate-950/35 p-3 sm:p-4 space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {card.legs.map((leg, idx) => {
                            const meta = formatCardMeta(leg.competition, leg.dateLabel);
                            return (
                              <button
                                key={`${card.id}-${leg.eventId || idx}-${leg.category}-${leg.marketLabel}`}
                                type="button"
                                onClick={() => onSelectLeg(leg)}
                                aria-label={`${leg.competition}: ${leg.homeTeam} × ${leg.awayTeam} — ${leg.marketLabel}`}
                                className="w-full text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-400/80 dark:hover:border-emerald-700/80 overflow-hidden flex flex-col justify-between transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/40"
                              >
                                <div className="px-3.5 pt-3 pb-2.5 space-y-2.5 w-full">
                                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                                    <span className="inline-flex items-center gap-2 min-w-0">
                                      <CompetitionFlag
                                        leagueSlug={leg.leagueSlug}
                                        competition={leg.competition}
                                        size="lg"
                                      />
                                      <span className="text-xs font-semibold uppercase tracking-[0.04em] text-slate-500 dark:text-slate-400 truncate">
                                        {meta.competition}
                                      </span>
                                    </span>
                                    <span
                                      className={`inline-flex items-center gap-1.5 text-xs font-medium tabular-nums shrink-0 whitespace-nowrap ${
                                        meta.isLive
                                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {meta.isLive && (
                                        <span
                                          className="w-2 h-2 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span>{meta.dateLabel}</span>
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-3 min-w-0">
                                    <div className="flex items-center shrink-0">
                                      <div className="w-12 h-12 sm:w-11 sm:h-11 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center p-1 overflow-hidden shadow-2xs">
                                        <TeamCrest
                                          name={leg.homeTeam}
                                          shortCode={leg.homeShortCode}
                                          primaryColor={leg.homeColor || '#0F766E'}
                                          secondaryColor="#FFFFFF"
                                          logoUrl={leg.homeLogoUrl}
                                          size="fill"
                                        />
                                      </div>
                                      <div className="-ml-3 w-12 h-12 sm:w-11 sm:h-11 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 flex items-center justify-center p-1 overflow-hidden shadow-2xs">
                                        <TeamCrest
                                          name={leg.awayTeam}
                                          shortCode={leg.awayShortCode}
                                          primaryColor={leg.awayColor || '#1D4ED8'}
                                          secondaryColor="#FFFFFF"
                                          logoUrl={leg.awayLogoUrl}
                                          size="fill"
                                        />
                                      </div>
                                    </div>
                                    <div className="min-w-0 flex-1 text-[15px] sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                                      <span>{leg.homeTeam}</span>
                                      <span className="font-normal text-slate-400 dark:text-slate-500 mx-1.5">
                                        vs
                                      </span>
                                      <span>{leg.awayTeam}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="w-full bg-slate-50/70 dark:bg-slate-950/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/70">
                                  <div className="min-w-0">
                                    <div className="text-xs font-medium uppercase tracking-[0.04em] text-slate-500 dark:text-slate-400 leading-tight">
                                      {leg.categoryLabel || leg.category}
                                    </div>
                                    <div className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-slate-100 leading-snug mt-0.5">
                                      {leg.marketLabel}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-sm sm:text-[15px]">
                                    <span className="font-bold text-slate-900 dark:text-slate-100">
                                      @{leg.fairOdd.toFixed(2)}
                                    </span>
                                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                      ·
                                    </span>
                                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                      {leg.probabilityPct}%
                                    </span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                          <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-mono tabular-nums leading-snug break-words">
                            Média {card.avgProbabilityPct}% · Odd justa {card.fairOdd.toFixed(2)}x ({oddFormula})
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={`https://wa.me/?text=${encodeURIComponent(
                                buildSuperCombinedWhatsappText({
                                  mode: 'multi',
                                  scopeLabel: tip.scopeLabel,
                                  updatedAt: tip.updatedAt,
                                  legs: card.legs,
                                  sameGame: null,
                                  combinedProbabilityPct: card.combinedProbabilityPct,
                                  avgProbabilityPct: card.avgProbabilityPct,
                                  fairOddEstimate: card.fairOdd,
                                  whatsappHeaderTitle: `Super Dica Combinada · ${card.title}`,
                                })
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
                            >
                              <Share2 className="w-4 h-4 shrink-0" />
                              <span>WhatsApp</span>
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                onSaveToHistory({
                                  mode: 'multi',
                                  signature: sig,
                                  title: `${card.title} (${card.legs.length} jogos)`,
                                  leagueSlug: 'world',
                                  legs: card.legs,
                                  combinedProbabilityPct: card.combinedProbabilityPct,
                                  fairOddEstimate: card.fairOdd,
                                  isTodaySlate: tip.isTodaySlate,
                                })
                              }
                              className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                                isCardSaved
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                              }`}
                            >
                              {isCardSaved ? (
                                <>
                                  <BookmarkCheck className="w-4 h-4 shrink-0" />
                                  <span>Salva</span>
                                </>
                              ) : (
                                <>
                                  <Bookmark className="w-4 h-4 shrink-0" />
                                  <span>Salvar</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* MODE 2: SAME-GAME BET BUILDER ("CRIAR APOSTA" — EXACT JOINT POISSON) */}
          {effectiveMode === 'same-game' && activeSameGame && (() => {
            const meta = formatCardMeta(activeSameGame.competition, activeSameGame.dateLabel);
            return (
              <div className="p-3 sm:p-5 bg-slate-100/70 dark:bg-slate-950/60 space-y-3">
                {/* Top-3 Match Selector */}
                {tip.sameGameCombos.length > 1 && (
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                    {tip.sameGameCombos.map((combo, idx) => {
                      const active = idx === safeMatchIdx;
                      return (
                        <button
                          key={combo.eventId}
                          type="button"
                          onClick={() => setSelectedMatchIdx(idx)}
                          className={`min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 rounded-full border text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="w-7 h-7 shrink-0 flex items-center justify-center">
                            <TeamCrest
                              name={combo.homeTeam}
                              shortCode={combo.homeShortCode}
                              primaryColor={combo.homeColor || '#0F766E'}
                              secondaryColor="#FFFFFF"
                              logoUrl={combo.homeLogoUrl}
                              size="fill"
                            />
                          </div>
                          <span className="truncate max-w-[220px] sm:max-w-none">
                            {combo.homeTeam} vs {combo.awayTeam}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="rounded-[20px] border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_2px_10px_rgba(15,23,42,0.05)] dark:shadow-none overflow-hidden">
                  <div className="px-4 pt-4 pb-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <CompetitionFlag
                          leagueSlug={activeSameGame.leagueSlug}
                          competition={activeSameGame.competition}
                          size="lg"
                        />
                        <span className="text-xs font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400 truncate">
                          {meta.competition}
                        </span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium tabular-nums shrink-0 whitespace-nowrap ${
                          meta.isLive
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {meta.isLive && (
                          <span
                            className="w-2 h-2 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>{meta.dateLabel}</span>
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          activeSameGame.picks[0] && onSelectLeg(activeSameGame.picks[0])
                        }
                        className="flex-1 min-w-0 flex items-center gap-3.5 text-left hover:opacity-85 transition-opacity"
                      >
                        <div className="flex items-center shrink-0">
                          <div className="w-14 h-14 sm:w-13 sm:h-13 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shadow-[0_1px_4px_rgba(15,23,42,0.08)] flex items-center justify-center p-1.5 overflow-hidden">
                            <TeamCrest
                              name={activeSameGame.homeTeam}
                              shortCode={activeSameGame.homeShortCode}
                              primaryColor={activeSameGame.homeColor || '#0F766E'}
                              secondaryColor="#FFFFFF"
                              logoUrl={activeSameGame.homeLogoUrl}
                              size="fill"
                            />
                          </div>
                          <div className="-ml-3.5 w-14 h-14 sm:w-13 sm:h-13 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.08)] flex items-center justify-center p-1.5 overflow-hidden">
                            <TeamCrest
                              name={activeSameGame.awayTeam}
                              shortCode={activeSameGame.awayShortCode}
                              primaryColor={activeSameGame.awayColor || '#1D4ED8'}
                              secondaryColor="#FFFFFF"
                              logoUrl={activeSameGame.awayLogoUrl}
                              size="fill"
                            />
                          </div>
                        </div>

                        <div className="min-w-0 flex-1 text-base sm:text-lg leading-snug font-bold text-slate-900 dark:text-slate-100 break-words">
                          <span>{activeSameGame.homeTeam}</span>
                          <span className="font-normal text-slate-400 dark:text-slate-500 mx-1.5">
                            vs
                          </span>
                          <span>{activeSameGame.awayTeam}</span>
                        </div>
                      </button>

                      <div className="grid grid-cols-2 sm:flex sm:flex-col items-stretch gap-2 shrink-0 w-full sm:w-[116px]">
                        <div className="min-h-[38px] px-3 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-2 tabular-nums">
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            Odd
                          </span>
                          <span className="font-mono text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                            {activeSameGame.fairOddEstimate.toFixed(2)}
                          </span>
                        </div>
                        <div className="min-h-[38px] px-3 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-between gap-2 tabular-nums">
                          <span className="text-xs font-semibold text-emerald-700/90 dark:text-emerald-400/90">
                            Prob.
                          </span>
                          <span className="font-mono text-sm sm:text-base font-bold text-emerald-700 dark:text-emerald-400">
                            {activeSameGame.combinedProbabilityPct}%
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Tips list connected with vertical dot-and-line style */}
                  <div className="bg-slate-50/60 dark:bg-slate-950/30 px-4 py-3.5">
                    {activeSameGame.picks.map((pick, idx) => {
                      const isFirst = idx === 0;
                      const isLast = idx === activeSameGame.picks.length - 1;
                      return (
                        <div
                          key={`${pick.category}-${pick.marketLabel}-${idx}`}
                          className={`relative flex items-start gap-3 ${isLast ? '' : 'pb-3.5'}`}
                        >
                          <div className="relative flex flex-col items-center self-stretch w-3.5 shrink-0">
                            {!isFirst && (
                              <span
                                className="absolute top-0 h-[11px] w-[1.5px] bg-slate-800/80 dark:bg-slate-300/60"
                                aria-hidden="true"
                              />
                            )}
                            <span
                              className="relative z-10 mt-[6px] w-3 h-3 rounded-full bg-slate-900 dark:bg-slate-100 shrink-0"
                              aria-hidden="true"
                            />
                            {!isLast && (
                              <span
                                className="absolute top-[18px] bottom-0 w-[1.5px] bg-slate-800/80 dark:bg-slate-300/60"
                                aria-hidden="true"
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                            <div className="min-w-0">
                              <div className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                {pick.categoryLabel || pick.category}
                              </div>
                              <div className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-snug mt-0.5">
                                {pick.marketLabel}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-sm sm:text-[15px] pt-0.5">
                              <span className="font-bold text-slate-800 dark:text-slate-200">
                                @{pick.fairOdd.toFixed(2)}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                {pick.probabilityPct}%
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* MODE 3: MÚLTIPLA NO MESMO JOGO COM VÁRIOS JOGOS */}
          {effectiveMode === 'same-game-multi' && sameGameMultiMetrics && (
            <div className="p-3 sm:p-5 bg-slate-100/70 dark:bg-slate-950/60">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {sameGameMultiMetrics.combos.map((combo) => {
                  const meta = formatCardMeta(combo.competition, combo.dateLabel);
                  return (
                    <div
                      key={combo.eventId}
                      className="rounded-[20px] border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_2px_10px_rgba(15,23,42,0.05)] dark:shadow-none overflow-hidden flex flex-col justify-between"
                    >
                      <div className="px-4 pt-4 pb-4 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <CompetitionFlag
                              leagueSlug={combo.leagueSlug}
                              competition={combo.competition}
                              size="lg"
                            />
                            <span className="text-xs font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400 truncate">
                              {meta.competition}
                            </span>
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium tabular-nums shrink-0 whitespace-nowrap ${
                              meta.isLive
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {meta.isLive && (
                              <span
                                className="w-2 h-2 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span>{meta.dateLabel}</span>
                          </span>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => combo.picks[0] && onSelectLeg(combo.picks[0])}
                            className="flex-1 min-w-0 flex items-center gap-3.5 text-left hover:opacity-85 transition-opacity"
                          >
                            <div className="flex items-center shrink-0">
                              <div className="w-14 h-14 sm:w-12 sm:h-12 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shadow-[0_1px_4px_rgba(15,23,42,0.08)] flex items-center justify-center p-1.5 overflow-hidden">
                                <TeamCrest
                                  name={combo.homeTeam}
                                  shortCode={combo.homeShortCode}
                                  primaryColor={combo.homeColor || '#0F766E'}
                                  secondaryColor="#FFFFFF"
                                  logoUrl={combo.homeLogoUrl}
                                  size="fill"
                                />
                              </div>
                              <div className="-ml-3.5 w-14 h-14 sm:w-12 sm:h-12 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.08)] flex items-center justify-center p-1.5 overflow-hidden">
                                <TeamCrest
                                  name={combo.awayTeam}
                                  shortCode={combo.awayShortCode}
                                  primaryColor={combo.awayColor || '#1D4ED8'}
                                  secondaryColor="#FFFFFF"
                                  logoUrl={combo.awayLogoUrl}
                                  size="fill"
                                />
                              </div>
                            </div>

                            <div className="min-w-0 flex-1 text-base sm:text-lg leading-snug font-bold text-slate-900 dark:text-slate-100 break-words">
                              <span>{combo.homeTeam}</span>
                              <span className="font-normal text-slate-400 dark:text-slate-500 mx-1.5">
                                vs
                              </span>
                              <span>{combo.awayTeam}</span>
                            </div>
                          </button>

                          <div className="grid grid-cols-2 sm:flex sm:flex-col items-stretch gap-2 shrink-0 w-full sm:w-[116px]">
                            <div className="min-h-[38px] px-3 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-2 tabular-nums">
                              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                Odd
                              </span>
                              <span className="font-mono text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                                {combo.fairOddEstimate.toFixed(2)}
                              </span>
                            </div>
                            <div className="min-h-[38px] px-3 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-between gap-2 tabular-nums">
                              <span className="text-xs font-semibold text-emerald-700/90 dark:text-emerald-400/90">
                                Prob.
                              </span>
                              <span className="font-mono text-sm sm:text-base font-bold text-emerald-700 dark:text-emerald-400">
                                {combo.combinedProbabilityPct}%
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="bg-slate-50/60 dark:bg-slate-950/30 px-4 py-3.5">
                        {combo.picks.map((pick, pIdx) => {
                          const isFirst = pIdx === 0;
                          const isLast = pIdx === combo.picks.length - 1;
                          return (
                            <div
                              key={`${combo.eventId}-${pick.category}-${pick.marketLabel}-${pIdx}`}
                              className={`relative flex items-start gap-3 ${isLast ? '' : 'pb-3.5'}`}
                            >
                              <div className="relative flex flex-col items-center self-stretch w-3.5 shrink-0">
                                {!isFirst && (
                                  <span
                                    className="absolute top-0 h-[11px] w-[1.5px] bg-slate-800/80 dark:bg-slate-300/60"
                                    aria-hidden="true"
                                  />
                                )}
                                <span
                                  className="relative z-10 mt-[6px] w-3 h-3 rounded-full bg-slate-900 dark:bg-slate-100 shrink-0"
                                  aria-hidden="true"
                                />
                                {!isLast && (
                                  <span
                                    className="absolute top-[18px] bottom-0 w-[1.5px] bg-slate-800/80 dark:bg-slate-300/60"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>

                              <div className="min-w-0 flex-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                                <div className="min-w-0">
                                  <div className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                    {pick.categoryLabel || pick.category}
                                  </div>
                                  <div className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-snug mt-0.5">
                                    {pick.marketLabel}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-sm sm:text-[15px] pt-0.5">
                                  <span className="font-bold text-slate-800 dark:text-slate-200">
                                    @{pick.fairOdd.toFixed(2)}
                                  </span>
                                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                    {pick.probabilityPct}%
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Footer Action Bar (Compact & Organized) */}
          <div className="px-4 sm:px-5 py-3.5 bg-slate-50/40 dark:bg-slate-950/30 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto flex-1 min-w-0">
                {shareImagePayload && (
                  <button
                    type="button"
                    onClick={handleShareWhatsapp}
                    disabled={isGeneratingImage}
                    title="Compartilhar imagem no WhatsApp"
                    className="flex-1 sm:flex-initial min-h-[46px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {isGeneratingImage ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Share2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>Compartilhar WhatsApp</span>
                  </button>
                )}

                {activePayload && (
                  <button
                    type="button"
                    onClick={() => onSaveToHistory(activePayload)}
                    disabled={canUseHistory && isCurrentSaved}
                    title={
                      !canUseHistory
                        ? 'Entre com sua conta Google para salvar no histórico'
                        : isCurrentSaved
                          ? 'Salva no histórico'
                          : 'Salvar no histórico'
                    }
                    className={`flex-1 sm:flex-initial min-h-[46px] sm:min-h-[40px] px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 border ${
                      canUseHistory && isCurrentSaved
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {canUseHistory && isCurrentSaved ? (
                      <>
                        <BookmarkCheck className="w-4 h-4 shrink-0" />
                        <span>Salva</span>
                      </>
                    ) : (
                      <>
                        <Bookmark className="w-4 h-4 shrink-0" />
                        <span>{canUseHistory ? 'Salvar' : 'Entrar p/ salvar'}</span>
                      </>
                    )}
                  </button>
                )}

                {canUseHistory && isCurrentSaved && (
                  <button
                    type="button"
                    onClick={onOpenHistory}
                    title="Acompanhar ao vivo no histórico"
                    className="flex-1 sm:flex-initial min-h-[46px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Ao vivo</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onOpenTipsMenu}
                className="w-full sm:w-auto min-h-[46px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 sm:ml-auto"
              >
                <Flame className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span>Dicas quentes</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>

            {/* Inline WhatsApp Image Preview + Fallback Links */}
            {(shareFeedback || generatedPreview) && (
              <div className="pt-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex flex-col min-[380px]:flex-row items-start min-[380px]:items-center gap-3 min-w-0 w-full">
                  {generatedPreview && (
                    <img
                      src={generatedPreview.dataUrl}
                      alt="Prévia da imagem da Super Dica Combinada para WhatsApp"
                      referrerPolicy="no-referrer"
                      className="w-24 h-30 sm:w-28 sm:h-36 object-cover rounded-xl border border-slate-300 dark:border-slate-700 shrink-0 shadow-xs"
                    />
                  )}
                  <div className="min-w-0 space-y-2 flex-1">
                    {shareFeedback && (
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-200 leading-snug">
                        {shareFeedback}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Share2 className="w-4 h-4 shrink-0" />
                        <span>Abrir WhatsApp</span>
                      </a>

                      {generatedPreview && (
                        <a
                          href={generatedPreview.dataUrl}
                          download={generatedPreview.fileName}
                          className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-4 h-4 shrink-0" />
                          <span>Baixar PNG</span>
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={handleCopyWhatsappText}
                        className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        {copiedText ? (
                          <>
                            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4 shrink-0" />
                            <span>Copiar texto</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setGeneratedPreview(null);
                    setShareFeedback(null);
                  }}
                  aria-label="Fechar prévia de compartilhamento"
                  className="min-h-[44px] min-w-[44px] rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 inline-flex items-center justify-center self-end sm:self-center shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
