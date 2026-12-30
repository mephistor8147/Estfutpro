import type {
  AnalysisResponsePayload,
  BettingMarketKey,
  DailyBetOddsMatch,
  LiveNextGoalMarket,
  MultipleHistoryItem,
  MultipleHistoryLeg,
  PoissonModelResult,
  SerieAMultipleLeg,
  SuggestedFixture,
  SuperCombinedLeg,
  SuperSameGameCombo,
  SuperTipMarketCategory,
} from '../types/football.js';
import { poissonPmf } from './poisson.js';

export function calibrateSportsbookOdd(
  probPct: number,
  oddsMarginPct = 5
): number {
  const safeProb = Math.min(97.5, Math.max(2.5, probPct)) / 100;
  const marginFactor = 1 + Math.max(0, Math.min(20, oddsMarginPct)) / 100;
  const raw = (1 / safeProb) / marginFactor;
  return Number(Math.max(1.03, Math.min(24.0, raw)).toFixed(2));
}

export function parseLiveMatchMinute(
  clock?: string,
  statusDetail?: string
): number {
  const combined = `${clock || ''} ${statusDetail || ''}`.trim().toUpperCase();
  if (!combined) return 0;
  if (/\b(FT|PEN|AET|FINAL|ENCERRAD)/.test(combined)) return 90;
  if (/\bHT\b|INTERVALO/.test(combined)) return 45;

  const stoppageMatch = combined.match(/(\d{1,2})\s*'?\s*\+\s*(\d{1,2})/);
  if (stoppageMatch) {
    const base = parseInt(stoppageMatch[1], 10);
    if (base <= 45) return 45;
    return 89;
  }

  const numMatch = combined.match(/(\d{1,3})/);
  if (numMatch) {
    const mins = parseInt(numMatch[1], 10);
    if (Number.isFinite(mins)) {
      return Math.min(90, Math.max(0, mins));
    }
  }
  return 0;
}

export interface LiveInPlayComputation {
  elapsedMinute: number;
  liveMarketsLocked: boolean;
  remLambdaHome: number;
  remLambdaAway: number;
  probabilities: DailyBetOddsMatch['probabilities'];
  odds: DailyBetOddsMatch['odds'];
  nextGoal: LiveNextGoalMarket;
  liveSettledMarkets: Partial<Record<BettingMarketKey, 'won' | 'lost' | 'locked'>>;
}

export function computeLiveInPlayMarkets(params: {
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  homeScore: number;
  awayScore: number;
  clock?: string;
  statusDetail?: string;
  oddsMarginPct?: number;
}): LiveInPlayComputation {
  const oddsMarginPct = params.oddsMarginPct ?? 5;
  const elapsedMinute = parseLiveMatchMinute(params.clock, params.statusDetail);
  const hScore = Math.max(0, Math.round(params.homeScore || 0));
  const aScore = Math.max(0, Math.round(params.awayScore || 0));
  const totalCurrent = hScore + aScore;
  const liveMarketsLocked = elapsedMinute >= 89;

  const remainingFraction = liveMarketsLocked
    ? 0.015
    : Math.max(0.035, (90 - elapsedMinute) / 90);

  let remLambdaHome = Math.max(0.03, params.expectedGoalsHome * remainingFraction);
  let remLambdaAway = Math.max(0.03, params.expectedGoalsAway * remainingFraction);

  // Realistic late-game chase intensity when trailing by 1 goal after 55'
  if (!liveMarketsLocked && elapsedMinute >= 55 && Math.abs(hScore - aScore) === 1) {
    if (hScore < aScore) {
      remLambdaHome *= 1.16;
      remLambdaAway *= 1.07;
    } else {
      remLambdaAway *= 1.16;
      remLambdaHome *= 1.07;
    }
  }

  let pHomeWin = 0;
  let pDraw = 0;
  let pAwayWin = 0;
  let pOver15 = 0;
  let pOver25 = 0;
  let pOver35 = 0;
  let pBtts = 0;

  for (let dh = 0; dh <= 6; dh++) {
    const ph = poissonPmf(remLambdaHome, dh);
    for (let da = 0; da <= 6; da++) {
      const pa = poissonPmf(remLambdaAway, da);
      const pJoint = ph * pa;
      const finalH = hScore + dh;
      const finalA = aScore + da;
      const finalTotal = finalH + finalA;

      if (finalH > finalA) pHomeWin += pJoint;
      else if (finalH === finalA) pDraw += pJoint;
      else pAwayWin += pJoint;

      if (finalTotal >= 2) pOver15 += pJoint;
      if (finalTotal >= 3) pOver25 += pJoint;
      if (finalTotal >= 4) pOver35 += pJoint;
      if (finalH >= 1 && finalA >= 1) pBtts += pJoint;
    }
  }

  const toPct = (v: number, allowExtreme = false) => {
    const raw = Math.round(v * 100);
    if (allowExtreme) return Math.min(100, Math.max(0, raw));
    return Math.min(97, Math.max(3, raw));
  };

  const homeWinPct = toPct(pHomeWin);
  const drawPct = toPct(pDraw);
  const awayWinPct = Math.max(2, 100 - homeWinPct - drawPct);

  const dcHomePct = Math.min(98, homeWinPct + drawPct);
  const dcAwayPct = Math.min(98, awayWinPct + drawPct);
  const dc12Pct = Math.min(98, homeWinPct + awayWinPct);

  const over15Pct = totalCurrent >= 2 ? 99 : toPct(pOver15);
  const under15Pct = totalCurrent >= 2 ? 1 : Math.max(1, 100 - over15Pct);
  const over25Pct = totalCurrent >= 3 ? 99 : toPct(pOver25);
  const under25Pct = totalCurrent >= 3 ? 1 : Math.max(1, 100 - over25Pct);
  const over35Pct = totalCurrent >= 4 ? 99 : toPct(pOver35);
  const under35Pct = totalCurrent >= 4 ? 1 : Math.max(1, 100 - over35Pct);

  const bothScoredAlready = hScore >= 1 && aScore >= 1;
  const bttsPct = bothScoredAlready ? 99 : toPct(pBtts);
  const bttsNoPct = bothScoredAlready ? 1 : Math.max(1, 100 - bttsPct);

  // Next Goal probabilities using competing Poisson arrival intensities
  const totalRemLambda = remLambdaHome + remLambdaAway;
  const pAnyGoal = 1 - Math.exp(-totalRemLambda);
  const pNoMoreGoals = Math.exp(-totalRemLambda);
  const pNextHome =
    totalRemLambda > 0 ? pAnyGoal * (remLambdaHome / totalRemLambda) : 0;
  const pNextAway =
    totalRemLambda > 0 ? pAnyGoal * (remLambdaAway / totalRemLambda) : 0;

  const nextNoGoalPct = Math.min(95, Math.max(4, Math.round(pNoMoreGoals * 100)));
  const nextHomePct = Math.min(92, Math.max(3, Math.round(pNextHome * 100)));
  const nextAwayPct = Math.max(3, 100 - nextNoGoalPct - nextHomePct);

  const liveSettledMarkets: Partial<
    Record<BettingMarketKey, 'won' | 'lost' | 'locked'>
  > = {};

  if (totalCurrent >= 2) {
    liveSettledMarkets.over15 = 'won';
    liveSettledMarkets.under15 = 'lost';
  }
  if (totalCurrent >= 3) {
    liveSettledMarkets.over25 = 'won';
    liveSettledMarkets.under25 = 'lost';
  }
  if (totalCurrent >= 4) {
    liveSettledMarkets.over35 = 'won';
    liveSettledMarkets.under35 = 'lost';
  }
  if (bothScoredAlready) {
    liveSettledMarkets.btts = 'won';
    liveSettledMarkets.btts_no = 'lost';
  }
  if (liveMarketsLocked) {
    const keys: BettingMarketKey[] = [
      'home',
      'draw',
      'away',
      'dc_1x',
      'dc_x2',
      'dc_12',
      'over15',
      'under15',
      'over25',
      'under25',
      'over35',
      'under35',
      'btts',
      'btts_no',
      'next_goal_home',
      'next_goal_none',
      'next_goal_away',
    ];
    for (const k of keys) {
      if (!liveSettledMarkets[k]) {
        liveSettledMarkets[k] = 'locked';
      }
    }
  }

  return {
    elapsedMinute,
    liveMarketsLocked,
    remLambdaHome: Number(remLambdaHome.toFixed(2)),
    remLambdaAway: Number(remLambdaAway.toFixed(2)),
    probabilities: {
      homeWinPct,
      drawPct,
      awayWinPct,
      dcHomePct,
      dcAwayPct,
      dc12Pct,
      over15Pct,
      under15Pct,
      over25Pct,
      under25Pct,
      over35Pct,
      under35Pct,
      bttsPct,
      bttsNoPct,
    },
    odds: {
      home: calibrateSportsbookOdd(homeWinPct, oddsMarginPct),
      draw: calibrateSportsbookOdd(drawPct, oddsMarginPct),
      away: calibrateSportsbookOdd(awayWinPct, oddsMarginPct),
      dc_1x: calibrateSportsbookOdd(dcHomePct, oddsMarginPct),
      dc_x2: calibrateSportsbookOdd(dcAwayPct, oddsMarginPct),
      dc_12: calibrateSportsbookOdd(dc12Pct, oddsMarginPct),
      over15: calibrateSportsbookOdd(over15Pct, oddsMarginPct),
      under15: calibrateSportsbookOdd(under15Pct, oddsMarginPct),
      over25: calibrateSportsbookOdd(over25Pct, oddsMarginPct),
      under25: calibrateSportsbookOdd(under25Pct, oddsMarginPct),
      over35: calibrateSportsbookOdd(over35Pct, oddsMarginPct),
      under35: calibrateSportsbookOdd(under35Pct, oddsMarginPct),
      btts: calibrateSportsbookOdd(bttsPct, oddsMarginPct),
      btts_no: calibrateSportsbookOdd(bttsNoPct, oddsMarginPct),
    },
    nextGoal: {
      homeProbPct: nextHomePct,
      noGoalProbPct: nextNoGoalPct,
      awayProbPct: nextAwayPct,
      homeOdd: calibrateSportsbookOdd(nextHomePct, oddsMarginPct),
      noGoalOdd: calibrateSportsbookOdd(nextNoGoalPct, oddsMarginPct),
      awayOdd: calibrateSportsbookOdd(nextAwayPct, oddsMarginPct),
    },
    liveSettledMarkets,
  };
}

export interface SgpLegCandidate {
  marketKey: BettingMarketKey;
  marketLabel: string;
  odd: number;
  probabilityPct: number;
}

type ScorePredicate = (finalH: number, finalA: number) => boolean;

function getScorePredicateForMarketKey(
  key: BettingMarketKey
): ScorePredicate | null {
  switch (key) {
    case 'home':
      return (h, a) => h > a;
    case 'draw':
      return (h, a) => h === a;
    case 'away':
      return (h, a) => a > h;
    case 'dc_1x':
      return (h, a) => h >= a;
    case 'dc_x2':
      return (h, a) => a >= h;
    case 'dc_12':
      return (h, a) => h !== a;
    case 'over15':
      return (h, a) => h + a >= 2;
    case 'under15':
      return (h, a) => h + a <= 1;
    case 'over25':
      return (h, a) => h + a >= 3;
    case 'under25':
      return (h, a) => h + a <= 2;
    case 'over35':
      return (h, a) => h + a >= 4;
    case 'under35':
      return (h, a) => h + a <= 3;
    case 'btts':
      return (h, a) => h >= 1 && a >= 1;
    case 'btts_no':
      return (h, a) => h === 0 || a === 0;
    default:
      return null;
  }
}

function getMarketGroup(key: BettingMarketKey): string {
  if (
    key === 'home' ||
    key === 'draw' ||
    key === 'away' ||
    key === 'dc_1x' ||
    key === 'dc_x2' ||
    key === 'dc_12'
  ) {
    return 'result';
  }
  if (
    key === 'over15' ||
    key === 'under15' ||
    key === 'over25' ||
    key === 'under25' ||
    key === 'over35' ||
    key === 'under35'
  ) {
    return 'goals';
  }
  if (key === 'btts' || key === 'btts_no') return 'btts';
  if (key.startsWith('cards_')) return 'cards';
  if (key.startsWith('corners_')) return 'corners';
  if (key.startsWith('next_goal_')) return 'next_goal';
  return 'other';
}

export function checkSgpLegCompatibility(
  existingLegs: SgpLegCandidate[],
  candidateKey: BettingMarketKey,
  match?: Pick<DailyBetOddsMatch, 'state' | 'homeScore' | 'awayScore'>
): { compatible: boolean; reason?: string } {
  if (existingLegs.some((l) => l.marketKey === candidateKey)) {
    return { compatible: true };
  }

  const candGroup = getMarketGroup(candidateKey);

  // Within result, btts, cards, corners, next_goal, allow only 1 leg per group
  for (const leg of existingLegs) {
    const legGroup = getMarketGroup(leg.marketKey);
    if (candGroup === legGroup && candGroup !== 'goals') {
      return {
        compatible: false,
        reason: `Conflita com "${leg.marketLabel}" no mesmo mercado`,
      };
    }
    if (candGroup === 'goals' && legGroup === 'goals') {
      return {
        compatible: false,
        reason: 'Escolha apenas uma linha de gols para a Criar Aposta',
      };
    }
  }

  // Next Goal 'none' cannot coexist with goals strictly requiring more goals than current score
  const currentTotal =
    match?.state === 'in'
      ? Math.max(0, (match.homeScore ?? 0) + (match.awayScore ?? 0))
      : 0;
  const allKeys = [...existingLegs.map((l) => l.marketKey), candidateKey];

  if (allKeys.includes('next_goal_none')) {
    const hNow = match?.state === 'in' ? (match.homeScore ?? 0) : 0;
    const aNow = match?.state === 'in' ? (match.awayScore ?? 0) : 0;
    if (
      (allKeys.includes('over15') && currentTotal < 2) ||
      (allKeys.includes('over25') && currentTotal < 3) ||
      (allKeys.includes('over35') && currentTotal < 4) ||
      (allKeys.includes('btts') && (hNow === 0 || aNow === 0))
    ) {
      return {
        compatible: false,
        reason: '"Sem mais gols" conflita com linha de gols/ambas marcam ainda aberta',
      };
    }
  }

  // Verify joint scoreline satisfiability on 0..8 grid
  const scorePreds = allKeys
    .map((k) => getScorePredicateForMarketKey(k))
    .filter((fn): fn is ScorePredicate => fn !== null);

  if (scorePreds.length >= 2) {
    const baseH = match?.state === 'in' ? Math.max(0, match.homeScore ?? 0) : 0;
    const baseA = match?.state === 'in' ? Math.max(0, match.awayScore ?? 0) : 0;
    let validScoreExists = false;
    for (let dh = 0; dh <= 6; dh++) {
      for (let da = 0; da <= 6; da++) {
        const fh = baseH + dh;
        const fa = baseA + da;
        if (scorePreds.every((pred) => pred(fh, fa))) {
          validScoreExists = true;
          break;
        }
      }
      if (validScoreExists) break;
    }
    if (!validScoreExists) {
      return {
        compatible: false,
        reason: 'Combinação de placares impossível nesta partida',
      };
    }
  }

  return { compatible: true };
}

export interface CorrelatedSgpQuote {
  jointProbabilityPct: number;
  naiveProbabilityPct: number;
  combinedOdd: number;
  correlationApplied: boolean;
  correlationSummary: string;
}

export function computeCorrelatedSgpQuote(params: {
  match: DailyBetOddsMatch;
  legs: SgpLegCandidate[];
  oddsMarginPct?: number;
}): CorrelatedSgpQuote {
  const { match, legs } = params;
  const oddsMarginPct = params.oddsMarginPct ?? 5;

  if (legs.length === 0) {
    return {
      jointProbabilityPct: 0,
      naiveProbabilityPct: 0,
      combinedOdd: 1,
      correlationApplied: false,
      correlationSummary: '',
    };
  }

  if (legs.length === 1) {
    return {
      jointProbabilityPct: legs[0].probabilityPct,
      naiveProbabilityPct: legs[0].probabilityPct,
      combinedOdd: legs[0].odd,
      correlationApplied: false,
      correlationSummary: 'Seleção única',
    };
  }

  const naiveRaw = legs.reduce((acc, l) => acc * (l.probabilityPct / 100), 1);
  const naiveProbabilityPct =
    naiveRaw * 100 >= 1
      ? Math.round(naiveRaw * 100)
      : Number((naiveRaw * 100).toFixed(1));

  const isLive = match.state === 'in';
  const baseH = isLive ? Math.max(0, match.homeScore ?? 0) : 0;
  const baseA = isLive ? Math.max(0, match.awayScore ?? 0) : 0;
  const elapsedMin = isLive
    ? parseLiveMatchMinute(match.clock, match.statusDetail)
    : 0;
  const remFrac = isLive ? Math.max(0.035, (90 - elapsedMin) / 90) : 1;
  const lamH = Math.max(0.04, match.expectedGoalsHome * remFrac);
  const lamA = Math.max(0.04, match.expectedGoalsAway * remFrac);

  const scoreLegs = legs.filter(
    (l) => getScorePredicateForMarketKey(l.marketKey) !== null
  );
  const independentLegs = legs.filter(
    (l) => getScorePredicateForMarketKey(l.marketKey) === null
  );

  let jointProb = 1;
  let correlationApplied = false;

  if (scoreLegs.length >= 2) {
    correlationApplied = true;
    const preds = scoreLegs.map((l) => getScorePredicateForMarketKey(l.marketKey)!);
    let gridProb = 0;
    const maxK = isLive ? 6 : 8;
    for (let dh = 0; dh <= maxK; dh++) {
      const ph = poissonPmf(lamH, dh);
      for (let da = 0; da <= maxK; da++) {
        const fh = baseH + dh;
        const fa = baseA + da;
        if (preds.every((pred) => pred(fh, fa))) {
          gridProb += ph * poissonPmf(lamA, da);
        }
      }
    }
    jointProb *= Math.max(0.015, Math.min(0.95, gridProb));
  } else if (scoreLegs.length === 1) {
    jointProb *= scoreLegs[0].probabilityPct / 100;
  }

  for (const ind of independentLegs) {
    jointProb *= Math.max(0.03, Math.min(0.96, ind.probabilityPct / 100));
  }

  // Slight realistic correlation dampening if combining Next Goal + Over/Result
  if (
    independentLegs.some((l) => l.marketKey.startsWith('next_goal_')) &&
    scoreLegs.length >= 1
  ) {
    correlationApplied = true;
    jointProb = Math.min(0.92, jointProb * 1.05);
  }

  const jointPctRaw = Math.max(1.5, Math.min(93, jointProb * 100));
  const jointProbabilityPct =
    jointPctRaw >= 1
      ? Math.round(jointPctRaw)
      : Number(jointPctRaw.toFixed(1));

  // SGP margin is slightly higher (+1.5% on top of base margin) as in real sportsbooks
  const combinedOdd = calibrateSportsbookOdd(
    jointPctRaw,
    Math.min(20, oddsMarginPct + 1.5)
  );

  const diff = jointProbabilityPct - naiveProbabilityPct;
  const correlationSummary = !correlationApplied
    ? 'Mercados independentes combinados'
    : diff >= 2
      ? `Correlação positiva (+${diff}% de sinergia no placar)`
      : diff <= -2
        ? `Correlação negativa (${diff}% de ajuste de sobreposição)`
        : 'Correlação direta na matriz de Poisson';

  return {
    jointProbabilityPct,
    naiveProbabilityPct,
    combinedOdd,
    correlationApplied,
    correlationSummary,
  };
}

function normalizeMarketText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isCancelledStatusDetail(text?: string | null): boolean {
  if (!text) return false;
  return /\b(cancelad[oa]|adiad[oa]|suspens[oa]|interrompid[oa]|postponed|ppd|cancell?ed|abandoned|suspended|void|anulada|reembolsada|canc)\b/i.test(
    text
  );
}

export interface EffectiveMultipleMetrics {
  hasCancelledLegs: boolean;
  allCancelled: boolean;
  effectiveOdd: number;
  effectivePotentialReturn: number;
  netBalance: number;
}

export function computeEffectiveMultipleMetrics(
  item: MultipleHistoryItem
): EffectiveMultipleMetrics {
  const legs = item.legs || [];
  const cancelledLegs = legs.filter((l) => l.status === 'cancelled');
  const activeLegs = legs.filter((l) => l.status !== 'cancelled');
  const hasCancelledLegs = cancelledLegs.length > 0;
  const allCancelled =
    item.status === 'cancelled' ||
    (legs.length > 0 && cancelledLegs.length === legs.length);

  if (allCancelled) {
    return {
      hasCancelledLegs: true,
      allCancelled: true,
      effectiveOdd: 1,
      effectivePotentialReturn: item.stake,
      netBalance: 0,
    };
  }

  let effectiveOdd = item.totalOdd;
  let effectivePotentialReturn = item.potentialReturn;

  if (hasCancelledLegs && activeLegs.length > 0) {
    const allActiveHaveExplicitOdd = activeLegs.every(
      (l) => typeof l.odd === 'number' && l.odd >= 1.01
    );
    if (allActiveHaveExplicitOdd) {
      effectiveOdd = Number(
        Math.max(
          1,
          activeLegs.reduce((acc, l) => acc * l.odd, 1)
        ).toFixed(2)
      );
    } else {
      const cancelledProduct = cancelledLegs.reduce(
        (acc, l) => acc * (typeof l.odd === 'number' && l.odd > 1.01 ? l.odd : 1),
        1
      );
      effectiveOdd = Number(
        Math.max(1, item.totalOdd / Math.max(1, cancelledProduct)).toFixed(2)
      );
    }
    effectivePotentialReturn =
      item.stake > 0 ? Number((item.stake * effectiveOdd).toFixed(2)) : 0;
  }

  const netBalance =
    item.status === 'won'
      ? effectivePotentialReturn - item.stake
      : item.status === 'lost'
        ? -item.stake
        : item.status === 'cashed_out'
          ? (item.cashedOutAmount ?? 0) - item.stake
          : 0;

  return {
    hasCancelledLegs,
    allCancelled: false,
    effectiveOdd,
    effectivePotentialReturn,
    netBalance,
  };
}

function computeLiveLegSurvivalProbability(
  leg: MultipleHistoryLeg,
  liveMatch?: DailyBetOddsMatch
): { prob: number; definitelyLost: boolean; definitelyWon: boolean } {
  if (leg.status === 'won') {
    return { prob: 1, definitelyLost: false, definitelyWon: true };
  }
  if (leg.status === 'cancelled' || leg.liveScore?.state === 'cancelled') {
    return { prob: 1, definitelyLost: false, definitelyWon: true };
  }
  if (leg.status === 'lost') {
    return { prob: 0, definitelyLost: true, definitelyWon: false };
  }

  const isLive =
    liveMatch?.state === 'in' || leg.liveScore?.state === 'in';
  const isPost =
    liveMatch?.state === 'post' ||
    leg.liveScore?.state === 'post' ||
    leg.actualScore !== undefined;

  if (isPost) {
    // Wait for settlement, treat near-current fallback
    const fallback = Math.max(0.05, Math.min(0.95, (leg.probabilityPct || 50) / 100));
    return { prob: fallback, definitelyLost: false, definitelyWon: false };
  }

  if (!isLive) {
    const baseProb =
      leg.probabilityPct > 0
        ? leg.probabilityPct / 100
        : leg.odd > 1.02
          ? 0.94 / leg.odd
          : 0.5;
    return {
      prob: Math.max(0.04, Math.min(0.94, baseProb)),
      definitelyLost: false,
      definitelyWon: false,
    };
  }

  const hScore =
    liveMatch?.homeScore ?? leg.liveScore?.homeGoals ?? 0;
  const aScore =
    liveMatch?.awayScore ?? leg.liveScore?.awayGoals ?? 0;
  const clock = liveMatch?.clock ?? leg.liveScore?.clock;
  const statusDetail =
    liveMatch?.statusDetail ?? leg.liveScore?.statusDetail;

  const lamH =
    liveMatch?.expectedGoalsHome ??
    (leg.expectedGoalsHome > 0 ? leg.expectedGoalsHome : 1.35);
  const lamA =
    liveMatch?.expectedGoalsAway ??
    (leg.expectedGoalsAway > 0 ? leg.expectedGoalsAway : 1.15);

  const liveStats = computeLiveInPlayMarkets({
    expectedGoalsHome: lamH,
    expectedGoalsAway: lamA,
    homeScore: hScore,
    awayScore: aScore,
    clock,
    statusDetail,
  });

  const m = normalizeMarketText(leg.marketLabel);
  const h = normalizeMarketText(leg.homeTeam);
  const a = normalizeMarketText(leg.awayTeam);
  const totalNow = hScore + aScore;

  // Check goals Over/Under
  const overMatch = m.match(/(?:mais de|over|\+)\s*([0-9]+(?:[.,]5)?)\s*gol/);
  if (overMatch) {
    const thr = parseFloat(overMatch[1].replace(',', '.'));
    if (totalNow > thr) return { prob: 1, definitelyLost: false, definitelyWon: true };
    if (thr <= 1.6) return { prob: liveStats.probabilities.over15Pct / 100, definitelyLost: false, definitelyWon: false };
    if (thr <= 2.6) return { prob: liveStats.probabilities.over25Pct / 100, definitelyLost: false, definitelyWon: false };
    return { prob: liveStats.probabilities.over35Pct / 100, definitelyLost: false, definitelyWon: false };
  }

  const underMatch = m.match(/(?:menos de|under)\s*([0-9]+(?:[.,]5)?)\s*gol/);
  if (underMatch) {
    const thr = parseFloat(underMatch[1].replace(',', '.'));
    if (totalNow > thr) return { prob: 0, definitelyLost: true, definitelyWon: false };
    if (thr <= 1.6) return { prob: liveStats.probabilities.under15Pct / 100, definitelyLost: false, definitelyWon: false };
    if (thr <= 2.6) return { prob: liveStats.probabilities.under25Pct / 100, definitelyLost: false, definitelyWon: false };
    return { prob: liveStats.probabilities.under35Pct / 100, definitelyLost: false, definitelyWon: false };
  }

  if (m.includes('ambas marcam') || m.includes('ambos marcam') || m.includes('btts')) {
    if (m.includes('nao') || m.includes('no')) {
      if (hScore >= 1 && aScore >= 1) {
        return { prob: 0, definitelyLost: true, definitelyWon: false };
      }
      return { prob: liveStats.probabilities.bttsNoPct / 100, definitelyLost: false, definitelyWon: false };
    }
    if (hScore >= 1 && aScore >= 1) {
      return { prob: 1, definitelyLost: false, definitelyWon: true };
    }
    return { prob: liveStats.probabilities.bttsPct / 100, definitelyLost: false, definitelyWon: false };
  }

  if (
    m.includes('dupla chance') ||
    m.includes('ou empate') ||
    /\b(1x|x2|12)\b/.test(m)
  ) {
    if (/\b12\b/.test(m)) {
      return { prob: liveStats.probabilities.dc12Pct / 100, definitelyLost: false, definitelyWon: false };
    }
    if ((h && m.includes(h)) || /\b1x\b/.test(m)) {
      return { prob: liveStats.probabilities.dcHomePct / 100, definitelyLost: false, definitelyWon: false };
    }
    if ((a && m.includes(a)) || /\bx2\b/.test(m)) {
      return { prob: liveStats.probabilities.dcAwayPct / 100, definitelyLost: false, definitelyWon: false };
    }
  }

  if (m === 'empate' || m === 'x' || m.includes('empate')) {
    return { prob: liveStats.probabilities.drawPct / 100, definitelyLost: false, definitelyWon: false };
  }

  if (m.startsWith('vitoria') || m.includes('vence') || m === h || m === a) {
    if (h && m.includes(h)) {
      return { prob: liveStats.probabilities.homeWinPct / 100, definitelyLost: false, definitelyWon: false };
    }
    if (a && m.includes(a)) {
      return { prob: liveStats.probabilities.awayWinPct / 100, definitelyLost: false, definitelyWon: false };
    }
  }

  if (m.includes('proximo gol')) {
    if (h && m.includes(h)) {
      return { prob: liveStats.nextGoal.homeProbPct / 100, definitelyLost: false, definitelyWon: false };
    }
    if (a && m.includes(a)) {
      return { prob: liveStats.nextGoal.awayProbPct / 100, definitelyLost: false, definitelyWon: false };
    }
    return { prob: liveStats.nextGoal.noGoalProbPct / 100, definitelyLost: false, definitelyWon: false };
  }

  // Fallback for live corners/cards/other: maintain baseline scaled slightly
  const fallbackProb =
    leg.probabilityPct > 0
      ? leg.probabilityPct / 100
      : leg.odd > 1.02
        ? 0.94 / leg.odd
        : 0.5;
  return {
    prob: Math.max(0.05, Math.min(0.95, fallbackProb)),
    definitelyLost: false,
    definitelyWon: false,
  };
}

export interface SlipCashOutOffer {
  eligible: boolean;
  cashOutAmount: number;
  liveWinProbPct: number;
  profitDelta: number;
  isProfit: boolean;
  hasLiveLeg: boolean;
  reason: string;
}

export function evaluateSlipCashOut(
  slip: MultipleHistoryItem,
  liveMatchesByEventId?: Map<string, DailyBetOddsMatch>
): SlipCashOutOffer {
  if (slip.status !== 'pending' || slip.stake <= 0 || slip.legs.length === 0) {
    return {
      eligible: false,
      cashOutAmount: 0,
      liveWinProbPct: 0,
      profitDelta: 0,
      isProfit: false,
      hasLiveLeg: false,
      reason:
        slip.status === 'cashed_out'
          ? 'Bilhete encerrado via Cash-Out'
          : slip.status === 'cancelled'
            ? 'Bilhete cancelado (partida adiada)'
            : slip.status === 'won'
              ? 'Bilhete já vencedor'
              : slip.status === 'lost'
                ? 'Bilhete encerrado como perda'
                : 'Stake inválida para Cash-Out',
    };
  }

  if (
    slip.legs.every(
      (l) => l.status === 'cancelled' || l.liveScore?.state === 'cancelled'
    )
  ) {
    return {
      eligible: false,
      cashOutAmount: 0,
      liveWinProbPct: 0,
      profitDelta: 0,
      isProfit: false,
      hasLiveLeg: false,
      reason: 'Cash-Out indisponível · jogo(s) cancelado(s)/adiado(s)',
    };
  }

  if (slip.legs.some((l) => l.status === 'lost')) {
    return {
      eligible: false,
      cashOutAmount: 0,
      liveWinProbPct: 0,
      profitDelta: -slip.stake,
      isProfit: false,
      hasLiveLeg: false,
      reason: 'Cash-Out suspenso · seleção perdida',
    };
  }

  let hasLiveLeg = false;
  let totalProb = 1;

  for (const leg of slip.legs) {
    const liveMatch = leg.eventId
      ? liveMatchesByEventId?.get(leg.eventId)
      : undefined;
    if (liveMatch?.state === 'in' || leg.liveScore?.state === 'in') {
      hasLiveLeg = true;
    }
    const res = computeLiveLegSurvivalProbability(leg, liveMatch);
    if (res.definitelyLost) {
      return {
        eligible: false,
        cashOutAmount: 0,
        liveWinProbPct: 0,
        profitDelta: -slip.stake,
        isProfit: false,
        hasLiveLeg,
        reason: 'Cash-Out suspenso · linha ultrapassada ao vivo',
      };
    }
    totalProb *= res.prob;
  }

  // If SGP (multiple legs on same event), lift slightly toward stored combinedProbability when pre-match
  if (slip.betType === 'sgp' && !hasLiveLeg && slip.combinedProbabilityPct > 0) {
    totalProb = Math.max(totalProb, slip.combinedProbabilityPct / 100);
  }

  const effectiveMetrics = computeEffectiveMultipleMetrics(slip);
  const liveWinProbPct = Math.min(98, Math.max(1, Math.round(totalProb * 100)));
  const potentialReturn =
    effectiveMetrics.effectivePotentialReturn > 0
      ? effectiveMetrics.effectivePotentialReturn
      : Number((slip.stake * effectiveMetrics.effectiveOdd).toFixed(2));

  // Sportsbook Cash-Out formula: fair value discounted by house cash-out margin (92% when live, 90% pre-match)
  const houseFactor = hasLiveLeg ? 0.92 : 0.9;
  const rawCashOut = potentialReturn * totalProb * houseFactor;
  const minOffer = Math.max(0.5, slip.stake * 0.05);
  const maxOffer = potentialReturn * 0.96;
  const cashOutAmount = Number(
    Math.min(maxOffer, Math.max(minOffer, rawCashOut)).toFixed(2)
  );
  const profitDelta = Number((cashOutAmount - slip.stake).toFixed(2));
  const isProfit = profitDelta > 0.01;

  return {
    eligible: cashOutAmount >= 0.5,
    cashOutAmount,
    liveWinProbPct,
    profitDelta,
    isProfit,
    hasLiveLeg,
    reason: hasLiveLeg
      ? isProfit
        ? 'Lucro ao vivo disponível para encerrar'
        : 'Cash-Out ao vivo ativo'
      : 'Cash-Out antecipado disponível',
  };
}

interface InternalLegMarketCandidate {
  id: string;
  category: SuperTipMarketCategory;
  categoryLabel: string;
  marketLabel: string;
  probabilityPct: number;
  statHighlight: string;
  rationale: string;
  pred?: (h: number, a: number) => boolean;
  isPrimary?: boolean;
}

export type SameGameMarketChoice = 'result' | 'goals' | 'corners' | 'cards';

export interface SameGameComboOptions {
  picksPerMatch?: 2 | 3 | 4;
  includeCards?: boolean;
  includeCorners?: boolean;
  selectedMarkets?: SameGameMarketChoice[];
}

function poissonAtMost(lambda: number, maxK: number): number {
  let sum = 0;
  for (let k = 0; k <= maxK; k++) {
    sum += poissonPmf(lambda, k);
  }
  return Math.min(1, Math.max(0, sum));
}

function poissonAtLeast(lambda: number, minK: number): number {
  if (minK <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - poissonAtMost(lambda, minK - 1)));
}

