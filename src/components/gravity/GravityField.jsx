import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { m, AnimatePresence, animate, useMotionValue, useTransform } from 'motion/react';
import { useDrag } from '@use-gesture/react';
import { ChevronLeft, ChevronRight, Play, RefreshCw, SkipForward, Sparkles } from 'lucide-react';
import CoverImage from '../CoverImage';
import CoverFallback from '../CoverFallback';
import { readLocalLibrary } from '../../localLibrary';
import { t } from '../../i18n';
import { FAN_OFFSETS, FAN_POSE, ROAM_MODES, arrangeMixedDeck, pickBatch } from './gravityLayout.mjs';
import './GravityField.css';

function normalizeItem(item, fallbackGenre = '') {
  const sid = String(item?.series_id || item?.id || '').trim();
  if (!sid) return null;
  const rawDesc = item?.description || item?.intro || item?.abstract || '';
  return {
    ...item,
    series_id: sid,
    series_title: item?.series_title || item?.title || `剧集 ${sid}`,
    cover: item?.cover || item?.series_cover || '',
    total: Number(item?.total || item?.episode_count || 0),
    genreLabel: item?.category_label || item?.genre || fallbackGenre,
    heatLabel: item?.heat || item?.hot_score || '',
    descText: typeof rawDesc === 'string' ? rawDesc.trim() : '',
  };
}

/**
 * 漫游 · 翻卡发现（唱片式扇形卡叠）：
 * 使用项目自带的 motion + @use-gesture/react 实现物理拖拽甩卡、弹簧回弹、
 * 金属微光扫过、滚轮/键盘切卡与 AnimatePresence 文案转场。
 */
