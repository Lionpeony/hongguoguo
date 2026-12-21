import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const source = transformSync(
  fs.readFileSync(new URL('../useAudioLoudness.js', import.meta.url), 'utf8'),
  { loader: 'js', format: 'cjs' },
).code;

function createReact() {
  const slots = [];
  const effects = [];
  const cleanups = [];
  let cursor = 0;
  const same = (previous, deps) => Array.isArray(previous) && previous.length === deps.length && deps.every((d, i) => Object.is(d, previous[i]));
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useMemo(factory, deps) {
      const i = cursor++;
      if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { deps, value: factory() };
      return slots[i].value;
    },
    useCallback(fn, deps) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!(i in slots) || !same(slots[i], deps)) {
        slots[i] = deps;
        effects.push({ i, fn });
      }
    },
  };
  return {
    react,
    render(hook) {
      cursor = 0;
      const result = hook();
      for (const { i, fn } of effects.splice(0)) {
        cleanups[i]?.();
        cleanups[i] = fn();
      }
      return result;
    },
    unmount() {
      for (let i = cleanups.length - 1; i >= 0; i--) {
        cleanups[i]?.();
        cleanups[i] = undefined;
      }
    },
  };
}

function makeContexts() {
  const contexts = [];
  class FakeParam { setValueAtTime() {} }
  class FakeNode {
    constructor(ctx) { this.ctx = ctx; this.targets = []; }
    connect(target) { this.targets.push(target); }
    disconnect() { this.targets = []; }
  }
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = new FakeNode(this);
      this.closed = false;
      contexts.push(this);
    }
    createMediaElementSource() { return new FakeNode(this); }
    createDynamicsCompressor() {
      const node = new FakeNode(this);
      for (const key of ['threshold', 'knee', 'ratio', 'attack', 'release']) node[key] = new FakeParam();
      node.reduction = 0;
      return node;
    }
    createGain() {
      const node = new FakeNode(this);
      node.gain = new FakeParam();
      return node;
    }
    resume() { return Promise.resolve(); }
    close() { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
  }
  return { FakeAudioContext, contexts };
}

const makeVideo = () => ({ tagName: 'VIDEO', addEventListener() {}, removeEventListener() {} });

test('useAudioLoudness closes AudioContext on element swap and unmount', () => {
  const { FakeAudioContext, contexts } = makeContexts();
  const { react, render, unmount } = createReact();
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require: id => (id === 'react' ? react : {}),
    window: { localStorage: { getItem: () => null, setItem() {} }, AudioContext: FakeAudioContext },
    setInterval: () => 0,
    clearInterval() {},
  });
  const useAudioLoudness = module.exports.default;
  const videoRef = { current: makeVideo() };

  render(() => useAudioLoudness(videoRef, true));
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].closed, false);

  // 切到软解：videoRef 换成新元素，重跑 effect 时释放旧上下文并新建
  videoRef.current = makeVideo();
  render(() => useAudioLoudness(videoRef, false));
  render(() => useAudioLoudness(videoRef, true));
  assert.equal(contexts[0].closed, true);
  assert.equal(contexts.length, 2);

  unmount();
  assert.equal(contexts[1].closed, true);
});
