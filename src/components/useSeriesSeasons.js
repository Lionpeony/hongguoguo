import { useCallback, useEffect, useRef, useState } from 'react';

const seasonsCache = new Map();
const PERSIST_KEY = 'hongguo:seasons-cache:v1';
const PERSIST_TTL_MS = 30 * 60 * 1000;
const PERSIST_MAX = 80;
// 每部剧的"搜索补齐"尝试时间，5 分钟内不重复打搜索接口
const searchAttempted = new Map();

let persistedSeasonsMem = null;
let persistedSeasonsTimer = null;

function readPersistedSeasonsMap() {
  if (persistedSeasonsMem) return persistedSeasonsMem;
  if (typeof window === 'undefined') return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(PERSIST_KEY) || '{}');
    persistedSeasonsMem = raw && typeof raw === 'object' ? raw : {};
    return persistedSeasonsMem;
  } catch {
    return {};
  }
}

function readPersistedSeasons(sid) {
  if (!sid || typeof window === 'undefined') return null;
  try {
    const entry = readPersistedSeasonsMap()?.[sid];
    if (!entry || !Array.isArray(entry.seasons) || Date.now() - Number(entry.ts || 0) > PERSIST_TTL_MS) {
      return null;
    }
    return { seasons: entry.seasons, sameIpWorks: Array.isArray(entry.sameIpWorks) ? entry.sameIpWorks : [] };
  } catch { return null; }
}

function writePersistedSeasons(sid, value) {
  if (!sid || typeof window === 'undefined' || !Array.isArray(value?.seasons)) return;
  try {
    const raw = readPersistedSeasonsMap();
    const now = Date.now();
    const next = { [sid]: { seasons: value.seasons, sameIpWorks: value.sameIpWorks || [], ts: now } };
    for (const [k, v] of Object.entries(raw)) {
      if (k === sid || !v || now - Number(v.ts || 0) > PERSIST_TTL_MS) continue;
      next[k] = v;
      if (Object.keys(next).length >= PERSIST_MAX) break;
    }
    persistedSeasonsMem = next;
    clearTimeout(persistedSeasonsTimer);
    persistedSeasonsTimer = setTimeout(() => {
      try {
        window.localStorage.setItem(PERSIST_KEY, JSON.stringify(persistedSeasonsMem || {}));
      } catch {}
    }, 0);
  } catch {}
}

function getCachedSeasons(sid) {
  if (!sid) return null;
  const mem = seasonsCache.get(sid);
  if (mem) return mem;
  const disk = readPersistedSeasons(sid);
  if (disk) seasonsCache.set(sid, disk);
  return disk;
}

function hasCompleteSeasonSequence(list, ownTitle = '') {
  if (!Array.isArray(list) || list.length === 0) return false;
  const nums = new Set();
  let maxNum = 0;
  for (const item of list) {
    const n = Number(item?.seasonNumber) || extractSeasonNumber(item?.series_title);
    if (n <= 0) return false;
    nums.add(n);
    if (n > maxNum) maxNum = n;
  }
  const ownNum = extractSeasonNumber(ownTitle);
  if (ownNum > 0) nums.add(ownNum);
  let gaps = 0;
  for (let i = 1; i <= maxNum; i++) {
    if (!nums.has(i)) gaps++;
    if (gaps > 1) return false;
  }
  return true;
}

export function extractSeasonNumber(title = '') {
  const raw = String(title || '').trim();
  const numMatch = raw.match(/(?:第|S|Season\s*)(\d{1,3})(?:[季部])?/i);
  if (numMatch) return Number(numMatch[1]);
  const zhMatch = raw.match(/第([零一二三四五六七八九十百千万]+)[季部]/);
  if (zhMatch) {
    const map = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    const s = zhMatch[1];
    if (s === '十') return 10;
    if (s.includes('十')) {
      const [tens, ones] = s.split('十');
      const tVal = tens ? (map[tens] || 1) : 1;
      const oVal = ones ? (map[ones] || 0) : 0;
      return tVal * 10 + oVal;
    }
    return map[s] || 0;
  }
  // 兼容「全球死考：刚下刑场你让我去考试2」这类末尾直接跟季号数字的命名
  const tailNum = raw.match(/[^\d](\d{1,2})$/);
  if (tailNum) {
    const n = Number(tailNum[1]);
    if (n >= 2 && n <= 20) return n;
  }
  return 0;
}

