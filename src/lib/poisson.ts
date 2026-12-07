import type {
  ActiveModulesConfig,
  AppSettings,
  MatchAnalysisData,
  PoissonModelResult,
  ScorelineProbability,
  ValueBetComparison,
} from '../types/football.js';

function factorial(n: number): number {
  if (n <= 1) return 1;
  let result = 1;
  for (let i = 2; i <= n; i++) {
    result *= i;
  }
  return result;
}

export function poissonPmf(lambda: number, k: number): number {
  const safeLambda = Math.max(0.05, lambda);
  return (Math.exp(-safeLambda) * Math.pow(safeLambda, k)) / factorial(k);
}

/**
 * Largest-remainder rounding so integer percentages always sum to exactly 100.
 */
function roundTo100(values: [number, number, number]): [number, number, number] {
  const sum = values[0] + values[1] + values[2];
  if (sum <= 0) return [34, 33, 33];

  const normalized = values.map((v) => (v / sum) * 100);
  const floored = normalized.map((v) => Math.floor(v));
  const remainders = normalized.map((v, idx) => ({
    idx,
    rem: v - floored[idx],
  }));

  let deficit = 100 - (floored[0] + floored[1] + floored[2]);
  remainders.sort((a, b) => b.rem - a.rem);

  for (let i = 0; i < deficit; i++) {
    floored[remainders[i % 3].idx] += 1;
  }

  return [floored[0], floored[1], floored[2]];
}