function evalScorelineJointProb(
  lambdaH: number,
  lambdaA: number,
  preds: Array<(h: number, a: number) => boolean>
): number {
  if (preds.length === 0) return 1;
  let sum = 0;
  for (let i = 0; i <= 8; i++) {
    const ph = poissonPmf(lambdaH, i);
    for (let j = 0; j <= 8; j++) {
      if (preds.every((fn) => fn(i, j))) {
        sum += ph * poissonPmf(lambdaA, j);
      }
    }
  }
  return sum;
}

function detectPrimaryPredicate(
  leg: SerieAMultipleLeg
): { category: SuperTipMarketCategory; categoryLabel: string; pred: (h: number, a: number) => boolean; id: string } | null {
  const norm = leg.marketLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const homeNorm = leg.homeTeam
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const awayNorm = leg.awayTeam
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (norm.includes('dupla chance') || norm.includes('hipotese dupla')) {
    if (norm.includes('empate')) {
      if (norm.includes(homeNorm)) {
        return { category: 'result', categoryLabel: 'Resultado', pred: (h, a) => h >= a, id: 'dc_home' };
      }
      if (norm.includes(awayNorm)) {
        return { category: 'result', categoryLabel: 'Resultado', pred: (h, a) => a >= h, id: 'dc_away' };
      }
    }
    return { category: 'result', categoryLabel: 'Resultado', pred: (h, a) => h !== a, id: 'dc_12' };
  }
  if (norm.startsWith('vitoria')) {
    if (norm.includes(homeNorm)) {
      return { category: 'result', categoryLabel: 'Resultado', pred: (h, a) => h > a, id: 'win_home' };
    }
    if (norm.includes(awayNorm)) {
      return { category: 'result', categoryLabel: 'Resultado', pred: (h, a) => a > h, id: 'win_away' };
    }
  }
  if (norm === 'empate') {
    return { category: 'result', categoryLabel: 'Resultado', pred: (h, a) => h === a, id: 'draw' };
  }
  if (norm.includes('mais de 1,5') || norm.includes('mais de 1.5')) {
    return { category: 'goals', categoryLabel: 'Gols', pred: (h, a) => h + a >= 2, id: 'over_15' };
  }
  if (norm.includes('mais de 2,5') || norm.includes('mais de 2.5')) {
    return { category: 'goals', categoryLabel: 'Gols', pred: (h, a) => h + a >= 3, id: 'over_25' };
  }
  if (norm.includes('menos de 2,5') || norm.includes('menos de 2.5')) {
    return { category: 'goals', categoryLabel: 'Gols', pred: (h, a) => h + a <= 2, id: 'under_25' };
  }
  if (norm.includes('menos de 3,5') || norm.includes('menos de 3.5')) {
    return { category: 'goals', categoryLabel: 'Gols', pred: (h, a) => h + a <= 3, id: 'under_35' };
  }
  if (norm.includes('ambas marcam') || norm.includes('ambos marcam')) {
    if (norm.includes('nao')) {
      return { category: 'btts', categoryLabel: 'Ambas marcam', pred: (h, a) => h === 0 || a === 0, id: 'btts_no' };
    }
    return { category: 'btts', categoryLabel: 'Ambas marcam', pred: (h, a) => h >= 1 && a >= 1, id: 'btts_yes' };
  }
  return null;
}

