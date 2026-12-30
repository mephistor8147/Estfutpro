import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import type {
  AnalysisResponsePayload,
  ChampionshipScope,
  CompetitionVariableWeights,
  DailyBetsResponse,
  GroundingSource,
  LiveScoreMatchResult,
  LiveScoreQueryItem,
  MatchAnalysisData,
  MatchLiveState,
  MultipleDayFilter,
  MultipleLegStatus,
  MultipleTipStatus,
  ParsedBetSlipLeg,
  ParsedBetSlipResponse,
  SearchPreferences,
  SerieAMultipleLeg,
  SerieAMultipleTip,
  SuggestedFixture,
  SuperCombinedLeg,
  SuperCombinedTip,
  TipAccuracyFeedbackRating,
  TipCalibrationFeedbackPayload,
  TipRiskLevel,
} from '../types/football.js';
import {
  analyzeMatchViaEspn,
  buildMultipleTipViaEspn,
  buildSuperCombinedTipViaEspn,
  checkMultipleLegsResultsViaEspn,
  enrichParsedBetLegsViaEspn,
  evaluateMultipleMarketOutcome,
  fetchEspnLiveFixtures,
  fetchLiveScoresViaEspn,
  fetchTodayBettingMatchesViaEspn,
  getMultipleMatchContextForAi,
  type MultipleLegCheckInput,
  type MultipleLegCheckResult,
} from './espnProvider.js';
import {
  calculatePoissonModel,
  computePoissonMarketsFromLambdas,
  type PoissonMarketsSnapshot,
} from './poisson.js';
import {
  classifyBetSlipLegs,
  normalizeParsedMarketLabel,
  parseBetSlipOcrText,
  splitCombinedMarketSelections,
} from './betSlipTextParser.js';
import { MULTIPLE_COMPETITION_SET } from './competitions.js';
import {
  buildMultipleTipViaFlashscore,
  buildSuperCombinedTipViaFlashscore,
  enrichParsedBetLegsViaFlashscore,
  fetchFlashscoreFeedMatches,
  fetchFlashscoreFixturesForScope,
  fetchFlashscoreResultsForItems,
  mergeFlashscoreIntoDailyMatches,
  mergeUniqueFixtures,
} from './flashscoreProvider.js';
import { buildMultipleTipViaPrimatips } from './primatipsProvider.js';
import {
  hasActiveKickoffTimeWindow,
  sanitizeTimeHHMM,
  type KickoffTimeWindow,
} from './kickoffTimeFilter.js';

const FIXTURES_TTL_MS = 30 * 60 * 1000;
const ANALYSIS_TTL_MS = 15 * 60 * 1000;
const MULTIPLE_TTL_MS = 30 * 60 * 1000;
const FALLBACK_MULTIPLE_TTL_MS = 10 * 60 * 1000;
const DAILY_BETS_TTL_MS = 25 * 1000;
const LIVE_SCORE_TTL_MS = 20 * 1000;

const fixturesCache = new Map<
  string,
  { fixtures: SuggestedFixture[]; updatedAt: string; expiresAt: number }
>();

const dailyBetsCache = new Map<
  string,
  { payload: DailyBetsResponse; expiresAt: number }
>();

const analysisCache = new Map<
  string,
  { payload: AnalysisResponsePayload; expiresAt: number }
>();

const multipleCache = new Map<
  string,
  { tip: SerieAMultipleTip; expiresAt: number }
>();

let superCombinedCache: { tip: SuperCombinedTip; expiresAt: number } | null = null;

const AI_TIPS_TTL_MS = 25 * 60 * 1000;
const aiCalibratedMultipleCache = new Map<
  string,
  { tip: SerieAMultipleTip; expiresAt: number }
>();
const aiCalibratedSuperCache = new Map<
  string,
  { tip: SuperCombinedTip; expiresAt: number }
>();
const inFlightAiMultiple = new Map<string, Promise<SerieAMultipleTip>>();
const inFlightAiSuper = new Map<string, Promise<SuperCombinedTip>>();

const liveScoreCache = new Map<
  string,
  { result: LiveScoreMatchResult; expiresAt: number }
>();

export function resolveGeminiApiKey(): string | null {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.VITE_GEMINI_API_KEY,
    process.env.API_KEY,
  ];
  for (const val of candidates) {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed && trimmed !== 'MY_GEMINI_API_KEY') {
      return trimmed;
    }
  }
  return null;
}

function getAiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientRateLimitError(err: any): boolean {
  const status = Number(err?.status ?? err?.code ?? 0);
  const msg = String(err?.message || '').toUpperCase();
  return (
    status === 429 ||
    status === 503 ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('TOO MANY REQUESTS') ||
    msg.includes('UNAVAILABLE')
  );
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  request: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxRetries = 2
) {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent(request);
    } catch (err: any) {
      lastError = err;
      if (attempt >= maxRetries || !isTransientRateLimitError(err)) {
        throw err;
      }
      const jitterMs = Math.floor(Math.random() * 450);
      const delayMs = 1400 * Math.pow(2, attempt) + jitterMs;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function extractGroundingSources(response: any): GroundingSource[] {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (uri && typeof uri === 'string' && !seen.has(uri)) {
      seen.add(uri);
      sources.push({
        uri,
        title: typeof title === 'string' && title.trim() ? title.trim() : new URL(uri).hostname,
      });
    }
  }
  return sources.slice(0, 8);
}

const matchAnalysisSchema = {
  type: Type.OBJECT,
  properties: {
    competition: { type: Type.STRING },
    season: { type: Type.STRING },
    matchDateInfo: { type: Type.STRING, nullable: true },
    homeTeam: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        shortCode: { type: Type.STRING },
        primaryColor: { type: Type.STRING },
        secondaryColor: { type: Type.STRING },
      },
      required: ['name', 'shortCode', 'primaryColor', 'secondaryColor'],
    },
    awayTeam: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        shortCode: { type: Type.STRING },
        primaryColor: { type: Type.STRING },
        secondaryColor: { type: Type.STRING },
      },
      required: ['name', 'shortCode', 'primaryColor', 'secondaryColor'],
    },
    module1LastFive: {
      type: Type.OBJECT,
      properties: {
        home: {
          type: Type.OBJECT,
          properties: {
            matches: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING, nullable: true },
                  opponent: { type: Type.STRING },
                  venue: { type: Type.STRING },
                  scoreFor: { type: Type.INTEGER },
                  scoreAgainst: { type: Type.INTEGER },
                  outcome: { type: Type.STRING },
                  competition: { type: Type.STRING, nullable: true },
                },
                required: ['opponent', 'venue', 'scoreFor', 'scoreAgainst', 'outcome'],
              },
            },
            wins: { type: Type.INTEGER },
            draws: { type: Type.INTEGER },
            losses: { type: Type.INTEGER },
            goalsScored: { type: Type.INTEGER },
            goalsConceded: { type: Type.INTEGER },
            avgGoalsScored: { type: Type.NUMBER },
            avgGoalsConceded: { type: Type.NUMBER },
            homeSummary: { type: Type.STRING, nullable: true },
            awaySummary: { type: Type.STRING, nullable: true },
            venueFilteredSummary: { type: Type.STRING, nullable: true },
            venueMatchesCount: { type: Type.INTEGER, nullable: true },
            venueAvgGoalsScored: { type: Type.NUMBER, nullable: true },
            venueAvgGoalsConceded: { type: Type.NUMBER, nullable: true },
          },
          required: [
            'matches',
            'wins',
            'draws',
            'losses',
            'goalsScored',
            'goalsConceded',
            'avgGoalsScored',
            'avgGoalsConceded',
          ],
        },
        away: {
          type: Type.OBJECT,
          properties: {
            matches: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING, nullable: true },
                  opponent: { type: Type.STRING },
                  venue: { type: Type.STRING },
                  scoreFor: { type: Type.INTEGER },
                  scoreAgainst: { type: Type.INTEGER },
                  outcome: { type: Type.STRING },
                  competition: { type: Type.STRING, nullable: true },
                },
                required: ['opponent', 'venue', 'scoreFor', 'scoreAgainst', 'outcome'],
              },
            },
            wins: { type: Type.INTEGER },
            draws: { type: Type.INTEGER },
            losses: { type: Type.INTEGER },
            goalsScored: { type: Type.INTEGER },
            goalsConceded: { type: Type.INTEGER },
            avgGoalsScored: { type: Type.NUMBER },
            avgGoalsConceded: { type: Type.NUMBER },
            homeSummary: { type: Type.STRING, nullable: true },
            awaySummary: { type: Type.STRING, nullable: true },
            venueFilteredSummary: { type: Type.STRING, nullable: true },
            venueMatchesCount: { type: Type.INTEGER, nullable: true },
            venueAvgGoalsScored: { type: Type.NUMBER, nullable: true },
            venueAvgGoalsConceded: { type: Type.NUMBER, nullable: true },
          },
          required: [
            'matches',
            'wins',
            'draws',
            'losses',
            'goalsScored',
            'goalsConceded',
            'avgGoalsScored',
            'avgGoalsConceded',
          ],
        },
      },
      required: ['home', 'away'],
    },
    module2HeadToHead: {
      type: Type.OBJECT,
      properties: {
        totalMatchesAnalyzed: { type: Type.INTEGER },
        homeTeamWins: { type: Type.INTEGER },
        awayTeamWins: { type: Type.INTEGER },
        draws: { type: Type.INTEGER },
        avgGoalsPerMatch: { type: Type.NUMBER, nullable: true },
        recentMatches: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              date: { type: Type.STRING, nullable: true },
              homeTeam: { type: Type.STRING },
              awayTeam: { type: Type.STRING },
              homeGoals: { type: Type.INTEGER },
              awayGoals: { type: Type.INTEGER },
              competition: { type: Type.STRING, nullable: true },
            },
            required: ['homeTeam', 'awayTeam', 'homeGoals', 'awayGoals'],
          },
        },
      },
      required: ['totalMatchesAnalyzed', 'homeTeamWins', 'awayTeamWins', 'draws', 'recentMatches'],
    },
    module3Standings: {
      type: Type.OBJECT,
      properties: {
        home: {
          type: Type.OBJECT,
          properties: {
            position: { type: Type.INTEGER, nullable: true },
            points: { type: Type.INTEGER, nullable: true },
            played: { type: Type.INTEGER, nullable: true },
            wins: { type: Type.INTEGER, nullable: true },
            draws: { type: Type.INTEGER, nullable: true },
            losses: { type: Type.INTEGER, nullable: true },
            goalsFor: { type: Type.INTEGER, nullable: true },
            goalsAgainst: { type: Type.INTEGER, nullable: true },
            goalDifference: { type: Type.INTEGER, nullable: true },
            winPercentage: { type: Type.NUMBER, nullable: true },
            homeRecord: { type: Type.STRING, nullable: true },
            awayRecord: { type: Type.STRING, nullable: true },
          },
        },
        away: {
          type: Type.OBJECT,
          properties: {
            position: { type: Type.INTEGER, nullable: true },
            points: { type: Type.INTEGER, nullable: true },
            played: { type: Type.INTEGER, nullable: true },
            wins: { type: Type.INTEGER, nullable: true },
            draws: { type: Type.INTEGER, nullable: true },
            losses: { type: Type.INTEGER, nullable: true },
            goalsFor: { type: Type.INTEGER, nullable: true },
            goalsAgainst: { type: Type.INTEGER, nullable: true },
            goalDifference: { type: Type.INTEGER, nullable: true },
            winPercentage: { type: Type.NUMBER, nullable: true },
            homeRecord: { type: Type.STRING, nullable: true },
            awayRecord: { type: Type.STRING, nullable: true },
          },
        },
      },
      required: ['home', 'away'],
    },
    module4Complementary: {
      type: Type.OBJECT,
      properties: {
        home: {
          type: Type.OBJECT,
          properties: {
            avgCorners: { type: Type.NUMBER, nullable: true },
            avgCards: { type: Type.NUMBER, nullable: true },
            avgShots: { type: Type.NUMBER, nullable: true },
            avgShotsOnTarget: { type: Type.NUMBER, nullable: true },
            avgPossessionPct: { type: Type.NUMBER, nullable: true },
            bttsPct: { type: Type.NUMBER, nullable: true },
            over15Pct: { type: Type.NUMBER, nullable: true },
            over25Pct: { type: Type.NUMBER, nullable: true },
            avgXg: { type: Type.NUMBER, nullable: true },
            avgXga: { type: Type.NUMBER, nullable: true },
            goalsMinusXg: { type: Type.NUMBER, nullable: true },
            regressionAlert: { type: Type.STRING, nullable: true },
            avgShotsConceded: { type: Type.NUMBER, nullable: true },
            avgShotsOnTargetConceded: { type: Type.NUMBER, nullable: true },
            avgCornersConceded: { type: Type.NUMBER, nullable: true },
            over05HtPct: { type: Type.NUMBER, nullable: true },
            lateGoalsScoredPct: { type: Type.NUMBER, nullable: true },
            lateGoalsConcededPct: { type: Type.NUMBER, nullable: true },
          },
        },
        away: {
          type: Type.OBJECT,
          properties: {
            avgCorners: { type: Type.NUMBER, nullable: true },
            avgCards: { type: Type.NUMBER, nullable: true },
            avgShots: { type: Type.NUMBER, nullable: true },
            avgShotsOnTarget: { type: Type.NUMBER, nullable: true },
            avgPossessionPct: { type: Type.NUMBER, nullable: true },
            bttsPct: { type: Type.NUMBER, nullable: true },
            over15Pct: { type: Type.NUMBER, nullable: true },
            over25Pct: { type: Type.NUMBER, nullable: true },
            avgXg: { type: Type.NUMBER, nullable: true },
            avgXga: { type: Type.NUMBER, nullable: true },
            goalsMinusXg: { type: Type.NUMBER, nullable: true },
            regressionAlert: { type: Type.STRING, nullable: true },
            avgShotsConceded: { type: Type.NUMBER, nullable: true },
            avgShotsOnTargetConceded: { type: Type.NUMBER, nullable: true },
            avgCornersConceded: { type: Type.NUMBER, nullable: true },
            over05HtPct: { type: Type.NUMBER, nullable: true },
            lateGoalsScoredPct: { type: Type.NUMBER, nullable: true },
            lateGoalsConcededPct: { type: Type.NUMBER, nullable: true },
          },
        },
      },
      required: ['home', 'away'],
    },
    module5Context: {
      type: Type.OBJECT,
      properties: {
        homeAdvantageNote: { type: Type.STRING, nullable: true },
        matchImportance: { type: Type.STRING, nullable: true },
        homeTeamContext: {
          type: Type.OBJECT,
          properties: {
            absencesAndSuspensions: { type: Type.ARRAY, items: { type: Type.STRING } },
            restDays: { type: Type.INTEGER, nullable: true },
            recentCoachChange: { type: Type.STRING, nullable: true },
            formNote: { type: Type.STRING, nullable: true },
          },
          required: ['absencesAndSuspensions'],
        },
        awayTeamContext: {
          type: Type.OBJECT,
          properties: {
            absencesAndSuspensions: { type: Type.ARRAY, items: { type: Type.STRING } },
            restDays: { type: Type.INTEGER, nullable: true },
            recentCoachChange: { type: Type.STRING, nullable: true },
            formNote: { type: Type.STRING, nullable: true },
          },
          required: ['absencesAndSuspensions'],
        },
        contextualImpactHome: { type: Type.NUMBER },
        contextualImpactAway: { type: Type.NUMBER },
        mustWinHome: { type: Type.STRING, nullable: true },
        mustWinAway: { type: Type.STRING, nullable: true },
        scheduleCongestionHome: { type: Type.STRING, nullable: true },
        scheduleCongestionAway: { type: Type.STRING, nullable: true },
      },
      required: ['homeTeamContext', 'awayTeamContext', 'contextualImpactHome', 'contextualImpactAway'],
    },
    dataWarnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'competition',
    'season',
    'homeTeam',
    'awayTeam',
    'module1LastFive',
    'module2HeadToHead',
    'module3Standings',
    'module4Complementary',
    'module5Context',
    'dataWarnings',
  ],
};

