import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { normalizeSearchText } from './searchRanking.mjs';
import { extractSeasonBadge, extractSeasonNumber } from './useSeriesSeasons';
// 对齐 hongguoTV / hongguo-android：信任红果服务端原始召回与排序，仅按 series_id 去重并补全空字段，不在前端篡改顺序或删减结果。
const rankWithFilter = (list) => {
  const byId = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    if (!item?.series_id || !item?.series_title) continue;
    const id = String(item.series_id);
    const prev = byId.get(id);
    if (!prev) { byId.set(id, { ...item }); continue; }
    if (!prev.cover && item.cover) prev.cover = item.cover;
    if (!prev.episode_count && item.episode_count) prev.episode_count = item.episode_count;
    if (!prev.first_vid && item.first_vid) { prev.first_vid = item.first_vid; prev.first_vid_index = item.first_vid_index; }
    if (!prev.series_intro && item.series_intro) prev.series_intro = item.series_intro;
    if (!prev.tags?.length && item.tags?.length) prev.tags = item.tags;
  }
  return [...byId.values()];
};
import {
  clearSearchHistory, readSearchHistory, rememberCatalogTitles,
  removeSearchTerm, saveSearchTerm,
} from '../searchHistory';
import CoverImage from './CoverImage';
import CoverFallback from './CoverFallback';
import { Play, RefreshCw, Search, X } from './icons';

