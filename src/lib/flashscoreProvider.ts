import type {
  BettingMarketKey,
  ChampionshipScope,
  DailyBetOddsMatch,
  LiveScoreMatchResult,
  LiveScoreQueryItem,
  MatchLiveState,
  MultipleDayFilter,
  MultipleLegStatus,
  ParsedBetSlipLeg,
  SearchPreferences,
  SerieAMultipleLeg,
  SerieAMultipleTip,
  SuggestedFixture,
  SuperCombinedLeg,
  SuperCombinedTip,
  SuperSameGameCombo,
  SuperTipMarketCategory,
} from '../types/football.js';
import { computePoissonMarketsFromLambdas } from './poisson.js';
import { computeLiveInPlayMarkets } from './sportsbookEngine.js';
import { buildSuperMultiComboCards } from './superComboBuilder.js';
import {
  hasActiveKickoffTimeWindow,
  isTimestampWithinTimeWindow,
  type KickoffTimeWindow,
} from './kickoffTimeFilter.js';

const FLASHSCORE_BR_FEED_BASE = 'https://global.flashscore.ninja/401/x/feed/';
const FLASHSCORE_EN_FEED_BASE = 'https://global.flashscore.ninja/2/x/feed/';
const FLASHSCORE_LOGO_BASE = 'https://static.flashscore.com/res/image/data/';
const FLASHSCORE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const FLASHSCORE_FSIGN = 'SW9D1eZo';
const FLASHSCORE_TODAY_TTL_MS = 45 * 1000;
const FLASHSCORE_TOMORROW_TTL_MS = 10 * 60 * 1000;
const FLASHSCORE_HISTORY_TTL_MS = 30 * 60 * 1000;
const FLASHSCORE_TIMEOUT_MS = 5500;
const FLASHSCORE_HISTORY_TIMEOUT_MS = 4500;
const SAFE_EVENT_ID_RE = /^[A-Za-z0-9_-]{4,24}$/;

const BRT_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const BRT_TIME_FORMATTER = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
});

const BRT_SHORT_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const SAFE_LOGO_FILE_RE = /^[A-Za-z0-9._-]+\.(?:png|jpg|jpeg|webp)$/i;

// Flashscore AC sub-status codes that denote postponed, cancelled, abandoned, or awarded matches
const CANCELLED_AC_CODES = new Set([
  '4', // Postponed
  '5', // Cancelled
  '6', // Walkover / Abandoned?
  '7', // Interrupted
  '8', // Abandoned
  '9', // Walkover
  '36', // Interrupted
  '37', // Abandoned
  '42', // Awarded
  '43', // Delayed / Postponed
  '54', // Awarded
]);

const COUNTRY_PT_BR: Record<string, string> = {
  albania: 'Albânia',
  algeria: 'Argélia',
  argentina: 'Argentina',
  armenia: 'Armênia',
  australia: 'Austrália',
  austria: 'Áustria',
  azerbaijan: 'Azerbaijão',
  bahrain: 'Bahrein',
  bangladesh: 'Bangladesh',
  belarus: 'Bielorrússia',
  belgium: 'Bélgica',
  bolivia: 'Bolívia',
  brazil: 'Brasil',
  bulgaria: 'Bulgária',
  'burkina faso': 'Burkina Faso',
  cameroon: 'Camarões',
  canada: 'Canadá',
  chile: 'Chile',
  china: 'China',
  colombia: 'Colômbia',
  'costa rica': 'Costa Rica',
  croatia: 'Croácia',
  cyprus: 'Chipre',
  'czech republic': 'República Tcheca',
  czechia: 'Tchéquia',
  denmark: 'Dinamarca',
  'dr congo': 'RD Congo',
  ecuador: 'Equador',
  egypt: 'Egito',
  'el salvador': 'El Salvador',
  england: 'Inglaterra',
  europe: 'Europa',
  finland: 'Finlândia',
  france: 'França',
  germany: 'Alemanha',
  ghana: 'Gana',
  greece: 'Grécia',
  guatemala: 'Guatemala',
  honduras: 'Honduras',
  'hong kong': 'Hong Kong',
  hungary: 'Hungria',
  iceland: 'Islândia',
  india: 'Índia',
  indonesia: 'Indonésia',
  iran: 'Irã',
  iraq: 'Iraque',
  ireland: 'Irlanda',
  israel: 'Israel',
  italy: 'Itália',
  jamaica: 'Jamaica',
  japan: 'Japão',
  jordan: 'Jordânia',
  kazakhstan: 'Cazaquistão',
  kuwait: 'Kuwait',
  libya: 'Líbia',
  mali: 'Mali',
  mauritania: 'Mauritânia',
  mexico: 'México',
  morocco: 'Marrocos',
  myanmar: 'Mianmar',
  netherlands: 'Holanda',
  nigeria: 'Nigéria',
  'north macedonia': 'Macedônia do Norte',
  'northern ireland': 'Irlanda do Norte',
  norway: 'Noruega',
  oman: 'Omã',
  panama: 'Panamá',
  paraguay: 'Paraguai',
  peru: 'Peru',
  poland: 'Polônia',
  portugal: 'Portugal',
  qatar: 'Catar',
  romania: 'Romênia',
  russia: 'Rússia',
  'saudi arabia': 'Arábia Saudita',
  scotland: 'Escócia',
  serbia: 'Sérvia',
  slovakia: 'Eslováquia',
  slovenia: 'Eslovênia',
  'south africa': 'África do Sul',
  'south america': 'América do Sul',
  'south korea': 'Coreia do Sul',
  spain: 'Espanha',
  sudan: 'Sudão',
  sweden: 'Suécia',
  switzerland: 'Suíça',
  syria: 'Síria',
  tanzania: 'Tanzânia',
  thailand: 'Tailândia',
  tunisia: 'Tunísia',
  turkey: 'Turquia',
  ukraine: 'Ucrânia',
  'united arab emirates': 'Emirados Árabes',
  uruguay: 'Uruguai',
  usa: 'EUA',
  uzbekistan: 'Uzbequistão',
  venezuela: 'Venezuela',
  wales: 'País de Gales',
  world: 'Mundo',
  zambia: 'Zâmbia',
};

const COLOR_PALETTE = [
  '#0F766E',
  '#1D4ED8',
  '#B91C1C',
  '#047857',
  '#6D28D9',
  '#B45309',
  '#0369A1',
  '#334155',
  '#9F1239',
  '#15803D',
];

export interface FlashscoreRawMatch {
  id: string;
  timestamp: number;
  kickoffIso: string;
  state: MatchLiveState;
  acCode: string;
  periodStartTs: number | null;
  country: string;
  leaguePath: string;
  rawCompetition: string;
  competition: string;
  leagueSlug: string;
  tier: 1 | 2 | 3;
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
  clock?: string;
  statusDetail: string;
}

const rawFeedCache = new Map<
  0 | 1,
  { matches: FlashscoreRawMatch[]; expiresAt: number }
>();

function pickColorFromName(name: string, offset = 0): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return COLOR_PALETTE[(hash + offset) % COLOR_PALETTE.length];
}

function sanitizeLogoUrl(rawFile: string | undefined): string | undefined {
  const file = String(rawFile || '').trim();
  if (!file || !SAFE_LOGO_FILE_RE.test(file)) return undefined;
  return `${FLASHSCORE_LOGO_BASE}${file}`;
}

