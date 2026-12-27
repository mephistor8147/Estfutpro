import type {
  MultipleLegStatus,
  MultipleTipStatus,
  ParsedBetSlipLeg,
  ParsedBetSlipResponse,
} from '../types/football.js';

const BOOKMAKERS: { pattern: RegExp; label: string }[] = [
  { pattern: /\bbet365\b/i, label: 'Bet365' },
  { pattern: /\bbetano\b/i, label: 'Betano' },
  { pattern: /\bsuperbet\b/i, label: 'Superbet' },
  { pattern: /\bsportingbet\b/i, label: 'Sportingbet' },
  { pattern: /\bkto\b/i, label: 'KTO' },
  { pattern: /\bbetnacional\b/i, label: 'Betnacional' },
  { pattern: /\bnovibet\b/i, label: 'Novibet' },
  { pattern: /\bpixbet\b/i, label: 'Pixbet' },
  { pattern: /\bestrelabet\b|\bestrela\s+bet\b/i, label: 'EstrelaBet' },
  { pattern: /\besportes?\s+da\s+sorte\b/i, label: 'Esportes da Sorte' },
  { pattern: /\bblaze\b/i, label: 'Blaze' },
  { pattern: /\bbetfair\b/i, label: 'Betfair' },
  { pattern: /\b1xbet\b/i, label: '1xBet' },
  { pattern: /\bparimatch\b/i, label: 'Parimatch' },
  { pattern: /\bstake\b/i, label: 'Stake' },
  { pattern: /\bvaidebet\b|\bvai\s+de\s+bet\b/i, label: 'Vaidebet' },
  { pattern: /\bcampostats\b/i, label: 'CampoStats' },
];

const KNOWN_COMPETITIONS: { pattern: RegExp; label: string }[] = [
  { pattern: /brasileir[aã]o\s*s[eé]rie\s*a|s[eé]rie\s*a\s*brasil|campeonato\s*brasileiro\s*a/i, label: 'Brasileirão Série A' },
  { pattern: /brasileir[aã]o\s*s[eé]rie\s*b|s[eé]rie\s*b\s*brasil/i, label: 'Brasileirão Série B' },
  { pattern: /copa\s*do\s*brasil/i, label: 'Copa do Brasil' },
  { pattern: /paulist[aã]o|campeonato\s*paulista/i, label: 'Campeonato Paulista' },
  { pattern: /carioca|campeonato\s*carioca/i, label: 'Campeonato Carioca' },
  { pattern: /mineiro|campeonato\s*mineiro/i, label: 'Campeonato Mineiro' },
  { pattern: /ga[uú]cho|gauch[aã]o/i, label: 'Campeonato Gaúcho' },
  { pattern: /copa\s*do\s*nordeste/i, label: 'Copa do Nordeste' },
  { pattern: /libertadores/i, label: 'Copa Libertadores' },
  { pattern: /sul[-\s]?americana|sudamericana/i, label: 'Copa Sul-Americana' },
  { pattern: /premier\s*league/i, label: 'Premier League' },
  { pattern: /la\s*liga/i, label: 'La Liga' },
  { pattern: /bundesliga/i, label: 'Bundesliga' },
  { pattern: /ligue\s*1/i, label: 'Ligue 1' },
  { pattern: /s[eé]rie\s*a\s*(it[aá]lia|italiana)|serie\s*a\s*tim/i, label: 'Serie A Itália' },
  { pattern: /champions\s*league|liga\s*dos\s*campe[oõ]es/i, label: 'UEFA Champions League' },
  { pattern: /europa\s*league|liga\s*europa/i, label: 'UEFA Europa League' },
  { pattern: /conference\s*league/i, label: 'Conference League' },
  { pattern: /liga\s*portugal|primeira\s*liga/i, label: 'Liga Portugal' },
  { pattern: /eredivisie/i, label: 'Eredivisie' },
  { pattern: /liga\s*profesional|argentin[oa]/i, label: 'Liga Argentina' },
  { pattern: /\bmls\b|major\s*league\s*soccer/i, label: 'MLS' },
  { pattern: /eliminat[oó]rias/i, label: 'Eliminatórias' },
  { pattern: /amistoso|friendly/i, label: 'Amistoso' },
];

