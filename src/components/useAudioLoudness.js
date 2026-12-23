import { useCallback, useEffect, useRef, useState } from 'react';

const LOUDNESS_KEY = 'hongguo:audio-loudness:v1';
const elementGraphs = new WeakMap();

export function readLoudnessEnabled() {
  try {
    const raw = window.localStorage.getItem(LOUDNESS_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function writeLoudnessEnabled(enabled) {
  try {
    window.localStorage.setItem(LOUDNESS_KEY, enabled ? '1' : '0');
  } catch {}
}

function getAudioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

/**
 * Web Audio API 响度均衡与软拐点限幅（AGC + Limiter）：
 * 统一不同短剧/分集的音量基准，压制突发爆音并提升低声对白。
 */
export default function useAudioLoudness(videoRef, active = true, sampleMeter = false) {
  const [enabled, setEnabled] = useState(readLoudnessEnabled);
  const [reductionDb, setReductionDb] = useState(0);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const toggle = useCallback(() => {
    setEnabled(prev => {
      const next = !prev;
      writeLoudnessEnabled(next);
      return next;
    });
  }, []);

  const releaseGraph = useCallback((video) => {
    const graph = video && elementGraphs.get(video);
    if (!graph) return;
    elementGraphs.delete(video);
    try { graph.source.disconnect(); } catch {}
    try { graph.compressor.disconnect(); } catch {}
    try { graph.makeup.disconnect(); } catch {}
    if (graph.ctx.state !== 'closed') graph.ctx.close().catch(() => {});
  }, []);

  // 记录当前绑定 AudioContext 的 <video>：切软解会换元素，不释放会累积触及浏览器硬件上下文上限。
  const boundVideoRef = useRef(null);
  useEffect(() => () => {
    releaseGraph(boundVideoRef.current);
    boundVideoRef.current = null;
  }, [releaseGraph]);

  const syncGraph = useCallback((video, isEnabled) => {
    if (!video || typeof video.tagName !== 'string' || video.tagName.toUpperCase() !== 'VIDEO') return null;
    let graph = elementGraphs.get(video);
    if (!graph) {
      if (!isEnabled) return null;
      const Ctor = getAudioContextCtor();
      if (!Ctor) return null;
      try {
        const ctx = new Ctor();
        const source = ctx.createMediaElementSource(video);
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-20, ctx.currentTime);
        compressor.knee.setValueAtTime(18, ctx.currentTime);
        compressor.ratio.setValueAtTime(6, ctx.currentTime);
        compressor.attack.setValueAtTime(0.08, ctx.currentTime);
        compressor.release.setValueAtTime(0.45, ctx.currentTime);

        const makeup = ctx.createGain();
        makeup.gain.setValueAtTime(1.35, ctx.currentTime);

        source.connect(compressor);
        compressor.connect(makeup);
        makeup.connect(ctx.destination);

        graph = { ctx, source, compressor, makeup, connectedMode: 'loudness' };
        elementGraphs.set(video, graph);
      } catch {
        return null;
      }
    }

    const { ctx, source, compressor, makeup } = graph;
    if (isEnabled && graph.connectedMode !== 'loudness') {
      try {
        source.disconnect();
        source.connect(compressor);
        compressor.connect(makeup);
        makeup.connect(ctx.destination);
        graph.connectedMode = 'loudness';
      } catch {}
    } else if (!isEnabled && graph.connectedMode !== 'bypass') {
      try {
        source.disconnect();
        compressor.disconnect();
        makeup.disconnect();
        source.connect(ctx.destination);
        graph.connectedMode = 'bypass';
      } catch {}
    }

    if (isEnabled && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return graph;
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const video = videoRef.current;
    if (!video) return undefined;
    if (boundVideoRef.current !== video) {
      releaseGraph(boundVideoRef.current);
      boundVideoRef.current = video;
    }

    const apply = () => syncGraph(video, enabledRef.current);
    apply();

    const onPlay = () => apply();
    video.addEventListener?.('play', onPlay);
    video.addEventListener?.('playing', onPlay);

    // 仅在诊断面板打开（sampleMeter 为 true）时才启动压限电平采样，避免平时每 450ms 触发播放器整树重渲染。
    const timer = enabled && sampleMeter
      ? setInterval(() => {
          const graph = elementGraphs.get(video);
          if (graph?.connectedMode === 'loudness' && Number.isFinite(graph.compressor.reduction)) {
            setReductionDb(Number(graph.compressor.reduction.toFixed(1)));
          } else {
            setReductionDb(prev => (prev === 0 ? prev : 0));
          }
        }, 450)
      : null;

    if (!enabled || !sampleMeter) setReductionDb(prev => (prev === 0 ? prev : 0));

    return () => {
      video.removeEventListener?.('play', onPlay);
      video.removeEventListener?.('playing', onPlay);
      if (timer) clearInterval(timer);
    };
  }, [active, enabled, sampleMeter, releaseGraph, syncGraph, videoRef]);

  return {
    enabled,
    toggle,
    reductionDb,
    makeupDb: enabled ? 2.6 : 0,
  };
}
