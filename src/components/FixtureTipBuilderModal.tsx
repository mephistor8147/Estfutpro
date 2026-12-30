import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Layers,
  Loader2,
  RefreshCw,
  Target,
  Ticket,
  X,
} from 'lucide-react';
import { calculatePoissonModel } from '../lib/poisson.ts';
import { formatBrlCurrency } from '../lib/shareMultipleImage.ts';
import {
  buildLegFromAnalysisPayload,
  buildSameGameCombosFromLegs,
} from '../lib/sportsbookEngine.ts';
import type {
  AnalysisResponsePayload,
  AppSettings,
  MultipleBetType,
  MultipleHistoryLeg,
  SerieAMultipleLeg,
  SuggestedFixture,
  SuperTipMarketCategory,
} from '../types/football.ts';
import { CompetitionFlag } from './CompetitionFlag.tsx';
import { TeamCrest } from './TeamCrest.tsx';

export type FixtureTipBuilderMode = 'single' | 'multiple' | 'multiple_combined';

export interface SaveCustomFixtureSlipPayload {
  signature: string;
  title: string;
  leagueSlug: string;
  betType: MultipleBetType;
  legs: MultipleHistoryLeg[];
  combinedProbabilityPct: number;
  totalOdd: number;
  stake: number;
  potentialReturn: number;
  notes: string;
}

