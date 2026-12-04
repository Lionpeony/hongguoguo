import { t, useLanguage, getLanguage } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Play, RefreshCw, User, X } from './icons';
import './AccountManagement.css';

export default function AccountManagement({ active = true }) {
  useLanguage();
  const [account, setAccount] = useState(null);
  const [rows, setRows] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [query, setQuery] = useState('');
  const [favoriteQuery, setFavoriteQuery] = useState('');
  const [qr, setQr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const request = useRef(0);
  const historyRequest = useRef(0);
  const favoritesRequest = useRef(0);
  const generation = useRef(0);
  const pollTimer = useRef(null);
  const visibleRows = rows.filter(row => !query.trim() || row.series_title.includes(query.trim()));
  const visibleFavorites = favorites.filter(row => !favoriteQuery.trim() || row.series_title.includes(favoriteQuery.trim()));

  // 官方收藏夹（账号云端书架），与本机收藏列表是两回事。
  const loadFavorites = async () => {
    const version = ++favoritesRequest.current;
    setFavoritesLoading(true);
    try {
      const result = await window.electronAPI.getAccountFavorites?.();
      if (version !== favoritesRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '官方收藏加载失败');
      setFavorites(result.signedIn ? result.results || [] : []);
    } catch (failure) {
      if (version === favoritesRequest.current) setError(failure.message || '官方收藏加载失败，请重试');
    } finally {
      if (version === favoritesRequest.current) setFavoritesLoading(false);
    }
  };

  const loadHistory = async (refresh = false) => {
    const version = ++historyRequest.current;
    setHistoryLoading(true);
    try {
      const result = await window.electronAPI.getAccountHistory?.({ refresh });
      if (version !== historyRequest.current) return;
      if (!result?.success) throw new Error(result?.error || 'APP 观看记录加载失败');
      setRows(result.signedIn ? result.results || [] : []);
      if (result.warning) setStatus(`已读取 APP 记录；${result.warning}`);
    } catch (failure) {
      if (version === historyRequest.current) setError(failure.message || 'APP 观看记录加载失败，请重试');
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
        await loadHistory();
        await loadFavorites();
      } else {
        historyRequest.current++;
        favoritesRequest.current++;
        setRows([]);
        setFavorites([]);
      }
    } catch (failure) {
      if (version === request.current) setError(failure.message || '账号状态读取失败，请重试');
    } finally {
      if (version === request.current) {
        setLoading(false);
      }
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
          setBusy(false); setQr(null); setAccount(result.account || null);
          setStatus(result.storageWarning || '登录成功');
          loadHistory();
          loadFavorites();
          return;
        }
        if (result.status === 'cancelled') { setBusy(false); setQr(null); setStatus('扫码已取消'); return; }
        if (result.status === 'expired') {
          setBusy(false); setQr(null); setError('二维码已过期，请重新获取。');
          return;
        }
        setStatus('等待手机确认扫码登录…');
        schedulePoll(loginId, token);
      } catch (failure) {
        if (token === generation.current) {
          setBusy(false); setQr(null);
          setError(failure.message || '扫码登录未完成，请重试');
        }
      }
    }, 1000);
  };

  const beginLogin = async () => {
    const token = ++generation.current;
    setBusy(true); setError(''); setStatus('正在获取红果登录二维码…');
    try {
      const result = await window.electronAPI.startAccountLogin?.();
      if (token !== generation.current) return;
      if (!result?.success) throw new Error(result?.error || '二维码获取失败');
      setQr({ id: result.loginId, image: result.image });
      setStatus(`请用手机红果 App 扫码，并在手机上确认登录。二维码约 ${result.expiresIn} 秒有效。`);
      schedulePoll(result.loginId, token);
    } catch (failure) {
      if (token === generation.current) {
        setBusy(false);
        setError(failure.message || '二维码获取失败，请重试');
      }
    }
  };

  const cancelLogin = async () => {
    generation.current++;
    clearTimeout(pollTimer.current);
    const id = qr?.id;
    setQr(null); setBusy(false); setStatus('已取消扫码登录');
    if (id) await window.electronAPI.cancelAccountLogin?.(id).catch(() => {});
  };

  const logout = async () => {
    setBusy(true); setError(''); setStatus('');
    try {
      const result = await window.electronAPI.logoutAccount?.();
      if (!result?.success) throw new Error(result?.error || '退出账号失败');
      historyRequest.current++;
      favoritesRequest.current++;
      setAccount(null); setRows([]); setFavorites([]); setQuery(''); setFavoriteQuery('');
      setStatus('已退出红果账号，本机记录不受影响。');
    } catch (failure) { setError(failure.message || '退出账号失败，请重试'); }
    finally { setBusy(false); }
  };

  const open = async row => {
    if (!active || busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.electronAPI.playAccountHistory?.(row.series_id);
      if (!result?.success) throw new Error(result?.error || '打开 APP 观看记录失败');
    } catch (failure) { setError(failure.message || '打开 APP 观看记录失败，请重试'); }
    finally { setBusy(false); }
  };

  const openFavorite = async row => {
    if (!active || busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.electronAPI.playAccountFavorite?.(row.series_id);
      if (!result?.success) throw new Error(result?.error || '打开官方收藏失败');
    } catch (failure) { setError(failure.message || '打开官方收藏失败，请重试'); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (active) load();
    return () => { request.current++; historyRequest.current++; };
  }, [active]);
  useEffect(() => window.electronAPI.onAccountUpdated?.(result => {
    if (!active) return;
    if (result?.error) setError(result.error);
    else load();
  }), [active]);
  useEffect(() => () => {
    generation.current++;
    clearTimeout(pollTimer.current);
  }, []);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center text-on-surface-variant">
        <p role="status">{t("正在读取红果账号…")}</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-4 md:px-7 pb-10 pt-3 max-w-[1600px] w-full mx-auto flex flex-col gap-6 relative">
      {/* Page Header & Live Connectivity Badge */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight m-0">{t("账号与登录管理")}</h1>
          <p className="font-body-md text-body-md text-on-surface-variant mt-1 m-0">{t("管理红果 App 扫码登录、多端设备同步与账号安全")}</p>
        </div>
        <div className="flex items-center gap-3 bg-surface-container-low px-4 py-2.5 rounded-xl border border-white/[0.08] shadow-lg self-start lg:self-auto">
          <div className="relative flex items-center justify-center w-3 h-3">
            {account && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />}
            <span className={`relative inline-flex rounded-full h-2 w-2 ${account ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-zinc-500'}`} />
          </div>
          <div className="flex flex-col">
            <span className="font-label-sm text-label-sm text-on-surface font-semibold">
              {t(account ? '当前状态: 手机端已连接' : '当前状态: 访客离线模式')}
            </span>
            <span className="font-label-sm text-[11px] text-tertiary">
              {t(account ? '观影记录与追剧进度实时同步' : '登录后同步观看记录与官方书架')}
            </span>
          </div>
          {account && (
            <button
              type="button"
              disabled={busy || historyLoading || favoritesLoading}
              onClick={async () => {
                setBusy(true); setError(''); setStatus('');
                try { await Promise.all([loadHistory(true), loadFavorites()]); } finally { setBusy(false); }
              }}
              className="ml-1 p-1.5 rounded-lg hover:bg-surface-container-high text-tertiary hover:text-on-surface transition-colors border-0 bg-transparent cursor-pointer"
              title={t("刷新同步状态")}
            >
              <RefreshCw size={16} className={historyLoading || favoritesLoading ? 'spin' : ''} />
            </button>
          )}
        </div>
      </section>

      {/* Top Grid: 2 Columns Bento (7 Cols Account Info | 5 Cols QR Scan) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Current Account Card */}
        <section className="lg:col-span-7 flex flex-col justify-between bg-surface-container-low rounded-2xl p-6 shadow-xl relative overflow-hidden border border-white/[0.08]" aria-label={t("红果账号状态")}>
          <div className="absolute -top-24 -right-24 w-60 h-60 bg-gradient-to-br from-primary-container/20 to-transparent blur-3xl pointer-events-none rounded-full" aria-hidden="true" />
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2 text-on-surface">
                <User size={18} className="text-primary-container" />
                <span className="font-headline-sm text-headline-sm">{t("当前登录账号信息")}</span>
              </div>
              <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full font-label-sm text-label-sm font-semibold ${account ? 'bg-secondary-container/40 text-on-secondary-container' : 'bg-surface-container-high text-tertiary'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${account ? 'bg-primary-container animate-pulse' : 'bg-zinc-500'}`} />
                <span>{t(account ? 'PRO · 云端同步已授权' : 'GUEST · 未登录')}</span>
              </div>
            </div>

            {account ? (
              <>
                <div className="mt-6 flex flex-col sm:flex-row items-start sm:items-center gap-5">
                  <div className="relative flex-shrink-0">
                    <div className="w-20 h-20 rounded-full p-1 bg-gradient-to-tr from-primary-container via-surface-container-highest to-secondary-container shadow-[0_0_24px_rgba(229,9,20,0.32)]">
                      <div className="w-full h-full rounded-full bg-surface-container-lowest flex items-center justify-center text-on-surface">
                        <User size={30} />
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 flex flex-col gap-1 min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="font-headline-sm text-headline-sm text-on-surface truncate">{account.nickname}</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high text-tertiary-fixed font-label-sm text-[11px]">{t("已授权")}</span>
                    </div>
                    <p className="font-body-md text-body-md text-tertiary m-0">{t("已登录红果账号 · 移动端 App 云端书架与记录通道已打通")}</p>
                    <div className="flex items-center gap-1.5 mt-1.5 text-emerald-400 font-label-sm text-[11.5px] bg-emerald-950/30 px-3 py-1 rounded-full w-fit border border-emerald-900/40">
                      <span>{t("红果 App 已连接 · 追剧进度实时同步中")}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-surface-container-lowest/80 p-4 rounded-xl border border-white/[0.06]">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-label-sm text-label-sm text-tertiary">{t("APP 观看记录")}</span>
                    <strong className="font-title-md text-title-md text-on-surface">{t(historyLoading && !rows.length ? '读取中' : `${rows.length} 部`)}</strong>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:border-l sm:border-white/[0.08] sm:pl-4">
                    <span className="font-label-sm text-label-sm text-tertiary">{t("官方收藏夹")}</span>
                    <strong className="font-title-md text-title-md text-emerald-400">{t(favoritesLoading && !favorites.length ? '读取中' : `${favorites.length} 部`)}</strong>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:border-l sm:border-white/[0.08] sm:pl-4">
                    <span className="font-label-sm text-label-sm text-tertiary">{t("云端剧库读写")}</span>
                    <strong className="font-title-md text-title-md text-on-surface">{t("全通道已授权")}</strong>
                  </div>
                </div>
              </>
            ) : (
              <div className="py-10 flex flex-col gap-3">
                <h3 className="font-headline-sm text-headline-sm text-on-surface m-0">{t("尚未绑定红果账号")}</h3>
                <p className="font-body-md text-body-md text-on-surface-variant m-0 leading-relaxed">
                  {t("使用右侧扫码站或官网登录方式授权当前桌面工作站。登录态由系统安全存储加密，普通资料备份不会包含账号凭据。")}
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => { try { const result = await window.electronAPI.openAccountWebLogin(); if (!result?.success) throw new Error(result?.error || '打开官网登录失败'); } catch(e) { setError(e.message); } }}
                    className="px-5 py-2 rounded-full bg-surface-container-high hover:bg-primary-container text-on-surface hover:text-on-primary-container font-label-md text-label-md border border-white/10 cursor-pointer transition-all"
                  >
                    {t("使用官网登录")}
                  </button>
                </div>
              </div>
            )}
          </div>

          {account && (
            <div className="mt-6 pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={busy || historyLoading}
                  onClick={async () => { setBusy(true); setError(''); setStatus(''); try { await loadHistory(true); } finally { setBusy(false); } }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-label-sm border border-white/10 cursor-pointer"
                >
                  <RefreshCw size={14} className={historyLoading ? 'spin' : ''} />
                  <span>{t("刷新记录")}</span>
                </button>
                <button
                  type="button"
                  disabled={busy || favoritesLoading}
                  onClick={async () => { setBusy(true); setError(''); setStatus(''); try { await loadFavorites(); } finally { setBusy(false); } }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-label-sm border border-white/10 cursor-pointer"
                >
                  <RefreshCw size={14} className={favoritesLoading ? 'spin' : ''} />
                  <span>{t("刷新收藏")}</span>
                </button>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={logout}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-surface-container-high hover:bg-primary-container text-on-surface hover:text-on-primary-container font-label-md transition-all border border-white/10 hover:border-primary-container cursor-pointer"
              >
                <X size={15} />
                <span>{t("安全登出")}</span>
              </button>
            </div>
          )}
        </section>

        {/* Right Column: QR Scan & Session Station (5 Cols) */}
        <aside className="lg:col-span-5 flex flex-col justify-between bg-surface-container-low rounded-2xl p-6 shadow-xl relative border border-white/[0.08]" aria-label={t("扫码鉴权与会话站")}>
          <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
            <span className="font-headline-sm text-headline-sm text-on-surface">{t("移动端扫码登录 / 会话")}</span>
            <span className="text-tertiary font-label-sm text-label-sm">{account ? 'ACTIVE' : 'READY'}</span>
          </div>

          {account ? (
            <div className="my-auto py-6 flex flex-col gap-3">
              <div className="flex items-center justify-between p-3 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
                <span className="text-tertiary text-[13px]">{t("当前活跃会话")}</span>
                <strong className="text-on-surface text-[13.5px]">{account.nickname}</strong>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
                <span className="text-tertiary text-[13px]">{t("本地存储方式")}</span>
                <span className="text-on-surface text-[13px]">{t("OS 安全凭据加密")}</span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
                <span className="text-tertiary text-[13px]">{t("同步范围")}</span>
                <span className="text-on-surface text-[13px]">{t("APP 观看记录 / 官方收藏")}</span>
              </div>
              <p className="text-[12.5px] text-tertiary leading-relaxed mt-1 m-0">{t("点击左侧「刷新记录」或「刷新收藏」可立即与手机端对齐最新观看位置与收藏书架。")}</p>
            </div>
          ) : (
            <div className="my-auto py-5 flex flex-col items-center justify-center gap-4">
              <p className="text-[13px] text-on-surface-variant m-0 text-center">{t("使用手机红果 App → 我的 → 扫一扫确认授权")}</p>
              {qr && (
                <div className="account-qr-box w-48 h-48 p-2.5 rounded-xl bg-white flex items-center justify-center shadow-xl">
                  <img src={qr.image} alt={t("红果登录二维码")} className="w-full h-full object-contain" />
                </div>
              )}
              <div className="flex items-center gap-2">
                {qr ? (
                  <button type="button" onClick={cancelLogin} className="px-5 py-2 rounded-full bg-surface-container-high text-on-surface font-label-md border border-white/10 cursor-pointer">{t("取消扫码")}</button>
                ) : (
                  <button type="button" disabled={busy} onClick={beginLogin} className="px-6 py-2.5 rounded-full bg-primary-container text-on-primary-container font-label-md font-bold border-0 shadow-lg shadow-primary-container/30 cursor-pointer">
                    {t(busy ? '正在获取二维码…' : '获取登录二维码')}
                  </button>
                )}
              </div>
            </div>
          )}

          {status && <p className="text-[12.5px] text-emerald-400 m-0" role="status">{t(status)}</p>}
          {error && <div className="text-[12.5px] text-error bg-error-container/20 px-3 py-2 rounded-lg" role="alert">{t(error)}</div>}
        </aside>
      </div>

      {/* Bottom: Authorized Devices & Security Settings */}
      <section className="bg-surface-container-low rounded-2xl p-6 border border-white/[0.08] shadow-xl flex flex-col gap-4" aria-label={t("已授权工作站设备与活跃会话")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-headline-sm text-headline-sm text-on-surface m-0">{t("已登录设备与安全设置")}</h2>
          <span className="text-label-sm text-emerald-400 bg-emerald-950/30 px-3 py-1 rounded-full border border-emerald-900/40">
            {t("OS 凭据加密隔离：已开启")}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-primary-container/20 text-primary flex items-center justify-center font-bold text-[12px] shrink-0">PC</span>
              <div className="min-w-0">
                <div className="font-label-md text-on-surface truncate">Studio Desktop Workstation ({t("本机")})</div>
                <div className="text-[12px] text-tertiary truncate">{t(`红果短剧桌面工作站 · ${window.electronAPI?.platform === 'darwin' ? 'macOS' : 'Windows'} 原生流式引擎`)}</div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 text-[11px] font-semibold shrink-0">{t("当前活跃")}</span>
          </div>
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-surface-container-high text-on-surface flex items-center justify-center font-bold text-[12px] shrink-0">APP</span>
              <div className="min-w-0">
                <div className="font-label-md text-on-surface truncate">{t("红果短剧移动端 App 云端通道")}</div>
                <div className="text-[12px] text-tertiary truncate">
                  {t(account ? `已同步观看记录 ${rows.length} 部 / 官方收藏 ${favorites.length} 部` : '绑定后同步收藏书架与进度')}
                </div>
              </div>
            </div>
            {account ? (
              <button
                type="button"
                disabled={busy || historyLoading || favoritesLoading}
                onClick={async () => { setBusy(true); setError(''); setStatus(''); try { await Promise.all([loadHistory(true), loadFavorites()]); } finally { setBusy(false); } }}
                className="px-3 py-1 rounded-full bg-surface-container-high text-on-surface text-[11.5px] border border-white/10 cursor-pointer shrink-0"
              >
                {t("立即对齐")}
              </button>
            ) : (
              <span className="px-2.5 py-1 rounded-full bg-surface-container-high text-tertiary text-[11px] shrink-0">{t("未绑定")}</span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