function sanitizeOutcome(val: string): 'V' | 'E' | 'D' {
  const upper = (val || '').trim().toUpperCase();
  if (upper.startsWith('V') || upper === 'W') return 'V';
  if (upper === 'E') return 'E';
  return 'D';
}

function normalizeMatchData(raw: MatchAnalysisData): MatchAnalysisData {
  const fixTeamLastFive = (stats: MatchAnalysisData['module1LastFive']['home']) => {
    const matches = (stats.matches || []).slice(0, 5).map((m) => {
      const outcome: 'V' | 'E' | 'D' =
        m.scoreFor > m.scoreAgainst
          ? 'V'
          : m.scoreFor === m.scoreAgainst
            ? 'E'
            : 'D';
      return {
        ...m,
        venue: (m.venue === 'Fora' ? 'Fora' : 'Casa') as 'Casa' | 'Fora',
        outcome: sanitizeOutcome(outcome),
      };
    });
    const count = matches.length;
    const wins = count > 0 ? matches.filter((m) => m.outcome === 'V').length : stats.wins || 0;
    const draws = count > 0 ? matches.filter((m) => m.outcome === 'E').length : stats.draws || 0;
    const losses = count > 0 ? matches.filter((m) => m.outcome === 'D').length : stats.losses || 0;
    const goalsScored =
      count > 0 ? matches.reduce((acc, m) => acc + (m.scoreFor || 0), 0) : stats.goalsScored || 0;
    const goalsConceded =
      count > 0
        ? matches.reduce((acc, m) => acc + (m.scoreAgainst || 0), 0)
        : stats.goalsConceded || 0;
    const denom = count > 0 ? count : Math.max(1, wins + draws + losses);

    return {
      ...stats,
      matches,
      wins,
      draws,
      losses,
      goalsScored,
      goalsConceded,
      avgGoalsScored: Number((goalsScored / denom).toFixed(2)),
      avgGoalsConceded: Number((goalsConceded / denom).toFixed(2)),
    };
  };

  return {
    ...raw,
    homeTeam: {
      ...raw.homeTeam,
      shortCode: (raw.homeTeam?.shortCode || raw.homeTeam?.name || 'TIM').slice(0, 3).toUpperCase(),
      primaryColor: /^#[0-9A-Fa-f]{6}$/.test(raw.homeTeam?.primaryColor || '')
        ? raw.homeTeam.primaryColor
        : '#0F766E',
      secondaryColor: /^#[0-9A-Fa-f]{6}$/.test(raw.homeTeam?.secondaryColor || '')
        ? raw.homeTeam.secondaryColor
        : '#FFFFFF',
    },
    awayTeam: {
      ...raw.awayTeam,
      shortCode: (raw.awayTeam?.shortCode || raw.awayTeam?.name || 'VIS').slice(0, 3).toUpperCase(),
      primaryColor: /^#[0-9A-Fa-f]{6}$/.test(raw.awayTeam?.primaryColor || '')
        ? raw.awayTeam.primaryColor
        : '#1D4ED8',
      secondaryColor: /^#[0-9A-Fa-f]{6}$/.test(raw.awayTeam?.secondaryColor || '')
        ? raw.awayTeam.secondaryColor
        : '#FFFFFF',
    },
    module1LastFive: {
      home: fixTeamLastFive(raw.module1LastFive.home),
      away: fixTeamLastFive(raw.module1LastFive.away),
    },
    module5Context: {
      ...raw.module5Context,
      contextualImpactHome: Math.max(-0.35, Math.min(0.35, raw.module5Context?.contextualImpactHome ?? 0)),
      contextualImpactAway: Math.max(-0.35, Math.min(0.35, raw.module5Context?.contextualImpactAway ?? 0)),
    },
  };
}

function extractJsonBlock<T>(rawText: string): T {
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('JSON_PARSE_FAILED');
  }
  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
}

export function resolveApiError(error: any, fallbackMessage: string): { status: number; message: string } {
  const rawMsg = String(error?.message || '');
  const status =
    error?.status ||
    (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')
      ? 429
      : rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED')
        ? 403
        : rawMsg.includes('400') || rawMsg.includes('API_KEY_INVALID')
          ? 400
          : 500);

  if (error?.message === 'ESPN_AND_GEMINI_UNAVAILABLE') {
    return {
      status: 404,
      message:
        'Não foi possível localizar um dos clubes na base esportiva ao vivo. Verifique a grafia oficial dos times e tente novamente.',
    };
  }
  if (error?.message === 'GEMINI_API_KEY_MISSING') {
    return {
      status: 503,
      message:
        'Serviço auxiliar indisponível neste servidor no momento. Tente novamente ou use o modo local.',
    };
  }
  if (status === 429) {
    return {
      status: 429,
      message:
        'Limite temporário de consultas da IA atingido (429). Aguarde alguns instantes e tente novamente ou verifique sua cota em Settings > Secrets.',
    };
  }
  if (status === 403 || status === 400) {
    return {
      status,
      message: fallbackMessage,
    };
  }
  return { status: 500, message: fallbackMessage };
}

export async function getFixturesService(params: {
  scope?: ChampionshipScope;
  leagueSlug?: string;
  forceRefresh?: boolean;
  searchPreferences?: Partial<SearchPreferences>;
}): Promise<{ fixtures: SuggestedFixture[]; updatedAt: string; cached?: boolean }> {
  const scope = params.scope || 'brasil';
  const rawLeague = (params.leagueSlug || '').trim();
  const specificLeagueSlug =
    rawLeague && rawLeague !== 'all' && rawLeague !== 'today' && rawLeague !== 'tomorrow' && rawLeague !== 'world'
      ? rawLeague
      : undefined;
  const forceRefresh = Boolean(params.forceRefresh);
  const prefs = params.searchPreferences;
  const favKey = Array.isArray(prefs?.favoriteLeagues)
    ? prefs.favoriteLeagues.slice(0, 12).join(',')
    : '';
  const cacheKey = `${specificLeagueSlug ? `league:${specificLeagueSlug}` : scope}:${prefs?.window || 'week'}:${prefs?.includeLiveMatches !== false ? '1' : '0'}:${prefs?.sortBy || 'time'}:${favKey}`;
  const cached = fixturesCache.get(cacheKey);

  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return {
      fixtures: cached.fixtures,
      updatedAt: cached.updatedAt,
      cached: true,
    };
  }

  const [espnResult, fsResult] = await Promise.allSettled([
    fetchEspnLiveFixtures(scope, prefs, specificLeagueSlug),
    fetchFlashscoreFixturesForScope(
      specificLeagueSlug ? 'todos' : scope,
      prefs,
      forceRefresh
    ),
  ]);

  const espnFixtures = espnResult.status === 'fulfilled' ? espnResult.value : [];
  const rawFlashscoreFixtures = fsResult.status === 'fulfilled' ? fsResult.value : [];
  const flashscoreFixtures = specificLeagueSlug
    ? rawFlashscoreFixtures.filter((fx) => fx.leagueSlug === specificLeagueSlug)
    : rawFlashscoreFixtures;
  const { fixtures: mergedFixtures } = mergeUniqueFixtures(
    espnFixtures,
    flashscoreFixtures,
    36
  );

  if (mergedFixtures.length > 0) {
    const updatedAt = new Date().toISOString();
    fixturesCache.set(cacheKey, {
      fixtures: mergedFixtures,
      updatedAt,
      expiresAt: Date.now() + FIXTURES_TTL_MS,
    });
    return { fixtures: mergedFixtures, updatedAt };
  }

  if (specificLeagueSlug) {
    return { fixtures: [], updatedAt: new Date().toISOString() };
  }

  if (!resolveGeminiApiKey()) {
    return { fixtures: [], updatedAt: new Date().toISOString() };
  }

  const todayStr = new Date().toISOString().split('T')[0];
  const ai = getAiClient();

  const scopeDescription =
    scope === 'brasil'
      ? 'Campeonato Brasileiro Série A, Série B, Copa do Brasil e Copa Libertadores (times brasileiros)'
      : scope === 'principais'
        ? 'Brasileirão Série A, Premier League, La Liga, Serie A Itália, Bundesliga e UEFA Champions League'
        : 'principais campeonatos nacionais e internacionais de futebol do mundo hoje';

  const prompt = `Data e hora de referência: ${new Date().toISOString()}. Pesquise na web até 6 partidas de futebol reais que estão acontecendo ao vivo agora ou que vão acontecer hoje e nos próximos dias envolvendo ${scopeDescription}. NUNCA inclua jogos já encerrados.
Responda EXCLUSIVAMENTE com um JSON válido no formato:
{
  "fixtures": [
    {
      "homeTeam": "Nome do mandante",
      "awayTeam": "Nome do visitante",
      "competition": "Nome do campeonato",
      "dateLabel": "Data ou status curto (ex: Ao vivo, Hoje · 21:30, Amanhã · 16:00)"
    }
  ]
}
Não invente confrontos.`;

  const response = await generateContentWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const parsed = extractJsonBlock<{ fixtures: SuggestedFixture[] }>(response.text ?? '{}');
  const fixtures = (parsed.fixtures || []).slice(0, 6);
  const updatedAt = new Date().toISOString();

  fixturesCache.set(cacheKey, {
    fixtures,
    updatedAt,
    expiresAt: Date.now() + FIXTURES_TTL_MS,
  });

  return { fixtures, updatedAt };
}

