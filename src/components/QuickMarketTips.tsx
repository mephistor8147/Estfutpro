import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Check, Copy } from 'lucide-react';
import type { AnalysisResponsePayload, PoissonModelResult } from '../types/football.ts';

interface QuickMarketTipsProps {
  analysis: AnalysisResponsePayload;
  model: PoissonModelResult;
}

type ConfidenceLevel = 'Muito Alto' | 'Alto' | 'Provável' | 'Moderado' | 'Baixo';

interface MarketTipItem {
  id: string;
  category: 'gols' | 'resultado';
  marketLabel: string;
  shortChartLabel: string;
  selectionLabel: string;
  probabilityPct: number;
  fairOdd: string;
  confidence: ConfidenceLevel;
  note: string;
  isPrimaryMarket: boolean;
}

function getConfidence(probabilityPct: number): {
  label: ConfidenceLevel;
  textClass: string;
  barClass: string;
  hexLight: string;
  hexDark: string;
} {
  if (probabilityPct >= 74) {
    return {
      label: 'Muito Alto',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
      hexLight: '#047857',
      hexDark: '#34d399',
    };
  }
  if (probabilityPct >= 62) {
    return {
      label: 'Alto',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
      hexLight: '#059669',
      hexDark: '#10b981',
    };
  }
  if (probabilityPct >= 53) {
    return {
      label: 'Provável',
      textClass: 'text-teal-700 dark:text-teal-300',
      barClass: 'bg-teal-600 dark:bg-teal-400',
      hexLight: '#0f766e',
      hexDark: '#2dd4bf',
    };
  }
  if (probabilityPct >= 44) {
    return {
      label: 'Moderado',
      textClass: 'text-amber-700 dark:text-amber-400',
      barClass: 'bg-amber-500 dark:bg-amber-400',
      hexLight: '#b45309',
      hexDark: '#fbbf24',
    };
  }
  return {
    label: 'Baixo',
    textClass: 'text-slate-500 dark:text-slate-400',
    barClass: 'bg-slate-400 dark:bg-slate-500',
    hexLight: '#64748b',
    hexDark: '#94a3b8',
  };
}

function calcFairOdd(probabilityPct: number): string {
  const clamped = Math.min(98, Math.max(2, probabilityPct));
  return (100 / clamped).toFixed(2);
}

function formatDeltaPp(probabilityPct: number): string {
  const diff = probabilityPct - 50;
  return `${diff >= 0 ? '+' : ''}${diff} p.p.`;
}

