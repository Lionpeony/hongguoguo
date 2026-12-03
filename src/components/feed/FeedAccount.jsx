import React, { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { X, RefreshCw } from '../icons';

const POLL_MS = 2000;

export default function FeedAccount({ onStatus, compact = false }) {
  const [status, setStatus] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [qr, setQr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [mode, setMode] = useState('qr');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsNotice, setSmsNotice] = useState('');
  const [verification, setVerification] = useState(null);
  const alive = useRef(true);
  const polling = useRef(false);
  const sessionRef = useRef('');

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (sessionRef.current) window.electronAPI.accountHostQrCancel?.(sessionRef.current).catch?.(() => {});
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const value = await window.electronAPI.accountHostStatus?.();
        if (cancelled || !alive.current) return;
        setStatus(value);
        if (value?.success && value.authenticated) onStatus?.(value);
        else if (!compact && value && value.success === false) setError(value.error || '当前平台暂不支持发布');
      } catch (cause) {
        if (!compact && !cancelled && alive.current) setError(cause.message || '账号状态读取失败');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!qr?.expiresIn) return undefined;
    setCountdown(qr.expiresIn);
    const timer = setInterval(() => setCountdown(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [qr]);

  const startLogin = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const value = await window.electronAPI.accountHostQrStart?.();
      if (!value?.success) throw new Error(value?.error || '无法获取登录二维码');
      if (!value.qrImage) throw new Error('登录二维码图片不可用');
      setQr({ sessionId: value.sessionId, image: value.qrImage, expiresIn: Number(value.expiresIn) || 60 });
      sessionRef.current = value.sessionId;
      poll(value.sessionId);
    } catch (cause) {
      setError(cause.message || '无法获取登录二维码');
    } finally {
      setBusy(false);
    }
  };

  const poll = async sessionId => {
    if (polling.current) return;
    polling.current = true;
    try {
      while (alive.current && sessionRef.current === sessionId) {
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
        if (!alive.current || sessionRef.current !== sessionId) break;
        let value;
        try { value = await window.electronAPI.accountHostQrPoll?.(sessionId); }
        catch (cause) { setError(cause.message || '扫码状态读取失败'); continue; }
        if (!value?.success) { setError(value?.error || '扫码状态读取失败'); continue; }
        if (value.phase === 'confirmed' || value.identityVerified) {
          const committed = await window.electronAPI.accountHostQrCommit?.(sessionId);
          if (!committed?.success || !committed.authenticated) throw new Error(committed?.error || '扫码后仍未登录');
          if (!alive.current) return;
          setStatus(committed);
          onStatus?.(committed);
          setQr(null);
          sessionRef.current = '';
          setError('');
          return;
        }
        if (['expired', 'cancelled', 'error'].includes(value.phase)) {
          setQr(null);
          sessionRef.current = '';
          setError(value.message || '二维码已失效，请重新获取');
          return;
        }
      }
    } catch (cause) {
      if (alive.current) {
        setQr(null);
        sessionRef.current = '';
        setError(cause.message || '扫码登录失败');
      }
    } finally {
      polling.current = false;
    }
  };

  const acceptStatus = value => {
    setStatus(value);
    if (value?.authenticated) {
      onStatus?.(value);
      setQr(null);
      setMode('qr');
      setSent(false);
      setVerification(null);
      setSmsNotice('');
      setError('');
    }
  };

  const sendCode = async () => {
    if (smsBusy) return;
    if (!/^1[3-9]\d{9}$/.test(phone.trim())) { setError('请输入 11 位中国大陆手机号'); return; }
    setSmsBusy(true);
    setError('');
    try {
      const value = await window.electronAPI.accountHostSendCode?.(phone.trim());
      if (!value?.success) throw new Error(value?.error || '验证码发送失败');
      setSent(true);
      acceptStatus(value);
      setVerification(value.verification || null);
      setSmsNotice(value.phase === 'code_sent' ? '验证码已发送，请查看手机短信' : '请按手机上的提示完成验证');
    } catch (cause) {
      setError(cause.message || '验证码发送失败');
    } finally {
      setSmsBusy(false);
    }
  };

  const loginSms = async () => {
    if (smsBusy) return;
    if (!/^\d{4,8}$/.test(code.trim())) { setError('请输入 4–8 位短信验证码'); return; }
    setSmsBusy(true);
    setError('');
    try {
      const value = await window.electronAPI.accountHostLogin?.(phone.trim(), code.trim());
      if (!value?.success) throw new Error(value?.error || '登录失败');
      acceptStatus(value);
      if (value.authenticated) return;
      if (value.phase === 'verification_required') {
        setVerification(value.verification || null);
        setSmsNotice('请在手机完成官方验证，然后点击“我已完成验证”');
      } else {
        setSmsNotice(value.phase === 'code_sent' ? '验证码已发送，请查看手机短信' : '请按手机上的提示继续');
      }
    } catch (cause) {
      setError(cause.message || '登录失败');
    } finally {
      setSmsBusy(false);
    }
  };

  const continueSms = async () => {
    if (smsBusy) return;
    setSmsBusy(true);
    setError('');
    try {
      const value = await window.electronAPI.accountHostContinue?.();
      if (!value?.success) throw new Error(value?.error || '验证尚未完成');
      acceptStatus(value);
      if (!value.authenticated) setSmsNotice('仍在等待手机确认，请稍后再试');
    } catch (cause) {
      setError(cause.message || '验证尚未完成');
    } finally {
      setSmsBusy(false);
    }
  };

  const cancel = async () => {
    const sessionId = sessionRef.current;
    sessionRef.current = '';
    setQr(null);
    if (sessionId) await window.electronAPI.accountHostQrCancel?.(sessionId).catch?.(() => {});
  };

  const logout = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const value = await window.electronAPI.accountHostLogout?.();
      if (!value?.success) throw new Error(value?.error || '退出登录失败');
      setStatus(value);
      onStatus?.(value);
    } catch (cause) {
      setError(cause.message || '退出登录失败');
    } finally {
      setBusy(false);
    }
  };

  if (status?.success && status.authenticated && mode !== 'sms') {
    return (
      <div className={`feed-account is-signed-in${compact ? ' is-compact' : ''}`}>
        <div className="feed-account-meta">
          <span className="feed-account-name">{status.displayName || t('红果账号')}</span>
          {status.writeReady === false ? (
            <span className="feed-account-warn">{t('需手机验证')}</span>
          ) : (
            !compact && <span className="feed-account-note">{t('可发布评论与弹幕')}</span>
          )}
        </div>
        <div className="feed-account-actions">
          {status.writeReady === false && (
            <button type="button" className="feed-account-link" onClick={() => { setMode('sms'); setError(''); }}>{t('手机号验证')}</button>
          )}
          <button type="button" className="feed-account-link" disabled={busy} onClick={logout}>{t(busy ? '退出中…' : '退出登录')}</button>
        </div>
      </div>
    );
  }

  if (compact && !expanded && !qr && mode !== 'sms') {
    return (
      <div className="feed-account feed-account-compact">
        <span className="feed-account-note">{t('免登录可直接评论与写剧评（本机保存）')}</span>
        <button type="button" className="feed-account-link" onClick={() => setExpanded(true)}>{t('登录公开同步')}</button>
      </div>
    );
  }

  return (
    <div className="feed-account">
      {qr ? (
        <div className="feed-qr">
          <img src={qr.image} alt={t('红果账号登录二维码')} />
          <div className="feed-qr-copy">
            <strong>{t('请使用抖音 APP 扫码')}</strong>
            <span>{t('扫码后在手机上确认，登录的是同一个红果账号')}</span>
            <span>{countdown > 0 ? t('二维码 {0} 秒后失效', [countdown]) : t('二维码已失效')}</span>
            <button type="button" className="feed-account-link" onClick={() => { cancel(); startLogin(); }}>{t('重新获取')}</button>
            <button type="button" className="feed-account-link" onClick={cancel}><X size={13} />{t('取消')}</button>
          </div>
        </div>
      ) : mode === 'sms' ? (
        <div className="feed-sms">
          <div className="feed-sms-head">
            <strong>{t('手机号验证码登录')}</strong>
            <button type="button" className="feed-account-link" onClick={() => { setMode('qr'); setError(''); }}>{t('返回扫码')}</button>
          </div>
          <div className="feed-sms-row">
            <input value={phone} inputMode="tel" maxLength={11} placeholder={t('11 位手机号')} aria-label={t('手机号')}
              onChange={event => { setPhone(event.target.value.replace(/\D/g, '')); setError(''); }} />
            <button type="button" className="btn btn-outline btn-sm" disabled={smsBusy || phone.length !== 11} onClick={sendCode}>
              {t(smsBusy ? '发送中…' : sent ? '重新发送' : '获取验证码')}
            </button>
          </div>
          {sent && (
            <div className="feed-sms-row">
              <input value={code} inputMode="numeric" maxLength={8} placeholder={t('短信验证码')} aria-label={t('短信验证码')}
                onChange={event => { setCode(event.target.value.replace(/\D/g, '')); setError(''); }} />
              <button type="button" className="btn btn-primary btn-sm" disabled={smsBusy || code.length < 4} onClick={loginSms}>
                {t(smsBusy ? '验证中…' : '登录')}
              </button>
            </div>
          )}
          {verification && (
            <div className="feed-sms-verify">
              <span>{verification.content || t('请在手机上完成官方验证')}</span>
              <button type="button" className="btn btn-primary btn-sm" disabled={smsBusy} onClick={continueSms}>{t('我已完成验证')}</button>
            </div>
          )}
          {smsNotice && <p className="feed-account-note" role="status">{smsNotice}</p>}
        </div>
      ) : (
        <div className="feed-account-row">
          <span>{t('登录红果账号后可公开发布')}</span>
          <div className="feed-account-actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={startLogin}>
              {busy ? <RefreshCw size={14} className="spin" /> : null}{t(busy ? '获取二维码…' : '扫码登录')}
            </button>
            <button type="button" className="feed-account-link" onClick={() => { setMode('sms'); setError(''); }}>{t('手机号验证码')}</button>
            {compact && <button type="button" className="feed-account-link" onClick={() => { setExpanded(false); setError(''); }}>{t('收起')}</button>}
          </div>
        </div>
      )}
      {error && <p className="feed-account-error" role="alert">{error}</p>}
    </div>
  );
}