interface FixtureTipBuilderModalProps {
  isOpen: boolean;
  initialMode: FixtureTipBuilderMode;
  fixtures: SuggestedFixture[];
  settings: AppSettings;
  savedSignatures: Set<string>;
  canUseHistory: boolean;
  onClose: () => void;
  onSaveSlip: (payload: SaveCustomFixtureSlipPayload) => void;
  onAnalyzeSingleFixture: (fixture: SuggestedFixture) => void;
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

function parseLocaleDecimal(raw: string): number {
  const trimmed = raw.trim().replace(/\s+/g, '');
  if (!trimmed) return 0;
  const cleaned =
    trimmed.includes(',') && trimmed.includes('.')
      ? trimmed.replace(/\./g, '').replace(',', '.')
      : trimmed.replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : NaN;
}

function computeFairOdd(probPct: number): number {
  return Number((100 / Math.max(5, Math.min(98, probPct))).toFixed(2));
}

function getFixtureSignatureKey(fx: SuggestedFixture): string {
  return `${fx.leagueSlug || 'world'}::${fx.homeTeam.toLowerCase()}::${fx.awayTeam.toLowerCase()}`;
}

export const FixtureTipBuilderModal: React.FC<FixtureTipBuilderModalProps> = ({
  isOpen,
  initialMode,
  fixtures,
  settings,
  savedSignatures,
  canUseHistory,
  onClose,
  onSaveSlip,
  onAnalyzeSingleFixture,
}) => {
  const [mode, setMode] = useState<FixtureTipBuilderMode>(initialMode);
  const [picksPerMatch, setPicksPerMatch] = useState<2 | 3 | 4>(2);
  const [includeCards, setIncludeCards] = useState(true);
  const [includeCorners, setIncludeCorners] = useState(true);
  const [stakeInput, setStakeInput] = useState('50');

  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [resolvedLegs, setResolvedLegs] = useState<SerieAMultipleLeg[]>([]);
  const [resolvedSourceFixtures, setResolvedSourceFixtures] = useState<SuggestedFixture[]>([]);
  const [failedFixtures, setFailedFixtures] = useState<string[]>([]);
  const [loadTrigger, setLoadTrigger] = useState(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const forceRefreshRef = useRef(false);

  const [legOddInputs, setLegOddInputs] = useState<string[]>([]);
  const [comboOddInputs, setComboOddInputs] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setSaveError(null);
      forceRefreshRef.current = false;
    }
  }, [isOpen, initialMode]);

  const fixturesKey = useMemo(
    () => fixtures.map(getFixtureSignatureKey).sort().join('|'),
    [fixtures]
  );

  useEffect(() => {
    if (!isOpen || fixtures.length === 0) return;

    let cancelled = false;
    const shouldForceRefresh = forceRefreshRef.current;
    forceRefreshRef.current = false;
    const run = async () => {
      setIsLoading(true);
      setResolvedLegs([]);
      setResolvedSourceFixtures([]);
      setFailedFixtures([]);
      setProgress({ done: 0, total: fixtures.length });

      const legsByIndex: Array<{ leg: SerieAMultipleLeg; fixture: SuggestedFixture } | null> =
        fixtures.map(() => null);
      const failures: string[] = [];
      let completed = 0;
      const concurrency = 3;
      let cursor = 0;

      const worker = async () => {
        while (cursor < fixtures.length && !cancelled) {
          const idx = cursor++;
          const fx = fixtures[idx];
          try {
            const res = await fetch('/api/analyze', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                homeTeam: fx.homeTeam,
                awayTeam: fx.awayTeam,
                competition: fx.competition,
                forceRefresh: shouldForceRefresh,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json?.data) {
              throw new Error(json?.error || 'Sem dados disponíveis');
            }
            const payload = json as AnalysisResponsePayload;
            const model = calculatePoissonModel(payload.data, settingsRef.current);
            legsByIndex[idx] = {
              leg: buildLegFromAnalysisPayload(fx, payload, model),
              fixture: fx,
            };
          } catch {
            failures.push(`${fx.homeTeam} × ${fx.awayTeam}`);
          } finally {
            completed += 1;
            if (!cancelled) {
              setProgress({ done: completed, total: fixtures.length });
            }
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, fixtures.length) }, () => worker())
      );

      if (!cancelled) {
        const entries = legsByIndex.filter(
          (entry): entry is { leg: SerieAMultipleLeg; fixture: SuggestedFixture } =>
            entry !== null
        );
        setResolvedLegs(entries.map((e) => e.leg));
        setResolvedSourceFixtures(entries.map((e) => e.fixture));
        setFailedFixtures(failures);
        setIsLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [isOpen, fixturesKey, loadTrigger]);

  // Respect Firestore 20-leg limit per saved slip
  const maxPicksAllowed: 2 | 3 | 4 = useMemo(() => {
    const count = Math.max(1, resolvedLegs.length || fixtures.length);
    if (count * 4 <= 20) return 4;
    if (count * 3 <= 20) return 3;
    return 2;
  }, [resolvedLegs.length, fixtures.length]);

  const effectivePicksPerMatch: 2 | 3 | 4 =
    picksPerMatch > maxPicksAllowed ? maxPicksAllowed : picksPerMatch;

  const sameGameCombos = useMemo(() => {
    if (resolvedLegs.length === 0) return [];
    return buildSameGameCombosFromLegs(resolvedLegs, {
      picksPerMatch: effectivePicksPerMatch,
      includeCards,
      includeCorners,
    });
  }, [resolvedLegs, effectivePicksPerMatch, includeCards, includeCorners]);

  useEffect(() => {
    setLegOddInputs(resolvedLegs.map((leg) => computeFairOdd(leg.probabilityPct).toFixed(2)));
  }, [resolvedLegs]);

  useEffect(() => {
    setComboOddInputs(sameGameCombos.map((c) => c.fairOddEstimate.toFixed(2)));
  }, [sameGameCombos]);

  const parsedLegOdds = useMemo(
    () =>
      resolvedLegs.map((leg, idx) => {
        const val = parseLocaleDecimal(legOddInputs[idx] ?? '');
        return val >= 1 ? val : computeFairOdd(leg.probabilityPct);
      }),
    [resolvedLegs, legOddInputs]
  );

  const parsedComboOdds = useMemo(
    () =>
      sameGameCombos.map((combo, idx) => {
        const val = parseLocaleDecimal(comboOddInputs[idx] ?? '');
        return val >= 1 ? val : combo.fairOddEstimate;
      }),
    [sameGameCombos, comboOddInputs]
  );

  const parsedStakeRaw = useMemo(() => parseLocaleDecimal(stakeInput), [stakeInput]);
  const stake = Number.isFinite(parsedStakeRaw) ? parsedStakeRaw : 0;

  const multipleMetrics = useMemo(() => {
    if (resolvedLegs.length === 0) {
      return { combinedProbabilityPct: 0, totalOdd: 1 };
    }
    const probProduct = resolvedLegs.reduce(
      (acc, leg) => acc * (leg.probabilityPct / 100),
      1
    );
    const rawPct = probProduct * 100;
    const combinedProbabilityPct =
      rawPct >= 1 ? Math.round(rawPct) : Math.max(0.1, Number(rawPct.toFixed(1)));
    const totalOdd = Number(parsedLegOdds.reduce((acc, o) => acc * o, 1).toFixed(2));
    return { combinedProbabilityPct, totalOdd };
  }, [resolvedLegs, parsedLegOdds]);

  const combinedMetrics = useMemo(() => {
    if (sameGameCombos.length === 0) {
      return { combinedProbabilityPct: 0, totalOdd: 1, totalPicks: 0 };
    }
    const probProduct = sameGameCombos.reduce(
      (acc, c) => acc * (c.combinedProbabilityPct / 100),
      1
    );
    const rawPct = probProduct * 100;
    const combinedProbabilityPct =
      rawPct >= 1 ? Math.round(rawPct) : Math.max(0.1, Number(rawPct.toFixed(1)));
    const totalOdd = Number(parsedComboOdds.reduce((acc, o) => acc * o, 1).toFixed(2));
    const totalPicks = sameGameCombos.reduce((acc, c) => acc + c.picks.length, 0);
    return { combinedProbabilityPct, totalOdd, totalPicks };
  }, [sameGameCombos, parsedComboOdds]);

  const multipleSignature = useMemo(() => {
    if (resolvedLegs.length === 0) return '';
    return `custom-multi::${resolvedLegs
      .map((l) => `${l.leagueSlug || 'world'}|${l.homeTeam}|${l.awayTeam}|${l.marketLabel}`)
      .join('||')}`;
  }, [resolvedLegs]);

  const combinedSignature = useMemo(() => {
    if (sameGameCombos.length === 0) return '';
    return `multi-sg-combo::custom::${effectivePicksPerMatch}::c${includeCards ? 1 : 0}e${includeCorners ? 1 : 0}::${sameGameCombos
      .map(
        (c) =>
          `${c.leagueSlug || 'world'}|${c.homeTeam}|${c.awayTeam}|${c.picks.map((p) => p.marketLabel).join('+')}`
      )
      .join('||')}`;
  }, [sameGameCombos, effectivePicksPerMatch, includeCards, includeCorners]);

  const getSingleSignature = (leg: SerieAMultipleLeg) =>
    `custom-single::${leg.leagueSlug || 'world'}|${leg.homeTeam}|${leg.awayTeam}|${leg.marketLabel}`;

  const validateSlipNumbers = (
    totalOdd: number,
    potentialReturn: number,
    legsCount: number
  ): string | null => {
    if (legsCount < 1 || legsCount > 20) {
      return 'O bilhete deve conter entre 1 e 20 seleções.';
    }
    if (!Number.isFinite(parsedStakeRaw) || stake <= 0 || stake > 10000000) {
      return 'Informe um valor de aposta válido maior que R$ 0,00.';
    }
    if (!Number.isFinite(totalOdd) || totalOdd < 1 || totalOdd > 100000) {
      return 'Odd total fora do limite permitido (1,00 a 100.000,00).';
    }
    if (!Number.isFinite(potentialReturn) || potentialReturn > 100000000) {
      return 'Retorno potencial acima do limite máximo permitido.';
    }
    return null;
  };

  const clampLegOdd = (rawOdd: number, fallbackProb: number): number => {
    const candidate =
      Number.isFinite(rawOdd) && rawOdd >= 1 ? rawOdd : computeFairOdd(fallbackProb);
    return Number(Math.min(10000, Math.max(1, candidate)).toFixed(2));
  };

  const handleSaveSingle = (leg: SerieAMultipleLeg, idx: number) => {
    setSaveError(null);
    const odd = clampLegOdd(parsedLegOdds[idx] ?? 0, leg.probabilityPct);
    const safeReturn = Number((stake * odd).toFixed(2));
    const errMsg = validateSlipNumbers(odd, safeReturn, 1);
    if (errMsg) {
      setSaveError(errMsg);
      return;
    }
    onSaveSlip({
      signature: getSingleSignature(leg),
      title: `${leg.homeTeam} × ${leg.awayTeam}`,
      leagueSlug: leg.leagueSlug || 'world',
      betType: 'single',
      legs: [
        {
          ...leg,
          odd,
          status: 'pending',
        },
      ],
      combinedProbabilityPct: leg.probabilityPct,
      totalOdd: odd,
      stake,
      potentialReturn: safeReturn,
      notes: `Dica simples montada manualmente em Jogos (${leg.competition || 'Futebol'})`,
    });
  };

  const handleSaveMultiple = () => {
    setSaveError(null);
    if (resolvedLegs.length < 2) return;
    if (resolvedLegs.length > 20) {
      setSaveError('Selecione no máximo 20 jogos para salvar uma múltipla.');
      return;
    }
    const totalOdd = multipleMetrics.totalOdd;
    const potentialReturn = Number((stake * totalOdd).toFixed(2));
    const errMsg = validateSlipNumbers(totalOdd, potentialReturn, resolvedLegs.length);
    if (errMsg) {
      setSaveError(errMsg);
      return;
    }
    const uniqueLeagues = Array.from(
      new Set(resolvedLegs.map((l) => l.competition).filter(Boolean))
    );
    const compTitle =
      uniqueLeagues.length === 1
        ? `${uniqueLeagues[0]} · Múltipla (${resolvedLegs.length})`
        : `Seleção de Jogos · Múltipla (${resolvedLegs.length})`;

    onSaveSlip({
      signature: multipleSignature,
      title: compTitle,
      leagueSlug:
        uniqueLeagues.length === 1 ? resolvedLegs[0].leagueSlug || 'world' : 'world',
      betType: 'multiple',
      legs: resolvedLegs.map((leg, idx) => ({
        ...leg,
        odd: clampLegOdd(parsedLegOdds[idx] ?? 0, leg.probabilityPct),
        status: 'pending',
      })),
      combinedProbabilityPct: multipleMetrics.combinedProbabilityPct,
      totalOdd,
      stake,
      potentialReturn,
      notes: `Múltipla personalizada em Jogos (${resolvedLegs.length} jogos selecionados)`,
    });
  };

  const handleSaveCombined = () => {
    setSaveError(null);
    if (sameGameCombos.length === 0) return;
    const expandedLegs = sameGameCombos.flatMap((combo, comboIdx) =>
      combo.picks.map((pick) => ({
        ...pick,
        odd: clampLegOdd(pick.fairOdd, pick.probabilityPct),
        comboCombinedProbabilityPct: combo.combinedProbabilityPct,
        comboFairOdd: clampLegOdd(
          parsedComboOdds[comboIdx] ?? combo.fairOddEstimate,
          combo.combinedProbabilityPct
        ),
        expectedCardsTotal:
          combo.expectedCardsTotal ?? pick.expectedCardsTotal ?? null,
        expectedCornersTotal:
          combo.expectedCornersTotal ?? pick.expectedCornersTotal ?? null,
        status: 'pending' as const,
      }))
    );
    if (expandedLegs.length > 20) {
      setSaveError(
        `Esta combinada soma ${expandedLegs.length} seleções (limite máximo: 20). Reduza os mercados por jogo ou a quantidade de partidas.`
      );
      return;
    }
    const totalOdd = combinedMetrics.totalOdd;
    const potentialReturn = Number((stake * totalOdd).toFixed(2));
    const errMsg = validateSlipNumbers(totalOdd, potentialReturn, expandedLegs.length);
    if (errMsg) {
      setSaveError(errMsg);
      return;
    }
    const uniqueLeagues = Array.from(
      new Set(sameGameCombos.map((c) => c.competition).filter(Boolean))
    );
    const isSingleMatchCombined = sameGameCombos.length === 1;
    const compTitle = isSingleMatchCombined
      ? `Criar Aposta · ${sameGameCombos[0].homeTeam} × ${sameGameCombos[0].awayTeam}`
      : uniqueLeagues.length === 1
        ? `${uniqueLeagues[0]} · Múltipla + Combinada`
        : 'Seleção de Jogos · Múltipla + Combinada';

    onSaveSlip({
      signature: combinedSignature,
      title: compTitle,
      leagueSlug:
        uniqueLeagues.length === 1 ? sameGameCombos[0].leagueSlug || 'world' : 'world',
      betType: isSingleMatchCombined ? 'sgp' : 'multiple',
      legs: expandedLegs,
      combinedProbabilityPct: combinedMetrics.combinedProbabilityPct,
      totalOdd,
      stake,
      potentialReturn,
      notes: isSingleMatchCombined
        ? `Criar Aposta (SGP) em Jogos (${effectivePicksPerMatch} mercados · Poisson)`
        : `Jogos selecionados · Múltipla + Combinada (${sameGameCombos.length} jogos · ${effectivePicksPerMatch} mercados/jogo · Poisson)`,
    });
  };

  if (!isOpen) return null;

  const isMultipleSaved = Boolean(
    multipleSignature && savedSignatures.has(multipleSignature)
  );
  const isCombinedSaved = Boolean(
    combinedSignature && savedSignatures.has(combinedSignature)
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Montar dicas com os jogos selecionados"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/90 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
              Dicas dos jogos selecionados
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {fixtures.length} {fixtures.length === 1 ? 'jogo selecionado' : 'jogos selecionados'} · Modelo Poisson + dados reais ESPN
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                forceRefreshRef.current = true;
                setLoadTrigger((prev) => prev + 1);
              }}
              disabled={isLoading}
              title="Atualizar dados dos jogos selecionados"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Tabs & Combined Options */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-slate-800 space-y-2.5 shrink-0 bg-slate-50/60 dark:bg-slate-950/40">
          <div
            role="tablist"
            aria-label="Categoria de dica"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              onClick={() => setMode('single')}
              className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                mode === 'single'
                  ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Target className="w-3.5 h-3.5 shrink-0" />
              <span>Simples</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'multiple'}
              onClick={() => setMode('multiple')}
              className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                mode === 'multiple'
                  ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Ticket className="w-3.5 h-3.5 shrink-0" />
              <span>Múltipla</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'multiple_combined'}
              onClick={() => setMode('multiple_combined')}
              className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                mode === 'multiple_combined'
                  ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden min-[400px]:inline">Múltipla + Comb.</span>
              <span className="min-[400px]:hidden">Múlt.+Comb.</span>
            </button>
          </div>

          {mode === 'multiple_combined' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Mercados combinados por jogo"
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 min-h-[34px]"
              >
                {([2, 3, 4] as const).map((cnt) => {
                  const disabled = cnt > maxPicksAllowed;
                  const active = effectivePicksPerMatch === cnt;
                  return (
                    <button
                      key={cnt}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      title={
                        disabled
                          ? 'Limite máximo de 20 seleções por bilhete'
                          : undefined
                      }
                      onClick={() => setPicksPerMatch(cnt)}
                      className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold tabular-nums transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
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

              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={includeCards}
                  onClick={() => setIncludeCards((prev) => !prev)}
                  className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    includeCards
                      ? 'border-amber-400/90 dark:border-amber-600/80 bg-amber-100/90 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Cartões
                </button>
                <button
                  type="button"
                  aria-pressed={includeCorners}
                  onClick={() => setIncludeCorners((prev) => !prev)}
                  className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    includeCorners
                      ? 'border-cyan-400/90 dark:border-cyan-600/80 bg-cyan-100/90 dark:bg-cyan-950/70 text-cyan-900 dark:text-cyan-200'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Escanteios
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {isLoading ? (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-700 dark:text-emerald-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Calculando probabilidades reais ({progress.done}/{progress.total})
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Consultando histórico, classificação, xG, cartões e escanteios na ESPN...
                </p>
              </div>
              <div className="max-w-xs mx-auto h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                  style={{
                    width: `${
                      progress.total > 0
                        ? Math.round((progress.done / progress.total) * 100)
                        : 15
                    }%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <>
              {failedFixtures.length > 0 && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
                  Não foi possível carregar estatísticas para:{' '}
                  <span className="font-semibold">{failedFixtures.join(', ')}</span>.
                </div>
              )}

              {resolvedLegs.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Nenhum dado encontrado para os jogos selecionados.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tente selecionar outros confrontos ou clicar em atualizar.
                  </p>
                </div>
              ) : mode === 'single' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {resolvedLegs.map((leg, idx) => {
                    const sig = getSingleSignature(leg);
                    const isSaved = savedSignatures.has(sig);
                    const odd = parsedLegOdds[idx] ?? computeFairOdd(leg.probabilityPct);
                    const potentialReturn = stake * odd;

                    return (
                      <article
                        key={`single-${leg.eventId}-${idx}`}
                        className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3.5 flex flex-col justify-between gap-2.5"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                              <CompetitionFlag
                                leagueSlug={leg.leagueSlug}
                                competition={leg.competition}
                                size="sm"
                              />
                              <span className="truncate font-medium">
                                {leg.competition} · {leg.dateLabel}
                              </span>
                            </span>
                            <span className="font-mono tabular-nums shrink-0">
                              xG {leg.expectedGoalsHome.toFixed(1)}–{leg.expectedGoalsAway.toFixed(1)}
                            </span>
                          </div>

                          <div className="space-y-1">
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

                          <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/70 bg-white dark:bg-slate-900/80 p-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                                {leg.marketLabel}
                              </span>
                              <span className="font-mono tabular-nums text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
                                {leg.probabilityPct}%
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                              {leg.rationale}
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs">
                            <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                              <span className="font-semibold uppercase tracking-wide text-[11px]">Odd</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={legOddInputs[idx] ?? odd.toFixed(2)}
                                onChange={(e) =>
                                  setLegOddInputs((prev) => {
                                    const next = [...prev];
                                    next[idx] = e.target.value;
                                    return next;
                                  })
                                }
                                className="w-16 min-h-[36px] px-0.5 bg-transparent border-0 border-b border-dashed border-transparent hover:border-emerald-500/60 focus:border-solid focus:border-emerald-500 focus:outline-none font-mono tabular-nums text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 text-left transition-colors"
                              />
                            </label>
                            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                              Ret. {formatBrlCurrency(potentialReturn)}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleSaveSingle(leg, idx)}
                            disabled={canUseHistory && isSaved}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                              canUseHistory && isSaved
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
                                : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                            }`}
                          >
                            {canUseHistory && isSaved ? (
                              <>
                                <Check className="w-3.5 h-3.5 shrink-0" />
                                <span>Salva</span>
                              </>
                            ) : (
                              <>
                                <Bookmark className="w-3.5 h-3.5 shrink-0" />
                                <span>{canUseHistory ? 'Salvar' : 'Entrar'}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : mode === 'multiple' ? (
                resolvedLegs.length < 2 ? (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 text-center space-y-2">
                    <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                      Selecione pelo menos 2 jogos para montar uma múltipla.
                    </p>
                    <button
                      type="button"
                      onClick={() => setMode('single')}
                      className="min-h-[38px] px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                    >
                      Ver como dica Simples
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {resolvedLegs.map((leg, idx) => (
                      <article
                        key={`multi-${leg.eventId}-${idx}`}
                        className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3.5 flex flex-col justify-between gap-2.5"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                              <CompetitionFlag
                                leagueSlug={leg.leagueSlug}
                                competition={leg.competition}
                                size="sm"
                              />
                              <span className="truncate font-medium">
                                Jogo {idx + 1} · {leg.competition}
                              </span>
                            </span>
                            <span className="font-mono tabular-nums shrink-0">
                              xG {leg.expectedGoalsHome.toFixed(1)}–{leg.expectedGoalsAway.toFixed(1)}
                            </span>
                          </div>

                          <div className="space-y-1">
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
                            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                              {leg.marketLabel}
                            </span>
                            <span className="font-mono tabular-nums text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                              {leg.probabilityPct}%
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-semibold uppercase tracking-wide text-[11px]">Odd</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={
                                legOddInputs[idx] ??
                                computeFairOdd(leg.probabilityPct).toFixed(2)
                              }
                              onChange={(e) =>
                                setLegOddInputs((prev) => {
                                  const next = [...prev];
                                  next[idx] = e.target.value;
                                  return next;
                                })
                              }
                              className="w-16 min-h-[36px] px-0.5 bg-transparent border-0 border-b border-dashed border-transparent hover:border-emerald-500/60 focus:border-solid focus:border-emerald-500 focus:outline-none font-mono tabular-nums text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 text-left transition-colors"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              const fxMatch =
                                resolvedSourceFixtures[idx] ??
                                fixtures.find(
                                  (f) =>
                                    f.homeTeam === leg.homeTeam &&
                                    f.awayTeam === leg.awayTeam
                                );
                              if (fxMatch) {
                                onClose();
                                onAnalyzeSingleFixture(fxMatch);
                              }
                            }}
                            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                          >
                            Abrir análise
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {sameGameCombos.map((combo, idx) => (
                    <article
                      key={`combo-${combo.eventId}-${idx}`}
                      className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/70 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                            <CompetitionFlag
                              leagueSlug={combo.leagueSlug}
                              competition={combo.competition}
                              size="sm"
                            />
                            <span className="truncate font-medium">
                              Jogo {idx + 1} · {combo.competition}
                            </span>
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            xG {combo.expectedGoalsHome.toFixed(1)}–{combo.expectedGoalsAway.toFixed(1)}
                          </span>
                        </div>

                        {(combo.expectedCardsTotal != null ||
                          combo.expectedCornersTotal != null) && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {combo.expectedCardsTotal != null && (
                              <span>
                                {combo.expectedCardsTotal.toFixed(1).replace('.', ',')} cart.
                              </span>
                            )}
                            {combo.expectedCardsTotal != null &&
                              combo.expectedCornersTotal != null && (
                                <span aria-hidden="true">·</span>
                              )}
                            {combo.expectedCornersTotal != null && (
                              <span>
                                {combo.expectedCornersTotal.toFixed(1).replace('.', ',')} esc.
                              </span>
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
                              {(pick.category === 'cards' ||
                                pick.category === 'corners') &&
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

                      <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold uppercase tracking-wide text-[11px]">Odd combinada</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={
                              comboOddInputs[idx] ?? combo.fairOddEstimate.toFixed(2)
                            }
                            onChange={(e) =>
                              setComboOddInputs((prev) => {
                                const next = [...prev];
                                next[idx] = e.target.value;
                                return next;
                              })
                            }
                            className="w-20 min-h-[36px] px-0.5 bg-transparent border-0 border-b border-dashed border-transparent hover:border-emerald-500/60 focus:border-solid focus:border-emerald-500 focus:outline-none font-mono tabular-nums text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 text-left transition-colors"
                          />
                        </label>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer: Stake + Totals + Save */}
        {!isLoading && resolvedLegs.length > 0 && (
          <div className="px-4 sm:px-5 py-3 border-t border-slate-200/90 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 space-y-2 shrink-0">
            {saveError && (
              <p
                role="alert"
                className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 rounded-xl px-3 py-2"
              >
                {saveError}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-semibold">Valor (R$)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={stakeInput}
                  onChange={(e) => {
                    setStakeInput(e.target.value);
                    if (saveError) setSaveError(null);
                  }}
                  className="w-20 min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-xs font-bold text-center text-slate-900 dark:text-slate-100"
                />
              </label>

              {mode === 'multiple' && resolvedLegs.length >= 2 && (
                <div className="text-xs tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400">
                    Prob. {multipleMetrics.combinedProbabilityPct}% · Odd{' '}
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {multipleMetrics.totalOdd.toFixed(2)}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400"> · Ret. </span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {formatBrlCurrency(stake * multipleMetrics.totalOdd)}
                  </span>
                </div>
              )}

              {mode === 'multiple_combined' && sameGameCombos.length > 0 && (
                <div className="text-xs tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400">
                    {combinedMetrics.totalPicks} sel. · Prob.{' '}
                    {combinedMetrics.combinedProbabilityPct}% · Odd{' '}
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {combinedMetrics.totalOdd.toFixed(2)}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400"> · Ret. </span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {formatBrlCurrency(stake * combinedMetrics.totalOdd)}
                  </span>
                </div>
              )}
            </div>

            {mode === 'multiple' && resolvedLegs.length >= 2 && (
              <button
                type="button"
                onClick={handleSaveMultiple}
                disabled={canUseHistory && isMultipleSaved}
                className={`w-full sm:w-auto min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  canUseHistory && isMultipleSaved
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
                    : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                }`}
              >
                {canUseHistory && isMultipleSaved ? (
                  <>
                    <BookmarkCheck className="w-4 h-4 shrink-0" />
                    <span>Salva no histórico</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="w-4 h-4 shrink-0" />
                    <span>
                      {canUseHistory ? 'Salvar múltipla' : 'Entrar para salvar'}
                    </span>
                  </>
                )}
              </button>
            )}

            {mode === 'multiple_combined' && sameGameCombos.length > 0 && (
              <button
                type="button"
                onClick={handleSaveCombined}
                disabled={canUseHistory && isCombinedSaved}
                className={`w-full sm:w-auto min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  canUseHistory && isCombinedSaved
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
                    : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white'
                }`}
              >
                {canUseHistory && isCombinedSaved ? (
                  <>
                    <BookmarkCheck className="w-4 h-4 shrink-0" />
                    <span>Salva no histórico</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="w-4 h-4 shrink-0" />
                    <span>
                      {canUseHistory
                        ? 'Salvar múltipla + comb.'
                        : 'Entrar para salvar'}
                    </span>
                  </>
                )}
              </button>
            )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