function cleanText(raw: string | undefined, maxLen = 120): string {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function translateCountry(countryRaw: string): string {
  const rawTrimmed = countryRaw.trim();
  const key = rawTrimmed.toLowerCase();
  if (COUNTRY_PT_BR[key]) return COUNTRY_PT_BR[key];
  // Project /401/ (flashscore.com.br) already returns properly accented Portuguese country names
  if (/[À-ÖØ-öø-ÿ]/.test(rawTrimmed) && rawTrimmed !== rawTrimmed.toUpperCase()) {
    return rawTrimmed;
  }
  if (rawTrimmed !== rawTrimmed.toUpperCase() && rawTrimmed.length > 0) {
    return rawTrimmed;
  }
  return rawTrimmed
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

function mapFlashscoreLeagueSlug(
  countryRaw: string,
  leagueRaw: string,
  pathRaw: string
): { slug: string; competition: string; tier: 1 | 2 | 3 } {
  const country = normalizeKey(countryRaw);
  const league = normalizeKey(leagueRaw);
  const path = pathRaw.toLowerCase().trim();
  const leagueOnly = leagueRaw.includes(':')
    ? leagueRaw.split(':').slice(1).join(':').trim()
    : leagueRaw.trim();
  const ptCountry = countryRaw ? translateCountry(countryRaw) : '';
  let competition = ptCountry ? `${ptCountry} · ${leagueOnly}` : leagueOnly;
  let slug = `fs.${country.replace(/[^a-z0-9]+/g, '_') || 'int'}`;
  let tier: 1 | 2 | 3 = 3;

  // Well-known competitions mapped to existing ESPN league slugs for flags, favorites & scope matching
  if (country === 'brazil' || country === 'brasil') {
    if (path.includes('/serie-a-betano/') || /\bserie a\b/.test(league)) {
      slug = 'bra.1';
      competition = 'Brasileirão Série A';
      tier = 1;
    } else if (path.includes('/serie-b/') || /\bserie b\b/.test(league)) {
      slug = 'bra.2';
      competition = 'Brasileirão Série B';
      tier = 2;
    } else if (path.includes('/serie-c/') || /\bserie c\b/.test(league)) {
      slug = 'bra.3';
      competition = 'Brasileirão Série C';
      tier = 2;
    } else if (league.includes('copa betano') || league.includes('copa do brasil')) {
      slug = 'bra.copa_do_brazil';
      competition = 'Copa do Brasil';
      tier = 1;
    } else if (league.includes('copa do nordeste')) {
      slug = 'bra.copa_do_nordeste';
      competition = 'Copa do Nordeste';
      tier = 2;
    } else if (league.includes('paulista')) {
      slug = 'bra.camp.paulista';
      tier = 2;
    } else if (league.includes('carioca')) {
      slug = 'bra.camp.carioca';
      tier = 2;
    } else if (league.includes('mineiro')) {
      slug = 'bra.camp.mineiro';
      tier = 2;
    } else if (league.includes('gaucho')) {
      slug = 'bra.camp.gaucho';
      tier = 2;
    } else {
      slug = 'bra.other';
      tier = 3;
    }
  } else if (country === 'england' || country === 'inglaterra') {
    if (/premier league/.test(league) && !/women|u21|u18|cup/.test(league)) {
      slug = 'eng.1';
      competition = 'Premier League';
      tier = 1;
    } else if (/championship/.test(league) && !/women/.test(league)) {
      slug = 'eng.2';
      competition = 'Championship (Inglaterra)';
      tier = 2;
    } else if (/fa cup/.test(league)) {
      slug = 'eng.fa';
      competition = 'FA Cup';
      tier = 2;
    } else if (/efl cup|carabao/.test(league)) {
      slug = 'eng.league_cup';
      competition = 'Copa da Liga Inglesa';
      tier = 2;
    } else {
      slug = 'eng.other';
    }
  } else if (country === 'spain' || country === 'espanha') {
    if (/laliga\b/.test(league) && !/laliga2|women/.test(league)) {
      slug = 'esp.1';
      competition = 'La Liga';
      tier = 1;
    } else if (/laliga2/.test(league)) {
      slug = 'esp.2';
      competition = 'La Liga 2';
      tier = 2;
    } else if (/copa del rey/.test(league)) {
      slug = 'esp.copa_del_rey';
      competition = 'Copa do Rei';
      tier = 2;
    } else {
      slug = 'esp.other';
    }
  } else if (country === 'italy' || country === 'italia') {
    if (/\bserie a\b/.test(league) && !/women/.test(league)) {
      slug = 'ita.1';
      competition = 'Serie A (Itália)';
      tier = 1;
    } else if (/\bserie b\b/.test(league)) {
      slug = 'ita.2';
      competition = 'Serie B (Itália)';
      tier = 2;
    } else if (/coppa italia/.test(league)) {
      slug = 'ita.coppa_italia';
      competition = 'Coppa Italia';
      tier = 2;
    } else {
      slug = 'ita.other';
    }
  } else if (country === 'germany' || country === 'alemanha') {
    if (/\bbundesliga\b/.test(league) && !/2\.|3\.|women|u19/.test(league)) {
      slug = 'ger.1';
      competition = 'Bundesliga';
      tier = 1;
    } else if (/2\.\s*bundesliga/.test(league)) {
      slug = 'ger.2';
      competition = '2. Bundesliga';
      tier = 2;
    } else if (/dfb/.test(league)) {
      slug = 'ger.dfb_pokal';
      competition = 'Copa da Alemanha';
      tier = 2;
    } else {
      slug = 'ger.other';
    }
  } else if (country === 'france' || country === 'franca') {
    if (/\bligue 1\b/.test(league) && !/women/.test(league)) {
      slug = 'fra.1';
      competition = 'Ligue 1';
      tier = 1;
    } else if (/\bligue 2\b/.test(league)) {
      slug = 'fra.2';
      competition = 'Ligue 2';
      tier = 2;
    } else if (/coupe de france/.test(league)) {
      slug = 'fra.coupe_de_france';
      competition = 'Copa da França';
      tier = 2;
    } else {
      slug = 'fra.other';
    }
  } else if (country === 'portugal') {
    if (/liga portugal\b/.test(league) && !/2|3/.test(league)) {
      slug = 'por.1';
      competition = 'Liga Portugal';
      tier = 1;
    } else if (/taca de portugal/.test(league)) {
      slug = 'por.taca.portugal';
      competition = 'Taça de Portugal';
      tier = 2;
    } else {
      slug = 'por.other';
    }
  } else if (country === 'netherlands' || country === 'holanda' || country === 'paises baixos') {
    if (/eredivisie/.test(league) && !/women/.test(league)) {
      slug = 'ned.1';
      competition = 'Eredivisie';
      tier = 1;
    } else {
      slug = 'ned.other';
    }
  } else if (country === 'belgium' || country === 'belgica') {
    if (/jupiler pro league/.test(league)) {
      slug = 'bel.1';
      competition = 'Pro League (Bélgica)';
      tier = 1;
    } else {
      slug = 'bel.other';
    }
  } else if (country === 'turkey' || country === 'turquia') {
    if (/super lig/.test(league)) {
      slug = 'tur.1';
      competition = 'Süper Lig (Turquia)';
      tier = 1;
    } else if (/turkish cup/.test(league)) {
      slug = 'tur.cup';
      competition = 'Turquia · Copa da Turquia';
      tier = 2;
    } else {
      slug = 'tur.other';
    }
  } else if (country === 'scotland') {
    slug = /premiership/.test(league) ? 'sco.1' : 'sco.other';
    if (slug === 'sco.1') tier = 2;
  } else if (country === 'greece') {
    slug = /super league/.test(league) ? 'gre.1' : 'gre.other';
    if (slug === 'gre.1') tier = 2;
  } else if (country === 'austria') {
    slug = /bundesliga/.test(league) ? 'aut.1' : 'aut.other';
    if (slug === 'aut.1') tier = 2;
  } else if (country === 'russia') {
    slug = /premier league/.test(league) ? 'rus.1' : 'rus.other';
    if (slug === 'rus.1') tier = 2;
  } else if (country === 'norway') {
    slug = /eliteserien/.test(league) ? 'nor.1' : 'nor.other';
    if (slug === 'nor.1') tier = 2;
  } else if (country === 'denmark') {
    slug = /superliga/.test(league) ? 'den.1' : 'den.other';
    if (slug === 'den.1') tier = 2;
  } else if (country === 'sweden') {
    slug = /allsvenskan/.test(league) ? 'swe.1' : 'swe.other';
    if (slug === 'swe.1') tier = 2;
  } else if (country === 'argentina') {
    if (/torneo betano|liga profesional/.test(league)) {
      slug = 'arg.1';
      tier = 1;
    } else {
      slug = 'arg.other';
    }
  } else if (country === 'mexico') {
    slug = /liga mx/.test(league) && !/women|u23|u20/.test(league) ? 'mex.1' : 'mex.other';
    if (slug === 'mex.1') tier = 1;
  } else if (country === 'colombia') {
    slug = /primera a/.test(league) ? 'col.1' : 'col.other';
    if (slug === 'col.1') tier = 2;
  } else if (country === 'uruguay') {
    slug = /primera division/.test(league) ? 'uru.1' : 'uru.other';
    if (slug === 'uru.1') tier = 2;
  } else if (country === 'chile') {
    slug = /primera division/.test(league) ? 'chi.1' : 'chi.other';
    if (slug === 'chi.1') tier = 2;
  } else if (country === 'paraguay') {
    slug = /copa de primera|division profesional/.test(league) ? 'par.1' : 'par.other';
    if (slug === 'par.1') tier = 2;
  } else if (country === 'ecuador') {
    slug = /liga pro/.test(league) ? 'ecu.1' : 'ecu.other';
    if (slug === 'ecu.1') tier = 2;
  } else if (country === 'peru') {
    slug = /liga 1/.test(league) ? 'per.1' : 'per.other';
    if (slug === 'per.1') tier = 2;
  } else if (country === 'costa rica') {
    slug = /primera division/.test(league) ? 'crc.1' : 'crc.other';
    if (slug === 'crc.1') tier = 2;
  } else if (country === 'honduras') {
    slug = /liga nacional/.test(league) ? 'hon.1' : 'hon.other';
    if (slug === 'hon.1') tier = 2;
  } else if (country === 'guatemala') {
    slug = /liga nacional/.test(league) ? 'gua.1' : 'gua.other';
    if (slug === 'gua.1') tier = 2;
  } else if (country === 'el salvador') {
    slug = /primera division/.test(league) ? 'slv.1' : 'slv.other';
    if (slug === 'slv.1') tier = 2;
  } else if (country === 'usa') {
    slug = /\bmls\b/.test(league) ? 'usa.1' : 'usa.other';
    if (slug === 'usa.1') tier = 1;
  } else if (country === 'japan') {
    slug = /j1 league/.test(league) ? 'jpn.1' : 'jpn.other';
    if (slug === 'jpn.1') tier = 2;
  } else if (country === 'saudi arabia' || country === 'arabia saudita') {
    slug = /saudi professional league|liga profissional/.test(league) ? 'ksa.1' : 'ksa.other';
    if (slug === 'ksa.1') tier = 2;
  } else if (country === 'china') {
    slug = /super league|superliga/.test(league) ? 'chn.1' : 'chn.other';
    if (slug === 'chn.1') tier = 2;
  } else if (country === 'australia') {
    slug = /a-league/.test(league) && !/women|feminino/.test(league) ? 'aus.1' : 'aus.other';
    if (slug === 'aus.1') tier = 2;
  } else if (country === 'india') {
    slug = /super league|i-league/.test(league) ? 'ind.1' : 'ind.other';
    if (slug === 'ind.1') tier = 2;
  } else if (country === 'south africa' || country === 'africa do sul') {
    slug = /premiership/.test(league) ? 'rsa.1' : 'rsa.other';
    if (slug === 'rsa.1') tier = 2;
  } else if ((country === 'egypt' || country === 'egito') && /premier league/.test(league)) {
    slug = 'egy.1';
    tier = 2;
  } else if ((country === 'morocco' || country === 'marrocos') && /botola pro/.test(league)) {
    slug = 'mar.1';
    tier = 2;
  } else if ((country === 'tunisia') && /ligue professionnelle 1/.test(league)) {
    slug = 'tun.1';
    tier = 2;
  } else if ((country === 'algeria' || country === 'argelia') && /ligue 1/.test(league)) {
    slug = 'alg.1';
    tier = 2;
  } else if ((country === 'united arab emirates' || country === 'emirados arabes unidos') && /uae league/.test(league)) {
    slug = 'uae.1';
    tier = 2;
  } else if ((country === 'iran' || country === 'ira') && /persian gulf|golfo persico/.test(league)) {
    slug = 'irn.1';
    tier = 2;
  } else if ((country === 'thailand' || country === 'tailandia') && /thai league 1/.test(league)) {
    slug = 'tha.1';
    tier = 2;
  } else if ((country === 'indonesia') && /super league|liga 1/.test(league)) {
    slug = 'idn.1';
    tier = 2;
  } else if ((country === 'jamaica') && /premier league/.test(league)) {
    slug = 'jam.1';
    tier = 2;
  } else if ((country === 'jordan' || country === 'jordania') && /premier league/.test(league)) {
    slug = 'jor.1';
    tier = 2;
  } else if ((country === 'israel') && /state cup|ligat|copa/.test(league)) {
    slug = 'isr.1';
    tier = 2;
  } else if (country === 'europe' || country === 'europa') {
    if (/champions league|liga dos campeoes/.test(league) && !/women|youth|feminino|sub/.test(league)) {
      slug = 'uefa.champions';
      competition = 'UEFA Champions League';
      tier = 1;
    } else if (/europa league|liga europa/.test(league)) {
      slug = 'uefa.europa';
      competition = 'UEFA Europa League';
      tier = 1;
    } else if (/conference league/.test(league)) {
      slug = 'uefa.europa.conf';
      competition = 'UEFA Conference League';
      tier = 1;
    } else if (/nations league|liga das nacoes/.test(league)) {
      slug = 'uefa.nations';
      competition = 'UEFA Nations League';
      tier = 1;
    } else {
      slug = 'uefa.other';
    }
  } else if (country === 'south america' || country === 'america do sul') {
    if (/libertadores/.test(league) && !/women|u20|feminino|sub/.test(league)) {
      slug = 'conmebol.libertadores';
      competition = 'Copa Libertadores';
      tier = 1;
    } else if (/sudamericana|sul-americana/.test(league)) {
      slug = 'conmebol.sudamericana';
      competition = 'Copa Sul-Americana';
      tier = 1;
    } else {
      slug = 'conmebol.other';
    }
  }

  return { slug, competition, tier };
}

function resolveLiveClock(acCode: string, periodStartTs: number | null, nowSec: number): {
  clock: string;
  statusDetail: string;
} {
  if (acCode === '38') {
    return { clock: 'INT', statusDetail: 'Intervalo' };
  }
  if (acCode === '12') {
    const mins = periodStartTs ? Math.max(1, Math.min(45, Math.floor((nowSec - periodStartTs) / 60) + 1)) : 1;
    const suffix = periodStartTs && nowSec - periodStartTs > 45 * 60 ? "45+'" : `${mins}'`;
    return { clock: suffix, statusDetail: `1º tempo · ${suffix}` };
  }
  if (acCode === '13') {
    const mins = periodStartTs ? Math.max(46, Math.min(90, Math.floor((nowSec - periodStartTs) / 60) + 46)) : 46;
    const suffix = periodStartTs && nowSec - periodStartTs > 45 * 60 ? "90+'" : `${mins}'`;
    return { clock: suffix, statusDetail: `2º tempo · ${suffix}` };
  }
  if (acCode === '14') {
    return { clock: 'PR', statusDetail: 'Prorrogação' };
  }
  if (acCode === '15') {
    return { clock: 'PEN', statusDetail: 'Pênaltis' };
  }
  return { clock: 'AO VIVO', statusDetail: 'Em andamento' };
}

function parseFlashscoreFeed(rawText: string, nowMs: number): FlashscoreRawMatch[] {
  const chunks = rawText.split('~');
  const nowSec = Math.floor(nowMs / 1000);
  const matches: FlashscoreRawMatch[] = [];

  let currentCountry = '';
  let currentRawComp = '';
  let currentPath = '';
  let currentSlug = 'fs.int';
  let currentCompetition = 'Futebol Internacional';
  let currentTier: 1 | 2 | 3 = 3;

  for (const chunk of chunks) {
    if (!chunk) continue;

    if (chunk.startsWith('ZA÷')) {
      const fields = chunk.split('¬');
      let za = '';
      let zy = '';
      let zl = '';
      for (const field of fields) {
        const sep = field.indexOf('÷');
        if (sep <= 0) continue;
        const key = field.slice(0, sep);
        const val = field.slice(sep + 1);
        if (key === 'ZA') za = cleanText(val, 100);
        else if (key === 'ZY') zy = cleanText(val, 60);
        else if (key === 'ZL') zl = cleanText(val, 160);
      }
      currentRawComp = za;
      currentCountry = zy;
      currentPath = zl;
      const mapped = mapFlashscoreLeagueSlug(zy, za, zl);
      currentSlug = mapped.slug;
      currentCompetition = mapped.competition;
      currentTier = mapped.tier;
      continue;
    }

    if (!chunk.startsWith('AA÷')) continue;

    const map = new Map<string, string>();
    for (const field of chunk.split('¬')) {
      const sep = field.indexOf('÷');
      if (sep <= 0) continue;
      map.set(field.slice(0, sep), field.slice(sep + 1));
    }

    const id = cleanText(map.get('AA'), 32);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) continue;

    const ab = map.get('AB') || '';
    const ac = map.get('AC') || '';
    // Keep only pre-match (1) and live (2); exclude finished (3) and cancelled/postponed sub-codes
    if (ab !== '1' && ab !== '2') continue;
    if (CANCELLED_AC_CODES.has(ac)) continue;

    const adNum = Number(map.get('AD'));
    if (!Number.isFinite(adNum) || adNum <= 0) continue;
    const timestamp = adNum * 1000;
    const state: MatchLiveState = ab === '2' ? 'in' : 'pre';

    // Exclude stale unstarted games older than 2 hours
    if (state === 'pre' && timestamp < nowMs - 2 * 60 * 60 * 1000) continue;

    const homeTeam = cleanText(map.get('AE') || map.get('CX') || map.get('FH'), 80);
    const awayTeam = cleanText(map.get('AF') || map.get('FK'), 80);
    if (
      !homeTeam ||
      !awayTeam ||
      /\btbd\b/i.test(homeTeam) ||
      /\btbd\b/i.test(awayTeam)
    ) {
      continue;
    }

    const homeShortCode = cleanText(map.get('WM') || homeTeam, 3).toUpperCase();
    const awayShortCode = cleanText(map.get('WN') || awayTeam, 3).toUpperCase();
    const homeLogoUrl = sanitizeLogoUrl(map.get('OA'));
    const awayLogoUrl = sanitizeLogoUrl(map.get('OB'));

    const aoRaw = Number(map.get('AO'));
    const periodStartTs = Number.isFinite(aoRaw) && aoRaw > 0 ? aoRaw : null;

    let homeScore: number | undefined;
    let awayScore: number | undefined;
    let clock: string | undefined;
    let statusDetail = 'Agendado';

    if (state === 'in') {
      const agRaw = map.get('AG');
      const ahRaw = map.get('AH');
      if (agRaw !== undefined && agRaw !== '' && Number.isFinite(Number(agRaw))) {
        homeScore = Math.max(0, Math.floor(Number(agRaw)));
      }
      if (ahRaw !== undefined && ahRaw !== '' && Number.isFinite(Number(ahRaw))) {
        awayScore = Math.max(0, Math.floor(Number(ahRaw)));
      }
      const liveInfo = resolveLiveClock(ac, periodStartTs, nowSec);
      clock = liveInfo.clock;
      statusDetail = liveInfo.statusDetail;
    }

    matches.push({
      id,
      timestamp,
      kickoffIso: new Date(timestamp).toISOString(),
      state,
      acCode: ac,
      periodStartTs,
      country: currentCountry,
      leaguePath: currentPath,
      rawCompetition: currentRawComp,
      competition: currentCompetition,
      leagueSlug: currentSlug,
      tier: currentTier,
      homeTeam,
      awayTeam,
      homeShortCode: homeShortCode || 'MAN',
      awayShortCode: awayShortCode || 'VIS',
      homeLogoUrl,
      awayLogoUrl,
      homeColor: pickColorFromName(homeTeam, 0),
      awayColor: pickColorFromName(awayTeam, 3),
      homeScore,
      awayScore,
      clock,
      statusDetail,
    });
  }

  return matches;
}

async function fetchFeedTextFromSource(
  url: string,
  referer: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FLASHSCORE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': FLASHSCORE_USER_AGENT,
        'X-Fsign': FLASHSCORE_FSIGN,
        Referer: referer,
        Accept: 'text/plain,*/*',
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.length < 20 || !text.includes('AA÷')) return null;
    return text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchFlashscoreFeedMatches(
  dayOffset: 0 | 1 = 0,
  forceRefresh = false
): Promise<FlashscoreRawMatch[]> {
  const safeOffset: 0 | 1 = dayOffset === 1 ? 1 : 0;
  const cached = rawFeedCache.get(safeOffset);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.matches;
  }

  const sources = [
    {
      url: `${FLASHSCORE_BR_FEED_BASE}f_1_${safeOffset}_-3_pt-br_1`,
      referer: 'https://www.flashscore.com.br/',
    },
    {
      url: `${FLASHSCORE_EN_FEED_BASE}f_1_${safeOffset}_-3_en_1`,
      referer: 'https://www.flashscore.com/',
    },
  ];

  for (const source of sources) {
    const text = await fetchFeedTextFromSource(source.url, source.referer);
    if (!text) continue;
    const matches = parseFlashscoreFeed(text, Date.now());
    if (matches.length > 0) {
      const ttl = safeOffset === 0 ? FLASHSCORE_TODAY_TTL_MS : FLASHSCORE_TOMORROW_TTL_MS;
      rawFeedCache.set(safeOffset, { matches, expiresAt: Date.now() + ttl });
      return matches;
    }
  }

  return [];
}

