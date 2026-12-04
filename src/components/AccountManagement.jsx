import { t, useLanguage } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { User } from './icons';
import './AccountManagement.css';

// 画质偏好文案：直接映射设置里的下载画质，避免展示与实际偏好不一致。
const QUALITY_COPY = {
  auto: { title: '自动画质 · 自适应片源', hint: '按网络与片源自动匹配最佳清晰度' },
  '1080p': { title: '1080P 超清 · 默认开启', hint: '优先请求 1080P 母带片源' },
  '720p': { title: '720P 高清 · 稳定优先', hint: '节省带宽，弱网下播放更稳' },
};

const Icon = ({ name, className = '', filled = false }) => (
  <span className={`material-symbols-outlined ${filled ? 'is-filled' : ''} ${className}`} aria-hidden="true">{name}</span>
);

export default function AccountManagement({ active = true }) {
  useLanguage();
  const [account, setAccount] = useState(null);
  const [rows, setRows] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [prefs, setPrefs] = useState({ download_quality: 'auto', cache_next_episode: true });
  const [qrOpen, setQrOpen] = useState(false);
  const [qrTab, setQrTab] = useState('qr');
  const [qr, setQr] = useState(null);
  const [countdown, setCountdown] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [clearCache, setClearCache] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const request = useRef(0);
  const historyRequest = useRef(0);
  const favoritesRequest = useRef(0);
  const generation = useRef(0);
  const pollTimer = useRef(null);
  const requesting = useRef(false);
  const expiryHandled = useRef('');
  const autoRefreshRef = useRef(true);
  const qrOpenRef = useRef(false);

  const signedIn = !!account;
  const uid = account?.id ? `HG-${account.id}` : 'HG-未绑定';
  const avatarChar = String(account?.nickname || '红').trim().slice(0, 1) || '红';
  const platformName = window.electronAPI?.platform === 'darwin' ? 'macOS' : 'Windows';
  const quality = QUALITY_COPY[prefs.download_quality] || QUALITY_COPY.auto;

  useEffect(() => { autoRefreshRef.current = autoRefresh; }, [autoRefresh]);
  useEffect(() => { qrOpenRef.current = qrOpen; }, [qrOpen]);

  useEffect(() => {
    window.electronAPI.getSettings?.().then((value) => {
      if (!value) return;
      setPrefs({
        download_quality: QUALITY_COPY[value.download_quality] ? value.download_quality : 'auto',
        cache_next_episode: value.cache_next_episode !== false,
      });
    }).catch(() => {});
  }, []);

  // 官方收藏夹（账号云端书架），与本机收藏列表是两回事。
  const loadFavorites = async () => {
    const version = ++favoritesRequest.current;
    setFavoritesLoading(true);
    try {
      const result = await window.electronAPI.getAccountFavorites?.();
      if (version !== favoritesRequest.current) return undefined;
      if (!result?.success) throw new Error(result?.error || '官方收藏加载失败');
      setFavorites(result.signedIn ? result.results || [] : []);
      return result;
    } catch (failure) {
      if (version === favoritesRequest.current) setError(failure.message || '官方收藏加载失败，请重试');
      return undefined;
    } finally {
      if (version === favoritesRequest.current) setFavoritesLoading(false);
    }
  };

  const loadHistory = async (refresh = false) => {
    const version = ++historyRequest.current;
    setHistoryLoading(true);
    try {
      const result = await window.electronAPI.getAccountHistory?.({ refresh });
      if (version !== historyRequest.current) return undefined;
      if (!result?.success) throw new Error(result?.error || 'APP 观看记录加载失败');
      setRows(result.signedIn ? result.results || [] : []);
      if (result.warning) setStatus(`已读取 APP 记录；${result.warning}`);
      return result;
    } catch (failure) {
      if (version === historyRequest.current) setError(failure.message || 'APP 观看记录加载失败，请重试');
      return undefined;
    } finally {
      if (version === historyRequest.current) setHistoryLoading(false);
    }
  };

  const load = async () => {
    const version = ++request.current;
    try {
      const result = await window.electronAPI.getAccountStatus?.();
      if (version !== request.current) return;
      if (!result?.success) throw new Error(result?.error || '账号状态读取失败');
      setAccount(result.account || null);
      setError(result.error || '');
      setLoading(false);
      if (result.signedIn) {
        // 观看记录和官方收藏互不依赖，并行读取，减少账号页首屏等待。
        await Promise.all([loadHistory(), loadFavorites()]);
      } else {
        historyRequest.current++;
        favoritesRequest.current++;
        setRows([]);
        setFavorites([]);
      }
    } catch (failure) {
      if (version === request.current) setError(failure.message || '账号状态读取失败，请重试');
    } finally {
      if (version === request.current) setLoading(false);
    }
  };

  const schedulePoll = (loginId, token) => {
    clearTimeout(pollTimer.current);
    pollTimer.current = setTimeout(async () => {
      if (token !== generation.current) return;
      try {
        const result = await window.electronAPI.pollAccountLogin?.(loginId);
        if (token !== generation.current) return;
        if (!result?.success) throw new Error(result?.error || '扫码状态读取失败');
        if (result.status === 'signed-in') {
          generation.current++;
          setBusy(false);
          setQr(null);
          setQrOpen(false);
          setQrTab('qr');
          setAccount(result.account || null);
          setStatus(result.storageWarning || '登录成功，云端观看记录与收藏正在同步');
          loadHistory();
          loadFavorites();
          return;
        }
        if (result.status === 'cancelled') { setBusy(false); setQr(null); setStatus('扫码已取消'); return; }
        if (result.status === 'expired') {
          setBusy(false);
          const expiredId = qr?.id || loginId;
          setQr(null);
          if (autoRefreshRef.current && qrOpenRef.current) beginLogin();
          else setStatus(expiredId ? '二维码已过期，请点击刷新重新获取' : '二维码已过期');
          return;
        }
        setStatus('等待手机确认扫码登录…');
        schedulePoll(loginId, token);
      } catch (failure) {
        if (token === generation.current) {
          setBusy(false);
          setQr(null);
          setError(failure.message || '扫码登录未完成，请重试');
        }
      }
    }, 1000);
  };

  const beginLogin = async () => {
    if (requesting.current) return;
    requesting.current = true;
    const token = ++generation.current;
    expiryHandled.current = '';
    setBusy(true); setError(''); setStatus('正在获取红果登录二维码…');
    try {
      const result = await window.electronAPI.startAccountLogin?.();
      if (token !== generation.current) return;
      if (!result?.success) throw new Error(result?.error || '二维码获取失败');
      setQr({ id: result.loginId, image: result.image, expiresIn: Number(result.expiresIn) || 120 });
      setStatus(`请用手机红果 App 扫码，并在手机上确认登录。二维码约 ${Number(result.expiresIn) || 120} 秒有效。`);
      schedulePoll(result.loginId, token);
    } catch (failure) {
      if (token === generation.current) {
        setBusy(false);
        setError(failure.message || '二维码获取失败，请重试');
      }
    } finally {
      requesting.current = false;
    }
  };

  const cancelLogin = async (id = qr?.id) => {
    generation.current++;
    clearTimeout(pollTimer.current);
    setQr(null);
    setBusy(false);
    if (id) await window.electronAPI.cancelAccountLogin?.(id).catch(() => {});
  };

  const openQrModal = () => {
    setLogoutOpen(false);
    setQrOpen(true);
    setQrTab('qr');
    setError('');
    setStatus('');
    beginLogin();
  };

  const closeQrModal = () => {
    const id = qr?.id;
    setQrOpen(false);
    setQrTab('qr');
    setStatus('');
    setCountdown(0);
    cancelLogin(id);
  };

  const openLogoutModal = () => {
    setLogoutOpen(true);
    setClearCache(false);
    setError('');
  };

  const closeLogoutModal = () => {
    if (logoutBusy) return;
    setLogoutOpen(false);
  };

  const logout = async () => {
    if (logoutBusy) return;
    setLogoutBusy(true); setError('');
    try {
      const result = await window.electronAPI.logoutAccount?.();
      if (!result?.success) throw new Error(result?.error || '退出账号失败');
      if (clearCache) await window.electronAPI.clearOnlineCache?.().catch(() => {});
      historyRequest.current++;
      favoritesRequest.current++;
      setAccount(null); setRows([]); setFavorites([]);
      setLogoutOpen(false);
      setStatus(clearCache ? '已安全退出登录，并清除本地播放缓存' : '已安全退出登录，本机记录不受影响');
      openQrModal();
    } catch (failure) {
      setError(failure.message || '退出账号失败，请重试');
    } finally {
      setLogoutBusy(false);
    }
  };

  const refreshHistory = async () => {
    setBusy(true); setError(''); setStatus('');
    try {
      const result = await loadHistory(true);
      if (result) setStatus('已刷新 APP 观看记录');
    } finally { setBusy(false); }
  };

  const refreshFavorites = async () => {
    setBusy(true); setError(''); setStatus('');
    try {
      const result = await loadFavorites();
      if (result) setStatus('已刷新官方收藏夹');
    } finally { setBusy(false); }
  };

  const alignDevices = async () => {
    if (busy) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const [historyResult, favoritesResult] = await Promise.all([loadHistory(true), loadFavorites()]);
      if (historyResult && favoritesResult) {
        setStatus(historyResult.warning ? `已对齐；${historyResult.warning}` : '已与手机端对齐最新观看记录与收藏');
      }
    } finally { setBusy(false); }
  };

  const toggleCacheNext = async () => {
    const next = !prefs.cache_next_episode;
    setPrefs(prev => ({ ...prev, cache_next_episode: next }));
    try {
      const result = await window.electronAPI.saveSettings?.({ cache_next_episode: next });
      if (!result?.success) throw new Error(result?.error || '偏好保存失败');
      setStatus(next ? '已开启缓存下一集' : '已关闭缓存下一集');
    } catch (failure) {
      setPrefs(prev => ({ ...prev, cache_next_episode: !next }));
      setError(failure.message || '偏好保存失败，请重试');
    }
  };

  useEffect(() => {
    if (active) load();
    return () => { request.current++; historyRequest.current++; };
  }, [active]);
  useEffect(() => window.electronAPI.onAccountUpdated?.(result => {
    if (!active) return;
    if (result?.error) setError(result.error);
    else load();
    if (result?.signedIn) {
      setQrOpen(false);
      setQrTab('qr');
      setQr(null);
    }
  }), [active]);
  useEffect(() => () => {
    generation.current++;
    clearTimeout(pollTimer.current);
  }, []);

  // 二维码倒计时；归零后按“自动刷新”偏好决定重取或提示过期。
  useEffect(() => {
    if (!qrOpen || !qr) return undefined;
    setCountdown(Number(qr.expiresIn) || 120);
    const timer = setInterval(() => setCountdown(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [qr?.id, qrOpen]);

  useEffect(() => {
    if (!qrOpen || qrTab !== 'qr' || !qr || countdown > 0) return;
    if (expiryHandled.current === qr.id) return;
    expiryHandled.current = qr.id;
    setQr(null);
    if (autoRefreshRef.current) beginLogin();
    else setStatus('二维码已过期，请点击“刷新二维码”重新获取');
  }, [countdown, qr, qrOpen, qrTab]);

  useEffect(() => {
    if (!qrOpen && !logoutOpen) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (logoutOpen) closeLogoutModal();
      else closeQrModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [qrOpen, logoutOpen, logoutBusy, qr?.id]);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center text-on-surface-variant">
        <p role="status" className="font-body-md">{t('正在读取红果账号…')}</p>
      </div>
    );
  }

  return (
    <div className="relative h-full overflow-y-auto px-4 md:px-6 lg:px-8 pb-6 pt-2 w-full">
      <div className="max-w-[1500px] w-full mx-auto flex flex-col gap-3.5 min-h-full">

        {/* 1. 顶部身份与同步主卡 */}
        <section className="relative overflow-hidden rounded-2xl bg-[#1A1A1D]/70 backdrop-blur-xl border border-white/10 shadow-xl px-5 py-3.5 flex-shrink-0">
          <div className="absolute -top-24 -left-16 w-80 h-80 bg-[#E50914]/15 blur-[100px] rounded-full pointer-events-none" aria-hidden="true" />
          <div className="absolute -bottom-20 right-10 w-64 h-48 bg-[#E50914]/[0.06] blur-[90px] rounded-full pointer-events-none" aria-hidden="true" />
          <div className="relative z-10 flex flex-col gap-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="relative flex-shrink-0">
                  <div className="w-16 h-16 rounded-2xl p-[2px] bg-gradient-to-tr from-[#E50914]/70 via-white/15 to-white/5 shadow-[0_12px_30px_rgba(0,0,0,0.65)]">
                    <div className="w-full h-full rounded-[14px] bg-[#131313] overflow-hidden relative flex items-center justify-center">
                      {signedIn ? (
                        <span className="font-headline-md text-[24px] leading-none text-white/85">{avatarChar}</span>
                      ) : (
                        <User size={26} className="text-white/55" />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent pointer-events-none" />
                    </div>
                  </div>
                  {signedIn && (
                    <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[#1A1A1D] flex items-center justify-center shadow-md p-0.5">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70" />
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                      </span>
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <h1 className="font-headline-md text-[21px] leading-7 font-semibold text-on-surface tracking-tight truncate m-0">
                    {signedIn ? account.nickname : t('访客模式 · 未登录')}
                  </h1>
                  <div className="flex items-center gap-2.5 text-tertiary/80 font-body-md text-[13px] flex-wrap">
                    <span className="font-mono text-tertiary-fixed-dim truncate max-w-[240px]" title={uid}>{uid}</span>
                    <span className="text-white/15">·</span>
                    {signedIn ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400/95 font-label-sm text-label-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        {t('红果 App 已实时连接')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-tertiary/60 font-label-sm text-label-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                        {t('尚未连接红果 App')}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                {signedIn ? (
                  <>
                    <button
                      type="button"
                      disabled={busy || historyLoading}
                      onClick={refreshHistory}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-on-surface-variant hover:text-on-surface border border-white/10 font-label-sm text-[12px] transition-all duration-200 active:scale-95 cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <Icon name="sync" className={`text-[15px] ${historyLoading ? 'animate-spin' : ''}`} />
                      <span>{t('刷新记录')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || favoritesLoading}
                      onClick={refreshFavorites}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-on-surface-variant hover:text-on-surface border border-white/10 font-label-sm text-[12px] transition-all duration-200 active:scale-95 cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <Icon name="bookmarks" className={`text-[15px] ${favoritesLoading ? 'animate-spin' : ''}`} />
                      <span>{t('刷新收藏')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={openQrModal}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white text-[#131313] hover:bg-white/90 font-label-md text-[13px] font-semibold transition-all duration-200 active:scale-95 shadow-[0_8px_24px_rgba(255,255,255,0.12)] cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <Icon name="qr_code_scanner" className="text-[16px]" />
                      <span>{t('切换账号 / 扫码登录')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={openLogoutModal}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-[#E50914] text-on-surface hover:text-white font-label-md text-[13px] transition-all duration-200 active:scale-95 cursor-pointer border border-white/10 hover:border-[#E50914] whitespace-nowrap disabled:opacity-60"
                    >
                      <Icon name="logout" className="text-[16px]" />
                      <span>{t('安全登出')}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => { window.electronAPI.openAccountWebLogin?.().catch(() => {}); }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-on-surface-variant hover:text-on-surface border border-white/10 font-label-md text-[13px] transition-all duration-200 active:scale-95 cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <Icon name="public" className="text-[16px]" />
                      <span>{t('官网登录')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={openQrModal}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white text-[#131313] hover:bg-white/90 font-label-md text-[13px] font-semibold transition-all duration-200 active:scale-95 shadow-[0_8px_24px_rgba(255,255,255,0.12)] cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <Icon name="qr_code_scanner" className="text-[16px]" />
                      <span>{t('扫码登录')}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2.5 border-t border-white/[0.07]">
              <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <span className="font-label-sm text-[12px] text-tertiary/75">{t('APP 观看记录')}</span>
                <span className="font-headline-sm text-[15px] font-semibold text-on-surface">
                  {signedIn ? (historyLoading && !rows.length ? t('读取中') : t('{0} 部', [rows.length])) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <span className="font-label-sm text-[12px] text-tertiary/75">{t('官方收藏夹')}</span>
                <span className={`font-headline-sm text-[15px] font-semibold ${signedIn ? 'text-emerald-400' : 'text-on-surface'}`}>
                  {signedIn ? (favoritesLoading && !favorites.length ? t('读取中') : t('{0} 部', [favorites.length])) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <span className="font-label-sm text-[12px] text-tertiary/75">{t('云端剧库读写')}</span>
                <span className="font-headline-sm text-[14px] font-semibold text-on-surface">{signedIn ? t('全通道已授权') : t('登录后启用')}</span>
              </div>
            </div>

            {(status || error) && (
              <div className="flex items-center gap-2 flex-wrap">
                {status && (
                  <p className="inline-flex items-center gap-1.5 m-0 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-[12px]" role="status">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    {t(status)}
                  </p>
                )}
                {error && (
                  <p className="inline-flex items-center gap-1.5 m-0 px-3 py-1 rounded-full bg-error-container/25 border border-error/30 text-error text-[12px]" role="alert">
                    <Icon name="error" className="text-[14px]" />
                    {t(error)}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 2. 中部非对称三列 Bento */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3.5 flex-1 min-h-0">
          {/* 移动端授权与会话 */}
          <div className="md:col-span-2 lg:col-span-5 flex flex-col justify-between gap-2.5 rounded-2xl bg-[#1A1A1D]/70 backdrop-blur-xl border border-white/10 hover:border-white/20 transition-colors px-4 py-3.5 min-h-[168px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label-md text-[12px] text-tertiary/80 tracking-wide">{t('移动端授权与会话')}</span>
              {signedIn ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-label-sm text-[11px] whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  {t('手机端已授权')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-tertiary/75 font-label-sm text-[11px] whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                  {t('未授权')}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className="text-tertiary/70">{t('当前活跃会话')}</span>
                <span className="font-mono text-on-surface font-medium truncate" title={uid}>{signedIn ? uid : t('未登录')}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className="text-tertiary/70">{t('同步范围')}</span>
                <span className="text-on-surface font-medium text-right">{signedIn ? t('APP 观看记录 / 官方收藏') : t('登录后启用')}</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
              <span className="font-label-sm text-[11px] text-tertiary/60">{t('云端通道实时加密')}</span>
              <button type="button" disabled={busy} onClick={openQrModal}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-on-surface font-label-sm text-[12px] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60">
                <Icon name="qr_code_2" className="text-[14px]" />
                <span>{signedIn ? t('重新扫码登录') : t('扫码登录')}</span>
              </button>
            </div>
          </div>

          {/* 画质与观影偏好 */}
          <div className="lg:col-span-3 flex flex-col justify-between gap-2.5 rounded-2xl bg-[#1A1A1D]/70 backdrop-blur-xl border border-white/10 hover:border-white/20 transition-colors px-4 py-3.5 min-h-[168px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label-md text-[12px] text-tertiary/80 tracking-wide">{t('画质与观影偏好')}</span>
              <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-[#FFB4AA]">
                <Icon name="hd" className="text-[17px]" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="font-headline-sm text-[17px] leading-6 font-semibold text-on-surface tracking-tight">{t(quality.title)}</div>
              <div className="text-[12px] text-tertiary/65 leading-relaxed">{t(quality.hint)}</div>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]">
                <span className="font-body-md text-[12px] text-tertiary/70 truncate">{t('缓存下一集 · 连播更顺滑')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.cache_next_episode}
                  aria-label={t('缓存下一集')}
                  onClick={toggleCacheNext}
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#1A1A1D] ${prefs.cache_next_episode ? 'bg-[#E50914]' : 'bg-white/20'}`}
                >
                  <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${prefs.cache_next_episode ? 'translate-x-4' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>
          </div>

          {/* 本机安全与凭据 */}
          <div className="lg:col-span-4 flex flex-col justify-between gap-2.5 rounded-2xl bg-[#1A1A1D]/70 backdrop-blur-xl border border-white/10 hover:border-white/20 transition-colors px-4 py-3.5 min-h-[168px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label-md text-[12px] text-tertiary/80 tracking-wide">{t('本机安全与凭据')}</span>
              <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-emerald-400">
                <Icon name="verified_user" className="text-[17px]" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                <span className="font-headline-sm text-[16px] leading-6 font-semibold text-on-surface tracking-tight">{t('OS 安全凭据加密 · 已开启')}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[12px] text-tertiary/70">
                <span>{t('系统平台')}</span>
                <span className="text-on-surface-variant font-medium text-right">{t('{0} 原生流式引擎', [platformName])}</span>
              </div>
            </div>
            <div className="font-label-sm text-[11px] text-tertiary/60 pt-2 border-t border-white/[0.06]">{t('本地登录态已加密保护')}</div>
          </div>
        </section>

        {/* 3. 已登录设备 */}
        <section className="flex flex-col gap-2 flex-shrink-0">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="font-title-md text-[15px] font-semibold text-on-surface tracking-tight m-0">
              {signedIn ? t('已登录设备 (2)') : t('本机设备 (1)')}
            </h2>
            <button
              type="button"
              disabled={busy || historyLoading || favoritesLoading || !signedIn}
              onClick={alignDevices}
              className="text-tertiary/75 hover:text-[#FFB4AA] font-label-md text-[12px] transition-colors cursor-pointer bg-transparent border-0 disabled:opacity-40 disabled:cursor-default"
            >
              {t('刷新同步状态')}
            </button>
          </div>
          <div className={`grid grid-cols-1 gap-3.5 ${signedIn ? 'lg:grid-cols-2' : ''}`}>
            <div className="flex items-center justify-between rounded-2xl bg-[#1A1A1D]/70 backdrop-blur-xl border border-white/10 hover:border-white/20 transition-colors px-4 py-3 gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-[#FFB4AA] flex-shrink-0">
                  <Icon name="desktop_windows" className="text-[21px]" />
                </div>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-body-md text-body-md text-on-surface font-semibold truncate">{t('本机桌面端')}</span>
                    <span className="px-2 py-0.5 rounded-full bg-[#E50914]/15 border border-[#E50914]/30 text-[#FFB4AA] text-[10px] font-medium whitespace-nowrap">{t('当前在线')}</span>
                  </div>
                  <span className="font-label-sm text-label-sm text-tertiary/60 truncate">{t('{0} · 红果 STUDIO', [platformName])}</span>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-tertiary/75 font-label-sm text-label-sm whitespace-nowrap">{t('本机受保护')}</span>
            </div>

            {signedIn && (
            <div className="flex items-center justify-between rounded-2xl bg-[#1A1A1D]/70 backdrop-blur-xl border border-white/10 hover:border-white/20 transition-colors px-4 py-3 gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/[0.07] flex items-center justify-center text-on-surface-variant flex-shrink-0">
                  <Icon name="phone_iphone" className="text-[21px]" />
                </div>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-body-md text-body-md text-on-surface font-semibold truncate">{t('红果短剧移动端 App')}</span>
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-tertiary/75 text-[10px] whitespace-nowrap">{t('手机端')}</span>
                  </div>
                  <span className="font-label-sm text-label-sm text-tertiary/60 truncate">
                    {t('已授权同步 {0} 部记录 / {1} 部收藏', [rows.length, favorites.length])}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={busy || historyLoading || favoritesLoading}
                onClick={alignDevices}
                className="px-3.5 py-1 rounded-full border border-white/10 hover:border-[#FFB4AA]/50 text-tertiary hover:text-[#FFB4AA] font-label-sm text-label-sm transition-colors active:scale-95 cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {t('立即对齐')}
              </button>
            </div>
            )}
          </div>
        </section>
      </div>

      {/* 扫码登录 / 切换账号弹窗 */}
      {qrOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-qr-title"
          onClick={(event) => { if (event.target === event.currentTarget) closeQrModal(); }}
        >
          <div className="account-modal relative w-full max-w-md bg-[#1A1A1D]/95 border border-white/[0.1] rounded-2xl p-7 shadow-[0_0_50px_rgba(0,0,0,0.85)] overflow-hidden backdrop-blur-2xl">
            <div className="absolute -top-20 -right-20 w-56 h-56 bg-[#E50914]/15 blur-3xl pointer-events-none rounded-full" aria-hidden="true" />
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.08] relative z-10">
              <div className="flex items-center gap-2.5 text-on-surface">
                <Icon name="qr_code_scanner" className="text-[#E9BCB6] text-[22px]" />
                <h3 className="font-headline-sm text-headline-sm tracking-tight m-0" id="account-qr-title">{t('切换账号 / 扫码登录')}</h3>
              </div>
              <button type="button" className="p-1.5 rounded-lg hover:bg-white/[0.08] text-tertiary hover:text-on-surface transition-colors cursor-pointer bg-transparent border-0" onClick={closeQrModal} title={t('关闭弹窗 (ESC)')}>
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-1 bg-white/[0.04] p-1 rounded-full border border-white/[0.07] relative z-10">
              <button
                type="button"
                onClick={() => { setQrTab('qr'); setError(''); if (!qr) beginLogin(); }}
                className={`py-1.5 rounded-full text-center font-label-sm text-label-sm transition-all cursor-pointer border-0 ${qrTab === 'qr' ? 'bg-[#E50914] text-white font-semibold shadow-md' : 'bg-transparent text-tertiary/80 hover:text-on-surface hover:bg-white/[0.05]'}`}
              >
                {t('扫码登录')}
              </button>
              <button
                type="button"
                onClick={() => { setQrTab('web'); setError(''); }}
                className={`py-1.5 rounded-full text-center font-label-sm text-label-sm transition-all cursor-pointer border-0 ${qrTab === 'web' ? 'bg-[#E50914] text-white font-semibold shadow-md' : 'bg-transparent text-tertiary/80 hover:text-on-surface hover:bg-white/[0.05]'}`}
              >
                {t('官网登录')}
              </button>
            </div>

            {qrTab === 'qr' ? (
              <div className="mt-6 flex flex-col items-center justify-center p-6 bg-white/[0.02] rounded-2xl border border-white/[0.06] relative z-10">
                <div
                  className={`relative w-48 h-48 p-2.5 rounded-xl bg-[#131313]/80 flex items-center justify-center shadow-inner overflow-hidden group cursor-pointer account-qr-box ${qr?.image ? 'is-live' : ''}`}
                  onClick={() => beginLogin()}
                  title={t('点击刷新二维码')}
                  role="button"
                  aria-label={t('刷新二维码')}
                  tabIndex={0}
                  onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); beginLogin(); } }}
                >
                  {qr?.image ? (
                    <div className="w-full h-full p-2 bg-white/95 backdrop-blur-md rounded-xl shadow-inner border border-white/20 flex items-center justify-center">
                      <img src={qr.image} alt={t('红果登录二维码')} className="w-full h-full object-contain" draggable="false" />
                    </div>
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-on-surface-variant/70">
                      <Icon name={busy ? 'progress_activity' : 'qr_code_2'} className={`text-[28px] ${busy ? 'animate-spin' : ''}`} />
                      <span className="font-label-sm text-label-sm">{t(busy ? '正在获取二维码…' : '点击获取登录二维码')}</span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-[#131313]/85 backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 text-on-surface z-20 pointer-events-none">
                    <Icon name="sync" className="text-[#FFB4AA] text-[30px] transition-transform group-hover:rotate-180 duration-500" />
                    <span className="font-label-sm text-label-sm font-semibold tracking-wider text-on-surface">{t('点击刷新二维码')}</span>
                  </div>
                  <div className="absolute top-1.5 left-1.5 w-3.5 h-3.5 border-t-2 border-l-2 border-[#E50914]/80 pointer-events-none rounded-tl-sm" />
                  <div className="absolute top-1.5 right-1.5 w-3.5 h-3.5 border-t-2 border-r-2 border-[#E50914]/80 pointer-events-none rounded-tr-sm" />
                  <div className="absolute bottom-1.5 left-1.5 w-3.5 h-3.5 border-b-2 border-l-2 border-[#E50914]/80 pointer-events-none rounded-bl-sm" />
                  <div className="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 border-b-2 border-r-2 border-[#E50914]/80 pointer-events-none rounded-br-sm" />
                </div>
                <div className="mt-5 flex flex-col items-center text-center gap-2.5">
                  <p className="font-body-md text-body-md text-tertiary/80 m-0" role="status">
                    {qr ? (
                      <>
                        {t('打开手机红果 App')} <span className="text-on-surface">[我的]</span> → <span className="text-on-surface">[扫一扫]</span> {t('确认登录')}
                        <span className="block mt-1 text-[11px] text-tertiary/55">
                          {countdown > 0 ? t('二维码 {0} 秒后失效', [countdown]) : t('二维码已失效')}
                        </span>
                      </>
                    ) : (
                      t('点击上方二维码区域重新获取')
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => beginLogin()}
                    disabled={busy}
                    className="text-[11px] px-3 py-1 rounded-full bg-white/[0.06] text-tertiary hover:text-on-surface hover:bg-white/[0.12] transition-colors font-label-sm cursor-pointer border border-white/10 inline-flex items-center gap-1 disabled:opacity-60"
                    title={t('刷新二维码')}
                  >
                    <Icon name="refresh" className={`text-[14px] ${busy ? 'animate-spin' : ''}`} />
                    <span>{t('刷新二维码')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-6 flex flex-col items-center justify-center gap-4 p-7 bg-white/[0.02] rounded-2xl border border-white/[0.06] relative z-10 text-center">
                <span className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-[#FFB4AA]">
                  <Icon name="public" className="text-[24px]" />
                </span>
                <div className="flex flex-col gap-1.5">
                  <strong className="font-title-md text-title-md text-on-surface">{t('通过红果官网验证登录')}</strong>
                  <p className="font-body-md text-[12.5px] text-tertiary/75 leading-relaxed m-0">
                    {t('将打开官方登录窗口，可使用手机号或验证码完成验证；登录成功后本页会自动同步云端记录与收藏。')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      const result = await window.electronAPI.openAccountWebLogin?.();
                      if (!result?.success) throw new Error(result?.error || '打开官网登录失败');
                      setStatus('已打开官网登录窗口，请在其中完成验证');
                    } catch (failure) {
                      setError(failure.message || '打开官网登录失败');
                    }
                  }}
                  className="px-5 py-2 rounded-full bg-[#E50914] hover:bg-[#C41E28] text-white font-label-md text-label-md font-bold tracking-wider transition-all active:scale-95 shadow-[0_0_20px_rgba(229,9,20,0.45)] cursor-pointer border-0"
                >
                  {t('打开官网登录页')}
                </button>
              </div>
            )}

            {error && (
              <div className="mt-4 px-3.5 py-2 rounded-xl bg-error-container/25 border border-error/30 text-error text-[12px] leading-relaxed relative z-10" role="alert">
                {t(error)}
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-white/[0.07] flex items-center justify-between gap-3 text-tertiary/70 font-label-sm text-label-sm relative z-10">
              {qrTab === 'qr' ? (
                <label className="flex items-center gap-2 cursor-pointer text-tertiary hover:text-on-surface select-none">
                  <input
                    type="checkbox"
                    checked={autoRefresh}
                    onChange={(event) => setAutoRefresh(event.target.checked)}
                    className="account-check w-3.5 h-3.5 cursor-pointer"
                  />
                  <span>{t('自动刷新二维码')}</span>
                </label>
              ) : (
                <span>{t('请在官网窗口内完成验证')}</span>
              )}
              <span className="inline-flex items-center gap-1">
                <Icon name="lock" className="text-[14px]" />
                {t('端到端加密传输')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 安全退出登录确认弹窗 */}
      {logoutOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-logout-title"
          onClick={(event) => { if (event.target === event.currentTarget) closeLogoutModal(); }}
        >
          <div className="account-modal relative w-full max-w-xl bg-[#1A1A1D]/95 border border-white/[0.1] rounded-2xl p-space-lg shadow-[0_0_40px_rgba(0,0,0,0.85)] overflow-hidden backdrop-blur-2xl">
            <div className="absolute -top-16 -right-16 w-48 h-48 bg-[#E50914]/15 blur-3xl pointer-events-none rounded-full" aria-hidden="true" />
            <div className="flex items-start justify-between gap-3 pb-space-md border-b border-white/[0.08]">
              <div className="flex items-center gap-space-sm">
                <div className="w-10 h-10 rounded-xl bg-white/[0.06] flex items-center justify-center text-[#FFB4AA] border border-white/[0.08] shadow-sm">
                  <Icon name="gpp_maybe" className="text-[24px]" />
                </div>
                <div>
                  <h3 className="font-headline-sm text-headline-sm text-on-surface tracking-tight m-0" id="account-logout-title">{t('安全退出登录确认')}</h3>
                  <span className="font-label-sm text-label-sm text-tertiary/80">{t('确认后将退出当前桌面端账号')}</span>
                </div>
              </div>
              <button type="button" className="p-1.5 rounded-lg hover:bg-white/[0.08] text-tertiary hover:text-on-surface transition-colors cursor-pointer bg-transparent border-0" onClick={closeLogoutModal} title={t('关闭弹窗 (ESC)')}>
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>

            <div className="py-space-md flex flex-col gap-space-md">
              <div className="bg-white/[0.03] p-space-md rounded-xl border border-white/[0.06] text-body-md text-on-surface flex flex-col gap-space-xs">
                <div className="flex items-center gap-1.5 text-[#FFB4AA] font-semibold text-label-md">
                  <Icon name="warning" className="text-[18px]" />
                  <span>{t('即将退出当前账号登录')}</span>
                </div>
                <p className="text-tertiary/80 leading-relaxed text-body-md m-0">
                  {t('退出后，您的追剧进度与收藏记录已自动保存至云端，下次可通过手机扫码快速登录。')}
                </p>
              </div>
              <div className="flex flex-col gap-space-sm pt-1">
                <label className="flex items-center gap-space-sm cursor-pointer select-none group">
                  <input
                    type="checkbox"
                    checked={clearCache}
                    onChange={(event) => setClearCache(event.target.checked)}
                    className="account-check w-4 h-4 cursor-pointer"
                  />
                  <div className="flex flex-col">
                    <span className="font-label-md text-label-md text-on-surface group-hover:text-[#FFB4AA] transition-colors">{t('清除本地播放缓存记录')}</span>
                    <span className="font-label-sm text-label-sm text-tertiary/80">{t('在公用电脑上使用后建议勾选此项')}</span>
                  </div>
                </label>
              </div>
            </div>

            <div className="pt-space-md border-t border-white/[0.08] flex items-center justify-end gap-space-sm">
              <button
                type="button"
                disabled={logoutBusy}
                onClick={closeLogoutModal}
                className="px-5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-on-surface font-label-md text-label-md transition-all active:scale-95 cursor-pointer border-0 disabled:opacity-60"
              >
                {t('取消')}
              </button>
              <button
                type="button"
                disabled={logoutBusy}
                onClick={logout}
                className="px-5 py-2 rounded-full bg-[#E50914] hover:bg-[#C41E28] text-white font-label-md text-label-md transition-all shadow-[0_0_16px_rgba(229,9,20,0.4)] active:scale-95 flex items-center gap-1.5 cursor-pointer font-bold border-0 disabled:opacity-70"
              >
                <Icon name={logoutBusy ? 'sync' : 'logout'} className={`text-[16px] ${logoutBusy ? 'animate-spin' : ''}`} />
                <span>{t(logoutBusy ? '正在退出登录…' : '确认退出登录')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
