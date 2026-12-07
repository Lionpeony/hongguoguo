import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { rankSearchResults } from './searchRanking.mjs';
import {
  clearSearchHistory, readSearchHistory, rememberCatalogTitles,
  removeSearchTerm, saveSearchTerm,
} from '../searchHistory';
import CoverImage from './CoverImage';
import { Film, Play, RefreshCw, Search, X } from './icons';

const searchMemoryCache = new Map();
const SEARCH_CACHE_TTL_MS = 3 * 60 * 1000;

export default function DiscoverSearchSheet({
  active = true,
  query = '',
  nonce = 0,
  onSelectQuery,
  onClose,
  onNavigate,
}) {
  useLanguage();
  const { sources: mediaSources, loading: sourcesLoading } = useMediaSources();
  const [sourceFilter, setSourceFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const [more, setMore] = useState({});
  const [searchedKeyword, setSearchedKeyword] = useState('');
  const [pickingId, setPickingId] = useState('');
  const [seriesCluster, setSeriesCluster] = useState(null);
  const [clusterTab, setClusterTab] = useState('seasons'); // 'seasons' | 'sameIp'
  const [history, setHistory] = useState(() => {
    try { return readSearchHistory(); } catch { return []; }
  });

  const requestVersion = useRef(0);
  const activeSearchKey = useRef('');

  const runSearch = useCallback(async (rawKeyword) => {
    const kw = String(rawKeyword || '').trim();
    if (!kw) {
      setResults(null);
      setSearchedKeyword('');
      setError('');
      setMore({});
      activeSearchKey.current = '';
      return;
    }
    if (sourcesLoading) return;
    const key = `${kw}`;
    if (activeSearchKey.current === key && results !== null) return;
    activeSearchKey.current = key;

    const cached = searchMemoryCache.get(key);
    if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
      setSearchedKeyword(kw);
      setResults(cached.results);
      setMore(cached.more || {});
      setSeriesCluster(cached.seriesCluster || null);
      setClusterTab('seasons');
      setError('');
      setLoading(false);
      return;
    }

    const request = ++requestVersion.current;
    setLoading(true);
    setError('');
    setResults(null);
    setSeriesCluster(null);
    setClusterTab('seasons');
    setMore({});
    setSearchedKeyword(kw);

    const targetSources = mediaSources.length ? mediaSources.map(s => s.id) : ['hongguo'];
    const settled = new Array(targetSources.length);
    let safetyTimer = null;
    let clusterTriggeredForId = '';

    const triggerCluster = (ranked) => {
      const lead = ranked.find(item => /^\d{6,30}$/.test(String(item?.series_id || '')) && (!item.source || item.source === 'hongguo'));
      if (!lead || clusterTriggeredForId === String(lead.series_id) || !window.electronAPI?.findSeriesSequels) return;
      clusterTriggeredForId = String(lead.series_id);
      window.electronAPI.findSeriesSequels(lead.series_id).then(async rel => {
        if (request !== requestVersion.current || !rel?.officialRelated) return;
        const seasonsList = Array.isArray(rel.results) ? rel.results : [];
        const sameIpList = Array.isArray(rel.sameIpWorks) ? rel.sameIpWorks : [];
        if (!seasonsList.length && !sameIpList.length) return;
        const leadItem = {
          ...lead,
          seasonBadge: rel.leadBadge || '第1季',
          seasonNumber: Number((String(lead.series_title || '').match(/第?(\d{1,3})[季部]/) || [])[1]) || 1,
          upcoming: false,
        };
        const mergedSeasons = [leadItem, ...seasonsList.filter(s => String(s.series_id) !== String(lead.series_id))]
          .sort((a, b) => (Number(a.seasonNumber) || 999) - (Number(b.seasonNumber) || 999));
        if (window.electronAPI?.getPlaybackPosition) {
          await Promise.all(mergedSeasons.map(async s => {
            if (s.upcoming) return;
            try {
              const pos = await window.electronAPI.getPlaybackPosition(String(s.series_id));
              if (pos?.vid_index > 0) s.watchedEpisode = Number(pos.vid_index);
            } catch {}
          }));
        }
        if (request !== requestVersion.current) return;
        const cluster = {
          title: lead.series_title,
          seasons: mergedSeasons,
          sameIpWorks: sameIpList,
        };
        setSeriesCluster(cluster);
        const prevCache = searchMemoryCache.get(key);
        if (prevCache) searchMemoryCache.set(key, { ...prevCache, seriesCluster: cluster });
      }).catch(() => {});
    };

    const buildOutput = (timedOut = false) => {
      const merged = [];
      const nextMore = {};
      const failures = [];
      targetSources.forEach((srcId, idx) => {
        const entry = settled[idx];
        if (!entry) {
          if (timedOut) failures.push(`${mediaSourceLabel(srcId, mediaSources)} 超时`);
          return;
        }
        if (entry.status === 'fulfilled') {
          const rows = Array.isArray(entry.value?.results) ? entry.value.results : [];
          merged.push(...rows.map(item => ({ ...item, source: srcId })));
          if (entry.value?.channel && entry.value.channel !== 'dom' && entry.value?.hasMore) {
            nextMore[srcId] = {
              channel: entry.value.channel,
              cursor: entry.value.cursor || null,
              page: entry.value.page || 1,
              hasMore: true,
            };
          }
        } else {
          failures.push(`${mediaSourceLabel(srcId, mediaSources)} 搜索失败`);
        }
      });
      return { merged, nextMore, failures };
    };

    const safetyPromise = new Promise(resolve => {
      safetyTimer = setTimeout(() => resolve('timeout'), 8000);
    });

    const tasks = targetSources.map((srcId, idx) =>
      window.electronAPI.searchSeries(kw, { source: srcId })
        .then(value => {
          settled[idx] = value?.success
            ? { status: 'fulfilled', value }
            : { status: 'rejected', reason: new Error(value?.error || '搜索失败') };
        })
        .catch(err => {
          settled[idx] = { status: 'rejected', reason: err };
        })
        .then(() => {
          if (request !== requestVersion.current) return;
          const { merged, nextMore } = buildOutput(false);
          if (merged.length) {
            const partialRanked = rankSearchResults(merged, kw);
            setResults(partialRanked);
            setMore(nextMore);
            setLoading(false); // 首个可用来源返回即出结果，不等慢源
            if (srcId === 'hongguo') triggerCluster(partialRanked);
          }
        })
    );

    await Promise.race([Promise.all(tasks), safetyPromise]);
    clearTimeout(safetyTimer);
    if (request !== requestVersion.current) return;

    const allDone = settled.every(Boolean);
    const { merged, nextMore, failures } = buildOutput(!allDone);
    rememberCatalogTitles(merged);
    if (merged.length || settled.some(e => e?.status === 'fulfilled')) {
      try { setHistory(saveSearchTerm(kw)); } catch {}
    }
    const ranked = rankSearchResults(merged, kw);
    setResults(ranked);
    setMore(nextMore);
    if (!merged.length && failures.length) setError(failures.join('；'));
    setLoading(false);
    triggerCluster(ranked);
    if (ranked.length) {
      if (searchMemoryCache.size > 20) searchMemoryCache.delete(searchMemoryCache.keys().next().value);
      searchMemoryCache.set(key, { ts: Date.now(), results: ranked, more: nextMore, seriesCluster: null });
    }
  }, [mediaSources, results, sourcesLoading]);

  useEffect(() => {
    if (!active) return;
    runSearch(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, query, nonce, sourcesLoading]);

  const loadMore = async () => {
    const entries = Object.entries(more).filter(([, state]) => state?.hasMore);
    if (!entries.length || moreLoading || !searchedKeyword) return;
    setMoreLoading(true);
    try {
      const responses = await Promise.all(entries.map(async ([srcId, state]) => {
        const res = await window.electronAPI.searchSeriesMore({
          source: srcId,
          keyword: searchedKeyword,
          channel: state.channel,
          cursor: state.cursor,
          page: (state.page || 1) + 1,
        });
        return [srcId, res];
      }));
      const additions = [];
      const nextMore = { ...more };
      for (const [srcId, res] of responses) {
        if (res?.success) {
          additions.push(...(res.results || []).map(item => ({ ...item, source: srcId })));
          nextMore[srcId] = res.hasMore
            ? { channel: res.channel || nextMore[srcId].channel, cursor: res.cursor || null, page: res.page || (nextMore[srcId].page + 1), hasMore: true }
            : { ...nextMore[srcId], hasMore: false };
        } else {
          nextMore[srcId] = { ...nextMore[srcId], hasMore: false };
        }
      }
      if (additions.length) {
        rememberCatalogTitles(additions);
        setResults(prev => {
          const seen = new Set((prev || []).map(item => `${item.source || ''}:${item.series_id}`));
          const merged = [...(prev || [])];
          for (const row of additions) {
            const key = `${row.source || ''}:${row.series_id}`;
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(row);
            }
          }
          return rankSearchResults(merged, searchedKeyword);
        });
      }
      setMore(nextMore);
    } catch {
      // keep existing results
    } finally {
      setMoreLoading(false);
    }
  };

  const playDirectly = async (item) => {
    if (!item?.series_id || pickingId) return;
    setPickingId(String(item.series_id));
    setError('');
    try {
      const resolved = await window.electronAPI.searchResolve(item.series_id, { contentType: item.content_type });
      if (!resolved?.success || !resolved.data) throw new Error(resolved?.error || '拉取分集失败');
      const first = (resolved.data.episodes || []).find(ep => !ep.locked);
      if (!first) throw new Error('该剧暂无可播放分集');
      const opened = await window.electronAPI.playSeries({ seriesId: resolved.data.series_id, resume: true });
      if (!opened?.success) throw new Error(opened?.error || '打开播放器失败');
      onClose?.();
      onNavigate?.('player');
    } catch (err) {
      const msg = String(err?.message || '');
      const unavailable = /404|分集列表不完整|空响应|尚未开放/.test(msg);
      setError(unavailable ? '该剧暂未上线或来源已下架，暂无法播放（可尝试其他版本）' : (msg || '播放失败，请重试'));
    } finally {
      setPickingId('');
    }
  };

  const visibleResults = useMemo(() => {
    if (!Array.isArray(results)) return null;
    if (sourceFilter === 'all') return results;
    return results.filter(item => item.source === sourceFilter);
  }, [results, sourceFilter]);

  const availableSources = useMemo(() => {
    if (!Array.isArray(results) || !results.length) return [];
    const ids = [...new Set(results.map(item => item.source).filter(Boolean))];
    return ids.map(id => ({ id, label: mediaSourceLabel(id, mediaSources) }));
  }, [mediaSources, results]);

  const hasMore = Object.values(more).some(s => s?.hasMore);

  return (
    <div className="flex flex-col gap-4 min-h-[320px]">
      {/* 顶部极简状态与来源筛选胶囊 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-white/65">
          {searchedKeyword ? (
            <>
              <span>{t('“{0}” 搜索结果', [searchedKeyword])}</span>
              {visibleResults && (
                <span className="px-2 py-0.5 rounded-full bg-white/[0.08] text-white/85 tabular-nums">
                  {t('共 {0} 部', [visibleResults.length])}
                </span>
              )}
            </>
          ) : (
            <span>{t('输入剧名关键词开始全网检索，点击卡片直接播放')}</span>
          )}
        </div>
        {availableSources.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setSourceFilter('all')}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                sourceFilter === 'all' ? 'bg-[#e50914] text-white' : 'bg-white/[0.07] text-white/70 hover:text-white'
              }`}
            >
              {t('全部')}
            </button>
            {availableSources.map(src => (
              <button
                key={src.id}
                type="button"
                onClick={() => setSourceFilter(src.id)}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  sourceFilter === src.id ? 'bg-[#e50914] text-white' : 'bg-white/[0.07] text-white/70 hover:text-white'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 未输入关键词时：轻量历史胶囊 */}
      {!searchedKeyword && (
        <div className="py-6 flex flex-col gap-4">
          {history.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-xs text-white/50">
                <span>{t('最近搜索')}</span>
                <button
                  type="button"
                  onClick={() => { try { clearSearchHistory(); setHistory([]); } catch {} }}
                  className="hover:text-white/80 cursor-pointer"
                >
                  {t('清除')}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {history.map(term => (
                  <span key={term} className="inline-flex items-center gap-1 pl-3 pr-1.5 py-1 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-xs text-white/85 transition-colors">
                    <button type="button" onClick={() => onSelectQuery?.(term)} className="cursor-pointer">{term}</button>
                    <button
                      type="button"
                      aria-label={t('删除 {0}', [term])}
                      onClick={() => { try { setHistory(removeSearchTerm(term)); } catch {} }}
                      className="w-4 h-4 rounded-full hover:bg-white/15 flex items-center justify-center text-white/50 hover:text-white cursor-pointer"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-center text-white/40">
            <Search size={28} />
            <p className="text-sm text-white/70 m-0">{t('好故事，从一个名字开始')}</p>
            <p className="text-xs m-0">{t('在上方搜索框输入剧名，结果将以海报墙形式展示，点击即可直接播放')}</p>
          </div>
        </div>
      )}

      {/* 加载态 */}
      {loading && (!visibleResults || !visibleResults.length) && (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-white/60 text-xs">
          <RefreshCw size={22} className="spin" />
          <span>{t('正在全网检索 “{0}”…', [searchedKeyword])}</span>
        </div>
      )}

      {/* 错误提示 */}
      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-[#e50914]/15 border border-[#e50914]/30 text-xs text-white/90">
          {error}
        </div>
      )}

      {/* 空结果 */}
      {!loading && searchedKeyword && visibleResults && visibleResults.length === 0 && (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-center text-white/45">
          <Search size={26} />
          <p className="text-sm text-white/75 m-0">{t('未找到与 “{0}” 相关的短剧', [searchedKeyword])}</p>
          <p className="text-xs m-0">{t('可以尝试更短的关键词，或检查网络/来源设置')}</p>
        </div>
      )}

      {/* 顶部系列剧聚合卡（对齐红果 App：正统系列 + 其他版本切换） */}
      {seriesCluster && (seriesCluster.seasons.length > 1 || seriesCluster.sameIpWorks.length > 0) && (
        <section className="rounded-2xl bg-[#1c1b1b]/90 border border-white/[0.08] p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-2 py-0.5 rounded-full bg-[#e50914]/15 text-[#e50914] text-[10px] font-semibold shrink-0">
                {t('系列剧')}
              </span>
              <h4 className="text-xs font-semibold text-white truncate m-0">{seriesCluster.title}</h4>
            </div>
            <div className="inline-flex items-center p-0.5 rounded-full bg-white/[0.06]">
              <button
                type="button"
                onClick={() => setClusterTab('seasons')}
                className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  clusterTab === 'seasons' ? 'bg-white text-[#111113] font-semibold' : 'text-white/65 hover:text-white'
                }`}
              >
                {t('正统系列')} ({seriesCluster.seasons.length})
              </button>
              {seriesCluster.sameIpWorks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setClusterTab('sameIp')}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                    clusterTab === 'sameIp' ? 'bg-white text-[#111113] font-semibold' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {t('其他版本')} ({seriesCluster.sameIpWorks.length})
                </button>
              )}
            </div>
          </div>

          <div className="flex gap-2.5 overflow-x-auto studio-x-scroll pb-1">
            {(clusterTab === 'seasons' ? seriesCluster.seasons : seriesCluster.sameIpWorks).map((work) => {
              const busy = pickingId === String(work.series_id);
              return (
                <button
                  key={work.series_id}
                  type="button"
                  disabled={work.upcoming || Boolean(pickingId)}
                  onClick={() => !work.upcoming && playDirectly(work)}
                  className={`group w-[108px] shrink-0 flex flex-col gap-1.5 text-left ${
                    work.upcoming ? 'opacity-75 cursor-default' : 'cursor-pointer'
                  }`}
                >
                  <div className="relative w-full aspect-[3/4] rounded-xl overflow-hidden bg-white/[0.05] border border-white/[0.07] group-hover:border-[#e50914]/60 transition-colors">
                    <CoverImage
                      src={work.cover}
                      alt={work.series_title}
                      className="w-full h-full object-cover object-top"
                      fallback={<div className="w-full h-full flex items-center justify-center text-white/25"><Film size={18} /></div>}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent" aria-hidden="true" />
                    <span className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                      work.upcoming ? 'bg-amber-500/85 text-black font-semibold' : 'bg-black/65 text-white/90'
                    }`}>
                      {work.upcoming ? t('待上线') : (work.seasonBadge || t('同IP'))}
                    </span>
                    {!work.upcoming && work.watchedEpisode > 0 && (
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[#e50914]/90 text-white text-[9px] font-medium">
                        {t('上次在看')}
                      </span>
                    )}
                    {!work.upcoming && (
                      <span className={`absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-[#e50914] text-white flex items-center justify-center transition-opacity ${
                        busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}>
                        {busy ? <RefreshCw size={11} className="spin" /> : <Play size={11} />}
                      </span>
                    )}
                  </div>
                  <div className="px-0.5">
                    <div className="text-[11px] font-medium text-white truncate">{work.series_title}</div>
                    <div className="text-[10px] text-white/45 truncate">
                      {work.upcoming
                        ? t('即将上线')
                        : work.watchedEpisode > 0
                          ? t('看到 {0} 集{1}', [work.watchedEpisode, work.episode_count > 0 ? `/${work.episode_count}集` : ''])
                          : (work.episode_count > 0 ? t('全 {0} 集', [work.episode_count]) : '')}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 3:4 海报墙网格：点击任意卡片直接进播放页 */}
      {visibleResults && visibleResults.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {visibleResults.map((item) => {
            const busy = pickingId === String(item.series_id);
            const srcName = mediaSourceLabel(item.source || 'hongguo', mediaSources);
            return (
              <article
                key={`${item.source || ''}:${item.series_id}`}
                onClick={() => playDirectly(item)}
                title={item.series_title}
                className="group relative aspect-[3/4] rounded-xl overflow-hidden bg-[#1c1b1b] border border-white/[0.06] hover:border-[#e50914]/60 hover:scale-[1.02] transition-all duration-200 cursor-pointer"
              >
                <CoverImage
                  src={item.cover}
                  alt={item.series_title}
                  className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                  fallback={<div className="w-full h-full flex items-center justify-center text-white/25"><Film size={24} /></div>}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" aria-hidden="true" />
                {srcName && (
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-[10px] text-white/80 border border-white/[0.08]">
                    {srcName}
                  </span>
                )}
                <span
                  className={`absolute bottom-12 right-2.5 w-9 h-9 rounded-full bg-[#e50914] text-white flex items-center justify-center shadow-lg transition-all duration-200 ${
                    busy ? 'opacity-100 scale-100' : 'opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0'
                  }`}
                >
                  {busy ? <RefreshCw size={15} className="spin" /> : <Play size={16} />}
                </span>
                <div className="absolute bottom-0 inset-x-0 px-3 py-2.5 flex flex-col gap-0.5">
                  <h3 className="text-[13px] font-semibold text-white truncate m-0 leading-snug">{item.series_title}</h3>
                  <span className="text-[11px] text-white/55 truncate">
                    {item.episode_count > 0 ? t('全 {0} 集', [item.episode_count]) : (item.tags?.[0] || t('点击播放'))}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 加载更多 */}
      {hasMore && visibleResults && visibleResults.length > 0 && (
        <div className="pt-1 pb-2 flex justify-center">
          <button
            type="button"
            disabled={moreLoading}
            onClick={loadMore}
            className="px-5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white/85 transition-colors cursor-pointer disabled:opacity-50"
          >
            {moreLoading ? t('正在加载更多…') : t('加载更多结果')}
          </button>
        </div>
      )}
    </div>
  );
}