const TEAM_NOISE_WORDS = new Set([
  'fc',
  'cf',
  'sc',
  'ac',
  'ec',
  'cd',
  'ad',
  'ud',
  'sd',
  'sk',
  'fk',
  'bk',
  'if',
  'sv',
  'vfb',
  'vfl',
  'rb',
  'as',
  'ss',
  'ssc',
  'us',
  'ca',
  'clube',
  'club',
  'de',
  'do',
  'da',
  'dos',
  'das',
  'del',
  'la',
  'el',
  'al',
  'sp',
  'rj',
  'rs',
  'mg',
  'pr',
  'ba',
  'pe',
  'ce',
  'go',
  'mt',
  'pa',
  'se',
  'sporting',
  'athletic',
  'atletico',
  'deportivo',
  'real',
  'inter',
  'united',
  'city',
]);

function normalizeTeamTokens(name: string): { compact: string; tokens: string[] } {
  const cleaned = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const rawTokens = cleaned.split(' ').filter(Boolean);
  const meaningful = rawTokens.filter((t) => t.length >= 2 && !TEAM_NOISE_WORDS.has(t));
  const tokens = meaningful.length > 0 ? meaningful : rawTokens;
  return {
    compact: tokens.join(' '),
    tokens,
  };
}

function teamNamesLikelyMatch(nameA: string, nameB: string): boolean {
  const a = normalizeTeamTokens(nameA);
  const b = normalizeTeamTokens(nameB);
  if (!a.compact || !b.compact) return false;
  if (a.compact === b.compact) return true;
  if (
    a.compact.length >= 5 &&
    b.compact.length >= 5 &&
    (a.compact.includes(b.compact) || b.compact.includes(a.compact))
  ) {
    return true;
  }
  const setA = new Set(a.tokens);
  let shared = 0;
  for (const tok of b.tokens) {
    if (setA.has(tok) && tok.length >= 3) shared++;
  }
  const minLen = Math.min(a.tokens.length, b.tokens.length);
  return minLen > 0 && shared >= Math.max(1, Math.ceil(minLen * 0.6)) && (shared >= 2 || (minLen === 1 && shared === 1));
}

export function matchesReferToSameFixture(
  homeA: string,
  awayA: string,
  homeB: string,
  awayB: string,
  tsA?: number,
  tsB?: number
): boolean {
  if (tsA && tsB && Math.abs(tsA - tsB) > 6 * 60 * 60 * 1000) {
    return false;
  }
  return teamNamesLikelyMatch(homeA, homeB) && teamNamesLikelyMatch(awayA, awayB);
}

function formatFixtureDateLabel(
  m: FlashscoreRawMatch,
  todayBrtIso: string,
  tomorrowBrtIso: string
): string {
  if (m.state === 'in') {
    return `Ao vivo · ${m.clock || 'Em jogo'}`;
  }
  const dt = new Date(m.timestamp);
  const evBrtDay = BRT_DAY_FORMATTER.format(dt);
  const timeStr = BRT_TIME_FORMATTER.format(dt);
  if (evBrtDay === todayBrtIso) return `Hoje · ${timeStr}`;
  if (evBrtDay === tomorrowBrtIso) return `Amanhã · ${timeStr}`;
  return BRT_SHORT_DATE_TIME_FORMATTER.format(dt);
}

function matchesScope(m: FlashscoreRawMatch, scope: ChampionshipScope): boolean {
  if (scope === 'brasil') {
    const normCountry = normalizeKey(m.country);
    return (
      normCountry === 'brazil' ||
      normCountry === 'brasil' ||
      m.leagueSlug.startsWith('bra.') ||
      m.leagueSlug.startsWith('conmebol.')
    );
  }
  if (scope === 'principais') {
    return m.tier === 1 || m.tier === 2;
  }
  return true;
}

