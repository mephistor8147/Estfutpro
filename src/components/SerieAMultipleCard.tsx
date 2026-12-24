import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Flame,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { MULTIPLE_COMPETITIONS } from '../lib/competitions.ts';
import { CompetitionFlag } from './CompetitionFlag.tsx';
import { TeamCrest } from './TeamCrest.tsx';
import {
  buildSuperCombinedWhatsappText,
  buildWhatsappSummaryText,
  formatBrlCurrency,
  generateMultipleTipPng,
  generateSuperCombinedTipPng,
  type SuperCombinedImagePayload,
} from '../lib/shareMultipleImage.ts';
import { buildSameGameCombosFromLegs } from '../lib/sportsbookEngine.ts';
import type {
  CompetitionFeedbackPreference,
  CompetitionVariableWeights,
  MultipleDayFilter,
  SerieAMultipleLeg,
  SerieAMultipleTip,
  SuperSameGameCombo,
  SuperTipMarketCategory,
  TipAccuracyFeedbackRating,
  TipCalibrationHistoricalStats,
  TipRiskLevel,
} from '../types/football';

export interface SaveMultiplePayload {
  tip: SerieAMultipleTip;
  legOdds: number[];
  totalOdd: number;
  stake: number;
  potentialReturn: number;
}

export interface SaveCombinedMultiplePayload {
  signature: string;
  tip: SerieAMultipleTip;
  combos: SuperSameGameCombo[];
  comboOdds: number[];
  totalOdd: number;
  stake: number;
  potentialReturn: number;
  combinedProbabilityPct: number;
  picksPerMatch: 2 | 3 | 4;
}

interface SerieAMultipleCardProps {
  tip: SerieAMultipleTip | null;
  selectedLeague: string;
  selectedCount: 3 | 4 | 5 | 10;
  dayFilter: MultipleDayFilter;
  isLoading: boolean;
  error: string | null;
  isSavedInHistory: boolean;
  savedSignatures?: Set<string>;
  aiTipsEnabled: boolean;
  isCalibratingAi: boolean;
  aiError: string | null;
  multipleHistorySummary: {
    total: number;
    won: number;
    lost: number;
    pending: number;
  };
  competitionFeedback: CompetitionFeedbackPreference;
  competitionHistoricalStats: TipCalibrationHistoricalStats;
  onApplyCompetitionFeedback: (next: CompetitionFeedbackPreference) => void;
  onResetCompetitionFeedback: (leagueSlug: string) => void;
  onChangeLeague: (leagueSlug: string) => void;
  onChangeCount: (count: 3 | 4 | 5 | 10) => void;
  onChangeDayFilter: (next: MultipleDayFilter) => void;
  onToggleAiTips: () => void;
  onRecalibrateAi: () => void;
  onRefresh: () => void;
  canUseHistory?: boolean;
  onSelectLeg: (leg: SerieAMultipleLeg) => void;
  onSaveToHistory: (payload: SaveMultiplePayload) => void;
  onSaveCombinedToHistory?: (payload: SaveCombinedMultiplePayload) => void;
  onOpenMultipleHistory: () => void;
}

const FEEDBACK_RATING_OPTIONS: Array<{
  id: TipAccuracyFeedbackRating;
  label: string;
  hint: string;
}> = [
  {
    id: 'accurate',
    label: 'Precisas',
    hint: 'Manter calibração atual',
  },
  {
    id: 'overestimated',
    label: 'Otimistas demais',
    hint: 'Reduzir confiança / proteger vitórias',
  },
  {
    id: 'underestimated',
    label: 'Conservadoras demais',
    hint: 'Permitir mercados mais agressivos',
  },
  {
    id: 'high_goals_miss',
    label: 'Erros em gols',
    hint: 'Ajustar linha de Over/BTTS',
  },
  {
    id: 'upsets_heavy',
    label: 'Muitas zebras',
    hint: 'Reduzir peso do fator casa',
  },
];

function getRiskLabelAndStyle(risk?: TipRiskLevel): {
  label: string;
  textClass: string;
} {
  if (risk === 'alto') {
    return {
      label: 'Atenção',
      textClass: 'text-rose-700 dark:text-rose-400',
    };
  }
  if (risk === 'moderado') {
    return {
      label: 'Risco moderado',
      textClass: 'text-amber-700 dark:text-amber-400',
    };
  }
  return {
    label: 'Risco baixo',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  };
}

