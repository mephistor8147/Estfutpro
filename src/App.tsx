import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertCircle,
  BarChart2,
  Bell,
  BookmarkCheck,
  CalendarDays,
  Check,
  ChevronDown,
  Compass,
  Flame,
  Layers,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Target,
  Ticket,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  completeGoogleRedirectSignIn,
  formatFirebaseAuthError,
  signInWithGooglePopup,
  signOutFirebase,
} from './firebase.ts';
import {
  cashOutUserMultipleSlip,
  checkUserIsAdmin,
  createUserAnalysis,
  createUserMultiple,
  DEFAULT_APP_GLOBAL_CONFIG,
  DEFAULT_NOTIFICATION_PREFERENCES,
  DEFAULT_SEARCH_PREFERENCES,
  deleteUserAnalysis,
  deleteUserMultiple,
  ensureBootstrappedAdminGrant,
  fetchOnlineUsersCount,
  getUserPrimaryEmail,
  isBootstrappedAdminEmail,
  migrateLocalDataToFirestore,
  removeUserPresence,
  sanitizeDocId,
  saveUserPreferences,
  subscribeAppGlobalConfig,
  subscribeCurrentUserAccount,
  subscribeUserAnalyses,
  subscribeUserMultiples,
  subscribeUserPreferences,
  updateUserAnalysisScore,
  updateUserMultipleSlip,
  upsertUserAccountRecord,
  upsertUserPresence,
  upsertUserProfile,
} from './lib/firestoreSync.ts';
import { dispatchAppNotification } from './lib/notifications.ts';
import {
  formatKickoffWindowLabel,
  sanitizeTimeHHMM,
} from './lib/kickoffTimeFilter.ts';
import { calculatePoissonModel } from './lib/poisson.ts';
import { MULTIPLE_COMPETITIONS } from './lib/competitions.ts';
import { CompetitionFlag } from './components/CompetitionFlag.tsx';
import { TeamCrest } from './components/TeamCrest.tsx';
import { ProbabilityHero } from './components/ProbabilityHero.tsx';
import { QuickMarketTips } from './components/QuickMarketTips.tsx';
import { ModulesView } from './components/ModulesView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import {
  BettingMenuView,
  type BetSlipSelection,
} from './components/BettingMenuView.tsx';
import {
  SuperCombinedTipCard,
  type SaveSuperCombinedPayload,
} from './components/SuperCombinedTipCard.tsx';
import {
  SerieAMultipleCard,
  type SaveCombinedMultiplePayload,
  type SaveMultiplePayload,
} from './components/SerieAMultipleCard.tsx';
import {
  FixtureTipBuilderModal,
  type FixtureTipBuilderMode,
  type SaveCustomFixtureSlipPayload,
} from './components/FixtureTipBuilderModal.tsx';
import type {
  AnalysisResponsePayload,
  AppGlobalConfig,
  AppSettings,
  CompetitionFeedbackPreference,
  CompetitionVariableWeights,
  DailyBetOddsMatch,
  DailyBetsResponse,
  InAppNotificationItem,
  LiveMatchScore,
  LiveScoreMatchResult,
  LiveScoreQueryItem,
  MultipleBetType,
  MultipleDayFilter,
  MultipleHistoryItem,
  MultipleLegStatus,
  MultipleTipStatus,
  PredictionHistoryItem,
  SerieAMultipleLeg,
  SerieAMultipleTip,
  SuggestedFixture,
  SuperCombinedTip,
  TeamMatchSearchItem,
  TeamMatchSearchResponse,
  TipCalibrationFeedbackPayload,
  TipCalibrationHistoricalStats,
  UserAccountRecord,
} from './types/football.ts';

type AppTab =
  | 'analyzer'
  | 'betting'
  | 'tips'
  | 'fixtures'
  | 'modules'
  | 'history'
  | 'settings'
  | 'profile'
  | 'admin';
type ThemeMode = 'light' | 'dark';

const STORAGE_SETTINGS_KEY = 'campostats_settings_v1';
const STORAGE_HISTORY_KEY = 'campostats_history_v1';
const STORAGE_MULTIPLE_HISTORY_KEY = 'campostats_multiple_history_v1';
const STORAGE_THEME_KEY = 'campostats_theme_v1';
const STORAGE_TIP_FEEDBACK_KEY = 'campostats_tip_feedback_v1';
const STORAGE_NOTIFIED_SUPER_TIP_KEY = 'campostats_notified_super_tip_v1';

const DEFAULT_COMPETITION_WEIGHTS: CompetitionVariableWeights = {
  recentFormWeight: 0.35,
  homeAdvantageMultiplier: 1.08,
  standingsMotivationWeight: 1.0,
  injuriesRotationWeight: 1.0,
  marketCautionFloorPct: 64,
};

function classifyMarketTypeForFeedback(marketLabel: string): string {
  const m = marketLabel.toLowerCase();
  if (m.includes('dupla chance')) return 'Dupla chance';
  if (m.includes('vitória')) return 'Vitória seca';
  if (m.includes('mais de 3,5')) return 'Mais de 3,5 gols';
  if (m.includes('menos de 3,5')) return 'Menos de 3,5 gols';
  if (m.includes('mais de 2,5')) return 'Mais de 2,5 gols';
  if (m.includes('menos de 2,5')) return 'Menos de 2,5 gols';
  if (m.includes('mais de 1,5')) return 'Mais de 1,5 gols';
  if (m.includes('menos de 1,5')) return 'Menos de 1,5 gols';
  if (m.includes('ambas marcam')) return 'Ambas marcam';
  if (m.includes('cart') || m.includes('escant')) return 'Cartões / Escanteios';
  return 'Outros mercados';
}

function computeTipCalibrationHistoricalStats(
  leagueSlug: string,
  competitionLabel: string,
  historyItems: MultipleHistoryItem[]
): TipCalibrationHistoricalStats {
  let wonSlips = 0;
  let lostSlips = 0;
  let wonLegs = 0;
  let lostLegs = 0;
  let competitionSlips = 0;
  let competitionWonLegs = 0;
  let competitionLostLegs = 0;

  const marketTallies = new Map<string, { won: number; lost: number }>();
  const normSlug = leagueSlug.toLowerCase().trim();
  const normComp = competitionLabel.toLowerCase().trim();

  for (const item of historyItems) {
    if (item.status === 'won') wonSlips += 1;
    else if (item.status === 'lost') lostSlips += 1;

    const itemSlug = String(item.leagueSlug || '').toLowerCase().trim();
    const itemComp = String(item.competition || '').toLowerCase().trim();
    const matchesLeague =
      normSlug !== 'today' &&
      normSlug !== 'tomorrow' &&
      normSlug !== 'world' &&
      (itemSlug === normSlug || (normComp.length > 3 && itemComp === normComp));

    if (matchesLeague) competitionSlips += 1;

    for (const leg of item.legs || []) {
      const legWon = leg.status === 'won';
      const legLost = leg.status === 'lost';
      if (!legWon && !legLost) continue;

      if (legWon) wonLegs += 1;
      else lostLegs += 1;

      const legMatchesComp =
        matchesLeague ||
        String(leg.leagueSlug || '').toLowerCase().trim() === normSlug ||
        (normComp.length > 3 &&
          String(leg.competition || '').toLowerCase().includes(normComp));

      if (legMatchesComp) {
        if (legWon) competitionWonLegs += 1;
        else competitionLostLegs += 1;
      }

      const marketType = classifyMarketTypeForFeedback(leg.marketLabel || '');
      const prev = marketTallies.get(marketType) ?? { won: 0, lost: 0 };
      if (legWon) prev.won += 1;
      else prev.lost += 1;
      marketTallies.set(marketType, prev);
    }
  }

  const totalResolvedLegs = wonLegs + lostLegs;
  const compResolvedLegs = competitionWonLegs + competitionLostLegs;

  const weakMarkets = Array.from(marketTallies.entries())
    .filter(([, counts]) => counts.won + counts.lost >= 1)
    .map(([marketType, counts]) => {
      const total = counts.won + counts.lost;
      return {
        marketType,
        won: counts.won,
        lost: counts.lost,
        hitRatePct: Math.round((counts.won / total) * 100),
      };
    })
    .sort((a, b) => a.hitRatePct - b.hitRatePct || b.lost - a.lost)
    .slice(0, 4);

  return {
    totalSlips: historyItems.length,
    wonSlips,
    lostSlips,
    wonLegs,
    lostLegs,
    hitRatePct:
      totalResolvedLegs > 0
        ? Math.round((wonLegs / totalResolvedLegs) * 100)
        : null,
    competitionSlips,
    competitionWonLegs,
    competitionLostLegs,
    competitionHitRatePct:
      compResolvedLegs > 0
        ? Math.round((competitionWonLegs / compResolvedLegs) * 100)
        : null,
    weakMarkets,
  };
}

function buildTipCalibrationFeedback(
  leagueSlug: string,
  competitionLabel: string,
  historyItems: MultipleHistoryItem[],
  feedbackEntry?: CompetitionFeedbackPreference,
  globalDefaults?: { recentFormWeight: number; homeAdvantageMultiplier: number }
): TipCalibrationFeedbackPayload {
  const historicalStats = computeTipCalibrationHistoricalStats(
    leagueSlug,
    competitionLabel,
    historyItems
  );
  const fallbackWeights: CompetitionVariableWeights = {
    ...DEFAULT_COMPETITION_WEIGHTS,
    recentFormWeight:
      globalDefaults?.recentFormWeight ?? DEFAULT_COMPETITION_WEIGHTS.recentFormWeight,
    homeAdvantageMultiplier:
      globalDefaults?.homeAdvantageMultiplier ??
      DEFAULT_COMPETITION_WEIGHTS.homeAdvantageMultiplier,
  };

  return {
    leagueSlug,
    competitionLabel,
    rating: feedbackEntry?.rating ?? null,
    note: feedbackEntry?.note?.trim() || undefined,
    preferredWeights: feedbackEntry?.weights ?? fallbackWeights,
    historicalStats,
  };
}

const DEFAULT_SETTINGS: AppSettings = {
  championshipScope: 'brasil',
  updateMode: 'auto',
  activeModules: {
    lastFive: true,
    headToHead: true,
    standings: true,
    poisson: true,
    goalsAndBtts: true,
    corners: true,
    cards: true,
    contextFactors: true,
  },
  recentFormWeight: 0.35,
  homeAdvantageMultiplier: 1.12,
  searchPreferences: DEFAULT_SEARCH_PREFERENCES,
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
};

