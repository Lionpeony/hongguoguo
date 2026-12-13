// Fixture-only library intent regression. No real media, network or user data.
const assert = require('node:assert/strict');
const { mount } = require('./check-player-resume.cjs');
const toast = ui => ui.find(n => n.type === 'StudioToast')?.props?.text || '';
(async () => {
  for (const local of [false, true]) {
    const ui = mount({ local, saved: { vid_index: 2, currentTime: 99 }, props: { target: null } });
    await ui.flush();
    assert.equal(ui.prepares.length, 0, 'opening library must not prepare old streams');
    assert.equal(ui.find(n => n.type === 'video').props.src, undefined, 'opening library must not attach local media');
    assert.equal(ui.mediaCalls.play, 0);
    ui.button('播放本集').props.onClick(); await ui.flush(); ui.metadata();
    assert.equal(ui.media.paused, false, 'explicit play still starts');
    ui.episode(1); await ui.flush(); ui.metadata();
    assert.equal(ui.media.paused, false, 'explicit episode selection still starts');
    ui.unmount();
  }
  const ui = mount({ props: { target: null, onNavigate() {} } }); await ui.flush();
  for (const [label, key, next] of [['预缓存后续 2 集', 'cache_next_episode', false], ['兼容模式', 'compat_mode', false]]) {
    assert.equal(ui.button(label).props['aria-pressed'], true);
    await ui.button(label).props.onClick(); await ui.flush();
    assert.equal(ui.button(label).props['aria-pressed'], next);
    assert.deepEqual(JSON.parse(JSON.stringify(ui.settingsSaved.at(-1))), { [key]: next }, 'save only the changed setting');
  }
  ui.unmount();
  const failed = mount({ apiOverrides: { saveSettings: async () => ({ success: false, error: 'disk full' }) } });
  await failed.flush(); await failed.button('兼容模式').props.onClick(); await failed.flush();
  assert.equal(failed.button('兼容模式').props['aria-pressed'], true, 'failed save must not show the new state');
  assert.match(toast(failed), /设置未更改：disk full/); failed.unmount();
  for (const local of [false, true]) for (const autoNext of [false, true]) {
    const cleaned = [];
    const playing = mount({ local, settings: { auto_delete_watched: true },
      props: { target: { seriesId: 'A', vidIndex: 1, ts: 1 } }, apiOverrides: {
        cleanupWatchedEpisode: async (...args) => { cleaned.push(args); return { success: true, count: 1, freed: 20 }; },
      } });
    await playing.flush(); playing.metadata(); playing.media.currentTime = 100;
    if (!autoNext) { playing.button('连播').props.onClick(); await playing.flush(); }
    const savedBeforeEnd = playing.saves.length;
    playing.find(n => n.type === 'video').props.onEnded(); await playing.flush();
    assert.deepEqual(cleaned, [['A', 1]], 'online and local ended both invoke the unified cleanup');
    assert.ok(!playing.saves.slice(savedBeforeEnd).some(args => args[1] === 1 && args[2] === 0), 'cleanup must not erase the finished position');
    if (autoNext) {
      playing.metadata(); assert.equal(playing.media.paused, false, 'cleanup preserves auto-next');
      assert.ok(playing.find(n => n.type === 'video').props.src);
    } else assert.equal(playing.find(n => n.type === 'video').props.src, undefined);
    playing.unmount();
  }
  let finishRelease, cleanupCalls = 0;
  const releasing = mount({ settings: { auto_delete_watched: true, cache_next_episode: false },
    props: { target: { seriesId: 'A', vidIndex: 1, ts: 1 } }, apiOverrides: {
      releaseOnlinePlay: () => new Promise(resolve => { finishRelease = resolve; }),
      cleanupWatchedEpisode: async () => { cleanupCalls++; return { success: true, count: 0 }; },
    } });
  await releasing.flush(); releasing.metadata(); releasing.find(n => n.type === 'video').props.onEnded(); await releasing.flush();
  assert.equal(cleanupCalls, 0, 'cleanup waits for backend stream release');
  finishRelease(); await releasing.flush(); assert.equal(cleanupCalls, 1); releasing.unmount();
  console.log('PASS library waits for intent; explicit playback, playback settings and ended cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
