import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Ban,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  ImagePlus,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  Share2,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  buildAnalysisResultWhatsappText,
  buildMultipleResultWhatsappText,
  formatBrlCurrency,
  generateAnalysisResultPng,
  generateMultipleResultPng,
} from '../lib/shareMultipleImage.ts';
import {
  computeEffectiveMultipleMetrics,
  evaluateSlipCashOut,
  isCancelledStatusDetail,
} from '../lib/sportsbookEngine.ts';
import { BetSlipUploadModal } from './BetSlipUploadModal.tsx';
import { CompetitionFlag } from './CompetitionFlag.tsx';
import { TeamCrest } from './TeamCrest.tsx';
import type {
  DailyBetOddsMatch,
  MultipleHistoryItem,
  MultipleHistoryLeg,
  MultipleLegStatus,
  MultipleTipStatus,
  PredictionHistoryItem,
  SuperTipMarketCategory,
} from '../types/football.ts';

interface HistoryViewProps {
  history: PredictionHistoryItem[];
  multipleHistory: MultipleHistoryItem[];
  dailyBetsMatches?: DailyBetOddsMatch[];
  initialSection?: 'multiple' | 'analysis';
  isCheckingMultipleResults: boolean;
  multipleCheckMessage: string | null;
  liveScoresUpdatedAt: string | null;
  authUser: User | null;
  isSigningIn: boolean;
  onSignInGoogle: () => void;
  onRecordScore: (id: string, homeGoals: number, awayGoals: number) => void;
  onDeleteItem: (id: string) => void;
  onLoadSnapshot: (item: PredictionHistoryItem) => void;
  onUpdateMultipleLegStatus: (
    itemId: string,
    legIndex: number,
    status: MultipleLegStatus
  ) => void;
  onResolveMultipleTip: (itemId: string, status: MultipleTipStatus) => void;
  onCashOutSlip: (itemId: string, cashOutAmount: number) => void;
  onDeleteMultipleItem: (itemId: string) => void;
  onCheckMultipleResults: () => void;
  onImportBetSlip: (item: MultipleHistoryItem) => void;
}

function getPredictedFavorite(item: PredictionHistoryItem): 'H' | 'D' | 'A' {
  if (
    item.predictedHomePct >= item.predictedDrawPct &&
    item.predictedHomePct >= item.predictedAwayPct
  ) {
    return 'H';
  }
  if (
    item.predictedAwayPct >= item.predictedDrawPct &&
    item.predictedAwayPct >= item.predictedHomePct
  ) {
    return 'A';
  }
  return 'D';
}

function getActualOutcome(homeGoals: number, awayGoals: number): 'H' | 'D' | 'A' {
  if (homeGoals > awayGoals) return 'H';
  if (awayGoals > homeGoals) return 'A';
  return 'D';
}

