import { useCallback, useEffect, useRef, useState } from 'react';

const seasonsCache = new Map();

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
    .replace(/[：:·\-—\s]+.*?(第[一二三四五六七八九十百千万\d]+[季部]|[季部]\d+)$/i, '')
    .replace(/(第[一二三四五六七八九十百千万\d]+[季部]|(?:S|Season)\s*\d+|[一二三四五六七八九十\d]+季|\d{1,2})$/i, '')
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

function collectSeasonList(payload, targetTitle = '') {
  const official = payload?.officialRelated === true;
  const cands = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const res = Array.isArray(payload?.results) ? payload.results : [];
  const merged = new Map();
  [...cands, ...res].forEach((item) => {
    if (!item?.series_id || !item?.series_title) return;
    if (!official && targetTitle && !isSameSeriesFamily(item.series_title, targetTitle)) return;
    merged.set(String(item.series_id), item);
  });
  return [...merged.values()].sort((a, b) => {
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
  const initial = sid ? seasonsCache.get(sid) : null;
  const [seasons, setSeasons] = useState(() => (Array.isArray(initial) ? initial : initial?.seasons) || []);
  const [sameIpWorks, setSameIpWorks] = useState(() => (Array.isArray(initial) ? [] : initial?.sameIpWorks) || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqRef = useRef(0);

  const loadSeasons = useCallback(async (includeRemote = true) => {
    if (!sid || !window.electronAPI?.findSeriesSequels) return [];
    const cached = seasonsCache.get(sid);
    const cachedSeasons = Array.isArray(cached) ? cached : cached?.seasons;
    const cachedSameIp = Array.isArray(cached) ? [] : (cached?.sameIpWorks || []);
    if (cachedSeasons && cachedSeasons.length > 0 && !includeRemote) {
      setSeasons(cachedSeasons);
      setSameIpWorks(cachedSameIp);
      return cachedSeasons;
    }
    const token = ++reqRef.current;
    if (includeRemote && !(cachedSeasons && cachedSeasons.length > 0)) setLoading(true);
    setError('');
    try {
      const local = await window.electronAPI.findSeriesSequels(sid, { localOnly: true });
      if (token !== reqRef.current) return [];
      const localList = collectSeasonList(local, seriesTitle);
      if (localList.length > 0) {
        seasonsCache.set(sid, { seasons: localList, sameIpWorks: cachedSameIp });
        setSeasons(localList);
      }
      if (!includeRemote) return localList;

      const remote = await window.electronAPI.findSeriesSequels(sid);
      if (token !== reqRef.current) return [];
      const remoteList = collectSeasonList(remote, seriesTitle);
      const nextSameIp = Array.isArray(remote?.sameIpWorks) ? remote.sameIpWorks : [];
      let finalList;
      if (remote?.officialRelated && remoteList.length > 0) {
        finalList = remoteList;
      } else {
        const merged = new Map();
        [...localList, ...remoteList].forEach((item) => {
          if (item?.series_id) merged.set(String(item.series_id), item);
        });
        finalList = collectSeasonList({ results: [...merged.values()] }, seriesTitle);
      }
      seasonsCache.set(sid, { seasons: finalList, sameIpWorks: nextSameIp });
      setSeasons(finalList);
      setSameIpWorks(nextSameIp);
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
    const cached = seasonsCache.get(sid);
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
