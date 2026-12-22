import { t, useLanguage } from '../i18n';
import React, { useState, useEffect, useRef } from 'react';
import { useDanmakuSource, writeDanmakuSource } from './danmakuSource.mjs';
import useDialogKeyboard from './useDialogKeyboard';
import './Settings.css';
import AppearanceSettings from './AppearanceSettings';
import ShortcutSettings from './ShortcutSettings';
import StealthWakeRegion from './StealthWakeRegion.jsx';
import DesktopUxSettings from './DesktopUxSettings';
import TasteAndLibrarySection from './TasteAndLibrarySection';
import CustomSources from './CustomSources';
import SourcePackSettings from './SourcePackSettings';
import BuiltinSources from './BuiltinSources';
import AnnouncementSettings from './AnnouncementSettings';
import PrivacyDiagnosticsSection from './PrivacyDiagnosticsSection';
import { Settings, Check, Globe, X, RefreshCw, AlertCircle, Search, Sparkles, Film, Download, Activity, Clock } from './icons';

const BACKDROP_KEY = 'hg_window_backdrop_v1';
const MICA_ALPHA_KEY = 'hg_mica_alpha_v1';
const BACKDROP_OPTIONS = [
  { id: 'none', label: '纯色', desc: '纯暖黑实体底板' },
  { id: 'mica', label: 'Mica', desc: 'Win11 标准云母' },
  { id: 'mica-alt', label: 'Mica Alt', desc: 'Win11 深色云母（推荐）' },
];

const SETTINGS_NAV = [
  { id: 'appearance', label: '外观与材质', desc: '界面缩放、窗口材质与透光度。', keywords: '外观 材质 mica alt 透明 缩放 主题', Icon: Sparkles },
  { id: 'playback', label: '播放与弹幕', desc: '画中画、连播缓存、兼容解码与弹幕。', keywords: '播放 画中画 小窗 缓存 兼容 预转码 关灯 自动清理 弹幕 来源', Icon: Film },
  { id: 'search', label: '搜索与追剧', desc: '红果 App 搜索优先、口味标签与新集提醒。', keywords: '搜索 口味 偏好 屏蔽 追剧 新集 通知 新一季', Icon: Search },
  { id: 'network', label: '网络与代理', desc: '代理模式、内置与自定义数据源。', keywords: '网络 代理 端口 clash v2ray 来源 订阅 自定义', Icon: Globe },
  { id: 'storage', label: '缓存与存储', desc: '缓存占用、分项清理与配置文件位置。', keywords: '缓存 存储 清理 目录 配置 路径', Icon: Download },
  { id: 'system', label: '系统与诊断', desc: '快捷键、托盘、更新检测与隐私诊断。', keywords: '快捷键 托盘 穿透 小窗 更新 公告 隐私 诊断', Icon: Activity },
];

const DEFAULT_COMPARE_ITEMS = [
  { key: 'cache_next_episode', label: '缓存后续 2 集', group: '播放与弹幕', def: true, fmt: (v) => (v !== false ? '开' : '关') },
  { key: 'compat_mode', label: '自动兼容模式', group: '播放与弹幕', def: true, fmt: (v) => (v !== false ? '开' : '关') },
  { key: 'background_compat_transcode', label: '后台预转码下一集', group: '播放与弹幕', def: false, fmt: (v) => (v === true ? '开' : '关') },
  { key: 'lights_off_mode', label: '播放页关灯模式', group: '播放与弹幕', def: false, fmt: (v) => (v === true ? '开' : '关') },
  { key: 'auto_delete_watched', label: '看完自动清理', group: '播放与弹幕', def: false, fmt: (v) => (v === true ? '开' : '关') },
  { key: 'show_danmaku_controls', label: '显示弹幕按钮', group: '播放与弹幕', def: true, fmt: (v) => (v !== false ? '开' : '关') },
  { key: 'search_app_enabled', label: '优先使用红果 App 搜索', group: '搜索与追剧', def: false, fmt: (v) => (v === true ? '开' : '关') },
  { key: 'watch_updates_enabled', label: '自动检查新集', group: '搜索与追剧', def: true, fmt: (v) => (v !== false ? '开' : '关') },
  { key: 'watch_sequels_enabled', label: '查找疑似新一季', group: '搜索与追剧', def: true, fmt: (v) => (v !== false ? '开' : '关') },
  { key: 'watch_notifications_enabled', label: '发送系统通知', group: '搜索与追剧', def: false, fmt: (v) => (v === true ? '开' : '关') },
  { key: 'tray_enabled', label: '关闭窗口最小化到系统托盘', group: '系统与诊断', def: false, fmt: (v) => (v === true ? '开' : '关') },
  { key: 'app_updates_enabled', label: '自动检测更新', group: '系统与诊断', def: true, fmt: (v) => (v !== false ? '开' : '关') },
  { key: 'mouse_passthrough_key', label: '鼠标穿透全局快捷键', group: '系统与诊断', def: 'CommandOrControl+Shift+T', fmt: (v) => String(v || 'CommandOrControl+Shift+T') },
];

function applyMicaAlpha(alpha) {
  const clamped = Math.min(0.96, Math.max(0.35, Number(alpha) || 0.68));
  document.documentElement.style.setProperty('--mica-alpha', clamped.toFixed(2));
  document.documentElement.style.setProperty('--mica-rail-alpha', Math.min(0.9, clamped * 0.92).toFixed(2));
  return clamped;
}