function normalizeTextSimple(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getCategoryDefaultLabel(category: SuperTipMarketCategory): string {
  switch (category) {
    case 'result':
      return 'Resultado';
    case 'goals':
      return 'Gols';
    case 'btts':
      return 'Ambas marcam';
    case 'cards':
      return 'Cartões';
    case 'corners':
      return 'Escanteios';
  }
}

function inferLegCategory(leg: MultipleHistoryLeg): {
  category: SuperTipMarketCategory;
  label: string;
} {
  if (leg.category) {
    return {
      category: leg.category,
      label: leg.categoryLabel || getCategoryDefaultLabel(leg.category),
    };
  }
  const m = normalizeTextSimple(leg.marketLabel);
  if (/(cart|card)/.test(m)) return { category: 'cards', label: 'Cartões' };
  if (/(escanteio|corner)/.test(m)) return { category: 'corners', label: 'Escanteios' };
  if (/(ambas marcam|ambos marcam|btts)/.test(m)) {
    return { category: 'btts', label: 'Ambas marcam' };
  }
  if (/(mais de|menos de|over|under|\bgol)/.test(m)) {
    return { category: 'goals', label: 'Gols' };
  }
  return { category: 'result', label: 'Resultado' };
}

function getCategoryBadgeClass(category: SuperTipMarketCategory): string {
  switch (category) {
    case 'result':
      return 'bg-emerald-100/90 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300';
    case 'goals':
      return 'bg-sky-100/90 dark:bg-sky-950/80 text-sky-800 dark:text-sky-300';
    case 'btts':
      return 'bg-violet-100/90 dark:bg-violet-950/80 text-violet-800 dark:text-violet-300';
    case 'cards':
      return 'bg-amber-100/90 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300';
    case 'corners':
      return 'bg-cyan-100/90 dark:bg-cyan-950/80 text-cyan-800 dark:text-cyan-300';
  }
}

function getMatchGroupKey(leg: MultipleHistoryLeg): string {
  if (leg.eventId && leg.eventId.trim()) {
    return `id::${leg.eventId.trim()}`;
  }
  return `teams::${normalizeTextSimple(leg.homeTeam)}|${normalizeTextSimple(leg.awayTeam)}`;
}

function shouldGroupSlipByMatch(item: MultipleHistoryItem): boolean {
  if (item.legs.length < 2) return false;
  if (
    item.tipSignature.startsWith('multi-sg-combo::') ||
    item.tipSignature.includes('super-same-game') ||
    normalizeTextSimple(item.competition).includes('multipla + combinada') ||
    item.betType === 'sgp'
  ) {
    return true;
  }
  const seen = new Set<string>();
  for (const leg of item.legs) {
    const key = getMatchGroupKey(leg);
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

interface GroupedMatchCombo {
  key: string;
  firstLeg: MultipleHistoryLeg;
  entries: Array<{ leg: MultipleHistoryLeg; legIdx: number }>;
  expectedCardsTotal: number | null;
  expectedCornersTotal: number | null;
  comboCombinedProbabilityPct: number;
  hasSavedJointProb: boolean;
}

function groupLegsByMatch(legs: MultipleHistoryLeg[]): GroupedMatchCombo[] {
  const groups: GroupedMatchCombo[] = [];
  const byKey = new Map<string, GroupedMatchCombo>();

  legs.forEach((leg, legIdx) => {
    const key = getMatchGroupKey(leg);
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        firstLeg: leg,
        entries: [],
        expectedCardsTotal: null,
        expectedCornersTotal: null,
        comboCombinedProbabilityPct: 0,
        hasSavedJointProb: false,
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.entries.push({ leg, legIdx });
    if (
      group.expectedCardsTotal === null &&
      typeof leg.expectedCardsTotal === 'number' &&
      leg.expectedCardsTotal > 0
    ) {
      group.expectedCardsTotal = leg.expectedCardsTotal;
    }
    if (
      group.expectedCornersTotal === null &&
      typeof leg.expectedCornersTotal === 'number' &&
      leg.expectedCornersTotal > 0
    ) {
      group.expectedCornersTotal = leg.expectedCornersTotal;
    }
    if (
      !group.hasSavedJointProb &&
      typeof leg.comboCombinedProbabilityPct === 'number' &&
      leg.comboCombinedProbabilityPct > 0
    ) {
      group.comboCombinedProbabilityPct = leg.comboCombinedProbabilityPct;
      group.hasSavedJointProb = true;
    }
  });

  for (const group of groups) {
    if (!group.hasSavedJointProb) {
      const probs = group.entries
        .map(({ leg }) => leg.probabilityPct)
        .filter((p) => typeof p === 'number' && p > 0);
      if (probs.length > 0) {
        const product = probs.reduce((acc, p) => acc * (p / 100), 1);
        const rawPct = product * 100;
        group.comboCombinedProbabilityPct =
          rawPct >= 1 ? Math.round(rawPct) : Math.max(0.1, Number(rawPct.toFixed(1)));
      }
    }
  }

  return groups;
}

function getLiveLegPartialSignal(
  leg: MultipleHistoryLeg
): { label: string; positive: boolean } | null {
  if (leg.status === 'cancelled' || leg.liveScore?.state === 'cancelled') {
    return null;
  }
  if (leg.liveScore?.state !== 'in') return null;
  const hGoals = leg.liveScore.homeGoals;
  const aGoals = leg.liveScore.awayGoals;
  const total = hGoals + aGoals;
  const m = normalizeTextSimple(leg.marketLabel);
  const h = normalizeTextSimple(leg.homeTeam);
  const a = normalizeTextSimple(leg.awayTeam);

  if (
    /(escanteio|corner|cartao|cartoes|card|chute|finalizac|impedimento|falta|handicap|asiatic)/.test(
      m
    )
  ) {
    return null;
  }

  const overMatch = m.match(/(?:mais de|over|\+)\s*([0-9]+(?:[.,]5)?)\s*gol/);
  if (overMatch) {
    const threshold = parseFloat(overMatch[1].replace(',', '.'));
    if (Number.isFinite(threshold)) {
      return total > threshold
        ? { label: 'Parcial: batendo', positive: true }
        : { label: 'Parcial: em aberto', positive: false };
    }
  }
  if (m.includes('mais de 1,5') || m.includes('mais de 1.5')) {
    return total >= 2
      ? { label: 'Parcial: batendo', positive: true }
      : { label: 'Parcial: em aberto', positive: false };
  }
  if (m.includes('mais de 2,5') || m.includes('mais de 2.5')) {
    return total >= 3
      ? { label: 'Parcial: batendo', positive: true }
      : { label: 'Parcial: em aberto', positive: false };
  }
  const underMatch = m.match(/(?:menos de|under)\s*([0-9]+(?:[.,]5)?)\s*gol/);
  if (underMatch) {
    const threshold = parseFloat(underMatch[1].replace(',', '.'));
    if (Number.isFinite(threshold)) {
      return total < threshold
        ? { label: 'Parcial: dentro', positive: true }
        : { label: 'Parcial: fora', positive: false };
    }
  }
  if (m.includes('ambas marcam') || m.includes('ambos marcam') || m.includes('btts')) {
    if (m.includes('nao') || m.includes('no')) {
      return hGoals === 0 || aGoals === 0
        ? { label: 'Parcial: dentro', positive: true }
        : { label: 'Parcial: fora', positive: false };
    }
    return hGoals >= 1 && aGoals >= 1
      ? { label: 'Parcial: batendo', positive: true }
      : { label: 'Parcial: em aberto', positive: false };
  }
  if (
    m.includes('dupla chance') ||
    m.includes('hipotese dupla') ||
    m.includes('ou empate') ||
    /\b(1x|x2|12)\b/.test(m)
  ) {
    if (/\b12\b/.test(m)) {
      return hGoals !== aGoals
        ? { label: 'Parcial: dentro', positive: true }
        : { label: 'Parcial: empatado', positive: false };
    }
    if ((h && m.includes(h)) || /\b1x\b/.test(m)) {
      return hGoals >= aGoals
        ? { label: 'Parcial: dentro', positive: true }
        : { label: 'Parcial: atrás', positive: false };
    }
    if ((a && m.includes(a)) || /\bx2\b/.test(m)) {
      return aGoals >= hGoals
        ? { label: 'Parcial: dentro', positive: true }
        : { label: 'Parcial: atrás', positive: false };
    }
  }
  if (
    m === 'empate' ||
    m === 'x' ||
    m.includes('resultado final: empate') ||
    m.includes('resultado: empate')
  ) {
    return hGoals === aGoals
      ? { label: 'Parcial: batendo', positive: true }
      : { label: 'Parcial: atrás', positive: false };
  }
  if (
    m.startsWith('vitoria') ||
    m.includes('resultado final') ||
    m.includes('vence') ||
    m === h ||
    m === a
  ) {
    if (h && m.includes(h)) {
      return hGoals > aGoals
        ? { label: 'Parcial: à frente', positive: true }
        : { label: 'Parcial: atrás', positive: false };
    }
    if (a && m.includes(a)) {
      return aGoals > hGoals
        ? { label: 'Parcial: à frente', positive: true }
        : { label: 'Parcial: atrás', positive: false };
    }
  }
  return null;
}

function LegStatusDot({
  status,
  isCancelled,
}: {
  status: MultipleLegStatus;
  isCancelled?: boolean;
}) {
  const resolved: MultipleLegStatus = isCancelled ? 'cancelled' : status;
  const meta =
    resolved === 'won'
      ? {
          color: 'bg-emerald-500 ring-emerald-500/20',
          label: 'Acerto',
        }
      : resolved === 'lost'
        ? {
            color: 'bg-rose-500 ring-rose-500/20',
            label: 'Perda',
          }
        : resolved === 'cancelled'
          ? {
              color: 'bg-slate-400 dark:bg-slate-500 ring-slate-400/25',
              label: 'Cancelado',
            }
          : {
              color: 'bg-amber-400 ring-amber-400/25',
              label: 'Pendente',
            };

  return (
    <span
      role="img"
      title={meta.label}
      aria-label={`Status: ${meta.label}`}
      className={`inline-block w-3 h-3 rounded-full shrink-0 ring-2 ${meta.color}`}
    />
  );
}

function getSlipStartDateLabel(
  item: MultipleHistoryItem,
  fallbackDateText: string
): string {
  const candidates: Array<{ label: string; sortKey: number }> = [];
  const now = new Date();
  const baseYear = now.getFullYear();

  for (const leg of item.legs) {
    const raw = String(leg.dateLabel || '').trim();
    if (!raw) continue;
    const norm = normalizeTextSimple(raw);
    if (norm === 'importado' || norm === 'agendado' || norm === 'tbd') continue;

    // Extract time HH:mm if present
    const timeMatch = raw.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    const hh = timeMatch ? Number(timeMatch[1]) : 23;
    const mm = timeMatch ? Number(timeMatch[2]) : 59;

    // Try dd/mm
    const dmMatch = raw.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
    if (dmMatch) {
      const day = Number(dmMatch[1]);
      const month = Number(dmMatch[2]) - 1;
      const year = dmMatch[3]
        ? dmMatch[3].length === 2
          ? 2000 + Number(dmMatch[3])
          : Number(dmMatch[3])
        : baseYear;
      const dt = new Date(year, month, day, hh, mm);
      if (Number.isFinite(dt.getTime())) {
        const display = timeMatch
          ? `${String(day).padStart(2, '0')}/${String(month + 1).padStart(2, '0')} · ${timeMatch[0]}`
          : `${String(day).padStart(2, '0')}/${String(month + 1).padStart(2, '0')}`;
        candidates.push({ label: display, sortKey: dt.getTime() });
        continue;
      }
    }

    if (norm.startsWith('ao vivo')) {
      candidates.push({ label: 'Ao vivo', sortKey: now.getTime() - 1000 });
      continue;
    }

    if (norm.startsWith('hoje')) {
      const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm);
      candidates.push({
        label: timeMatch ? `Hoje · ${timeMatch[0]}` : 'Hoje',
        sortKey: dt.getTime(),
      });
      continue;
    }

    if (norm.startsWith('amanh')) {
      const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hh, mm);
      candidates.push({
        label: timeMatch ? `Amanhã · ${timeMatch[0]}` : 'Amanhã',
        sortKey: dt.getTime(),
      });
      continue;
    }

    candidates.push({ label: raw, sortKey: Number.MAX_SAFE_INTEGER - candidates.length });
  }

  if (candidates.length === 0) return fallbackDateText;
  candidates.sort((a, b) => a.sortKey - b.sortKey);
  return candidates[0].label;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  multipleHistory,
  dailyBetsMatches,
  initialSection = 'multiple',
  isCheckingMultipleResults,
  multipleCheckMessage,
  liveScoresUpdatedAt,
  authUser,
  isSigningIn,
  onSignInGoogle,
  onRecordScore,
  onDeleteItem,
  onLoadSnapshot,
  onUpdateMultipleLegStatus: _onUpdateMultipleLegStatus,
  onResolveMultipleTip,
  onCashOutSlip,
  onDeleteMultipleItem,
  onCheckMultipleResults,
  onImportBetSlip,
}) => {
  const [section, setSection] = useState<'multiple' | 'analysis'>(initialSection);
  const [multipleFilter, setMultipleFilter] = useState<
    'all' | 'won' | 'lost' | 'cashed_out' | 'cancelled' | 'pending'
  >('all');
  const [confirmingCashOutId, setConfirmingCashOutId] = useState<string | null>(
    null
  );
  const [expandedSlipIds, setExpandedSlipIds] = useState<Set<string>>(
    () => new Set()
  );
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);

  const toggleSlipVisibility = (itemId: string) => {
    setExpandedSlipIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  const [editingId, setEditingId] = useState<string | null>(null);
  const [homeInput, setHomeInput] = useState<string>('1');
  const [awayInput, setAwayInput] = useState<string>('0');
  const [filterLeague, setFilterLeague] = useState<string>('all');

  const [generatingShareId, setGeneratingShareId] = useState<string | null>(null);
  const [activeShare, setActiveShare] = useState<{
    itemId: string;
    dataUrl: string;
    fileName: string;
    whatsappHref: string;
    whatsappText: string;
    feedback: string;
  } | null>(null);
  const [copiedShareId, setCopiedShareId] = useState<string | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const liveMatchesByEventId = useMemo(() => {
    const map = new Map<string, DailyBetOddsMatch>();
    for (const m of dailyBetsMatches || []) {
      map.set(m.eventId, m);
    }
    return map;
  }, [dailyBetsMatches]);

  // Metrics for Dicas quentes (Multiple History)
  const multipleWonCount = multipleHistory.filter((m) => m.status === 'won').length;
  const multipleLostCount = multipleHistory.filter((m) => m.status === 'lost').length;
  const multipleCashedOutCount = multipleHistory.filter(
    (m) => m.status === 'cashed_out'
  ).length;
  const multipleCancelledCount = multipleHistory.filter(
    (m) => m.status === 'cancelled'
  ).length;
  const multiplePendingCount = multipleHistory.filter(
    (m) => m.status === 'pending'
  ).length;
  const multipleResolvedCount = multipleWonCount + multipleLostCount;
  const multipleSettledCount =
    multipleWonCount + multipleLostCount + multipleCashedOutCount;
  const multipleHitRatePct =
    multipleResolvedCount > 0
      ? Math.round((multipleWonCount / multipleResolvedCount) * 100)
      : null;
  const multipleLossRatePct =
    multipleHitRatePct !== null ? 100 - multipleHitRatePct : null;

  const { multipleNetBalance, multipleTotalWonAmount, multipleTotalLostAmount } =
    multipleHistory.reduce(
      (acc, item) => {
        const eff = computeEffectiveMultipleMetrics(item);
        acc.multipleNetBalance += eff.netBalance;
        if (item.status === 'won') {
          acc.multipleTotalWonAmount += eff.effectivePotentialReturn;
        } else if (item.status === 'cashed_out') {
          const out = item.cashedOutAmount ?? 0;
          if (out >= item.stake) {
            acc.multipleTotalWonAmount += out;
          } else {
            acc.multipleTotalLostAmount += item.stake - out;
          }
        } else if (item.status === 'lost') {
          acc.multipleTotalLostAmount += item.stake;
        }
        return acc;
      },
      {
        multipleNetBalance: 0,
        multipleTotalWonAmount: 0,
        multipleTotalLostAmount: 0,
      }
    );

  const filteredMultiples =
    multipleFilter === 'all'
      ? multipleHistory
      : multipleHistory.filter((item) => item.status === multipleFilter);

  // Metrics for Analises 1X2
  const isAnalysisCancelled = (item: PredictionHistoryItem) =>
    item.liveScore?.state === 'cancelled' ||
    (item.actualScore === undefined &&
      isCancelledStatusDetail(item.liveScore?.statusDetail));

  const leagues = Array.from(new Set(history.map((h) => h.competition)));
  const filteredAnalyses =
    filterLeague === 'all'
      ? history
      : history.filter((h) => h.competition === filterLeague);

  const finished = history.filter(
    (h) => h.actualScore !== undefined && !isAnalysisCancelled(h)
  );
  const correct1X2 = finished.filter((h) => {
    if (!h.actualScore) return false;
    return (
      getPredictedFavorite(h) ===
      getActualOutcome(h.actualScore.homeGoals, h.actualScore.awayGoals)
    );
  }).length;

  const hitRatePct =
    finished.length > 0 ? Math.round((correct1X2 / finished.length) * 100) : null;

  const avgGoalDiff =
    finished.length > 0
      ? (
          finished.reduce((acc, h) => {
            if (!h.actualScore) return acc;
            const predTotal = h.expectedGoalsHome + h.expectedGoalsAway;
            const realTotal = h.actualScore.homeGoals + h.actualScore.awayGoals;
            return acc + Math.abs(predTotal - realTotal);
          }, 0) / finished.length
        ).toFixed(2)
      : null;

  const liveMultipleGamesCount = multipleHistory.reduce(
    (sum, item) =>
      sum +
      item.legs.filter(
        (leg) => leg.status !== 'cancelled' && leg.liveScore?.state === 'in'
      ).length,
    0
  );
  const liveAnalysisGamesCount = history.filter(
    (item) => !isAnalysisCancelled(item) && item.liveScore?.state === 'in'
  ).length;
  const formattedLiveSync = liveScoresUpdatedAt
    ? new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(liveScoresUpdatedAt))
    : null;

  const startEdit = (item: PredictionHistoryItem) => {
    setEditingId(item.id);
    setHomeInput(
      String(item.actualScore?.homeGoals ?? item.liveScore?.homeGoals ?? 1)
    );
    setAwayInput(
      String(item.actualScore?.awayGoals ?? item.liveScore?.awayGoals ?? 0)
    );
  };

  const submitScore = (id: string) => {
    const h = Math.max(0, Math.min(20, parseInt(homeInput, 10) || 0));
    const a = Math.max(0, Math.min(20, parseInt(awayInput, 10) || 0));
    onRecordScore(id, h, a);
    setEditingId(null);
  };

  const triggerPngDownload = (dataUrl: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const executeResultShare = async (
    itemId: string,
    shareTitle: string,
    summaryText: string,
    generateFn: () => Promise<{ blob: Blob; dataUrl: string; fileName: string }>
  ) => {
    setGeneratingShareId(itemId);
    try {
      const { blob, dataUrl, fileName } = await generateFn();
      const whatsappHref = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;
      const imageFile = new File([blob], fileName, { type: 'image/png' });

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [imageFile] })
      ) {
        try {
          await navigator.share({
            title: shareTitle,
            text: summaryText,
            files: [imageFile],
          });
          setActiveShare({
            itemId,
            dataUrl,
            fileName,
            whatsappHref,
            whatsappText: summaryText,
            feedback: 'Imagem de resultado compartilhada com sucesso.',
          });
          return;
        } catch (shareErr: any) {
          if (shareErr?.name === 'AbortError') {
            setActiveShare({
              itemId,
              dataUrl,
              fileName,
              whatsappHref,
              whatsappText: summaryText,
              feedback: 'Prévia pronta para baixar ou enviar no WhatsApp.',
            });
            return;
          }
        }
      }

      triggerPngDownload(dataUrl, fileName);
      setActiveShare({
        itemId,
        dataUrl,
        fileName,
        whatsappHref,
        whatsappText: summaryText,
        feedback:
          'Imagem PNG baixada! Envie a imagem no WhatsApp ou copie o resumo abaixo.',
      });
    } catch {
      setActiveShare({
        itemId,
        dataUrl: '',
        fileName: '',
        whatsappHref: `https://wa.me/?text=${encodeURIComponent(summaryText)}`,
        whatsappText: summaryText,
        feedback:
          'Não foi possível gerar a imagem agora, mas você pode enviar o resumo no WhatsApp.',
      });
    } finally {
      setGeneratingShareId(null);
    }
  };

  const handleShareMultipleResult = (item: MultipleHistoryItem) => {
    const summaryText = buildMultipleResultWhatsappText(item);
    void executeResultShare(
      item.id,
      `Resultado · ${item.competition} · CampoStats`,
      summaryText,
      () => generateMultipleResultPng(item)
    );
  };

  const handleShareAnalysisResult = (item: PredictionHistoryItem) => {
    const summaryText = buildAnalysisResultWhatsappText(item);
    void executeResultShare(
      item.id,
      `${item.homeTeam.name} × ${item.awayTeam.name} · CampoStats`,
      summaryText,
      () => generateAnalysisResultPng(item)
    );
  };

  const handleCopyShareText = async (itemId: string, text: string) => {
    if (!navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShareId(itemId);
      setTimeout(() => {
        setCopiedShareId((prev) => (prev === itemId ? null : prev));
      }, 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const renderSharePreview = (itemId: string) => {
    if (!activeShare || activeShare.itemId !== itemId) return null;
    const isCopied = copiedShareId === itemId;

    return (
      <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex flex-col min-[380px]:flex-row items-start min-[380px]:items-center gap-3 min-w-0 w-full">
          {activeShare.dataUrl && (
            <img
              src={activeShare.dataUrl}
              alt="Prévia da imagem do resultado para compartilhamento"
              referrerPolicy="no-referrer"
              className="w-16 h-20 object-cover rounded-lg border border-slate-300 dark:border-slate-700 shrink-0"
            />
          )}
          <div className="min-w-0 space-y-2 flex-1">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
              {activeShare.feedback}
            </p>
            <div className="grid grid-cols-1 min-[420px]:grid-cols-3 sm:flex sm:flex-wrap items-center gap-2">
              <a
                href={activeShare.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>Abrir WhatsApp</span>
              </a>

              {activeShare.dataUrl && (
                <a
                  href={activeShare.dataUrl}
                  download={activeShare.fileName}
                  className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Baixar PNG</span>
                </a>
              )}

              <button
                type="button"
                onClick={() =>
                  handleCopyShareText(itemId, activeShare.whatsappText)
                }
                className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                {isCopied ? (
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
          onClick={() => setActiveShare(null)}
          aria-label="Fechar prévia de compartilhamento"
          className="min-h-[44px] min-w-[44px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 inline-flex items-center justify-center self-end sm:self-center shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  };

  if (!authUser || !authUser.emailVerified) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 text-center space-y-4 shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-[40px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
              Histórico exclusivo por usuário
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              Conecte sua conta Google para gravar e acompanhar suas análises 1X2, múltiplas e bilhetes salvos de forma individual.
            </p>
          </div>
          <button
            type="button"
            onClick={onSignInGoogle}
            disabled={isSigningIn}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            <LogIn className="w-4 h-4 shrink-0" />
            <span>{isSigningIn ? 'Conectando...' : 'Conectar com Google'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-2 min-w-0">
          <Cloud className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span className="truncate">
            Histórico salvo na conta{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {authUser.email || authUser.displayName || 'Google'}
            </strong>
          </span>
        </div>
        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
          Sincronização individual ativa
        </span>
      </div>

      {/* Sub-navigation Switcher + Reorganized Primary Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="Seções do histórico"
          className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === 'multiple'}
            onClick={() => setSection('multiple')}
            className={`min-h-[42px] px-2.5 sm:px-4 py-2 rounded-lg text-[11px] min-[380px]:text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors min-w-0 tabular-nums ${
              section === 'multiple'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Flame className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">Dicas e apostas ({multipleHistory.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={section === 'analysis'}
            onClick={() => setSection('analysis')}
            className={`min-h-[42px] px-2.5 sm:px-4 py-2 rounded-lg text-[11px] min-[380px]:text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors min-w-0 tabular-nums ${
              section === 'analysis'
                ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">Análises 1X2 ({history.length})</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0">
          {(multipleHistory.length > 0 || history.length > 0) && (
            <button
              type="button"
              onClick={onCheckMultipleResults}
              disabled={isCheckingMultipleResults}
              className="min-h-[42px] px-3 sm:px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {isCheckingMultipleResults ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">Atualizar placares</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsUploadModalOpen(true)}
            className={`${
              multipleHistory.length > 0 || history.length > 0
                ? ''
                : 'col-span-2'
            } min-h-[42px] px-3 sm:px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap`}
          >
            <ImagePlus className="w-4 h-4 shrink-0" />
            <span className="truncate">Importar bilhete</span>
          </button>
        </div>
      </div>

      {section === 'multiple' ? (
        <>
          {/* Dicas Quentes Hit/Loss KPI Summary */}
          <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                <h2 className="font-display text-[40px] sm:text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                  Histórico de acertos e perdas
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                  Acompanhe placares ao vivo da web, acertos, perdas e bilhetes importados por imagem.
                </p>
                {(liveMultipleGamesCount > 0 || formattedLiveSync) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {liveMultipleGamesCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400">
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          {liveMultipleGamesCount}{' '}
                          {liveMultipleGamesCount === 1
                            ? 'jogo ao vivo agora'
                            : 'jogos ao vivo agora'}
                        </span>
                      </span>
                    )}
                    {liveMultipleGamesCount > 0 && formattedLiveSync && (
                      <span aria-hidden="true">·</span>
                    )}
                    {formattedLiveSync && (
                      <span>Placares atualizados às {formattedLiveSync}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {multipleCheckMessage && (
              <div className="mb-4 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
                {multipleCheckMessage}
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Total de apostas
                </div>
                <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {multipleHistory.length}
                </div>
              </div>

              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/70 p-3">
                <div className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
                  Acertos
                </div>
                <div className="font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {multipleWonCount}
                </div>
              </div>

              <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-800/70 p-3">
                <div className="text-[11px] font-medium text-rose-900 dark:text-rose-200">
                  Perdas
                </div>
                <div className="font-display text-2xl font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-0.5">
                  {multipleLostCount}
                </div>
              </div>

              <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/35 border border-amber-200/70 dark:border-amber-800/70 p-3">
                <div className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                  Pendentes
                </div>
                <div className="font-display text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
                  {multiplePendingCount}
                </div>
              </div>

              <div className="rounded-xl bg-rose-50/50 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/60 p-3">
                <div className="text-[11px] font-medium text-rose-900 dark:text-rose-200">
                  Valores perdidos
                </div>
                <div className="font-display text-xl sm:text-2xl font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-0.5 truncate">
                  {multipleTotalLostAmount > 0
                    ? formatBrlCurrency(multipleTotalLostAmount)
                    : formatBrlCurrency(0)}
                </div>
              </div>

              <div className="rounded-xl bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/60 p-3">
                <div className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
                  Valores ganhos
                </div>
                <div className="font-display text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5 truncate">
                  {multipleTotalWonAmount > 0
                    ? formatBrlCurrency(multipleTotalWonAmount)
                    : formatBrlCurrency(0)}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Taxa de acertos
                </div>
                <div className="font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {multipleHitRatePct !== null ? `${multipleHitRatePct}%` : '—'}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Taxa de perdas
                </div>
                <div className="font-display text-2xl font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-0.5">
                  {multipleLossRatePct !== null ? `${multipleLossRatePct}%` : '—'}
                </div>
              </div>
            </div>

            {multipleSettledCount > 0 && (
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 px-3.5 py-2 text-xs tabular-nums">
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  Saldo líquido
                </span>
                <span
                  className={`font-mono text-sm font-bold ${
                    multipleNetBalance >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {`${multipleNetBalance >= 0 ? '+' : '-'}${formatBrlCurrency(
                    Math.abs(multipleNetBalance)
                  )}`}
                </span>
              </div>
            )}

            {multipleHistory.length > 0 && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <label
                  htmlFor="history-status-filter"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Filtrar status
                </label>
                <div className="relative min-w-[180px] flex-1 sm:flex-initial">
                  <select
                    id="history-status-filter"
                    aria-label="Filtrar bilhetes do histórico por status"
                    value={multipleFilter}
                    onChange={(e) =>
                      setMultipleFilter(
                        e.target.value as
                          | 'all'
                          | 'won'
                          | 'lost'
                          | 'cashed_out'
                          | 'cancelled'
                          | 'pending'
                      )
                    }
                    className="w-full min-h-[42px] pl-3 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500 transition-colors tabular-nums"
                  >
                    <option value="all">Todas ({multipleHistory.length})</option>
                    <option value="won">Acertos ({multipleWonCount})</option>
                    <option value="lost">Perdas ({multipleLostCount})</option>
                    <option value="cashed_out">
                      Cash-Out ({multipleCashedOutCount})
                    </option>
                    <option value="cancelled">
                      Canceladas ({multipleCancelledCount})
                    </option>
                    <option value="pending">
                      Pendentes ({multiplePendingCount})
                    </option>
                  </select>
                  <ChevronDown
                    className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>
              </div>
            )}
          </section>

          {/* Saved Hot Tips & Imported Bets List */}
          {filteredMultiples.length === 0 ? (
            <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 text-center space-y-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {multipleHistory.length === 0
                    ? 'Nenhuma aposta ou dica salva ainda'
                    : 'Nenhuma aposta neste filtro'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                  {multipleHistory.length === 0
                    ? 'Salve uma múltipla em Dicas quentes ou carregue um print do seu bilhete para acompanhar placares ao vivo, acertos e perdas.'
                    : 'Selecione outro filtro acima para visualizar as demais apostas salvas.'}
                </p>
              </div>
              {multipleHistory.length === 0 && (
                <button
                  type="button"
                  onClick={() => setIsUploadModalOpen(true)}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <ImagePlus className="w-4 h-4 shrink-0" />
                  <span>Carregar imagem de aposta</span>
                </button>
              )}
            </section>
          ) : (
            <div className="space-y-3.5">
              {filteredMultiples.map((item) => {
                const dateText = new Intl.DateTimeFormat('pt-BR', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(new Date(item.createdAt));

                const effective = computeEffectiveMultipleMetrics(item);
                const netValue = effective.netBalance;

                const cashOutOffer =
                  item.status === 'pending'
                    ? evaluateSlipCashOut(item, liveMatchesByEventId)
                    : null;
                const isConfirmingCashOut = confirmingCashOutId === item.id;
                const isExpanded = expandedSlipIds.has(item.id);
                const totalGamesCount = shouldGroupSlipByMatch(item)
                  ? groupLegsByMatch(item.legs).length
                  : item.legs.length;
                const startDateText = getSlipStartDateLabel(item, dateText);
                const isLegCancelled = (leg: MultipleHistoryLeg) =>
                  leg.status === 'cancelled' ||
                  leg.liveScore?.state === 'cancelled' ||
                  isCancelledStatusDetail(leg.liveScore?.statusDetail);
                const cancelledLegsCount = item.legs.filter(isLegCancelled).length;
                const wonLegsCount = item.legs.filter(
                  (l) => !isLegCancelled(l) && l.status === 'won'
                ).length;
                const lostLegsCount = item.legs.filter(
                  (l) => !isLegCancelled(l) && l.status === 'lost'
                ).length;
                const pendingLegsCount = Math.max(
                  0,
                  item.legs.length - wonLegsCount - lostLegsCount - cancelledLegsCount
                );
                const liveLegsCount = item.legs.filter(
                  (l) => !isLegCancelled(l) && l.liveScore?.state === 'in'
                ).length;
                const activeLegsCount = item.legs.length - cancelledLegsCount;
                const derivedSlipStatus: MultipleTipStatus =
                  item.status !== 'pending'
                    ? item.status
                    : lostLegsCount > 0
                      ? 'lost'
                      : activeLegsCount > 0 && wonLegsCount === activeLegsCount
                        ? 'won'
                        : activeLegsCount === 0 && cancelledLegsCount > 0
                          ? 'cancelled'
                          : 'pending';
                const statusMeta =
                  derivedSlipStatus === 'won'
                    ? {
                        label: 'Ganho',
                        borderClass: 'border-l-emerald-500 dark:border-l-emerald-400',
                        badgeClass:
                          'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/80 text-emerald-700 dark:text-emerald-300',
                        Icon: CheckCircle2,
                      }
                    : derivedSlipStatus === 'lost'
                      ? {
                          label: 'Perdido',
                          borderClass: 'border-l-rose-500 dark:border-l-rose-400',
                          badgeClass:
                            'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/80 text-rose-700 dark:text-rose-300',
                          Icon: XCircle,
                        }
                      : derivedSlipStatus === 'cashed_out'
                        ? {
                            label: 'Cash-Out',
                            borderClass: 'border-l-sky-500 dark:border-l-sky-400',
                            badgeClass:
                              'bg-sky-50 dark:bg-sky-950/60 border-sky-200 dark:border-sky-800/80 text-sky-700 dark:text-sky-300',
                            Icon: Wallet,
                          }
                        : derivedSlipStatus === 'cancelled'
                          ? {
                              label: 'Cancelado',
                              borderClass: 'border-l-slate-400 dark:border-l-slate-500',
                              badgeClass:
                                'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300',
                              Icon: Ban,
                            }
                          : {
                              label: 'Pendente',
                              borderClass: 'border-l-amber-400 dark:border-l-amber-500',
                              badgeClass:
                                'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300',
                              Icon: Clock,
                            };
                const StatusIcon = statusMeta.Icon;
                const hasRealCashOut =
                  item.status === 'cashed_out' &&
                  typeof item.cashedOutAmount === 'number';
                const hasEligibleLiveCashOut =
                  item.status === 'pending' &&
                  derivedSlipStatus === 'pending' &&
                  Boolean(cashOutOffer && cashOutOffer.eligible);

                if (!isExpanded) {
                  return (
                    <article
                      key={item.id}
                      className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 border-l-4 ${statusMeta.borderClass} p-3.5 sm:p-4 space-y-3 transition-colors hover:border-slate-300 dark:hover:border-slate-700`}
                    >
                      {/* Top Evolution Bar: Overall Slip Status + Live Per-Leg Counts + Mostrar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 min-w-0 tabular-nums">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold shrink-0 ${statusMeta.badgeClass}`}
                          >
                            <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>{statusMeta.label}</span>
                          </span>

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold">
                            {wonLegsCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                <span
                                  className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  {wonLegsCount}{' '}
                                  {wonLegsCount === 1 ? 'ganho' : 'ganhos'}
                                </span>
                              </span>
                            )}
                            {lostLegsCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 whitespace-nowrap">
                                <span
                                  className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  {lostLegsCount}{' '}
                                  {lostLegsCount === 1 ? 'perdido' : 'perdidos'}
                                </span>
                              </span>
                            )}
                            {pendingLegsCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300 whitespace-nowrap">
                                <span
                                  className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  {pendingLegsCount}{' '}
                                  {pendingLegsCount === 1 ? 'pendente' : 'pendentes'}
                                </span>
                              </span>
                            )}
                            {cancelledLegsCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                <span
                                  className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  {cancelledLegsCount}{' '}
                                  {cancelledLegsCount === 1 ? 'cancelado' : 'cancelados'}
                                </span>
                              </span>
                            )}
                            {liveLegsCount > 0 && (
                              <span className="inline-flex items-center gap-1 font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{liveLegsCount} ao vivo</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleSlipVisibility(item.id)}
                          aria-expanded={false}
                          aria-label="Mostrar bilhete"
                          title="Mostrar bilhete"
                          className="min-h-[38px] px-2.5 sm:px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">Mostrar</span>
                        </button>
                      </div>

                      {/* Compact Metrics Row */}
                      <button
                        type="button"
                        onClick={() => toggleSlipVisibility(item.id)}
                        aria-expanded={false}
                        className="w-full min-w-0 text-left grid grid-cols-2 sm:grid-cols-4 lg:flex lg:flex-wrap lg:items-center gap-x-6 gap-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 tabular-nums"
                      >
                        <div className="min-w-0">
                          <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Total de jogos
                          </div>
                          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                            {totalGamesCount}{' '}
                            {totalGamesCount === 1 ? 'jogo' : 'jogos'}
                          </div>
                          {shouldGroupSlipByMatch(item) && (
                            <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300 mt-0.5 truncate">
                              {totalGamesCount === 1
                                ? `Combinada · ${item.legs.length} sel.`
                                : `Múlt. + Comb. · ${item.legs.length} sel.`}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Início
                          </div>
                          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                            {startDateText}
                          </div>
                        </div>

                        <div className="min-w-0">
                          <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Odd total
                          </div>
                          <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                            {effective.effectiveOdd.toFixed(2)}
                          </div>
                        </div>

                        <div className="min-w-0">
                          <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Ganho estimado
                          </div>
                          <div className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                            {formatBrlCurrency(effective.effectivePotentialReturn)}
                          </div>
                        </div>

                        {(hasRealCashOut || hasEligibleLiveCashOut) && (
                          <div className="min-w-0">
                            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                              Cash-Out
                            </div>
                            <div
                              className={`font-mono text-sm font-bold mt-0.5 truncate ${
                                hasRealCashOut
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {formatBrlCurrency(
                                hasRealCashOut
                                  ? (item.cashedOutAmount ?? 0)
                                  : (cashOutOffer?.cashOutAmount ?? 0)
                              )}
                            </div>
                          </div>
                        )}
                      </button>
                    </article>
                  );
                }

                return (
                  <article
                    key={item.id}
                    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 space-y-3.5"
                  >
                    {/* Header Row */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <CompetitionFlag
                            leagueSlug={item.leagueSlug}
                            competition={item.competition}
                            size="md"
                          />
                          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {item.competition}
                          </div>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {item.betType === 'sgp'
                            ? 'Criar Aposta (SGP) · '
                            : shouldGroupSlipByMatch(item)
                              ? 'Múltipla + Combinada · '
                              : ''}
                          {shouldGroupSlipByMatch(item) && (
                            <>
                              {groupLegsByMatch(item.legs).length}{' '}
                              {groupLegsByMatch(item.legs).length === 1 ? 'jogo' : 'jogos'} ·{' '}
                            </>
                          )}
                          {item.legs.length} {item.legs.length === 1 ? 'seleção' : 'seleções'}
                          {item.combinedProbabilityPct > 0 && (
                            <>
                              {' '}
                              · Prob.{' '}
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                                {item.combinedProbabilityPct}%
                              </span>
                            </>
                          )}{' '}
                          · {effective.hasCancelledLegs ? 'Odd ajustada' : 'Odd total'}{' '}
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {effective.effectiveOdd.toFixed(2)}
                          </span>
                          {effective.hasCancelledLegs &&
                            effective.effectiveOdd !== item.totalOdd && (
                              <span className="font-mono text-slate-400 dark:text-slate-500 line-through ml-1">
                                {item.totalOdd.toFixed(2)}
                              </span>
                            )}
                          {item.source === 'image' && (
                            <>
                              {' '}
                              ·{' '}
                              {item.bookmaker &&
                              !item.competition
                                .toLowerCase()
                                .includes(item.bookmaker.toLowerCase())
                                ? `${item.bookmaker} · `
                                : ''}
                              Importada por imagem
                            </>
                          )}{' '}
                          · Salva em {dateText}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                            item.status === 'won'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : item.status === 'lost'
                                ? 'text-rose-700 dark:text-rose-400'
                                : item.status === 'cashed_out'
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : item.status === 'cancelled'
                                    ? 'text-slate-600 dark:text-slate-300'
                                    : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.status === 'won' ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                          ) : item.status === 'lost' ? (
                            <XCircle className="w-4 h-4 shrink-0" />
                          ) : item.status === 'cashed_out' ? (
                            <Wallet className="w-4 h-4 shrink-0" />
                          ) : item.status === 'cancelled' ? (
                            <Ban className="w-4 h-4 shrink-0" />
                          ) : (
                            <Clock className="w-4 h-4 shrink-0" />
                          )}
                          <span>
                            {item.status === 'won'
                              ? 'Acerto'
                              : item.status === 'lost'
                                ? 'Perda'
                                : item.status === 'cashed_out'
                                  ? 'Cash-Out'
                                  : item.status === 'cancelled'
                                    ? 'Cancelada'
                                    : 'Pendente'}
                          </span>
                        </span>

                        <button
                          type="button"
                          onClick={() => toggleSlipVisibility(item.id)}
                          aria-expanded={true}
                          aria-label="Ocultar bilhete"
                          title="Ocultar bilhete"
                          className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <EyeOff className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">Ocultar</span>
                        </button>
                      </div>
                    </div>

                    {/* Financial Simulation Summary Row */}
                    <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3 text-xs tabular-nums">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.source === 'image' ? 'Valor apostado' : 'Valor simulado'}
                        </div>
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                          {formatBrlCurrency(item.stake)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.status === 'cashed_out'
                            ? 'Valor recebido (Cash-Out)'
                            : item.status === 'cancelled'
                              ? 'Reembolso (Adiada)'
                              : effective.hasCancelledLegs
                                ? 'Retorno ajustado'
                                : 'Retorno alvo'}
                        </div>
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                          {formatBrlCurrency(
                            item.status === 'cashed_out'
                              ? (item.cashedOutAmount ?? 0)
                              : effective.effectivePotentialReturn
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Resultado
                        </div>
                        <div
                          className={`font-mono font-bold mt-0.5 ${
                            item.status === 'won' ||
                            (item.status === 'cashed_out' && netValue >= 0)
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : item.status === 'lost' ||
                                  (item.status === 'cashed_out' && netValue < 0)
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {item.status === 'pending'
                            ? 'Em aberto'
                            : item.status === 'cancelled'
                              ? 'Anulada (R$ 0,00)'
                              : `${netValue >= 0 ? '+' : '-'}${formatBrlCurrency(
                                  Math.abs(netValue)
                                )}`}
                        </div>
                      </div>
                    </div>

                    {/* Early Cash-Out Banner when Pending */}
                    {item.status === 'pending' && cashOutOffer && (
                      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        {cashOutOffer.eligible ? (
                          <>
                            <div className="min-w-0 space-y-0.5 tabular-nums">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                                <Wallet className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                                <span>
                                  {cashOutOffer.reason} · Prob. ao vivo{' '}
                                  {cashOutOffer.liveWinProbPct}%
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Encerre agora por{' '}
                                <strong className="font-mono text-slate-800 dark:text-slate-200">
                                  {formatBrlCurrency(cashOutOffer.cashOutAmount)}
                                </strong>{' '}
                                (
                                <span
                                  className={`font-mono font-semibold ${
                                    cashOutOffer.isProfit
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {cashOutOffer.profitDelta >= 0 ? '+' : '-'}
                                  {formatBrlCurrency(
                                    Math.abs(cashOutOffer.profitDelta)
                                  )}
                                </span>
                                )
                              </div>
                            </div>
                            {isConfirmingCashOut ? (
                              <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onCashOutSlip(
                                      item.id,
                                      cashOutOffer.cashOutAmount
                                    );
                                    setConfirmingCashOutId(null);
                                  }}
                                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold tabular-nums whitespace-nowrap transition-colors"
                                >
                                  Confirmar{' '}
                                  {formatBrlCurrency(cashOutOffer.cashOutAmount)}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmingCashOutId(null)}
                                  className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmingCashOutId(item.id)}
                                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                                  cashOutOffer.isProfit
                                    ? 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                                    : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900'
                                }`}
                              >
                                <Wallet className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Cash-Out{' '}
                                  {formatBrlCurrency(cashOutOffer.cashOutAmount)}
                                </span>
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>{cashOutOffer.reason}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Legs Breakdown */}
                    {shouldGroupSlipByMatch(item) ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                        {groupLegsByMatch(item.legs).map((group, groupIdx) => {
                          const leg = group.firstLeg;
                          const allEntriesCancelled = group.entries.every(
                            ({ leg: entryLeg }) =>
                              entryLeg.status === 'cancelled' ||
                              entryLeg.liveScore?.state === 'cancelled' ||
                              isCancelledStatusDetail(entryLeg.liveScore?.statusDetail)
                          );
                          const liveEntry = group.entries.find(
                            ({ leg: entryLeg }) =>
                              entryLeg.status !== 'cancelled' &&
                              entryLeg.liveScore?.state === 'in'
                          )?.leg;
                          const postEntry = group.entries.find(
                            ({ leg: entryLeg }) =>
                              entryLeg.status !== 'cancelled' &&
                              (entryLeg.liveScore?.state === 'post' ||
                                entryLeg.actualScore !== undefined)
                          )?.leg;
                          const isLive = !allEntriesCancelled && Boolean(liveEntry);
                          const isPost =
                            !allEntriesCancelled && !isLive && Boolean(postEntry);
                          const scoreSource = liveEntry ?? postEntry ?? leg;
                          const displayScore = allEntriesCancelled
                            ? null
                            : isLive && scoreSource.liveScore
                              ? {
                                  homeGoals: scoreSource.liveScore.homeGoals,
                                  awayGoals: scoreSource.liveScore.awayGoals,
                                }
                              : scoreSource.actualScore
                                ? {
                                    homeGoals: scoreSource.actualScore.homeGoals,
                                    awayGoals: scoreSource.actualScore.awayGoals,
                                  }
                                : scoreSource.liveScore?.state === 'post'
                                  ? {
                                      homeGoals: scoreSource.liveScore.homeGoals,
                                      awayGoals: scoreSource.liveScore.awayGoals,
                                    }
                                  : null;

                          const statusLabel = allEntriesCancelled
                            ? scoreSource.liveScore?.statusDetail || 'Cancelada (Adiado)'
                            : isLive
                              ? scoreSource.liveScore?.statusDetail || 'Em andamento'
                              : isPost
                                ? scoreSource.liveScore?.statusDetail ||
                                  scoreSource.actualScore?.statusDetail ||
                                  'Finalizado'
                                : scoreSource.liveScore?.statusDetail || leg.dateLabel;

                          const hasXg =
                            leg.expectedGoalsHome > 0 || leg.expectedGoalsAway > 0;
                          const hasMetaLine =
                            hasXg ||
                            group.expectedCardsTotal !== null ||
                            group.expectedCornersTotal !== null;

                          return (
                            <article
                              key={`${item.id}-group-${group.key}-${groupIdx}`}
                              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                                allEntriesCancelled
                                  ? 'border-slate-300/90 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/70'
                                  : isLive
                                    ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/25 dark:bg-rose-950/15'
                                    : 'border-emerald-200/80 dark:border-emerald-900/70 bg-slate-50/70 dark:bg-slate-950/60'
                              }`}
                            >
                              <div className="space-y-2.5 min-w-0">
                                {/* Top header: competition + match status */}
                                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                    <CompetitionFlag
                                      leagueSlug={leg.leagueSlug || item.leagueSlug}
                                      competition={leg.competition || item.competition}
                                      size="sm"
                                    />
                                    <span className="truncate font-medium">
                                      Jogo {groupIdx + 1}
                                      {leg.competition ? ` · ${leg.competition}` : ''}
                                    </span>
                                  </span>

                                  {allEntriesCancelled ? (
                                    <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap">
                                      <Ban className="w-3 h-3 shrink-0" />
                                      <span>{statusLabel}</span>
                                    </span>
                                  ) : isLive ? (
                                    <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400 shrink-0 tabular-nums whitespace-nowrap">
                                      <span
                                        className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>AO VIVO · {statusLabel}</span>
                                    </span>
                                  ) : isPost ? (
                                    <span className="font-semibold text-slate-600 dark:text-slate-300 shrink-0 whitespace-nowrap">
                                      {statusLabel}
                                    </span>
                                  ) : (
                                    <span className="shrink-0 whitespace-nowrap tabular-nums">
                                      {statusLabel}
                                    </span>
                                  )}
                                </div>

                                {/* Stats line matching Dicas screenshot (cart. · esc. / xG) */}
                                {hasMetaLine && (
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {group.expectedCardsTotal !== null && (
                                      <span>
                                        {group.expectedCardsTotal.toFixed(1).replace('.', ',')} cart.
                                      </span>
                                    )}
                                    {group.expectedCardsTotal !== null &&
                                      group.expectedCornersTotal !== null && (
                                        <span aria-hidden="true">·</span>
                                      )}
                                    {group.expectedCornersTotal !== null && (
                                      <span>
                                        {group.expectedCornersTotal.toFixed(1).replace('.', ',')} esc.
                                      </span>
                                    )}
                                    {(group.expectedCardsTotal !== null ||
                                      group.expectedCornersTotal !== null) &&
                                      hasXg && <span aria-hidden="true">·</span>}
                                    {hasXg && (
                                      <span>
                                        xG {leg.expectedGoalsHome.toFixed(1)}–{leg.expectedGoalsAway.toFixed(1)}
                                      </span>
                                    )}
                                  </div>
                                )}

                                {/* 2-Row Team Scoreboard */}
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 min-w-0">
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
                                    {displayScore && (
                                      <span
                                        className={`font-mono text-sm font-bold tabular-nums shrink-0 min-w-[26px] text-center px-1.5 py-0.5 rounded-md ${
                                          isLive
                                            ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                            : 'bg-slate-200/70 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                                        }`}
                                      >
                                        {displayScore.homeGoals}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center justify-between gap-2 min-w-0">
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
                                    {displayScore && (
                                      <span
                                        className={`font-mono text-sm font-bold tabular-nums shrink-0 min-w-[26px] text-center px-1.5 py-0.5 rounded-md ${
                                          isLive
                                            ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                            : 'bg-slate-200/70 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                                        }`}
                                      >
                                        {displayScore.awayGoals}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Combined market picks connected with vertical dot-and-line style */}
                                <div className="pt-1.5 pb-0.5">
                                  {group.entries.map(({ leg: pick, legIdx }, entryIdx) => {
                                    const isPickCancelled =
                                      pick.status === 'cancelled' ||
                                      pick.liveScore?.state === 'cancelled' ||
                                      isCancelledStatusDetail(pick.liveScore?.statusDetail);
                                    const meta = inferLegCategory(pick);
                                    const liveSignal = getLiveLegPartialSignal(pick);
                                    const isFirst = entryIdx === 0;
                                    const isLast = entryIdx === group.entries.length - 1;
                                    const dotColorClass = isPickCancelled
                                      ? 'bg-slate-400 dark:bg-slate-500'
                                      : pick.status === 'won'
                                        ? 'bg-emerald-600 dark:bg-emerald-400'
                                        : pick.status === 'lost'
                                          ? 'bg-rose-600 dark:bg-rose-400'
                                          : 'bg-slate-900 dark:bg-slate-100';

                                    return (
                                      <div
                                        key={`${item.id}-${legIdx}`}
                                        className={`relative flex items-start gap-2.5 ${isLast ? '' : 'pb-3'}`}
                                      >
                                        <div className="relative flex flex-col items-center self-stretch w-3 shrink-0">
                                          {!isFirst && (
                                            <span
                                              className="absolute top-0 h-[10px] w-[1.5px] bg-slate-800/75 dark:bg-slate-300/55"
                                              aria-hidden="true"
                                            />
                                          )}
                                          <span
                                            className={`relative z-10 mt-[5px] w-2.5 h-2.5 rounded-full shrink-0 ${dotColorClass}`}
                                            aria-hidden="true"
                                          />
                                          {!isLast && (
                                            <span
                                              className="absolute top-[15px] bottom-0 w-[1.5px] bg-slate-800/75 dark:bg-slate-300/55"
                                              aria-hidden="true"
                                            />
                                          )}
                                        </div>

                                        <div className="min-w-0 flex-1 flex items-start justify-between gap-2">
                                          <div className="min-w-0">
                                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                              {meta.label}
                                            </div>
                                            <p
                                              className={`text-xs sm:text-[13px] font-bold leading-snug mt-0.5 ${
                                                isPickCancelled
                                                  ? 'text-slate-500 dark:text-slate-400 line-through'
                                                  : 'text-slate-900 dark:text-slate-100'
                                              }`}
                                            >
                                              {pick.marketLabel}
                                            </p>

                                            {isPickCancelled ? (
                                              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                                                Anulada · Odd 1.00
                                              </p>
                                            ) : (
                                              <>
                                                {(meta.category === 'cards' ||
                                                  meta.category === 'corners') &&
                                                  pick.statHighlight && (
                                                    <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                                                      {pick.statHighlight}
                                                    </p>
                                                  )}
                                                {liveSignal && (
                                                  <p
                                                    className={`text-[10px] font-semibold mt-0.5 ${
                                                      liveSignal.positive
                                                        ? 'text-emerald-700 dark:text-emerald-400'
                                                        : 'text-amber-700 dark:text-amber-400'
                                                    }`}
                                                  >
                                                    {liveSignal.label}
                                                  </p>
                                                )}
                                              </>
                                            )}
                                          </div>

                                          <div className="flex items-center gap-2 shrink-0 pt-0.5">
                                            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                              {pick.probabilityPct > 0 ? `${pick.probabilityPct}%` : ''}
                                              {pick.probabilityPct > 0 && pick.odd > 1 ? ' · ' : ''}
                                              {pick.odd > 1 ? `@${pick.odd.toFixed(2)}` : ''}
                                            </span>
                                            <LegStatusDot
                                              status={pick.status}
                                              isCancelled={isPickCancelled}
                                            />
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Bottom joint probability bar matching Dicas screenshot */}
                              {group.comboCombinedProbabilityPct > 0 && (
                                <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 px-2.5 py-1.5 text-[11px] tabular-nums">
                                  <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                                    {group.hasSavedJointProb
                                      ? 'Prob. conjunta (Poisson)'
                                      : 'Prob. combinada'}
                                  </span>
                                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                    {group.comboCombinedProbabilityPct}%
                                  </span>
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {item.legs.map((leg, legIdx) => {
                        const isLegCancelled =
                          leg.status === 'cancelled' ||
                          leg.liveScore?.state === 'cancelled' ||
                          isCancelledStatusDetail(leg.liveScore?.statusDetail);
                        const isLive =
                          !isLegCancelled && leg.liveScore?.state === 'in';
                        const isPost =
                          !isLegCancelled &&
                          (leg.liveScore?.state === 'post' ||
                            leg.actualScore !== undefined);
                        const displayScore = isLegCancelled
                          ? null
                          : isLive && leg.liveScore
                            ? {
                                homeGoals: leg.liveScore.homeGoals,
                                awayGoals: leg.liveScore.awayGoals,
                              }
                            : leg.actualScore
                              ? {
                                  homeGoals: leg.actualScore.homeGoals,
                                  awayGoals: leg.actualScore.awayGoals,
                                }
                              : leg.liveScore?.state === 'post'
                                ? {
                                    homeGoals: leg.liveScore.homeGoals,
                                    awayGoals: leg.liveScore.awayGoals,
                                  }
                                : null;

                        const liveSignal = getLiveLegPartialSignal(leg);
                        const statusLabel = isLegCancelled
                          ? leg.liveScore?.statusDetail || 'Cancelada (Adiado)'
                          : isLive
                            ? leg.liveScore?.statusDetail || 'Em andamento'
                            : isPost
                              ? leg.liveScore?.statusDetail ||
                                leg.actualScore?.statusDetail ||
                                'Finalizado'
                              : leg.liveScore?.statusDetail || leg.dateLabel;

                        return (
                          <div
                            key={`${item.id}-${legIdx}`}
                            className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 ${
                              isLegCancelled
                                ? 'border-slate-300/90 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/70'
                                : isLive
                                  ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/25 dark:bg-rose-950/15'
                                  : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                            }`}
                          >
                            <div className="min-w-0 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                  <CompetitionFlag
                                    leagueSlug={leg.leagueSlug || item.leagueSlug}
                                    competition={leg.competition || item.competition}
                                    size="sm"
                                  />
                                  <span className="truncate">
                                    Jogo {legIdx + 1}
                                    {leg.competition ? ` · ${leg.competition}` : ''}
                                  </span>
                                </span>

                                {isLegCancelled ? (
                                  <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap">
                                    <Ban className="w-3 h-3 shrink-0" />
                                    <span>{statusLabel}</span>
                                  </span>
                                ) : isLive ? (
                                  <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400 shrink-0 tabular-nums whitespace-nowrap">
                                    <span
                                      className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>AO VIVO · {statusLabel}</span>
                                  </span>
                                ) : isPost ? (
                                  <span className="font-semibold text-slate-600 dark:text-slate-300 shrink-0 whitespace-nowrap">
                                    {statusLabel}
                                  </span>
                                ) : (
                                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                                    {statusLabel}
                                  </span>
                                )}
                              </div>

                              {/* 2-Row Team Scoreboard */}
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 min-w-0">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <TeamCrest
                                      name={leg.homeTeam}
                                      shortCode={leg.homeShortCode}
                                      primaryColor={leg.homeColor || '#0F766E'}
                                      secondaryColor="#FFFFFF"
                                      logoUrl={leg.homeLogoUrl}
                                      size="xs"
                                    />
                                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                                      {leg.homeTeam}
                                    </span>
                                  </div>
                                  {displayScore && (
                                    <span
                                      className={`font-mono text-sm sm:text-base font-bold tabular-nums shrink-0 min-w-[26px] text-center px-1.5 py-0.5 rounded-md ${
                                        isLive
                                          ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                                      }`}
                                    >
                                      {displayScore.homeGoals}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center justify-between gap-2 min-w-0">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <TeamCrest
                                      name={leg.awayTeam}
                                      shortCode={leg.awayShortCode}
                                      primaryColor={leg.awayColor || '#1D4ED8'}
                                      secondaryColor="#FFFFFF"
                                      logoUrl={leg.awayLogoUrl}
                                      size="xs"
                                    />
                                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                                      {leg.awayTeam}
                                    </span>
                                  </div>
                                  {displayScore && (
                                    <span
                                      className={`font-mono text-sm sm:text-base font-bold tabular-nums shrink-0 min-w-[26px] text-center px-1.5 py-0.5 rounded-md ${
                                        isLive
                                          ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                                      }`}
                                    >
                                      {displayScore.awayGoals}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs tabular-nums">
                                <span
                                  className={`font-medium ${
                                    isLegCancelled
                                      ? 'text-slate-500 dark:text-slate-400 line-through'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {leg.marketLabel}
                                  {leg.odd > 1 ? ` · Odd ${leg.odd.toFixed(2)}` : ''}
                                  {leg.probabilityPct > 0 ? ` (${leg.probabilityPct}%)` : ''}
                                </span>
                                {isLegCancelled ? (
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                      Anulada · Odd 1.00
                                    </span>
                                    <LegStatusDot status={leg.status} isCancelled />
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-2 shrink-0">
                                    {liveSignal && (
                                      <span
                                        className={`text-[11px] font-semibold ${
                                          liveSignal.positive
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-amber-700 dark:text-amber-400'
                                        }`}
                                      >
                                        {liveSignal.label}
                                      </span>
                                    )}
                                    <LegStatusDot status={leg.status} />
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    )}

                    {/* Whole-Slip Actions */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                      {item.status === 'cashed_out' ? (
                        <div className="text-xs font-medium text-sky-700 dark:text-sky-400 flex items-center gap-1.5 flex-1">
                          <Wallet className="w-4 h-4 shrink-0" />
                          <span>
                            Aposta encerrada antecipadamente via Cash-Out
                            {item.cashedOutAt
                              ? ` em ${new Intl.DateTimeFormat('pt-BR', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                }).format(new Date(item.cashedOutAt))}`
                              : ''}
                          </span>
                        </div>
                      ) : (
                        <div
                          role="group"
                          aria-label="Definir status do bilhete"
                          className={`grid gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 w-full md:w-auto ${
                            item.status !== 'pending'
                              ? 'grid-cols-2 min-[460px]:grid-cols-4 md:inline-flex'
                              : 'grid-cols-3 md:inline-flex'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onResolveMultipleTip(item.id, 'won')}
                            className={`min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center transition-colors whitespace-nowrap ${
                              item.status === 'won'
                                ? 'bg-emerald-700 text-white shadow-xs'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                            }`}
                          >
                            Acerto
                          </button>
                          <button
                            type="button"
                            onClick={() => onResolveMultipleTip(item.id, 'lost')}
                            className={`min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center transition-colors whitespace-nowrap ${
                              item.status === 'lost'
                                ? 'bg-rose-700 text-white shadow-xs'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                            }`}
                          >
                            Perda
                          </button>
                          <button
                            type="button"
                            onClick={() => onResolveMultipleTip(item.id, 'cancelled')}
                            className={`min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center transition-colors whitespace-nowrap ${
                              item.status === 'cancelled'
                                ? 'bg-slate-600 text-white shadow-xs'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                            }`}
                          >
                            Cancelada
                          </button>
                          {item.status !== 'pending' && (
                            <button
                              type="button"
                              onClick={() => onResolveMultipleTip(item.id, 'pending')}
                              className="min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 inline-flex items-center justify-center transition-colors whitespace-nowrap"
                            >
                              Reabrir
                            </button>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
                        <button
                          type="button"
                          onClick={() => handleShareMultipleResult(item)}
                          disabled={generatingShareId === item.id}
                          className="flex-1 md:flex-initial min-h-[42px] px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                        >
                          {generatingShareId === item.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <Share2 className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>Compartilhar</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onDeleteMultipleItem(item.id)}
                          aria-label="Excluir dica salva"
                          title="Excluir dica salva"
                          className="min-h-[42px] min-w-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center transition-colors shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {renderSharePreview(item.id)}
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Calibration Summary (1X2 Analyses) */}
          <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                <h2 className="font-display text-[40px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                  Histórico e calibração do modelo
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Acompanhe placares ao vivo da web e compare previsões calculadas com os resultados reais.
                </p>
                {(liveAnalysisGamesCount > 0 || formattedLiveSync) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {liveAnalysisGamesCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400">
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          {liveAnalysisGamesCount}{' '}
                          {liveAnalysisGamesCount === 1
                            ? 'jogo ao vivo agora'
                            : 'jogos ao vivo agora'}
                        </span>
                      </span>
                    )}
                    {liveAnalysisGamesCount > 0 && formattedLiveSync && (
                      <span aria-hidden="true">·</span>
                    )}
                    {formattedLiveSync && (
                      <span>Placares atualizados às {formattedLiveSync}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {multipleCheckMessage && (
              <div className="mb-4 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
                {multipleCheckMessage}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Previsões salvas
                </div>
                <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {history.length}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Jogos finalizados
                </div>
                <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {finished.length}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-800/70 p-3">
                <div className="text-[11px] text-emerald-900 dark:text-emerald-200">
                  Taxa de acerto 1X2
                </div>
                <div className="font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {hitRatePct !== null ? `${hitRatePct}%` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Erro médio de gols
                </div>
                <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {avgGoalDiff !== null ? avgGoalDiff : '—'}
                </div>
              </div>
            </div>

            {leagues.length > 1 && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0">
                <button
                  type="button"
                  onClick={() => setFilterLeague('all')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                    filterLeague === 'all'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Todos ({history.length})
                </button>
                {leagues.map((league) => (
                  <button
                    key={league}
                    type="button"
                    onClick={() => setFilterLeague(league)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      filterLeague === league
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {league}
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* List of saved items */}
          {filteredAnalyses.length === 0 ? (
            <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 text-center">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Nenhuma previsão salva ainda
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                Analise um confronto na aba Modelos e toque em Salvar previsão para acompanhar sua taxa de acerto por campeonato.
              </p>
            </section>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {filteredAnalyses.map((item) => {
                const isEditing = editingId === item.id;
                const isCancelled = isAnalysisCancelled(item);
                const isLive = !isCancelled && item.liveScore?.state === 'in';
                const hasResult = !isCancelled && item.actualScore !== undefined;
                const isHit =
                  hasResult &&
                  item.actualScore &&
                  getPredictedFavorite(item) ===
                    getActualOutcome(
                      item.actualScore.homeGoals,
                      item.actualScore.awayGoals
                    );

                const livePartialMatches =
                  isLive && item.liveScore
                    ? getPredictedFavorite(item) ===
                      getActualOutcome(
                        item.liveScore.homeGoals,
                        item.liveScore.awayGoals
                      )
                    : null;

                const shownScore = isCancelled
                  ? null
                  : isLive && item.liveScore
                    ? {
                        homeGoals: item.liveScore.homeGoals,
                        awayGoals: item.liveScore.awayGoals,
                      }
                    : hasResult && item.actualScore
                      ? {
                          homeGoals: item.actualScore.homeGoals,
                          awayGoals: item.actualScore.awayGoals,
                        }
                      : null;

                const dateText = new Intl.DateTimeFormat('pt-BR', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(new Date(item.createdAt));

                return (
                  <article
                    key={item.id}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                      isLive
                        ? 'bg-white dark:bg-slate-900 border-rose-200 dark:border-rose-900/70'
                        : isCancelled
                          ? 'bg-slate-50/70 dark:bg-slate-900/80 border-slate-300/90 dark:border-slate-700'
                          : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 min-w-0 truncate">
                          <CompetitionFlag
                            leagueSlug={item.liveScore?.leagueSlug}
                            competition={item.competition}
                            size="sm"
                          />
                          <span className="truncate">
                            {item.competition} · {dateText}
                          </span>
                        </span>

                        {isCancelled ? (
                          <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap">
                            <Ban className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {item.liveScore?.statusDetail || 'Cancelada (Adiado)'}
                            </span>
                          </span>
                        ) : isLive ? (
                          <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400 shrink-0 tabular-nums whitespace-nowrap">
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              AO VIVO · {item.liveScore?.statusDetail || 'Em andamento'}
                            </span>
                          </span>
                        ) : hasResult ? (
                          <span
                            className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                              isHit
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {isHit ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" />
                            )}
                            <span>{isHit ? 'Acertou 1X2' : 'Divergiu'}</span>
                          </span>
                        ) : item.liveScore?.statusDetail ? (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums whitespace-nowrap">
                            {item.liveScore.statusDetail}
                          </span>
                        ) : null}
                      </div>

                      {/* 2-Row Team Scoreboard for 1X2 Analysis */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <TeamCrest
                              name={item.homeTeam.name}
                              shortCode={item.homeTeam.shortCode}
                              primaryColor={item.homeTeam.primaryColor}
                              secondaryColor={item.homeTeam.secondaryColor}
                              logoUrl={item.homeTeam.logoUrl}
                              size="sm"
                            />
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.homeTeam.name}
                            </span>
                          </div>
                          {shownScore && (
                            <span
                              className={`font-mono text-base font-bold tabular-nums shrink-0 min-w-[30px] text-center px-2 py-0.5 rounded-lg ${
                                isLive
                                  ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                  : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                              }`}
                            >
                              {shownScore.homeGoals}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <TeamCrest
                              name={item.awayTeam.name}
                              shortCode={item.awayTeam.shortCode}
                              primaryColor={item.awayTeam.primaryColor}
                              secondaryColor={item.awayTeam.secondaryColor}
                              logoUrl={item.awayTeam.logoUrl}
                              size="sm"
                            />
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.awayTeam.name}
                            </span>
                          </div>
                          {shownScore && (
                            <span
                              className={`font-mono text-base font-bold tabular-nums shrink-0 min-w-[30px] text-center px-2 py-0.5 rounded-lg ${
                                isLive
                                  ? 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300'
                                  : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                              }`}
                            >
                              {shownScore.awayGoals}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          {item.predictedHomePct}% · {item.predictedDrawPct}% ·{' '}
                          {item.predictedAwayPct}% · Placar {item.mostLikelyScore}
                        </span>
                        {livePartialMatches !== null && (
                          <span
                            className={`font-sans text-[11px] font-semibold ${
                              livePartialMatches
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {livePartialMatches
                              ? 'Parcial: favorável'
                              : 'Parcial: divergindo'}
                          </span>
                        )}
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                            <span className="font-mono font-semibold">
                              {item.homeTeam.shortCode}
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={20}
                              value={homeInput}
                              onChange={(e) => setHomeInput(e.target.value)}
                              className="w-16 min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-center font-mono font-semibold text-slate-900 dark:text-slate-100"
                            />
                          </label>
                          <span className="text-xs font-mono text-slate-400 dark:text-slate-500">
                            x
                          </span>
                          <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                            <input
                              type="number"
                              min={0}
                              max={20}
                              value={awayInput}
                              onChange={(e) => setAwayInput(e.target.value)}
                              className="w-16 min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-center font-mono font-semibold text-slate-900 dark:text-slate-100"
                            />
                            <span className="font-mono font-semibold">
                              {item.awayTeam.shortCode}
                            </span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto justify-end">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => submitScore(item.id)}
                            className="min-h-[44px] px-4 rounded-xl text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white"
                          >
                            Confirmar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              className={`${
                                item.snapshot ? '' : 'col-span-2'
                              } min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 inline-flex items-center justify-center gap-1.5 whitespace-nowrap`}
                            >
                              <Edit3 className="w-3.5 h-3.5 shrink-0" />
                              <span>{hasResult ? 'Editar placar' : 'Registrar placar'}</span>
                            </button>

                            {item.snapshot && (
                              <button
                                type="button"
                                onClick={() => onLoadSnapshot(item)}
                                className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200/80 dark:border-emerald-800 inline-flex items-center justify-center whitespace-nowrap"
                              >
                                Abrir análise
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                            <button
                              type="button"
                              onClick={() => handleShareAnalysisResult(item)}
                              disabled={generatingShareId === item.id}
                              className="flex-1 sm:flex-initial min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                            >
                              {generatingShareId === item.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Share2 className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>Compartilhar</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => onDeleteItem(item.id)}
                              aria-label="Excluir previsão"
                              title="Excluir previsão"
                              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center transition-colors shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {renderSharePreview(item.id)}
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      <BetSlipUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onSaveBetSlip={(item) => {
          onImportBetSlip(item);
          setSection('multiple');
          setMultipleFilter('all');
        }}
      />
    </div>
  );
};