function parseLocaleDecimal(raw: string): number {
  const normalized = raw.replace(/\s+/g, '').replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function computeFairLegOdd(probabilityPct: number): string {
  const safeProb = Math.max(1, Math.min(99, probabilityPct));
  return (100 / safeProb).toFixed(2);
}

function getCategoryBadgeClass(category: SuperTipMarketCategory): string {
  switch (category) {
    case 'result':
      return 'bg-emerald-100/90 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300';
    case 'goals':
      return 'bg-sky-100/90 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300';
    case 'btts':
      return 'bg-violet-100/90 dark:bg-violet-950/70 text-violet-800 dark:text-violet-300';
    case 'cards':
      return 'bg-amber-100/90 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300';
    case 'corners':
      return 'bg-cyan-100/90 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-300';
  }
}

export const SerieAMultipleCard: React.FC<SerieAMultipleCardProps> = ({
  tip,
  selectedLeague,
  selectedCount,
  dayFilter,
  isLoading,
  error,
  isSavedInHistory,
  savedSignatures,
  aiTipsEnabled,
  isCalibratingAi,
  aiError,
  multipleHistorySummary,
  competitionFeedback,
  competitionHistoricalStats,
  onApplyCompetitionFeedback,
  onResetCompetitionFeedback,
  onChangeLeague,
  onChangeCount,
  onChangeDayFilter,
  onToggleAiTips,
  onRecalibrateAi,
  onRefresh,
  canUseHistory = false,
  onSelectLeg,
  onSaveToHistory,
  onSaveCombinedToHistory,
  onOpenMultipleHistory,
}) => {
  const activeCompOption = useMemo(
    () =>
      MULTIPLE_COMPETITIONS.find((c) => c.slug === selectedLeague) ??
      MULTIPLE_COMPETITIONS[0],
    [selectedLeague]
  );

  const groupedCompetitions = useMemo(
    () => ({
      destaques: MULTIPLE_COMPETITIONS.filter((c) => c.region === 'destaques'),
      brasil_regional: MULTIPLE_COMPETITIONS.filter(
        (c) => c.region === 'brasil_regional'
      ),
      americas: MULTIPLE_COMPETITIONS.filter((c) => c.region === 'americas'),
      europa: MULTIPLE_COMPETITIONS.filter((c) => c.region === 'europa'),
      mundo: MULTIPLE_COMPETITIONS.filter((c) => c.region === 'mundo'),
    }),
    []
  );

  const [tipMode, setTipMode] = useState<'multiple' | 'multiple_combined'>('multiple');
  const [picksPerMatch, setPicksPerMatch] = useState<2 | 3 | 4>(2);
  const [includeCards, setIncludeCards] = useState(true);
  const [includeCorners, setIncludeCorners] = useState(true);
  const [legOddInputs, setLegOddInputs] = useState<string[]>([]);
  const [customTotalOddInput, setCustomTotalOddInput] = useState<string | null>(null);
  const [comboOddInputs, setComboOddInputs] = useState<string[]>([]);
  const [customComboTotalOddInput, setCustomComboTotalOddInput] = useState<string | null>(null);
  const [stakeInput, setStakeInput] = useState<string>('50');

  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [generatedPreview, setGeneratedPreview] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [draftRating, setDraftRating] = useState<TipAccuracyFeedbackRating | null>(
    competitionFeedback.rating
  );
  const [draftNote, setDraftNote] = useState<string>(competitionFeedback.note ?? '');
  const [draftWeights, setDraftWeights] = useState<CompetitionVariableWeights>(
    competitionFeedback.weights
  );

  useEffect(() => {
    setDraftRating(competitionFeedback.rating);
    setDraftNote(competitionFeedback.note ?? '');
    setDraftWeights(competitionFeedback.weights);
  }, [
    selectedLeague,
    competitionFeedback.rating,
    competitionFeedback.note,
    competitionFeedback.weights,
  ]);

  const effectivePicksPerMatch: 2 | 3 | 4 = selectedCount === 10 ? 2 : picksPerMatch;

  const sameGameCombos = useMemo(() => {
    if (!tip || tip.legs.length === 0) return [];
    return buildSameGameCombosFromLegs(tip.legs, {
      picksPerMatch: effectivePicksPerMatch,
      includeCards,
      includeCorners,
    });
  }, [tip, effectivePicksPerMatch, includeCards, includeCorners]);

  const combinedMultiMetrics = useMemo(() => {
    if (sameGameCombos.length === 0) {
      return {
        combinedProbabilityPct: 0,
        avgLegProbabilityPct: 0,
        fairOddEstimate: 1,
        totalPicks: 0,
      };
    }
    const product = sameGameCombos.reduce(
      (acc, c) => acc * (c.combinedProbabilityPct / 100),
      1
    );
    const rawPct = product * 100;
    const combinedProbabilityPct =
      rawPct >= 1 ? Math.round(rawPct) : Math.max(0.1, Number(rawPct.toFixed(1)));
    const allPicks = sameGameCombos.flatMap((c) => c.picks);
    const avgLegProbabilityPct =
      allPicks.length > 0
        ? Math.round(
            allPicks.reduce((acc, p) => acc + p.probabilityPct, 0) / allPicks.length
          )
        : 0;
    const fairOddEstimate = Number((1 / Math.max(0.0001, product)).toFixed(2));
    return {
      combinedProbabilityPct,
      avgLegProbabilityPct,
      fairOddEstimate,
      totalPicks: allPicks.length,
    };
  }, [sameGameCombos]);

  // Reset leg/combo odds & preview whenever a fresh tip or picksPerMatch arrives
  useEffect(() => {
    if (!tip) {
      setLegOddInputs([]);
      setCustomTotalOddInput(null);
      setComboOddInputs([]);
      setCustomComboTotalOddInput(null);
      setGeneratedPreview(null);
      return;
    }
    setLegOddInputs(tip.legs.map((leg) => computeFairLegOdd(leg.probabilityPct)));
    setCustomTotalOddInput(null);
    setGeneratedPreview(null);
    setShareFeedback(null);
  }, [tip]);

  useEffect(() => {
    setComboOddInputs(sameGameCombos.map((c) => c.fairOddEstimate.toFixed(2)));
    setCustomComboTotalOddInput(null);
    setGeneratedPreview(null);
    setShareFeedback(null);
  }, [sameGameCombos]);

  useEffect(() => {
    setGeneratedPreview(null);
    setShareFeedback(null);
    setCopiedText(false);
  }, [tipMode]);

  const parsedLegOdds = useMemo(() => {
    if (!tip) return [];
    return tip.legs.map((leg, idx) => {
      const raw = legOddInputs[idx];
      const parsed = raw !== undefined ? parseLocaleDecimal(raw) : 0;
      return parsed >= 1 ? parsed : Number(computeFairLegOdd(leg.probabilityPct));
    });
  }, [tip, legOddInputs]);

  const parsedComboOdds = useMemo(() => {
    return sameGameCombos.map((combo, idx) => {
      const raw = comboOddInputs[idx];
      const parsed = raw !== undefined ? parseLocaleDecimal(raw) : 0;
      return parsed >= 1 ? parsed : combo.fairOddEstimate;
    });
  }, [sameGameCombos, comboOddInputs]);

  const multipliedOdd = useMemo(() => {
    if (tipMode === 'multiple_combined') {
      if (parsedComboOdds.length === 0) return combinedMultiMetrics.fairOddEstimate || 1;
      const prod = parsedComboOdds.reduce((acc, o) => acc * o, 1);
      return Number(prod.toFixed(2));
    }
    if (parsedLegOdds.length === 0) return tip?.fairOddEstimate ?? 1;
    const prod = parsedLegOdds.reduce((acc, o) => acc * o, 1);
    return Number(prod.toFixed(2));
  }, [tipMode, parsedComboOdds, combinedMultiMetrics.fairOddEstimate, parsedLegOdds, tip]);

  const activeCustomTotalOddInput =
    tipMode === 'multiple_combined' ? customComboTotalOddInput : customTotalOddInput;

  const totalOdd = useMemo(() => {
    if (activeCustomTotalOddInput !== null) {
      const parsed = parseLocaleDecimal(activeCustomTotalOddInput);
      return parsed >= 1 ? parsed : 1;
    }
    return multipliedOdd;
  }, [activeCustomTotalOddInput, multipliedOdd]);

  const stake = useMemo(() => parseLocaleDecimal(stakeInput), [stakeInput]);
  const potentialReturn = useMemo(() => stake * totalOdd, [stake, totalOdd]);
  const potentialProfit = useMemo(
    () => Math.max(0, potentialReturn - stake),
    [potentialReturn, stake]
  );

  const isCustomOddActive = useMemo(() => {
    if (!tip) return false;
    if (tipMode === 'multiple_combined') {
      if (customComboTotalOddInput !== null) return true;
      return sameGameCombos.some(
        (c, idx) => comboOddInputs[idx] !== c.fairOddEstimate.toFixed(2)
      );
    }
    if (customTotalOddInput !== null) return true;
    return tip.legs.some(
      (leg, idx) => legOddInputs[idx] !== computeFairLegOdd(leg.probabilityPct)
    );
  }, [
    tip,
    tipMode,
    customComboTotalOddInput,
    sameGameCombos,
    comboOddInputs,
    customTotalOddInput,
    legOddInputs,
  ]);

  const handleLegOddChange = (idx: number, val: string) => {
    setCustomTotalOddInput(null);
    setLegOddInputs((prev) => {
      const next = [...prev];
      next[idx] = val;
      return next;
    });
  };

  const handleComboOddChange = (idx: number, val: string) => {
    setCustomComboTotalOddInput(null);
    setComboOddInputs((prev) => {
      const next = [...prev];
      next[idx] = val;
      return next;
    });
  };

  const handleResetFairOdds = () => {
    if (!tip) return;
    if (tipMode === 'multiple_combined') {
      setComboOddInputs(sameGameCombos.map((c) => c.fairOddEstimate.toFixed(2)));
      setCustomComboTotalOddInput(null);
      return;
    }
    setLegOddInputs(tip.legs.map((leg) => computeFairLegOdd(leg.probabilityPct)));
    setCustomTotalOddInput(null);
  };

  const combinedSignature = useMemo(() => {
    if (!tip || sameGameCombos.length === 0) return '';
    return `multi-sg-combo::${tip.leagueSlug || selectedLeague}::${effectivePicksPerMatch}::c${includeCards ? 1 : 0}e${includeCorners ? 1 : 0}::${sameGameCombos
      .map(
        (c) =>
          `${c.homeTeam}|${c.awayTeam}|${c.picks.map((p) => p.marketLabel).join('+')}`
      )
      .join('||')}`;
  }, [tip, selectedLeague, effectivePicksPerMatch, includeCards, includeCorners, sameGameCombos]);

  const isCombinedSavedInHistory = useMemo(
    () => Boolean(combinedSignature && savedSignatures?.has(combinedSignature)),
    [combinedSignature, savedSignatures]
  );

  const activeIsSaved =
    tipMode === 'multiple_combined' ? isCombinedSavedInHistory : isSavedInHistory;

  const currentPayload = useMemo(() => {
    if (!tip) return null;
    return {
      tip,
      legOdds: parsedLegOdds,
      totalOdd,
      stake,
      potentialReturn,
      potentialProfit,
    };
  }, [tip, parsedLegOdds, totalOdd, stake, potentialReturn, potentialProfit]);

  const currentCombinedImagePayload = useMemo<SuperCombinedImagePayload | null>(() => {
    if (!tip || sameGameCombos.length === 0) return null;
    const adjustedCombos = sameGameCombos.map((combo, idx) => ({
      ...combo,
      fairOddEstimate: parsedComboOdds[idx] ?? combo.fairOddEstimate,
    }));
    return {
      mode: 'same-game-multi',
      scopeLabel: `${tip.competition} · ${sameGameCombos.length} jogos (mesmos times)`,
      updatedAt: tip.updatedAt,
      legs: adjustedCombos.flatMap((c) => c.picks),
      sameGameCombos: adjustedCombos,
      combinedProbabilityPct: combinedMultiMetrics.combinedProbabilityPct,
      avgProbabilityPct: combinedMultiMetrics.avgLegProbabilityPct,
      fairOddEstimate: totalOdd,
      headerTitle: 'DICAS QUENTES · MÚLTIPLA + COMBINADA',
      whatsappHeaderTitle: `Dicas quentes · Múltipla + Combinada (${tip.competition})`,
    };
  }, [tip, sameGameCombos, parsedComboOdds, combinedMultiMetrics, totalOdd]);

  const activeWhatsappText = useMemo(() => {
    if (tipMode === 'multiple_combined' && currentCombinedImagePayload) {
      return buildSuperCombinedWhatsappText(currentCombinedImagePayload);
    }
    if (currentPayload) {
      return buildWhatsappSummaryText(currentPayload);
    }
    return '';
  }, [tipMode, currentCombinedImagePayload, currentPayload]);

  const whatsappHref = useMemo(() => {
    if (!activeWhatsappText) return '#';
    return `https://wa.me/?text=${encodeURIComponent(activeWhatsappText)}`;
  }, [activeWhatsappText]);

  const triggerPngDownload = (dataUrl: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const generateActivePng = async () => {
    if (tipMode === 'multiple_combined' && currentCombinedImagePayload) {
      return generateSuperCombinedTipPng(currentCombinedImagePayload);
    }
    if (currentPayload) {
      return generateMultipleTipPng(currentPayload);
    }
    return null;
  };

  const handleGenerateImageOnly = async () => {
    if (!currentPayload && !currentCombinedImagePayload) return;
    setIsGeneratingImage(true);
    setShareFeedback(null);
    try {
      const result = await generateActivePng();
      if (!result) return;
      const { dataUrl, fileName } = result;
      setGeneratedPreview({ dataUrl, fileName });
      triggerPngDownload(dataUrl, fileName);
      setShareFeedback('Imagem PNG gerada e salva. Envie no WhatsApp pelo botão abaixo.');
    } catch {
      setShareFeedback('Não foi possível gerar a imagem da dica neste navegador.');
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleShareWhatsapp = async () => {
    if (!currentPayload && !currentCombinedImagePayload) return;
    setIsGeneratingImage(true);
    setShareFeedback(null);
    try {
      const result = await generateActivePng();
      if (!result) return;
      const { blob, dataUrl, fileName } = result;
      setGeneratedPreview({ dataUrl, fileName });

      const summaryText = activeWhatsappText;
      const imageFile = new File([blob], fileName, { type: 'image/png' });

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [imageFile] })
      ) {
        try {
          await navigator.share({
            title:
              tipMode === 'multiple_combined'
                ? `Dica Quente · Múltipla + Combinada`
                : `Dica Quente · ${tip?.competition ?? 'CampoStats'}`,
            text: summaryText,
            files: [imageFile],
          });
          setShareFeedback('Imagem pronta e compartilhada.');
          return;
        } catch (shareErr: any) {
          if (shareErr?.name === 'AbortError') {
            return;
          }
          // Fall through to desktop/iframe preview + download fallback
        }
      }

      triggerPngDownload(dataUrl, fileName);
      setShareFeedback(
        'Imagem PNG baixada! Anexe a imagem no WhatsApp ou envie o resumo pelo link abaixo.'
      );
    } catch {
      setShareFeedback('Erro ao gerar a imagem para compartilhamento.');
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleCopyWhatsappText = async () => {
    if (!activeWhatsappText || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(activeWhatsappText);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveTip = () => {
    if (tipMode === 'multiple_combined') {
      if (!tip || !onSaveCombinedToHistory || isCombinedSavedInHistory) return;
      onSaveCombinedToHistory({
        signature: combinedSignature,
        tip,
        combos: sameGameCombos,
        comboOdds: parsedComboOdds,
        totalOdd,
        stake,
        potentialReturn,
        combinedProbabilityPct: combinedMultiMetrics.combinedProbabilityPct,
        picksPerMatch: effectivePicksPerMatch,
      });
      return;
    }
    if (!currentPayload || isSavedInHistory) return;
    onSaveToHistory({
      tip: currentPayload.tip,
      legOdds: currentPayload.legOdds,
      totalOdd: currentPayload.totalOdd,
      stake: currentPayload.stake,
      potentialReturn: currentPayload.potentialReturn,
    });
  };

  const updatedTime = tip?.updatedAt
    ? new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(tip.updatedAt))
    : null;

  const effectiveDayFilter: MultipleDayFilter =
    selectedLeague === 'today'
      ? 'today'
      : selectedLeague === 'tomorrow'
        ? 'tomorrow'
        : dayFilter;

  const tipDayFilter: MultipleDayFilter = tip
    ? tip.dayFilter ?? (tip.onlyToday ? 'today' : 'all')
    : 'all';

  const isTipMismatched =
    !tip ||
    tip.leagueSlug !== selectedLeague ||
    (tip.requestedCount ?? tip.legs.length) !== selectedCount ||
    tipDayFilter !== effectiveDayFilter;

  const gridColsClass =
    selectedCount === 10
      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3'
      : selectedCount === 4
        ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3'
        : selectedCount === 5
          ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3'
          : 'grid grid-cols-1 md:grid-cols-3 gap-3';

  return (
    <section
      aria-label="Dica quente de Múltipla"
      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 shadow-xs mb-5"
    >
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-tight text-balance">
                Dicas quentes
              </h2>
            </div>

            {canUseHistory && multipleHistorySummary.total > 0 && (
              <button
                type="button"
                onClick={onOpenMultipleHistory}
                className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors tabular-nums"
              >
                <History className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {multipleHistorySummary.won}
                  </span>{' '}
                  {multipleHistorySummary.won === 1 ? 'acerto' : 'acertos'} ·{' '}
                  <span className="text-rose-700 dark:text-rose-400">
                    {multipleHistorySummary.lost}
                  </span>{' '}
                  {multipleHistorySummary.lost === 1 ? 'perda' : 'perdas'}
                </span>
              </button>
            )}
          </div>

          {!isTipMismatched && tip ? (
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <CompetitionFlag
                leagueSlug={tip.leagueSlug || selectedLeague}
                competition={tip.competition}
                size="sm"
              />
              <span>
                {tip.competition} ·{' '}
                {tipMode === 'multiple_combined'
                  ? `${sameGameCombos.length} jogos (${combinedMultiMetrics.totalPicks} mercados)`
                  : `${tip.legs.length} ${tip.legs.length === 1 ? 'seleção' : 'seleções'}`}{' '}
                · Prob. combinada{' '}
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {tipMode === 'multiple_combined'
                    ? combinedMultiMetrics.combinedProbabilityPct
                    : tip.combinedProbabilityPct}
                  %
                </span>{' '}
                · Odd justa estimada{' '}
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {(tipMode === 'multiple_combined'
                    ? combinedMultiMetrics.fairOddEstimate
                    : tip.fairOddEstimate
                  ).toFixed(2)}
                </span>
                {updatedTime ? ` · Atualizado ${updatedTime}` : ''}
              </span>
            </p>
          ) : (
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <CompetitionFlag
                leagueSlug={selectedLeague}
                competition={activeCompOption.label}
                size="sm"
              />
              <span>
                {activeCompOption.label} · Combinada calculada pelo modelo Poisson com jogos de campeonatos de todo o mundo.
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 w-full xl:w-auto xl:items-end">
          <div className="flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap items-stretch sm:items-center gap-2 w-full xl:w-auto">
            <div
              role="group"
              aria-label="Quantidade de times na múltipla"
              className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1 min-h-[44px] shrink-0"
            >
              {([3, 4, 5, 10] as const).map((cnt) => {
                const active = selectedCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => onChangeCount(cnt)}
                    disabled={isLoading}
                    aria-pressed={active}
                    className={`min-h-[36px] px-1 sm:px-2.5 rounded-lg text-[10.5px] min-[380px]:text-xs font-semibold tabular-nums whitespace-nowrap truncate transition-colors disabled:opacity-60 ${
                      active
                        ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {cnt} times
                  </button>
                );
              })}
            </div>

            <div className="relative w-full min-w-0 sm:flex-1 sm:min-w-[200px] xl:w-[230px] xl:flex-initial">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 flex items-center">
                <CompetitionFlag
                  leagueSlug={selectedLeague}
                  competition={activeCompOption.label}
                  size="sm"
                />
              </span>
              <select
                aria-label="Selecionar competição para dicas quentes"
                value={selectedLeague}
                onChange={(e) => onChangeLeague(e.target.value)}
                disabled={isLoading}
                className="w-full min-h-[44px] pl-9 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500 transition-colors disabled:opacity-60"
              >
                <optgroup label="Destaques">
                  {groupedCompetitions.destaques.map((comp) => (
                    <option key={comp.slug} value={comp.slug}>
                      {comp.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Brasil · Nacionais e Regionais">
                  {groupedCompetitions.brasil_regional.map((comp) => (
                    <option key={comp.slug} value={comp.slug}>
                      {comp.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Europa & Seleções">
                  {groupedCompetitions.europa.map((comp) => (
                    <option key={comp.slug} value={comp.slug}>
                      {comp.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Américas & Mundo">
                  {groupedCompetitions.americas.map((comp) => (
                    <option key={comp.slug} value={comp.slug}>
                      {comp.label}
                    </option>
                  ))}
                  {groupedCompetitions.mundo.map((comp) => (
                    <option key={comp.slug} value={comp.slug}>
                      {comp.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full xl:w-auto xl:justify-end">
            <button
              type="button"
              onClick={() =>
                onChangeDayFilter(effectiveDayFilter === 'today' ? 'all' : 'today')
              }
              disabled={isLoading}
              aria-pressed={effectiveDayFilter === 'today'}
              title="Filtrar apenas partidas programadas para hoje"
              className={`min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-75 ${
                effectiveDayFilter === 'today'
                  ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-700 dark:bg-emerald-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Somente hoje</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeDayFilter(
                  effectiveDayFilter === 'tomorrow' ? 'all' : 'tomorrow'
                )
              }
              disabled={isLoading}
              aria-pressed={effectiveDayFilter === 'tomorrow'}
              title="Filtrar apenas partidas programadas para amanhã"
              className={`min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-75 ${
                effectiveDayFilter === 'tomorrow'
                  ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-700 dark:bg-emerald-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Dicas de amanhã</span>
            </button>

            <button
              type="button"
              onClick={onToggleAiTips}
              disabled={isLoading || isCalibratingAi}
              aria-pressed={aiTipsEnabled}
              title="Calibrar as dicas com IA somente ao clicar neste botão"
              className={`min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-70 ${
                aiTipsEnabled
                  ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {isCalibratingAi
                  ? 'Analisando IA...'
                  : aiTipsEnabled
                    ? 'IA: Ativa'
                    : 'Usar IA'}
              </span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mode Switcher: Múltipla vs Múltipla + Combinada (mesmos times) */}
      <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="Formato da dica em Dicas quentes"
          className="inline-flex w-full sm:w-auto items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1 min-h-[44px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tipMode === 'multiple'}
            onClick={() => setTipMode('multiple')}
            className={`flex-1 sm:flex-initial min-h-[36px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
              tipMode === 'multiple'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Flame className="w-3.5 h-3.5 shrink-0" />
            <span>Múltipla</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tipMode === 'multiple_combined'}
            onClick={() => setTipMode('multiple_combined')}
            className={`flex-1 sm:flex-initial min-h-[36px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
              tipMode === 'multiple_combined'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden min-[380px]:inline">Múltipla + Combinada</span>
            <span className="min-[380px]:hidden">Múltipla + Comb.</span>
          </button>
        </div>

        {tipMode === 'multiple_combined' && (
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Mesmos times · {selectedCount === 10 ? '2 mercados/jogo (limite 20)' : 'mercados por jogo'}:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Mercados combinados por jogo"
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5 min-h-[36px]"
              >
                {([2, 3, 4] as const).map((cnt) => {
                  const isDisabled = cnt > 2 && selectedCount === 10;
                  const active = effectivePicksPerMatch === cnt;
                  return (
                    <button
                      key={cnt}
                      type="button"
                      aria-pressed={active}
                      disabled={isDisabled}
                      title={
                        isDisabled
                          ? 'Com 10 jogos o máximo é 2 mercados/jogo (20 seleções por bilhete)'
                          : undefined
                      }
                      onClick={() => setPicksPerMatch(cnt)}
                      className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-semibold tabular-nums transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {cnt}/jogo
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label="Incluir mercados de cartões e escanteios"
                className="inline-flex items-center gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={includeCards}
                  onClick={() => setIncludeCards((prev) => !prev)}
                  className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    includeCards
                      ? 'border-amber-400/90 dark:border-amber-600/80 bg-amber-100/90 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Cartões
                </button>
                <button
                  type="button"
                  aria-pressed={includeCorners}
                  onClick={() => setIncludeCorners((prev) => !prev)}
                  className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    includeCorners
                      ? 'border-cyan-400/90 dark:border-cyan-600/80 bg-cyan-100/90 dark:bg-cyan-950/70 text-cyan-900 dark:text-cyan-200'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Escanteios
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Body States */}
      {isLoading && isTipMismatched ? (
        <div className={gridColsClass}>
          {Array.from({ length: selectedCount }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-2.5 animate-pulse"
            >
              <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="h-7 w-full rounded-lg bg-amber-100/70 dark:bg-amber-950/40" />
              <div className="h-4 w-44 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="h-5 w-36 rounded bg-emerald-200/60 dark:bg-emerald-900/40" />
              <div className="h-3 w-full rounded bg-slate-200 dark:bg-slate-700" />
            </div>
          ))}
        </div>
      ) : error && isTipMismatched ? (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-200 min-w-0">
            {error}
          </p>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {selectedLeague !== 'tomorrow' && effectiveDayFilter !== 'tomorrow' && (
              <button
                type="button"
                onClick={() => onChangeDayFilter('tomorrow')}
                className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold text-center whitespace-nowrap"
              >
                Dicas de Amanhã
              </button>
            )}
            {selectedLeague !== 'today' && (
              <button
                type="button"
                onClick={() => onChangeLeague('today')}
                className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold text-center whitespace-nowrap"
              >
                Jogos de Hoje (Mundial)
              </button>
            )}
            {(selectedLeague === 'today' || selectedLeague === 'tomorrow') && (
              <button
                type="button"
                onClick={() => onChangeLeague('world')}
                className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold text-center whitespace-nowrap"
              >
                Todo o Mundo (Misto)
              </button>
            )}
            {effectiveDayFilter !== 'all' &&
              selectedLeague !== 'today' &&
              selectedLeague !== 'tomorrow' && (
                <button
                  type="button"
                  onClick={() => onChangeDayFilter('all')}
                  className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 hover:bg-amber-100/60 dark:hover:bg-amber-950/60 text-amber-900 dark:text-amber-100 text-xs font-semibold text-center whitespace-nowrap"
                >
                  Mostrar próximos jogos
                </button>
              )}
            <button
              type="button"
              onClick={onRefresh}
              className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold text-center whitespace-nowrap"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      ) : tip && tip.legs.length > 0 ? (
        <>
          {/* AI Championship Context Calibration Strip */}
          {(isCalibratingAi || aiError || tip.aiEnhanced || isFeedbackOpen) && (
            <div
              className={`mb-3.5 rounded-xl border px-3.5 py-3 text-xs ${
                aiError
                  ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                  : 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/30 text-slate-700 dark:text-slate-200'
              }`}
            >
              {isCalibratingAi ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span className="font-medium">
                      IA consultando tabela atual, histórico de precisão e pesos de {activeCompOption.label} para calibrar as dicas...
                    </span>
                  </div>
                </div>
              ) : aiError ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-words">{aiError}</span>
                  <button
                    type="button"
                    onClick={onRecalibrateAi}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 font-semibold text-amber-900 dark:text-amber-100 hover:bg-amber-100/60 dark:hover:bg-amber-950/60 whitespace-nowrap shrink-0"
                  >
                    Tentar calibrar com IA
                  </button>
                </div>
              ) : tip.aiEnhanced ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
                      <Cpu className="w-3.5 h-3.5 shrink-0" />
                      <span>Calibração IA · Situação atual e pesos por competição</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsFeedbackOpen((prev) => !prev)}
                        aria-expanded={isFeedbackOpen}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white/80 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-900 text-[11px] font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3 h-3 shrink-0" />
                        <span>{isFeedbackOpen ? 'Ocultar feedback e pesos' : 'Feedback e pesos'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onRecalibrateAi}
                        disabled={isCalibratingAi}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white/80 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-900 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3 shrink-0" />
                        <span>Recalibrar IA</span>
                      </button>
                    </div>
                  </div>

                  {tip.aiSummary && (
                    <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                      {tip.aiSummary}
                    </p>
                  )}

                  {tip.appliedCompetitionWeights && (
                    <div className="pt-1 border-t border-emerald-200/70 dark:border-emerald-900/60 space-y-1">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono tabular-nums">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 font-sans block">
                            Forma recente
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {Math.round(tip.appliedCompetitionWeights.recentFormWeight * 100)}%
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 font-sans block">
                            Fator casa
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {tip.appliedCompetitionWeights.homeAdvantageMultiplier.toFixed(2)}x
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 font-sans block">
                            Motivação/Tabela
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {tip.appliedCompetitionWeights.standingsMotivationWeight.toFixed(2)}x
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 font-sans block">
                            Desfalques/Elenco
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {tip.appliedCompetitionWeights.injuriesRotationWeight.toFixed(2)}x
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 font-sans block">
                            Piso proteção
                          </span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {tip.appliedCompetitionWeights.marketCautionFloorPct}%
                          </span>
                        </div>
                      </div>
                      {tip.aiWeightAdjustmentReason && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {tip.aiWeightAdjustmentReason}
                        </p>
                      )}
                    </div>
                  )}

                  {tip.aiSources && tip.aiSources.length > 0 && (
                    <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-medium">Fontes consultadas:</span>
                      {tip.aiSources.slice(0, 4).map((src, sIdx) => (
                        <a
                          key={`${src.uri}-${sIdx}`}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline truncate max-w-[190px]"
                        >
                          <span className="truncate">{src.title}</span>
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Expandable Competition Feedback & Variable Weight Tuning Panel */}
              {isFeedbackOpen && !isCalibratingAi && (
                <div className="mt-3 pt-3 border-t border-emerald-200/80 dark:border-emerald-900/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        Feedback de precisão e pesos · {activeCompOption.label}
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                        {competitionHistoricalStats.competitionWonLegs +
                          competitionHistoricalStats.competitionLostLegs >
                        0
                          ? `Histórico nesta competição: ${competitionHistoricalStats.competitionWonLegs} certas · ${competitionHistoricalStats.competitionLostLegs} erradas (${competitionHistoricalStats.competitionHitRatePct}% acerto).`
                          : competitionHistoricalStats.wonLegs +
                                competitionHistoricalStats.lostLegs >
                              0
                            ? `Histórico geral: ${competitionHistoricalStats.wonLegs} certas · ${competitionHistoricalStats.lostLegs} erradas (${competitionHistoricalStats.hitRatePct}% acerto).`
                            : 'Informe como as dicas anteriores se comportaram para a IA recalibrar as variáveis desta competição.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onResetCompetitionFeedback(selectedLeague)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3 shrink-0" />
                      <span>Restaurar padrão</span>
                    </button>
                  </div>

                  {/* Accuracy Rating Selector */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Como foram as últimas previsões nesta competição?
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                      {FEEDBACK_RATING_OPTIONS.map((opt) => {
                        const selected = draftRating === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setDraftRating((prev) => (prev === opt.id ? null : opt.id))
                            }
                            aria-pressed={selected}
                            className={`min-h-[44px] px-2.5 py-2 rounded-lg border text-left transition-colors ${
                              selected
                                ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-700 dark:bg-emerald-600 text-white'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <div className="text-[11px] font-bold leading-tight">
                              {opt.label}
                            </div>
                            <div
                              className={`text-[10px] leading-snug mt-0.5 ${
                                selected
                                  ? 'text-emerald-100'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {opt.hint}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Competition Variable Weights Sliders */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <label className="space-y-1 block">
                      <span className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                        <span>Forma recente</span>
                        <span className="font-mono font-bold">
                          {Math.round(draftWeights.recentFormWeight * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.15}
                        max={0.55}
                        step={0.05}
                        value={draftWeights.recentFormWeight}
                        onChange={(e) =>
                          setDraftWeights((prev) => ({
                            ...prev,
                            recentFormWeight: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-emerald-700 dark:accent-emerald-500"
                      />
                    </label>

                    <label className="space-y-1 block">
                      <span className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                        <span>Fator casa</span>
                        <span className="font-mono font-bold">
                          {draftWeights.homeAdvantageMultiplier.toFixed(2)}x
                        </span>
                      </span>
                      <input
                        type="range"
                        min={1.0}
                        max={1.25}
                        step={0.01}
                        value={draftWeights.homeAdvantageMultiplier}
                        onChange={(e) =>
                          setDraftWeights((prev) => ({
                            ...prev,
                            homeAdvantageMultiplier: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-emerald-700 dark:accent-emerald-500"
                      />
                    </label>

                    <label className="space-y-1 block">
                      <span className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                        <span>Motivação/Tabela</span>
                        <span className="font-mono font-bold">
                          {draftWeights.standingsMotivationWeight.toFixed(2)}x
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={1.5}
                        step={0.1}
                        value={draftWeights.standingsMotivationWeight}
                        onChange={(e) =>
                          setDraftWeights((prev) => ({
                            ...prev,
                            standingsMotivationWeight: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-emerald-700 dark:accent-emerald-500"
                      />
                    </label>

                    <label className="space-y-1 block">
                      <span className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                        <span>Desfalques/Elenco</span>
                        <span className="font-mono font-bold">
                          {draftWeights.injuriesRotationWeight.toFixed(2)}x
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={1.5}
                        step={0.1}
                        value={draftWeights.injuriesRotationWeight}
                        onChange={(e) =>
                          setDraftWeights((prev) => ({
                            ...prev,
                            injuriesRotationWeight: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-emerald-700 dark:accent-emerald-500"
                      />
                    </label>

                    <label className="space-y-1 block">
                      <span className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                        <span>Piso proteção</span>
                        <span className="font-mono font-bold">
                          {draftWeights.marketCautionFloorPct}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={50}
                        max={72}
                        step={2}
                        value={draftWeights.marketCautionFloorPct}
                        onChange={(e) =>
                          setDraftWeights((prev) => ({
                            ...prev,
                            marketCautionFloorPct: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-emerald-700 dark:accent-emerald-500"
                      />
                    </label>
                  </div>

                  {/* Optional Note + Apply Action */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={draftNote}
                      maxLength={140}
                      onChange={(e) => setDraftNote(e.target.value)}
                      placeholder="Observação opcional (ex: muitos empates fora de casa ou poupança antes da copa)"
                      className="flex-1 min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onApplyCompetitionFeedback({
                          leagueSlug: selectedLeague,
                          competitionLabel: activeCompOption.label,
                          rating: draftRating,
                          note: draftNote.trim() || undefined,
                          weights: draftWeights,
                          updatedAt: new Date().toISOString(),
                          aiAdjusted: false,
                        });
                        setIsFeedbackOpen(false);
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Aplicar feedback e recalibrar IA
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isFeedbackOpen && !tip.aiEnhanced && !isCalibratingAi && !aiError && (
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                onClick={() => setIsFeedbackOpen(true)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Feedback e pesos da competição</span>
              </button>
            </div>
          )}

          {/* Legs / Same-Game Combined Grid */}
          {tipMode === 'multiple_combined' ? (
            <div
              className={
                selectedCount >= 5
                  ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
                  : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
              }
            >
              {sameGameCombos.map((combo, idx) => {
                const sourceLeg = tip.legs[idx];
                return (
                  <article
                    key={`combo-${combo.eventId}-${idx}`}
                    className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/70 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 flex flex-col justify-between gap-2.5"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1.5 font-medium min-w-0 truncate">
                          <CompetitionFlag
                            leagueSlug={combo.leagueSlug || tip.leagueSlug}
                            competition={combo.competition || tip.competition}
                            size="sm"
                          />
                          <span className="truncate">
                            Jogo {idx + 1} · {combo.competition}
                          </span>
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          xG {combo.expectedGoalsHome.toFixed(1)}–{combo.expectedGoalsAway.toFixed(1)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/50 px-2.5 py-1.5 text-amber-950 dark:text-amber-100">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                          <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>Horário</span>
                        </span>
                        <span className="font-mono tabular-nums text-xs font-bold tracking-tight whitespace-nowrap">
                          {combo.dateLabel || 'A definir'}
                        </span>
                      </div>

                      {(combo.expectedCardsTotal != null || combo.expectedCornersTotal != null) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {combo.expectedCardsTotal != null && (
                            <span>{combo.expectedCardsTotal.toFixed(1).replace('.', ',')} cart.</span>
                          )}
                          {combo.expectedCardsTotal != null && combo.expectedCornersTotal != null && (
                            <span aria-hidden="true">·</span>
                          )}
                          {combo.expectedCornersTotal != null && (
                            <span>{combo.expectedCornersTotal.toFixed(1).replace('.', ',')} esc.</span>
                          )}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <TeamCrest
                            name={combo.homeTeam}
                            shortCode={combo.homeShortCode}
                            primaryColor={combo.homeColor || '#0F766E'}
                            secondaryColor="#FFFFFF"
                            logoUrl={combo.homeLogoUrl}
                            size="xs"
                          />
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {combo.homeTeam}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 min-w-0">
                          <TeamCrest
                            name={combo.awayTeam}
                            shortCode={combo.awayShortCode}
                            primaryColor={combo.awayColor || '#1D4ED8'}
                            secondaryColor="#FFFFFF"
                            logoUrl={combo.awayLogoUrl}
                            size="xs"
                          />
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {combo.awayTeam}
                          </span>
                        </div>
                      </div>

                      {/* Combined picks inside the same match */}
                      <div className="space-y-1.5 pt-1">
                        {combo.picks.map((pick, pIdx) => (
                          <div
                            key={`${combo.eventId}-${pick.category}-${pIdx}`}
                            className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-2.5 py-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${getCategoryBadgeClass(
                                  pick.category
                                )}`}
                              >
                                {pick.categoryLabel}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                {pick.probabilityPct}% · @{pick.fairOdd.toFixed(2)}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 leading-snug">
                              {pick.marketLabel}
                            </p>
                            {(pick.category === 'cards' || pick.category === 'corners') &&
                              pick.statHighlight && (
                                <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                  {pick.statHighlight}
                                </p>
                              )}
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 px-2.5 py-1.5 text-[11px] tabular-nums">
                        <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                          Prob. conjunta (Poisson)
                        </span>
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          {combo.combinedProbabilityPct}%
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold uppercase tracking-wide text-[11px]">Odd</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Odd combinada para ${combo.homeTeam} × ${combo.awayTeam}`}
                          value={comboOddInputs[idx] ?? combo.fairOddEstimate.toFixed(2)}
                          onChange={(e) => handleComboOddChange(idx, e.target.value)}
                          className="w-20 min-h-[38px] px-0.5 bg-transparent border-0 border-b border-dashed border-transparent hover:border-emerald-500/60 focus:border-solid focus:border-emerald-500 focus:outline-none font-mono tabular-nums text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 text-left transition-colors"
                        />
                      </label>

                      {sourceLeg && (
                        <button
                          type="button"
                          onClick={() => onSelectLeg(sourceLeg)}
                          className="min-h-[44px] px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 inline-flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                        >
                          <span>Analisar</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className={gridColsClass}>
              {tip.legs.map((leg, idx) => (
                <article
                  key={`${leg.homeTeam}-${leg.awayTeam}-${idx}`}
                  className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 font-medium min-w-0 truncate">
                        <CompetitionFlag
                          leagueSlug={leg.leagueSlug || tip.leagueSlug}
                          competition={leg.competition || tip.competition}
                          size="sm"
                        />
                        <span className="truncate">
                          Jogo {idx + 1}
                          {leg.competition ? ` · ${leg.competition}` : ''}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        xG {leg.expectedGoalsHome.toFixed(1)}–{leg.expectedGoalsAway.toFixed(1)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/50 px-2.5 py-1.5 text-amber-950 dark:text-amber-100">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                        <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Horário</span>
                      </span>
                      <span className="font-mono tabular-nums text-xs font-bold tracking-tight whitespace-nowrap">
                        {leg.dateLabel || 'A definir'}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <TeamCrest
                          name={leg.homeTeam}
                          shortCode={leg.homeShortCode}
                          primaryColor={leg.homeColor || '#0F766E'}
                          secondaryColor="#FFFFFF"
                          logoUrl={leg.homeLogoUrl}
                          size="xs"
                        />
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {leg.homeTeam}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 min-w-0">
                        <TeamCrest
                          name={leg.awayTeam}
                          shortCode={leg.awayShortCode}
                          primaryColor={leg.awayColor || '#1D4ED8'}
                          secondaryColor="#FFFFFF"
                          logoUrl={leg.awayLogoUrl}
                          size="xs"
                        />
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {leg.awayTeam}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-2 pt-0.5">
                      <span className="text-xs sm:text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                        {leg.marketLabel}
                      </span>
                      <span className="font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {leg.probabilityPct}%
                      </span>
                    </div>

                    {leg.aiCalibrated && (
                      <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                          <span className={`font-semibold ${getRiskLabelAndStyle(leg.riskLevel).textClass}`}>
                            {getRiskLabelAndStyle(leg.riskLevel).label}
                          </span>
                          {leg.originalProbabilityPct !== undefined &&
                            (leg.originalProbabilityPct !== leg.probabilityPct ||
                              (leg.originalMarketLabel &&
                                leg.originalMarketLabel !== leg.marketLabel)) && (
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                Base {leg.originalProbabilityPct}% → IA {leg.probabilityPct}%
                              </span>
                            )}
                        </div>
                        {leg.championshipContext && (
                          <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200 leading-snug">
                            {leg.championshipContext}
                          </p>
                        )}
                        {leg.originalMarketLabel &&
                          leg.originalMarketLabel !== leg.marketLabel && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Protegido de {leg.originalMarketLabel}
                            </p>
                          )}
                      </div>
                    )}

                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                      {leg.rationale}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold uppercase tracking-wide text-[11px]">Odd</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Odd para ${leg.homeTeam} × ${leg.awayTeam}`}
                        value={legOddInputs[idx] ?? computeFairLegOdd(leg.probabilityPct)}
                        onChange={(e) => handleLegOddChange(idx, e.target.value)}
                        className="w-20 min-h-[38px] px-0.5 bg-transparent border-0 border-b border-dashed border-transparent hover:border-emerald-500/60 focus:border-solid focus:border-emerald-500 focus:outline-none font-mono tabular-nums text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 text-left transition-colors"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => onSelectLeg(leg)}
                      className="min-h-[44px] px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 inline-flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                    >
                      <span>Analisar</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* Odd Calculator + Potential Return + Save + WhatsApp Share Bar */}
          <div className="mt-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 p-3.5 sm:p-4 space-y-3">
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
              {/* Total Odd Field */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor="multiple-total-odd"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Odd total
                  </label>
                  {isCustomOddActive && (
                    <button
                      type="button"
                      onClick={handleResetFairOdds}
                      className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Odd justa</span>
                    </button>
                  )}
                </div>
                <input
                  id="multiple-total-odd"
                  type="text"
                  inputMode="decimal"
                  value={
                    activeCustomTotalOddInput !== null
                      ? activeCustomTotalOddInput
                      : multipliedOdd.toFixed(2)
                  }
                  onChange={(e) => {
                    if (tipMode === 'multiple_combined') {
                      setCustomComboTotalOddInput(e.target.value);
                    } else {
                      setCustomTotalOddInput(e.target.value);
                    }
                  }}
                  placeholder="Ex: 2.50"
                  className="w-full min-h-[44px] px-0.5 bg-transparent border-0 border-b border-dashed border-slate-300/80 dark:border-slate-700/80 hover:border-emerald-500/60 focus:border-solid focus:border-emerald-500 focus:outline-none font-mono tabular-nums text-lg font-extrabold text-emerald-700 dark:text-emerald-400 transition-colors"
                />
              </div>

              {/* Stake Input Field */}
              <div>
                <label
                  htmlFor="multiple-stake"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 truncate"
                >
                  Valor simulado (R$)
                </label>
                <input
                  id="multiple-stake"
                  type="text"
                  inputMode="decimal"
                  value={stakeInput}
                  onChange={(e) => setStakeInput(e.target.value)}
                  placeholder="50"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500"
                />
              </div>

              {/* Potential Return Display */}
              <div className="min-[400px]:col-span-2 lg:col-span-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/70 flex flex-col justify-center">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                  Ganho potencial
                </span>
                <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                  <span className="font-mono text-base sm:text-lg font-bold text-emerald-700 dark:text-emerald-400">
                    {formatBrlCurrency(potentialReturn)}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-emerald-800/80 dark:text-emerald-300/90">
                    +{formatBrlCurrency(potentialProfit)}
                  </span>
                </div>
              </div>
            </div>

            {/* Save + WhatsApp + Image Actions Row — Always Visible on Every Screen */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={handleSaveTip}
                disabled={canUseHistory && activeIsSaved}
                title={
                  !canUseHistory
                    ? 'Entre com sua conta Google para salvar no histórico'
                    : activeIsSaved
                      ? 'Dica salva no histórico de acertos e perdas'
                      : 'Salvar dica para acompanhar acertos e perdas'
                }
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  canUseHistory && activeIsSaved
                    ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                {canUseHistory && activeIsSaved ? (
                  <>
                    <BookmarkCheck className="w-4 h-4 shrink-0" />
                    <span className="truncate">Salva no histórico</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="w-4 h-4 shrink-0" />
                    <span>{canUseHistory ? 'Salvar dica' : 'Entrar para salvar'}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleGenerateImageOnly}
                disabled={isGeneratingImage}
                title="Gerar e baixar imagem PNG da múltipla"
                aria-label="Gerar e baixar imagem PNG da múltipla"
                className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60 sm:order-3"
              >
                <ImageIcon className="w-4 h-4 shrink-0" />
                <span>Baixar imagem</span>
              </button>

              <button
                type="button"
                onClick={handleShareWhatsapp}
                disabled={isGeneratingImage}
                className="col-span-2 sm:col-span-1 sm:order-2 min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
              >
                {isGeneratingImage ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Share2 className="w-4 h-4 shrink-0" />
                )}
                <span>Enviar no WhatsApp</span>
              </button>
            </div>

            {/* Inline Share Feedback + Generated Image Preview / WhatsApp Link Fallback */}
            {(shareFeedback || generatedPreview) && (
              <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex flex-col min-[380px]:flex-row items-start min-[380px]:items-center gap-3 min-w-0 w-full">
                  {generatedPreview && (
                    <img
                      src={generatedPreview.dataUrl}
                      alt="Prévia da imagem da múltipla para WhatsApp"
                      referrerPolicy="no-referrer"
                      className="w-16 h-20 object-cover rounded-lg border border-slate-300 dark:border-slate-700 shrink-0"
                    />
                  )}
                  <div className="min-w-0 space-y-2 flex-1">
                    {shareFeedback && (
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        {shareFeedback}
                      </p>
                    )}
                    <div className="grid grid-cols-1 min-[420px]:grid-cols-3 sm:flex sm:flex-wrap items-center gap-2">
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Share2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Abrir WhatsApp com texto</span>
                      </a>

                      {generatedPreview && (
                        <a
                          href={generatedPreview.dataUrl}
                          download={generatedPreview.fileName}
                          className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>Baixar PNG</span>
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={handleCopyWhatsappText}
                        className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        {copiedText ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 shrink-0" />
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
                  className="min-h-[44px] min-w-[44px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 inline-flex items-center justify-center self-end sm:self-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              As odds vêm preenchidas com a odd justa do modelo Poisson (1 / probabilidade) e podem ser editadas conforme sua casa de apostas.
            </span>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {canUseHistory && (
                <button
                  type="button"
                  onClick={onOpenMultipleHistory}
                  className="min-h-[36px] font-semibold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 inline-flex items-center gap-1"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Ver histórico de acertos e perdas</span>
                </button>
              )}
              <a
                href={tip.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
              >
                Fonte: ESPN · {tip.competition}
              </a>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};