const NON_MATCH_LINE_REGEX =
  /\b(valor|aposta|apostado|stake|retorno|ganho|ganhos|pagamento|premio|pr[eê]mio|cotacao|cotac[aã]o|cota[cç][oõ]es|odd\s*total|odds?\s*totais|bilhete|cupom|comprovante|codigo|c[oó]digo|progresso|cliente|agente|suas?\s*sele[cç][oõ]es|multipla|m[uú]ltipla|simples|combinada|encerrar|cash\s*out|vencedor\s*do\s*(?:encontro|jogo|partida)|resultado\s*(?:final|do\s*jogo|exato)?|ambas?|ambos|marcam|marcar|btts|mais\s*de|menos\s*de|acima\s*de|abaixo\s*de|total\s*de\s*gols?|gols?|dupla\s*chance|hip[oó]tese\s*dupla|empate\s*anula|draw\s*no\s*bet|escanteio|escanteios|cart[aã]o|cart[oõ]es|handicap|asi[aá]tico|tempo\s*regulamentar|intervalo|finaliza[cç]|chutes?|impedimentos?|em\s*aberto|aberto|aberta|pendente|resolvida|finalizada|ganha|perdida|cancelada|adiada|anulada|reembolsada|brasileir[aã]o|premier\s*league|champions\s*league|libertadores|la\s*liga|bundesliga|ligue\s*1|stars\s*league|liga\s*profissional|botola\s*pro|divis[aã]o)\b/i;

const NON_TEAM_EXACT = new Set([
  'sim',
  'nao',
  'não',
  'yes',
  'no',
  'empate',
  'casa',
  'fora',
  'mandante',
  'visitante',
  'home',
  'away',
  'draw',
  'over',
  'under',
  'gols',
  'gol',
  'odd',
  'odds',
  'total',
  'aberto',
  'aberta',
  'ganha',
  'perdida',
  'pendente',
  'cancelada',
  'adiada',
  'anulada',
  'green',
  'red',
  'codigo',
  'progresso',
  'cliente',
  'agente',
]);

function normalizeForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function makeShortCode(name: string): string {
  const letters = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return (letters || 'TIM').slice(0, 3);
}