export async function getDailyBettingMatchesService(params?: {
  forceRefresh?: boolean;
  oddsMarginPct?: number;
  includeLive?: boolean;
  favoriteLeagues?: string[];
}): Promise<DailyBetsResponse> {
  const forceRefresh = Boolean(params?.forceRefresh);
  const oddsMarginPct = Math.max(0, Math.min(20, Number(params?.oddsMarginPct ?? 5)));
  const includeLive = params?.includeLive !== false;
  const favoriteLeagues = Array.isArray(params?.favoriteLeagues)
    ? params.favoriteLeagues.slice(0, 12)
    : [];

  const cacheKey = `${oddsMarginPct}:${includeLive ? '1' : '0'}:${favoriteLeagues.join(',')}`;
  const cached = dailyBetsCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const [espnDailyResult, flashscoreDailyResult] = await Promise.allSettled([
    fetchTodayBettingMatchesViaEspn({
      oddsMarginPct,
      includeLive,
      favoriteLeagues,
    }),
    fetchFlashscoreFeedMatches(0, forceRefresh),
  ]);

  const espnPayload: DailyBetsResponse =
    espnDailyResult.status === 'fulfilled'
      ? espnDailyResult.value
      : {
          dateLabel: new Intl.DateTimeFormat('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            weekday: 'long',
            day: '2-digit',
            month: 'long',
          }).format(new Date()),
          updatedAt: new Date().toISOString(),
          oddsMarginPct,
          totalMatches: 0,
          matches: [],
        };

  const flashscoreRaw =
    flashscoreDailyResult.status === 'fulfilled' ? flashscoreDailyResult.value : [];

  const { matches: mergedMatches, sources } = mergeFlashscoreIntoDailyMatches(
    espnPayload.matches,
    flashscoreRaw,
    {
      oddsMarginPct,
      includeLive,
      favoriteLeagues,
      maxTotal: 60,
    }
  );

  const payload: DailyBetsResponse = {
    ...espnPayload,
    updatedAt: new Date().toISOString(),
    totalMatches: mergedMatches.length,
    sources,
    matches: mergedMatches,
  };

  dailyBetsCache.set(cacheKey, {
    payload,
    expiresAt: Date.now() + DAILY_BETS_TTL_MS,
  });

  return payload;
}

