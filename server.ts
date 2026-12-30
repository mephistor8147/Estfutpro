import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  ChampionshipScope,
  MultipleDayFilter,
  SearchPreferences,
} from './src/types/football.js';
import {
  analyzeMatchService,
  calibrateMultipleTipWithAiService,
  calibrateSuperCombinedTipWithAiService,
  checkMultipleResultsService,
  getDailyBettingMatchesService,
  getFixturesService,
  getLiveScoresService,
  getSerieAMultipleService,
  getSuperCombinedTipService,
  parseBetSlipImageService,
  resolveApiError,
  resolveGeminiApiKey,
} from './src/lib/analyzeService.js';
import {
  formatKickoffWindowLabel,
  sanitizeTimeHHMM,
} from './src/lib/kickoffTimeFilter.js';
import { searchTeamMatchesViaEspn } from './src/lib/espnProvider.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: 'express',
      hasGeminiKey: Boolean(resolveGeminiApiKey()),
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/fixtures', async (req, res) => {
    try {
      const rawLeagueSlug =
        typeof req.body?.leagueSlug === 'string' ? req.body.leagueSlug.trim() : '';
      const result = await getFixturesService({
        scope: (req.body?.scope as ChampionshipScope) || 'brasil',
        leagueSlug: rawLeagueSlug && rawLeagueSlug !== 'all' ? rawLeagueSlug : undefined,
        forceRefresh: Boolean(req.body?.forceRefresh),
        searchPreferences: req.body?.searchPreferences as Partial<SearchPreferences> | undefined,
      });
      res.json(result);
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível buscar jogos atualizados no momento.'
      );
      if (status !== 429) {
        console.error('Error fetching fixtures:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/search-team-matches', async (req, res) => {
    try {
      const team = String(req.body?.team || '').trim();
      const competition = String(req.body?.competition || '').trim();
      if (!team || team.length < 2) {
        res
          .status(400)
          .json({ error: 'Digite pelo menos 2 letras do nome do time.' });
        return;
      }

      const result = await searchTeamMatchesViaEspn(team, competition);
      if (result.matches.length > 0) {
        res.json(result);
        return;
      }

      // Fallback: check current fixtures (ESPN + Flashscore) matching the team name
      const norm = (s: string) =>
        s
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();
      const q = norm(team);
      const fixturesResp = await getFixturesService({ scope: 'todos' });
      const matched = fixturesResp.fixtures.filter(
        (f) => norm(f.homeTeam).includes(q) || norm(f.awayTeam).includes(q)
      );
      const matchedByComp = competition
        ? matched.filter((f) => {
            const c = norm(competition);
            const fc = norm(f.competition);
            return fc.includes(c) || c.includes(fc);
          })
        : matched;
      const list = (matchedByComp.length > 0 ? matchedByComp : matched).slice(
        0,
        10
      );

      res.json({
        team: result.team,
        matches: list.map((f) => ({
          ...f,
          state: f.dateLabel.toLowerCase().includes('ao vivo') ? 'in' : 'pre',
        })),
        filteredByCompetition: Boolean(competition),
        usedCompetitionFallback: Boolean(
          competition && matchedByComp.length === 0 && matched.length > 0
        ),
        updatedAt: new Date().toISOString(),
      });
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível buscar partidas para este time agora.'
      );
      if (status !== 429) {
        console.error('Error searching team matches:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  app.all('/api/bets-today', async (req, res) => {
    try {
      const forceRefresh =
        Boolean(req.body?.forceRefresh) || req.query?.refresh === '1';
      const oddsMarginRaw = req.body?.oddsMarginPct ?? req.query?.oddsMarginPct;
      const oddsMarginPct =
        oddsMarginRaw !== undefined ? Number(oddsMarginRaw) : 5;
      const includeLive =
        req.body?.includeLive !== undefined
          ? Boolean(req.body.includeLive)
          : req.query?.includeLive !== '0';
      const favoriteLeagues = Array.isArray(req.body?.favoriteLeagues)
        ? req.body.favoriteLeagues
        : [];

      const result = await getDailyBettingMatchesService({
        forceRefresh,
        oddsMarginPct: Number.isFinite(oddsMarginPct) ? oddsMarginPct : 5,
        includeLive,
        favoriteLeagues,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível carregar os jogos de hoje com odds no momento.'
      );
      if (status !== 429) {
        console.error('Error fetching daily betting matches:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/analyze', async (req, res) => {
    try {
      const homeTeam = String(req.body?.homeTeam || '').trim();
      const awayTeam = String(req.body?.awayTeam || '').trim();
      const competition = String(req.body?.competition || '').trim();

      if (!homeTeam || !awayTeam) {
        res.status(400).json({ error: 'Informe o Time Mandante e o Time Visitante.' });
        return;
      }

      const payload = await analyzeMatchService({
        homeTeam,
        awayTeam,
        competition,
        forceRefresh: Boolean(req.body?.forceRefresh),
      });

      res.json(payload);
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Erro ao buscar dados estatísticos atualizados na Internet. Tente novamente.'
      );
      if (status !== 429) {
        console.error('Error analyzing match:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  app.all('/api/serie-a-multiple', async (req, res) => {
    try {
      const forceRefresh =
        Boolean(req.body?.forceRefresh) || req.query?.refresh === '1';
      const league =
        typeof req.body?.league === 'string'
          ? req.body.league
          : typeof req.query?.league === 'string'
            ? req.query.league
            : 'today';
      const countRaw = req.body?.count ?? req.query?.count ?? 3;
      const rawDayFilter =
        typeof req.body?.dayFilter === 'string'
          ? req.body.dayFilter
          : typeof req.query?.dayFilter === 'string'
            ? req.query.dayFilter
            : undefined;
      const onlyToday =
        Boolean(req.body?.onlyToday) || req.query?.onlyToday === '1';
      const dayFilter: MultipleDayFilter =
        rawDayFilter === 'today' || rawDayFilter === 'tomorrow' || rawDayFilter === 'all'
          ? rawDayFilter
          : onlyToday
            ? 'today'
            : 'all';

      const startTime = sanitizeTimeHHMM(
        typeof req.body?.startTime === 'string'
          ? req.body.startTime
          : typeof req.query?.startTime === 'string'
            ? req.query.startTime
            : ''
      );
      const endTime = sanitizeTimeHHMM(
        typeof req.body?.endTime === 'string'
          ? req.body.endTime
          : typeof req.query?.endTime === 'string'
            ? req.query.endTime
            : ''
      );
      const kickoffWindow =
        startTime || endTime
          ? {
              ...(startTime ? { startTime } : {}),
              ...(endTime ? { endTime } : {}),
            }
          : undefined;

      const tip = await getSerieAMultipleService(
        forceRefresh,
        league,
        Number(countRaw),
        dayFilter,
        kickoffWindow
      );
      res.json(tip);
    } catch (error: any) {
      if (error?.message === 'NO_TIME_WINDOW_MULTIPLE_MATCHES') {
        const startTime = sanitizeTimeHHMM(
          typeof req.body?.startTime === 'string'
            ? req.body.startTime
            : typeof req.query?.startTime === 'string'
              ? req.query.startTime
              : ''
        );
        const endTime = sanitizeTimeHHMM(
          typeof req.body?.endTime === 'string'
            ? req.body.endTime
            : typeof req.query?.endTime === 'string'
              ? req.query.endTime
              : ''
        );
        const label = formatKickoffWindowLabel(startTime, endTime);
        res.status(404).json({
          error: label
            ? `Nenhum jogo encontrado no horário de ${label} (Brasília) para este filtro. Ajuste o intervalo no painel Admin ou tente outro dia.`
            : 'Nenhum jogo encontrado na faixa de horário configurada. Ajuste o intervalo no painel Admin.',
        });
        return;
      }
      if (error?.message === 'NO_TOMORROW_MULTIPLE_MATCHES') {
        res.status(404).json({
          error:
            'Nenhum jogo encontrado para amanhã nesta competição no calendário oficial. Experimente "Jogos de Amanhã (Mundial)" ou desative o filtro de dia.',
        });
        return;
      }
      if (error?.message === 'NO_TODAY_MULTIPLE_MATCHES') {
        res.status(404).json({
          error:
            'Nenhum jogo futuro agendado para hoje nesta competição. Desative "Somente hoje" para ver os próximos jogos ou selecione "Jogos de Hoje (Mundial)".',
        });
        return;
      }
      if (
        error?.message === 'NO_UPCOMING_MULTIPLE_MATCHES' ||
        error?.message === 'NO_UPCOMING_SERIE_A_MATCHES'
      ) {
        res.status(404).json({
          error:
            'Nenhum jogo futuro encontrado para esta competição no calendário oficial neste momento. Selecione outra liga ou "Principais do Mundo".',
        });
        return;
      }
      const { status, message } = resolveApiError(
        error,
        'Não foi possível calcular a múltipla desta competição agora.'
      );
      console.error('Error building multiple tip:', error?.message || error);
      res.status(status).json({ error: message });
    }
  });

  app.all('/api/super-combined-tip', async (req, res) => {
    try {
      const forceRefresh =
        Boolean(req.body?.forceRefresh) || req.query?.refresh === '1';
      const tip = await getSuperCombinedTipService(forceRefresh);
      res.setHeader('Cache-Control', 'no-store');
      res.json(tip);
    } catch (error: any) {
      if (error?.message === 'NO_SUPER_COMBINED_MATCHES') {
        res.status(404).json({
          error:
            'Nenhum confronto futuro encontrado no calendário oficial neste momento para montar a Super Dica Combinada.',
        });
        return;
      }
      const { status, message } = resolveApiError(
        error,
        'Não foi possível calcular a Super Dica Combinada agora.'
      );
      console.error('Error building super combined tip:', error?.message || error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/tips-ai-calibrate', async (req, res) => {
    try {
      const tip = req.body?.tip;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const feedback =
        req.body?.feedback && typeof req.body.feedback === 'object'
          ? req.body.feedback
          : undefined;
      if (!tip || !Array.isArray(tip?.legs) || tip.legs.length === 0) {
        res.status(400).json({ error: 'Envie uma dica válida para calibração por IA.' });
        return;
      }
      const calibrated = await calibrateMultipleTipWithAiService(
        tip,
        forceRefresh,
        feedback
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(calibrated);
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível calibrar as dicas com IA para os campeonatos agora.'
      );
      if (status !== 429) {
        console.error('Error calibrating multiple tip with AI:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/super-tip-ai-calibrate', async (req, res) => {
    try {
      const tip = req.body?.tip;
      const forceRefresh = Boolean(req.body?.forceRefresh);
      if (!tip || !Array.isArray(tip?.multiMatchLegs) || tip.multiMatchLegs.length === 0) {
        res.status(400).json({ error: 'Envie uma Super Dica válida para calibração por IA.' });
        return;
      }
      const calibrated = await calibrateSuperCombinedTipWithAiService(tip, forceRefresh);
      res.setHeader('Cache-Control', 'no-store');
      res.json(calibrated);
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível calibrar a Super Dica com IA agora.'
      );
      if (status !== 429) {
        console.error('Error calibrating super tip with AI:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/multiple-results', async (req, res) => {
    try {
      const legs = Array.isArray(req.body?.legs) ? req.body.legs : [];
      const results = await checkMultipleResultsService(legs);
      res.json({ results, checkedAt: new Date().toISOString() });
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível verificar os placares das múltiplas na ESPN.'
      );
      console.error('Error checking multiple results:', error?.message || error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/live-scores', async (req, res) => {
    try {
      const matches = Array.isArray(req.body?.matches) ? req.body.matches : [];
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const allowWebFallback = Boolean(req.body?.allowWebFallback);
      const results = await getLiveScoresService(matches, {
        forceRefresh,
        allowWebFallback,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ results, checkedAt: new Date().toISOString() });
    } catch (error: any) {
      const { status, message } = resolveApiError(
        error,
        'Não foi possível buscar os placares ao vivo na web no momento.'
      );
      console.error('Error fetching live scores:', error?.message || error);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/parse-bet-image', async (req, res) => {
    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType =
        typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined;
      const ocrText =
        typeof req.body?.ocrText === 'string' ? req.body.ocrText.trim() : undefined;

      if (!imageBase64 && !ocrText) {
        res.status(400).json({ error: 'Envie uma imagem do bilhete de aposta.' });
        return;
      }

      const parsed = await parseBetSlipImageService({
        imageBase64: imageBase64 || undefined,
        mimeType,
        ocrText,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(parsed);
    } catch (error: any) {
      if (error?.message === 'INVALID_IMAGE_TYPE') {
        res.status(400).json({
          error: 'Formato de imagem não suportado. Use PNG, JPG ou WebP.',
        });
        return;
      }
      if (error?.message === 'IMAGE_TOO_LARGE') {
        res.status(413).json({
          error: 'Imagem muito grande. Envie um arquivo menor ou print recortado.',
        });
        return;
      }
      const { status, message } = resolveApiError(
        error,
        'Não foi possível ler os dados do bilhete na imagem agora. Tente novamente ou preencha manualmente.'
      );
      if (status !== 429) {
        console.error('Error parsing bet slip image:', error?.message || error);
      }
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CampoStats server listening on http://localhost:${PORT}`);
  });
}

startServer();
