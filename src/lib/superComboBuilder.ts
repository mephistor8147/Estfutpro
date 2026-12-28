import type {
  SuperCombinedLeg,
  SuperMultiComboCard,
  SuperSameGameCombo,
  SuperTipMarketCategory,
} from '../types/football.js';

function getLegKey(leg: SuperCombinedLeg): string {
  return `${leg.leagueSlug || 'world'}:${leg.eventId || `${leg.homeTeam}-${leg.awayTeam}`}`;
}

function getLegTimestamp(leg: SuperCombinedLeg): number | null {
  if (leg.kickoffIso) {
    const ms = Date.parse(leg.kickoffIso);
    if (!Number.isNaN(ms) && ms > 0) return ms;
  }
  const raw = (leg.dateLabel || '').trim();
  if (!raw) return null;
  if (raw.toLowerCase().startsWith('ao vivo')) return 0;

  // Match HH:mm
  const timeMatch = raw.match(/(\d{1,2}):(\d{2})/);
  if (!timeMatch) return null;
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;

  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0, 0);

  const dmyMatch = raw.match(/(\d{1,2})\/(\d{1,2})/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]) - 1;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      base.setMonth(month, day);
      if (base.getTime() < now.getTime() - 180 * 86400000) {
        base.setFullYear(base.getFullYear() + 1);
      }
      return base.getTime();
    }
  }

  const lower = raw.toLowerCase();
  if (lower.includes('amanh')) {
    base.setDate(base.getDate() + 1);
  }
  return base.getTime();
}

export function formatFirstKickoffLabel(legs: SuperCombinedLeg[]): {
  firstKickoffIso?: string;
  firstKickoffLabel: string;
} {
  let earliestLeg: SuperCombinedLeg | null = null;
  let earliestTs = Infinity;

  for (const leg of legs) {
    const ts = getLegTimestamp(leg);
    if (ts !== null && ts < earliestTs) {
      earliestTs = ts;
      earliestLeg = leg;
    }
  }

  if (!earliestLeg) {
    const fallback = (legs[0]?.dateLabel || 'Agendado').replace(/\s*·\s*/g, ', ').trim();
    return { firstKickoffLabel: fallback || 'Agendado' };
  }

  if (earliestTs === 0) {
    return {
      firstKickoffIso: earliestLeg.kickoffIso,
      firstKickoffLabel: earliestLeg.dateLabel || 'Ao vivo',
    };
  }

  const d = new Date(earliestTs);
  if (Number.isNaN(d.getTime())) {
    return {
      firstKickoffIso: earliestLeg.kickoffIso,
      firstKickoffLabel: earliestLeg.dateLabel || 'Agendado',
    };
  }

  const timeFmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);

  const dayFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const now = new Date();
  const todayIso = dayFmt.format(now);
  const tomorrowIso = dayFmt.format(new Date(now.getTime() + 86400000));
  const targetIso = dayFmt.format(d);

  if (targetIso === todayIso) {
    return { firstKickoffIso: d.toISOString(), firstKickoffLabel: `Hoje ${timeFmt}` };
  }
  if (targetIso === tomorrowIso) {
    return { firstKickoffIso: d.toISOString(), firstKickoffLabel: `Amanhã ${timeFmt}` };
  }

  const dateFmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  }).format(d);
  return { firstKickoffIso: d.toISOString(), firstKickoffLabel: `${dateFmt} ${timeFmt}` };
}

export function computeComboMetrics(legs: SuperCombinedLeg[]): {
  combinedProbabilityPct: number;
  avgProbabilityPct: number;
  fairOdd: number;
} {
  if (legs.length === 0) {
    return { combinedProbabilityPct: 0, avgProbabilityPct: 0, fairOdd: 1 };
  }
  const combinedProduct = legs.reduce(
    (acc, leg) => acc * Math.max(0.04, Math.min(0.98, leg.probabilityPct / 100)),
    1
  );
  const rawPct = combinedProduct * 100;
  const combinedProbabilityPct =
    rawPct >= 1 ? Math.round(rawPct) : Math.max(0.2, Number(rawPct.toFixed(1)));
  const avgProbabilityPct = Math.round(
    legs.reduce((acc, leg) => acc + leg.probabilityPct, 0) / legs.length
  );
  const fairOdd = Number(
    Math.max(1.05, Math.min(250, 1 / Math.max(0.004, combinedProduct))).toFixed(2)
  );
  return { combinedProbabilityPct, avgProbabilityPct, fairOdd };
}