export async function fetchFlashscoreFixturesForScope(
  scope: ChampionshipScope,
  searchPrefs?: Partial<SearchPreferences>,
  forceRefresh = false
): Promise<SuggestedFixture[]> {
  const searchWindow = searchPrefs?.window || 'week';
  const includeLive = searchPrefs?.includeLiveMatches !== false;
  const sortBy = searchPrefs?.sortBy || 'time';
  const favSlugs = Array.isArray(searchPrefs?.favoriteLeagues)
    ? searchPrefs.favoriteLeagues
        .map((s) => String(s || '').trim())
        .filter((s) => Boolean(s) && s !== 'today' && s !== 'tomorrow' && s !== 'world')
    : [];
  const favSet = new Set(favSlugs);

  const shouldFetchTomorrow = searchWindow !== 'today';
  const [todayMatches, tomorrowMatches] = await Promise.all([
    fetchFlashscoreFeedMatches(0, forceRefresh),
    shouldFetchTomorrow ? fetchFlashscoreFeedMatches(1, forceRefresh) : Promise.resolve([]),
  ]);

  const now = Date.now();
  const todayBrtIso = BRT_DAY_FORMATTER.format(new Date(now));
  const tomorrowBrtIso = BRT_DAY_FORMATTER.format(new Date(now + 24 * 60 * 60 * 1000));

  const seenIds = new Set<string>();
  const combined: Array<
    SuggestedFixture & { isLive: boolean; timestamp: number; isFav: boolean; tier: 1 | 2 | 3 }
  > = [];

  for (const m of [...todayMatches, ...tomorrowMatches]) {
    if (seenIds.has(m.id)) continue;
    seenIds.add(m.id);

    const isLive = m.state === 'in';
    if (isLive && !includeLive) continue;

    if (!isLive && searchWindow === 'today') {
      const evBrtDay = BRT_DAY_FORMATTER.format(new Date(m.timestamp));
      if (evBrtDay !== todayBrtIso) continue;
    } else if (!isLive && searchWindow === '48h') {
      if (m.timestamp > now + 48 * 60 * 60 * 1000) continue;
    }

    const isFav = favSet.has(m.leagueSlug);
    if (!isFav && !matchesScope(m, scope)) continue;

    combined.push({
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      homeShortCode: m.homeShortCode,
      awayShortCode: m.awayShortCode,
      homeLogoUrl: m.homeLogoUrl,
      awayLogoUrl: m.awayLogoUrl,
      homeColor: m.homeColor,
      awayColor: m.awayColor,
      leagueSlug: m.leagueSlug,
      competition: m.competition,
      dateLabel: formatFixtureDateLabel(m, todayBrtIso, tomorrowBrtIso),
      source: 'flashscore',
      isLive,
      timestamp: m.timestamp,
      isFav,
      tier: m.tier,
    });
  }

  combined.sort((a, b) => {
    if (a.isFav !== b.isFav) return a.isFav ? -1 : 1;
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    if (sortBy === 'league') {
      const compDiff = a.competition.localeCompare(b.competition, 'pt-BR');
      if (compDiff !== 0) return compDiff;
    } else if (a.tier !== b.tier) {
      return a.tier - b.tier;
    }
    return a.timestamp - b.timestamp;
  });

  return combined
    .slice(0, 24)
    .map(({ isLive: _il, timestamp: _ts, isFav: _ifv, tier: _t, ...rest }) => rest);
}

export function mergeUniqueFixtures(
  espnFixtures: SuggestedFixture[],
  flashscoreFixtures: SuggestedFixture[],
  maxTotal = 36
): { fixtures: SuggestedFixture[]; sources: Array<'espn' | 'flashscore'> } {
  const taggedEspn: SuggestedFixture[] = espnFixtures.map((fx) => ({
    ...fx,
    source: fx.source || 'espn',
  }));
  const merged: SuggestedFixture[] = [...taggedEspn];
  let addedFlashscore = 0;

  for (const fsFx of flashscoreFixtures) {
    const duplicate = merged.some((existing) =>
      matchesReferToSameFixture(
        existing.homeTeam,
        existing.awayTeam,
        fsFx.homeTeam,
        fsFx.awayTeam
      )
    );
    if (duplicate) continue;
    merged.push({ ...fsFx, source: 'flashscore' });
    addedFlashscore++;
    if (merged.length >= maxTotal) break;
  }

  // Keep live fixtures grouped first while preserving source priority order
  const live = merged.filter((fx) => fx.dateLabel.toLowerCase().startsWith('ao vivo'));
  const upcoming = merged.filter((fx) => !fx.dateLabel.toLowerCase().startsWith('ao vivo'));

  const sources: Array<'espn' | 'flashscore'> = [];
  if (taggedEspn.length > 0) sources.push('espn');
  if (addedFlashscore > 0) sources.push('flashscore');

  return {
    fixtures: [...live, ...upcoming].slice(0, maxTotal),
    sources,
  };
}

function calibrateOddFromProb(probPct: number, marginPct: number): number {
  const safeProb = Math.max(0.03, Math.min(0.97, probPct / 100));
  const marginFactor = 1 + Math.max(0, Math.min(20, marginPct)) / 100;
  const raw = 1 / (safeProb * marginFactor);
  return Number(Math.max(1.04, Math.min(18.0, raw)).toFixed(2));
}

function computeBaselineLambdasForFlashscoreMatch(m: FlashscoreRawMatch): {
  lambdaHome: number;
  lambdaAway: number;
} {
  // Subtle deterministic variation around league home-advantage baseline when historical form isn't on ESPN
  let seed = 0;
  const key = `${m.homeTeam}|${m.awayTeam}`;
  for (let i = 0; i < key.length; i++) {
    seed = (seed * 33 + key.charCodeAt(i)) >>> 0;
  }
  const skew = ((seed % 37) - 18) / 100; // -0.18 .. +0.18
  const tempo = ((Math.floor(seed / 37) % 21) - 10) / 100; // -0.10 .. +0.10
  const lambdaHome = Number(Math.max(0.85, Math.min(2.15, 1.42 + skew + tempo)).toFixed(2));
  const lambdaAway = Number(Math.max(0.68, Math.min(1.85, 1.12 - skew * 0.75 + tempo)).toFixed(2));
  return { lambdaHome, lambdaAway };
}

function buildDailyMatchFromFlashscore(
  m: FlashscoreRawMatch,
  todayBrtIso: string,
  tomorrowBrtIso: string,
  oddsMarginPct: number
): DailyBetOddsMatch {
  const { lambdaHome, lambdaAway } = computeBaselineLambdasForFlashscoreMatch(m);
  const snap = computePoissonMarketsFromLambdas(lambdaHome, lambdaAway);

  const under15PctBase = Math.max(3, Math.min(97, 100 - snap.over15Pct));
  const under25PctBase = Math.max(4, Math.min(96, 100 - snap.over25Pct));
  const over35PctBase = Math.max(3, Math.min(92, 100 - snap.under35Pct));
  const bttsNoPctBase = Math.max(5, Math.min(95, 100 - snap.bttsPct));

  let probabilities: DailyBetOddsMatch['probabilities'] = {
    homeWinPct: snap.homeWinPct,
    drawPct: snap.drawPct,
    awayWinPct: snap.awayWinPct,
    dcHomePct: snap.homeDoubleChancePct,
    dcAwayPct: snap.awayDoubleChancePct,
    dc12Pct: Math.min(96, snap.homeWinPct + snap.awayWinPct),
    over15Pct: snap.over15Pct,
    under15Pct: under15PctBase,
    over25Pct: snap.over25Pct,
    under25Pct: under25PctBase,
    over35Pct: over35PctBase,
    under35Pct: snap.under35Pct,
    bttsPct: snap.bttsPct,
    bttsNoPct: bttsNoPctBase,
  };

  let odds: DailyBetOddsMatch['odds'] = {
    home: calibrateOddFromProb(snap.homeWinPct, oddsMarginPct),
    draw: calibrateOddFromProb(snap.drawPct, oddsMarginPct),
    away: calibrateOddFromProb(snap.awayWinPct, oddsMarginPct),
    dc_1x: calibrateOddFromProb(snap.homeDoubleChancePct, oddsMarginPct),
    dc_x2: calibrateOddFromProb(snap.awayDoubleChancePct, oddsMarginPct),
    dc_12: calibrateOddFromProb(probabilities.dc12Pct, oddsMarginPct),
    over15: calibrateOddFromProb(snap.over15Pct, oddsMarginPct),
    under15: calibrateOddFromProb(under15PctBase, oddsMarginPct),
    over25: calibrateOddFromProb(snap.over25Pct, oddsMarginPct),
    under25: calibrateOddFromProb(under25PctBase, oddsMarginPct),
    over35: calibrateOddFromProb(over35PctBase, oddsMarginPct),
    under35: calibrateOddFromProb(snap.under35Pct, oddsMarginPct),
    btts: calibrateOddFromProb(snap.bttsPct, oddsMarginPct),
    btts_no: calibrateOddFromProb(bttsNoPctBase, oddsMarginPct),
  };

  let liveMinute: number | undefined;
  let liveMarketsLocked: boolean | undefined;
  let nextGoal: DailyBetOddsMatch['nextGoal'];
  let liveSettledMarkets: DailyBetOddsMatch['liveSettledMarkets'];

  if (m.state === 'in') {
    const liveCalc = computeLiveInPlayMarkets({
      expectedGoalsHome: lambdaHome,
      expectedGoalsAway: lambdaAway,
      homeScore: m.homeScore ?? 0,
      awayScore: m.awayScore ?? 0,
      clock: m.clock,
      statusDetail: m.statusDetail,
      oddsMarginPct,
    });
    liveMinute = liveCalc.elapsedMinute;
    liveMarketsLocked = liveCalc.liveMarketsLocked;
    nextGoal = liveCalc.nextGoal;
    liveSettledMarkets = liveCalc.liveSettledMarkets;
    probabilities = liveCalc.probabilities;
    odds = liveCalc.odds;
  }

  const candidates: Array<{ key: BettingMarketKey; label: string; probPct: number; odd: number }> = [
    {
      key: 'dc_1x',
      label: `Dupla chance: ${m.homeTeam} ou Empate`,
      probPct: probabilities.dcHomePct,
      odd: odds.dc_1x,
    },
    {
      key: 'dc_x2',
      label: `Dupla chance: ${m.awayTeam} ou Empate`,
      probPct: probabilities.dcAwayPct,
      odd: odds.dc_x2,
    },
    {
      key: 'over15',
      label: 'Mais de 1,5 gols',
      probPct: probabilities.over15Pct,
      odd: odds.over15,
    },
    {
      key: 'under35',
      label: 'Menos de 3,5 gols',
      probPct: probabilities.under35Pct,
      odd: odds.under35,
    },
  ];
  const open = candidates.filter((c) => !liveSettledMarkets?.[c.key]);
  const topPick = (open.length > 0 ? open : candidates).sort((a, b) => b.probPct - a.probPct)[0];

  return {
    eventId: `fs_${m.id}`,
    leagueSlug: m.leagueSlug,
    competition: m.competition,
    dateLabel: formatFixtureDateLabel(m, todayBrtIso, tomorrowBrtIso),
    kickoffIso: m.kickoffIso,
    timestamp: m.timestamp,
    state: m.state,
    clock: m.clock,
    liveMinute,
    liveMarketsLocked,
    statusDetail: m.statusDetail,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    homeShortCode: m.homeShortCode,
    awayShortCode: m.awayShortCode,
    homeLogoUrl: m.homeLogoUrl,
    awayLogoUrl: m.awayLogoUrl,
    homeColor: m.homeColor,
    awayColor: m.awayColor,
    homeScore: m.homeScore,
    awayScore: m.awayScore,
    expectedGoalsHome: lambdaHome,
    expectedGoalsAway: lambdaAway,
    expectedCardsTotal: null,
    expectedCornersTotal: null,
    probabilities,
    odds,
    nextGoal,
    liveSettledMarkets,
    oddsSource: 'flashscore',
    recommendedMarket: topPick.label,
    recommendedOdd: topPick.odd,
    recommendedProbPct: topPick.probPct,
  };
}

