import { Msi } from "./msi";
import React, { useEffect, useRef } from 'react';
import bodyHtml from './design/feed.body.html?raw';
import pageCss from './design/feed.css?raw';

function runDesignScript() {

    (function () {
      const artboard = document.getElementById('artboard');
      const hudElements = document.querySelectorAll('.hud-chrome');
      const commentDrawer = document.getElementById('comment-drawer');

      // Popovers state
      const popovers = {
        danmaku: document.getElementById('danmaku-popover'),
        speed: document.getElementById('speed-popover'),
        more: document.getElementById('more-popover')
      };

      let isPlaying = true;
      let idleTimer = null;

      function isAnyOverlayOpen() {
        const drawerOpen = !commentDrawer.classList.contains('hidden');
        const popoverOpen = Object.values(popovers).some((p) => !p.classList.contains('hidden'));
        return drawerOpen || popoverOpen;
      }

      function clearDim() {
        hudElements.forEach((el) => el.classList.remove('dim'));
      }

      function applyDim() {
        if (isPlaying && !isAnyOverlayOpen()) {
          hudElements.forEach((el) => el.classList.add('dim'));
        }
      }

      function resetIdleTimer() {
        clearDim();
        clearTimeout(idleTimer);
        if (isPlaying && !isAnyOverlayOpen()) {
          idleTimer = setTimeout(applyDim, 1800);
        }
      }

      artboard.addEventListener('mousemove', resetIdleTimer);
      artboard.addEventListener('mouseenter', resetIdleTimer);
      artboard.addEventListener('mouseleave', () => {
        clearTimeout(idleTimer);
        applyDim();
      });

      // Start initial idle timer
      resetIdleTimer();

      // Detail entry toast (cover, title, 查看详情 ›)
      const detailToast = document.getElementById('detail-toast');
      let toastTimer = null;
      function showDetailToast() {
        detailToast.classList.remove('opacity-0');
        detailToast.classList.add('opacity-100');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          detailToast.classList.remove('opacity-100');
          detailToast.classList.add('opacity-0');
        }, 1600);
      }

      document.querySelectorAll('.detail-trigger').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          showDetailToast();
        });
      });

      // Collapsible synopsis toggle
      const synopsisText = document.getElementById('synopsis-text');
      const synopsisToggle = document.getElementById('synopsis-toggle');
      let isSynopsisExpanded = false;
      synopsisToggle.addEventListener('click', () => {
        isSynopsisExpanded = !isSynopsisExpanded;
        synopsisText.classList.toggle('line-clamp-1', !isSynopsisExpanded);
        synopsisToggle.textContent = isSynopsisExpanded ? '收起' : '展开';
      });

      // Channel tabs
      const channelTabs = document.querySelectorAll('.channel-tab');
      channelTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
          channelTabs.forEach((t) => {
            t.classList.remove('bg-primary-container', 'text-on-primary-container', 'shadow-sm');
            t.classList.add('text-tertiary');
          });
          tab.classList.remove('text-tertiary');
          tab.classList.add('bg-primary-container', 'text-on-primary-container', 'shadow-sm');
        });
      });

      // Autoplay toggle
      const autoplayToggle = document.getElementById('autoplay-toggle');
      const autoplayTrack = document.getElementById('autoplay-track');
      const autoplayThumb = document.getElementById('autoplay-thumb');
      let isAutoplay = true;
      autoplayToggle.addEventListener('click', () => {
        isAutoplay = !isAutoplay;
        autoplayToggle.setAttribute('aria-checked', String(isAutoplay));
        autoplayTrack.classList.toggle('bg-primary-container', isAutoplay);
        autoplayTrack.classList.toggle('bg-surface-container-highest', !isAutoplay);
        autoplayThumb.classList.toggle('translate-x-3.5', isAutoplay);
        autoplayThumb.classList.toggle('translate-x-0.5', !isAutoplay);
      });

      // Right rail: Like
      const likeBtn = document.getElementById('like-btn');
      const likeIcon = document.getElementById('like-icon');
      const likeCount = document.getElementById('like-count');
      let isLiked = false;
      likeBtn.addEventListener('click', () => {
        isLiked = !isLiked;
        likeIcon.style.fontVariationSettings = isLiked ? "'FILL' 1" : "'FILL' 0";
        likeIcon.classList.toggle('text-primary-container', isLiked);
        likeCount.textContent = isLiked ? '141.1万' : '141万';
      });

      // Right rail: 收藏 (Favorite)
      const favBtn = document.getElementById('fav-btn');
      const favIcon = document.getElementById('fav-icon');
      const favCount = document.getElementById('fav-count');
      let isFaved = false;
      favBtn.addEventListener('click', () => {
        isFaved = !isFaved;
        favIcon.style.fontVariationSettings = isFaved ? "'FILL' 1" : "'FILL' 0";
        favIcon.classList.toggle('text-primary-container', isFaved);
        favCount.textContent = isFaved ? '6.9万' : '6.8万';
      });

      // Right rail: Dislike
      const dislikeBtn = document.getElementById('dislike-btn');
      const dislikeIcon = document.getElementById('dislike-icon');
      const dislikeLabel = document.getElementById('dislike-label');
      let isDisliked = false;
      dislikeBtn.addEventListener('click', () => {
        isDisliked = !isDisliked;
        dislikeIcon.classList.toggle('text-primary-container', isDisliked);
        dislikeLabel.textContent = isDisliked ? '已减少推荐' : '不感兴趣';
      });

      // Play / Pause
      const playPauseBtn = document.getElementById('play-pause-btn');
      const playPauseIcon = document.getElementById('play-pause-icon');
      function setPlaying(state) {
        isPlaying = state;
        playPauseIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
        resetIdleTimer();
      }
      playPauseBtn.addEventListener('click', () => setPlaying(!isPlaying));
      document.getElementById('watch-full-btn').addEventListener('click', () => setPlaying(true));

      // Volume / Mute
      const muteToggle = document.getElementById('mute-toggle');
      const volIcon = document.getElementById('vol-icon');
      const volumeTrack = document.getElementById('volume-track');
      const volumeFill = document.getElementById('volume-fill');
      let isMuted = false;
      let savedVolume = 75;

      function applyVolumeUI(pct) {
        volumeFill.style.width = pct + '%';
        volIcon.textContent = pct === 0 ? 'volume_off' : pct < 45 ? 'volume_down' : 'volume_up';
      }

      muteToggle.addEventListener('click', () => {
        isMuted = !isMuted;
        applyVolumeUI(isMuted ? 0 : savedVolume);
        resetIdleTimer();
      });

      volumeTrack.addEventListener('click', (e) => {
        const rect = volumeTrack.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        savedVolume = Math.round(ratio * 100);
        isMuted = savedVolume === 0;
        applyVolumeUI(savedVolume);
        resetIdleTimer();
      });

      // Scrubber: click AND drag
      const scrubberTrack = document.getElementById('scrubber-track');
      const scrubberFill = document.getElementById('scrubber-fill');
      const scrubberKnob = document.getElementById('scrubber-knob');
      const currentTimeEl = document.getElementById('current-time');
      const totalSeconds = 225;
      let isDragging = false;

      function formatTime(sec) {
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      }

      function updateScrubber(clientX) {
        const rect = scrubberTrack.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        const pct = (ratio * 100).toFixed(1) + '%';
        scrubberFill.style.width = pct;
        scrubberKnob.style.left = pct;
        scrubberTrack.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
        currentTimeEl.textContent = formatTime(ratio * totalSeconds);
      }

      scrubberTrack.addEventListener('mousedown', (e) => {
        isDragging = true;
        updateScrubber(e.clientX);
      });
      window.addEventListener('mousemove', (e) => {
        if (isDragging) updateScrubber(e.clientX);
      });
      window.addEventListener('mouseup', () => {
        isDragging = false;
      });

      // Mutually exclusive Popovers
      function closeAllPopovers(exceptKey) {
        Object.keys(popovers).forEach((k) => {
          if (k !== exceptKey) popovers[k].classList.add('hidden');
        });
      }

      function togglePopover(key, e) {
        e.stopPropagation();
        const target = popovers[key];
        const isHidden = target.classList.contains('hidden');
        closeAllPopovers(key);
        target.classList.toggle('hidden', !isHidden);
        resetIdleTimer();
      }

      document.getElementById('danmaku-settings-btn').addEventListener('click', (e) => togglePopover('danmaku', e));
      document.getElementById('speed-btn').addEventListener('click', (e) => togglePopover('speed', e));
      document.getElementById('more-btn').addEventListener('click', (e) => togglePopover('more', e));

      Object.values(popovers).forEach((p) => {
        p.addEventListener('click', (e) => e.stopPropagation());
      });

      document.addEventListener('click', () => {
        closeAllPopovers(null);
        resetIdleTimer();
      });

      // Danmaku on/off
      const danmakuBtn = document.getElementById('danmaku-btn');
      const danmakuDot = document.getElementById('danmaku-dot');
      const danmakuOverlay = document.getElementById('danmaku-overlay');
      let danmakuOn = true;

      function setDanmakuState(state) {
        danmakuOn = state;
        danmakuDot.classList.toggle('bg-primary-container', danmakuOn);
        danmakuDot.classList.toggle('bg-[#6B7280]', !danmakuOn);
        danmakuOverlay.classList.toggle('hidden', !danmakuOn);
      }

      danmakuBtn.addEventListener('click', () => setDanmakuState(!danmakuOn));

      // Danmaku opacity slider
      const dmOpacitySlider = document.getElementById('dm-opacity-slider');
      const dmOpacityVal = document.getElementById('dm-opacity-val');
      dmOpacitySlider.addEventListener('input', () => {
        dmOpacityVal.textContent = dmOpacitySlider.value + '%';
        danmakuOverlay.style.opacity = String(Number(dmOpacitySlider.value) / 100);
      });

      // Danmaku segmented controls
      document.querySelectorAll('[data-dm-group]').forEach((group) => {
        const btns = group.querySelectorAll('.dm-seg-btn');
        btns.forEach((btn) => {
          btn.addEventListener('click', () => {
            btns.forEach((b) => {
              b.classList.remove('bg-primary-container', 'text-on-primary-container');
              b.classList.add('text-tertiary');
            });
            btn.classList.remove('text-tertiary');
            btn.classList.add('bg-primary-container', 'text-on-primary-container');
          });
        });
      });

      // Danmaku sub-toggles
      document.querySelectorAll('.dm-toggle').forEach((toggle) => {
        toggle.addEventListener('click', () => {
          const checked = toggle.getAttribute('aria-checked') === 'true';
          const next = !checked;
          toggle.setAttribute('aria-checked', String(next));
          toggle.classList.toggle('bg-primary-container', next);
          toggle.classList.toggle('bg-surface-container-highest', !next);
          const thumb = toggle.querySelector('span');
          thumb.classList.toggle('translate-x-3.5', next);
          thumb.classList.toggle('translate-x-0', !next);
        });
      });

      // Danmaku reset
      document.getElementById('dm-reset-btn').addEventListener('click', () => {
        setDanmakuState(true);
        dmOpacitySlider.value = 85;
        dmOpacityVal.textContent = '85%';
        danmakuOverlay.style.opacity = '0.85';
      });

      // Speed selector
      const speedBtn = document.getElementById('speed-btn');
      document.querySelectorAll('.speed-opt').forEach((opt) => {
        opt.addEventListener('click', () => {
          const val = opt.getAttribute('data-speed');
          speedBtn.textContent = '倍速 ' + val;
          document.querySelectorAll('.speed-opt').forEach((o) => {
            o.classList.remove('bg-primary-container', 'text-on-primary-container');
            o.classList.add('text-tertiary');
          });
          opt.classList.remove('text-tertiary');
          opt.classList.add('bg-primary-container', 'text-on-primary-container');
          closeAllPopovers(null);
          resetIdleTimer();
        });
      });

      // Fullscreen
      document.getElementById('fullscreen-btn').addEventListener('click', () => {
        if (!document.fullscreenElement) {
          artboard.requestFullscreen && artboard.requestFullscreen();
        } else {
          document.exitFullscreen && document.exitFullscreen();
        }
      });

      // Comment Drawer
      document.getElementById('comment-btn').addEventListener('click', () => {
        commentDrawer.classList.remove('hidden');
        resetIdleTimer();
      });
      document.getElementById('close-drawer-btn').addEventListener('click', () => {
        commentDrawer.classList.add('hidden');
        resetIdleTimer();
      });

      // Drawer tabs switching
      let activeDrawerTab = 'episode';
      const tabLists = {
        review: document.getElementById('tab-list-review'),
        episode: document.getElementById('tab-list-episode'),
        danmaku: document.getElementById('tab-list-danmaku')
      };
      const tabPlaceholders = {
        review: '发一条剧评…',
        episode: '发一条评论…',
        danmaku: '发一条弹幕…'
      };
      const commentInput = document.getElementById('comment-input');

      document.querySelectorAll('.drawer-tab').forEach((tab) => {
        tab.addEventListener('click', () => {
          activeDrawerTab = tab.getAttribute('data-tab');
          document.querySelectorAll('.drawer-tab').forEach((t) => {
            t.classList.remove('text-on-surface', 'border-primary-container');
            t.classList.add('text-tertiary', 'border-transparent');
          });
          tab.classList.remove('text-tertiary', 'border-transparent');
          tab.classList.add('text-on-surface', 'border-primary-container');

          Object.keys(tabLists).forEach((k) => {
            tabLists[k].classList.toggle('hidden', k !== activeDrawerTab);
          });
          commentInput.placeholder = tabPlaceholders[activeDrawerTab];
        });
      });

      // Post comment / review / danmaku
      const commentForm = document.getElementById('comment-form');
      const commentCount = document.getElementById('comment-count');
      let totalComments = 1600;

      commentForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = commentInput.value.trim();
        if (!text) return;

        const targetList = tabLists[activeDrawerTab];
        const item = document.createElement('div');

        if (activeDrawerTab === 'danmaku') {
          item.className = 'flex items-baseline gap-3';
          item.innerHTML = `
            <span class="font-label-sm text-label-sm tabular-nums text-primary-container shrink-0"></span>
            <p class="font-body-md text-body-md text-on-surface/90"></p>
          `;
          item.querySelector('span').textContent = currentTimeEl.textContent;
          item.querySelector('p').textContent = text;
        } else if (activeDrawerTab === 'review') {
          item.className = 'flex items-start gap-3';
          item.innerHTML = `
            <div class="w-8 h-8 rounded-full bg-[#2b1a1c] border hairline-border flex items-center justify-center shrink-0 font-label-md text-label-md text-on-surface">我</div>
            <div class="flex-1 min-w-0 space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-label-md text-label-md text-on-surface truncate">我</span>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="font-label-sm text-label-sm text-tertiary tabular-nums">刚刚</span>
                  <span class="px-1.5 py-0.5 rounded bg-primary-container text-on-primary-container font-label-sm text-[10px] leading-none">评分 10</span>
                </div>
              </div>
              <p class="font-body-md text-body-md text-on-surface/85 leading-relaxed"></p>
              <div class="flex items-center gap-4 pt-1 text-tertiary">
                <span class="inline-flex items-center gap-1 font-label-sm text-label-sm tabular-nums"><Msi class="material-symbols-outlined text-[15px]">thumb_up</Msi>0</span>
                <span class="inline-flex items-center gap-1 font-label-sm text-label-sm tabular-nums"><Msi class="material-symbols-outlined text-[15px]">comment</Msi>0</span>
              </div>
            </div>
          `;
          item.querySelector('p').textContent = text;
        } else {
          item.className = 'flex items-start gap-3';
          item.innerHTML = `
            <div class="w-8 h-8 rounded-full bg-[#2b1a1c] border hairline-border flex items-center justify-center shrink-0 font-label-md text-label-md text-on-surface">我</div>
            <div class="flex-1 min-w-0 space-y-1">
              <div class="flex items-center justify-between">
                <span class="font-label-md text-label-md text-on-surface">我</span>
                <span class="font-label-sm text-label-sm text-tertiary tabular-nums">刚刚</span>
              </div>
              <p class="font-body-md text-body-md text-on-surface/85"></p>
              <div class="flex items-center gap-4 pt-1 text-tertiary">
                <span class="inline-flex items-center gap-1 font-label-sm text-label-sm tabular-nums"><Msi class="material-symbols-outlined text-[15px]">thumb_up</Msi>0</span>
                <span class="inline-flex items-center gap-1 font-label-sm text-label-sm tabular-nums"><Msi class="material-symbols-outlined text-[15px]">comment</Msi>0</span>
              </div>
            </div>
          `;
          item.querySelector('p').textContent = text;
        }

        targetList.prepend(item);
        commentInput.value = '';
        totalComments += 1;
        commentCount.textContent = String(totalComments);
      });
    })();
  
