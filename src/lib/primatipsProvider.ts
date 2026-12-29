import type {
  MultipleDayFilter,
  SerieAMultipleLeg,
  SerieAMultipleTip,
} from '../types/football.js';
import {
  hasActiveKickoffTimeWindow,
  isTimestampWithinTimeWindow,
  type KickoffTimeWindow,
} from './kickoffTimeFilter.js';

const PRIMATIPS_BASE_URL = 'https://primatips.com';
const PRIMATIPS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const PRIMATIPS_TIMEOUT_MS = 7000;
const PRIMATIPS_TODAY_TTL_MS = 5 * 60 * 1000;
const PRIMATIPS_FUTURE_TTL_MS = 15 * 60 * 1000;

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

const TEAM_PALETTE = [
  '#0F766E',
  '#1D4ED8',
  '#B45309',
  '#7C3AED',
  '#BE123C',
  '#0369A1',
  '#15803D',
  '#4338CA',
];

const COUNTRY_PT_BR: Record<string, string> = {
  albania: 'Albânia',
  algeria: 'Argélia',
  argentina: 'Argentina',
  armenia: 'Armênia',
  australia: 'Austrália',
  austria: 'Áustria',
  azerbaijan: 'Azerbaijão',
  bahrain: 'Bahrein',
  belgium: 'Bélgica',
  bolivia: 'Bolívia',
  brazil: 'Brasil',
  bulgaria: 'Bulgária',
  chile: 'Chile',
  china: 'China',
  colombia: 'Colômbia',
  croatia: 'Croácia',
  cyprus: 'Chipre',
  czechia: 'Tchéquia',
  'czech republic': 'República Tcheca',
  denmark: 'Dinamarca',
  ecuador: 'Equador',
  egypt: 'Egito',
  england: 'Inglaterra',
  europe: 'Europa',
  finland: 'Finlândia',
  france: 'França',
  germany: 'Alemanha',
  greece: 'Grécia',
  hungary: 'Hungria',
  iceland: 'Islândia',
  india: 'Índia',
  indonesia: 'Indonésia',
  iran: 'Irã',
  iraq: 'Iraque',
  ireland: 'Irlanda',
  israel: 'Israel',
  italy: 'Itália',
  japan: 'Japão',
  jordan: 'Jordânia',
  kuwait: 'Kuwait',
  mexico: 'México',
  morocco: 'Marrocos',
  netherlands: 'Holanda',
  nigeria: 'Nigéria',
  'northern ireland': 'Irlanda do Norte',
  norway: 'Noruega',
  oman: 'Omã',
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
  'south korea': 'Coreia do Sul',
  spain: 'Espanha',
  sweden: 'Suécia',
  switzerland: 'Suíça',
  thailand: 'Tailândia',
  tunisia: 'Tunísia',
  turkey: 'Turquia',
  turkiye: 'Turquia',
  ukraine: 'Ucrânia',
  uae: 'Emirados Árabes',
  'united arab emirates': 'Emirados Árabes',
  uruguay: 'Uruguai',
  usa: 'EUA',
  venezuela: 'Venezuela',
  wales: 'País de Gales',
};

interface PrimaTipsMatch {
  id: string;
  tipPath: string;
  timestamp: number;
  countryRaw: string;
  leagueRaw: string;
  leagueSlug: string;
  competitionLabel: string;
  homeTeam: string;
  awayTeam: string;
  homeShortCode: string;
  awayShortCode: string;
  homeColor: string;
  awayColor: string;
  probHome: number;
  probDraw: number;
  probAway: number;
  oddHome: number | null;
  oddDraw: number | null;
  oddAway: number | null;
  tipCode: string;
  tipOdd: number | null;
  isFinished: boolean;
  tier: number;
}

const dayCache = new Map<string, { matches: PrimaTipsMatch[]; expiresAt: number }>();

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function pickColorFromName(name: string, offset = 0): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TEAM_PALETTE[(hash + offset) % TEAM_PALETTE.length];
}

function makeShortCode(name: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return (cleaned.slice(0, 3) || 'TIM').padEnd(3, 'X').slice(0, 3);
}