export function mergeFlashscoreIntoDailyMatches(
  espnMatches: DailyBetOddsMatch[],
  flashscoreRawMatches: FlashscoreRawMatch[],
  options: {
    oddsMarginPct: number;
    includeLive: boolean;
    favoriteLeagues: string[];
    maxTotal?: number;
  }
): { matches: DailyBetOddsMatch[]; sources: Array<'espn' | 'flashscore'> } {
  const maxTotal = options.maxTotal ?? 60;
  const favSet = new Set(options.favoriteLeagues);
  const now = Date.now();
  const todayBrtIso = BRT_DAY_FORMATTER.format(new Date(now));
  const tomorrowBrtIso = BRT_DAY_FORMATTER.format(new Date(now + 24 * 60 * 60 * 1000));

  // Backfill missing team crests on ESPN matches using Flashscore when matched
  const enrichedEspn: DailyBetOddsMatch[] = espnMatches.map((em) => {
    const match = flashscoreRawMatches.find((fm) =>
      matchesReferToSameFixture(
        em.homeTeam,
        em.awayTeam,
        fm.homeTeam,
        fm.awayTeam,
        em.timestamp,
        fm.timestamp
      )
    );
    if (!match) return em;
    return {
      ...em,
      homeLogoUrl: em.homeLogoUrl || match.homeLogoUrl,
      awayLogoUrl: em.awayLogoUrl || match.awayLogoUrl,
    };
  });

  const extraCandidates = flashscoreRawMatches
    .filter((fm) => {
      if (fm.state === 'in' && !options.includeLive) return false;
      const evDay = BRT_DAY_FORMATTER.format(new Date(fm.timestamp));
      if (evDay !== todayBrtIso && fm.state !== 'in') return false;
      const existsInEspn = enrichedEspn.some((em) =>
        matchesReferToSameFixture(
          em.homeTeam,
          em.awayTeam,
          fm.homeTeam,
          fm.awayTeam,
          em.timestamp,
          fm.timestamp
        )
      );
      return !existsInEspn;
    })
    .sort((a, b) => {
      if (a.state !== b.state) return a.state === 'in' ? -1 : 1;
      const aFav = favSet.has(a.leagueSlug);
      const bFav = favSet.has(b.leagueSlug);
      if (aFav !== bFav) return aFav ? -1 : 1;
      if (a.tier !== b.tier) return a.tier - b.tier;
      return a.timestamp - b.timestamp;
    });

  const remainingSlots = Math.max(0, maxTotal - enrichedEspn.length);
  const flashscoreExtras = extraCandidates
    .slice(0, remainingSlots)
    .map((fm) =>
      buildDailyMatchFromFlashscore(fm, todayBrtIso, tomorrowBrtIso, options.oddsMarginPct)
    );

  const combined = [...enrichedEspn, ...flashscoreExtras].sort((a, b) => {
    if (a.state !== b.state) return a.state === 'in' ? -1 : 1;
    const aFav = favSet.has(a.leagueSlug);
    const bFav = favSet.has(b.leagueSlug);
    if (aFav !== bFav) return aFav ? -1 : 1;
    const aIsFs = a.oddsSource === 'flashscore';
    const bIsFs = b.oddsSource === 'flashscore';
    if (aIsFs !== bIsFs) return aIsFs ? 1 : -1;
    return a.timestamp - b.timestamp;
  });

  const sources: Array<'espn' | 'flashscore'> = [];
  if (enrichedEspn.length > 0) sources.push('espn');
  if (flashscoreExtras.length > 0) sources.push('flashscore');

  return {
    matches: combined,
    sources,
  };
}

interface FlashscoreTeamHistoryLambdas {
  lambdaHome: number;
  lambdaAway: number;
  homeSample: number;
  awaySample: number;
  homeAvgScored: number;
  homeAvgConceded: number;
  awayAvgScored: number;
  awayAvgConceded: number;
  isRealHistory: boolean;
}

const historyCache = new Map<
  string,
  { stats: FlashscoreTeamHistoryLambdas; expiresAt: number }
>();

interface ParsedFormSummary {
  sample: number;
  scored: number;
  conceded: number;
  wins: number;
  draws: number;
  losses: number;
}

function parseFlashscoreFormSection(
  sectionText: string,
  targetTeam: string,
  maxMatches = 10
): ParsedFormSummary {
  const rows = sectionText.split('~KC÷').slice(1);
  let sample = 0;
  let totalWeight = 0;
  let weightedScored = 0;
  let weightedConceded = 0;
  let wins = 0;
  let draws = 0;
  let losses = 0;

  for (const row of rows) {
    if (sample >= maxMatches) break;
    const fields = new Map<string, string>();
    for (const part of row.split('¬')) {
      const sep = part.indexOf('÷');
      if (sep <= 0) continue;
      fields.set(part.slice(0, sep), part.slice(sep + 1));
    }
    const ac = fields.get('AC') || '';
    if (ac && ac !== '3') continue; // keep finished games only

    const kuRaw = fields.get('KU');
    const ktRaw = fields.get('KT');
    if (kuRaw === undefined || ktRaw === undefined || kuRaw === '' || ktRaw === '') continue;
    const homeGoals = Number(kuRaw);
    const awayGoals = Number(ktRaw);
    if (!Number.isFinite(homeGoals) || !Number.isFinite(awayGoals)) continue;
    if (homeGoals < 0 || awayGoals < 0 || homeGoals > 20 || awayGoals > 20) continue;

    const ks = (fields.get('KS') || '').toLowerCase();
    const rowHome = cleanText((fields.get('FH') || fields.get('KJ') || '').replace(/^\*/, ''), 80);
    const rowAway = cleanText((fields.get('FK') || fields.get('KK') || '').replace(/^\*/, ''), 80);

    let isHome: boolean | null = null;
    if (ks === 'home') isHome = true;
    else if (ks === 'away') isHome = false;
    else if (rowHome && teamNamesLikelyMatch(rowHome, targetTeam)) isHome = true;
    else if (rowAway && teamNamesLikelyMatch(rowAway, targetTeam)) isHome = false;
    if (isHome === null) continue;

    const gf = isHome ? homeGoals : awayGoals;
    const ga = isHome ? awayGoals : homeGoals;
    // Recency weighting: most recent games carry slightly more weight
    const weight = sample < 5 ? 1.2 : 0.85;
    weightedScored += gf * weight;
    weightedConceded += ga * weight;
    totalWeight += weight;
    if (gf > ga) wins++;
    else if (gf === ga) draws++;
    else losses++;
    sample++;
  }

  return {
    sample,
    scored: totalWeight > 0 ? weightedScored / totalWeight : 1.25,
    conceded: totalWeight > 0 ? weightedConceded / totalWeight : 1.25,
    wins,
    draws,
    losses,
  };
}

function parseTeamHistoryFromFeed(
  rawText: string,
  homeTeam: string,
  awayTeam: string,
  fallbackMatch: FlashscoreRawMatch
): FlashscoreTeamHistoryLambdas {
  const baseline = computeBaselineLambdasForFlashscoreMatch(fallbackMatch);
  const kaParts = rawText.split('~KA÷');
  const totalSection =
    kaParts.find((part) => /^total\b/i.test(part.trim())) ||
    kaParts.find((part) => /^overall\b/i.test(part.trim())) ||
    '';

  if (!totalSection) {
    return {
      lambdaHome: baseline.lambdaHome,
      lambdaAway: baseline.lambdaAway,
      homeSample: 0,
      awaySample: 0,
      homeAvgScored: baseline.lambdaHome,
      homeAvgConceded: baseline.lambdaAway,
      awayAvgScored: baseline.lambdaAway,
      awayAvgConceded: baseline.lambdaHome,
      isRealHistory: false,
    };
  }

  const kbSections = totalSection.split('~KB÷').slice(1);
  // Under KA÷Total, Flashscore orders sections: Home last matches, Away last matches, H2H
  const homeSection = kbSections[0] || '';
  const awaySection = kbSections[1] || '';

  const homeForm = parseFlashscoreFormSection(homeSection, homeTeam, 10);
  const awayForm = parseFlashscoreFormSection(awaySection, awayTeam, 10);

  if (homeForm.sample < 3 && awayForm.sample < 3) {
    return {
      lambdaHome: baseline.lambdaHome,
      lambdaAway: baseline.lambdaAway,
      homeSample: homeForm.sample,
      awaySample: awayForm.sample,
      homeAvgScored: Number(homeForm.scored.toFixed(2)),
      homeAvgConceded: Number(homeForm.conceded.toFixed(2)),
      awayAvgScored: Number(awayForm.scored.toFixed(2)),
      awayAvgConceded: Number(awayForm.conceded.toFixed(2)),
      isRealHistory: false,
    };
  }

  // Empirical Bayes shrinkage toward neutral league baseline (1.35 / 1.15) to avoid noisy extremes
  const shrinkHome = homeForm.sample >= 3 ? homeForm.sample / (homeForm.sample + 4) : 0;
  const shrinkAway = awayForm.sample >= 3 ? awayForm.sample / (awayForm.sample + 4) : 0;

  const hAtk = 1.32 * (1 - shrinkHome) + homeForm.scored * shrinkHome;
  const hDef = 1.25 * (1 - shrinkHome) + homeForm.conceded * shrinkHome;
  const aAtk = 1.18 * (1 - shrinkAway) + awayForm.scored * shrinkAway;
  const aDef = 1.28 * (1 - shrinkAway) + awayForm.conceded * shrinkAway;

  // Apply mild home-field multiplier
  const rawLambdaHome = ((hAtk + aDef) / 2) * 1.07;
  const rawLambdaAway = ((aAtk + hDef) / 2) * 0.94;

  return {
    lambdaHome: Number(Math.max(0.55, Math.min(2.85, rawLambdaHome)).toFixed(2)),
    lambdaAway: Number(Math.max(0.45, Math.min(2.55, rawLambdaAway)).toFixed(2)),
    homeSample: homeForm.sample,
    awaySample: awayForm.sample,
    homeAvgScored: Number(homeForm.scored.toFixed(2)),
    homeAvgConceded: Number(homeForm.conceded.toFixed(2)),
    awayAvgScored: Number(awayForm.scored.toFixed(2)),
    awayAvgConceded: Number(awayForm.conceded.toFixed(2)),
    isRealHistory: true,
  };
}

