import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';

const displayKey = (value = '') => String(value)
  .replaceAll('CommandOrControl', navigator.platform.includes('Mac') ? 'Cmd' : 'Ctrl')
  .replaceAll('Command', 'Cmd')
  .replaceAll('Control', 'Ctrl');

export default function DesktopUxSettings({ active = true }) {
  useLanguage();
  const api = window.electronAPI;
  const [opacity, setOpacity] = useState(1);
  const [passthrough, setPassthrough] = useState({ enabled: false, key: 'CommandOrControl+Shift+T', shortcutRegistered: false });
  const [keyDraft, setKeyDraft] = useState('CommandOrControl+Shift+T');
  const [recording, setRecording] = useState(false);
  const [portraitFitted, setPortraitFitted] = useState(false);
  const [decodeCap, setDecodeCap] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const capturedKey = useRef(null);

  useEffect(() => { if (!active) setRecording(false); }, [active]);

  useEffect(() => {
    if (!active || !api || api.platform === 'android') return undefined;
    let cancelled = false;
    api.getWindowOpacity?.().then(res => {
      if (!cancelled && res?.success && Number.isFinite(res.opacity)) setOpacity(res.opacity);
    }).catch(() => {});
    api.getMousePassthrough?.().then(res => {
      if (!cancelled && res?.success) {
        setPassthrough(res);
        if (res.key) setKeyDraft(res.key);
      }
    }).catch(() => {});
    api.getPortraitFit?.().then(res => {
      if (!cancelled && typeof res?.fitted === 'boolean') setPortraitFitted(res.fitted);
    }).catch(() => {});
    api.decodeCapability?.().then(res => {
      if (!cancelled && res) setDecodeCap(res);
    }).catch(() => {});

    const unsubOpacity = api.onWindowOpacityChanged?.(res => {
      if (!cancelled && Number.isFinite(res?.opacity)) setOpacity(res.opacity);
    });
    const unsubPassthrough = api.onMousePassthroughState?.(res => {
      if (!cancelled && res) {
        setPassthrough(prev => ({ ...prev, ...res }));
        if (res.key) setKeyDraft(res.key);
      }
    });
    const unsubPortrait = api.onPortraitFitState?.(res => {
      if (!cancelled && typeof res?.fitted === 'boolean') setPortraitFitted(res.fitted);
    });
    return () => {
      cancelled = true;
      if (typeof unsubOpacity === 'function') unsubOpacity();
      if (typeof unsubPassthrough === 'function') unsubPassthrough();
      if (typeof unsubPortrait === 'function') unsubPortrait();
    };
  }, [active, api]);

  if (!api || api.platform === 'android' || !api.getWindowOpacity) return null;

  const handleOpacityChange = async (value) => {
    const next = Math.max(0.25, Math.min(1, Number(value) || 1));
    setOpacity(next);
    setError('');
    try {
      const res = await api.setWindowOpacity?.(next);
      if (res?.success === false) setError(res.error || '调节透明度失败');
    } catch (err) {
      setError(err?.message || '调节透明度失败');
    }
  };

  const handlePassthroughToggle = async (enabled) => {
    setError(''); setMessage('');
    try {
      const res = await api.setMousePassthrough?.(enabled);
      if (!res?.success) throw new Error(res?.error || '切换鼠标穿透失败');
      setPassthrough(res);
      setMessage(enabled ? '已开启鼠标穿透，按快捷键或从系统托盘还原' : '已关闭鼠标穿透');
    } catch (err) {
      setError(err?.message || '切换鼠标穿透失败');
    }
  };

  const recordKey = (event) => {
    if (!recording || event.repeat || event.isComposing) return;
    if (event.key === 'Tab') { setRecording(false); return; }
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { setRecording(false); setError(''); return; }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
    const key = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3)
      : /^Digit[0-9]$/.test(event.code) ? event.code.slice(5)
        : event.code === 'Space' ? 'Space' : event.key.toUpperCase();
    if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Space)$/.test(key) || (!/^F\d+$/.test(key) && !event.ctrlKey && !event.metaKey && !event.altKey)) {
      setError('请按 Ctrl、Cmd 或 Alt 加字母、数字或空格，或 F1–F12');
      return;
    }
    capturedKey.current = event.code || event.key;
    setKeyDraft([event.ctrlKey && 'Control', event.metaKey && 'Command', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+'));
    setRecording(false); setError(''); setMessage('穿透快捷键已录入，请点击保存');
  };

  const savePassthroughKey = async () => {
    setError(''); setMessage('');
    try {
      const res = await api.setMousePassthroughKey?.(keyDraft);
      if (!res?.success) throw new Error(res?.error || '保存穿透快捷键失败');
      setPassthrough(prev => ({ ...prev, key: res.key, shortcutRegistered: res.shortcutRegistered }));
      if (res.key) setKeyDraft(res.key);
      setMessage('鼠标穿透快捷键已保存');
    } catch (err) {
      setError(err?.message || '保存穿透快捷键失败');
    }
  };

  const handlePortraitFit = async () => {
    setError(''); setMessage('');
    try {
      if (portraitFitted) {
        const res = await api.fitPortraitWindow?.({ restore: true });
        if (!res?.success) throw new Error(res?.error || '还原窗口失败');
        setPortraitFitted(false);
        return;
      }
      const video = document.querySelector('video');
      const res = await api.fitPortraitWindow?.({
        videoWidth: video?.videoWidth || 720,
        videoHeight: video?.videoHeight || 1280,
      });
      if (!res?.success) throw new Error(res?.error || '贴合窗口失败');
      setPortraitFitted(Boolean(res.fitted));
    } catch (err) {
      setError(err?.message || '窗口贴合失败');
    }
  };

  const handleHideToTray = async () => {
    setError('');
    try {
      const res = await api.hideToTray?.();
      if (res?.success === false) setError(res.error || '最小化到托盘失败');
    } catch (err) {
      setError(err?.message || '最小化到托盘失败');
    }
  };

  return (
    <section className="settings-card" aria-label={t('桌面窗口增强')}>
      <div className="settings-group">
        <span className="settings-label">{t('桌面窗口增强')}</span>
        <div className="settings-row" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <label htmlFor="window-opacity-slider" style={{ minWidth: 120 }}>{t('窗口透明度')}</label>
          <input
            id="window-opacity-slider"
            type="range"
            min="0.25"
            max="1"
            step="0.05"
            value={opacity}
            onChange={e => handleOpacityChange(e.target.value)}
            style={{ flex: 1 }}
          />
          <span className="settings-hint" style={{ minWidth: 42, margin: 0 }}>{Math.round(opacity * 100)}%</span>
        </div>

        <div className="shortcut-settings-row boss-key-row">
          <label className="boss-key-toggle">
            <input
              type="checkbox"
              checked={Boolean(passthrough.enabled)}
              onChange={e => handlePassthroughToggle(e.target.checked)}
            />
            {t(' 鼠标穿透')}
          </label>
          <button
            type="button"
            className={`btn btn-outline shortcut-record boss-key-input${recording ? ' is-recording' : ''}`}
            onClick={() => { setRecording(v => !v); setError(''); setMessage(''); }}
            onKeyDown={recordKey}
            onKeyUp={e => { if (capturedKey.current === (e.code || e.key)) { e.preventDefault(); capturedKey.current = null; } }}
            onBlur={() => { setRecording(false); capturedKey.current = null; }}
          >
            {t(recording ? '请按组合键…' : displayKey(keyDraft || 'CommandOrControl+Shift+T'))}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={savePassthroughKey}>{t('保存')}</button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={handlePortraitFit}>
            {t(portraitFitted ? '还原窗口尺寸' : '竖屏贴合窗口')}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleHideToTray}>
            {t('缩到系统托盘')}
          </button>
        </div>

        {decodeCap && (
          <p className="settings-hint" style={{ marginTop: 6 }}>
            {t('本地兼容转码编码器：')} {decodeCap.ffmpegEncoder || t('自动探测')}
          </p>
        )}
        {error && <p className="appearance-error" role="alert">{t(error)}</p>}
        {message && <p className="settings-hint" role="status">{t(message)}</p>}
      </div>
    </section>
  );
}
