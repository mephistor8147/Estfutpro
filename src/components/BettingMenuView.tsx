import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookmarkCheck,
  Check,
  Clock,
  Layers,
  Lock,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Ticket,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BettingMarketKey,
  DailyBetOddsMatch,
  DailyBetsResponse,
  MultipleBetType,
  MultipleHistoryItem,
} from '../types/football.ts';
import {
  checkSgpLegCompatibility,
  computeCorrelatedSgpQuote,
  evaluateSlipCashOut,
  type SgpLegCandidate,
} from '../lib/sportsbookEngine.ts';
import { formatBrlCurrency } from '../lib/shareMultipleImage.ts';

export interface BetSlipSelection {
  match: DailyBetOddsMatch;
  marketKey: BettingMarketKey;
  marketLabel: string;
  odd: number;
  probabilityPct: number;
}

export type BetSlipItem =
  | {
      kind: 'single';
      id: string;
      match: DailyBetOddsMatch;
      marketKey: BettingMarketKey;
      marketLabel: string;
      odd: number;
      probabilityPct: number;
    }
  | {
      kind: 'sgp';
      id: string;
      match: DailyBetOddsMatch;
      sgpLegs: SgpLegCandidate[];
      odd: number;
      probabilityPct: number;
      correlationSummary: string;
    };

interface BettingMenuViewProps {
  data: DailyBetsResponse | null;
  loading: boolean;
  error: string | null;
  oddsMarginPct: number;
  minTipProbabilityPct: number;
  pendingSlips: MultipleHistoryItem[];
  canUseHistory?: boolean;
  onRefresh: () => void;
  onAnalyzeMatch: (match: DailyBetOddsMatch) => void;
  onSaveBetSlip: (payload: {
    selections: BetSlipSelection[];
    betType: MultipleBetType;
    sgpMatchTitle?: string;
    stake: number;
    totalOdd: number;
    potentialReturn: number;
    combinedProbabilityPct: number;
  }) => boolean | void;
  onCashOutSlip: (itemId: string, cashOutAmount: number) => void;
}

const TeamAvatar: React.FC<{
  name: string;
  shortCode: string;
  logoUrl?: string;
  color: string;
}> = ({ name, shortCode, logoUrl, color }) => {
  const [failed, setFailed] = useState(false);
  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={name}
        onError={() => setFailed(true)}
        className="w-7 h-7 object-contain shrink-0"
      />
    );
  }
  return (
    <span
      className="w-7 h-7 rounded-lg text-[10px] font-bold text-white flex items-center justify-center shrink-0"
      style={{ backgroundColor: color || '#0F766E' }}
    >
      {shortCode.slice(0, 3)}
    </span>
  );
};

type BettingMarketCategory =
  | 'principais'
  | 'live_next_goal'
  | 'goals'
  | 'double_chance'
  | 'btts'
  | 'cards'
  | 'corners';

const BASE_MARKET_CATEGORY_TABS: {
  id: BettingMarketCategory;
  label: string;
  shortLabel: string;
  liveOnly?: boolean;
}[] = [
  { id: 'principais', label: 'Principais', shortLabel: 'Principais' },
  {
    id: 'live_next_goal',
    label: 'Ao Vivo · Próx. Gol',
    shortLabel: 'Próx. Gol',
    liveOnly: true,
  },
  { id: 'goals', label: 'Mais / Menos Gols', shortLabel: 'Gols +/-' },
  { id: 'double_chance', label: 'Dupla Chance', shortLabel: 'Dupla Chance' },
  { id: 'btts', label: 'Ambos Marcam', shortLabel: 'Ambos Marcam' },
  { id: 'cards', label: 'Mais / Menos Cartões', shortLabel: 'Cartões +/-' },
  { id: 'corners', label: 'Mais / Menos Escanteios', shortLabel: 'Escanteios +/-' },
];

interface OddButtonOption {
  key: BettingMarketKey;
  short: string;
  label: string;
  odd: number;
  prob: number;
}

const STAKE_PRESETS = [10, 25, 50, 100];
const MAX_SLIP_ITEMS = 15;
const MAX_SLIP_LEGS = 20;

function parseLocaleDecimal(raw: string): number {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return 0;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? num : NaN;
}

