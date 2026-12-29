import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Ban,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Lock,
  LogIn,
  LogOut,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AppGlobalConfig,
  ChampionshipScope,
  MatchSearchWindow,
  UserAccountRecord,
} from '../types/football.ts';
import {
  adminUpdateUserAccount,
  BOOTSTRAPPED_ADMIN_EMAIL,
  DEFAULT_APP_GLOBAL_CONFIG,
  isBootstrappedAdminEmail,
  saveAppGlobalConfig,
  subscribeAllUserAccounts,
} from '../lib/firestoreSync.ts';
import { formatKickoffWindowLabel } from '../lib/kickoffTimeFilter.ts';

interface AdminViewProps {
  authUser: User | null;
  isAdmin: boolean;
  isSigningIn: boolean;
  isSigningOut?: boolean;
  globalConfig: AppGlobalConfig;
  onSignInGoogle: () => void;
  onSignOut?: () => void;
}

type AdminSubTab = 'config' | 'users';

export const AdminView: React.FC<AdminViewProps> = ({
  authUser,
  isAdmin,
  isSigningIn,
  isSigningOut = false,
  globalConfig,
  onSignInGoogle,
  onSignOut,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('config');
  const [draftConfig, setDraftConfig] = useState<AppGlobalConfig>(globalConfig);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const [users, setUsers] = useState<UserAccountRecord[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'user'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'blocked'>('all');
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);

  const [savingSwitchKey, setSavingSwitchKey] = useState<
    | 'maintenanceMode'
    | 'bettingMenuEnabled'
    | 'bannerLogoEnabled'
    | 'tipsTimeFilterEnabled'
    | null
  >(null);
  const [appLogoPreviewError, setAppLogoPreviewError] = useState(false);
  const [bannerLogoPreviewError, setBannerLogoPreviewError] = useState(false);
  const appLogoInputRef = useRef<HTMLInputElement | null>(null);
  const bannerLogoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAppLogoPreviewError(false);
  }, [draftConfig.appLogoUrl]);

  useEffect(() => {
    setBannerLogoPreviewError(false);
  }, [draftConfig.bannerLogoUrl]);

  const MAX_LOGO_DATA_URL_LEN = 115000;

  const compressLogoFile = (
    file: File,
    maxWidth: number,
    maxHeight: number
  ): Promise<string> => {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) {
        reject(new Error('Selecione um arquivo de imagem válido (PNG, JPG ou WebP).'));
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        reject(new Error('A imagem deve ter no máximo 5 MB.'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
      reader.onload = () => {
        const src = typeof reader.result === 'string' ? reader.result : '';
        if (!src) {
          reject(new Error('Arquivo de imagem inválido.'));
          return;
        }
        const img = new Image();
        img.onerror = () => reject(new Error('Não foi possível processar a imagem.'));
        img.onload = () => {
          const naturalW = img.naturalWidth || img.width;
          const naturalH = img.naturalHeight || img.height;
          if (!naturalW || !naturalH) {
            reject(new Error('Dimensões de imagem inválidas.'));
            return;
          }
          const scale = Math.min(1, maxWidth / naturalW, maxHeight / naturalH);
          let targetW = Math.max(1, Math.round(naturalW * scale));
          let targetH = Math.max(1, Math.round(naturalH * scale));
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas indisponível para otimizar a imagem.'));
            return;
          }

          const qualities = [0.88, 0.74, 0.6, 0.45];
          const scales = [1, 0.78, 0.6];
          for (const s of scales) {
            const w = Math.max(1, Math.round(targetW * s));
            const h = Math.max(1, Math.round(targetH * s));
            canvas.width = w;
            canvas.height = h;
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            for (const q of qualities) {
              const webp = canvas.toDataURL('image/webp', q);
              if (
                webp.startsWith('data:image/webp;base64,') &&
                webp.length <= MAX_LOGO_DATA_URL_LEN
              ) {
                resolve(webp);
                return;
              }
            }
            const png = canvas.toDataURL('image/png');
            if (
              png.startsWith('data:image/png;base64,') &&
              png.length <= MAX_LOGO_DATA_URL_LEN
            ) {
              resolve(png);
              return;
            }
            const jpeg = canvas.toDataURL('image/jpeg', 0.72);
            if (
              jpeg.startsWith('data:image/jpeg;base64,') &&
              jpeg.length <= MAX_LOGO_DATA_URL_LEN
            ) {
              resolve(jpeg);
              return;
            }
          }
          reject(
            new Error(
              'Imagem muito pesada após compactação. Use uma imagem menor ou informe um link https://.'
            )
          );
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });
  };

  const handleUploadLogoFile = async (
    field: 'appLogoUrl' | 'bannerLogoUrl',
    file: File | undefined
  ) => {
    if (!file) return;
    setConfigError(null);
    setConfigFeedback(null);
    try {
      const dataUrl =
        field === 'appLogoUrl'
          ? await compressLogoFile(file, 420, 128)
          : await compressLogoFile(file, 960, 200);
      setDraftConfig((c) => ({ ...c, [field]: dataUrl }));
      setConfigFeedback(
        field === 'appLogoUrl'
          ? 'Logo carregada. Clique em "Salvar configurações" para aplicar.'
          : 'Logotipo carregado. Clique em "Salvar configurações" para aplicar.'
      );
    } catch (err) {
      setConfigError(
        err instanceof Error ? err.message : 'Falha ao carregar imagem.'
      );
    }
  };

  useEffect(() => {
    setDraftConfig(globalConfig);
  }, [globalConfig]);

  useEffect(() => {
    if (!authUser || !isAdmin) {
      setUsers([]);
      return;
    }
    setUsersLoading(true);
    setUsersError(null);
    const unsub = subscribeAllUserAccounts(
      (list) => {
        setUsers(list);
        setUsersLoading(false);
      },
      (err) => {
        setUsersError(
          err?.message || 'Não foi possível carregar o diretório de usuários.'
        );
        setUsersLoading(false);
      }
    );
    return () => unsub();
  }, [authUser, isAdmin]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter !== 'all' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, roleFilter, statusFilter]);

  const stats = useMemo(() => {
    const total = users.length;
    const admins = users.filter((u) => u.role === 'admin').length;
    const blocked = users.filter((u) => u.status === 'blocked').length;
    return {
      total,
      admins,
      active: total - blocked,
      blocked,
    };
  }, [users]);

  const formatSaveError = (err: unknown): string => {
    const raw =
      err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
        if (parsed.error.toLowerCase().includes('permission')) {
          return 'Permissão negada no banco de dados ao salvar configurações. Verifique se sua conta de administrador está com e-mail verificado.';
        }
        return parsed.error;
      }
    } catch {
      // Non-JSON error message
    }
    return raw || 'Erro ao salvar configurações globais no banco de dados.';
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !isAdmin) return;
    setSavingConfig(true);
    setConfigFeedback(null);
    setConfigError(null);
    try {
      await saveAppGlobalConfig(authUser, draftConfig);
      setConfigFeedback('Configurações globais salvas e aplicadas ao aplicativo.');
      setTimeout(() => setConfigFeedback(null), 4000);
    } catch (err: unknown) {
      setConfigError(formatSaveError(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleGlobalSwitch = async (
    key:
      | 'maintenanceMode'
      | 'bettingMenuEnabled'
      | 'bannerLogoEnabled'
      | 'tipsTimeFilterEnabled'
  ) => {
    if (!authUser || !isAdmin || savingSwitchKey) return;
    const nextValue = !draftConfig[key];
    const nextConfig: AppGlobalConfig = {
      ...draftConfig,
      [key]: nextValue,
    };
    setDraftConfig(nextConfig);
    setSavingSwitchKey(key);
    setConfigFeedback(null);
    setConfigError(null);
    try {
      await saveAppGlobalConfig(authUser, nextConfig);
      setConfigFeedback(
        key === 'maintenanceMode'
          ? nextValue
            ? 'Modo aviso de manutenção ATIVADO para todos os usuários.'
            : 'Modo aviso de manutenção DESATIVADO.'
          : key === 'bannerLogoEnabled'
            ? nextValue
              ? 'Logotipo do banner ATIVADO para todos os usuários.'
              : 'Logotipo do banner DESATIVADO.'
            : key === 'tipsTimeFilterEnabled'
              ? nextValue
                ? 'Filtro de horário em Dicas Quentes ATIVADO.'
                : 'Filtro de horário em Dicas Quentes DESATIVADO.'
              : nextValue
                ? 'Menu Apostas habilitado para todos os usuários.'
                : 'Menu Apostas ocultado para usuários padrão.'
      );
      setTimeout(() => setConfigFeedback(null), 4000);
    } catch (err: unknown) {
      setDraftConfig((prev) => ({ ...prev, [key]: !nextValue }));
      setConfigError(formatSaveError(err));
    } finally {
      setSavingSwitchKey(null);
    }
  };

  const handleToggleRole = async (target: UserAccountRecord) => {
    if (!authUser || !isAdmin) return;
    if (isBootstrappedAdminEmail(target.email) || target.uid === authUser.uid) {
      return;
    }
    setUpdatingUid(target.uid);
    setUsersError(null);
    try {
      await adminUpdateUserAccount(authUser, target, {
        role: target.role === 'admin' ? 'user' : 'admin',
      });
    } catch (err: any) {
      setUsersError(err?.message || 'Falha ao atualizar permissão do usuário.');
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleToggleStatus = async (target: UserAccountRecord) => {
    if (!authUser || !isAdmin) return;
    if (isBootstrappedAdminEmail(target.email) || target.uid === authUser.uid) {
      return;
    }
    setUpdatingUid(target.uid);
    setUsersError(null);
    try {
      await adminUpdateUserAccount(authUser, target, {
        status: target.status === 'blocked' ? 'active' : 'blocked',
      });
    } catch (err: any) {
      setUsersError(err?.message || 'Falha ao atualizar status da conta.');
    } finally {
      setUpdatingUid(null);
    }
  };

  if (!authUser) {
    return (
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 text-center max-w-xl mx-auto">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="font-display text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 mt-4 break-words">
          Menu administrativo restrito
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
          Entre com a conta Google de administrador para configurar parâmetros globais do aplicativo e gerenciar o painel de usuários.
        </p>
        <button
          type="button"
          onClick={onSignInGoogle}
          disabled={isSigningIn}
          className="mt-5 min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
        >
          <LogIn className="w-4 h-4" />
          <span>{isSigningIn ? 'Conectando...' : 'Entrar com Google'}</span>
        </button>
      </section>
    );
  }

  if (!isAdmin) {
    return (
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200/90 dark:border-rose-900/60 p-6 sm:p-8 text-center max-w-xl mx-auto">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="font-display text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 mt-4 break-words">
          Acesso exclusivo para administradores
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
          A conta conectada (<strong className="text-slate-700 dark:text-slate-200">{authUser.email}</strong>) possui perfil padrão de usuário. Solicite acesso ao administrador principal ({BOOTSTRAPPED_ADMIN_EMAIL}).
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Cabeçalho Administrativo */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-[48px] leading-[1.08] font-bold text-slate-900 dark:text-slate-100 break-words">
                Administração do aplicativo
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Sessão autenticada como {authUser.email}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            <div className="grid grid-cols-2 sm:inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 w-full sm:w-auto gap-1">
              <button
                type="button"
                onClick={() => setSubTab('config')}
                className={`min-h-[44px] px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  subTab === 'config'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span className="min-[440px]:hidden">Configurações</span>
                <span className="hidden min-[440px]:inline">Configurações globais</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('users')}
                className={`min-h-[44px] px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  subTab === 'users'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span className="min-[440px]:hidden">Usuários ({users.length})</span>
                <span className="hidden min-[440px]:inline">Painel de usuários ({users.length})</span>
              </button>
            </div>

            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                disabled={isSigningOut}
                className="w-full sm:w-auto min-h-[44px] px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>{isSigningOut ? 'Saindo...' : 'Sair da conta'}</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {subTab === 'config' ? (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 space-y-5"
        >
          {configFeedback && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{configFeedback}</span>
            </div>
          )}
          {configError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
              {configError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Logo do aplicativo (substitui Nome público do aplicativo) */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span>Logo do aplicativo</span>
                </label>
                {draftConfig.appLogoUrl && (
                  <button
                    type="button"
                    onClick={() => setDraftConfig((c) => ({ ...c, appLogoUrl: '' }))}
                    className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remover</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="h-12 w-32 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden px-2 shrink-0">
                  {draftConfig.appLogoUrl && !appLogoPreviewError ? (
                    <img
                      src={draftConfig.appLogoUrl}
                      alt="Prévia da logo do aplicativo"
                      referrerPolicy="no-referrer"
                      onError={() => setAppLogoPreviewError(true)}
                      className="max-h-9 max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 text-center leading-tight">
                      {appLogoPreviewError ? 'Imagem inválida' : draftConfig.appName || 'CampoStats'}
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1.5">
                  <input
                    ref={appLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadLogoFile('appLogoUrl', e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => appLogoInputRef.current?.click()}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span>Enviar imagem</span>
                  </button>
                </div>
              </div>

              <input
                type="text"
                placeholder="Ou cole a URL da logo (https://...)"
                value={
                  draftConfig.appLogoUrl?.startsWith('data:')
                    ? ''
                    : draftConfig.appLogoUrl || ''
                }
                onChange={(e) =>
                  setDraftConfig((c) => ({ ...c, appLogoUrl: e.target.value.trim() }))
                }
                className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Exibida no cabeçalho no lugar do nome em texto (PNG, JPG ou WebP).
              </p>
            </div>

            {/* Logotipo global com ativar/desativar (substitui Banner / comunicado global) */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span>Logotipo global</span>
                  <span
                    className={`text-[11px] font-semibold ${
                      draftConfig.bannerLogoEnabled
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {savingSwitchKey === 'bannerLogoEnabled'
                      ? '· Salvando...'
                      : draftConfig.bannerLogoEnabled
                        ? '· Ativo'
                        : '· Desativado'}
                  </span>
                </label>

                <button
                  type="button"
                  role="switch"
                  aria-label="Ativar logotipo global"
                  aria-checked={Boolean(draftConfig.bannerLogoEnabled)}
                  disabled={savingSwitchKey === 'bannerLogoEnabled'}
                  onClick={() => void handleToggleGlobalSwitch('bannerLogoEnabled')}
                  className="min-h-[32px] min-w-[48px] inline-flex items-center justify-end shrink-0 disabled:opacity-60"
                >
                  <span
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 flex items-center ${
                      draftConfig.bannerLogoEnabled
                        ? 'bg-emerald-700 dark:bg-emerald-600 justify-end'
                        : 'bg-slate-300 dark:bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-3">
                <div className="h-12 w-32 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden px-2 shrink-0">
                  {draftConfig.bannerLogoUrl && !bannerLogoPreviewError ? (
                    <img
                      src={draftConfig.bannerLogoUrl}
                      alt="Prévia do logotipo global"
                      referrerPolicy="no-referrer"
                      onError={() => setBannerLogoPreviewError(true)}
                      className="max-h-9 max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 text-center leading-tight">
                      {bannerLogoPreviewError ? 'Imagem inválida' : 'Sem logotipo'}
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1.5">
                  <input
                    ref={bannerLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadLogoFile('bannerLogoUrl', e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => bannerLogoInputRef.current?.click()}
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>Enviar</span>
                    </button>
                    {draftConfig.bannerLogoUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraftConfig((c) => ({ ...c, bannerLogoUrl: '' }))
                        }
                        aria-label="Remover logotipo global"
                        className="min-h-[38px] min-w-[38px] rounded-lg border border-rose-200 dark:border-rose-800/80 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 dark:text-rose-400 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <input
                type="text"
                placeholder="Ou cole a URL do logotipo (https://...)"
                value={
                  draftConfig.bannerLogoUrl?.startsWith('data:')
                    ? ''
                    : draftConfig.bannerLogoUrl || ''
                }
                onChange={(e) =>
                  setDraftConfig((c) => ({
                    ...c,
                    bannerLogoUrl: e.target.value.trim(),
                  }))
                }
                className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Use a chave acima para exibir ou ocultar o logotipo no topo do aplicativo (aplica imediatamente).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                  <span>Habilitar menu Apostas (jogos do dia)</span>
                  <span
                    className={`text-[11px] font-semibold ${
                      draftConfig.bettingMenuEnabled
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {savingSwitchKey === 'bettingMenuEnabled'
                      ? 'Salvando...'
                      : draftConfig.bettingMenuEnabled
                        ? '· Ativo'
                        : '· Oculto'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Controla a exibição da aba Apostas com odds do dia na navegação (aplica imediatamente).
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Habilitar menu Apostas"
                aria-checked={draftConfig.bettingMenuEnabled}
                disabled={savingSwitchKey === 'bettingMenuEnabled'}
                onClick={() => void handleToggleGlobalSwitch('bettingMenuEnabled')}
                className="min-h-[44px] min-w-[52px] inline-flex items-center justify-end shrink-0 disabled:opacity-60"
              >
                <span
                  className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center ${
                    draftConfig.bettingMenuEnabled
                      ? 'bg-emerald-700 dark:bg-emerald-600 justify-end'
                      : 'bg-slate-300 dark:bg-slate-700 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                </span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                  <span>Modo aviso de manutenção</span>
                  <span
                    className={`text-[11px] font-semibold ${
                      draftConfig.maintenanceMode
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {savingSwitchKey === 'maintenanceMode'
                      ? 'Salvando...'
                      : draftConfig.maintenanceMode
                        ? '· Ativo no topo'
                        : '· Desligado'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Exibe faixa fixa de manutenção no topo para todos os usuários (aplica imediatamente).
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Modo aviso de manutenção"
                aria-checked={draftConfig.maintenanceMode}
                disabled={savingSwitchKey === 'maintenanceMode'}
                onClick={() => void handleToggleGlobalSwitch('maintenanceMode')}
                className="min-h-[44px] min-w-[52px] inline-flex items-center justify-end shrink-0 disabled:opacity-60"
              >
                <span
                  className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center ${
                    draftConfig.maintenanceMode
                      ? 'bg-amber-600 justify-end'
                      : 'bg-slate-300 dark:bg-slate-700 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Escopo padrão (novos visitantes)
              </label>
              <select
                value={draftConfig.defaultChampionshipScope}
                onChange={(e) =>
                  setDraftConfig((c) => ({
                    ...c,
                    defaultChampionshipScope: e.target.value as ChampionshipScope,
                  }))
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
              >
                <option value="brasil">Campeonatos brasileiros</option>
                <option value="principais">Principais do mundo</option>
                <option value="todos">Todos disponíveis</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Qtd. padrão de jogos em Dicas Quentes
              </label>
              <select
                value={draftConfig.defaultMultipleCount}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setDraftConfig((c) => ({
                    ...c,
                    defaultMultipleCount:
                      n === 4 || n === 5 || n === 10 ? n : 3,
                  }));
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
              >
                <option value={3}>3 jogos</option>
                <option value={4}>4 jogos</option>
                <option value={5}>5 jogos</option>
                <option value={10}>10 jogos</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Janela padrão de pesquisa
              </label>
              <select
                value={draftConfig.defaultSearchWindow}
                onChange={(e) =>
                  setDraftConfig((c) => ({
                    ...c,
                    defaultSearchWindow: e.target.value as MatchSearchWindow,
                  }))
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
              >
                <option value="today">Somente hoje</option>
                <option value="48h">Próximas 48h</option>
                <option value="week">Próximos 7 dias</option>
              </select>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                  <Clock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span>Filtro extra de horário no menu Dicas</span>
                  <span
                    className={`text-[11px] font-semibold ${
                      draftConfig.tipsTimeFilterEnabled
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {savingSwitchKey === 'tipsTimeFilterEnabled'
                      ? 'Salvando...'
                      : draftConfig.tipsTimeFilterEnabled
                        ? formatKickoffWindowLabel(
                            draftConfig.tipsStartTime,
                            draftConfig.tipsEndTime
                          )
                          ? `· Ativo (${formatKickoffWindowLabel(
                              draftConfig.tipsStartTime,
                              draftConfig.tipsEndTime
                            )})`
                          : '· Ativo (defina as horas)'
                        : '· Desligado'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Restringe as partidas buscadas em Dicas Quentes por horário de início (Brasília), ex.: 10:00 até 16:00.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Ativar filtro extra de horário no menu Dicas"
                aria-checked={Boolean(draftConfig.tipsTimeFilterEnabled)}
                disabled={savingSwitchKey === 'tipsTimeFilterEnabled'}
                onClick={() => void handleToggleGlobalSwitch('tipsTimeFilterEnabled')}
                className="min-h-[44px] min-w-[52px] inline-flex items-center justify-end shrink-0 disabled:opacity-60"
              >
                <span
                  className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center ${
                    draftConfig.tipsTimeFilterEnabled
                      ? 'bg-emerald-600 justify-end'
                      : 'bg-slate-300 dark:bg-slate-700 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Horário inicial (BRT)
                </label>
                <input
                  type="time"
                  value={draftConfig.tipsStartTime || ''}
                  onChange={(e) =>
                    setDraftConfig((c) => ({
                      ...c,
                      tipsStartTime: e.target.value,
                    }))
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Horário final (BRT)
                </label>
                <input
                  type="time"
                  value={draftConfig.tipsEndTime || ''}
                  onChange={(e) =>
                    setDraftConfig((c) => ({
                      ...c,
                      tipsEndTime: e.target.value,
                    }))
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  setDraftConfig((c) => ({
                    ...c,
                    tipsStartTime: '',
                    tipsEndTime: '',
                  }))
                }
                disabled={!draftConfig.tipsStartTime && !draftConfig.tipsEndTime}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-colors"
              >
                Limpar horário
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Dica: deixe inicial ou final em branco para filtrar apenas um limite. Faixas noturnas (ex.: 22:00 até 02:00) também são aceitas. Clique em &quot;Salvar configurações globais&quot; após alterar os horários.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Margem calibrada das odds no menu Apostas
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {draftConfig.oddsMarginPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={1}
                value={draftConfig.oddsMarginPct}
                onChange={(e) =>
                  setDraftConfig((c) => ({
                    ...c,
                    oddsMarginPct: Number(e.target.value),
                  }))
                }
                className="w-full accent-emerald-700 dark:accent-emerald-500 h-2 bg-slate-200 dark:bg-slate-700 rounded-lg cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Probabilidade mínima para selo de destaque
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {draftConfig.minTipProbabilityPct}%
                </span>
              </div>
              <input
                type="range"
                min={50}
                max={90}
                step={5}
                value={draftConfig.minTipProbabilityPct}
                onChange={(e) =>
                  setDraftConfig((c) => ({
                    ...c,
                    minTipProbabilityPct: Number(e.target.value),
                  }))
                }
                className="w-full accent-emerald-700 dark:accent-emerald-500 h-2 bg-slate-200 dark:bg-slate-700 rounded-lg cursor-pointer"
              />
            </div>
          </div>

          {(configFeedback || configError) && (
            <div className="space-y-2">
              {configFeedback && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{configFeedback}</span>
                </div>
              )}
              {configError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                  {configError}
                </div>
              )}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => {
                setDraftConfig({ ...DEFAULT_APP_GLOBAL_CONFIG });
                setConfigError(null);
                setConfigFeedback(
                  'Valores padrão carregados no formulário. Clique em "Salvar configurações globais" para aplicar.'
                );
              }}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar padrão</span>
            </button>

            <button
              type="submit"
              disabled={savingConfig}
              className="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingConfig ? 'Salvando...' : 'Salvar configurações globais'}</span>
            </button>
          </div>
        </form>
      ) : (
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total de usuários
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.total}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Administradores
              </div>
              <div className="font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {stats.admins}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Contas ativas
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.active}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Bloqueadas
              </div>
              <div className="font-mono text-xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                {stats.blocked}
              </div>
            </div>
          </div>

          {/* Filtros do diretório */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Buscar usuário por nome ou e-mail..."
                className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>
            <div className="sm:col-span-3">
              <select
                value={roleFilter}
                onChange={(e) =>
                  setRoleFilter(e.target.value as 'all' | 'admin' | 'user')
                }
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">Todos os perfis</option>
                <option value="admin">Somente Admins</option>
                <option value="user">Usuários padrão</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | 'active' | 'blocked')
                }
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">Todos os status</option>
                <option value="active">Ativos</option>
                <option value="blocked">Bloqueados</option>
              </select>
            </div>
          </div>

          {usersError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
              {usersError}
            </div>
          )}

          {usersLoading ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Carregando contas registradas...
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum usuário encontrado com estes filtros.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredUsers.map((account) => {
                const isRoot = isBootstrappedAdminEmail(account.email);
                const isSelf = account.uid === authUser.uid;
                const locked = isRoot || isSelf;
                const busy = updatingUid === account.uid;

                return (
                  <div
                    key={account.uid}
                    className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {account.photoURL ? (
                        <img
                          src={account.photoURL}
                          alt={account.displayName}
                          className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center shrink-0">
                          {account.displayName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {account.displayName}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              account.role === 'admin'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {account.role === 'admin' ? 'Admin' : 'Usuário'}
                          </span>
                          {account.status === 'blocked' && (
                            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              · Bloqueado
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {account.email}
                        </div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 font-mono">
                          {account.analysesCount} análises · {account.multiplesCount} bilhetes · Último acesso:{' '}
                          {new Intl.DateTimeFormat('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          }).format(new Date(account.lastLoginAt))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
                      <span className="min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap inline-flex items-center justify-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                        <span>Histórico privado</span>
                      </span>
                      <div className="grid grid-cols-2 sm:flex items-center gap-2">
                        <button
                          type="button"
                          disabled={locked || busy}
                          onClick={() => void handleToggleRole(account)}
                          className="min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap flex items-center justify-center"
                        >
                          {account.role === 'admin' ? 'Remover Admin' : 'Promover a Admin'}
                        </button>
                        <button
                          type="button"
                          disabled={locked || busy}
                          onClick={() => void handleToggleStatus(account)}
                          className={`min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40 transition-colors whitespace-nowrap ${
                            account.status === 'blocked'
                              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5 shrink-0" />
                          <span>{account.status === 'blocked' ? 'Desbloquear' : 'Bloquear'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