function WindowMaterialCard() {
  const [supported, setSupported] = useState(() => Boolean(document.documentElement.dataset.backdrop));
  const [mode, setMode] = useState(() => {
    try {
      const saved = localStorage.getItem(BACKDROP_KEY);
      if (saved === 'none' || saved === 'mica' || saved === 'mica-alt') return saved;
    } catch {}
    return document.documentElement.dataset.backdrop || 'mica-alt';
  });
  const [alpha, setAlpha] = useState(() => {
    try {
      const n = Number(localStorage.getItem(MICA_ALPHA_KEY));
      if (Number.isFinite(n) && n >= 0.35 && n <= 0.96) return n;
    } catch {}
    return 0.68;
  });
  const [msg, setMsg] = useState('');

  useEffect(() => {
    applyMicaAlpha(alpha);
    try { localStorage.setItem(MICA_ALPHA_KEY, String(alpha)); } catch {}
  }, [alpha]);

  useEffect(() => {
    if (!window.electronAPI?.setWindowBackdrop) return;
    window.electronAPI.setWindowBackdrop(mode).then((res) => {
      if (res?.supported === false) {
        setSupported(false);
        return;
      }
      setSupported(true);
      document.documentElement.dataset.backdrop = res?.mode || mode;
    }).catch(() => {});
  }, []);

  const chooseMode = async (next) => {
    setMode(next);
    setMsg('');
    try { localStorage.setItem(BACKDROP_KEY, next); } catch {}
    document.documentElement.dataset.backdrop = next;
    try {
      const res = await window.electronAPI?.setWindowBackdrop?.(next);
      if (res?.supported === false) {
        setSupported(false);
        setMsg('当前系统不支持 Mica 材质，已保持纯暖黑底板');
      } else if (res?.success === false) {
        setMsg(res.error || '切换材质失败');
      }
    } catch {
      setMsg('当前环境不支持动态切换窗口材质');
    }
  };

  const transPct = Math.round(((1 - alpha) / 0.65) * 100);

  return (
    <section className="settings-card" aria-label={t('窗口材质')}>
      <div className="settings-group">
        <div className="settings-row-head">
          <span className="settings-label">{t('窗口效果')}</span>
          <span className="settings-hint">{supported ? t('点击立即生效，播放页始终保持纯暖黑沉浸') : t('仅 Windows 11 Build 22523+ 支持 Mica 材质')}</span>
        </div>
        <div className="backdrop-grid" role="radiogroup" aria-label={t('窗口材质选择')}>
          {BACKDROP_OPTIONS.map((opt) => {
            const activeOpt = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={activeOpt}
                className={`backdrop-card${activeOpt ? ' is-active' : ''}`}
                onClick={() => chooseMode(opt.id)}
              >
                <span className={`backdrop-thumb is-${opt.id}`} aria-hidden="true">
                  <span className="backdrop-thumb-rail" />
                  <span className="backdrop-thumb-body" />
                </span>
                <span className="backdrop-card-title">{t(opt.label)}</span>
                <span className="backdrop-card-desc">{t(opt.desc)}</span>
                {activeOpt && <span className="backdrop-card-check" aria-hidden="true"><Check size={12} /></span>}
              </button>
            );
          })}
        </div>
        {mode !== 'none' && (
          <div className="backdrop-alpha-row">
            <span className="backdrop-alpha-label">{t('底板透光度')}</span>
            <span className="backdrop-alpha-end">{t('实色')}</span>
            <input
              type="range"
              className="backdrop-alpha-slider"
              min="0.35"
              max="0.96"
              step="0.01"
              value={alpha}
              aria-label={t('底板透光度')}
              onChange={(e) => setAlpha(Number(e.target.value))}
            />
            <span className="backdrop-alpha-end">{t('通透')}</span>
            <span className="backdrop-alpha-val tabular-nums">{Math.max(0, Math.min(100, transPct))}%</span>
          </div>
        )}
        {msg && <p className="settings-hint" role="status">{t(msg)}</p>}
      </div>
    </section>
  );
}


const PROXY_MODES = [
  { value: 'system', label: '跟随系统', desc: '接口与播放读取启动环境代理；发现页等浏览器请求使用系统代理' },
  { value: 'custom', label: '手动指定', desc: '填写 HTTP/HTTPS 代理地址与端口，忽略环境变量中的绕过规则（NO_PROXY）' },
  { value: 'direct', label: '强制直连', desc: '忽略一切代理，直接连接' },
];

// 常见代理软件默认端口，方便一键填入
const PORT_PRESETS = [
  { label: 'Clash / Mihomo', port: 7890 },
  { label: 'V2rayN', port: 10809 },
  { label: 'Shadowsocks', port: 1080 },
  { label: 'Burp / 抓包', port: 8080 },
];

/** 已保存设置 -> 当前生效的代理描述 */
function describeProxy(settings) {
  if (!settings || settings.proxy_enabled !== true) {
    return { on: false, text: '未启用（所有请求直连）' };
  }
  const mode = settings.proxy_mode || 'system';
  if (mode === 'direct') {
    return { on: false, text: '已开启但模式为「强制直连」' };
  }
  if (mode === 'custom') {
    const host = (settings.proxy_host || '').trim();
    const port = (settings.proxy_port || '').toString().trim();
    if (!host) return { on: false, text: '已开启，但未填写代理地址' };
    return { on: true, text: `${host}${port ? ':' + port : ''}` };
  }
  return { on: true, text: '接口/下载跟随启动环境，浏览器跟随系统' };
}

function formatCacheSize(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value;
  let index = -1;
  do { size /= 1024; index += 1; } while (size >= 1024 && index < units.length - 1);
  return `${size >= 10 ? Math.round(size) : size.toFixed(1)} ${units[index]}`;
}