/**
 * Generates coherent Same-Game ("Criar Aposta") combos using the exact same
 * teams/matches from a Dicas quentes multiple, supporting Resultado, Gols,
 * Ambas Marcam, Cartões e Escanteios with exact joint Poisson probabilities.
 */
export function buildSameGameCombosFromLegs(
  legs: SerieAMultipleLeg[],
  optionsOrCount: SameGameComboOptions | 2 | 3 | 4 = 2
): SuperSameGameCombo[] {
  const opts: SameGameComboOptions =
    typeof optionsOrCount === 'number'
      ? { picksPerMatch: optionsOrCount, includeCards: true, includeCorners: true }
      : optionsOrCount;
  const picksPerMatch: 2 | 3 | 4 = opts.picksPerMatch ?? 2;
  const selectedMarkets =
    opts.selectedMarkets && opts.selectedMarkets.length > 0
      ? Array.from(new Set(opts.selectedMarkets))
      : null;
  const includeCards = selectedMarkets
    ? selectedMarkets.includes('cards')
    : opts.includeCards ?? true;
  const includeCorners = selectedMarkets
    ? selectedMarkets.includes('corners')
    : opts.includeCorners ?? true;

  return legs.map((leg, idx) => {
    const lambdaH = Math.max(0.25, leg.expectedGoalsHome || 1.25);
    const lambdaA = Math.max(0.25, leg.expectedGoalsAway || 1.05);
    const totalXg = lambdaH + lambdaA;
    const balanceFactor = 1 - Math.min(1, Math.abs(lambdaH - lambdaA) / 1.4);

    // Use real ESPN boxscore averages when available; otherwise honest tactical Poisson estimate
    const hasRealCards =
      typeof leg.expectedCardsTotal === 'number' && leg.expectedCardsTotal > 0.5;
    const cardsMean = hasRealCards
      ? Number(leg.expectedCardsTotal!.toFixed(1))
      : Number(
          Math.min(
            5.4,
            Math.max(3.2, 3.8 + (totalXg - 2.4) * 0.22 + balanceFactor * 0.55)
          ).toFixed(1)
        );

    const hasRealCorners =
      typeof leg.expectedCornersTotal === 'number' && leg.expectedCornersTotal > 3;
    const cornersMean = hasRealCorners
      ? Number(leg.expectedCornersTotal!.toFixed(1))
      : Number(
          Math.min(
            11.4,
            Math.max(7.6, 8.6 + totalXg * 0.42 + Math.min(0.85, Math.abs(lambdaH - lambdaA) * 0.35))
          ).toFixed(1)
        );

    const pHome = evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h > a]);
    const pDraw = evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h === a]);
    const pAway = evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => a > h]);
    const homeWinPct = Math.round(pHome * 100);
    const drawPct = Math.round(pDraw * 100);
    const awayWinPct = Math.max(0, 100 - homeWinPct - drawPct);

    const primaryMeta = detectPrimaryPredicate(leg);
    const toPct = (p: number) => Math.min(94, Math.max(5, Math.round(p * 100)));

    const resultOptions: InternalLegMarketCandidate[] = [
      {
        id: 'dc_home',
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Dupla chance: ${leg.homeTeam} ou Empate`,
        probabilityPct: toPct(pHome + pDraw),
        statHighlight: `${leg.homeTeam} pontua`,
        rationale: `Proteção do mando (${toPct(pHome + pDraw)}% na matriz de Poisson com xG ${lambdaH.toFixed(2)} × ${lambdaA.toFixed(2)}).`,
        pred: (h, a) => h >= a,
      },
      {
        id: 'dc_away',
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Dupla chance: ${leg.awayTeam} ou Empate`,
        probabilityPct: toPct(pAway + pDraw),
        statHighlight: `${leg.awayTeam} pontua`,
        rationale: `Proteção para visitante invicto (${toPct(pAway + pDraw)}% na matriz de Poisson).`,
        pred: (h, a) => a >= h,
      },
      {
        id: 'dc_12',
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Dupla chance: ${leg.homeTeam} ou ${leg.awayTeam}`,
        probabilityPct: toPct(pHome + pAway),
        statHighlight: 'Sem empate',
        rationale: `Chance de vencedor definido (${toPct(pHome + pAway)}% segundo Poisson).`,
        pred: (h, a) => h !== a,
      },
      {
        id: 'win_home',
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Vitória ${leg.homeTeam}`,
        probabilityPct: toPct(pHome),
        statHighlight: 'Mandante vence',
        rationale: `Favoritismo de ${leg.homeTeam} (${toPct(pHome)}% com ${lambdaH.toFixed(2)} xG projetados).`,
        pred: (h, a) => h > a,
      },
      {
        id: 'win_away',
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Vitória ${leg.awayTeam}`,
        probabilityPct: toPct(pAway),
        statHighlight: 'Visitante vence',
        rationale: `Força de ${leg.awayTeam} fora de casa (${toPct(pAway)}% com ${lambdaA.toFixed(2)} xG projetados).`,
        pred: (h, a) => a > h,
      },
    ];

    const goalOptions: InternalLegMarketCandidate[] = [
      {
        id: 'over_15',
        category: 'goals',
        categoryLabel: 'Gols',
        marketLabel: 'Mais de 1,5 gols',
        probabilityPct: toPct(evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h + a >= 2])),
        statHighlight: `xG ${totalXg.toFixed(2)}`,
        rationale: `Linha segura de 2+ gols com projeção combinada de ${totalXg.toFixed(2)} xG.`,
        pred: (h, a) => h + a >= 2,
      },
      {
        id: 'under_35',
        category: 'goals',
        categoryLabel: 'Gols',
        marketLabel: 'Menos de 3,5 gols',
        probabilityPct: toPct(evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h + a <= 3])),
        statHighlight: 'Teto 3 gols',
        rationale: `Controle de placar até 3 gols (soma projetada de ${totalXg.toFixed(2)} xG).`,
        pred: (h, a) => h + a <= 3,
      },
      {
        id: 'over_25',
        category: 'goals',
        categoryLabel: 'Gols',
        marketLabel: 'Mais de 2,5 gols',
        probabilityPct: toPct(evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h + a >= 3])),
        statHighlight: 'Jogo aberto',
        rationale: `Expectativa de partida movimentada (${totalXg.toFixed(2)} xG combinados).`,
        pred: (h, a) => h + a >= 3,
      },
      {
        id: 'under_25',
        category: 'goals',
        categoryLabel: 'Gols',
        marketLabel: 'Menos de 2,5 gols',
        probabilityPct: toPct(evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h + a <= 2])),
        statHighlight: 'Jogo travado',
        rationale: `Tendência de placar curto (${totalXg.toFixed(2)} xG combinados).`,
        pred: (h, a) => h + a <= 2,
      },
    ];

    const bttsOptions: InternalLegMarketCandidate[] = [
      {
        id: 'btts_yes',
        category: 'btts',
        categoryLabel: 'Ambas marcam',
        marketLabel: 'Ambas marcam: Sim',
        probabilityPct: toPct(evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h >= 1 && a >= 1])),
        statHighlight: '2 ataques',
        rationale: `Ambos os ataques com volume (${lambdaH.toFixed(2)} e ${lambdaA.toFixed(2)} xG).`,
        pred: (h, a) => h >= 1 && a >= 1,
      },
      {
        id: 'btts_no',
        category: 'btts',
        categoryLabel: 'Ambas marcam',
        marketLabel: 'Ambas marcam: Não',
        probabilityPct: toPct(evalScorelineJointProb(lambdaH, lambdaA, [(h, a) => h === 0 || a === 0])),
        statHighlight: 'Zero no placar',
        rationale: `Um dos ataques projeta baixa conversão (${Math.min(lambdaH, lambdaA).toFixed(2)} xG).`,
        pred: (h, a) => h === 0 || a === 0,
      },
    ];

    const cardsSourceLabel = hasRealCards ? 'Média real ESPN' : 'Projeção Poisson';
    const cardCandidatesRaw = [
      { id: 'cards_o25', label: 'Mais de 2,5 cartões', prob: Math.round(poissonAtLeast(cardsMean, 3) * 100), bonus: 2 },
      { id: 'cards_o35', label: 'Mais de 3,5 cartões', prob: Math.round(poissonAtLeast(cardsMean, 4) * 100), bonus: 4 },
      { id: 'cards_o45', label: 'Mais de 4,5 cartões', prob: Math.round(poissonAtLeast(cardsMean, 5) * 100), bonus: 3 },
      { id: 'cards_u45', label: 'Menos de 4,5 cartões', prob: Math.round(poissonAtMost(cardsMean, 4) * 100), bonus: cardsMean <= 3.5 ? 3 : 0 },
      { id: 'cards_u55', label: 'Menos de 5,5 cartões', prob: Math.round(poissonAtMost(cardsMean, 5) * 100), bonus: 2 },
      { id: 'cards_u65', label: 'Menos de 6,5 cartões', prob: Math.round(poissonAtMost(cardsMean, 6) * 100), bonus: 0 },
    ]
      .filter((c) => c.prob >= 62 && c.prob <= 88)
      .sort((a, b) => (b.prob + b.bonus) - (a.prob + a.bonus));

    const cardsFallback = {
      id: cardsMean >= 4.2 ? 'cards_o25' : 'cards_u55',
      label: cardsMean >= 4.2 ? 'Mais de 2,5 cartões' : 'Menos de 5,5 cartões',
      prob: toPct(cardsMean >= 4.2 ? poissonAtLeast(cardsMean, 3) : poissonAtMost(cardsMean, 5)),
    };
    const chosenCard = cardCandidatesRaw[0] ?? cardsFallback;
    const cardOption: InternalLegMarketCandidate = {
      id: chosenCard.id,
      category: 'cards',
      categoryLabel: 'Cartões',
      marketLabel: chosenCard.label,
      probabilityPct: chosenCard.prob,
      statHighlight: `${cardsSourceLabel} ${cardsMean.toFixed(1).replace('.', ',')}`,
      rationale: `${cardsSourceLabel}: expectativa de ${cardsMean.toFixed(1).replace('.', ',')} cartões no confronto.`,
    };

    const cornersSourceLabel = hasRealCorners ? 'Média real ESPN' : 'Projeção Poisson';
    const cornerCandidatesRaw = [
      { id: 'corners_o75', label: 'Mais de 7,5 escanteios', prob: Math.round(poissonAtLeast(cornersMean, 8) * 100), bonus: 3 },
      { id: 'corners_o85', label: 'Mais de 8,5 escanteios', prob: Math.round(poissonAtLeast(cornersMean, 9) * 100), bonus: 4 },
      { id: 'corners_o95', label: 'Mais de 9,5 escanteios', prob: Math.round(poissonAtLeast(cornersMean, 10) * 100), bonus: 3 },
      { id: 'corners_u115', label: 'Menos de 11,5 escanteios', prob: Math.round(poissonAtMost(cornersMean, 11) * 100), bonus: 2 },
      { id: 'corners_u125', label: 'Menos de 12,5 escanteios', prob: Math.round(poissonAtMost(cornersMean, 12) * 100), bonus: 0 },
    ]
      .filter((c) => c.prob >= 62 && c.prob <= 88)
      .sort((a, b) => (b.prob + b.bonus) - (a.prob + a.bonus));

    const cornersFallback = {
      id: cornersMean >= 9.5 ? 'corners_o75' : 'corners_u115',
      label: cornersMean >= 9.5 ? 'Mais de 7,5 escanteios' : 'Menos de 11,5 escanteios',
      prob: toPct(cornersMean >= 9.5 ? poissonAtLeast(cornersMean, 8) : poissonAtMost(cornersMean, 11)),
    };
    const chosenCorner = cornerCandidatesRaw[0] ?? cornersFallback;
    const cornerOption: InternalLegMarketCandidate = {
      id: chosenCorner.id,
      category: 'corners',
      categoryLabel: 'Escanteios',
      marketLabel: chosenCorner.label,
      probabilityPct: chosenCorner.prob,
      statHighlight: `${cornersSourceLabel} ${cornersMean.toFixed(1).replace('.', ',')}`,
      rationale: `${cornersSourceLabel}: expectativa de ${cornersMean.toFixed(1).replace('.', ',')} escanteios na partida.`,
    };

    const primaryCandidate: InternalLegMarketCandidate | null = primaryMeta
      ? {
          id: primaryMeta.id,
          category: primaryMeta.category,
          categoryLabel: primaryMeta.categoryLabel,
          marketLabel: leg.marketLabel,
          probabilityPct: leg.probabilityPct,
          statHighlight: 'Base da dica',
          rationale: leg.rationale,
          pred: primaryMeta.pred,
          isPrimary: true,
        }
      : null;

    const bestResult =
      primaryCandidate?.category === 'result'
        ? primaryCandidate
        : resultOptions.slice().sort((a, b) => b.probabilityPct - a.probabilityPct)[0];
    const bestGoal =
      primaryCandidate?.category === 'goals'
        ? primaryCandidate
        : goalOptions.slice().sort((a, b) => b.probabilityPct - a.probabilityPct)[0];
    const bestBtts =
      primaryCandidate?.category === 'btts'
        ? primaryCandidate
        : bttsOptions.slice().sort((a, b) => b.probabilityPct - a.probabilityPct)[0];

    const resultPool = primaryCandidate?.category === 'result' ? [primaryCandidate] : resultOptions;
    const goalPool = primaryCandidate?.category === 'goals' ? [primaryCandidate] : goalOptions;
    const bttsPool = primaryCandidate?.category === 'btts' ? [primaryCandidate] : bttsOptions;

    const computeJoint = (picks: InternalLegMarketCandidate[]): number => {
      const preds = picks
        .map((p) => p.pred)
        .filter((fn): fn is (h: number, a: number) => boolean => Boolean(fn));
      const scoreProb = evalScorelineJointProb(lambdaH, lambdaA, preds);
      const indepProb = picks
        .filter((p) => !p.pred)
        .reduce((acc, p) => acc * (p.probabilityPct / 100), 1);
      return scoreProb * indepProb;
    };

    let bestPicks: InternalLegMarketCandidate[] = [];
    let bestJointProb = 0;
    let bestScore = -Infinity;

    const evaluateSet = (picks: InternalLegMarketCandidate[]) => {
      const joint = computeJoint(picks);
      const jointPct = joint * 100;
      const avgPct =
        picks.reduce((acc, p) => acc + p.probabilityPct, 0) / picks.length;
      const hasPrimary = picks.some((p) => p.isPrimary);
      const hasCards = picks.some((p) => p.category === 'cards');
      const hasCorners = picks.some((p) => p.category === 'corners');
      const minIndividual = Math.min(...picks.map((p) => p.probabilityPct));
      const lowFloorPenalty = minIndividual < 54 ? (54 - minIndividual) * 1.4 : 0;

      // Gently alternate Cards / Corners emphasis on 2/jogo so both markets appear cleanly across the slate
      const varietyBonus =
        picksPerMatch === 2
          ? (hasCards && idx % 2 === 0 ? 5 : 0) + (hasCorners && idx % 2 === 1 ? 5 : 0)
          : (hasCards ? 5 : 0) + (hasCorners ? 5 : 0);

      const score =
        jointPct * 1.45 +
        avgPct * 0.4 +
        (hasPrimary ? 7 : 0) +
        varietyBonus -
        lowFloorPenalty;

      if (score > bestScore && jointPct >= 10) {
        bestScore = score;
        bestJointProb = joint;
        bestPicks = picks;
      }
    };

    const cardList = includeCards ? [cardOption] : [];
    const cornerList = includeCorners ? [cornerOption] : [];

    if (selectedMarkets) {
      const wantResult = selectedMarkets.includes('result');
      const wantGoals = selectedMarkets.includes('goals');
      const wantCorners = selectedMarkets.includes('corners');
      const wantCards = selectedMarkets.includes('cards');
      const marketOrder: Record<SameGameMarketChoice, number> = {
        result: 0,
        goals: 1,
        corners: 2,
        cards: 3,
      };
      const extras: InternalLegMarketCandidate[] = [
        ...(wantCorners ? [cornerOption] : []),
        ...(wantCards ? [cardOption] : []),
      ];

      if (wantResult && wantGoals) {
        let bestPairScore = -Infinity;
        for (const r of resultPool) {
          for (const g of goalPool) {
            const candidateSet = [r, g, ...extras];
            const joint = computeJoint(candidateSet);
            const jointPct = joint * 100;
            const avgPct =
              candidateSet.reduce((acc, p) => acc + p.probabilityPct, 0) /
              candidateSet.length;
            const hasPrimary = candidateSet.some((p) => p.isPrimary);
            const minIndividual = Math.min(...candidateSet.map((p) => p.probabilityPct));
            const lowFloorPenalty = minIndividual < 54 ? (54 - minIndividual) * 1.4 : 0;
            const score =
              jointPct * 1.45 + avgPct * 0.4 + (hasPrimary ? 7 : 0) - lowFloorPenalty;

            if (score > bestPairScore) {
              bestPairScore = score;
              bestJointProb = joint;
              bestPicks = candidateSet;
            }
          }
        }
      } else {
        const picked: InternalLegMarketCandidate[] = [];
        if (wantResult) picked.push(bestResult);
        if (wantGoals) picked.push(bestGoal);
        picked.push(...extras);
        bestPicks = picked;
        bestJointProb = computeJoint(bestPicks);
      }

      bestPicks = bestPicks
        .slice()
        .sort(
          (a, b) =>
            (marketOrder[a.category as SameGameMarketChoice] ?? 99) -
            (marketOrder[b.category as SameGameMarketChoice] ?? 99)
        );
    } else if (picksPerMatch === 4) {
      for (const r of resultPool) {
        for (const g of goalPool) {
          if (includeCards && includeCorners) {
            evaluateSet([r, g, cardOption, cornerOption]);
          } else if (includeCards) {
            for (const b of bttsPool) evaluateSet([r, g, b, cardOption]);
          } else if (includeCorners) {
            for (const b of bttsPool) evaluateSet([r, g, b, cornerOption]);
          } else {
            for (const b of bttsPool) evaluateSet([r, g, b]);
          }
        }
      }
    } else if (picksPerMatch === 3) {
      const anchor = primaryCandidate ?? bestResult;
      if (includeCards && includeCorners) {
        evaluateSet([anchor, cardOption, cornerOption]);
      }
      for (const r of resultPool) {
        for (const g of goalPool) {
          for (const c of cardList) evaluateSet([r, g, c]);
          for (const cn of cornerList) evaluateSet([r, g, cn]);
          for (const b of bttsPool) evaluateSet([r, g, b]);
        }
      }
      for (const r of resultPool) {
        for (const c of cardList) {
          for (const cn of cornerList) evaluateSet([r, c, cn]);
        }
      }
    } else {
      // picksPerMatch === 2
      const anchor = primaryCandidate ?? bestResult;
      if (includeCards) evaluateSet([anchor, cardOption]);
      if (includeCorners) evaluateSet([anchor, cornerOption]);
      for (const r of resultPool) {
        for (const g of goalPool) evaluateSet([r, g]);
        for (const b of bttsPool) evaluateSet([r, b]);
      }
      if (primaryCandidate?.category !== 'result') {
        for (const g of goalPool) {
          for (const b of bttsPool) evaluateSet([g, b]);
        }
      }
    }

    // Ultimate fallback
    if (bestPicks.length === 0) {
      const pool: InternalLegMarketCandidate[] = [
        primaryCandidate ?? bestResult,
        ...(includeCards ? [cardOption] : []),
        ...(includeCorners ? [cornerOption] : []),
        primaryCandidate?.category === 'goals' ? bestResult : bestGoal,
        bestBtts,
      ];
      bestPicks = pool.slice(0, Math.min(picksPerMatch, pool.length));
      bestJointProb = computeJoint(bestPicks);
    }

    const jointPctRaw = bestJointProb * 100;
    const combinedProbabilityPct = Math.min(
      90,
      Math.max(8, Math.round(jointPctRaw))
    );
    const avgLegProbabilityPct = Math.round(
      bestPicks.reduce((acc, p) => acc + p.probabilityPct, 0) / bestPicks.length
    );
    const fairOddEstimate = Number(
      (100 / Math.max(5, combinedProbabilityPct)).toFixed(2)
    );

    const picks: SuperCombinedLeg[] = bestPicks.map((pick) => ({
      eventId: leg.eventId,
      leagueSlug: leg.leagueSlug,
      homeTeam: leg.homeTeam,
      awayTeam: leg.awayTeam,
      homeShortCode: leg.homeShortCode,
      awayShortCode: leg.awayShortCode,
      homeLogoUrl: leg.homeLogoUrl,
      awayLogoUrl: leg.awayLogoUrl,
      homeColor: leg.homeColor,
      awayColor: leg.awayColor,
      competition: leg.competition,
      dateLabel: leg.dateLabel,
      marketLabel: pick.marketLabel,
      probabilityPct: pick.probabilityPct,
      expectedGoalsHome: lambdaH,
      expectedGoalsAway: lambdaA,
      expectedCardsTotal: pick.category === 'cards' ? cardsMean : leg.expectedCardsTotal ?? null,
      expectedCornersTotal: pick.category === 'corners' ? cornersMean : leg.expectedCornersTotal ?? null,
      rationale: pick.rationale,
      category: pick.category,
      categoryLabel: pick.categoryLabel,
      statHighlight: pick.statHighlight,
      fairOdd: Number((100 / Math.max(5, pick.probabilityPct)).toFixed(2)),
      riskLevel:
        pick.probabilityPct >= 72
          ? 'baixo'
          : pick.probabilityPct >= 58
            ? 'moderado'
            : 'alto',
    }));

    const categoriesLabel = bestPicks.map((p) => p.categoryLabel).join(' + ');

    return {
      eventId: leg.eventId || `${leg.homeShortCode}-${leg.awayShortCode}-${idx}`,
      leagueSlug: leg.leagueSlug || 'world',
      competition: leg.competition || 'Internacional',
      dateLabel: leg.dateLabel,
      homeTeam: leg.homeTeam,
      awayTeam: leg.awayTeam,
      homeShortCode: leg.homeShortCode,
      awayShortCode: leg.awayShortCode,
      homeLogoUrl: leg.homeLogoUrl,
      awayLogoUrl: leg.awayLogoUrl,
      homeColor: leg.homeColor,
      awayColor: leg.awayColor,
      expectedGoalsHome: lambdaH,
      expectedGoalsAway: lambdaA,
      expectedCardsTotal: includeCards ? cardsMean : leg.expectedCardsTotal ?? null,
      expectedCornersTotal: includeCorners ? cornersMean : leg.expectedCornersTotal ?? null,
      homeWinPct,
      drawPct,
      awayWinPct,
      picks,
      combinedProbabilityPct,
      avgLegProbabilityPct,
      fairOddEstimate,
      summary: `Combinada no mesmo jogo (${categoriesLabel}) com probabilidade conjunta na matriz de Poisson.`,
    };
  });
}

export function buildLegFromAnalysisPayload(
  fixture: SuggestedFixture,
  payload: AnalysisResponsePayload,
  model: PoissonModelResult
): SerieAMultipleLeg {
  const { data } = payload;
  const homeName = data.homeTeam?.name || fixture.homeTeam;
  const awayName = data.awayTeam?.name || fixture.awayTeam;
  const lambdaH = Math.max(0.15, model.expectedGoalsHome);
  const lambdaA = Math.max(0.15, model.expectedGoalsAway);
  const totalXg = lambdaH + lambdaA;
  const minTeamXg = Math.min(lambdaH, lambdaA);

  const homeDoubleChance = Math.min(96, model.homeWinPct + model.drawPct);
  const awayDoubleChance = Math.min(96, model.awayWinPct + model.drawPct);
  const under35Pct = Math.round(
    Math.min(0.98, Math.max(0.02, poissonAtMost(totalXg, 3))) * 100
  );
  const under25Pct = Math.round(
    Math.min(0.98, Math.max(0.02, 1 - model.over25Pct / 100)) * 100
  );
  const bttsNoPct = Math.round(
    Math.min(0.98, Math.max(0.02, 1 - model.bttsPct / 100)) * 100
  );

  const homeLast5 = data.module1LastFive?.home;
  const awayLast5 = data.module1LastFive?.away;
  const homeStanding = data.module3Standings?.home;
  const awayStanding = data.module3Standings?.away;
  const homePosStr = homeStanding?.position ? `${homeStanding.position}º` : 'N/D';
  const awayPosStr = awayStanding?.position ? `${awayStanding.position}º` : 'N/D';

  const options: Array<{
    marketLabel: string;
    probabilityPct: number;
    score: number;
    rationale: string;
  }> = [];

  if (homeDoubleChance >= 68) {
    options.push({
      marketLabel: `Dupla chance: ${homeName} ou Empate`,
      probabilityPct: homeDoubleChance,
      score: homeDoubleChance + (homeDoubleChance >= 74 ? 9 : 6),
      rationale: `${homeName} (${homePosStr}) soma ${homeLast5?.wins ?? 0}V-${homeLast5?.draws ?? 0}E nos últimos 5 jogos com ${homeDoubleChance}% de chance de pontuar.`,
    });
  }

  if (awayDoubleChance >= 68) {
    options.push({
      marketLabel: `Dupla chance: ${awayName} ou Empate`,
      probabilityPct: awayDoubleChance,
      score: awayDoubleChance + (awayDoubleChance >= 74 ? 9 : 6),
      rationale: `${awayName} (${awayPosStr}) soma ${awayLast5?.wins ?? 0}V-${awayLast5?.draws ?? 0}E nos últimos 5 jogos com ${awayDoubleChance}% de chance de sair invicto.`,
    });
  }

  if (model.over15Pct >= 68 && totalXg >= 2.05) {
    options.push({
      marketLabel: 'Mais de 1,5 gols',
      probabilityPct: model.over15Pct,
      score: model.over15Pct + (model.over15Pct >= 75 ? 7 : 5),
      rationale: `Tendência sólida de gols com soma de xG em ${totalXg.toFixed(2)} (${model.over15Pct}% na matriz de Poisson).`,
    });
  }

  if (under35Pct >= 72 && totalXg <= 2.55) {
    options.push({
      marketLabel: 'Menos de 3,5 gols',
      probabilityPct: under35Pct,
      score: under35Pct + 4,
      rationale: `Ritmo controlado (xG combinado ${totalXg.toFixed(2)}) projeta ${under35Pct}% de chance de até 3 gols.`,
    });
  }

  if (
    model.homeWinPct >= 62 &&
    model.homeWinPct - model.awayWinPct >= 25 &&
    model.homeWinPct - model.drawPct >= 18
  ) {
    options.push({
      marketLabel: `Vitória ${homeName}`,
      probabilityPct: model.homeWinPct,
      score: model.homeWinPct + (model.homeWinPct >= 70 ? 2 : -3),
      rationale: `Favoritismo claro de ${homeName} (${homePosStr}): xG ${lambdaH.toFixed(2)} × ${lambdaA.toFixed(2)}.`,
    });
  }

  if (
    model.awayWinPct >= 62 &&
    model.awayWinPct - model.homeWinPct >= 25 &&
    model.awayWinPct - model.drawPct >= 18
  ) {
    options.push({
      marketLabel: `Vitória ${awayName}`,
      probabilityPct: model.awayWinPct,
      score: model.awayWinPct + (model.awayWinPct >= 70 ? 2 : -3),
      rationale: `Superioridade de ${awayName} (${awayPosStr}): xG ${lambdaA.toFixed(2)} × ${lambdaH.toFixed(2)}.`,
    });
  }

  if (model.over25Pct >= 64 && totalXg >= 2.85) {
    options.push({
      marketLabel: 'Mais de 2,5 gols',
      probabilityPct: model.over25Pct,
      score: model.over25Pct - 3,
      rationale: `Alta projeção ofensiva (${totalXg.toFixed(2)} xG combinados).`,
    });
  }

  if (under25Pct >= 64 && totalXg <= 2.02) {
    options.push({
      marketLabel: 'Menos de 2,5 gols',
      probabilityPct: under25Pct,
      score: under25Pct + 1,
      rationale: `Equilíbrio defensivo com xG combinado contido em ${totalXg.toFixed(2)}.`,
    });
  }

  if (model.bttsPct >= 64 && minTeamXg >= 1.1) {
    options.push({
      marketLabel: 'Ambas marcam: Sim',
      probabilityPct: model.bttsPct,
      score: model.bttsPct - 3,
      rationale: `Ambos os ataques superam 1,10 xG (${lambdaH.toFixed(2)} e ${lambdaA.toFixed(2)}).`,
    });
  } else if (bttsNoPct >= 66 && minTeamXg <= 0.78) {
    options.push({
      marketLabel: 'Ambas marcam: Não',
      probabilityPct: bttsNoPct,
      score: bttsNoPct,
      rationale: `Um dos ataques projeta baixo volume (${minTeamXg.toFixed(2)} xG).`,
    });
  }

  if (options.length === 0) {
    const fallbacks = [
      {
        marketLabel: `Dupla chance: ${homeName} ou Empate`,
        probabilityPct: homeDoubleChance,
        score: homeDoubleChance,
        rationale: `Proteção do mando para ${homeName} (${homePosStr}) com cobertura do empate.`,
      },
      {
        marketLabel: `Dupla chance: ${awayName} ou Empate`,
        probabilityPct: awayDoubleChance,
        score: awayDoubleChance,
        rationale: `Proteção para ${awayName} (${awayPosStr}) pontuar fora de casa.`,
      },
      {
        marketLabel: 'Mais de 1,5 gols',
        probabilityPct: model.over15Pct,
        score: model.over15Pct - 1,
        rationale: `Soma projetada de ${totalXg.toFixed(2)} xG entre ${homeName} e ${awayName}.`,
      },
      {
        marketLabel: 'Menos de 3,5 gols',
        probabilityPct: under35Pct,
        score: under35Pct - 1,
        rationale: `Projeção moderada de ${totalXg.toFixed(2)} xG favorece até 3 gols.`,
      },
    ];
    fallbacks.sort((a, b) => b.probabilityPct - a.probabilityPct);
    options.push(fallbacks[0]);
  }

  options.sort((a, b) => b.score - a.score);
  const best = options[0];

  const hCards = data.module4Complementary?.home?.avgCards;
  const aCards = data.module4Complementary?.away?.avgCards;
  const hCorners = data.module4Complementary?.home?.avgCorners;
  const aCorners = data.module4Complementary?.away?.avgCorners;

  const expectedCardsTotal =
    typeof hCards === 'number' && typeof aCards === 'number' && hCards + aCards > 0.5
      ? Number((hCards + aCards).toFixed(1))
      : null;
  const expectedCornersTotal =
    typeof hCorners === 'number' &&
    typeof aCorners === 'number' &&
    hCorners + aCorners > 3
      ? Number((hCorners + aCorners).toFixed(1))
      : null;

  return {
    leagueSlug: fixture.leagueSlug || 'world',
    homeTeam: homeName,
    awayTeam: awayName,
    homeShortCode:
      data.homeTeam?.shortCode ||
      fixture.homeShortCode ||
      homeName.slice(0, 3).toUpperCase(),
    awayShortCode:
      data.awayTeam?.shortCode ||
      fixture.awayShortCode ||
      awayName.slice(0, 3).toUpperCase(),
    homeLogoUrl: data.homeTeam?.logoUrl || fixture.homeLogoUrl,
    awayLogoUrl: data.awayTeam?.logoUrl || fixture.awayLogoUrl,
    homeColor: data.homeTeam?.primaryColor || fixture.homeColor || '#0F766E',
    awayColor: data.awayTeam?.primaryColor || fixture.awayColor || '#1D4ED8',
    competition: data.competition || fixture.competition,
    dateLabel: fixture.dateLabel || data.matchDateInfo || 'A definir',
    marketLabel: best.marketLabel,
    probabilityPct: best.probabilityPct,
    expectedGoalsHome: Number(lambdaH.toFixed(2)),
    expectedGoalsAway: Number(lambdaA.toFixed(2)),
    expectedCardsTotal,
    expectedCornersTotal,
    rationale: best.rationale,
    riskLevel:
      best.probabilityPct >= 72
        ? 'baixo'
        : best.probabilityPct >= 58
          ? 'moderado'
          : 'alto',
  };
}
