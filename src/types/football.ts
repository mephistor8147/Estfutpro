export type MatchOutcome = 'V' | 'E' | 'D';

export interface RecentMatchItem {
  date: string | null;
  opponent: string;
  venue: 'Casa' | 'Fora';
  scoreFor: number;
  scoreAgainst: number;
  outcome: MatchOutcome;
  competition: string | null;
}

export interface TeamLastFiveStats {
  matches: RecentMatchItem[];
  wins: number;
  draws: number;
  losses: number;
  goalsScored: number;
  goalsConceded: number;
  avgGoalsScored: number;
  avgGoalsConceded: number;
  homeSummary: string | null;
  awaySummary: string | null;
  venueFilteredSummary?: string | null;
  venueMatchesCount?: number;
  venueAvgGoalsScored?: number | null;
  venueAvgGoalsConceded?: number | null;
}

export interface HeadToHeadMatch {
  date: string | null;
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
  competition: string | null;
}

export interface HeadToHeadStats {
  totalMatchesAnalyzed: number;
  homeTeamWins: number;
  awayTeamWins: number;
  draws: number;
  avgGoalsPerMatch: number | null;
  recentMatches: HeadToHeadMatch[];
}

export interface TeamStandingsStats {
  position: number | null;
  points: number | null;
  played: number | null;
  wins: number | null;
  draws: number | null;
  losses: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  goalDifference: number | null;
  winPercentage: number | null;
  homeRecord: string | null;
  awayRecord: string | null;
  homeAttackAvg?: number | null;
  homeConcededAvg?: number | null;
  awayAttackAvg?: number | null;
  awayConcededAvg?: number | null;
  leagueAvgGoalsPerTeam?: number | null;
}

export interface TeamComplementaryStats {
  avgCorners: number | null;
  avgCards: number | null;
  avgShots: number | null;
  avgShotsOnTarget: number | null;
  avgPossessionPct: number | null;
  bttsPct: number | null;
  over15Pct: number | null;
  over25Pct: number | null;
  avgXg?: number | null;
  avgXga?: number | null;
  goalsMinusXg?: number | null;
  regressionAlert?: string | null;
  avgShotsConceded?: number | null;
  avgShotsOnTargetConceded?: number | null;
  avgCornersConceded?: number | null;
  venueShotsOnTargetAvg?: number | null;
  venueShotsOnTargetConcededAvg?: number | null;
  firstHalfGoalPct?: number | null;
  firstHalfConcededPct?: number | null;
  over05HtPct?: number | null;
  lateGoalsScoredPct?: number | null;
  lateGoalsConcededPct?: number | null;
}

export interface TeamContextFactors {
  absencesAndSuspensions: string[];
  restDays: number | null;
  recentCoachChange: string | null;
  formNote: string | null;
}

export interface MatchContextFactors {
  homeAdvantageNote: string | null;
  matchImportance: string | null;
  mustWinHome?: string | null;
  mustWinAway?: string | null;
  scheduleCongestionHome?: string | null;
  scheduleCongestionAway?: string | null;
  homeTeamContext: TeamContextFactors;
  awayTeamContext: TeamContextFactors;
  contextualImpactHome: number; // -0.35 to +0.35 goal expectancy adjustment
  contextualImpactAway: number; // -0.35 to +0.35 goal expectancy adjustment
}

export interface BookmakerMarketOdds {
  provider: string;
  homeOdd: number | null;
  drawOdd: number | null;
  awayOdd: number | null;
  overUnderLine?: number | null;
  overOdd?: number | null;
  underOdd?: number | null;
}

export interface TeamIdentity {
  name: string;
  shortCode: string;
  primaryColor: string;
  secondaryColor: string;
  logoUrl?: string;
}

export interface MatchAnalysisData {
  competition: string;
  season: string;
  matchDateInfo: string | null;
  homeTeam: TeamIdentity;
  awayTeam: TeamIdentity;
  bookmakerOdds?: BookmakerMarketOdds | null;
  module1LastFive: {
    home: TeamLastFiveStats;
    away: TeamLastFiveStats;
  };
  module2HeadToHead: HeadToHeadStats;
  module3Standings: {
    home: TeamStandingsStats;
    away: TeamStandingsStats;
  };
  module4Complementary: {
    home: TeamComplementaryStats;
    away: TeamComplementaryStats;
  };
  module5Context: MatchContextFactors;
  dataWarnings: string[];
}

