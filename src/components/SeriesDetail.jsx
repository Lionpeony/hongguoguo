import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import pageCss from './design/detail.css?raw';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import useSeriesSeasons, { extractSeasonBadge, extractSeasonNumber } from './useSeriesSeasons';

// 剧集详情：设计稿外观 + 真实数据（watchHistory / getPublicDetails / searchResolve / browseList / playSeries）。
const FOLLOW_KEY = 'hongguo:detail-following:v1';
const PAGE_SIZE = 100;

const pad = (n) => (n < 10 ? '0' + n : String(n));
const playableEp = (ep) => ep && ep.vid && Number.isSafeInteger(ep.vid_index) && ep.vid_index > 0 && !ep.locked;

const readFollowing = () => {
  try {
    const arr = JSON.parse(window.localStorage.getItem(FOLLOW_KEY) || '[]');
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch { return new Set(); }
};
const writeFollowing = (set) => {
  try { window.localStorage.setItem(FOLLOW_KEY, JSON.stringify([...set])); } catch {}
};

export default function SeriesDetail({ onNavigate, target }) {
  const [seriesId, setSeriesId] = useState(() => String(target?.seriesId || ''));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [publicInfo, setPublicInfo] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [title, setTitle] = useState(() => target?.title || '');
  const [cover, setCover] = useState(() => target?.cover || '');
  const [coverBroken, setCoverBroken] = useState(false);
  const [currentEpisode, setCurrentEpisode] = useState(1);
  const [page, setPage] = useState(0);
  const [view, setView] = useState('grid');
  const [expanded, setExpanded] = useState(false);
  const [jump, setJump] = useState('');
  const [guess, setGuess] = useState([]);
  const [favorite, setFavorite] = useState(false);
  const [following, setFollowing] = useState(readFollowing);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const scrollRef = useRef(null);
  const reqRef = useRef(0);
  const { seasons } = useSeriesSeasons(seriesId, { seriesTitle: title });

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // 无明确目标时，默认展示最近在追的一部（真实历史）。
  useEffect(() => {
    if (seriesId) return undefined;
    let alive = true;
    (async () => {
      try {
        const res = await window.electronAPI.getWatchHistory?.();
        const list = Array.isArray(res) ? res : (res?.results || []);
        const first = list.find((x) => !x?.completed) || list[0];
        const sid = String(first?.series_id || first?.seriesId || '');
        if (!alive) return;
        if (sid) setSeriesId(sid);
        else { setLoading(false); setError('还没有可展示的剧集，先去推荐流看一部吧。'); }
      } catch {
        if (alive) { setLoading(false); setError('加载失败，请稍后重试。'); }
      }
    })();
    return () => { alive = false; };
  }, [seriesId]);

  // 从推荐流/卡片带入的目标变化时切换剧集。
  useEffect(() => {
    const sid = String(target?.seriesId || '');
    if (!sid) return;
    setSeriesId((prev) => (prev === sid ? prev : sid));
    if (target?.title) setTitle(target.title);
    if (target?.cover) { setCover(target.cover); setCoverBroken(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.seriesId]);

  // 加载真实剧集数据 + 猜你喜欢。
  useEffect(() => {
    if (!seriesId) return undefined;
    let alive = true;
    const version = ++reqRef.current;
    setLoading(true); setError('');
    setPublicInfo(null); setEpisodes([]); setGuess([]); setExpanded(false); setPage(0);
    scrollRef.current?.scrollTo?.({ top: 0 });

    (async () => {
      try {
        const [publicRes, resolvedRes, historyRes] = await Promise.all([
          window.electronAPI.getPublicDetails?.(seriesId).catch(() => null),
          window.electronAPI.searchResolve?.(seriesId).catch(() => null),
          window.electronAPI.getWatchHistory?.().catch(() => null),
        ]);
        if (!alive || version !== reqRef.current) return;

        const eps = Array.isArray(resolvedRes?.data?.episodes) ? resolvedRes.data.episodes : [];
        const pub = publicRes?.success ? publicRes : (resolvedRes?.data || null);
        setPublicInfo(pub || null);
        setEpisodes(eps);

        const histList = Array.isArray(historyRes) ? historyRes : (historyRes?.results || []);
        const histItem = histList.find((x) => String(x?.series_id || x?.seriesId) === seriesId);
        const nextTitle = histItem?.series_title || histItem?.title
          || resolvedRes?.data?.series_title || pub?.series_title || pub?.title || '';
        const nextCover = histItem?.cover || pub?.cover || pub?.series_cover || resolvedRes?.data?.cover || '';
        if (nextTitle) setTitle(nextTitle);
        if (nextCover) { setCover(nextCover); setCoverBroken(false); }

        const resumeIdx = Number(histItem?.vid_index || histItem?.episodeIndex) || 0;
        const firstPlayable = eps.find(playableEp);
        setCurrentEpisode(resumeIdx || firstPlayable?.vid_index || 1);

        if (!eps.length && !pub) setError('暂未获取到该剧集信息。');
      } catch (e) {
        if (alive && version === reqRef.current) setError(e?.message || '加载剧集失败');
      } finally {
        if (alive && version === reqRef.current) setLoading(false);
      }
    })();

    (async () => {
      try {
        const g = await window.electronAPI.browseList?.({ source: 'hongguo', category: 'hot-drama', page: 1, forceRefresh: false });
        if (!alive || version !== reqRef.current) return;
        setGuess((g?.results || []).filter((it) => String(it.series_id) !== seriesId).slice(0, 4));
      } catch {}
    })();

    return () => { alive = false; };
  }, [seriesId]);

  // 收藏态与本机库实时同步（收藏后能在「收藏与上新/追剧与历史」看到）。
  useEffect(() => {
    const read = () => {
      try {
        const lib = readLocalLibrary();
        setFavorite((lib.items || []).some((it) => String(it.id) === seriesId && it.favorite));
      } catch {}
    };
    read();
    return subscribeLocalLibrary(read);
  }, [seriesId]);

  const total = episodes.length || Number(publicInfo?.total) || Number(publicInfo?.episode_count) || 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageEps = useMemo(
    () => episodes.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [episodes, safePage],
  );
  const tags = Array.isArray(publicInfo?.tags) ? publicInfo.tags : [];
  const description = publicInfo?.description || '';
  const rating = Number(publicInfo?.rating) || 0;
  const isFollowed = favorite;
  const seasonTabs = useMemo(() => {
    const map = new Map();
    if (seriesId) map.set(String(seriesId), { series_id: seriesId, series_title: title });
    for (const s of seasons) if (s?.series_id) map.set(String(s.series_id), s);
    return [...map.values()].sort((a, b) => {
      const na = extractSeasonNumber(a.series_title);
      const nb = extractSeasonNumber(b.series_title);
      if (na && nb && na !== nb) return na - nb;
      if (na && !nb) return -1;
      if (!na && nb) return 1;
      return String(a.series_title || '').localeCompare(String(b.series_title || ''), 'zh-CN');
    });
  }, [seasons, seriesId, title]);

  const playEpisode = useCallback(async (vidIndex, resume) => {
    if (!seriesId) return;
    try {
      let res = await window.electronAPI.playSeries?.({ seriesId, vidIndex, resume });
      if (res && res.success === false && res.code === 'SERIES_NOT_FOUND') {
        await window.electronAPI.searchResolve?.(seriesId).catch(() => {});
        res = await window.electronAPI.playSeries?.({ seriesId, vidIndex, resume });
      }
      if (res && res.success === false) throw new Error(res.error || '打开播放失败');
      onNavigate?.('player');
    } catch (e) {
      showToast(e?.message || '打开播放失败');
    }
  }, [seriesId, onNavigate, showToast]);

  const selectEpisode = (ep) => {
    if (!playableEp(ep)) { showToast('该集暂不可播放'); return; }
    setCurrentEpisode(ep.vid_index);
    playEpisode(ep.vid_index, false);
  };

  const handleJump = () => {
    const val = parseInt(jump, 10);
    if (Number.isNaN(val) || val < 1 || val > total) {
      showToast(`请输入 1 至 ${total || 0} 之间的集数`);
      return;
    }
    setPage(Math.floor((val - 1) / PAGE_SIZE));
    setCurrentEpisode(val);
    showToast(`已定位到第 ${pad(val)} 集`);
  };

  const toggleFavorite = () => {
    if (!seriesId) return;
    const want = !favorite;
    try {
      const next = saveLocalSeries({ id: seriesId, title, cover, favorite: want });
      if (next?.error) throw new Error(next.error);
      setFavorite(want);
      showToast(want ? '已收藏该短剧' : '已取消收藏');
    } catch (e) { showToast(e?.message || '收藏失败，请重试'); }
  };

  const toggleFollow = () => toggleFavorite();

  const openGuess = (item) => {
    const sid = String(item?.series_id || '');
    if (!sid || sid === seriesId) return;
    setSeriesId(sid);
  };

  return (
    <>
      <style>{pageCss}</style>
      <div className="min-h-[1024px] w-screen bg-black flex items-center justify-center overflow-hidden p-0 md:p-4"
        style={{ width: '100vw', height: '100vh', minHeight: 0, overflow: 'hidden' }}>
        <div className="relative w-full max-w-[1600px] max-h-[1024px] cinema-canvas overflow-hidden shadow-2xl border border-white/5"
          style={{ aspectRatio: '16 / 9' }}>
          <div className="pointer-events-none absolute inset-0 cinema-grain opacity-60 z-0" />
          <div className="relative z-10 w-full h-full overflow-y-auto artboard-scroll" ref={scrollRef}>

            {/* 1) TOP BAR */}
            <header className="sticky top-0 z-40 w-full bg-surface-container-lowest/85 backdrop-blur-xl px-8 py-3.5 flex items-center justify-between border-b border-white/5">
              <button type="button" onClick={() => onNavigate?.('recommend')}
                className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-surface/60 backdrop-blur-md border border-white/10 text-on-surface/90 hover:text-on-surface hover:bg-surface-container-high transition-all duration-200 active:scale-95 font-label-md text-label-md">
                <span className="material-symbols-outlined text-[18px]">arrow_back</span>
                <span>返回</span>
              </button>
              <div className="flex items-center gap-2.5">
                <button type="button" onClick={toggleFollow}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-surface/60 backdrop-blur-md border border-white/10 text-on-surface/90 hover:bg-surface-container-high transition-all duration-200 active:scale-95 font-label-md text-label-md">
                  <span className="material-symbols-outlined text-[17px]" style={{ fontVariationSettings: isFollowed ? "'FILL' 1" : "'FILL' 0" }}>notifications</span>
                  <span>{isFollowed ? '已追更' : '追更'}</span>
                </button>
                <button type="button" onClick={toggleFavorite}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-surface/60 backdrop-blur-md border border-white/10 text-on-surface/90 hover:bg-surface-container-high transition-all duration-200 active:scale-95 font-label-md text-label-md">
                  <span className="material-symbols-outlined text-[17px]" style={{ fontVariationSettings: favorite ? "'FILL' 1" : "'FILL' 0" }}>bookmark</span>
                  <span>{favorite ? '已收藏' : '收藏'}</span>
                </button>
              </div>
            </header>

            {loading ? (
              <div className="flex flex-col items-center justify-center gap-3" style={{ height: 'calc(100% - 64px)' }}>
                <div className="w-10 h-10 rounded-full border-2 border-white/15 border-t-primary-container animate-spin" />
                <span className="font-body-md text-body-md text-on-surface/60">正在加载剧集…</span>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center gap-4 px-8 text-center" style={{ height: 'calc(100% - 64px)' }}>
                <span className="material-symbols-outlined text-[40px] text-on-surface/40">movie</span>
                <p className="font-body-md text-body-md text-on-surface/70">{error}</p>
                <button type="button" onClick={() => onNavigate?.('recommend')}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-primary-container text-on-primary-container hover:bg-secondary-container transition-all duration-200 active:scale-95 font-label-md text-label-md">
                  <span className="material-symbols-outlined text-[20px]">arrow_back</span>
                  <span>返回推荐流</span>
                </button>
              </div>
            ) : (
              <main className="max-w-[1280px] mx-auto px-10 pb-16 animate-fade-rise pt-5 space-y-8">
                {/* 2) HERO */}
                <section className="flex flex-col md:flex-row items-start gap-9">
                  <div className="shrink-0 w-52">
                    <div className="relative w-full aspect-[2/3] rounded-xl overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.85)] border border-white/10 bg-surface-container">
                      {cover && !coverBroken
                        ? <img alt={title} className="w-full h-full object-cover" src={cover} onError={() => setCoverBroken(true)} />
                        : <div className="w-full h-full flex items-center justify-center text-on-surface/30"><span className="material-symbols-outlined text-[48px]">movie</span></div>}
                    </div>
                  </div>
                  <div className="flex-1 max-w-3xl pt-1">
                    <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight">
                      {title || '短剧详情'}
                    </h1>
                    <p className="mt-2.5 font-body-md text-body-md text-on-surface/65">
                      {total > 0 ? `全${total}集 · 当前第${currentEpisode}集` : '集数待更新'}
                    </p>
                    {(rating > 0 || tags.length > 0) && (
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        {rating > 0 && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container font-label-sm text-label-sm">
                            <span className="material-symbols-outlined text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>
                            <span>{rating}分</span>
                          </span>
                        )}
                        {tags.map((tag) => (
                          <span key={tag} className="px-3 py-1 rounded-full border border-white/15 text-on-surface/80 font-label-sm text-label-sm">{tag}</span>
                        ))}
                      </div>
                    )}
                    {description && (
                      <div className="mt-4">
                        <div className="font-label-md text-label-md text-on-surface/60 mb-1.5">简介</div>
                        <p className={`font-body-md text-body-md text-on-surface/75 leading-relaxed ${expanded ? '' : 'line-clamp-3'}`}>
                          {description}
                        </p>
                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          <button type="button" onClick={() => playEpisode(currentEpisode, true)}
                            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-primary-container text-on-primary-container hover:bg-secondary-container transition-all duration-200 active:scale-95 shadow-[0_8px_24px_rgba(229,9,20,0.35)] font-label-md text-label-md">
                            <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>play_arrow</span>
                            <span>继续播放 第{pad(currentEpisode)}集</span>
                          </button>
                          <button type="button" onClick={() => setExpanded((v) => !v)}
                            className="inline-flex items-center gap-1 px-4 py-2.5 rounded-full bg-surface/60 backdrop-blur-md border border-white/10 text-on-surface/80 hover:text-on-surface hover:bg-surface-container-high transition-all duration-200 font-label-md text-label-md">
                            <span>{expanded ? '收起' : '展开'}</span>
                            <span className="material-symbols-outlined text-[16px]">{expanded ? 'expand_less' : 'expand_more'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                    {!description && (
                      <div className="mt-4">
                        <button type="button" onClick={() => playEpisode(currentEpisode, true)}
                          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-primary-container text-on-primary-container hover:bg-secondary-container transition-all duration-200 active:scale-95 shadow-[0_8px_24px_rgba(229,9,20,0.35)] font-label-md text-label-md">
                          <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>play_arrow</span>
                          <span>继续播放 第{pad(currentEpisode)}集</span>
                        </button>
                      </div>
                    )}
                  </div>
                </section>

                {/* 3) 选集 */}
                <section className="w-full space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b border-white/5">
                    <div className="flex items-center gap-6">
                      <h2 className="font-headline-sm text-headline-sm text-on-surface mr-2">选集</h2>
                      <div className="flex items-center gap-5 overflow-x-auto">
                        {seasonTabs.map((s, idx) => {
                          const active = String(s.series_id) === String(seriesId);
                          return (
                            <button key={s.series_id} type="button"
                              onClick={() => { const sid = String(s.series_id); if (sid && sid !== seriesId) setSeriesId(sid); }}
                              className={`pb-2 font-title-md text-title-md whitespace-nowrap transition-colors border-b-2 ${active ? 'text-on-surface border-primary-container' : 'text-on-surface/65 hover:text-on-surface/85 border-transparent'}`}>
                              {extractSeasonBadge(s.series_title, idx)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center bg-surface-container/80 border border-white/10 rounded-lg p-0.5">
                        <button type="button" title="网格视图" onClick={() => setView('grid')}
                          className={`p-1.5 rounded-md transition-colors ${view === 'grid' ? 'bg-surface-container-high text-on-surface' : 'text-on-surface/65 hover:text-on-surface'}`}>
                          <span className="material-symbols-outlined text-[16px]">grid_view</span>
                        </button>
                        <button type="button" title="列表视图" onClick={() => setView('list')}
                          className={`p-1.5 rounded-md transition-colors ${view === 'list' ? 'bg-surface-container-high text-on-surface' : 'text-on-surface/65 hover:text-on-surface'}`}>
                          <span className="material-symbols-outlined text-[16px]">format_list_bulleted</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 ml-1">
                        <input value={jump} onChange={(e) => setJump(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleJump(); }}
                          className="w-24 px-2.5 py-1 rounded-lg bg-surface-container-lowest border border-white/10 text-on-surface placeholder:text-on-surface/35 focus:outline-none focus:border-primary-container font-body-md text-body-md"
                          max={total || undefined} min="1" placeholder="跳转集数" type="number" />
                        <button type="button" onClick={handleJump}
                          className="px-3 py-1 rounded-lg bg-surface-container/90 border border-white/10 text-on-surface/85 hover:text-on-surface hover:bg-surface-container-high transition-colors font-label-md text-label-md">定位</button>
                      </div>
                    </div>
                  </div>

                  {/* 区间跳页 */}
                  {pageCount > 1 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {Array.from({ length: pageCount }, (_, i) => {
                        const rStart = i * PAGE_SIZE + 1;
                        const rEnd = Math.min((i + 1) * PAGE_SIZE, total);
                        const active = safePage === i;
                        return (
                          <button key={rStart} type="button" onClick={() => setPage(i)}
                            className={`px-3.5 py-1 rounded-full font-label-sm text-label-sm tabular-nums transition-colors ${active ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container/80 border border-white/10 text-on-surface/70 hover:text-on-surface hover:bg-surface-container-high'}`}>
                            {rStart}-{rEnd}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* 网格 */}
                  <div className={`grid grid-cols-10 gap-2.5 py-1.5 ${view === 'grid' ? '' : 'hidden'}`}>
                    {pageEps.map((ep) => {
                      const isCurrent = ep.vid_index === currentEpisode;
                      const isWatched = ep.vid_index < currentEpisode;
                      const canPlay = playableEp(ep);
                      return (
                        <button key={ep.vid || ep.vid_index} type="button" onClick={() => selectEpisode(ep)}
                          disabled={!canPlay}
                          className={`ep-tile relative h-11 rounded-lg bg-surface-container/70 flex items-center justify-center transition-all duration-200 select-none border ${isCurrent ? 'border-primary-container ep-tile-current' : 'border-white/10'} ${canPlay ? '' : 'opacity-40'}`}>
                          <span className={`font-label-md text-label-md tabular-nums ${isWatched ? 'text-on-surface/65' : 'text-on-surface'}`}>{pad(ep.vid_index)}</span>
                          {isCurrent && <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-primary-container" />}
                          {isWatched && !isCurrent && <span className="material-symbols-outlined absolute bottom-1 right-1 text-[12px] text-on-surface/45">check</span>}
                        </button>
                      );
                    })}
                  </div>

                  {/* 列表 */}
                  <div className={`max-h-72 overflow-y-auto artboard-scroll rounded-xl border border-white/10 bg-surface-container-low/60 divide-y divide-white/5 leading-relaxed py-1 ${view === 'list' ? '' : 'hidden'}`}>
                    {pageEps.map((ep) => {
                      const isCurrent = ep.vid_index === currentEpisode;
                      const isWatched = ep.vid_index < currentEpisode;
                      const canPlay = playableEp(ep);
                      return (
                        <button key={ep.vid || ep.vid_index} type="button" onClick={() => selectEpisode(ep)}
                          disabled={!canPlay}
                          className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors ${isCurrent ? 'bg-white/5' : 'hover:bg-white/[0.03]'} ${canPlay ? '' : 'opacity-40'}`}>
                          <div className={`flex items-center gap-4 font-body-md text-body-md tabular-nums ${isWatched ? 'text-on-surface/45' : 'text-on-surface'}`}>
                            <span>第 {pad(ep.vid_index)} 集</span>
                          </div>
                          <div className="flex items-center">
                            {isCurrent && <span className="w-2 h-2 rounded-full bg-primary-container" />}
                            {isWatched && !isCurrent && <span className="material-symbols-outlined text-[16px] text-on-surface/45">check</span>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 4) 猜你喜欢 */}
                {guess.length > 0 && (
                  <section className="w-full space-y-4">
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">猜你喜欢</h2>
                    <div className="grid grid-cols-4 gap-5">
                      {guess.map((item) => {
                        const category = (Array.isArray(item.tags) && item.tags[0]) || item.category || item.content_type || '';
                        return (
                          <div key={item.series_id} className="group cursor-pointer" onClick={() => openGuess(item)}>
                            <div className="relative w-full aspect-[2/3] rounded-xl overflow-hidden border border-white/10 bg-surface-container transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-[0_16px_36px_rgba(0,0,0,0.85)]">
                              {item.cover
                                ? <img alt={item.series_title} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" src={item.cover} />
                                : <div className="w-full h-full flex items-center justify-center text-on-surface/30"><span className="material-symbols-outlined text-[40px]">movie</span></div>}
                            </div>
                            <div className="mt-2.5 flex items-center justify-between gap-2">
                              <span className="font-title-md text-title-md text-on-surface truncate">{item.series_title}</span>
                              {category && <span className="shrink-0 px-2 py-0.5 rounded bg-surface-container border border-white/10 font-label-sm text-label-sm text-on-surface/65">{category}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </main>
            )}
          </div>
        </div>
      </div>

      {/* Toast */}
      <div className={`pointer-events-none fixed bottom-8 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-surface-container-highest border border-white/10 text-on-surface font-body-md text-body-md shadow-2xl transition-opacity duration-200 ${toast ? 'opacity-100' : 'opacity-0'}`}>
        {toast || ' '}
      </div>
    </>
  );
}
