import { Msi } from "../msi";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { t } from '../../i18n';
import { formatCount, formatTime } from './feedModel.mjs';
import { sortComments, pickFeatured } from './commentRanking.mjs';
import { danmakuDisplayText } from '../danmakuModel.mjs';
import FeedAccount from './FeedAccount';
import { FeedVirtualList } from './FeedVirtualList';
import { X, MessageSquare, Danmaku, RefreshCw, ThumbsUp } from '../icons';
import './FeedComments.css';

const PAGE_SIZE = 20;
const LIMITS = { reviews: 500, comments: 500, danmaku: 50 };
const TARGET_LABEL = { reviews: '剧评', comments: '本集评论', danmaku: '弹幕' };
const PANEL_TARGET = { reviews: 'reviews', episode: 'comments', danmaku: 'danmaku' };
const LOCAL_NOTES_KEY = 'hongguo:local-social-notes:v1';

const noteBucketKey = (kind, seriesId, videoId) => `${kind}:${kind === 'reviews' ? seriesId : (videoId || seriesId)}`;
const readLocalNotes = (kind, seriesId, videoId) => {
  try {
    const store = JSON.parse(window.localStorage.getItem(LOCAL_NOTES_KEY) || '{}');
    const list = store?.[noteBucketKey(kind, seriesId, videoId)];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
};
const writeLocalNotes = (kind, seriesId, videoId, items) => {
  try {
    const store = JSON.parse(window.localStorage.getItem(LOCAL_NOTES_KEY) || '{}');
    const key = noteBucketKey(kind, seriesId, videoId);
    if (items.length) store[key] = items.slice(0, 100);
    else delete store[key];
    window.localStorage.setItem(LOCAL_NOTES_KEY, JSON.stringify(store));
  } catch { /* ignore quota errors */ }
};

const emptyPage = () => ({ items: [], total: 0, hasMore: false, next: 0, loading: false, error: '', loaded: false, notice: '', sourceLimited: false });
const uid = () => crypto.randomUUID();
const formatDate = value => {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
};
const formatRelative = value => {
  if (!value) return '';
  const ts = Number(value) || Date.parse(value);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diff = Date.now() - ts;
  if (diff < 0) return formatDate(value);
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  if (diff < 7 * 86400e3) return `${Math.floor(diff / 86400e3)} 天前`;
  return formatDate(value);
};

const isHttpUrl = value => typeof value === 'string' && /^https?:\/\//i.test(value.trim());

function CommentAvatar({ name, src, className }) {
  const [failed, setFailed] = useState(false);
  const label = Array.from(name || '红')[0] || '红';
  const showImg = !failed && isHttpUrl(src);
  return (
    <span className={`${className}${showImg ? ' has-img' : ''}`} aria-hidden="true">
      {showImg ? (
        <img
          src={src.trim()}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        label
      )}
    </span>
  );
}

export default function FeedComments({
  open, docked = false, initialTab = 'reviews', onClose, seriesId, videoId, episodeIndex = 1, title,
  duration = 0, currentTime = 0, danmaku, onSeek, onNotice, hideHeader = false, hideTabs = false, onCounts, variant = 'default',
}) {
  const [panel, setPanel] = useState(initialTab);
  const [sortMode, setSortMode] = useState('hot');
  const [account, setAccount] = useState(null);
  const [accountExpanded, setAccountExpanded] = useState(false);
  const [reviews, setReviews] = useState(emptyPage);
  const [episode, setEpisode] = useState(emptyPage);
  const [danmakuList, setDanmakuList] = useState({ items: [], loading: false, error: '', notice: '', loaded: false });
  const [target, setTarget] = useState(PANEL_TARGET[initialTab] || 'reviews');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const version = useRef(0);
  const bodyRef = useRef(null);
  const [commentsAnimRef] = useAutoAnimate({ duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });

  useEffect(() => {
    if (!open) return;
    setPanel(initialTab);
    setTarget(PANEL_TARGET[initialTab] || 'reviews');
  }, [open, initialTab]);

  useEffect(() => {
    if (!onCounts) return;
    onCounts({
      reviews: reviews.loaded ? reviews.total : null,
      episode: episode.loaded ? episode.total : null,
      danmaku: danmakuList.loaded ? danmakuList.items.length : null,
    });
  }, [onCounts, reviews.loaded, reviews.total, episode.loaded, episode.total, danmakuList.loaded, danmakuList.items.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); onClose?.(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !seriesId) return undefined;
    setText('');
    setConfirming(false);
    setFormError('');
    setDeleteTarget(null);
    return undefined;
  }, [open, seriesId, videoId]);

  const loadReviews = useCallback(async (offset = 0, append = false) => {
    if (!seriesId) return;
    const reqVersion = version.current;
    setReviews(prev => ({ ...prev, loading: true, error: '' }));
    const result = await window.electronAPI.getPcComments?.({
      seriesId, groupId: seriesId, scope: 'series', offset, count: PAGE_SIZE,
    });
    if (reqVersion !== version.current) return;
    const local = readLocalNotes('reviews', seriesId, seriesId);
    if (!result?.success) {
      if (local.length) {
        setReviews({ items: local, total: local.length, hasMore: false, next: 0, loading: false, loaded: true, error: '', notice: '', sourceLimited: false });
      } else {
        setReviews(prev => ({ ...prev, loading: false, loaded: true, error: result?.error || '剧评加载失败，请重试' }));
      }
      return;
    }
    setReviews(prev => {
      const base = append ? prev.items : local;
      const seen = new Set(base.map(item => String(item.id)));
      const incoming = result.items.filter(item => item && !seen.has(String(item.id)));
      return {
        ...prev,
        loading: false,
        loaded: true,
        items: [...base, ...incoming],
        total: result.total + (append ? 0 : local.length),
        hasMore: result.has_more === true,
        next: result.next_offset ?? offset + result.items.length,
        notice: '',
      };
    });
  }, [seriesId]);

  const loadEpisode = useCallback(async (offset = 0, append = false) => {
    if (!seriesId || !videoId) {
      setEpisode({ ...emptyPage(), loaded: true, error: '请先选择可播放的分集' });
      return;
    }
    const reqVersion = version.current;
    setEpisode(prev => ({ ...prev, loading: true, error: '' }));
    const local = readLocalNotes('comments', seriesId, videoId);
    const pc = await window.electronAPI.getPcComments?.({
      seriesId, groupId: videoId, scope: 'episode', offset, count: PAGE_SIZE, episodeIndex,
    });
    if (reqVersion !== version.current) return;
    if (pc?.success && Array.isArray(pc.items) && (pc.items.length || append)) {
      setEpisode(prev => {
        const base = append ? prev.items : local;
        const seen = new Set(base.map(item => String(item.id)));
        const incoming = pc.items.filter(item => item && !seen.has(String(item.id)));
        return {
          items: [...base, ...incoming],
          total: pc.total + (append ? 0 : local.length),
          hasMore: pc.has_more === true,
          next: pc.next_offset ?? offset + pc.items.length,
          loading: false, error: '', loaded: true, notice: '', sourceLimited: false,
        };
      });
      return;
    }
    if (append) {
      setEpisode(prev => ({
        ...prev,
        loading: false,
        hasMore: pc?.success ? false : prev.hasMore,
        error: pc?.success ? '' : (pc?.error || '更多评论加载失败，请重试'),
      }));
      return;
    }
    if (pc?.source_limited) {
      if (local.length) {
        setEpisode({
          items: local, total: local.length, hasMore: false, next: 0, loading: false, error: '', loaded: true,
          sourceLimited: true,
          notice: pc.error || '官网未开放本集公开评论，可切换「剧评」查看或在此发表',
        });
      } else {
        setEpisode({
          ...emptyPage(),
          loaded: true,
          sourceLimited: true,
          notice: pc.error || '官网未开放本集公开评论，可切换「剧评」查看或在此发表',
        });
      }
      return;
    }
    const fallback = await window.electronAPI.getEpisodeComments?.({ seriesId, episodeId: videoId, cursor: null, limit: 30, episodeIndex });
    if (reqVersion !== version.current) return;
    if (fallback?.success && fallback.items?.length) {
      const seen = new Set(local.map(item => String(item.id)));
      const mapped = fallback.items.filter(item => !seen.has(String(item.id))).map(item => ({ id: item.id, content: item.content, author: '红果用户', avatar: '',
        createdAt: null, likes: 0, replies: 0, rating: null, mine: false }));
      setEpisode({
        items: [...local, ...mapped],
        total: (fallback.total ?? fallback.items.length) + local.length,
        hasMore: false, next: 0, loading: false, error: '', loaded: true,
        notice: fallback.notice || '官网仅提供部分评论，更多评论请到红果短剧 App 查看。', sourceLimited: true,
      });
      return;
    }
    if (local.length) {
      setEpisode({
        items: local,
        total: local.length,
        hasMore: false,
        next: 0,
        loading: false,
        error: '',
        loaded: true,
        sourceLimited: true,
        notice: '官网暂未开放本集公开评论，当前仅显示你发表的本集评论。',
      });
      return;
    }
    const noticeMsg = fallback?.source_limited
      ? (fallback.error || fallback.notice || '官网未开放本集公开评论，可切换「剧评」查看或在此发表')
      : '';
    if (noticeMsg) {
      setEpisode({ ...emptyPage(), loaded: true, sourceLimited: true, notice: noticeMsg });
      return;
    }
    const message = fallback?.error || pc?.error || '本集评论加载失败';
    setEpisode(prev => ({ ...prev, loading: false, loaded: true, error: message }));
  }, [seriesId, videoId, episodeIndex]);

  const loadDanmaku = useCallback(async () => {
    if (!seriesId || !videoId) {
      setDanmakuList({ items: [], loading: false, loaded: true, error: '请先选择可播放的分集', notice: '' });
      return;
    }
    const reqVersion = version.current;
    setDanmakuList(prev => ({ ...prev, loading: true, error: '' }));
    const local = readLocalNotes('danmaku', seriesId, videoId);
    const result = await window.electronAPI.getEpisodeDanmaku?.({ seriesId, vid: videoId });
    if (reqVersion !== version.current) return;
    if (!result) {
      setDanmakuList({ items: local, loading: false, loaded: true, error: local.length ? '' : '弹幕接口不可用，可稍后重试', notice: '' });
      return;
    }
    if (!result.success && !(Array.isArray(result.items) && result.items.length)) {
      setDanmakuList({ items: local, loading: false, loaded: true, error: local.length ? '' : (result.error || result.notice || '弹幕加载失败，可稍后重试'), notice: '' });
      return;
    }
    setDanmakuList({
      items: [...local, ...(result.items || []).map((item, idx) => ({ ...item, id: `${item.time}:${idx}:${item.text}` }))],
      loading: false, loaded: true, error: '', notice: result.notice || '',
    });
  }, [seriesId, videoId]);

  const lastKey = useRef('');
  useEffect(() => {
    if (!open) return;
    const key = `${seriesId}:${videoId}:${episodeIndex}`;
    if (lastKey.current === key) return;
    lastKey.current = key;
    version.current += 1;
    setReviews(emptyPage());
    setEpisode(emptyPage());
    setDanmakuList({ items: [], loading: false, error: '', notice: '', loaded: false });
  }, [open, seriesId, videoId, episodeIndex]);

  useEffect(() => {
    if (!open || !seriesId || panel !== 'reviews' || reviews.loaded || reviews.loading) return;
    loadReviews(0, false);
  }, [open, seriesId, panel, reviews.loaded, reviews.loading, loadReviews]);

  useEffect(() => {
    if (!open || !seriesId || !videoId || panel !== 'episode' || episode.loaded || episode.loading) return;
    loadEpisode();
  }, [open, seriesId, panel, episode.loaded, episode.loading, loadEpisode, videoId]);

  useEffect(() => {
    if (!open || !seriesId || !videoId || panel !== 'danmaku' || danmakuList.loaded || danmakuList.loading) return;
    loadDanmaku();
  }, [open, seriesId, panel, danmakuList.loaded, danmakuList.loading, loadDanmaku, videoId]);

  const activePage = panel === 'reviews' ? reviews : episode;
  const loading = activePage.loading;
  const error = activePage.error;
  const items = activePage.items;
  const isSignedIn = Boolean(account?.authenticated) && account?.writeReady !== false;
  const limit = LIMITS[target] || 500;
  const trimmed = text.trim();
  const canSend = trimmed.length > 0 && [...trimmed].length <= limit
    && (target !== 'danmaku' || duration > 0) && !sending;
  const studio = variant === 'studio';

  const publishGuestNote = () => {
    const id = `local-${randomId()}`;
    const item = {
      id, content: trimmed, author: '我',
      avatar: '', createdAt: Date.now(), likes: 0, replies: 0, rating: null, mine: true, localOnly: true,
    };
    if (target === 'reviews') {
      const nextLocal = [item, ...readLocalNotes('reviews', seriesId, seriesId)];
      writeLocalNotes('reviews', seriesId, seriesId, nextLocal);
      setReviews(prev => ({ ...prev, items: [item, ...prev.items], total: prev.total + 1, error: '' }));
    } else if (target === 'comments') {
      const nextLocal = [item, ...readLocalNotes('comments', seriesId, videoId)];
      writeLocalNotes('comments', seriesId, videoId, nextLocal);
      setEpisode(prev => ({ ...prev, items: [item, ...prev.items], total: prev.total + 1, error: '' }));
    } else {
      const dmItem = { id, time: currentTime, text: trimmed, mine: true, localOnly: true };
      const nextLocal = [...readLocalNotes('danmaku', seriesId, videoId), dmItem];
      writeLocalNotes('danmaku', seriesId, videoId, nextLocal);
      setDanmakuList(prev => ({ ...prev, loaded: true, items: [...prev.items, dmItem], error: '' }));
    }
    setText('');
    onNotice?.('已发布（本机即时可见）');
  };

  const submit = () => {
    setFormError('');
    if (!trimmed) { setFormError('请输入内容'); return; }
    if ([...trimmed].length > limit) { setFormError(`最多 ${limit} 字`); return; }
    if (target === 'comments' && !videoId) { setFormError('请先选择可播放的分集'); return; }
    if (target === 'danmaku' && (!(duration > 0) || currentTime >= duration)) { setFormError('当前播放位置无法发送弹幕'); return; }
    if (!isSignedIn) {
      publishGuestNote();
      return;
    }
    setConfirming(true);
  };

  const confirmSend = async () => {
    if (!canSend || sending) return;
    setSending(true);
    setFormError('');
    const payload = {
      kind: target,
      seriesId,
      videoId: target === 'reviews' ? seriesId : videoId,
      text: trimmed,
      offsetMs: target === 'danmaku' ? Math.max(0, Math.round(currentTime * 1000)) : 0,
      durationMs: target === 'danmaku' ? Math.max(1, Math.round(duration * 1000)) : 0,
      requestId: uid(),
    };
    try {
      const result = await window.electronAPI.publishSocial?.(payload);
      if (!result?.success) { setFormError(result?.error || '发布失败，请稍后重试'); setConfirming(false); return; }
      if (result.state === 'accepted') {
        const item = {
          id: result.commentId || randomId(), content: trimmed, author: account?.displayName || '我',
          avatar: '', createdAt: Date.now(), likes: 0, replies: 0, rating: null, mine: true,
        };
        if (target === 'reviews') setReviews(prev => ({ ...prev, items: [item, ...prev.items], total: prev.total + 1 }));
        else if (target === 'comments') setEpisode(prev => ({ ...prev, items: [item, ...prev.items], total: prev.total + 1 }));
        else setDanmakuList(prev => ({ ...prev, items: [...prev.items, { id: item.id, time: currentTime, text: trimmed, mine: true }] }));
        setText('');
        setConfirming(false);
        onNotice?.(result.message || '已提交给红果，公开展示可能稍有延迟');
      } else if (result.state === 'unknown') {
        setFormError(result.message || '发送结果尚未确认，请先在手机红果检查，勿重复发送。');
        setConfirming(false);
      } else {
        setFormError(result.message || `红果未接受此次发送${result.commentId ? '' : '，草稿已保留'}`);
        setConfirming(false);
      }
    } catch (cause) {
      setFormError(cause.message || '发布失败，请稍后重试');
      setConfirming(false);
    } finally {
      setSending(false);
    }
  };

  const askDelete = (kind, item) => {
    if (item.localOnly) {
      const id = String(item.id);
      const nextLocal = readLocalNotes(kind, seriesId, videoId).filter(entry => String(entry.id) !== id);
      writeLocalNotes(kind, seriesId, videoId, nextLocal);
      if (kind === 'reviews') setReviews(prev => ({ ...prev, items: prev.items.filter(entry => String(entry.id) !== id), total: Math.max(0, prev.total - 1) }));
      else if (kind === 'comments') setEpisode(prev => ({ ...prev, items: prev.items.filter(entry => String(entry.id) !== id), total: Math.max(0, prev.total - 1) }));
      else setDanmakuList(prev => ({ ...prev, items: prev.items.filter(entry => String(entry.id) !== id) }));
      onNotice?.('已删除');
      return;
    }
    if (!account?.authenticated || !account.userId) { setFormError('需要登录当前发布账号才能删除'); return; }
    setDeleteTarget({ kind, item });
    setConfirming(false);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setFormError('');
    try {
      const result = await window.electronAPI.deleteSocialComment?.({
        kind: deleteTarget.kind,
        seriesId,
        commentId: String(deleteTarget.item.id),
        authorId: String(account.userId),
        requestId: uid(),
      });
      if (!result?.success) { setFormError(result?.error || '删除失败'); return; }
      if (result.state === 'accepted') {
        const id = String(deleteTarget.item.id);
        if (deleteTarget.kind === 'reviews') setReviews(prev => ({ ...prev, items: prev.items.filter(item => String(item.id) !== id), total: Math.max(0, prev.total - 1) }));
        else if (deleteTarget.kind === 'comments') setEpisode(prev => ({ ...prev, items: prev.items.filter(item => String(item.id) !== id), total: Math.max(0, prev.total - 1) }));
        else setDanmakuList(prev => ({ ...prev, items: prev.items.filter(item => String(item.id) !== id) }));
        setDeleteTarget(null);
        onNotice?.('已删除');
      } else {
        setFormError(result.message || '删除结果尚未确认，请先在手机红果核对');
      }
    } catch (cause) {
      setFormError(cause.message || '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const changePanel = next => {
    setPanel(next);
    setConfirming(false);
    setFormError('');
    bodyRef.current?.scrollTo({ top: 0 });
  };

  const count = useMemo(() => [...trimmed].length, [trimmed]);
  if (!open) return null;

  const panelContent = (
    <section className={`feed-comments ${docked ? 'is-docked' : ''}`} role={docked ? 'complementary' : 'dialog'} aria-modal={docked ? undefined : true} aria-label={t('评论与弹幕')}>
      {!hideHeader && (
        <header className="feed-comments-head">
          <div className="feed-comments-title-wrap">
            <strong>{t(title || '评论与弹幕')}</strong>
            <span>{t('第 {0} 集', [episodeIndex])}</span>
          </div>
          <button type="button" className="feed-icon-btn" aria-label={t('关闭评论')} title={t('收起评论区')} onClick={onClose}><X size={16} /></button>
        </header>
      )}

        {studio ? (
          <div className="feed-dock-comments">
            <div className="feed-dock-summary">
              <span>{t(panel === 'reviews' ? '剧评' : '本集评论')}</span>
              <span className="feed-dock-summary-value">{activePage.loaded ? (activePage.total > 0 ? t('共 {0} 条', [formatCount(activePage.total)]) : t('暂无')) : t('加载中…')}</span>
            </div>
            <div ref={commentsAnimRef} className="feed-dock-scroll studio-dock-scroll">
              {loading && !items.length && <p className="feed-dock-state" role="status">{t('正在加载评论…')}</p>}
              {error && !items.length && (
                <p className="feed-dock-state is-error" role="alert">
                  {error}
                  <button type="button" className="feed-dock-retry" onClick={() => (panel === 'reviews' ? loadReviews(0, false) : loadEpisode())}>{t('重试')}</button>
                </p>
              )}
              {!loading && !error && !items.length && <p className="feed-dock-state">{t(panel === 'reviews' ? '暂无剧评' : '本集暂无公开评论')}</p>}
              {items.map((item, idx) => {
                const authorName = item.author || t('红果用户');
                const isPinnedHot = idx === 0 && (item.likes || 0) > 0;
                return (
                <article key={item.id} className={`feed-dock-comment${isPinnedHot ? ' is-pinned' : ''}`}>
                  <header className="feed-dock-comment-head">
                    <div className="feed-dock-comment-user">
                      <CommentAvatar name={authorName} src={item.avatar} className="feed-dock-comment-avatar" />
                      <span className="feed-dock-comment-author">{authorName}</span>
                      {isPinnedHot && <span className="feed-dock-comment-tag">{t('神评')}</span>}
                    </div>
                    {item.createdAt && <time className="feed-dock-comment-time">{formatRelative(item.createdAt)}</time>}
                  </header>
                  <p className="feed-dock-comment-text">{danmakuDisplayText(item.content)}</p>
                  <div className="feed-dock-comment-actions">
                    <span><Msi size={16} aria-hidden="true">thumb_up</Msi>{formatCount(item.likes) || 0}</span>
                    <span>{t('回复 {0}', [String(formatCount(item.replies) || 0)])}</span>
                    {item.mine && (
                      <button type="button" className="feed-dock-comment-delete" onClick={() => askDelete(panel === 'reviews' ? 'reviews' : 'comments', item)}>{t('删除')}</button>
                    )}
                  </div>
                </article>
                );
              })}
              {activePage.hasMore && !activePage.sourceLimited && (
                <button type="button" className="feed-dock-more" disabled={loading}
                  onClick={() => (panel === 'reviews' ? loadReviews(activePage.next, true) : loadEpisode(activePage.next, true))}>
                  {t(loading ? '加载中…' : '加载更多')}
                </button>
              )}
            </div>
            <div className="feed-dock-composer">
              <div className="feed-dock-quick-chips">
                {['太解气了', '名场面预定', '求加更'].map(phrase => (
                  <button key={phrase} type="button" className="feed-dock-quick-chip"
                    onClick={() => { setText(phrase); setFormError(''); setConfirming(false); }}>
                    {t(phrase)}
                  </button>
                ))}
              </div>
              <div className="feed-dock-compose-row">
                <input type="text" value={text} maxLength={limit}
                  placeholder={t(target === 'reviews' ? '留下你的精彩剧评…' : '写下你的追剧感受...')}
                  className="feed-dock-input"
                  aria-label={t('评论内容')}
                  onChange={event => { setText(event.target.value); setFormError(''); setConfirming(false); }}
                  onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) { event.preventDefault(); submit(); } }} />
                <button type="button" disabled={!canSend || confirming} onClick={submit}
                  className="feed-dock-send">
                  {t('发送')}
                </button>
              </div>
              {confirming && (
                <div className="feed-composer-confirm" role="alertdialog" aria-label={t('确认发布')}>
                  <span>{t('将公开发布到红果，确认发送？')}</span>
                  <div>
                    <button type="button" className="btn btn-outline btn-sm" disabled={sending} onClick={() => setConfirming(false)}>{t('取消')}</button>
                    <button type="button" className="btn btn-primary btn-sm" disabled={sending} onClick={confirmSend}>{t(sending ? '发送中…' : '确认发送')}</button>
                  </div>
                </div>
              )}
              {deleteTarget && (
                <div className="feed-composer-confirm" role="alertdialog" aria-label={t('确认删除')}>
                  <span>{t('删除这条公开内容？')}</span>
                  <div>
                    <button type="button" className="btn btn-outline btn-sm" disabled={deleting} onClick={() => setDeleteTarget(null)}>{t('取消')}</button>
                    <button type="button" className="btn btn-primary btn-sm" disabled={deleting} onClick={confirmDelete}>{t(deleting ? '删除中…' : '确认删除')}</button>
                  </div>
                </div>
              )}
              {formError && <p className="feed-dock-error" role="alert">{formError}</p>}
            </div>
            <div hidden aria-hidden="true"><FeedAccount compact onStatus={setAccount} /></div>
          </div>
        ) : (
          <>
        {!hideTabs && (
        <div className="feed-comments-tabs" role="tablist" aria-label={t('评论分类')}>
          <button type="button" role="tab" aria-selected={panel === 'reviews'} className={panel === 'reviews' ? 'is-active' : ''} onClick={() => changePanel('reviews')}>
            {t('剧评')}{reviews.loaded ? ` ${formatCount(reviews.total)}` : ''}
          </button>
          <button type="button" role="tab" aria-selected={panel === 'episode'} className={panel === 'episode' ? 'is-active' : ''} onClick={() => changePanel('episode')}>
            {t('本集评论')}{episode.loaded ? ` ${formatCount(episode.total)}` : ''}
          </button>
          <button type="button" role="tab" aria-selected={panel === 'danmaku'} className={panel === 'danmaku' ? 'is-active' : ''} onClick={() => changePanel('danmaku')}>
            {t('弹幕')}
          </button>
        </div>
        )}

        {panel !== 'danmaku' && (
          <div className="feed-comment-sortbar">
            <div className="feed-comment-sort-tabs" role="tablist" aria-label={t('排序')}>
              <button type="button" role="tab" aria-selected={sortMode === 'hot'}
                className={sortMode === 'hot' ? 'is-active' : ''} onClick={() => setSortMode('hot')}>{t('最热')}</button>
              <button type="button" role="tab" aria-selected={sortMode === 'new'}
                className={sortMode === 'new' ? 'is-active' : ''} onClick={() => setSortMode('new')}>{t('最新')}</button>
            </div>
            <span className="feed-comment-sort-count">{formatCount(activePage.total) || 0}</span>
          </div>
        )}

        <div className="feed-comments-body" ref={bodyRef}>
          {panel === 'danmaku' ? (
            <>
              {danmakuList.loading && <p className="feed-comments-state" role="status"><RefreshCw size={15} className="spin" />{t('正在加载弹幕…')}</p>}
              {danmakuList.error && <p className="feed-comments-state is-error" role="alert">{danmakuList.error}<button type="button" className="feed-account-link" onClick={() => loadDanmaku()}>{t('重试')}</button></p>}
              {!danmakuList.loading && !danmakuList.error && !danmakuList.items.length && <p className="feed-comments-state">{t('本集暂无弹幕')}</p>}
              {danmakuList.items.length > 0 && (() => {
                const sortedDanmaku = [...danmakuList.items].sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
                return (
                  <FeedVirtualList
                    items={sortedDanmaku}
                    estimateSize={40}
                    className="feed-danmaku-list"
                    scrollRef={bodyRef}
                    getItemKey={item => item.id}
                    renderItem={item => {
                      const isActive = Math.abs((Number(item.time) || 0) - currentTime) <= 2;
                      return (
                        <li key={item.id} className={isActive ? 'is-active' : undefined}>
                          <button type="button" className="feed-danmaku-time" onClick={() => onSeek?.(Number(item.time) || 0)}>{formatTime(item.time)}</button>
                          <span>{item.text}</span>
                          {item.mine && <button type="button" className="feed-comment-delete" onClick={() => askDelete('danmaku', item)}>{t('删除')}</button>}
                        </li>
                      );
                    }}
                  />
                );
              })()}
              {danmakuList.notice && <p className="feed-comments-note">{danmakuList.notice}</p>}
            </>
          ) : (
            <>
              {loading && !items.length && <p className="feed-comments-state" role="status"><RefreshCw size={15} className="spin" />{t('正在加载评论…')}</p>}
              {error && !items.length && <p className="feed-comments-state is-error" role="alert">{error}<button type="button" className="feed-account-link" onClick={() => (panel === 'reviews' ? loadReviews(0, false) : loadEpisode())}>{t('重试')}</button></p>}
              {activePage.notice && <p className="feed-comments-note">{activePage.notice}</p>}
              {!loading && !error && !items.length && !activePage.notice && <p className="feed-comments-state">{t(panel === 'reviews' ? '暂无剧评' : '本集暂无公开评论')}</p>}
              {items.length > 0 && (() => {
                const ordered = sortComments(items, sortMode);
                const featured = pickFeatured(items);
                const rows = featured ? [featured, ...ordered.filter(entry => entry.id !== featured.id)] : ordered;
                return (
                  <FeedVirtualList
                    items={rows}
                    estimateSize={96}
                    className="feed-comment-list"
                    scrollRef={bodyRef}
                    getItemKey={item => item.id}
                    renderItem={item => {
                      const isFeatured = Boolean(featured) && item.id === featured.id;
                      return (
                        <li className={`feed-comment${isFeatured ? ' is-featured' : ''}`} key={item.id}>
                          {isFeatured && <span className="feed-comment-featured-badge">{t('神评')}</span>}
                          <CommentAvatar name={item.author || '红果用户'} src={item.avatar} className="feed-comment-avatar" />
                          <div className="feed-comment-main">
                            <div className="feed-comment-meta">
                              <strong>{item.author || '红果用户'}</strong>
                              {item.createdAt && <time>{formatDate(item.createdAt)}</time>}
                              {item.rating ? <span className="feed-comment-rating">{t('评分')} {item.rating}</span> : null}
                            </div>
                            <p className="feed-comment-content">{danmakuDisplayText(item.content)}</p>
                            <div className="feed-comment-actions">
                              <span><ThumbsUp size={13} />{formatCount(item.likes) || 0}</span>
                              <span><MessageSquare size={13} />{formatCount(item.replies) || 0}</span>
                              {item.mine && <button type="button" className="feed-comment-delete" onClick={() => askDelete(panel === 'reviews' ? 'reviews' : 'comments', item)}>{t('删除')}</button>}
                            </div>
                          </div>
                        </li>
                      );
                    }}
                  />
                );
              })()}
              {activePage.hasMore && !activePage.sourceLimited && (
                <button type="button" className="feed-comments-more" disabled={loading} onClick={() => (panel === 'reviews' ? loadReviews(activePage.next, true) : loadEpisode(activePage.next, true))}>
                  {t(loading ? '加载中…' : '加载更多')}
                </button>
              )}
            </>
          )}
        </div>

        <footer className="feed-composer">
          {accountExpanded && (
            <div className="feed-composer-account-box">
              <FeedAccount compact onStatus={setAccount} />
            </div>
          )}
          {!accountExpanded && (
            <div hidden aria-hidden="true">
              <FeedAccount compact onStatus={setAccount} />
            </div>
          )}
          <div className="feed-composer-target" role="group" aria-label={t('发布到')}>
            <span>{t('发布到：')}</span>
            {['reviews', 'comments', 'danmaku'].map(value => (
              <button key={value} type="button" className={target === value ? 'is-active' : ''} onClick={() => { setTarget(value); changePanel(value === 'comments' ? 'episode' : value); }}>
                {t(TARGET_LABEL[value])}
              </button>
            ))}
            {target === 'danmaku' && <span className="feed-composer-time">{formatTime(currentTime)}</span>}
            <button
              type="button"
              className={`feed-composer-account-pill${account?.authenticated ? ' is-authed' : ''}`}
              title={t('切换账号登录与验证面板')}
              onClick={() => setAccountExpanded(v => !v)}
            >
              {t(account?.authenticated ? (account.writeReady === false ? '需验证' : (account.displayName || '已登录')) : '账号')}
            </button>
          </div>
          <div className="feed-composer-row">
            <textarea
              value={text}
              maxLength={limit}
              rows={2}
              placeholder={t(target === 'danmaku' ? '发一条弹幕…' : target === 'reviews' ? '留下你的精彩剧评…' : '留下你的精彩评论…')}
              onChange={event => { setText(event.target.value); setFormError(''); setConfirming(false); }}
              onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) { event.preventDefault(); submit(); } }}
            />
            <div className="feed-composer-send">
              <span className={count > limit ? 'is-over' : ''}>{count}/{limit}</span>
              <button type="button" className="btn btn-primary btn-sm" disabled={!canSend || confirming} onClick={submit}>{t('发送')}</button>
            </div>
          </div>
          {confirming && (
            <div className="feed-composer-confirm" role="alertdialog" aria-label={t('确认发布')}>
              <span>{t('将公开发布到红果，确认发送？')}</span>
              <div>
                <button type="button" className="btn btn-outline btn-sm" disabled={sending} onClick={() => setConfirming(false)}>{t('取消')}</button>
                <button type="button" className="btn btn-primary btn-sm" disabled={sending} onClick={confirmSend}>{t(sending ? '发送中…' : '确认发送')}</button>
              </div>
            </div>
          )}
          {deleteTarget && (
            <div className="feed-composer-confirm" role="alertdialog" aria-label={t('确认删除')}>
              <span>{t('删除这条公开内容？')}</span>
              <div>
                <button type="button" className="btn btn-outline btn-sm" disabled={deleting} onClick={() => setDeleteTarget(null)}>{t('取消')}</button>
                <button type="button" className="btn btn-primary btn-sm" disabled={deleting} onClick={confirmDelete}>{t(deleting ? '删除中…' : '确认删除')}</button>
              </div>
            </div>
          )}
          {formError && <p className="feed-composer-error" role="alert">{formError}</p>}
        </footer>
          </>
        )}
      </section>
  );

  if (docked) return panelContent;
  return (
    <div className="feed-comments-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) onClose?.(); }}>
      {panelContent}
    </div>
  );
}

function randomId() {
  try { return crypto.randomUUID(); } catch { return String(Date.now()); }
}