function buildCard(id: string, title: string, legs: SuperCombinedLeg[]): SuperMultiComboCard {
  const { combinedProbabilityPct, avgProbabilityPct, fairOdd } = computeComboMetrics(legs);
  const { firstKickoffIso, firstKickoffLabel } = formatFirstKickoffLabel(legs);
  return {
    id,
    title,
    legs,
    combinedProbabilityPct,
    avgProbabilityPct,
    fairOdd,
    firstKickoffIso,
    firstKickoffLabel,
  };
}

function comboSignature(legs: SuperCombinedLeg[]): string {
  return legs
    .map((l) => `${getLegKey(l)}:${l.marketLabel}`)
    .sort()
    .join('|');
}

function pickFourDistinct(
  pool: SuperCombinedLeg[],
  scoreFn: (leg: SuperCombinedLeg, idx: number) => number,
  preferredCategories?: SuperTipMarketCategory[],
  excludeSigSet?: Set<string>,
  offset = 0
): SuperCombinedLeg[] {
  const scored = pool
    .map((leg, idx) => ({ leg, score: scoreFn(leg, idx) }))
    .sort((a, b) => b.score - a.score);

  const selected: SuperCombinedLeg[] = [];
  const usedMatches = new Set<string>();

  const tryPick = (requireCategory: SuperTipMarketCategory | null, skip: number) => {
    let skipped = 0;
    for (const { leg } of scored) {
      const mKey = getLegKey(leg);
      if (usedMatches.has(mKey)) continue;
      if (requireCategory && leg.category !== requireCategory) continue;
      if (skipped < skip) {
        skipped++;
        continue;
      }
      usedMatches.add(mKey);
      selected.push(leg);
      return true;
    }
    return false;
  };

  if (preferredCategories && preferredCategories.length > 0) {
    for (const cat of preferredCategories) {
      if (selected.length >= 4) break;
      tryPick(cat, offset);
    }
  }

  let fillSkip = offset;
  while (selected.length < 4 && selected.length < pool.length) {
    const picked = tryPick(null, fillSkip);
    if (!picked) {
      if (fillSkip > 0) {
        fillSkip = 0;
        continue;
      }
      break;
    }
  }

  // Fallback if fewer than 4 distinct matches exist in the pool
  if (selected.length < 4 && pool.length >= 4) {
    const usedPair = new Set(selected.map((l) => `${getLegKey(l)}:${l.marketLabel}`));
    for (const { leg } of scored) {
      if (selected.length >= 4) break;
      const pKey = `${getLegKey(leg)}:${leg.marketLabel}`;
      if (usedPair.has(pKey)) continue;
      usedPair.add(pKey);
      selected.push(leg);
    }
  }

  if (selected.length === 4 && excludeSigSet && excludeSigSet.has(comboSignature(selected))) {
    // Rotate one leg deterministically to ensure uniqueness across cards
    for (const { leg } of scored) {
      const candidate = [...selected.slice(0, 3), leg];
      const uniqueMatches = new Set(candidate.map(getLegKey));
      if (
        (uniqueMatches.size === 4 || new Set(pool.map(getLegKey)).size < 4) &&
        !excludeSigSet.has(comboSignature(candidate)) &&
        new Set(candidate.map((c) => `${getLegKey(c)}:${c.marketLabel}`)).size === 4
      ) {
        return candidate;
      }
    }
    // Try replacing position 2
    for (const { leg } of scored) {
      const candidate = [selected[0], selected[1], leg, selected[3]];
      if (
        !excludeSigSet.has(comboSignature(candidate)) &&
        new Set(candidate.map((c) => `${getLegKey(c)}:${c.marketLabel}`)).size === 4
      ) {
        return candidate;
      }
    }
    // Try replacing position 1
    for (const { leg } of scored) {
      const candidate = [selected[0], leg, selected[2], selected[3]];
      if (
        !excludeSigSet.has(comboSignature(candidate)) &&
        new Set(candidate.map((c) => `${getLegKey(c)}:${c.marketLabel}`)).size === 4
      ) {
        return candidate;
      }
    }
  }

  return selected;
}

/**
 * Generates up to 6 distinct 4-leg combination cards strictly from real fetched legs/combos.
 */