function inferLeagueSlugAndTier(
  countryRaw: string,
  leagueRaw: string,
  codeRaw: string
): { leagueSlug: string; tier: number } {
  const c = countryRaw.toLowerCase().trim();
  const l = leagueRaw.toLowerCase().trim();
  const code = codeRaw.toLowerCase().trim();

  if (l.includes('champions league') && (c.includes('europe') || c.includes('uefa'))) {
    return { leagueSlug: 'uefa.champions', tier: 1 };
  }
  if (l.includes('europa league')) return { leagueSlug: 'uefa.europa', tier: 1 };
  if (l.includes('conference league')) return { leagueSlug: 'uefa.europa.conf', tier: 2 };
  if (l.includes('nations league')) return { leagueSlug: 'uefa.nations', tier: 1 };
  if (l.includes('libertadores')) return { leagueSlug: 'conmebol.libertadores', tier: 1 };
  if (l.includes('sudamericana') || l.includes('sul-americana')) {
    return { leagueSlug: 'conmebol.sudamericana', tier: 2 };
  }
  if (l.includes('afc champions')) return { leagueSlug: 'afc.champions', tier: 2 };

  if (c === 'brazil') {
    if (l.includes('serie a') || code === 'bra1') return { leagueSlug: 'bra.1', tier: 1 };
    if (l.includes('serie b') || code === 'bra2') return { leagueSlug: 'bra.2', tier: 2 };
    if (l.includes('serie c') || code === 'bra3') return { leagueSlug: 'bra.3', tier: 3 };
    if (l.includes('copa do brasil')) return { leagueSlug: 'bra.copa_do_brazil', tier: 1 };
    if (l.includes('paulista')) return { leagueSlug: 'bra.camp.paulista', tier: 2 };
    if (l.includes('carioca')) return { leagueSlug: 'bra.camp.carioca', tier: 2 };
    if (l.includes('mineiro')) return { leagueSlug: 'bra.camp.mineiro', tier: 2 };
    if (l.includes('gaucho')) return { leagueSlug: 'bra.camp.gaucho', tier: 2 };
    if (l.includes('nordeste')) return { leagueSlug: 'bra.copa_do_nordeste', tier: 2 };
  }
  if (c === 'england') {
    if (l.includes('premier') || code === 'eng1') return { leagueSlug: 'eng.1', tier: 1 };
    if (l.includes('championship') || code === 'eng2') return { leagueSlug: 'eng.2', tier: 2 };
  }
  if (c === 'spain' && (l.includes('la liga') || l.includes('primera') || code === 'esp1')) {
    return { leagueSlug: 'esp.1', tier: 1 };
  }
  if (c === 'italy' && (l.includes('serie a') || code === 'ita1')) {
    return { leagueSlug: 'ita.1', tier: 1 };
  }
  if (c === 'germany' && (l.includes('bundesliga') || code === 'ger1')) {
    return { leagueSlug: 'ger.1', tier: 1 };
  }
  if (c === 'france' && (l.includes('ligue 1') || code === 'fra1')) {
    return { leagueSlug: 'fra.1', tier: 1 };
  }
  if (c === 'portugal' && (l.includes('primeira') || l.includes('liga portugal') && !l.includes('2') || code === 'por1')) {
    return { leagueSlug: 'por.1', tier: 1 };
  }
  if (c === 'netherlands' && (l.includes('eredivisie') || code === 'ned1')) {
    return { leagueSlug: 'ned.1', tier: 1 };
  }
  if (c === 'belgium' && (l.includes('pro league') || l.includes('first') || code === 'bel1')) {
    return { leagueSlug: 'bel.1', tier: 2 };
  }
  if ((c === 'turkey' || c === 'turkiye') && (l.includes('super') || code === 'tur1')) {
    return { leagueSlug: 'tur.1', tier: 2 };
  }
  if (c === 'scotland' && (l.includes('premier') || code === 'sco1')) {
    return { leagueSlug: 'sco.1', tier: 2 };
  }
  if (c === 'argentina' && (l.includes('liga profesional') || l.includes('primera') || code === 'arg1')) {
    return { leagueSlug: 'arg.1', tier: 2 };
  }
  if (c === 'mexico' && (l.includes('liga mx') || code === 'mex1')) {
    return { leagueSlug: 'mex.1', tier: 2 };
  }
  if (c === 'colombia' && (l.includes('primera a') || code === 'col1')) {
    return { leagueSlug: 'col.1', tier: 2 };
  }
  if (c === 'uruguay' && (l.includes('primera') || code === 'uru1')) {
    return { leagueSlug: 'uru.1', tier: 2 };
  }
  if (c === 'chile' && (l.includes('primera') || code === 'chi1')) {
    return { leagueSlug: 'chi.1', tier: 2 };
  }
  if (c === 'usa' && (l.includes('mls') || code === 'usa1')) {
    return { leagueSlug: 'usa.1', tier: 2 };
  }
  if (c === 'saudi arabia' && (l.includes('pro league') || code === 'sau1' || code === 'ksa1')) {
    return { leagueSlug: 'ksa.1', tier: 2 };
  }
  if (c === 'japan' && (l.includes('j1') || l.includes('j-league') || code === 'jpn1')) {
    return { leagueSlug: 'jpn.1', tier: 2 };
  }
  if (c === 'australia' && (l.includes('a-league') || code === 'aus1')) {
    return { leagueSlug: 'aus.1', tier: 2 };
  }

  const tier = code.endsWith('1') ? 3 : 4;
  return { leagueSlug: 'world', tier };
}