function toTitleCaseClub(raw: string): string {
  const cleaned = raw
    .replace(/^[\d.)\-•*·\[\]()]+\s*/, '')
    .replace(/\s*[\d:;.,\-•*·\[\]()]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  // If OCR returned ALL CAPS, convert cleanly to Title Case keeping common acronyms
  const isAllUpper = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
  if (!isAllUpper) return cleaned;

  const keepUpper = new Set(['FC', 'SC', 'EC', 'CR', 'AC', 'SE', 'CA', 'CF', 'RB', 'PSG', 'CSA', 'CRB', 'ABC', 'AVAI']);
  const keepLower = new Set(['de', 'da', 'do', 'dos', 'das', 'e', 'del', 'la']);

  return cleaned
    .split(' ')
    .map((word, idx) => {
      if (keepUpper.has(word)) return word;
      const lower = word.toLowerCase();
      if (idx > 0 && keepLower.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function parseLocaleNumber(raw: string): number {
  const trimmed = raw.replace(/[^\d.,]/g, '').trim();
  if (!trimmed) return 0;

  // Handle Brazilian thousands + decimal e.g. 1.250,50
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,3}$/.test(trimmed)) {
    return Number(trimmed.replace(/\./g, '').replace(',', '.')) || 0;
  }
  // Handle standard comma decimal e.g. 50,00 or 1,85 or 352,004
  if (/^\d+,\d{1,3}$/.test(trimmed)) {
    return Number(Number(trimmed.replace(',', '.')).toFixed(2)) || 0;
  }
  // Handle English thousands + decimal e.g. 1,250.50
  if (/^\d{1,3}(?:,\d{3})+\.\d{1,3}$/.test(trimmed)) {
    return Number(Number(trimmed.replace(/,/g, '')).toFixed(2)) || 0;
  }
  // Handle dot decimal (2 or 3 decimals like 352.004) or integer
  const n = Number(trimmed.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : 0;
}

function detectBookmaker(text: string): string | undefined {
  for (const item of BOOKMAKERS) {
    if (item.pattern.test(text)) return item.label;
  }
  return undefined;
}

function detectCompetition(line: string): string | null {
  for (const comp of KNOWN_COMPETITIONS) {
    if (comp.pattern.test(line)) return comp.label;
  }
  return null;
}

function detectDateLabel(text: string): string | null {
  const relMatch = text.match(/\b(hoje|amanh[aã]|ontem)\s*(?:[·•\-|,]\s*)?(\d{1,2}[:h]\d{2})?/i);
  if (relMatch) {
    const dayWord = relMatch[1].charAt(0).toUpperCase() + relMatch[1].slice(1).toLowerCase();
    const normalizedDay = dayWord.startsWith('Amanh') ? 'Amanhã' : dayWord;
    const time = relMatch[2] ? relMatch[2].replace('h', ':') : '';
    return time ? `${normalizedDay} · ${time}` : normalizedDay;
  }
  const dateMatch = text.match(/\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*(?:[·•\-|,]\s*)?(\d{1,2}[:h]\d{2})?/);
  if (dateMatch) {
    const d = dateMatch[1];
    const t = dateMatch[2] ? dateMatch[2].replace('h', ':') : '';
    return t ? `${d} · ${t}` : d;
  }
  const timeOnly = text.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/);
  if (timeOnly) return timeOnly[0];
  return null;
}

function detectStatusInText(text: string): MultipleLegStatus {
  const norm = normalizeForMatch(text);
  if (/\b(perdida|perdido|perda|red|derrota|errou)\b/.test(norm)) {
    return 'lost';
  }
  if (/\b(cancelada|cancelado|adiada|adiado|anulada|anulado|void|suspensa|suspenso|reembolsada)\b/.test(norm)) {
    return 'cancelled';
  }
  if (/\b(ganha|ganho|vencida|vencedora|green|acerto|acertou|paga)\b/.test(norm)) {
    return 'won';
  }
  return 'pending';
}

function looksLikeTeamName(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.length > 48) return false;
  if (!/[A-Za-zÀ-ÿ]{2,}/.test(s)) return false;
  if (/^\d+([.,]\d+)?$/.test(s)) return false;
  if (/r\$/i.test(s)) return false;
  if (NON_TEAM_EXACT.has(normalizeForMatch(s))) return false;
  if (NON_MATCH_LINE_REGEX.test(s)) return false;
  return true;
}

function parseMatchLine(line: string): { homeTeam: string; awayTeam: string } | null {
  const cleanLine = line
    .replace(/^jogo\s*\d+\s*[:·•\-]?\s*/i, '')
    .replace(/\b(?:odd|@)\s*\d+[.,]\d+\b.*$/i, '')
    .replace(/\b(aberto|aberta|pendente|ganha|perdida|green|red|cancelada|adiada|anulada)\b/gi, '')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, '')
    .replace(/\b([01]?\d|2[0-3]):[0-5]\d\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanLine.length < 5 || cleanLine.length > 105) return null;
  if (NON_MATCH_LINE_REGEX.test(cleanLine)) return null;

  // Strong match separators: " x ", " × ", " vs ", " vs. ", " v "
  const strongMatch = cleanLine.match(/^(.+?)\s+(?:x|×|✕|vs\.?|v\.?)\s+(.+?)$/i);
  if (strongMatch) {
    const home = toTitleCaseClub(strongMatch[1]);
    const away = toTitleCaseClub(strongMatch[2]);
    if (looksLikeTeamName(home) && looksLikeTeamName(away)) {
      return { homeTeam: home, awayTeam: away };
    }
  }

  // Hyphen separator (used by Betano / European slips: "Flamengo - Palmeiras")
  const dashMatch = cleanLine.match(/^(.+?)\s+[-–—]\s+(.+?)$/);
  if (dashMatch) {
    const home = toTitleCaseClub(dashMatch[1]);
    const away = toTitleCaseClub(dashMatch[2]);
    if (
      looksLikeTeamName(home) &&
      looksLikeTeamName(away) &&
      !BOOKMAKERS.some((b) => b.pattern.test(home) || b.pattern.test(away)) &&
      !detectCompetition(home) &&
      !detectCompetition(away)
    ) {
      return { homeTeam: home, awayTeam: away };
    }
  }

  return null;
}

