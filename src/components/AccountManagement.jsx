import { t, useLanguage } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Bookmark, Globe, NavHistory, RefreshCw, Shield, User, X } from './icons';
import './AccountManagement.css';
import './studio-pages.css';
import useDialogKeyboard from './useDialogKeyboard';
import AccountMessagesAndCreatorSection from './AccountMessagesAndCreatorSection';
import { hasFreshAccountCache } from '../account-sync';

const LOGIN_REGION_STORAGE_KEY = 'hongguo-sms-login-region';
const DEFAULT_LOGIN_REGIONS = [
  { code: '86', name: '中国大陆', min: 11, max: 11 },
  { code: '852', name: '中国香港', min: 8, max: 8 },
  { code: '853', name: '中国澳门', min: 8, max: 8 },
  { code: '886', name: '中国台湾', min: 9, max: 10 },
  { code: '60', name: '马来西亚', min: 9, max: 10 },
  { code: '65', name: '新加坡', min: 8, max: 8 },
  { code: '81', name: '日本', min: 9, max: 11 },
  { code: '82', name: '韩国', min: 8, max: 11 },
];

const QUALITY_OPTIONS = [
  { id: 'auto', label: '自动' },
  { id: '1080p', label: '1080P' },
  { id: '720p', label: '720P' },
  { id: '540p', label: '540P' },
  { id: '360p', label: '360P' },
];