function parseUtcDateIsoWithOffset(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parsePrimatipsHtml(html: string, utcDateIso: string): PrimaTipsMatch[] {
  const out: PrimaTipsMatch[] = [];
  const [yStr, mStr, dStr] = utcDateIso.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return out;
  }

  const anchorRegex = /<a id="g_(\d+)" href="([^"]+)" class="game">([\s\S]*?)<\/a\s*>/g;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(html)) !== null) {
    const id = match[1];
    const tipPath = match[2];
    const body = match[3];

    if (!tipPath.startsWith('/tip/')) continue;

    const timeMatch = body.match(/<span class="tm">(\d{1,2}):(\d{2})<\/span\s*>/);
    if (!timeMatch) continue;
    const hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    if (hour > 23 || minute > 59) continue;

    // Verified on primatips.com HTML: var SERVER_TIMEZONE = "Etc/GMT+0"
    const timestamp = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

    const names = [...body.matchAll(/<span class="nm">([\s\S]*?)<\/span\s*>/g)].map((m) =>
      decodeHtmlEntities(m[1])
    );
    if (names.length < 2) continue;
    const homeTeam = names[0];
    const awayTeam = names[1];
    if (!homeTeam || !awayTeam) continue;

    const titleMatch = body.match(/<span class="fl">[\s\S]*?title="([^"]*)"/);
    const rawTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
    const [countryRaw = '', leagueRaw = ''] = rawTitle.split(/\s*-\s*/, 2);

    const cnMatch = body.match(/<span class="cn">([^<]+)<\/span\s*>/);
    const codeRaw = cnMatch ? decodeHtmlEntities(cnMatch[1]) : '';

    const countryPt =
      COUNTRY_PT_BR[countryRaw.toLowerCase().trim()] || countryRaw.trim();
    const competitionLabel =
      countryPt && leagueRaw.trim()
        ? `${countryPt} · ${leagueRaw.trim()}`
        : leagueRaw.trim() || countryPt || codeRaw || 'Futebol Mundial';

    const { leagueSlug, tier } = inferLeagueSlugAndTier(countryRaw, leagueRaw, codeRaw);

    const tMatches = [...body.matchAll(/<span class="t">(\d+)<\/span\s*>/g)].map((m) =>
      Number(m[1])
    );
    if (tMatches.length < 3) continue;
    const probHome = tMatches[0];
    const probDraw = tMatches[1];
    const probAway = tMatches[2];

    const oMatches = [...body.matchAll(/<span class="o">([0-9.]+)<\/span\s*>/g)].map((m) => {
      const n = Number(m[1]);
      return Number.isFinite(n) && n >= 1.01 ? n : null;
    });

    const tipCodeMatch = body.match(/<span class="tip">([^<]+)<\/span\s*>/);
    const tipCode = tipCodeMatch ? tipCodeMatch[1].trim().toUpperCase() : '';
    if (!tipCode) continue;

    const tipOddMatch = body.match(/<span class="odd">([0-9.]+)<\/span\s*>/);
    const tipOddParsed = tipOddMatch ? Number(tipOddMatch[1]) : NaN;
    const tipOdd =
      Number.isFinite(tipOddParsed) && tipOddParsed >= 1.01 ? tipOddParsed : null;

    const isFinished =
      body.includes('class="res rsl"') ||
      /<span class="r">\d+<\/span\s*>/.test(body);

    out.push({
      id,
      tipPath,
      timestamp,
      countryRaw: countryRaw.trim(),
      leagueRaw: leagueRaw.trim(),
      leagueSlug,
      competitionLabel,
      homeTeam,
      awayTeam,
      homeShortCode: makeShortCode(homeTeam),
      awayShortCode: makeShortCode(awayTeam),
      homeColor: pickColorFromName(homeTeam, 0),
      awayColor: pickColorFromName(awayTeam, 3),
      probHome,
      probDraw,
      probAway,
      oddHome: oMatches[0] ?? null,
      oddDraw: oMatches[1] ?? null,
      oddAway: oMatches[2] ?? null,
      tipCode,
      tipOdd,
      isFinished,
      tier,
    });
  }

  return out;
}