export async function fetchFlashscoreTeamHistoryAndLambdas(
  match: FlashscoreRawMatch
): Promise<FlashscoreTeamHistoryLambdas> {
  const baseline = computeBaselineLambdasForFlashscoreMatch(match);
  if (!SAFE_EVENT_ID_RE.test(match.id)) {
    return {
      lambdaHome: baseline.lambdaHome,
      lambdaAway: baseline.lambdaAway,
      homeSample: 0,
      awaySample: 0,
      homeAvgScored: baseline.lambdaHome,
      homeAvgConceded: baseline.lambdaAway,
      awayAvgScored: baseline.lambdaAway,
      awayAvgConceded: baseline.lambdaHome,
      isRealHistory: false,
    };
  }

  const cached = historyCache.get(match.id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.stats;
  }

  const url = `${FLASHSCORE_BR_FEED_BASE}df_hh_1_${match.id}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FLASHSCORE_HISTORY_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': FLASHSCORE_USER_AGENT,
        'X-Fsign': FLASHSCORE_FSIGN,
        Referer: 'https://www.flashscore.com.br/',
        Accept: 'text/plain,*/*',
      },
    });
    if (!res.ok) {
      throw new Error('HTTP error');
    }
    const text = await res.text();
    if (!text || text.length < 40) {
      throw new Error('Empty history');
    }
    const stats = parseTeamHistoryFromFeed(text, match.homeTeam, match.awayTeam, match);
    historyCache.set(match.id, { stats, expiresAt: Date.now() + FLASHSCORE_HISTORY_TTL_MS });
    return stats;
  } catch {
    const fallback: FlashscoreTeamHistoryLambdas = {
      lambdaHome: baseline.lambdaHome,
      lambdaAway: baseline.lambdaAway,
      homeSample: 0,
      awaySample: 0,
      homeAvgScored: baseline.lambdaHome,
      homeAvgConceded: baseline.lambdaAway,
      awayAvgScored: baseline.lambdaAway,
      awayAvgConceded: baseline.lambdaHome,
      isRealHistory: false,
    };
    historyCache.set(match.id, { stats: fallback, expiresAt: Date.now() + 5 * 60 * 1000 });
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

interface FlashscoreCandidatePick {
  category: SuperTipMarketCategory;
  categoryLabel: string;
  marketLabel: string;
  probabilityPct: number;
  statHighlight: string;
  rationale: string;
}

function buildRationaleSuffix(stats: FlashscoreTeamHistoryLambdas): string {
  if (!stats.isRealHistory) {
    return 'Estimativa base via Flashscore.com.br (sem histórico recente completo).';
  }
  return `Histórico real Flashscore.com.br (${stats.homeSample}J mandante · média ${stats.homeAvgScored.toFixed(1)} pró / ${stats.homeAvgConceded.toFixed(1)} contra; ${stats.awaySample}J visitante · ${stats.awayAvgScored.toFixed(1)} pró / ${stats.awayAvgConceded.toFixed(1)} contra).`;
}

function buildCandidatePicksForMatch(
  match: FlashscoreRawMatch,
  stats: FlashscoreTeamHistoryLambdas
): {
  snap: ReturnType<typeof computePoissonMarketsFromLambdas>;
  picks: FlashscoreCandidatePick[];
} {
  const snap = computePoissonMarketsFromLambdas(stats.lambdaHome, stats.lambdaAway);
  const totalXg = stats.lambdaHome + stats.lambdaAway;
  const suffix = buildRationaleSuffix(stats);

  const picks: FlashscoreCandidatePick[] = [];

  // Result / double chance pick
  if (snap.homeWinPct >= snap.awayWinPct) {
    if (snap.homeWinPct >= 56) {
      picks.push({
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Vitória: ${match.homeTeam}`,
        probabilityPct: snap.homeWinPct,
        statHighlight: `xG ${stats.lambdaHome.toFixed(2)} x ${stats.lambdaAway.toFixed(2)}`,
        rationale: `${match.homeTeam} projeta vantagem como mandante. ${suffix}`,
      });
    } else {
      picks.push({
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Dupla chance: ${match.homeTeam} ou Empate`,
        probabilityPct: snap.homeDoubleChancePct,
        statHighlight: `Casa/Empate ${snap.homeDoubleChancePct}%`,
        rationale: `Maior proteção para o mandante em confronto equilibrado. ${suffix}`,
      });
    }
  } else {
    if (snap.awayWinPct >= 56) {
      picks.push({
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Vitória: ${match.awayTeam}`,
        probabilityPct: snap.awayWinPct,
        statHighlight: `xG ${stats.lambdaHome.toFixed(2)} x ${stats.lambdaAway.toFixed(2)}`,
        rationale: `${match.awayTeam} projeta superioridade mesmo fora de casa. ${suffix}`,
      });
    } else {
      picks.push({
        category: 'result',
        categoryLabel: 'Resultado',
        marketLabel: `Dupla chance: ${match.awayTeam} ou Empate`,
        probabilityPct: snap.awayDoubleChancePct,
        statHighlight: `Fora/Empate ${snap.awayDoubleChancePct}%`,
        rationale: `Proteção favorável ao visitante pela forma recente. ${suffix}`,
      });
    }
  }

  // Goals pick
  if (snap.over15Pct >= snap.under35Pct && snap.over15Pct >= 62) {
    picks.push({
      category: 'goals',
      categoryLabel: 'Gols',
      marketLabel: 'Mais de 1,5 gols',
      probabilityPct: snap.over15Pct,
      statHighlight: `Média esp. ${totalXg.toFixed(2)} gols`,
      rationale: `Projeção ofensiva combinada sustenta pelo menos 2 gols na partida. ${suffix}`,
    });
  } else {
    picks.push({
      category: 'goals',
      categoryLabel: 'Gols',
      marketLabel: 'Menos de 3,5 gols',
      probabilityPct: snap.under35Pct,
      statHighlight: `Média esp. ${totalXg.toFixed(2)} gols`,
      rationale: `Tendência de placar controlado com baixa projeção de goleada. ${suffix}`,
    });
  }

  // BTTS pick
  const bttsNoPct = Math.max(5, Math.min(95, 100 - snap.bttsPct));
  if (snap.bttsPct >= bttsNoPct) {
    picks.push({
      category: 'btts',
      categoryLabel: 'Ambas marcam',
      marketLabel: 'Ambas marcam: Sim',
      probabilityPct: snap.bttsPct,
      statHighlight: `Ambos ataques ativos`,
      rationale: `Histórico indica regularidade ofensiva e espaços defensivos nos dois lados. ${suffix}`,
    });
  } else {
    picks.push({
      category: 'btts',
      categoryLabel: 'Ambas marcam',
      marketLabel: 'Ambas marcam: Não',
      probabilityPct: bttsNoPct,
      statHighlight: `Prob. clean sheet ${Math.min(90, Math.round(bttsNoPct))}%`,
      rationale: `Ao menos uma equipe tem média ofensiva baixa no recorte recente. ${suffix}`,
    });
  }

  return { snap, picks };
}

function formatFairOdd(probabilityPct: number): number {
  const safe = Math.max(0.05, Math.min(0.98, probabilityPct / 100));
  return Number(Math.max(1.03, Math.min(20, 1 / safe)).toFixed(2));
}

function filterMatchesByDay(
  matches: FlashscoreRawMatch[],
  dayFilter: MultipleDayFilter,
  todayBrtIso: string,
  tomorrowBrtIso: string
): FlashscoreRawMatch[] {
  return matches.filter((m) => {
    const isLive = m.state === 'in';
    const evDay = BRT_DAY_FORMATTER.format(new Date(m.timestamp));
    if (dayFilter === 'today') return isLive || evDay === todayBrtIso;
    if (dayFilter === 'tomorrow') return !isLive && evDay === tomorrowBrtIso;
    return true;
  });
}

function sortFlashscoreTipCandidates(matches: FlashscoreRawMatch[]): FlashscoreRawMatch[] {
  return [...matches].sort((a, b) => {
    // Prefer pre-match games first so generated tips are actionable, then live
    if (a.state !== b.state) return a.state === 'pre' ? -1 : 1;
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.timestamp - b.timestamp;
  });
}