function extractOddFromBlock(lines: string[]): number {
  const joined = lines.join(' ');
  // Explicit "Odd 1.85" or "@ 1.85" or "Cotação 1.85"
  const explicit = joined.match(/(?:odd|cota[cç][aã]o|cota|@)\s*[:=≈~]?\s*(\d{1,3}[.,]\d{2,3})/i);
  if (explicit) {
    const val = parseLocaleNumber(explicit[1]);
    if (val >= 1.01 && val <= 500) return val;
  }

  // Standalone decimal odd after removing goal thresholds ("mais de 2.5 gols"), currency, and dates
  const sanitized = joined
    .replace(/r\$\s*[\d.,]+/gi, ' ')
    .replace(/(?:mais\s*de|menos\s*de|acima\s*de|abaixo\s*de|over|under|[+-])\s*\d+[.,]5(?:\s*gols?)?/gi, ' ')
    .replace(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, ' ')
    .replace(/\d{1,2}:\d{2}/g, ' ');

  const candidates = sanitized.match(/\b(\d{1,3}[.,]\d{2,3})\b/g) || [];
  for (const cand of candidates) {
    const val = parseLocaleNumber(cand);
    if (val >= 1.02 && val <= 150) return val;
  }

  return 0;
}

function stripStatusAndOddsTokens(line: string): string {
  return line
    .replace(/\b(?:odd|cota[cç][aã]o|cota|@)\s*[:=≈~]?\s*\d+[.,]\d+\b/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,2}[:h]\d{2}\b/gi, ' ')
    .replace(/\b\d{1,4}[.,]\d{2,3}\b/g, ' ')
    .replace(
      /\b(em\s*aberto|aberto|aberta|pendente|ganha|ganho|perdida|perdido|green|red|cancelada|cancelado|adiada|adiado|anulada|anulado|reembolsada|void|encerrada|finalizada|resolvida)\b/gi,
      ' '
    )
    .replace(/[·•|()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeParsedMarketLabel(
  rawMarket: string,
  homeTeam: string,
  awayTeam: string
): string {
  const original = String(rawMarket || '').replace(/\s+/g, ' ').trim();
  if (!original) return `Vitória ${homeTeam}`;

  const cleaned = stripStatusAndOddsTokens(original);
  const norm = normalizeForMatch(cleaned);
  const homeNorm = normalizeForMatch(homeTeam);
  const awayNorm = normalizeForMatch(awayTeam);

  if (!norm) return `Vitória ${homeTeam}`;

  // Skip normalization for specialized non-goal markets (keep original descriptive label)
  if (/(escanteio|corner|cartao|cartoes|card|chute|finalizac|impedimento|falta|handicap|asiatic|jogador|marcar\s+a\s+qualquer|placar\s+exato|resultado\s+exato)/.test(norm)) {
    return cleaned || original;
  }

  // Over / Mais de X.5 (with or without "gols")
  const overMatch = norm.match(/(?:mais\s*de|acima\s*de|over|\+)\s*([0-9]+(?:[.,]5)?)(?:\s*gol(?:s)?)?\b/);
  if (overMatch) {
    const threshold = overMatch[1].replace('.', ',');
    return `Mais de ${threshold} gols`;
  }

  // Under / Menos de X.5 (with or without "gols")
  const underMatch = norm.match(/(?:menos\s*de|abaixo\s*de|under)\s*([0-9]+(?:[.,]5)?)(?:\s*gol(?:s)?)?\b/);
  if (underMatch) {
    const threshold = underMatch[1].replace('.', ',');
    return `Menos de ${threshold} gols`;
  }

  // Ambas marcam / BTTS / GG / NG
  if (/(ambas?\s*(?:as\s*equipes\s*|os\s*times\s*)?marcam|ambos?\s*(?:os\s*times\s*)?marcam|btts|\bgg\b|\bng\b)/.test(norm)) {
    if (/\b(nao|no|ng)\b/.test(norm)) {
      return 'Ambas marcam: Não';
    }
    return 'Ambas marcam: Sim';
  }

  // Draw No Bet / Empate anula a aposta
  if (/(empate\s*anula|empate\s*devolve|draw\s*no\s*bet|\bdnb\b)/.test(norm)) {
    if (/\b(fora|visitante|2)\b/.test(norm) || (awayNorm && norm.includes(awayNorm))) {
      return `Empate anula: ${awayTeam}`;
    }
    if (/\b(casa|mandante|1)\b/.test(norm) || (homeNorm && norm.includes(homeNorm))) {
      return `Empate anula: ${homeTeam}`;
    }
    return cleaned;
  }

  // Dupla chance / Hipótese dupla / 1X / X2 / 12
  if (/(dupla\s*chance|hipotese\s*dupla|ou\s*empate|empate\s*ou|\b1x\b|\bx2\b|\b12\b|\b1\s*ou\s*x\b|\bx\s*ou\s*2\b|\b1\s*ou\s*2\b|casa\s*ou\s*fora|sem\s*empate)/.test(norm)) {
    if (/\b12\b|\b1\s*ou\s*2\b|casa\s*ou\s*fora|sem\s*empate/.test(norm)) {
      return `Dupla chance: ${homeTeam} ou ${awayTeam}`;
    }
    if ((homeNorm && norm.includes(homeNorm)) || /\b1x\b|\b1\s*ou\s*x\b|casa\s*ou\s*empate|empate\s*ou\s*casa|mandante\s*ou\s*empate/.test(norm)) {
      return `Dupla chance: ${homeTeam} ou Empate`;
    }
    if ((awayNorm && norm.includes(awayNorm)) || /\bx2\b|\bx\s*ou\s*2\b|fora\s*ou\s*empate|empate\s*ou\s*fora|visitante\s*ou\s*empate/.test(norm)) {
      return `Dupla chance: ${awayTeam} ou Empate`;
    }
    return cleaned;
  }

  // Strip market header prefixes such as "Vencedor do encontro:", "Resultado final:", "1X2:"
  const strippedSelection = norm
    .replace(/^(?:vencedor\s*(?:do\s*(?:encontro|jogo|partida))?|resultado\s*(?:final|do\s*jogo|no\s*tempo\s*regulamentar)?|para\s*vencer|para\s*ganhar|moneyline|1x2|selecao|palpite)\s*[:\-–—]?\s*/i, '')
    .trim();

  if (strippedSelection === 'empate' || strippedSelection === 'draw' || strippedSelection === 'x') {
    return 'Empate';
  }
  if (
    strippedSelection === 'fora' ||
    strippedSelection === 'visitante' ||
    strippedSelection === 'away' ||
    strippedSelection === '2' ||
    strippedSelection === 'time 2' ||
    strippedSelection === 'equipe 2'
  ) {
    return `Vitória ${awayTeam}`;
  }
  if (
    strippedSelection === 'casa' ||
    strippedSelection === 'mandante' ||
    strippedSelection === 'home' ||
    strippedSelection === '1' ||
    strippedSelection === 'time 1' ||
    strippedSelection === 'equipe 1'
  ) {
    return `Vitória ${homeTeam}`;
  }

  if (/(vitoria|vence|resultado\s*final|vencedor|para\s*vencer|para\s*ganhar)/.test(norm)) {
    if (awayNorm && norm.includes(awayNorm)) return `Vitória ${awayTeam}`;
    if (homeNorm && norm.includes(homeNorm)) return `Vitória ${homeTeam}`;
    if (/\b(fora|visitante|away)\b/.test(norm)) return `Vitória ${awayTeam}`;
    if (/\b(casa|mandante|home)\b/.test(norm)) return `Vitória ${homeTeam}`;
    if (/\bempate\b/.test(norm)) return 'Empate';
  }

  if (awayNorm && strippedSelection === awayNorm) {
    return `Vitória ${awayTeam}`;
  }
  if (homeNorm && strippedSelection === homeNorm) {
    return `Vitória ${homeTeam}`;
  }

  return cleaned || original;
}

function extractMarketFromBlock(
  lines: string[],
  homeTeam: string,
  awayTeam: string
): string {
  const cleanedLines = lines
    .map((line) => stripStatusAndOddsTokens(line))
    .filter((l) => l.length > 0);
  const joined = cleanedLines.join(' · ');
  const norm = normalizeForMatch(joined);

  // Check explicit goal/BTTS/DNB/DC/specialized patterns across the joined block first
  const overMatch = norm.match(/(?:mais\s*de|acima\s*de|over|\+)\s*([0-9]+(?:[.,]5)?)(?:\s*gol(?:s)?)?\b/);
  if (overMatch && !/(escanteio|corner|cart[ao]|card|chute)/.test(norm)) {
    return `Mais de ${overMatch[1].replace('.', ',')} gols`;
  }

  const underMatch = norm.match(/(?:menos\s*de|abaixo\s*de|under)\s*([0-9]+(?:[.,]5)?)(?:\s*gol(?:s)?)?\b/);
  if (underMatch && !/(escanteio|corner|cart[ao]|card|chute)/.test(norm)) {
    return `Menos de ${underMatch[1].replace('.', ',')} gols`;
  }

  if (/(ambas?\s*(?:as\s*equipes\s*|os\s*times\s*)?marcam|ambos?\s*(?:os\s*times\s*)?marcam|btts|\bgg\b|\bng\b)/.test(norm)) {
    return /\b(nao|no|ng)\b/.test(norm) ? 'Ambas marcam: Não' : 'Ambas marcam: Sim';
  }

  if (/(empate\s*anula|empate\s*devolve|draw\s*no\s*bet|\bdnb\b|dupla\s*chance|hipotese\s*dupla|ou\s*empate|empate\s*ou|\b1x\b|\bx2\b|\b12\b|casa\s*ou\s*fora|sem\s*empate)/.test(norm)) {
    return normalizeParsedMarketLabel(joined, homeTeam, awayTeam);
  }

  // Corners / Cards / Shots / Handicap custom market preservation
  for (const line of cleanedLines) {
    const lNorm = normalizeForMatch(line);
    if (/(escanteio|corner|cartao|cartoes|card|handicap|asiatico|chute|finalizac)/.test(lNorm)) {
      if (line.length >= 4) return line;
    }
  }

  // Check each cleaned line individually (handles "VENCEDOR DO ENCONTRO" + "Fora 1.50 ABERTO")
  for (const line of cleanedLines) {
    const lNorm = normalizeForMatch(line);
    if (
      lNorm === 'fora' ||
      lNorm === 'visitante' ||
      lNorm === 'away' ||
      lNorm === '2' ||
      lNorm === 'casa' ||
      lNorm === 'mandante' ||
      lNorm === 'home' ||
      lNorm === '1' ||
      lNorm === 'empate' ||
      lNorm === 'draw' ||
      lNorm === 'x'
    ) {
      return normalizeParsedMarketLabel(line, homeTeam, awayTeam);
    }
    if (/(vitoria|vence|resultado\s*final|vencedor|para\s*vencer|para\s*ganhar)/.test(lNorm)) {
      const normalized = normalizeParsedMarketLabel(line, homeTeam, awayTeam);
      if (normalized !== line) return normalized;
    }
  }

  // Fallback check across full normalized block for "fora"/"casa"/"empate" next to "vencedor do encontro"
  if (/(vencedor\s*do\s*(?:encontro|jogo|partida)|resultado\s*(?:final|do\s*jogo))/.test(norm)) {
    if (/\b(fora|visitante|away)\b/.test(norm)) return `Vitória ${awayTeam}`;
    if (/\b(casa|mandante|home)\b/.test(norm)) return `Vitória ${homeTeam}`;
    if (/\bempate\b/.test(norm)) return 'Empate';
  }

  // Exact team name fallback line
  for (const line of cleanedLines) {
    const normalized = normalizeParsedMarketLabel(line, homeTeam, awayTeam);
    if (normalized.startsWith('Vitória ') || normalized === 'Empate') {
      return normalized;
    }
  }

  // Last resort: first descriptive non-financial line
  for (const line of cleanedLines) {
    if (
      line.length >= 4 &&
      !/^\d+[.,]\d+$/.test(line) &&
      !NON_MATCH_LINE_REGEX.test(line)
    ) {
      return line;
    }
  }

  return `Vitória ${homeTeam}`;
}

function extractLabeledAmount(text: string, labelPattern: RegExp): number {
  const match = text.match(labelPattern);
  if (!match || !match[1]) return 0;
  return parseLocaleNumber(match[1]);
}

export function parseBetSlipOcrText(rawText: string): ParsedBetSlipResponse {
  const normalizedText = String(rawText || '')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();

  const lines = normalizedText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      isBetSlip: false,
      extractionMode: 'ocr',
      title: 'Bilhete importado',
      competition: 'Bilhete importado',
      leagueSlug: 'world',
      stake: 0,
      totalOdd: 1,
      potentialReturn: 0,
      status: 'pending',
      legs: [],
      notes:
        'Não foi possível detectar texto legível nesta imagem. Envie um print mais nítido ou preencha manualmente.',
    };
  }

  const bookmaker = detectBookmaker(normalizedText);

  // Locate all match header lines
  interface MatchAnchor {
    lineIdx: number;
    homeTeam: string;
    awayTeam: string;
  }

  const anchors: MatchAnchor[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseMatchLine(lines[i]);
    if (!parsed) continue;
    const pairKey = `${normalizeForMatch(parsed.homeTeam)}::${normalizeForMatch(parsed.awayTeam)}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    anchors.push({
      lineIdx: i,
      homeTeam: parsed.homeTeam,
      awayTeam: parsed.awayTeam,
    });
  }

  // Locate where footer financial section starts so we don't mix stake/return into the last leg
  let footerStartIdx = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    if (
      /\b(valor\s*(?:da\s*)?apost|valor\s*simulado|stake|odd\s*total|cota[cç][aã]o\s*total|cota[cç][oõ]es\s*totais|retorno\s*potencial|ganhos?\s*potenciais|poss[ií]vel\s*retorno|valor\s*do\s*pr[eê]mio)\b/i.test(
        lines[i]
      )
    ) {
      if (anchors.length > 0 && i > anchors[anchors.length - 1].lineIdx) {
        footerStartIdx = i;
        break;
      }
    }
  }

  const isNextCardHeaderLine = (line: string): boolean => {
    if (detectCompetition(line)) return true;
    // e.g. "IRAQUE - STARS LEAGUE 24/12, 10:00" or "EGITO - 1ª DIVISÃO 24/12, 12:00"
    if (/^[A-ZÀ-Ÿ\s]{3,}\s+[-–—]\s+.+\d{1,2}\/\d{1,2}/.test(line)) return true;
    return false;
  };

  const legs: ParsedBetSlipLeg[] = anchors.slice(0, 15).map((anchor, idx) => {
    const nextBoundary =
      idx + 1 < anchors.length
        ? anchors[idx + 1].lineIdx
        : Math.min(lines.length, footerStartIdx);

    const prevLines = lines.slice(Math.max(0, anchor.lineIdx - 2), anchor.lineIdx);
    const rawAfterLines = lines.slice(anchor.lineIdx + 1, Math.min(nextBoundary, anchor.lineIdx + 6));
    const afterLines: string[] = [];
    for (const al of rawAfterLines) {
      // Stop before the next card's competition/date header line
      if (afterLines.length >= 1 && isNextCardHeaderLine(al)) break;
      afterLines.push(al);
    }
    const contextLines = [...prevLines, lines[anchor.lineIdx], ...afterLines];

    let competition = 'Futebol';
    for (const l of [...prevLines.slice().reverse(), ...afterLines]) {
      const comp = detectCompetition(l);
      if (comp) {
        competition = comp;
        break;
      }
    }

    let dateLabel = 'Importado';
    for (const l of contextLines) {
      const foundDate = detectDateLabel(l);
      if (foundDate) {
        dateLabel = foundDate;
        break;
      }
    }

    const marketLabel = extractMarketFromBlock(
      afterLines.length > 0 ? afterLines : [lines[anchor.lineIdx]],
      anchor.homeTeam,
      anchor.awayTeam
    );

    const odd = extractOddFromBlock(
      afterLines.length > 0 ? afterLines : [lines[anchor.lineIdx]]
    );

    const status = detectStatusInText(afterLines.join(' '));

    return {
      homeTeam: anchor.homeTeam,
      awayTeam: anchor.awayTeam,
      homeShortCode: makeShortCode(anchor.homeTeam),
      awayShortCode: makeShortCode(anchor.awayTeam),
      competition,
      dateLabel,
      marketLabel,
      odd,
      status,
    };
  });

  if (legs.length === 0) {
    return {
      isBetSlip: false,
      extractionMode: 'ocr',
      bookmaker,
      title: 'Bilhete importado',
      competition: 'Bilhete importado',
      leagueSlug: 'world',
      stake: 0,
      totalOdd: 1,
      potentialReturn: 0,
      status: 'pending',
      legs: [],
      notes:
        'O OCR local leu a imagem, mas não encontrou confrontos no formato "Time A x Time B". Tente recortar a área dos jogos ou preencha manualmente.',
    };
  }

  // Extract financial totals from both top summary header (before first match) and bottom footer
  const headerText =
    anchors.length > 0 ? lines.slice(0, anchors[0].lineIdx).join('\n') : '';
  const footerText =
    footerStartIdx < lines.length ? lines.slice(footerStartIdx).join('\n') : '';
  const summaryText = [headerText, footerText].filter(Boolean).join('\n') || normalizedText;

  let stake =
    extractLabeledAmount(
      summaryText,
      /(?:valor\s*(?:da\s*)?apost(?:a|ado)|valor\s*simulado|aposta\s*total|stake|valor)\s*[:=]?\s*(?:r\$)?\s*([\d.,]+)/i
    ) ||
    extractLabeledAmount(
      normalizedText,
      /(?:valor\s*(?:da\s*)?apost(?:a|ado)|stake)\s*[:=]?\s*(?:r\$)?\s*([\d.,]+)/i
    );

  let totalOdd =
    extractLabeledAmount(
      summaryText,
      /(?:odd\s*total|odds?\s*totais|cota[cç][aã]o\s*total|cota[cç][oõ]es\s*totais|cota\s*total|total\s*odd)\s*[:=@≈~]?\s*(\d{1,4}[.,]\d{1,3})/i
    ) ||
    extractLabeledAmount(
      normalizedText,
      /(?:odd\s*total|cota[cç][aã]o\s*total)\s*[:=@≈~]?\s*(\d{1,4}[.,]\d{1,3})/i
    );

  let potentialReturn =
    extractLabeledAmount(
      summaryText,
      /(?:valor\s*do\s*pr[eê]mio|pr[eê]mio\s*(?:potencial|total|estimado)?|retorno\s*(?:potencial|alvo|previsto)?|ganhos?\s*(?:potenciais|totais)?|poss[ií]vel\s*(?:retorno|ganho)|pagamento)\s*[:=]?\s*(?:r\$)?\s*([\d.,]+)/i
    ) ||
    extractLabeledAmount(
      normalizedText,
      /(?:valor\s*do\s*pr[eê]mio|pr[eê]mio\s*potencial|retorno\s*potencial|ganhos?\s*potenciais)\s*[:=]?\s*(?:r\$)?\s*([\d.,]+)/i
    );

  if (legs.length === 1 && legs[0].odd <= 0 && totalOdd >= 1.01) {
    legs[0].odd = totalOdd;
  }

  const productOfOdds = legs.reduce(
    (acc, l) => (l.odd >= 1.01 ? acc * l.odd : acc),
    1
  );
  if (totalOdd < 1.01) {
    if (productOfOdds >= 1.01) {
      totalOdd = Number(productOfOdds.toFixed(2));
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

  let status: MultipleTipStatus = detectStatusInText(footerText);
  if (status === 'pending') {
    if (legs.some((l) => l.status === 'lost')) status = 'lost';
    else if (legs.length > 0 && legs.every((l) => l.status === 'cancelled')) {
      status = 'cancelled';
    } else if (
      legs.some((l) => l.status === 'won') &&
      legs.every((l) => l.status === 'won' || l.status === 'cancelled')
    ) {
      status = 'won';
    }
  } else if (status === 'won' && legs.every((l) => l.status === 'pending')) {
    for (const l of legs) l.status = 'won';
  } else if (status === 'cancelled' && legs.every((l) => l.status === 'pending')) {
    for (const l of legs) l.status = 'cancelled';
  }

  const distinctComps = Array.from(
    new Set(legs.map((l) => l.competition).filter((c) => c && c.toLowerCase() !== 'futebol'))
  );

  const title =
    distinctComps.length === 1
      ? distinctComps[0]
      : bookmaker
        ? `${legs.length === 1 ? 'Aposta simples' : 'Múltipla'} · ${bookmaker}`
        : legs.length === 1
          ? 'Aposta simples importada'
          : 'Múltipla importada';

  return {
    isBetSlip: true,
    extractionMode: 'ocr',
    bookmaker,
    title,
    competition: title,
    leagueSlug: 'world',
    stake,
    totalOdd,
    potentialReturn,
    status,
    legs,
    notes: 'Leitura realizada via OCR local. Confira os campos abaixo antes de salvar.',
  };
}
