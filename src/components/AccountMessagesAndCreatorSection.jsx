import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';

export default function AccountMessagesAndCreatorSection({ active = true, signedIn = false, onNavigate }) {
  useLanguage();
  const api = window.electronAPI;
  const [unread, setUnread] = useState(0);
  const [messages, setMessages] = useState([]);
  const [msgLoading, setMsgLoading] = useState(false);
  const [creatorId, setCreatorId] = useState('');
  const [creator, setCreator] = useState(null);
  const [works, setWorks] = useState([]);
  const [creatorLoading, setCreatorLoading] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [msgError, setMsgError] = useState('');
  const [creatorError, setCreatorError] = useState('');
  const msgRequest = useRef(0);
  const creatorRequest = useRef(0);
  const aliveRef = useRef(true);

  useEffect(() => () => {
    aliveRef.current = false;
    msgRequest.current += 1;
    creatorRequest.current += 1;
  }, []);

  const loadMessages = async () => {
    if (!api?.getAccountMessages || !signedIn) return;
    const version = ++msgRequest.current;
    setMsgLoading(true); setMsgError('');
    try {
      const [unreadRes, listRes] = await Promise.all([
        api.getAccountMessageUnread?.().catch(() => null),
        api.getAccountMessages({ page: 1 }),
      ]);
      if (!aliveRef.current || version !== msgRequest.current) return;
      if (Number.isFinite(Number(unreadRes?.count))) setUnread(Number(unreadRes.count));
      else if (Number.isFinite(Number(unreadRes?.unread))) setUnread(Number(unreadRes.unread));
      if (Array.isArray(listRes?.results)) {
        setMessages(listRes.results.slice(0, 8));
      } else if (Array.isArray(listRes?.items)) {
        setMessages(listRes.items.slice(0, 8));
      } else if (listRes?.success === false) {
        throw new Error(listRes.error || '读取站内消息失败');
      }
    } catch (err) {
      if (aliveRef.current && version === msgRequest.current) setMsgError(err?.message || '读取站内消息失败');
    } finally {
      if (aliveRef.current && version === msgRequest.current) setMsgLoading(false);
    }
  };

  useEffect(() => {
    if (!active || !signedIn) {
      msgRequest.current += 1;
      setMsgLoading(false);
      if (!signedIn) { setMessages([]); setUnread(0); setMsgError(''); }
      return undefined;
    }
    loadMessages();
    return () => { msgRequest.current += 1; };
  }, [active, signedIn]);

  const lookupCreator = async (e) => {
    e?.preventDefault?.();
    const id = creatorId.trim();
    if (!id || creatorLoading || !api?.getCreatorProfile) return;
    const version = ++creatorRequest.current;
    setCreatorLoading(true); setCreatorError('');
    try {
      const [profileRes, worksRes] = await Promise.all([
        api.getCreatorProfile(id),
        api.getCreatorWorks?.(id, { page: 1 }).catch(() => null),
      ]);
      if (!aliveRef.current || version !== creatorRequest.current) return;
      if (profileRes?.success === false) throw new Error(profileRes.error || '未找到创作者');
      setCreator(profileRes?.profile || profileRes?.data || profileRes || null);
      const list = worksRes?.results || worksRes?.items || worksRes?.data?.results || [];
      setWorks(Array.isArray(list) ? list.slice(0, 6) : []);
    } catch (err) {
      if (aliveRef.current && version === creatorRequest.current) setCreatorError(err?.message || '查询创作者失败');
    } finally {
      if (aliveRef.current && version === creatorRequest.current) setCreatorLoading(false);
    }
  };

  const toggleFollow = async () => {
    if (followBusy || !creator || !api?.setFollowCreator) return;
    const id = String(creator.user_id || creator.id || creatorId.trim());
    const next = !(creator.following === true || creator.followed === true);
    setFollowBusy(true); setCreatorError('');
    try {
      const res = await api.setFollowCreator({ userId: id, follow: next });
      if (res?.success === false) throw new Error(res.error || '操作失败');
      setCreator(prev => (prev ? { ...prev, following: next, followed: next } : prev));
    } catch (err) {
      setCreatorError(err?.message || '关注操作失败');
    } finally {
      setFollowBusy(false);
    }
  };

  if (!api?.getAccountMessages && !api?.getCreatorProfile) return null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="rounded-[12px] bg-[var(--surface-panel)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] m-0">{t('账号消息通知')}</h3>
            {unread > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] bg-[var(--action-soft)] border border-[var(--action-soft-border)] text-[var(--action-text)]">
                {unread}
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={!signedIn || msgLoading}
            onClick={loadMessages}
          >
            {t(msgLoading ? '加载中…' : '刷新消息')}
          </button>
        </div>
        {!signedIn ? (
          <p className="text-xs text-[var(--text-tertiary)] m-0">{t('登录后可查看官方消息与互动提醒。')}</p>
        ) : msgError ? (
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-danger)]" role="alert">
            <span>{t(msgError)}</span>
            <button type="button" className="btn btn-outline btn-sm shrink-0" disabled={msgLoading} onClick={loadMessages}>{t('重试')}</button>
          </div>
        ) : msgLoading && messages.length === 0 ? (
          <p className="text-xs text-[var(--text-tertiary)] m-0" role="status">{t('加载中…')}</p>
        ) : messages.length === 0 ? (
          <p className="text-xs text-[var(--text-tertiary)] m-0">{t('暂无最新消息。')}</p>
        ) : (
          <ul className="m-0 p-0 list-none divide-y divide-[var(--border-subtle)]">
            {messages.map((msg, idx) => (
              <li key={msg.id || idx} className="py-2 text-xs text-[var(--text-secondary)] flex items-center justify-between gap-2">
                <span className="truncate text-[var(--text-primary)]">{msg.title || msg.content || msg.text || t('系统通知')}</span>
                <span className="shrink-0 text-[11px] text-[var(--text-tertiary)]">{msg.time || msg.date || ''}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[12px] bg-[var(--surface-panel)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] m-0">{t('创作者主页与作品')}</h3>
        </div>
        <form onSubmit={lookupCreator} className="flex items-center gap-2">
          <input
            type="text"
            className="input-field"
            value={creatorId}
            onChange={e => setCreatorId(e.target.value)}
            placeholder={t('输入创作者 ID 查询资料与作品')}
            style={{ flex: 1, minWidth: 0 }}
          />
          <button type="submit" className="btn btn-outline btn-sm" disabled={creatorLoading || !creatorId.trim()}>
            {t(creatorLoading ? '查询中…' : '查询')}
          </button>
        </form>
        {creator && (
          <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--border-subtle)]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{creator.name || creator.nickname || creatorId}</div>
              <div className="text-[11px] text-[var(--text-tertiary)] truncate">{creator.bio || creator.signature || t('红果创作者')}</div>
            </div>
            {api?.setFollowCreator && (
              <button type="button" className="btn btn-outline btn-sm" disabled={followBusy} onClick={toggleFollow}>
                {t(followBusy ? '处理中…' : creator.following || creator.followed ? '已关注' : '关注')}
              </button>
            )}
          </div>
        )}
        {works.length > 0 && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            {works.map((w, idx) => (
              <button
                key={w.series_id || idx}
                type="button"
                onClick={() => w.series_id && onNavigate?.('detail', { seriesId: w.series_id, title: w.series_title || '', cover: w.cover || '' })}
                className="text-left px-2.5 py-2 rounded-[8px] bg-[var(--surface-raised)] border border-[var(--border-subtle)] hover:border-[var(--action-soft-border)] text-xs text-[var(--text-primary)] truncate cursor-pointer"
              >
                {w.series_title || w.title || t('剧集')}
              </button>
            ))}
          </div>
        )}
        {creatorError && <p className="text-xs text-[var(--text-danger)] m-0" role="alert">{t(creatorError)}</p>}
      </div>
    </div>
  );
}
