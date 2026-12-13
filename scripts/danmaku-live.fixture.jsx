import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CommentDanmaku from '../src/components/CommentDanmaku.jsx';
import PlayerControls from '../src/components/PlayerControls.jsx';
import { measureDanmakuWidth } from '../src/components/danmakuCanvas.js';
import { createCommentFeed, DEFAULT_DANMAKU_SETTINGS } from '../src/components/danmakuModel.mjs';

window.IS_REACT_ACT_ENVIRONMENT = true;
window.testResult = (async () => {
  const assert = (value, message) => { if (!value) throw Error(message); };
  const root = createRoot(document.getElementById('root'));
  const video = Object.assign(new EventTarget(), { paused: false, ended: false, seeking: false, readyState: 4, playbackRate: 1, currentTime: 0, duration: 120, volume: 1, muted: false });
  const videoRef = { current: video }, stageRef = { current: null }, feed = createCommentFeed('123456', '654321');
  feed.comments = Array.from({ length: 30 }, (_, i) => ({ content: `评论${i}：测试屏上内容保持原位` }));
  let settings = { ...DEFAULT_DANMAKU_SETTINGS, area: 'full', density: 'dense' };
  let now = 1000, serial = 0;
  const frames = new Map();
  window.requestAnimationFrame = callback => { frames.set(++serial, callback); return serial; };
  window.cancelAnimationFrame = id => frames.delete(id);
  // 弹幕已改为单层 Canvas：记录每次 fillText 的透明度与字体，替代旧的 DOM 节点断言。
  const paints = [];
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = originalGetContext.call(this, type, ...args);
    if (type === '2d' && context && !context.__paintSpy) {
      context.__paintSpy = true;
      for (const method of ['fillText', 'strokeText']) {
        const original = context[method].bind(context);
        context[method] = (...callArgs) => {
          paints.push({ method, text: callArgs[0], alpha: context.globalAlpha, font: context.font });
          return original(...callArgs);
        };
      }
    }
    return context;
  };
  const render = (status = {}) => act(async () => root.render(<div ref={stageRef} style={{ position: 'relative', width: 800, height: 600 }}>
    <CommentDanmaku videoRef={videoRef} source="fixture" available danmaku={{ running: true, settings, comments: feed.comments, feed, ...status }} />
    <PlayerControls videoRef={videoRef} stageRef={stageRef} source="fixture" available rate={1} onRateChange={() => {}} />
  </div>));
  const advance = async count => { for (let i = 0; i < count; i++) await act(async () => {
    now += 100; const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback(now));
  }); };
  // The fixture omits application CSS; supply only the real overlay's geometry.
  const style = document.createElement('style');
  style.textContent = '.comment-danmaku,.player-controls{position:absolute;inset:0}.player-controls-bar{position:absolute;inset:auto 0 0;height:80px}';
  document.head.append(style);
  const canvas = () => document.querySelector('.comment-danmaku canvas');
  const snapshot = () => feed.animation.items.map(item => ({ item, id: item.id, text: item.text, x: item.x, y: item.y, age: item.age }));
  try {
    for (const status of [
      { loading: true, status: '正在加载本集评论…' },
      { error: '本集评论加载失败，可重试继续加载', status: '本集评论加载失败，可重试继续加载' },
      { comments: [], status: '本集暂无可显示的公开评论' },
      { feed: { ...feed, notice: '官网仅提供本集部分评论' }, status: '官网仅提供本集部分评论' },
    ]) {
      await render(status);
      const layer = document.querySelector('.comment-danmaku');
      assert(!layer.textContent.includes(status.status), `Comment status obstructed video: ${status.status}`);
    }
    await render(); await advance(34);
    await act(async () => { video.paused = true; video.dispatchEvent(new Event('pause')); });
    const before = snapshot(), cursor = feed.animation.cursor;
    assert(before.length >= 3, 'Full-stage controls overlay must preserve multiple danmaku lanes above the bottom bar');
    assert(canvas(), 'Danmaku layer must render through its canvas');
    assert(paints.length >= before.length, 'Danmaku canvas must paint the live comments');
    for (const patch of [{ opacity: 35 }, { fontSize: 32 }, { speed: 2 }, { area: 'quarter' }, { density: 'sparse' }]) {
      settings = { ...settings, ...patch }; await render();
      assert(feed.animation.items.length === before.length, `Settings cleared live comments: ${JSON.stringify(patch)}, ${before.length} became ${feed.animation.items.length}`);
      assert(feed.animation.cursor === cursor, 'Setting consumed another comment');
      feed.animation.items.forEach((item, i) => {
        assert(item === before[i].item && item.id === before[i].id, 'Live comment identity changed');
        assert(item.text === before[i].text && item.x === before[i].x && item.age === before[i].age, 'Setting reset text, position or age');
        assert(Math.abs(item.width - measureDanmakuWidth(item.text, settings.fontSize)) <= 2, 'Existing width did not follow font size');
      });
      const last = paints.at(-1);
      assert(last && Math.abs(last.alpha - settings.opacity / 100) < 1e-6, 'Paused opacity did not reach the canvas');
      assert(last.font.includes(`${settings.fontSize}px`), 'Paused font size did not reach the canvas');
    }
    const target = before[1]; settings = { ...settings, blockedWords: target.text }; await render();
    assert(!feed.animation.items.includes(target.item) && feed.animation.items.length === before.length - 1, 'Filter must remove only the matching comment');
    assert(before.filter(entry => entry !== target).every(entry => feed.animation.items.includes(entry.item)), 'Filter removed unrelated comments');
    const moving = feed.animation.items[0], x = moving.x;
    await act(async () => { video.paused = false; video.dispatchEvent(new Event('play')); }); await advance(2);
    assert(Math.abs(x - moving.x - 85 * 2 * 0.101) < 0.001, 'New speed did not apply to existing comments');
    assert(feed.animation.items.includes(moving), 'Live comment left the model after resuming');
    settings = { ...settings, density: 'dense', area: 'half' }; await render(); await advance(40);
    const items = feed.animation.items;
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++)
      assert(Math.abs(items[i].y - items[j].y) >= settings.fontSize + 12, 'Settings caused overlapping lanes');
    return { passed: true, preservedComments: before.length, checks: ['loading/error/empty/limited status stays off video', 'canvas paint with live comments', 'model identity, text, x, age, cursor', 'paused opacity/font/width', 'selective filtering', 'live speed', 'safe lane admission after area/density changes'] };
  } catch (error) { return { passed: false, error: error.message }; }
  finally { await act(async () => root.unmount()); }
})();