export default function AccountManagement({ active = true, onNavigate, accountSync, onSync, onInvalidateSync, appInfo }) {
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
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [prefs, setPrefs] = useState({ download_quality: 'auto', cache_next_episode: true });
  const [qrOpen, setQrOpen] = useState(false);
  const [qrTab, setQrTab] = useState('qr');
  const [qr, setQr] = useState(null);
  const [countdown, setCountdown] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [clearCache, setClearCache] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [regions, setRegions] = useState(DEFAULT_LOGIN_REGIONS);
  const [regionCode, setRegionCode] = useState(() => {
    try { return window.localStorage?.getItem(LOGIN_REGION_STORAGE_KEY) || '86'; } catch { return '86'; }
  });
  const [phone, setPhone] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [smsCooldown, setSmsCooldown] = useState(0);
  const [smsSending, setSmsSending] = useState(false);
  const [smsLoggingIn, setSmsLoggingIn] = useState(false);
  const [mfa, setMfa] = useState(null);
  const [mfaVerifying, setMfaVerifying] = useState(false);

  // 两个账号 modal 都接入统一焦点陷阱；关闭后焦点回到触发按钮。
  useDialogKeyboard(qrOpen, () => closeQrModal(), '.account-modal');
  useDialogKeyboard(logoutOpen, () => setLogoutOpen(false), '.account-modal');
  const request = useRef(0);
  const historyRequest = useRef(0);
  const favoritesRequest = useRef(0);
  const generation = useRef(0);
  const pollTimer = useRef(null);
  const smsCooldownTimer = useRef(null);
  const mfaPollTimer = useRef(null);
  const mfaGeneration = useRef(0);
  const requesting = useRef(false);
  const expiryHandled = useRef('');
  const autoRefreshRef = useRef(true);
  const qrOpenRef = useRef(false);
  const accountSyncRef = useRef(accountSync);
  useEffect(() => { accountSyncRef.current = accountSync; }, [accountSync]);

  const signedIn = !!account;
  const uid = account?.id ? `HG-${account.id}` : 'HG-未绑定';
  const avatarChar = String(account?.nickname || '红').trim().slice(0, 1) || '红';
  const platform = appInfo?.platform || window.electronAPI?.platform
    || (typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || '') ? 'darwin' : 'win32');
  const platformName = platform === 'darwin' ? 'macOS' : 'Windows';

  useEffect(() => { autoRefreshRef.current = autoRefresh; }, [autoRefresh]);
  useEffect(() => { qrOpenRef.current = qrOpen; }, [qrOpen]);

  useEffect(() => {
    window.electronAPI?.getSettings?.().then((value) => {
      if (!value) return;
      setPrefs({
        download_quality: QUALITY_OPTIONS.some(q => q.id === value.download_quality) ? value.download_quality : 'auto',
        cache_next_episode: value.cache_next_episode !== false,
      });
    }).catch(() => {});
  }, []);

  const loadFavorites = async (refresh = false) => {
    const version = ++favoritesRequest.current;
    setFavoritesLoading(true);
    try {
      const result = await window.electronAPI.getAccountFavorites?.({ refresh });
      if (version !== favoritesRequest.current) return undefined;
      if (!result?.success) throw new Error(result?.error || '官方收藏加载失败');
      setFavorites(result.signedIn ? result.results || [] : []);
      setLastSyncedAt(new Date());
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
      setLastSyncedAt(new Date());
      if (result.warning) setStatus(`已读取 APP 记录；${result.warning}`);
      return result;
    } catch (failure) {
      if (version === historyRequest.current) setError(failure.message || 'APP 观看记录加载失败，请重试');
      return undefined;
    } finally {
      if (version === historyRequest.current) setHistoryLoading(false);
    }
  };

  const load = async ({ force = false } = {}) => {
    const version = ++request.current;
    try {
      const result = await window.electronAPI.getAccountStatus?.();
      if (version !== request.current) return;
      if (!result?.success) throw new Error(result?.error || '账号状态读取失败');
      setAccount(result.account || null);
      setError(result.error || '');
      setLoading(false);
      if (result.signedIn) {
        const fresh = accountSyncRef.current;
        if (!force && fresh?.status === 'done' && hasFreshAccountCache(fresh)) {
          // 启动时已同步过且数据新鲜：直接复用，避免进入账号页再次拉取云端；
          // 同时作废可能仍在途的旧分页请求，避免旧结果回来覆盖刚复用的数据。
          historyRequest.current++;
          favoritesRequest.current++;
          setRows(fresh.history || []);
          setFavorites(fresh.favorites || []);
          setLastSyncedAt(fresh.lastSyncedAt ? new Date(fresh.lastSyncedAt) : null);
          setHistoryLoading(false);
          setFavoritesLoading(false);
        } else {
          await Promise.all([loadHistory(force), loadFavorites(force)]);
        }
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
      setBusy(false);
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

  const stopMfaPolling = () => {
    mfaGeneration.current++;
    clearTimeout(mfaPollTimer.current);
    mfaPollTimer.current = null;
    setMfaVerifying(false);
  };

  const startSmsCooldown = seconds => {
    clearInterval(smsCooldownTimer.current);
    const initial = Math.max(0, Math.round(Number(seconds) || 0));
    setSmsCooldown(initial);
    if (initial <= 0) return;
    smsCooldownTimer.current = setInterval(() => {
      setSmsCooldown(prev => {
        if (prev <= 1) {
          clearInterval(smsCooldownTimer.current);
          smsCooldownTimer.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const currentRegion = regions.find(item => item.code === regionCode) || DEFAULT_LOGIN_REGIONS[0];
  const phoneDigits = String(phone || '').replace(/[\s\-().]/g, '').replace(/^\+/, '');
  const phoneValid = currentRegion.code === '86'
    ? /^1\d{10}$/.test(phoneDigits)
    : /^\d+$/.test(phoneDigits) && phoneDigits.length >= (currentRegion.min || 5) && phoneDigits.length <= (currentRegion.max || 15);
  const codeValid = /^\d{4,8}$/.test(String(smsCode || '').trim());

  const handleRegionChange = nextCode => {
    setRegionCode(nextCode);
    try { window.localStorage?.setItem(LOGIN_REGION_STORAGE_KEY, nextCode); } catch {}
  };

  const sendSmsCode = async () => {
    if (!phoneValid || smsSending || smsCooldown > 0 || !window.electronAPI?.sendAccountSmsCode) return;
    setSmsSending(true);
    setError('');
    setStatus('正在发送短信验证码…');
    try {
      const result = await window.electronAPI.sendAccountSmsCode({ regionCode: currentRegion.code, phone: phoneDigits });
      if (result?.status === 'cancelled') { setStatus(''); return; }
      if (!result?.success) {
        if (result?.retryAfter > 0) startSmsCooldown(result.retryAfter);
        setStatus('');
        setError(result?.error || '发送验证码失败，可在手机红果 App 获取验证码后填回此处登录');
        return;
      }
      startSmsCooldown(result.retryAfter || 60);
      setStatus('短信验证码已发送，请查收并输入后点击登录。');
    } catch (failure) {
      setStatus('');
      setError(failure.message || '发送验证码失败，可在手机红果 App 获取验证码后填回此处登录');
    } finally {
      setSmsSending(false);
    }
  };

  const verifyMfaOnce = async (token, manual = false, failCount = 0) => {
    if (!window.electronAPI?.verifyAccountSmsMfa) return;
    clearTimeout(mfaPollTimer.current);
    mfaPollTimer.current = null;
    if (manual) setMfaVerifying(true);
    try {
      const result = await window.electronAPI.verifyAccountSmsMfa();
      if (token !== mfaGeneration.current) return;
      if (result?.status === 'cancelled') { stopMfaPolling(); return; }
      if (!result?.success) {
        if (manual) {
          setError(result?.error || '上行短信验证尚未通过，请稍后重试');
          mfaPollTimer.current = setTimeout(() => { void verifyMfaOnce(token, false, failCount); }, 3000);
          return;
        }
        if (failCount < 5) {
          const delay = Math.min(12000, 3000 + (failCount + 1) * 2000);
          mfaPollTimer.current = setTimeout(() => { void verifyMfaOnce(token, false, failCount + 1); }, delay);
        } else {
          setError('自动检测遇到网络波动，请稍后手动点击验证按钮重试');
        }
        return;
      }
      if (result.status === 'signed-in') {
        stopMfaPolling();
        setMfa(null);
        setSmsCode('');
        setPhone('');
        setQrOpen(false);
        setQrTab('qr');
        setAccount(result.account || null);
        setError('');
        setStatus(result.storageWarning || '登录成功，云端观看记录与收藏正在同步');
        loadHistory();
        loadFavorites();
        return;
      }
      if (result.status === 'expired') {
        stopMfaPolling();
        setMfa(null);
        setStatus('');
        setError('上行短信验证已过期，请重新登录。');
        return;
      }
      if (manual) setStatus('红果尚未确认短信，如已发送请稍等片刻系统会自动重试。');
      mfaPollTimer.current = setTimeout(() => { void verifyMfaOnce(token, false, 0); }, 3000);
    } catch (failure) {
      if (token !== mfaGeneration.current) return;
      if (manual) {
        setError(failure.message || '上行短信验证检查失败，请重试');
        mfaPollTimer.current = setTimeout(() => { void verifyMfaOnce(token, false, failCount); }, 4000);
      } else if (failCount < 5) {
        const delay = Math.min(12000, 4000 + (failCount + 1) * 2000);
        mfaPollTimer.current = setTimeout(() => { void verifyMfaOnce(token, false, failCount + 1); }, delay);
      } else {
        setError('自动检测遇到网络波动，请稍后手动点击验证按钮重试');
      }
    } finally {
      if (manual) setMfaVerifying(false);
    }
  };

  const submitSmsLogin = async event => {
    event?.preventDefault?.();
    if (!phoneValid || !codeValid || smsLoggingIn || !window.electronAPI?.loginAccountSms) return;
    stopMfaPolling();
    setSmsLoggingIn(true);
    setError('');
    setStatus('正在验证短信登录…');
    try {
      const result = await window.electronAPI.loginAccountSms({
        regionCode: currentRegion.code,
        phone: phoneDigits,
        code: smsCode.trim(),
      });
      if (!result?.success) {
        setStatus('');
        setError(result?.error || '手机号登录失败，请重试');
        return;
      }
      if (result.status === 'mfa_required' && result.verification) {
        const token = ++mfaGeneration.current;
        setMfa(result.verification);
        setStatus('请用本机手机号发送下方指定短信完成安全验证，发送后会自动检测。');
        mfaPollTimer.current = setTimeout(() => { void verifyMfaOnce(token, false, 0); }, 3000);
        return;
      }
      if (result.status === 'signed-in') {
        setSmsCode('');
        setPhone('');
        setMfa(null);
        setQrOpen(false);
        setQrTab('qr');
        setAccount(result.account || null);
        setStatus(result.storageWarning || '登录成功，云端观看记录与收藏正在同步');
        loadHistory();
        loadFavorites();
      }
    } catch (failure) {
      setStatus('');
      setError(failure.message || '手机号登录失败，请重试');
    } finally {
      setSmsLoggingIn(false);
    }
  };

  const switchQrTab = nextTab => {
    if (qrTab === nextTab) return;
    setError('');
    setStatus('');
    if (nextTab === 'qr') {
      stopMfaPolling();
      setMfa(null);
      void window.electronAPI.cancelAccountSmsLogin?.().catch(() => {});
      if (!qr) beginLogin();
    } else {
      generation.current++;
      clearTimeout(pollTimer.current);
      if (qr?.id) void window.electronAPI.cancelAccountLogin?.(qr.id).catch(() => {});
      setQr(null);
      setBusy(false);
      if (nextTab !== 'sms') {
        stopMfaPolling();
        setMfa(null);
        void window.electronAPI.cancelAccountSmsLogin?.().catch(() => {});
      }
    }
    setQrTab(nextTab);
  };

  const closeQrModal = () => {
    const id = qr?.id;
    setQrOpen(false);
    setQrTab('qr');
    setStatus('');
    setCountdown(0);
    stopMfaPolling();
    setMfa(null);
    void window.electronAPI.cancelAccountSmsLogin?.().catch(() => {});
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

  const alignDevices = async () => {
    if (busy) return;
    setBusy(true); setError(''); setStatus('');
    try {
      if (onSync) {
        const result = await onSync({ force: true });
        if (result?.status === 'error') { setError(result.error); return; }
        setRows(result?.history || []);
        setFavorites(result?.favorites || []);
        setLastSyncedAt(result?.lastSyncedAt ? new Date(result.lastSyncedAt) : new Date());
        setStatus('已与手机端对齐最新观看记录与收藏');
        return;
      }
      const [historyResult, favoritesResult] = await Promise.all([loadHistory(true), loadFavorites()]);
      if (historyResult && favoritesResult) {
        setStatus(historyResult.warning ? `已对齐；${historyResult.warning}` : '已与手机端对齐最新观看记录与收藏');
      }
    } finally { setBusy(false); }
  };

  const selectQuality = async (qualityId) => {
    const prev = prefs.download_quality;
    if (prev === qualityId) return;
    setPrefs(p => ({ ...p, download_quality: qualityId }));
    try {
      const result = await window.electronAPI.saveSettings?.({ download_quality: qualityId });
      if (!result?.success) throw new Error(result?.error || '画质偏好保存失败');
      const label = QUALITY_OPTIONS.find(q => q.id === qualityId)?.label || qualityId;
      setStatus(`默认分辨率已切换为：${label}`);
    } catch (failure) {
      setPrefs(p => ({ ...p, download_quality: prev }));
      setError(failure.message || '画质偏好保存失败，请重试');
    }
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
    return () => { request.current++; historyRequest.current++; favoritesRequest.current++; };
  }, [active]);

  // 启动同步在账号页打开期间完成/失败时，实时刷新数据与「同步中」状态；失败保留已有数据。
  useEffect(() => {
    if (!active || !accountSync) return;
    if (accountSync.status === 'done') {
      setRows(accountSync.history || []);
      setFavorites(accountSync.favorites || []);
      setLastSyncedAt(accountSync.lastSyncedAt ? new Date(accountSync.lastSyncedAt) : null);
      setHistoryLoading(false);
      setFavoritesLoading(false);
    } else if (accountSync.status === 'loading') {
      setHistoryLoading(true);
      setFavoritesLoading(true);
    } else if (accountSync.status === 'error') {
      setHistoryLoading(false);
      setFavoritesLoading(false);
      if (accountSync.error) setError(accountSync.error);
    }
  }, [active, accountSync?.status, accountSync?.lastSyncedAt, accountSync?.error]);

  useEffect(() => window.electronAPI?.onAccountUpdated?.(result => {
    if (!active) return;
    if (result?.error) setError(result.error);
    else {
      // 收藏/登录状态变化后让全局缓存失效，并强制刷新，避免读到旧收藏。
      onInvalidateSync?.();
      load({ force: true });
    }
    if (result?.signedIn) {
      setQrOpen(false);
      setQrTab('qr');
      setQr(null);
    }
  }), [active, onInvalidateSync]);

  useEffect(() => {
    window.electronAPI?.getAccountLoginRegions?.().then(res => {
      if (res?.success && Array.isArray(res.regions) && res.regions.length) setRegions(res.regions);
    }).catch(() => {});
    return () => {
      generation.current++;
      clearTimeout(pollTimer.current);
      clearInterval(smsCooldownTimer.current);
      mfaGeneration.current++;
      clearTimeout(mfaPollTimer.current);
    };
  }, []);

  const qrExpiresIn = qr?.expiresIn;
  const qrId = qr?.id;
  useEffect(() => {
    if (!qrOpen || !qrId) return undefined;
    setCountdown(Number(qrExpiresIn) || 120);
    const timer = setInterval(() => setCountdown(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [qrId, qrExpiresIn, qrOpen]);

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
  }, [qrOpen, logoutOpen, closeLogoutModal, closeQrModal]);

  if (loading) {
    return (
      <div className="stitch-page h-full flex items-center justify-center text-white/60">
        <p role="status" className="font-body-md">{t('正在读取红果账号…')}</p>
      </div>
    );
  }

  const totalCloudItems = rows.length + favorites.length;
  const historyRatio = totalCloudItems > 0 ? Math.round((rows.length / totalCloudItems) * 100) : 0;
  const syncTimeText = lastSyncedAt
    ? lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : t('待同步');

  return (
    <div className="account-page stitch-page relative h-full overflow-y-auto px-4 md:px-6 lg:px-7 pb-6 pt-2 w-full">
      <div className="max-w-7xl mx-auto flex flex-col gap-4 min-h-full">

        {/* 1. 观影身份横幅：暖黑哑光实体面 + 微金光晕 + 衬线昵称 */}
        <section className="account-hero-panel px-6 py-4 flex flex-wrap lg:flex-nowrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative shrink-0">
              <div className="w-13 h-13 rounded-[12px] bg-white/[0.08] border border-white/[0.16] flex items-center justify-center font-serif text-xl font-semibold text-[#f5f5f7]">
                {signedIn ? avatarChar : <User size={22} className="text-[rgba(245,245,247,0.62)]" />}
              </div>
              {signedIn && (
                <span className="w-2.5 h-2.5 rounded-full bg-[#34c759] border-2 border-[#141418] absolute -bottom-0.5 -right-0.5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="font-serif text-[20px] font-semibold text-[#f5f5f7] tracking-tight truncate m-0">
                  {signedIn ? account.nickname : t('访客模式 · 未登录')}
                </h1>
                {signedIn ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[rgba(52,199,89,0.12)] border border-[rgba(110,231,168,0.28)] text-[#6ee7a8] text-[11px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#34c759]" />
                    {t('红果 App 已实时连接')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-[rgba(255,255,255,0.09)] text-[rgba(245,245,247,0.62)] text-[11px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[rgba(245,245,247,0.40)]" />
                    {t('尚未连接红果 App')}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5 mt-1 text-xs text-[rgba(245,245,247,0.62)] flex-wrap">
                <span className="tabular-nums">{uid}</span>
                <span className="text-[#4A4030]">·</span>
                <span className="tabular-nums">{t(`上次云端对齐：${syncTimeText}`)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {signedIn ? (
              <>
                <button
                  type="button"
                  disabled={busy || historyLoading || favoritesLoading}
                  onClick={alignDevices}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#c41e27] hover:bg-[#d93840] text-white text-xs font-semibold transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={14} className={busy || historyLoading || favoritesLoading ? 'spin' : ''} />
                  <span>{t(busy || historyLoading || favoritesLoading ? '同步中…' : '立即同步')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={openQrModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-white/[0.04] hover:bg-white/[0.08] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs font-medium transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50"
                >
                  <span>{t('切换账号')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t('退出登录')}
                  title={t('安全登出')}
                  onClick={openLogoutModal}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] bg-transparent hover:bg-rose-500/12 text-[rgba(245,245,247,0.62)] hover:text-rose-300 text-xs font-medium transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50"
                >
                  <span>{t('退出')}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { window.electronAPI.openAccountWebLogin?.().catch(() => {}); }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-white/[0.04] hover:bg-white/[0.08] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs font-medium transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50"
                >
                  <Globe size={14} />
                  <span>{t('官网登录')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={openQrModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#c41e27] hover:bg-[#d93840] text-white text-xs font-semibold transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50"
                >
                  <span>{t('扫码登录')}</span>
                </button>
              </>
            )}
          </div>
        </section>

        {(status || error) && (
          <div className="flex items-center gap-2 flex-wrap">
            {status && (
              <p className="inline-flex items-center gap-1.5 m-0 px-3 py-1 rounded-[8px] bg-[rgba(52,199,89,0.12)] border border-[rgba(110,231,168,0.28)] text-[#6ee7a8] text-xs" role="status">
                <span className="w-1.5 h-1.5 rounded-full bg-[#34c759]" />
                {t(status)}
              </p>
            )}
            {error && (
              <div className="inline-flex items-center gap-2 flex-wrap" role="alert">
                <p className="inline-flex items-center gap-1.5 m-0 px-3 py-1 rounded-[8px] bg-rose-500/12 border border-rose-500/30 text-rose-300 text-xs">
                  <AlertCircle size={14} />
                  {t(error)}
                </p>
                <button
                  type="button"
                  className="px-2.5 py-1 rounded-[8px] bg-white/[0.06] hover:bg-white/[0.12] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs cursor-pointer"
                  onClick={() => { setError(''); setStatus(''); load({ force: true }); }}
                >
                  {t('重试')}
                </button>
              </div>
            )}
          </div>
        )}

        {/* 2. 主体双栏（去嵌套卡：实体面板 + 发丝线分隔列表） */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0">
          {/* 左栏 7 列：设备与同步范围 */}
          <div className="lg:col-span-7 flex flex-col gap-4 min-h-0">
            {/* 区块 A：已登录设备 */}
            <div className="account-panel overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-[rgba(255,255,255,0.09)]">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#f5f5f7] m-0">{t('已登录设备')}</h2>
                  <span className="text-xs text-white/60 font-medium tabular-nums">
                    {signedIn ? 2 : 1}
                  </span>
                </div>
                <span className="text-xs text-[rgba(245,245,247,0.46)]">{t('支持跨端断点续播与片单合并')}</span>
              </div>

              <div className="divide-y divide-[rgba(255,255,255,0.09)]">
                <div className="flex items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-[10px] bg-white/[0.06] border border-white/[0.12] flex items-center justify-center text-white/85 shrink-0">
                      <User size={17} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[#f5f5f7] truncate">{t('本机桌面端 · 红果短剧')}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[rgba(52,199,89,0.12)] text-[#6ee7a8] text-[11px] font-medium">{t('当前在线')}</span>
                      </div>
                      <p className="text-xs text-[rgba(245,245,247,0.46)] mt-0.5 truncate m-0">{t(`${platformName} · 本机安全凭据已锁定`)}</p>
                    </div>
                  </div>
                  <span className="text-xs text-[rgba(245,245,247,0.46)] shrink-0">{t('本机受保护')}</span>
                </div>

                {signedIn && (
                  <div className="flex items-center justify-between gap-3 px-5 py-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-[10px] bg-white/[0.04] border border-[rgba(255,255,255,0.09)] flex items-center justify-center text-[rgba(245,245,247,0.62)] shrink-0">
                        <Shield size={17} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-[#f5f5f7] truncate">{t('红果短剧移动 App')}</span>
                          <span className="text-[11px] text-[rgba(245,245,247,0.46)]">{t('手机端')}</span>
                        </div>
                        <p className="text-xs text-[rgba(245,245,247,0.46)] mt-0.5 truncate m-0 tabular-nums">
                          {t(`已授权同步 · ${rows.length} 部观看记录 / ${favorites.length} 部收藏`)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy || historyLoading || favoritesLoading}
                        onClick={alignDevices}
                        className="px-3 py-1.5 rounded-[8px] bg-white/[0.05] hover:bg-white/[0.1] border border-[rgba(255,255,255,0.09)] text-xs font-medium text-[#f5f5f7] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50"
                      >
                        {t('立即对齐')}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={t('刷新移动端授权')}
                        title={t('重新扫码授权')}
                        onClick={openQrModal}
                        className="p-1.5 rounded-[8px] hover:bg-white/[0.06] text-[rgba(245,245,247,0.46)] hover:text-[#f5f5f7] transition-[background-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer"
                      >
                        <RefreshCw size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 区块 B：移动端授权与同步范围（紧凑发丝线清单，零嵌套小框） */}
            <div className="rounded-[14px] bg-[#141418] border border-[rgba(255,255,255,0.09)] overflow-hidden flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[rgba(255,255,255,0.09)]">
                <div className="flex items-center gap-2.5">
                  <Shield size={16} className={signedIn ? 'text-[#6ee7a8]' : 'text-[rgba(245,245,247,0.46)]'} />
                  <h2 className="text-sm font-semibold text-[#f5f5f7] m-0">{t('移动端授权与同步范围')}</h2>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium ${signedIn ? 'text-[#6ee7a8]' : 'text-[rgba(245,245,247,0.46)]'}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${signedIn ? 'bg-[#34c759]' : 'bg-[rgba(245,245,247,0.40)]'}`} />
                    {t(signedIn ? '通道已授权' : '未连接')}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={openQrModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[8px] bg-white/[0.05] hover:bg-white/[0.1] border border-[rgba(255,255,255,0.09)] text-xs font-medium text-[#f5f5f7] transition-[background-color,transform] duration-150 active:scale-[0.97] shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={12} />
                    <span>{t(signedIn ? '重新扫码' : '扫码登录')}</span>
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[rgba(255,255,255,0.09)] flex-1 flex flex-col justify-center">
                {[
                  { icon: NavHistory, title: '观看进度续播', desc: signedIn ? `${rows.length} 部记录实时对齐` : '登录后自动同步观看断点' },
                  { icon: Bookmark, title: '云端收藏片单', desc: signedIn ? `${favorites.length} 部片单双向同步` : '登录后双向同步官方收藏夹' },
                  { icon: RefreshCw, title: '追更上新提醒', desc: signedIn ? '已与本地追剧片库联动' : '登录后自动检测更新集数' },
                ].map(({ icon: ScopeIcon, title, desc }) => (
                  <div key={title} className="flex items-center justify-between gap-4 px-5 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ScopeIcon size={16} className={signedIn ? 'text-white/75 shrink-0' : 'text-[rgba(245,245,247,0.40)] shrink-0'} />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#f5f5f7]">{t(title)}</div>
                        <div className="text-xs text-[rgba(245,245,247,0.46)] tabular-nums">{t(desc)}</div>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                      signedIn ? 'bg-white/[0.06] text-white/80' : 'bg-transparent text-white/40'
                    }`}>
                      {t(signedIn ? '已开启' : '待登录')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 右栏 5 列：云端片单资产 + 画质与播放偏好 */}
          <div className="lg:col-span-5 flex flex-col gap-4 min-h-0">
            {/* 区块 C：云端同步概览（衬线大数字 + 真实比例条，摒弃装饰假圆环） */}
            <div className="account-panel overflow-hidden flex flex-col justify-between">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[rgba(255,255,255,0.09)]">
                <h2 className="text-sm font-semibold text-[#f5f5f7] m-0">{t('云端同步概览')}</h2>
                <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${signedIn ? 'text-[#6ee7a8]' : 'text-[rgba(245,245,247,0.46)]'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${signedIn ? 'bg-[#34c759]' : 'bg-[rgba(245,245,247,0.40)]'}`} />
                  {t(signedIn ? '全通道已授权' : '登录后启用')}
                </span>
              </div>

              <div className="px-5 py-5 flex flex-col gap-4">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <div className="text-xs text-[rgba(245,245,247,0.46)]">{t('云端总剧目')}</div>
                    <div className="mt-1 font-serif text-4xl font-semibold text-[#f5f5f7] tabular-nums tracking-tight leading-none">
                      {signedIn ? totalCloudItems : '—'}
                      {signedIn && <span className="font-sans text-xs font-normal text-[rgba(245,245,247,0.62)] ml-1.5">{t('部')}</span>}
                    </div>
                  </div>
                  {signedIn && totalCloudItems > 0 && (
                    <span className="text-xs text-[rgba(245,245,247,0.62)] tabular-nums">
                      {t(`观看占比 ${historyRatio}%`)}
                    </span>
                  )}
                </div>

                {/* 真实占比进度线 */}
                <div className="w-full h-1.5 rounded-full bg-[rgba(255,255,255,0.09)] overflow-hidden flex">
                  <div
                    className="h-full bg-[#f5f5f7] transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    style={{ width: `${signedIn ? historyRatio : 0}%` }}
                  />
                  <div
                    className="h-full bg-white/25 transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    style={{ width: `${signedIn && totalCloudItems > 0 ? 100 - historyRatio : 0}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-[rgba(255,255,255,0.09)] border-t border-[rgba(255,255,255,0.09)]">
                <div className="py-3 px-3 text-center">
                  <div className="text-sm font-semibold text-[#f5f5f7] tabular-nums">
                    {signedIn ? rows.length : '—'} {signedIn && <span className="text-[11px] font-normal text-[rgba(245,245,247,0.46)]">{t('部')}</span>}
                  </div>
                  <div className="text-[11px] text-[rgba(245,245,247,0.46)] mt-0.5">{t('APP 观看记录')}</div>
                </div>
                <div className="py-3 px-3 text-center">
                  <div className="text-sm font-semibold text-[#f5f5f7] tabular-nums">
                    {signedIn ? favorites.length : '—'} {signedIn && <span className="text-[11px] font-normal text-[rgba(245,245,247,0.46)]">{t('部')}</span>}
                  </div>
                  <div className="text-[11px] text-[rgba(245,245,247,0.46)] mt-0.5">{t('官方收藏夹')}</div>
                </div>
                <div className="py-3 px-3 text-center">
                  <div className="text-sm font-semibold text-[#6ee7a8] tabular-nums">
                    {signedIn ? 2 : 1} <span className="text-[11px] font-normal text-[rgba(245,245,247,0.46)]">{t('台')}</span>
                  </div>
                  <div className="text-[11px] text-[rgba(245,245,247,0.46)] mt-0.5">{t('在线设备')}</div>
                </div>
              </div>
            </div>

            {/* 区块 D：画质与播放偏好 */}
            <div className="account-panel overflow-hidden flex flex-col justify-between flex-1">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[rgba(255,255,255,0.09)]">
                <h2 className="text-sm font-semibold text-[#f5f5f7] m-0">{t('画质与播放偏好')}</h2>
                <span className="text-[11px] text-[rgba(245,245,247,0.46)]">{t('更多选项见「设置」')}</span>
              </div>

              <div className="px-5 py-3 flex flex-col divide-y divide-[rgba(255,255,255,0.09)] flex-1 justify-center">
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="text-xs font-medium text-[#f5f5f7]">{t('默认分辨率')}</span>
                  <div className="ws-segment shrink-0">
                    {QUALITY_OPTIONS.map((opt) => {
                      const on = prefs.download_quality === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => selectQuality(opt.id)}
                          className={on ? 'is-active' : ''}
                        >
                          {t(opt.label)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="text-xs font-medium text-[#f5f5f7]">{t('缓存下一集 · 连播更顺滑')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.cache_next_episode}
                    aria-label={t('缓存下一集')}
                    onClick={toggleCacheNext}
                    className={`relative w-10 h-5 rounded-full transition-colors duration-150 shrink-0 cursor-pointer ${prefs.cache_next_episode ? 'bg-[#2f9e66]' : 'bg-[rgba(255,255,255,0.12)]'}`}
                  >
                    <span className={`block w-4 h-4 rounded-full bg-[#f5f5f7] shadow transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${prefs.cache_next_episode ? 'translate-x-5' : 'translate-x-0.5'}`} />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-[rgba(255,255,255,0.09)] text-xs">
                <div className="flex items-center gap-1.5 text-[rgba(245,245,247,0.62)]">
                  <Shield size={13} className="text-[#6ee7a8]" />
                  <span>{t('OS 安全凭据加密')}</span>
                </div>
                <span className="text-[rgba(245,245,247,0.46)]">{t(`${platformName} 原生流式引擎`)}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-[14px] bg-[#141418] border border-[rgba(255,255,255,0.09)] p-5 min-h-0">
          <AccountMessagesAndCreatorSection active={active} signedIn={signedIn} onNavigate={onNavigate} />
        </section>
      </div>

      {/* 扫码登录 / 切换账号弹窗 */}
      {qrOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-qr-title"
          onClick={(event) => { if (event.target === event.currentTarget) closeQrModal(); }}
        >
          <div className="account-modal relative w-full max-w-sm rounded-[24px] bg-[var(--surface-panel)] border border-white/[0.1] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.65)] flex flex-col items-center text-center gap-4 overflow-hidden" tabIndex={-1}>
            <div className="pointer-events-none absolute -top-16 inset-x-0 h-32 bg-gradient-to-b from-[var(--cinema-accent)]/15 to-transparent" aria-hidden="true" />
            <div className="w-full flex items-center justify-between relative z-10">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[var(--cinema-accent)]" />
                <h3 className="text-sm font-semibold text-white m-0" id="account-qr-title">{t('切换账号 / 扫码登录')}</h3>
              </div>
              <button
                type="button"
                className="p-1.5 rounded-full hover:bg-white/10 text-white/55 hover:text-white transition-colors cursor-pointer bg-transparent border-0"
                onClick={closeQrModal}
                aria-label={t('关闭弹窗')}
              >
                <X size={18} />
              </button>
            </div>

            <div className="w-full grid grid-cols-3 gap-1 bg-white/[0.04] p-1 rounded-full border border-white/[0.07] relative z-10">
              <button
                type="button"
                onClick={() => switchQrTab('qr')}
                className={`py-1.5 rounded-full text-center font-label-sm text-label-sm transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer border-0 ${qrTab === 'qr' ? 'bg-[var(--cinema-accent)] text-[var(--action-on-primary)] font-semibold shadow-md' : 'bg-transparent text-white/65 hover:text-[var(--text-primary)] hover:bg-white/[0.05]'}`}
              >
                {t('扫码登录')}
              </button>
              <button
                type="button"
                onClick={() => switchQrTab('sms')}
                className={`py-1.5 rounded-full text-center font-label-sm text-label-sm transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer border-0 ${qrTab === 'sms' ? 'bg-[var(--cinema-accent)] text-[var(--action-on-primary)] font-semibold shadow-md' : 'bg-transparent text-white/65 hover:text-[var(--text-primary)] hover:bg-white/[0.05]'}`}
              >
                {t('手机号')}
              </button>
              <button
                type="button"
                onClick={() => switchQrTab('web')}
                className={`py-1.5 rounded-full text-center font-label-sm text-label-sm transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer border-0 ${qrTab === 'web' ? 'bg-[var(--cinema-accent)] text-[var(--action-on-primary)] font-semibold shadow-md' : 'bg-transparent text-white/65 hover:text-[var(--text-primary)] hover:bg-white/[0.05]'}`}
              >
                {t('官网登录')}
              </button>
            </div>

            {qrTab === 'qr' ? (
              <div className="w-full flex flex-col items-center gap-3 relative z-10">
                <div
                  className="relative p-3.5 rounded-[20px] bg-[#fff] shadow-inner cursor-pointer group"
                  onClick={() => beginLogin()}
                  title={t('点击刷新二维码')}
                  role="button"
                  aria-label={t('刷新二维码')}
                  tabIndex={0}
                  onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); beginLogin(); } }}
                >
                  <div className="w-40 h-40 flex items-center justify-center">
                    {qr?.image ? (
                      <img src={qr.image} alt={t('红果登录二维码')} className="w-full h-full object-contain" draggable="false" />
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 text-zinc-600">
                        <RefreshCw size={24} className={busy ? 'spin' : ''} />
                        <span className="text-xs">{t(busy ? '正在获取二维码…' : '点击获取二维码')}</span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-center gap-1 text-center">
                  {qr ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-300 text-[11px] font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      {countdown > 0 ? t(`等待手机端扫码确认 · ${countdown}s`) : t('二维码已失效')}
                    </span>
                  ) : null}
                  <p className="text-xs text-white/80 font-medium mt-1 m-0">{t('打开手机端「红果短剧 App」扫一扫')}</p>
                  <p className="text-[11px] text-[rgba(245,245,247,0.62)] m-0">{t('确认后将安全切换账号或刷新移动端会话令牌')}</p>
                </div>
              </div>
            ) : qrTab === 'sms' ? (
              <form className="w-full flex flex-col gap-3 relative z-10 text-left" onSubmit={submitSmsLogin}>
                <div className="flex gap-2">
                  <select
                    aria-label={t('国家或地区区号')}
                    value={currentRegion.code}
                    onChange={event => handleRegionChange(event.target.value)}
                    className="w-28 shrink-0 px-2.5 py-2 rounded-[10px] bg-[#0b0b0d] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs outline-none focus:border-[#f5323b]"
                  >
                    {regions.map(r => (
                      <option key={r.code} value={r.code}>{`${r.name} +${r.code}`}</option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    inputMode="numeric"
                    aria-label={t('手机号')}
                    placeholder={t(currentRegion.code === '86' ? '11 位手机号' : '输入手机号')}
                    value={phone}
                    onChange={event => setPhone(event.target.value)}
                    className="flex-1 min-w-0 px-3 py-2 rounded-[10px] bg-[#0b0b0d] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs outline-none focus:border-[#f5323b] placeholder:text-[rgba(245,245,247,0.40)]"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={t('短信验证码')}
                    placeholder={t('短信验证码')}
                    value={smsCode}
                    onChange={event => setSmsCode(event.target.value)}
                    className="flex-1 min-w-0 px-3 py-2 rounded-[10px] bg-[#0b0b0d] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs outline-none focus:border-[#f5323b] placeholder:text-[rgba(245,245,247,0.40)]"
                  />
                  <button
                    type="button"
                    disabled={!phoneValid || smsSending || smsCooldown > 0}
                    onClick={sendSmsCode}
                    className="shrink-0 px-3 py-2 rounded-[10px] bg-white/[0.06] hover:bg-white/[0.12] border border-[rgba(255,255,255,0.09)] text-[#f5f5f7] text-xs font-medium cursor-pointer disabled:opacity-45"
                  >
                    {smsCooldown > 0 ? `${smsCooldown}s` : t(smsSending ? '发送中…' : '获取验证码')}
                  </button>
                </div>
                {mfa && (
                  <div className="p-3 rounded-[10px] bg-[#d80812]/[0.1] border border-[#f5323b]/35 text-[11px] text-[#f5f5f7] flex flex-col gap-1.5">
                    <span className="font-semibold text-[#f5323b]">{t('需要发送上行短信确认身份')}</span>
                    <span>{t(`发送内容「${mfa.content}」至 ${mfa.destination}`)}</span>
                    <button
                      type="button"
                      disabled={mfaVerifying}
                      onClick={() => void verifyMfaOnce(mfaGeneration.current, true, 0)}
                      className="self-start px-3 py-1 rounded-md bg-[#d80812] text-white font-semibold cursor-pointer border-0 disabled:opacity-50"
                    >
                      {t(mfaVerifying ? '检测中…' : '我已发送，立即验证')}
                    </button>
                  </div>
                )}
                {error && <p className="text-xs text-rose-400 m-0">{error}</p>}
                {!error && status && <p className="text-xs text-[#f5323b] m-0">{status}</p>}
                <button
                  type="submit"
                  disabled={!phoneValid || !codeValid || smsLoggingIn}
                  className="w-full py-2.5 rounded-full bg-[#d80812] hover:bg-[#f5323b] text-white text-xs font-semibold transition-colors cursor-pointer border-0 disabled:opacity-45"
                >
                  {t(smsLoggingIn ? '登录中…' : '验证码登录')}
                </button>
              </form>
            ) : (
              <div className="w-full flex flex-col items-center justify-center gap-3.5 p-5 bg-white/[0.02] rounded-2xl border border-white/[0.06] relative z-10 text-center">
                <span className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-[var(--cinema-accent-text)]">
                  <Globe size={22} />
                </span>
                <div className="flex flex-col gap-1">
                  <strong className="text-sm text-white">{t('通过红果官网验证登录')}</strong>
                  <p className="text-xs text-white/60 leading-relaxed m-0">
                    {t('将打开官方登录窗口，可使用手机号或验证码完成验证。')}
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
                  className="px-5 py-2 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-[var(--action-on-primary)] text-xs font-semibold transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer border-0"
                >
                  {t('打开官网登录页')}
                </button>
              </div>
            )}

            {error && (
              <div className="w-full px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs relative z-10" role="alert">
                {t(error)}
              </div>
            )}

            <div className="w-full flex items-center justify-between gap-2 text-[11px] text-white/55 relative z-10">
              {qrTab === 'qr' ? (
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoRefresh}
                    onChange={(event) => setAutoRefresh(event.target.checked)}
                    className="w-3.5 h-3.5 accent-[var(--cinema-accent)] cursor-pointer"
                  />
                  <span>{t('自动刷新二维码')}</span>
                </label>
              ) : (
                <span>{t('请在官网窗口内完成验证')}</span>
              )}
              <span>{t('端到端加密传输')}</span>
            </div>

            <div className="w-full flex items-center gap-2.5 pt-1 relative z-10">
              <button
                type="button"
                onClick={closeQrModal}
                className="flex-1 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-white/80 transition-colors cursor-pointer"
              >
                {t('取消')}
              </button>
              {qrTab === 'qr' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => beginLogin()}
                  className="flex-1 py-2 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-xs font-semibold text-[var(--action-on-primary)] shadow-[0_6px_20px_var(--cinema-accent-glow)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {t('刷新二维码')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 安全退出登录确认弹窗 */}
      {logoutOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-logout-title"
          onClick={(event) => { if (event.target === event.currentTarget) closeLogoutModal(); }}
        >
          <div className="account-modal relative w-full max-w-sm rounded-[24px] bg-[var(--surface-panel)] border border-white/[0.1] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.65)] flex flex-col gap-4 overflow-hidden" tabIndex={-1}>
            <div className="pointer-events-none absolute -top-16 inset-x-0 h-28 bg-gradient-to-b from-rose-500/12 to-transparent" aria-hidden="true" />
            <div className="flex items-start gap-3.5 relative z-10">
              <div className="w-10 h-10 rounded-[14px] bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 shrink-0">
                <AlertCircle size={20} />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white m-0" id="account-logout-title">{t('确认退出当前账号？')}</h3>
                <p className="text-xs text-white/55 mt-1 leading-relaxed m-0">
                  {t(`退出后将断开本机桌面端与「${account?.nickname || '当前账号'}」的同步连接，云端 ${rows.length} 部观看记录与 ${favorites.length} 部官方收藏夹均会安全保留。`)}
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-[12px] bg-black/30 border border-white/[0.06] cursor-pointer select-none relative z-10">
              <input
                type="checkbox"
                checked={clearCache}
                onChange={(event) => setClearCache(event.target.checked)}
                className="w-4 h-4 accent-[var(--cinema-accent)] cursor-pointer"
              />
              <span className="text-xs text-white/75">{t('同时清除本地播放缓存记录')}</span>
            </label>

            <div className="w-full flex items-center gap-2.5 pt-1 relative z-10">
              <button
                type="button"
                disabled={logoutBusy}
                onClick={closeLogoutModal}
                className="flex-1 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-white/85 transition-colors cursor-pointer disabled:opacity-50"
              >
                {t('取消')}
              </button>
              <button
                type="button"
                disabled={logoutBusy}
                onClick={logout}
                className="flex-1 py-2 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-xs font-semibold text-[var(--action-on-primary)] shadow-[0_6px_20px_var(--cinema-accent-glow)] transition-colors cursor-pointer disabled:opacity-60"
              >
                {t(logoutBusy ? '正在退出…' : '确认安全退出')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