export function extractSeasonBadge(title = '', index = 0) {
  const raw = String(title || '').trim();
  const match = raw.match(/(第[一二三四五六七八九十百千万\d]+[季部]|(?:S|Season)\s*\d+|[一二三四五六七八九十\d]+季)$/i);
  if (match) return match[1];
  const inner = raw.match(/(第[一二三四五六七八九十百千万\d]+[季部])/);
  if (inner) return inner[1];
  return `系列 #${index + 1}`;
}

export function extractSeriesBase(title = '') {
  return String(title || '')
    .normalize('NFKC')
    .replace(/[\s（(]*(?:第[一二三四五六七八九十百千万\d]+[季部]|[季部]\d+|(?:S|Season)\s*\d+|[一二三四五六七八九十\d]+季|\d{1,2})[)）]?\s*$/i, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase();
}

function isSameSeriesFamily(candidateTitle, targetTitle) {
  if (!targetTitle) return true;
  const targetBase = extractSeriesBase(targetTitle);
  const candBase = extractSeriesBase(candidateTitle);
  if (!targetBase || !candBase) return false;
  return candBase === targetBase;
}

// 去掉末尾的「第X季/部」，得到用于搜索的基础标题
function seasonSearchKeyword(title = '') {
  return String(title || '')
    .replace(/[\s（(]*第[零一二三四五六七八九十百千万\d]+[季部][)）]?\s*$/, '')
    .trim();
}

function collectSeasonList(payload, targetTitle = '') {
  const official = payload?.officialRelated === true;
  const cands = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const res = Array.isArray(payload?.results) ? payload.results : [];
  const merged = new Map();
  [...cands, ...res].forEach((item) => {
    if (!item?.series_id || !item?.series_title) return;
    const isOfficialItem = official || item._official === true;
    if (!isOfficialItem && targetTitle && !isSameSeriesFamily(item.series_title, targetTitle)) return;
    merged.set(String(item.series_id), official ? { ...item, _official: true } : item);
  });
  return [...merged.values()].sort((a, b) => {
    // 官方数据自带 seasonNumber / seasonBadge，优先用它们；标题正则只在缺失时兜底
    const sa = Number(a?.seasonNumber) || extractSeasonNumber(a?.series_title);
    const sb = Number(b?.seasonNumber) || extractSeasonNumber(b?.series_title);
    if (sa && sb && sa !== sb) return sa - sb;
    if (sa && !sb) return -1;
    if (!sa && sb) return 1;
    return String(a?.series_title || '').localeCompare(String(b?.series_title || ''), 'zh-CN');
  });
}

export default function useSeriesSeasons(seriesId, { autoRemote = true, seriesTitle = '' } = {}) {
  const sid = seriesId ? String(seriesId) : '';
  const initial = sid ? getCachedSeasons(sid) : null;
  const [seasons, setSeasons] = useState(() => (Array.isArray(initial) ? initial : initial?.seasons) || []);
  const [sameIpWorks, setSameIpWorks] = useState(() => (Array.isArray(initial) ? [] : initial?.sameIpWorks) || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqRef = useRef(0);

  const loadSeasons = useCallback(async (includeRemote = true) => {
    if (!sid || !window.electronAPI?.findSeriesSequels) return [];
    const cached = getCachedSeasons(sid);
    const cachedSeasons = Array.isArray(cached) ? cached : cached?.seasons;
    const cachedSameIp = Array.isArray(cached) ? [] : (cached?.sameIpWorks || []);
    if (!includeRemote) {
      if (cachedSeasons && cachedSeasons.length > 0) {
        setSeasons(cachedSeasons);
        setSameIpWorks(cachedSameIp);
        return cachedSeasons;
      }
      const token = ++reqRef.current;
      setLoading(true);
      try {
        const local = await window.electronAPI.findSeriesSequels(sid, { localOnly: true });
        if (token !== reqRef.current) return [];
        const localList = collectSeasonList(local, seriesTitle);
        if (localList.length > 0) {
          const entry = { seasons: localList, sameIpWorks: cachedSameIp };
          seasonsCache.set(sid, entry);
          setSeasons(localList);
          setSameIpWorks(cachedSameIp);
        }
        return localList;
      } catch (err) {
        if (token === reqRef.current) setError(err?.message || '获取系列季集失败');
        return [];
      } finally {
        if (token === reqRef.current) setLoading(false);
      }
    }

    const token = ++reqRef.current;
    if (!(cachedSeasons && cachedSeasons.length > 0)) setLoading(true);
    setError('');
    try {
      const remote = await window.electronAPI.findSeriesSequels(sid);
      if (token !== reqRef.current) return [];
      const remoteList = collectSeasonList(remote, seriesTitle);
      const nextSameIp = Array.isArray(remote?.sameIpWorks) ? remote.sameIpWorks : [];
      let finalList;
      if (remote?.officialRelated && remoteList.length > 0) {
        finalList = remoteList;
      } else {
        const local = await window.electronAPI.findSeriesSequels(sid, { localOnly: true }).catch(() => null);
        if (token !== reqRef.current) return [];
        const localList = collectSeasonList(local, seriesTitle);
        const merged = new Map();
        [...localList, ...remoteList].forEach((item) => {
          if (item?.series_id) merged.set(String(item.series_id), item);
        });
        // 只保留真正带季号的条目，避免把「系列 #4」这类无季号关联作品当成一季
        const numbered = [...merged.values()].filter(item =>
          Number(item?.seasonNumber) > 0 || extractSeasonNumber(item?.series_title) > 0);
        finalList = collectSeasonList({ results: numbered }, seriesTitle);
      }

      // 官方关联已给出连续完整季序（允许当前剧占 1 个空缺）时直接落地渲染，不再串行阻塞等待 searchSeries
      const entry = { seasons: finalList, sameIpWorks: nextSameIp };
      if (finalList.length > 0 || nextSameIp.length > 0) {
        seasonsCache.set(sid, entry);
        writePersistedSeasons(sid, entry);
      }
      setSeasons(finalList);
      setSameIpWorks(nextSameIp);

      const officialComplete = remote?.officialRelated === true && hasCompleteSeasonSequence(finalList, seriesTitle);
      const seasonNums = finalList.map(item => Number(item.seasonNumber) || extractSeasonNumber(item.series_title));
      const needsSearch = !officialComplete && (finalList.length === 0 || !seasonNums.includes(1) || seasonNums.some(n => !n));
      const searchedAt = searchAttempted.get(sid) || 0;
      if (needsSearch && Date.now() - searchedAt > 5 * 60 * 1000) {
        searchAttempted.set(sid, Date.now());
        const keyword = seasonSearchKeyword(seriesTitle);
        if (keyword && window.electronAPI?.searchSeries) {
          try {
            const searched = await window.electronAPI.searchSeries(keyword);
            if (token !== reqRef.current) return finalList;
            const searchedList = Array.isArray(searched) ? searched : (searched?.results || []);
            const merged = new Map();
            for (const item of searchedList) {
              if (item?.series_id && item?.series_title) merged.set(String(item.series_id), item);
            }
            for (const item of finalList) {
              if (!item?.series_id || !item?.series_title) continue;
              const prev = merged.get(String(item.series_id));
              merged.set(String(item.series_id), {
                ...(prev || {}),
                ...item,
                _official: remote?.officialRelated === true || item._official === true,
              });
            }
            finalList = collectSeasonList({ results: [...merged.values()] }, seriesTitle);
            const updated = { seasons: finalList, sameIpWorks: nextSameIp };
            seasonsCache.set(sid, updated);
            writePersistedSeasons(sid, updated);
            setSeasons(finalList);
          } catch { /* 搜索失败时保留原列表 */ }
        }
      }

      if (remote && remote.success === false && finalList.length === 0) {
        setError(remote.error || '暂未找到其他季集');
      }
      return finalList;
    } catch (err) {
      if (token === reqRef.current) {
        setError(err?.message || '获取系列季集失败');
      }
      return [];
    } finally {
      if (token === reqRef.current) setLoading(false);
    }
  }, [sid, seriesTitle]);

  useEffect(() => {
    reqRef.current++;
    setError('');
    if (!sid) {
      setSeasons([]);
      setSameIpWorks([]);
      setLoading(false);
      return;
    }
    const cached = getCachedSeasons(sid);
    if (cached) {
      setSeasons(Array.isArray(cached) ? cached : (cached.seasons || []));
      setSameIpWorks(Array.isArray(cached) ? [] : (cached.sameIpWorks || []));
    } else {
      setSeasons([]);
      setSameIpWorks([]);
    }
    loadSeasons(autoRemote);
  }, [sid, autoRemote, loadSeasons]);

  return { seasons, sameIpWorks, loading, error, reload: () => loadSeasons(true) };
}
