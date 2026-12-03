import { useCallback, useEffect, useRef, useState } from 'react';

const seasonsCache = new Map();

export function extractSeasonBadge(title = '', index = 0) {
  const raw = String(title || '').trim();
  const match = raw.match(/(第[一二三四五六七八九十百千万\d]+[季部]|(?:S|Season)\s*\d+|[一二三四五六七八九十\d]+季)$/i);
  if (match) return match[1];
  const inner = raw.match(/(第[一二三四五六七八九十百千万\d]+[季部])/);
  if (inner) return inner[1];
  return `系列 #${index + 1}`;
}

export default function useSeriesSeasons(seriesId, { autoRemote = false } = {}) {
  const sid = seriesId ? String(seriesId) : '';
  const [seasons, setSeasons] = useState(() => (sid && seasonsCache.get(sid)) || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqRef = useRef(0);

  const loadSeasons = useCallback(async (includeRemote = true) => {
    if (!sid || !window.electronAPI?.findSeriesSequels) return [];
    const cached = seasonsCache.get(sid);
    if (cached && cached.length > 0 && !includeRemote) {
      setSeasons(cached);
      return cached;
    }
    const token = ++reqRef.current;
    if (includeRemote) setLoading(true);
    setError('');
    try {
      const local = await window.electronAPI.findSeriesSequels(sid, { localOnly: true });
      if (token !== reqRef.current) return [];
      const localList = Array.isArray(local?.results) ? local.results : [];
      if (localList.length > 0) {
        seasonsCache.set(sid, localList);
        setSeasons(localList);
      }
      if (!includeRemote) return localList;

      const remote = await window.electronAPI.findSeriesSequels(sid);
      if (token !== reqRef.current) return [];
      const remoteList = Array.isArray(remote?.results) ? remote.results : [];
      const merged = new Map();
      [...localList, ...remoteList].forEach((item) => {
        if (item?.series_id) merged.set(String(item.series_id), item);
      });
      const finalList = [...merged.values()];
      seasonsCache.set(sid, finalList);
      setSeasons(finalList);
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
  }, [sid]);

  useEffect(() => {
    reqRef.current++;
    setError('');
    if (!sid) {
      setSeasons([]);
      setLoading(false);
      return;
    }
    const cached = seasonsCache.get(sid);
    if (cached) {
      setSeasons(cached);
    } else {
      setSeasons([]);
    }
    loadSeasons(autoRemote);
  }, [sid, autoRemote, loadSeasons]);

  return { seasons, loading, error, reload: () => loadSeasons(true) };
}