async function fetchPrimatipsDay(offsetDays: number): Promise<PrimaTipsMatch[]> {
  const utcDateIso = parseUtcDateIsoWithOffset(offsetDays);
  const cached = dayCache.get(utcDateIso);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.matches;
  }

  const url =
    offsetDays === 0
      ? `${PRIMATIPS_BASE_URL}/tips`
      : `${PRIMATIPS_BASE_URL}/tips/${utcDateIso}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PRIMATIPS_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': PRIMATIPS_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,pt-BR;q=0.8',
      },
    });
    if (!res.ok) return [];
    const html = await res.text();
    const matches = parsePrimatipsHtml(html, utcDateIso);
    const ttl = offsetDays === 0 ? PRIMATIPS_TODAY_TTL_MS : PRIMATIPS_FUTURE_TTL_MS;
    dayCache.set(utcDateIso, { matches, expiresAt: Date.now() + ttl });
    return matches;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function buildTipPickFromPrimatips(m: PrimaTipsMatch): {
  marketLabel: string;
  probabilityPct: number;
  rationale: string;
} {
  const clampProb = (p: number) => Math.max(15, Math.min(95, Math.round(p)));
  const oddsText = m.tipOdd ? ` (odd ${m.tipOdd.toFixed(2)})` : '';

  switch (m.tipCode) {
    case '1': {
      const p = clampProb(m.probHome);
      return {
        marketLabel: `Vitória ${m.homeTeam}`,
        probabilityPct: p,
        rationale: `Projeção primatips.com: ${p}% para vitória do mandante${oddsText}.`,
      };
    }
    case 'X': {
      const p = clampProb(m.probDraw);
      return {
        marketLabel: 'Empate',
        probabilityPct: p,
        rationale: `Projeção primatips.com: ${p}% para empate${oddsText}.`,
      };
    }
    case '2': {
      const p = clampProb(m.probAway);
      return {
        marketLabel: `Vitória ${m.awayTeam}`,
        probabilityPct: p,
        rationale: `Projeção primatips.com: ${p}% para vitória do visitante${oddsText}.`,
      };
    }
    case '1X': {
      const p = clampProb(m.probHome + m.probDraw);
      return {
        marketLabel: `${m.homeTeam} ou empate (1X)`,
        probabilityPct: p,
        rationale: `Dupla chance primatips.com: ${p}% (${m.probHome}% casa / ${m.probDraw}% empate)${oddsText}.`,
      };
    }
    case 'X2': {
      const p = clampProb(m.probDraw + m.probAway);
      return {
        marketLabel: `${m.awayTeam} ou empate (X2)`,
        probabilityPct: p,
        rationale: `Dupla chance primatips.com: ${p}% (${m.probDraw}% empate / ${m.probAway}% fora)${oddsText}.`,
      };
    }
    case '12': {
      const p = clampProb(m.probHome + m.probAway);
      return {
        marketLabel: `${m.homeTeam} ou ${m.awayTeam} (12)`,
        probabilityPct: p,
        rationale: `Dupla chance primatips.com: ${p}% sem empate (${m.probHome}% / ${m.probAway}%)${oddsText}.`,
      };
    }
    default: {
      // Fallback to highest 1X2/DC side derived strictly from real probabilities
      const dc1x = m.probHome + m.probDraw;
      const dcx2 = m.probDraw + m.probAway;
      if (dc1x >= dcx2) {
        const p = clampProb(dc1x);
        return {
          marketLabel: `${m.homeTeam} ou empate (1X)`,
          probabilityPct: p,
          rationale: `Projeção primatips.com: ${p}% para mandante não perder.`,
        };
      }
      const p = clampProb(dcx2);
      return {
        marketLabel: `${m.awayTeam} ou empate (X2)`,
        probabilityPct: p,
        rationale: `Projeção primatips.com: ${p}% para visitante não perder.`,
      };
    }
  }
}

function estimateExpectedGoals(m: PrimaTipsMatch): { home: number; away: number } {
  const totalBase = m.probDraw >= 36 ? 2.15 : m.probDraw <= 24 ? 2.85 : 2.5;
  const homeShare = Math.max(0.2, Math.min(0.8, (m.probHome + m.probDraw * 0.45) / 100));
  const lambdaHome = Number((totalBase * homeShare).toFixed(2));
  const lambdaAway = Number((totalBase * (1 - homeShare)).toFixed(2));
  return { home: lambdaHome, away: lambdaAway };
}

function formatDateLabelBrt(
  timestamp: number,
  todayBrtIso: string,
  tomorrowBrtIso: string
): string {
  const d = new Date(timestamp);
  const dayIso = BRT_DAY_FORMATTER.format(d);
  const timeStr = BRT_TIME_FORMATTER.format(d);
  if (dayIso === todayBrtIso) return `Hoje · ${timeStr}`;
  if (dayIso === tomorrowBrtIso) return `Amanhã · ${timeStr}`;
  return BRT_SHORT_DATE_TIME_FORMATTER.format(d).replace(',', ' ·');
}

export async function buildMultipleTipViaPrimatips(
  leagueKey: string,
  legCount: number,
  dayFilter: MultipleDayFilter,
  kickoffWindow?: KickoffTimeWindow
): Promise<SerieAMultipleTip | null> {
  const now = Date.now();
  const minKickoffTs = now - 10 * 60 * 1000;
  const todayBrtIso = BRT_DAY_FORMATTER.format(new Date(now));
  const tomorrowBrtIso = BRT_DAY_FORMATTER.format(new Date(now + 24 * 60 * 60 * 1000));

  // Fetch adjacent UTC day pages so late-night BRT games (UTC next day) are never missed
  const offsetsToFetch = dayFilter === 'tomorrow' ? [1, 2] : [0, 1];
  const batches = await Promise.all(offsetsToFetch.map((o) => fetchPrimatipsDay(o)));

  const seenIds = new Set<string>();
  const unique: PrimaTipsMatch[] = [];
  for (const batch of batches) {
    for (const m of batch) {
      if (seenIds.has(m.id)) continue;
      seenIds.add(m.id);
      if (m.isFinished || m.timestamp < minKickoffTs) continue;
      unique.push(m);
    }
  }

  let dayScoped = unique.filter((m) => {
    const dayIso = BRT_DAY_FORMATTER.format(new Date(m.timestamp));
    if (dayFilter === 'today') return dayIso === todayBrtIso;
    if (dayFilter === 'tomorrow') return dayIso === tomorrowBrtIso;
    return dayIso >= todayBrtIso;
  });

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

  const scored = dayScoped
    .map((match) => {
      const pick = buildTipPickFromPrimatips(match);
      return { match, pick };
    })
    .sort((a, b) => {
      if (a.match.tier !== b.match.tier) return a.match.tier - b.match.tier;
      return b.pick.probabilityPct - a.pick.probabilityPct;
    });

  const selected = scored.slice(0, legCount);
  if (selected.length === 0) return null;

  const legs: SerieAMultipleLeg[] = selected.map(({ match, pick }) => {
    const xg = estimateExpectedGoals(match);
    return {
      leagueSlug: match.leagueSlug,
      homeTeam: match.homeTeam,
      awayTeam: match.awayTeam,
      homeShortCode: match.homeShortCode,
      awayShortCode: match.awayShortCode,
      homeColor: match.homeColor,
      awayColor: match.awayColor,
      competition: match.competitionLabel,
      dateLabel: formatDateLabelBrt(match.timestamp, todayBrtIso, tomorrowBrtIso),
      marketLabel: pick.marketLabel,
      probabilityPct: pick.probabilityPct,
      expectedGoalsHome: xg.home,
      expectedGoalsAway: xg.away,
      expectedCardsTotal: null,
      expectedCornersTotal: null,
      rationale: pick.rationale,
    };
  });

  const combinedProb = legs.reduce(
    (acc, leg) => acc * Math.max(0.05, Math.min(0.98, leg.probabilityPct / 100)),
    1
  );
  const combinedProbabilityPct = Number(
    Math.max(1, Math.min(99, combinedProb * 100)).toFixed(1)
  );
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
      ? `${legs[0].competition} · primatips.com`
      : `${dayLabel} · primatips.com`;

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
    sourceUrl: `${PRIMATIPS_BASE_URL}/tips`,
  };
}
