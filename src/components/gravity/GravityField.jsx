import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, Play, Sparkles } from 'lucide-react';
import CoverImage from '../CoverImage';
import CoverFallback from '../CoverFallback';
import { readLocalLibrary } from '../../localLibrary';
import { t } from '../../i18n';
import { GRAVITY_MODES, GRAVITY_SLOTS, arrangeDualStars, pickBatch } from './gravityLayout.mjs';
import './GravityField.css';

function normalizeItem(item, fallbackGenre = '') {
  const sid = String(item?.series_id || item?.id || '').trim();
  if (!sid) return null;
  return {
    ...item,
    series_id: sid,
    series_title: item?.series_title || item?.title || `剧集 ${sid}`,
    cover: item?.cover || item?.series_cover || '',
    total: Number(item?.total || item?.episode_count || 0),
    genreLabel: item?.category_label || item?.genre || fallbackGenre,
  };
}

/**
 * 「引力场 / 双星」式随机发现视图：
 * 冷炭黑微光画布，居中悬浮搜索栏 + 模式筹码 + 换一批；宽屏呈 8 张无重叠环绕海报，窄屏回退响应式网格。
 */
export default function GravityField({ active = true, onNavigate, onOpenSearch }) {
  const [mode, setMode] = useState('dual');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pools, setPools] = useState({ live: [], comic: [], watchlist: [] });
  const [displayItems, setDisplayItems] = useState([]);
  const [shuffleKey, setShuffleKey] = useState(0);
  const shownIdsRef = useRef(new Set());
  const loadedRef = useRef(false);

  const loadPools = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError('');
    try {
      const api = window.electronAPI;
      const tasks = [];
      if (api?.browseList) {
        tasks.push(api.browseList({ category: 'hot-real-drama', page: 1, forceRefresh }).catch(() => null));
        tasks.push(api.browseList({ category: 'hot-comic-drama', page: 1, forceRefresh }).catch(() => null));
      } else {
        tasks.push(Promise.resolve(null), Promise.resolve(null));
      }
      const [liveRes, comicRes] = await Promise.all(tasks);
      const live = Array.isArray(liveRes?.results)
        ? liveRes.results.map((x) => normalizeItem(x, '真人剧')).filter(Boolean)
        : [];
      const comic = Array.isArray(comicRes?.results)
        ? comicRes.results.map((x) => normalizeItem(x, '漫剧')).filter(Boolean)
        : [];
      const lib = readLocalLibrary();
      const watchlist = Array.isArray(lib?.items)
        ? lib.items.map((x) => normalizeItem(x, '追剧')).filter(Boolean)
        : [];

      if (!live.length && !comic.length && !watchlist.length) {
        setError('暂时没有获取到可漫游的短剧，请稍后重试');
      }
      setPools({ live, comic, watchlist });
      loadedRef.current = true;
    } catch (err) {
      setError(err?.message || '加载漫游片单失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active || loadedRef.current) return;
    loadPools(false);
  }, [active, loadPools]);

  const computeBatch = useCallback((targetMode, currentPools, exclude) => {
    if (targetMode === 'dual') {
      return arrangeDualStars(currentPools.live, currentPools.comic, currentPools.watchlist, exclude);
    }
    if (targetMode === 'live') return pickBatch(currentPools.live, 8, exclude);
    if (targetMode === 'comic') return pickBatch(currentPools.comic, 8, exclude);
    return pickBatch(currentPools.watchlist, 8, exclude);
  }, []);

  useEffect(() => {
    const next = computeBatch(mode, pools, new Set());
    shownIdsRef.current = new Set(next.map((x) => x.series_id));
    setDisplayItems(next);
  }, [mode, pools, computeBatch]);

  const handleShuffle = useCallback(() => {
    const next = computeBatch(mode, pools, shownIdsRef.current);
    shownIdsRef.current = new Set(next.map((x) => x.series_id));
    setDisplayItems(next);
    setShuffleKey((k) => k + 1);
  }, [mode, pools, computeBatch]);

  const openDrama = useCallback((item) => {
    if (!item?.series_id) return;
    onNavigate?.('detail', {
      seriesId: item.series_id,
      title: item.series_title || '',
      cover: item.cover || '',
    });
  }, [onNavigate]);

  const emptyText = useMemo(() => {
    if (mode === 'watchlist') return '追剧清单还是空的，先去片库或榜单收藏几部吧';
    return '当前分类暂无可漫游短剧，点右上角刷新重试';
  }, [mode]);

  return (
    <section className="gf-root" aria-label={t('引力场漫游')}>
      <div className="gf-stage">
        <div className="gf-ambient" aria-hidden="true" />

        {/* 中央搜索与模式切换 */}
        <div className="gf-hub">
          <button
            type="button"
            className="gf-search-bar"
            onClick={() => onOpenSearch?.()}
            aria-label={t('搜索短剧、漫剧、演员…')}
          >
            <Search size={17} className="gf-search-icon" aria-hidden="true" />
            <span className="gf-search-placeholder">{t('搜索短剧、漫剧、演员…')}</span>
            <kbd className="gf-search-kbd">Ctrl+K</kbd>
          </button>

          <div className="gf-controls">
            <div className="gf-modes" role="tablist" aria-label={t('漫游模式')}>
              {GRAVITY_MODES.map((m) => {
                const selected = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`gf-mode-chip ${selected ? 'is-active' : ''}`}
                    onClick={() => setMode(m.id)}
                  >
                    {m.id === 'live' && <span className="gf-dot is-live" aria-hidden="true" />}
                    {m.id === 'comic' && <span className="gf-dot is-comic" aria-hidden="true" />}
                    <span>{t(m.label)}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="gf-shuffle-btn"
              disabled={loading}
              onClick={handleShuffle}
              title={t('换一批')}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
              <span>{t('换一批')}</span>
            </button>
          </div>
        </div>

        {/* 环绕海报节点（宽屏放射 / 窄屏自动切换网格） */}
        {loading && displayItems.length === 0 ? (
          <div className="gf-state" role="status">
            <Sparkles size={20} className="spin" aria-hidden="true" />
            <span>{t('正在布置引力场片单…')}</span>
          </div>
        ) : error && displayItems.length === 0 ? (
          <div className="gf-state is-error" role="alert">
            <span>{t(error)}</span>
            <button type="button" className="gf-retry-btn" onClick={() => loadPools(true)}>
              {t('重新加载')}
            </button>
          </div>
        ) : displayItems.length === 0 ? (
          <div className="gf-state">
            <span>{t(emptyText)}</span>
            {mode === 'watchlist' && (
              <button type="button" className="gf-retry-btn" onClick={() => onNavigate?.('browse')}>
                {t('去逛片库')}
              </button>
            )}
          </div>
        ) : (
          <div key={shuffleKey} className="gf-orbit-layer">
            {displayItems.slice(0, GRAVITY_SLOTS.length).map((item, idx) => {
              const slot = GRAVITY_SLOTS[idx];
              const isAnchor = slot.role === 'anchor';
              return (
                <button
                  key={`${item.series_id}-${idx}`}
                  type="button"
                  className={`gf-card ${isAnchor ? 'is-anchor' : ''}`}
                  style={{ ...slot.style, animationDelay: `${idx * 40}ms` }}
                  onClick={() => openDrama(item)}
                  title={item.series_title}
                >
                  {isAnchor && mode === 'dual' && slot.badge && (
                    <span className={`gf-card-tag ${idx === 0 ? 'is-live' : 'is-comic'}`}>
                      {t(slot.badge)}
                    </span>
                  )}
                  <div className="gf-card-media">
                    <CoverImage
                      src={item.cover}
                      alt={item.series_title}
                      className="gf-card-img"
                      thumbWidth={360}
                      fallback={<CoverFallback title={item.series_title} compact />}
                    />
                    <div className="gf-card-scrim" aria-hidden="true" />
                    <span className="gf-card-play" aria-hidden="true">
                      <Play size={15} style={{ fill: 'currentColor' }} />
                    </span>
                    <div className="gf-card-meta">
                      <strong>{item.series_title}</strong>
                      <span>
                        {item.total > 0 ? t(`全 ${item.total} 集`) : ''}
                        {item.total > 0 && item.genreLabel ? ' · ' : ''}
                        {item.genreLabel || ''}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