const searchMemoryCache = new Map();
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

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
  const [typeFilter, setTypeFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const [more, setMore] = useState({});
  const [searchedKeyword, setSearchedKeyword] = useState('');
  const [pickingId, setPickingId] = useState('');
  const [seriesCluster, setSeriesCluster] = useState(null);
  const [clusterTab, setClusterTab] = useState('seasons'); // 'seasons' | 'sameIp'
  const [clusterVisible, setClusterVisible] = useState(24);
  const [history, setHistory] = useState(() => {
    try { return readSearchHistory(); } catch { return []; }
  });

  const requestVersion = useRef(0);
  const activeSearchKey = useRef('');
  const coverHydrationTried = useRef(new Set());

  const runSearch = useCallback(async (rawKeyword) => {
    const kw = String(rawKeyword || '').trim();
    if (!kw) {
      requestVersion.current += 1;
      setResults(null);
      setSearchedKeyword('');
      setError('');
      setMore({});
      setSeriesCluster(null);
      setClusterTab('seasons');
      setPickingId('');
      setLoading(false);
      setMoreLoading(false);
      activeSearchKey.current = '';
      return;
    }
    if (sourcesLoading) return;
    const key = `${kw}`;
    if (activeSearchKey.current === key && results && results.length > 0 && !error) return;
    activeSearchKey.current = key;
    setSourceFilter('all');
    setTypeFilter('all');

    const cached = searchMemoryCache.get(key);
    if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
      // 命中缓存也必须推进版本号，避免上一次仍在途的搜索/“加载更多”晚到后覆盖当前结果。
      requestVersion.current += 1;
      setSearchedKeyword(kw);
      setResults(cached.results);
      setMore(cached.more || {});
      setSeriesCluster(cached.seriesCluster || null);
      setClusterTab('seasons');
      setError('');
      setLoading(false);
      setMoreLoading(false);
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
    let clusterResult = null;

    // “第5部/第五部/第5季”都要能解析：复用 useSeriesSeasons 的中文数字解析。
    const seasonNumberOf = extractSeasonNumber;

    const applyCluster = async (lead, seasonsList, sameIpList, leadBadge = '') => {
      const leadSeasonNumber = seasonNumberOf(lead.series_title);
      const leadItem = {
        ...lead,
        // 没有季号就不编造：主剧保持首位，徽标留空。
        seasonBadge: leadBadge || extractSeasonBadge(lead.series_title) || '',
        seasonNumber: leadSeasonNumber,
        upcoming: false,
      };
      const leadSeason = Number(leadItem.seasonNumber) || 0;
      const seasonOrder = item => Number(item?.seasonNumber) || seasonNumberOf(item?.series_title) || 999;
      const mergedSeasons = [leadItem, ...seasonsList.filter(s => String(s.series_id) !== String(lead.series_id))]
        .sort((a, b) => {
          if (!leadSeason) {
            if (a === leadItem) return -1;
            if (b === leadItem) return 1;
          }
          return seasonOrder(a) - seasonOrder(b);
        });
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
      const cluster = { title: lead.series_title, seasons: mergedSeasons, sameIpWorks: sameIpList };
      // 只给主列表里已存在的剧补封面/集数，不新增、不重排——
      // 系列聚合是异步的，若参与增删或排序，同一关键词每次的搜索结果就会不一样。
      const extrasById = new Map(
        mergedSeasons
          .filter(work => work?.series_id)
          .map(work => [String(work.series_id), work]),
      );
      setResults(prev => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map(item => {
          const work = extrasById.get(String(item.series_id));
          if (!work) return item;
          const patch = {};
          if (!item.cover && work.cover) patch.cover = work.cover;
          if (!item.episode_count && work.episode_count) patch.episode_count = work.episode_count;
          if (!Object.keys(patch).length) return item;
          changed = true;
          return { ...item, ...patch };
        });
        return changed ? next : prev;
      });
      setSeriesCluster(cluster);
      clusterResult = cluster;
      const prevCache = searchMemoryCache.get(key);
      if (prevCache) searchMemoryCache.set(key, { ...prevCache, seriesCluster: cluster });
    };

    const triggerCluster = (ranked) => {
      const normKw = normalizeSearchText(kw);
      if (!normKw) return null;
      // 仅当结果中存在剧名命中搜索词的红果剧集时才展开顶部系列剧聚合框，
      // 避免模糊/语义召回词把第 1 名的无关剧置顶、挤占正常搜索结果位置。
      // 预约/推广卡（带《》或“点击预约/解锁”文案）优先级最低，避免抢当主剧导致系列接口取不到。
      const leadScore = item => {
        const raw = String(item?.series_title || '');
        const title = normalizeSearchText(raw);
        const promo = /[《》【】]|预约|解锁|点击/.test(raw);
        return (title === normKw ? 0 : title.startsWith(normKw) ? 1 : 2) + (promo ? 10 : 0);
      };
      const candidates = ranked.filter(item => {
        if (!/^\d{6,30}$/.test(String(item?.series_id || '')) || (item.source && item.source !== 'hongguo')) return false;
        const normTitle = normalizeSearchText(item.series_title);
        return normTitle === normKw || (normKw.length >= 2 && normTitle.includes(normKw));
      }).sort((a, b) => leadScore(a) - leadScore(b)
        || normalizeSearchText(a.series_title).length - normalizeSearchText(b.series_title).length);
      const lead = candidates[0];
      if (!lead || clusterTriggeredForId === String(lead.series_id) || !window.electronAPI?.findSeriesSequels) return null;
      clusterTriggeredForId = String(lead.series_id);
      // 本地兜底：接口慢或失败时，按搜索结果的同系列标题分组，保证聚合区稳定出现。
      const localFallback = async () => {
        const base = String(lead.series_title || '').split(/[:：]/)[0]
          .replace(/^[《【\[「『"']+|[》】\]」』"']+$/g, '').trim();
        const baseNorm = normalizeSearchText(base);
        const seasons = [lead];
        const seen = new Set([String(lead.series_id)]);
        for (const item of ranked) {
          const id = String(item?.series_id || '');
          if (!id || seen.has(id)) continue;
          const title = normalizeSearchText(item.series_title);
          const matches = title.includes(normKw) || (baseNorm.length >= 2 && title.includes(baseNorm));
          if (!matches) continue;
          seen.add(id);
          seasons.push(item);
        }
        if (seasons.length < 2) return;
        await applyCluster(lead, seasons, []).catch(() => {});
      };
      return window.electronAPI.findSeriesSequels(lead.series_id).then(rel => {
        if (request !== requestVersion.current) return null;
        const seasonsList = Array.isArray(rel?.results) ? rel.results : [];
        const sameIpList = Array.isArray(rel?.sameIpWorks) ? rel.sameIpWorks : [];
        if (rel?.officialRelated && (seasonsList.length || sameIpList.length)) {
          return applyCluster(lead, seasonsList, sameIpList, rel.leadBadge || '').catch(() => {});
        }
        return localFallback();
      }).catch(() => {
        if (request === requestVersion.current) return localFallback();
        return null;
      });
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
          const reason = entry.reason?.message || '搜索失败';
          failures.push(`${mediaSourceLabel(srcId, mediaSources)}：${reason}`);
        }
      });
      return { merged, nextMore, failures };
    };

    const safetyPromise = new Promise(resolve => {
      safetyTimer = setTimeout(() => resolve('timeout'), 8000);
    });

    const tasks = targetSources.map((srcId, idx) =>
      window.electronAPI.searchSeries(kw, { source: srcId, supplement: false })
        .then(value => {
          settled[idx] = value?.success
            ? { status: 'fulfilled', value }
            : { status: 'rejected', reason: new Error(value?.error || '搜索失败') };
        })
        .catch(err => {
          settled[idx] = { status: 'rejected', reason: err };
        })
        .then(() => {
          if (request !== requestVersion.current || targetSources.length <= 1) return;
          const { merged, nextMore } = buildOutput(false);
          if (merged.length) {
            const partialRanked = rankWithFilter(merged, kw);
            setResults(partialRanked);
            setMore(nextMore);
            setLoading(false); // 多源竞速时首个可用来源返回即出结果，不等慢源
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
    const ranked = rankWithFilter(merged, kw);
    const clusterPromise = triggerCluster(ranked);
    if (clusterPromise) {
      let clusterTimer;
      await Promise.race([
        clusterPromise,
        new Promise(resolve => { clusterTimer = setTimeout(resolve, 1500); }),
      ]);
      clearTimeout(clusterTimer);
      if (request !== requestVersion.current) return;
    }
    setResults(ranked);
    setMore(nextMore);
    // 任一来源失败都明确提示（含部分来源失败但已有结果的情况），避免静默降级。
    if (failures.length) setError(failures.join('；'));
    setLoading(false);
    if (allDone && ranked.length) {
      const existingCache = searchMemoryCache.get(key);
      if (searchMemoryCache.size > 20) searchMemoryCache.delete(searchMemoryCache.keys().next().value);
      searchMemoryCache.set(key, {
        ts: Date.now(),
        results: ranked,
        more: nextMore,
        seriesCluster: clusterResult || existingCache?.seriesCluster || null,
      });
    }
  }, [mediaSources, results, sourcesLoading]);

  useEffect(() => {
    if (!active) return;
    runSearch(query);
    // 只在弹层打开/显式提交新关键词（nonce 变化）时搜索，输入过程不触发请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, nonce, sourcesLoading]);

  const loadMore = async () => {
    const entries = Object.entries(more).filter(([, state]) => state?.hasMore);
    if (!entries.length || moreLoading || !searchedKeyword) return;
    const request = requestVersion.current;
    const kw = searchedKeyword;
    setMoreLoading(true);
    try {
      const responses = await Promise.all(entries.map(async ([srcId, state]) => {
        const res = await window.electronAPI.searchSeriesMore({
          source: srcId,
          keyword: kw,
          channel: state.channel,
          cursor: state.cursor,
          page: (state.page || 1) + 1,
        });
        return [srcId, res];
      }));
      if (request !== requestVersion.current) return;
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
          if (request !== requestVersion.current) return prev;
          const seen = new Set((prev || []).map(item => `${item.source || ''}:${item.series_id}`));
          const merged = [...(prev || [])];
          for (const row of additions) {
            const key = `${row.source || ''}:${row.series_id}`;
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(row);
            }
          }
          return rankWithFilter(merged, kw);
        });
      }
      setMore(nextMore);
    } catch {
      if (request === requestVersion.current) {
        setError('加载更多失败，请检查网络或来源设置后重试');
      }
    } finally {
      if (request === requestVersion.current) setMoreLoading(false);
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
    } catch (err) {
      const msg = String(err?.message || '');
      const unavailable = /404|分集列表不完整|空响应|尚未开放/.test(msg);
      setError(unavailable ? '该剧暂未上线或来源已下架，暂无法播放（可尝试其他版本）' : (msg || '播放失败，请重试'));
    } finally {
      setPickingId('');
    }
  };

  // 搜索结果默认点击直接播放；详情页走独立入口（关掉弹层后切到剧集详情）。
  const openDetail = (item) => {
    if (!item?.series_id) return;
    const seriesId = String(item.series_id);
    onClose?.();
    onNavigate?.('detail', { seriesId, title: item.series_title || item.title || '', cover: item.cover || '' });
  };

  const inferResultType = useCallback((item) => {
    const rawType = String(item?.content_type || '').toLowerCase();
    const tagText = Array.isArray(item?.tags) ? item.tags.join(' ') : '';
    const titleText = String(item?.series_title || '');
    if (/ai|aigc|人工智能/.test(rawType) || /ai剧|ai短剧|ai漫/.test(tagText.toLowerCase())) return 'ai';
    if (/comic|anime|漫剧|动漫/.test(rawType) || /漫剧|动漫|动画|二次元/.test(tagText)) return 'comic';
    if (/short|drama|live|真人|短剧/.test(rawType)) return 'live';
    if (/漫剧|动画/.test(titleText)) return 'comic';
    return 'live';
  }, []);

  const availableTypes = useMemo(() => {
    if (!Array.isArray(results) || !results.length) return [];
    const counts = { live: 0, comic: 0, ai: 0 };
    for (const item of results) {
      if (sourceFilter !== 'all' && item.source !== sourceFilter) continue;
      const k = inferResultType(item);
      counts[k] = (counts[k] || 0) + 1;
    }
    return [
      { id: 'all', label: t('全部') },
      counts.live > 0 ? { id: 'live', label: t('真人剧'), count: counts.live } : null,
      counts.comic > 0 ? { id: 'comic', label: t('漫剧'), count: counts.comic } : null,
      counts.ai > 0 ? { id: 'ai', label: t('AI剧'), count: counts.ai } : null,
    ].filter(Boolean);
  }, [inferResultType, results, sourceFilter]);

  const visibleResults = useMemo(() => {
    if (!Array.isArray(results)) return null;
    return results.filter(item => {
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
      if (typeFilter !== 'all' && inferResultType(item) !== typeFilter) return false;
      return true;
    });
  }, [inferResultType, results, sourceFilter, typeFilter]);

  // 「系列/其他版本」可能很多：增量渲染，先出 24 个，点“显示更多”再追加，避免一次渲染撑爆。
  const clusterList = seriesCluster
    ? (clusterTab === 'seasons' ? seriesCluster.seasons : seriesCluster.sameIpWorks)
    : [];
  const visibleCluster = clusterList.slice(0, clusterVisible);
  useEffect(() => { setClusterVisible(24); }, [seriesCluster, clusterTab]);

  const availableSources = useMemo(() => {
    if (!Array.isArray(results) || !results.length) return [];
    const ids = [...new Set(results.map(item => item.source).filter(Boolean))];
    return ids.map(id => ({ id, label: mediaSourceLabel(id, mediaSources) }));
  }, [mediaSources, results]);

  const hasMore = Object.values(more).some(s => s?.hasMore);

  // 相关作品接口通常带封面，而官网搜索对部分条目不带；同一部剧在聚合卡里有图时，
  // 海报墙直接复用，避免出现“聚合卡有封面、下方同一部剧却是空占位”。
  const clusterCovers = useMemo(() => {
    const map = new Map();
    const works = seriesCluster ? [...(seriesCluster.seasons || []), ...(seriesCluster.sameIpWorks || [])] : [];
    for (const work of works) {
      const id = String(work?.series_id || '');
      if (id && work?.cover && !map.has(id)) map.set(id, work.cover);
    }
    return map;
  }, [seriesCluster]);

  // 对当前已展示结果与展开的系列剧条目增量补全缺失封面（每批并发最多 6 条，完成后自动推进下一批）。
  const [hydrationTick, setHydrationTick] = useState(0);
  useEffect(() => {
    if (!searchedKeyword) return;
    const pool = [...visibleCluster, ...(Array.isArray(results) ? results : [])];
    const seenIds = new Set();
    const missing = [];
    for (const item of pool) {
      const id = String(item?.series_id || '');
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const key = `${item.source || ''}:${id}`;
      if (!item.cover && !clusterCovers.has(id) && !coverHydrationTried.current.has(key)) {
        missing.push(item);
        if (missing.length >= 6) break;
      }
    }
    if (!missing.length) return;
    missing.forEach((item) => coverHydrationTried.current.add(`${item.source || ''}:${item.series_id}`));
    let cancelled = false;
    Promise.all(missing.map(async (item) => {
      try {
        const resolved = await window.electronAPI?.searchResolve?.(String(item.series_id), { contentType: item.content_type });
        const data = resolved?.data;
        const episodeCover = (data?.episodes || []).find((episode) => episode?.cover)?.cover;
        const cover = data?.cover || data?.cover_url || data?.thumb_url || episodeCover || '';
        return [`${item.source || ''}:${item.series_id}`, cover];
      } catch {
        return [`${item.source || ''}:${item.series_id}`, ''];
      }
    })).then((pairs) => {
      if (cancelled) return;
      const covers = new Map(pairs.filter(([, cover]) => cover));
      if (covers.size) {
        setResults((prev) => Array.isArray(prev) ? prev.map((item) => {
          const key = `${item.source || ''}:${item.series_id}`;
          return covers.has(key) ? { ...item, cover: covers.get(key) } : item;
        }) : prev);
        setSeriesCluster((prev) => {
          if (!prev) return prev;
          const patchList = (list) => Array.isArray(list) ? list.map((w) => {
            const key = `${w.source || ''}:${w.series_id}`;
            return covers.has(key) && !w.cover ? { ...w, cover: covers.get(key) } : w;
          }) : list;
          return { ...prev, seasons: patchList(prev.seasons), sameIpWorks: patchList(prev.sameIpWorks) };
        });
      }
      setHydrationTick((n) => n + 1);
    });
    return () => { cancelled = true; };
  }, [results, searchedKeyword, clusterCovers, visibleCluster, hydrationTick]);

  return (
    <div className="flex flex-col gap-4 min-h-[320px]">
      {/* 顶部极简状态、体裁筛选与来源筛选胶囊 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-white/65">
            {searchedKeyword ? (
              <>
                <span>{t('“{0}” 搜索结果', [searchedKeyword])}</span>
                {visibleResults && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--surface-inset)] text-[var(--text-primary)] tabular-nums">
                    {t('共 {0} 部', [visibleResults.length])}
                  </span>
                )}
              </>
            ) : (
              <span>{t('输入剧名关键词开始全网检索，点击卡片直接播放')}</span>
            )}
          </div>
          {searchedKeyword && availableTypes.length > 2 && (
            <div className="flex items-center gap-1.5 flex-wrap pl-1" role="tablist" aria-label={t('体裁筛选')}>
              {availableTypes.map(typeItem => (
                <button
                  key={typeItem.id}
                  type="button"
                  role="tab"
                  aria-selected={typeFilter === typeItem.id}
                  onClick={() => setTypeFilter(typeItem.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    typeFilter === typeItem.id
                      ? 'bg-[var(--action-primary)] text-[var(--action-on-primary)]'
                      : 'bg-[var(--surface-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  {typeItem.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {availableSources.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setSourceFilter('all')}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                sourceFilter === 'all' ? 'bg-[var(--action-primary)] text-[var(--text-on-gold)]' : 'bg-[var(--surface-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                  sourceFilter === src.id ? 'bg-[var(--action-primary)] text-[var(--text-on-gold)]' : 'bg-[var(--surface-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                  <span key={term} className="inline-flex items-center gap-1 pl-3 pr-1.5 py-1 rounded-full bg-[var(--surface-inset)] hover:bg-[var(--surface-hover)] text-xs text-[var(--text-primary)] transition-colors">
                    <button type="button" onClick={() => onSelectQuery?.(term)} className="cursor-pointer">{term}</button>
                    <button
                      type="button"
                      aria-label={t('删除 {0}', [term])}
                      onClick={() => { try { setHistory(removeSearchTerm(term)); } catch {} }}
                      className="w-4 h-4 rounded-full hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-center text-white/55">
            <Search size={28} />
            <p className="text-sm text-white/70 m-0">{t('好故事，从一个名字开始')}</p>
            <p className="text-xs m-0">{t('在上方搜索框输入剧名，结果将以海报墙形式展示，点击即可直接播放')}</p>
          </div>
        </div>
      )}

      {/* 加载态：与结果同尺寸的骨架卡，避免首屏高度跳动 */}
      {loading && (!visibleResults || !visibleResults.length) && (
        <div className="flex flex-col gap-3" aria-busy="true" aria-live="polite">
          <span className="inline-flex items-center gap-2 text-xs text-white/60">
            <RefreshCw size={14} className="spin" />
            {t('正在全网检索 “{0}”…', [searchedKeyword])}
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5" aria-hidden="true">
            {Array.from({ length: 10 }).map((_, index) => (
              <div key={index} className="aspect-[3/4] rounded-xl overflow-hidden bg-white/[0.05] border border-[var(--border-subtle)]">
                <div className="hg-skeleton h-full w-full" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 错误提示 */}
      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-soft-border)] text-xs text-[var(--text-danger)] flex flex-wrap items-center justify-between gap-2" role="alert">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => { setError(''); activeSearchKey.current = ''; runSearch(searchedKeyword); }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--danger-soft-border)] text-[var(--text-danger)] hover:bg-[var(--danger-soft)] transition-colors cursor-pointer"
          >
            <RefreshCw size={12} /> {t('重试')}
          </button>
        </div>
      )}

      {/* 空结果：请求失败时只保留错误与重试，不与“未找到”空态叠加 */}
      {!loading && !error && searchedKeyword && visibleResults && visibleResults.length === 0 && (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-center text-white/45">
          <Search size={26} />
          <p className="text-sm text-white/75 m-0">{t('未找到与 “{0}” 相关的短剧', [searchedKeyword])}</p>
          <p className="text-xs m-0">{t('可以尝试更短的关键词，或检查网络/来源设置')}</p>
        </div>
      )}

      {/* 顶部系列剧聚合卡（对齐红果映：实体面板 + 8px 切换标签） */}
      {seriesCluster && (seriesCluster.seasons.length > 1 || seriesCluster.sameIpWorks.length > 0) && (
        <section className="rounded-[14px] bg-[var(--surface-panel)] border border-[var(--border-subtle)] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-2 py-0.5 rounded-[6px] bg-[var(--action-soft)] text-[var(--action-text)] text-[10px] font-semibold shrink-0">
                {t('系列剧')}
              </span>
              <h4 className="text-xs font-semibold text-[var(--text-primary)] truncate m-0">{seriesCluster.title}</h4>
            </div>
            <div className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-recessed)] border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setClusterTab('seasons')}
                className={`px-3 py-1 rounded-[6px] text-[11px] font-medium transition-colors cursor-pointer ${
                  clusterTab === 'seasons' ? 'bg-[var(--action-soft)] text-[var(--action-text)] font-semibold' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t('正统系列')} ({seriesCluster.seasons.length})
              </button>
              {seriesCluster.sameIpWorks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setClusterTab('sameIp')}
                  className={`px-3 py-1 rounded-[6px] text-[11px] font-medium transition-colors cursor-pointer ${
                    clusterTab === 'sameIp' ? 'bg-[var(--action-soft)] text-[var(--action-text)] font-semibold' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t('其他版本')} ({seriesCluster.sameIpWorks.length})
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2.5">
            {visibleCluster.map((work, idx) => {
              const busy = pickingId === String(work.series_id);
              return (
                <div key={work.series_id} className="group relative min-w-0">
                <button
                  type="button"
                  disabled={work.upcoming || Boolean(pickingId)}
                  onClick={() => !work.upcoming && playDirectly(work)}
                  className={`w-full min-w-0 flex flex-col gap-1.5 text-left ${
                    work.upcoming ? 'opacity-75 cursor-default' : 'cursor-pointer'
                  }`}
                >
                  <div className="relative w-full aspect-[3/4] rounded-xl overflow-hidden bg-[var(--surface-raised)] border border-[var(--border-subtle)] group-hover:border-[var(--action-soft-border)] transition-colors">
                    <CoverImage
                      src={work.cover || clusterCovers.get(String(work.series_id))}
                      alt={work.series_title}
                      thumbWidth={240}
                      loading={idx < 12 ? 'eager' : 'lazy'}
                      className="w-full h-full object-cover object-top"
                      fallback={<CoverFallback title={work.series_title} compact />}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent" aria-hidden="true" />
                    {(work.upcoming || work.seasonBadge) && (
                      <span className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                        work.upcoming ? 'bg-[var(--surface-raised)]/90 text-[var(--text-secondary)] border border-[var(--border-subtle)]' : 'bg-black/65 text-white/90'
                      }`}>
                        {work.upcoming ? t('待上线') : work.seasonBadge}
                      </span>
                    )}
                    {!work.upcoming && work.watchedEpisode > 0 && (
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[var(--action-primary)] text-[var(--text-on-gold)] text-[9px] font-medium">
                        {t('上次在看')}
                      </span>
                    )}
                    {!work.upcoming && (
                      <span className={`absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-[var(--action-primary)] text-[var(--text-on-gold)] flex items-center justify-center transition-opacity ${
                        busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}>
                        {busy ? <RefreshCw size={11} className="spin" /> : <Play size={11} />}
                      </span>
                    )}
                  </div>
                  <div className="px-0.5">
                    <div className="text-[11px] font-medium text-white whitespace-normal break-words leading-snug">{work.series_title}</div>
                    <div className="text-[10px] text-white/45 truncate">
                      {work.upcoming
                        ? t('即将上线')
                        : work.watchedEpisode > 0
                          ? t('看到 {0} 集{1}', [work.watchedEpisode, work.episode_count > 0 ? `/${work.episode_count}集` : ''])
                          : (work.episode_count > 0 ? t('全 {0} 集', [work.episode_count]) : '')}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(event) => { event.stopPropagation(); openDetail(work); }}
                  aria-label={t('查看《{0}》详情', [work.series_title])}
                  title={t('查看《{0}》详情', [work.series_title])}
                  className="absolute top-1.5 right-1.5 z-10 px-1.5 py-0.5 rounded-full bg-black/65 text-[10px] text-white/85 border border-white/15 hover:bg-black/80 hover:text-white transition-colors cursor-pointer"
                >
                  {t('详情')}
                </button>
                </div>
              );
            })}
          </div>
          {clusterList.length > visibleCluster.length && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setClusterVisible(count => count + 24)}
                className="px-3 py-1 rounded-full border border-[var(--border-subtle)] text-[11px] text-white/70 hover:text-white hover:border-[var(--action-soft-border)] transition-colors cursor-pointer"
              >
                {t('显示更多（还有 {0} 个）', [clusterList.length - visibleCluster.length])}
              </button>
            </div>
          )}
        </section>
      )}

      {/* 3:4 海报墙网格：上方干净封面 + 下方剧名与一行简介，点击卡片直接播放 */}
      {visibleResults && visibleResults.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-5 gap-x-4 gap-y-6">
          {visibleResults.map((item) => {
            const busy = pickingId === String(item.series_id);
            const showSourceBadge = availableSources.length > 1;
            const srcName = showSourceBadge ? mediaSourceLabel(item.source || 'hongguo', mediaSources) : '';
            const introText = String(item.series_intro || item.description || '').trim();
            const fallbackSub = Array.isArray(item.tags) && item.tags.length ? item.tags.slice(0, 3).join(' · ') : '';
            return (
              <article
                key={`${item.source || ''}:${item.series_id}`}
                role="button"
                tabIndex={0}
                aria-label={t('播放《{0}》', [item.series_title])}
                aria-busy={busy || undefined}
                onClick={() => playDirectly(item)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    playDirectly(item);
                  }
                }}
                title={item.series_title}
                className="group flex flex-col gap-2 min-w-0 cursor-pointer active:scale-[0.985] transition-transform duration-150 motion-reduce:transition-none"
              >
                <div className="relative aspect-[3/4] rounded-xl overflow-hidden bg-[var(--surface-panel)] border border-[var(--border-subtle)] group-hover:border-[var(--action-soft-border)] transition-colors duration-200">
                  <CoverImage
                    src={item.cover || clusterCovers.get(String(item.series_id))}
                    alt={item.series_title}
                    thumbWidth={320}
                    className="w-full h-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.035] motion-reduce:transition-none motion-reduce:transform-none"
                    fallback={<CoverFallback title={item.series_title} compact />}
                  />
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 to-transparent pointer-events-none" aria-hidden="true" />
                  {item.episode_count > 0 && (
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-black/70 text-[11px] font-medium text-white/95 tabular-nums">
                      {t('全{0}集', [item.episode_count])}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); openDetail(item); }}
                    aria-label={t('查看《{0}》详情', [item.series_title])}
                    title={t('查看《{0}》详情', [item.series_title])}
                    className="absolute top-2 right-2 z-10 px-2.5 py-0.5 rounded-full bg-black/70 text-[11px] text-white/90 border border-white/15 hover:bg-black/85 hover:text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 cursor-pointer"
                  >
                    {t('详情')}
                  </button>
                  {srcName && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/65 text-[11px] text-white/85 border border-white/[0.08]">
                      {srcName}
                    </span>
                  )}
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-2 right-2 w-8 h-8 rounded-full bg-[var(--action-primary)] text-[var(--action-on-primary)] flex items-center justify-center shadow-lg transition-[background-color,border-color,color,opacity,transform] duration-200 motion-reduce:transition-none ${
                      busy ? 'opacity-100 scale-100' : 'opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0'
                    }`}
                  >
                    {busy ? <RefreshCw size={14} className="spin" /> : <Play size={14} />}
                  </span>
                </div>
                <div className="px-0.5 flex flex-col gap-0.5 min-w-0">
                  <h3 className="text-[13px] font-semibold text-white/95 truncate m-0 leading-snug group-hover:text-white transition-colors">
                    {item.series_title}
                  </h3>
                  {(introText || fallbackSub) && (
                    <p className="text-[12px] text-white/50 truncate m-0 leading-snug">
                      {introText || fallbackSub}
                    </p>
                  )}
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
            className="px-5 py-2 rounded-full bg-[var(--surface-inset)] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer disabled:opacity-50"
          >
            {moreLoading ? t('正在加载更多…') : t('加载更多结果')}
          </button>
        </div>
      )}
    </div>
  );
}
