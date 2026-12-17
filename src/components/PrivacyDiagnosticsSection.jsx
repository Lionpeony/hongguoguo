import React, { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { readMetrics, clearMetrics } from '../lib/telemetry.mjs';

const STATUS_LABELS = {
  ok: '正常',
  degraded: '降级/空响应',
  rate_limited: '接口限流',
  access_limited: '访问受限',
  unavailable: '未就绪',
  unknown: '未探测',
};

export default function PrivacyDiagnosticsSection({ active = true }) {
  const [health, setHealth] = useState(null);
  const [busy, setBusy] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadHealth = useCallback(async () => {
    if (typeof window.electronAPI?.getSourceHealth !== 'function') return;
    try {
      const res = await window.electronAPI.getSourceHealth();
      if (res?.success) setHealth(res.data);
    } catch {}
  }, []);

  useEffect(() => {
    if (active) loadHealth();
  }, [active, loadHealth]);

  const handleExport = async () => {
    if (busy || typeof window.electronAPI?.exportDiagnosticBundle !== 'function') return;
    setBusy('export');
    setNotice('');
    setError('');
    try {
      const res = await window.electronAPI.exportDiagnosticBundle({ rendererEvents: readMetrics() });
      if (res?.canceled) return;
      if (!res?.success) throw new Error(res?.error || '导出诊断包失败');
      setNotice(`已导出脱敏诊断包：${res.filePath}`);
    } catch (cause) {
      setError(cause?.message || '导出诊断包失败');
    } finally {
      setBusy('');
    }
  };

  const handleClearAll = async () => {
    if (busy || typeof window.electronAPI?.clearAllLocalData !== 'function') return;
    setBusy('clear');
    setNotice('');
    setError('');
    try {
      const res = await window.electronAPI.clearAllLocalData({ confirm: true });
      if (!res?.success) throw new Error(res?.error || '清除本地数据失败');
      clearMetrics();
      try { window.localStorage.clear(); } catch {}
      setConfirmClear(false);
      setNotice(`已清除全部本地配置、缓存与登录凭据（共 ${res.removed?.length || 0} 项）。已下载的视频文件已保留；建议重启应用。`);
    } catch (cause) {
      setError(cause?.message || '清除本地数据失败');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="settings-group">
      <span className="settings-label">{t('隐私、数据与诊断')}</span>
      <p className="settings-hint">
        {t('本软件默认零远端上报，所有设置、播放记录与登录凭据仅保存在本机。导出诊断包前会自动脱敏 Cookie、Token、设备编号与系统用户名路径。')}
      </p>

      {health && (
        <div className="settings-hint" style={{ marginTop: 6, marginBottom: 8 }}>
          <strong>{t('片源运行状态')}：</strong>{t(health.hint)}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
            {(health.providers || []).map((p) => (
              <span key={p.id} className="btn-chip" style={{ cursor: 'default' }}>
                {p.id}: {t(STATUS_LABELS[p.status] || p.status)}
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-outline" disabled={!!busy} onClick={loadHealth}>
          {t('刷新片源状态')}
        </button>
        <button type="button" className="btn btn-outline" disabled={!!busy} onClick={handleExport}>
          {t(busy === 'export' ? '正在导出…' : '导出脱敏诊断包')}
        </button>
        {!confirmClear ? (
          <button type="button" className="btn btn-outline" style={{ color: '#e5534b', borderColor: 'rgba(229,83,75,.45)' }} disabled={!!busy} onClick={() => setConfirmClear(true)}>
            {t('一键清除全部本地数据')}
          </button>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span className="settings-hint" style={{ color: '#e5534b' }}>
              {t('将清除设置、历史、剧库索引、缓存与登录凭据（保留已下载视频），确认继续？')}
            </span>
            <button type="button" className="btn btn-danger-solid btn-sm" disabled={!!busy} onClick={handleClearAll}>
              {t(busy === 'clear' ? '正在清除…' : '确认清除')}
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => setConfirmClear(false)}>
              {t('取消')}
            </button>
          </div>
        )}
      </div>

      {notice && <p className="settings-hint" role="status" style={{ marginTop: 8 }}>{notice}</p>}
      {error && <p className="alert alert-error" role="alert" style={{ marginTop: 8 }}>{error}</p>}
    </div>
  );
}