export async function analyzeMatchService(params: {
  homeTeam: string;
  awayTeam: string;
  competition?: string;
  forceRefresh?: boolean;
}): Promise<AnalysisResponsePayload> {
  const homeTeam = params.homeTeam.trim();
  const awayTeam = params.awayTeam.trim();
  const competition = (params.competition || '').trim();
  const forceRefresh = Boolean(params.forceRefresh);

  const cacheKey = `${homeTeam.toLowerCase()}::${awayTeam.toLowerCase()}::${competition.toLowerCase()}`;
  const cached = analysisCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const espnPayload = await analyzeMatchViaEspn(homeTeam, awayTeam, competition);
  if (espnPayload) {
    analysisCache.set(cacheKey, {
      payload: espnPayload,
      expiresAt: Date.now() + ANALYSIS_TTL_MS,
    });
    return espnPayload;
  }

  if (!resolveGeminiApiKey()) {
    throw new Error('ESPN_AND_GEMINI_UNAVAILABLE');
  }

  const ai = getAiClient();
  const todayStr = new Date().toISOString().split('T')[0];

  const searchPrompt = `Você é um analista estatístico quantitativo de futebol. Data de referência: ${todayStr}.
Pesquise na Internet informações ATUALIZADAS e REAIS para o confronto:
- Mandante (Time A): ${homeTeam}
- Visitante (Time B): ${awayTeam}
- Campeonato/Contexto: ${competition || 'Competição principal atual em que ambos atuam'}

CRITÉRIOS OBRIGATÓRIOS DE ANÁLISE (fuja da fama dos times ou placares enganosos):
1. Separe o mando de campo real: preencha venueFilteredSummary / venueAvgGoalsScored / venueAvgGoalsConceded filtrando ${homeTeam} APENAS em casa e ${awayTeam} APENAS fora de casa.
2. Métricas além do placar: pesquise xG e xGA médios (Gols Esperados a favor e sofridos), chutes no alvo cedidos e escanteios, além do padrão de gols por tempo (Over 0.5 HT e gols após 70'). Indique regressionAlert se algum time estiver vencendo com xG baixo e xGA alto.
3. Contexto e Must-Win: verifique necessidade de vitória (rebaixamento, título/G-4, mata-mata), desfalques-chave (zagueiro/armador), viagens e fadiga por copas no meio de semana.

REGRA ABSOLUTA: Nunca invente dados, placares ou estatísticas. Se um dado específico não estiver disponível nas fontes encontradas, retorne null nesse campo e registre a ausência em dataWarnings.

Responda EXCLUSIVAMENTE com um JSON válido (sem texto antes ou depois) seguindo exatamente esta estrutura em português do Brasil:
{
  "competition": "string",
  "season": "string",
  "matchDateInfo": "string ou null",
  "homeTeam": { "name": "string", "shortCode": "3 letras", "primaryColor": "#HEX", "secondaryColor": "#HEX" },
  "awayTeam": { "name": "string", "shortCode": "3 letras", "primaryColor": "#HEX", "secondaryColor": "#HEX" },
  "module1LastFive": {
    "home": {
      "matches": [{ "date": "string|null", "opponent": "string", "venue": "Casa|Fora", "scoreFor": 0, "scoreAgainst": 0, "outcome": "V|E|D", "competition": "string|null" }],
      "wins": 0, "draws": 0, "losses": 0, "goalsScored": 0, "goalsConceded": 0, "avgGoalsScored": 0, "avgGoalsConceded": 0,
      "homeSummary": "string|null", "awaySummary": "string|null",
      "venueFilteredSummary": "string|null", "venueMatchesCount": number|null, "venueAvgGoalsScored": number|null, "venueAvgGoalsConceded": number|null
    },
    "away": {
      "matches": [{ "date": "string|null", "opponent": "string", "venue": "Casa|Fora", "scoreFor": 0, "scoreAgainst": 0, "outcome": "V|E|D", "competition": "string|null" }],
      "wins": 0, "draws": 0, "losses": 0, "goalsScored": 0, "goalsConceded": 0, "avgGoalsScored": 0, "avgGoalsConceded": 0,
      "homeSummary": "string|null", "awaySummary": "string|null",
      "venueFilteredSummary": "string|null", "venueMatchesCount": number|null, "venueAvgGoalsScored": number|null, "venueAvgGoalsConceded": number|null
    }
  },
  "module2HeadToHead": {
    "totalMatchesAnalyzed": 0, "homeTeamWins": 0, "awayTeamWins": 0, "draws": 0, "avgGoalsPerMatch": number|null,
    "recentMatches": [{ "date": "string|null", "homeTeam": "string", "awayTeam": "string", "homeGoals": 0, "awayGoals": 0, "competition": "string|null" }]
  },
  "module3Standings": {
    "home": { "position": number|null, "points": number|null, "played": number|null, "wins": number|null, "draws": number|null, "losses": number|null, "goalsFor": number|null, "goalsAgainst": number|null, "goalDifference": number|null, "winPercentage": number|null, "homeRecord": "string|null", "awayRecord": "string|null" },
    "away": { "position": number|null, "points": number|null, "played": number|null, "wins": number|null, "draws": number|null, "losses": number|null, "goalsFor": number|null, "goalsAgainst": number|null, "goalDifference": number|null, "winPercentage": number|null, "homeRecord": "string|null", "awayRecord": "string|null" }
  },
  "module4Complementary": {
    "home": { "avgCorners": number|null, "avgCards": number|null, "avgShots": number|null, "avgShotsOnTarget": number|null, "avgPossessionPct": number|null, "bttsPct": number|null, "over15Pct": number|null, "over25Pct": number|null, "avgXg": number|null, "avgXga": number|null, "goalsMinusXg": number|null, "regressionAlert": "string|null", "avgShotsConceded": number|null, "avgShotsOnTargetConceded": number|null, "avgCornersConceded": number|null, "over05HtPct": number|null, "lateGoalsScoredPct": number|null, "lateGoalsConcededPct": number|null },
    "away": { "avgCorners": number|null, "avgCards": number|null, "avgShots": number|null, "avgShotsOnTarget": number|null, "avgPossessionPct": number|null, "bttsPct": number|null, "over15Pct": number|null, "over25Pct": number|null, "avgXg": number|null, "avgXga": number|null, "goalsMinusXg": number|null, "regressionAlert": "string|null", "avgShotsConceded": number|null, "avgShotsOnTargetConceded": number|null, "avgCornersConceded": number|null, "over05HtPct": number|null, "lateGoalsScoredPct": number|null, "lateGoalsConcededPct": number|null }
  },
  "module5Context": {
    "homeAdvantageNote": "string|null",
    "matchImportance": "string|null",
    "homeTeamContext": { "absencesAndSuspensions": ["string"], "restDays": number|null, "recentCoachChange": "string|null", "formNote": "string|null" },
    "awayTeamContext": { "absencesAndSuspensions": ["string"], "restDays": number|null, "recentCoachChange": "string|null", "formNote": "string|null" },
    "contextualImpactHome": 0,
    "contextualImpactAway": 0,
    "mustWinHome": "string|null",
    "mustWinAway": "string|null",
    "scheduleCongestionHome": "string|null",
    "scheduleCongestionAway": "string|null"
  },
  "dataWarnings": ["string"]
}
Nota sobre contextualImpactHome e contextualImpactAway: número conservador entre -0.30 e +0.30 refletindo apenas desfalques-chave, fadiga/viagens, must-win, troca de técnico e mando real; use 0 se neutro.`;

  const searchResponse = await generateContentWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: searchPrompt,
    config: {
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const sources = extractGroundingSources(searchResponse);
  const rawText = searchResponse.text ?? '';

  let parsedRaw: MatchAnalysisData;
  try {
    parsedRaw = extractJsonBlock<MatchAnalysisData>(rawText);
  } catch {
    const structuredResponse = await generateContentWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      contents: `Converta o relatório abaixo para JSON estrito sem inventar números:\n\n${rawText}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: matchAnalysisSchema,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    parsedRaw = JSON.parse((structuredResponse.text ?? '{}').trim()) as MatchAnalysisData;
  }

  const normalizedData = normalizeMatchData(parsedRaw);

  const payload: AnalysisResponsePayload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    updatedAt: new Date().toISOString(),
    data: normalizedData,
    sources,
  };

  analysisCache.set(cacheKey, {
    payload,
    expiresAt: Date.now() + ANALYSIS_TTL_MS,
  });

  return payload;
}

export async function getSerieAMultipleService(
  forceRefresh = false,
  leagueInput = 'today',
  countInput = 3,
  dayFilterInput: MultipleDayFilter | boolean = 'all',
  kickoffWindowInput?: KickoffTimeWindow
): Promise<SerieAMultipleTip> {
  const normalized = String(leagueInput || 'today').trim().toLowerCase();
  const leagueKey = MULTIPLE_COMPETITION_SET.has(normalized) ? normalized : 'today';
  const parsedCount = Number(countInput);
  const legCount =
    parsedCount === 4 || parsedCount === 5 || parsedCount === 10 ? parsedCount : 3;

  const effectiveDayFilter: MultipleDayFilter =
    leagueKey === 'today'
      ? 'today'
      : leagueKey === 'tomorrow'
        ? 'tomorrow'
        : typeof dayFilterInput === 'boolean'
          ? dayFilterInput
            ? 'today'
            : 'all'
          : dayFilterInput === 'today' || dayFilterInput === 'tomorrow'
            ? dayFilterInput
            : 'all';

  const normalizedWindow: KickoffTimeWindow | undefined = (() => {
    const startTime = sanitizeTimeHHMM(kickoffWindowInput?.startTime);
    const endTime = sanitizeTimeHHMM(kickoffWindowInput?.endTime);
    if (!startTime && !endTime) return undefined;
    return {
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
    };
  })();

  const windowCacheTag = normalizedWindow
    ? `${normalizedWindow.startTime || ''}-${normalizedWindow.endTime || ''}`
    : 'any';
  const cacheKey = `${leagueKey}::${legCount}::${effectiveDayFilter}::${windowCacheTag}`;

  const cached = multipleCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.tip;
  }

  let tip = await buildMultipleTipViaEspn(
    leagueKey,
    legCount,
    effectiveDayFilter,
    normalizedWindow
  );
  let usedFallback = false;

  if (!tip || tip.legs.length === 0) {
    tip = await buildMultipleTipViaFlashscore(
      leagueKey,
      legCount,
      effectiveDayFilter,
      normalizedWindow
    );
    usedFallback = Boolean(tip && tip.legs.length > 0);
  }

  if (!tip || tip.legs.length === 0 || tip.legs.length < legCount) {
    const ptTip = await buildMultipleTipViaPrimatips(
      leagueKey,
      legCount,
      effectiveDayFilter,
      normalizedWindow
    );
    if (ptTip && ptTip.legs.length > (tip?.legs.length ?? 0)) {
      tip = ptTip;
      usedFallback = true;
    }
  }

  if (!tip || tip.legs.length === 0) {
    if (hasActiveKickoffTimeWindow(normalizedWindow)) {
      throw new Error('NO_TIME_WINDOW_MULTIPLE_MATCHES');
    }
    if (effectiveDayFilter === 'tomorrow') {
      throw new Error('NO_TOMORROW_MULTIPLE_MATCHES');
    }
    throw new Error(
      effectiveDayFilter === 'today'
        ? 'NO_TODAY_MULTIPLE_MATCHES'
        : 'NO_UPCOMING_MULTIPLE_MATCHES'
    );
  }

  multipleCache.set(cacheKey, {
    tip,
    expiresAt: Date.now() + (usedFallback ? FALLBACK_MULTIPLE_TTL_MS : MULTIPLE_TTL_MS),
  });

  return tip;
}

export async function getSuperCombinedTipService(
  forceRefresh = false
): Promise<SuperCombinedTip> {
  if (!forceRefresh && superCombinedCache && superCombinedCache.expiresAt > Date.now()) {
    return superCombinedCache.tip;
  }

  let tip = await buildSuperCombinedTipViaEspn();
  let usedFlashscoreFallback = false;

  const espnMissingToday =
    !tip ||
    !tip.isTodaySlate ||
    (tip.multiMatchLegs.length === 0 && tip.sameGameCombos.length === 0);

  if (espnMissingToday) {
    const fsTip = await buildSuperCombinedTipViaFlashscore();
    const fsHasGames = Boolean(
      fsTip && (fsTip.multiMatchLegs.length > 0 || fsTip.sameGameCombos.length > 0)
    );
    const espnHasGames = Boolean(
      tip && (tip.multiMatchLegs.length > 0 || tip.sameGameCombos.length > 0)
    );

    if (fsHasGames && (fsTip!.isTodaySlate || !espnHasGames)) {
      tip = fsTip;
      usedFlashscoreFallback = true;
    }
  }

  if (!tip || (tip.multiMatchLegs.length === 0 && tip.sameGameCombos.length === 0)) {
    throw new Error('NO_SUPER_COMBINED_MATCHES');
  }

  superCombinedCache = {
    tip,
    expiresAt: Date.now() + (usedFlashscoreFallback ? FALLBACK_MULTIPLE_TTL_MS : MULTIPLE_TTL_MS),
  };

  return tip;
}

type AiMarketRecommendationKey =
  | 'keep'
  | 'home_win'
  | 'away_win'
  | 'home_dc'
  | 'away_dc'
  | 'over_15'
  | 'over_25'
  | 'under_25'
  | 'btts_yes'
  | 'btts_no';

interface AiLegAdjustmentRaw {
  index: number;
  championshipContext: string;
  impactHome: number;
  impactAway: number;
  recommendedMarket: AiMarketRecommendationKey;
  riskLevel: TipRiskLevel;
  aiRationale: string;
}

interface AiCompetitionWeightsRaw {
  recentFormWeight?: number;
  homeAdvantageMultiplier?: number;
  standingsMotivationWeight?: number;
  injuriesRotationWeight?: number;
  marketCautionFloorPct?: number;
}

interface AiTipsCalibrationResponseRaw {
  overallSummary: string;
  weightAdjustmentReason?: string;
  competitionWeights?: AiCompetitionWeightsRaw;
  matches: AiLegAdjustmentRaw[];
}

const aiTipsCalibrationSchema = {
  type: Type.OBJECT,
  properties: {
    overallSummary: { type: Type.STRING },
    weightAdjustmentReason: { type: Type.STRING },
    competitionWeights: {
      type: Type.OBJECT,
      properties: {
        recentFormWeight: { type: Type.NUMBER },
        homeAdvantageMultiplier: { type: Type.NUMBER },
        standingsMotivationWeight: { type: Type.NUMBER },
        injuriesRotationWeight: { type: Type.NUMBER },
        marketCautionFloorPct: { type: Type.NUMBER },
      },
    },
    matches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.INTEGER },
          championshipContext: { type: Type.STRING },
          impactHome: { type: Type.NUMBER },
          impactAway: { type: Type.NUMBER },
          recommendedMarket: { type: Type.STRING },
          riskLevel: { type: Type.STRING },
          aiRationale: { type: Type.STRING },
        },
        required: [
          'index',
          'championshipContext',
          'impactHome',
          'impactAway',
          'recommendedMarket',
          'riskLevel',
          'aiRationale',
        ],
      },
    },
  },
  required: ['overallSummary', 'matches'],
};

const DEFAULT_COMPETITION_WEIGHTS: CompetitionVariableWeights = {
  recentFormWeight: 0.35,
  homeAdvantageMultiplier: 1.08,
  standingsMotivationWeight: 1.0,
  injuriesRotationWeight: 1.0,
  marketCautionFloorPct: 64,
};

function clampNumber(value: unknown, min: number, max: number, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeCompetitionWeights(
  raw?: Partial<CompetitionVariableWeights> | AiCompetitionWeightsRaw | null,
  fallback: CompetitionVariableWeights = DEFAULT_COMPETITION_WEIGHTS
): CompetitionVariableWeights {
  return {
    recentFormWeight: Number(
      clampNumber(raw?.recentFormWeight, 0.15, 0.55, fallback.recentFormWeight).toFixed(2)
    ),
    homeAdvantageMultiplier: Number(
      clampNumber(
        raw?.homeAdvantageMultiplier,
        1.0,
        1.25,
        fallback.homeAdvantageMultiplier
      ).toFixed(2)
    ),
    standingsMotivationWeight: Number(
      clampNumber(
        raw?.standingsMotivationWeight,
        0.5,
        1.5,
        fallback.standingsMotivationWeight
      ).toFixed(2)
    ),
    injuriesRotationWeight: Number(
      clampNumber(
        raw?.injuriesRotationWeight,
        0.5,
        1.5,
        fallback.injuriesRotationWeight
      ).toFixed(2)
    ),
    marketCautionFloorPct: Math.round(
      clampNumber(raw?.marketCautionFloorPct, 50, 72, fallback.marketCautionFloorPct)
    ),
  };
}

function formatFeedbackRatingLabel(rating?: TipAccuracyFeedbackRating | null): string {
  switch (rating) {
    case 'accurate':
      return 'Dicas anteriores foram precisas (manter equilíbrio atual)';
    case 'overestimated':
      return 'Dicas anteriores foram otimistas demais (exageraram na confiança / vitória seca)';
    case 'underestimated':
      return 'Dicas anteriores foram conservadoras demais (subestimaram favoritos ou gols)';
    case 'high_goals_miss':
      return 'Erros frequentes em mercados de gols (Over/BTTS não bateu como previsto)';
    case 'upsets_heavy':
      return 'Competição com muitas zebras / empates (mando de campo e favoritismo falharam)';
    default:
      return 'Sem avaliação manual recente do usuário';
  }
}

function buildFeedbackCacheKey(feedback?: TipCalibrationFeedbackPayload): string {
  if (!feedback) return 'nofb';
  const w = sanitizeCompetitionWeights(feedback.preferredWeights);
  const hs = feedback.historicalStats;
  return [
    feedback.rating || 'none',
    String(feedback.note || '').trim().slice(0, 60),
    w.recentFormWeight,
    w.homeAdvantageMultiplier,
    w.standingsMotivationWeight,
    w.injuriesRotationWeight,
    w.marketCautionFloorPct,
    hs?.wonLegs ?? 0,
    hs?.lostLegs ?? 0,
    hs?.competitionWonLegs ?? 0,
    hs?.competitionLostLegs ?? 0,
  ].join('|');
}

function sanitizeRiskLevel(raw: unknown): TipRiskLevel {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'alto' || s === 'high') return 'alto';
  if (s === 'moderado' || s === 'medio' || s === 'medium') return 'moderado';
  return 'baixo';
}

function sanitizeMarketRecKey(raw: unknown): AiMarketRecommendationKey {
  const s = String(raw || '').toLowerCase().trim();
  const valid: AiMarketRecommendationKey[] = [
    'keep',
    'home_win',
    'away_win',
    'home_dc',
    'away_dc',
    'over_15',
    'over_25',
    'under_25',
    'btts_yes',
    'btts_no',
  ];
  return valid.includes(s as AiMarketRecommendationKey)
    ? (s as AiMarketRecommendationKey)
    : 'keep';
}

function resolveMarketFromPoissonSnapshot(
  recKey: AiMarketRecommendationKey,
  leg: SerieAMultipleLeg,
  snap: PoissonMarketsSnapshot,
  cautionFloorPct = 64
): { marketLabel: string; probabilityPct: number } {
  const normMarket = leg.marketLabel.toLowerCase();

  const inferKeepFromLabel = (): { marketLabel: string; probabilityPct: number } => {
    if (normMarket.includes('dupla chance')) {
      const isHome = normMarket.includes(leg.homeTeam.toLowerCase());
      return {
        marketLabel: leg.marketLabel,
        probabilityPct: isHome ? snap.homeDoubleChancePct : snap.awayDoubleChancePct,
      };
    }
    if (normMarket.includes('vitória')) {
      const isHome = normMarket.includes(leg.homeTeam.toLowerCase());
      return {
        marketLabel: leg.marketLabel,
        probabilityPct: isHome ? snap.homeWinPct : snap.awayWinPct,
      };
    }
    if (normMarket.includes('mais de 2,5')) {
      return { marketLabel: leg.marketLabel, probabilityPct: snap.over25Pct };
    }
    if (normMarket.includes('menos de 2,5')) {
      return { marketLabel: leg.marketLabel, probabilityPct: snap.under25Pct };
    }
    if (normMarket.includes('menos de 3,5')) {
      return { marketLabel: leg.marketLabel, probabilityPct: snap.under35Pct };
    }
    if (normMarket.includes('mais de 1,5')) {
      return { marketLabel: leg.marketLabel, probabilityPct: snap.over15Pct };
    }
    if (normMarket.includes('ambas marcam: sim')) {
      return { marketLabel: leg.marketLabel, probabilityPct: snap.bttsPct };
    }
    if (normMarket.includes('ambas marcam: não')) {
      return { marketLabel: leg.marketLabel, probabilityPct: snap.bttsNoPct };
    }
    // Non-Poisson markets (e.g. cards / corners) retain original label & baseline probability
    return {
      marketLabel: leg.marketLabel,
      probabilityPct: leg.probabilityPct,
    };
  };

  if (recKey === 'keep') {
    const kept = inferKeepFromLabel();
    if (
      cautionFloorPct >= 55 &&
      kept.probabilityPct < cautionFloorPct &&
      (normMarket.includes('vitória') ||
        normMarket.includes('mais de 2,5') ||
        normMarket.includes('ambas marcam'))
    ) {
      const safestCandidates = [
        {
          marketLabel: `Dupla chance: ${leg.homeTeam} ou Empate`,
          probabilityPct: snap.homeDoubleChancePct,
        },
        {
          marketLabel: `Dupla chance: ${leg.awayTeam} ou Empate`,
          probabilityPct: snap.awayDoubleChancePct,
        },
        {
          marketLabel: 'Mais de 1,5 gols',
          probabilityPct: snap.over15Pct,
        },
        {
          marketLabel: 'Menos de 3,5 gols',
          probabilityPct: snap.under35Pct,
        },
      ].sort((a, b) => b.probabilityPct - a.probabilityPct);

      if (safestCandidates[0].probabilityPct >= Math.max(66, cautionFloorPct)) {
        return safestCandidates[0];
      }
    }
    return kept;
  }

  let candidate: { marketLabel: string; probabilityPct: number };
  switch (recKey) {
    case 'home_win':
      candidate = {
        marketLabel: `Vitória ${leg.homeTeam}`,
        probabilityPct: snap.homeWinPct,
      };
      break;
    case 'away_win':
      candidate = {
        marketLabel: `Vitória ${leg.awayTeam}`,
        probabilityPct: snap.awayWinPct,
      };
      break;
    case 'home_dc':
      candidate = {
        marketLabel: `Dupla chance: ${leg.homeTeam} ou Empate`,
        probabilityPct: snap.homeDoubleChancePct,
      };
      break;
    case 'away_dc':
      candidate = {
        marketLabel: `Dupla chance: ${leg.awayTeam} ou Empate`,
        probabilityPct: snap.awayDoubleChancePct,
      };
      break;
    case 'over_15':
      candidate = {
        marketLabel: 'Mais de 1,5 gols',
        probabilityPct: snap.over15Pct,
      };
      break;
    case 'over_25':
      candidate = {
        marketLabel: 'Mais de 2,5 gols',
        probabilityPct: snap.over25Pct,
      };
      break;
    case 'under_25':
      candidate = {
        marketLabel: 'Menos de 2,5 gols',
        probabilityPct: snap.under25Pct,
      };
      break;
    case 'btts_yes':
      candidate = {
        marketLabel: 'Ambas marcam: Sim',
        probabilityPct: snap.bttsPct,
      };
      break;
    case 'btts_no':
      candidate = {
        marketLabel: 'Ambas marcam: Não',
        probabilityPct: snap.bttsNoPct,
      };
      break;
  }

  // Guard against overly risky picks below the competition caution floor
  if (candidate.probabilityPct < cautionFloorPct) {
    const safestCandidates = [
      {
        marketLabel: `Dupla chance: ${leg.homeTeam} ou Empate`,
        probabilityPct: snap.homeDoubleChancePct,
      },
      {
        marketLabel: `Dupla chance: ${leg.awayTeam} ou Empate`,
        probabilityPct: snap.awayDoubleChancePct,
      },
      {
        marketLabel: 'Mais de 1,5 gols',
        probabilityPct: snap.over15Pct,
      },
    ].sort((a, b) => b.probabilityPct - a.probabilityPct);

    if (safestCandidates[0].probabilityPct >= Math.max(64, cautionFloorPct)) {
      return safestCandidates[0];
    }
    const kept = inferKeepFromLabel();
    if (kept.probabilityPct > candidate.probabilityPct) {
      return kept;
    }
  }

  return candidate;
}

async function runAiChampionshipCalibration(params: {
  scopeLabel: string;
  legs: SerieAMultipleLeg[];
  allowMarketSwitch: boolean;
  feedback?: TipCalibrationFeedbackPayload;
}): Promise<{
  calibratedLegs: SerieAMultipleLeg[];
  overallSummary: string;
  sources: GroundingSource[];
  updatedAt: string;
  appliedCompetitionWeights: CompetitionVariableWeights;
  weightAdjustmentReason?: string;
}> {
  const ai = getAiClient();
  const todayBr = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date());

  const initialWeights = sanitizeCompetitionWeights(params.feedback?.preferredWeights);

  const matchesBrief = params.legs
    .map((leg, idx) => {
      const ctx = getMultipleMatchContextForAi(
        leg.leagueSlug,
        leg.eventId,
        leg.homeTeam,
        leg.awayTeam
      );
      const standingsText = ctx
        ? `Tabela: ${leg.homeTeam} (${
            ctx.module3Standings.home.position
              ? `${ctx.module3Standings.home.position}º`
              : 'N/D'
          }, ${ctx.module3Standings.home.points ?? 'N/D'} pts, ${
            ctx.module3Standings.home.played ?? 'N/D'
          }J) vs ${leg.awayTeam} (${
            ctx.module3Standings.away.position
              ? `${ctx.module3Standings.away.position}º`
              : 'N/D'
          }, ${ctx.module3Standings.away.points ?? 'N/D'} pts, ${
            ctx.module3Standings.away.played ?? 'N/D'
          }J). Últimos 5 jogos: Casa ${ctx.module1LastFive.home.wins}V-${ctx.module1LastFive.home.draws}E-${ctx.module1LastFive.home.losses}D | Visitante ${ctx.module1LastFive.away.wins}V-${ctx.module1LastFive.away.draws}E-${ctx.module1LastFive.away.losses}D.`
        : 'Tabela base estimada pelo histórico recente da temporada.';

      const venueText = ctx
        ? `Mando filtrado: Mandante em casa (${ctx.module1LastFive.home.venueFilteredSummary || ctx.module1LastFive.home.homeSummary || 'N/D'}) vs Visitante fora (${ctx.module1LastFive.away.venueFilteredSummary || ctx.module1LastFive.away.awaySummary || 'N/D'}).`
        : '';
      const restText = ctx
        ? `Descanso: ${ctx.module5Context.homeTeamContext.restDays ?? 'N/D'}d vs ${ctx.module5Context.awayTeamContext.restDays ?? 'N/D'}d.`
        : '';

      return `[#${idx}] ${leg.homeTeam} x ${leg.awayTeam}
- Competição: ${leg.competition || params.scopeLabel} | Horário: ${leg.dateLabel}
- Base estatística: ${standingsText} ${venueText} ${restText}
- Sugestão Poisson atual: "${leg.marketLabel}" (${leg.probabilityPct}%, xG ${leg.expectedGoalsHome.toFixed(
        2
      )} x ${leg.expectedGoalsAway.toFixed(2)})`;
    })
    .join('\n\n');

  let feedbackSection = '';
  if (params.feedback) {
    const hs = params.feedback.historicalStats;
    const weakMarketsText =
      hs.weakMarkets.length > 0
        ? hs.weakMarkets
            .map(
              (m) =>
                `${m.marketType}: ${m.won}V-${m.lost}D (${m.hitRatePct}% acerto)`
            )
            .join('; ')
        : 'Sem histórico negativo específico por mercado ainda.';

    feedbackSection = `
FEEDBACK DO USUÁRIO E PRECISÃO HISTÓRICA PARA "${params.feedback.competitionLabel}" (${params.feedback.leagueSlug}):
- Percepção do usuário sobre dicas anteriores: ${formatFeedbackRatingLabel(params.feedback.rating)}
${params.feedback.note ? `- Observação explícita do usuário: "${params.feedback.note}"` : ''}
- Histórico na competição: ${hs.competitionWonLegs} seleções certas / ${hs.competitionLostLegs} erradas (${hs.competitionHitRatePct !== null ? `${hs.competitionHitRatePct}% de acerto` : 'sem histórico encerrado'}).
- Histórico geral do usuário: ${hs.wonLegs} certas / ${hs.lostLegs} erradas (${hs.hitRatePct !== null ? `${hs.hitRatePct}%` : 'sem amostras'}).
- Desempenho por tipo de mercado: ${weakMarketsText}
- Pesos atuais configurados para esta competição:
  * recentFormWeight (peso últimos 5 jogos, 0.15 a 0.55): ${initialWeights.recentFormWeight}
  * homeAdvantageMultiplier (fator casa, 1.00 a 1.25): ${initialWeights.homeAdvantageMultiplier}
  * standingsMotivationWeight (peso tabela/motivação, 0.50 a 1.50): ${initialWeights.standingsMotivationWeight}
  * injuriesRotationWeight (peso desfalques/poupança, 0.50 a 1.50): ${initialWeights.injuriesRotationWeight}
  * marketCautionFloorPct (piso de segurança antes de proteger mercado, 50 a 72%): ${initialWeights.marketCautionFloorPct}%

Com base nesse feedback e na natureza desta competição, retorne "competitionWeights" ajustando esses pesos para corrigir desvios anteriores (por exemplo: se houver muitas zebras ou otimismo excessivo, reduza homeAdvantageMultiplier ou eleve marketCautionFloorPct; se a forma recente estiver pesando pouco/muito, ajuste recentFormWeight; se copas/poupança estiverem causando erros, eleve injuriesRotationWeight).
`;
  }

  const marketRule = params.allowMarketSwitch
    ? `Para "recommendedMarket", escolha APENAS uma destas chaves para minimizar risco de erro conforme o contexto do campeonato:
"keep" (mantém o mercado atual recalibrado), "home_win", "away_win", "home_dc" (Dupla chance mandante), "away_dc" (Dupla chance visitante), "over_15", "over_25", "under_25", "btts_yes", "btts_no".
Se o mercado atual for vitória seca arriscada diante de poupança de elenco, regressão de xG, clássico equilibrado ou histórico recente de erros do usuário, prefira proteger com "home_dc", "away_dc", "over_15" ou "under_25".`
    : `Para "recommendedMarket", use "keep" para manter o mercado especializado quando for cartões/escanteios, ou troque apenas entre "home_win", "away_win", "home_dc", "away_dc", "over_15", "over_25", "under_25", "btts_yes", "btts_no" se a situação do campeonato indicar risco alto no palpite atual.`;

  const prompt = `Você é um analista sênior quantitativo de futebol. Data/hora atual (Brasília): ${todayBr}.
Escopo das dicas: ${params.scopeLabel}.
${feedbackSection}
DIRETRIZ PRINCIPAL: Compare a probabilidade real do evento com o valor implícito das odds, fugindo de palpites baseados apenas na fama dos clubes ou em placares recentes enganosos.
Pesquise na web (Google Search) a SITUAÇÃO ATUAL de cada confronto e campeonato aplicando os 2 pilares abaixo:
1. Métricas Estatísticas Avançadas (Além do Placar):
   - Gols Esperados (xG e xGA): identifique clubes que venceram recentemente com baixa criação (xG baixo e xGA alto) e tendem a regredir.
   - Padrão de gols por tempo (1º Tempo / Over 0.5 HT vs gols após 70' por fadiga) e volume de finalizações/escanteios cedidos fora de casa.
2. Contexto e Motivação (Must-Win):
   - Necessidade de vitória: luta contra rebaixamento, briga por título/G-4 ou reversão em mata-mata (exposição tática eleva gols/cartões).
   - Desfalques e calendário: ausência de zagueiro titular ou principal armador, viagens longas e poupança de titulares por copas no meio de semana.
   - Mando de campo real: avalie o mandante estritamente em casa e o visitante estritamente fora.

Partidas:
${matchesBrief}

REGRAS ESTRITAS:
1. Baseie-se em fatos atuais da web sobre o momento do campeonato, xG/desempenho real, desfalques e calendário dos clubes.
2. "impactHome" e "impactAway" devem ser números conservadores entre -0.25 e +0.25 representando ajuste na expectativa de gols pelo contexto real (0 se neutro).
3. ${marketRule}
4. "riskLevel": "baixo", "moderado" ou "alto".
5. Responda EXCLUSIVAMENTE com um JSON válido no formato:
{
  "overallSummary": "Resumo em 1 ou 2 frases em português sobre a situação atual dos campeonatos analisados e ajustes feitos para reduzir risco.",
  "weightAdjustmentReason": "Explicação curta (máx 160 chars) do ajuste nos pesos das variáveis desta competição com base no feedback.",
  "competitionWeights": {
    "recentFormWeight": ${initialWeights.recentFormWeight},
    "homeAdvantageMultiplier": ${initialWeights.homeAdvantageMultiplier},
    "standingsMotivationWeight": ${initialWeights.standingsMotivationWeight},
    "injuriesRotationWeight": ${initialWeights.injuriesRotationWeight},
    "marketCautionFloorPct": ${initialWeights.marketCautionFloorPct}
  },
  "matches": [
    {
      "index": 0,
      "championshipContext": "Resumo curto (máx 90 chars) da situação atual do campeonato/elenco",
      "impactHome": 0,
      "impactAway": 0,
      "recommendedMarket": "keep",
      "riskLevel": "baixo",
      "aiRationale": "Explicação objetiva em português (máx 180 chars) de como o contexto do campeonato afeta a aposta e reduz erros."
    }
  ]
}`;

  const searchResponse = await generateContentWithRetry(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const sources = extractGroundingSources(searchResponse);
  const rawText = searchResponse.text ?? '';

  let parsed: AiTipsCalibrationResponseRaw;
  try {
    parsed = extractJsonBlock<AiTipsCalibrationResponseRaw>(rawText);
  } catch {
    const structuredResponse = await generateContentWithRetry(ai, {
      model: 'gemini-4-hydrogen',
      contents: `Converta o relatório abaixo para JSON estrito sem inventar confrontos:\n\n${rawText}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: aiTipsCalibrationSchema,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    parsed = JSON.parse(
      (structuredResponse.text ?? '{"overallSummary":"","matches":[]}').trim()
    ) as AiTipsCalibrationResponseRaw;
  }

  const appliedCompetitionWeights = sanitizeCompetitionWeights(
    parsed?.competitionWeights,
    initialWeights
  );

  // Scale contextual impact by competition-specific standings & injuries weights
  const contextImpactScale = clampNumber(
    (appliedCompetitionWeights.standingsMotivationWeight +
      appliedCompetitionWeights.injuriesRotationWeight) /
      2,
    0.6,
    1.4,
    1.0
  );

  const adjByIndex = new Map<number, AiLegAdjustmentRaw>();
  for (const row of Array.isArray(parsed?.matches) ? parsed.matches : []) {
    if (typeof row?.index === 'number' && Number.isInteger(row.index)) {
      adjByIndex.set(row.index, row);
    }
  }

  const calibratedLegs: SerieAMultipleLeg[] = params.legs.map((leg, idx) => {
    const adj = adjByIndex.get(idx);
    const impactHome = adj
      ? clampNumber(adj.impactHome * contextImpactScale, -0.32, 0.32, 0)
      : 0;
    const impactAway = adj
      ? clampNumber(adj.impactAway * contextImpactScale, -0.32, 0.32, 0)
      : 0;

    const ctx = getMultipleMatchContextForAi(
      leg.leagueSlug,
      leg.eventId,
      leg.homeTeam,
      leg.awayTeam
    );

    let snap: PoissonMarketsSnapshot;
    if (ctx) {
      const baseH = ctx.module5Context.contextualImpactHome ?? 0;
      const baseA = ctx.module5Context.contextualImpactAway ?? 0;
      const poisson = calculatePoissonModel(
        ctx,
        {
          recentFormWeight: appliedCompetitionWeights.recentFormWeight,
          homeAdvantageMultiplier: appliedCompetitionWeights.homeAdvantageMultiplier,
        },
        {
          homeDelta: clampNumber(baseH + impactHome, -0.38, 0.38, 0),
          awayDelta: clampNumber(baseA + impactAway, -0.38, 0.38, 0),
        }
      );
      const fromLambdas = computePoissonMarketsFromLambdas(
        poisson.expectedGoalsHome,
        poisson.expectedGoalsAway
      );
      snap = {
        expectedGoalsHome: poisson.expectedGoalsHome,
        expectedGoalsAway: poisson.expectedGoalsAway,
        homeWinPct: poisson.homeWinPct,
        drawPct: poisson.drawPct,
        awayWinPct: poisson.awayWinPct,
        homeDoubleChancePct: Math.min(97, poisson.homeWinPct + poisson.drawPct),
        awayDoubleChancePct: Math.min(97, poisson.awayWinPct + poisson.drawPct),
        over15Pct: poisson.over15Pct,
        over25Pct: poisson.over25Pct,
        under25Pct: Math.max(2, 100 - poisson.over25Pct),
        under35Pct: fromLambdas.under35Pct,
        bttsPct: poisson.bttsPct,
        bttsNoPct: Math.max(5, 100 - poisson.bttsPct),
      };
    } else {
      const homeAdvRatio = appliedCompetitionWeights.homeAdvantageMultiplier / 1.12;
      snap = computePoissonMarketsFromLambdas(
        leg.expectedGoalsHome * homeAdvRatio + impactHome,
        leg.expectedGoalsAway / Math.max(0.92, homeAdvRatio) + impactAway
      );
    }

    const recKey = sanitizeMarketRecKey(adj?.recommendedMarket);
    const resolved = resolveMarketFromPoissonSnapshot(
      recKey,
      leg,
      snap,
      appliedCompetitionWeights.marketCautionFloorPct
    );

    const originalMarketLabel = leg.originalMarketLabel ?? leg.marketLabel;
    const originalProbabilityPct = leg.originalProbabilityPct ?? leg.probabilityPct;
    const shift = resolved.probabilityPct - originalProbabilityPct;

    return {
      ...leg,
      marketLabel: resolved.marketLabel,
      probabilityPct: resolved.probabilityPct,
      expectedGoalsHome: snap.expectedGoalsHome,
      expectedGoalsAway: snap.expectedGoalsAway,
      rationale:
        String(adj?.aiRationale || '').trim().slice(0, 240) || leg.rationale,
      aiCalibrated: true,
      championshipContext:
        String(adj?.championshipContext || '').trim().slice(0, 120) ||
        `Contexto atual verificado em ${leg.competition || params.scopeLabel}.`,
      riskLevel: sanitizeRiskLevel(adj?.riskLevel),
      originalMarketLabel,
      originalProbabilityPct,
      aiConfidenceShiftPct: shift,
    };
  });

  return {
    calibratedLegs,
    overallSummary:
      String(parsed?.overallSummary || '').trim() ||
      'Probabilidades recalibradas pela IA considerando posição na tabela, feedback anterior e risco atual dos campeonatos.',
    sources,
    updatedAt: new Date().toISOString(),
    appliedCompetitionWeights,
    weightAdjustmentReason: String(parsed?.weightAdjustmentReason || '').trim().slice(0, 220) || undefined,
  };
}

export async function calibrateMultipleTipWithAiService(
  tip: SerieAMultipleTip,
  forceRefresh = false,
  feedback?: TipCalibrationFeedbackPayload
): Promise<SerieAMultipleTip> {
  if (!tip || !Array.isArray(tip.legs) || tip.legs.length === 0) {
    throw new Error('Dica sem confrontos disponíveis para calibração por IA.');
  }

  const signature = [
    tip.leagueSlug || 'today',
    tip.dayFilter || (tip.onlyToday ? 'today' : 'all'),
    buildFeedbackCacheKey(feedback),
    ...tip.legs.map((l) => `${l.homeTeam}|${l.awayTeam}|${l.originalMarketLabel || l.marketLabel}`),
  ].join('::');

  const cached = aiCalibratedMultipleCache.get(signature);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.tip;
  }

  const pending = inFlightAiMultiple.get(signature);
  if (!forceRefresh && pending) {
    return pending;
  }

  const job = (async () => {
    const {
      calibratedLegs,
      overallSummary,
      sources,
      updatedAt,
      appliedCompetitionWeights,
      weightAdjustmentReason,
    } = await runAiChampionshipCalibration({
      scopeLabel: tip.competition,
      legs: tip.legs,
      allowMarketSwitch: true,
      feedback,
    });

    const combinedProduct = calibratedLegs.reduce(
      (acc, leg) => acc * (leg.probabilityPct / 100),
      1
    );
    const rawCombinedPct = combinedProduct * 100;
    const combinedProbabilityPct =
      rawCombinedPct >= 1
        ? Math.round(rawCombinedPct)
        : Math.max(0.1, Number(rawCombinedPct.toFixed(1)));
    const fairOddEstimate = Number(
      (1 / Math.max(0.0001, combinedProduct)).toFixed(2)
    );

    const calibratedTip: SerieAMultipleTip = {
      ...tip,
      legs: calibratedLegs,
      combinedProbabilityPct,
      fairOddEstimate,
      aiEnhanced: true,
      aiSummary: overallSummary,
      aiUpdatedAt: updatedAt,
      aiSources: sources,
      appliedCompetitionWeights,
      aiWeightAdjustmentReason: weightAdjustmentReason,
    };

    aiCalibratedMultipleCache.set(signature, {
      tip: calibratedTip,
      expiresAt: Date.now() + AI_TIPS_TTL_MS,
    });

    return calibratedTip;
  })().finally(() => {
    inFlightAiMultiple.delete(signature);
  });

  inFlightAiMultiple.set(signature, job);
  return job;
}

export async function calibrateSuperCombinedTipWithAiService(
  tip: SuperCombinedTip,
  forceRefresh = false
): Promise<SuperCombinedTip> {
  if (!tip || !Array.isArray(tip.multiMatchLegs) || tip.multiMatchLegs.length === 0) {
    throw new Error('Super Dica sem confrontos disponíveis para calibração por IA.');
  }

  const signature = tip.multiMatchLegs
    .map((l) => `${l.homeTeam}|${l.awayTeam}|${l.originalMarketLabel || l.marketLabel}`)
    .join('||');

  const cached = aiCalibratedSuperCache.get(signature);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.tip;
  }

  const pendingSuper = inFlightAiSuper.get(signature);
  if (!forceRefresh && pendingSuper) {
    return pendingSuper;
  }

  const job = (async () => {
    const { calibratedLegs, overallSummary, sources, updatedAt } =
      await runAiChampionshipCalibration({
        scopeLabel: tip.scopeLabel,
        legs: tip.multiMatchLegs,
        allowMarketSwitch: true,
      });

    const updatedMultiLegs: SuperCombinedLeg[] = tip.multiMatchLegs.map(
      (orig, idx) => {
        const cal = calibratedLegs[idx];
        const nextFairOdd = Number(
          (100 / Math.max(1, Math.min(98, cal.probabilityPct))).toFixed(2)
        );
        return {
          ...orig,
          ...cal,
          fairOdd: nextFairOdd,
        };
      }
    );

  const combinedProduct = updatedMultiLegs.reduce(
    (acc, leg) => acc * (leg.probabilityPct / 100),
    1
  );
  const rawCombinedPct = combinedProduct * 100;
  const multiMatchCombinedPct =
    rawCombinedPct >= 1
      ? Math.round(rawCombinedPct)
      : Math.max(0.1, Number(rawCombinedPct.toFixed(1)));
  const multiMatchAvgPct = Math.round(
    updatedMultiLegs.reduce((acc, l) => acc + l.probabilityPct, 0) /
      Math.max(1, updatedMultiLegs.length)
  );
  const multiMatchFairOdd = Number(
    (1 / Math.max(0.0001, combinedProduct)).toFixed(2)
  );

  const calibratedSuper: SuperCombinedTip = {
    ...tip,
    multiMatchLegs: updatedMultiLegs,
    multiMatchCombinedPct,
    multiMatchAvgPct,
    multiMatchFairOdd,
    aiEnhanced: true,
    aiSummary: overallSummary,
    aiUpdatedAt: updatedAt,
    aiSources: sources,
  };

    aiCalibratedSuperCache.set(signature, {
      tip: calibratedSuper,
      expiresAt: Date.now() + AI_TIPS_TTL_MS,
    });

    return calibratedSuper;
  })().finally(() => {
    inFlightAiSuper.delete(signature);
  });

  inFlightAiSuper.set(signature, job);
  return job;
}

export async function checkMultipleResultsService(
  legs: MultipleLegCheckInput[]
): Promise<MultipleLegCheckResult[]> {
  if (!Array.isArray(legs) || legs.length === 0) {
    return [];
  }
  const queryItems: LiveScoreQueryItem[] = legs.map((leg, idx) => ({
    key: `leg:${idx}`,
    eventId: leg.eventId,
    leagueSlug: leg.leagueSlug,
    homeTeam: leg.homeTeam,
    awayTeam: leg.awayTeam,
    marketLabel: leg.marketLabel,
  }));

  const resolved = await getLiveScoresService(queryItems, {
    forceRefresh: true,
    allowWebFallback: false,
  });

  return legs.map((leg, idx) => {
    const res = resolved[idx];
    const hasScore =
      res &&
      res.found &&
      typeof res.homeGoals === 'number' &&
      typeof res.awayGoals === 'number';

    return {
      eventId: String(res?.eventId || leg.eventId || ''),
      leagueSlug: String(res?.leagueSlug || leg.leagueSlug || ''),
      state: res?.state,
      clock: res?.clock,
      statusDetail: res?.statusDetail,
      completed: Boolean(res?.completed),
      status:
        res?.state === 'cancelled' || res?.marketStatus === 'cancelled'
          ? 'cancelled'
          : res?.completed && res.marketStatus
            ? res.marketStatus
            : 'pending',
      actualScore: hasScore
        ? {
            homeGoals: res.homeGoals!,
            awayGoals: res.awayGoals!,
            statusDetail: res.statusDetail,
          }
        : undefined,
    };
  });
}

interface GeminiWebScoreItem {
  key: string;
  found: boolean;
  state: 'pre' | 'in' | 'post' | 'cancelled';
  homeGoals: number | null;
  awayGoals: number | null;
  clock?: string | null;
  statusDetail?: string | null;
}

async function fetchMissingLiveScoresViaWebSearch(
  missingItems: LiveScoreQueryItem[]
): Promise<Map<string, LiveScoreMatchResult>> {
  const out = new Map<string, LiveScoreMatchResult>();
  if (missingItems.length === 0 || !resolveGeminiApiKey()) {
    return out;
  }

  const targetSlice = missingItems.slice(0, 4);
  const nowIso = new Date().toISOString();
  const todayBr = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());

  try {
    const ai = getAiClient();
    const listText = targetSlice
      .map(
        (m) =>
          `- key="${m.key}" | ${m.homeTeam} x ${m.awayTeam} | Competição: ${
            m.competition || 'Futebol'
          }${m.dateHint ? ` | Salvo em: ${m.dateHint.slice(0, 10)}` : ''}`
      )
      .join('\n');

    const prompt = `Data/hora atual: ${todayBr}.
Pesquise na web (Google Search) o placar ao vivo, placar final mais recente ou status de adiamento/cancelamento para cada jogo abaixo:
${listText}

REGRA ESTRITA: Nunca invente placares ou minutos.
Se uma partida foi adiada, cancelada, suspensa ou interrompida, retorne "found": true, "state": "cancelled", "homeGoals": null, "awayGoals": null, "clock": "CANC" e "statusDetail": "Cancelada (Adiado)" (ou o motivo real).
Se não encontrar confirmação real na web para um jogo, retorne "found": false.
Retorne EXCLUSIVAMENTE um JSON válido neste formato:
{
  "matches": [
    {
      "key": "string",
      "found": true,
      "state": "in" | "post" | "pre" | "cancelled",
      "homeGoals": 0,
      "awayGoals": 0,
      "clock": "67'" | "INT" | "FIM" | "CANC" | null,
      "statusDetail": "2ºT · 67'" | "Intervalo" | "Finalizado" | "Cancelada (Adiado)" | "Hoje · 21:00"
    }
  ]
}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = extractJsonBlock<{ matches?: GeminiWebScoreItem[] }>(
      response.text ?? ''
    );
    const matches = Array.isArray(parsed?.matches) ? parsed.matches : [];
    const byKey = new Map(targetSlice.map((item) => [item.key, item]));

    for (const row of matches) {
      if (!row?.found || !row.key) continue;
      const orig = byKey.get(row.key);
      if (!orig) continue;

      const rawDetail = String(row.statusDetail || '').trim();
      const rawClock = String(row.clock || '').trim();
      const isCancelled =
        String(row.state || '').toLowerCase() === 'cancelled' ||
        /\b(adiad[oa]|cancelad[oa]|suspens[oa]|interrompid[oa]|postponed|ppd|cancell?ed|abandoned|suspended)\b/i.test(
          `${rawDetail} ${rawClock}`
        );

      const state: MatchLiveState = isCancelled
        ? 'cancelled'
        : row.state === 'in' || row.state === 'post'
          ? row.state
          : 'pre';
      const completed = state === 'post';
      const hasScore =
        !isCancelled &&
        (state === 'in' || state === 'post') &&
        typeof row.homeGoals === 'number' &&
        Number.isFinite(row.homeGoals) &&
        typeof row.awayGoals === 'number' &&
        Number.isFinite(row.awayGoals);

      const marketStatus: MultipleLegStatus | undefined = isCancelled
        ? orig.marketLabel
          ? 'cancelled'
          : undefined
        : orig.marketLabel && completed && hasScore
          ? evaluateMultipleMarketOutcome(
              orig.marketLabel,
              orig.homeTeam,
              orig.awayTeam,
              row.homeGoals!,
              row.awayGoals!
            )
          : undefined;

      const cancelledLabel = /suspens/i.test(rawDetail)
        ? 'Cancelada (Suspenso)'
        : /interromp|abandon/i.test(rawDetail)
          ? 'Cancelada (Interrompido)'
          : /adiad|postpon|ppd/i.test(rawDetail)
            ? 'Cancelada (Adiado)'
            : rawDetail || 'Partida cancelada';

      out.set(orig.key, {
        key: orig.key,
        found: true,
        state,
        completed,
        homeGoals: hasScore ? row.homeGoals! : undefined,
        awayGoals: hasScore ? row.awayGoals! : undefined,
        clock: isCancelled ? 'CANC' : row.clock || (completed ? 'FIM' : undefined),
        statusDetail: isCancelled
          ? cancelledLabel
          : row.statusDetail ||
            (completed ? 'Finalizado' : state === 'in' ? 'Ao vivo' : 'Agendado'),
        eventId: orig.eventId,
        leagueSlug: orig.leagueSlug,
        sourceLabel: 'Busca Web',
        marketStatus,
        updatedAt: nowIso,
      });
    }
  } catch {
    // Web search fallback is strictly optional; keep ESPN results intact
  }

  return out;
}

export async function getLiveScoresService(
  items: LiveScoreQueryItem[],
  options?: { forceRefresh?: boolean; allowWebFallback?: boolean }
): Promise<LiveScoreMatchResult[]> {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const forceRefresh = Boolean(options?.forceRefresh);
  const allowWebFallback = Boolean(options?.allowWebFallback);
  const now = Date.now();
  const bounded = items.slice(0, 35);

  const finalByKey = new Map<string, LiveScoreMatchResult>();
  const toFetch: LiveScoreQueryItem[] = [];

  for (const item of bounded) {
    const cacheId = item.eventId
      ? `ev:${item.eventId}:${item.marketLabel || ''}`
      : `nm:${item.homeTeam.toLowerCase()}::${item.awayTeam.toLowerCase()}::${item.marketLabel || ''}`;
    const cached = liveScoreCache.get(cacheId);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      finalByKey.set(item.key, { ...cached.result, key: item.key });
    } else {
      toFetch.push(item);
    }
  }

  if (toFetch.length > 0) {
    const fsDirectItems = toFetch.filter((item) =>
      String(item.eventId || '').startsWith('fs_')
    );
    const espnCandidateItems = toFetch.filter(
      (item) => !String(item.eventId || '').startsWith('fs_')
    );

    const missingForFlashscore: LiveScoreQueryItem[] = [...fsDirectItems];
    const missingForWeb: LiveScoreQueryItem[] = [];

    if (espnCandidateItems.length > 0) {
      const espnResults = await fetchLiveScoresViaEspn(espnCandidateItems);
      espnResults.forEach((res, idx) => {
        const orig = espnCandidateItems[idx];
        if (res.found) {
          finalByKey.set(orig.key, res);
        } else {
          missingForFlashscore.push(orig);
          finalByKey.set(orig.key, res);
        }
      });
    }

    if (missingForFlashscore.length > 0) {
      const fsMap = await fetchFlashscoreResultsForItems(
        missingForFlashscore,
        evaluateMultipleMarketOutcome,
        forceRefresh
      );
      for (const orig of missingForFlashscore) {
        const fsRes = fsMap.get(orig.key);
        if (fsRes && fsRes.found) {
          finalByKey.set(orig.key, fsRes);
        } else {
          missingForWeb.push(orig);
        }
      }
    }

    if (allowWebFallback && missingForWeb.length > 0) {
      const webMap = await fetchMissingLiveScoresViaWebSearch(missingForWeb);
      for (const [k, webRes] of webMap.entries()) {
        finalByKey.set(k, webRes);
      }
    }

    for (const orig of toFetch) {
      const resolved = finalByKey.get(orig.key);
      if (!resolved) continue;
      const cacheId = orig.eventId
        ? `ev:${orig.eventId}:${orig.marketLabel || ''}`
        : `nm:${orig.homeTeam.toLowerCase()}::${orig.awayTeam.toLowerCase()}::${orig.marketLabel || ''}`;
      liveScoreCache.set(cacheId, {
        result: resolved,
        expiresAt: Date.now() + LIVE_SCORE_TTL_MS,
      });
    }
  }

  return bounded.map(
    (item) =>
      finalByKey.get(item.key) ?? {
        key: item.key,
        found: false,
        state: 'pre',
        completed: false,
        statusDetail: 'Sem atualização ao vivo',
        sourceLabel: 'ESPN',
        updatedAt: new Date().toISOString(),
      }
  );
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const betSlipExtractionSchema = {
  type: Type.OBJECT,
  properties: {
    isBetSlip: {
      type: Type.BOOLEAN,
      description:
        'true se a imagem contiver um bilhete, comprovante, cupom, print de aposta ou dica de jogos de futebol; false caso contrário.',
    },
    bookmaker: {
      type: Type.STRING,
      description:
        'Nome da casa de apostas visível (ex: Bet365, Betano, Superbet, KTO, Sportingbet, Betnacional, Novibet, Pixbet) ou string vazia.',
    },
    title: {
      type: Type.STRING,
      description:
        'Título curto para o bilhete em português (ex: "Múltipla + Combinada · Betano", "Combinada · Flamengo × Palmeiras", "Múltipla Bet365" ou nome do campeonato).',
    },
    stake: {
      type: Type.NUMBER,
      description: 'Valor apostado em reais (apenas número, ex: 50 ou 25.5). Use 0 se não estiver visível.',
    },
    totalOdd: {
      type: Type.NUMBER,
      description:
        'Cotação/odd total do bilhete (apenas número decimal, ex: 4.25). Use 0 se não estiver visível.',
    },
    potentialReturn: {
      type: Type.NUMBER,
      description:
        'Retorno potencial ou valor ganho em reais (apenas número). Use 0 se não estiver visível.',
    },
    status: {
      type: Type.STRING,
      description:
        'Status geral do bilhete: "won" se ganho/green/vencido, "lost" se perdido/red, "cancelled" se anulado/cancelado/adiado, ou "pending" se em aberto/ao vivo/não resolvido.',
    },
    notes: {
      type: Type.STRING,
      description:
        'Observação curta em português sobre a leitura ou motivo caso isBetSlip seja false.',
    },
    legs: {
      type: Type.ARRAY,
      description:
        'Lista de cada seleção/mercado individual presente na aposta. Em apostas "Criar Aposta" / "Bet Builder" / "Combinada" no mesmo jogo, retorne UM item separado para CADA mercado repetindo o mesmo homeTeam e awayTeam.',
      items: {
        type: Type.OBJECT,
        properties: {
          homeTeam: {
            type: Type.STRING,
            description: 'Nome oficial ou principal do time mandante (primeiro time listado).',
          },
          awayTeam: {
            type: Type.STRING,
            description: 'Nome oficial ou principal do time visitante (segundo time listado).',
          },
          competition: {
            type: Type.STRING,
            description:
              'Nome do campeonato/liga se visível ou reconhecível (ex: "Brasileirão Série A", "Premier League", "Champions League", ou "Futebol").',
          },
          dateLabel: {
            type: Type.STRING,
            description:
              'Data/horário do jogo conforme exibido no bilhete (ex: "Hoje · 21:30", "17/11 · 19:00", ou "Agendado").',
          },
          marketLabel: {
            type: Type.STRING,
            description:
              'Palpite/mercado em português padronizado sempre que aplicável: "Vitória <Time>", "Empate", "Dupla chance: <Time> ou Empate", "Mais de 1,5 gols", "Mais de 2,5 gols", "Menos de 2,5 gols", "Ambas marcam: Sim", "Ambas marcam: Não", ou o texto fiel do mercado se for outro (ex: escanteios/cartões).',
          },
          odd: {
            type: Type.NUMBER,
            description: 'Odd individual da seleção (ex: 1.75). Use 0 se não estiver visível.',
          },
          status: {
            type: Type.STRING,
            description:
              'Status individual do jogo: "won" se acertou/verde/check, "lost" se errou/vermelho/X, "cancelled" se partida adiada/cancelada/anulada, ou "pending" se ainda não encerrado.',
          },
        },
        required: ['homeTeam', 'awayTeam', 'marketLabel'],
      },
    },
  },
  required: ['isBetSlip', 'legs'],
};

function sanitizeLegStatus(raw: unknown): MultipleLegStatus {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'won' || s === 'win' || s === 'green' || s === 'ganha' || s === 'acerto') {
    return 'won';
  }
  if (s === 'lost' || s === 'loss' || s === 'red' || s === 'perdida' || s === 'perda') {
    return 'lost';
  }
  if (
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'cancelada' ||
    s === 'cancelado' ||
    s === 'adiada' ||
    s === 'adiado' ||
    s === 'void' ||
    s === 'anulada' ||
    s === 'anulado' ||
    s === 'postponed' ||
    s === 'reembolsada'
  ) {
    return 'cancelled';
  }
  return 'pending';
}

function sanitizePositiveNumber(raw: unknown, fallback = 0): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Number(n.toFixed(2));
}

function makeShortCodeFromTeam(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return (clean || 'TIM').slice(0, 3);
}

function buildNeedsLocalOcrResponse(): ParsedBetSlipResponse {
  return {
    isBetSlip: false,
    needsLocalOcr: true,
    title: 'Bilhete importado',
    competition: 'Bilhete importado',
    leagueSlug: 'world',
    stake: 0,
    totalOdd: 1,
    potentialReturn: 0,
    status: 'pending',
    legs: [],
  };
}

export async function parseBetSlipImageService(params: {
  imageBase64?: string;
  mimeType?: string;
  ocrText?: string;
}): Promise<ParsedBetSlipResponse> {
  // Mode 1: Client-side OCR text sent for structured parsing + official ESPN crest/league enrichment
  const rawOcrText = typeof params.ocrText === 'string' ? params.ocrText.trim() : '';
  if (rawOcrText.length > 0) {
    const parsedOcr = parseBetSlipOcrText(rawOcrText);
    if (!parsedOcr.isBetSlip || parsedOcr.legs.length === 0) {
      return parsedOcr;
    }
    const espnEnriched = await enrichParsedBetLegsViaEspn(parsedOcr.legs);
    const enrichedLegs = await enrichParsedBetLegsViaFlashscore(espnEnriched);
    const distinctSlugs = Array.from(
      new Set(
        enrichedLegs
          .map((l) => l.leagueSlug)
          .filter((s): s is string => Boolean(s))
      )
    );
    return {
      ...parsedOcr,
      extractionMode: 'ocr',
      leagueSlug: distinctSlugs.length === 1 ? distinctSlugs[0] : parsedOcr.leagueSlug,
      legs: enrichedLegs,
    };
  }

  // Mode 2: Image upload
  const rawInput = String(params.imageBase64 || '').trim();
  if (!rawInput) {
    throw new Error('IMAGE_REQUIRED');
  }

  let base64 = rawInput;
  let mimeType = String(params.mimeType || 'image/jpeg').toLowerCase().trim();
  const dataUrlMatch = rawInput.match(/^data:([^;]+);base64,(.+)$/);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase().trim();
    base64 = dataUrlMatch[2].trim();
  }

  if (mimeType === 'image/jpg') {
    mimeType = 'image/jpeg';
  }
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error('INVALID_IMAGE_TYPE');
  }

  // ~7.5MB decoded safety limit
  if (base64.length > 10_500_000) {
    throw new Error('IMAGE_TOO_LARGE');
  }

  // If GEMINI_API_KEY is not configured on this deployment (e.g. Vercel without key),
  // seamlessly delegate real OCR extraction to the browser's Tesseract.js engine.
  if (!resolveGeminiApiKey()) {
    return buildNeedsLocalOcrResponse();
  }

  const prompt = `Você é um especialista em leitura de bilhetes e comprovantes de apostas esportivas de futebol (Bet365, Betano, Superbet, KTO, Sportingbet, Betnacional, Novibet, Pixbet, EstrelaBet, Betesporte, bancas locais, prints de dicas/múltiplas, etc.).
Analise cuidadosamente a imagem anexada e extraia TODAS as partidas de futebol, mercados/palpites, odds, valor apostado (stake), odd total, retorno potencial (ou valor do prêmio) e status (ganha/perdida/cancelada/pendente) que estejam realmente visíveis na imagem.

REGRAS ESTRITAS:
1. NUNCA invente jogos, times, odds ou valores que não apareçam na imagem.
2. Se a imagem NÃO contiver uma aposta ou lista de jogos de futebol, retorne "isBetSlip": false e "legs": [].
3. Mantenha "homeTeam" como o PRIMEIRO time exibido (mandante) e "awayTeam" como o SEGUNDO time exibido (visitante). Nunca inverta a ordem.
4. Padronize o campo "marketLabel" em português claro do Brasil:
   - Se o bilhete mostrar "Vencedor do encontro" / "Resultado final" / "1X2" com seleção "Casa" ou "1": escreva "Vitória <homeTeam>".
   - Se mostrar "Fora" ou "2": escreva "Vitória <awayTeam>".
   - Se mostrar "Empate" ou "X": escreva "Empate".
   - Dupla chance / Hipótese dupla / 1X / X2 / 12: "Dupla chance: <homeTeam> ou Empate", "Dupla chance: <awayTeam> ou Empate" ou "Dupla chance: <homeTeam> ou <awayTeam>".
   - Empate anula a aposta / Draw No Bet / DNB: "Empate anula: <Time>".
   - Gols: "Mais de 1,5 gols", "Mais de 2,5 gols", "Menos de 2,5 gols", etc.
   - Ambas marcam: "Ambas marcam: Sim" ou "Ambas marcam: Não".
   - Outros mercados (escanteios, cartões, handicap, chutes, placar exato, jogadores): mantenha a descrição fiel em português.
5. Converta valores monetários em formato brasileiro (ex: "R$ 50,00" -> 50; "R$ 1.250,40" -> 1250.4; "VALOR DO PRÊMIO R$ 704,01" -> potentialReturn: 704.01).
6. Para "COTAÇÃO TOTAL ≈ 352.004" ou "ODD TOTAL 4,25", extraia o número decimal (ex: 352 ou 4.25). Se houver apenas 1 jogo e a odd individual não aparecer separada, use a odd total nesse jogo.
7. Identifique ícones ou rótulos visuais de resultado por jogo:
   - check verde / "Ganha" / "Green" / "Acerto" => "won"
   - X vermelho / "Perdida" / "Red" / "Perda" => "lost"
   - "Adiada" / "Cancelada" / "Anulada" / "Void" / "Reembolsada" => "cancelled"
   - relógio / "Em aberto" / "Aberto" / ao vivo / não encerrado => "pending".
8. MÚLTIPLAS + COMBINAÇÃO ("Criar Aposta", "Bet Builder", "Combinada", "Múltipla no Mesmo Jogo", "SGP"):
   - Quando o bilhete mostrar 2 ou mais mercados dentro do MESMO jogo (ex: "Flamengo x Palmeiras" com "Vitória Flamengo", "Mais de 1,5 gols" e "Mais de 7,5 escanteios"), retorne UM item separado em "legs" para CADA mercado/seleção, repetindo exatamente o mesmo "homeTeam", "awayTeam", "competition" e "dateLabel".
   - Se o bloco combinado exibir odds individuais por seleção, extraia cada odd. Se exibir APENAS UMA odd combinada para o jogo inteiro, coloque essa odd somente na PRIMEIRA seleção daquele jogo e use 0 nas demais seleções do mesmo jogo (para não multiplicar a odd várias vezes).`;

  let rawText = '{}';
  try {
    const ai = getAiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64,
            },
          },
          {
            text: prompt,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: betSlipExtractionSchema,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    rawText = (response.text ?? '{}').trim();
  } catch (err: any) {
    // If Gemini API fails (e.g. invalid key or quota 429 on Vercel), gracefully delegate to local OCR
    console.warn(
      'Gemini vision unavailable for bet slip, falling back to local OCR:',
      err?.message || err
    );
    return buildNeedsLocalOcrResponse();
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = extractJsonBlock<any>(rawText);
  }

  const rawLegs: any[] = Array.isArray(parsed?.legs) ? parsed.legs : [];
  const validLegsRaw: ParsedBetSlipLeg[] = [];
  const seenMatchMarket = new Set<string>();

  for (const leg of rawLegs) {
    if (validLegsRaw.length >= 20) break;
    if (
      typeof leg?.homeTeam !== 'string' ||
      leg.homeTeam.trim().length === 0 ||
      typeof leg?.awayTeam !== 'string' ||
      leg.awayTeam.trim().length === 0
    ) {
      continue;
    }

    const homeTeam = String(leg.homeTeam).trim();
    const awayTeam = String(leg.awayTeam).trim();
    const competition = String(leg.competition || '').trim() || 'Futebol';
    const dateLabel = String(leg.dateLabel || '').trim() || 'Importado';
    const rawMarket = String(leg.marketLabel || '').trim();
    const odd = sanitizePositiveNumber(leg.odd, 0);
    const status = sanitizeLegStatus(leg.status);

    const splitMarkets = splitCombinedMarketSelections(
      rawMarket,
      homeTeam,
      awayTeam
    );
    const finalMarkets =
      splitMarkets.length > 0
        ? splitMarkets
        : [normalizeParsedMarketLabel(rawMarket, homeTeam, awayTeam)];

    finalMarkets.forEach((marketLabel, idx) => {
      if (validLegsRaw.length >= 20) return;
      const key = `${homeTeam.toLowerCase()}::${awayTeam.toLowerCase()}::${marketLabel.toLowerCase()}`;
      if (seenMatchMarket.has(key)) return;
      seenMatchMarket.add(key);

      validLegsRaw.push({
        homeTeam,
        awayTeam,
        homeShortCode: makeShortCodeFromTeam(homeTeam),
        awayShortCode: makeShortCodeFromTeam(awayTeam),
        competition,
        dateLabel,
        marketLabel,
        odd: idx === 0 ? odd : 0,
        status,
      });
    });
  }

  const isBetSlip = Boolean(parsed?.isBetSlip) && validLegsRaw.length > 0;
  if (!isBetSlip) {
    return {
      isBetSlip: false,
      title: 'Bilhete importado',
      competition: 'Bilhete importado',
      leagueSlug: 'world',
      stake: 0,
      totalOdd: 1,
      potentialReturn: 0,
      status: 'pending',
      legs: [],
      notes:
        String(parsed?.notes || '').trim() ||
        'Não foi possível identificar jogos de futebol nesta imagem. Envie um print nítido do bilhete de aposta ou preencha os jogos manualmente.',
    };
  }

  const bookmaker = String(parsed?.bookmaker || '').trim() || undefined;
  let stake = sanitizePositiveNumber(parsed?.stake, 0);
  let totalOdd = sanitizePositiveNumber(parsed?.totalOdd, 0);
  let potentialReturn = sanitizePositiveNumber(parsed?.potentialReturn, 0);

  // Fill single-leg odd from totalOdd when only total odd was shown
  if (validLegsRaw.length === 1 && validLegsRaw[0].odd <= 0 && totalOdd >= 1.01) {
    validLegsRaw[0].odd = totalOdd;
  }

  // Fill missing leg odds with neutral 1.00 or derive totalOdd from legs
  const productOfKnownOdds = validLegsRaw.reduce(
    (acc, leg) => (leg.odd >= 1.01 ? acc * leg.odd : acc),
    1
  );
  if (totalOdd < 1.01) {
    if (productOfKnownOdds >= 1.01) {
      totalOdd = Number(productOfKnownOdds.toFixed(2));
    } else if (stake > 0 && potentialReturn > stake) {
      totalOdd = Number((potentialReturn / stake).toFixed(2));
    } else {
      totalOdd = 1;
    }
  }

  if (stake <= 0 && potentialReturn > 0 && totalOdd > 1) {
    stake = Number((potentialReturn / totalOdd).toFixed(2));
  }
  if (potentialReturn <= 0 && stake > 0 && totalOdd >= 1) {
    potentialReturn = Number((stake * totalOdd).toFixed(2));
  }

  // Enrich legs with official ESPN + Flashscore.com.br club crests, colors, and league slugs
  const espnEnrichedLegs = await enrichParsedBetLegsViaEspn(validLegsRaw);
  const enrichedLegs = await enrichParsedBetLegsViaFlashscore(espnEnrichedLegs);

  // Determine overall status (respecting leg statuses if clear)
  let status: MultipleTipStatus = sanitizeLegStatus(parsed?.status);
  if (status === 'pending') {
    if (enrichedLegs.some((l) => l.status === 'lost')) status = 'lost';
    else if (enrichedLegs.length > 0 && enrichedLegs.every((l) => l.status === 'cancelled')) {
      status = 'cancelled';
    } else if (
      enrichedLegs.some((l) => l.status === 'won') &&
      enrichedLegs.every((l) => l.status === 'won' || l.status === 'cancelled')
    ) {
      status = 'won';
    }
  } else if (status === 'won' && enrichedLegs.every((l) => l.status === 'pending')) {
    for (const l of enrichedLegs) l.status = 'won';
  } else if (status === 'cancelled' && enrichedLegs.every((l) => l.status === 'pending')) {
    for (const l of enrichedLegs) l.status = 'cancelled';
  }

  // Classify slip (simples, múltipla, combinada no mesmo jogo, ou múltipla + combinada)
  const classification = classifyBetSlipLegs(enrichedLegs);
  const distinctComps = Array.from(
    new Set(
      enrichedLegs
        .map((l) => l.competition)
        .filter((c) => c && c.toLowerCase() !== 'futebol')
    )
  );
  const distinctSlugs = Array.from(
    new Set(enrichedLegs.map((l) => l.leagueSlug).filter((s): s is string => Boolean(s)))
  );

  const rawTitle = String(parsed?.title || '').trim();
  const titleAlreadyMentionsCombo = /combinad|criar\s*aposta|sgp|bet\s*builder/i.test(rawTitle);
  const competitionLabel = classification.isMultipleWithCombo
    ? titleAlreadyMentionsCombo && rawTitle
      ? rawTitle
      : bookmaker
        ? `Múltipla + Combinada · ${bookmaker}`
        : 'Múltipla + Combinada'
    : classification.isPureSgp
      ? titleAlreadyMentionsCombo && rawTitle
        ? rawTitle
        : bookmaker
          ? `Combinada · ${enrichedLegs[0].homeTeam} × ${enrichedLegs[0].awayTeam} (${bookmaker})`
          : `Combinada · ${enrichedLegs[0].homeTeam} × ${enrichedLegs[0].awayTeam}`
      : rawTitle ||
        (distinctComps.length === 1
          ? distinctComps[0]
          : bookmaker
            ? `${classification.modeLabel} · ${bookmaker}`
            : `${classification.modeLabel} importada`);

  const leagueSlug = distinctSlugs.length === 1 ? distinctSlugs[0] : 'world';
  const rawNotes = String(parsed?.notes || '').trim();
  const comboNote = classification.isMultipleWithCombo
    ? `Identificada Múltipla + Combinada (${classification.uniqueMatchesCount} jogos · ${classification.totalSelectionsCount} seleções, ${classification.comboMatchesCount} ${classification.comboMatchesCount === 1 ? 'jogo combinado' : 'jogos combinados'}).`
    : classification.isPureSgp
      ? `Identificada aposta combinada no mesmo jogo (${classification.totalSelectionsCount} seleções).`
      : '';
  const finalNotes =
    comboNote && rawNotes && !rawNotes.toLowerCase().includes('combinada')
      ? `${comboNote} ${rawNotes}`
      : comboNote || rawNotes || undefined;

  return {
    isBetSlip: true,
    extractionMode: 'vision',
    betType: classification.betType,
    uniqueMatchesCount: classification.uniqueMatchesCount,
    hasSameGameCombo: classification.hasSameGameCombo,
    bookmaker,
    title: competitionLabel,
    competition: competitionLabel,
    leagueSlug,
    stake,
    totalOdd,
    potentialReturn,
    status,
    legs: enrichedLegs,
    notes: finalNotes,
  };
}