export async function buildMultipleTipViaFlashscore(
  leagueKey: string,
  legCount: number,
  dayFilter: MultipleDayFilter,
  kickoffWindow?: KickoffTimeWindow
): Promise<SerieAMultipleTip | null> {
  const now = Date.now();
  const todayBrtIso = BRT_DAY_FORMATTER.format(new Date(now));
  const tomorrowBrtIso = BRT_DAY_FORMATTER.format(new Date(now + 24 * 60 * 60 * 1000));

  const fetchToday = dayFilter !== 'tomorrow';
  const fetchTomorrow = dayFilter === 'tomorrow' || dayFilter === 'all';
  const [todayMatches, tomorrowMatches] = await Promise.all([
    fetchToday ? fetchFlashscoreFeedMatches(0) : Promise.resolve([]),
    fetchTomorrow ? fetchFlashscoreFeedMatches(1) : Promise.resolve([]),
  ]);

  const seenIds = new Set<string>();
  const allUnique: FlashscoreRawMatch[] = [];
  for (const m of [...todayMatches, ...tomorrowMatches]) {
    if (seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    allUnique.push(m);
  }

  let dayScoped = filterMatchesByDay(allUnique, dayFilter, todayBrtIso, tomorrowBrtIso);
  if (hasActiveKickoffTimeWindow(kickoffWindow)) {
    dayScoped = dayScoped.filter((m) =>
      isTimestampWithinTimeWindow(m.timestamp, kickoffWindow)
    );
  }
  if (dayScoped.length === 0) return null;

  const isGlobalKey =
    leagueKey === 'today' || leagueKey === 'tomorrow' || leagueKey === 'world';
  let usedLeagueFallback = false;
  if (!isGlobalKey) {
    const leagueMatches = dayScoped.filter((m) => m.leagueSlug === leagueKey);
    if (leagueMatches.length > 0) {
      dayScoped = leagueMatches;
    } else {
      usedLeagueFallback = true;
    }
  }

  const ordered = sortFlashscoreTipCandidates(dayScoped);
  const samplePool = ordered.slice(0, Math.min(ordered.length, Math.max(legCount + 4, 10)));

  const analyzed = await Promise.all(
    samplePool.map(async (match) => {
      const stats = await fetchFlashscoreTeamHistoryAndLambdas(match);
      const { picks } = buildCandidatePicksForMatch(match, stats);
      const bestPick = [...picks].sort((a, b) => b.probabilityPct - a.probabilityPct)[0];
      return { match, stats, bestPick };
    })
  );

  // Favor entries backed by real team history first, then highest safe probability
  analyzed.sort((a, b) => {
    if (a.stats.isRealHistory !== b.stats.isRealHistory) {
      return a.stats.isRealHistory ? -1 : 1;
    }
    if (a.match.tier !== b.match.tier) return a.match.tier - b.match.tier;
    return b.bestPick.probabilityPct - a.bestPick.probabilityPct;
  });

  const selected = analyzed.slice(0, legCount);
  if (selected.length === 0) return null;

  const legs: SerieAMultipleLeg[] = selected.map(({ match, stats, bestPick }) => ({
    eventId: `fs_${match.id}`,
    leagueSlug: match.leagueSlug,
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    homeShortCode: match.homeShortCode,
    awayShortCode: match.awayShortCode,
    homeLogoUrl: match.homeLogoUrl,
    awayLogoUrl: match.awayLogoUrl,
    homeColor: match.homeColor,
    awayColor: match.awayColor,
    competition: match.competition,
    dateLabel: formatFixtureDateLabel(match, todayBrtIso, tomorrowBrtIso),
    marketLabel: bestPick.marketLabel,
    probabilityPct: bestPick.probabilityPct,
    expectedGoalsHome: stats.lambdaHome,
    expectedGoalsAway: stats.lambdaAway,
    expectedCardsTotal: null,
    expectedCornersTotal: null,
    rationale: bestPick.rationale,
  }));

  const combinedProb = legs.reduce(
    (acc, leg) => acc * Math.max(0.05, Math.min(0.98, leg.probabilityPct / 100)),
    1
  );
  const combinedProbabilityPct = Number(Math.max(1, Math.min(99, combinedProb * 100)).toFixed(1));
  const fairOddEstimate = Number(
    Math.max(1.05, Math.min(250, 1 / Math.max(0.004, combinedProb))).toFixed(2)
  );

  const dayLabel =
    dayFilter === 'tomorrow'
      ? 'Jogos de Amanhã'
      : dayFilter === 'today'
        ? 'Jogos de Hoje'
        : 'Próximos Jogos';

  const competitionLabel =
    !isGlobalKey && !usedLeagueFallback
      ? `${legs[0].competition} · Flashscore.com.br`
      : `${dayLabel} · Flashscore.com.br`;

  return {
    leagueSlug: leagueKey,
    requestedCount: legCount,
    onlyToday: dayFilter === 'today',
    dayFilter,
    competition: competitionLabel,
    updatedAt: new Date().toISOString(),
    legs,
    combinedProbabilityPct,
    fairOddEstimate,
    sourceUrl: 'https://www.flashscore.com.br/',
  };
}

export async function buildSuperCombinedTipViaFlashscore(): Promise<SuperCombinedTip | null> {
  const now = Date.now();
  const todayBrtIso = BRT_DAY_FORMATTER.format(new Date(now));
  const tomorrowBrtIso = BRT_DAY_FORMATTER.format(new Date(now + 24 * 60 * 60 * 1000));

  const todayRaw = await fetchFlashscoreFeedMatches(0);
  let pool = filterMatchesByDay(todayRaw, 'today', todayBrtIso, tomorrowBrtIso);
  let isTodaySlate = pool.length > 0;

  if (pool.length < 3) {
    const tomorrowRaw = await fetchFlashscoreFeedMatches(1);
    const tomorrowScoped = filterMatchesByDay(
      tomorrowRaw,
      'tomorrow',
      todayBrtIso,
      tomorrowBrtIso
    );
    const seen = new Set(pool.map((m) => m.id));
    for (const m of tomorrowScoped) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        pool.push(m);
      }
    }
    if (todayRaw.length === 0) {
      isTodaySlate = false;
    }
  }

  if (pool.length === 0) return null;

  const ordered = sortFlashscoreTipCandidates(pool).slice(0, 10);
  const analyzed = await Promise.all(
    ordered.map(async (match) => {
      const stats = await fetchFlashscoreTeamHistoryAndLambdas(match);
      const { snap, picks } = buildCandidatePicksForMatch(match, stats);
      return { match, stats, snap, picks };
    })
  );

  // Prefer matches backed by real Flashscore historical form first
  analyzed.sort((a, b) => {
    if (a.stats.isRealHistory !== b.stats.isRealHistory) {
      return a.stats.isRealHistory ? -1 : 1;
    }
    if (a.match.tier !== b.match.tier) return a.match.tier - b.match.tier;
    const aBest = Math.max(...a.picks.map((p) => p.probabilityPct));
    const bBest = Math.max(...b.picks.map((p) => p.probabilityPct));
    return bBest - aBest;
  });

  // Build multiMatchLegs (up to 5 distinct games, rotating categories for balance)
  const targetCategories: SuperTipMarketCategory[] = ['result', 'goals', 'btts', 'goals', 'result'];
  const multiMatchLegs: SuperCombinedLeg[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < Math.min(5, analyzed.length); i++) {
    const entry = analyzed[i];
    if (usedIds.has(entry.match.id)) continue;
    usedIds.add(entry.match.id);

    const desiredCat = targetCategories[i % targetCategories.length];
    const picked =
      entry.picks.find((p) => p.category === desiredCat) ||
      [...entry.picks].sort((a, b) => b.probabilityPct - a.probabilityPct)[0];

    multiMatchLegs.push({
      eventId: `fs_${entry.match.id}`,
      leagueSlug: entry.match.leagueSlug,
      competition: entry.match.competition,
      dateLabel: formatFixtureDateLabel(entry.match, todayBrtIso, tomorrowBrtIso),
      kickoffIso: entry.match.timestamp
        ? new Date(entry.match.timestamp).toISOString()
        : undefined,
      homeTeam: entry.match.homeTeam,
      awayTeam: entry.match.awayTeam,
      homeShortCode: entry.match.homeShortCode,
      awayShortCode: entry.match.awayShortCode,
      homeLogoUrl: entry.match.homeLogoUrl,
      awayLogoUrl: entry.match.awayLogoUrl,
      homeColor: entry.match.homeColor,
      awayColor: entry.match.awayColor,
      marketLabel: picked.marketLabel,
      probabilityPct: picked.probabilityPct,
      expectedGoalsHome: entry.stats.lambdaHome,
      expectedGoalsAway: entry.stats.lambdaAway,
      expectedCardsTotal: null,
      expectedCornersTotal: null,
      rationale: picked.rationale,
      category: picked.category,
      categoryLabel: picked.categoryLabel,
      statHighlight: picked.statHighlight,
      fairOdd: formatFairOdd(picked.probabilityPct),
    });
  }

  const multiCombinedProb = multiMatchLegs.reduce(
    (acc, leg) => acc * Math.max(0.05, Math.min(0.98, leg.probabilityPct / 100)),
    1
  );
  const multiMatchCombinedPct = Number(
    Math.max(1, Math.min(99, multiCombinedProb * 100)).toFixed(1)
  );
  const multiMatchAvgPct =
    multiMatchLegs.length > 0
      ? Number(
          (
            multiMatchLegs.reduce((acc, leg) => acc + leg.probabilityPct, 0) /
            multiMatchLegs.length
          ).toFixed(1)
        )
      : 0;
  const multiMatchFairOdd = Number(
    Math.max(1.05, Math.min(250, 1 / Math.max(0.004, multiCombinedProb))).toFixed(2)
  );

  // Build sameGameCombos (up to 10 matches with up to 4 complementary picks)
  const sameGameCombos: SuperSameGameCombo[] = analyzed.slice(0, 10).map((entry) => {
    const kickoffIso = entry.match.timestamp
      ? new Date(entry.match.timestamp).toISOString()
      : undefined;
    const picks: SuperCombinedLeg[] = entry.picks.slice(0, 4).map((picked) => ({
      eventId: `fs_${entry.match.id}`,
      leagueSlug: entry.match.leagueSlug,
      competition: entry.match.competition,
      dateLabel: formatFixtureDateLabel(entry.match, todayBrtIso, tomorrowBrtIso),
      kickoffIso,
      homeTeam: entry.match.homeTeam,
      awayTeam: entry.match.awayTeam,
      homeShortCode: entry.match.homeShortCode,
      awayShortCode: entry.match.awayShortCode,
      homeLogoUrl: entry.match.homeLogoUrl,
      awayLogoUrl: entry.match.awayLogoUrl,
      homeColor: entry.match.homeColor,
      awayColor: entry.match.awayColor,
      marketLabel: picked.marketLabel,
      probabilityPct: picked.probabilityPct,
      expectedGoalsHome: entry.stats.lambdaHome,
      expectedGoalsAway: entry.stats.lambdaAway,
      expectedCardsTotal: null,
      expectedCornersTotal: null,
      rationale: picked.rationale,
      category: picked.category,
      categoryLabel: picked.categoryLabel,
      statHighlight: picked.statHighlight,
      fairOdd: formatFairOdd(picked.probabilityPct),
    }));

    // Mild correlation adjustment for same-game multi picks
    const rawCombined = picks.reduce(
      (acc, p) => acc * Math.max(0.05, Math.min(0.98, p.probabilityPct / 100)),
      1
    );
    const adjustedCombined = Math.max(0.02, Math.min(0.95, rawCombined * 1.04));
    const combinedProbabilityPct = Number((adjustedCombined * 100).toFixed(1));
    const avgLegProbabilityPct =
      picks.length > 0
        ? Number((picks.reduce((acc, p) => acc + p.probabilityPct, 0) / picks.length).toFixed(1))
        : 0;
    const fairOddEstimate = Number(Math.max(1.05, Math.min(120, 1 / adjustedCombined)).toFixed(2));

    const summary = entry.stats.isRealHistory
      ? `Combinada criada com histórico real do Flashscore.com.br (${entry.stats.homeSample}J mandante · ${entry.stats.awaySample}J visitante).`
      : `Combinada projetada a partir da grade do Flashscore.com.br.`;

    return {
      eventId: `fs_${entry.match.id}`,
      leagueSlug: entry.match.leagueSlug,
      competition: entry.match.competition,
      dateLabel: formatFixtureDateLabel(entry.match, todayBrtIso, tomorrowBrtIso),
      kickoffIso,
      homeTeam: entry.match.homeTeam,
      awayTeam: entry.match.awayTeam,
      homeShortCode: entry.match.homeShortCode,
      awayShortCode: entry.match.awayShortCode,
      homeLogoUrl: entry.match.homeLogoUrl,
      awayLogoUrl: entry.match.awayLogoUrl,
      homeColor: entry.match.homeColor,
      awayColor: entry.match.awayColor,
      expectedGoalsHome: entry.stats.lambdaHome,
      expectedGoalsAway: entry.stats.lambdaAway,
      expectedCardsTotal: null,
      expectedCornersTotal: null,
      homeWinPct: entry.snap.homeWinPct,
      drawPct: entry.snap.drawPct,
      awayWinPct: entry.snap.awayWinPct,
      picks,
      combinedProbabilityPct,
      avgLegProbabilityPct,
      fairOddEstimate,
      summary,
    };
  });

  if (multiMatchLegs.length === 0 && sameGameCombos.length === 0) {
    return null;
  }

  const extraComboPool: SuperCombinedLeg[] = analyzed.flatMap((entry) => {
    const kickoffIso = entry.match.timestamp
      ? new Date(entry.match.timestamp).toISOString()
      : undefined;
    return entry.picks.map((picked) => ({
      eventId: `fs_${entry.match.id}`,
      leagueSlug: entry.match.leagueSlug,
      competition: entry.match.competition,
      dateLabel: formatFixtureDateLabel(entry.match, todayBrtIso, tomorrowBrtIso),
      kickoffIso,
      homeTeam: entry.match.homeTeam,
      awayTeam: entry.match.awayTeam,
      homeShortCode: entry.match.homeShortCode,
      awayShortCode: entry.match.awayShortCode,
      homeLogoUrl: entry.match.homeLogoUrl,
      awayLogoUrl: entry.match.awayLogoUrl,
      homeColor: entry.match.homeColor,
      awayColor: entry.match.awayColor,
      marketLabel: picked.marketLabel,
      probabilityPct: picked.probabilityPct,
      expectedGoalsHome: entry.stats.lambdaHome,
      expectedGoalsAway: entry.stats.lambdaAway,
      expectedCardsTotal: null,
      expectedCornersTotal: null,
      rationale: picked.rationale,
      category: picked.category,
      categoryLabel: picked.categoryLabel,
      statHighlight: picked.statHighlight,
      fairOdd: formatFairOdd(picked.probabilityPct),
    }));
  });
  const multiComboCards = buildSuperMultiComboCards(
    multiMatchLegs,
    sameGameCombos,
    extraComboPool
  );

  return {
    updatedAt: new Date().toISOString(),
    scopeLabel: isTodaySlate
      ? 'Jogos de hoje · Flashscore.com.br'
      : 'Próximos jogos · Flashscore.com.br',
    isTodaySlate,
    multiMatchLegs,
    multiMatchCombinedPct,
    multiMatchAvgPct,
    multiMatchFairOdd,
    multiComboCards,
    sameGameCombos,
    sourceUrl: 'https://www.flashscore.com.br/',
  };
}

// ---------------------------------------------------------------------------
// Flashscore.com.br live / final / cancelled result verification (-3..+1 days)
// ---------------------------------------------------------------------------

type FlashscoreDayOffset = -3 | -2 | -1 | 0 | 1;

interface FlashscoreStatusMatch {
  id: string;
  timestamp: number;
  state: MatchLiveState;
  completed: boolean;
  clock?: string;
  statusDetail: string;
  country: string;
  competition: string;
  leagueSlug: string;
  homeTeam: string;
  awayTeam: string;
  homeShortCode: string;
  awayShortCode: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  homeColor: string;
  awayColor: string;
  homeGoals?: number;
  awayGoals?: number;
}

const statusFeedCache = new Map<
  FlashscoreDayOffset,
  { matches: FlashscoreStatusMatch[]; expiresAt: number }
>();