export function calculatePoissonModel(
  data: MatchAnalysisData,
  settings?: Partial<AppSettings>,
  contextOverride?: { homeDelta?: number; awayDelta?: number }
): PoissonModelResult {
  const modules: ActiveModulesConfig = {
    lastFive: true,
    headToHead: true,
    standings: true,
    poisson: true,
    goalsAndBtts: true,
    corners: true,
    cards: true,
    contextFactors: true,
    ...settings?.activeModules,
  };

  const recentWeightConfig = settings?.recentFormWeight ?? 0.35;
  const homeAdvBoost = settings?.homeAdvantageMultiplier ?? 1.12;

  const hs = data.module3Standings.home;
  const as = data.module3Standings.away;

  const rawLeagueBaselines = [hs.leagueAvgGoalsPerTeam, as.leagueAvgGoalsPerTeam].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0.75 && v <= 2.2
  );
  const LEAGUE_BASELINE_GOALS =
    rawLeagueBaselines.length > 0
      ? rawLeagueBaselines.reduce((sum, v) => sum + v, 0) / rawLeagueBaselines.length
      : 1.32;

  const shrinkRate = (
    totalGoals: number,
    games: number,
    priorRate: number,
    priorWeight = 4
  ): number => (totalGoals + priorWeight * priorRate) / Math.max(1, games + priorWeight);

  // 1. Season standings attack & defense strength (Module 3), incorporating home/away splits when available
  let seasonHomeLambda: number | null = null;
  let seasonAwayLambda: number | null = null;
  let usedVenueSplit = false;

  if (
    modules.standings &&
    hs.played &&
    hs.played > 0 &&
    hs.goalsFor !== null &&
    hs.goalsAgainst !== null &&
    as.played &&
    as.played > 0 &&
    as.goalsFor !== null &&
    as.goalsAgainst !== null
  ) {
    const homeAttackOverall = shrinkRate(hs.goalsFor, hs.played, LEAGUE_BASELINE_GOALS);
    const homeConcededOverall = shrinkRate(hs.goalsAgainst, hs.played, LEAGUE_BASELINE_GOALS);
    const awayAttackOverall = shrinkRate(as.goalsFor, as.played, LEAGUE_BASELINE_GOALS);
    const awayConcededOverall = shrinkRate(as.goalsAgainst, as.played, LEAGUE_BASELINE_GOALS);

    const hasVenueSplit =
      typeof hs.homeAttackAvg === 'number' &&
      typeof hs.homeConcededAvg === 'number' &&
      typeof as.awayAttackAvg === 'number' &&
      typeof as.awayConcededAvg === 'number';

    if (hasVenueSplit) {
      usedVenueSplit = true;
      const homeVenueAtk = hs.homeAttackAvg! * 0.75 + LEAGUE_BASELINE_GOALS * 1.08 * 0.25;
      const homeVenueDef = hs.homeConcededAvg! * 0.75 + LEAGUE_BASELINE_GOALS * 0.92 * 0.25;
      const awayVenueAtk = as.awayAttackAvg! * 0.75 + LEAGUE_BASELINE_GOALS * 0.92 * 0.25;
      const awayVenueDef = as.awayConcededAvg! * 0.75 + LEAGUE_BASELINE_GOALS * 1.08 * 0.25;

      const blendedHomeAtk = homeVenueAtk * 0.6 + homeAttackOverall * 0.4;
      const blendedHomeDef = homeVenueDef * 0.6 + homeConcededOverall * 0.4;
      const blendedAwayAtk = awayVenueAtk * 0.6 + awayAttackOverall * 0.4;
      const blendedAwayDef = awayVenueDef * 0.6 + awayConcededOverall * 0.4;

      seasonHomeLambda = blendedHomeAtk * 0.55 + blendedAwayDef * 0.45;
      seasonAwayLambda = blendedAwayAtk * 0.55 + blendedHomeDef * 0.45;
    } else {
      // Combine own attacking rate with opponent's defensive concession rate
      seasonHomeLambda = homeAttackOverall * 0.55 + awayConcededOverall * 0.45;
      seasonAwayLambda = awayAttackOverall * 0.55 + homeConcededOverall * 0.45;
    }
  }

  // 2. Recent 5 matches form (Module 1), filtering by real venue (Mandante em casa / Visitante fora) when available
  let recentHomeLambda: number | null = null;
  let recentAwayLambda: number | null = null;
  let usedRecentVenueSplit = false;

  const h5 = data.module1LastFive.home;
  const a5 = data.module1LastFive.away;

  if (modules.lastFive && (h5.matches.length > 0 || a5.matches.length > 0)) {
    const hCount = h5.matches.length;
    const aCount = a5.matches.length;

    const hOverallAtk =
      hCount > 0 && h5.avgGoalsScored !== null ? h5.avgGoalsScored : LEAGUE_BASELINE_GOALS;
    const hOverallDef =
      hCount > 0 && h5.avgGoalsConceded !== null ? h5.avgGoalsConceded : LEAGUE_BASELINE_GOALS;
    const aOverallAtk =
      aCount > 0 && a5.avgGoalsScored !== null ? a5.avgGoalsScored : LEAGUE_BASELINE_GOALS;
    const aOverallDef =
      aCount > 0 && a5.avgGoalsConceded !== null ? a5.avgGoalsConceded : LEAGUE_BASELINE_GOALS;

    const hasHomeVenueRecent =
      typeof h5.venueMatchesCount === 'number' &&
      h5.venueMatchesCount >= 2 &&
      typeof h5.venueAvgGoalsScored === 'number' &&
      typeof h5.venueAvgGoalsConceded === 'number';
    const hasAwayVenueRecent =
      typeof a5.venueMatchesCount === 'number' &&
      a5.venueMatchesCount >= 2 &&
      typeof a5.venueAvgGoalsScored === 'number' &&
      typeof a5.venueAvgGoalsConceded === 'number';

    if (hasHomeVenueRecent || hasAwayVenueRecent) {
      usedRecentVenueSplit = true;
    }

    const hRawAtk = hasHomeVenueRecent
      ? h5.venueAvgGoalsScored! * 0.6 + hOverallAtk * 0.4
      : hOverallAtk;
    const hRawDef = hasHomeVenueRecent
      ? h5.venueAvgGoalsConceded! * 0.6 + hOverallDef * 0.4
      : hOverallDef;
    const aRawAtk = hasAwayVenueRecent
      ? a5.venueAvgGoalsScored! * 0.6 + aOverallAtk * 0.4
      : aOverallAtk;
    const aRawDef = hasAwayVenueRecent
      ? a5.venueAvgGoalsConceded! * 0.6 + aOverallDef * 0.4
      : aOverallDef;

    const effHCount = hasHomeVenueRecent ? Math.max(hCount, h5.venueMatchesCount!) : hCount;
    const effACount = hasAwayVenueRecent ? Math.max(aCount, a5.venueMatchesCount!) : aCount;

    const hAtk =
      effHCount > 0
        ? (hRawAtk * effHCount + 2.5 * LEAGUE_BASELINE_GOALS) / (effHCount + 2.5)
        : LEAGUE_BASELINE_GOALS;
    const hDef =
      effHCount > 0
        ? (hRawDef * effHCount + 2.5 * LEAGUE_BASELINE_GOALS) / (effHCount + 2.5)
        : LEAGUE_BASELINE_GOALS;
    const aAtk =
      effACount > 0
        ? (aRawAtk * effACount + 2.5 * LEAGUE_BASELINE_GOALS) / (effACount + 2.5)
        : LEAGUE_BASELINE_GOALS;
    const aDef =
      effACount > 0
        ? (aRawDef * effACount + 2.5 * LEAGUE_BASELINE_GOALS) / (effACount + 2.5)
        : LEAGUE_BASELINE_GOALS;

    recentHomeLambda = hAtk * 0.55 + aDef * 0.45;
    recentAwayLambda = aAtk * 0.55 + hDef * 0.45;
  }

  // 3. Head-to-Head historical adjustment (Module 2)
  let h2hHomeLambda: number | null = null;
  let h2hAwayLambda: number | null = null;

  const h2h = data.module2HeadToHead;
  if (modules.headToHead && h2h.totalMatchesAnalyzed > 0) {
    const total = h2h.totalMatchesAnalyzed;
    const homeShare = (h2h.homeTeamWins + h2h.draws * 0.5) / total;
    const awayShare = (h2h.awayTeamWins + h2h.draws * 0.5) / total;
    const avgH2HGoals = h2h.avgGoalsPerMatch ?? LEAGUE_BASELINE_GOALS * 2;

    h2hHomeLambda = Math.max(0.4, avgH2HGoals * (0.35 + homeShare * 0.3));
    h2hAwayLambda = Math.max(0.35, avgH2HGoals * (0.35 + awayShare * 0.3));
  }

  // Weighted aggregation across available & enabled modules
  const wSeason = seasonHomeLambda !== null ? 0.52 : 0;
  const wRecent = recentHomeLambda !== null ? recentWeightConfig : 0;
  const wH2H = h2hHomeLambda !== null ? 0.14 : 0;

  const totalWeight = wSeason + wRecent + wH2H;

  let baseHomeLambda = LEAGUE_BASELINE_GOALS * 1.05;
  let baseAwayLambda = LEAGUE_BASELINE_GOALS * 0.88;

  if (totalWeight > 0) {
    baseHomeLambda =
      ((seasonHomeLambda ?? 0) * wSeason +
        (recentHomeLambda ?? 0) * wRecent +
        (h2hHomeLambda ?? 0) * wH2H) /
      totalWeight;

    baseAwayLambda =
      ((seasonAwayLambda ?? 0) * wSeason +
        (recentAwayLambda ?? 0) * wRecent +
        (h2hAwayLambda ?? 0) * wH2H) /
      totalWeight;
  }

  // 3b. Expected Goals (xG / xGA) quality blend & luck/regression correction (Module 4)
  const hc = data.module4Complementary.home;
  const ac = data.module4Complementary.away;
  let xgAdjustmentHome = 0;
  let xgAdjustmentAway = 0;

  if (
    typeof hc?.avgXg === 'number' &&
    typeof ac?.avgXga === 'number' &&
    typeof ac?.avgXg === 'number' &&
    typeof hc?.avgXga === 'number'
  ) {
    const xgHomeRate = hc.avgXg * 0.56 + ac.avgXga * 0.44;
    const xgAwayRate = ac.avgXg * 0.56 + hc.avgXga * 0.44;

    const blendedHome = baseHomeLambda * 0.68 + xgHomeRate * 0.32;
    const blendedAway = baseAwayLambda * 0.68 + xgAwayRate * 0.32;

    xgAdjustmentHome += blendedHome - baseHomeLambda;
    xgAdjustmentAway += blendedAway - baseAwayLambda;
    baseHomeLambda = blendedHome;
    baseAwayLambda = blendedAway;
  }

  // Mean-reversion adjustment when Goals - xG shows unsustainably hot/cold finishing or lucky wins
  if (typeof hc?.goalsMinusXg === 'number') {
    if (hc.goalsMinusXg >= 0.45) {
      const nudge = -Math.min(0.14, (hc.goalsMinusXg - 0.3) * 0.14);
      baseHomeLambda = Math.max(0.35, baseHomeLambda + nudge);
      xgAdjustmentHome += nudge;
    } else if (hc.goalsMinusXg <= -0.45) {
      const nudge = Math.min(0.14, (Math.abs(hc.goalsMinusXg) - 0.3) * 0.14);
      baseHomeLambda += nudge;
      xgAdjustmentHome += nudge;
    }
  }
  if (typeof ac?.goalsMinusXg === 'number') {
    if (ac.goalsMinusXg >= 0.45) {
      const nudge = -Math.min(0.14, (ac.goalsMinusXg - 0.3) * 0.14);
      baseAwayLambda = Math.max(0.3, baseAwayLambda + nudge);
      xgAdjustmentAway += nudge;
    } else if (ac.goalsMinusXg <= -0.45) {
      const nudge = Math.min(0.14, (Math.abs(ac.goalsMinusXg) - 0.3) * 0.14);
      baseAwayLambda += nudge;
      xgAdjustmentAway += nudge;
    }
  }

  // Apply home advantage multiplier without double-counting when venue-split home/away stats are already present
  const venueAlreadyApplied = usedVenueSplit || usedRecentVenueSplit;
  const effectiveHomeBoost = venueAlreadyApplied
    ? Math.max(0.95, 1.03 + (homeAdvBoost - 1.12) * 0.75)
    : homeAdvBoost;
  const effectiveAwayFactor = venueAlreadyApplied
    ? Math.max(0.88, Math.min(1.04, 0.97 - (homeAdvBoost - 1.12) * 0.6))
    : 2 - homeAdvBoost > 0.75
      ? Math.max(0.86, 2 - homeAdvBoost * 0.98)
      : 0.9;

  let lambdaHome = baseHomeLambda * effectiveHomeBoost;
  let lambdaAway = baseAwayLambda * effectiveAwayFactor;

  // 4. Contextual factors adjustment (Module 5)
  const deltaHome = modules.contextFactors
    ? (contextOverride?.homeDelta ?? data.module5Context.contextualImpactHome ?? 0)
    : 0;
  const deltaAway = modules.contextFactors
    ? (contextOverride?.awayDelta ?? data.module5Context.contextualImpactAway ?? 0)
    : 0;

  lambdaHome = Math.min(3.8, Math.max(0.3, lambdaHome + deltaHome));
  lambdaAway = Math.min(3.6, Math.max(0.25, lambdaAway + deltaAway));

  // 5. Build Poisson matrix up to 8 goals each (0..8) and expose 0..5 display matrix
  const MAX_CALC = 8;
  const DISPLAY_SIZE = 6;
  const matrix: number[][] = Array.from({ length: DISPLAY_SIZE }, () =>
    Array(DISPLAY_SIZE).fill(0)
  );

  let rawHomeWin = 0;
  let rawDraw = 0;
  let rawAwayWin = 0;
  let rawOver15 = 0;
  let rawOver25 = 0;
  let rawOver35 = 0;
  let rawBtts = 0;

  const allScores: ScorelineProbability[] = [];

  for (let i = 0; i <= MAX_CALC; i++) {
    const pHome = poissonPmf(lambdaHome, i);
    for (let j = 0; j <= MAX_CALC; j++) {
      const pAway = poissonPmf(lambdaAway, j);
      const pJoint = pHome * pAway;

      if (i > j) rawHomeWin += pJoint;
      else if (i === j) rawDraw += pJoint;
      else rawAwayWin += pJoint;

      if (i + j >= 2) rawOver15 += pJoint;
      if (i + j >= 3) rawOver25 += pJoint;
      if (i + j >= 4) rawOver35 += pJoint;
      if (i >= 1 && j >= 1) rawBtts += pJoint;

      if (i < DISPLAY_SIZE && j < DISPLAY_SIZE) {
        matrix[i][j] = Number((pJoint * 100).toFixed(1));
        allScores.push({
          homeGoals: i,
          awayGoals: j,
          probability: Number((pJoint * 100).toFixed(1)),
        });
      }
    }
  }

  const [homeWinPct, drawPct, awayWinPct] = roundTo100([
    rawHomeWin,
    rawDraw,
    rawAwayWin,
  ]);

  allScores.sort((a, b) => b.probability - a.probability);
  const topScorelines = allScores.slice(0, 6);
  const best = topScorelines[0] ?? { homeGoals: 1, awayGoals: 1, probability: 12 };

  const over15Pct = Math.min(98, Math.max(2, Math.round(rawOver15 * 100)));
  const over25Pct = Math.min(96, Math.max(2, Math.round(rawOver25 * 100)));
  const over35Pct = Math.min(94, Math.max(2, Math.round(rawOver35 * 100)));
  const bttsPct = Math.min(95, Math.max(3, Math.round(rawBtts * 100)));

  // 5b. Goal timing probabilities (Over 0.5 HT & 70'+ Late Goals)
  const totalLambda = lambdaHome + lambdaAway;
  const theoreticalOver05Ht = (1 - Math.exp(-0.44 * totalLambda)) * 100;
  const teamHtSamples = [hc?.over05HtPct, ac?.over05HtPct].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  const over05HtRaw =
    teamHtSamples.length > 0
      ? theoreticalOver05Ht * 0.58 +
        (teamHtSamples.reduce((a, b) => a + b, 0) / teamHtSamples.length) * 0.42
      : theoreticalOver05Ht;
  const over05HtPct = Math.min(92, Math.max(18, Math.round(over05HtRaw)));

  const theoreticalLate70 = (1 - Math.exp(-0.27 * totalLambda)) * 100;
  const teamLateSamples = [
    hc?.lateGoalsScoredPct,
    hc?.lateGoalsConcededPct,
    ac?.lateGoalsScoredPct,
    ac?.lateGoalsConcededPct,
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  let lateGoal70Raw =
    teamLateSamples.length > 0
      ? theoreticalLate70 * 0.62 +
        (teamLateSamples.reduce((a, b) => a + b, 0) / teamLateSamples.length) * 0.38
      : theoreticalLate70;
  if (
    (typeof data.module5Context.homeTeamContext.restDays === 'number' &&
      data.module5Context.homeTeamContext.restDays <= 3) ||
    (typeof data.module5Context.awayTeamContext.restDays === 'number' &&
      data.module5Context.awayTeamContext.restDays <= 3)
  ) {
    lateGoal70Raw += 4;
  }
  const lateGoal70PlusPct = Math.min(90, Math.max(15, Math.round(lateGoal70Raw)));

  // 5c. Value Bet Comparison vs Real Bookmaker Odds
  const valueBets: ValueBetComparison[] = [];
  const bOdds = data.bookmakerOdds;
  if (bOdds) {
    const pushComparison = (
      market: string,
      modelProbPct: number,
      bookmakerOdd: number | null | undefined
    ) => {
      if (!bookmakerOdd || !Number.isFinite(bookmakerOdd) || bookmakerOdd <= 1.01) return;
      const fairOdd = Number((100 / Math.max(4, modelProbPct)).toFixed(2));
      const bookmakerImpliedPct = Number((100 / bookmakerOdd).toFixed(1));
      const edgePct = Number((((modelProbPct / 100) * bookmakerOdd - 1) * 100).toFixed(1));
      valueBets.push({
        market,
        modelProbPct,
        fairOdd,
        bookmakerOdd,
        bookmakerImpliedPct,
        edgePct,
        isValue: edgePct >= 3.0,
      });
    };

    pushComparison(`Vitória ${data.homeTeam.name}`, homeWinPct, bOdds.homeOdd);
    pushComparison('Empate', drawPct, bOdds.drawOdd);
    pushComparison(`Vitória ${data.awayTeam.name}`, awayWinPct, bOdds.awayOdd);

    if (typeof bOdds.overUnderLine === 'number' && bOdds.overUnderLine > 0) {
      let overLinePct = over25Pct;
      if (bOdds.overUnderLine <= 1.6) overLinePct = over15Pct;
      else if (bOdds.overUnderLine >= 3.4) overLinePct = over35Pct;
      const underLinePct = Math.max(2, Math.min(98, 100 - overLinePct));
      pushComparison(`Mais de ${bOdds.overUnderLine} gols`, overLinePct, bOdds.overOdd);
      pushComparison(`Menos de ${bOdds.overUnderLine} gols`, underLinePct, bOdds.underOdd);
    }

    valueBets.sort((a, b) => b.edgePct - a.edgePct);
  }

  let favoriteLabel = 'Equilibrado';
  if (homeWinPct - awayWinPct >= 8 && homeWinPct >= drawPct) {
    favoriteLabel = `${data.homeTeam.name} (Mandante)`;
  } else if (awayWinPct - homeWinPct >= 8 && awayWinPct >= drawPct) {
    favoriteLabel = `${data.awayTeam.name} (Visitante)`;
  } else if (drawPct > homeWinPct && drawPct > awayWinPct) {
    favoriteLabel = 'Tendência ao Empate';
  } else if (homeWinPct > awayWinPct) {
    favoriteLabel = `Leve vantagem: ${data.homeTeam.name}`;
  } else if (awayWinPct > homeWinPct) {
    favoriteLabel = `Leve vantagem: ${data.awayTeam.name}`;
  }

  let goalTrendLabel = 'Mais de 1,5 gols';
  if (over25Pct >= 58) {
    goalTrendLabel = 'Mais de 2,5 gols';
  } else if (over15Pct < 60) {
    goalTrendLabel = 'Menos de 2,5 gols';
  }

  return {
    expectedGoalsHome: Number(lambdaHome.toFixed(2)),
    expectedGoalsAway: Number(lambdaAway.toFixed(2)),
    homeWinPct,
    drawPct,
    awayWinPct,
    over15Pct,
    over25Pct,
    bttsPct,
    over05HtPct,
    lateGoal70PlusPct,
    valueBets: valueBets.length > 0 ? valueBets : undefined,
    mostLikelyScore: {
      homeGoals: best.homeGoals,
      awayGoals: best.awayGoals,
      probabilityPct: best.probability,
    },
    topScorelines,
    matrix,
    favoriteLabel,
    goalTrendLabel,
    methodologyBreakdown: {
      seasonAttackHome: seasonHomeLambda !== null ? Number(seasonHomeLambda.toFixed(2)) : null,
      seasonAttackAway: seasonAwayLambda !== null ? Number(seasonAwayLambda.toFixed(2)) : null,
      recentFormHome: recentHomeLambda !== null ? Number(recentHomeLambda.toFixed(2)) : null,
      recentFormAway: recentAwayLambda !== null ? Number(recentAwayLambda.toFixed(2)) : null,
      h2hFactorHome: h2hHomeLambda !== null ? Number(h2hHomeLambda.toFixed(2)) : null,
      h2hFactorAway: h2hAwayLambda !== null ? Number(h2hAwayLambda.toFixed(2)) : null,
      homeAdvantageBoost: homeAdvBoost,
      contextualDeltaHome: Number(deltaHome.toFixed(2)),
      contextualDeltaAway: Number(deltaAway.toFixed(2)),
      xgAdjustmentHome: Number(xgAdjustmentHome.toFixed(2)),
      xgAdjustmentAway: Number(xgAdjustmentAway.toFixed(2)),
      venueSplitApplied: venueAlreadyApplied,
    },
  };
}