export const BettingMenuView: React.FC<BettingMenuViewProps> = ({
  data,
  loading,
  error,
  oddsMarginPct,
  minTipProbabilityPct,
  pendingSlips,
  canUseHistory = false,
  onRefresh,
  onAnalyzeMatch,
  onSaveBetSlip,
  onCashOutSlip,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLeague, setSelectedLeague] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'live' | 'pre'>('all');
  const [globalMarketTab, setGlobalMarketTab] =
    useState<BettingMarketCategory>('principais');
  const [matchTabOverrides, setMatchTabOverrides] = useState<
    Record<string, BettingMarketCategory>
  >({});

  const [slipItems, setSlipItems] = useState<BetSlipItem[]>([]);
  const [sgpActiveMatchId, setSgpActiveMatchId] = useState<string | null>(null);
  const [sgpDraftByMatch, setSgpDraftByMatch] = useState<
    Record<string, SgpLegCandidate[]>
  >({});

  const [slipPanelTab, setSlipPanelTab] = useState<'slip' | 'open'>('slip');
  const [stakeInput, setStakeInput] = useState('25');
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [slipError, setSlipError] = useState<string | null>(null);
  const [cashOutFeedback, setCashOutFeedback] = useState<string | null>(null);
  const [confirmingCashOutId, setConfirmingCashOutId] = useState<string | null>(
    null
  );
  const [isMobileSlipOpen, setIsMobileSlipOpen] = useState(false);

  const prevOddsRef = useRef<Map<string, number>>(new Map());
  const [oddShifts, setOddShifts] = useState<Record<string, 'up' | 'down'>>({});

  const matches = useMemo(() => data?.matches ?? [], [data]);
  const liveMatches = useMemo(
    () => matches.filter((m) => m.state === 'in'),
    [matches]
  );
  const liveCount = liveMatches.length;

  const liveMatchesByEventId = useMemo(() => {
    const map = new Map<string, DailyBetOddsMatch>();
    for (const m of matches) {
      map.set(m.eventId, m);
    }
    return map;
  }, [matches]);

  // Track live odd shifts when data updates
  useEffect(() => {
    if (matches.length === 0) return;
    const prevMap = prevOddsRef.current;
    const nextShifts: Record<string, 'up' | 'down'> = {};
    const nextMap = new Map<string, number>();

    const recordOdd = (eventId: string, key: string, odd: number) => {
      const id = `${eventId}:${key}`;
      nextMap.set(id, odd);
      const oldOdd = prevMap.get(id);
      if (oldOdd !== undefined && Math.abs(odd - oldOdd) >= 0.02) {
        nextShifts[id] = odd > oldOdd ? 'up' : 'down';
      }
    };

    for (const m of matches) {
      recordOdd(m.eventId, 'home', m.odds.home);
      recordOdd(m.eventId, 'draw', m.odds.draw);
      recordOdd(m.eventId, 'away', m.odds.away);
      recordOdd(m.eventId, 'dc_1x', m.odds.dc_1x);
      recordOdd(m.eventId, 'dc_x2', m.odds.dc_x2);
      recordOdd(m.eventId, 'dc_12', m.odds.dc_12);
      recordOdd(m.eventId, 'over15', m.odds.over15);
      recordOdd(m.eventId, 'under15', m.odds.under15);
      recordOdd(m.eventId, 'over25', m.odds.over25);
      recordOdd(m.eventId, 'under25', m.odds.under25);
      recordOdd(m.eventId, 'over35', m.odds.over35);
      recordOdd(m.eventId, 'under35', m.odds.under35);
      recordOdd(m.eventId, 'btts', m.odds.btts);
      recordOdd(m.eventId, 'btts_no', m.odds.btts_no);
      if (m.nextGoal) {
        recordOdd(m.eventId, 'next_goal_home', m.nextGoal.homeOdd);
        recordOdd(m.eventId, 'next_goal_none', m.nextGoal.noGoalOdd);
        recordOdd(m.eventId, 'next_goal_away', m.nextGoal.awayOdd);
      }
    }

    prevOddsRef.current = nextMap;
    if (Object.keys(nextShifts).length > 0) {
      setOddShifts(nextShifts);
      const timer = window.setTimeout(() => {
        setOddShifts({});
      }, 4500);
      return () => window.clearTimeout(timer);
    }
  }, [matches]);

  // Sync live odds inside slipItems when feed updates
  useEffect(() => {
    if (matches.length === 0) return;
    setSlipItems((prev) => {
      if (prev.length === 0) return prev;
      return prev.map((item) => {
        const freshMatch = liveMatchesByEventId.get(item.match.eventId);
        if (!freshMatch) return item;
        if (item.kind === 'single') {
          const freshOdd = getFreshOddForMarket(freshMatch, item.marketKey);
          const freshProb = getFreshProbForMarket(freshMatch, item.marketKey);
          return {
            ...item,
            match: freshMatch,
            odd: freshOdd ?? item.odd,
            probabilityPct: freshProb ?? item.probabilityPct,
          };
        }
        const updatedSgpLegs = item.sgpLegs.map((l) => ({
          ...l,
          odd: getFreshOddForMarket(freshMatch, l.marketKey) ?? l.odd,
          probabilityPct:
            getFreshProbForMarket(freshMatch, l.marketKey) ?? l.probabilityPct,
        }));
        const quote = computeCorrelatedSgpQuote({
          match: freshMatch,
          legs: updatedSgpLegs,
          oddsMarginPct,
        });
        return {
          ...item,
          match: freshMatch,
          sgpLegs: updatedSgpLegs,
          odd: quote.combinedOdd,
          probabilityPct: quote.jointProbabilityPct,
          correlationSummary: quote.correlationSummary,
        };
      });
    });
  }, [matches, liveMatchesByEventId, oddsMarginPct]);

  const handleGlobalMarketChange = (category: BettingMarketCategory) => {
    setGlobalMarketTab(category);
    setMatchTabOverrides({});
  };

  const setMatchMarketTab = (
    eventId: string,
    category: BettingMarketCategory
  ) => {
    setMatchTabOverrides((prev) => ({ ...prev, [eventId]: category }));
  };

  const leagues = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of matches) {
      if (!map.has(m.leagueSlug)) {
        map.set(m.leagueSlug, m.competition);
      }
    }
    return Array.from(map.entries()).map(([slug, label]) => ({ slug, label }));
  }, [matches]);

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (selectedLeague !== 'all' && m.leagueSlug !== selectedLeague) {
        return false;
      }
      if (statusFilter === 'live' && m.state !== 'in') return false;
      if (statusFilter === 'pre' && m.state !== 'pre') return false;
      if (!q) return true;
      return (
        m.homeTeam.toLowerCase().includes(q) ||
        m.awayTeam.toLowerCase().includes(q) ||
        m.competition.toLowerCase().includes(q)
      );
    });
  }, [matches, searchQuery, selectedLeague, statusFilter]);

  const visibleGlobalTabs = useMemo(
    () =>
      BASE_MARKET_CATEGORY_TABS.filter((t) => !t.liveOnly || liveCount > 0),
    [liveCount]
  );

  const toggleSingleSelection = (
    match: DailyBetOddsMatch,
    marketKey: BettingMarketKey,
    marketLabel: string,
    odd: number,
    probabilityPct: number
  ) => {
    setSavedFeedback(false);
    setSlipPanelTab('slip');

    // If SGP builder is currently active on this match, toggle inside SGP draft instead
    if (sgpActiveMatchId === match.eventId) {
      setSgpDraftByMatch((prev) => {
        const currentLegs = prev[match.eventId] || [];
        const existsIdx = currentLegs.findIndex(
          (l) => l.marketKey === marketKey
        );
        if (existsIdx >= 0) {
          return {
            ...prev,
            [match.eventId]: currentLegs.filter((_, i) => i !== existsIdx),
          };
        }
        if (currentLegs.length >= 6) return prev;
        const compat = checkSgpLegCompatibility(currentLegs, marketKey, match);
        if (!compat.compatible) return prev;
        return {
          ...prev,
          [match.eventId]: [
            ...currentLegs,
            { marketKey, marketLabel, odd, probabilityPct },
          ],
        };
      });
      return;
    }

    setSlipError(null);
    setSlipItems((prev) => {
      const existingIdx = prev.findIndex(
        (s) => s.match.eventId === match.eventId
      );
      if (existingIdx >= 0) {
        const current = prev[existingIdx];
        if (current.kind === 'single' && current.marketKey === marketKey) {
          return prev.filter((_, idx) => idx !== existingIdx);
        }
        const next = [...prev];
        next[existingIdx] = {
          kind: 'single',
          id: match.eventId,
          match,
          marketKey,
          marketLabel,
          odd,
          probabilityPct,
        };
        return next;
      }
      if (prev.length >= MAX_SLIP_ITEMS) {
        setSlipError(`Limite de ${MAX_SLIP_ITEMS} jogos por bilhete atingido.`);
        return prev;
      }
      const currentLegsCount = prev.reduce(
        (sum, item) => sum + (item.kind === 'sgp' ? item.sgpLegs.length : 1),
        0
      );
      if (currentLegsCount + 1 > MAX_SLIP_LEGS) {
        setSlipError(`Limite máximo de ${MAX_SLIP_LEGS} seleções por bilhete atingido.`);
        return prev;
      }
      return [
        ...prev,
        {
          kind: 'single',
          id: match.eventId,
          match,
          marketKey,
          marketLabel,
          odd,
          probabilityPct,
        },
      ];
    });
  };

  const openOrToggleSgpMode = (match: DailyBetOddsMatch) => {
    if (sgpActiveMatchId === match.eventId) {
      setSgpActiveMatchId(null);
      return;
    }
    setSgpActiveMatchId(match.eventId);

    // Seed draft from existing slip selection or SGP bundle for this match if present
    setSgpDraftByMatch((prev) => {
      if (prev[match.eventId] && prev[match.eventId].length > 0) return prev;
      const existing = slipItems.find((s) => s.match.eventId === match.eventId);
      if (existing?.kind === 'sgp') {
        return { ...prev, [match.eventId]: [...existing.sgpLegs] };
      }
      if (existing?.kind === 'single') {
        return {
          ...prev,
          [match.eventId]: [
            {
              marketKey: existing.marketKey,
              marketLabel: existing.marketLabel,
              odd: existing.odd,
              probabilityPct: existing.probabilityPct,
            },
          ],
        };
      }
      return { ...prev, [match.eventId]: [] };
    });
  };

  const commitSgpToSlip = (match: DailyBetOddsMatch) => {
    const legs = sgpDraftByMatch[match.eventId] || [];
    if (legs.length < 2) return;
    const quote = computeCorrelatedSgpQuote({
      match,
      legs,
      oddsMarginPct,
    });
    setSavedFeedback(false);
    setSlipError(null);
    setSlipPanelTab('slip');
    const existingWithoutMatch = slipItems.filter(
      (s) => s.match.eventId !== match.eventId
    );
    if (existingWithoutMatch.length >= MAX_SLIP_ITEMS) {
      setSlipError(`Limite de ${MAX_SLIP_ITEMS} jogos por bilhete atingido.`);
      return;
    }
    const existingLegsWithoutMatch = existingWithoutMatch.reduce(
      (sum, item) => sum + (item.kind === 'sgp' ? item.sgpLegs.length : 1),
      0
    );
    if (existingLegsWithoutMatch + legs.length > MAX_SLIP_LEGS) {
      setSlipError(
        `Esta combinada ultrapassa o limite de ${MAX_SLIP_LEGS} seleções por bilhete.`
      );
      return;
    }
    setSlipItems([
      ...existingWithoutMatch,
      {
        kind: 'sgp',
        id: `sgp:${match.eventId}`,
        match,
        sgpLegs: legs,
        odd: quote.combinedOdd,
        probabilityPct: quote.jointProbabilityPct,
        correlationSummary: quote.correlationSummary,
      },
    ]);
    setSgpActiveMatchId(null);
  };

  const parsedStakeRaw = parseLocaleDecimal(stakeInput);
  const stakeValue = Number.isFinite(parsedStakeRaw) ? parsedStakeRaw : 0;

  const totalOdd = useMemo(() => {
    if (slipItems.length === 0) return 1;
    const raw = slipItems.reduce((acc, s) => acc * s.odd, 1);
    return Number(raw.toFixed(2));
  }, [slipItems]);

  const combinedProbabilityPct = useMemo(() => {
    if (slipItems.length === 0) return 0;
    const product = slipItems.reduce(
      (acc, s) => acc * (s.probabilityPct / 100),
      1
    );
    const pct = product * 100;
    return pct >= 1 ? Math.round(pct) : Number(pct.toFixed(1));
  }, [slipItems]);

  const potentialReturn = Number((stakeValue * totalOdd).toFixed(2));

  const flattenedLegsCount = useMemo(
    () =>
      slipItems.reduce(
        (sum, item) => sum + (item.kind === 'sgp' ? item.sgpLegs.length : 1),
        0
      ),
    [slipItems]
  );

  const resolvedSlipType: MultipleBetType = useMemo(() => {
    if (slipItems.length === 1 && slipItems[0].kind === 'sgp') return 'sgp';
    if (slipItems.length === 1 && slipItems[0].kind === 'single') return 'single';
    return 'multiple';
  }, [slipItems]);

  const handleSaveSlip = (): boolean => {
    setSlipError(null);
    if (slipItems.length === 0) return false;

    const flattenedSelections: BetSlipSelection[] = slipItems.flatMap((item) =>
      item.kind === 'single'
        ? [
            {
              match: item.match,
              marketKey: item.marketKey,
              marketLabel: item.marketLabel,
              odd: item.odd,
              probabilityPct: item.probabilityPct,
            },
          ]
        : item.sgpLegs.map((leg) => ({
            match: item.match,
            marketKey: leg.marketKey,
            marketLabel: leg.marketLabel,
            odd: leg.odd,
            probabilityPct: leg.probabilityPct,
          }))
    );

    if (flattenedSelections.length === 0 || flattenedSelections.length > MAX_SLIP_LEGS) {
      setSlipError(`O bilhete deve ter entre 1 e ${MAX_SLIP_LEGS} seleções.`);
      return false;
    }
    if (flattenedSelections.some((s) => !Number.isFinite(s.odd) || s.odd < 1 || s.odd > 10000)) {
      setSlipError('Há uma odd inválida no bilhete. Remova e adicione a seleção novamente.');
      return false;
    }
    if (!Number.isFinite(parsedStakeRaw) || stakeValue <= 0 || stakeValue > 10000000) {
      setSlipError('Informe um valor de aposta válido maior que R$ 0,00.');
      return false;
    }
    if (!Number.isFinite(totalOdd) || totalOdd < 1 || totalOdd > 100000) {
      setSlipError('Odd combinada fora do limite permitido (1,00 a 100.000,00).');
      return false;
    }
    if (!Number.isFinite(potentialReturn) || potentialReturn > 100000000) {
      setSlipError('Retorno potencial acima do limite máximo permitido.');
      return false;
    }

    const sgpMatchTitle =
      resolvedSlipType === 'sgp' && slipItems[0]
        ? `Criar Aposta · ${slipItems[0].match.homeShortCode} × ${slipItems[0].match.awayShortCode} (${slipItems[0].match.competition})`
        : undefined;

    const didSave = onSaveBetSlip({
      selections: flattenedSelections,
      betType: resolvedSlipType,
      sgpMatchTitle,
      stake: stakeValue,
      totalOdd,
      potentialReturn,
      combinedProbabilityPct,
    });
    if (didSave === false) {
      return false;
    }
    setSlipItems([]);
    setSlipError(null);
    setSavedFeedback(true);
    window.setTimeout(() => setSavedFeedback(false), 4000);
    return true;
  };

  const handleTriggerCashOut = (slipId: string, amount: number) => {
    onCashOutSlip(slipId, amount);
    setConfirmingCashOutId(null);
    setCashOutFeedback(`Cash-Out de ${formatBrlCurrency(amount)} confirmado!`);
    window.setTimeout(() => setCashOutFeedback(null), 4000);
  };

  const getSlipItemForMatch = (eventId: string) =>
    slipItems.find((s) => s.match.eventId === eventId);

  const buildOptionsForCategory = (
    match: DailyBetOddsMatch,
    category: BettingMarketCategory
  ): OddButtonOption[] => {
    const p = match.probabilities;
    const o = match.odds;

    if (category === 'live_next_goal') {
      if (!match.nextGoal) return [];
      return [
        {
          key: 'next_goal_home',
          short: `Próx. Gol ${match.homeShortCode}`,
          label: `Próximo gol: ${match.homeTeam}`,
          odd: match.nextGoal.homeOdd,
          prob: match.nextGoal.homeProbPct,
        },
        {
          key: 'next_goal_none',
          short: 'Sem mais gols',
          label: 'Próximo gol: Sem mais gols',
          odd: match.nextGoal.noGoalOdd,
          prob: match.nextGoal.noGoalProbPct,
        },
        {
          key: 'next_goal_away',
          short: `Próx. Gol ${match.awayShortCode}`,
          label: `Próximo gol: ${match.awayTeam}`,
          odd: match.nextGoal.awayOdd,
          prob: match.nextGoal.awayProbPct,
        },
      ];
    }

    if (category === 'double_chance') {
      return [
        {
          key: 'dc_1x',
          short: `1X · ${match.homeShortCode} ou Emp.`,
          label: `Dupla chance: ${match.homeTeam} ou Empate`,
          odd: o.dc_1x,
          prob: p.dcHomePct,
        },
        {
          key: 'dc_x2',
          short: `X2 · ${match.awayShortCode} ou Emp.`,
          label: `Dupla chance: ${match.awayTeam} ou Empate`,
          odd: o.dc_x2,
          prob: p.dcAwayPct,
        },
        {
          key: 'dc_12',
          short: `12 · ${match.homeShortCode} ou ${match.awayShortCode}`,
          label: `Dupla chance: ${match.homeTeam} ou ${match.awayTeam} (12)`,
          odd: o.dc_12,
          prob: p.dc12Pct,
        },
      ];
    }

    if (category === 'goals') {
      return [
        {
          key: 'over15',
          short: 'Mais de 1,5',
          label: 'Mais de 1,5 gols',
          odd: o.over15,
          prob: p.over15Pct,
        },
        {
          key: 'under15',
          short: 'Menos de 1,5',
          label: 'Menos de 1,5 gols',
          odd: o.under15,
          prob: p.under15Pct,
        },
        {
          key: 'over25',
          short: 'Mais de 2,5',
          label: 'Mais de 2,5 gols',
          odd: o.over25,
          prob: p.over25Pct,
        },
        {
          key: 'under25',
          short: 'Menos de 2,5',
          label: 'Menos de 2,5 gols',
          odd: o.under25,
          prob: p.under25Pct,
        },
        {
          key: 'over35',
          short: 'Mais de 3,5',
          label: 'Mais de 3,5 gols',
          odd: o.over35,
          prob: p.over35Pct,
        },
        {
          key: 'under35',
          short: 'Menos de 3,5',
          label: 'Menos de 3,5 gols',
          odd: o.under35,
          prob: p.under35Pct,
        },
      ];
    }

    if (category === 'btts') {
      return [
        {
          key: 'btts',
          short: 'Ambos Marcam: Sim',
          label: 'Ambas marcam: Sim',
          odd: o.btts,
          prob: p.bttsPct,
        },
        {
          key: 'btts_no',
          short: 'Ambos Marcam: Não',
          label: 'Ambas marcam: Não',
          odd: o.btts_no,
          prob: p.bttsNoPct,
        },
      ];
    }

    if (category === 'cards') {
      if (!match.cardsLines || match.cardsLines.length === 0) return [];
      return match.cardsLines.flatMap((line) => [
        {
          key: line.overKey,
          short: `+${line.line} Cartões`,
          label: line.overLabel,
          odd: line.overOdd,
          prob: line.overProbPct,
        },
        {
          key: line.underKey,
          short: `-${line.line} Cartões`,
          label: line.underLabel,
          odd: line.underOdd,
          prob: line.underProbPct,
        },
      ]);
    }

    if (category === 'corners') {
      if (!match.cornersLines || match.cornersLines.length === 0) return [];
      return match.cornersLines.flatMap((line) => [
        {
          key: line.overKey,
          short: `+${line.line} Escant.`,
          label: line.overLabel,
          odd: line.overOdd,
          prob: line.overProbPct,
        },
        {
          key: line.underKey,
          short: `-${line.line} Escant.`,
          label: line.underLabel,
          odd: line.underOdd,
          prob: line.underProbPct,
        },
      ]);
    }

    return [
      {
        key: 'home',
        short: 'Casa (1)',
        label: `Vitória ${match.homeTeam}`,
        odd: o.home,
        prob: p.homeWinPct,
      },
      {
        key: 'draw',
        short: 'Empate (X)',
        label: 'Empate',
        odd: o.draw,
        prob: p.drawPct,
      },
      {
        key: 'away',
        short: 'Fora (2)',
        label: `Vitória ${match.awayTeam}`,
        odd: o.away,
        prob: p.awayWinPct,
      },
      {
        key: 'over25',
        short: '+2,5 Gols',
        label: 'Mais de 2,5 gols',
        odd: o.over25,
        prob: p.over25Pct,
      },
      {
        key: 'btts',
        short: 'Ambas (Sim)',
        label: 'Ambas marcam: Sim',
        odd: o.btts,
        prob: p.bttsPct,
      },
    ];
  };

  const renderSlipBody = (isMobileDrawer = false) => (
    <div className="space-y-3.5">
      {/* Segmented Tabs inside Slip: Boletim | Apostas Abertas */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setSlipPanelTab('slip')}
          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap tabular-nums ${
            slipPanelTab === 'slip'
              ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <Ticket className="w-3.5 h-3.5 shrink-0" />
          <span>Boletim ({flattenedLegsCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setSlipPanelTab('open')}
          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap tabular-nums ${
            slipPanelTab === 'open'
              ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <Wallet className="w-3.5 h-3.5 shrink-0" />
          <span>Abertas ({pendingSlips.length})</span>
        </button>
      </div>

      {savedFeedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <BookmarkCheck className="w-4 h-4 shrink-0" />
          <span>Bilhete salvo em Apostas Abertas e Histórico!</span>
        </div>
      )}

      {cashOutFeedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Wallet className="w-4 h-4 shrink-0" />
          <span>{cashOutFeedback}</span>
        </div>
      )}

      {slipPanelTab === 'slip' ? (
        slipItems.length === 0 ? (
          <div className="py-6 text-center space-y-2">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Toque em qualquer odd para montar sua aposta simples, múltipla ou Criar Aposta (SGP).
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Combine múltiplos mercados no mesmo jogo usando o botão "Criar Aposta" em cada partida.
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {slipItems.map((item) => (
                <div
                  key={item.id}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {item.match.homeShortCode} × {item.match.awayShortCode}
                        {item.match.state === 'in' && item.match.homeScore !== undefined
                          ? ` (${item.match.homeScore}-${item.match.awayScore})`
                          : ''}{' '}
                        · {item.match.dateLabel}
                      </div>
                      {item.kind === 'single' ? (
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                          {item.marketLabel}
                        </div>
                      ) : (
                        <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 flex items-center gap-1">
                          <Layers className="w-3.5 h-3.5 shrink-0" />
                          <span>Criar Aposta · {item.sgpLegs.length} seleções</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        @{item.odd.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSlipItems((prev) =>
                            prev.filter((s) => s.id !== item.id)
                          )
                        }
                        aria-label="Remover seleção"
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {item.kind === 'sgp' && (
                    <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800 space-y-1">
                      {item.sgpLegs.map((leg) => (
                        <div
                          key={leg.marketKey}
                          className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300"
                        >
                          <span className="truncate">· {leg.marketLabel}</span>
                          <span className="font-mono tabular-nums text-slate-400 shrink-0">
                            @{leg.odd.toFixed(2)}
                          </span>
                        </div>
                      ))}
                      <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium pt-0.5">
                        {item.correlationSummary}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Modalidade
                </span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {resolvedSlipType === 'sgp'
                    ? 'Criar Aposta (SGP)'
                    : resolvedSlipType === 'single'
                      ? 'Aposta Simples'
                      : `Múltipla (${slipItems.length} jogos)`}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Probabilidade estimada
                </span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                  {combinedProbabilityPct}%
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Odd combinada total
                </span>
                <span className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  @{totalOdd.toFixed(2)}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Valor simulado / aposta (R$)
                  </label>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {STAKE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStakeInput(String(preset))}
                      className={`min-h-[34px] rounded-lg font-mono text-[11px] font-bold border transition-colors tabular-nums ${
                        stakeValue === preset
                          ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-400'
                      }`}
                    >
                      R$ {preset}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={stakeInput}
                  onChange={(e) => {
                    setStakeInput(e.target.value);
                    if (slipError) setSlipError(null);
                  }}
                  placeholder="25,00"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 tabular-nums"
                />
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60">
                <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Retorno potencial
                </span>
                <span className="font-mono text-base font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                  {formatBrlCurrency(potentialReturn)}
                </span>
              </div>

              {slipError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 rounded-xl px-3 py-2"
                >
                  {slipError}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const saved = handleSaveSlip();
                    if (saved && isMobileDrawer) setIsMobileSlipOpen(false);
                  }}
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <BookmarkCheck className="w-4 h-4 shrink-0" />
                  <span>Confirmar Aposta</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSlipItems([]);
                    setSlipError(null);
                    if (isMobileDrawer) setIsMobileSlipOpen(false);
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
                >
                  Limpar
                </button>
              </div>
            </div>
          </>
        )
      ) : pendingSlips.length === 0 ? (
        <div className="py-6 text-center space-y-1.5">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {canUseHistory
              ? 'Nenhuma aposta pendente no momento.'
              : 'Entre com sua conta Google para salvar apostas e acessar seu histórico.'}
          </p>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            {canUseHistory
              ? 'Confirme um bilhete para acompanhar o valor de Cash-Out antecipado em tempo real.'
              : 'Cada conta possui seu próprio registro individual de bilhetes e Cash-Out.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
          {pendingSlips.map((slip) => {
            const offer = evaluateSlipCashOut(slip, liveMatchesByEventId);
            const isConfirming = confirmingCashOutId === slip.id;
            const betTypeLabel =
              slip.betType === 'sgp'
                ? 'Criar Aposta'
                : slip.betType === 'single' || slip.legs.length === 1
                  ? 'Simples'
                  : `Múltipla (${slip.legs.length})`;

            return (
              <div
                key={slip.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                      <span>{betTypeLabel}</span>
                      {offer.hasLiveLeg && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse" />
                            AO VIVO
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                      {slip.competition}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                    @{slip.totalOdd.toFixed(2)}
                  </span>
                </div>

                <div className="space-y-1">
                  {slip.legs.map((leg, i) => {
                    const liveMatch = leg.eventId
                      ? liveMatchesByEventId.get(leg.eventId)
                      : undefined;
                    const liveH =
                      liveMatch?.state === 'in'
                        ? liveMatch.homeScore
                        : leg.liveScore?.state === 'in'
                          ? leg.liveScore.homeGoals
                          : undefined;
                    const liveA =
                      liveMatch?.state === 'in'
                        ? liveMatch.awayScore
                        : leg.liveScore?.state === 'in'
                          ? leg.liveScore.awayGoals
                          : undefined;
                    const liveClock =
                      liveMatch?.state === 'in'
                        ? liveMatch.dateLabel
                        : leg.liveScore?.state === 'in'
                          ? leg.liveScore.statusDetail
                          : undefined;

                    return (
                      <div
                        key={`${slip.id}-leg-${i}`}
                        className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300"
                      >
                        <span className="truncate">
                          {leg.homeShortCode} × {leg.awayShortCode} ·{' '}
                          <strong className="text-slate-800 dark:text-slate-100">
                            {leg.marketLabel}
                          </strong>
                        </span>
                        {leg.status === 'cancelled' ||
                        liveMatch?.state === 'cancelled' ||
                        leg.liveScore?.state === 'cancelled' ? (
                          <span className="text-slate-500 dark:text-slate-400 font-semibold shrink-0">
                            Cancelada
                          </span>
                        ) : liveH !== undefined && liveA !== undefined ? (
                          <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums shrink-0">
                            {liveH}-{liveA}
                            {liveClock ? ` (${liveClock})` : ''}
                          </span>
                        ) : leg.status === 'won' ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold shrink-0">
                            ✓
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 tabular-nums">
                  <span>Aposta {formatBrlCurrency(slip.stake)}</span>
                  <span>Alvo {formatBrlCurrency(slip.potentialReturn)}</span>
                </div>

                {offer.eligible ? (
                  <div className="pt-1 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
                        {offer.reason} ({offer.liveWinProbPct}%)
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          offer.isProfit
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {offer.profitDelta >= 0 ? '+' : '-'}
                        {formatBrlCurrency(Math.abs(offer.profitDelta))}
                      </span>
                    </div>

                    {isConfirming ? (
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleTriggerCashOut(slip.id, offer.cashOutAmount)
                          }
                          className="min-h-[44px] px-2.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold tabular-nums transition-colors"
                        >
                          Confirmar {formatBrlCurrency(offer.cashOutAmount)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingCashOutId(null)}
                          className="min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingCashOutId(slip.id)}
                        className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 tabular-nums transition-colors ${
                          offer.isProfit
                            ? 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900'
                        }`}
                      >
                        <Wallet className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Cash-Out {formatBrlCurrency(offer.cashOutAmount)}
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5 pt-1">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>{offer.reason}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div
      className={`space-y-4 ${
        (slipItems.length > 0 || pendingSlips.length > 0) && !isMobileSlipOpen
          ? 'pb-20 lg:pb-0'
          : ''
      }`}
    >
      {/* Cabeçalho e Filtros */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                Sportsbook · Jogos de hoje
              </h2>
              {liveCount > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse" />
                  <span>{liveCount} ao vivo</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
              {data?.dateLabel || 'Programação oficial de hoje'}
              {data?.sources?.includes('flashscore')
                ? data.sources.includes('espn')
                  ? ' · ESPN + Flashscore'
                  : ' · Flashscore'
                : ''}{' '}
              · In-play dinâmico, Criar Aposta (SGP) e Cash-Out (margem {oddsMarginPct}%)
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Atualizando odds...' : 'Atualizar odds'}</span>
          </button>
        </div>

        {/* Barra de filtros */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar time ou campeonato..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="sm:col-span-4">
            <select
              value={selectedLeague}
              onChange={(e) => setSelectedLeague(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              <option value="all">Todas as ligas ({matches.length})</option>
              {leagues.map((lg) => (
                <option key={lg.slug} value={lg.slug}>
                  {lg.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3 grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'live', label: `Ao vivo (${liveCount})` },
                { id: 'pre', label: 'Hoje' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`min-h-[36px] px-1 rounded-lg text-[10.5px] sm:text-[11px] font-semibold transition-colors whitespace-nowrap truncate tabular-nums ${
                  statusFilter === st.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {/* Seletor global de Mercado */}
        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 hidden sm:inline">
            Mercados:
          </span>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-x-auto w-full sm:w-auto">
            {visibleGlobalTabs.map((tab) => {
              const active = globalMarketTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleGlobalMarketChange(tab.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-emerald-700 dark:bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Live In-Play Spotlight Carousel */}
      {liveCount > 0 && statusFilter !== 'pre' && (
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              <h3 className="font-display text-[32px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                Ao Vivo Agora · Odds In-Play
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Atualização automática a cada 25s
            </span>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-1 snap-x snap-mandatory">
            {liveMatches.slice(0, 8).map((lm) => {
              const selectedItem = getSlipItemForMatch(lm.eventId);
              const quickOpts: OddButtonOption[] = lm.nextGoal && !lm.liveMarketsLocked
                ? [
                    {
                      key: 'next_goal_home',
                      short: `Próx. ${lm.homeShortCode}`,
                      label: `Próximo gol: ${lm.homeTeam}`,
                      odd: lm.nextGoal.homeOdd,
                      prob: lm.nextGoal.homeProbPct,
                    },
                    {
                      key: 'next_goal_none',
                      short: 'Sem gols',
                      label: 'Próximo gol: Sem mais gols',
                      odd: lm.nextGoal.noGoalOdd,
                      prob: lm.nextGoal.noGoalProbPct,
                    },
                    {
                      key: 'next_goal_away',
                      short: `Próx. ${lm.awayShortCode}`,
                      label: `Próximo gol: ${lm.awayTeam}`,
                      odd: lm.nextGoal.awayOdd,
                      prob: lm.nextGoal.awayProbPct,
                    },
                  ]
                : [
                    {
                      key: 'home',
                      short: '1',
                      label: `Vitória ${lm.homeTeam}`,
                      odd: lm.odds.home,
                      prob: lm.probabilities.homeWinPct,
                    },
                    {
                      key: 'draw',
                      short: 'X',
                      label: 'Empate',
                      odd: lm.odds.draw,
                      prob: lm.probabilities.drawPct,
                    },
                    {
                      key: 'away',
                      short: '2',
                      label: `Vitória ${lm.awayTeam}`,
                      odd: lm.odds.away,
                      prob: lm.probabilities.awayWinPct,
                    },
                  ];

              return (
                <div
                  key={`live-strip-${lm.eventId}`}
                  className="min-w-[255px] max-w-[82vw] sm:min-w-[295px] sm:max-w-none snap-start rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-slate-50/70 dark:bg-slate-950/70 p-3 space-y-2.5 shrink-0"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400 truncate font-medium">
                      {lm.competition}
                    </span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums shrink-0 inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse" />
                      {lm.dateLabel}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                        <span className="truncate">{lm.homeTeam}</span>
                        <span className="font-mono text-sm tabular-nums">
                          {lm.homeScore ?? 0}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                        <span className="truncate">{lm.awayTeam}</span>
                        <span className="font-mono text-sm tabular-nums">
                          {lm.awayScore ?? 0}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {quickOpts.map((opt) => {
                      const active =
                        selectedItem?.kind === 'single' &&
                        selectedItem.marketKey === opt.key;
                      const shift = oddShifts[`${lm.eventId}:${opt.key}`];
                      const settled = lm.liveSettledMarkets?.[opt.key];

                      return (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={Boolean(settled)}
                          onClick={() =>
                            toggleSingleSelection(
                              lm,
                              opt.key,
                              opt.label,
                              opt.odd,
                              opt.prob
                            )
                          }
                          className={`min-h-[44px] px-2 py-1 rounded-lg border text-left transition-colors flex flex-col justify-between disabled:opacity-50 ${
                            active
                              ? 'bg-emerald-700 dark:bg-emerald-600 border-emerald-700 text-white'
                              : shift === 'up'
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/50 border-emerald-500 text-slate-900 dark:text-slate-100'
                                : shift === 'down'
                                  ? 'bg-rose-50/70 dark:bg-rose-950/50 border-rose-500 text-slate-900 dark:text-slate-100'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-emerald-500/60 text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <span
                            className={`text-[10px] font-semibold truncate w-full ${
                              active
                                ? 'text-emerald-100'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {opt.short}
                          </span>
                          <span className="font-mono text-xs font-bold tabular-nums flex items-center gap-0.5">
                            {settled === 'locked' ? (
                              <Lock className="w-3 h-3" />
                            ) : (
                              opt.odd.toFixed(2)
                            )}
                            {shift === 'up' && (
                              <TrendingUp className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            )}
                            {shift === 'down' && (
                              <TrendingDown className="w-3 h-3 text-rose-600 dark:text-rose-400" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Grade principal: Lista de Jogos + Boletim Lateral */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-3">
          {loading && matches.length === 0 ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 animate-pulse h-44"
                />
              ))}
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-8 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nenhum jogo disponível encontrado para hoje com estes filtros.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Tente limpar a busca ou atualizar a lista oficial de jogos.
              </p>
            </div>
          ) : (
            filteredMatches.map((match) => {
              const slipItem = getSlipItemForMatch(match.eventId);
              const isSgpEditing = sgpActiveMatchId === match.eventId;
              const sgpDraftLegs = sgpDraftByMatch[match.eventId] || [];
              const sgpQuote =
                isSgpEditing && sgpDraftLegs.length >= 2
                  ? computeCorrelatedSgpQuote({
                      match,
                      legs: sgpDraftLegs,
                      oddsMarginPct,
                    })
                  : null;

              const isHighConf = match.recommendedProbPct >= minTipProbabilityPct;
              const matchTabs = BASE_MARKET_CATEGORY_TABS.filter(
                (t) => !t.liveOnly || match.state === 'in'
              );
              const rawCategory =
                matchTabOverrides[match.eventId] ?? globalMarketTab;
              const activeCategory =
                rawCategory === 'live_next_goal' && match.state !== 'in'
                  ? 'principais'
                  : rawCategory;
              const oddButtons = buildOptionsForCategory(match, activeCategory);

              const selectedKeysForMatch = new Set<BettingMarketKey>(
                isSgpEditing
                  ? sgpDraftLegs.map((l) => l.marketKey)
                  : slipItem?.kind === 'sgp'
                    ? slipItem.sgpLegs.map((l) => l.marketKey)
                    : slipItem?.kind === 'single'
                      ? [slipItem.marketKey]
                      : []
              );

              const selectedVisibleInTab = oddButtons.some((opt) =>
                selectedKeysForMatch.has(opt.key)
              );

              const gridClass =
                activeCategory === 'principais'
                  ? 'grid grid-cols-6 sm:grid-cols-5 gap-1.5 sm:gap-2'
                  : activeCategory === 'double_chance' ||
                      activeCategory === 'live_next_goal'
                    ? 'grid grid-cols-1 min-[420px]:grid-cols-3 gap-1.5 sm:gap-2'
                    : activeCategory === 'btts'
                      ? 'grid grid-cols-2 gap-1.5 sm:gap-2'
                      : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 sm:gap-2';

              return (
                <article
                  key={match.eventId}
                  className={`bg-white dark:bg-slate-900 rounded-2xl border p-4 transition-colors ${
                    isSgpEditing
                      ? 'border-emerald-500/80 dark:border-emerald-500/70'
                      : match.state === 'in'
                        ? 'border-rose-200/90 dark:border-rose-900/60 hover:border-rose-300 dark:hover:border-rose-800'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {/* Barra superior: Campeonato + Horário / Ao vivo */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                      {match.competition}
                    </span>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {isHighConf && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          <Sparkles className="w-3 h-3" />
                          Destaque {match.recommendedProbPct}%
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-mono font-bold tabular-nums ${
                          match.state === 'in'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {match.state === 'in' ? (
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        {match.dateLabel}
                      </span>
                    </div>
                  </div>

                  {/* Times */}
                  <div className="mt-3 space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TeamAvatar
                            name={match.homeTeam}
                            shortCode={match.homeShortCode}
                            logoUrl={match.homeLogoUrl}
                            color={match.homeColor}
                          />
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {match.homeTeam}
                          </span>
                        </div>
                        {match.state === 'in' && match.homeScore !== undefined && (
                          <span className="font-mono text-base font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                            {match.homeScore}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TeamAvatar
                            name={match.awayTeam}
                            shortCode={match.awayShortCode}
                            logoUrl={match.awayLogoUrl}
                            color={match.awayColor}
                          />
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {match.awayTeam}
                          </span>
                        </div>
                        {match.state === 'in' && match.awayScore !== undefined && (
                          <span className="font-mono text-base font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                            {match.awayScore}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="min-w-0 space-y-0.5">
                          <div className="tabular-nums">
                            {match.state === 'in' ? 'In-play: ' : 'Sugestão: '}
                            <strong className="text-slate-800 dark:text-slate-200">
                              {match.recommendedMarket}
                            </strong>{' '}
                            (@{match.recommendedOdd.toFixed(2)})
                          </div>
                          {typeof match.valueEdgePct === 'number' &&
                            match.valueEdgePct >= 2 &&
                            match.bestValueMarket &&
                            match.bookmakerOddForBestValue &&
                            match.fairOddForBestValue && (
                              <div className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                                Valor +{match.valueEdgePct.toFixed(1)}% em{' '}
                                {match.bestValueMarket} · Casa @
                                {match.bookmakerOddForBestValue.toFixed(2)} vs
                                Justa @{match.fairOddForBestValue.toFixed(2)}
                              </div>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
                          <button
                            type="button"
                            onClick={() => openOrToggleSgpMode(match)}
                            className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                              isSgpEditing
                                ? 'bg-emerald-700 dark:bg-emerald-600 border-emerald-700 text-white'
                                : slipItem?.kind === 'sgp'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60'
                            }`}
                          >
                            <Layers className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {isSgpEditing
                                ? 'Fechar Criar Aposta'
                                : slipItem?.kind === 'sgp'
                                  ? `Editar SGP (${slipItem.sgpLegs.length})`
                                  : 'Criar Aposta'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onAnalyzeMatch(match)}
                            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/40 sm:bg-transparent text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                          >
                            Analisar →
                          </button>
                        </div>
                      </div>
                  </div>

                  {/* Abas de mercado por confronto */}
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5">
                        {matchTabs.map((tab) => {
                          const isTabActive = activeCategory === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() =>
                                setMatchMarketTab(match.eventId, tab.id)
                              }
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                isTabActive
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {tab.shortLabel}
                            </button>
                          );
                        })}
                      </div>

                      {activeCategory === 'cards' &&
                        match.expectedCardsTotal !== null &&
                        match.expectedCardsTotal !== undefined && (
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            Média ESPN:{' '}
                            {match.expectedCardsTotal
                              .toFixed(1)
                              .replace('.', ',')}{' '}
                            cartões/jogo
                          </span>
                        )}

                      {activeCategory === 'corners' &&
                        match.expectedCornersTotal !== null &&
                        match.expectedCornersTotal !== undefined && (
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            Média ESPN:{' '}
                            {match.expectedCornersTotal
                              .toFixed(1)
                              .replace('.', ',')}{' '}
                            esc./jogo
                          </span>
                        )}
                    </div>

                    {!isSgpEditing && slipItem && !selectedVisibleInTab && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                        <span className="truncate">
                          Selecionado no boletim:{' '}
                          {slipItem.kind === 'single'
                            ? slipItem.marketLabel
                            : `Criar Aposta (${slipItem.sgpLegs.length} seleções)`}{' '}
                          (@{slipItem.odd.toFixed(2)})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSlipItems((prev) =>
                              prev.filter(
                                (item) => item.match.eventId !== match.eventId
                              )
                            )
                          }
                          className="text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 underline whitespace-nowrap shrink-0"
                        >
                          Remover
                        </button>
                      </div>
                    )}

                    {/* Grade de Odds clicáveis */}
                    {oddButtons.length > 0 ? (
                      <div className={gridClass}>
                        {oddButtons.map((opt, idx) => {
                          const isActive = selectedKeysForMatch.has(opt.key);
                          const settledState = match.liveSettledMarkets?.[opt.key];
                          const compatCheck =
                            isSgpEditing && !isActive
                              ? checkSgpLegCompatibility(
                                  sgpDraftLegs,
                                  opt.key,
                                  match
                                )
                              : { compatible: true };
                          const isDisabled =
                            Boolean(settledState) ||
                            (isSgpEditing && !isActive && !compatCheck.compatible);

                          const shift = oddShifts[`${match.eventId}:${opt.key}`];
                          const spanClass =
                            activeCategory === 'principais'
                              ? idx < 3
                                ? 'col-span-2 sm:col-span-1'
                                : 'col-span-3 sm:col-span-1'
                              : '';

                          return (
                            <button
                              key={opt.key}
                              type="button"
                              disabled={isDisabled}
                              title={
                                settledState === 'won'
                                  ? 'Mercado já vencedor ao vivo'
                                  : settledState === 'lost'
                                    ? 'Mercado já encerrado ao vivo'
                                    : settledState === 'locked'
                                      ? 'Mercado suspenso nos minutos finais'
                                      : !compatCheck.compatible
                                        ? compatCheck.reason
                                        : undefined
                              }
                              onClick={() =>
                                toggleSingleSelection(
                                  match,
                                  opt.key,
                                  opt.label,
                                  opt.odd,
                                  opt.prob
                                )
                              }
                              className={`${spanClass} min-h-[48px] px-1.5 sm:px-2.5 py-1.5 rounded-xl border text-left transition-colors flex flex-col justify-between disabled:opacity-45 disabled:cursor-not-allowed ${
                                isActive
                                  ? 'bg-emerald-700 dark:bg-emerald-600 border-emerald-700 dark:border-emerald-500 text-white'
                                  : settledState === 'won'
                                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                    : shift === 'up'
                                      ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-500 text-slate-900 dark:text-slate-100'
                                      : shift === 'down'
                                        ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-500 text-slate-900 dark:text-slate-100'
                                        : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-700 hover:border-emerald-500/60 text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              <span
                                className={`text-[10px] font-semibold truncate w-full ${
                                  isActive
                                    ? 'text-emerald-100'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {opt.short}
                              </span>
                              <div className="flex items-baseline justify-between gap-1 mt-0.5 w-full">
                                <span className="font-mono text-xs sm:text-sm font-bold tabular-nums inline-flex items-center gap-0.5">
                                  {settledState === 'won' ? (
                                    <span className="inline-flex items-center gap-0.5 text-xs">
                                      <Check className="w-3.5 h-3.5" /> Ganho
                                    </span>
                                  ) : settledState === 'lost' ? (
                                    <span className="text-xs">Encerr.</span>
                                  ) : settledState === 'locked' ? (
                                    <span className="inline-flex items-center gap-0.5 text-xs">
                                      <Lock className="w-3 h-3" /> Susp.
                                    </span>
                                  ) : (
                                    opt.odd.toFixed(2)
                                  )}
                                  {!settledState && shift === 'up' && (
                                    <TrendingUp className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  )}
                                  {!settledState && shift === 'down' && (
                                    <TrendingDown className="w-3 h-3 text-rose-600 dark:text-rose-400" />
                                  )}
                                </span>
                                {!settledState && (
                                  <span
                                    className={`text-[10px] font-mono tabular-nums ${
                                      isActive
                                        ? 'text-emerald-100'
                                        : 'text-slate-400 dark:text-slate-500'
                                    }`}
                                  >
                                    {opt.prob}%
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          Estatísticas oficiais de{' '}
                          {activeCategory === 'cards'
                            ? 'cartões'
                            : activeCategory === 'corners'
                              ? 'escanteios'
                              : 'próximo gol'}{' '}
                          indisponíveis para este confronto.
                        </span>
                        <button
                          type="button"
                          onClick={() => setMatchMarketTab(match.eventId, 'goals')}
                          className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                        >
                          Ver Gols +/-
                        </button>
                      </div>
                    )}

                    {/* SGP Builder Drawer inside the match card */}
                    {isSgpEditing && (
                      <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-200">
                            <Layers className="w-4 h-4 shrink-0" />
                            <span>
                              Criar Aposta (SGP) · Selecione de 2 a 6 mercados compatíveis
                            </span>
                          </div>
                          {sgpDraftLegs.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setSgpDraftByMatch((prev) => ({
                                  ...prev,
                                  [match.eventId]: [],
                                }))
                              }
                              className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                            >
                              Limpar seleção
                            </button>
                          )}
                        </div>

                        {sgpDraftLegs.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {sgpDraftLegs.map((leg) => (
                              <button
                                key={leg.marketKey}
                                type="button"
                                onClick={() =>
                                  setSgpDraftByMatch((prev) => ({
                                    ...prev,
                                    [match.eventId]: (
                                      prev[match.eventId] || []
                                    ).filter((l) => l.marketKey !== leg.marketKey),
                                  }))
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 text-[11px] font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 tabular-nums hover:border-rose-400"
                              >
                                <span>{leg.marketLabel}</span>
                                <span className="font-mono text-emerald-700 dark:text-emerald-400">
                                  @{leg.odd.toFixed(2)}
                                </span>
                                <X className="w-3 h-3 text-slate-400" />
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            Toque nas odds acima (alterne entre Principais, Gols +/-, Ambos Marcam, Cartões e Escanteios) para combinar no mesmo jogo.
                          </p>
                        )}

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1.5 border-t border-emerald-200/70 dark:border-emerald-800/60">
                          {sgpQuote ? (
                            <div className="text-xs tabular-nums">
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                Odd SGP{' '}
                                <strong className="font-mono text-sm text-emerald-700 dark:text-emerald-400">
                                  @{sgpQuote.combinedOdd.toFixed(2)}
                                </strong>
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {' '}
                                · Prob. conjunta {sgpQuote.jointProbabilityPct}% ·{' '}
                                {sgpQuote.correlationSummary}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Selecione pelo menos 2 mercados compatíveis neste jogo
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={sgpDraftLegs.length < 2}
                            onClick={() => commitSgpToSlip(match)}
                            className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Adicionar Criar Aposta ({sgpDraftLegs.length})
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Boletim de Apostas + Apostas Abertas (Desktop Sticky Sidebar) */}
        <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
          {renderSlipBody(false)}
        </aside>
      </div>

      {/* Mobile Floating Sportsbook Trigger Bar */}
      {(slipItems.length > 0 || pendingSlips.length > 0) && !isMobileSlipOpen && (
        <div className="lg:hidden fixed bottom-[calc(64px+env(safe-area-inset-bottom))] left-3 right-3 z-30">
          <button
            type="button"
            onClick={() => {
              if (slipItems.length === 0 && pendingSlips.length > 0) {
                setSlipPanelTab('open');
              } else {
                setSlipPanelTab('slip');
              }
              setIsMobileSlipOpen(true);
            }}
            className="w-full min-h-[48px] max-h-[54px] px-4 py-2 rounded-2xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 text-white shadow-lg flex items-center justify-between gap-2 text-xs font-semibold"
          >
            {slipItems.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-2 truncate">
                  <Ticket className="w-4 h-4 shrink-0" />
                  <span>
                    Boletim ({flattenedLegsCount}{' '}
                    {flattenedLegsCount === 1 ? 'seleção' : 'seleções'})
                  </span>
                </span>
                <span className="font-mono font-bold tabular-nums shrink-0">
                  @{totalOdd.toFixed(2)} · Ver cupom
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-2 truncate">
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>
                    Apostas abertas ({pendingSlips.length})
                  </span>
                </span>
                <span className="font-semibold shrink-0 inline-flex items-center gap-1">
                  <Activity className="w-3.5 h-3.5" />
                  Cash-Out
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Mobile Boletim & Cash-Out Bottom Sheet */}
      {isMobileSlipOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Boletim rápido e apostas abertas"
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsMobileSlipOpen(false);
          }}
        >
          <div className="w-full max-h-[88dvh] bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <span className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>
            <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Ticket className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="font-display text-[36px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                  Cupom &amp; Cash-Out
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileSlipOpen(false)}
                aria-label="Fechar boletim"
                className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {renderSlipBody(true)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function getFreshOddForMarket(
  match: DailyBetOddsMatch,
  key: BettingMarketKey
): number | undefined {
  switch (key) {
    case 'home':
    case 'draw':
    case 'away':
    case 'dc_1x':
    case 'dc_x2':
    case 'dc_12':
    case 'over15':
    case 'under15':
    case 'over25':
    case 'under25':
    case 'over35':
    case 'under35':
    case 'btts':
    case 'btts_no':
      return match.odds[key];
    case 'next_goal_home':
      return match.nextGoal?.homeOdd;
    case 'next_goal_none':
      return match.nextGoal?.noGoalOdd;
    case 'next_goal_away':
      return match.nextGoal?.awayOdd;
    default: {
      const cardOver = match.cardsLines?.find((l) => l.overKey === key);
      if (cardOver) return cardOver.overOdd;
      const cardUnder = match.cardsLines?.find((l) => l.underKey === key);
      if (cardUnder) return cardUnder.underOdd;
      const cornerOver = match.cornersLines?.find((l) => l.overKey === key);
      if (cornerOver) return cornerOver.overOdd;
      const cornerUnder = match.cornersLines?.find((l) => l.underKey === key);
      if (cornerUnder) return cornerUnder.underOdd;
      return undefined;
    }
  }
}

function getFreshProbForMarket(
  match: DailyBetOddsMatch,
  key: BettingMarketKey
): number | undefined {
  const p = match.probabilities;
  switch (key) {
    case 'home':
      return p.homeWinPct;
    case 'draw':
      return p.drawPct;
    case 'away':
      return p.awayWinPct;
    case 'dc_1x':
      return p.dcHomePct;
    case 'dc_x2':
      return p.dcAwayPct;
    case 'dc_12':
      return p.dc12Pct;
    case 'over15':
      return p.over15Pct;
    case 'under15':
      return p.under15Pct;
    case 'over25':
      return p.over25Pct;
    case 'under25':
      return p.under25Pct;
    case 'over35':
      return p.over35Pct;
    case 'under35':
      return p.under35Pct;
    case 'btts':
      return p.bttsPct;
    case 'btts_no':
      return p.bttsNoPct;
    case 'next_goal_home':
      return match.nextGoal?.homeProbPct;
    case 'next_goal_none':
      return match.nextGoal?.noGoalProbPct;
    case 'next_goal_away':
      return match.nextGoal?.awayProbPct;
    default: {
      const cardOver = match.cardsLines?.find((l) => l.overKey === key);
      if (cardOver) return cardOver.overProbPct;
      const cardUnder = match.cardsLines?.find((l) => l.underKey === key);
      if (cardUnder) return cardUnder.underProbPct;
      const cornerOver = match.cornersLines?.find((l) => l.overKey === key);
      if (cornerOver) return cornerOver.overProbPct;
      const cornerUnder = match.cornersLines?.find((l) => l.underKey === key);
      if (cornerUnder) return cornerUnder.underProbPct;
      return undefined;
    }
  }
}