export function buildSuperMultiComboCards(
  primaryLegs: SuperCombinedLeg[],
  sameGameCombos: SuperSameGameCombo[],
  extraPool: SuperCombinedLeg[] = []
): SuperMultiComboCard[] {
  const dedupMap = new Map<string, SuperCombinedLeg>();
  const addLeg = (leg: SuperCombinedLeg) => {
    const key = `${getLegKey(leg)}:${leg.marketLabel}`;
    const existing = dedupMap.get(key);
    if (!existing || leg.probabilityPct > existing.probabilityPct) {
      dedupMap.set(key, leg);
    }
  };

  for (const leg of primaryLegs) addLeg(leg);
  for (const leg of extraPool) addLeg(leg);
  for (const combo of sameGameCombos) {
    for (const pick of combo.picks) {
      addLeg({
        ...pick,
        kickoffIso: pick.kickoffIso || combo.kickoffIso,
      });
    }
  }

  const pool = Array.from(dedupMap.values());
  if (pool.length === 0) return [];

  const cards: SuperMultiComboCard[] = [];
  const usedSigs = new Set<string>();

  const pushCard = (id: string, title: string, legs: SuperCombinedLeg[]) => {
    if (legs.length === 0) return;
    const sig = comboSignature(legs);
    if (usedSigs.has(sig)) return;
    usedSigs.add(sig);
    cards.push(buildCard(id, title, legs));
  };

  // 1. Principal (exact multiMatchLegs when length === 4, otherwise best balanced 4)
  if (primaryLegs.length >= 4) {
    pushCard('combo-principal', 'Combinada Principal', primaryLegs.slice(0, 4));
  } else {
    pushCard(
      'combo-principal',
      'Combinada Principal',
      pickFourDistinct(
        pool,
        (l) => l.probabilityPct + (l.category === 'cards' ? 3 : 0),
        ['result', 'goals', 'btts', 'cards'],
        usedSigs
      )
    );
  }

  // 2. Alta Probabilidade (most probable 4 distinct games)
  pushCard(
    'combo-segura',
    'Mais Prováveis',
    pickFourDistinct(pool, (l) => l.probabilityPct, undefined, usedSigs)
  );

  // 3. Gols & Ambas Marcam
  pushCard(
    'combo-gols',
    'Gols & Ambas Marcam',
    pickFourDistinct(
      pool,
      (l) =>
        l.probabilityPct + (l.category === 'goals' ? 22 : l.category === 'btts' ? 20 : 0),
      ['goals', 'btts', 'goals', 'btts'],
      usedSigs
    )
  );

  // 4. Valor / Odd Otimizada (higher fair odd while staying realistic >= 55%)
  pushCard(
    'combo-valor',
    'Odds Otimizadas',
    pickFourDistinct(
      pool,
      (l) => (l.probabilityPct >= 55 ? l.fairOdd * 40 + l.probabilityPct * 0.6 : l.probabilityPct * 0.4),
      ['result', 'goals', 'btts', 'result'],
      usedSigs
    )
  );

  // 5. Resultados & Proteção
  pushCard(
    'combo-resultado',
    'Resultados & Dupla Chance',
    pickFourDistinct(
      pool,
      (l) => l.probabilityPct + (l.category === 'result' ? 25 : l.category === 'goals' ? 10 : 0),
      ['result', 'result', 'goals', 'result'],
      usedSigs
    )
  );

  // 6. Alternativa (second wave of distinct games / legs)
  pushCard(
    'combo-alternativa',
    'Seleção Alternativa',
    pickFourDistinct(
      pool,
      (l, idx) => l.probabilityPct + (idx % 2 === 0 ? 4 : 0),
      ['goals', 'result', 'btts', 'corners'],
      usedSigs,
      1
    )
  );

  // Guarantee at least 6 if pool has plenty of matches and some signature collided
  if (cards.length < 6 && pool.length >= 6) {
    for (let attempt = 2; attempt <= 5 && cards.length < 6; attempt++) {
      pushCard(
        `combo-extra-${attempt}`,
        `Combinada Extra ${cards.length + 1}`,
        pickFourDistinct(
          pool,
          (l) => {
            const k = l.eventId || l.homeTeam || 'x';
            return l.probabilityPct - (k.charCodeAt(k.length - 1) % (attempt + 3));
          },
          undefined,
          usedSigs,
          attempt % 3
        )
      );
    }
  }

  return cards.slice(0, 6);
}