export interface PoissonMarketsSnapshot {
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  homeWinPct: number;
  drawPct: number;
  awayWinPct: number;
  homeDoubleChancePct: number;
  awayDoubleChancePct: number;
  over15Pct: number;
  over25Pct: number;
  under25Pct: number;
  under35Pct: number;
  bttsPct: number;
  bttsNoPct: number;
}

export function computePoissonMarketsFromLambdas(
  rawLambdaHome: number,
  rawLambdaAway: number
): PoissonMarketsSnapshot {
  const lambdaHome = Math.min(3.8, Math.max(0.3, rawLambdaHome));
  const lambdaAway = Math.min(3.6, Math.max(0.25, rawLambdaAway));

  let rawHomeWin = 0;
  let rawDraw = 0;
  let rawAwayWin = 0;
  let rawOver15 = 0;
  let rawOver25 = 0;
  let rawUnder35 = 0;
  let rawBtts = 0;

  for (let i = 0; i <= 8; i++) {
    const pHome = poissonPmf(lambdaHome, i);
    for (let j = 0; j <= 8; j++) {
      const pAway = poissonPmf(lambdaAway, j);
      const pJoint = pHome * pAway;

      if (i > j) rawHomeWin += pJoint;
      else if (i === j) rawDraw += pJoint;
      else rawAwayWin += pJoint;

      if (i + j >= 2) rawOver15 += pJoint;
      if (i + j >= 3) rawOver25 += pJoint;
      if (i + j <= 3) rawUnder35 += pJoint;
      if (i >= 1 && j >= 1) rawBtts += pJoint;
    }
  }

  const [homeWinPct, drawPct, awayWinPct] = roundTo100([
    rawHomeWin,
    rawDraw,
    rawAwayWin,
  ]);

  const over15Pct = Math.min(98, Math.max(2, Math.round(rawOver15 * 100)));
  const over25Pct = Math.min(96, Math.max(2, Math.round(rawOver25 * 100)));
  const under35Pct = Math.min(97, Math.max(8, Math.round(rawUnder35 * 100)));
  const bttsPct = Math.min(95, Math.max(3, Math.round(rawBtts * 100)));

  return {
    expectedGoalsHome: Number(lambdaHome.toFixed(2)),
    expectedGoalsAway: Number(lambdaAway.toFixed(2)),
    homeWinPct,
    drawPct,
    awayWinPct,
    homeDoubleChancePct: Math.min(97, homeWinPct + drawPct),
    awayDoubleChancePct: Math.min(97, awayWinPct + drawPct),
    over15Pct,
    over25Pct,
    under25Pct: Math.max(2, 100 - over25Pct),
    under35Pct,
    bttsPct,
    bttsNoPct: Math.max(5, 100 - bttsPct),
  };
}