export interface ScorelineProbability {
  homeGoals: number;
  awayGoals: number;
  probability: number; // 0..100
}

export interface ValueBetComparison {
  market: string;
  modelProbPct: number;
  fairOdd: number;
  bookmakerOdd: number;
  bookmakerImpliedPct: number;
  edgePct: number;
  isValue: boolean;
}

export interface PoissonModelResult {
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  homeWinPct: number; // integer, sums to 100 with drawPct & awayWinPct
  drawPct: number;
  awayWinPct: number;
  over15Pct: number;
  over25Pct: number;
  bttsPct: number;
  over05HtPct?: number;
  lateGoal70PlusPct?: number;
  valueBets?: ValueBetComparison[];
  mostLikelyScore: {
    homeGoals: number;
    awayGoals: number;
    probabilityPct: number;
  };
  topScorelines: ScorelineProbability[];
  matrix: number[][]; // matrix[homeGoals][awayGoals] in 0..100%
  favoriteLabel: string;
  goalTrendLabel: string;
  methodologyBreakdown: {
    seasonAttackHome: number | null;
    seasonAttackAway: number | null;
    recentFormHome: number | null;
    recentFormAway: number | null;
    h2hFactorHome: number | null;
    h2hFactorAway: number | null;
    homeAdvantageBoost: number;
    contextualDeltaHome: number;
    contextualDeltaAway: number;
    xgAdjustmentHome?: number;
    xgAdjustmentAway?: number;
    venueSplitApplied?: boolean;
  };
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface AnalysisResponsePayload {
  id: string;
  updatedAt: string;
  data: MatchAnalysisData;
  sources: GroundingSource[];
}

export type MatchLiveState = 'pre' | 'in' | 'post' | 'cancelled';

export interface LiveMatchScore {
  homeGoals: number;
  awayGoals: number;
  state: MatchLiveState;
  clock?: string;
  statusDetail: string;
  updatedAt: string;
  sourceLabel?: string;
  eventId?: string;
  leagueSlug?: string;
}

export interface LiveScoreQueryItem {
  key: string;
  eventId?: string;
  leagueSlug?: string;
  competition?: string;
  homeTeam: string;
  awayTeam: string;
  marketLabel?: string;
  dateHint?: string;
}

export interface LiveScoreMatchResult {
  key: string;
  found: boolean;
  state: MatchLiveState;
  completed: boolean;
  homeGoals?: number;
  awayGoals?: number;
  clock?: string;
  statusDetail: string;
  eventId?: string;
  leagueSlug?: string;
  sourceLabel: string;
  marketStatus?: MultipleLegStatus;
  updatedAt: string;
}

export interface PredictionHistoryItem {
  id: string;
  createdAt: string;
  updatedAt: string;
  competition: string;
  homeTeam: TeamIdentity;
  awayTeam: TeamIdentity;
  predictedHomePct: number;
  predictedDrawPct: number;
  predictedAwayPct: number;
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  mostLikelyScore: string;
  over25Pct: number;
  bttsPct: number;
  liveScore?: LiveMatchScore;
  actualScore?: {
    homeGoals: number;
    awayGoals: number;
    recordedAt: string;
  };
  snapshot?: AnalysisResponsePayload;
}

export type ChampionshipScope = 'brasil' | 'principais' | 'todos';
export type UpdateMode = 'auto' | 'manual';
export type MatchSearchWindow = 'today' | '48h' | 'week';
export type MatchSortMode = 'time' | 'league' | 'odds_balance';

export interface ActiveModulesConfig {
  lastFive: boolean;
  headToHead: boolean;
  standings: boolean;
  poisson: boolean;
  goalsAndBtts: boolean;
  corners: boolean;
  cards: boolean;
  contextFactors: boolean;
}

export interface SearchPreferences {
  window: MatchSearchWindow;
  includeLiveMatches: boolean;
  sortBy: MatchSortMode;
  favoriteLeagues: string[];
}

export interface NotificationPreferences {
  enabled: boolean;
  browserPush: boolean;
  notifyLiveGoals: boolean;
  notifyBetResolved: boolean;
  notifyDailySuperTip: boolean;
  notifyKickoffMinutes: 0 | 15 | 30 | 60;
  soundEnabled: boolean;
}

export interface AppSettings {
  championshipScope: ChampionshipScope;
  updateMode: UpdateMode;
  activeModules: ActiveModulesConfig;
  recentFormWeight: number; // 0.15 to 0.55
  homeAdvantageMultiplier: number; // 1.00 to 1.25
  searchPreferences: SearchPreferences;
  notifications: NotificationPreferences;
}

export interface AppGlobalConfig {
  appName: string;
  appLogoUrl?: string;
  announcementBanner: string;
  bannerLogoUrl?: string;
  bannerLogoEnabled?: boolean;
  maintenanceMode: boolean;
  bettingMenuEnabled: boolean;
  defaultChampionshipScope: ChampionshipScope;
  defaultMultipleCount: 3 | 4 | 5 | 10;
  defaultSearchWindow: MatchSearchWindow;
  oddsMarginPct: number;
  minTipProbabilityPct: number;
  tipsTimeFilterEnabled?: boolean;
  tipsStartTime?: string;
  tipsEndTime?: string;
  updatedAt?: string;
  updatedByEmail?: string;
}

export type UserRole = 'user' | 'admin';
export type UserAccountStatus = 'active' | 'blocked';

export interface UserAccountRecord {
  uid: string;
  ownerId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  status: UserAccountStatus;
  analysesCount: number;
  multiplesCount: number;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
}

export type BettingMarketKey =
  | 'home'
  | 'draw'
  | 'away'
  | 'dc_1x'
  | 'dc_x2'
  | 'dc_12'
  | 'over15'
  | 'under15'
  | 'over25'
  | 'under25'
  | 'over35'
  | 'under35'
  | 'btts'
  | 'btts_no'
  | 'cards_over35'
  | 'cards_under35'
  | 'cards_over45'
  | 'cards_under45'
  | 'cards_over55'
  | 'cards_under55'
  | 'corners_over85'
  | 'corners_under85'
  | 'corners_over95'
  | 'corners_under95'
  | 'corners_over105'
  | 'corners_under105'
  | 'next_goal_home'
  | 'next_goal_none'
  | 'next_goal_away';

export interface OverUnderLineOdds {
  line: string;
  overKey: BettingMarketKey;
  underKey: BettingMarketKey;
  overLabel: string;
  underLabel: string;
  overProbPct: number;
  underProbPct: number;
  overOdd: number;
  underOdd: number;
}

export interface LiveNextGoalMarket {
  homeProbPct: number;
  noGoalProbPct: number;
  awayProbPct: number;
  homeOdd: number;
  noGoalOdd: number;
  awayOdd: number;
}

export interface DailyBetOddsMatch {
  eventId: string;
  leagueSlug: string;
  competition: string;
  dateLabel: string;
  kickoffIso: string;
  timestamp: number;
  state: MatchLiveState;
  clock?: string;
  liveMinute?: number;
  liveMarketsLocked?: boolean;
  statusDetail: string;
  homeTeam: string;
  awayTeam: string;
  homeShortCode: string;
  awayShortCode: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  homeColor: string;
  awayColor: string;
  homeScore?: number;
  awayScore?: number;
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  expectedCardsTotal?: number | null;
  expectedCornersTotal?: number | null;
  probabilities: {
    homeWinPct: number;
    drawPct: number;
    awayWinPct: number;
    dcHomePct: number;
    dcAwayPct: number;
    dc12Pct: number;
    over15Pct: number;
    under15Pct: number;
    over25Pct: number;
    under25Pct: number;
    over35Pct: number;
    under35Pct: number;
    bttsPct: number;
    bttsNoPct: number;
  };
  odds: {
    home: number;
    draw: number;
    away: number;
    dc_1x: number;
    dc_x2: number;
    dc_12: number;
    over15: number;
    under15: number;
    over25: number;
    under25: number;
    over35: number;
    under35: number;
    btts: number;
    btts_no: number;
  };
  nextGoal?: LiveNextGoalMarket;
  liveSettledMarkets?: Partial<Record<BettingMarketKey, 'won' | 'lost' | 'locked'>>;
  cardsLines?: OverUnderLineOdds[];
  cornersLines?: OverUnderLineOdds[];
  oddsSource: 'espn_model' | 'poisson_calibrated' | 'flashscore';
  recommendedMarket: string;
  recommendedOdd: number;
  recommendedProbPct: number;
  valueEdgePct?: number | null;
  bookmakerOddForBestValue?: number | null;
  fairOddForBestValue?: number | null;
  bestValueMarket?: string | null;
}

export interface DailyBetsResponse {
  dateLabel: string;
  updatedAt: string;
  oddsMarginPct: number;
  totalMatches: number;
  sources?: Array<'espn' | 'flashscore'>;
  matches: DailyBetOddsMatch[];
}

export interface InAppNotificationItem {
  id: string;
  title: string;
  message: string;
  category: 'goal' | 'bet' | 'tip' | 'system';
  createdAt: string;
}

export interface SuggestedFixture {
  homeTeam: string;
  awayTeam: string;
  homeShortCode?: string;
  awayShortCode?: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  homeColor?: string;
  awayColor?: string;
  leagueSlug?: string;
  competition: string;
  dateLabel: string;
  source?: 'espn' | 'flashscore' | 'web';
}

export interface TeamMatchSearchItem extends SuggestedFixture {
  eventId?: string;
  state: 'in' | 'pre' | 'post';
  scoreLabel?: string;
  timestamp?: number;
}

export interface TeamMatchSearchResponse {
  team: {
    name: string;
    shortCode: string;
    logoUrl?: string;
    primaryColor?: string;
    defaultCompetition?: string;
  } | null;
  matches: TeamMatchSearchItem[];
  filteredByCompetition?: boolean;
  usedCompetitionFallback?: boolean;
  updatedAt: string;
}

export type MultipleDayFilter = 'all' | 'today' | 'tomorrow';
export type MultipleLegStatus = 'pending' | 'won' | 'lost' | 'cancelled';
export type MultipleTipStatus = 'pending' | 'won' | 'lost' | 'cashed_out' | 'cancelled';
export type MultipleBetType = 'single' | 'multiple' | 'sgp';
export type TipRiskLevel = 'baixo' | 'moderado' | 'alto';

export type TipAccuracyFeedbackRating =
  | 'accurate'
  | 'overestimated'
  | 'underestimated'
  | 'high_goals_miss'
  | 'upsets_heavy';

export interface CompetitionVariableWeights {
  recentFormWeight: number;
  homeAdvantageMultiplier: number;
  standingsMotivationWeight: number;
  injuriesRotationWeight: number;
  marketCautionFloorPct: number;
}

export interface CompetitionFeedbackPreference {
  leagueSlug: string;
  competitionLabel: string;
  rating: TipAccuracyFeedbackRating | null;
  note?: string;
  weights: CompetitionVariableWeights;
  updatedAt: string;
  aiAdjusted?: boolean;
}

export interface TipCalibrationHistoricalStats {
  totalSlips: number;
  wonSlips: number;
  lostSlips: number;
  wonLegs: number;
  lostLegs: number;
  hitRatePct: number | null;
  competitionSlips: number;
  competitionWonLegs: number;
  competitionLostLegs: number;
  competitionHitRatePct: number | null;
  weakMarkets: Array<{
    marketType: string;
    won: number;
    lost: number;
    hitRatePct: number;
  }>;
}

export interface TipCalibrationFeedbackPayload {
  leagueSlug: string;
  competitionLabel: string;
  rating?: TipAccuracyFeedbackRating | null;
  note?: string;
  preferredWeights?: Partial<CompetitionVariableWeights>;
  historicalStats: TipCalibrationHistoricalStats;
}

export interface SerieAMultipleLeg {
  eventId?: string;
  leagueSlug?: string;
  homeTeam: string;
  awayTeam: string;
  homeShortCode: string;
  awayShortCode: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  homeColor?: string;
  awayColor?: string;
  competition?: string;
  dateLabel: string;
  marketLabel: string;
  probabilityPct: number;
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  expectedCardsTotal?: number | null;
  expectedCornersTotal?: number | null;
  rationale: string;
  aiCalibrated?: boolean;
  championshipContext?: string;
  riskLevel?: TipRiskLevel;
  originalMarketLabel?: string;
  originalProbabilityPct?: number;
  aiConfidenceShiftPct?: number;
}

export interface SerieAMultipleTip {
  leagueSlug?: string;
  requestedCount?: number;
  onlyToday?: boolean;
  dayFilter?: MultipleDayFilter;
  competition: string;
  updatedAt: string;
  legs: SerieAMultipleLeg[];
  combinedProbabilityPct: number;
  fairOddEstimate: number;
  sourceUrl: string;
  aiEnhanced?: boolean;
  aiSummary?: string;
  aiUpdatedAt?: string;
  aiSources?: GroundingSource[];
  appliedCompetitionWeights?: CompetitionVariableWeights;
  aiWeightAdjustmentReason?: string;
}

export type SuperTipMarketCategory =
  | 'result'
  | 'goals'
  | 'btts'
  | 'cards'
  | 'corners';

export interface SuperCombinedLeg extends SerieAMultipleLeg {
  category: SuperTipMarketCategory;
  categoryLabel: string;
  statHighlight: string;
  fairOdd: number;
  kickoffIso?: string;
  expectedCardsTotal?: number | null;
  expectedCornersTotal?: number | null;
}

export interface SuperSameGameCombo {
  eventId: string;
  leagueSlug: string;
  competition: string;
  dateLabel: string;
  kickoffIso?: string;
  homeTeam: string;
  awayTeam: string;
  homeShortCode: string;
  awayShortCode: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  homeColor?: string;
  awayColor?: string;
  expectedGoalsHome: number;
  expectedGoalsAway: number;
  expectedCardsTotal: number | null;
  expectedCornersTotal: number | null;
  homeWinPct: number;
  drawPct: number;
  awayWinPct: number;
  picks: SuperCombinedLeg[];
  combinedProbabilityPct: number;
  avgLegProbabilityPct: number;
  fairOddEstimate: number;
  summary: string;
}

export interface SuperMultiComboCard {
  id: string;
  title: string;
  legs: SuperCombinedLeg[];
  combinedProbabilityPct: number;
  avgProbabilityPct: number;
  fairOdd: number;
  firstKickoffIso?: string;
  firstKickoffLabel: string;
}

export interface SuperCombinedTip {
  updatedAt: string;
  scopeLabel: string;
  isTodaySlate: boolean;
  multiMatchLegs: SuperCombinedLeg[];
  multiMatchCombinedPct: number;
  multiMatchAvgPct: number;
  multiMatchFairOdd: number;
  multiComboCards?: SuperMultiComboCard[];
  sameGameCombos: SuperSameGameCombo[];
  sourceUrl: string;
  aiEnhanced?: boolean;
  aiSummary?: string;
  aiUpdatedAt?: string;
  aiSources?: GroundingSource[];
}

export interface MultipleHistoryLeg extends SerieAMultipleLeg {
  odd: number;
  status: MultipleLegStatus;
  category?: SuperTipMarketCategory;
  categoryLabel?: string;
  statHighlight?: string;
  fairOdd?: number;
  comboCombinedProbabilityPct?: number;
  comboFairOdd?: number;
  liveScore?: LiveMatchScore;
  actualScore?: {
    homeGoals: number;
    awayGoals: number;
    statusDetail?: string;
  };
}

export interface MultipleHistoryItem {
  id: string;
  tipSignature: string;
  createdAt: string;
  competition: string;
  leagueSlug: string;
  dayFilter: MultipleDayFilter;
  legs: MultipleHistoryLeg[];
  combinedProbabilityPct: number;
  totalOdd: number;
  stake: number;
  potentialReturn: number;
  status: MultipleTipStatus;
  betType?: MultipleBetType;
  cashedOutAmount?: number;
  cashedOutAt?: string;
  resolvedAt?: string;
  source?: 'tip' | 'image';
  bookmaker?: string;
  notes?: string;
}

export interface ParsedBetSlipLeg {
  homeTeam: string;
  awayTeam: string;
  homeShortCode: string;
  awayShortCode: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  homeColor?: string;
  awayColor?: string;
  competition: string;
  leagueSlug?: string;
  dateLabel: string;
  marketLabel: string;
  odd: number;
  status: MultipleLegStatus;
}

export interface ParsedBetSlipResponse {
  isBetSlip: boolean;
  needsLocalOcr?: boolean;
  extractionMode?: 'vision' | 'ocr';
  betType?: MultipleBetType;
  uniqueMatchesCount?: number;
  hasSameGameCombo?: boolean;
  bookmaker?: string;
  title: string;
  competition: string;
  leagueSlug: string;
  stake: number;
  totalOdd: number;
  potentialReturn: number;
  status: MultipleTipStatus;
  legs: ParsedBetSlipLeg[];
  notes?: string;
}
