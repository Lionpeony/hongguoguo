import React, { useEffect, useState } from 'react';
import { t, useLanguage } from '../i18n';

export default function TasteAndLibrarySection({ active = true }) {
  useLanguage();
  const api = window.electronAPI;
  const [preferTags, setPreferTags] = useState('');
  const [blockTags, setBlockTags] = useState('');
  const [dismissedTotal, setDismissedTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refreshDismissed = async () => {
    try {
      const count = await api?.dismissedCount?.();
      if (typeof count === 'number') setDismissedTotal(count);
    } catch {}
  };

  useEffect(() => {
    if (!active || !api) return undefined;
    let cancelled = false;
    api.getSettings?.().then(s => {
      if (cancelled || !s) return;
      if (Array.isArray(s.taste_prefer_tags)) setPreferTags(s.taste_prefer_tags.join('、'));
      if (Array.isArray(s.taste_block_tags)) setBlockTags(s.taste_block_tags.join('、'));
    }).catch(() => {});
    refreshDismissed();
    return () => { cancelled = true; };
  }, [active, api]);

  if (!api?.saveTastePreferences) return null;

  const saveTaste = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const res = await api.saveTastePreferences({ preferTags, blockTags });
      if (!res?.success) throw new Error(res?.error || '保存口味偏好失败');
      setPreferTags((res.taste_prefer_tags || []).join('、'));
      setBlockTags((res.taste_block_tags || []).join('、'));
      setMessage('推荐口味偏好已保存');
    } catch (err) {
      setError(err?.message || '保存口味偏好失败');
    } finally {
      setBusy(false);
    }
  };

  const restoreDismissed = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const res = await api.restoreDismissedSeries?.();
      if (res?.success === false) throw new Error(res.error || '恢复失败');
      await refreshDismissed();
      setMessage('已恢复全部不感兴趣剧集');
    } catch (err) {
      setError(err?.message || '恢复失败');
    } finally {
      setBusy(false);
    }
  };

  const purgeEmpty = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const res = await api.purgeEmptySeries?.();
      if (res?.success === false) throw new Error(res.error || '清理失败');
      const count = Number(res?.purged || res?.removed || 0);
      setMessage(count > 0 ? `已清理 ${count} 个空剧集记录` : '没有需要清理的空剧集');
    } catch (err) {
      setError(err?.message || '清理失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-card" aria-label={t('推荐口味与片库维护')}>
      <div className="settings-group">
        <span className="settings-label">{t('推荐口味与片库维护')}</span>
        <label className="settings-row" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="settings-hint" style={{ margin: 0 }}>{t('偏好题材标签（逗号或顿号分隔，最多 30 个）')}</span>
          <input
            type="text"
            className="input-field"
            disabled={!active || busy}
            value={preferTags}
            onChange={e => setPreferTags(e.target.value)}
            placeholder={t('例如：甜宠、悬疑、逆袭')}
          />
        </label>
        <label className="settings-row" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="settings-hint" style={{ margin: 0 }}>{t('屏蔽题材标签（推荐流中自动降权或过滤）')}</span>
          <input
            type="text"
            className="input-field"
            disabled={!active || busy}
            value={blockTags}
            onChange={e => setBlockTags(e.target.value)}
            placeholder={t('例如：虐恋、恐怖')}
          />
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          <button type="button" className="btn btn-outline btn-sm" disabled={!active || busy} onClick={saveTaste}>
            {t('保存口味偏好')}
          </button>
          <button type="button" className="btn btn-outline btn-sm" disabled={!active || busy || dismissedTotal === 0} onClick={restoreDismissed}>
            {t('恢复已忽略剧集')} ({dismissedTotal})
          </button>
          <button type="button" className="btn btn-outline btn-sm" disabled={!active || busy} onClick={purgeEmpty}>
            {t('清理空剧集记录')}
          </button>
        </div>
        {error && <p className="appearance-error" role="alert">{t(error)}</p>}
        {message && <p className="settings-hint" role="status">{t(message)}</p>}
      </div>
    </section>
  );
}
