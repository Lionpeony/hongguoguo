import { Msi } from "./msi";
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import pageCss from './design/detail.css?raw';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import useSeriesSeasons, { extractSeasonNumber } from './useSeriesSeasons';
import { StudioToast } from './studio/StudioUi';
import { normalizeCover } from './coverUrl.mjs';
import CoverImage from './CoverImage';
import PosterCard from './studio/PosterCard';
import AmbientBackdrop from './AmbientBackdrop';
import { PosterTilt } from './ui/PosterTilt';
import './studio/studio.css';

// 剧集详情：Stitch「影院一致性优化版」外观 + 真实数据（watchHistory / getPublicDetails / searchResolve / browseList / playSeries）。
const FOLLOW_KEY = 'hongguo:detail-following:v1';
const PAGE_SIZE = 50;

const pad = (n) => (n < 10 ? '0' + n : String(n));
const playableEp = (ep) => ep && ep.vid && Number.isSafeInteger(ep.vid_index) && ep.vid_index > 0 && !ep.locked;
const REVIEW_PAGE_SIZE = 6;
const isHttpAvatar = (val) => typeof val === 'string' && /^https?:\/\//i.test(val.trim());
const formatReviewTime = (val) => {
  if (!val) return '';
  const ts = Number(val) || Date.parse(val);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diff = Date.now() - ts;
  if (diff >= 0 && diff < 60e3) return '刚刚';
  if (diff >= 60e3 && diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
  if (diff >= 3600e3 && diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  if (diff >= 86400e3 && diff < 7 * 86400e3) return `${Math.floor(diff / 86400e3)} 天前`;
  try {
    return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  } catch { return ''; }
};

function DetailReviewAvatar({ name, src }) {
  const [failed, setFailed] = useState(false);
  const label = Array.from(String(name || '红'))[0] || '红';
  const showImg = !failed && isHttpAvatar(src);
  return (
    <span className="shrink-0 w-9 h-9 rounded-full overflow-hidden bg-white/[0.08] border border-white/[0.1] flex items-center justify-center text-[13px] font-semibold text-white/80" aria-hidden="true">
      {showImg ? (
        <img
          src={src.trim()}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        label
      )}
    </span>
  );
}

const readFollowing = () => {
  try {
    const arr = JSON.parse(window.localStorage.getItem(FOLLOW_KEY) || '[]');
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch { return new Set(); }
};
const writeFollowing = (set) => {
  try { window.localStorage.setItem(FOLLOW_KEY, JSON.stringify([...set])); return true; } catch { return false; }
};

const seasonDetailCache = new Map();
const SEASON_DETAIL_CACHE_MAX = 16;

function readSeasonDetailCache(sid) {
  return sid ? seasonDetailCache.get(String(sid)) || null : null;
}

function writeSeasonDetailCache(sid, patch) {
  const key = String(sid || '');
  if (!key) return;
  const prev = seasonDetailCache.get(key) || {};
  seasonDetailCache.delete(key);
  seasonDetailCache.set(key, { ...prev, ...patch });
  if (seasonDetailCache.size > SEASON_DETAIL_CACHE_MAX) {
    seasonDetailCache.delete(seasonDetailCache.keys().next().value);
  }
}

export default function SeriesDetail({ onNavigate, target, backTo = 'recommend', onBack }) {
  const [seriesId, setSeriesId] = useState(() => String(target?.seriesId || ''));
  const [publicLoading, setPublicLoading] = useState(true);
  const [episodesLoading, setEpisodesLoading] = useState(true);
  const [episodeError, setEpisodeError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState('');
  const [publicInfo, setPublicInfo] = useState(null);
  const [producer, setProducer] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [title, setTitle] = useState(() => target?.title || '');
  const [cover, setCover] = useState(() => normalizeCover(target?.cover));
  const [coverBroken, setCoverBroken] = useState(false);
  const [currentEpisode, setCurrentEpisode] = useState(1);
  const [page, setPage] = useState(0);
  const [view, setView] = useState('grid');
  const [expanded, setExpanded] = useState(false);
  const [jump, setJump] = useState('');
  const [guess, setGuess] = useState([]);
  const [guessOfficial, setGuessOfficial] = useState(false);
  const [sameIpWorks, setSameIpWorks] = useState([]);
  const [moreHot, setMoreHot] = useState([]);
  const [reviews, setReviews] = useState({ items: [], total: 0, hasMore: false, nextOffset: 0, loading: false, loadingMore: false, error: '', loaded: false });
  const reviewReqRef = useRef(0);
  const [favorite, setFavorite] = useState(false);
  const [following, setFollowing] = useState(readFollowing);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const scrollRef = useRef(null);
  const reqRef = useRef(0);
  const playLockRef = useRef(false);
  const publicInfoRef = useRef(null);
  const resolvedMetaRef = useRef(null);
  const resumeRef = useRef(0);
  const metaRankRef = useRef(0);
  const { seasons } = useSeriesSeasons(seriesId, { autoRemote: true, seriesTitle: title });

  const syncPublicInfo = useCallback(() => {
    setPublicInfo(publicInfoRef.current || resolvedMetaRef.current || null);
  }, []);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // 出品方/制作方单独读取，失败不影响详情（对齐 hongguoTV 制作方接口）。
  useEffect(() => {
    let alive = true;
    setProducer(null);
    if (!seriesId || typeof window.electronAPI?.getSeriesProducer !== 'function') return undefined;
    Promise.resolve(window.electronAPI.getSeriesProducer(seriesId))
      .then((res) => { if (alive && res?.success && res.producer?.name) setProducer(res.producer); })
      .catch(() => {});
    return () => { alive = false; };
  }, [seriesId]);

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
        else {
          setPublicLoading(false); setEpisodesLoading(false);
          setError('还没有可展示的剧集，先去推荐流看一部吧。');
        }
      } catch {
        if (alive) {
          setPublicLoading(false); setEpisodesLoading(false);
          setError('加载失败，请稍后重试。');
        }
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
    if (target?.cover) { setCover(normalizeCover(target.cover)); setCoverBroken(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.seriesId]);

  // 公开信息 / 观看记录 / 猜你喜欢互相独立，谁先回来谁先渲染：
  // 不再等最长 18 秒的分集解析，详情首屏公开信息 ≤1s 可见。
  useEffect(() => {
    if (!seriesId) return undefined;
    let alive = true;
    const version = ++reqRef.current;
    const cachedDetail = readSeasonDetailCache(seriesId);
    setPublicLoading(!cachedDetail?.publicInfo); setError('');
    setPublicInfo(cachedDetail?.publicInfo || null);
    setEpisodes(cachedDetail?.episodes || []);
    setEpisodeError('');
    setExpanded(false); setPage(0);
    setCurrentEpisode(1);
    publicInfoRef.current = cachedDetail?.publicInfo || null;
    resolvedMetaRef.current = cachedDetail?.meta || null;
    resumeRef.current = 0; metaRankRef.current = 0;
    scrollRef.current?.scrollTo?.({ top: 0 });

    const applyMeta = (nextTitle, nextCover, rank) => {
      if (!alive || version !== reqRef.current || rank < metaRankRef.current) return;
      metaRankRef.current = rank;
      if (nextTitle) setTitle(nextTitle);
      if (nextCover) { setCover(normalizeCover(nextCover)); setCoverBroken(false); }
    };

    Promise.resolve(window.electronAPI.getPublicDetails?.(seriesId))
      .then((res) => {
        if (!alive || version !== reqRef.current) return;
        if (res?.success) {
          publicInfoRef.current = res;
          writeSeasonDetailCache(seriesId, { publicInfo: res });
          syncPublicInfo();
          applyMeta(res.series_title || res.title, res.cover || res.series_cover, 1);
        }
      })
      .catch(() => {})
      .finally(() => { if (alive && version === reqRef.current) setPublicLoading(false); });

    Promise.resolve(window.electronAPI.getWatchHistory?.())
      .then((res) => {
        if (!alive || version !== reqRef.current) return;
        const list = Array.isArray(res) ? res : (res?.results || []);
        const item = list.find((x) => String(x?.series_id || x?.seriesId) === seriesId);
        if (!item) return;
        applyMeta(item.series_title || item.title, item.cover, 2);
        const resumeIdx = Number(item.vid_index || item.episodeIndex) || 0;
        resumeRef.current = resumeIdx;
        if (resumeIdx) setCurrentEpisode(resumeIdx);
      })
      .catch(() => {});

    (async () => {
      try {
        // 优先调用官方真实关联接口（同系列其他季 + 同 IP 作品）
        const rel = await window.electronAPI.findSeriesSequels?.(seriesId).catch(() => null);
        if (!alive || version !== reqRef.current) return;
        const rawSameIp = Array.isArray(rel?.sameIpWorks) ? rel.sameIpWorks : [];
        setSameIpWorks(rawSameIp);
        if (rel?.officialRelated) {
          const seen = new Set([String(seriesId)]);
          const merged = [];
          for (const item of [...(rel.results || []), ...rawSameIp]) {
            const id = String(item?.series_id || '');
            if (!id || seen.has(id)) continue;
            seen.add(id);
            merged.push(item);
            if (merged.length >= 12) break;
          }
          if (merged.length) {
            setGuessOfficial(true);
            setGuess(merged);
            // 官方关联已有内容时，再补一行全站热播作为“猜你还想看 / 同类型推荐”
            const g = await window.electronAPI.browseList?.({ source: 'hongguo', category: 'hot-drama', page: 1, forceRefresh: false }).catch(() => null);
            if (alive && version === reqRef.current) {
              setMoreHot(Array.isArray(g?.results) ? g.results : []);
            }
            return;
          }
        }
        // 官方关联为空时诚实兜底为全站热播榜，并由标题区分“热播推荐”
        setMoreHot([]);
        const g = await window.electronAPI.browseList?.({ source: 'hongguo', category: 'hot-drama', page: 1, forceRefresh: false });
        if (!alive || version !== reqRef.current) return;
        setGuessOfficial(false);
        setGuess((g?.results || []).filter((it) => String(it.series_id) !== seriesId).slice(0, 6));
      } catch {}
    })();

    return () => { alive = false; };
  }, [seriesId, reloadTick, syncPublicInfo]);

  const loadSeriesReviews = useCallback(async (offset = 0, append = false) => {
    if (!seriesId || typeof window.electronAPI?.getPcComments !== 'function') {
      setReviews({ items: [], total: 0, hasMore: false, nextOffset: 0, loading: false, loadingMore: false, error: '', loaded: true });
      return;
    }
    const token = ++reviewReqRef.current;
    setReviews((prev) => ({
      ...prev,
      loading: !append,
      loadingMore: append,
      error: '',
    }));
    try {
      const res = await window.electronAPI.getPcComments({
        seriesId,
        groupId: seriesId,
        scope: 'series',
        offset,
        count: REVIEW_PAGE_SIZE,
      });
      if (token !== reviewReqRef.current) return;
      if (!res?.success) {
        setReviews((prev) => ({
          ...prev,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: res?.source_limited ? '' : (res?.error || '剧评加载失败，请重试'),
        }));
        return;
      }
      const incoming = Array.isArray(res.items) ? res.items.filter(Boolean) : [];
      setReviews((prev) => {
        const base = append ? prev.items : [];
        const seen = new Set(base.map((x) => String(x.id)));
        const merged = [...base, ...incoming.filter((x) => !seen.has(String(x.id)))];
        return {
          items: merged,
          total: Number(res.total) || merged.length,
          hasMore: res.has_more === true,
          nextOffset: res.next_offset ?? (offset + incoming.length),
          loading: false,
          loadingMore: false,
          error: '',
          loaded: true,
        };
      });
    } catch {
      if (token !== reviewReqRef.current) return;
      setReviews((prev) => ({
        ...prev,
        loading: false,
        loadingMore: false,
        loaded: true,
        error: '剧评加载失败，请重试',
      }));
    }
  }, [seriesId]);

  useEffect(() => {
    if (!seriesId) return undefined;
    loadSeriesReviews(0, false);
    return undefined;
  }, [seriesId, reloadTick, loadSeriesReviews]);

  // 分集单独加载：失败只影响选集区，可原地重试，且不会清空已显示的公开信息。
  useEffect(() => {
    if (!seriesId) return undefined;
    let alive = true;
    const version = reqRef.current;
    setEpisodesLoading(true); setEpisodeError(''); setPage(0);

    (async () => {
      try {
        const resolved = await window.electronAPI.searchResolve?.(seriesId).catch(() => null);
        if (!alive || version !== reqRef.current) return;
        let eps = Array.isArray(resolved?.data?.episodes) ? resolved.data.episodes : [];
        let meta = resolved?.success && resolved.data ? resolved.data : null;
        if (!eps.length) {
          const local = await window.electronAPI.getSeriesEpisodes?.(seriesId).catch(() => null);
          if (!alive || version !== reqRef.current) return;
          if (Array.isArray(local?.data?.episodes) && local.data.episodes.length) {
            eps = local.data.episodes;
            meta = meta || local.data;
          }
        }
        // 先落地公开信息：即使分集失败，详情首屏仍可显示标题/封面/简介。
        if (meta) {
          resolvedMetaRef.current = meta;
          writeSeasonDetailCache(seriesId, { meta, ...(eps.length ? { episodes: eps } : {}) });
          syncPublicInfo();
          if ((meta.series_title || meta.cover) && metaRankRef.current < 1) {
            metaRankRef.current = 1;
            if (meta.series_title) setTitle(meta.series_title);
            if (meta.cover) setCover((prev) => prev || normalizeCover(meta.cover));
          }
        }
        if (!eps.length) throw new Error(resolved?.error || '暂未获取到分集列表，请重试。');
        setEpisodes(eps);
        const firstPlayable = eps.find(playableEp);
        setCurrentEpisode(resumeRef.current || firstPlayable?.vid_index || 1);
      } catch (e) {
        if (alive && version === reqRef.current) setEpisodeError(e?.message || '分集加载失败，请重试');
      } finally {
        if (alive && version === reqRef.current) setEpisodesLoading(false);
      }
    })();

    return () => { alive = false; };
  }, [seriesId, reloadTick, retryTick, syncPublicInfo]);

  // 断网恢复后自动重试：分集失败先重取分集，公开信息缺失再整页轻量重载。
  useEffect(() => {
    const onOnline = () => {
      if (!seriesId) return;
      if (episodeError) setRetryTick((t) => t + 1);
      else if (!publicInfo) setReloadTick((t) => t + 1);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [seriesId, episodeError, publicInfo]);

  // 收藏与追更态与本机库实时同步（操作后能在「收藏与上新/追剧与历史」看到）。
  useEffect(() => {
    const read = () => {
      try {
        const lib = readLocalLibrary();
        const items = lib.items || [];
        setFavorite(items.some((it) => String(it.id) === seriesId && it.favorite));
        const libFollowed = new Set(items.filter((it) => it.following).map((it) => String(it.id)));
        const legacy = readFollowing();
        for (const id of legacy) libFollowed.add(id);
        setFollowing(libFollowed);
      } catch {}
    };
    read();
    return subscribeLocalLibrary(read);
  }, [seriesId]);

  // 首屏只要有一路信息即可渲染；两路都空才落整页错误。
  const pageError = error || (!publicLoading && !episodesLoading && !publicInfo && episodes.length === 0
    ? (episodeError || '暂未获取到该剧集信息。') : '');
  const loading = !pageError && !publicInfo && episodes.length === 0 && (publicLoading || episodesLoading);

  const total = Math.max(Number(publicInfo?.total) || 0, Number(publicInfo?.episode_count) || 0, episodes.length) || 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageEps = useMemo(
    () => episodes.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [episodes, safePage],
  );
  const tags = Array.isArray(publicInfo?.tags) ? publicInfo.tags : [];
  const cast = Array.isArray(publicInfo?.cast) ? publicInfo.cast.filter(person => person && person.name) : [];
  const description = publicInfo?.description || '';
  const rating = Number(publicInfo?.rating) || 0;
  const heat = publicInfo?.heat || publicInfo?.hot || '';
  const isFollowed = following.has(String(seriesId));
  const seasonTabs = useMemo(() => {
    const map = new Map();
    for (const s of seasons) if (s?.series_id) map.set(String(s.series_id), s);
    if (seriesId) {
      const existing = map.get(String(seriesId));
      const nums = new Set();
      let maxNum = 0;
      for (const s of seasons) {
        if (String(s?.series_id) === String(seriesId)) continue;
        const n = Number(s?.seasonNumber) || extractSeasonNumber(s?.series_title);
        if (n > 0) { nums.add(n); if (n > maxNum) maxNum = n; }
      }
      const existingNum = Number(existing?.seasonNumber) || extractSeasonNumber(existing?.series_title || title);
      let ownNumber = existingNum;
      if (!ownNumber && maxNum > 0) {
        // 对齐 hongguo-android RelatedWorks：官方关联接口返回除当前季外的所有季，
        // 若 1..maxNum 存在唯一空缺则即当前季；无空缺则当前为最新季 (maxNum + 1)。
        const gaps = [];
        for (let i = 1; i <= maxNum; i++) if (!nums.has(i)) gaps.push(i);
        if (gaps.length === 1) ownNumber = gaps[0];
        else if (gaps.length === 0) ownNumber = maxNum + 1;
      }
      map.set(String(seriesId), {
        ...(existing || {}),
        series_id: seriesId,
        series_title: existing?.series_title || title,
        ...(ownNumber > 0 ? {
          seasonNumber: ownNumber,
          seasonBadge: existing?.seasonBadge || `第${ownNumber}季`,
        } : {}),
      });
    }
    return [...map.values()].sort((a, b) => {
      const na = Number(a.seasonNumber) || extractSeasonNumber(a.series_title);
      const nb = Number(b.seasonNumber) || extractSeasonNumber(b.series_title);
      if (na && nb && na !== nb) return na - nb;
      if (na && !nb) return -1;
      if (!na && nb) return 1;
      return String(a.series_title || '').localeCompare(String(b.series_title || ''), 'zh-CN');
    });
  }, [seasons, seriesId, title]);
  const seasonNumber = useMemo(() => {
    const self = seasonTabs.find((s) => String(s?.series_id) === String(seriesId));
    return Number(self?.seasonNumber) || extractSeasonNumber(title) || 0;
  }, [seasonTabs, seriesId, title]);

  // 过滤掉季切换栏已展示的同系列季，避免“相关推荐”里重复出现第2/3/4季
  const seasonIdSet = useMemo(() => new Set(seasonTabs.map((s) => String(s.series_id))), [seasonTabs]);
  const dedupedRelated = useMemo(() => {
    const seen = new Set([String(seriesId)]);
    return sameIpWorks.filter((item) => {
      const id = String(item?.series_id || '');
      if (!id || seen.has(id) || seasonIdSet.has(id)) return false;
      seen.add(id);
      return true;
    }).slice(0, 8);
  }, [sameIpWorks, seasonIdSet, seriesId]);
  const filteredGuess = useMemo(() => {
    const list = guessOfficial
      ? guess.filter((item) => !seasonIdSet.has(String(item?.series_id || '')))
      : guess;
    return list.slice(0, 6);
  }, [guess, guessOfficial, seasonIdSet]);
  const sameTypeRecommendations = useMemo(() => {
    if (!guessOfficial || !moreHot.length) return [];
    const excluded = new Set([
      String(seriesId),
      ...seasonIdSet,
      ...filteredGuess.map((it) => String(it?.series_id || '')),
    ]);
    return moreHot.filter((it) => {
      const id = String(it?.series_id || '');
      return id && !excluded.has(id);
    }).slice(0, 6);
  }, [filteredGuess, guessOfficial, moreHot, seasonIdSet, seriesId]);

  const heroMeta = [
    seasonNumber > 0 ? `第${seasonNumber}季` : '',
    total > 0 ? `全${total}集` : '',
    heat ? `热度${String(heat).replace(/\s*热度\s*$/, '')}` : '',
    `当前第${pad(currentEpisode)}集`,
  ].filter(Boolean).join(' · ');

  const switchSeason = useCallback((season) => {
    const sid = String(season?.series_id || '');
    if (!sid || sid === String(seriesId)) return;
    if (season?.upcoming) {
      showToast(`${season.seasonBadge || season.series_title || '下一季'} 即将上线`);
      return;
    }
    const cached = readSeasonDetailCache(sid);
    if (!cached?.publicInfo && (season?.description || season?.episode_count)) {
      writeSeasonDetailCache(sid, {
        publicInfo: {
          description: season.description || '',
          episode_count: season.episode_count || 0,
          total: season.episode_count || 0,
        },
      });
    }
    if (season?.series_title) setTitle(season.series_title);
    if (season?.cover) {
      setCover(normalizeCover(season.cover));
      setCoverBroken(false);
    }
    React.startTransition(() => {
      setSeriesId(sid);
    });
  }, [seriesId, showToast]);

  const playEpisode = useCallback(async (vidIndex, resume) => {
    if (!seriesId || playLockRef.current) return;
    playLockRef.current = true;
    try {
      let res = await window.electronAPI.playSeries?.({ seriesId, vidIndex, resume });
      if (res && res.success === false && res.code === 'SERIES_NOT_FOUND') {
        await window.electronAPI.searchResolve?.(seriesId).catch(() => {});
        res = await window.electronAPI.playSeries?.({ seriesId, vidIndex, resume });
      }
      if (res && res.success === false) throw new Error(res.error || '打开播放失败');
      // 成功时主进程 play-series 会发送 navigate 事件，避免在这里重复导航。
    } catch (e) {
      showToast(e?.message || '打开播放失败');
    } finally {
      playLockRef.current = false;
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
    showToast(`已定位到第${pad(val)}集`);
  };

  const toggleFavorite = () => {
    if (!seriesId) return;
    const want = !favorite;
    try {
      const next = saveLocalSeries({ id: seriesId, title, cover, favorite: want });
      if (next?.error) throw new Error(next.error);
      setFavorite(want);
      showToast(want ? '已加入我的片单' : '已移出片单');
    } catch (e) { showToast(e?.message || '收藏失败，请重试'); }
  };

  const toggleFollow = () => {
    if (!seriesId) return;
    const next = new Set(following);
    const want = !next.has(String(seriesId));
    if (want) next.add(String(seriesId)); else next.delete(String(seriesId));
    try {
      const libRes = saveLocalSeries({ id: seriesId, title, cover, following: want });
      if (libRes?.error) throw new Error(libRes.error);
    } catch (e) {
      showToast(e?.message || '追更状态保存失败');
      return;
    }
    writeFollowing(next);
    setFollowing(next);
    showToast(want ? '已加入追更列表' : '已取消追更');
  };

  const openGuess = (item) => {
    const sid = String(item?.series_id || '');
    if (!sid || sid === seriesId) return;
    setSeriesId(sid);
  };

  return (
    <>
      <style>{pageCss}</style>
      <div className="w-screen h-screen bg-[var(--surface-canvas)] flex items-center justify-center overflow-hidden">
        <div className="studio-artboard" style={{ maxWidth: 'min(1820px, 177.78vh)' }}>
          {/* 背景：模糊海报 + 红色径向光 */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] overflow-hidden">
            {cover && !coverBroken && (
              <AmbientBackdrop
                cover={cover}
                className="sd-backdrop absolute inset-0 w-full h-full"
                opacity={0.25}
                blur={4}
                saturate={60}
              />
            )}
            <div className="absolute inset-0 sd-backdrop-overlay" />
            <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse 70% 50% at 25% 15%, var(--cinema-accent-soft), transparent 70%)' }} />
          </div>

          <div className="studio-artboard-scroll" ref={scrollRef}>
            {/* 吸顶渐变顶栏 */}
            <header className="studio-drag-region sd-topbar sticky top-0 z-30 w-full">
              <div className="sd-topbar-left">
                <button type="button"
                  aria-label="返回"
                  title="返回"
                  className="studio-press group studio-no-drag sd-topbar-back"
                  onClick={() => (onBack ? onBack() : onNavigate?.(backTo || 'recommend'))}>
                  <Msi className="material-symbols-outlined text-[18px] transition-transform group-hover:-translate-x-0.5">arrow_back</Msi>
                </button>
                <div className="sd-topbar-brand">
                  <span className="sd-topbar-eyebrow">{t('红果短剧')} · CINE</span>
                  <strong className="sd-topbar-title" title={title}>{title || '剧集详情'}</strong>
                </div>
              </div>

              <div className="sd-topbar-actions studio-no-drag">
                <button type="button" aria-pressed={isFollowed}
                  className="studio-press sd-topbar-action"
                  onClick={toggleFollow}>
                  <Msi className={`material-symbols-outlined text-[16px] ${isFollowed ? 'text-[var(--action-text)]' : ''}`} style={{ fontVariationSettings: isFollowed ? "'FILL' 1" : undefined }}>notifications</Msi>
                  <span>{isFollowed ? '已追更' : '追更'}</span>
                </button>
                <button type="button" aria-pressed={favorite}
                  className="studio-press sd-topbar-action"
                  onClick={toggleFavorite}>
                  <Msi className={`material-symbols-outlined text-[16px] ${favorite ? 'text-[var(--action-text)]' : ''}`} style={{ fontVariationSettings: favorite ? "'FILL' 1" : undefined }}>bookmark</Msi>
                  <span>{favorite ? '已收藏' : '收藏'}</span>
                </button>
              </div>
            </header>

            {loading ? (
              <div className="flex flex-col items-center justify-center gap-3" style={{ height: 'calc(100% - 70px)' }}>
                <div className="w-10 h-10 rounded-[9999px] border-2 border-white/15 border-t-[var(--cinema-accent)] animate-spin" />
                <span className="text-sm text-white/60">正在加载剧集…</span>
              </div>
            ) : pageError ? (
              <div className="flex flex-col items-center justify-center gap-4 px-8 text-center" style={{ height: 'calc(100% - 70px)' }}>
                <Msi className="material-symbols-outlined text-[40px] text-white/55">movie</Msi>
                <p className="text-sm text-white/70">{pageError}</p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  {seriesId && (
                    <button type="button" onClick={() => { setError(''); setReloadTick((t) => t + 1); }}
                      className="studio-press inline-flex items-center gap-2 px-6 py-2.5 rounded-[9999px] bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-white/85 cursor-pointer">
                      <Msi className="material-symbols-outlined text-[18px]">refresh</Msi>
                      <span>重试</span>
                    </button>
                  )}
                  <button type="button" onClick={() => (onBack ? onBack() : onNavigate?.(backTo || 'recommend'))}
                    className="studio-press inline-flex items-center gap-2 px-6 py-2.5 rounded-[9999px] bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-xs font-semibold text-[var(--action-on-primary)] transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95">
                    <Msi className="material-symbols-outlined text-[18px]">arrow_back</Msi>
                    <span>{backTo && backTo !== 'recommend' ? '返回上一页' : '返回推荐流'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <main className="max-w-[1200px] mx-auto px-8 pb-14 pt-3 space-y-9">
                {/* 1. 海报驱动的影院 Hero */}
                <section className="flex flex-col md:flex-row items-start gap-8 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-6 md:p-7">
                  <div className="shrink-0 w-48">
                    <PosterTilt maxTilt={6} scale={1.02} className="sd-poster relative w-full aspect-[2/3] rounded-[14px] overflow-hidden ring-1 ring-[#f5323b]/20 shadow-[0_18px_40px_rgba(0,0,0,0.55)] hg-cover-skeleton">
                      {cover && !coverBroken
                        ? (
                          <CoverImage
                            src={cover}
                            alt={title}
                            thumbWidth={480}
                            fetchPriority="high"
                            className="w-full h-full object-cover"
                            onExhausted={() => setCoverBroken(true)}
                            fallback={<div className="w-full h-full flex items-center justify-center text-white/55"><Msi className="material-symbols-outlined text-[48px]">movie</Msi></div>}
                          />
                        )
                        : <div className="w-full h-full flex items-center justify-center text-white/55"><Msi className="material-symbols-outlined text-[48px]">movie</Msi></div>}
                    </PosterTilt>
                  </div>

                  <div className="flex-1 min-w-0 pt-1">
                    <div className="flex flex-wrap items-center gap-2 mb-2.5 text-xs font-display">
                      {rating > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-white/[0.08] text-[#f5323b] font-semibold border border-white/15">
                          <Msi className="material-symbols-outlined text-[13px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</Msi>
                          <span>{rating} 分</span>
                        </span>
                      )}
                      <span className="text-white/75">{heroMeta}</span>
                    </div>

                    <h1 className="font-display text-[32px] leading-tight font-bold text-white tracking-tight">
                      {title || '短剧详情'}
                    </h1>

                    {tags.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {tags.slice(0, 6).map((tag) => (
                          <span
                            key={tag}
                            className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[11px] font-medium text-white/75"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {(producer?.name || cast.length > 0) && (
                      <dl className="mt-3 space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {producer?.name && (
                          <div className="flex gap-2">
                            <dt className="shrink-0 text-[var(--text-secondary)]">{t('出品方')}</dt>
                            <dd className="m-0 text-[var(--action-text)]">{producer.name}</dd>
                          </div>
                        )}
                        {cast.length > 0 && (
                          <div className="flex gap-2">
                            <dt className="shrink-0 text-[var(--text-secondary)]">{t('演员')}</dt>
                            <dd className="m-0 text-white/80">
                              {cast.map(person => (person.role ? `${person.name}（${person.role}）` : person.name)).join('、')}
                            </dd>
                          </div>
                        )}
                      </dl>
                    )}

                    {description && (
                      <div className="mt-4 max-w-2xl">
                        <p className={`text-sm text-white/75 leading-relaxed ${expanded ? '' : 'line-clamp-3'}`}>{description}</p>
                        <button type="button" onClick={() => setExpanded((v) => !v)}
                          className="mt-1.5 inline-flex items-center gap-0.5 text-xs font-medium text-[var(--text-secondary)] hover:text-white transition-colors cursor-pointer">
                          <span>{expanded ? '收起简介' : '展开简介'}</span>
                          <Msi className="material-symbols-outlined text-[15px]">{expanded ? 'expand_less' : 'expand_more'}</Msi>
                        </button>
                      </div>
                    )}

                    <div className="mt-5 flex flex-wrap items-center gap-3">
                      <button type="button" onClick={() => playEpisode(currentEpisode, true)}
                        className="studio-press inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[var(--action-primary)] hover:bg-[var(--action-primary-hover)] text-xs font-semibold text-[var(--action-on-primary)] shadow-[0_6px_20px_var(--cinema-accent-glow)] cursor-pointer">
                        <Msi className="material-symbols-outlined text-[19px]" style={{ fontVariationSettings: "'FILL' 1" }}>play_arrow</Msi>
                        <span>{currentEpisode > 1 ? `继续播放 第${pad(currentEpisode)}集` : `播放 第${pad(currentEpisode)}集`}</span>
                      </button>
                      {window.electronAPI?.setSeriesReservation && (
                        <button type="button" onClick={async () => {
                          try {
                            const res = await window.electronAPI.setSeriesReservation({ seriesId, reserved: true });
                            if (res?.success === false) showToast(res.error || '预约失败');
                            else showToast('已加入开播预约');
                          } catch (err) { showToast(err?.message || '预约失败'); }
                        }}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-white/80 hover:text-white transition-[background-color,border-color,color,transform] cursor-pointer">
                          <span>{t('预约提醒')}</span>
                        </button>
                      )}
                      {(window.electronAPI?.openEpisodeExternal || window.electronAPI?.clearSeriesPlaybackCache || window.electronAPI?.deleteEpisodeFile) && (
                        <DropdownMenu.Root>
                          <DropdownMenu.Trigger asChild>
                            <button
                              type="button"
                              aria-label={t('更多操作')}
                              title={t('更多操作')}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white/80 hover:text-white transition-[background-color,border-color,color,transform] cursor-pointer"
                            >
                              <Msi className="material-symbols-outlined text-[18px]" aria-hidden="true">more_horiz</Msi>
                            </button>
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content className="feed-cinema-menu" side="bottom" align="start" sideOffset={8} aria-label={t('更多操作')}>
                              <div className="feed-cinema-menu-group">
                                {window.electronAPI?.openEpisodeExternal && (
                                  <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={async () => {
                                    try {
                                      const res = await window.electronAPI.openEpisodeExternal(seriesId, currentEpisode);
                                      if (res?.success === false) showToast(res.error || '当前分集尚未下载到本地');
                                    } catch (err) { showToast(err?.message || '外部打开失败'); }
                                  }}>
                                    <span className="feed-cinema-menu-left">
                                      <Msi className="material-symbols-outlined text-[16px]" aria-hidden="true">open_in_new</Msi>
                                      <span>{t('外部播放当前集')}</span>
                                    </span>
                                  </DropdownMenu.Item>
                                )}
                                {window.electronAPI?.clearSeriesPlaybackCache && (
                                  <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={async () => {
                                    try {
                                      const res = await window.electronAPI.clearSeriesPlaybackCache(seriesId);
                                      if (res?.success === false) showToast(res.error || '清理缓存失败');
                                      else showToast('已清理本剧在线播放缓存');
                                    } catch (err) { showToast(err?.message || '清理缓存失败'); }
                                  }}>
                                    <span className="feed-cinema-menu-left">
                                      <Msi className="material-symbols-outlined text-[16px]" aria-hidden="true">cleaning_services</Msi>
                                      <span>{t('清理缓存')}</span>
                                    </span>
                                  </DropdownMenu.Item>
                                )}
                              </div>
                              {window.electronAPI?.deleteEpisodeFile && (
                                <>
                                  <DropdownMenu.Separator className="feed-cinema-menu-sep" />
                                  <div className="feed-cinema-menu-group">
                                    <DropdownMenu.Item
                                      className="feed-cinema-menu-item"
                                      style={{ color: '#fda4af' }}
                                      onSelect={async () => {
                                        const ok = window.confirm(t(`确定删除第 ${pad(currentEpisode)} 集的本地文件吗？此操作不可撤销。`));
                                        if (!ok) return;
                                        try {
                                          const res = await window.electronAPI.deleteEpisodeFile(seriesId, currentEpisode);
                                          if (res?.success === false) showToast(res.error || '删除本地文件失败');
                                          else showToast(`已删除第${pad(currentEpisode)}集本地文件`);
                                        } catch (err) { showToast(err?.message || '删除本地文件失败'); }
                                      }}
                                    >
                                      <span className="feed-cinema-menu-left">
                                        <Msi className="material-symbols-outlined text-[16px]" style={{ color: '#fda4af' }} aria-hidden="true">delete</Msi>
                                        <span>{t('删除本地文件')}</span>
                                      </span>
                                    </DropdownMenu.Item>
                                  </div>
                                </>
                              )}
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      )}
                    </div>
                  </div>
                </section>

                <div className="space-y-9">
                {/* 2. 选集（全宽） */}
                <section className="w-full space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-white/[0.07]">
                    <div className="flex min-w-0 flex-1 items-center gap-4">
                      <h2 className="shrink-0 whitespace-nowrap font-display text-lg font-bold text-white">选集</h2>
                      <div className="studio-x-scroll min-w-0 flex-1 py-0.5" role="tablist" aria-label={t('季')}
                        onWheel={(event) => {
                          if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.currentTarget.scrollWidth > event.currentTarget.clientWidth) {
                            event.currentTarget.scrollLeft += event.deltaY;
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                          event.preventDefault();
                          const at = seasonTabs.findIndex((s) => String(s.series_id) === String(seriesId));
                          const next = (at + (event.key === 'ArrowRight' ? 1 : -1) + seasonTabs.length) % seasonTabs.length;
                          const targetSeason = seasonTabs[next];
                          const sid = String(targetSeason?.series_id || '');
                          if (targetSeason) switchSeason(targetSeason);
                          requestAnimationFrame(() => event.currentTarget?.querySelector?.(`[data-season="${sid}"]`)?.focus?.());
                        }}>
                        <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-white/[0.04] border border-white/[0.06]">
                          {seasonTabs.map((s, idx) => {
                            const active = String(s.series_id) === String(seriesId);
                            const num = Number(s.seasonNumber) || extractSeasonNumber(s.series_title);
                            const label = s.seasonBadge || (num > 0 ? `第${num}季` : (seasonTabs.length > 1 ? `第${idx + 1}季` : s.series_title));
                            return (
                              <button key={s.series_id} type="button" role="tab" aria-selected={active} data-season={s.series_id}
                                title={s.series_title || label}
                                onClick={() => switchSeason(s)}
                                className={`sd-season-tab studio-press shrink-0 whitespace-nowrap max-w-[140px] truncate px-3.5 min-h-[30px] py-1 rounded-[7px] text-xs cursor-pointer ${active ? 'is-active font-semibold' : 'font-medium text-white/60 hover:text-white hover:bg-white/[0.05]'} ${s.upcoming ? 'opacity-60' : ''}`}>
                                {label}{s.upcoming ? ' · 待上线' : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <div className="flex items-center bg-white/[0.04] border border-white/[0.08] rounded-[10px] p-0.5">
                        <button type="button" title={t('网格视图')} aria-label={t('网格视图')} aria-pressed={view === 'grid'}
                          className={`studio-press w-8 h-8 flex items-center justify-center rounded-[7px] cursor-pointer ${view === 'grid' ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'}`}
                          onClick={() => setView('grid')}>
                          <Msi className="material-symbols-outlined text-[16px]" aria-hidden="true">grid_view</Msi>
                        </button>
                        <button type="button" title={t('列表视图')} aria-label={t('列表视图')} aria-pressed={view === 'list'}
                          className={`studio-press w-8 h-8 flex items-center justify-center rounded-[7px] cursor-pointer ${view === 'list' ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'}`}
                          onClick={() => setView('list')}>
                          <Msi className="material-symbols-outlined text-[16px]" aria-hidden="true">format_list_bulleted</Msi>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input value={jump} onChange={(e) => setJump(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') handleJump(); }}
                          disabled={!total}
                          aria-label={t('跳转集数')}
                          className="w-24 px-3 py-1.5 rounded-[8px] bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-white/55 focus:outline-none focus:border-[var(--cinema-accent)]/60 disabled:opacity-40"
                          max={total || undefined} min="1" placeholder="跳转集数" type="number" />
                        <button type="button" onClick={handleJump} disabled={!total}
                          className="studio-press px-3.5 py-1.5 rounded-[8px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-white/85 cursor-pointer disabled:opacity-40 disabled:cursor-default">定位</button>
                      </div>
                    </div>
                  </div>

                  {pageCount > 1 && episodes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {Array.from({ length: pageCount }, (_, i) => {
                        const rStart = i * PAGE_SIZE + 1;
                        const rEnd = Math.min((i + 1) * PAGE_SIZE, total);
                        const active = safePage === i;
                        return (
                          <button key={rStart} type="button" onClick={() => setPage(i)}
                            className={`sd-range-pill studio-press px-3 py-1 rounded-[8px] text-xs font-display cursor-pointer ${active
                              ? 'is-active font-semibold text-white'
                              : 'text-white/50 hover:text-white hover:bg-white/[0.06]'}`}>
                            {rStart}-{rEnd}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {episodes.length === 0 && episodesLoading ? (
                    <div className="grid grid-cols-5 sm:grid-cols-6 md:grid-cols-10 xl:grid-cols-12 gap-2" aria-hidden="true">
                      {Array.from({ length: 24 }, (_, i) => (
                        <div key={i} className="h-10 rounded-[10px] border border-white/[0.05] bg-white/[0.04] animate-pulse" />
                      ))}
                    </div>
                  ) : episodes.length === 0 ? (
                    <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-white/[0.08] bg-white/[0.03] px-4 py-3">
                      <Msi className="material-symbols-outlined text-[18px] text-[#B8AFA0]">cloud_off</Msi>
                      <p className="min-w-0 flex-1 text-xs text-white/70">{episodeError || '暂未获取到分集列表。'}</p>
                      <button type="button" onClick={() => setRetryTick((t) => t + 1)}
                        className="studio-press shrink-0 px-3.5 py-1.5 rounded-[8px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-white/85 cursor-pointer">重试</button>
                    </div>
                  ) : (
                    <>
                  <div className={`grid grid-cols-5 sm:grid-cols-6 md:grid-cols-10 xl:grid-cols-12 gap-2 ${view === 'grid' ? '' : 'hidden'}`}>
                    {pageEps.map((ep) => {
                      const isCurrent = ep.vid_index === currentEpisode;
                      const isWatched = ep.vid_index < currentEpisode;
                      const canPlay = playableEp(ep);
                      return (
                        <button key={ep.vid || ep.vid_index} type="button" onClick={() => selectEpisode(ep)}
                          disabled={!canPlay}
                          className={`sd-ep ${isCurrent ? 'is-current' : ''} relative h-10 rounded-[10px] text-xs font-display flex items-center justify-center ${isCurrent
                            ? 'bg-[#d80812]/[0.15] border border-[#f5323b]/50 text-[#f5323b] font-semibold shadow-[inset_0_-2px_0_#d80812] cursor-pointer'
                            : `bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] ${isWatched ? 'text-white/45' : 'text-white/80'} ${canPlay ? 'cursor-pointer' : 'opacity-40'}`}`}>
                          {pad(ep.vid_index)}
                        </button>
                      );
                    })}
                  </div>

                  <div className={`max-h-64 overflow-y-auto studio-artboard-scroll rounded-[16px] border border-white/[0.08] bg-white/[0.03] divide-y divide-white/[0.06] ${view === 'list' ? '' : 'hidden'}`}>
                    {pageEps.map((ep) => {
                      const isCurrent = ep.vid_index === currentEpisode;
                      const isWatched = ep.vid_index < currentEpisode;
                      const canPlay = playableEp(ep);
                      return (
                        <button key={ep.vid || ep.vid_index} type="button" onClick={() => selectEpisode(ep)}
                          disabled={!canPlay}
                          className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors ${isCurrent ? 'bg-[var(--cinema-accent)]/15' : 'hover:bg-white/[0.04]'} ${canPlay ? '' : 'opacity-40'}`}>
                          <div className={`flex items-center gap-4 text-xs font-display tabular-nums ${isCurrent ? 'text-white font-semibold' : isWatched ? 'text-white/45' : 'text-white/80'}`}>
                            <span>第 {pad(ep.vid_index)} 集</span>
                          </div>
                          {isCurrent
                            ? <span className="w-2 h-2 rounded-[9999px] bg-[var(--cinema-accent)]" />
                            : isWatched ? <Msi className="material-symbols-outlined text-[15px] text-white/55">check</Msi> : null}
                        </button>
                      );
                    })}
                  </div>
                    </>
                  )}
                </section>

                  {/* 3. 同源 / 系列改编作品（全宽紧凑列表，不与季切换重复） */}
                  {dedupedRelated.length > 0 && (
                    <section className="space-y-3" aria-label={t('同源与系列作品')}>
                      <div className="flex items-center justify-between gap-3 pb-2 border-b border-white/[0.07]">
                        <h2 className="font-display text-lg font-bold text-white">{t('同源与系列作品')}</h2>
                        <span className="text-xs text-white/50 tabular-nums">{t('{0} 部', [dedupedRelated.length])}</span>
                      </div>
                      <div className="space-y-2">
                        {dedupedRelated.map((item) => {
                          const epCount = Number(item.episode_count) || 0;
                          const itemRating = Number(item.rating) || 0;
                          return (
                            <button
                              key={item.series_id}
                              type="button"
                              onClick={() => openGuess(item)}
                              className="w-full flex items-center gap-3.5 p-2.5 rounded-[12px] bg-[var(--surface-panel)] hover:bg-white/[0.06] border border-[var(--border-subtle)] hover:border-white/15 transition-colors text-left cursor-pointer"
                            >
                              <div className="shrink-0 w-11 aspect-[3/4] rounded-[8px] overflow-hidden bg-white/[0.05]">
                                <CoverImage
                                  src={item.cover}
                                  alt={item.series_title}
                                  thumbWidth={120}
                                  className="w-full h-full object-cover"
                                  fallback={<div className="w-full h-full flex items-center justify-center text-white/35"><Msi className="material-symbols-outlined text-[18px]">movie</Msi></div>}
                                />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[13px] font-semibold text-white truncate">{item.series_title}</span>
                                  {item.seasonBadge && (
                                    <span className="px-2 py-0.5 rounded-full bg-white/[0.08] text-[11px] font-medium text-white/80">
                                      {item.seasonBadge}
                                    </span>
                                  )}
                                  {item.upcoming && (
                                    <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[11px] text-white/65">
                                      {t('待上线')}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-white/50 tabular-nums">
                                  {epCount > 0 && <span>{t('全{0}集', [epCount])}</span>}
                                  {itemRating > 0 && <span className="text-[#f5323b]">{itemRating} {t('分')}</span>}
                                  {item.description && <span className="truncate max-w-[460px]">{item.description}</span>}
                                </div>
                              </div>
                              <span className="shrink-0 px-3 py-1 rounded-full bg-white/[0.06] text-[12px] font-medium text-white/80">
                                {t('查看')}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* 4. 相关推荐 / 热播推荐（全宽横排，消除左下大面积留白） */}
                  {filteredGuess.length > 0 && (
                    <section className="space-y-4" aria-label={guessOfficial ? '相关推荐' : '热播推荐'}>
                      <div className="flex items-center justify-between gap-3 pb-2 border-b border-white/[0.07]">
                        <h2 className="font-display text-lg font-bold text-white">{guessOfficial ? '相关推荐' : '热播推荐'}</h2>
                        <span className="text-xs text-white/50 tabular-nums">{filteredGuess.length} 部</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-4">
                        {filteredGuess.map((item) => {
                          const category = (Array.isArray(item.tags) && item.tags[0]) || item.category || item.content_type || '';
                          return (
                            <PosterCard
                              key={item.series_id}
                              src={item.cover}
                              title={item.series_title}
                              subtitle={category}
                              thumbWidth={240}
                              ariaLabel={`查看《${item.series_title}》`}
                              onClick={() => openGuess(item)}
                            />
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* 5. 同类型 / 猜你还想看（仅当已有官方关联推荐时补充，避免与热播兜底重复） */}
                  {sameTypeRecommendations.length > 0 && (
                    <section className="space-y-4" aria-label={t('同类型推荐')}>
                      <div className="flex items-center justify-between gap-3 pb-2 border-b border-white/[0.07]">
                        <div className="flex items-center gap-2.5">
                          <h2 className="font-display text-lg font-bold text-white">{t('同类型推荐')}</h2>
                          {tags[0] && (
                            <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[11px] text-white/65">
                              {tags[0]}
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-white/50 tabular-nums">{sameTypeRecommendations.length} 部</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-4">
                        {sameTypeRecommendations.map((item) => {
                          const category = (Array.isArray(item.tags) && item.tags[0]) || item.category || item.content_type || '';
                          return (
                            <PosterCard
                              key={item.series_id}
                              src={item.cover}
                              title={item.series_title}
                              subtitle={category}
                              thumbWidth={240}
                              ariaLabel={`查看《${item.series_title}》`}
                              onClick={() => openGuess(item)}
                            />
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* 6. 剧评 / 热评（对接真实 getPcComments 公开剧评接口） */}
                  <section className="space-y-4" aria-label={t('剧评')}>
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-white/[0.07]">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="font-display text-lg font-bold text-white">{t('剧评')}</h2>
                        {rating > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.08] text-[#f5323b] text-[11px] font-semibold tabular-nums">
                            <Msi className="material-symbols-outlined text-[12px]" style={{ fontVariationSettings: "'FILL' 1" }}>star</Msi>
                            <span>{rating} {t('分')}</span>
                          </span>
                        )}
                        {reviews.loaded && reviews.total > 0 && (
                          <span className="text-xs text-white/50 tabular-nums">{t('{0} 条剧评', [reviews.total])}</span>
                        )}
                      </div>
                    </div>

                    {reviews.loading && reviews.items.length === 0 ? (
                      <div className="space-y-3" aria-busy="true" aria-label={t('正在加载剧评')}>
                        {Array.from({ length: 3 }, (_, idx) => (
                          <div key={idx} className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 flex gap-3.5">
                            <div className="w-9 h-9 rounded-full bg-white/[0.06] animate-pulse shrink-0" />
                            <div className="flex-1 space-y-2">
                              <div className="h-3.5 w-28 rounded bg-white/[0.06] animate-pulse" />
                              <div className="h-3 w-full rounded bg-white/[0.05] animate-pulse" />
                              <div className="h-3 w-4/5 rounded bg-white/[0.05] animate-pulse" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : reviews.error && reviews.items.length === 0 ? (
                      <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-white/[0.08] bg-[var(--surface-panel)] px-4 py-3.5">
                        <span className="flex-1 min-w-0 text-xs text-white/65">{reviews.error}</span>
                        <button
                          type="button"
                          onClick={() => loadSeriesReviews(0, false)}
                          className="studio-press shrink-0 px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-white/85 cursor-pointer"
                        >
                          {t('重试')}
                        </button>
                      </div>
                    ) : reviews.items.length === 0 ? (
                      <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-8 text-center text-xs text-white/50">
                        {t('暂无公开剧评，看完来推荐流或播放页聊聊吧')}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {reviews.items.map((item, idx) => {
                          const author = item.author || item.user_name || t('红果用户');
                          const timeText = formatReviewTime(item.create_time || item.created_at || item.time);
                          const likes = Number(item.likes ?? item.digg_count) || 0;
                          const itemScore = Number(item.score || item.rating) || 0;
                          return (
                            <article
                              key={item.id || `${author}-${idx}`}
                              className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 flex items-start gap-3.5"
                            >
                              <DetailReviewAvatar name={author} src={item.avatar} />
                              <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[13px] font-semibold text-white/90">{author}</span>
                                  {itemScore > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[11px] font-medium text-[#f5323b] tabular-nums">
                                      {itemScore} {t('分')}
                                    </span>
                                  )}
                                  {timeText && <span className="text-[11px] text-white/45">{timeText}</span>}
                                </div>
                                <p className="text-[13px] leading-relaxed text-white/75 whitespace-pre-line break-words m-0">
                                  {item.content}
                                </p>
                                <div className="flex items-center gap-4 pt-0.5 text-[11px] text-white/45 tabular-nums">
                                  {likes > 0 && (
                                    <span className="inline-flex items-center gap-1">
                                      <Msi className="material-symbols-outlined text-[13px]">thumb_up</Msi>
                                      <span>{likes}</span>
                                    </span>
                                  )}
                                  {Number(item.reply_count) > 0 && (
                                    <span>{t('{0} 条回复', [item.reply_count])}</span>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                        {reviews.hasMore && (
                          <div className="pt-1 flex justify-center">
                            <button
                              type="button"
                              disabled={reviews.loadingMore}
                              onClick={() => loadSeriesReviews(reviews.nextOffset, true)}
                              className="studio-press px-5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-white/85 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {reviews.loadingMore ? t('正在加载…') : t('加载更多剧评')}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </div>
              </main>
            )}
          </div>
        </div>
      </div>

      <StudioToast visible={Boolean(toast)} text={toast} />
    </>
  );
}