export const QuickMarketTips: React.FC<QuickMarketTipsProps> = ({
  analysis,
  model,
}) => {
  const [copied, setCopied] = useState(false);
  const [activeTipId, setActiveTipId] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(640);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );

  const chartWrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const { homeTeam, awayTeam } = analysis.data;

  const { tips, bestBet, sortedTips, spreadPp, meanProb, leaderTip, lowestTip } =
    useMemo(() => {
      const totalLambda = model.expectedGoalsHome + model.expectedGoalsAway;
      const under25Pct = 100 - model.over25Pct;
      const bttsNoPct = 100 - model.bttsPct;

      const dcHomePct = model.homeWinPct + model.drawPct;
      const dcAwayPct = model.awayWinPct + model.drawPct;
      const pickHomeDc = dcHomePct >= dcAwayPct;
      const dcProb = pickHomeDc ? dcHomePct : dcAwayPct;
      const dcSelection = pickHomeDc
        ? `${homeTeam.shortCode} ou Empate (1X)`
        : `${awayTeam.shortCode} ou Empate (X2)`;

      const nonDrawSum = Math.max(1, model.homeWinPct + model.awayWinPct);
      const dnbHomePct = Math.round((model.homeWinPct / nonDrawSum) * 100);
      const dnbAwayPct = 100 - dnbHomePct;
      const pickHomeDnb = dnbHomePct >= dnbAwayPct;
      const dnbProb = pickHomeDnb ? dnbHomePct : dnbAwayPct;
      const dnbSelection = pickHomeDnb ? homeTeam.name : awayTeam.name;

      let winnerSelection = 'Empate (X)';
      let winnerProb = model.drawPct;
      if (
        model.homeWinPct >= model.awayWinPct &&
        model.homeWinPct >= model.drawPct
      ) {
        winnerSelection = `Vitória ${homeTeam.name}`;
        winnerProb = model.homeWinPct;
      } else if (
        model.awayWinPct > model.homeWinPct &&
        model.awayWinPct >= model.drawPct
      ) {
        winnerSelection = `Vitória ${awayTeam.name}`;
        winnerProb = model.awayWinPct;
      }

      const bttsPositive = model.bttsPct >= 50;
      const bttsDisplayProb = bttsPositive ? model.bttsPct : bttsNoPct;

      const over25Positive = model.over25Pct >= 50;
      const ou25DisplayProb = over25Positive ? model.over25Pct : under25Pct;

      const over05Ht = model.over05HtPct ?? null;
      const late70 = model.lateGoal70PlusPct ?? null;

      const bestValueTip = model.valueBets?.find((v) => v.isValue) ?? null;

      const marketTips: MarketTipItem[] = [
        {
          id: 'btts',
          category: 'gols',
          marketLabel: bttsPositive ? 'Ambas Marcam' : 'Ambas Marcam (Não)',
          shortChartLabel: bttsPositive ? 'Ambas Marcam' : 'Ambas (Não)',
          selectionLabel: bttsPositive ? 'Sim' : 'Não',
          probabilityPct: bttsDisplayProb,
          fairOdd: calcFairOdd(bttsDisplayProb),
          confidence: getConfidence(bttsDisplayProb).label,
          note: bttsPositive
            ? `λ ${model.expectedGoalsHome.toFixed(2)} vs ${model.expectedGoalsAway.toFixed(2)} favorece gols dos dois lados.`
            : `Ambas Marcam (Sim): ${model.bttsPct}% (${getConfidence(model.bttsPct).label}).`,
          isPrimaryMarket: true,
        },
        {
          id: 'ou25',
          category: 'gols',
          marketLabel: over25Positive ? 'Over 2.5' : 'Under 2.5',
          shortChartLabel: over25Positive ? 'Over 2.5 Gols' : 'Under 2.5 Gols',
          selectionLabel: over25Positive ? 'Mais de 2,5 gols' : 'Menos de 2,5 gols',
          probabilityPct: ou25DisplayProb,
          fairOdd: calcFairOdd(ou25DisplayProb),
          confidence: getConfidence(ou25DisplayProb).label,
          note: over25Positive
            ? `Média projetada de ${totalLambda.toFixed(2)} gols totais no confronto.`
            : `Over 2.5: ${model.over25Pct}% (${getConfidence(model.over25Pct).label}).`,
          isPrimaryMarket: true,
        },
        {
          id: '1x2',
          category: 'resultado',
          marketLabel: 'Resultado Final (1X2)',
          shortChartLabel: 'Resultado 1X2',
          selectionLabel: winnerSelection,
          probabilityPct: winnerProb,
          fairOdd: calcFairOdd(winnerProb),
          confidence: getConfidence(winnerProb).label,
          note:
            bestValueTip && bestValueTip.market === winnerSelection
              ? `Valor +${bestValueTip.edgePct.toFixed(1)}% na casa (@${bestValueTip.bookmakerOdd.toFixed(2)} vs justa @${bestValueTip.fairOdd.toFixed(2)}).`
              : `Placar mais provável: ${model.mostLikelyScore.homeGoals}×${model.mostLikelyScore.awayGoals} (${model.mostLikelyScore.probabilityPct}%).`,
          isPrimaryMarket: true,
        },
        {
          id: 'dc',
          category: 'resultado',
          marketLabel: 'Dupla Chance',
          shortChartLabel: 'Dupla Chance',
          selectionLabel: dcSelection,
          probabilityPct: dcProb,
          fairOdd: calcFairOdd(dcProb),
          confidence: getConfidence(dcProb).label,
          note: `Cobertura com empate (${model.drawPct}%) reduz risco de zebra.`,
          isPrimaryMarket: false,
        },
        {
          id: 'over15',
          category: 'gols',
          marketLabel: 'Over 1.5',
          shortChartLabel: 'Over 1.5 Gols',
          selectionLabel: 'Mais de 1,5 gols',
          probabilityPct: model.over15Pct,
          fairOdd: calcFairOdd(model.over15Pct),
          confidence: getConfidence(model.over15Pct).label,
          note: `Exige ao menos 2 gols somados na partida.`,
          isPrimaryMarket: false,
        },
        ...(over05Ht !== null
          ? [
              {
                id: 'ht05',
                category: 'gols' as const,
                marketLabel: 'Over 0.5 (1º Tempo)',
                shortChartLabel: 'Over 0.5 HT',
                selectionLabel: 'Gol no 1º Tempo',
                probabilityPct: over05Ht,
                fairOdd: calcFairOdd(over05Ht),
                confidence: getConfidence(over05Ht).label,
                note: `Tendência combinada de gols na etapa inicial (1ºT).`,
                isPrimaryMarket: false,
              },
            ]
          : []),
        ...(late70 !== null
          ? [
              {
                id: 'late70',
                category: 'gols' as const,
                marketLabel: "Gol após 70'",
                shortChartLabel: "Gol após 70'",
                selectionLabel: 'Reta final (70+ min)',
                probabilityPct: late70,
                fairOdd: calcFairOdd(late70),
                confidence: getConfidence(late70).label,
                note: `Impacto de fadiga e exposição tática na reta final.`,
                isPrimaryMarket: false,
              },
            ]
          : []),
        {
          id: 'dnb',
          category: 'resultado',
          marketLabel: 'Empate Anula Aposta',
          shortChartLabel: 'Empate Anula',
          selectionLabel: dnbSelection,
          probabilityPct: dnbProb,
          fairOdd: calcFairOdd(dnbProb),
          confidence: getConfidence(dnbProb).label,
          note: `Força relativa sem considerar o empate (${model.drawPct}%).`,
          isPrimaryMarket: false,
        },
      ];

      // Pick best bet balancing statistical confidence (>=55%) and playable fair odds (<=79%)
      const playable = marketTips.filter(
        (item) => item.probabilityPct >= 55 && item.probabilityPct <= 79
      );
      const pool = playable.length > 0 ? playable : marketTips;
      const ranked = [...pool].sort((a, b) => {
        const scoreA = a.probabilityPct + (a.isPrimaryMarket ? 2 : 0);
        const scoreB = b.probabilityPct + (b.isPrimaryMarket ? 2 : 0);
        return scoreB - scoreA;
      });

      const sorted = [...marketTips].sort((a, b) =>
        d3.descending(a.probabilityPct, b.probabilityPct)
      );
      const [minP, maxP] = d3.extent(sorted, (d) => d.probabilityPct);
      const avgP = d3.mean(sorted, (d) => d.probabilityPct) ?? 50;

      return {
        tips: marketTips,
        bestBet: ranked[0],
        sortedTips: sorted,
        spreadPp: (maxP ?? 0) - (minP ?? 0),
        meanProb: avgP,
        leaderTip: sorted[0],
        lowestTip: sorted[sorted.length - 1],
      };
    }, [model, homeTeam, awayTeam]);

  // Observe dark mode class changes on <html>
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const syncTheme = () => setIsDark(root.classList.contains('dark'));
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  // Measure container width dynamically via ResizeObserver
  useEffect(() => {
    const el = chartWrapperRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(280, Math.floor(el.getBoundingClientRect().width));
      setChartWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => updateWidth());
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Render D3.js Disparity Chart
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || sortedTips.length === 0) return;

    const isCompact = chartWidth < 480;
    const margin = {
      top: 24,
      right: isCompact ? 50 : 88,
      bottom: 26,
      left: isCompact ? 102 : 148,
    };
    const rowHeight = isCompact ? 34 : 36;
    const innerHeight = sortedTips.length * rowHeight;
    const height = margin.top + innerHeight + margin.bottom;
    const width = chartWidth;

    const palette = isDark
      ? {
          textPrimary: '#f1f5f9',
          textMuted: '#94a3b8',
          grid: '#1e293b',
          rail: '#0f172a',
          equilibrium: '#64748b',
          meanLine: '#38bdf8',
          circleBorder: '#0f172a',
          rowHover: 'rgba(148, 163, 184, 0.08)',
        }
      : {
          textPrimary: '#0f172a',
          textMuted: '#64748b',
          grid: '#e2e8f0',
          rail: '#f1f5f9',
          equilibrium: '#94a3b8',
          meanLine: '#0284c7',
          circleBorder: '#ffffff',
          rowHover: 'rgba(15, 23, 42, 0.04)',
        };

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('width', width)
      .attr('height', height);

    const x = d3
      .scaleLinear()
      .domain([0, 100])
      .range([margin.left, width - margin.right]);

    const y = d3
      .scaleBand<string>()
      .domain(sortedTips.map((d) => d.id))
      .range([margin.top, margin.top + innerHeight])
      .padding(0.28);

    // Gridlines at 0, 25, 50, 75, 100
    const ticks = [0, 25, 50, 75, 100];
    const gridGroup = svg.append('g').attr('class', 'd3-grid');

    gridGroup
      .selectAll('line')
      .data(ticks)
      .join('line')
      .attr('x1', (d) => x(d))
      .attr('x2', (d) => x(d))
      .attr('y1', margin.top - 4)
      .attr('y2', margin.top + innerHeight)
      .attr('stroke', (d) => (d === 50 ? palette.equilibrium : palette.grid))
      .attr('stroke-width', (d) => (d === 50 ? 1.5 : 1))
      .attr('stroke-dasharray', (d) => (d === 50 ? '4 3' : '2 3'));

    // 50% Equilibrium reference label at top
    svg
      .append('text')
      .attr('x', x(50))
      .attr('y', 12)
      .attr('text-anchor', 'middle')
      .attr('fill', palette.textMuted)
      .attr('font-size', '10px')
      .attr('font-weight', '600')
      .text('50% equilíbrio');

    // Mean reference line (only render top label if not colliding with 50%)
    const clampedMean = Math.min(98, Math.max(2, meanProb));
    svg
      .append('line')
      .attr('x1', x(clampedMean))
      .attr('x2', x(clampedMean))
      .attr('y1', margin.top - 2)
      .attr('y2', margin.top + innerHeight)
      .attr('stroke', palette.meanLine)
      .attr('stroke-width', 1.25)
      .attr('stroke-dasharray', '2 2')
      .attr('opacity', 0.85);

    if (Math.abs(clampedMean - 50) >= 8) {
      svg
        .append('text')
        .attr('x', x(clampedMean))
        .attr('y', 12)
        .attr('text-anchor', clampedMean > 78 ? 'end' : 'middle')
        .attr('fill', palette.meanLine)
        .attr('font-size', '10px')
        .attr('font-weight', '600')
        .text(`Média ${Math.round(clampedMean)}%`);
    }

    // X axis
    const xAxis = d3
      .axisBottom(x)
      .tickValues(ticks)
      .tickSize(0)
      .tickPadding(8)
      .tickFormat((d) => `${d}%`);

    const axisGroup = svg
      .append('g')
      .attr('transform', `translate(0, ${margin.top + innerHeight})`)
      .call(xAxis);

    axisGroup.select('.domain').remove();
    axisGroup
      .selectAll('text')
      .attr('fill', palette.textMuted)
      .attr('font-size', '10px')
      .attr('font-family', 'var(--font-mono)');

    // Rows
    const rows = svg
      .append('g')
      .selectAll('g.market-row')
      .data(sortedTips, (d: unknown) => (d as MarketTipItem).id)
      .join('g')
      .attr('class', 'market-row')
      .style('cursor', 'pointer')
      .on('mouseenter', (_, d) => setActiveTipId(d.id))
      .on('mouseleave', () => setActiveTipId(null))
      .on('click', (_, d) =>
        setActiveTipId((prev) => (prev === d.id ? null : d.id))
      );

    // Interactive full-row hover backdrop
    rows
      .append('rect')
      .attr('x', 0)
      .attr('y', (d) => (y(d.id) ?? 0) - 4)
      .attr('width', width)
      .attr('height', y.bandwidth() + 8)
      .attr('rx', 6)
      .attr('fill', (d) =>
        activeTipId === d.id ? palette.rowHover : 'transparent'
      );

    // Y-axis market labels on left
    rows
      .append('text')
      .attr('x', margin.left - 10)
      .attr('y', (d) => (y(d.id) ?? 0) + y.bandwidth() / 2)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'end')
      .attr('fill', (d) =>
        activeTipId === d.id || d.id === bestBet.id
          ? palette.textPrimary
          : palette.textMuted
      )
      .attr('font-size', isCompact ? '11px' : '12px')
      .attr('font-weight', (d) =>
        activeTipId === d.id || d.id === bestBet.id ? '600' : '500'
      )
      .text((d) => (isCompact ? d.shortChartLabel : d.marketLabel));

    // Subtle 0-100% track rail
    rows
      .append('rect')
      .attr('x', x(0))
      .attr('y', (d) => (y(d.id) ?? 0) + y.bandwidth() * 0.28)
      .attr('width', x(100) - x(0))
      .attr('height', Math.max(6, y.bandwidth() * 0.44))
      .attr('rx', 4)
      .attr('fill', palette.rail);

    // Soft probability fill from 0 to probabilityPct
    rows
      .append('rect')
      .attr('x', x(0))
      .attr('y', (d) => (y(d.id) ?? 0) + y.bandwidth() * 0.28)
      .attr('width', (d) => Math.max(0, x(d.probabilityPct) - x(0)))
      .attr('height', Math.max(6, y.bandwidth() * 0.44))
      .attr('rx', 4)
      .attr('fill', (d) => {
        const conf = getConfidence(d.probabilityPct);
        return isDark ? conf.hexDark : conf.hexLight;
      })
      .attr('opacity', (d) => (activeTipId === d.id ? 0.34 : 0.2));

    // Disparity connector stem between 50% equilibrium and actual probability
    rows
      .append('line')
      .attr('x1', x(50))
      .attr('x2', (d) => x(d.probabilityPct))
      .attr('y1', (d) => (y(d.id) ?? 0) + y.bandwidth() / 2)
      .attr('y2', (d) => (y(d.id) ?? 0) + y.bandwidth() / 2)
      .attr('stroke', (d) => {
        const conf = getConfidence(d.probabilityPct);
        return isDark ? conf.hexDark : conf.hexLight;
      })
      .attr('stroke-width', (d) => (activeTipId === d.id ? 3.5 : 2.5))
      .attr('stroke-linecap', 'round')
      .attr('opacity', (d) =>
        activeTipId && activeTipId !== d.id ? 0.45 : 0.95
      );

    // Lollipop endpoint dot
    rows
      .append('circle')
      .attr('cx', (d) => x(d.probabilityPct))
      .attr('cy', (d) => (y(d.id) ?? 0) + y.bandwidth() / 2)
      .attr('r', (d) =>
        activeTipId === d.id ? 6.5 : d.id === bestBet.id ? 6 : 5
      )
      .attr('fill', (d) => {
        const conf = getConfidence(d.probabilityPct);
        return isDark ? conf.hexDark : conf.hexLight;
      })
      .attr('stroke', palette.circleBorder)
      .attr('stroke-width', 2)
      .attr('opacity', (d) =>
        activeTipId && activeTipId !== d.id ? 0.5 : 1
      );

    // Right-aligned tabular percentage + disparity delta
    rows
      .append('text')
      .attr('x', width - 4)
      .attr('y', (d) => (y(d.id) ?? 0) + y.bandwidth() / 2)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'end')
      .attr('fill', (d) =>
        activeTipId === d.id || d.id === bestBet.id
          ? palette.textPrimary
          : palette.textMuted
      )
      .attr('font-size', isCompact ? '11px' : '12px')
      .attr('font-weight', (d) =>
        activeTipId === d.id || d.id === bestBet.id ? '700' : '600'
      )
      .attr('font-family', 'var(--font-mono)')
      .text((d) =>
        isCompact
          ? `${d.probabilityPct}%`
          : `${d.probabilityPct}% (${d.probabilityPct - 50 >= 0 ? '+' : ''}${
              d.probabilityPct - 50
            })`
      );
  }, [sortedTips, bestBet.id, chartWidth, meanProb, isDark, activeTipId]);

  const activeTip = useMemo(
    () => sortedTips.find((t) => t.id === activeTipId) ?? null,
    [sortedTips, activeTipId]
  );

  const handleCopySummary = async () => {
    const lines = [
      `${homeTeam.name} × ${awayTeam.name} (${analysis.data.competition})`,
      `Melhor aposta: ${bestBet.marketLabel} — ${bestBet.selectionLabel} (${bestBet.probabilityPct}% · Odd justa @${bestBet.fairOdd})`,
      ...tips.map(
        (tip) =>
          `• ${tip.marketLabel}: ${tip.confidence} (${tip.selectionLabel} · ${tip.probabilityPct}% · @${tip.fairOdd})`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      aria-label="Dicas rápidas de mercado por Poisson"
      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs p-4 sm:p-5"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <h3 className="font-display text-[36px] sm:text-[40px] leading-[1.08] font-bold tracking-tight text-slate-900 dark:text-slate-100 break-words">
            Dicas de Mercado
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Leitura direta das probabilidades de Poisson para{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {homeTeam.shortCode} × {awayTeam.shortCode}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={handleCopySummary}
          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Dicas copiadas</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copiar dicas</span>
            </>
          )}
        </button>
      </div>

      {/* Best Bet Callout Strip (hairline all-around border, zero thick left bar) */}
      <div className="mt-4 rounded-xl border border-emerald-200/90 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/40 px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
            Melhor aposta sugerida · {bestBet.confidence}
          </div>
          <div className="mt-0.5 text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 break-words">
            {bestBet.marketLabel}: {bestBet.selectionLabel}
          </div>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            {bestBet.note}
          </p>
        </div>

        <div className="flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-center gap-2 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-emerald-200/60 dark:border-emerald-800/50">
          <span className="font-display text-2xl sm:text-3xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums leading-none">
            {bestBet.probabilityPct}%
          </span>
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
            Odd justa @{bestBet.fairOdd}
          </span>
        </div>
      </div>

      {/* D3.js Probability Disparity Chart */}
      <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 mb-2.5">
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
              Disparidade de probabilidades entre mercados (D3.js)
            </h4>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {activeTip ? (
                <span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {activeTip.marketLabel}
                  </span>{' '}
                  · {activeTip.selectionLabel} ·{' '}
                  <span className="font-mono tabular-nums">
                    {activeTip.probabilityPct}% ({formatDeltaPp(activeTip.probabilityPct)})
                  </span>{' '}
                  · Odd @{activeTip.fairOdd}
                </span>
              ) : (
                <span>
                  Traço sólido indica o desvio de cada mercado em relação à linha de 50%.
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span>
              Amplitude:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {spreadPp} p.p.
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Média:{' '}
              <strong className="text-sky-700 dark:text-sky-400">
                {Math.round(meanProb)}%
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Extremos:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {lowestTip.probabilityPct}%–{leaderTip.probabilityPct}%
              </strong>
            </span>
          </div>
        </div>

        <div ref={chartWrapperRef} className="w-full overflow-hidden">
          <svg
            ref={svgRef}
            role="img"
            aria-label={`Gráfico D3.js mostrando a disparidade de probabilidades entre ${sortedTips.length} mercados de ${homeTeam.shortCode} contra ${awayTeam.shortCode}, variando de ${lowestTip.probabilityPct}% a ${leaderTip.probabilityPct}%`}
            className="w-full block select-none"
          />
        </div>
      </div>

      {/* Quick Market Tips Grid */}
      <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {tips.map((tip) => {
          const conf = getConfidence(tip.probabilityPct);
          const isBest = tip.id === bestBet.id;
          const isActive = activeTipId === tip.id;
          return (
            <div
              key={tip.id}
              onMouseEnter={() => setActiveTipId(tip.id)}
              onMouseLeave={() => setActiveTipId(null)}
              className={`rounded-xl border px-3.5 py-3 flex flex-col justify-between gap-2 transition-colors ${
                isActive
                  ? 'border-slate-400 dark:border-slate-600 bg-slate-100/70 dark:bg-slate-800/70'
                  : isBest
                    ? 'border-emerald-300/90 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/20'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
              }`}
            >
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {tip.marketLabel}:{' '}
                    <span className={conf.textClass}>{tip.confidence}</span>
                  </span>
                  <span className="font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                    {tip.probabilityPct}%
                  </span>
                </div>

                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="truncate font-medium">{tip.selectionLabel}</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    @{tip.fairOdd}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div
                  className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${conf.barClass}`}
                    style={{ width: `${tip.probabilityPct}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {tip.note}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
