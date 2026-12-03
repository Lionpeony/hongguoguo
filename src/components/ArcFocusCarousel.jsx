import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import CoverImage from './CoverImage';
import { Film, Play, RefreshCw } from './icons';
import './ArcFocusCarousel.css';

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, k) => a + (b - a) * k;
const invLerp = (a, b, v) => (b === a ? 0 : clamp((v - a) / (b - a), 0, 1));
const smoothstep = (a, b, x) => {
  const k = invLerp(a, b, x);
  return k * k * (3 - 2 * k);
};
const springOpen = (u) => {
  const x = clamp(u, 0, 1);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const w0 = 10.2;
  const d = 0.84;
  const wd = w0 * Math.sqrt(1 - d * d);
  const raw = (k) => 1 - Math.exp(-d * w0 * k) * (Math.cos(wd * k) + ((d * w0) / wd) * Math.sin(wd * k));
  return raw(x) / (raw(1) || 1);
};

function ArcFocusCarousel({ items = [], openingId = '', onPlay, onSelectDetail }) {
  const cards = useMemo(() => items.slice(0, 9), [items]);
  const count = cards.length;

  const stageRef = useRef(null);
  const cardRefs = useRef([]);
  const sheenRefs = useRef([]);
  const dotRefs = useRef([]);
  const metaBodyRef = useRef(null);

  const physRef = useRef({
    pos: 0,
    target: 0,
    vel: 0,
    dragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragBasePos: 0,
    breath: 0,
    breathTarget: 0,
    openProgress: 0,
    rafId: 0,
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [breathMode, setBreathMode] = useState(false);
  const activeIndexRef = useRef(0);

  // 数据列表切换时重置焦点到榜首
  useEffect(() => {
    const st = physRef.current;
    st.pos = 0;
    st.target = 0;
    st.vel = 0;
    st.openProgress = 0;
    activeIndexRef.current = 0;
    setActiveIndex(0);
  }, [count, cards[0]?.series_id]);

  // 核心 60fps 物理与圆弧坐标绘制循环
  useEffect(() => {
    if (count === 0) return undefined;
    let mounted = true;
    const st = physRef.current;
    const openStart = performance.now();

    const tick = (now) => {
      if (!mounted) return;
      st.openProgress = springOpen((now - openStart) / 620);

      if (!st.dragging) {
        const prev = st.pos;
        st.pos += (st.target - st.pos) * 0.14;
        if (Math.abs(st.target - st.pos) < 0.0006) st.pos = st.target;
        st.vel = clamp((st.pos - prev) * 14, -1, 1);
      }
      st.breath += (st.breathTarget - st.breath) * 0.12;

      const spacingDeg = lerp(17.5, 13.8, st.breath) * lerp(0.28, 1.0, st.openProgress);
      const arcRadius = lerp(640, 575, st.breath);
      const normIdx = ((st.pos % count) + count) % count;

      for (let i = 0; i < count; i++) {
        const el = cardRefs.current[i];
        const sheenEl = sheenRefs.current[i];
        if (!el) continue;

        let d = (((i - normIdx) % count) + count) % count;
        if (d > count / 2) d -= count;

        const thetaDeg = d * spacingDeg;
        const thetaRad = (thetaDeg * Math.PI) / 180;
        const focus = Math.exp(-d * d * 2.45);
        const x = Math.sin(thetaRad) * arcRadius;
        const y = arcRadius - Math.cos(thetaRad) * arcRadius - focus * 24;
        const rotZ = thetaDeg * (1 - 0.86 * focus) - st.vel * 3.8;
        const scale = 0.74 + 0.34 * focus;
        const alpha = (0.82 + 0.18 * focus) * clamp(1 - smoothstep(2.6, 3.8, Math.abs(d)), 0, 1);

        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rotZ.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        el.style.opacity = alpha.toFixed(3);
        el.style.zIndex = String(Math.round(500 - Math.abs(d) * 60));

        if (sheenEl) {
          const sheenShift = lerp(-150, 150, clamp(0.5 - d * 1.35 - st.vel * 0.25, 0, 1));
          sheenEl.style.opacity = (focus * 0.88).toFixed(3);
          sheenEl.style.transform = `translateX(${sheenShift.toFixed(1)}px) skewX(-18deg)`;
        }
      }

      const nearest = ((Math.round(st.pos) % count) + count) % count;
      if (nearest !== activeIndexRef.current) {
        activeIndexRef.current = nearest;
        setActiveIndex(nearest);
      }

      let frac = normIdx - nearest;
      if (frac > count / 2) frac -= count;
      if (frac < -count / 2) frac += count;
      const swapAlpha = clamp(1 - smoothstep(0.16, 0.44, Math.abs(frac)), 0, 1);
      if (metaBodyRef.current) {
        metaBodyRef.current.style.opacity = swapAlpha.toFixed(3);
        metaBodyRef.current.style.transform = `translateY(${(frac * 12).toFixed(1)}px)`;
      }

      for (let i = 0; i < count; i++) {
        const dotEl = dotRefs.current[i];
        if (!dotEl) continue;
        let dd = Math.abs(i - normIdx);
        if (dd > count / 2) dd = count - dd;
        const prox = clamp(1 - dd, 0, 1);
        dotEl.style.width = `${lerp(8, 28, prox).toFixed(1)}px`;
        dotEl.style.opacity = (0.35 + 0.65 * prox).toFixed(2);
      }

      st.rafId = requestAnimationFrame(tick);
    };

    st.rafId = requestAnimationFrame(tick);
    return () => {
      mounted = false;
      cancelAnimationFrame(st.rafId);
    };
  }, [count]);

  const stepBy = useCallback((delta) => {
    if (count === 0) return;
    const st = physRef.current;
    st.target = Math.round(st.target) + delta;
  }, [count]);

  const selectCard = useCallback((index) => {
    if (count === 0) return;
    const st = physRef.current;
    const cur = ((st.pos % count) + count) % count;
    let diff = (((index - cur) % count) + count) % count;
    if (diff > count / 2) diff -= count;
    st.target = st.pos + diff;
  }, [count]);

  const toggleBreath = useCallback(() => {
    const st = physRef.current;
    st.breathTarget = st.breathTarget > 0.5 ? 0 : 1;
    setBreathMode(st.breathTarget > 0.5);
  }, []);

  const handlePointerDown = (e) => {
    if (e.target.closest('button')) return;
    const st = physRef.current;
    st.dragging = true;
    st.dragMoved = false;
    st.dragStartX = e.clientX;
    st.dragBasePos = st.pos;
    try {
      stageRef.current?.setPointerCapture?.(e.pointerId);
    } catch (_) {}
  };

  const handlePointerMove = (e) => {
    const st = physRef.current;
    if (!st.dragging) return;
    const dx = e.clientX - st.dragStartX;
    if (Math.abs(dx) > 6) st.dragMoved = true;
    const nextPos = st.dragBasePos - dx / 190;
    st.vel = clamp((nextPos - st.pos) * 10, -1, 1);
    st.pos = nextPos;
    st.target = nextPos;
  };

  const handlePointerUp = () => {
    const st = physRef.current;
    if (!st.dragging) return;
    st.dragging = false;
    st.target = Math.round(st.pos);
    setTimeout(() => {
      st.dragMoved = false;
    }, 50);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepBy(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepBy(1);
    }
  };

  if (count === 0) return null;

  const activeItem = cards[activeIndex] || cards[0];
  const isOpening = openingId && activeItem?.series_id === openingId;
  const activeTags = Array.isArray(activeItem?.tags) ? activeItem.tags.slice(0, 3) : [];
  const activeRank = Number.isFinite(activeItem?.rank) ? activeItem.rank : activeIndex + 1;

  return (
    <section
      className="arc-showcase-shell"
      aria-label={t('热门弧形焦点画廊')}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <div className="arc-showcase-top">
        <div className="arc-showcase-eyebrow">
          <span className="arc-eyebrow-dot" aria-hidden="true" />
          <span>{t('HOT SPOTLIGHT · 弧形焦点画廊')}</span>
        </div>
        <div className="arc-showcase-controls">
          <button
            type="button"
            className={`arc-ctrl-pill ${breathMode ? 'is-active' : ''}`}
            onClick={toggleBreath}
            title={t('切换弧距弹性特写')}
          >
            {t(breathMode ? '恢复弧距' : '收紧特写')}
          </button>
          <span className="arc-drag-hint">{t('左右拖拽海报或 ← → 键切换')}</span>
        </div>
      </div>

      <div
        ref={stageRef}
        className="arc-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="arc-stage-glow" aria-hidden="true" />
        <div className="arc-cards-anchor">
          {cards.map((item, idx) => {
            const isCenter = idx === activeIndex;
            const rankNum = Number.isFinite(item.rank) ? item.rank : idx + 1;
            return (
              <div
                key={item.series_id || idx}
                ref={(el) => { cardRefs.current[idx] = el; }}
                className={`arc-card ${isCenter ? 'is-focus' : ''}`}
                role="button"
                tabIndex={-1}
                aria-label={`${item.series_title}`}
                onClick={(e) => {
                  if (physRef.current.dragMoved) return;
                  if (isCenter) {
                    onPlay?.(item, e);
                  } else {
                    selectCard(idx);
                  }
                }}
              >
                <CoverImage
                  src={item.cover}
                  alt={item.series_title}
                  fallback={<Film size={28} />}
                />
                <span className="arc-card-rank">#{String(rankNum).padStart(2, '0')}</span>
                <div
                  ref={(el) => { sheenRefs.current[idx] = el; }}
                  className="arc-card-sheen"
                  aria-hidden="true"
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="arc-meta-bar">
        <div ref={metaBodyRef} className="arc-meta-body">
          <div className="arc-meta-title-row">
            <span className="arc-meta-rank-badge">TOP {String(activeRank).padStart(2, '0')}</span>
            <h3 className="arc-meta-title">{activeItem.series_title}</h3>
            {activeItem.heat && <span className="arc-meta-heat">★ {activeItem.heat}</span>}
            {activeTags.map((tag) => (
              <span key={tag} className="arc-meta-tag">{tag}</span>
            ))}
          </div>
          {activeItem.description && (
            <p className="arc-meta-desc">{activeItem.description}</p>
          )}
        </div>

        <div className="arc-meta-actions">
          <button
            type="button"
            className="arc-nav-circle"
            aria-label={t('上一部')}
            onClick={() => stepBy(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            className="arc-nav-circle"
            aria-label={t('下一部')}
            onClick={() => stepBy(1)}
          >
            ›
          </button>
          <button
            type="button"
            className="arc-play-btn"
            disabled={Boolean(isOpening)}
            onClick={(e) => onPlay?.(activeItem, e)}
          >
            {isOpening ? <RefreshCw size={13} className="spin" /> : <Play size={13} />}
            <span>{t(isOpening ? '打开中…' : '立即播放')}</span>
          </button>
          <button
            type="button"
            className="arc-detail-btn"
            onClick={(e) => onSelectDetail?.(activeItem, e)}
          >
            {t('选集')}
          </button>
        </div>
      </div>

      <div className="arc-dots-row" role="tablist" aria-label={t('画廊焦点指示器')}>
        {cards.map((item, idx) => (
          <button
            key={item.series_id || idx}
            ref={(el) => { dotRefs.current[idx] = el; }}
            type="button"
            role="tab"
            aria-selected={idx === activeIndex}
            aria-label={item.series_title}
            className={`arc-dot ${idx === activeIndex ? 'is-active' : ''}`}
            onClick={() => selectCard(idx)}
          />
        ))}
      </div>
    </section>
  );
}

export default ArcFocusCarousel;