const QUICK_LEAGUES = [
  'Brasileirão Série A',
  'Brasileirão Série B',
  'Copa do Brasil',
  'Copa Libertadores',
  'Copa Sul-Americana',
  'Premier League',
  'UEFA Champions League',
  'La Liga',
  'Serie A Itália',
  'Bundesliga',
  'Ligue 1',
  'Liga Portugal',
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('analyzer');
  const [isMobileMoreOpen, setIsMobileMoreOpen] = useState(false);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
      if (
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ) {
        return 'dark';
      }
    } catch {
      // Ignore storage errors
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          activeModules: {
            ...DEFAULT_SETTINGS.activeModules,
            ...parsed.activeModules,
          },
          searchPreferences: {
            ...DEFAULT_SETTINGS.searchPreferences,
            ...parsed.searchPreferences,
            sortBy:
              parsed.searchPreferences?.sortBy === 'league' ? 'league' : 'time',
            favoriteLeagues: Array.isArray(parsed.searchPreferences?.favoriteLeagues)
              ? parsed.searchPreferences.favoriteLeagues
              : [],
          },
          notifications: {
            ...DEFAULT_SETTINGS.notifications,
            ...parsed.notifications,
          },
        };
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_SETTINGS;
  });

  const [history, setHistory] = useState<PredictionHistoryItem[]>([]);
  const [multipleHistory, setMultipleHistory] = useState<MultipleHistoryItem[]>([]);

  const [historyInitialSection, setHistoryInitialSection] = useState<
    'multiple' | 'analysis'
  >('multiple');
  const [isCheckingMultipleResults, setIsCheckingMultipleResults] = useState(false);
  const [multipleCheckMessage, setMultipleCheckMessage] = useState<string | null>(
    null
  );
  const [liveScoresUpdatedAt, setLiveScoresUpdatedAt] = useState<string | null>(null);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [firestoreError, setFirestoreError] = useState<Error | null>(null);

  const [globalConfig, setGlobalConfig] = useState<AppGlobalConfig>(
    DEFAULT_APP_GLOBAL_CONFIG
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminCheckDoneForUid, setAdminCheckDoneForUid] = useState<string | null>(
    null
  );
  const [userAccount, setUserAccount] = useState<UserAccountRecord | null>(null);
  const [onlineUsersCount, setOnlineUsersCount] = useState<number | null>(null);
  const [notificationsList, setNotificationsList] = useState<InAppNotificationItem[]>(
    []
  );
  const [dailyBets, setDailyBets] = useState<DailyBetsResponse | null>(null);
  const [isLoadingDailyBets, setIsLoadingDailyBets] = useState(false);
  const [dailyBetsError, setDailyBetsError] = useState<string | null>(null);

  const historyRef = useRef(history);
  historyRef.current = history;
  const multipleHistoryRef = useRef(multipleHistory);
  multipleHistoryRef.current = multipleHistory;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const authUserRef = useRef(authUser);
  authUserRef.current = authUser;
  const migratedUidRef = useRef<string | null>(null);
  const historyOwnerUidRef = useRef<string | null>(null);
  const loadedAnalysesUidRef = useRef<string | null>(null);
  const loadedMultiplesUidRef = useRef<string | null>(null);
  const skipCloudPrefWriteRef = useRef(false);
  const modulesDetailsRef = useRef<HTMLDivElement | null>(null);
  const hasUserChangedMultipleCountRef = useRef(false);
  const hasStoredSettingsRef = useRef<boolean>(
    (() => {
      try {
        return Boolean(localStorage.getItem(STORAGE_SETTINGS_KEY));
      } catch {
        return false;
      }
    })()
  );

  const pushNotification = useCallback(
    (
      payload: {
        title: string;
        message: string;
        category: InAppNotificationItem['category'];
      },
      forceTest = false
    ) => {
      const item = dispatchAppNotification(
        settingsRef.current.notifications,
        payload,
        forceTest
      );
      if (!item) return;
      setNotificationsList((prev) => [item, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setNotificationsList((prev) => prev.filter((n) => n.id !== item.id));
      }, 6500);
    },
    []
  );

  if (firestoreError) {
    throw firestoreError;
  }

  useEffect(() => {
    const unsubGlobal = subscribeAppGlobalConfig((cfg) => {
      setGlobalConfig(cfg);
      if (!hasUserChangedMultipleCountRef.current) {
        setSelectedMultipleCount(cfg.defaultMultipleCount);
      }
      if (!hasStoredSettingsRef.current && !authUserRef.current) {
        setSettings((prev) => ({
          ...prev,
          championshipScope: cfg.defaultChampionshipScope,
          searchPreferences: {
            ...prev.searchPreferences,
            window: cfg.defaultSearchWindow,
          },
        }));
      }
    });
    return () => unsubGlobal();
  }, []);

  useEffect(() => {
    void completeGoogleRedirectSignIn().catch((err) => {
      setAuthError(formatFirebaseAuthError(err));
    });

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      const prevUid = authUserRef.current?.uid ?? null;
      setAuthUser(user);
      setIsAuthReady(true);

      try {
        localStorage.removeItem(STORAGE_HISTORY_KEY);
        localStorage.removeItem(STORAGE_MULTIPLE_HISTORY_KEY);
      } catch {
        // Ignore storage errors
      }

      if (user && !user.emailVerified) {
        setAuthError(
          'Sua conta Google precisa estar com e-mail verificado para sincronizar com o banco de dados.'
        );
      } else {
        setAuthError(null);
      }
      if (!user || !user.emailVerified) {
        migratedUidRef.current = null;
        historyOwnerUidRef.current = null;
        loadedAnalysesUidRef.current = null;
        loadedMultiplesUidRef.current = null;
        historyRef.current = [];
        multipleHistoryRef.current = [];
        setHistory([]);
        setMultipleHistory([]);
        setLiveScoresUpdatedAt(null);
        setMultipleCheckMessage(null);
      } else if (prevUid !== user.uid) {
        historyOwnerUidRef.current = user.uid;
        loadedAnalysesUidRef.current = null;
        loadedMultiplesUidRef.current = null;
        try {
          const cachedHistoryRaw = localStorage.getItem(
            `${STORAGE_HISTORY_KEY}_${user.uid}`
          );
          const cachedMultiplesRaw = localStorage.getItem(
            `${STORAGE_MULTIPLE_HISTORY_KEY}_${user.uid}`
          );
          const nextHistory = cachedHistoryRaw ? JSON.parse(cachedHistoryRaw) : [];
          const nextMultiples = cachedMultiplesRaw
            ? JSON.parse(cachedMultiplesRaw)
            : [];
          historyRef.current = Array.isArray(nextHistory) ? nextHistory : [];
          multipleHistoryRef.current = Array.isArray(nextMultiples)
            ? nextMultiples
            : [];
          setHistory(historyRef.current);
          setMultipleHistory(multipleHistoryRef.current);
        } catch {
          historyRef.current = [];
          multipleHistoryRef.current = [];
          setHistory([]);
          setMultipleHistory([]);
        }
        setLiveScoresUpdatedAt(null);
        setMultipleCheckMessage(null);
      }

      if (!user) {
        setIsAdmin(false);
        setAdminCheckDoneForUid(null);
        setUserAccount(null);
      } else if (
        user.emailVerified &&
        isBootstrappedAdminEmail(getUserPrimaryEmail(user))
      ) {
        setIsAdmin(true);
        setAdminCheckDoneForUid(user.uid);
      } else {
        void checkUserIsAdmin(user).then((flag) => {
          setIsAdmin(flag);
          setAdminCheckDoneForUid(user.uid);
        });
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const canSeeHistory = Boolean(authUser && authUser.emailVerified);
    if (
      authUser &&
      adminCheckDoneForUid === authUser.uid &&
      !isAdmin &&
      activeTab === 'admin'
    ) {
      setActiveTab('profile');
    } else if ((!authUser || isAdmin) && activeTab === 'profile') {
      setActiveTab(isAdmin ? 'admin' : 'analyzer');
    } else if (isAuthReady && !canSeeHistory && activeTab === 'history') {
      setActiveTab('analyzer');
    } else if (
      activeTab === 'betting' &&
      !globalConfig.bettingMenuEnabled &&
      !isAdmin
    ) {
      setActiveTab('analyzer');
    }
  }, [
    isAuthReady,
    authUser,
    adminCheckDoneForUid,
    isAdmin,
    activeTab,
    globalConfig.bettingMenuEnabled,
  ]);

  useEffect(() => {
    if (!isAuthReady || !authUser || !authUser.emailVerified) {
      return;
    }

    const uid = authUser.uid;
    let cancelled = false;

    const initCloudSync = async () => {
      try {
        await upsertUserProfile(authUser);
        await upsertUserAccountRecord(
          authUser,
          {
            analysesCount: historyRef.current.length,
            multiplesCount: multipleHistoryRef.current.length,
          },
          { preserveExistingCounts: true }
        );
        await ensureBootstrappedAdminGrant(authUser);
        if (migratedUidRef.current !== uid) {
          migratedUidRef.current = uid;
          await migrateLocalDataToFirestore(uid, {
            settings: settingsRef.current,
            theme: themeRef.current,
          });
        }
      } catch (err) {
        if (!cancelled && authUserRef.current?.uid === uid) {
          setFirestoreError(
            err instanceof Error ? err : new Error(String(err))
          );
        }
      }
    };

    void initCloudSync();

    const unsubAccount = subscribeCurrentUserAccount(uid, (acc) => {
      if (cancelled || authUserRef.current?.uid !== uid) return;
      setUserAccount(acc);
      if (
        acc?.role === 'admin' ||
        isBootstrappedAdminEmail(getUserPrimaryEmail(authUser))
      ) {
        setIsAdmin(true);
      }
    });

    const unsubPrefs = subscribeUserPreferences(
      uid,
      (prefs) => {
        if (cancelled || authUserRef.current?.uid !== uid || !prefs) return;
        skipCloudPrefWriteRef.current = true;
        setSettings(prefs.settings);
        setTheme(prefs.theme);
      },
      (err) => {
        if (!cancelled && authUserRef.current?.uid === uid) {
          setFirestoreError(err);
        }
      }
    );

    const unsubAnalyses = subscribeUserAnalyses(
      uid,
      (items) => {
        if (cancelled || authUserRef.current?.uid !== uid) return;
        loadedAnalysesUidRef.current = uid;
        historyOwnerUidRef.current = uid;
        historyRef.current = items;
        setHistory(items);
      },
      (err) => {
        if (!cancelled && authUserRef.current?.uid === uid) {
          setFirestoreError(err);
        }
      }
    );

    const unsubMultiples = subscribeUserMultiples(
      uid,
      (items) => {
        if (cancelled || authUserRef.current?.uid !== uid) return;
        loadedMultiplesUidRef.current = uid;
        historyOwnerUidRef.current = uid;
        multipleHistoryRef.current = items;
        setMultipleHistory(items);
      },
      (err) => {
        if (!cancelled && authUserRef.current?.uid === uid) {
          setFirestoreError(err);
        }
      }
    );

    return () => {
      cancelled = true;
      unsubAccount();
      unsubPrefs();
      unsubAnalyses();
      unsubMultiples();
    };
  }, [isAuthReady, authUser]);

  useEffect(() => {
    if (!isAuthReady || !authUser || !authUser.emailVerified) return;
    const uid = authUser.uid;
    if (
      loadedAnalysesUidRef.current !== uid ||
      loadedMultiplesUidRef.current !== uid
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (authUserRef.current?.uid !== uid) return;
      void upsertUserAccountRecord(authUser, {
        analysesCount: history.length,
        multiplesCount: multipleHistory.length,
      }).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isAuthReady, authUser, history.length, multipleHistory.length]);

  const handleSignInGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGooglePopup();
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setAuthError(formatFirebaseAuthError(err));
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    const signingOutUid = authUserRef.current?.uid ?? null;
    setAuthError(null);
    setIsSigningOut(true);
    try {
      if (signingOutUid) {
        await removeUserPresence(signingOutUid);
      }
      await signOutFirebase();
      migratedUidRef.current = null;
      historyOwnerUidRef.current = null;
      loadedAnalysesUidRef.current = null;
      loadedMultiplesUidRef.current = null;
      historyRef.current = [];
      multipleHistoryRef.current = [];
      setIsAdmin(false);
      setAdminCheckDoneForUid(null);
      setUserAccount(null);
      setOnlineUsersCount(null);
      setHistory([]);
      setMultipleHistory([]);
      setLiveScoresUpdatedAt(null);
      setMultipleCheckMessage(null);
      try {
        localStorage.removeItem(STORAGE_HISTORY_KEY);
        localStorage.removeItem(STORAGE_MULTIPLE_HISTORY_KEY);
        if (signingOutUid) {
          localStorage.removeItem(`${STORAGE_HISTORY_KEY}_${signingOutUid}`);
          localStorage.removeItem(
            `${STORAGE_MULTIPLE_HISTORY_KEY}_${signingOutUid}`
          );
        }
      } catch {
        // Ignore storage errors
      }
      setIsMobileMoreOpen(false);
      setActiveTab((prev) =>
        prev === 'profile' || prev === 'admin' || prev === 'history'
          ? 'analyzer'
          : prev
      );
      pushNotification(
        {
          title: 'Sessão encerrada',
          message: 'Você saiu da sua conta com segurança.',
          category: 'system',
        },
        true
      );
    } catch {
      setAuthError('Não foi possível encerrar a sessão agora.');
    } finally {
      setIsSigningOut(false);
    }
  }, [pushNotification]);

  // Real online users presence heartbeat (only verified signed-in users, zero PII)
  useEffect(() => {
    if (!isAuthReady) return;
    if (!authUser || !authUser.emailVerified) {
      setOnlineUsersCount(null);
      return;
    }

    const activeUid = authUser.uid;
    let cancelled = false;
    let inFlight = false;

    const syncPresence = async () => {
      if (cancelled || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await upsertUserPresence(activeUid);
        if (cancelled) return;
        const count = await fetchOnlineUsersCount();
        if (!cancelled && count !== null) {
          setOnlineUsersCount(count);
        }
      } finally {
        inFlight = false;
      }
    };

    void syncPresence();

    const intervalId = window.setInterval(() => {
      void syncPresence();
    }, 120_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncPresence();
      }
    };

    const handlePageHide = () => {
      void removeUserPresence(activeUid);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [authUser, isAuthReady]);

  const [homeTeamInput, setHomeTeamInput] = useState('Flamengo');
  const [awayTeamInput, setAwayTeamInput] = useState('Palmeiras');
  const [competitionInput, setCompetitionInput] = useState('');
  const [teamSearchInput, setTeamSearchInput] = useState('');
  const [isSearchingTeam, setIsSearchingTeam] = useState(false);
  const [teamSearchError, setTeamSearchError] = useState<string | null>(null);
  const [teamSearchResult, setTeamSearchResult] =
    useState<TeamMatchSearchResponse | null>(null);

  const [analysis, setAnalysis] = useState<AnalysisResponsePayload | null>(null);
  const [contextDelta, setContextDelta] = useState<{ home: number; away: number }>({
    home: 0,
    away: 0,
  });

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [fixtures, setFixtures] = useState<SuggestedFixture[]>([]);
  const [selectedFixtures, setSelectedFixtures] = useState<SuggestedFixture[]>([]);
  const [fixtureLeagueFilter, setFixtureLeagueFilter] = useState<string>('all');
  const [fixtureSearchQuery, setFixtureSearchQuery] = useState<string>('');
  const [isFixtureTipModalOpen, setIsFixtureTipModalOpen] = useState(false);
  const [fixtureTipModalMode, setFixtureTipModalMode] =
    useState<FixtureTipBuilderMode>('multiple');
  const [isLoadingFixtures, setIsLoadingFixtures] = useState(false);
  const [fixturesError, setFixturesError] = useState<string | null>(null);

  const [selectedMultipleLeague, setSelectedMultipleLeague] = useState<string>('today');
  const [selectedMultipleCount, setSelectedMultipleCount] = useState<3 | 4 | 5 | 10>(3);
  const [multipleDayFilter, setMultipleDayFilter] = useState<MultipleDayFilter>('today');
  const [multipleTip, setMultipleTip] = useState<SerieAMultipleTip | null>(null);
  const [isLoadingMultiple, setIsLoadingMultiple] = useState(false);
  const [multipleError, setMultipleError] = useState<string | null>(null);

  const [superCombinedTip, setSuperCombinedTip] = useState<SuperCombinedTip | null>(null);
  const [isLoadingSuperTip, setIsLoadingSuperTip] = useState(true);
  const [superTipError, setSuperTipError] = useState<string | null>(null);

  const [aiTipsEnabled, setAiTipsEnabled] = useState<boolean>(false);
  const aiTipsEnabledRef = useRef<boolean>(false);
  aiTipsEnabledRef.current = aiTipsEnabled;

  const [isCalibratingMultipleAi, setIsCalibratingMultipleAi] = useState(false);
  const [appLogoLoadError, setAppLogoLoadError] = useState(false);
  const [bannerLogoLoadError, setBannerLogoLoadError] = useState(false);
  useEffect(() => {
    setAppLogoLoadError(false);
  }, [globalConfig.appLogoUrl]);
  useEffect(() => {
    setBannerLogoLoadError(false);
  }, [globalConfig.bannerLogoUrl]);
  const [multipleAiError, setMultipleAiError] = useState<string | null>(null);
  const aiMultipleSeqRef = useRef(0);
  const aiMultipleAbortRef = useRef<AbortController | null>(null);
  const aiMultipleCooldownUntilRef = useRef<number>(0);

  const [isCalibratingSuperAi, setIsCalibratingSuperAi] = useState(false);
  const [superAiError, setSuperAiError] = useState<string | null>(null);
  const aiSuperSeqRef = useRef(0);
  const aiSuperAbortRef = useRef<AbortController | null>(null);

  const [tipFeedbackByComp, setTipFeedbackByComp] = useState<
    Record<string, CompetitionFeedbackPreference>
  >(() => {
    try {
      const raw = localStorage.getItem(STORAGE_TIP_FEEDBACK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed as Record<string, CompetitionFeedbackPreference>;
        }
      }
    } catch {
      // Ignore invalid storage
    }
    return {};
  });
  const tipFeedbackByCompRef = useRef(tipFeedbackByComp);
  tipFeedbackByCompRef.current = tipFeedbackByComp;

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_TIP_FEEDBACK_KEY,
        JSON.stringify(tipFeedbackByComp)
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [tipFeedbackByComp]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore
    }
  }, [settings]);

  useEffect(() => {
    if (!isAuthReady || !authUser || !authUser.emailVerified) return;
    if (skipCloudPrefWriteRef.current) {
      skipCloudPrefWriteRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void saveUserPreferences(authUser.uid, settings, theme).catch((err) =>
        setFirestoreError(err instanceof Error ? err : new Error(String(err)))
      );
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isAuthReady, authUser, settings, theme]);

  useEffect(() => {
    if (
      !isAuthReady ||
      !authUser ||
      !authUser.emailVerified ||
      historyOwnerUidRef.current !== authUser.uid
    ) {
      return;
    }
    try {
      localStorage.setItem(
        `${STORAGE_HISTORY_KEY}_${authUser.uid}`,
        JSON.stringify(history)
      );
    } catch {
      // Ignore
    }
  }, [isAuthReady, authUser, history]);

  useEffect(() => {
    if (
      !isAuthReady ||
      !authUser ||
      !authUser.emailVerified ||
      historyOwnerUidRef.current !== authUser.uid
    ) {
      return;
    }
    try {
      localStorage.setItem(
        `${STORAGE_MULTIPLE_HISTORY_KEY}_${authUser.uid}`,
        JSON.stringify(multipleHistory)
      );
    } catch {
      // Ignore
    }
  }, [isAuthReady, authUser, multipleHistory]);

  const requireVerifiedUserForHistory = useCallback((): User | null => {
    const user = authUserRef.current;
    if (user && user.emailVerified) {
      return user;
    }
    pushNotification(
      {
        title: 'Login necessário',
        message:
          'Conecte sua conta Google para gravar e visualizar seu histórico individual.',
        category: 'system',
      },
      true
    );
    return null;
  }, [pushNotification]);

  const fetchFixtures = useCallback(
    async (
      scope: AppSettings['championshipScope'],
      forceRefresh = false,
      searchPrefs = settingsRef.current.searchPreferences,
      leagueSlug = 'all'
    ) => {
      setIsLoadingFixtures(true);
      setFixturesError(null);
      try {
        const res = await fetch('/api/fixtures', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope,
            leagueSlug: leagueSlug !== 'all' ? leagueSlug : undefined,
            forceRefresh,
            searchPreferences: searchPrefs,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'Erro ao buscar jogos.');
        }
        setFixtures(Array.isArray(json.fixtures) ? json.fixtures : []);
      } catch (err: any) {
        setFixturesError(err?.message || 'Falha ao carregar confrontos atuais.');
      } finally {
        setIsLoadingFixtures(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeTab === 'fixtures') {
      const effectiveScope: AppSettings['championshipScope'] =
        fixtureLeagueFilter === 'scope:brasil'
          ? 'brasil'
          : fixtureLeagueFilter === 'scope:principais'
            ? 'principais'
            : fixtureLeagueFilter === 'scope:todos'
              ? 'todos'
              : settings.championshipScope;
      const specificLeague = fixtureLeagueFilter.startsWith('scope:')
        ? 'all'
        : fixtureLeagueFilter;
      fetchFixtures(
        effectiveScope,
        false,
        settings.searchPreferences,
        specificLeague
      );
    }
  }, [
    activeTab,
    settings.championshipScope,
    settings.searchPreferences,
    fixtureLeagueFilter,
    fetchFixtures,
  ]);

  const fetchDailyBets = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!silent) {
        setIsLoadingDailyBets(true);
      }
      setDailyBetsError(null);
      try {
        const res = await fetch('/api/bets-today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            forceRefresh,
            oddsMarginPct: globalConfig.oddsMarginPct,
            includeLive: settingsRef.current.searchPreferences.includeLiveMatches,
            favoriteLeagues: settingsRef.current.searchPreferences.favoriteLeagues,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(
            json.error || 'Não foi possível carregar os jogos de hoje com odds.'
          );
        }
        setDailyBets(json as DailyBetsResponse);
      } catch (err: any) {
        if (!silent) {
          setDailyBetsError(
            err?.message || 'Erro ao buscar lista de jogos do dia com odds.'
          );
        }
      } finally {
        if (!silent) {
          setIsLoadingDailyBets(false);
        }
      }
    },
    [globalConfig.oddsMarginPct]
  );

  useEffect(() => {
    if (activeTab !== 'betting') return;
    fetchDailyBets(false, false);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      fetchDailyBets(false, true);
    }, 25000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    activeTab,
    fetchDailyBets,
    settings.searchPreferences.includeLiveMatches,
    settings.searchPreferences.favoriteLeagues,
  ]);

  const calibrateMultipleTipWithAi = useCallback(
    async (
      baseTip: SerieAMultipleTip,
      forceRefresh = false,
      feedbackOverride?: CompetitionFeedbackPreference
    ) => {
      if (!baseTip || baseTip.legs.length === 0) return;
      aiMultipleAbortRef.current?.abort();
      const controller = new AbortController();
      aiMultipleAbortRef.current = controller;
      const seq = ++aiMultipleSeqRef.current;

      const targetLeagueSlug = baseTip.leagueSlug || selectedMultipleLeague || 'today';
      const savedFeedback =
        feedbackOverride ?? tipFeedbackByCompRef.current[targetLeagueSlug];
      const feedbackPayload = buildTipCalibrationFeedback(
        targetLeagueSlug,
        baseTip.competition || targetLeagueSlug,
        multipleHistoryRef.current,
        savedFeedback,
        {
          recentFormWeight: settingsRef.current.recentFormWeight,
          homeAdvantageMultiplier: settingsRef.current.homeAdvantageMultiplier,
        }
      );

      setIsCalibratingMultipleAi(true);
      setMultipleAiError(null);
      try {
        const res = await fetch('/api/tips-ai-calibrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tip: baseTip,
            forceRefresh,
            feedback: feedbackPayload,
          }),
          signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok) {
          if (res.status === 429) {
            aiMultipleCooldownUntilRef.current = Date.now() + 25_000;
          }
          throw new Error(
            json.error || 'Não foi possível calibrar as dicas com IA agora.'
          );
        }
        aiMultipleCooldownUntilRef.current = 0;
        if (seq !== aiMultipleSeqRef.current) return;
        const calibratedTip = json as SerieAMultipleTip;
        setMultipleTip(calibratedTip);

        if (calibratedTip.appliedCompetitionWeights) {
          const appliedWeights = calibratedTip.appliedCompetitionWeights;
          setTipFeedbackByComp((prev) => {
            const existing = prev[targetLeagueSlug];
            const nextEntry: CompetitionFeedbackPreference = {
              leagueSlug: targetLeagueSlug,
              competitionLabel:
                calibratedTip.competition ||
                existing?.competitionLabel ||
                targetLeagueSlug,
              rating: savedFeedback?.rating ?? existing?.rating ?? null,
              note: savedFeedback?.note ?? existing?.note,
              weights: appliedWeights,
              updatedAt: new Date().toISOString(),
              aiAdjusted: true,
            };
            const updated = { ...prev, [targetLeagueSlug]: nextEntry };
            tipFeedbackByCompRef.current = updated;
            return updated;
          });
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || seq !== aiMultipleSeqRef.current) return;
        setMultipleAiError(
          err?.message || 'Erro ao calibrar as dicas com inteligência artificial.'
        );
      } finally {
        if (seq === aiMultipleSeqRef.current) {
          setIsCalibratingMultipleAi(false);
        }
      }
    },
    [selectedMultipleLeague]
  );

  const handleApplyCompetitionFeedback = useCallback(
    (nextPref: CompetitionFeedbackPreference) => {
      setTipFeedbackByComp((prev) => {
        const updated = { ...prev, [nextPref.leagueSlug]: nextPref };
        tipFeedbackByCompRef.current = updated;
        return updated;
      });
      if (aiTipsEnabledRef.current && multipleTip && multipleTip.legs.length > 0) {
        void calibrateMultipleTipWithAi(multipleTip, true, nextPref);
      }
    },
    [calibrateMultipleTipWithAi, multipleTip]
  );

  const handleResetCompetitionFeedback = useCallback(
    (leagueSlug: string) => {
      setTipFeedbackByComp((prev) => {
        const next = { ...prev };
        delete next[leagueSlug];
        tipFeedbackByCompRef.current = next;
        return next;
      });
      if (multipleTip && multipleTip.legs.length > 0 && aiTipsEnabledRef.current) {
        const resetEntry: CompetitionFeedbackPreference = {
          leagueSlug,
          competitionLabel: multipleTip.competition || leagueSlug,
          rating: null,
          note: '',
          weights: {
            ...DEFAULT_COMPETITION_WEIGHTS,
            recentFormWeight: settingsRef.current.recentFormWeight,
            homeAdvantageMultiplier: settingsRef.current.homeAdvantageMultiplier,
          },
          updatedAt: new Date().toISOString(),
          aiAdjusted: false,
        };
        void calibrateMultipleTipWithAi(multipleTip, true, resetEntry);
      }
    },
    [calibrateMultipleTipWithAi, multipleTip]
  );

  const fetchMultipleTip = useCallback(
    async (
      leagueSlug: string,
      legCount: 3 | 4 | 5 | 10,
      dayFilter: MultipleDayFilter,
      forceRefresh = false
    ) => {
      aiMultipleAbortRef.current?.abort();
      aiMultipleSeqRef.current += 1;
      aiTipsEnabledRef.current = false;
      setAiTipsEnabled(false);
      setIsCalibratingMultipleAi(false);
      setMultipleAiError(null);
      setIsLoadingMultiple(true);
      setMultipleError(null);
      const timeWindowEnabled = Boolean(globalConfig.tipsTimeFilterEnabled);
      const startTime = timeWindowEnabled
        ? sanitizeTimeHHMM(globalConfig.tipsStartTime)
        : '';
      const endTime = timeWindowEnabled
        ? sanitizeTimeHHMM(globalConfig.tipsEndTime)
        : '';
      try {
        const res = await fetch('/api/serie-a-multiple', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            league: leagueSlug,
            count: legCount,
            dayFilter,
            onlyToday: dayFilter === 'today',
            forceRefresh,
            ...(startTime ? { startTime } : {}),
            ...(endTime ? { endTime } : {}),
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(
            json.error || 'Erro ao calcular a múltipla desta competição.'
          );
        }
        const baseTip = json as SerieAMultipleTip;
        setMultipleTip(baseTip);
      } catch (err: any) {
        setMultipleError(
          err?.message || 'Não foi possível carregar as dicas desta competição.'
        );
      } finally {
        setIsLoadingMultiple(false);
      }
    },
    [
      globalConfig.tipsTimeFilterEnabled,
      globalConfig.tipsStartTime,
      globalConfig.tipsEndTime,
    ]
  );

  const handleToggleAiTips = useCallback(() => {
    const next = !aiTipsEnabledRef.current;
    aiTipsEnabledRef.current = next;
    setAiTipsEnabled(next);
    setMultipleAiError(null);

    if (next) {
      if (multipleTip && !multipleTip.aiEnhanced && multipleTip.legs.length > 0) {
        void calibrateMultipleTipWithAi(multipleTip, false);
      }
    } else {
      aiMultipleAbortRef.current?.abort();
      aiMultipleSeqRef.current += 1;
      setIsCalibratingMultipleAi(false);
      void fetchMultipleTip(
        selectedMultipleLeague,
        selectedMultipleCount,
        multipleDayFilter,
        false
      );
    }
  }, [
    calibrateMultipleTipWithAi,
    fetchMultipleTip,
    multipleTip,
    selectedMultipleLeague,
    selectedMultipleCount,
    multipleDayFilter,
  ]);

  const fetchSuperCombinedTip = useCallback(async (forceRefresh = false) => {
    aiSuperAbortRef.current?.abort();
    aiSuperSeqRef.current += 1;
    setIsCalibratingSuperAi(false);
    setSuperAiError(null);
    setIsLoadingSuperTip(true);
    setSuperTipError(null);
    try {
      const res = await fetch('/api/super-combined-tip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRefresh }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(
          json.error || 'Sem confrontos qualificados para a Super Dica Combinada.'
        );
      }
      const loadedTip = json as SuperCombinedTip;
      setSuperCombinedTip(loadedTip);

      if (settingsRef.current.notifications.notifyDailySuperTip) {
        const legsCount =
          loadedTip.multiMatchLegs.length + loadedTip.sameGameCombos.length;
        const tipNotifKey = `${loadedTip.updatedAt.slice(0, 10)}|${loadedTip.scopeLabel}|${loadedTip.multiMatchLegs.length}|${loadedTip.sameGameCombos.length}`;
        let alreadyNotified = false;
        try {
          alreadyNotified =
            localStorage.getItem(STORAGE_NOTIFIED_SUPER_TIP_KEY) === tipNotifKey;
          if (!alreadyNotified || forceRefresh) {
            localStorage.setItem(STORAGE_NOTIFIED_SUPER_TIP_KEY, tipNotifKey);
          }
        } catch {
          // Ignore storage issues
        }
        if ((!alreadyNotified || forceRefresh) && legsCount > 0) {
          pushNotification({
            title: 'Super Dica Combinada do dia',
            message: `${loadedTip.scopeLabel}: ${loadedTip.multiMatchLegs.length} jogos na múltipla + ${loadedTip.sameGameCombos.length} combos no mesmo jogo.`,
            category: 'tip',
          });
        }
      }
    } catch (err: any) {
      setSuperTipError(
        err?.message || 'Não foi possível carregar a Super Dica Combinada no momento.'
      );
    } finally {
      setIsLoadingSuperTip(false);
    }
  }, [pushNotification]);

  const calibrateSuperTipWithAi = useCallback(
    async (forceRefresh = false) => {
      if (!superCombinedTip) return;
      aiSuperAbortRef.current?.abort();
      const controller = new AbortController();
      aiSuperAbortRef.current = controller;
      const seq = ++aiSuperSeqRef.current;

      setIsCalibratingSuperAi(true);
      setSuperAiError(null);
      try {
        const res = await fetch('/api/super-tip-ai-calibrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tip: superCombinedTip, forceRefresh }),
          signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(
            json.error ||
              'Não foi possível calibrar a Super Dica Combinada com IA.'
          );
        }
        if (seq !== aiSuperSeqRef.current) return;
        setSuperCombinedTip(json as SuperCombinedTip);
      } catch (err: any) {
        if (err?.name === 'AbortError' || seq !== aiSuperSeqRef.current) return;
        setSuperAiError(
          err?.message ||
            'Erro ao calibrar a Super Dica Combinada com inteligência artificial.'
        );
      } finally {
        if (seq === aiSuperSeqRef.current) {
          setIsCalibratingSuperAi(false);
        }
      }
    },
    [superCombinedTip]
  );

  // Load Super Dica Combinada automatically on Dashboard mount
  useEffect(() => {
    fetchSuperCombinedTip(false);
  }, [fetchSuperCombinedTip]);

  useEffect(() => {
    if (activeTab !== 'tips') return;
    fetchMultipleTip(
      selectedMultipleLeague,
      selectedMultipleCount,
      multipleDayFilter,
      false
    );
  }, [activeTab, selectedMultipleLeague, selectedMultipleCount, multipleDayFilter, fetchMultipleTip]);

  const runAnalysis = useCallback(
    async (home: string, away: string, comp: string, forceRefresh = false) => {
      const h = home.trim();
      const a = away.trim();
      if (!h || !a) {
        setAnalyzeError('Informe o Time Mandante e o Time Visitante para iniciar.');
        return;
      }
      setIsAnalyzing(true);
      setAnalyzeError(null);
      try {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            homeTeam: h,
            awayTeam: a,
            competition: comp.trim(),
            forceRefresh,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'Não foi possível concluir a análise.');
        }
        const payload = json as AnalysisResponsePayload;
        const initialDelta = {
          home: payload.data.module5Context.contextualImpactHome ?? 0,
          away: payload.data.module5Context.contextualImpactAway ?? 0,
        };
        setAnalysis(payload);
        setContextDelta(initialDelta);

        const user = authUserRef.current;
        if (user && user.emailVerified) {
          const docId = sanitizeDocId(payload.id);
          const alreadySaved = historyRef.current.some(
            (item) => sanitizeDocId(item.id) === docId
          );
          if (!alreadySaved) {
            const initialModel = calculatePoissonModel(
              payload.data,
              settingsRef.current,
              {
                homeDelta: initialDelta.home,
                awayDelta: initialDelta.away,
              }
            );
            const autoEntry: PredictionHistoryItem = {
              id: docId,
              createdAt: new Date().toISOString(),
              updatedAt: payload.updatedAt,
              competition: payload.data.competition,
              homeTeam: payload.data.homeTeam,
              awayTeam: payload.data.awayTeam,
              predictedHomePct: initialModel.homeWinPct,
              predictedDrawPct: initialModel.drawPct,
              predictedAwayPct: initialModel.awayWinPct,
              expectedGoalsHome: initialModel.expectedGoalsHome,
              expectedGoalsAway: initialModel.expectedGoalsAway,
              mostLikelyScore: `${initialModel.mostLikelyScore.homeGoals} x ${initialModel.mostLikelyScore.awayGoals}`,
              over25Pct: initialModel.over25Pct,
              bttsPct: initialModel.bttsPct,
              snapshot: payload,
            };
            const nextHistory = [autoEntry, ...historyRef.current];
            historyRef.current = nextHistory;
            setHistory(nextHistory);
            void createUserAnalysis(user.uid, autoEntry).catch((err) =>
              setFirestoreError(
                err instanceof Error ? err : new Error(String(err))
              )
            );
          }
        }
      } catch (err: any) {
        setAnalyzeError(
          err?.message || 'Erro ao consultar dados atualizados na Internet.'
        );
      } finally {
        setIsAnalyzing(false);
      }
    },
    []
  );

  const handleSearchTeamMatches = useCallback(
    async (teamOverride?: string, competitionOverride?: string) => {
      const q = (teamOverride ?? teamSearchInput).trim();
      const comp = (competitionOverride ?? competitionInput).trim();
      if (q.length < 2) {
        setTeamSearchError('Digite pelo menos 2 letras do nome do time.');
        setTeamSearchResult(null);
        return;
      }
      setIsSearchingTeam(true);
      setTeamSearchError(null);
      setAnalyzeError(null);
      try {
        const res = await fetch('/api/search-team-matches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ team: q, competition: comp }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'Não foi possível buscar partidas deste time.');
        }
        setTeamSearchResult(json as TeamMatchSearchResponse);
      } catch (err: any) {
        setTeamSearchResult(null);
        setTeamSearchError(
          err?.message || 'Erro ao buscar partidas para o time informado.'
        );
      } finally {
        setIsSearchingTeam(false);
      }
    },
    [teamSearchInput, competitionInput]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSearchTeamMatches();
  };

  const handleAnalyzeTeamMatch = (match: TeamMatchSearchItem) => {
    setHomeTeamInput(match.homeTeam);
    setAwayTeamInput(match.awayTeam);
    setCompetitionInput(match.competition);
    void runAnalysis(match.homeTeam, match.awayTeam, match.competition);
  };

  const handleSelectFixture = (fixture: SuggestedFixture) => {
    setHomeTeamInput(fixture.homeTeam);
    setAwayTeamInput(fixture.awayTeam);
    setCompetitionInput(fixture.competition);
    setActiveTab('modules');
    if (settings.updateMode === 'auto') {
      runAnalysis(fixture.homeTeam, fixture.awayTeam, fixture.competition);
    }
  };

  const handleSelectMultipleLeg = (leg: SerieAMultipleLeg) => {
    const comp = leg.competition || multipleTip?.competition || 'Brasileirão Série A';
    setHomeTeamInput(leg.homeTeam);
    setAwayTeamInput(leg.awayTeam);
    setCompetitionInput(comp);
    setActiveTab('modules');
    runAnalysis(leg.homeTeam, leg.awayTeam, comp);
  };

  const model = useMemo(() => {
    if (!analysis) return null;
    return calculatePoissonModel(analysis.data, settings, {
      homeDelta: contextDelta.home,
      awayDelta: contextDelta.away,
    });
  }, [analysis, settings, contextDelta]);

  const isSavedInHistory = useMemo(() => {
    if (!analysis) return false;
    const targetId = sanitizeDocId(analysis.id);
    return history.some((item) => sanitizeDocId(item.id) === targetId);
  }, [analysis, history]);

  const handleSaveToHistory = () => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    if (!analysis || !model || isSavedInHistory) return;
    const entry: PredictionHistoryItem = {
      id: sanitizeDocId(analysis.id),
      createdAt: new Date().toISOString(),
      updatedAt: analysis.updatedAt,
      competition: analysis.data.competition,
      homeTeam: analysis.data.homeTeam,
      awayTeam: analysis.data.awayTeam,
      predictedHomePct: model.homeWinPct,
      predictedDrawPct: model.drawPct,
      predictedAwayPct: model.awayWinPct,
      expectedGoalsHome: model.expectedGoalsHome,
      expectedGoalsAway: model.expectedGoalsAway,
      mostLikelyScore: `${model.mostLikelyScore.homeGoals} x ${model.mostLikelyScore.awayGoals}`,
      over25Pct: model.over25Pct,
      bttsPct: model.bttsPct,
      snapshot: analysis,
    };
    setHistory((prev) => [entry, ...prev]);
    void createUserAnalysis(user.uid, entry).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const handleRecordScore = (id: string, homeGoals: number, awayGoals: number) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    const existing = historyRef.current.find((h) => h.id === id);
    if (!existing || existing.actualScore) return;
    const nextActualScore = {
      homeGoals,
      awayGoals,
      recordedAt: new Date().toISOString(),
    };
    setHistory((prev) =>
      prev.map((item) =>
        item.id === id && !item.actualScore
          ? {
              ...item,
              actualScore: nextActualScore,
            }
          : item
      )
    );
    void updateUserAnalysisScore(user.uid, id, {
      actualScore: nextActualScore,
    }).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const handleDeleteHistory = (id: string) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    setHistory((prev) => prev.filter((item) => item.id !== id));
    void deleteUserAnalysis(user.uid, id).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const handleLoadSnapshot = (item: PredictionHistoryItem) => {
    if (!item.snapshot) return;
    setAnalysis(item.snapshot);
    setHomeTeamInput(item.snapshot.data.homeTeam.name);
    setAwayTeamInput(item.snapshot.data.awayTeam.name);
    setCompetitionInput(item.snapshot.data.competition);
    setContextDelta({
      home: item.snapshot.data.module5Context.contextualImpactHome ?? 0,
      away: item.snapshot.data.module5Context.contextualImpactAway ?? 0,
    });
    setActiveTab('modules');
  };

  const currentTipSignature = useMemo(() => {
    if (!multipleTip) return '';
    return multipleTip.legs
      .map((l) => `${l.homeTeam}|${l.awayTeam}|${l.marketLabel}`)
      .join('||');
  }, [multipleTip]);

  const isMultipleSavedInHistory = useMemo(() => {
    if (!currentTipSignature) return false;
    return multipleHistory.some((item) => item.tipSignature === currentTipSignature);
  }, [currentTipSignature, multipleHistory]);

  const multipleHistorySummary = useMemo(
    () => ({
      total: multipleHistory.length,
      won: multipleHistory.filter((m) => m.status === 'won').length,
      lost: multipleHistory.filter((m) => m.status === 'lost').length,
      pending: multipleHistory.filter((m) => m.status === 'pending').length,
    }),
    [multipleHistory]
  );

  const handleChangeMultipleLeague = (slug: string) => {
    setSelectedMultipleLeague(slug);
    if (slug === 'today') {
      setMultipleDayFilter('today');
    } else if (slug === 'tomorrow') {
      setMultipleDayFilter('tomorrow');
    } else if (slug === 'world') {
      setMultipleDayFilter('all');
    }
  };

  const handleChangeMultipleDayFilter = (next: MultipleDayFilter) => {
    setMultipleDayFilter(next);
    if (next === 'tomorrow') {
      if (
        selectedMultipleLeague === 'today' ||
        selectedMultipleLeague === 'world'
      ) {
        setSelectedMultipleLeague('tomorrow');
      }
    } else if (next === 'today') {
      if (
        selectedMultipleLeague === 'tomorrow' ||
        selectedMultipleLeague === 'world'
      ) {
        setSelectedMultipleLeague('today');
      }
    } else {
      if (
        selectedMultipleLeague === 'today' ||
        selectedMultipleLeague === 'tomorrow'
      ) {
        setSelectedMultipleLeague('world');
      }
    }
  };

  const handleSaveMultipleTip = (payload: SaveMultiplePayload) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    if (!currentTipSignature || isMultipleSavedInHistory) return;
    const item: MultipleHistoryItem = {
      id: sanitizeDocId(`${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
      tipSignature: currentTipSignature,
      createdAt: new Date().toISOString(),
      competition: payload.tip.competition,
      leagueSlug: payload.tip.leagueSlug || selectedMultipleLeague,
      dayFilter:
        payload.tip.dayFilter ??
        (payload.tip.onlyToday ? 'today' : multipleDayFilter),
      legs: payload.tip.legs.map((leg, idx) => ({
        ...leg,
        odd: payload.legOdds[idx] ?? 1,
        status: 'pending',
      })),
      combinedProbabilityPct: payload.tip.combinedProbabilityPct,
      totalOdd: payload.totalOdd,
      stake: payload.stake,
      potentialReturn: payload.potentialReturn,
      status: 'pending',
    };
    const next = [item, ...multipleHistoryRef.current];
    multipleHistoryRef.current = next;
    setMultipleHistory(next);
    void createUserMultiple(user.uid, item).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const savedSuperTipSignatures = useMemo(
    () => new Set(multipleHistory.map((item) => item.tipSignature)),
    [multipleHistory]
  );

  const handleSaveCombinedMultipleTip = (payload: SaveCombinedMultiplePayload) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    if (!payload.signature || savedSuperTipSignatures.has(payload.signature)) return;
    const item: MultipleHistoryItem = {
      id: sanitizeDocId(`${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
      tipSignature: payload.signature,
      createdAt: new Date().toISOString(),
      competition: `${payload.tip.competition} · Múltipla + Combinada`,
      leagueSlug: payload.tip.leagueSlug || selectedMultipleLeague,
      dayFilter:
        payload.tip.dayFilter ??
        (payload.tip.onlyToday ? 'today' : multipleDayFilter),
      legs: payload.combos
        .flatMap((combo, comboIdx) =>
          combo.picks.map((leg) => ({
            ...leg,
            odd: leg.fairOdd,
            comboCombinedProbabilityPct: combo.combinedProbabilityPct,
            comboFairOdd: payload.comboOdds[comboIdx] ?? combo.fairOddEstimate,
            expectedCardsTotal:
              combo.expectedCardsTotal ?? leg.expectedCardsTotal ?? null,
            expectedCornersTotal:
              combo.expectedCornersTotal ?? leg.expectedCornersTotal ?? null,
            status: 'pending' as const,
          }))
        )
        .slice(0, 20),
      combinedProbabilityPct: payload.combinedProbabilityPct,
      totalOdd: payload.totalOdd,
      stake: payload.stake,
      potentialReturn: payload.potentialReturn,
      status: 'pending',
      betType: 'multiple',
      source: 'tip',
      notes: `Dicas quentes · Múltipla + Combinada (${payload.combos.length} jogos · ${payload.picksPerMatch} ${payload.picksPerMatch === 1 ? 'mercado' : 'mercados'}/jogo · Poisson)`,
    };
    const next = [item, ...multipleHistoryRef.current];
    multipleHistoryRef.current = next;
    setMultipleHistory(next);
    void createUserMultiple(user.uid, item).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const handleSaveSuperCombinedTip = (payload: SaveSuperCombinedPayload) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    if (!payload.signature || savedSuperTipSignatures.has(payload.signature)) return;
    const defaultStake = 50;
    const item: MultipleHistoryItem = {
      id: sanitizeDocId(`${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
      tipSignature: payload.signature,
      createdAt: new Date().toISOString(),
      competition: payload.title,
      leagueSlug: payload.leagueSlug || 'world',
      dayFilter: payload.isTodaySlate ? 'today' : 'all',
      legs: payload.legs.map((leg) => ({
        ...leg,
        odd: leg.fairOdd,
        status: 'pending',
      })),
      combinedProbabilityPct: payload.combinedProbabilityPct,
      totalOdd: payload.fairOddEstimate,
      stake: defaultStake,
      potentialReturn: Number((defaultStake * payload.fairOddEstimate).toFixed(2)),
      status: 'pending',
      betType: payload.mode === 'same-game' ? 'sgp' : 'multiple',
      source: 'tip',
      notes:
        payload.mode === 'same-game-multi'
          ? 'Super Dica Combinada (múltipla no mesmo jogo + vários jogos · Poisson + ESPN)'
          : payload.mode === 'same-game'
            ? 'Super Dica Combinada (mesmo jogo · modelo Poisson + ESPN)'
            : 'Super Dica Combinada multi-mercados (melhor margem de acerto)',
    };
    const next = [item, ...multipleHistoryRef.current];
    multipleHistoryRef.current = next;
    setMultipleHistory(next);
    void createUserMultiple(user.uid, item).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const getFixtureKey = useCallback((fx: SuggestedFixture): string => {
    return `${fx.leagueSlug || 'world'}::${fx.homeTeam.toLowerCase()}::${fx.awayTeam.toLowerCase()}`;
  }, []);

  const selectedFixtureKeySet = useMemo(
    () => new Set(selectedFixtures.map(getFixtureKey)),
    [selectedFixtures, getFixtureKey]
  );

  const selectedCompetitionsCount = useMemo(
    () =>
      new Set(
        selectedFixtures.map((fx) => fx.leagueSlug || fx.competition || 'world')
      ).size,
    [selectedFixtures]
  );

  const filteredFixtures = useMemo(() => {
    const q = fixtureSearchQuery
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!q) return fixtures;
    return fixtures.filter((fx) => {
      const hay = `${fx.homeTeam} ${fx.awayTeam} ${fx.competition}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [fixtures, fixtureSearchQuery]);

  const fixtureCompetitionGroups = useMemo(() => {
    const selectable = MULTIPLE_COMPETITIONS.filter(
      (c) => c.slug !== 'today' && c.slug !== 'tomorrow' && c.slug !== 'world'
    );
    return {
      destaques: selectable.filter((c) => c.region === 'destaques'),
      brasil_regional: selectable.filter((c) => c.region === 'brasil_regional'),
      europa: selectable.filter((c) => c.region === 'europa'),
      americas: selectable.filter((c) => c.region === 'americas'),
      mundo: selectable.filter((c) => c.region === 'mundo'),
    };
  }, []);

  const handleToggleFixtureSelection = useCallback(
    (fx: SuggestedFixture) => {
      const key = getFixtureKey(fx);
      setSelectedFixtures((prev) => {
        if (prev.some((item) => getFixtureKey(item) === key)) {
          return prev.filter((item) => getFixtureKey(item) !== key);
        }
        if (prev.length >= 10) {
          return prev;
        }
        return [...prev, fx];
      });
    },
    [getFixtureKey]
  );

  const handleRemoveSelectedFixture = useCallback(
    (keyToRemove: string) => {
      setSelectedFixtures((prev) =>
        prev.filter((item) => getFixtureKey(item) !== keyToRemove)
      );
    },
    [getFixtureKey]
  );

  const handleOpenFixtureTipModal = (mode: FixtureTipBuilderMode) => {
    if (selectedFixtures.length === 0) return;
    setFixtureTipModalMode(mode);
    setIsFixtureTipModalOpen(true);
  };

  const handleSaveCustomFixtureSlip = (payload: SaveCustomFixtureSlipPayload) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    const normalizedSignature = (payload.signature || '').slice(0, 500);
    if (!normalizedSignature || savedSuperTipSignatures.has(normalizedSignature)) {
      return;
    }
    const validLegs = payload.legs.slice(0, 20);
    if (validLegs.length === 0 || payload.legs.length > 20) return;
    if (
      !Number.isFinite(payload.totalOdd) ||
      payload.totalOdd < 1 ||
      payload.totalOdd > 100000 ||
      !Number.isFinite(payload.stake) ||
      payload.stake < 0 ||
      payload.stake > 10000000 ||
      !Number.isFinite(payload.potentialReturn) ||
      payload.potentialReturn < 0 ||
      payload.potentialReturn > 100000000
    ) {
      return;
    }
    const allTodayOrLive = validLegs.every((leg) => {
      const label = (leg.dateLabel || '').toLowerCase();
      return label.includes('hoje') || label.startsWith('ao vivo');
    });
    const item: MultipleHistoryItem = {
      id: sanitizeDocId(`${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
      tipSignature: normalizedSignature,
      createdAt: new Date().toISOString(),
      competition: payload.title,
      leagueSlug: payload.leagueSlug || 'world',
      dayFilter: allTodayOrLive ? 'today' : 'all',
      legs: validLegs,
      combinedProbabilityPct: payload.combinedProbabilityPct,
      totalOdd: payload.totalOdd,
      stake: payload.stake,
      potentialReturn: payload.potentialReturn,
      status: 'pending',
      betType: payload.betType,
      source: 'tip',
      notes: payload.notes,
    };
    const next = [item, ...multipleHistoryRef.current];
    multipleHistoryRef.current = next;
    setMultipleHistory(next);
    void createUserMultiple(user.uid, item).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const deriveTipStatus = (legs: { status: MultipleLegStatus }[]): MultipleTipStatus => {
    if (legs.some((l) => l.status === 'lost')) return 'lost';
    if (legs.length > 0 && legs.every((l) => l.status === 'cancelled')) {
      return 'cancelled';
    }
    if (
      legs.some((l) => l.status === 'won') &&
      legs.every((l) => l.status === 'won' || l.status === 'cancelled')
    ) {
      return 'won';
    }
    return 'pending';
  };

  const handleUpdateMultipleLegStatus = (
    itemId: string,
    legIndex: number,
    status: MultipleLegStatus
  ) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    const current = multipleHistoryRef.current.find((m) => m.id === itemId);
    if (!current || current.status !== 'pending') return;
    let nextSyncPayload: {
      legs: typeof current['legs'];
      status: MultipleTipStatus;
      resolvedAt?: string;
    } | null = null;

    const nextLegsForSync = current.legs.map((leg, idx) =>
      idx === legIndex ? { ...leg, status } : leg
    );
    const nextStatusForSync = deriveTipStatus(nextLegsForSync);
    nextSyncPayload = {
      legs: nextLegsForSync,
      status: nextStatusForSync,
      resolvedAt:
        nextStatusForSync === 'pending' ? undefined : new Date().toISOString(),
    };

    setMultipleHistory((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || item.status !== 'pending') return item;
        const nextLegs = item.legs.map((leg, idx) =>
          idx === legIndex ? { ...leg, status } : leg
        );
        const nextStatus = deriveTipStatus(nextLegs);
        return {
          ...item,
          legs: nextLegs,
          status: nextStatus,
          resolvedAt: nextStatus === 'pending' ? undefined : new Date().toISOString(),
        };
      })
    );

    if (nextSyncPayload) {
      void updateUserMultipleSlip(user.uid, itemId, nextSyncPayload).catch((err) =>
        setFirestoreError(err instanceof Error ? err : new Error(String(err)))
      );
    }
  };

  const handleResolveMultipleTip = (itemId: string, status: MultipleTipStatus) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    const current = multipleHistoryRef.current.find((m) => m.id === itemId);
    if (!current || current.status !== 'pending') return;
    let nextSyncPayload: {
      legs: typeof current['legs'];
      status: MultipleTipStatus;
      resolvedAt?: string;
    } | null = null;

    const nextLegsForSync =
      status === 'won'
        ? current.legs.map((leg) => ({ ...leg, status: 'won' as MultipleLegStatus }))
        : status === 'cancelled'
          ? current.legs.map((leg) => ({
              ...leg,
              status: 'cancelled' as MultipleLegStatus,
            }))
          : status === 'pending'
            ? current.legs.map((leg) => ({
                ...leg,
                status: 'pending' as MultipleLegStatus,
              }))
            : current.legs;
    nextSyncPayload = {
      legs: nextLegsForSync,
      status,
      resolvedAt: status === 'pending' ? undefined : new Date().toISOString(),
    };

    setMultipleHistory((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || item.status !== 'pending') return item;
        const nextLegs =
          status === 'won'
            ? item.legs.map((leg) => ({ ...leg, status: 'won' as MultipleLegStatus }))
            : status === 'cancelled'
              ? item.legs.map((leg) => ({
                  ...leg,
                  status: 'cancelled' as MultipleLegStatus,
                }))
              : status === 'pending'
                ? item.legs.map((leg) => ({
                    ...leg,
                    status: 'pending' as MultipleLegStatus,
                  }))
                : item.legs;
        return {
          ...item,
          legs: nextLegs,
          status,
          resolvedAt: status === 'pending' ? undefined : new Date().toISOString(),
        };
      })
    );

    if (nextSyncPayload) {
      void updateUserMultipleSlip(user.uid, itemId, nextSyncPayload).catch((err) =>
        setFirestoreError(err instanceof Error ? err : new Error(String(err)))
      );
    }
  };

  const handleDeleteMultipleItem = (itemId: string) => {
    const user = requireVerifiedUserForHistory();
    if (!user) return;
    setMultipleHistory((prev) => prev.filter((item) => item.id !== itemId));
    void deleteUserMultiple(user.uid, itemId).catch((err) =>
      setFirestoreError(err instanceof Error ? err : new Error(String(err)))
    );
  };

  const refreshHistoryLiveScores = useCallback(
    async (options?: {
      forceRefresh?: boolean;
      allowWebFallback?: boolean;
      silent?: boolean;
    }) => {
      const activeUser = authUserRef.current;
      if (!activeUser || !activeUser.emailVerified) {
        return;
      }
      const activeUid = activeUser.uid;
      const forceRefresh = Boolean(options?.forceRefresh);
      const allowWebFallback = Boolean(options?.allowWebFallback);
      const silent = Boolean(options?.silent);

      const queries: Array<LiveScoreQueryItem & { priority: number }> = [];

      for (const item of multipleHistoryRef.current) {
        if (item.status === 'cashed_out' || item.status === 'won') continue;
        const hasOpenLeg = item.legs.some(
          (l) =>
            l.status === 'pending' ||
            l.liveScore?.state === 'in' ||
            (l.liveScore?.state !== 'post' && l.liveScore?.state !== 'cancelled')
        );
        if (item.status !== 'pending' && !hasOpenLeg) continue;
        item.legs.forEach((leg, legIdx) => {
          const isPostDone =
            (leg.liveScore?.state === 'post' &&
              leg.actualScore !== undefined &&
              leg.status !== 'pending') ||
            leg.status === 'cancelled' ||
            leg.liveScore?.state === 'cancelled';
          if (!forceRefresh && isPostDone) return;
          const priority =
            leg.liveScore?.state === 'in'
              ? 0
              : leg.status === 'pending'
                ? 1
                : 2;
          queries.push({
            key: `mul:${item.id}:${legIdx}`,
            eventId: leg.eventId,
            leagueSlug: leg.leagueSlug,
            competition: leg.competition || item.competition,
            homeTeam: leg.homeTeam,
            awayTeam: leg.awayTeam,
            marketLabel: leg.marketLabel,
            dateHint: item.createdAt,
            priority,
          });
        });
      }

      for (const item of historyRef.current) {
        if (item.actualScore !== undefined) continue;
        const isPostDone =
          item.liveScore?.state === 'post' ||
          item.liveScore?.state === 'cancelled';
        if (!forceRefresh && isPostDone) continue;
        const priority =
          item.liveScore?.state === 'in'
            ? 0
            : !item.actualScore
              ? 1
              : 2;
        queries.push({
          key: `ana:${item.id}`,
          eventId: item.liveScore?.eventId,
          leagueSlug: item.liveScore?.leagueSlug,
          competition: item.competition,
          homeTeam: item.homeTeam.name,
          awayTeam: item.awayTeam.name,
          dateHint: item.createdAt,
          priority,
        });
      }

      queries.sort((a, b) => a.priority - b.priority);
      const boundedQueries: LiveScoreQueryItem[] = queries
        .slice(0, 35)
        .map(({ priority: _p, ...rest }) => rest);

      if (queries.length === 0) {
        if (!silent) {
          setMultipleCheckMessage(
            'Todos os jogos salvos no histórico já estão com placar ou status finalizado.'
          );
        }
        return;
      }

      setIsCheckingMultipleResults(true);
      if (!silent) {
        setMultipleCheckMessage(null);
      }

      try {
        const res = await fetch('/api/live-scores', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            matches: boundedQueries,
            forceRefresh,
            allowWebFallback,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'Erro ao buscar placares ao vivo na web.');
        }

        const results: LiveScoreMatchResult[] = Array.isArray(json.results)
          ? json.results
          : [];
        if (
          authUserRef.current?.uid !== activeUid ||
          !authUserRef.current?.emailVerified
        ) {
          return;
        }
        const byKey = new Map(results.map((r) => [r.key, r]));

        let liveCount = 0;
        let finishedCount = 0;
        let cancelledCount = 0;
        let foundCount = 0;

        for (const r of results) {
          if (!r.found) continue;
          foundCount += 1;
          if (r.state === 'in') liveCount += 1;
          else if (r.state === 'post') finishedCount += 1;
          else if (r.state === 'cancelled') cancelledCount += 1;
        }

        const updatedMultiplesToSync: MultipleHistoryItem[] = [];
        const notifiedMessages: {
          title: string;
          message: string;
          category: InAppNotificationItem['category'];
        }[] = [];

        const nextMultiples = multipleHistoryRef.current.map((item) => {
          let changed = false;
          const nextLegs = item.legs.map((leg, legIdx) => {
            const match = byKey.get(`mul:${item.id}:${legIdx}`);
            if (!match || !match.found) return leg;

            const hasNumericScore =
              typeof match.homeGoals === 'number' &&
              typeof match.awayGoals === 'number';

            if (
              hasNumericScore &&
              leg.liveScore &&
              (match.homeGoals! > leg.liveScore.homeGoals ||
                match.awayGoals! > leg.liveScore.awayGoals) &&
              settingsRef.current.notifications.notifyLiveGoals
            ) {
              notifiedMessages.push({
                title: 'Gol ao vivo',
                message: `${leg.homeTeam} ${match.homeGoals} × ${match.awayGoals} ${leg.awayTeam}`,
                category: 'goal',
              });
            }

            const isCancelledMatch =
              match.state === 'cancelled' || match.marketStatus === 'cancelled';

            const nextLiveScore: LiveMatchScore = {
              homeGoals: !isCancelledMatch && hasNumericScore ? match.homeGoals! : 0,
              awayGoals: !isCancelledMatch && hasNumericScore ? match.awayGoals! : 0,
              state: match.state,
              clock: match.clock,
              statusDetail: match.statusDetail,
              updatedAt: match.updatedAt,
              sourceLabel: match.sourceLabel,
              eventId: match.eventId || leg.eventId,
              leagueSlug: match.leagueSlug || leg.leagueSlug,
            };

            const nextActual = isCancelledMatch
              ? undefined
              : match.completed && hasNumericScore
                ? {
                    homeGoals: match.homeGoals!,
                    awayGoals: match.awayGoals!,
                    statusDetail: match.statusDetail,
                  }
                : leg.actualScore;

            const nextLegStatus: MultipleLegStatus =
              leg.status === 'pending' && isCancelledMatch
                ? 'cancelled'
                : match.completed &&
                    leg.status === 'pending' &&
                    match.marketStatus
                  ? match.marketStatus
                  : leg.status;

            const nextEventId = match.eventId || leg.eventId;
            const nextLeagueSlug = match.leagueSlug || leg.leagueSlug;
            const prevLs = leg.liveScore;
            const lsChanged =
              !prevLs ||
              prevLs.homeGoals !== nextLiveScore.homeGoals ||
              prevLs.awayGoals !== nextLiveScore.awayGoals ||
              prevLs.state !== nextLiveScore.state ||
              (prevLs.clock ?? '') !== (nextLiveScore.clock ?? '') ||
              prevLs.statusDetail !== nextLiveScore.statusDetail ||
              (prevLs.eventId ?? '') !== (nextLiveScore.eventId ?? '') ||
              (prevLs.leagueSlug ?? '') !== (nextLiveScore.leagueSlug ?? '');
            const prevActual = leg.actualScore;
            const actualChanged =
              Boolean(prevActual) !== Boolean(nextActual) ||
              (prevActual &&
                nextActual &&
                (prevActual.homeGoals !== nextActual.homeGoals ||
                  prevActual.awayGoals !== nextActual.awayGoals ||
                  (prevActual.statusDetail ?? '') !==
                    (nextActual.statusDetail ?? '')));
            const legChanged =
              lsChanged ||
              actualChanged ||
              nextLegStatus !== leg.status ||
              (nextEventId ?? '') !== (leg.eventId ?? '') ||
              (nextLeagueSlug ?? '') !== (leg.leagueSlug ?? '');

            if (!legChanged) {
              return leg;
            }
            changed = true;

            return {
              ...leg,
              eventId: nextEventId,
              leagueSlug: nextLeagueSlug,
              liveScore: nextLiveScore,
              actualScore: nextActual,
              status: nextLegStatus,
            };
          });

          if (!changed || item.status === 'cashed_out' || item.status === 'won') return item;
          const nextStatus =
            item.status === 'pending' ? deriveTipStatus(nextLegs) : item.status;
          if (
            item.status === 'pending' &&
            (nextStatus === 'won' ||
              nextStatus === 'lost' ||
              nextStatus === 'cancelled') &&
            settingsRef.current.notifications.notifyBetResolved
          ) {
            notifiedMessages.push({
              title:
                nextStatus === 'won'
                  ? 'Bilhete ganho!'
                  : nextStatus === 'cancelled'
                    ? 'Bilhete cancelado'
                    : 'Bilhete encerrado',
              message: `${item.competition} (${
                nextStatus === 'won'
                  ? 'Ganha'
                  : nextStatus === 'cancelled'
                    ? 'Adiada / Cancelada'
                    : 'Perdida'
              })`,
              category: 'bet',
            });
          }
          const updatedItem: MultipleHistoryItem = {
            ...item,
            legs: nextLegs,
            status: nextStatus,
            resolvedAt:
              nextStatus === 'pending'
                ? undefined
                : item.resolvedAt || new Date().toISOString(),
          };
          updatedMultiplesToSync.push(updatedItem);
          return updatedItem;
        });
        multipleHistoryRef.current = nextMultiples;
        setMultipleHistory(nextMultiples);

        const updatedAnalysesToSync: PredictionHistoryItem[] = [];
        setHistory((prev) =>
          prev.map((item) => {
            const match = byKey.get(`ana:${item.id}`);
            if (!match || !match.found || item.actualScore !== undefined) {
              return item;
            }

            const hasNumericScore =
              typeof match.homeGoals === 'number' &&
              typeof match.awayGoals === 'number';

            if (
              hasNumericScore &&
              item.liveScore &&
              (match.homeGoals! > item.liveScore.homeGoals ||
                match.awayGoals! > item.liveScore.awayGoals) &&
              settingsRef.current.notifications.notifyLiveGoals
            ) {
              notifiedMessages.push({
                title: 'Gol ao vivo',
                message: `${item.homeTeam.name} ${match.homeGoals} × ${match.awayGoals} ${item.awayTeam.name}`,
                category: 'goal',
              });
            }

            const isCancelledMatch = match.state === 'cancelled';

            const nextLiveScore: LiveMatchScore = {
              homeGoals: !isCancelledMatch && hasNumericScore ? match.homeGoals! : 0,
              awayGoals: !isCancelledMatch && hasNumericScore ? match.awayGoals! : 0,
              state: match.state,
              clock: match.clock,
              statusDetail: match.statusDetail,
              updatedAt: match.updatedAt,
              sourceLabel: match.sourceLabel,
              eventId: match.eventId || item.liveScore?.eventId,
              leagueSlug: match.leagueSlug || item.liveScore?.leagueSlug,
            };

            const nextActual = isCancelledMatch
              ? item.actualScore
              : !item.actualScore && match.completed && hasNumericScore
                ? {
                    homeGoals: match.homeGoals!,
                    awayGoals: match.awayGoals!,
                    recordedAt: match.updatedAt,
                  }
                : item.actualScore;

            const updatedAnalysis: PredictionHistoryItem = {
              ...item,
              liveScore: nextLiveScore,
              actualScore: nextActual,
            };
            updatedAnalysesToSync.push(updatedAnalysis);
            return updatedAnalysis;
          })
        );

        for (const msg of notifiedMessages.slice(0, 2)) {
          pushNotification(msg);
        }

        const user = authUserRef.current;
        if (user && user.emailVerified && user.uid === activeUid) {
          for (const m of updatedMultiplesToSync) {
            void updateUserMultipleSlip(
              user.uid,
              m.id,
              {
                legs: m.legs,
                status: m.status,
                resolvedAt: m.resolvedAt,
              },
              { preserveTerminalLegs: true }
            ).catch((err) => {
              console.warn('Falha ao sincronizar atualização do bilhete:', m.id, err);
            });
          }
          for (const a of updatedAnalysesToSync) {
            void updateUserAnalysisScore(user.uid, a.id, {
              liveScore: a.liveScore,
              actualScore: a.actualScore,
            }).catch((err) => {
              console.warn('Falha ao sincronizar placar da análise:', a.id, err);
            });
          }
        }

        setLiveScoresUpdatedAt(json.checkedAt || new Date().toISOString());

        if (!silent) {
          const summaryParts: string[] = [];
          if (liveCount > 0) {
            summaryParts.push(
              `${liveCount} ${liveCount === 1 ? 'jogo ao vivo' : 'jogos ao vivo'}`
            );
          }
          if (finishedCount > 0) {
            summaryParts.push(
              `${finishedCount} ${
                finishedCount === 1 ? 'finalizado' : 'finalizados'
              }`
            );
          }
          if (cancelledCount > 0) {
            summaryParts.push(
              `${cancelledCount} ${
                cancelledCount === 1
                  ? 'partida cancelada (adiada)'
                  : 'partidas canceladas (adiadas)'
              }`
            );
          }

          if (summaryParts.length > 0) {
            setMultipleCheckMessage(
              `Atualizado com dados da web: ${summaryParts.join(' · ')}.`
            );
          } else if (foundCount > 0) {
            setMultipleCheckMessage(
              `Placares verificados na web (${foundCount} ${
                foundCount === 1 ? 'partida ainda agendada' : 'partidas ainda agendadas'
              }).`
            );
          } else {
            setMultipleCheckMessage(
              'Nenhum placar ao vivo, encerrado ou adiado localizado na web no momento.'
            );
          }
        }
      } catch (err: any) {
        if (!silent) {
          setMultipleCheckMessage(
            err?.message || 'Não foi possível buscar placares ao vivo na web agora.'
          );
        }
      } finally {
        setIsCheckingMultipleResults(false);
      }
    },
    []
  );

  // Auto-load live scores when entering Histórico (logged in) + poll every 45s while visible & active
  useEffect(() => {
    if (activeTab !== 'history' || !authUser || !authUser.emailVerified) return;
    if (
      loadedMultiplesUidRef.current !== authUser.uid ||
      loadedAnalysesUidRef.current !== authUser.uid
    ) {
      return;
    }
    if (historyRef.current.length === 0 && multipleHistoryRef.current.length === 0) {
      return;
    }

    refreshHistoryLiveScores({
      forceRefresh: false,
      allowWebFallback: false,
      silent: true,
    });

    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const hasTrackableMultiple = multipleHistoryRef.current.some((m) =>
        m.legs.some(
          (l) =>
            l.liveScore?.state === 'in' ||
            (l.status === 'pending' &&
              l.liveScore?.state !== 'post' &&
              l.liveScore?.state !== 'cancelled')
        )
      );
      const hasTrackableAnalysis = historyRef.current.some(
        (h) =>
          h.liveScore?.state === 'in' ||
          (!h.actualScore &&
            h.liveScore?.state !== 'post' &&
            h.liveScore?.state !== 'cancelled')
      );
      if (hasTrackableMultiple || hasTrackableAnalysis) {
        refreshHistoryLiveScores({
          forceRefresh: true,
          allowWebFallback: false,
          silent: true,
        });
      }
    }, 45000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [activeTab, authUser, refreshHistoryLiveScores]);

  const handleCheckMultipleResults = useCallback(() => {
    refreshHistoryLiveScores({
      forceRefresh: true,
      allowWebFallback: true,
      silent: false,
    });
  }, [refreshHistoryLiveScores]);

  const handleImportBetSlip = useCallback(
    (item: MultipleHistoryItem) => {
      const user = requireVerifiedUserForHistory();
      if (!user) return;
      const normalizedItem: MultipleHistoryItem = {
        ...item,
        id: sanitizeDocId(item.id),
      };
      const next = [normalizedItem, ...multipleHistoryRef.current];
      multipleHistoryRef.current = next;
      setMultipleHistory(next);
      setMultipleCheckMessage(
        'Bilhete importado no histórico. Buscando placares ao vivo na web...'
      );
      void createUserMultiple(user.uid, normalizedItem)
        .then(() => {
          if (authUserRef.current?.uid !== user.uid) return;
          void refreshHistoryLiveScores({
            forceRefresh: false,
            allowWebFallback: false,
            silent: false,
          });
        })
        .catch((err) =>
          setFirestoreError(err instanceof Error ? err : new Error(String(err)))
        );
    },
    [refreshHistoryLiveScores, requireVerifiedUserForHistory]
  );

  const handleSaveDailyBetSlip = useCallback(
    (payload: {
      selections: BetSlipSelection[];
      betType: MultipleBetType;
      sgpMatchTitle?: string;
      stake: number;
      totalOdd: number;
      potentialReturn: number;
      combinedProbabilityPct: number;
    }): boolean => {
      const user = requireVerifiedUserForHistory();
      if (!user) return false;
      if (payload.selections.length === 0 || payload.selections.length > 20) {
        return false;
      }
      if (
        !Number.isFinite(payload.totalOdd) ||
        payload.totalOdd < 1 ||
        payload.totalOdd > 100000 ||
        !Number.isFinite(payload.stake) ||
        payload.stake < 0 ||
        payload.stake > 10000000 ||
        !Number.isFinite(payload.potentialReturn) ||
        payload.potentialReturn < 0 ||
        payload.potentialReturn > 100000000
      ) {
        return false;
      }
      const sig = `bets:${payload.betType}:${payload.selections
        .map((s) => `${s.match.eventId}:${s.marketKey}`)
        .join('|')}:${Date.now()}`.slice(0, 500);
      const compTitle =
        payload.sgpMatchTitle ||
        (payload.betType === 'single'
          ? `Aposta simples · ${payload.selections[0].match.competition}`
          : `Múltipla de Hoje (${payload.selections.length} seleções)`);

      const uniqueEventIds = new Set(
        payload.selections.map((s) => s.match.eventId)
      );

      const item: MultipleHistoryItem = {
        id: sanitizeDocId(`${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
        tipSignature: sig,
        createdAt: new Date().toISOString(),
        competition: compTitle,
        leagueSlug:
          uniqueEventIds.size === 1
            ? payload.selections[0].match.leagueSlug
            : 'today',
        dayFilter: 'today',
        betType: payload.betType,
        legs: payload.selections.map((s) => ({
          eventId: s.match.eventId,
          leagueSlug: s.match.leagueSlug,
          homeTeam: s.match.homeTeam,
          awayTeam: s.match.awayTeam,
          homeShortCode: s.match.homeShortCode,
          awayShortCode: s.match.awayShortCode,
          homeLogoUrl: s.match.homeLogoUrl,
          awayLogoUrl: s.match.awayLogoUrl,
          homeColor: s.match.homeColor,
          awayColor: s.match.awayColor,
          competition: s.match.competition,
          dateLabel: s.match.dateLabel,
          marketLabel: s.marketLabel,
          probabilityPct: s.probabilityPct,
          expectedGoalsHome: s.match.expectedGoalsHome,
          expectedGoalsAway: s.match.expectedGoalsAway,
          rationale:
            payload.betType === 'sgp'
              ? `Criar Aposta (SGP) · Leg @${s.odd.toFixed(2)}`
              : `Odd calibrada @${s.odd.toFixed(2)} no Sportsbook`,
          odd: s.odd,
          status: 'pending',
          ...(s.match.state === 'in' &&
          typeof s.match.homeScore === 'number' &&
          Number.isFinite(s.match.homeScore) &&
          typeof s.match.awayScore === 'number' &&
          Number.isFinite(s.match.awayScore)
            ? {
                liveScore: {
                  homeGoals: s.match.homeScore,
                  awayGoals: s.match.awayScore,
                  state: 'in' as const,
                  clock: s.match.clock,
                  statusDetail: s.match.statusDetail || s.match.dateLabel,
                  updatedAt: new Date().toISOString(),
                  sourceLabel: 'ESPN Live',
                  eventId: s.match.eventId,
                  leagueSlug: s.match.leagueSlug,
                },
              }
            : {}),
        })),
        combinedProbabilityPct: payload.combinedProbabilityPct,
        totalOdd: payload.totalOdd,
        stake: payload.stake,
        potentialReturn: payload.potentialReturn,
        status: 'pending',
        source: 'tip',
      };

      const next = [item, ...multipleHistoryRef.current];
      multipleHistoryRef.current = next;
      setMultipleHistory(next);
      void createUserMultiple(user.uid, item).catch((err) =>
        setFirestoreError(err instanceof Error ? err : new Error(String(err)))
      );
      pushNotification({
        title: 'Bilhete salvo no Histórico',
        message: `${compTitle} · Odd @${payload.totalOdd.toFixed(2)}`,
        category: 'bet',
      });
      return true;
    },
    [pushNotification, requireVerifiedUserForHistory]
  );

  const handleCashOutSlip = useCallback(
    (itemId: string, cashOutAmount: number) => {
      const user = requireVerifiedUserForHistory();
      if (!user) return;
      const current = multipleHistoryRef.current.find((m) => m.id === itemId);
      if (!current || current.status !== 'pending') return;
      const nowIso = new Date().toISOString();
      const safeAmount = Number(Math.max(0, cashOutAmount).toFixed(2));

      setMultipleHistory((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                status: 'cashed_out',
                cashedOutAmount: safeAmount,
                cashedOutAt: nowIso,
                resolvedAt: nowIso,
              }
            : item
        )
      );

      void cashOutUserMultipleSlip(user.uid, itemId, safeAmount, nowIso).catch(
        (err) =>
          setFirestoreError(
            err instanceof Error ? err : new Error(String(err))
          )
      );

      pushNotification({
        title: 'Cash-Out confirmado',
        message: `${current.competition} · Encerrada por R$ ${safeAmount
          .toFixed(2)
          .replace('.', ',')}`,
        category: 'bet',
      });
    },
    [pushNotification, requireVerifiedUserForHistory]
  );

  const handleAnalyzeDailyBetMatch = useCallback(
    (match: DailyBetOddsMatch) => {
      setHomeTeamInput(match.homeTeam);
      setAwayTeamInput(match.awayTeam);
      setCompetitionInput(match.competition);
      setActiveTab('modules');
      runAnalysis(match.homeTeam, match.awayTeam, match.competition);
    },
    [runAnalysis]
  );

  const showHistoryMenu = Boolean(authUser && authUser.emailVerified);
  const isBettingMenuEnabled = Boolean(globalConfig.bettingMenuEnabled);
  const showHistoryFloating = showHistoryMenu && isBettingMenuEnabled;
  const showProfileMenu = Boolean(authUser && !isAdmin);
  const showAdminMenu = !authUser || isAdmin;

  const navItems: {
    id: AppTab;
    label: string;
    mobileLabel?: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'analyzer', label: 'Dashboard', icon: Compass },
    ...(showHistoryMenu
      ? [{ id: 'history' as AppTab, label: 'Histórico', icon: BookmarkCheck }]
      : []),
    ...(isBettingMenuEnabled || isAdmin
      ? [{ id: 'betting' as AppTab, label: 'Apostas', icon: Ticket }]
      : []),
    { id: 'tips', label: 'Dicas quentes', mobileLabel: 'Dicas', icon: Flame },
    { id: 'fixtures', label: 'Jogos', icon: CalendarDays },
    { id: 'modules', label: 'Modelos', icon: Layers },
    { id: 'settings', label: 'Ajustes', icon: SlidersHorizontal },
    ...(showProfileMenu
      ? [{ id: 'profile' as AppTab, label: 'Perfil', icon: UserIcon }]
      : []),
    ...(showAdminMenu
      ? [{ id: 'admin' as AppTab, label: 'Admin', icon: ShieldCheck }]
      : []),
  ];

  const barNavItems = showHistoryFloating
    ? navItems.filter((i) => i.id !== 'history')
    : navItems;

  const mobilePrimaryTabIds: AppTab[] = [
    'analyzer',
    ...(showHistoryMenu && !showHistoryFloating ? (['history'] as AppTab[]) : []),
    ...(isBettingMenuEnabled || isAdmin ? (['betting'] as AppTab[]) : []),
    'tips',
    'fixtures',
    'modules',
  ];
  const mobilePrimaryItems = barNavItems.filter((i) =>
    mobilePrimaryTabIds.includes(i.id)
  );
  const mobileSecondaryItems = barNavItems.filter(
    (i) => !mobilePrimaryTabIds.includes(i.id)
  );
  const isSecondaryActive = mobileSecondaryItems.some((i) => i.id === activeTab);

  const selectTab = (tab: AppTab) => {
    if (tab === 'history' && !showHistoryMenu) {
      requireVerifiedUserForHistory();
      setIsMobileMoreOpen(false);
      return;
    }
    setActiveTab(tab);
    setIsMobileMoreOpen(false);
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F6F7F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-24 lg:pb-12 transition-colors">
      {/* Toast Notifications Stack */}
      {notificationsList.length > 0 && (
        <div className="fixed top-16 left-3 right-3 sm:left-auto sm:right-4 sm:w-80 z-50 space-y-2 pointer-events-none">
          {notificationsList.map((n) => (
            <div
              key={n.id}
              className="pointer-events-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg p-3 flex items-start gap-2.5"
            >
              <Bell className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {n.title}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug mt-0.5 break-words">
                  {n.message}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setNotificationsList((prev) => prev.filter((item) => item.id !== n.id))
                }
                aria-label="Fechar notificação"
                className="min-h-[32px] min-w-[32px] -mr-1 -mt-1 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Sticky Header (Black 60% -> Green 40% Gradient / Logo +100% / Borderless Icon-Only Controls) */}
      <header className="sticky top-0 z-30 bg-gradient-to-r from-black from-60% to-emerald-700 border-b border-emerald-950/70 text-white">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 lg:px-6 xl:px-8 min-h-[96px] sm:min-h-[112px] lg:min-h-[124px] py-1.5 flex items-center justify-between gap-1.5 sm:gap-2.5 lg:gap-3">
          {/* Left Zone: Brand */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 shrink-0">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                selectTab('analyzer');
              }}
              aria-label={globalConfig.appName || 'CampoStats'}
              className="font-display text-xl sm:text-2xl lg:text-[26px] font-bold tracking-tight text-white whitespace-nowrap shrink-0 truncate max-w-[calc(100vw-130px)] sm:max-w-[440px] lg:max-w-[552px] py-0.5 rounded-lg active:opacity-80 transition-opacity inline-flex items-center"
            >
              {globalConfig.appLogoUrl && !appLogoLoadError ? (
                <img
                  src={globalConfig.appLogoUrl}
                  alt={globalConfig.appName || 'CampoStats'}
                  referrerPolicy="no-referrer"
                  onError={() => setAppLogoLoadError(true)}
                  className="h-[88px] sm:h-[104px] lg:h-[112px] w-auto max-w-[calc(100vw-140px)] sm:max-w-[420px] lg:max-w-[536px] object-contain"
                />
              ) : (
                globalConfig.appName || 'CampoStats'
              )}
            </a>
          </div>

          {/* Desktop Navigation (Responsive 1024px+ with highlighted Dicas menu) */}
          <nav
            aria-label="Navegação principal"
            className="hidden lg:flex items-center gap-1 xl:gap-1.5 text-xs xl:text-[13px] font-medium text-zinc-300 min-w-0 overflow-x-auto no-scrollbar py-1"
          >
            {barNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              const isTips = item.id === 'tips';

              if (isTips) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`min-h-[40px] px-2.5 xl:px-3.5 py-1.5 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 font-bold tracking-tight transition-all active:scale-[0.97] ${
                      active
                        ? 'bg-amber-400 text-slate-950 shadow-sm'
                        : 'bg-amber-950/75 text-amber-200 hover:bg-amber-900/80'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active
                          ? 'text-slate-950 stroke-[2.4]'
                          : 'text-amber-400 stroke-[2.25]'
                      }`}
                    />
                    <span className="xl:hidden">{item.mobileLabel ?? item.label}</span>
                    <span className="hidden xl:inline">{item.label}</span>
                  </button>
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[40px] px-2 xl:px-2.5 py-1.5 rounded-xl transition-all whitespace-nowrap shrink-0 active:scale-[0.97] ${
                    active
                      ? 'bg-emerald-950/80 text-emerald-300 font-semibold'
                      : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Header Controls: Borderless Icon-Only Actions */}
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {authUser ? (
              <>
                {onlineUsersCount !== null && (
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label={`${onlineUsersCount} ${onlineUsersCount === 1 ? 'usuário online' : 'usuários online'} agora`}
                    title={`${onlineUsersCount} ${onlineUsersCount === 1 ? 'usuário online' : 'usuários online'} agora`}
                    className="inline-flex items-center gap-1 min-h-[26px] px-1.5 sm:px-2 py-0.5 rounded-lg bg-black/45 text-emerald-100 text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0"
                  >
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    <span>{onlineUsersCount}</span>
                    <span className="hidden sm:inline lg:hidden xl:inline">online</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => selectTab(isAdmin ? 'admin' : 'profile')}
                  aria-label={
                    isAdmin
                      ? `Painel Admin (${authUser.email || ''})`
                      : `Abrir meu perfil (${authUser.email || ''})`
                  }
                  title={
                    isAdmin
                      ? `Painel Admin (${authUser.email || ''})`
                      : `Abrir meu perfil (${authUser.email || ''})`
                  }
                  className={`min-h-[40px] min-w-[40px] p-2 rounded-xl inline-flex items-center justify-center transition-colors active:scale-[0.95] shrink-0 ${
                    activeTab === 'profile' || (isAdmin && activeTab === 'admin')
                      ? 'bg-black/45 text-emerald-200'
                      : 'text-white hover:bg-white/15'
                  }`}
                >
                  {authUser.photoURL ? (
                    <img
                      src={authUser.photoURL}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <UserIcon className="w-5 h-5 shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                  aria-label="Sair da conta"
                  title="Sair da conta"
                  className="hidden sm:inline-flex min-h-[40px] min-w-[40px] p-2 rounded-xl hover:bg-rose-950/70 text-zinc-300 hover:text-rose-300 items-center justify-center transition-colors active:scale-[0.95] shrink-0 disabled:opacity-60"
                >
                  <LogOut className="w-5 h-5 shrink-0" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleSignInGoogle}
                disabled={isSigningIn}
                aria-label={isSigningIn ? 'Entrando...' : 'Entrar com Google'}
                title={isSigningIn ? 'Entrando...' : 'Entrar com Google'}
                className="min-h-[40px] min-w-[40px] p-2 rounded-xl text-white hover:bg-white/15 inline-flex items-center justify-center transition-colors active:scale-[0.95] shrink-0 disabled:opacity-60"
              >
                <LogIn className="w-5 h-5 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
              title={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
              className="min-h-[40px] min-w-[40px] p-2 rounded-xl hover:bg-white/15 text-white inline-flex items-center justify-center transition-colors active:scale-[0.95] shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="w-5 h-5 text-amber-300 shrink-0" />
              ) : (
                <Moon className="w-5 h-5 text-white shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsMobileMoreOpen((prev) => !prev)}
              aria-expanded={isMobileMoreOpen}
              aria-label="Abrir menu Mais"
              title="Mais opções"
              className={`md:hidden min-h-[40px] min-w-[40px] p-2 rounded-xl inline-flex items-center justify-center transition-colors active:scale-[0.95] shrink-0 ${
                isSecondaryActive || isMobileMoreOpen
                  ? 'bg-black/45 text-emerald-200'
                  : 'text-white hover:bg-white/15'
              }`}
            >
              <Menu className="w-5 h-5 shrink-0" />
            </button>
          </div>
        </div>
      </header>

      {/* Faixa global de aviso de manutenção no topo */}
      {globalConfig.maintenanceMode && (
        <div
          role="status"
          aria-live="polite"
          className="bg-amber-500/15 dark:bg-amber-950/85 border-b border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100"
        >
          <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm font-medium">
            <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Modo manutenção ativo:</strong> manutenção programada em andamento. Alguns recursos podem apresentar instabilidade temporária.
            </span>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main id="top" className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-3.5 sm:pt-6">
        {globalConfig.bannerLogoEnabled &&
          globalConfig.bannerLogoUrl &&
          !bannerLogoLoadError && (
            <div className="mb-4 px-3 py-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 flex items-center justify-center overflow-hidden">
              <img
                src={globalConfig.bannerLogoUrl}
                alt={globalConfig.appName || 'Logotipo'}
                referrerPolicy="no-referrer"
                onError={() => setBannerLogoLoadError(true)}
                className="max-h-[112px] sm:max-h-32 w-auto max-w-full object-contain"
              />
            </div>
          )}

        {userAccount?.status === 'blocked' && (
          <div className="mb-4 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200">
            Sua conta está temporariamente suspensa pelo administrador. Entre em contato caso considere um engano.
          </div>
        )}

        {authError && (
          <div
            role="alert"
            className="mb-4 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 text-xs sm:text-sm text-rose-900 dark:text-rose-200 flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed break-words">{authError}</p>
            </div>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              aria-label="Fechar aviso de login"
              className="min-h-[36px] min-w-[36px] rounded-lg text-rose-500 hover:text-rose-800 dark:hover:text-rose-100 inline-flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* TAB 1: DASHBOARD (Super Dica Combinada) */}
        {activeTab === 'analyzer' && (
          <div>
            <SuperCombinedTipCard
              tip={superCombinedTip}
              isLoading={isLoadingSuperTip}
              error={superTipError}
              savedSignatures={savedSuperTipSignatures}
              isCalibratingAi={isCalibratingSuperAi}
              aiError={superAiError}
              canUseHistory={showHistoryMenu}
              onCalibrateAi={() =>
                void calibrateSuperTipWithAi(Boolean(superCombinedTip?.aiEnhanced))
              }
              onRefresh={() => fetchSuperCombinedTip(true)}
              onOpenTipsMenu={() => setActiveTab('tips')}
              onOpenHistory={() => {
                if (!showHistoryMenu) {
                  requireVerifiedUserForHistory();
                  return;
                }
                setHistoryInitialSection('multiple');
                setActiveTab('history');
              }}
              onSelectLeg={handleSelectMultipleLeg}
              onSaveToHistory={handleSaveSuperCombinedTip}
            />
          </div>
        )}

        {/* TAB 2: APOSTAS (Sportsbook ao vivo, SGP e Cash-Out) */}
        {activeTab === 'betting' && (
          <BettingMenuView
            data={dailyBets}
            loading={isLoadingDailyBets}
            error={dailyBetsError}
            oddsMarginPct={globalConfig.oddsMarginPct}
            minTipProbabilityPct={globalConfig.minTipProbabilityPct}
            pendingSlips={
              showHistoryMenu
                ? multipleHistory.filter((m) => m.status === 'pending')
                : []
            }
            canUseHistory={showHistoryMenu}
            onRefresh={() => fetchDailyBets(true)}
            onAnalyzeMatch={handleAnalyzeDailyBetMatch}
            onSaveBetSlip={handleSaveDailyBetSlip}
            onCashOutSlip={handleCashOutSlip}
          />
        )}

        {/* TAB 2: DICAS QUENTES (Menu exclusivo para múltiplas, ligas mundiais e jogos de amanhã) */}
        {activeTab === 'tips' && (
          <div>
            <SerieAMultipleCard
              tip={multipleTip}
              selectedLeague={selectedMultipleLeague}
              selectedCount={selectedMultipleCount}
              dayFilter={multipleDayFilter}
              kickoffWindowLabel={
                globalConfig.tipsTimeFilterEnabled
                  ? formatKickoffWindowLabel(
                      globalConfig.tipsStartTime,
                      globalConfig.tipsEndTime
                    ) || undefined
                  : undefined
              }
              isLoading={isLoadingMultiple}
              error={multipleError}
              isSavedInHistory={isMultipleSavedInHistory}
              savedSignatures={savedSuperTipSignatures}
              aiTipsEnabled={aiTipsEnabled}
              isCalibratingAi={isCalibratingMultipleAi}
              aiError={multipleAiError}
              multipleHistorySummary={multipleHistorySummary}
              competitionFeedback={
                tipFeedbackByComp[selectedMultipleLeague] ?? {
                  leagueSlug: selectedMultipleLeague,
                  competitionLabel: multipleTip?.competition || selectedMultipleLeague,
                  rating: null,
                  note: '',
                  weights: {
                    ...DEFAULT_COMPETITION_WEIGHTS,
                    recentFormWeight: settings.recentFormWeight,
                    homeAdvantageMultiplier: settings.homeAdvantageMultiplier,
                  },
                  updatedAt: '',
                }
              }
              competitionHistoricalStats={computeTipCalibrationHistoricalStats(
                selectedMultipleLeague,
                multipleTip?.competition || selectedMultipleLeague,
                multipleHistory
              )}
              onApplyCompetitionFeedback={handleApplyCompetitionFeedback}
              onResetCompetitionFeedback={handleResetCompetitionFeedback}
              onChangeLeague={handleChangeMultipleLeague}
              onChangeCount={(cnt) => {
                hasUserChangedMultipleCountRef.current = true;
                setSelectedMultipleCount(cnt);
              }}
              onChangeDayFilter={handleChangeMultipleDayFilter}
              onToggleAiTips={handleToggleAiTips}
              onRecalibrateAi={() => {
                if (multipleTip) {
                  void calibrateMultipleTipWithAi(multipleTip, true);
                }
              }}
              onRefresh={() =>
                fetchMultipleTip(
                  selectedMultipleLeague,
                  selectedMultipleCount,
                  multipleDayFilter,
                  true
                )
              }
              canUseHistory={showHistoryMenu}
              onSelectLeg={handleSelectMultipleLeg}
              onSaveToHistory={handleSaveMultipleTip}
              onSaveCombinedToHistory={handleSaveCombinedMultipleTip}
              onOpenMultipleHistory={() => {
                if (!showHistoryMenu) {
                  requireVerifiedUserForHistory();
                  return;
                }
                setHistoryInitialSection('multiple');
                setActiveTab('history');
              }}
            />
          </div>
        )}

        {/* TAB 3: JOGOS (Menu separado para confrontos atuais e futuros) */}
        {activeTab === 'fixtures' && (
          <div className="max-w-5xl mx-auto space-y-4">
            <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-display text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                    Confrontos sugeridos
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    ESPN + Flashscore · Alterne entre competições e marque jogos de ligas diferentes para montar seu bilhete personalizado.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const effectiveScope: AppSettings['championshipScope'] =
                      fixtureLeagueFilter === 'scope:brasil'
                        ? 'brasil'
                        : fixtureLeagueFilter === 'scope:principais'
                          ? 'principais'
                          : fixtureLeagueFilter === 'scope:todos'
                            ? 'todos'
                            : settings.championshipScope;
                    const specificLeague = fixtureLeagueFilter.startsWith('scope:')
                      ? 'all'
                      : fixtureLeagueFilter;
                    fetchFixtures(
                      effectiveScope,
                      true,
                      settings.searchPreferences,
                      specificLeague
                    );
                  }}
                  disabled={isLoadingFixtures}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isLoadingFixtures ? 'animate-spin' : ''}`}
                  />
                  <span>Atualizar jogos</span>
                </button>
              </div>

              {/* Competition Selector & Team Filter */}
              <div className="mb-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="relative min-w-0">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 flex items-center">
                    <CompetitionFlag
                      leagueSlug={
                        fixtureLeagueFilter === 'all' || fixtureLeagueFilter.startsWith('scope:')
                          ? 'world'
                          : fixtureLeagueFilter
                      }
                      competition={
                        MULTIPLE_COMPETITIONS.find((c) => c.slug === fixtureLeagueFilter)?.label ||
                        'Internacional'
                      }
                      size="sm"
                    />
                  </span>
                  <select
                    aria-label="Filtrar partidas por competição"
                    value={fixtureLeagueFilter}
                    onChange={(e) => setFixtureLeagueFilter(e.target.value)}
                    disabled={isLoadingFixtures}
                    className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500 transition-colors disabled:opacity-60"
                  >
                    <optgroup label="Grupos de competições">
                      <option value="all">
                        Padrão do app ({settings.championshipScope === 'brasil' ? 'Brasil' : settings.championshipScope === 'principais' ? 'Principais ligas' : 'Todo o mundo'})
                      </option>
                      <option value="scope:todos">Todo o mundo (Várias ligas)</option>
                      <option value="scope:principais">Principais ligas</option>
                      <option value="scope:brasil">Brasil & Libertadores</option>
                    </optgroup>
                    <optgroup label="Destaques">
                      {fixtureCompetitionGroups.destaques.map((comp) => (
                        <option key={comp.slug} value={comp.slug}>
                          {comp.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Brasil · Nacionais e Regionais">
                      {fixtureCompetitionGroups.brasil_regional.map((comp) => (
                        <option key={comp.slug} value={comp.slug}>
                          {comp.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Europa & Seleções">
                      {fixtureCompetitionGroups.europa.map((comp) => (
                        <option key={comp.slug} value={comp.slug}>
                          {comp.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Américas & Mundo">
                      {fixtureCompetitionGroups.americas.map((comp) => (
                        <option key={comp.slug} value={comp.slug}>
                          {comp.label}
                        </option>
                      ))}
                      {fixtureCompetitionGroups.mundo.map((comp) => (
                        <option key={comp.slug} value={comp.slug}>
                          {comp.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>

                <div className="relative min-w-0">
                  <Search
                    className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={fixtureSearchQuery}
                    onChange={(e) => setFixtureSearchQuery(e.target.value)}
                    placeholder="Buscar time ou campeonato..."
                    aria-label="Buscar time ou campeonato na lista de jogos"
                    className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500 transition-colors"
                  />
                  {fixtureSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setFixtureSearchQuery('')}
                      aria-label="Limpar busca de jogos"
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 inline-flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {fixturesError && (
                <div className="mb-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200">
                  {fixturesError}
                </div>
              )}

              {selectedFixtures.length > 0 && (
                <div className="mb-4 rounded-xl border border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 p-3 space-y-2.5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5 text-xs">
                      <span className="font-bold text-emerald-900 dark:text-emerald-200 tabular-nums">
                        {selectedFixtures.length}{' '}
                        {selectedFixtures.length === 1
                          ? 'jogo selecionado'
                          : 'jogos selecionados'}
                        {selectedCompetitionsCount > 1 && (
                          <span className="font-semibold text-emerald-700 dark:text-emerald-300 ml-1">
                            · {selectedCompetitionsCount} competições
                          </span>
                        )}
                        <span className="font-normal text-emerald-700/80 dark:text-emerald-300/80 ml-1">
                          (máx. 10)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedFixtures([])}
                        className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-2"
                      >
                        Limpar
                      </button>
                    </div>

                    <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenFixtureTipModal('single')}
                        className="min-h-[40px] px-2.5 sm:px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Target className="w-3.5 h-3.5 shrink-0" />
                        <span>Simples</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenFixtureTipModal('multiple')}
                        className="min-h-[40px] px-2.5 sm:px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Ticket className="w-3.5 h-3.5 shrink-0" />
                        <span>Múltipla</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenFixtureTipModal('multiple_combined')}
                        className="min-h-[40px] px-2 sm:px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden min-[420px]:inline">Múlt. + Comb.</span>
                        <span className="min-[420px]:hidden">Combinada</span>
                      </button>
                    </div>
                  </div>

                  {/* Persistent selected matches tray across competitions */}
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/60">
                    {selectedFixtures.map((sel) => {
                      const selKey = getFixtureKey(sel);
                      return (
                        <span
                          key={selKey}
                          className="inline-flex items-center gap-1.5 max-w-full rounded-lg border border-emerald-200/90 dark:border-emerald-800/80 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-100"
                        >
                          <CompetitionFlag
                            leagueSlug={sel.leagueSlug}
                            competition={sel.competition}
                            size="sm"
                          />
                          <span className="truncate max-w-[200px]">
                            {sel.homeTeam} × {sel.awayTeam}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSelectedFixture(selKey)}
                            aria-label={`Remover ${sel.homeTeam} × ${sel.awayTeam} do bilhete`}
                            className="p-0.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {isLoadingFixtures && fixtures.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-700 dark:text-emerald-400" />
                  <span>Buscando jogos ao vivo e próximos confrontos (ESPN + Flashscore)...</span>
                </div>
              ) : filteredFixtures.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                    {fixtureSearchQuery
                      ? `Nenhum jogo encontrado para "${fixtureSearchQuery}" nesta seleção.`
                      : 'Nenhum jogo ao vivo ou agendado encontrado para esta competição no momento.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {fixtureSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setFixtureSearchQuery('')}
                        className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Limpar busca
                      </button>
                    )}
                    {fixtureLeagueFilter !== 'scope:todos' && (
                      <button
                        type="button"
                        onClick={() => setFixtureLeagueFilter('scope:todos')}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold"
                      >
                        Ver jogos de todo o mundo
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('modules')}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs font-semibold"
                    >
                      Pesquisar time em Modelos
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredFixtures.map((fx, idx) => {
                    const isFixtureLive = fx.dateLabel
                      .toLowerCase()
                      .startsWith('ao vivo');
                    const fxKey = getFixtureKey(fx);
                    const isSelected = selectedFixtureKeySet.has(fxKey);
                    const selectionLimitReached =
                      !isSelected && selectedFixtures.length >= 10;
                    const formattedCompetition = fx.competition.replace(/\s*·\s*/g, ' - ');
                    const formattedDateLabel = fx.dateLabel.replace(/\s*·\s*/g, ', ');

                    return (
                      <div
                        key={`${fx.homeTeam}-${fx.awayTeam}-${idx}`}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        onClick={() => {
                          if (!selectionLimitReached) {
                            handleToggleFixtureSelection(fx);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (!selectionLimitReached) {
                              handleToggleFixtureSelection(fx);
                            }
                          }
                        }}
                        className={`w-full rounded-[20px] border overflow-hidden flex flex-col justify-between text-left transition-all cursor-pointer select-none ${
                          isSelected
                            ? 'border-emerald-500 dark:border-emerald-500 bg-white dark:bg-slate-900 ring-2 ring-emerald-500/20 shadow-[0_4px_14px_rgba(16,185,129,0.12)]'
                            : selectionLimitReached
                              ? 'border-slate-200/70 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 opacity-60 cursor-not-allowed'
                              : 'border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_2px_10px_rgba(15,23,42,0.05)] dark:shadow-none hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-[0_4px_14px_rgba(15,23,42,0.08)]'
                        }`}
                      >
                        <div className="px-4 pt-3.5 pb-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2.5 min-w-0">
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <CompetitionFlag
                                leagueSlug={fx.leagueSlug}
                                competition={fx.competition}
                                size="sm"
                              />
                              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400 truncate">
                                {formattedCompetition}
                              </span>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums shrink-0 whitespace-nowrap ${
                                isFixtureLive
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {isFixtureLive && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span>{formattedDateLabel}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex items-center shrink-0">
                              <div className="w-11 h-11 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shadow-[0_1px_4px_rgba(15,23,42,0.08)] flex items-center justify-center p-1 overflow-hidden">
                                <TeamCrest
                                  name={fx.homeTeam}
                                  shortCode={fx.homeShortCode || fx.homeTeam.slice(0, 3).toUpperCase()}
                                  primaryColor={fx.homeColor || '#0F766E'}
                                  secondaryColor="#FFFFFF"
                                  logoUrl={fx.homeLogoUrl}
                                  size="sm"
                                />
                              </div>
                              <div className="-ml-3 w-11 h-11 rounded-full bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 shadow-[0_1px_4px_rgba(15,23,42,0.08)] flex items-center justify-center p-1 overflow-hidden">
                                <TeamCrest
                                  name={fx.awayTeam}
                                  shortCode={fx.awayShortCode || fx.awayTeam.slice(0, 3).toUpperCase()}
                                  primaryColor={fx.awayColor || '#1D4ED8'}
                                  secondaryColor="#FFFFFF"
                                  logoUrl={fx.awayLogoUrl}
                                  size="sm"
                                />
                              </div>
                            </div>

                            <div className="min-w-0 flex-1 text-[14px] sm:text-[15px] leading-snug font-semibold text-slate-900 dark:text-slate-100">
                              <span>{fx.homeTeam}</span>
                              <span className="font-normal text-slate-400 dark:text-slate-500 mx-1.5">
                                vs
                              </span>
                              <span>{fx.awayTeam}</span>
                            </div>
                          </div>
                        </div>

                        <div className="border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/40 dark:bg-slate-950/25 px-4 py-2.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-emerald-600 border-emerald-600 dark:bg-emerald-500 dark:border-emerald-500 text-white'
                                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600'
                              }`}
                              aria-hidden="true"
                            >
                              {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-slate-400 dark:text-slate-500 leading-tight truncate">
                                {fx.source === 'flashscore' ? 'Flashscore' : 'ESPN'}
                              </div>
                              <div
                                className={`text-xs font-semibold leading-tight truncate ${
                                  isSelected
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {isSelected ? 'Selecionado' : 'Selecionar jogo'}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectFixture(fx);
                              }}
                              className="min-h-[30px] px-3.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 text-[11px] font-semibold uppercase tracking-[0.04em] text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
                            >
                              Analisar
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <FixtureTipBuilderModal
              isOpen={isFixtureTipModalOpen}
              initialMode={fixtureTipModalMode}
              fixtures={selectedFixtures}
              settings={settings}
              savedSignatures={savedSuperTipSignatures}
              canUseHistory={showHistoryMenu}
              onClose={() => setIsFixtureTipModalOpen(false)}
              onSaveSlip={handleSaveCustomFixtureSlip}
              onAnalyzeSingleFixture={handleSelectFixture}
            />
          </div>
        )}

        {/* TAB 4: MODELOS (Analisador estatístico de futebol + 5 Módulos & Matriz de Poisson) */}
        {activeTab === 'modules' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Dedicated Card: Analisador estatístico de futebol */}
              <div className="lg:col-span-5">
                <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
                  <div className="mb-4">
                    <h1 className="font-display text-[48px] sm:text-[60px] font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.08] text-balance break-words">
                      Analisador estatístico de futebol
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                      Consulta dados atualizados na Internet e calcula probabilidades pelo modelo de Poisson.
                    </p>
                  </div>

                  <form onSubmit={handleSubmit} className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="team-search"
                        className="block text-xs font-semibold text-emerald-800 dark:text-emerald-400 mb-1"
                      >
                        Pesquisar por time
                      </label>
                      <div className="relative">
                        <Search
                          className="w-4 h-4 text-slate-400 dark:text-slate-500 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          id="team-search"
                          type="text"
                          value={teamSearchInput}
                          onChange={(e) => {
                            setTeamSearchInput(e.target.value);
                            if (teamSearchError) setTeamSearchError(null);
                          }}
                          placeholder="Ex: Flamengo, Palmeiras, Real Madrid..."
                          className="w-full min-h-[46px] pl-9 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500"
                        />
                        {teamSearchInput && (
                          <button
                            type="button"
                            onClick={() => {
                              setTeamSearchInput('');
                              setTeamSearchResult(null);
                              setTeamSearchError(null);
                            }}
                            aria-label="Limpar busca de time"
                            className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 inline-flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="competition-select"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Campeonato
                      </label>
                      <div className="relative flex items-center">
                        <span
                          className="pointer-events-none absolute left-3 flex items-center"
                          aria-hidden="true"
                        >
                          <CompetitionFlag
                            competition={competitionInput || 'Internacional'}
                            size="md"
                          />
                        </span>
                        <select
                          id="competition-select"
                          value={competitionInput}
                          onChange={(e) => {
                            const nextComp = e.target.value;
                            setCompetitionInput(nextComp);
                            if (teamSearchInput.trim().length >= 2 && teamSearchResult) {
                              void handleSearchTeamMatches(teamSearchInput, nextComp);
                            }
                          }}
                          className="w-full min-h-[46px] pl-10 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100 appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 dark:focus:border-emerald-500"
                        >
                          <option value="">Todos os campeonatos</option>
                          {competitionInput &&
                            !QUICK_LEAGUES.includes(competitionInput) && (
                              <option value={competitionInput}>
                                {competitionInput}
                              </option>
                            )}
                          {QUICK_LEAGUES.map((league) => (
                            <option key={league} value={league}>
                              {league}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="w-4 h-4 text-slate-500 dark:text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isSearchingTeam || isAnalyzing}
                      className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-65"
                    >
                      {isSearchingTeam ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>Buscando partidas do time...</span>
                        </>
                      ) : (
                        <>
                          <Search className="w-4 h-4 shrink-0" />
                          <span>Pesquisar partidas</span>
                        </>
                      )}
                    </button>
                  </form>

                  {teamSearchError && (
                    <div className="mt-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200">
                      {teamSearchError}
                    </div>
                  )}

                  {teamSearchResult && (
                    <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {teamSearchResult.team && (
                            <TeamCrest
                              name={teamSearchResult.team.name}
                              shortCode={teamSearchResult.team.shortCode}
                              primaryColor={teamSearchResult.team.primaryColor}
                              logoUrl={teamSearchResult.team.logoUrl}
                              size="xs"
                            />
                          )}
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {teamSearchResult.team
                              ? `Partidas de ${teamSearchResult.team.name}`
                              : `Resultados para "${teamSearchInput.trim()}"`}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {teamSearchResult.matches.length}{' '}
                          {teamSearchResult.matches.length === 1 ? 'jogo' : 'jogos'}
                        </span>
                      </div>

                      {teamSearchResult.usedCompetitionFallback && competitionInput && (
                        <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5">
                          Nenhuma partida em {competitionInput}; exibindo jogos em outros campeonatos.
                        </p>
                      )}

                      {teamSearchResult.matches.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800">
                          Nenhuma partida encontrada para este time no momento. Tente outro nome ou verifique a grafia.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
                          {teamSearchResult.matches.map((match, mIdx) => {
                            const isCurrentMatch =
                              analysis &&
                              analysis.data.homeTeam.name === match.homeTeam &&
                              analysis.data.awayTeam.name === match.awayTeam;
                            return (
                              <button
                                key={
                                  match.eventId ||
                                  `${match.homeTeam}-${match.awayTeam}-${mIdx}`
                                }
                                type="button"
                                disabled={isAnalyzing}
                                onClick={() => handleAnalyzeTeamMatch(match)}
                                className={`w-full text-left rounded-xl border p-3 transition-colors disabled:opacity-60 ${
                                  isCurrentMatch
                                    ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/40'
                                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-emerald-400 dark:hover:border-emerald-700 hover:bg-white dark:hover:bg-slate-900'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px] mb-2">
                                  <span className="inline-flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-300 font-medium">
                                    <CompetitionFlag
                                      leagueSlug={match.leagueSlug}
                                      competition={match.competition}
                                      size="sm"
                                    />
                                    <span className="truncate">{match.competition}</span>
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 font-mono tabular-nums shrink-0 whitespace-nowrap ${
                                      match.state === 'in'
                                        ? 'text-rose-600 dark:text-rose-400 font-bold'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {match.state === 'in' && (
                                      <span
                                        className="w-1.5 h-1.5 rounded-full bg-rose-600 dark:bg-rose-400 animate-pulse"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{match.dateLabel}</span>
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <div className="flex items-center shrink-0">
                                      <TeamCrest
                                        name={match.homeTeam}
                                        shortCode={
                                          match.homeShortCode ||
                                          match.homeTeam.slice(0, 3)
                                        }
                                        primaryColor={match.homeColor}
                                        logoUrl={match.homeLogoUrl}
                                        size="xs"
                                      />
                                      <span className="-ml-1">
                                        <TeamCrest
                                          name={match.awayTeam}
                                          shortCode={
                                            match.awayShortCode ||
                                            match.awayTeam.slice(0, 3)
                                          }
                                          primaryColor={match.awayColor}
                                          logoUrl={match.awayLogoUrl}
                                          size="xs"
                                        />
                                      </span>
                                    </div>
                                    <div className="min-w-0 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug truncate">
                                      {match.homeTeam}{' '}
                                      <span className="font-normal text-slate-400">×</span>{' '}
                                      {match.awayTeam}
                                    </div>
                                  </div>
                                  <span className="text-[11px] font-semibold font-mono text-emerald-700 dark:text-emerald-400 shrink-0 whitespace-nowrap">
                                    {match.scoreLabel ? `${match.scoreLabel} · ` : ''}
                                    Analisar
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {analyzeError && (
                    <div className="mt-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200">
                      {analyzeError}
                    </div>
                  )}

                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      Quer escolher um jogo da rodada?
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('fixtures')}
                      className="min-h-[44px] px-2.5 py-1 rounded-lg font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                    >
                      Ver agenda de jogos
                    </button>
                  </div>
                </section>
              </div>

              {/* Right Column on Desktop / Below on Mobile: Results */}
              <div className="lg:col-span-7 space-y-4">
                {isAnalyzing ? (
                  <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-8 text-center space-y-3">
                    <Loader2 className="w-8 h-8 animate-spin text-emerald-700 dark:text-emerald-400 mx-auto" />
                    <h2 className="font-display text-[40px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                      Consultando fontes esportivas ao vivo
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Coletando últimas 5 partidas, confrontos diretos, classificação atual, estatísticas complementares e fatores de campo para {homeTeamInput} × {awayTeamInput}.
                    </p>
                  </section>
                ) : analysis && model ? (
                  <ProbabilityHero
                    analysis={analysis}
                    model={model}
                    isSaved={isSavedInHistory}
                    isRefreshing={isAnalyzing}
                    canUseHistory={showHistoryMenu}
                    onSaveToHistory={handleSaveToHistory}
                    onRefresh={() =>
                      runAnalysis(
                        analysis.data.homeTeam.name,
                        analysis.data.awayTeam.name,
                        analysis.data.competition,
                        true
                      )
                    }
                    onOpenModules={() =>
                      modulesDetailsRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      })
                    }
                  />
                ) : (
                  <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto">
                      <BarChart2 className="w-6 h-6" />
                    </div>
                    <h2 className="font-display text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                      Pronto para analisar qualquer confronto
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Informe dois clubes no card Analisador ou escolha uma partida na aba Jogos para buscar estatísticas reais na Internet e gerar a matriz de probabilidades por Poisson.
                    </p>
                    <div className="pt-2 grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 max-w-md mx-auto text-xs text-slate-600 dark:text-slate-300">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">5 Módulos</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">Forma, H2H, Tabela</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">Poisson</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">Matriz de placares</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">Tempo real</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">Fontes da web</div>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            </div>

            {analysis && model && (
              <QuickMarketTips analysis={analysis} model={model} />
            )}

            {analysis && model && (
              <div ref={modulesDetailsRef} className="space-y-4 pt-1">
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <CompetitionFlag competition={analysis.data.competition} size="sm" />
                    <TeamCrest
                      name={analysis.data.homeTeam.name}
                      shortCode={analysis.data.homeTeam.shortCode}
                      primaryColor={analysis.data.homeTeam.primaryColor}
                      secondaryColor={analysis.data.homeTeam.secondaryColor}
                      logoUrl={analysis.data.homeTeam.logoUrl}
                      size="xs"
                    />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {analysis.data.homeTeam.name} × {analysis.data.awayTeam.name}
                    </span>
                    <TeamCrest
                      name={analysis.data.awayTeam.name}
                      shortCode={analysis.data.awayTeam.shortCode}
                      primaryColor={analysis.data.awayTeam.primaryColor}
                      secondaryColor={analysis.data.awayTeam.secondaryColor}
                      logoUrl={analysis.data.awayTeam.logoUrl}
                      size="xs"
                    />
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {model.homeWinPct}% · {model.drawPct}% · {model.awayWinPct}% (Placar{' '}
                    {model.mostLikelyScore.homeGoals}x{model.mostLikelyScore.awayGoals})
                  </div>
                </div>
                <ModulesView
                  analysis={analysis}
                  model={model}
                  settings={settings}
                  contextDelta={contextDelta}
                  onChangeContextDelta={setContextDelta}
                  onResetContextDelta={() =>
                    setContextDelta({
                      home: analysis.data.module5Context.contextualImpactHome ?? 0,
                      away: analysis.data.module5Context.contextualImpactAway ?? 0,
                    })
                  }
                  onChangeWeights={(nextWeights) =>
                    setSettings((prev) => ({
                      ...prev,
                      recentFormWeight: nextWeights.recentFormWeight,
                      homeAdvantageMultiplier: nextWeights.homeAdvantageMultiplier,
                    }))
                  }
                />
              </div>
            )}
          </div>
        )}

        {/* TAB 5: HISTÓRICO */}
        {activeTab === 'history' && (
          <HistoryView
            key={authUser?.uid || 'anon'}
            history={history}
            multipleHistory={multipleHistory}
            dailyBetsMatches={dailyBets?.matches}
            initialSection={historyInitialSection}
            isCheckingMultipleResults={isCheckingMultipleResults}
            multipleCheckMessage={multipleCheckMessage}
            liveScoresUpdatedAt={liveScoresUpdatedAt}
            authUser={authUser}
            isSigningIn={isSigningIn}
            onSignInGoogle={handleSignInGoogle}
            onRecordScore={handleRecordScore}
            onDeleteItem={handleDeleteHistory}
            onLoadSnapshot={handleLoadSnapshot}
            onUpdateMultipleLegStatus={handleUpdateMultipleLegStatus}
            onResolveMultipleTip={handleResolveMultipleTip}
            onCashOutSlip={handleCashOutSlip}
            onDeleteMultipleItem={handleDeleteMultipleItem}
            onCheckMultipleResults={handleCheckMultipleResults}
            onImportBetSlip={handleImportBetSlip}
          />
        )}

        {/* TAB 6: AJUSTES */}
        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            theme={theme}
            authUser={authUser}
            isAdmin={isAdmin}
            userAccount={userAccount}
            historyCount={history.length}
            multipleHistory={multipleHistory}
            isSigningIn={isSigningIn}
            isSigningOut={isSigningOut}
            authError={authError}
            onSignInGoogle={handleSignInGoogle}
            onSignOut={handleSignOut}
            onChangeTheme={setTheme}
            onUpdateSettings={setSettings}
            onTestNotification={() =>
              pushNotification(
                {
                  title: 'Notificações ativas',
                  message:
                    'Você receberá alertas de gols ao vivo e bilhetes encerrados conforme seus ajustes.',
                  category: 'system',
                },
                true
              )
            }
            onOpenAdmin={() => setActiveTab('admin')}
            onOpenProfile={() => setActiveTab('profile')}
          />
        )}

        {/* TAB 7: PERFIL (Somente usuários não administradores quando logados) */}
        {activeTab === 'profile' && authUser && !isAdmin && (
          <ProfileView
            authUser={authUser}
            userAccount={userAccount}
            settings={settings}
            theme={theme}
            bettingEnabled={globalConfig.bettingMenuEnabled}
            history={history}
            multipleHistory={multipleHistory}
            isSigningOut={isSigningOut}
            onChangeTheme={setTheme}
            onSignOut={handleSignOut}
            onOpenHistory={(sec) => {
              setHistoryInitialSection(sec);
              setActiveTab('history');
            }}
            onOpenSettings={() => setActiveTab('settings')}
            onOpenBetting={() => setActiveTab('betting')}
          />
        )}

        {/* TAB 8: ADMIN */}
        {activeTab === 'admin' && (
          <AdminView
            authUser={authUser}
            isAdmin={isAdmin}
            isSigningIn={isSigningIn}
            isSigningOut={isSigningOut}
            globalConfig={globalConfig}
            onSignInGoogle={handleSignInGoogle}
            onSignOut={handleSignOut}
          />
        )}
      </main>

      {/* Mobile Top "Mais" Drawer Sheet for Ajustes / Perfil / Admin */}
      {isMobileMoreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mais menus do aplicativo"
          className="md:hidden fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-start justify-center"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsMobileMoreOpen(false);
          }}
        >
          <div className="w-full bg-white dark:bg-slate-900 rounded-b-3xl border-b border-slate-200 dark:border-slate-800 shadow-2xl px-4 pt-3 pb-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-[36px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                Mais recursos e ajustes
              </h3>
              <button
                type="button"
                onClick={() => setIsMobileMoreOpen(false)}
                aria-label="Fechar menu"
                className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => selectTab('tips')}
                className={`w-full min-h-[56px] px-3.5 py-2.5 rounded-2xl border text-left flex items-center gap-3 transition-all active:scale-[0.98] ${
                  activeTab === 'tips'
                    ? 'bg-amber-500 dark:bg-amber-400 border-amber-600 dark:border-amber-300 text-slate-950 shadow-sm'
                    : 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-600/80 text-amber-950 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900/70'
                }`}
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    activeTab === 'tips'
                      ? 'bg-slate-950/10 text-slate-950'
                      : 'bg-amber-500 text-slate-950 shadow-xs'
                  }`}
                >
                  <Flame className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold truncate">Dicas quentes</div>
                  <div
                    className={`text-[11px] truncate ${
                      activeTab === 'tips'
                        ? 'text-slate-900/85'
                        : 'text-amber-900/80 dark:text-amber-200/80'
                    }`}
                  >
                    Seleções em destaque e múltiplas recomendadas
                  </div>
                </div>
              </button>

              {mobileSecondaryItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const subtitle =
                  item.id === 'settings'
                    ? 'Painel do usuário, pesquisa de jogos e notificações'
                    : item.id === 'profile'
                      ? 'Sua conta, nome de exibição, resumo de acertos e sincronização'
                      : 'Configurações globais e gerenciamento de usuários';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full min-h-[56px] px-3.5 py-2.5 rounded-2xl border text-left flex items-center gap-3 transition-all active:scale-[0.98] ${
                      active
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/50 border-emerald-600 dark:border-emerald-500 text-emerald-950 dark:text-emerald-100'
                        : 'bg-slate-50/80 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold truncate">{item.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {authUser && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                  className="w-full min-h-[48px] px-3.5 py-2.5 rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-3 transition-all active:scale-[0.98] disabled:opacity-60"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {isSigningOut
                        ? 'Encerrando sessão...'
                        : `Sair da conta (${authUser.email || 'Google'})`}
                    </span>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating Histórico Button (only when Apostas menu is enabled; otherwise fixed beside Dicas) */}
      {showHistoryFloating && (
        <button
          type="button"
          onClick={() => selectTab('history')}
          aria-current={activeTab === 'history' ? 'page' : undefined}
          aria-label="Abrir Histórico"
          title="Abrir Histórico"
          className={`fixed right-3.5 sm:right-5 bottom-[76px] lg:bottom-6 lg:right-6 z-40 min-h-[48px] px-4 py-2.5 rounded-full shadow-lg inline-flex items-center gap-2 text-xs sm:text-sm font-semibold transition-all active:scale-[0.95] ${
            activeTab === 'history'
              ? 'bg-indigo-800 dark:bg-indigo-400 text-white dark:text-slate-950 ring-2 ring-white/80 dark:ring-slate-900'
              : 'bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white'
          }`}
        >
          <BookmarkCheck className="w-5 h-5 shrink-0" />
          <span>Histórico</span>
          {multipleHistory.length > 0 && (
            <span className="font-mono tabular-nums text-[11px] font-bold bg-white/20 dark:bg-slate-950/20 px-1.5 py-0.5 rounded-full leading-none">
              {multipleHistory.length}
            </span>
          )}
        </button>
      )}

      {/* Mobile & Tablet Fixed Bottom Navigation Bar (Natural Thumb Zone) */}
      <nav
        aria-label="Navegação principal móvel"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 pb-safe"
      >
        {/* Phones (< md): Fits all primary destinations with highlighted focal Dicas tab */}
        <div
          className={`md:hidden grid items-end min-h-[60px] px-1 pt-1 ${
            mobilePrimaryItems.length === 6
              ? 'grid-cols-6'
              : mobilePrimaryItems.length === 5
                ? 'grid-cols-5'
                : 'grid-cols-4'
          }`}
        >
          {mobilePrimaryItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const isTips = item.id === 'tips';

            if (isTips) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className="min-h-[56px] px-0.5 pb-1 flex flex-col items-center justify-end transition-transform active:scale-[0.95] min-w-0"
                >
                  <span
                    className={`-mt-3 w-11 h-11 rounded-2xl flex items-center justify-center transition-all shadow-md ring-2 ring-white dark:ring-slate-900 ${
                      active
                        ? 'bg-amber-500 dark:bg-amber-400 text-slate-950'
                        : 'bg-amber-100 dark:bg-amber-950 border border-amber-300 dark:border-amber-500/80 text-orange-700 dark:text-amber-300'
                    }`}
                  >
                    <Icon className="w-5 h-5 shrink-0 stroke-[2.35]" />
                  </span>
                  <span
                    className={`text-[10px] font-bold tracking-tight mt-0.5 whitespace-nowrap truncate max-w-full ${
                      active
                        ? 'text-amber-900 dark:text-amber-300'
                        : 'text-amber-800 dark:text-amber-300/95'
                    }`}
                  >
                    {item.mobileLabel ?? item.label}
                  </span>
                </button>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[52px] mx-0.5 px-0.5 py-1.5 rounded-xl flex flex-col items-center justify-center transition-all active:scale-[0.95] min-w-0 ${
                  active
                    ? 'bg-emerald-50/90 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className={`w-5 h-5 shrink-0 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
                <span className="text-[9.5px] min-[390px]:text-[10px] font-medium tracking-tight mt-0.5 whitespace-nowrap truncate max-w-full">
                  {item.mobileLabel ?? item.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tablets (md to lg-1): All tabs comfortably distributed in one row with highlighted Dicas */}
        <div className="hidden md:grid grid-flow-col auto-cols-fr gap-1 items-end min-h-[62px] px-2.5 pt-1 pb-1 max-w-4xl mx-auto">
          {barNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const isTips = item.id === 'tips';

            if (isTips) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[54px] px-2 py-1.5 rounded-2xl border flex flex-col items-center justify-center transition-all active:scale-[0.96] shadow-xs ${
                    active
                      ? 'bg-amber-500 dark:bg-amber-400 border-amber-600 dark:border-amber-300 text-slate-950'
                      : 'bg-amber-50 dark:bg-amber-950/70 border-amber-300 dark:border-amber-600/80 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/70'
                  }`}
                >
                  <Icon
                    className={`w-5 h-5 shrink-0 stroke-[2.3] ${
                      active ? 'text-slate-950' : 'text-orange-600 dark:text-amber-400'
                    }`}
                  />
                  <span className="text-[11px] font-bold tracking-tight mt-0.5 whitespace-nowrap truncate max-w-full">
                    {item.mobileLabel ?? item.label}
                  </span>
                </button>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[52px] px-1.5 py-1.5 rounded-xl flex flex-col items-center justify-center transition-all active:scale-[0.96] ${
                  active
                    ? 'bg-emerald-50/90 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className={`w-5 h-5 shrink-0 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
                <span className="text-[11px] font-medium tracking-tight mt-0.5 whitespace-nowrap truncate max-w-full">
                  {item.mobileLabel ?? item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