function parseFlashscoreAllStatesFeed(
  rawText: string,
  nowMs: number
): FlashscoreStatusMatch[] {
  const chunks = rawText.split('~');
  const nowSec = Math.floor(nowMs / 1000);
  const out: FlashscoreStatusMatch[] = [];

  let currentCountry = '';
  let currentSlug = 'fs.int';
  let currentCompetition = 'Futebol Internacional';

  for (const chunk of chunks) {
    if (!chunk) continue;
    if (chunk.startsWith('ZA÷')) {
      let za = '';
      let zy = '';
      let zl = '';
      for (const field of chunk.split('¬')) {
        const sep = field.indexOf('÷');
        if (sep <= 0) continue;
        const key = field.slice(0, sep);
        const val = field.slice(sep + 1);
        if (key === 'ZA') za = cleanText(val, 100);
        else if (key === 'ZY') zy = cleanText(val, 60);
        else if (key === 'ZL') zl = cleanText(val, 160);
      }
      currentCountry = zy;
      const mapped = mapFlashscoreLeagueSlug(zy, za, zl);
      currentSlug = mapped.slug;
      currentCompetition = mapped.competition;
      continue;
    }

    if (!chunk.startsWith('AA÷')) continue;
    const map = new Map<string, string>();
    for (const field of chunk.split('¬')) {
      const sep = field.indexOf('÷');
      if (sep <= 0) continue;
      map.set(field.slice(0, sep), field.slice(sep + 1));
    }

    const id = cleanText(map.get('AA'), 32);
    if (!id || !SAFE_EVENT_ID_RE.test(id)) continue;

    const ab = map.get('AB') || '';
    const ac = map.get('AC') || '';
    const adNum = Number(map.get('AD'));
    if (!Number.isFinite(adNum) || adNum <= 0) continue;
    const timestamp = adNum * 1000;

    const homeTeam = cleanText(map.get('AE') || map.get('CX') || map.get('FH'), 80);
    const awayTeam = cleanText(map.get('AF') || map.get('FK'), 80);
    if (!homeTeam || !awayTeam) continue;

    const isCancelled = CANCELLED_AC_CODES.has(ac);
    const state: MatchLiveState = isCancelled
      ? 'cancelled'
      : ab === '3'
        ? 'post'
        : ab === '2'
          ? 'in'
          : 'pre';
    const completed = state === 'post';

    const agRaw = map.get('AG');
    const ahRaw = map.get('AH');
    const parsedHome =
      agRaw !== undefined && agRaw !== '' && Number.isFinite(Number(agRaw))
        ? Math.max(0, Math.floor(Number(agRaw)))
        : undefined;
    const parsedAway =
      ahRaw !== undefined && ahRaw !== '' && Number.isFinite(Number(ahRaw))
        ? Math.max(0, Math.floor(Number(ahRaw)))
        : undefined;

    let clock: string | undefined;
    let statusDetail = 'Agendado';
    if (isCancelled) {
      clock = 'CANC';
      statusDetail =
        ac === '4' || ac === '43'
          ? 'Cancelada (Adiado)'
          : ac === '7' || ac === '36' || ac === '8' || ac === '37'
            ? 'Cancelada (Interrompido)'
            : 'Partida cancelada';
    } else if (state === 'post') {
      clock = 'FIM';
      statusDetail =
        ac === '10'
          ? 'Final (Prorr.)'
          : ac === '11'
            ? 'Final (Pên.)'
            : 'Finalizado';
    } else if (state === 'in') {
      const aoRaw = Number(map.get('AO'));
      const periodStartTs = Number.isFinite(aoRaw) && aoRaw > 0 ? aoRaw : null;
      const liveInfo = resolveLiveClock(ac, periodStartTs, nowSec);
      clock = liveInfo.clock;
      statusDetail = liveInfo.statusDetail;
    }

    out.push({
      id,
      timestamp,
      state,
      completed,
      clock,
      statusDetail,
      country: currentCountry,
      competition: currentCompetition,
      leagueSlug: currentSlug,
      homeTeam,
      awayTeam,
      homeShortCode: cleanText(map.get('WM') || homeTeam, 3).toUpperCase() || 'MAN',
      awayShortCode: cleanText(map.get('WN') || awayTeam, 3).toUpperCase() || 'VIS',
      homeLogoUrl: sanitizeLogoUrl(map.get('OA')),
      awayLogoUrl: sanitizeLogoUrl(map.get('OB')),
      homeColor: pickColorFromName(homeTeam, 0),
      awayColor: pickColorFromName(awayTeam, 3),
      homeGoals: !isCancelled && (state === 'in' || state === 'post') ? parsedHome : undefined,
      awayGoals: !isCancelled && (state === 'in' || state === 'post') ? parsedAway : undefined,
    });
  }

  return out;
}

async function fetchFlashscoreStatusFeed(
  dayOffset: FlashscoreDayOffset,
  forceRefresh = false
): Promise<FlashscoreStatusMatch[]> {
  const cached = statusFeedCache.get(dayOffset);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.matches;
  }

  const sources = [
    {
      url: `${FLASHSCORE_BR_FEED_BASE}f_1_${dayOffset}_-3_pt-br_1`,
      referer: 'https://www.flashscore.com.br/',
    },
    {
      url: `${FLASHSCORE_EN_FEED_BASE}f_1_${dayOffset}_-3_en_1`,
      referer: 'https://www.flashscore.com/',
    },
  ];

  for (const source of sources) {
    const text = await fetchFeedTextFromSource(source.url, source.referer);
    if (!text) continue;
    const matches = parseFlashscoreAllStatesFeed(text, Date.now());
    if (matches.length > 0) {
      const ttl = dayOffset === 0 ? 30 * 1000 : 10 * 60 * 1000;
      statusFeedCache.set(dayOffset, { matches, expiresAt: Date.now() + ttl });
      return matches;
    }
  }

  return [];
}

function findMatchingFlashscoreStatusEvent(
  item: { eventId?: string; homeTeam: string; awayTeam: string },
  pool: FlashscoreStatusMatch[]
): { match: FlashscoreStatusMatch; swapped: boolean } | null {
  const rawEv = String(item.eventId || '').trim();
  const fsId = rawEv.startsWith('fs_') ? rawEv.slice(3) : '';
  if (fsId && SAFE_EVENT_ID_RE.test(fsId)) {
    const exact = pool.find((m) => m.id === fsId);
    if (exact) return { match: exact, swapped: false };
  }

  for (const candidate of pool) {
    if (
      teamNamesLikelyMatch(item.homeTeam, candidate.homeTeam) &&
      teamNamesLikelyMatch(item.awayTeam, candidate.awayTeam)
    ) {
      return { match: candidate, swapped: false };
    }
  }

  for (const candidate of pool) {
    if (
      teamNamesLikelyMatch(item.homeTeam, candidate.awayTeam) &&
      teamNamesLikelyMatch(item.awayTeam, candidate.homeTeam)
    ) {
      return { match: candidate, swapped: true };
    }
  }

  return null;
}

export async function fetchFlashscoreResultsForItems(
  items: LiveScoreQueryItem[],
  evaluateMarket: (
    marketLabel: string,
    homeTeam: string,
    awayTeam: string,
    homeGoals: number,
    awayGoals: number
  ) => MultipleLegStatus,
  forceRefresh = false
): Promise<Map<string, LiveScoreMatchResult>> {
  const out = new Map<string, LiveScoreMatchResult>();
  if (!Array.isArray(items) || items.length === 0) return out;

  const nowIso = new Date().toISOString();
  // Fetch recent & current slates in parallel (today, yesterday, -2 days, tomorrow)
  const offsets: FlashscoreDayOffset[] = [0, -1, -2, -3, 1];
  const feeds = await Promise.all(
    offsets.map((offset) => fetchFlashscoreStatusFeed(offset, forceRefresh && offset === 0))
  );

  const seenIds = new Set<string>();
  const pool: FlashscoreStatusMatch[] = [];
  for (const list of feeds) {
    for (const m of list) {
      if (seenIds.has(m.id)) continue;
      seenIds.add(m.id);
      pool.push(m);
    }
  }

  if (pool.length === 0) return out;

  for (const item of items) {
    const found = findMatchingFlashscoreStatusEvent(item, pool);
    if (!found) continue;

    const { match, swapped } = found;
    const isCancelled = match.state === 'cancelled';
    const homeGoals = swapped ? match.awayGoals : match.homeGoals;
    const awayGoals = swapped ? match.homeGoals : match.awayGoals;
    const hasScore =
      !isCancelled &&
      (match.state === 'in' || match.state === 'post') &&
      typeof homeGoals === 'number' &&
      typeof awayGoals === 'number';

    const marketStatus: MultipleLegStatus | undefined = isCancelled
      ? item.marketLabel
        ? 'cancelled'
        : undefined
      : item.marketLabel && match.completed && hasScore
        ? evaluateMarket(
            item.marketLabel,
            item.homeTeam,
            item.awayTeam,
            homeGoals!,
            awayGoals!
          )
        : undefined;

    out.set(item.key, {
      key: item.key,
      found: true,
      state: match.state,
      completed: match.completed,
      homeGoals: hasScore ? homeGoals : undefined,
      awayGoals: hasScore ? awayGoals : undefined,
      clock: match.clock,
      statusDetail: match.statusDetail,
      eventId: `fs_${match.id}`,
      leagueSlug: match.leagueSlug !== 'fs.int' ? match.leagueSlug : item.leagueSlug,
      sourceLabel: 'Flashscore.com.br',
      marketStatus,
      updatedAt: nowIso,
    });
  }

  return out;
}

export async function enrichParsedBetLegsViaFlashscore(
  legs: ParsedBetSlipLeg[]
): Promise<ParsedBetSlipLeg[]> {
  if (!Array.isArray(legs) || legs.length === 0) return legs;
  const needsEnrichment = legs.some((l) => !l.homeLogoUrl || !l.awayLogoUrl || !l.leagueSlug);
  if (!needsEnrichment) return legs;

  const offsets: FlashscoreDayOffset[] = [0, -1, -2, 1];
  const feeds = await Promise.all(
    offsets.map((offset) => fetchFlashscoreStatusFeed(offset, false))
  );
  const pool: FlashscoreStatusMatch[] = [];
  const seen = new Set<string>();
  for (const list of feeds) {
    for (const m of list) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      pool.push(m);
    }
  }
  if (pool.length === 0) return legs;

  return legs.map((leg) => {
    const matched = findMatchingFlashscoreStatusEvent(
      { homeTeam: leg.homeTeam, awayTeam: leg.awayTeam },
      pool
    );
    if (!matched) return leg;
    const { match, swapped } = matched;
    const homeLogo = swapped ? match.awayLogoUrl : match.homeLogoUrl;
    const awayLogo = swapped ? match.homeLogoUrl : match.awayLogoUrl;
    const homeCode = swapped ? match.awayShortCode : match.homeShortCode;
    const awayCode = swapped ? match.homeShortCode : match.awayShortCode;
    const homeColor = swapped ? match.awayColor : match.homeColor;
    const awayColor = swapped ? match.homeColor : match.awayColor;

    return {
      ...leg,
      homeShortCode: leg.homeLogoUrl ? leg.homeShortCode : homeCode || leg.homeShortCode,
      awayShortCode: leg.awayLogoUrl ? leg.awayShortCode : awayCode || leg.awayShortCode,
      homeLogoUrl: leg.homeLogoUrl || homeLogo,
      awayLogoUrl: leg.awayLogoUrl || awayLogo,
      homeColor: leg.homeColor || homeColor,
      awayColor: leg.awayColor || awayColor,
      leagueSlug:
        leg.leagueSlug || (match.leagueSlug !== 'fs.int' ? match.leagueSlug : undefined),
      competition:
        leg.competition && leg.competition.toLowerCase() !== 'futebol'
          ? leg.competition
          : match.competition,
    };
  });
}