function CacheSettingsSection({ active = true }) {
  const [usage, setUsage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const usageRequest = useRef(0);

  const loadUsage = async () => {
    if (typeof window.electronAPI?.getCacheUsage !== 'function') return;
    const version = ++usageRequest.current;
    setLoading(true);
    try {
      const result = await window.electronAPI.getCacheUsage();
      if (version !== usageRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '读取缓存占用失败');
      setUsage(result);
      setError('');
    } catch (failure) {
      if (version === usageRequest.current) setError(failure?.message || '读取缓存占用失败');
    } finally {
      if (version === usageRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!active) return undefined;
    setNotice('');
    setError('');
    loadUsage();
    return () => { usageRequest.current += 1; };
  }, [active]);

  const clear = async (category, label) => {
    if (clearing) return;
    const version = ++usageRequest.current;
    setClearing(category);
    setNotice('');
    setError('');
    try {
      const result = await window.electronAPI.clearCache?.(category);
      if (version !== usageRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '清理缓存失败');
      setLoading(false);
      setUsage(result);
      setNotice(`已清理${label}（释放 ${formatCacheSize(result.freed || 0)}）`);
    } catch (failure) {
      if (version === usageRequest.current) {
        setError(failure?.message || '清理缓存失败，请稍后重试');
        void loadUsage();
      }
    } finally {
      setClearing('');
    }
  };

  if (window.electronAPI?.platform === 'android') return null;
  const rows = [
    { key: 'media', label: '视频播放缓存', desc: '已缓冲与预加载的剧集临时文件；清理会中断当前正在播放的缓冲', bytes: usage?.media?.bytes || 0 },
    { key: 'compat', label: '转码缓存', desc: '兼容模式转出的 H.264 视频；清理后需要时会重新转码', bytes: usage?.compat?.bytes || 0 },
    { key: 'http', label: '图片与网络缓存', desc: '封面图片与页面请求缓存；清理后自动重新加载', bytes: usage?.http?.bytes || 0 },
  ];
  return (
    <section className="settings-card" aria-label={t('缓存管理')}>
      <div className="settings-group">
        <span className="settings-label">{t('缓存管理')}</span>
        <p className="settings-hint">{t('缓存只包含临时播放、转码与图片文件，清理不会移除登录状态、收藏与观看记录。')}</p>
        <p className="settings-hint" role="status">{t('当前缓存占用：{0}', [loading && !usage ? '…' : formatCacheSize(usage?.total || 0)])}</p>
        <div className="settings-cache-list">
          {rows.map(row => (
            <div className="settings-cache-row" key={row.key}>
              <div className="settings-cache-meta">
                <span className="settings-cache-name">{t(row.label)}</span>
                <span className="settings-cache-desc">{t(row.desc)}</span>
              </div>
              <span className="settings-cache-size">{formatCacheSize(row.bytes)}</span>
              <button type="button" className="btn btn-outline btn-sm"
                disabled={Boolean(clearing) || row.bytes <= 0}
                onClick={() => clear(row.key, row.label)}>
                {clearing === row.key ? t('清理中…') : t('清理')}
              </button>
            </div>
          ))}
        </div>
        <div className="settings-cache-footer">
          <button type="button" className="btn btn-outline btn-sm"
            disabled={Boolean(clearing) || !(usage?.total > 0)}
            onClick={() => clear('all', '全部缓存')}>
            {clearing === 'all' ? t('清理中…') : t('清理全部缓存')}
          </button>
          <button type="button" className="btn btn-outline btn-sm"
            disabled={loading || Boolean(clearing)} onClick={loadUsage}>
            <RefreshCw size={13} />{t('刷新占用')}
          </button>
        </div>
        {notice && <p className="settings-hint" role="status">{notice}</p>}
        {error && <p className="appearance-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}

function SettingsPage({ active = true, preview = false, appInfo = null, wakeRegionFocus = 0 }) {
  useLanguage();
  const danmakuSource = useDanmakuSource();
  const [settings, setSettings] = useState(null);
  const [saved, setSaved] = useState(false);
  const [proxyOpen, setProxyOpen] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(null);
  const [testResult, setTestResult] = useState(null);
  const [testing, setTesting] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pictureModeSaving, setPictureModeSaving] = useState(false);
  const [pictureModeNotice, setPictureModeNotice] = useState('');
  const [pictureModeError, setPictureModeError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [activeNav, setActiveNav] = useState('appearance');
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef(null);
  const testVersion = useRef(0);
  const savingRef = useRef(false);
  const refreshVersion = useRef(0);
  const pictureModeRequest = useRef({ pending: false, version: 0 });
  const editedKeys = useRef(new Set());
  const savedTimer = useRef(null);

  const withSettingsDefaults = value => ({ download_quality: 'auto', picture_in_picture_mode: 'custom', ...value });

  const loadSettings = async () => {
    const version = ++refreshVersion.current;
    setLoadError('');
    try {
      const fresh = withSettingsDefaults(await window.electronAPI?.getSettings?.() ?? Promise.resolve({}));
      if (version === refreshVersion.current) setSettings(fresh);
    } catch (error) {
      if (version === refreshVersion.current) setLoadError(error.message || '设置加载失败，请重试');
    }
  };

  // 重新进入设置页时同步播放器里刚改过的共享选项；保留用户未保存的字段。
  const refreshSettings = async () => {
    if (savingRef.current) return;
    const version = ++refreshVersion.current;
    const modeVersion = pictureModeRequest.current.version;
    try {
      const fresh = withSettingsDefaults(await window.electronAPI?.getSettings?.() ?? Promise.resolve({}));
      if (version !== refreshVersion.current || savingRef.current) return;
      setSettings(prev => {
        if (!prev) return fresh;
        const merged = { ...fresh };
        for (const key of editedKeys.current) {
          if (Object.hasOwn(prev, key)) merged[key] = prev[key];
        }
        if (pictureModeRequest.current.pending || modeVersion !== pictureModeRequest.current.version) {
          merged.picture_in_picture_mode = prev.picture_in_picture_mode;
        }
        return merged;
      });
      setLoadError('');
    } catch (error) {
      if (version === refreshVersion.current) setLoadError(error.message || '设置加载失败，请重试');
    }
  };

  useEffect(() => () => { testVersion.current++; clearTimeout(savedTimer.current); }, []);

  useEffect(() => {
    if (!active) {
      testVersion.current++;
      setTesting(false);
      setTestResult(null);
      return;
    }
    void refreshSettings();
  }, [active]);

  const update = (key, value) => {
    editedKeys.current.add(key);
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    setDirty(true);
    setSaveError('');
  };

  const changePictureInPictureMode = async (event) => {
    const mode = event.target.value;
    const request = pictureModeRequest.current;
    if (!['native', 'custom'].includes(mode) || request.pending) return;
    request.pending = true;
    request.version++;
    const previous = settings.picture_in_picture_mode === 'native' ? 'native' : 'custom';
    setSettings(prev => ({ ...prev, picture_in_picture_mode: mode }));
    setPictureModeSaving(true);
    setPictureModeNotice('');
    setPictureModeError('');
    try {
      const result = await window.electronAPI.saveSettings({ picture_in_picture_mode: mode });
      if (!result?.success) throw new Error(result?.error || '画中画小窗设置保存失败，请重试');
      setPictureModeNotice('已自动保存，下次开启悬浮窗时生效');
    } catch (error) {
      setSettings(prev => ({ ...prev, picture_in_picture_mode: previous }));
      setPictureModeError(error.message || '画中画小窗设置保存失败，请重试');
    } finally {
      request.pending = false;
      request.version++;
      setPictureModeSaving(false);
    }
  };

  const persist = async (next, isProxy = false) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaved(false);
    setSaveError('');
    try {
      // Submit only edited fields; the main process merges newer playback options.
      const editable = ['root', 'name_format', 'download_quality', 'download_metadata', 'cache_next_episode', 'compat_mode', 'background_compat_transcode', 'lights_off_mode', 'tray_enabled', 'mouse_passthrough_key', 'taste_prefer_tags', 'taste_block_tags', 'auto_delete_watched', 'show_danmaku_controls', 'max_concurrent', 'proxy_enabled', 'proxy_mode', 'proxy_host', 'proxy_port', 'proxy_username', 'proxy_password', 'watch_updates_enabled', 'watch_sequels_enabled', 'watch_notifications_enabled', 'search_app_enabled', 'app_updates_enabled'];
      const submitted = {};
      for (const key of editable) {
        if (!Object.hasOwn(next, key)) continue;
        if (isProxy ? key.startsWith('proxy_') : editedKeys.current.has(key)) submitted[key] = next[key];
      }
      if (isProxy) submitted.clear_proxy_password = next.clear_proxy_password === true && !String(next.proxy_password || '');
      const res = await window.electronAPI.saveSettings(submitted);
      if (!res?.success) throw new Error(res?.error || '设置未保存，请重试');
      refreshVersion.current++;
      if (isProxy) closeProxy();
      let saved;
      try {
        saved = withSettingsDefaults(await window.electronAPI?.getSettings?.() ?? Promise.resolve({}));
      } catch {
        // 保存已经成功；回读失败时用本地值回填，避免误报“保存失败”并丢失成功状态。
        saved = withSettingsDefaults({ ...(settings || {}), ...submitted });
      }
      if (isProxy) {
        for (const key of [...editedKeys.current]) if (key.startsWith('proxy_')) editedKeys.current.delete(key);
        setSettings(prev => {
          const merged = { ...saved };
          if (prev) {
            for (const key of editedKeys.current) if (Object.hasOwn(prev, key)) merged[key] = prev[key];
          }
          return merged;
        });
        setDirty(editedKeys.current.size > 0);
      } else {
        setSettings(saved);
        editedKeys.current.clear();
        setDirty(false);
      }
      window.dispatchEvent(new CustomEvent('hongguo-playback-settings', { detail: saved }));
      setSaved(true);
      clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      setSaveError(error.message || '设置保存失败，请重试');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const save = () => persist(settings);

  const closeProxy = () => {
    testVersion.current++;
    setTesting(false);
    setProxyOpen(false);
    setProxyDraft(null);
    setTestResult(null);
  };

  // ===== 代理弹窗 =====
  const openProxyModal = () => {
    testVersion.current++;
    setProxyDraft({
      proxy_enabled: settings.proxy_enabled === true,
      proxy_mode: settings.proxy_mode || 'system',
      proxy_host: settings.proxy_host || '127.0.0.1',
      proxy_port: settings.proxy_port || 7890,
      proxy_username: settings.proxy_username || '',
      proxy_password: '',
      clear_proxy_password: false,
    });
    setTestResult(null);
    setSaveError('');
    setProxyOpen(true);
  };

  const patchDraft = (key, value) => {
    testVersion.current++;
    setProxyDraft((prev) => ({ ...prev, [key]: value }));
    setTesting(false);
    setTestResult(null);
  };

  const runTest = async () => {
    const request = ++testVersion.current;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.electronAPI.testProxy(proxyDraft);
      if (request === testVersion.current) setTestResult(res);
    } catch (e) {
      if (request === testVersion.current) setTestResult({ success: false, error: e.message });
    } finally {
      if (request === testVersion.current) setTesting(false);
    }
  };

  const applyProxy = () => persist({ ...settings, ...proxyDraft }, true);

  useDialogKeyboard(active && proxyOpen, () => { if (!savingRef.current) closeProxy(); }, '.proxy-modal');

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  if (!settings) {
    return (
      <div className="settings-container">
        {loadError
          ? <div role="alert"><p>{t(loadError)}</p><button className="btn btn-outline" onClick={loadSettings}>{t("重新加载")}</button></div>
          : t('加载中...')}
      </div>
    );
  }

  const proxyInfo = describeProxy(settings);
  const mode = proxyDraft ? proxyDraft.proxy_mode : 'system';
  const query = searchQuery.trim().toLowerCase();
  const modifiedItems = DEFAULT_COMPARE_ITEMS.filter((item) => {
    const cur = settings[item.key];
    if (typeof item.def === 'boolean') return Boolean(cur === undefined ? item.def : cur) !== item.def;
    return String(cur ?? item.def) !== String(item.def);
  });
  const resetSingle = (item) => update(item.key, item.def);
  const resetAllModified = () => {
    modifiedItems.forEach((item) => update(item.key, item.def));
  };
  const showGroup = (id) => {
    if (query) {
      const meta = SETTINGS_NAV.find((n) => n.id === id);
      if (!meta) return false;
      const hay = `${meta.label} ${meta.desc} ${meta.keywords}`.toLowerCase();
      return hay.includes(query);
    }
    return activeNav === id;
  };
  const activeMeta = activeNav === 'modified'
    ? { id: 'modified', label: `已修改 · ${modifiedItems.length}`, desc: '只列出支持还原且偏离默认值的选项。', Icon: Clock }
    : (SETTINGS_NAV.find((n) => n.id === activeNav) || SETTINGS_NAV[0]);

  return (
    <div className="settings-shell">
      <aside className="settings-sidebar" aria-label={t('设置分组')}>
        <div className="settings-sidebar-title">
          <Settings size={16} />
          <span>{t('设置')}</span>
        </div>
        <div className="settings-search-wrap">
          <Search size={13} className="settings-search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            className="settings-search-input"
            value={searchQuery}
            placeholder={t('查找设置…')}
            aria-label={t('查找设置')}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery
            ? <button type="button" className="settings-search-clear" onClick={() => setSearchQuery('')} aria-label={t('清空搜索')}><X size={12} /></button>
            : <kbd className="settings-search-kbd">Ctrl+F</kbd>}
        </div>
        <nav className="settings-nav-list">
          {SETTINGS_NAV.map(({ id, label, Icon }) => {
            const isActive = !query && activeNav === id;
            return (
              <button
                key={id}
                type="button"
                className={`settings-nav-item${isActive ? ' is-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => { setSearchQuery(''); setActiveNav(id); }}
              >
                <Icon size={15} />
                <span>{t(label)}</span>
              </button>
            );
          })}
          <div className="settings-nav-divider" />
          <button
            type="button"
            className={`settings-nav-item${!query && activeNav === 'modified' ? ' is-active' : ''}`}
            aria-current={!query && activeNav === 'modified' ? 'page' : undefined}
            onClick={() => { setSearchQuery(''); setActiveNav('modified'); }}
          >
            <Clock size={15} />
            <span>{t('已修改')}</span>
            {modifiedItems.length > 0 && <span className="settings-nav-badge tabular-nums">{modifiedItems.length}</span>}
          </button>
        </nav>
      </aside>

      <div className="settings-main">
        <header className="settings-main-head">
          <div>
            <h1 className="settings-main-title">{query ? t(`搜索“${searchQuery.trim()}”`) : t(activeMeta.label)}</h1>
            <p className="settings-main-desc">{query ? t('已过滤出匹配分组的设置项') : t(activeMeta.desc)}</p>
          </div>
          {!query && activeNav === 'modified' && modifiedItems.length > 0 && (
            <button type="button" className="btn btn-outline btn-sm" onClick={resetAllModified}>
              <RefreshCw size={13} />{t('全部恢复默认')}
            </button>
          )}
        </header>

        {!query && activeNav === 'modified' && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Clock size={16} /></span>
              <h3>{t('偏离默认值')}</h3>
              <p>{t('点右侧按钮可单项还原，保存后写入本地配置。')}</p>
            </div>
            <div className="settings-section-body">
              <section className="settings-card">
                {modifiedItems.length === 0 ? (
                  <p className="settings-hint">{t('当前所有可还原选项均处于默认值。')}</p>
                ) : (
                  <div className="settings-modified-list">
                    {modifiedItems.map((item) => (
                      <div key={item.key} className="settings-modified-row">
                        <div className="settings-modified-info">
                          <strong>{t(item.label)}</strong>
                          <span>{t(item.group)} · {t('当前')}：{item.fmt(settings[item.key])} · {t('默认')}：{item.fmt(item.def)}</span>
                        </div>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => resetSingle(item)}>
                          {t('恢复默认')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {showGroup('appearance') && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Sparkles size={16} /></span>
              <h3>{t('外观与材质')}</h3>
              <p>{t('控制窗口材质、暖黑压色透光度与界面缩放比例。')}</p>
            </div>
            <div className="settings-section-body">
              <WindowMaterialCard />
              <section className="settings-card" aria-label={t("外观设置")}><AppearanceSettings active={active} /></section>
            </div>
          </div>
        )}

        {showGroup('playback') && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Film size={16} /></span>
              <h3>{t('播放与弹幕')}</h3>
              <p>{t('画中画小窗、预加载缓存、解码兼容与弹幕来源。')}</p>
            </div>
            <div className="settings-section-body">
              <section className="settings-card" aria-label={t("画中画小窗设置")}>
                <div className="settings-group">
                  <label className="settings-label" htmlFor="picture-in-picture-mode">{t("画中画小窗")}</label>
                  <select id="picture-in-picture-mode" className="input-field select-field"
                    value={settings.picture_in_picture_mode === 'native' ? 'native' : 'custom'}
                    disabled={!active || saving || pictureModeSaving}
                    aria-describedby="picture-in-picture-mode-hint"
                    onChange={changePictureInPictureMode}>
                    <option value="native">{t("系统原生")}</option>
                    <option value="custom">{t("应用自带")}</option>
                  </select>
                  <p className="settings-hint" id="picture-in-picture-mode-hint">{t("选择立即自动保存。已打开的小窗不会被中断或切换，下次开启时生效。系统原生使用操作系统的画中画能力；应用自带可显示当前剧名，并支持返回主窗口。")}</p>
                  {(pictureModeSaving || pictureModeNotice) && <p className="settings-hint" role="status">{t(pictureModeSaving ? '正在保存…' : pictureModeNotice)}</p>}
                  {pictureModeError && <p className="appearance-error" role="alert">{t(pictureModeError)}</p>}
                </div>
              </section>
              <fieldset className="settings-card" disabled={saving}>
                <div className="settings-group">
                  <span className="settings-label">{t("播放与缓存")}</span>
                  <label className="proxy-switch-row"><input type="checkbox" checked={settings.cache_next_episode !== false} onChange={event => update('cache_next_episode', event.target.checked)} /><span className="proxy-switch-text">{t("缓存后续 2 集")}<em>{t("进入播放页会预加载当前集；开始播放后最多预取接下来两集可在线播放的分集，减少连续切集等待；会使用网络流量。")}</em></span></label>
                  <label className="proxy-switch-row"><input type="checkbox" checked={settings.compat_mode !== false} onChange={event => update('compat_mode', event.target.checked)} /><span className="proxy-switch-text">{t("自动兼容模式")}<em>{t("无法解码时尝试转码播放，解决部分黑屏有声问题。")}</em></span></label>
                  <label className="proxy-switch-row"><input type="checkbox" aria-label={t("后台预转码下一集")} checked={settings.background_compat_transcode === true} onChange={event => update('background_compat_transcode', event.target.checked)} /><span className="proxy-switch-text">{t("后台预转码下一集")}<em>{t("开启兼容模式时，播放当前集期间在后台预先转码下一集 H.264 缓存。")}</em></span></label>
                  <label className="proxy-switch-row"><input type="checkbox" aria-label={t("播放页关灯模式")} checked={settings.lights_off_mode === true} onChange={event => update('lights_off_mode', event.target.checked)} /><span className="proxy-switch-text">{t("播放页关灯模式")}<em>{t("允许在播放页一键压暗外围界面，专注画面。")}</em></span></label>
                  <label className="proxy-switch-row"><input type="checkbox" checked={settings.auto_delete_watched === true} onChange={event => update('auto_delete_watched', event.target.checked)} /><span className="proxy-switch-text">{t("看完自动清理")}<em>{t("看完一集后删除该集的在线播放缓存和转码缓存；需要时会重新拉取。保存后生效。")}</em></span></label>
                </div>
                <div className="settings-group">
                  <span className="settings-label">{t("弹幕按钮设置")}</span>
                  <div className="settings-inline-save">
                    <label className="proxy-switch-row"><input type="checkbox" aria-label={t("显示弹幕按钮")} checked={settings.show_danmaku_controls !== false} onChange={event => update('show_danmaku_controls', event.target.checked)} /><span className="proxy-switch-text">{t("显示弹幕按钮")}<em>{t("保存后生效。关闭时隐藏弹幕及弹幕设置按钮，并停用弹幕；再次开启会恢复原有弹幕偏好。")}</em></span></label>
                    <button type="button" className="btn btn-primary" aria-label={t("保存当前设置")} onClick={save}>{t(saving ? '保存中…' : saved ? '已保存' : '保存')}</button>
                  </div>
                </div>
                <div className="settings-group">
                  <label className="settings-label" htmlFor="danmaku-source">{t("弹幕来源")}</label>
                  <select id="danmaku-source" className="input-field select-field" value={danmakuSource} onChange={event => writeDanmakuSource(event.target.value)}>
                    <option value="official">{t("时间轴弹幕")}</option><option value="comments">{t("本集评论（备用）")}</option>
                  </select>
                  <p className="settings-hint">{t("切换立即生效，仅请求所选来源。时间轴弹幕跟随视频进度；本集评论依次展示，与视频时间无对应。两种来源共用显示偏好。")}</p>
                  <button type="button" className="btn btn-outline btn-sm" onClick={async () => {
                    try {
                      const result = await window.electronAPI.openExternalUrl('https://github.com/dawei233/hongguo-drama');
                      if (result?.success === false) throw new Error(result.error || '来源链接打开失败');
                    } catch (error) { setSaveError(error.message || '来源链接打开失败'); }
                  }}>{t("弹幕实现参考 dawei233/hongguo-drama（GPL-3.0）")}</button>
                </div>
              </fieldset>
            </div>
          </div>
        )}

        {showGroup('search') && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Search size={16} /></span>
              <h3>{t('搜索与追剧')}</h3>
              <p>{t('管理搜索优先级、题材偏好与自动追更提醒。')}</p>
            </div>
            <div className="settings-section-body">
              <TasteAndLibrarySection active={active} />
              <fieldset className="settings-card" disabled={saving}>
                <div className="settings-group">
                  <span className="settings-label">{t("搜索与口味偏好")}</span>
                  <label className="proxy-switch-row"><input type="checkbox" aria-label={t("优先使用红果 App 搜索")} checked={settings.search_app_enabled === true} onChange={event => update('search_app_enabled', event.target.checked)} /><span className="proxy-switch-text">{t("优先使用红果 App 搜索")}<em>{t("失败或空结果自动回退官网；关闭此项时，官网无匹配或不可用仍会尝试 App 备用搜索。")}</em></span></label>
                  <label className="settings-inline-field">
                    <span>{t("偏好题材标签（逗号分隔）")}</span>
                    <input className="input-field" type="text" value={Array.isArray(settings.taste_prefer_tags) ? settings.taste_prefer_tags.join(', ') : (settings.taste_prefer_tags || '')} placeholder={t("例如：甜宠, 悬疑, 逆袭")} onChange={event => update('taste_prefer_tags', event.target.value.split(/[,，、\n\r]+/).map(s => s.trim()).filter(Boolean))} />
                  </label>
                  <label className="settings-inline-field">
                    <span>{t("屏蔽题材标签（逗号分隔）")}</span>
                    <input className="input-field" type="text" value={Array.isArray(settings.taste_block_tags) ? settings.taste_block_tags.join(', ') : (settings.taste_block_tags || '')} placeholder={t("例如：虐恋, 恐怖")} onChange={event => update('taste_block_tags', event.target.value.split(/[,，、\n\r]+/).map(s => s.trim()).filter(Boolean))} />
                  </label>
                </div>
                <div className="settings-group">
                  <span className="settings-label">{t("追剧提醒")}</span>
                  <label className="proxy-switch-row"><input type="checkbox" checked={settings.watch_updates_enabled !== false} onChange={event => update('watch_updates_enabled', event.target.checked)} /><span className="proxy-switch-text">{t("自动检查新集")}<em>{t("应用运行期间，每部剧约 6 小时检查一次；列表较多时分批检查")}</em></span></label>
                  <label className="proxy-switch-row"><input type="checkbox" checked={settings.watch_sequels_enabled !== false} onChange={event => update('watch_sequels_enabled', event.target.checked)} /><span className="proxy-switch-text">{t("查找疑似新一季")}<em>{t("约每天按剧名搜索一次，仅提示同名且季数更高的剧；可能遗漏或误报")}</em></span></label>
                  <label className="proxy-switch-row"><input type="checkbox" checked={settings.watch_notifications_enabled === true} onChange={event => update('watch_notifications_enabled', event.target.checked)} /><span className="proxy-switch-text">{t("发送系统通知")}<em>{t("默认关闭。开启后还需允许 macOS 通知；关闭不影响观看记录红点")}</em></span></label>
                </div>
              </fieldset>
            </div>
          </div>
        )}

        {showGroup('network') && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Globe size={16} /></span>
              <h3>{t('网络与代理')}</h3>
              <p>{t('配置网络代理规则、内置来源与动态策略订阅。')}</p>
            </div>
            <div className="settings-section-body">
              <fieldset className="settings-card" disabled={saving} aria-label={t("网络代理")}>
                <div className="settings-group">
                  <label className="settings-label">{t("网络代理")}</label>
                  <div className="proxy-status-row">
                    <span className={`proxy-dot ${proxyInfo.on ? 'proxy-dot-on' : 'proxy-dot-off'}`} />
                    <span className="proxy-status-text">
                      {t(proxyInfo.on ? <>{t("已启用：")}<code>{proxyInfo.text}</code></> : proxyInfo.text)}
                    </span>
                    <button className="btn btn-outline btn-sm" onClick={openProxyModal}>
                      <Globe size={15} />{t("配置代理")}</button>
                  </div>
                  <p className="settings-hint">{t("手动代理用于接口、播放和应用内浏览器；跟随系统时，接口与播放读取启动时的环境代理及绕过规则，发现页等浏览器请求使用系统代理。保存后立即生效。")}</p>
                </div>
              </fieldset>
              <BuiltinSources />
              <SourcePackSettings />
              <CustomSources active={active} />
            </div>
          </div>
        )}

        {showGroup('storage') && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Download size={16} /></span>
              <h3>{t('缓存与存储')}</h3>
              <p>{t('查看本地缓存占用、分项清理与配置目录位置。')}</p>
            </div>
            <div className="settings-section-body">
              <CacheSettingsSection active={active} />
              <section className="settings-card">
                <div className="settings-group">
                  <span className="settings-label">{t("配置文件位置")}</span>
                  {settings.proxy_password_warning && <p className="alert alert-error" role="alert">{t(settings.proxy_password_warning)}</p>}
                  <p className="settings-hint">{t("代理密码由本机系统安全存储加密；更换电脑后可能需要重新输入。")}</p>
                  <p className="settings-hint settings-path"><code>{t(appInfo?.dataDir || '系统配置目录')}</code></p>
                  {appInfo?.configNote
                    ? <p className="settings-hint" role="status">{t(appInfo.configNote)}</p>
                    : <p className="settings-hint">{t(appInfo?.configMode === 'portable'
                      ? '便携版：设置、播放记录与界面数据保存在程序目录的 data 文件夹；从旧版本切换时，原系统目录里的搜索历史不会自动带入。移动或备份程序时请连同该文件夹一起保留。'
                      : '设置、播放记录与界面数据保存在系统用户目录；更换电脑时可复制这个文件夹。')}</p>}
                </div>
              </section>
            </div>
          </div>
        )}

        {showGroup('system') && (
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-icon"><Activity size={16} /></span>
              <h3>{t('系统与诊断')}</h3>
              <p>{t('快捷键、桌面托盘、更新提醒、公告与隐私诊断。')}</p>
            </div>
            <div className="settings-section-body">
              <ShortcutSettings active={active} />
              {window.electronAPI?.platform !== 'android' && <DesktopUxSettings active={active} />}
              {window.electronAPI?.platform !== 'android' && <section className="settings-card" aria-label={t('小窗模式')}>
                <StealthWakeRegion active={active} focusRequest={wakeRegionFocus} />
              </section>}
              <fieldset className="settings-card" disabled={saving}>
                <div className="settings-group">
                  <span className="settings-label">{t("桌面行为")}</span>
                  <label className="proxy-switch-row"><input type="checkbox" aria-label={t("关闭窗口最小化到系统托盘")} checked={settings.tray_enabled === true} onChange={event => update('tray_enabled', event.target.checked)} /><span className="proxy-switch-text">{t("关闭窗口最小化到系统托盘")}<em>{t("开启后点击窗口关闭按钮会隐藏到托盘，可在托盘菜单恢复或退出。")}</em></span></label>
                  <label className="settings-inline-field">
                    <span>{t("鼠标穿透全局快捷键")}</span>
                    <input className="input-field" type="text" value={settings.mouse_passthrough_key ?? 'CommandOrControl+Shift+T'} placeholder="CommandOrControl+Shift+T" onChange={event => update('mouse_passthrough_key', event.target.value)} />
                  </label>
                </div>
                {preview ? (
                  <div className="settings-group">
                    <span className="settings-label">{t("独立预览")}</span>
                    <p className="settings-hint">{t("预览数据独立保存，不接收正式版更新，不会覆盖已安装的红果短剧。")}</p>
                  </div>
                ) : (
                  <div className="settings-group">
                    <span className="settings-label">{t("检测更新")}</span>
                    <label className="proxy-switch-row"><input type="checkbox" aria-label={t("自动检测更新")} checked={settings.app_updates_enabled !== false} onChange={event => update('app_updates_enabled', event.target.checked)} /><span className="proxy-switch-text">{t("自动检测更新")}<em>{t("当前版本不连接上游发行源，不会提示上游新版；接入自己的发布仓库后按 6 小时间隔检查。")}</em></span></label>
                    <button type="button" className="btn btn-outline btn-sm" disabled={settings.app_updates_enabled === false} onClick={() => window.dispatchEvent(new CustomEvent('hongguo-check-app-update'))}><RefreshCw size={15} />{t("检查更新")}</button>
                    <p className="settings-hint">{t("可重新打开已关闭的更新提醒、查看下载进度或安装已下载的新版。关闭检测后需重新开启并保存。")}</p>
                  </div>
                )}
                {!preview && <AnnouncementSettings />}
                <PrivacyDiagnosticsSection active={active} />
              </fieldset>
            </div>
          </div>
        )}

        <div className="settings-save-bar">
          {dirty ? <span className="settings-dirty-dot">{t('有未保存的修改')}</span> : <span className="settings-hint">{t('所有设置已同步')}</span>}
          <button className="btn btn-primary" disabled={saving} onClick={save}>
            {t(saving ? '正在保存…' : saved ? <><Check size={16} />{t(" 已保存")}</> : '保存设置')}
          </button>
        </div>
        {saveError && !proxyOpen && <p className="alert alert-error" role="alert">{t(saveError)}</p>}
      </div>

      {proxyOpen && proxyDraft && (
        <div className="proxy-modal-mask" onClick={() => !saving && closeProxy()}>
          <div className="proxy-modal" role="dialog" aria-modal="true" aria-label={t("网络代理设置")} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="proxy-modal-head">
              <div className="proxy-modal-title">
                <Globe size={18} />
                <span>{t("网络代理设置")}</span>
              </div>
              <button className="icon-btn" title={t("关闭")} disabled={saving} onClick={closeProxy}>
                <X size={16} />
              </button>
            </div>

            <fieldset className="proxy-modal-body" disabled={saving}>
              <label className="proxy-switch-row">
                <input
                  type="checkbox"
                  checked={proxyDraft.proxy_enabled}
                  onChange={(e) => patchDraft('proxy_enabled', e.target.checked)}
                />
                <span className="proxy-switch-text">{t("启用代理")}<em>{t("关闭时代理不生效，所有请求直连")}</em>
                </span>
              </label>

              <div className={`proxy-fields ${proxyDraft.proxy_enabled ? '' : 'proxy-fields-disabled'}`}>
                <div className="settings-group">
                  <label className="settings-label">{t("代理模式")}</label>
                  <div className="proxy-mode-list">
                    {PROXY_MODES.map((m) => (
                      <label
                        key={m.value}
                        className={`proxy-mode-item ${mode === m.value ? 'active' : ''}`}
                      >
                        <input
                          type="radio"
                          name="proxy_mode"
                          value={m.value}
                          checked={mode === m.value}
                          disabled={!proxyDraft.proxy_enabled}
                          onChange={() => patchDraft('proxy_mode', m.value)}
                        />
                        <span className="proxy-mode-body">
                          <b>{t(m.label)}</b>
                          <em>{t(m.desc)}</em>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                {mode === 'custom' && (
                  <div className="settings-group">
                    <label className="settings-label">{t("代理地址")}</label>
                    <div className="proxy-host-row">
                      <input
                        type="text"
                        className="input-field"
                        aria-label={t("代理服务器地址")}
                        placeholder="127.0.0.1"
                        value={proxyDraft.proxy_host}
                        disabled={!proxyDraft.proxy_enabled}
                        onChange={(e) => patchDraft('proxy_host', e.target.value)}
                      />
                      <span className="proxy-colon">:</span>
                      <input
                        type="number"
                        className="input-field proxy-port"
                        aria-label={t("代理端口")}
                        placeholder="7890"
                        min="1"
                        max="65535"
                        value={proxyDraft.proxy_port}
                        disabled={!proxyDraft.proxy_enabled}
                        onChange={(e) => patchDraft('proxy_port', e.target.value)}
                      />
                    </div>
                    <div className="preset-row mt8">
                      {PORT_PRESETS.map((p) => (
                        <button
                          key={p.port}
                          type="button"
                          className="btn-chip"
                          disabled={!proxyDraft.proxy_enabled}
                          onClick={() => patchDraft('proxy_port', p.port)}
                        >
                          {t(p.label)} {t(p.port)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {mode === 'custom' && (
                  <div className="settings-group">
                    <label className="settings-label">{t("代理认证（可选）")}</label>
                    <div className="proxy-auth-row">
                      <input
                        type="text"
                        className="input-field"
                        aria-label={t("代理用户名")}
                        placeholder={t("用户名")}
                        autoComplete="off"
                        value={proxyDraft.proxy_username}
                        disabled={!proxyDraft.proxy_enabled}
                        onChange={(e) => patchDraft('proxy_username', e.target.value)}
                      />
                      <input
                        type="password"
                        className="input-field"
                        aria-label={t("代理密码")}
                        placeholder={t(settings.proxy_password_set ? '已保存，留空表示不修改' : '密码')}
                        autoComplete="new-password"
                        value={proxyDraft.proxy_password}
                        disabled={!proxyDraft.proxy_enabled}
                        onChange={(e) => {
                          patchDraft('proxy_password', e.target.value);
                          if (e.target.value) patchDraft('clear_proxy_password', false);
                        }}
                      />
                    </div>
                    <p className="settings-hint">{t(proxyDraft.clear_proxy_password ? '保存后将清除已保存的密码。' : settings.proxy_password_set ? '已保存密码。输入新密码可替换；留空则保持不变。' : '代理无需认证时留空即可')}</p>
                    {settings.proxy_password_set && <button type="button" className="btn btn-outline" disabled={!proxyDraft.proxy_enabled} onClick={() => { patchDraft('proxy_password', ''); patchDraft('clear_proxy_password', true); }}>{t("清除已保存密码")}</button>}
                  </div>
                )}
              </div>

              <p className="settings-hint">{t("测试仅检查接口与视频访问红果官网的连接，不代表发现页等浏览器请求的代理状态。")}</p>
              {testResult && (
                <div className={`proxy-test-result ${testResult.success ? 'ok' : 'fail'}`}>
                  {testResult.success ? <Check size={15} /> : <AlertCircle size={15} />}
                  <span>
                    {t(testResult.success ? testResult.message : testResult.error)}
                    {testResult.success && testResult.via ? t(' · 经由 {0}', [testResult.via === '(直连)' ? t('(直连)') : testResult.via]) : ''}
                  </span>
                </div>
              )}
              {saveError && <p className="alert alert-error" role="alert">{t(saveError)}</p>}
            </fieldset>

            <div className="proxy-modal-foot">
              <button className="btn btn-outline" onClick={runTest} disabled={testing || saving}>
                <RefreshCw size={15} />
                {t(testing ? '测试中...' : '测试连接')}
              </button>
              <div className="proxy-foot-right">
                <button className="btn btn-outline" disabled={saving} onClick={closeProxy}>{t("取消")}</button>
                <button className="btn btn-primary" disabled={saving} onClick={applyProxy}>
                  <Check size={15} />
                  {t(saving ? '正在保存…' : '保存并生效')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


export default SettingsPage;
