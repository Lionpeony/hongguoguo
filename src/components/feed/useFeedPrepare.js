import { useCallback } from 'react';
import { detectHevcSupport } from '../mediaCapabilities';
import { allowsLowerQuality } from '../../playbackQualityPolicy.mjs';
import { PLAYBACK_BUDGET_MS, prepareOnlineWithBudget } from '../playback/playbackStateMachine.mjs';

// 推荐流取源准备：缓存命中、快照集、回退首集与正常选集走同一条构造路径。
// 组件只提供缓存/详情依赖，避免三分支各写一份 entry 结构。
export default function useFeedPrepare({
  qualityRef,
  detailCache,
  streamCache,
  pendingPrepareRef,
  prepareRequestRef,
  ensureDetail,
  firstPlayable,
  itemKey,
  playable,
  readEpCache,
  withTimeout,
}) {
  const prepare = useCallback(async (item, options = {}) => {
    const id = itemKey(item);
    const startedAt = performance.now();
    const chosenQuality = options.quality || qualityRef.current;
    const cachedEp = !options.vid && !options.episode && !detailCache.current.has(id) ? readEpCache()[id] : null;

    const request = async ({ vid, vidIndex, contentType, prefetch }) => {
      const signal = options.signal;
      if (signal?.aborted) {
        const err = new Error('准备已取消');
        err.name = 'AbortError';
        throw err;
      }
      const requestId = crypto.randomUUID();
      if (prepareRequestRef && !prefetch) prepareRequestRef.current = requestId;
      // 顺带把目标集之后的几集 vid 交给主进程批量取源（App 竞速会一次换回后续 model 并写入缓存），
      // 后续切集直接命中缓存，不再逐集重新联网。
      const batchVids = Array.isArray(options.batchVids)
        ? [...new Set(options.batchVids.map(item => String(item || '').trim())
            .filter(item => /^\d{1,30}$/.test(item) && item !== String(vid)))].slice(0, 3)
        : [];
      try {
        const prepared = await prepareOnlineWithBudget(
          {
            requestId,
            vid,
            seriesId: id,
            vidIndex,
            contentType: contentType || '',
            quality: chosenQuality,
            allowLowerQuality: allowsLowerQuality(chosenQuality),
            hevcSupported: detectHevcSupport(),
            prefetch: prefetch === true,
            force: options.force === true,
            ...(batchVids.length ? { sdkBatchVids: batchVids } : {}),
          },
          prefetch ? PLAYBACK_BUDGET_MS.PREFETCH : PLAYBACK_BUDGET_MS.INTERACTIVE,
          { signal, timeoutMessage: '准备片源超时' },
        );
        return { requestId, prepared };
      } finally {
        if (prepareRequestRef?.current === requestId) prepareRequestRef.current = '';
      }
    };

    const entryFrom = (requestId, prepared, key, vid) => ({
      requestId,
      streamId: prepared.streamId,
      url: prepared.url,
      key,
      quality: chosenQuality,
      vid,
      codec: prepared.codec || '',
      sourceProvider: prepared.sourceProvider || '',
      resolvedQuality: prepared.quality || '',
      width: Number(prepared.width) || 0,
      height: Number(prepared.height) || 0,
      cached: prepared.cached === true,
      streaming: prepared.streaming === true,
      stream: prepared.stream === true,
      extension: prepared.extension || '',
    });

    if (cachedEp?.vid && cachedEp?.vid_index) {
      const fastKey = `${id}:${cachedEp.vid}:${chosenQuality}`;
      const existingFast = streamCache.current.get(fastKey);
      if (existingFast && detailCache.current.has(id)) {
        const data = detailCache.current.get(id);
        const chosen = (data.episodes || []).find(ep => String(ep.vid) === String(cachedEp.vid));
        if (chosen) {
          console.info('[Prepare]', id, 'path=cache', `${Math.round(performance.now() - startedAt)}ms`);
          return { detail: data, episode: chosen, entry: existingFast };
        }
      }
      if (!pendingPrepareRef.current.has(fastKey)) {
        const fastTask = (async () => {
          let pendingRequestId = '';
          try {
            const { requestId, prepared } = await request({
              vid: cachedEp.vid,
              vidIndex: cachedEp.vid_index,
              contentType: item.content_type || cachedEp.content_type || '',
              prefetch: options.prefetch,
            });
            if (prepared?.success) {
              pendingRequestId = requestId;
              const cachedDetail = detailCache.current.get(id) || null;
              const chosen = cachedDetail?.episodes?.find(ep => String(ep.vid) === String(cachedEp.vid)) || {
                ...cachedEp,
                series_id: id,
                series_title: item.series_title || '',
                cover: item.cover || '',
              };
              pendingRequestId = '';
              const entry = entryFrom(requestId, prepared, fastKey, cachedEp.vid);
              streamCache.current.set(fastKey, entry);
              console.info('[Prepare]', id, 'path=online', `${Math.round(performance.now() - startedAt)}ms`,
                `cached=${entry.cached} streaming=${entry.streaming} q=${entry.resolvedQuality || entry.quality}`);
              return { detail: cachedDetail, episode: chosen, entry };
            } else if (prepared?.code === 'PREPARE_TIMEOUT') {
              // 超时说明网络/来源已不可用，不再换集重赌一次完整预算。
              throw Object.assign(new Error(prepared.error || '准备片源超时'), { code: 'PREPARE_TIMEOUT' });
            }
          } catch (error) {
            if (error?.code === 'PREPARE_TIMEOUT' || error?.name === 'AbortError') {
              if (pendingRequestId) window.electronAPI?.releaseOnlinePlay?.({ requestId: pendingRequestId }).catch(() => {});
              throw error;
            }
          }
          // 失败、超时或快照集已失效时，释放可能已建立的在线会话。
          if (pendingRequestId) window.electronAPI?.releaseOnlinePlay?.({ requestId: pendingRequestId }).catch(() => {});
          // 快照集失败时回退到正常解析出的首个可播放集。
          const data = await ensureDetail(item);
          const chosen = firstPlayable(data);
          if (!playable(chosen)) throw new Error('暂无可播放分集');
          const { requestId, prepared } = await request({
            vid: chosen.vid,
            vidIndex: chosen.vid_index,
            contentType: item.content_type || chosen.content_type || '',
            prefetch: options.prefetch,
          });
          if (!prepared?.success) throw new Error(prepared?.error || '准备片源失败');
          const fbKey = `${id}:${chosen.vid}:${chosenQuality}`;
          const entry = entryFrom(requestId, prepared, fbKey, chosen.vid);
          streamCache.current.set(fbKey, entry);
          return { detail: data, episode: chosen, entry };
        })().finally(() => {
          pendingPrepareRef.current.delete(fastKey);
        });
        pendingPrepareRef.current.set(fastKey, fastTask);
      }
      return pendingPrepareRef.current.get(fastKey);
    }

    const normal = async data => {
      let chosen = options.vid
        ? (data.episodes || []).find(ep => String(ep.vid) === String(options.vid))
        : (options.episode || firstPlayable(data));
      if (!playable(chosen) && options.vid) chosen = options.episode || firstPlayable(data);
      if (!playable(chosen)) throw new Error('暂无可播放分集');
      const key = `${id}:${chosen.vid}:${chosenQuality}`;
      if (options.force !== true) {
        const existing = streamCache.current.get(key);
        if (existing) return { detail: data, episode: chosen, entry: existing };
        if (pendingPrepareRef.current.has(key)) return pendingPrepareRef.current.get(key);
      }
      const task = (async () => {
        const { requestId, prepared } = await request({
          vid: chosen.vid,
          vidIndex: chosen.vid_index,
          contentType: item.content_type || chosen.content_type || '',
          prefetch: options.prefetch,
        });
        if (!prepared?.success) throw new Error(prepared?.error || '准备片源失败');
        const entry = entryFrom(requestId, prepared, key, chosen.vid);
        streamCache.current.set(key, entry);
        return { detail: data, episode: chosen, entry };
      })().finally(() => {
        pendingPrepareRef.current.delete(key);
      });
      pendingPrepareRef.current.set(key, task);
      return task;
    };

    // 推荐卡带 first_vid 时直接起播，不再后台静默预拉整部剧分集（等打开选集或进入完整剧情时按需加载）；
    // 仅当 hintVid 取流失败时才回退完整分集解析。
    const hintVid = !options.vid && !options.episode ? String(options.hintVid || '') : '';
    if (hintVid) {
      const hintKey = `${id}:${hintVid}:${chosenQuality}`;
      const provisional = {
        vid: hintVid,
        vid_index: Number(options.hintVidIndex) || 1,
        series_id: id,
        series_title: item.series_title || '',
        cover: item.cover || '',
        content_type: item.content_type || '',
      };
      if (options.force !== true) {
        const existingHint = streamCache.current.get(hintKey);
        if (existingHint) return { detail: detailCache.current.get(id) || null, episode: provisional, entry: existingHint };
      }
      if (options.force === true || !pendingPrepareRef.current.has(hintKey)) {
        const hintTask = (async () => {
          try {
            const { requestId, prepared } = await request({
              vid: hintVid,
              vidIndex: provisional.vid_index,
              contentType: item.content_type || '',
              prefetch: options.prefetch,
            });
            if (prepared?.success) {
              const entry = entryFrom(requestId, prepared, hintKey, hintVid);
              streamCache.current.set(hintKey, entry);
              return { detail: detailCache.current.get(id) || null, episode: provisional, entry };
            }
          } catch (error) {
            if (error?.name === 'AbortError') throw error;
          }
          if (options.prefetch === true) {
            throw Object.assign(new Error('预取跳过完整分集解析'), { code: 'PREFETCH_SKIPPED' });
          }
          const data = await ensureDetail(item);
          return normal(data);
        })().finally(() => {
          pendingPrepareRef.current.delete(hintKey);
        });
        pendingPrepareRef.current.set(hintKey, hintTask);
      }
      return pendingPrepareRef.current.get(hintKey);
    }

    if (options.prefetch === true) {
      throw Object.assign(new Error('预取跳过完整分集解析'), { code: 'PREFETCH_SKIPPED' });
    }
    const data = await ensureDetail(item);
    return normal(data);
  }, [qualityRef, detailCache, streamCache, pendingPrepareRef, prepareRequestRef, ensureDetail, firstPlayable, itemKey, playable, readEpCache, withTimeout]);

  return prepare;
}