export default function GravityField({ active = true, onNavigate }) {
  const [mode, setMode] = useState('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pools, setPools] = useState({ live: [], comic: [], watchlist: [] });
  const [deck, setDeck] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hoveredOffset, setHoveredOffset] = useState(null);
  const [detailDesc, setDetailDesc] = useState('');
  const shownIdsRef = useRef(new Set());
  const loadedRef = useRef(false);
  const wheelLockRef = useRef(0);
  const cardRef = useRef(null);

  // 顶部主卡 1:1 跟手拖拽状态（拖动时零弹簧延迟，松手才触发物理回弹/甩出）
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const dragRotate = useTransform(dragX, [-260, 0, 260], [-14, 0, 14]);
  const dragScale = useTransform(dragX, [-220, 0, 220], [0.97, 1, 0.97]);
  const prevHintOpacity = useTransform(dragX, [24, 110], [0, 1]);
  const nextHintOpacity = useTransform(dragX, [-110, -24], [1, 0]);
  const swipeLockRef = useRef(false);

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
        setError('暂时没有获取到可翻阅的短剧，请稍后重试');
      }
      setPools({ live, comic, watchlist });
      loadedRef.current = true;
    } catch (err) {
      setError(err?.message || '加载翻卡片单失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active || loadedRef.current) return;
    loadPools(false);
  }, [active, loadPools]);

  const buildDeck = useCallback((targetMode, currentPools, exclude) => {
    if (targetMode === 'all') {
      return arrangeMixedDeck(currentPools.live, currentPools.comic, currentPools.watchlist, 10, exclude);
    }
    if (targetMode === 'live') return pickBatch(currentPools.live, 10, exclude);
    if (targetMode === 'comic') return pickBatch(currentPools.comic, 10, exclude);
    return pickBatch(currentPools.watchlist, 10, exclude);
  }, []);

  useEffect(() => {
    const next = buildDeck(mode, pools, new Set());
    shownIdsRef.current = new Set(next.map((x) => x.series_id));
    setDeck(next);
    setActiveIndex(0);
    dragX.set(0);
    dragY.set(0);
  }, [mode, pools, buildDeck, dragX, dragY]);

  const handleShuffle = useCallback(() => {
    const next = buildDeck(mode, pools, shownIdsRef.current);
    shownIdsRef.current = new Set(next.map((x) => x.series_id));
    setDeck(next);
    setActiveIndex(0);
    dragX.set(0);
    dragY.set(0);
  }, [mode, pools, buildDeck, dragX, dragY]);

  const stepCard = useCallback((delta) => {
    if (deck.length <= 1) return;
    setActiveIndex((prev) => (prev + delta + deck.length) % deck.length);
    dragX.set(0);
    dragY.set(0);
    swipeLockRef.current = false;
  }, [deck.length, dragX, dragY]);

  const goToCard = useCallback((targetIdx) => {
    if (deck.length <= 1 || targetIdx === activeIndex) return;
    setActiveIndex((targetIdx + deck.length) % deck.length);
    dragX.set(0);
    dragY.set(0);
    swipeLockRef.current = false;
  }, [activeIndex, deck.length, dragX, dragY]);

  const currentItem = deck.length > 0 ? deck[activeIndex % deck.length] : null;

  // 若列表数据缺简介，轻量异步补全当前焦点剧的公开简介
  useEffect(() => {
    if (!currentItem?.series_id) {
      setDetailDesc('');
      return undefined;
    }
    if (currentItem.descText) {
      setDetailDesc(currentItem.descText);
      return undefined;
    }
    let cancelled = false;
    setDetailDesc('');
    const fn = window.electronAPI?.getPublicDetails;
    if (typeof fn === 'function') {
      fn(currentItem.series_id)
        .then((res) => {
          if (cancelled) return;
          const desc = res?.description || res?.data?.description || res?.intro || '';
          if (desc) setDetailDesc(String(desc).trim());
        })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [currentItem?.series_id, currentItem?.descText]);

  const playDrama = useCallback((item) => {
    if (!item?.series_id) return;
    onNavigate?.('recommend', {
      playSeriesId: item.series_id,
      title: item.series_title || '',
      cover: item.cover || '',
    });
  }, [onNavigate]);

  const openDetail = useCallback((item) => {
    if (!item?.series_id) return;
    onNavigate?.('detail', {
      seriesId: item.series_id,
      fromPage: 'gravity',
      seriesTitle: item.series_title || '',
      cover: item.cover || '',
    });
  }, [onNavigate]);

  // 键盘左右切卡 + Enter 播放
  useEffect(() => {
    if (!active || deck.length === 0) return undefined;
    const onKeyDown = (event) => {
      if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepCard(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepCard(-1);
      } else if (event.key === 'Enter' && currentItem && !event.target?.closest?.('button')) {
        event.preventDefault();
        openDetail(currentItem);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, deck.length, stepCard, currentItem, openDetail]);

  // 顶部主卡拖拽手势：拖动时 1:1 跟手；松手根据速度/位移物理甩出或弹簧回弹
  const bindDrag = useDrag(
    ({ down, movement: [mx, my], velocity: [vx], direction: [dx], tap }) => {
      if (swipeLockRef.current) return;
      if (tap && currentItem) {
        openDetail(currentItem);
        return;
      }
      if (down) {
        // 1:1 跟手位移，Y 轴轻微阻尼防跑偏
        dragX.set(mx);
        dragY.set(my * 0.16);
        return;
      }
      const triggered = Math.abs(mx) > 72 || vx > 0.36;
      if (triggered && deck.length > 1) {
        const goNext = mx < 0 || (Math.abs(mx) <= 72 && dx < 0);
        swipeLockRef.current = true;
        const exitX = goNext ? -280 : 280;
        animate(dragY, 0, { duration: 0.14, ease: [0.23, 1, 0.32, 1] });
        animate(dragX, exitX, {
          duration: 0.14,
          ease: [0.23, 1, 0.32, 1],
          onComplete: () => stepCard(goNext ? 1 : -1),
        });
      } else {
        animate(dragX, 0, { type: 'spring', stiffness: 460, damping: 34, mass: 0.6 });
        animate(dragY, 0, { type: 'spring', stiffness: 460, damping: 34, mass: 0.6 });
      }
    },
    { filterTaps: true, axis: 'lock' },
  );

  // 滚轮切卡（更跟手的 170ms 节流）
  const handleWheel = useCallback((event) => {
    if (deck.length <= 1 || swipeLockRef.current) return;
    const dy = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (Math.abs(dy) < 12) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 170) return;
    wheelLockRef.current = now;
    stepCard(dy > 0 ? 1 : -1);
  }, [deck.length, stepCard]);

  // Apple Card 金属扫光坐标
  const handlePointerMove = useCallback((event) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * 100;
    const py = ((event.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty('--glare-x', `${px.toFixed(1)}%`);
    el.style.setProperty('--glare-y', `${py.toFixed(1)}%`);
  }, []);

  const emptyText = useMemo(() => {
    if (mode === 'watchlist') return '追剧清单还是空的，先去片库或榜单收藏几部吧';
    return '当前分类暂无可翻阅短剧，点「再抽一组」重试';
  }, [mode]);

  return (
    <section className="roam-root" aria-label={t('漫游翻卡发现')} onWheel={handleWheel}>
      {/* 动态随焦点剧切换的电影氛围背景（低开销淡入淡出，无常驻全屏 blur） */}
      <div className="roam-ambient" aria-hidden="true">
        <AnimatePresence mode="sync">
          {active && currentItem?.cover && (
            <m.div
              key={currentItem.series_id}
              className="roam-ambient-art"
              initial={{ opacity: 0, scale: 1.12 }}
              animate={{ opacity: 0.22, scale: 1.06 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}
            >
              <CoverImage
                src={currentItem.cover}
                alt=""
                thumbWidth={240}
                className="roam-ambient-img"
              />
            </m.div>
          )}
        </AnimatePresence>
        <div className="roam-ambient-vignette" />
      </div>

      {loading && deck.length === 0 ? (
        <div className="roam-state" role="status">
          <Sparkles size={20} className="spin" aria-hidden="true" />
          <span>{t('正在准备今晚片单…')}</span>
        </div>
      ) : error && deck.length === 0 ? (
        <div className="roam-state is-error" role="alert">
          <span>{t(error)}</span>
          <button type="button" className="roam-secondary-btn" onClick={() => loadPools(true)}>
            {t('重新加载')}
          </button>
        </div>
      ) : deck.length === 0 ? (
        <div className="roam-state">
          <span>{t(emptyText)}</span>
          <button
            type="button"
            className="roam-secondary-btn"
            onClick={() => (mode === 'watchlist' ? onNavigate?.('browse') : loadPools(true))}
          >
            {t(mode === 'watchlist' ? '去逛片库' : '重新加载')}
          </button>
        </div>
      ) : (
        <div className="roam-split">
          {/* 左侧：唱片式扇形卡叠 */}
          <div className="roam-deck-col">
            <div className="roam-deck-stage" aria-live="polite">
              {FAN_OFFSETS.map((offset) => {
                if (deck.length < 2 && offset !== 0) return null;
                if (deck.length < 4 && Math.abs(offset) === 2) return null;
                const itemIdx = (activeIndex + offset + deck.length) % deck.length;
                const item = deck[itemIdx];
                const pose = FAN_POSE[offset];
                const isFront = offset === 0;
                const isHovered = !isFront && hoveredOffset === offset;

                return (
                  <m.div
                    key={item.series_id}
                    ref={isFront ? cardRef : undefined}
                    className={`roam-card ${isFront ? 'is-front' : 'is-back'}`}
                    style={
                      isFront
                        ? { zIndex: pose.zIndex, x: dragX, y: dragY, rotate: dragRotate, scale: dragScale }
                        : { zIndex: isHovered ? 26 : pose.zIndex }
                    }
                    initial={false}
                    animate={{
                      x: isFront ? undefined : pose.x,
                      y: isFront ? undefined : (isHovered ? pose.y - 18 : pose.y),
                      rotate: isFront ? undefined : (isHovered ? pose.rotate * 0.6 : pose.rotate),
                      scale: isFront ? undefined : (isHovered ? pose.scale + 0.045 : pose.scale),
                      opacity: isHovered ? 1 : pose.opacity,
                    }}
                    transition={{ type: 'spring', stiffness: 320, damping: 30, mass: 0.75 }}
                    onMouseEnter={() => { if (!isFront) setHoveredOffset(offset); }}
                    onMouseLeave={() => { if (!isFront) setHoveredOffset(null); }}
                    onPointerMove={isFront ? handlePointerMove : undefined}
                    onClick={() => { if (!isFront) stepCard(offset); }}
                    {...(isFront ? bindDrag() : {})}
                    role="button"
                    tabIndex={isFront ? 0 : -1}
                    aria-label={isFront ? `${item.series_title}，拖动或按左右方向键切卡` : `切换到 ${item.series_title}`}
                  >
                    <CoverImage
                      src={item.cover}
                      alt={item.series_title}
                      className="roam-card-img"
                      thumbWidth={420}
                      draggable={false}
                      fallback={<CoverFallback title={item.series_title} />}
                    />
                    <div className="roam-card-scrim" aria-hidden="true" />
                    <m.div
                      className="roam-card-dim"
                      aria-hidden="true"
                      initial={false}
                      animate={{ opacity: isFront ? 0 : (isHovered ? 0.08 : (1 - pose.brightness)) }}
                      transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                    />
                    {isFront && <div className="roam-card-glare" aria-hidden="true" />}

                    {isFront && (
                      <>
                        <m.span className="roam-swipe-hint is-prev" style={{ opacity: prevHintOpacity }}>
                          {t('上一部')}
                        </m.span>
                        <m.span className="roam-swipe-hint is-next" style={{ opacity: nextHintOpacity }}>
                          {t('下一部')}
                        </m.span>
                      </>
                    )}

                    <span className={`roam-card-tag ${isFront ? 'is-front' : ''}`}>
                      {item.genreLabel || t('短剧')}
                    </span>

                    <div className="roam-card-caption">
                      <strong>{item.series_title}</strong>
                      {item.total > 0 && <span>{t(`全 ${item.total} 集`)}</span>}
                    </div>
                  </m.div>
                );
              })}
            </div>

            <div className="roam-deck-nav">
              <button
                type="button"
                className="roam-nav-circle"
                aria-label={t('上一部')}
                title={t('上一部 (←)')}
                onClick={() => stepCard(-1)}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <div className="roam-dots" role="tablist" aria-label={t('当前卡位')}>
                {deck.map((item, idx) => (
                  <button
                    key={item.series_id}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeIndex}
                    aria-label={t('切换到第 {0} 部：{1}', [idx + 1, item.series_title])}
                    className={`roam-dot ${idx === activeIndex ? 'is-active' : ''}`}
                    onClick={() => goToCard(idx)}
                  />
                ))}
              </div>
              <button
                type="button"
                className="roam-nav-circle"
                aria-label={t('下一部')}
                title={t('下一部 (→)')}
                onClick={() => stepCard(1)}
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
            <p className="roam-gesture-tip">
              <span className="roam-counter-inline">{String(activeIndex + 1).padStart(2, '0')} / {String(deck.length).padStart(2, '0')}</span>
              <span>· {t('拖拽甩卡 · 滚轮 · 方向键 ← →')}</span>
            </p>
          </div>

          {/* 右侧：当前焦点剧信息与动作台 */}
          <div className="roam-info-col">
            <AnimatePresence mode="wait">
              {currentItem && (
                <m.div
                  key={currentItem.series_id}
                  className="roam-info-inner"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                >
                  <div className="roam-eyebrow">
                    <span className="roam-index-num">{String(activeIndex + 1).padStart(2, '0')}</span>
                    <span className="roam-badge-primary">{currentItem.genreLabel || t('短剧')}</span>
                    {currentItem.total > 0 && <span className="roam-meta-sep">{t(`全 ${currentItem.total} 集`)}</span>}
                    {currentItem.heatLabel && <span className="roam-meta-sep">· {currentItem.heatLabel}</span>}
                  </div>

                  <h2 className="roam-title">{currentItem.series_title}</h2>

                  <p className="roam-desc">
                    {detailDesc || t('点击「查看详情」浏览完整选集与剧情，或直接开始播放。')}
                  </p>

                  <div className="roam-actions">
                    <button
                      type="button"
                      className="roam-primary-btn"
                      onClick={() => playDrama(currentItem)}
                    >
                      <Play size={15} style={{ fill: 'currentColor' }} aria-hidden="true" />
                      <span>{t('立即播放')}</span>
                    </button>
                    <button
                      type="button"
                      className="roam-secondary-btn"
                      onClick={() => openDetail(currentItem)}
                    >
                      {t('查看详情')}
                    </button>
                    <button
                      type="button"
                      className="roam-ghost-btn"
                      onClick={() => stepCard(1)}
                    >
                      <span>{t('跳过下一部')}</span>
                      <SkipForward size={14} aria-hidden="true" />
                    </button>
                  </div>
                </m.div>
              )}
            </AnimatePresence>

            <div className="roam-filter-bar">
              <div className="roam-modes" role="tablist" aria-label={t('片单分类')}>
                {ROAM_MODES.map((item) => {
                  const selected = mode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={`roam-mode-chip ${selected ? 'is-active' : ''}`}
                      onClick={() => setMode(item.id)}
                    >
                      {t(item.label)}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="roam-shuffle-btn"
                disabled={loading}
                onClick={handleShuffle}
              >
                <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
                <span>{t('再抽一组')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