;
(function(){function cp(){var ab=document.querySelector('#stage, #player-artboard, main');if(!ab)return;ab.style.transition='opacity .3s ease';ab.style.opacity='0';var t=document.createElement('div');t.textContent='已关闭 · 返回首页推荐';t.style.cssText='position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:10px 18px;border-radius:12px;background:rgba(19,19,19,.9);color:#E5E2E1;font:500 14px "DM Sans",sans-serif;border:1px solid rgba(255,255,255,.12);z-index:10000;';ab.appendChild(t);setTimeout(function(){t.style.transition='opacity .3s';t.style.opacity='0';setTimeout(function(){t.remove();},320);},900);}var b=document.getElementById('btn-player-close');if(b)b.addEventListener('click',function(e){e.stopPropagation();cp();});document.addEventListener('keydown',function(e){if(e.key==='Escape'){cp();}});})();
}

export default function DesignFeed({ onNavigate }) {
  const ref = useRef(null);
  useEffect(() => {
    try { runDesignScript(); } catch (e) { console.error('[feed] design script error', e); }
    
    const go = (p) => { if (typeof onNavigate === 'function') onNavigate(p); };
    document.querySelectorAll('a[href="#detail"], .detail-trigger').forEach(el => el.addEventListener('click', (e) => { e.preventDefault(); go('detail'); }));
    document.querySelectorAll('button').forEach(el => { if ((el.textContent||'').includes('观看正片全集')) el.addEventListener('click', () => go('player')); });

  }, []);
  return (
    <>
      <style>{pageCss}</style>
      <div ref={ref} className="bg-black text-[#E5E2E1] font-body-md antialiased selection:bg-primary-container selection:text-on-primary-container flex items-center justify-center min-h-[1024px] w-full m-0 p-0 overflow-hidden" style={{ width: '100vw', height: '100vh', minHeight: 0, overflow: 'hidden' }} dangerouslySetInnerHTML={{ __html: bodyHtml }} />
    </>
  );
}
